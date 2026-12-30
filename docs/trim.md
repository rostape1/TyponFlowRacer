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

## With the main we have (2026-12-29)

The owner: the main is already as flat as it goes, and dropping the traveller further makes it flog. The model agrees:
with the main held at 12-14% deep (**a guess until measured**) and its luff load kept above -0.015 (**our threshold for
flogging**), the boom stays near the centreline; a flat main gets it 6-7° down first. The "Main" table above is therefore
for a sail that can be flattened. VMG as ORC heels / heeling as logged, wind at 10 m:

| Main, full jib | 12 | 14 | 16 | 18 | 20 |
|---|---|---|---|---|---|
| Deep, full | 5.08 / 4.47 | 5.24 / 4.40 | 5.32 / 4.03 | 5.25 / 3.33 | 5.00 / - |
| Deep, 7% reef | 4.99 / 4.47 | 5.20 / 4.51 | 5.31 / 4.33 | 5.33 / 3.87 | 5.22 / - |
| Deep, 14% reef | 4.98 / 4.49 | 5.21 / 4.58 | 5.33 / 4.53 | 5.40 / 4.27 | 5.36 / 3.75 |
| Deep, 22% reef | 4.90 / 4.47 | 5.17 / 4.60 | 5.31 / 4.64 | 5.40 / 4.54 | 5.42 / 4.25 |
| Deep, 30% reef | 4.82 / 4.46 | 5.13 / 4.62 | 5.31 / 4.68 | 5.41 / 4.67 | 5.46 / 4.52 |
| Flat (7-9%), full | 5.10 / 4.58 | 5.32 / 4.68 | 5.44 / 4.67 | 5.49 / 4.49 | 5.49 / 4.07 |

If some flogging is allowed, the reef's gain is smaller (14% reef, heeling as logged: +0.14 at 16, +0.26 at 18). Rolling
the jib gave nothing with the deep main either.

**A 150% genoa** upwind: +0.05 kn at 6, +0.02-0.04 at 8-12, nothing from 14. With hull friction raised 80% to stand for
chop (no pitching in it): +0.10 at 6, +0.09 at 8, +0.05 at 10. **Reaching is not modelled:** a try came out 0.3-1 kn above
ORC's speeds and nonsense at 150%, so the card's reaching line is an estimate from sail area. The certificate lists one
headsail size, 58.1 m2 (the 108% jib).

**In chop** (hull friction x1.8) the first reef still comes out even or ahead from about 17 at 10 m, 18 on the instruments:
as ORC heels, no flogging, 4.46 -> 4.75 at 18; with flogging allowed 4.78 -> 4.81. No pitching in the model, so for racing
the advice is later than the model's: **first reef at 20 kn TWS on the instruments with lulls above 18.** The gain in flat
water from a 14% reef at 19 on the instruments is 0-0.25 kn, from our 21% one (below) 0-0.35, and 0.1-0.6 at 22, depending on
how much she heels and how much flogging costs; at 15 the 21% reef loses 0.07.

**New main?** Against the best use of the old one, a flat main is worth 0.08 kn at 15 on the instruments, 0.11 at 17, 0.09
at 19, 0.16 at 22: about 5.5 min over Big Boat Series 2026 (15 min on a high guess), and the reef 3.5 min. Neither changes
a place (`tools/upwind_losses.py`, [polar.md](polar.md) section 11). The main is thick dacron, 7 seasons in San Francisco;
the jib is a NorthLam laminate in better shape. Next step: a photo up from under the boom, then a sailmaker.

