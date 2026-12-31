// Writes static/crew/races.js, the list shown until the Sheet is connected, from FIRST_RACES in Code.gs.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { runCodeGs } = createRequire(import.meta.url)('./fake-google.js');
const g = runCodeGs(readFileSync(new URL('./Code.gs', import.meta.url), 'utf8'));
const list = g.FIRST_RACES.map(([start, end, name, course, note, show, entry = '', nor = '', si = '']) => ({ start, end: end || start, name, course, note, entry, nor, si, off: show === 'not racing' }));
writeFileSync(new URL('../../static/crew/races.js', import.meta.url),
  `// Made by tools/crew/make_races.mjs from Code.gs. Do not edit.\nwindow.CREW_RACES = [\n${list.map((r) => '  ' + JSON.stringify(r)).join(',\n')}\n];\n`);
