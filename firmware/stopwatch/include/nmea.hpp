// Minimal NMEA 0183 reader for the watch: three sentences, no calculation.
// Phase C only (raw B&G values). Phase A replaces this with the Pi's corrected view model.
// Field indexes mirror static/js/nmea-parser.js (parseMWD, parseMWV, parseVHW).
#pragma once
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>

namespace nmea {

enum Kind { NONE, TWS, AWA, BSP };

struct Reading {
  Kind kind = NONE;
  float value = NAN;   // knots, or AWA in degrees 0..360 (relative to the bow)
  float aws = NAN;     // with AWA only: apparent wind speed in knots (NaN if absent)
};

inline int hexVal(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

// P46: an NMEA 4.10 TAG block (`\s:MX42#CC*19\$IIMWV,...`) may come before the sentence.
// Return a pointer to the '$' of the sentence itself, or nullptr.
inline const char* findSentence(const char* line) {
  const char* p = line;
  if (*p == '\\') {
    const char* end = strchr(p + 1, '\\');
    if (!end) return nullptr;
    p = end + 1;
  }
  while (*p == ' ' || *p == '\t') p++;
  return *p == '$' ? p : nullptr;
}

// Checksum must be present and correct; anything else is dropped (P40: UDP can splice lines).
inline bool checksumOk(const char* s, const char** star) {
  uint8_t x = 0;
  const char* p = s + 1;
  while (*p && *p != '*') x ^= (uint8_t)*p++;
  if (*p != '*') return false;
  int hi = hexVal(p[1]), lo = hexVal(p[2]);
  if (hi < 0 || lo < 0) return false;
  *star = p;
  return x == (uint8_t)((hi << 4) | lo);
}

// Copy field n (0 = talker+type) of the body into out. Empty field -> empty string.
inline bool field(const char* s, const char* star, int n, char* out, size_t cap) {
  const char* p = s + 1;
  for (int i = 0; i < n; i++) {
    p = (const char*)memchr(p, ',', star - p);
    if (!p) return false;
    p++;
  }
  const char* e = (const char*)memchr(p, ',', star - p);
  if (!e) e = star;
  size_t len = (size_t)(e - p);
  if (len >= cap) return false;
  memcpy(out, p, len);
  out[len] = 0;
  return true;
}

// An empty field means "no value", never zero.
inline float number(const char* s, const char* star, int n) {
  char buf[16];
  if (!field(s, star, n, buf, sizeof buf) || !buf[0]) return NAN;
  char* end;
  float v = strtof(buf, &end);
  return *end ? NAN : v;
}

inline Reading parse(const char* line) {
  Reading r;
  const char* s = findSentence(line);
  const char* star = nullptr;
  if (!s || !checksumOk(s, &star)) return r;
  if (star - s < 6) return r;
  const char* type = s + 3;  // skip '$' and the two-letter talker

  if (!strncmp(type, "MWD,", 4)) {            // $IIMWD,dirT,T,dirM,M,knots,N,m/s,M
    r.value = number(s, star, 5);
    if (!isnan(r.value)) r.kind = TWS;
  } else if (!strncmp(type, "MWV,", 4)) {     // $IIMWV,angle,R|T,speed,N,A
    char ref[4], status[4];
    if (field(s, star, 2, ref, sizeof ref) && !strcmp(ref, "R") &&
        field(s, star, 5, status, sizeof status) && !strcmp(status, "A")) {
      r.value = number(s, star, 1);
      if (!isnan(r.value)) r.kind = AWA;
      char unit[4];
      float spd = number(s, star, 3);
      if (!isnan(spd) && field(s, star, 4, unit, sizeof unit)) {
        if (!strcmp(unit, "N")) r.aws = spd;
        else if (!strcmp(unit, "M")) r.aws = spd * 1.943844f;   // m/s
        else if (!strcmp(unit, "K")) r.aws = spd * 0.539957f;   // km/h
      }
    }
  } else if (!strncmp(type, "VHW,", 4)) {     // $IIVHW,hdgT,T,hdgM,M,knots,N,km/h,K
    r.value = number(s, star, 5);
    if (!isnan(r.value)) r.kind = BSP;
  }
  return r;
}

}  // namespace nmea
