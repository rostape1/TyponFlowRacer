// The Vision Pro app's sky: what the 3D page's sky shader (static/js/skydome3d.js, sky3d.js) shows half way through each
// race, drawn once in a headless browser into tools/skies/<race>.jpg: the sky's upper half, azimuth 0..360 left to right
// from north, the horizon at the bottom. tools/make_vision.py puts it on a dome. Run again for a new race or when the
// sky's look changes:   npm i --no-save three@0.187.0 playwright   then   node tools/bake_sky.mjs [race ...]
// Cloud cover: Open-Meteo's history, as the page. A race whose weather cannot be fetched is left as it was, and said so.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url), { chromium } = require('playwright');
const root = dirname(dirname(fileURLToPath(import.meta.url))), three = process.env.THREE_DIR || dirname(dirname(require.resolve('three')));
const only = process.argv.slice(2), { sunAt } = await import('../static/js/sky3d.js');
const json = async p => JSON.parse(await readFile(join(root, p), 'utf8'));
const MIME = { '.js': 'text/javascript', '.html': 'text/html' };
const page0 = '<script type="importmap">{"imports":{"three":"/three/build/three.module.js"}}</script><canvas></canvas>';
const server = createServer(async (q, r) => {
    const p = q.url.split('?')[0], file = p.startsWith('/three/') ? join(three, p.slice(7)) : join(root, 'static', p);
    try { const b = p === '/' ? page0 : await readFile(file); r.writeHead(200, { 'content-type': MIME[extname(p)] ?? 'text/html' }); r.end(b); } catch { r.writeHead(404); r.end(); }
}).listen(0, '127.0.0.1');
await new Promise(ok => server.once('listening', ok));

const jobs = [];
for (const { id } of (await json('static/races/vision/index.json')).races) {
    if (only.length && !only.includes(id)) continue;
    const race = await json('static/races/vision/' + id + '.json'), { t0, t1, boats } = race.replay, mid = (t0 + t1) / 2;
    const i = race.boats.findIndex(b => b.own), at = boats[i].frames.find(Boolean), day = new Date(mid * 1000).toISOString().slice(0, 10);
    const res = await fetch(`https://archive-api.open-meteo.com/v1/archive?latitude=${at[0].toFixed(3)}&longitude=${at[1].toFixed(3)}&start_date=${day}&end_date=${day}&hourly=cloud_cover,cloud_cover_low&timezone=GMT`).catch(e => ({ status: e.message }));
    const h = res.ok && (await res.json()).hourly, k = new Date(mid * 1000).getUTCHours();
    if (h?.cloud_cover?.[k] == null) { console.log(id + ': no cloud cover (' + res.status + '), its sky left as it was'); continue; }
    const cover = h.cloud_cover[k] / 100, { alt, az } = sunAt(mid, at[0], at[1]), a = Math.max(alt, 2 * Math.PI / 180);
    jobs.push({ id, cover, low: Math.min(cover, (h.cloud_cover_low?.[k] ?? 0) / 100), sun: [Math.cos(a) * Math.sin(az), Math.sin(a), -Math.cos(a) * Math.cos(az)], seed: Math.round((t0 + 60) / 3600) % 9973 });
}
await mkdir(join(root, 'tools/skies'), { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
await Promise.all([0, 1, 2].map(async () => {
    const page = await browser.newPage(); page.on('pageerror', e => console.error(e.message));
    await page.goto('http://127.0.0.1:' + server.address().port + '/');
    for (let j; (j = jobs.shift());) {
        const url = await page.evaluate(async ({ cover, low, sun, seed }) => {
            const THREE = await import('three'), { makeSkyDome, SKY_SEEN } = await import('/js/skydome3d.js'), { SKY } = await import('/js/sky3d.js');
            const W = 4096, H = 1024, canvas = document.createElement('canvas'), gl = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
            gl.setSize(W, H, false); gl.outputColorSpace = THREE.LinearSRGBColorSpace;
            const grey = (a, b) => a.map((v, i) => v + (b[i] - v) * cover), horizon = grey(SKY.horizon, [0.83, 0.85, 0.87]), zenith = grey(SKY.zenith, [0.32, 0.45, 0.66]);   // replay3d.html placeSun
            const dome = makeSkyDome(THREE), dir = new THREE.Vector3(...sun), sunK = 1 - 0.55 * cover;
            dome.set({ sun: dir, low, high: cover - low, seed, zenith, horizon, sunK });
            while (dome.bake(gl)) await new Promise(r => setTimeout(r));
            const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ depthTest: false, toneMapped: false,
                vertexShader: 'varying vec2 vQ; void main() { vQ = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
                fragmentShader: `varying vec2 vQ; ${SKY_SEEN}
                    void main() {
                        float az = vQ.x * 6.283185, el = vQ.y * 1.570796; vec3 d = vec3(cos(el) * sin(az), sin(el), -cos(el) * cos(az));
                        vec3 col = mix(uHorizon, skySeen(d), smoothstep(0.0, 0.05, d.y));
                        gl_FragColor = vec4(min(col, 1.0) + (fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584)))) - 0.5) / 255.0, 1.0);
                    }`,
                uniforms: { uClouds: dome.uClouds, uZenith: dome.uZenith, uHorizon: dome.uHorizon, uSun: { value: dir }, uSunK: { value: sunK } } }));
            quad.frustumCulled = false; const scene = new THREE.Scene(); scene.add(quad);
            gl.render(scene, new THREE.Camera());
            return canvas.toDataURL('image/jpeg', 0.88);
        }, j);
        const b = Buffer.from(url.split(',')[1], 'base64'); await writeFile(join(root, 'tools/skies', j.id + '.jpg'), b);
        console.log(j.id, 'cover', j.cover, 'low', j.low, Math.round(b.length / 1024) + ' KB');
    }
}));
await browser.close(); server.close();
