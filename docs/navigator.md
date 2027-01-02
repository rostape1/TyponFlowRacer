# Race navigator (Race on the Map)

Routes the boat round the course from what is known now, says when to tack or gybe and why, and shows the route
and our progress on a map. First version, 2026-12-25. **Not for navigation**: it knows the shoreline and the
closed areas in the course file, not depths, piers, moorings or traffic.

## Using it
- **Race** button on the Map, or `#race`; ✕ closes it. It is laid over the Map's own chart (`_raceMode`, `_syncRace` in app.js), stays
  on while other tabs are open, and shows every AIS boat with its name (ships dimmed). Pick the course by its number; the line at the bottom
  says what is planned, *Edit* opens the settings (course, start, wind, boat or a past race) and the reasons.
- **One time slider**: before the start it runs from the start to the finish and puts the boat where the plan has it, over the tide of
  that minute (the hours before and after, mixed: `RaceView.tideMap`, the same files the route uses). *Play* runs it at 300×. In a race it
  looks ahead from now: orange clock with "in 25 min" and a Now button, our real boats faded, back to now after 30 s; the banner always speaks of now.
  The Map's own tide refresh, wind and tide-height layers are off meanwhile (`_mapLayers`), since they only know their own time. The mark list reads the
  course back: check it against the sailing instructions.
- **When we are at each mark**: the marks stand on the time line, moved apart where they would touch. Tap one, or the mark on the map, and the boat and
  the tide jump to that moment. A mark rounded twice goes to the next time round.
- **One track**: the leg being sailed at the time shown is bright and wide, the others pale. Marks are small numbered buttons, red ring to
  port, green to starboard. The map fits the whole course once; after that it is pinch and drag, and a tap on the top bar to come back.
- **Before the start**: set the start time. It is San Francisco's time whatever zone the device is in (`RaceView.at`/`local`);
  away from the course with no start ahead the page says SET THE START, with a Tomorrow button (`_away`, 15 nm). It plans the whole course with the tide of that hour and says which
  side to take first and by how much. Wind: what you type, else measured on board (from 90 min before the start), else the
  forecast. Type other winds to compare. The dotted line is the other side.
- **A long way round** (say, round Angel Island out of the foul tide) is planned only when it wins by more than 10 % of
  that leg; otherwise the short way is, and *Why* gives both times and tides. The first leg's other way is the dotted line.
- **Light air (under 5 kn at the start of a leg)**: a long way round is held against the straighter one in the forecast wind and with 1 and
  2 kn more, and taken only when 5 % faster on average. On 27 Dec 2026, course 5 at 8:00, the city front was 21 min faster to Little Harding
  in exactly the forecast 3 kn and 73 min slower with 1 kn more. The way not taken is dotted, with the difference in time on the map and the rest under *i*.
- **Hardly moving**: a stretch of 25 min or more within 400 m (wind and foul tide even) is drawn as one line and said, not shown as gybes.
- **A leg it cannot plan** is drawn dotted red with the reason: the tide too strong for the wind, or the end of the tide
  forecast. Nothing after it is planned. 8 h of tide are loaded, 16 once a plan runs past that.
- **A way far round in light air** (over 1.5 times the straight line, under 5 kn), or one getting nearer the mark by under 1 kn: mostly drifting about till the wind comes back, which drew a
  loop on the map (27 Dec 2026, 11:00: 14 km sailed for a 6.4 km leg). The plan anchors and then goes nearly straight instead, unless that
  costs over a quarter more time; *What it sees* says what drifting would have won (`patient` in nav-engine.js).
- **Too little wind for the tide just now**: the plan waits at anchor, in half hours up to 5 h, until the leg can be sailed, and the banner
  says for how long.
- **Shore wind**: small arrows with knots at NOAA's stations, tap one for direction and time. With the slider on a later time
  they are off until you tick *Live wind* under Layers; then they are edged in orange and a note on the map gives the time of the reading, for they are not the plan's wind.
- **Map**: pinch and drag (+ and − on an iPad). Tap the words in the top bar for the whole course again; in a race it comes back by itself after 30 s untouched.
- **Layers** (top bar, right): Tide with its colour scale, Forecast wind, and Live wind when the time shown is not now.
- **Forecasts card** (live): tide and wind, each with when it was made, its age and the hours it covers. Green: every hour
  from now (or the start) to the expected finish is there. Red: not loaded, hours missing, too old (tide run over 12 h,
  wind over 6 h), or the start is past the end of the forecast. Top of the page before the start and whenever
  something is red, else under *What it sees*. Hours that did not come are asked for again after 20 s,
  three times, then every 5 min; missing wind every minute. The app never asks the crew for a wind: it is NOAA's HRRR, made hourly (`P56`).
- **After the start** it follows the instruments: a new look every minute, and at once after a tack or a rounding.
- The banner says `TACK NOW` (a clear gain), counts down to a turn the route needs, or stays quiet. The Helm tab
  shows the same line when a turn is due within 5 minutes, live only.
- A mark counts as rounded once we came within 150 m of it and have opened 60 m. *Rounded it* and *Previous mark*
  correct that.

