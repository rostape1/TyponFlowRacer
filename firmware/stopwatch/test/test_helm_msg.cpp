// Host-side test of include/helm_msg.hpp. Needs ArduinoJson (header-only; pio fetches it). Run:
//   c++ -std=c++17 -I firmware/stopwatch/include -I firmware/stopwatch/.pio/libdeps/stopwatch/ArduinoJson/src \
//       firmware/stopwatch/test/test_helm_msg.cpp -o /tmp/th && /tmp/th
#include <cstdio>
#include <cstring>
#include <cmath>
#include "helm_msg.hpp"

static int fails = 0;
#define CHECK(cond, msg) do { if (!(cond)) { printf("FAIL: %s\n", msg); fails++; } } while (0)
static bool near(float a, float b) { return fabsf(a - b) < 1e-3f; }
static bool parseStr(const char* s, helm::Msg& m) { return helm::parse(s, strlen(s), m); }

int main() {
  using namespace helm;
  Msg m;
  // verbatim from pi/helm_calc.js on nmea_2026-09-19_125203.txt
  CHECK(parseStr("{\"t\":1789847527,\"ok\":true,\"state\":\"\",\"detail\":\"\",\"tws\":15,\"stw\":2.12,"
                 "\"awa\":-38.3,\"aws\":17.8,\"instruction\":\"BUILD SPEED\",\"kind\":\"build\","
                 "\"age\":{\"wind\":0.7,\"speed\":0.5,\"heel\":0}}", m), "live message parses");
  CHECK(m.ok && !m.down && m.kind == K_BUILD, "ok, build");
  CHECK(near(m.tws, 15) && near(m.stw, 2.12) && near(m.awa, -38.3) && near(m.aws, 17.8), "numbers, awa signed");
  CHECK(!strcmp(m.instruction, "BUILD SPEED") && m.state[0] == 0, "instruction");
  CHECK(std::isnan(m.pct) && m.pctOf[0] == 0, "no pct field: NaN, empty");

  CHECK(parseStr("{\"ok\":true,\"instruction\":\"REACH\",\"kind\":\"build\",\"pct\":45,\"pctOf\":\"POLAR\"}", m), "pct parses");
  CHECK(near(m.pct, 45) && !strcmp(m.pctOf, "POLAR"), "45% POLAR");

  CHECK(parseStr("{\"ok\":true,\"instruction\":\"\xE2\x96\xB2 POINT HIGHER\",\"kind\":\"spend\",\"tws\":9}", m), "utf-8 arrow");
  CHECK(!strcmp(m.instruction, "\xE2\x96\xB2 POINT HIGHER") && m.kind == K_SPEND, "arrow kept, spend");

  CHECK(parseStr("{\"ok\":false,\"state\":\"NO HEEL\",\"detail\":\"heel needed to correct wind and leeway\","
                 "\"tws\":null,\"stw\":null,\"awa\":null,\"aws\":null,\"instruction\":\"\",\"kind\":\"nodata\"}", m), "no heel parses");
  CHECK(!m.ok && !m.down && !strcmp(m.state, "NO HEEL"), "NO HEEL is a calculator state, not down");
  CHECK(std::isnan(m.tws) && std::isnan(m.stw) && std::isnan(m.awa) && std::isnan(m.aws), "null numbers are NaN, never 0");
  CHECK(parseStr("{\"ok\":false,\"state\":\"NO HEEL\",\"pct\":null,\"pctOf\":\"\"}", m) && std::isnan(m.pct), "null pct is NaN");

  // boat_server.py's own message when the calculator is not running (json.dumps spacing)
  CHECK(parseStr("{\"t\": 1796610334, \"ok\": false, \"state\": \"NO HELM\", \"detail\": \"calculator stopped\"}", m), "NO HELM parses");
  CHECK(m.down && !strcmp(m.detail, "calculator stopped") && std::isnan(m.tws), "NO HELM = down, numbers NaN");

  CHECK(parseStr("{\"ok\":false,\"state\":\"TOO LIGHT\",\"tws\":2.9,\"stw\":1.4,\"awa\":41,\"aws\":4.2}", m), "too light");
  CHECK(!m.ok && near(m.tws, 2.9) && m.instruction[0] == 0, "too light: numbers, no instruction");

  Msg keep; keep.tws = 7;
  CHECK(!parseStr("{\"ok\":tru", keep) && near(keep.tws, 7), "bad JSON rejected, old message untouched");
  CHECK(!parseStr("[1,2]", keep), "not an object rejected");

  printf(fails ? "%d failed\n" : "all passed\n", fails);
  return fails ? 1 : 0;
}
