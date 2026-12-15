// The parity fixture for ReplayCore's tests: a slice of a race as the app gets it (static/races/vision/<race>.json,
// from tools/make_vision.py) and what the 3D page's own stateAt (static/js/sailboat3d.js) says at times between
// its frames. ReplayCore must agree, so the app cannot drift from the page (pitfall P20).
//
//   node visionos/ReplayCore/make_fixture.mjs <vision race.json> <regatta file in static/races> <seconds> > fixture.json
import fs from 'fs';
import vm from 'vm';

const root = new URL('../../', import.meta.url);
const read = p => fs.readFileSync(new URL(p, root), 'utf8');
const SB = await import('data:text/javascript;base64,' + Buffer.from(read('static/js/sailboat3d.js')).toString('base64'));
const RaceTracks = vm.runInNewContext(read('static/js/race-tracks.js') + ';RaceTracks');

const [visionFile, regattaFile, secs] = process.argv.slice(2);
const doc = JSON.parse(fs.readFileSync(visionFile, 'utf8'));
const reg = JSON.parse(read('static/races/' + regattaFile));
const race = reg.races.find(r => r.id === doc.id);
const boats = SB.prepareRace(race, reg.fields).filter(b => b.pts.length);
const { t0 } = doc.replay, t1 = t0 + Number(secs);
// the slice: each track's frames up to t1
doc.replay.t1 = t1;
doc.replay.boats = doc.replay.boats.map(b => ({ ...b, frames: b.frames.slice(0, Math.floor((t1 - t0) / b.dt) + 1),
    ...(b.wind ? { wind: b.wind.slice(0, Math.floor((t1 - t0) / b.dt) + 1) } : {}) }));
const expected = [];
boats.forEach((b, i) => {
    for (let t = t0 + 7.3; t < t1 - 10; t += 13.7) {
        const s = SB.stateAt(b.pts, t, b.own ? 10 : 45, RaceTracks.GAP_BREAK_S);
        if (s) expected.push({ boat: i, t, lat: s.lat, lon: s.lon, hdg: s.hdg || 0, heel: s.heel || 0, boom: s.boom, jib: s.jib, spin: s.spin ?? null });
    }
});
process.stdout.write(JSON.stringify({ race: doc, expected }));
