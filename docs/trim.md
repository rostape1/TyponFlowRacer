# Upwind trim: what the model says, and what to test

`tools/trim/` (2026-12-29). Advice from a model, **not yet tested on the water**. Nothing in the app uses it.

**How it works.** `sails.py`: both sails as thin lifting surfaces (vortex lattice), so it knows twist, camber, sheeting
angle and each sail's effect on the other. `speed.py`: adds friction, stall and lost luff suction by strip, then
balances sail force against drag and stability for 1,500 trims per rig; the best is the average of all trims within 2%.
Four hull numbers are fitted to the certificate's beat targets (`hull.json`). `compare.py`: the questions below.

**From the certificate** (ORC, issued 2026-08-13): sailing weight 16,254 kg, wetted area 42.9 m2, main 49.7 m2, jib
58.1 m2, crew 953 kg. **From ORC's Speed Guide** (2026), on the beat:

| TWS | 6 | 8 | 10 | 12 | 14 | 16 | 20 | 24 |
|---|---|---|---|---|---|---|---|---|
| Heel | 2.9° | 5.1° | 10.1° | 14.8° | 19.3° | 20.7° | 22.2° | 22.4° |
| Flat (1 = full power) | 1.00 | 1.00 | 1.00 | 0.97 | 0.94 | 0.84 | 0.68 | 0.61 |
| Reef (1 = all sail; 0.5 = smallest jib, full main) | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 0.51 |

ORC always shrinks the jib before the main: that is its rule, not a finding, so it does not contradict "reef first" below.

**We sail 4-7° past ORC's heel** (BBS 2026 medians). The two tacks differ by 1-3°,
so a sensor zero error explains 1.5° at most; a scale error is not ruled out.

**Checks.** Lift and induced drag within ~5-7% of wing theory. VMG within 2% of the certificate at 6-20 kn and heel within about
3° of the Speed Guide (both fitted, so weak proof; heel was within about 3° before it was fitted, which is better proof).
**Miss:** angle 4-5° wider than the certificate. Every ranking was repeated with ten variants (stability, crew, stall,
friction, luff suction, rolled-luff roughness), one of them soft enough to heel as logged. Trust rankings, not
absolute speeds.

The crew's version, with the on-the-water tests: `static/trim-plan.md`, shown by `static/trim.html` (linked from the Hub). Its
winds are masthead ones, 8% higher than here.

**Not in it:** waves, gusts, forestay sag, real sail shapes, separation bubbles behind the mast.

## Results (VMG against the full 108% jib on the outer track, kn; wind at 10 m)

| Rig | 6 | 10 | 14 | 16 | 20 | 16, 20 heeling as logged |
|---|---|---|---|---|---|---|
| Rolled to 100%, outer | -0.01 | +0.01 | 0.00 | 0.00 | -0.01 | +0.01, +0.01 |
| Rolled to 100%, inner | -0.05 | -0.03 | -0.04 | -0.03 | -0.06 | -0.05, -0.13 |
| Rolled to 90%, inner | -0.07 | -0.03 | -0.03 | -0.02 | -0.05 | -0.03, -0.08 |
| Full jib, one reef | -0.21 | -0.15 | -0.07 | -0.05 | -0.01 | +0.01, +0.12 |
| Genoa 130%, outer | +0.03 | +0.02 | 0.00 | 0.00 | -0.02 | -0.02, -0.06 |

- Differences of 0.01-0.02 are noise. A rough rolled luff (a guess at how much) costs a further ~0.1 kn at every wind.
- **The inner track lost in every variant** and did not point higher: the jib's narrower lead turns more air onto the
  main's luff (its luff load goes from -0.014 to -0.024 at 14 kn; below 0 = backwinded), so the main has to be eased.
- Some backwind belongs to the fastest trims from 14 kn up. It is not by itself a fault.
- The spreaders (1.17 m and 0.73 m, **from photos**) hold an overlapping leech out at 17-21° aloft whatever the track.
  Measure them: this decides the furling question as much as the shrouds do.

## Main (full jib)

Boom angle from the centreline; 1° is ~6 cm of traveller, and its end is ~11°. The range is the model as fitted to
the model heeling as logged. Twist is foot to head.

| Wind | Boom | Twist | Depth |
|---|---|---|---|
| 6-8 | 0° or a touch above | 22-24° | full (11%) |
| 10 | 1-5° | 18-21° | 10% |
| 12 | 3-8° | 17-19° | 10% |
| 14 | 5-10° | 17-19° | 9% |
| 16 | 8-11° | 16-22° | 8% |
| 20 | 11-12° (all the way down) | 19-27° | as flat as it goes |

- **Below ~12 kn: boom up, sheet eased, twisted.** At 8 kn that makes 4.20 against 4.08 with a tight leech.
- **At 12 kn up-and-twisted and dropped are even** (5.09, 5.08).
- **From ~14 kn drop the traveller**, and add twist as it runs out. At 16 kn: up and twisted 5.40, dropped 5.42-5.44
  (heeling as logged 4.28, against 4.71 dropped and twisted). Boom up with a tight leech is worst at every wind.
- Flat against deep sails: -0.04 kn at 8, +0.05 at 16, +0.13 at 20.
- **A deep main heels her more.** Same trim, main 15% deep against 9%: +2.8° and -0.2 kn at 16 kn, +2.8° and -0.5 at 20,
  +1.8° and -0.1 at 12, +0.9° and -0.03 at 8. Boom at 3° instead of 8° at 16 kn: +3° more. Together that is about the 4-7° we
  sail past ORC in a breeze; it does not explain the 5-8° in light wind. (Fullness that has moved aft is not in this.)

## The test log

`static/js/trim-log.js`: a tap writes the time and setting; kept in the phone's localStorage (`typon-trim-log`), sent as
tab-separated text with UTC times to split the Pi's log by. Offline: the service worker keeps the page once it has been
opened on the website over https.
