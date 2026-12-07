# /// script
# requires-python = ">=3.10"
# dependencies = ["websockets>=12"]
# ///
"""Play a recorded NMEA log over ws://<this-mac>:8080/nmea, paced by its timestamps.

The watch reads the Pi's /nmea WebSocket. On the Mac, ./play_logs.sh replays inside the browser
and its /nmea stays silent, so this stands in for the Pi when testing the watch at home.

    uv run firmware/stopwatch/tools/nmea_ws_replay.py ~/Documents/typon-nmea-logs/nmea_2026-09-19_*.txt \
        --start 13:05 --speed 1

Sends one raw sentence per WebSocket message, like boat_server.py. Loops at the end.
Ctrl-C to stop; stopping it is also the way to test the watch's NO NMEA state.
"""
import argparse
import asyncio
import re
from datetime import datetime

import websockets

LINE = re.compile(r"^(\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:[.,]\d+)?)Z?\s+(.*)$")
clients: set = set()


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


async def player(rows, speed):
    loop = asyncio.get_running_loop()
    while True:
        t0, w0 = rows[0][0], loop.time()
        for ts, sentence in rows:
            delay = (ts - t0) / speed - (loop.time() - w0)
            if delay > 0:
                await asyncio.sleep(delay)
            if clients:
                websockets.broadcast(clients, sentence)
        print("end of log, looping")


async def handler(ws):
    if ws.request.path != "/nmea":
        await ws.close(1008, "only /nmea")
        return
    clients.add(ws)
    print(f"client connected: {ws.remote_address[0]} ({len(clients)} total)")
    try:
        await ws.wait_closed()
    finally:
        clients.discard(ws)
        print(f"client gone ({len(clients)} total)")


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("logs", nargs="+")
    ap.add_argument("--start", help="skip lines before this UTC time, HH:MM")
    ap.add_argument("--speed", type=float, default=1.0)
    ap.add_argument("--port", type=int, default=8080)
    a = ap.parse_args()
    rows = load(a.logs, a.start)
    if not rows:
        raise SystemExit("no timestamped lines found")
    print(f"{len(rows)} lines, {rows[0][1][:20]}…  serving ws://0.0.0.0:{a.port}/nmea")
    async with websockets.serve(handler, "0.0.0.0", a.port):
        await player(rows, a.speed)


if __name__ == "__main__":
    asyncio.run(main())
