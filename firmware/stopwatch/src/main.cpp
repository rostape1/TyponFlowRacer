// StopWatch instrument display.
// Phase A: corrected numbers + the steering instruction from the Pi's /helm (the helm calculator).
// When /helm is gone, raw B&G numbers from the multiplexer's UDP broadcast, marked RAW.
// Design: docs/superpowers/specs/2026-12-06-stopwatch-phase-a-design.md (phase C: ...-display-design.md)
//
// Core 0: Wi-Fi, mDNS, WebSocket, UDP, parsing.  Core 1 (Arduino loop): drawing and keys.
// They share one small struct under a spinlock.
#include <M5Unified.h>
#include <WiFi.h>
#include <WiFiMulti.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <WebSocketsClient.h>
#include <WiFiUdp.h>

#include "nmea.hpp"
#include "helm_msg.hpp"
#include "secrets.h"
#include "font_digits.h"
#include "font_label.h"
#include "font_big.h"
#include "logo.h"

// M5GFX's smooth-font drawChar copies each glyph bitmap onto the stack (alloca(w*h)). One big
// digit is ~120x165 px = ~20 KB, and the default 8 KB loop stack overflowed on the first number
// drawn: a crash-reboot loop that looked like NO WI-FI -> NO LINK -> NO SPEED cycling.
SET_LOOP_TASK_STACK_SIZE(64 * 1024);

// ---- Staleness limits: the Helm tab's, from measured send rates (docs/helm.md) ----
static const uint32_t NO_NMEA_MS = 5000;
static const uint32_t NO_WIND_MS = 12000;
static const uint32_t NO_SPEED_MS = 8000;
static const uint32_t HELM_SILENT_MS = 3000;  // no /helm message this long = fall back to raw
static const uint32_t HOST_TRY_MS = 8000;   // give up on a host and try the next one

static const uint8_t BRIGHTNESS = 230;      // daylight; 0-255

// ---- Shared state ----
enum Link { LINK_NO_WIFI, LINK_CONNECTING, LINK_UP };

struct Live {
  float tws = NAN, awa = NAN, aws = NAN, bsp = NAN;
  uint32_t twsAt = 0, awaAt = 0, awsAt = 0, bspAt = 0;   // millis() of last good raw reading
  uint32_t lineAt = 0;                                    // last raw line from the UDP broadcast
  helm::Msg helm;                                         // last /helm message
  uint32_t helmAt = 0;                                    // when it arrived
  bool wsUp = false;
  Link link = LINK_NO_WIFI;
  char where[40] = "";                                    // SSID or host being tried
};

static Live live;
static portMUX_TYPE liveMux = portMUX_INITIALIZER_UNLOCKED;

static void setLink(Link l, const char* where) {
  portENTER_CRITICAL(&liveMux);
  live.link = l;
  strlcpy(live.where, where ? where : "", sizeof live.where);
  portEXIT_CRITICAL(&liveMux);
}

// ---- Network task (core 0) ----
static WebSocketsClient ws;
static volatile bool wsConnected = false;
static uint32_t hostTryStart = 0;

static void handleLine(const char* line) {
  nmea::Reading r = nmea::parse(line);
  uint32_t now = millis();
  portENTER_CRITICAL(&liveMux);
  live.lineAt = now;  // any message counts as "the feed is alive"
  switch (r.kind) {
    case nmea::TWS: live.tws = r.value; live.twsAt = now; break;
    case nmea::AWA:
      live.awa = r.value; live.awaAt = now;
      if (!isnan(r.aws)) { live.aws = r.aws; live.awsAt = now; }
      break;
    case nmea::BSP: live.bsp = r.value; live.bspAt = now; break;
    default: break;
  }
  portEXIT_CRITICAL(&liveMux);
}

// A UDP datagram may hold several sentences; split on CR/LF.
static void feedLines(const uint8_t* p, size_t len) {
  char buf[256];
  size_t i = 0;
  while (i < len) {
    size_t j = i;
    while (j < len && p[j] != '\n' && p[j] != '\r') j++;
    size_t n = j - i;
    if (n > 0 && n < sizeof buf) {
      memcpy(buf, p + i, n);
      buf[n] = 0;
      handleLine(buf);
    }
    i = j + 1;
  }
}

