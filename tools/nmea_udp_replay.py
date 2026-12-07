#!/usr/bin/env python3
"""Play a recorded NMEA log as UDP datagrams on port 10110, the way the boat's multiplexer
(192.168.47.10) sends them. Standard library only.

Stands in for the boat when testing at home. Run pi/boat_server.py on the Mac with
--udp-allow-any and both /nmea and /helm (the helm calculator) come alive; the StopWatch's raw
fallback listens to the same broadcast.

    python3 tools/nmea_udp_replay.py ~/Documents/typon-nmea-logs/nmea_2026-09-19_125203.txt \\
        --start 13:05 --speed 1                  # broadcast on the LAN (for the watch)
    python3 tools/nmea_udp_replay.py LOG --to 127.0.0.1   # this Mac only

One sentence per datagram, CRLF-terminated, paced by the log's timestamps. Loops at the end.
Ctrl-C to stop; stopping it is how to test the NO NMEA / NO HELM states.
"""
import argparse
import re
import socket
import time
from datetime import datetime

LINE = re.compile(r"^(\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:[.,]\d+)?)Z?\s+(.*)$")


def load(paths, start):
    rows = []
    for path in paths:
        with open(path, encoding="utf-8", errors="replace") as f:
            for line in f:
                m = LINE.match(line.strip())
                if not m:
                    continue
                ts = datetime.fromisoformat(m[1].replace(" ", "T").replace(",", "."))
                if start and ts.strftime("%H:%M") < start:
                    continue
                rows.append((ts.timestamp(), m[2]))
    rows.sort(key=lambda r: r[0])
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("logs", nargs="+")
    ap.add_argument("--start", help="skip lines before this UTC time, HH:MM")
    ap.add_argument("--speed", type=float, default=1.0)
    ap.add_argument("--to", default="255.255.255.255", help="destination address (default: LAN broadcast)")
    ap.add_argument("--port", type=int, default=10110)
    a = ap.parse_args()
    rows = load(a.logs, a.start)
    if not rows:
        raise SystemExit("no timestamped lines found")
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
    print(f"{len(rows)} lines -> udp://{a.to}:{a.port}, speed {a.speed}x")
    try:
        while True:
            t0, w0 = rows[0][0], time.monotonic()
            for ts, sentence in rows:
                delay = (ts - t0) / a.speed - (time.monotonic() - w0)
                if delay > 0:
                    time.sleep(delay)
                sock.sendto((sentence + "\r\n").encode(), (a.to, a.port))
            print("end of log, looping")
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
