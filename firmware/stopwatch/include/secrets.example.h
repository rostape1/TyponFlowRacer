// Copy to secrets.h (gitignored) and fill in. Never commit secrets.h.
#pragma once

// Wi-Fi networks to try, strongest first. Add as many as you like.
static const struct { const char* ssid; const char* pass; } WIFI_NETWORKS[] = {
  {"Typon", "boat-wifi-password"},
  {"HOME-SSID", "home-wifi-password"},
};

// Where /nmea is served, tried in order. ".local" names are resolved by mDNS.
// The last entry is a Mac running tools/nmea_ws_replay.py for testing at home.
static const char* NMEA_HOSTS[] = {"typonrpi4.local", "192.168.47.231", "MAC-HOSTNAME.local"};
static const uint16_t NMEA_PORT = 8080;