static bool udpSourceOk(const IPAddress& from) {   // P40: only the multiplexer, as the Pi does
  for (const char* a : NMEA_UDP_FROM) {
    if (!strcmp(a, "*")) return true;
    IPAddress ok;
    if (ok.fromString(a) && ok == from) return true;
  }
  return false;
}

static void onWs(WStype_t type, uint8_t* payload, size_t len) {
  switch (type) {
    case WStype_CONNECTED:
      wsConnected = true;
      setLink(LINK_UP, "");
      portENTER_CRITICAL(&liveMux); live.wsUp = true; portEXIT_CRITICAL(&liveMux);
      break;
    case WStype_DISCONNECTED:
      if (wsConnected) hostTryStart = millis();  // start the clock on this host again
      wsConnected = false;
      portENTER_CRITICAL(&liveMux); live.wsUp = false; portEXIT_CRITICAL(&liveMux);
      break;
    case WStype_TEXT: {
      helm::Msg m;
      if (helm::parse((const char*)payload, len, m)) {
        uint32_t now = millis();
        portENTER_CRITICAL(&liveMux);
        live.helm = m;
        live.helmAt = now;
        portEXIT_CRITICAL(&liveMux);
      }
      break;
    }
    default:
      break;
  }
}

static bool resolve(const char* host, IPAddress& ip) {
  if (ip.fromString(host)) return true;
  size_t n = strlen(host);
  if (n > 6 && !strcmp(host + n - 6, ".local")) {
    char name[40];
    strlcpy(name, host, min(sizeof name, n - 5));
    ip = MDNS.queryHost(name, 2000);
    return ip != IPAddress((uint32_t)0);
  }
  return WiFi.hostByName(host, ip) == 1;
}

static void netTask(void*) {
  WiFiMulti multi;
  for (auto& n : WIFI_NETWORKS) multi.addAP(n.ssid, (n.pass && n.pass[0]) ? n.pass : nullptr);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  ws.onEvent(onWs);
  ws.setReconnectInterval(2000);
  ws.enableHeartbeat(15000, 3000, 2);  // notices a dead link the TCP stack would sit on

  const size_t hostCount = sizeof NMEA_HOSTS / sizeof NMEA_HOSTS[0];
  size_t hostIdx = 0;
  bool wsStarted = false, mdnsUp = false, udpUp = false;
  WiFiUDP udp;
  static uint8_t pkt[1024];

  for (;;) {
    if (WiFi.status() != WL_CONNECTED) {
      if (wsStarted) { ws.disconnect(); wsStarted = false; wsConnected = false; }
      if (udpUp) { udp.stop(); udpUp = false; }
      setLink(LINK_NO_WIFI, "");
      if (multi.run(6000) == WL_CONNECTED && !mdnsUp) mdnsUp = MDNS.begin("typon-watch");
      setLink(LINK_NO_WIFI, WiFi.SSID().c_str());
      continue;
    }
    // The raw fallback: the multiplexer's broadcast, read whether or not /helm is up.
    if (!udpUp) udpUp = udp.begin(NMEA_UDP_PORT);
    for (int n; udpUp && (n = udp.parsePacket()) > 0;) {
      if (!udpSourceOk(udp.remoteIP())) { udp.flush(); continue; }
      int got = udp.read(pkt, sizeof pkt);
      if (got > 0) feedLines(pkt, got);
    }
    if (!wsStarted) {
      const char* host = NMEA_HOSTS[hostIdx];
      setLink(LINK_CONNECTING, host);
      IPAddress ip;
      if (resolve(host, ip)) {
        ws.begin(ip.toString(), NMEA_PORT, "/helm");
        wsStarted = true;
        hostTryStart = millis();
      } else {
        hostIdx = (hostIdx + 1) % hostCount;
      }
      continue;
    }
    ws.loop();
    if (!wsConnected && millis() - hostTryStart > HOST_TRY_MS) {
      ws.disconnect();
      wsStarted = false;
      hostIdx = (hostIdx + 1) % hostCount;
    }
    vTaskDelay(1);
  }
}

// ---- Display (core 1) ----
static TaskHandle_t netTaskHandle = nullptr;   // for its stack high-water mark in the status line
static M5Canvas canvas(&M5.Display);
static Preferences prefs;
static int page = 0;
// TWS, the helm instruction, BSP, AWA, AWS, logo (the logo marks one full lap)
enum Page { P_TWS, P_HELM, P_BSP, P_AWA, P_AWS, P_LOGO, PAGES };
static M5Canvas logoSprite(&canvas);  // the logo, rendered once