- **City or north, and when to cross**: for a leg through the Gate or along the city front, the time each choice
  costs: stay city side, cross early, cross late, stay north, with the tide met there. Under 20 s apart is called
  level. Also shown before the start.
- **Closed areas**: a tick for each. Ticked, the route keeps out. The south tower and the inside of Anita Rock are
  ticked by default; untick one only when the sailing instructions open it.

## How it decides
`nav-engine.js` searches for the fastest path on each leg (best-first over cells of 40 to 120 m, one set per tack)
with Typon's speeds (*Boat speed*, below), the NOAA tide **at the hour we will be there**, and the wind.
`nav-advice.js` turns that into words.

| Input | Used for |
|---|---|
| NOAA SFBOFS tide forecast (100 m cells near the Gate, about 1 km round it) | the tide along the route, hour by hour |
| Our measured tide (over the ground less through the water) | is the forecast early or late? That moves its clock, by up to an hour. The measured difference itself is only trusted near here, and fades in minutes |
| Wind over the water | a forecast (and a typed wind) is over the ground; the sails and her speeds go by the wind over the moving water. `waterWind` takes the tide off at every place and hour. Our instruments already give it that way and are used as they are, everywhere: allowing for other tide elsewhere was level on 28 past legs and 6 min worse on average, over five starts, on the 29th (a dying wind) |
| Our true wind | a shift from its 20 min mean is assumed to swing back, half in 5 min: tack on a header only if it pays |
| Other boats' AIS tracks | which side of the leg is gaining toward the mark. Any boat that looks like it sails our course |

