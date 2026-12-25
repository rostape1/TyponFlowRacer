# In-race navigator for Typon: plan

Read-only; nothing changed. **[measured]** = I computed it today from repo files. **[unverified]** = needs checking. No memory notes used.

**"Check roses":** I read this as wind/current roses, meaning direction and strength at a glance. It could be "check routes" or "currents". Question 1 below.

## Verdict
Much of this exists, and an owner-approved spec already covers the first step: `docs/superpowers/specs/2026-12-21-laylines-design.md`, Part 2 "the boat", not started. Three findings shape the plan:

1. **The existing router cannot tack properly near the Gate.** Steps there are 60 s (`route-worker.js:276`) and a tack over 60° costs 60 s (`:446-451`), so its speed is zero and the option is dropped. In a 5 nm beat it pinched at 30° to tack in exactly 60° turns: 58 min, against 50 min outside that zone **[measured, synthetic wind, no land]**. It also counts "arrived" at 1 nm (`:283`), useless for marks.
2. **Our own current measurement goes stale in about 10 minutes** (section 2).
3. **No course-number table is in the repo**, only mark positions.

## 1. Data on board

| Input | Rate and quality | Offline |
|---|---|---|
| GPS, heading, heel | ~1 s; heading and heel 20 Hz | yes |
| Boat speed / apparent wind | ~2.2 s / ~4.7 s (`docs/helm.md`) | yes |
| AIS: position, SOG, COG, sometimes heading | exported at ~30 s, gaps to ~2 min; raw rate **[unverified]** | yes (VHF) |
| SFBOFS current, 48 h | hourly, ~200 m | yes, pre-warmed |
| SFBOFS Golden Gate, ~100 m | hourly | **no**: on demand only; add to `boat_server.py:996` |
| Wind forecast | points ~7-8 nm apart: a trend, never a side | cached |
| Shoreline | 222 m cells (`docs/land-mask.md`) | yes |
| Depth chart, restricted zones | **missing**; live depth only | n/a |

**Traps**
- `nmea-store.js:248` builds wind direction from raw magnetic heading and uncorrected wind angle, and `$IIMWD` overwrites it in turn (`:164`). The 15.1° variation is only in Python (`build_polar.py:29`). Never use `state.twd`; use `HelmLogic.chain()` plus true heading.
- On starboard tack the paddlewheel reads ~6% high at 6.5 kn. Compass deviation is up to 4.3°, leeway 1-8° (`docs/polar.md` §2). Uncorrected, all of these look like current. `chain()` corrects speed and leeway, but the deviation curve must be ported to JS.

## 2. Current: forecast against measured
Current = GPS velocity minus corrected water velocity along heading plus leeway. `race_tracks.py:142` does this after the race, with a centred mean that sees the future; live needs a trailing one.

Six BBS races against NOAA's nowcast **[measured]**:
- Typical error is 0.29-0.53 kn. One scale factor barely helps, except in R4 (0.40 to 0.34).
- On Saturday (R4, R5) the water fitted best 30-40 min ahead of the model. Other days: 0-20 min.
- Best weight for our latest error when predicting ahead: **0.5 at 5 min, 0.2 at 10, about 0.1 or less from 15**. At full weight it is worse than the forecast alone from 10 min on.

**Blend:** forecast, plus a cautious day-level time shift, plus a local offset fading over ~7 min or ~0.5 nm (the data cannot separate time from distance).

**Real or sensor?** A real difference keeps its compass direction through a tack; a sensor error turns with the boat. Show "unconfirmed" until both tacks agree within ~10 min. In R4 the along-heading error was −0.31 kn on one tack and +0.03 on the other, so this matters.

**Rivals** add only weak evidence on current, because their water speed is unknown.

