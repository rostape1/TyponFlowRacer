// StopWatch instrument display — phase C: raw B&G values from the Pi's /nmea WebSocket.
// Design: docs/superpowers/specs/2026-12-06-stopwatch-display-design.md
//
// Core 0: Wi-Fi, mDNS, WebSocket, NMEA parsing.  Core 1 (Arduino loop): drawing and keys.
// They share one small struct under a spinlock.
#include <M5Unified.h>
#include <WiFi.h>
#include <WiFiMulti.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <WebSocketsClient.h>

#include "nmea.hpp"
#include "secrets.h"
#include "font_digits.h"
#include "font_label.h"
#include "logo.h"

// M5GFX's smooth-font drawChar copies each glyph bitmap onto the stack (alloca(w*h)). One big
// digit is ~120x165 px = ~20 KB, and the default 8 KB loop stack overflowed on the first number
// drawn: a crash-reboot loop that looked like NO WI-FI -> NO LINK -> NO SPEED cycling.
SET_LOOP_TASK_STACK_SIZE(64 * 1024);

// ---- Staleness limits: the Helm tab's, from measured send rates (docs/helm.md) ----
static const uint32_t NO_NMEA_MS = 5000;
static const uint32_t NO_WIND_MS = 12000;
static const uint32_t NO_SPEED_MS = 8000;
static const uint32_t HOST_TRY_MS = 8000;   // give up on a host and try the next one

static const uint8_t BRIGHTNESS = 230;      // daylight; 0-255

// ---- Shared state ----
enum Link { LINK_NO_WIFI, LINK_CONNECTING, LINK_UP };

struct Live {
  float tws = NAN, awa = NAN, bsp = NAN;
  uint32_t twsAt = 0, awaAt = 0, bspAt = 0, lineAt = 0;  // millis() of last good reading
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
    case nmea::AWA: live.awa = r.value; live.awaAt = now; break;
    case nmea::BSP: live.bsp = r.value; live.bspAt = now; break;
    default: break;
  }
  portEXIT_CRITICAL(&liveMux);
}