static const uint16_t C_WHITE = TFT_WHITE;
static uint16_t GREY, DIM, AMBER, PORT_RED, STBD_GREEN;
static uint16_t SPEND_CYAN, BUILD_MAGENTA, GROOVE_GREEN;   // the Helm tab's banner colours

struct Shown {         // what one page wants to draw
  const char* label;
  const char* unit;
  float value;
  uint32_t at;
  uint32_t limit;
  const char* staleText;
  int decimals;
};

static void drawCentered(const char* s, int x, int y, uint16_t colour, float maxW = 0) {
  canvas.setTextColor(colour);
  float sc = 1.0f;
  if (maxW > 0) {
    int w = canvas.textWidth(s);
    if (w > maxW) sc = maxW / w;
  }
  canvas.setTextSize(sc);
  canvas.drawString(s, x, y);
  canvas.setTextSize(1.0f);
}

static void drawLogo(int ox, int oy) {
  logoSprite.pushSprite((canvas.width() - LOGO_W) / 2 + ox, (canvas.height() - LOGO_H) / 2 + oy);
}

// Where the numbers come from this frame. Never mixed: a page is all corrected or all raw.
enum Source { SRC_HELM, SRC_RAW, SRC_NONE };

static bool helmLive(const Live& L, uint32_t now) {
  return L.helmAt && now - L.helmAt <= HELM_SILENT_MS && !L.helm.down;
}

// Corrected when the calculator has numbers. When it is up but cannot correct (NO HEEL: the
// autopilot's compass is off, which is normal at the dock), raw numbers marked RAW, and back to
// corrected at the first message with numbers again (Peter, 2026-12-06).
static Source sourceOf(const Live& L, uint32_t now) {
  if (L.link == LINK_NO_WIFI) return SRC_NONE;
  const bool rawFresh = L.lineAt && now - L.lineAt <= NO_NMEA_MS;
  if (helmLive(L, now)) {
    const bool numbers = !isnan(L.helm.tws) || !isnan(L.helm.stw) || !isnan(L.helm.awa);
    return (numbers || !rawFresh) ? SRC_HELM : SRC_RAW;
  }
  return rawFresh ? SRC_RAW : SRC_NONE;
}

static uint16_t kindColour(helm::Kind k) {
  switch (k) {
    case helm::K_SPEND: return SPEND_CYAN;
    case helm::K_BUILD: return BUILD_MAGENTA;
    case helm::K_GROOVE: return GROOVE_GREEN;
    default: return GREY;
  }
}

// The problem that blanks a page's number, worst first, or nullptr. `detail` gets the reason.
static const char* problemFor(const Live& L, Source src, uint32_t now, const Shown& s, char* detail, size_t n) {
  const helm::Msg& H = L.helm;
  detail[0] = 0;
  if (L.link == LINK_NO_WIFI) { strlcpy(detail, "looking for Typon", n); return "NO WI-FI"; }
  if (src == SRC_HELM) {
    if (!isnan(s.value)) return nullptr;
    strlcpy(detail, H.detail, n);   // the calculator says why (NO HEEL, NO WIND, TOO LIGHT ...)
    return H.state[0] ? H.state : "NO DATA";
  }
  if (src == SRC_RAW) {
    if (page == P_HELM) {   // no instruction from raw numbers; say why the calculator has none
      strlcpy(detail, "raw numbers only", n);
      return helmLive(L, now) && H.state[0] ? H.state : "NO HELM";
    }
    if (s.at && !isnan(s.value) && now - s.at <= s.limit) return nullptr;
    if (s.at) snprintf(detail, n, "none for %lu s", (now - s.at) / 1000);
    return s.staleText;
  }
  if (L.helmAt && now - L.helmAt <= HELM_SILENT_MS && H.down) {
    snprintf(detail, n, "%s, no raw data", H.detail);   // Pi up, calculator not, no broadcast either
    return "NO HELM";
  }
  if (!L.wsUp) { snprintf(detail, n, "trying %s", L.where); return "NO LINK"; }
  strlcpy(detail, "no helm, no raw data", n);
  return "NO NMEA";
}

