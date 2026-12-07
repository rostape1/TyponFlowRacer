// Host-side test of include/nmea.hpp. Run:
//   c++ -std=c++17 -I firmware/stopwatch/include firmware/stopwatch/test/test_nmea.cpp -o /tmp/t && /tmp/t
#include <cstdio>
#include <cmath>
#include "nmea.hpp"

static int fails = 0;
#define CHECK(cond, msg) do { if (!(cond)) { printf("FAIL: %s\n", msg); fails++; } } while (0)

static bool near(float a, float b) { return fabsf(a - b) < 1e-4f; }

int main() {
  using namespace nmea;
  // Real lines from the 2026-09-14 recording (checksums as logged).
  Reading r = parse("$IIMWV,123,R,0.00,N,A*13");
  CHECK(r.kind == AWA && near(r.value, 123), "MWV R gives AWA");
  CHECK(near(r.aws, 0), "MWV R gives AWS 0.00");
  {
    const char* body = "IIMWV,35,R,10.0,M,A";   // m/s converted to knots
    unsigned x = 0; for (const char* p = body; *p; p++) x ^= (unsigned char)*p;
    char line[64]; snprintf(line, sizeof line, "$%s*%02X", body, x);
    r = parse(line);
    CHECK(r.kind == AWA && fabsf(r.aws - 19.44f) < 0.01f, "MWV AWS in m/s converted");
  }
  {
    const char* body = "IIMWV,35,R,,N,A";        // empty speed is no value, angle still good
    unsigned x = 0; for (const char* p = body; *p; p++) x ^= (unsigned char)*p;
    char line[64]; snprintf(line, sizeof line, "$%s*%02X", body, x);
    r = parse(line);
    CHECK(r.kind == AWA && std::isnan(r.aws), "empty AWS is no value");
  }

  r = parse("$IIVHW,,T,,M,0.00,N,0.00,K*55");
  CHECK(r.kind == BSP && near(r.value, 0), "VHW gives BSP 0.00");

  r = parse("$IIMWD,,T,,M,0.00,N,0.00,M*44");
  CHECK(r.kind == TWS && near(r.value, 0), "MWD gives TWS");

  // Bad checksum is dropped.
  r = parse("$IIMWV,123,R,0.00,N,A*14");
  CHECK(r.kind == NONE, "bad checksum dropped");

  // Missing checksum is dropped.
  r = parse("$IIMWV,123,R,0.00,N,A");
  CHECK(r.kind == NONE, "missing checksum dropped");

  // P46: TAG block before the sentence.
  r = parse("\\s:MX42#CC*19\\$IIMWV,123,R,0.00,N,A*13");
  CHECK(r.kind == AWA && near(r.value, 123), "TAG block stripped");

  // True-referenced MWV is not AWA.
  {
    // build a valid T sentence
    const char* body = "IIMWV,40,T,10.0,N,A";
    unsigned x = 0; for (const char* p = body; *p; p++) x ^= (unsigned char)*p;
    char line[64]; snprintf(line, sizeof line, "$%s*%02X", body, x);
    r = parse(line);
    CHECK(r.kind == NONE, "MWV T ignored");
  }
  // Empty TWS field is no value, not zero.
  {
    const char* body = "IIMWD,,T,,M,,N,,M";
    unsigned x = 0; for (const char* p = body; *p; p++) x ^= (unsigned char)*p;
    char line[64]; snprintf(line, sizeof line, "$%s*%02X", body, x);
    r = parse(line);
    CHECK(r.kind == NONE, "empty MWD field is no value");
  }
  // A non-numeric field (letter O for zero) is no value, not a partial number.
  {
    const char* body = "IIVHW,,T,,M,1O.5,N,,K";
    unsigned x = 0; for (const char* p = body; *p; p++) x ^= (unsigned char)*p;
    char line[64]; snprintf(line, sizeof line, "$%s*%02X", body, x);
    r = parse(line);
    CHECK(r.kind == NONE, "junk number is no value");
  }
  // Void status.
  {
    const char* body = "IIMWV,30,R,12.0,N,V";
    unsigned x = 0; for (const char* p = body; *p; p++) x ^= (unsigned char)*p;
    char line[64]; snprintf(line, sizeof line, "$%s*%02X", body, x);
    r = parse(line);
    CHECK(r.kind == NONE, "MWV status V ignored");
  }
  // Other sentences ignored.
  r = parse("$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47");
  CHECK(r.kind == NONE, "GGA ignored");

  printf(fails ? "%d FAILED\n" : "all passed\n", fails);
  return fails ? 1 : 0;
}