static void onWs(WStype_t type, uint8_t* payload, size_t len) {
  switch (type) {
    case WStype_CONNECTED:
      wsConnected = true;
      setLink(LINK_UP, "");
      break;
    case WStype_DISCONNECTED:
      if (wsConnected) hostTryStart = millis();  // start the clock on this host again
      wsConnected = false;
      break;
    case WStype_TEXT: {
      // Normally one sentence per message; split on newlines in case of batching.
      static char buf[256];
      size_t i = 0;
      while (i < len) {
        size_t j = i;
        while (j < len && payload[j] != '\n' && payload[j] != '\r') j++;
        size_t n = j - i;
        if (n > 0 && n < sizeof buf) {
          memcpy(buf, payload + i, n);
          buf[n] = 0;
          handleLine(buf);
        }
        i = j + 1;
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
  bool wsStarted = false, mdnsUp = false;

  for (;;) {
    if (WiFi.status() != WL_CONNECTED) {
      if (wsStarted) { ws.disconnect(); wsStarted = false; wsConnected = false; }
      setLink(LINK_NO_WIFI, "");
      if (multi.run(6000) == WL_CONNECTED && !mdnsUp) mdnsUp = MDNS.begin("typon-watch");
      setLink(LINK_NO_WIFI, WiFi.SSID().c_str());
      continue;
    }
    if (!wsStarted) {
      const char* host = NMEA_HOSTS[hostIdx];
      setLink(LINK_CONNECTING, host);
      IPAddress ip;
      if (resolve(host, ip)) {
        ws.begin(ip.toString(), NMEA_PORT, "/nmea");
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
static M5Canvas canvas(&M5.Display);
static Preferences prefs;
static int page = 0;
static const int PAGES = 4;          // TWS, BSP, AWA, logo (the logo marks one full lap)
static const int LOGO_PAGE = 3;
static M5Canvas logoSprite(&canvas);  // the logo, rendered once

static const uint16_t C_WHITE = TFT_WHITE;
static uint16_t GREY, DIM, AMBER, PORT_RED, STBD_GREEN;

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

static void drawPage(const Live& L, uint32_t now, int ox, int oy) {
  if (page == LOGO_PAGE) { drawLogo(ox, oy); return; }
  const int cx = canvas.width() / 2 + ox, cy = canvas.height() / 2 + oy;
  Shown s;
  switch (page) {
    case 0: s = {"TWS", "kn", L.tws, L.twsAt, NO_WIND_MS, "NO WIND", 1}; break;
    case 1: s = {"BOAT SPEED", "kn", L.bsp, L.bspAt, NO_SPEED_MS, "NO SPEED", 1}; break;
    default: s = {"AWA", "", L.awa, L.awaAt, NO_WIND_MS, "NO WIND", 0}; break;
  }

  canvas.setTextDatum(middle_center);
  canvas.loadFont(font_label);
  drawCentered(s.label, cx, cy - 135, GREY);

  // Problem states, worst first. The number is blanked in every one of them.
  const char* problem = nullptr;
  char detail[48] = "";
  if (L.link == LINK_NO_WIFI) {
    problem = "NO WI-FI";
    strlcpy(detail, "looking for Typon", sizeof detail);
  } else if (L.link == LINK_CONNECTING) {
    problem = "NO LINK";
    snprintf(detail, sizeof detail, "trying %s", L.where);
  } else if (L.lineAt == 0 || now - L.lineAt > NO_NMEA_MS) {
    problem = "NO NMEA";
    if (L.lineAt) snprintf(detail, sizeof detail, "nothing for %lu s", (now - L.lineAt) / 1000);
  } else if (s.at == 0 || isnan(s.value) || now - s.at > s.limit) {
    problem = s.staleText;
    if (s.at) snprintf(detail, sizeof detail, "none for %lu s", (now - s.at) / 1000);
  }

  if (problem) {
    canvas.setTextSize(1.6f);
    canvas.setTextColor(GREY);
    canvas.drawString(problem, cx, cy);
    canvas.setTextSize(1.0f);
    if (detail[0]) drawCentered(detail, cx, cy + 60, DIM, 360);
    canvas.unloadFont();
    return;
  }

  char num[12];
  float v = s.value;
  const char* side = nullptr;
  uint16_t sideColour = C_WHITE;
  if (page == 2) {                       // AWA 0..360 relative -> 0..180 with a side
    if (v > 180.0f) { v = 360.0f - v; side = "PORT"; sideColour = PORT_RED; }
    else            { side = "STBD"; sideColour = STBD_GREEN; }
    if (v < 0.5f || v > 179.5f) side = nullptr;  // dead ahead / dead astern
    snprintf(num, sizeof num, "%.0f°", v);
  } else {
    snprintf(num, sizeof num, "%.*f", s.decimals, v);
  }

  if (side) drawCentered(side, cx, cy + 105, sideColour);
  else if (s.unit[0]) drawCentered(s.unit, cx, cy + 105, GREY);
  canvas.unloadFont();

  canvas.loadFont(font_digits);
  drawCentered(num, cx, cy + 5, C_WHITE, 430);
  canvas.unloadFont();
}

static void drawFooter(int ox, int oy) {
  const int cx = canvas.width() / 2 + ox, y = canvas.height() - 62 + oy;
  if (page != LOGO_PAGE) {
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

  canvas.setColorDepth(16);
  canvas.setPsram(true);
  canvas.createSprite(M5.Display.width(), M5.Display.height());

  prefs.begin("watch", false);
  page = prefs.getInt("page", 0) % PAGES;

  // Start the network first, so Wi-Fi joins while the logo is showing.
  xTaskCreatePinnedToCore(netTask, "net", 8192, nullptr, 1, nullptr, 0);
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
  drawPage(L, now, o[0], o[1]);
  drawFooter(o[0], o[1]);
  canvas.pushSprite(0, 0);

  // Status over USB every 10 s, for checking the watch from the Mac without reading the screen.
  static uint32_t lastLog = 0;
  if (now - lastLog > 10000) {
    lastLog = now;
    auto age = [&](uint32_t at) { return at ? (long)((now - at) / 1000) : -1L; };
    Serial.printf("link=%d where=%s rssi=%d | tws=%.2f (%lds) awa=%.0f (%lds) bsp=%.2f (%lds) line %lds | stack free %u\n",
                  (int)L.link, L.where, (int)WiFi.RSSI(), L.tws, age(L.twsAt), L.awa, age(L.awaAt),
                  L.bsp, age(L.bspAt), age(L.lineAt), (unsigned)uxTaskGetStackHighWaterMark(nullptr));
  }
  delay(50);
}