## 3. Wind and fleet
- **Own shifts:** corrected direction against 5 and 20 min means. Under ~5° is noise. Call a shift persistent only after ~10 min or if the fleet agrees.
- **Fleet lifts:** each rival's COG by tack, minus the current field. The bisector of its two tacks gives a wind direction.
- **Sides:** extend `aheadWind` (`ahead.js:15`) to compare gains left and right over 5-10 min, against each boat's earlier rate.
- **Limits:** only Wowla (all races) and Frequent Flyer (R6) are identified rivals. The other 63-98 tracks per race include ferries. The R5 review could not separate pressure from current. Report "right gaining, 5 boats", never a cause.

## 4. Routing
- **Keep** the passage router. **Add** a leg solver in the same worker: 30 s steps, keeping the best point per 100 m cell *and tack*, through the remaining marks with rounding sides.
- **Polar:** ORC × ~0.90 upwind and ~0.97 downwind (logs: 88-93% and 94-100%), not the 95% default.
- **Tack cost by wind:** 7.5 / 11 / 16 s at 10-13 / 13-16 / 16+ kn (`polar.md` §6). The game's 74-tack median is 37 m (`sail.js:29`).
- **Safety:** land buffer, hand-drawn no-go zones, live depth alarm. Always labelled "not for navigation".
- **Runs on the phone or iPad**, with the Pi only serving files. Replan every 60 s and after a tack, rounding or 5° shift. The old engine took ~0.4 s per run on this server; iPad speed **[unverified]**.
- **Stability:** rerun with current ±0.4 kn and wind ±5-10°. Advise only if most runs agree, the gain beats 20 s and twice the tack cost, and it holds for 3 replans. No reversal for 3 min unless at a layline or the shore.

**Worked example: beat out under the bridge**, ~4.7 kn made good through the water, 2 kn stream (arithmetic, not a forecast):

| | Speed made good | Minutes per nm | Saved by 0.5 kn better water |
|---|---|---|---|
| Flood | 2.7 kn | 22 | **~3.5 min** |
| Ebb | 6.7 kn | 9 | ~0.6 min |

- **Flood:** side choice matters. Look for weaker water near the shore, cross where the stream is narrowest, and limit tacks.
- **Ebb:** stay in the strongest stream, sail the shifts, and tack early for the mark because the tide carries you past the layline.
- **Cautions:** the model's 0.4 kn error is nearly as big as the prize. In R1 short-tacking the city front, possibly for tide relief, cost most of 5.7 min in light air.

## 5. Screens
**Helm tab** (`static/js/helm.js`, `helm-logic.js`; `test_helm.mjs` covers calibration, rules, stale data and old-iPad syntax). Keep the single instruction. Add **one line below it**, blank when there is nothing worth saying:
- `TACK in 1:20`
- `HOLD · right has less flood · ~40 s · fair`

**New "Race" tab** beside Helm (`index.html:24`, `app.js:2879-2906`):
- marks in order with sides, next mark highlighted, laylines, preferred course as a band rather than a thin line, Typon and rivals
- a strip with forecast and measured current, wind shift, and data ages
- black on white, large type

**Stay quiet** when data is stale, within 60 s of a tack, near a rounding, on a reach, or when runs disagree.

## Entering the course
1. Before the event: `static/races/courses-<regatta>.json`, per number: ordered marks, side, start, finish, source, checked or not. Use unique mark keys: codes 1, 8, 9 and 19 repeat in `marks-bbs2026.json`.
2. On the water, offline: pick regatta and number, **read the list back**, confirm. Forward/back buttons always available.
3. Temporary or moved marks: bearing and distance from the committee boat, a map tap, or "we are at the mark". R2 and R4 used mostly temporary marks, so this is essential.
4. Later, the Pi shares one entry across devices.

**Source:** Attachment C of the sailing instructions. The spec cites a 2016 copy you sent; it is not in the repo. Search results list 2021-2024 versions on yachtscoring.com, which I could not open. A 2022 amendment reportedly sets rounding direction by pennant, so the picker needs that field **[unverified]**.

## 6. Validation
**Demo race: R1**, which went out under the Gate, passing B3 at 28 m, Four Fathom Bank at 7 m and North Channel 1 at 12 m **[measured]**. R3 second.

