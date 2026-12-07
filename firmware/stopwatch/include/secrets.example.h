// Copy to secrets.h (gitignored) and fill in. Never commit secrets.h.
#pragma once

// Wi-Fi networks to try, strongest first. Add as many as you like.
static const struct { const char* ssid; const char* pass; } WIFI_NETWORKS[] = {
  {"Typon", "boat-wifi-password"},
  {"HOME-SSID", "home-wifi-password"},
};

// Where /helm is served (pi/boat_server.py), tried in order. ".local" names are resolved by mDNS.
// The last entry is a Mac running boat_server.py for testing at home.
static const char* NMEA_HOSTS[] = {"typonrpi4.local", "192.168.47.231", "MAC-HOSTNAME.local"};
static const uint16_t NMEA_PORT = 8080;

// Raw fallback: NMEA UDP broadcast from the multiplexer, used only while /helm is gone.
// Accepted only from these sources, as the Pi does (P40). For testing at home with
// tools/nmea_udp_replay.py, add the Mac's IP (or "*" for any; never on the boat).
static const char* NMEA_UDP_FROM[] = {"192.168.47.10"};
static const uint16_t NMEA_UDP_PORT = 10110;
