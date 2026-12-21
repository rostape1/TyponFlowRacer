// Typon's lines as JSON, for the Blender script (tools/build_boat.py runs this and reads stdout).
// The tables have one copy, TYPON_LINES in static/js/sailboat3d.js; this only prints them, with the
// attachment points computed from them. No arguments, no dependencies (it needs no three).
//
//   node tools/boat_lines.mjs > lines.json
import fs from 'fs';

const SRC = 'static/js/sailboat3d.js';
const root = new URL('..', import.meta.url);
// static/ has no package.json, so import the browser module from its source rather than its path
const SB = await import('data:text/javascript;base64,' + fs.readFileSync(new URL(SRC, root)).toString('base64'));

process.stdout.write(JSON.stringify({ lines: SB.TYPON_LINES, anchors: SB.typonAnchors(), anchorNames: SB.ANCHOR_NAMES, swan: SB.typonSwan(), source: SRC }, null, 1) + '\n');