Replay with only data known at that moment. Repo tracks and tides leak the future (centred means, nowcasts), so final tests need the raw logs on your Mac and archived forecasts, if NOAA still holds them **[unverified]**.

**Metrics:** did the advised side gain for the fleet; predicted against actual gain; flips; advice per leg; comparison with "laylines only".

**Reject if:** it does not beat laylines only, confident calls are right under ~60% of the time, it flips more than once per 10 min, or any route crosses land. Six races can disprove it, not prove it.

## 7. Rules
I could not open the rulebook. Per search summaries, rule 41 allows information freely available to all boats, and World Sailing Case 120 reads that as free of charge and easily obtained. Events do change rule 41 (52 Super Series 2026 does).

**Check in the documents:** 41(c) and (d), Case 120, and the event's notice of race, sailing instructions and class rules on internet, AIS and phones. Ask the committee whether our own processed current site counts. Own instruments and onboard computing look lowest-risk. **Anyone ashore (or Claude) sending courses or advice during a race looks like outside help**; load everything before the start.

## 8. Phases

| # | What you would see | Files | Tests | Size / main risk |
|---|---|---|---|---|
| **1** | Race tab playing R1: course, next mark, laylines, tack countdown there and on Helm; then live | new `race-course.js`, `race-view.js`, `courses-bbs2026.json`; `helm.js`, `app.js`, `index.html` | new `test_race_course.mjs`; `test_helm.mjs` | M / wrong course or 15° wind error |
| 2 | "Tide: forecast 1.2, measured 0.7, confirmed" | new `current-meter.js`; `build_polar.py`, `boat_server.py` (Gate pre-warm) | synthetic sensor errors, both tacks | M / calibration |
| 3 | Lifted or headed; which side is gaining | new `fleet-wind.js` | known synthetic shifts; R5 | M / few known rivals |
| 4 | Preferred course on the Race tab, marked experimental | new `leg-router.js`; fix `route-worker.js` tack | offline fixtures (`test_route.mjs` needs internet) | L / false precision |
| 5 | Report card for six races, then silent logging for one regatta | new `tools/nav_backtest.mjs` | no-future-data check | M / small sample |
| 6 | Side and tack advice on Helm, only if 5 passes | `helm.js`, new `nav-advice.js` | flip and quiet rules | S / distraction |

**Do phase 1 first.** It is useful without trusting any routing, matches the agreed spec, and everything else needs the course. The demo needs a small feed from the race files, because the logs are not in the repo. `laylines.js` is written for the old iPads, but `course.js` and `sail.js` are not, so move rounding detection into the new file.

## Decisions only you can make
1. What did "check roses" mean?
2. Can you supply the latest Attachment C, or the 2016 copy again? Which event is first?
3. Is R1 right for the demo?
4. Will you ask the race committee about rule 41, or should I draft the question?
5. Is advice for the helm, or only for the tactician on the Race tab?
6. How close to shore may it route, and at what depth?
7. Which rivals' MMSIs do you know (Feather, Tangaroa, Jarlen)?

### Critical files
- /home/user/typonflowracer/static/js/helm.js
- /home/user/typonflowracer/static/js/laylines.js
- /home/user/typonflowracer/static/js/route-worker.js
- /home/user/typonflowracer/static/js/app.js
- /home/user/typonflowracer/docs/superpowers/specs/2026-12-21-laylines-design.md

**Sources (search summaries only, pages not opened):** [Case 120](https://www.racingrulesofsailing.org/cases/120), [2024 BBS sailing instructions](https://yachtscoring.com/event_documents/16418/2024_RBBS_SI.pdf), [2022 BBS amendments](https://luiz.yachtscoring.com/event_documents/15026/22_RBBS_SI_Final_Amend_1_2_3_4._5_docx.pdf), [52 Super Series 2026](https://www.transpac52.org/wp-content/uploads/2025/11/52-Super-Series-NoR_SI-2026-reducedfs.pdf)