**What a tack costs**: 10 s under 13 kn true, 14 s to 16 kn, 16 s above. 44 clean tacks of the six September 2026 races: by boat speed
and wind angle 6.5, 7.3 and 11.6 s (medians), by GPS, which also has the slip after a tack, 9, 17 and 16 (means 10, 13, 16;
`tools/tack_cost.cjs`). Short tacks one after the other are not in it: a tack needs 90 s of steady sailing before it to be measured.
It is the ground lost, not the time to be back at speed: that takes about 55 s, but she only falls from 6.3 to 4.5 kn. With the less clean ones
too, 48 tacks: 7, 14 and 11 s (means, GPS; `tools/turn_cost.cjs`).
**What a gybe costs**: 5 s. Only 5 clean ones in the six races: -1 to 9 s by boat speed; `docs/polar.md` has half a boat length, 2 to 3 s.
Under 6 kn we have measured neither: 20 s is a guess.
**The route is the one with the least time in all, turns included** (owner, 2 Jan 2027: "shortest time to finish with the best estimate on cost of
turns"). Before that each turn had to win 25 s more than it cost in a race, 45 in a plan and 120 in light air. `TURN_S` 5 is only for ties: smaller
differences are noise in the search. A plan searches each leg twice, the second time shy of turns, and keeps the quicker. On 34 plans (real
wind and tide): 13 min less in all, 204 turns for 159, up to 2:20 in a race; 4 came out 11 to 49 s slower, about 0.3 %, by the coarse steps.
Sailed by the advice over the six races with instruments (24 legs, both rules at the new turn costs; old rule / new): the wind Typon logged, used
everywhere, 771.2 / 768.8 min and 43 / 51 turns; the same changed by what HRRR says differs between the two places (`FIELD=1`), 773.2 / 770.9. Typon's
own tracks 797.0 and 81 (about 69 tacks and 17 gybes in the whole races). Numbers before 2 Jan 2027 say 127 or 138 turns for her: that count took
every roll downwind for a gybe (R3: 68 for about 6), which also made her tracks 4 min too slow. So about 0.3 % either way: right in kind, small in size. Her log is the wind where she was; far from her track it is a guess.
The two offshore races in `nav_bench` have **no measured wind**: it is worked out from tacks and gybes and jumps 100 deg in minutes (25 Apr 2026, home
from sea: 15 gybes, old rule and new). Judge no rule by them.

**How far out into the foul tide.** Tack back when the tide where you are is worse than the average on this tack by (ground made to
windward per second x cost of a tack / time on the tack). At 4 kn made good and 14 s: 0.3 kn after 3 min, 0.2 after 5, 0.1 after 10.
The search does this by itself, with laylines, shifts and shores. R3's north shore, 2:10 to 2:45 PM: it came out at 800 to 1,100 m, 7 to 9 min;
Typon mostly went 2 to 4 min.

**The city front in the flood** (`tools/city_front.mjs`, Fort Mason to the bridge, 45 half hours of flood, wind 245 to 265). Short tacks between the
100 m line and a fixed distance outside it. With 0.8 kn or more of flood 900 m out: best at 300 to 600 m outside the line in 10 kn, 500 to 600 m in
16 kn, so 400 to 700 m off the shore. 100 m outside costs 1 to 4.5 min over the 25 to 34 min beat (20 tacks and more), 1,000 m mostly 1 to 3 min.
Anything from 300 to 600 m is within about 50 s. There the tide is 0.3 to 0.4 kn worse than inshore: a good moment to turn. In a weak flood (under 0.8) there is no edge to
stay inside of: 500 to 1,300 m are within about 50 s, fewest tacks wins. No other boats, wind shadow or depth in it. Typon's own boards: R3, 4:10 PM,
300 to 480 m (one 760); R1, 1:40 PM, in light wind 660 and 1,110 m.

**Always a pick, and the second route beside it** (the owner, 30 Dec 2026: "a point of view, not either is fine"). The map's dotted line is the best way by another
side of the channel, else 800 m to one side of ours, with the time and turns it would win or lose. `TACK NOW` needs 20 s left after the cost, and 5 s more for each turn it adds to the leg (one it saves counts the other way; until 1 Jan 2027 only the route counted turns. Done for the owner's "fewest tacks", not for speed: on the 29 legs with a forecast 1,120 min and 68 turns with it against 1,134 and 85 in one wind, but 1,134 and 76 against 1,131 and 77 when the wind also differs by place), in at least 4 of 5 what-ifs (tide and wind a little off), on two
looks running, and never within 3 minutes of the last turn. It also says so when the route itself turns now at the shore,
a closed area or the layline. A turn planned for tide or shift within 150 s is not counted down while making it now would
lose more than 15 s.

It keeps 100 m off the shoreline and out of the `zones` in the course file. It gives **no advice**, says why in small letters, and takes the
route off the map when the position, wind or heading is old, when there is no tide forecast for this place and
hour, or when the last route is over 150 s old.

### Shore stations: shown, not steered by
`fetchShoreWinds` asks NOAA for the last hour at six stations, every 5 min. Tested 27 Dec 2026 on the eight past races, factors taken from
the other seven each time: heading for the Gate from over 2 nm off, the wind met there 15 to 60 min later was missed by 6.4 kn going by our own wind,
5.2 with Fort Point's (times 1.6, 20 deg to the right: it stands low under the bridge), 6.5 with a fixed rule and no station. So the page
says what to expect there. **Routing with it was tried and not kept**: the 29 legs took 1,124 min against 1,106 without (that benchmark
knows only the wind where Typon was, so it cannot show a gain well, but it showed none). Pier 1, Oakland, Alameda and Richmond told nothing about the next half hour.
The Golden Gate Bridge's own sensor (ggbc1) stopped in 2012; none report on Alcatraz or Angel Island.

### Wind shifts
A shift is the last 3 min against the 20 min before. The navigator takes all of it to swing back, half in 5 min (`HALF_S`). In the six
September 2026 races more was left (200 looks, shifts of 5 to 45 deg): 64 % after 5 min, 55 % after 10, 51 % after 15; nearly all in R5,
none in R2. What stays is a lasting shift or the wind bending round the land; one boat's log cannot tell them apart.
Tried on 26 Dec 2026 and **not kept**: half of a shift stays, and no tack back within 3 min of a turn. The 29 legs with the real starts,
10 min and 15 min off: 1,119, 1,107 and 1,132 min, against 1,120, 1,107 and 1,113 as it is. Nearly all of the loss is R1 past Alcatraz
and home in April 2026, where a small change in any setting moves the time by 10 min either way.
A map of bends made from the other five races did not guess the wind better (4 races better, 2 worse): off Crissy the wind was 16 to 20 deg
right of its mean in R1 and R5, within 1 deg in R2, R3 and R6. That needs more race days.
**Do shifts swing back? At a fixed spot, yes** (31 Dec 2026, `tools/wind_shift_check.py`, Fort Point station FTPC1, April to October 2025,
noon to 5 PM, 4 m/s and up, 190 to 300 deg): of right shifts of 5 deg and more (mean 8.1) 5.8 deg was given back after 12 min, 6.8 after 24; of left
ones 4.4 and 5.4. No drift through the afternoon either: the median is 235 to 236 deg in every hour. So the swing back stays in the model.
On board in the six races, right shifts of 5 deg and more (mean 12.6) gave back only 2 deg in 10 and 20 min, left ones (13.6) 10 and 14: the boat moves.
R3's first leg shows it: our wind went from 240 to 265 between 2:02 and 2:27 PM, sailing from inside the bridge to Diablo, while the station
stayed at 236 to 239. The wind bent round the land; it did not shift. Not a rule yet: west of the bridge we had more right wind than off Crissy
in R3 and R5, the same in R6, and the opposite in R1's south-westerly morning. A shift the station does not see sticks no better
than one it does (given back after 20 min 7.1 of 12.8 deg, against 7.0 of 13.3). So nothing was changed.
200 m off the land instead of 100 m: 10 min gained in R1 past Alcatraz, nothing on the other 28 legs.

### The forecast's shifts
(1 Jan 2027; the owner: "if wind is forecasted to shift right prefer that side?", and "don't over build on our data on a few forecasts".)
**Yes, it goes to the side the wind will shift to.** The route is searched in the wind of each place and hour, so a coming veer is sailed
right side first by itself: on a 4 nm beat in 14 kn, 20 deg over an hour is worth 3.0 min over going left first, 10 deg 1.9 (`tests/test_nav.mjs` 7e1).
*Why* now says so when 6 deg or more is forecast on the leg, and the plan before the start has a sixth what-if: the shift does not come.

**How far to trust it** was judged on NOAA stations, not on our races. 106 afternoons of 2025 (every second day, April to October; the HRRR run of
19z, 0 to 5 h ahead) at Fort Point, the sea buoy 46026, Alameda, Pier 1 and Richmond (`tools/wind_hindcast.py`, `tools/wind_forecast_check.py`):
- *A change to come, at one place, 1 to 3 h ahead:* at all five, adding the whole forecast change to the measured wind misses by more than adding
  nothing (Fort Point 2 h: 10.9 deg against 9.7; the sea buoy 14.1 against 8.1). Half of it is level or a little worse than none.
- *How the wind differs from place to place, now:* the forecast is right about the direction. Fort Point to the sea buoy 18.7 deg off with its difference,
  60.3 without; to Richmond 20.7 against 53.1. Its differences in strength are no help.

So with our own or a typed wind the route takes **all of how it differs by place and half of how it is to change** (`SHIFT_SHARE`) where the forecast fits our wind (below); before, all of both.
A plan made from the forecast alone still follows it as it is. On the 29 legs half and all are level (median 0.0 min; `FC=1 FIELD=1`: 1,131
against 1,125, all of it one leg of April 2026 that moves 10 min with any setting). These legs had never been run with a forecast before.
**When the forecast does not fit our wind** it is believed less (`trust` in nav-engine.js; the owner agreed 1 Jan 2027, after a made-up 250 deg westerly got
"goes 32 deg left" from a forecast of 14 deg). Same stations, miss in deg with none, half and all of the forecast's difference, by how far it is off:

| Forecast off by | a change to come: none / half / all | from place to place: none / half / all |
|---|---|---|
| 0-15 | 8.3 / 8.2 / 9.6 | 43.1 / 26.0 / 15.0 |
| 15-30 | 10.6 / 11.5 / 14.5 | 46.4 / 30.1 / 22.1 |
| 30-45 | 11.4 / 14.9 / 21.8 | 58.5 / 42.7 / 35.4 |
| 45-60 (19 and 25 days) | 18.4 / 24.2 / 34.5 | 53.6 / 44.3 / 45.3 |
| over 60 (15 and 21 days) | 14.1 / 33.1 / 53.5 | 54.4 / 57.7 / 67.3 |

So its shifts count by half up to 15 deg off, fading to nothing at 30; how it differs by place counts in full to 45, nothing from 60. It fades so that the
advice does not jump. Our side is the 20 min mean, and with instruments the forecast is first put over the water. *Why* says how many degrees the route
counts on, or that the shift is not counted on. Plans made from the forecast itself are not touched.
In our eight races the forecast was mostly within 25 deg, once over 45 (25 April 2026, light air). On the 29 legs it gains nothing: 28 are level, and the sail home
that April day is 18 min and 6 turns worse in the wind as logged, 2.6 min when the wind also differs by place. That leg moves by minutes with any setting, so the
rule was not fitted to it; it rests on the stations. (`FC=1`: 1,138 min against 1,120; `FC=1 FIELD=1`: 1,139 against 1,134.)
**Seen and not built in:** on our eight races the gap between our wind and the forecast's seemed to fade in 40 min (18 deg off an hour ahead against 23; `tools/wind_ahead.mjs`).
At Fort Point, Alameda and the sea buoy that guess was no better or worse, so it may be those few days. The forecast was 2 to 6 kn too light in the six September races
and 1 to 4 too strong on the two April days, and both ways at the stations: no correction. Our measured strength is far better than the forecast's.

A plan made from the forecast follows it as it is. Only a wind we measured or typed is turned and scaled by the forecast's differences (above), at most
40° and 0.6 to 1.6 times: with those limits on a plan, a calm morning stayed calm all day and the last leg waited 4 h for a wind that was there.

### Boat speed
`SPEED` in `nav-engine.js`: her share of the ORC speeds by wind angle and wind, from the six September 2026 races. Upwind she
makes 95 % of the rated ground to windward in 7 kn and 85 % in 16; deep downwind she is slightly above the rating in light air.
Until 25 Dec 2026 it was a flat 90 % up (that was her VMG, used as a speed) and 97 % down, too slow in light air and deep.
Her own track timed with it, 25 legs: 4.3 % off per leg before, 2.2 % upwind and 3.3 % down now (on the races it was fitted to; an
earlier version, each race left out in turn, 3.4 %). Not measured: under 7 kn, over 16, other sails. The vane reads about 4 deg too
deep downwind (nine gybes); the logged tide cost about 15 min more over those legs than the forecast says, or the log reads high.

## How good is it
`node tools/nav_bench.mjs` sails every leg of the eight races that have a tide file twice with the same model of Typon
(polar, logged wind, NOAA tide): once doing exactly what the screen says, from only what was known at each minute,
and once along Typon's own track. Minutes:

| Race | Navigator | Our track | | Race | Navigator | Our track |
|---|---|---|---|---|---|---|
| BBS R1 (ocean) | 245 | 242 | | BBS R5 | 152 | 155 |
| BBS R2 | 59 | 64 | | BBS R6 | 110 | 116 |
| BBS R3 | 180 | 186 | | 19 Apr 2025 | 154 | 161 |
| BBS R4 | 41 | 46 | | 25 Apr 2026 | 179 | 185 |

- **3 % less time than our own route in all, as fast or faster (within 15 s) on 25 of 29 legs**: 1,120 min against 1,154. Typon really
  took about 1,116 on them, so against the real boat it is level, not better. Some of our track's time is turns that never
  happened: the boat rolling on a run reads as a gybe (R3's second leg).
- With the speeds used until 25 Dec 2026, judged by the same corrected boat: 1,157 min, all of the difference on one leg (R1 to Anita
  Rock); on the other 28 the choices are worth the same. Correcting the speeds made the times right, not the choices better.
- **2 Jan 2027** (`SAYS=1`, 28 legs, closed areas as now): the app 1,109 min and 70 turns, Typon's own tracks at the model's speed 1,152 and 138;
  she took 1,113. Big Boat Series alone: 774 against 800 sailed; the two offshore races: 335 against 313, so there it is no guide to follow.
- A plan from the HRRR wind is slow when the wind is under-forecast: R3, R5, R6 had 8, 11, 7 kn at the start in it, and 15.5, 15.4, 11.7 measured
  (median of the race). R1: 7 and 8.4, and that plan was 2 min off.
- **R3, first leg, 2:05 PM: cross at the bridge or stay north** (owner's question). The app said tack at the south tower, then the north
  shore. Sailed by the model from there in the wind as logged, known in advance (it went from 240 to 262 true): stay north to Diablo
  49.3 min, app's route 50.9-52.2, Typon's own track 54.2 (14 tacks against 7-10); she took 55.7. She stayed north, which was right by
  1-3 min in that wind; in the wind of 2:05 alone the two are within 0.6 min. Four tacks too many are about 1 min; the rest of the 5 min is
  where she turned against the shifts and tide, with hindsight. Fewer turns cost little: 6 instead of 10 was 0.6 min slower.
- **30 Dec 2026, with the measured cost of a tack** (`SAYS=1`, 29 legs): the app 1,114 min and 72 turns, Typon's own tracks at the model's
  speed 1,155 min and 138 turns. `TURN_S` 25 instead of 10: 1,115 min, 73 turns, the same on 26 legs; 25 was used till 2 Jan 2027, so that a
  level choice went to the way with fewer turns. R3's first leg: her own track 80.2 min (19 turns), the app 81.1 (5).
- The plan before the start, from the wind just after the gun, against the time Typon took (minutes): R1 236 / 248, R2 68 / 63,
  R3 172 / 184, R4 45 / 47, R5 165 / 156, R6 121 / 119.
- Checks made with the old speeds: starts 15 min off the real ones, 5 % less, 25 of 29; the real tide 20 min ahead of the
  forecast, 4 % less, 26 of 29.
- Knowing the whole wind and tide in advance would save a further 4 %. No boat can.
- **Read it with care**: the model sails and judges both routes, so a wrong tide forecast or polar flatters the
  navigator; the crew in it turns the moment it is told to; there is no traffic, no wind shadow, no waves; and it is
  29 legs on one patch of water.
- The settings hardly matter: 11 other values of six of them came out between 0.4 % better and 2.4 % worse.

`node tools/nav_backtest.mjs [RACE]` replays a race minute by minute; `node tools/nav_compare.mjs` lays the routes beside
real ones:

- Same side of the leg as Typon on 14 of 15 legs that had a clear side, 301 m from our track on average (738 m if
  its route is mirrored); the other boats were 407 m from each other. As most boats on only 4 of 10 legs.
  The comparison helps it a little: it starts on our tack, and some marks are placed where we turned.
- **City, middle or north at the bridge** (`nav_compare.mjs gate`): 179 passages in eight races, 149 of them (83 %)
  through a door it called best or within 20 s of best. Do not read that as proof: most boats go city side, and it
  starts each boat about 1.5 miles before the bridge, where the side is often already chosen.
- **It disagrees with the fleet on the hardest one.** Big Boat Series race 3, out against the flood: Typon and most of
  the racing boats went north. From the start area it says city side, north about 3 min slower, on the forecast tide.
  We cannot tell from tracks who was right. Treat *City or north* as a second opinion until it has been checked on
  the water.
- Its first finish estimate was 4 to 12 % early (with the old speeds).

## Courses
`static/races/courses-bbs2026.json`: `courses[]` with a number, the start, and marks with a side (`P` or `S`);
`zones[]` are closed areas. To add race options, add entries there. `est: true` marks are where Typon turned, not
charted positions. The south tower and Anita Rock zones are the owner's
word, drawn by eye: check them against the sailing instructions.
`bay_shore.json` is the shoreline (`tools/bay_shore.mjs`).

**Offshore** (Lightship, Duxship; from 1 Jan 2027). Buoys as in the YRA mark list (github.com/nkiesel/YRA-Marks); Typon's five
tracks of 2023 to 2026 pass within 50 m of them. Left to port, as Typon did in four of five Lightship roundings: the
sailing instructions decide. Start and finish are where Typon's tracks begin and end, off St. Francis YC.
- **The event's own courses** (from 2 Jan 2027): all 58 of the Big Boat Series 2026, 2 to 77, from RegattaLog's list (tools/bbs_courses.py says from where, what it
  contradicts itself on and which place we took). It is for illustration; the sailing instructions rule. Our six races were courses 62, 30, 34, 10, 19 and 33: fixed marks
  read from the marks both boats rounded, 30 and 10 from the shape and the finish only. The sailed races keep their own marks (`race`), for replays and backtests.
  Windward-leeward courses put the windward mark 1.25 nm upwind of the start in the wind the plan uses (`NavAdvice.place`), until the start; after it, it stays.
- **Anita Rock's closed area was in the wrong place** until 2 Jan 2027: on the event's mark 1, 400 m north-west of the rock, where nearly every boat sails. It is now round
  the light on NOAA's chart (37.8083, -122.4535). The old one hid the 8 to 10 ft shelf off Crissy Field by chance, so that has its own area now (inside the 17 ft line).
  Race 5's course had a mark it did not have (Little Harding: only Typon passed it on that leg) and lacked Anita Rock at the end. Times and backtests above are from before.
- Coverage, from 2 Jan 2027: shoreline 37.60 to 38.12 N, 122.78 to 122.20 W (the old area is unchanged, cell for cell); live tide 37.40 to
  38.12 N, 122.78 to 122.10 W, so both buoys, Berkeley, Richmond and Vallejo are in. NOAA's tide model itself ends near 122.9 W at the Lightship's latitude and has
  nothing at SE Farallon; the wind forecast ends at 122.95 W. So the Farallones do not fit. Until then tide stopped at 122.65 W and
  the shoreline at 122.35 W, which put Berkeley off the map.
- Past races show the whole Bay from Bonita to Berkeley (`BAY` in tools/race_tide.py), not only a box round the track (the April 2025 offshore race keeps its own box).
- Changing the live tide's bounds refetches the whole run (`_grid_changed`), so one run never mixes two grids. Hours missing from a tide are taken as no tide, never
  drawn straight across. Their files had lost a row where
  `int()` cut 79.99999: R1, R3, R6 and April 2026 lay up to 223 m too far south at the north edge. Rebuilt.
- Legs over 12 km are searched in 45 s steps, and in 3 min steps west of Point Bonita (`SEA_LON`, `SEA_STEP`). Before, the search ran out
  and blamed the tide. Steps of 60, 45 and 36 s give the same course time within 2 min, but the sides of the Gate differ by
  about 1 min: read a smaller difference than that as level.
- City side, middle or north at the bridge is worked out for the way out and for the way home, at the tide expected then. When going by
  one of them beats the line the search drew, it becomes the plan (`reroute`).
- It knows no depth and no swell, so the plan says to keep off the Potato Patch in a big swell. It does not route round it.
- Against Typon's two Lightship races with a saved tide: planned 3.9 and 4.2 h, sailed 4.2 and 5.2 h. Forecast wind, and no
  measured waves or sail changes: one check on two races, not a calibration.

## Course and past race go together
A past race has its own course. Choosing another course while one plays goes back to live planning (`_pickCourse`); before 1 Jan 2027 the
old race's track and tide box stayed under the new course. In race mode the tide colours fade out where the forecast ends (`gridOnly` in tidal-flow.js).


**A phone on its side** (landscape, under 500 px high): the same two bars as 44 px strips, one on top and one below with the time line beside the
words, chart between. The app's menu hides until the cross is tapped. Edit puts the set-up at the right.

**The screen says each thing once** (Jan 2027, the owner: "still super busy"). Top bar: close, what comes next, *i*, Layers. Until an hour before the
start it gives the course, its start and the hard leg (`brief().short`) instead of a countdown. Sheet: play, the time shown, where she is going (with the mark's number and colour from the map), next turn,
arrival, boat speed, wind, tide, finish, and the time line. Times have AM or PM, speeds kts (`RaceView.kts`; the engine's words have kn).
Within 15 min of a mark where the spinnaker goes up it says the side: wind over the port side is a *starboard hoist* (`brief().hoists`).
It is 126 px on a phone instead of 304. The drag is our own (`_dragging`): iOS moves a range control only by its knob. Nothing stands on the chart
but what is wrong or not of the time shown ("Old forecast", "Live wind of 8:18 PM"). Looking ahead in a race, the time comes before all that may be cut off (P01).

## The i button: the plan explained
Under the banner, which stays in sight. Written from the live result by
`NavAdvice.brief`, the way a tactician would say it: the race, the hard part (the leg with the most time at stake: long, upwind, against
the tide, light), then a few sentences a leg. Every sentence has a test behind it and is left out when the plan does not show it: an
island's shadow (tide under 55 % of that 1.4 km to the side), a turn not to overshoot (0.4 kn more against us 700 m on), the straight line's worse tide.
Two folds under it: *The numbers behind it* and *How the navigator works* (`NavAdvice.NOTES`, its numbers taken from the settings).
Writing it out showed a plan for tomorrow started from the wind measured now: with more than 90 min to go it is now the forecast for the start.

## Tide and Wind on the map
Ticks under Layers in race mode, either or both. Wind is white arrows pointing where it blows, with knots, for the slider's time, from the same HRRR forecast the
route uses; always white, because colours mean tide. Live only: past races have no saved forecast on the page. No forecast for that time: it says so and draws none.

## Where it runs
In the browser, in a worker (`nav-worker.js`): the Pi only serves the files and the forecast. A look takes 0.2 to
0.5 s on a laptop, and 1.6 to 2.6 s with the processor slowed six times, once a minute. No internet is needed except to fetch a new tide
or wind forecast; the Pi keeps the last one, and pre-warms the fine tide grid for the first 24 h of each run.

**Backup when the Pi or the instruments are down**: open the public website on an iPad or phone with internet, Race
tab, *Edit*, *This device's GPS*, and type the true wind (an entry counts for 45 min; blank uses the forecast). It then
routes on GPS, that wind and the forecast tide, marked BACKUP: no measured tide and no wind shifts. The Pi's own page
cannot use the device GPS, because browsers allow that only over https.

## AI option
Off by default, for races whose rules allow it. *Ask AI* sends the numbers on the screen to Claude, once per press,
through `POST /api/race-ai` on the boat's server, and shows a short opinion marked as AI. It never routes or
changes the advice. It needs internet, the `anthropic` package and a key on the machine that runs
`pi/boat_server.py`; the public website has no key and says so.

```bash
pip3 install --break-system-packages anthropic
nano ~/.typon-ai-key
chmod 600 ~/.typon-ai-key
```

Paste the key as the only line, then restart the server. `ANTHROPIC_API_KEY` works too. Never commit a key.

## Known gaps
- It can aim to clear an island by the bare 100 m, and a lift then turns it at the land: in R1, off Alcatraz, that cost 10 min against our track.
- In under about 5 kn of wind the tide decides nearly everything and times can be far out. It plans on sailing only: no
  anchoring to wait for the tide.
- The long-way-round rule is for the plan before the start; in the race the fastest route is shown.
- Compass deviation is taken from two published headings only (`deviation` in `nav-feed.js`); a full fit needs the
  raw logs. It mostly affects the measured tide.
- No laylines for mark-rounding side, no right-of-way, no wind shadow of boats; of land only what HRRR holds (3 km).
- Not yet tried on the water.

## Down the coast: the Spinnaker Cup

Two courses to Monterey, from the 2026 sailing instructions (amendment 1); 2027's decide. Course 1 straight there, 84 nm; course 2 by Main Ship
Channel buoy R8, left to port, 87 nm. Start off the St. Francis, finish 36°36.51' N between 121°53.38' and 121°53.18' W. Nobody passes between Mile
Rock and the shore. Code: a course with `coast` in `courses-bbs2026.json`.

**What we assumed** (owner, 2 Jan 2027): 1 nm off the land (`offing`), 1.5 nm off Pigeon Point light and Ano Nuevo Island, outside the reef off Pillar
Point (NOAA's chart; the land map, `land_mask.json`, has neither island nor reef). Within 3 km of the finish 300 m. Found inside that margin, the boat still gets a route: on, and out of it by the nearest open water, never within 0.5 nm
of those two points (`soft` and the *rocks* circles). The spinnaker stays up in 25 kn
and a bit, comes down only when much more is forecast (28 here), is hard to get down and has ripped near 25: so a warning from 23, and for 28 a time to
take it down while it is still under 25. Her speeds are not changed for it: we have no data.

| | From | Detail |
|---|---|---|
| Tide to Pacifica (37.61 N) | SFBOFS, as for every course | hours 0 to 8: we are out by then |
| Current south of it | none | no gap in the forecast, so no fault is shown; said once under Keep in mind |
| Wind south of Pacifica | HRRR in its own detail, sea cells only: `fetch_wind.py` -> `data/coast/wind.json` | 0.03 degrees, 48 h. The app's wind points are 10 km apart, so the lee of the Santa Cruz mountains fell between them (3 kn off Santa Cruz, 11 a few miles out, Sun 3 Jan 2027 4 PM). Left out over 6 h old |

**Why no current south of Pacifica.** For a day it was in, from NOAA's West Coast model (WCOFS, 4 km, tides included). The owner, 2 Jan 2027, on a
yellow patch of 1.9 kn off Santa Cruz: "we don't want wrong info", "we can't just pick a number". What the patch was: not the tide (measured at the
buoy: under 0.2 kn), but the model's answer to a gale. It had 40 kn of wind there on 3 Jan at 7 AM, HRRR 26; the patch came six hours later. Wave
buoy 46236 in Monterey Bay is the only one we found that measures the surface current there (15 days to 2 Jan 2027, 360 hours):

| | error, kn | pushed by the wind |
|---|---|---|
| the model as it is | 0.37 | 1.3% of it, 61 degrees to its right |
| the best share of it, 0.25 | about 0.23 | |
| no current at all | 0.25 | measured: 0.9%, 12 degrees |

So no share of it is worth having: what is right there is none, give or take half a knot (measured over 45 days: median 0.2, 95% under 0.55, also
with 20 kn of wind and more). `tools/coast_current_check.py` does it again; another source has to beat "none" in it first. Beware of MBARI's
mooring M1: it measures 20 m down, where the model is too weak, not too strong. Nothing measures it off Pigeon Point, and we have no surface
measurements from May. The shore radars (HF radar, hourly, 2 and 6 km: `ucsdHfrW6` on coastwatch.pfeg.noaa.gov, hfrnet-tds.ucsd.edu) would show the
current there now, not ahead; none of their servers answered from the container. Not HYCOM (`data/hycom/currents.json`) either: its file does not say
what hours it is for.

**In or out** (`inOrOut`): at each headland, how far off our route passes, and the best way that passes 2 nm or more closer in, or 3 nm or more
further out, each to the finish, by the same search. So the longer way and the wind out there are weighed together; the words give both. "Turn for
Monterey" is where the route is furthest to seaward of the straight line from Ano Nuevo to the finish. In the race it is made again every 10 min and
with every new forecast, which says what it changed when that is 1.5 nm or 5 min.

**The search** had three faults that only showed on a leg of ten hours, all found by asking whether a detour or finer steps did better:
- the time still to go was judged by the wind *here*: 20 min too slow in one of three forecasts. Down the coast it is now the best speed the forecast
  holds anywhere (`rest`), so nothing is given up unseen;
- in a lee, steps shorter than a cell never left it: 68 min too slow from off Santa Cruz (`slow`);
- "left or right first" was weighed all the way to the finish each time. Now over the first 2 h (`ahead`).
- the long way is searched in long steps, so a finer look at its first 2 h sometimes found a quicker one: that one is then the route (`begin`).

From five places at three times, steps of 0.7, 1 and 1.4 now agree within 1%. The 68 min showed only in the real wind and current of 2 and 3 Jan
2027: five made-up lees did not bring it out, so `tests/test_coast.mjs` does not guard it.

**Checked against our own four** (2 Jan 2027, `tools/coast_trips.py` and `.cjs`; the tracks stay out of the repo). From the Gate to Monterey, planned with nothing but
the HRRR forecast of that morning:

| | We took | Plan | Off Pillar Point, we / plan | Off Ano Nuevo, we / plan |
|---|---|---|---|---|
| 28 May 2022 | 16.9 h | 15.5 h | 11.2 / 4.3 nm | 16.6 / 14.2 nm |
| 27 May 2023 | 14.0 h | 13.3 h | 3.5 / 1.4 nm | 2.2 / 3.8 nm |
| 25 May 2024 | 11.7 h | 11.8 h | 1.6 / 1.4 nm | 2.9 / 2.7 nm |
| 24 May 2025 | 11.5 h | 11.4 h | 2.3 / 2.1 nm | 2.7 / 2.2 nm |

No number was fitted to these. The tide was in for 2025 only (the archive has no older hours). Sailed by our polar in the wind HRRR gave an hour ahead, our 2025 track would
have taken 18 h: on those two days (2024, 2025) the runs made during the race had 3 to 6 kn where we did 6 kts. At NOAA's buoys over 40 to 80 afternoons (May and June 2022 and 2023)
the newest run is as good as the older ones or better (rms 2.5 to 2.8 kn against 2.5 to 3.8 at 12 h), so the newest still counts; on deck our own instruments do.

**The way home** (`coast.home`, `coast.motor`). The owner, 2 Jan 2027: the engine only where sailing makes less than 4 kn through the water, then 6 to 6.5. So each step
is sailed at 4 kn or more, else under engine at 6.25 (`MOTOR_FAN`); a change between the two has to win 10 min (`SWITCH_S`, our guess). Beside it the time under engine all the way,
because that is what we did: home on 27 May 2024 (14.8 h) and 25 May 2025 (13.2 h) we went nearly straight into the forecast wind: in 2025 six hours within 30 degrees of it, 12 to 18 kn, at 5.5 to 7 kts; the rule gives
15.8 and 15.6 h, the engine alone 13.7. The tide is asked for the hours we can be in the Gate (`_gateHours`), not for the start. *When to leave* plans a start every 3 h, 12 h either side,
those only that end inside the wind and the tide forecast, and does not recommend one that meets 28 kn or more while another does not.

**Inside a closed area** the boat gets the shortest way out of it: in 2023 we passed the Gate inside the one off the south tower, and the plan from there was "no route".

To remember: HRRR's 3 km do not hold a lee of less
than a few miles; swell, kelp and fishing gear are not in it; HRRR reaches 48 h, and only from its 00, 06, 12 and 18 UTC runs.