// AWA as text + side. Raw is 0..360; the calculator sends it signed (negative = port).
static void awaText(float v, char* num, size_t n, const char** side, uint16_t* colour) {
  if (v > 180.0f) v -= 360.0f;
  *side = v < 0 ? "PORT" : "STBD";
  *colour = v < 0 ? PORT_RED : STBD_GREEN;
  v = fabsf(v);
  if (v < 0.5f || v > 179.5f) *side = nullptr;   // dead ahead / dead astern
  snprintf(num, n, "%.0f°", v);
}

// A triangle at the screen's edge where the apparent wind comes from: top = 0°, 3 o'clock = 90°,
// pointing in. Raw AWA is 0..360, corrected is signed (negative = port); sin/cos take either.
static void drawWindArrow(float awa, int cx, int cy) {
  if (isnan(awa)) return;
  const float a = awa * (float)M_PI / 180.0f, s = sinf(a), c = cosf(a);
  const float tip = 192, base = 226, half = 20;   // radii in px; the screen is 466 px round
  const int tx = cx + tip * s, ty = cy - tip * c;
  const float bx = cx + base * s, by = cy - base * c;
  const bool port = awa < 0 || awa > 180.0f;
  canvas.fillTriangle(tx, ty, bx + half * c, by + half * s, bx - half * c, by - half * s,
                      port ? PORT_RED : STBD_GREEN);
}

// The helm page: the instruction large, the corrected AWA above it (Peter: AWA, not true wind).
static void drawHelmBody(const helm::Msg& H, int cx, int cy) {
  char num[12];
  const char* side;
  uint16_t sideColour;
  awaText(H.awa, num, sizeof num, &side, &sideColour);
  char awa[24];
  snprintf(awa, sizeof awa, side ? "AWA %s %s" : "AWA %s", num, side ? side : "");
  canvas.loadFont(font_label);
  drawCentered(awa, cx, cy - 80, side ? sideColour : GREY, 360);
  canvas.unloadFont();

  // Long instructions go on two lines, split at the space nearest the middle. Under it, the
  // outcome as on the Helm tab's banner: "92% VMG", or "101% POLAR" on a reach.
  canvas.loadFont(font_big);
  const uint16_t col = kindColour(H.kind);
  const char* text = H.instruction;
  int pctY = cy + 100;
  size_t len = strlen(text), best = 0;
  if (canvas.textWidth(text) > 400)
    for (size_t i = 1; i < len; i++)
      if (text[i] == ' ' && (!best || labs((long)i - (long)len / 2) < labs((long)best - (long)len / 2))) best = i;
  if (!best) {
    drawCentered(text, cx, cy + 25, col, 400);
  } else {
    char a[28], b[28];
    strlcpy(a, text, min(sizeof a, best + 1));
    strlcpy(b, text + best + 1, sizeof b);
    drawCentered(a, cx, cy - 10, col, 400);
    drawCentered(b, cx, cy + 65, col, 400);
    pctY = cy + 135;
  }
  canvas.unloadFont();
  if (!isnan(H.pct) && H.pctOf[0]) {
    char pct[20];
    snprintf(pct, sizeof pct, "%.0f%% %s", H.pct, H.pctOf);
    canvas.loadFont(font_label);
    drawCentered(pct, cx, pctY, col, 340);
    canvas.unloadFont();
  }
}