**Main depth from a photo** (owner's, first reef in, from the boom end; the photo is not in the repo). Camera placed from the
masthead, spreader roots, gooseneck and boom end (2-13 px error), then the dark stripe's sag from its chord: about **17%,
range 14-21%**, deepest at 33-46% of the chord. The range is the unknown chord there (2.8-3.8 m) and the spreader heights.
The wind and how hard the sail was pulled on are unknown, and the cloth was wrinkled, so this is not yet the depth she
races at. The model's libraries stop at 14%.

**Second photo, full main, upwind** (from the stern, IMG_0058; wind unknown, a clip that looks like the same day is called light
wind by the owner). `tools/trim/photo_depth.py`: camera from masthead, spreaders and backstay (5-6 px error; lens and place held to
what is possible). Dark stripe, 10.3 m above the boom: **about 15-20% deep at 40% of the chord**, by the assumed chord there
(2.6-2.0 m); its chord 26-46 deg off the centreline. A seam at 4.6-5.0 m gives 8-11% and 7-17 deg, but only with its back end
20-30 deg low, which is not believable: do not use the seam's numbers beyond "fuller and more open above than below". So two photos
agree on a deep upper main (17% in the first). Neither was taken in a known breeze with everything pulled on, which is what
decides a recut. Here the top is well open (15-30 deg), unlike the August photo from the bow: the tight leech is not always there.

**Third photo, from under the boom** (full main, passing under a bridge, wind unknown). Looking nearly straight up, a level
section shows close to its true shape, so no camera solve: sag over chord read straight off is **16-18%** at the same stripe,
deepest near 40% (its back end is faint, two readings; the camera's tilt is not corrected, allow 14-20%). The stripe's chord is
roughly 20 deg open from the boom. Three photos agree on about 17%; trim and wind still unknown. Best angle to repeat in 15+ kn.

**Fourth photo, under the boom, whole stripe in view, "light wind" (the owner):** `tools/trim/photo_depth_boom.py`. **18-19% deep at
41% of the chord**, chord 2.7-2.9 m found from the photo, not assumed; stripe about 26 deg open from the boom. Rig fit 11-12 px of
1500, lens and spreader lengths uncertain: allow 16-21%. **Best estimate of the four: about 18% in light wind.** With this chord the
stern photo reads 14-15%, the low end of its range. The main has ribbons at the batten ends; here they stream.

**Clip in a breeze** (owner's, 23 Aug 2024, full main, wind and course unknown, seen from aft and to leeward): the lower main shows its
leeward face and the top its windward face, so the top is well open; the sail is smooth, nothing flogs. The jib's back fifth turns
in (a hooked leech, or only the light). No depth: the stripe is hidden. Not measured.

**Creases** (owner's evening photo from the boom end, full main, wind unknown): short folds in a band from the tack up along the join
with the clew's panels, as in the stern photo (and the reefed sail was wrinkled too); the luff is pulled into points at the slides, so the halyard or
cunningham was slack; the red telltale at mid height streams. To be tested: tighten the halyard until the points go. Folds
that stay are in the cloth or the seam: for the sailmaker. Stripe cut off by the frame, so no depth.

**Our reefs, from the same photo** (positions along the mast, scaled by the spreaders and masthead): the head of the reefed
sail is 13.2-13.7 m above the boom, so the reef in the photo takes about **3.5 m (21%)**, not the 2.4 m assumed above; the
next reef eye is 3.5-4 m higher. The 22% rows are therefore the ones for our first reef. To be checked with a tape.
A photo of the full main from off the bow agrees: leech patches 3.5-3.8 and 7.0-7.4 m above the boom.

**Light wind** (deep main, full jib, boom under 4° off, VMG at 6 / 8 / 10 at 10 m by foot-to-head twist): 3-8° 2.97 / 3.83 / 4.42;
8-13° 3.06 / 3.93 / 4.48; 13-18° 3.25 / 4.13 / 4.71; 18-22° 3.29 / 4.17 / 4.74; 22-25° 3.31 / 4.17 / 4.74. So a tight leech
costs 0.3 kn and anything over about 15° is even. A light-wind photo from astern shows roughly 30-40° at half to three
quarters up (rough: view angle and girths guessed). The owner: off the wind, not close-hauled.

**Close-hauled (photo and clip from the bow, 16 Aug 2025, wind unknown):** the main's outline stands 0.67 m to leeward of the
mast at the lower spreader and 0.33 m at the upper one (scaled by the spreaders, 1.17 and 0.73 m, themselves from photos;
allow 0.1 m). For a main 10-14% deep that is a chord 2-11° off the centreline at the lower spreader and 0-12° at the upper:
**little or no twist between them.** The model wants about 18-24° foot to head in every wind and has a tight leech with the
boom up as the worst setting. So the lead for upwind is a leech that is too tight, not too open. To be tested: sheet eased
until the top ribbon streams, traveller up to keep the boom where it was.
Deep main (over 11%), boom under 5° off, twist 3-10° against 15-25°, VMG as ORC heels / as logged: at 6 3.15 / 3.08 -> 3.31 / 3.24;
at 10 4.59 / 4.09 -> 4.75 / 4.34; at 12 4.89 / 4.00 -> 5.08 / 4.52; at 14 4.97 / 3.59 -> 5.28 / 4.49, heel 2-4° less from 12 up.

**How far to trust the twist numbers (2026-12-30): not far.** Nothing in the fit checks twist. By twist 3-8° / 18-24°, any main,
at 8 at 10 m: 4.10 / 4.19; **with the assumed stall limits removed 4.33 / 4.29**, so the light-wind answer is the stall limit.
At 14 with the boom free: 5.30 / 5.31, so twist and dropping the boom do the same job there; the large gains above come only
from holding the boom under 5° off. A boat that cannot heel and the same wind at every height change the ranking little (the
last only partly tested: the libraries keep the gradient). No library has the jib's twist under 18°. Hence the card: start
parallel, ease by the ribbon, expected gain unknown, 0-0.15 kn.

`TRIM_OUT=<dir> python3 tools/trim/reef.py` prints every number in this section (about a minute once speed.py lib has run;
its first run adds its own libraries).

## The test log

`static/js/trim-log.js`: a tap writes the time and setting; kept in the phone's localStorage (`typon-trim-log`), sent as
tab-separated text with UTC times to split the Pi's log by. Offline: the service worker keeps the page once it has been
opened on the website over https.
