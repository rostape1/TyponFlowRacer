/**
 * The tide under a past race (static/races/tide/<race id>.json, tools/race_tide.py): NOAA's SF Bay current
 * model for each hour of the race, scaled by `fit.k` to the current Typon measured, where her log had it.
 * Shared by the 3D replay's tide map and, later, its routing. No DOM, no fetch: the page loads the file.
 *
 * File: bounds {south, north, west, east}, step (degrees), nx, ny, hours [UTC s], u/v [hour][row-major
 * from the south-west corner] in knots × 100; 0/0 is land.
 */
export const TIDE_COLOURS = [[0, '#7fe8e0'], [0.6, '#1fd1c1'], [1.2, '#2ecc71'], [2, '#f1c40f'], [3, '#e74c3c']];   // the Map tab's tide palette, kept off the wind arrows' blues

/** The current (knots east, north) at a place and time, or null on land, off the map or outside its hours. */
export function tideAt(tide, t, lat, lon) {
    const h = tide.hours, x = (t - h[0]) / 3600;
    if (!(x >= 0 && x <= h.length - 1)) return null;
    const j = Math.min(Math.floor(x), h.length - 2), f = x - j;
    const a = cell(tide, j, lat, lon), b = cell(tide, j + 1, lat, lon);
    if (!a || !b) return null;
    const k = tide.fit?.k ?? 1;
    return { e: k * (a.e + f * (b.e - a.e)), n: k * (a.n + f * (b.n - a.n)) };
}

function cell(tide, j, lat, lon) {
    const { bounds: B, step, nx, ny } = tide;
    const fy = (lat - B.south) / step, fx = (lon - B.west) / step;
    if (!(fy >= 0 && fy < ny - 1 && fx >= 0 && fx < nx - 1)) return null;
    const y = Math.floor(fy), x = Math.floor(fx), a = fy - y, b = fx - x;
    const U = tide.u[j], V = tide.v[j], c = [y * nx + x, y * nx + x + 1, (y + 1) * nx + x, (y + 1) * nx + x + 1];
    if (c.some(i => U[i] === 0 && V[i] === 0)) return null;     // a corner on land
    const w = [(1 - a) * (1 - b), (1 - a) * b, a * (1 - b), a * b];
    let e = 0, n = 0;
    c.forEach((i, q) => { e += w[q] * U[i]; n += w[q] * V[i]; });
    return { e: e / 100, n: n / 100 };
}

/** Arrows for the map at time t, one every `every` grid cells: GeoJSON LineStrings (shaft and head),
 *  only within about 5 km of `near` [lat, lon] if given, `perKnot` metres long per knot, each with its speed in knots (`kn`) for the colour. */
export function tideArrows(tide, t, { every = 2, perKnot = 160, near = null } = {}) {
    const { bounds: B, step, nx, ny } = tide, out = [];
    for (let y = 1; y < ny - 1; y += every) {
        for (let x = 1; x < nx - 1; x += every) {
            const lat = B.south + y * step, lon = B.west + x * step;
            if (near && (Math.abs(lat - near[0]) > 0.045 || Math.abs(lon - near[1]) > 0.057)) continue;
            const c = tideAt(tide, t, lat, lon);
            if (!c) continue;
            const kn = Math.hypot(c.e, c.n);
            if (kn < 0.05) continue;
            const L = Math.min(kn, 4) * perKnot, ue = c.e / kn, un = c.n / kn;
            const my = 1 / 111320, mx = 1 / (111320 * Math.cos(lat * Math.PI / 180));
            const at = (de, dn) => [lon + de * mx, lat + dn * my];
            const tail = at(-ue * L / 2, -un * L / 2), tip = at(ue * L / 2, un * L / 2), hd = Math.min(L * 0.35, perKnot * 0.4);
            const side = s => at(ue * (L / 2 - hd) + s * un * hd * 0.6, un * (L / 2 - hd) - s * ue * hd * 0.6);
            out.push({ type: 'Feature', properties: { kn: Math.round(kn * 100) / 100 },
                geometry: { type: 'MultiLineString', coordinates: [[tail, tip], [side(1), tip, side(-1)]] } });
        }
    }
    return { type: 'FeatureCollection', features: out };
}
