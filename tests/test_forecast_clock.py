"""The forecast clock: what it starts, and that it cannot run away. Fake gh, no network."""
import json
import os
import sys
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".github", "scripts"))
import forecast_clock as C  # noqa: E402

NOW = datetime(2026, 12, 27, 12, tzinfo=timezone.utc)
bad = 0


def ok(name, cond, got=""):
    global bad
    bad += not cond
    print(("ok   " if cond else "FAIL ") + name, "" if cond else got)


def run(i, mins, status="completed"):
    return {"databaseId": i, "createdAt": (NOW - timedelta(minutes=mins)).strftime("%Y-%m-%dT%H:%M:%SZ"), "status": status}


def go(clock, tide, buoys):
    return C.decide(1, {C.CLOCK: clock, "sfbofs.yml": tide, "ndbc.yml": buoys}, NOW)[0]


ME = run(1, 31, "in_progress")
ok("both due: the forecast, then the next clock", go([ME], [run(5, 61)], [run(6, 200)]) == ["sfbofs.yml", C.CLOCK])
ok("half an hour later: the buoys", go([ME], [run(5, 31)], [run(6, 200)]) == ["ndbc.yml", C.CLOCK])
ok("nothing due: only the next clock", go([ME], [run(5, 31)], [run(6, 10)]) == [C.CLOCK])
ok("one still running: not the other beside it (one cache)", go([ME], [run(5, 3, "in_progress")], [run(6, 200)]) == [C.CLOCK])
ok("a run stuck for hours does not block", go([ME], [run(5, 300, "queued")], [run(6, 10)]) == ["sfbofs.yml", C.CLOCK])
ok("never run before", go([ME], [], []) == ["sfbofs.yml", C.CLOCK])
ok("no wait timer: no next one, or it would go round without end", C.CLOCK not in go([run(1, 0.5, "in_progress")], [], []))
ok("not in the list: no next one", C.CLOCK not in go([], [], []))
ok("another waiting: no second chain", C.CLOCK not in go([ME, run(2, 5, "waiting")], [], []) and C.CLOCK not in go([ME, run(2, 5, "pending")], [], []))

# a day of it: hourly tide and wind, hourly buoys, one chain, however many backup runs GitHub's timer adds
runs, t, nid = {C.CLOCK: [], "sfbofs.yml": [], "ndbc.yml": []}, NOW, 10
def add(w, at, status):  # noqa: E302
    global nid
    nid += 1
    runs[w].append({"databaseId": nid, "createdAt": at.strftime("%Y-%m-%dT%H:%M:%SZ"), "status": status})
add(C.CLOCK, t, "waiting")  # noqa: E305
most = 0
for step in range(24 * 60):
    t += timedelta(minutes=1)
    for w in C.JOBS:
        for r in runs[w]:
            if C.age_min(r, t) >= 2:
                r["status"] = "completed"
    if step in (17, 400, 401, 900):                 # GitHub's timer gets through, and nothing holds it back
        add(C.CLOCK, t, "waiting")
    for r in list(runs[C.CLOCK]):
        if r["status"] == "waiting" and C.age_min(r, t) >= 30:
            for w in C.decide(r["databaseId"], runs, t)[0]:
                add(w, t, "waiting" if w == C.CLOCK else "in_progress")
            r["status"] = "completed"
    most = max(most, sum(r["status"] == "waiting" for r in runs[C.CLOCK]))
def gap(w):  # noqa: E302
    a = [datetime.fromisoformat(r["createdAt"].replace("Z", "+00:00")) for r in runs[w]]
    return max((y - x).total_seconds() / 60 for x, y in zip(a, a[1:]))
ok("a day: tide and wind at most 90 min apart, no more than 25 runs", gap("sfbofs.yml") <= 90 and len(runs["sfbofs.yml"]) <= 25, f"{gap('sfbofs.yml')} {len(runs['sfbofs.yml'])}")  # noqa: E305
ok("a day: buoys the same", gap("ndbc.yml") <= 90 and len(runs["ndbc.yml"]) <= 25, f"{gap('ndbc.yml')} {len(runs['ndbc.yml'])}")
ok("a day: chains fold into one", most <= 3 and sum(r["status"] == "waiting" for r in runs[C.CLOCK]) == 1, str(most))

# through main(): a job that will not start does not stop the chain, and the run goes red
calls = []
def fake(*a):  # noqa: E302
    if a[0] == "run":
        n = datetime.now(timezone.utc) - timedelta(minutes=31)
        return json.dumps([{"databaseId": 1, "createdAt": n.strftime("%Y-%m-%dT%H:%M:%SZ"), "status": "in_progress"}] if a[3] == C.CLOCK else [])
    calls.append(a[2])
    if a[2] == "sfbofs.yml":
        raise C.subprocess.CalledProcessError(1, "gh", stderr="HTTP 500")
    return ""
C.gh = fake  # noqa: E305
ok("a forecast job that will not start: the chain goes on, the run is red", C.main(1) == 1 and calls == [C.CLOCK, "sfbofs.yml"], str(calls))
yml = open(os.path.join(os.path.dirname(__file__), "..", ".github", "workflows", C.CLOCK)).read()
ok("the workflow waits, may start runs, and is one at a time", all(x in yml for x in ("environment: forecast-clock", "actions: write", "group: forecast-clock", "cancel-in-progress: false")))
sys.exit(bool(bad))
