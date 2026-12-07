// One message from the Pi's /helm WebSocket (pi/helm_calc.js via boat_server.py), decoded.
// Design: docs/superpowers/specs/2026-12-06-stopwatch-phase-a-design.md
#pragma once
#include <math.h>
#include <string.h>
#include <ArduinoJson.h>

namespace helm {

enum Kind { K_NODATA, K_SPEND, K_BUILD, K_GROOVE };

struct Msg {
  bool ok = false;       // an instruction is present
  bool down = false;     // "NO HELM": the calculator is not running; the watch falls back to raw
  float tws = NAN, stw = NAN, awa = NAN, aws = NAN;  // corrected; NaN = cannot be corrected now.
                                                     // awa signed: negative = port
  char state[16] = "";   // NO WIND, NO HEEL, TOO LIGHT, NO HELM ... ("" when ok)
  char detail[48] = "";
  char instruction[28] = "";
  Kind kind = K_NODATA;
  float pct = NAN;       // the Helm tab's "92% VMG" / "101% polar"; NaN without an instruction
  char pctOf[8] = "";    // "VMG" or "POLAR"
};

inline float num(JsonVariantConst v) {
  return v.is<float>() ? v.as<float>() : NAN;   // null or missing -> NaN, never 0
}

// false = not a helm message (bad JSON); `out` is then untouched.
inline bool parse(const char* json, size_t len, Msg& out) {
  JsonDocument doc;
  if (deserializeJson(doc, json, len) || !doc.is<JsonObject>()) return false;
  Msg m;
  m.ok = doc["ok"] | false;
  strlcpy(m.state, doc["state"] | "", sizeof m.state);
  strlcpy(m.detail, doc["detail"] | "", sizeof m.detail);
  strlcpy(m.instruction, doc["instruction"] | "", sizeof m.instruction);
  m.down = !strcmp(m.state, "NO HELM");
  m.tws = num(doc["tws"]);
  m.stw = num(doc["stw"]);
  m.awa = num(doc["awa"]);
  m.aws = num(doc["aws"]);
  m.pct = num(doc["pct"]);
  strlcpy(m.pctOf, doc["pctOf"] | "", sizeof m.pctOf);
  const char* k = doc["kind"] | "";
  m.kind = !strcmp(k, "spend") ? K_SPEND : !strcmp(k, "build") ? K_BUILD
         : !strcmp(k, "groove") ? K_GROOVE : K_NODATA;
  out = m;
  return true;
}

}  // namespace helm
