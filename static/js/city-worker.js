/** Makes one tile of the 3D replay's buildings (city3d.js) off the page's thread: {url, dem, x, y, least} in, its mesh out. */
import { buildingsOf, cityMesh, CITY_ZOOM } from './city3d.js';

const lands = new Map();                 // the land's heights (terrarium, zoom 13), shared by the four tiles on each
async function landOf(url) {
    const r = await fetch(url); if (!r.ok) throw new Error('land HTTP ' + r.status);
    const img = await createImageBitmap(await r.blob()), n = img.width, cx = new OffscreenCanvas(n, n).getContext('2d');
    cx.drawImage(img, 0, 0);
    const a = cx.getImageData(0, 0, n, n).data, h = new Float32Array(n * n);
    for (let i = 0; i < h.length; i++) h[i] = Math.max(0, a[i * 4] * 256 + a[i * 4 + 1] + a[i * 4 + 2] / 256 - 32768);
    return { n, h };
}
onmessage = async ({ data: { id, url, dem, x, y, least } }) => {
    try {
        const k = 2 ** (CITY_ZOOM - 13), lx = Math.floor(x / k), ly = Math.floor(y / k), key = lx + '/' + ly;
        if (!lands.has(key)) lands.set(key, landOf(dem.replace('{z}', 13).replace('{x}', lx).replace('{y}', ly)));
        const [r, land] = await Promise.all([fetch(url.replace('{z}', CITY_ZOOM).replace('{x}', x).replace('{y}', y)), lands.get(key)]);
        if (!r.ok) throw new Error('buildings HTTP ' + r.status);
        const at = (u, v) => {                                      // bilinear, in the land tile's pixels
            const px = Math.max(0, Math.min(land.n - 1.001, (x / k - lx + u / k) * land.n - 0.5)), py = Math.max(0, Math.min(land.n - 1.001, (y / k - ly + v / k) * land.n - 0.5));
            const i = Math.floor(px), j = Math.floor(py), f = px - i, g = py - j, q = j * land.n + i, h = land.h;
            return (h[q] * (1 - f) + h[q + 1] * f) * (1 - g) + (h[q + land.n] * (1 - f) + h[q + land.n + 1] * f) * g;
        };
        const m = cityMesh(buildingsOf(new Uint8Array(await r.arrayBuffer())), x, y, at, { least });
        postMessage({ id, x, y, ...m }, [m.pos.buffer, m.uv.buffer, m.col.buffer, m.idx.buffer]);
    } catch (e) { postMessage({ id, x, y, error: e.message }); }
};
