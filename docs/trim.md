# Upwind trim: what the model says, and what to test

`tools/trim/` (2026-12-29). Advice from a model, **not yet tested on the water**. Nothing in the app uses it.

**How it works.** `sails.py`: both sails as thin lifting surfaces (vortex lattice), so it knows twist, camber, sheeting
angle and each sail's effect on the other. `speed.py`: adds friction, stall and lost luff suction by strip, then
balances sail force against drag and stability for 1,500 trims per rig; the best is the average of all trims within 2%.
Four hull numbers are fitted to the certificate's beat targets (`hull.json`). `compare.py`: the questions below.

**Checks.** Lift and induced drag within ~5-7% of wing theory. VMG within 2% of the certificate at 6-20 kn (fitted, so
weak proof). **Misses:** angle 3.5-4.5° wider than the certificate; heel 5-8° less than logged. So every ranking was
repeated with ten variants (stability, crew, stall, friction, luff suction, rolled-luff roughness), one of them soft
enough to heel about as logged. Trust rankings, not absolute speeds. Shift its wind speeds down 2-4 kn for real life.

**Not in it:** waves, gusts, forestay sag, real sail shapes, separation bubbles behind the mast.

## Results (VMG against the full 108% jib on the outer track, kn; wind at 10 m)

| Rig | 6 | 10 | 14 | 16 | 20 | 20, heeling as logged |
|---|---|---|---|---|---|---|
| Rolled to 100%, outer | -0.03 | -0.01 | 0.00 | 0.00 | 0.00 | +0.02 |
| Rolled to 100%, inner | -0.07 | -0.03 | -0.03 | -0.03 | -0.08 | -0.18 |
| Rolled to 90%, inner | -0.12 | -0.05 | -0.02 | -0.02 | -0.05 | -0.10 |
| Full jib, one reef | -0.20 | -0.12 | -0.04 | -0.01 | +0.01 | +0.18 |
| Genoa 130%, outer | +0.04 | +0.01 | 0.00 | 0.00 | -0.02 | -0.07 |

- A rough rolled luff (a guess at how much) costs a further ~0.10-0.13 kn at every wind.
- **The inner track lost in every variant** and did not point higher: the jib's narrower lead turns more air onto the
  main's luff (its luff load goes from -0.014 to -0.025 at 14 kn; below 0 = backwinded), so the main has to be eased.
- Some backwind belongs to the fastest trims from 14 kn up. It is not by itself a fault.
- The spreaders (1.17 m and 0.73 m, **from photos**) hold an overlapping leech out at 17-21° aloft whatever the track.
  Measure them: this decides the furling question as much as the shrouds do.

## Main (full jib)

Boom angle from the centreline; 1° is ~6 cm of traveller, and its end is ~11°. The range is the model as fitted to
the model heeling as logged. Twist is foot to head.

| Wind | Boom | Twist | Depth |
|---|---|---|---|
| 6-8 | 0° | ~15° | full (11%) |
| 10 | 2-6° | ~13° | 10% |
| 12 | 4-9° | 13-15° | 9% |
| 14 | 6-10° | 13-18° | 8% |
| 16 | 8-11° | 14-22° | under 8% |
| 20 | 11-12° (all the way down) | 18-26° | as flat as it goes |

- **Traveller first, then twist.** At 16 kn: boom up and twisted 5.36, dropped and tight 5.42 (heeling as logged: 4.10,
  against 4.61 dropped and twisted). Up and tight is worst. Once the traveller is down, add twist.
- Below ~10 kn the two are within 0.02 kn.
- Flat against deep sails: +0.03 kn at 12, +0.06 at 16, +0.14 at 20.
