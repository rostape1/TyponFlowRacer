#!/usr/bin/env node
/**
 * Typon's 3D model: one source for the hull, and the parts that hang on it.
 *
 * The hull tables live once, in static/js/sailboat3d.js (TYPON_LINES). The code-built boat and
 * the Blender body (tools/build_boat.py, which reads them through tools/boat_lines.mjs) both
 * follow them. The attachment points (typonAnchors) are where the code hangs the moving parts:
 * the boom, the sheets, the crew. If the body and the points disagree, the crew float.
 *
 * Run: node tests/test_boat_model.mjs      (no network, no deps)
 */

import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const load = (p) => import('data:text/javascript;base64,' + Buffer.from(read(p)).toString('base64'));

let failed = 0;
const ok = (label, cond, detail = '') => {
  if (cond) console.log(`  ok   ${label}`);
  else { console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`); failed++; }
};
const eq = (label, a, b) => ok(label, a === b, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
const near = (label, got, want, tol) => ok(label,
  Array.isArray(got) && got.length === want.length && got.every((v, i) => Math.abs(v - want[i]) <= tol),
  `got ${JSON.stringify(got)}, want ${JSON.stringify(want)} ± ${tol}`);
const section = (t) => console.log(`${t}:`);

const SB = await load('static/js/sailboat3d.js');

// ─────────────────────────────────────────────────────────────────────────────
section('TYPON_LINES and typonAnchors');
{
  const { TYPON_LINES, linesFns, typonAnchors, ANCHOR_NAMES } = SB;
  ok('sailboat3d.js exports TYPON_LINES, linesFns, typonAnchors, ANCHOR_NAMES',
    !!TYPON_LINES && typeof linesFns === 'function' && typeof typonAnchors === 'function' && Array.isArray(ANCHOR_NAMES));
  if (TYPON_LINES && typonAnchors && linesFns && ANCHOR_NAMES) {
    eq('anchor names', Object.keys(typonAnchors()).join(), ANCHOR_NAMES.join());
    const a = typonAnchors(), F = linesFns(TYPON_LINES);
    near('gooseneck', a.gooseneck, [0, F.sheer(0.4) + 1.55, F.Z(6.45)], 0.001);
    near('masthead', a.masthead, [0, F.sheer(0.4) + 19.0, F.Z(6.45)], 0.001);          // TOP = DECK + 19.0
    ok('crew on the port side', a.crew_trim_fwd[0] < 0 && a.crew_helm[0] < 0);
    ok('typonAnchors needs no THREE', !/THREE/.test(typonAnchors.toString()));
    ok('traveller ends mirror each other', a.traveller_port[0] === -a.traveller_stbd[0] && a.traveller_port[0] < 0);
    eq('LOA in the tables', TYPON_LINES.LOA, SB.LOA);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
section('tools/boat_lines.mjs: the tables as JSON for Blender');
{
  let j = null;
  try { j = JSON.parse(execFileSync('node', ['tools/boat_lines.mjs'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })); }
  catch (e) { ok('boat_lines.mjs runs and prints JSON', false, String(e.message).split('\n')[0]); }
  if (j) {
    eq('lines LOA', j.lines.LOA, 14.58);
    eq('anchor count', Object.keys(j.anchors).length, 15);
    eq('gooseneck as typonAnchors gives it', JSON.stringify(j.anchors.gooseneck), JSON.stringify(SB.typonAnchors().gooseneck));
    eq('anchorNames', j.anchorNames.join(), SB.ANCHOR_NAMES.join());
    eq('source', j.source, 'static/js/sailboat3d.js');
  }
}

// ─────────────────────────────────────────────────────────────────────────────
console.log();
console.log(failed ? `${failed} failed` : 'all passed');
if (failed) process.exit(1);
