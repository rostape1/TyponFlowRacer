#!/usr/bin/env python3
"""
Keeps the forecast jobs hourly. GitHub's own timer drops many scheduled runs (gaps of 5 h, Dec 2026), but a run started
directly begins at once. forecast-clock.yml waits half an hour (the wait timer of the environment "forecast-clock", which
uses no machine), then this starts the job that is due, and then the next forecast-clock.

It must never run away: a run that did not wait (no timer set) starts no other, nor does one that sees another waiting.
"""
import json
import subprocess
from datetime import datetime, timezone

CLOCK = "forecast-clock.yml"
JOBS = ("sfbofs.yml", "ndbc.yml")       # tide and wind first. One a time: they share a cache, and the last to save it wins (P32)
DUE_MIN = 55
WAITED_MIN = 20                         # the timer is 30 min; less than this and there is none


def age_min(run, now):
    return (now - datetime.fromisoformat(run["createdAt"].replace("Z", "+00:00"))).total_seconds() / 60


def decide(me, runs, now):
    """me: this run's id; runs: {workflow: its newest runs}. -> the workflows to start, and why."""
    due = [j for j in JOBS if not runs[j] or min(age_min(r, now) for r in runs[j]) >= DUE_MIN]
    busy = [j for j in JOBS if any(r["status"] != "completed" and age_min(r, now) < DUE_MIN for r in runs[j])]
    start = [] if busy else due[:1]
    mine = [r for r in runs[CLOCK] if r["databaseId"] == me]
    if not mine or age_min(mine[0], now) < WAITED_MIN:
        return start, "This run did not wait: is the wait timer of the environment forecast-clock set (30 min)? No next one started."
    if any(r["databaseId"] != me and r["status"] != "completed" for r in runs[CLOCK]):
        return start, "Another one is waiting already: that one goes on."
    return start + [CLOCK], "Started the next one."


def gh(*args):
    return subprocess.run(["gh", *args], check=True, capture_output=True, text=True, timeout=60).stdout


def main(me):
    runs = {w: json.loads(gh("run", "list", "--workflow", w, "--limit", "20", "--json", "databaseId,createdAt,status")) for w in (CLOCK, *JOBS)}
    start, why = decide(me, runs, datetime.now(timezone.utc))
    failed = 0
    for w in reversed(start):           # the next clock first: a forecast job that will not start must not stop it
        try:
            gh("workflow", "run", w, "--ref", "main")
            print("started", w)
        except subprocess.SubprocessError as e:
            failed = 1
            print("could not start", w, getattr(e, "stderr", "") or e)
    print(why)
    return failed


if __name__ == "__main__":
    import os
    raise SystemExit(main(int(os.environ["GITHUB_RUN_ID"])))