static void drawPage(const Live& L, Source src, uint32_t now, int ox, int oy) {
  if (page == P_LOGO) { drawLogo(ox, oy); return; }
  const int cx = canvas.width() / 2 + ox, cy = canvas.height() / 2 + oy;
  const helm::Msg& H = L.helm;
  Shown s;
  switch (page) {   // raw readings; the corrected value replaces s.value below
    case P_TWS: s = {"TWS", "kn", L.tws, L.twsAt, NO_WIND_MS, "NO WIND", 1}; break;
    case P_HELM: s = {"HELM", "", NAN, 0, 0, "", 0}; break;
    case P_BSP: s = {"BOAT SPEED", "kn", L.bsp, L.bspAt, NO_SPEED_MS, "NO SPEED", 1}; break;
    case P_AWA: s = {"AWA", "", L.awa, L.awaAt, NO_WIND_MS, "NO WIND", 0}; break;
    default: s = {"AWS", "kn", L.aws, L.awsAt, NO_WIND_MS, "NO WIND", 1}; break;
  }
  if (src == SRC_HELM) {
    switch (page) {
      case P_TWS: s.value = H.tws; break;
      case P_HELM: s.value = H.instruction[0] ? 0.0f : NAN; break;   // "value" = an instruction exists
      case P_BSP: s.value = H.stw; break;
      case P_AWA: s.value = H.awa; break;
      default: s.value = H.aws; break;
    }
  }

  canvas.setTextDatum(middle_center);
  canvas.loadFont(font_label);
  drawCentered(s.label, cx, cy - 135, GREY);

  char detail[48];
  const char* problem = problemFor(L, src, now, s, detail, sizeof detail);
  if (problem) {
    canvas.setTextColor(GREY);
    canvas.setTextSize(min(1.6f, 400.0f / max(1, (int)canvas.textWidth(problem))));   // big, but fits
    canvas.drawString(problem, cx, cy);
    canvas.setTextSize(1.0f);
    if (detail[0]) drawCentered(detail, cx, cy + 60, DIM, 360);
    canvas.unloadFont();
    return;
  }
  if (page == P_HELM || page == P_AWA) drawWindArrow(src == SRC_HELM ? H.awa : L.awa, cx, cy);
  if (page == P_HELM) { canvas.unloadFont(); drawHelmBody(H, cx, cy); return; }

  char num[12];
  const char* side = nullptr;
  uint16_t sideColour = C_WHITE;
  if (page == P_AWA) awaText(s.value, num, sizeof num, &side, &sideColour);
  else snprintf(num, sizeof num, "%.*f", s.decimals, s.value);

  // Under the number: TWS and AWA carry the instruction, the others their unit.
  const bool steer = (page == P_TWS || page == P_AWA);
  if (steer && src == SRC_HELM && (H.instruction[0] || H.state[0])) {
    if (H.instruction[0]) drawCentered(H.instruction, cx, cy + 105, kindColour(H.kind), 380);
    else drawCentered(H.state, cx, cy + 105, GREY, 380);   // TOO LIGHT
    if (side) {   // AWA's side moves below the instruction, smaller
      canvas.setTextSize(0.75f);
      canvas.setTextColor(sideColour);
      canvas.drawString(side, cx, cy + 145);
      canvas.setTextSize(1.0f);
    }
  } else if (page == P_TWS && src == SRC_RAW) {
    drawCentered("RAW", cx, cy + 105, AMBER, 380);   // no instruction from raw numbers
  } else if (side) {
    drawCentered(side, cx, cy + 105, sideColour);
  } else if (s.unit[0]) {
    drawCentered(s.unit, cx, cy + 105, GREY);
  }
  canvas.unloadFont();

  canvas.loadFont(font_digits);
  drawCentered(num, cx, cy + 5, C_WHITE, 430);
  canvas.unloadFont();
}

static void drawFooter(Source src, int ox, int oy) {
  const int cx = canvas.width() / 2 + ox, y = canvas.height() - 62 + oy;
  // RAW only while raw numbers are on screen; the TWS page says it where the instruction goes,
  // and the helm page has no numbers
  if (page != P_LOGO && page != P_TWS && page != P_HELM && src == SRC_RAW) {
    canvas.loadFont(font_label);
    canvas.setTextDatum(middle_center);
    canvas.setTextSize(0.7f);
    canvas.setTextColor(AMBER);
    canvas.drawString("RAW", cx, y - 34);
    canvas.setTextSize(1.0f);
    canvas.unloadFont();
  }
  for (int i = 0; i < PAGES; i++) {
    int x = cx + (2 * i - (PAGES - 1)) * 11;
    if (i == page) canvas.fillCircle(x, y, 6, C_WHITE);
    else canvas.drawCircle(x, y, 6, DIM);
  }
}

// Render the logo's alpha map once, white on black (navy would vanish on the AMOLED).
static void buildLogo() {
  logoSprite.setColorDepth(16);
  logoSprite.setPsram(true);
  logoSprite.createSprite(LOGO_W, LOGO_H);
  logoSprite.fillScreen(TFT_BLACK);
  for (int y = 0; y < LOGO_H; y++)
    for (int x = 0; x < LOGO_W; x++) {
      uint8_t a = logo_alpha[y * LOGO_W + x];
      if (a) logoSprite.drawPixel(x, y, logoSprite.color565(a, a, a));
    }
}

