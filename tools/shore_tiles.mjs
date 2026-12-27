// The zoom 14 map tiles along the shore the replay's races pass, as [[x, y]...], for tools/make_trees.py.
import fs from 'node:fs';
import { cityTiles, tileCorner, districtOf } from '../static/js/city3d.js';
const dir = new URL('../static/races/', import.meta.url), seen = new Map();
const walk = o => { if (Array.isArray(o)) { if (o.length >= 3 && o.slice(0, 3).every(x => typeof x === 'number') && o[1] > 37 && o[1] < 38.5 && o[2] < -122 && o[2] > -123) seen.set(o[2].toFixed(2) + o[1].toFixed(2), [o[2], o[1]]); else o.forEach(walk); }
    else if (o && typeof o === 'object') Object.values(o).forEach(walk); };
for (const f of fs.readdirSync(dir)) if (f === 'bbs2026.json' || f.startsWith('trk-')) walk(JSON.parse(fs.readFileSync(new URL(f, dir))));
console.log(JSON.stringify(cityTiles([...seen.values()], 6000, 900).filter(([x, y, d]) => d < 3500 || districtOf(...tileCorner(x, y)) === 'marin').map(t => t.slice(0, 2))));