// Startup screen: the logo faded in by the backlight, held ~2 s.
static void showLogo() {
  canvas.fillScreen(TFT_BLACK);
  drawLogo(0, 0);
  M5.Display.setBrightness(0);
  canvas.pushSprite(0, 0);
  for (int b = 0; b <= BRIGHTNESS; b += 10) { M5.Display.setBrightness(b); delay(20); }
  M5.Display.setBrightness(BRIGHTNESS);
  delay(2000);
}

void setup() {
  Serial.begin(115200);
  auto cfg = M5.config();
  M5.begin(cfg);
  M5.Display.setBrightness(BRIGHTNESS);
  GREY = M5.Display.color565(150, 160, 175);
  DIM = M5.Display.color565(80, 88, 100);
  AMBER = M5.Display.color565(200, 140, 40);
  PORT_RED = M5.Display.color565(235, 60, 60);
  STBD_GREEN = M5.Display.color565(40, 200, 90);
  SPEND_CYAN = M5.Display.color565(0x3f, 0xe0, 0xf5);     // HelmView.COLORS in static/js/helm.js
  BUILD_MAGENTA = M5.Display.color565(0xff, 0x4f, 0xd8);
  GROOVE_GREEN = M5.Display.color565(0x35, 0xd4, 0x9a);

  canvas.setColorDepth(16);
  canvas.setPsram(true);
  canvas.createSprite(M5.Display.width(), M5.Display.height());

  prefs.begin("watch", false);
  page = prefs.getInt("page", 0) % PAGES;

  // Start the network first, so Wi-Fi joins while the logo is showing.
  xTaskCreatePinnedToCore(netTask, "net", 8192, nullptr, 1, &netTaskHandle, 0);
  buildLogo();
  showLogo();
}

void loop() {
  M5.update();
  int was = page;
  // Peter: the keys should move the page dot the way they sit: left key = dot left.
  if (M5.BtnB.wasPressed()) page = (page + 1) % PAGES;
  if (M5.BtnA.wasPressed()) page = (page + PAGES - 1) % PAGES;
  if (page != was) prefs.putInt("page", page);

  Live L;
  portENTER_CRITICAL(&liveMux);
  L = live;
  portEXIT_CRITICAL(&liveMux);
  uint32_t now = millis();

  // Burn-in guard: move the whole layout a few pixels once a minute.
  static const int8_t OFF[][2] = {{0, 0}, {5, 0}, {5, 5}, {0, 5}, {-5, 5}, {-5, 0}, {-5, -5}, {0, -5}, {5, -5}};
  const int8_t* o = OFF[(now / 60000) % 9];

  canvas.fillScreen(TFT_BLACK);
  Source src = sourceOf(L, now);
  drawPage(L, src, now, o[0], o[1]);
  drawFooter(src, o[0], o[1]);
  canvas.pushSprite(0, 0);

  // Status over USB every 10 s, for checking the watch from the Mac without reading the screen.
  static uint32_t lastLog = 0;
  if (now - lastLog > 10000) {
    lastLog = now;
    auto age = [&](uint32_t at) { return at ? (long)((now - at) / 1000) : -1L; };
    static const char* SRC[] = {"helm", "raw", "none"};
    Serial.printf("src=%s link=%d ws=%d where=%s rssi=%d | helm (%lds) %s%s tws=%.1f stw=%.2f awa=%.0f aws=%.1f '%s' "
                  "| raw udp (%lds) tws=%.2f awa=%.0f aws=%.1f bsp=%.2f  | stack free draw %u net %u\n",
                  SRC[src], (int)L.link, (int)L.wsUp, L.where, (int)WiFi.RSSI(), age(L.helmAt), L.helm.state,
                  L.helm.down ? (String(" ") + L.helm.detail).c_str() : "", L.helm.tws, L.helm.stw, L.helm.awa,
                  L.helm.aws, L.helm.instruction, age(L.lineAt), L.tws, L.awa, L.aws, L.bsp,
                  (unsigned)uxTaskGetStackHighWaterMark(nullptr),
                  netTaskHandle ? (unsigned)uxTaskGetStackHighWaterMark(netTaskHandle) : 0u);
  }
  delay(50);
}
