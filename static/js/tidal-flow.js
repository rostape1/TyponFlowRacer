/**
 * Tidal Flow Overlay — animated particle visualization of tidal currents
 * Renders on a Canvas overlay on top of the Leaflet map.
 * Interpolates between NOAA station data using inverse distance weighting.
 * Particles are confined to water areas using a SF Bay polygon mask.
 */

// Smaller SF Bay water polygon — pulled inward from shoreline
// Keeps particles safely in open water, OK if some flow over land edges
const SF_BAY_WATER = [
    // Golden Gate channel (narrower)
    [37.8250, -122.4950],
    [37.8150, -122.4800],
    // Central bay
    [37.8300, -122.4400],
    [37.8450, -122.4200],
    // Raccoon Strait area
    [37.8600, -122.4100],
    // Richmond / north bay
    [37.9000, -122.3900],
    [37.9150, -122.3600],
    [37.9050, -122.3400],
    // East bay shore
    [37.8700, -122.3500],
    [37.8500, -122.3500],
    [37.8300, -122.3550],
    // Bay Bridge area
    [37.8100, -122.3600],
    [37.7950, -122.3550],
    // Oakland inner harbor
    [37.7800, -122.3400],
    [37.7600, -122.3100],
    [37.7400, -122.2900],
    // South bay (trimmed)
    [37.7200, -122.2800],
    [37.7000, -122.2600],
    [37.6800, -122.2400],
    [37.6600, -122.2200],
    // South bay west shore (pulled in)
    [37.6700, -122.2600],
    [37.6900, -122.2900],
    [37.7100, -122.3100],
    [37.7300, -122.3300],
    // SF waterfront (pulled offshore)
    [37.7600, -122.3600],
    [37.7800, -122.3800],
    [37.7950, -122.3900],
    // Embarcadero (offshore)
    [37.8050, -122.3950],
    [37.8100, -122.4100],
    [37.8100, -122.4250],
    // Crissy Field (offshore)
    [37.8100, -122.4450],
    [37.8100, -122.4650],
    // Back to Golden Gate
    [37.8150, -122.4800],
    [37.8250, -122.4950],
];

function _pointInPolygon(lat, lon, polygon) {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const yi = polygon[i][0], xi = polygon[i][1];
        const yj = polygon[j][0], xj = polygon[j][1];
        if (((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / (yj - yi) + xi)) {
            inside = !inside;
        }
    }
    return inside;
}

class TidalFlowOverlay {
    constructor(map, options = {}) {
        this.map = map;
        this.stations = [];
        this.particles = [];
        this.animating = false;
        this.canvas = null;
        this.ctx = null;
        this.waterPolygon = options.waterPolygon || SF_BAY_WATER;

        // Grid data (from SFBOFS)
        this.grid = null;  // { bounds, nx, ny, u[][], v[][] }

        // HYCOM ocean currents (outside SFBOFS bounds)
        this.gridOnly = false; // race mode: nothing but the grid
        this.hycomGrid = null;  // { bounds, nx, ny, u[][], v[][] }

        // Heatmap
        this.heatmapCanvas = null;
        this.heatmapCtx = null;
        this.heatmapEnabled = true;  // default ON
        this._heatmapImage = null;   // cached offscreen ImageData

        // Config
        this.particleCount = options.particleCount || 2000;
        this.particleAge = options.particleAge || 80;
        this.lineWidth = options.lineWidth || 1.2;
        this.speedFactor = options.speedFactor || 0.4;
        this.fadeOpacity = options.fadeOpacity || 0.93;
        this.useWaterMask = options.useWaterMask !== undefined ? options.useWaterMask : true;

        // Speed (kn) → color. Most of the hue change sits in 0.5–2 kn, where
        // the bay spends most of its time, and every stop is saturated and
        // mid-dark: the particles are white, and pale yellow-greens hid them.
        // The flow legend is drawn from these stops (initFlowLegend in app.js).
        this.colorStops = [
            { speed: 0.0, color: [20, 30, 120] },    // navy (slack)
            { speed: 0.3, color: [25, 80, 200] },    // blue
            { speed: 0.6, color: [0, 140, 190] },    // teal-blue
            { speed: 0.9, color: [0, 150, 110] },    // teal-green
            { speed: 1.2, color: [70, 160, 40] },    // green
            { speed: 1.5, color: [200, 160, 0] },    // amber
            { speed: 2.0, color: [235, 115, 0] },    // orange
            { speed: 2.8, color: [210, 40, 25] },    // red
            { speed: 4.0, color: [150, 10, 80] },    // crimson
        ];

        this._initCanvas();
        this._bindEvents();
    }

    _isWater(lat, lon) {
        // Inside SFBOFS grid: grid cells with zero velocity are land
        if (this.grid) {
            const g = this.grid;
            const b = g.bounds;
            if (lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east) {
                const iy = Math.round((lat - b.south) / (b.north - b.south) * (g.ny - 1));
                const ix = Math.round((lon - b.west) / (b.east - b.west) * (g.nx - 1));
                return g.u[iy][ix] !== 0 || g.v[iy][ix] !== 0;
            }
        }
        // Outside SFBOFS: check HYCOM — only ocean cells have nonzero currents
        if (this.hycomGrid) {
            const result = this._interpolateAtHycom(lat, lon);
            if (result && result.speed > 0.001) return true;
        }
        // Fallback to bay water polygon
        if (this.useWaterMask) return _pointInPolygon(lat, lon, this.waterPolygon);
        return false;
    }

    _initCanvas() {
        // Heatmap canvas (below particles)
        if (!this.map.getPane('tidalHeatmap')) {
            this.map.createPane('tidalHeatmap');
            this.map.getPane('tidalHeatmap').style.zIndex = 449;
        }
        this.heatmapCanvas = document.createElement('canvas');
        this.heatmapCanvas.id = 'tidal-heatmap-canvas';
        this.heatmapCanvas.style.cssText = 'position:absolute;top:0;left:0;pointer-events:none;';
        this.setBasemapLight(true);  // NOAA chart is the default layer
        this.map.getPane('tidalHeatmap').appendChild(this.heatmapCanvas);
        this.heatmapCtx = this.heatmapCanvas.getContext('2d');

        // Particle canvas (above heatmap)
        this.canvas = document.createElement('canvas');
        this.canvas.id = 'tidal-flow-canvas';
        this.canvas.style.cssText = 'position:absolute;top:0;left:0;pointer-events:none;';
        if (!this.map.getPane('tidalCanvas')) {
            this.map.createPane('tidalCanvas');
            this.map.getPane('tidalCanvas').style.zIndex = 451;
        }
        this.map.getPane('tidalCanvas').appendChild(this.canvas);
        this.ctx = this.canvas.getContext('2d');
        this._resize();
    }

    _resize() {
        const size = this.map.getSize();
        this.canvas.width = size.x;
        this.canvas.height = size.y;
        this.heatmapCanvas.width = size.x;
        this.heatmapCanvas.height = size.y;
        this._repositionCanvas();
        this._resetParticles();
    }

    _repositionCanvas() {
        const topLeft = this.map.containerPointToLayerPoint([0, 0]);
        L.DomUtil.setPosition(this.canvas, topLeft);
        L.DomUtil.setPosition(this.heatmapCanvas, topLeft);
        this._drawHeatmap();
    }

    _bindEvents() {
        this.map.on('moveend', () => this._onMapMove());
        this.map.on('zoomend', () => this._onMapMove());
        this.map.on('resize', () => this._resize());
    }

    _onMapMove() {
        this._repositionCanvas();
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this._resetParticles();
        this._drawHeatmap();
    }

    _speedToColor(speed) {
        const stops = this.colorStops;
        if (speed <= stops[0].speed) return stops[0].color;
        if (speed >= stops[stops.length - 1].speed) return stops[stops.length - 1].color;

        for (let i = 1; i < stops.length; i++) {
            if (speed <= stops[i].speed) {
                const t = (speed - stops[i-1].speed) / (stops[i].speed - stops[i-1].speed);
                return [
                    Math.round(stops[i-1].color[0] + t * (stops[i].color[0] - stops[i-1].color[0])),
                    Math.round(stops[i-1].color[1] + t * (stops[i].color[1] - stops[i-1].color[1])),
                    Math.round(stops[i-1].color[2] + t * (stops[i].color[2] - stops[i-1].color[2])),
                ];
            }
        }
        return stops[stops.length - 1].color;
    }

    _interpolateAt(lat, lon) {
        // Prefer grid data (SFBOFS) if available
        if (this.grid) {
            const result = this._interpolateAtGrid(lat, lon);
            if (result) return result;

            // If exact cell was land/no-data, search nearby grid cells (spiral out)
            const b = this.grid.bounds;
            if (lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east) {
                const stepLat = (b.north - b.south) / (this.grid.ny - 1);
                const stepLon = (b.east - b.west) / (this.grid.nx - 1);
                for (let r = 1; r <= 5; r++) {
                    for (let dy = -r; dy <= r; dy++) {
                        for (let dx = -r; dx <= r; dx++) {
                            if (Math.abs(dy) !== r && Math.abs(dx) !== r) continue;
                            const nearby = this._interpolateAtGrid(lat + dy * stepLat, lon + dx * stepLon);
                            if (nearby && nearby.speed > 0.01) return nearby;
                        }
                    }
                }
                if (this.gridOnly) return { vx: 0, vy: 0, speed: 0 };
                // Inside SFBOFS bounds but no data — use IDW stations
                return this._interpolateIDW(lat, lon);
            }
        }

        // Outside SFBOFS: use HYCOM ocean currents
        const hycom = this.gridOnly ? null : this._interpolateAtHycom(lat, lon);   // race mode shows another time: what we know of now must not fill the gaps
        if (hycom) return hycom;

        return { vx: 0, vy: 0, speed: 0 };
    }

    _interpolateIDW(lat, lon) {
        if (this.stations.length === 0) return { vx: 0, vy: 0, speed: 0 };

        const cosLat = Math.cos(lat * Math.PI / 180);
        let totalWeight = 0;
        let vx = 0;
        let vy = 0;

        for (const s of this.stations) {
            const dx = (s.lon - lon) * cosLat * 60;
            const dy = (s.lat - lat) * 60;
            const distSq = dx * dx + dy * dy;

            if (distSq < 0.0001) {
                return { vx: s.vx, vy: s.vy, speed: s.speed };
            }

            const w = 1 / distSq;
            vx += s.vx * w;
            vy += s.vy * w;
            totalWeight += w;
        }

        vx /= totalWeight;
        vy /= totalWeight;
        const speed = Math.sqrt(vx * vx + vy * vy);

        return { vx, vy, speed };
    }

    _resetParticles() {
        this.particles = [];
        const bounds = this.map.getBounds();

        for (let i = 0; i < this.particleCount; i++) {
            this.particles.push(this._randomWaterParticle(bounds));
        }
    }

    _randomWaterParticle(bounds) {
        // Try to place particle in water, give up after 20 attempts
        for (let attempt = 0; attempt < 20; attempt++) {
            const lat = bounds.getSouth() + Math.random() * (bounds.getNorth() - bounds.getSouth());
            const lon = bounds.getWest() + Math.random() * (bounds.getEast() - bounds.getWest());
            if (this._isWater(lat, lon)) {
                return { lat, lon, age: Math.floor(Math.random() * this.particleAge) };
            }
        }
        // Fallback: place at a random station location
        if (this.stations.length > 0) {
            const s = this.stations[Math.floor(Math.random() * this.stations.length)];
            return { lat: s.lat + (Math.random() - 0.5) * 0.01, lon: s.lon + (Math.random() - 0.5) * 0.01, age: 0 };
        }
        return { lat: 37.82, lon: -122.42, age: 0 };
    }

    setStations(stations) {
        this.stations = stations.map(s => {
            const dirRad = s.direction * Math.PI / 180;
            return {
                lat: s.lat,
                lon: s.lon,
                speed: s.speed,
                vx: s.speed * Math.sin(dirRad),
                vy: s.speed * Math.cos(dirRad),
            };
        });
    }

    setGrid(data) {
        if (!data || !data.u || !data.v) {
            this.grid = null;
            this._heatmapImage = null;
            this._drawHeatmap();      // wipes it: no colours left from another hour
            return;
        }
        this.grid = {
            bounds: data.bounds,
            nx: data.nx,
            ny: data.ny,
            u: data.u,
            v: data.v,
        };
        this._renderHeatmapImage();
        this._drawHeatmap();
    }

    setHycomGrid(data) {
        if (!data || !data.u || !data.v) {
            this.hycomGrid = null;
            return;
        }
        this.hycomGrid = {
            bounds: data.bounds,
            nx: data.nx,
            ny: data.ny,
            u: data.u,
            v: data.v,
        };
        console.log(`HYCOM tidal overlay: ${data.nx}x${data.ny}`);
        this._resetParticles();
    }

    _interpolateAtHycom(lat, lon) {
        const g = this.hycomGrid;
        if (!g) return null;
        const b = g.bounds;
        if (lat < b.south || lat > b.north || lon < b.west || lon > b.east) return null;
        const fy = (lat - b.south) / (b.north - b.south) * (g.ny - 1);
        const fx = (lon - b.west) / (b.east - b.west) * (g.nx - 1);
        const iy = Math.floor(fy);
        const ix = Math.floor(fx);
        if (iy < 0 || iy >= g.ny - 1 || ix < 0 || ix >= g.nx - 1) return null;
        const ty = fy - iy;
        const tx = fx - ix;
        const u00 = g.u[iy][ix], u01 = g.u[iy][ix + 1];
        const u10 = g.u[iy + 1][ix], u11 = g.u[iy + 1][ix + 1];
        const v00 = g.v[iy][ix], v01 = g.v[iy][ix + 1];
        const v10 = g.v[iy + 1][ix], v11 = g.v[iy + 1][ix + 1];
        if (u00 === 0 && u10 === 0 && u01 === 0 && u11 === 0 &&
            v00 === 0 && v10 === 0 && v01 === 0 && v11 === 0) return null;
        const vx = (1 - ty) * ((1 - tx) * u00 + tx * u01) + ty * ((1 - tx) * u10 + tx * u11);
        const vy = (1 - ty) * ((1 - tx) * v00 + tx * v01) + ty * ((1 - tx) * v10 + tx * v11);
        return { vx, vy, speed: Math.sqrt(vx * vx + vy * vy) };
    }

    /** Pre-render the grid speed data to an offscreen image (called once per grid load) */
    _renderHeatmapImage() {
        if (!this.grid) { this._heatmapImage = null; return; }
        const g = this.grid;
        const w = g.nx;
        const h = g.ny;
        const offscreen = document.createElement('canvas');
        offscreen.width = w;
        offscreen.height = h;
        const octx = offscreen.getContext('2d');
        const imageData = octx.createImageData(w, h);
        const pixels = imageData.data;
        // race mode: the forecast ends at sea and round a past race; fading there says so better than a hard box of colour
        const soft = this.gridOnly ? Math.min(10, Math.min(w, h) / 6) : 0;

        for (let iy = 0; iy < h; iy++) {
            for (let ix = 0; ix < w; ix++) {
                const u = g.u[iy][ix];
                const v = g.v[iy][ix];
                // Flip Y: grid row 0 = south, but canvas row 0 = top (north)
                const canvasY = h - 1 - iy;
                const idx = (canvasY * w + ix) * 4;

                if (u === 0 && v === 0) {
                    // Land / no data — fully transparent
                    pixels[idx] = 0;
                    pixels[idx + 1] = 0;
                    pixels[idx + 2] = 0;
                    pixels[idx + 3] = 0;
                } else {
                    const speed = Math.sqrt(u * u + v * v);
                    const [r, gr, b] = this._speedToColor(speed);
                    pixels[idx] = r;
                    pixels[idx + 1] = gr;
                    pixels[idx + 2] = b;
                    pixels[idx + 3] = soft ? Math.round(255 * Math.min(1, Math.min(ix, iy, w - 1 - ix, h - 1 - iy) / soft)) : 255;
                }
            }
        }

        octx.putImageData(imageData, 0, 0);
        this._heatmapImage = offscreen;
    }

    /** Draw the cached heatmap image projected onto current map view */
    _drawHeatmap() {
        if (!this.heatmapCtx) return;
        const W = this.heatmapCanvas.width;
        const H = this.heatmapCanvas.height;
        this.heatmapCtx.clearRect(0, 0, W, H);

        if (!this._heatmapImage || !this.grid || !this.heatmapEnabled) return;

        const b = this.grid.bounds;
        // Project grid corners to container pixels
        const topLeft = this.map.latLngToContainerPoint([b.north, b.west]);
        const bottomRight = this.map.latLngToContainerPoint([b.south, b.east]);

        const dx = topLeft.x;
        const dy = topLeft.y;
        const dw = bottomRight.x - topLeft.x;
        const dh = bottomRight.y - topLeft.y;

        // Use image smoothing for nice interpolation when scaled up
        this.heatmapCtx.imageSmoothingEnabled = true;
        this.heatmapCtx.imageSmoothingQuality = 'high';
        this.heatmapCtx.drawImage(this._heatmapImage, dx, dy, dw, dh);
    }

    /** A pale chart washes a 0.4 heatmap out to pastel; dark tiles don't. */
    setBasemapLight(light) {
        this.heatmapCanvas.style.opacity = light ? '0.7' : '0.4';
    }

    setHeatmapEnabled(enabled) {
        this.heatmapEnabled = enabled;
        if (enabled) {
            this.heatmapCanvas.style.display = '';
            this._drawHeatmap();
        } else {
            this.heatmapCanvas.style.display = 'none';
        }
    }

    _interpolateAtGrid(lat, lon) {
        const g = this.grid;
        const b = g.bounds;

        // Check if point is within grid bounds
        if (lat < b.south || lat > b.north || lon < b.west || lon > b.east) {
            return null;
        }

        // Convert lat/lon to fractional grid indices
        const fy = (lat - b.south) / (b.north - b.south) * (g.ny - 1);
        const fx = (lon - b.west) / (b.east - b.west) * (g.nx - 1);

        const iy = Math.floor(fy);
        const ix = Math.floor(fx);

        // Clamp to valid range
        if (iy < 0 || iy >= g.ny - 1 || ix < 0 || ix >= g.nx - 1) {
            return null;
        }

        // Bilinear interpolation weights
        const ty = fy - iy;
        const tx = fx - ix;

        const u00 = g.u[iy][ix];
        const u10 = g.u[iy + 1][ix];
        const u01 = g.u[iy][ix + 1];
        const u11 = g.u[iy + 1][ix + 1];

        const v00 = g.v[iy][ix];
        const v10 = g.v[iy + 1][ix];
        const v01 = g.v[iy][ix + 1];
        const v11 = g.v[iy + 1][ix + 1];

        // Skip if all surrounding cells are zero (land/no data)
        if (u00 === 0 && u10 === 0 && u01 === 0 && u11 === 0 &&
            v00 === 0 && v10 === 0 && v01 === 0 && v11 === 0) {
            return null;
        }

        const vx = (1 - ty) * ((1 - tx) * u00 + tx * u01) + ty * ((1 - tx) * u10 + tx * u11);
        const vy = (1 - ty) * ((1 - tx) * v00 + tx * v01) + ty * ((1 - tx) * v10 + tx * v11);
        const speed = Math.sqrt(vx * vx + vy * vy);

        return { vx, vy, speed };
    }

    start() {
        if (this.animating) return;
        this.animating = true;
        this.canvas.style.display = '';
        if (this.heatmapEnabled) {
            this.heatmapCanvas.style.display = '';
            this._drawHeatmap();
        }
        this._animate();
    }

    stop() {
        this.animating = false;
        this.canvas.style.display = 'none';
        this.heatmapCanvas.style.display = 'none';
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.heatmapCtx.clearRect(0, 0, this.heatmapCanvas.width, this.heatmapCanvas.height);
    }

    _animate() {
        if (!this.animating) return;

        const ctx = this.ctx;
        const W = this.canvas.width;
        const H = this.canvas.height;
        const bounds = this.map.getBounds();

        // Fade previous frame
        ctx.globalCompositeOperation = 'destination-in';
        ctx.fillStyle = `rgba(0, 0, 0, ${this.fadeOpacity})`;
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = 'source-over';

        const segs = [];
        for (let i = 0; i < this.particles.length; i++) {
            const p = this.particles[i];
            p.age++;

            // Reset if too old, out of bounds, or on land
            if (p.age > this.particleAge ||
                p.lat < bounds.getSouth() || p.lat > bounds.getNorth() ||
                p.lon < bounds.getWest() || p.lon > bounds.getEast() ||
                !this._isWater(p.lat, p.lon)) {
                this.particles[i] = this._randomWaterParticle(bounds);
                continue;
            }

            const current = this._interpolateAt(p.lat, p.lon);

            if (current.speed < 0.02) continue;

            // Scale speed by zoom so visual speed stays constant across zoom levels
            // Reference zoom 12: at higher zooms, reduce movement proportionally
            const zoomScale = Math.pow(2, 12 - this.map.getZoom());
            const cosLat = Math.cos(p.lat * Math.PI / 180);
            const dLon = (current.vx / 60 / cosLat) * this.speedFactor * zoomScale;
            const dLat = (current.vy / 60) * this.speedFactor * zoomScale;

            const oldPt = this.map.latLngToContainerPoint([p.lat, p.lon]);

            p.lon += dLon;
            p.lat += dLat;

            const newPt = this.map.latLngToContainerPoint([p.lat, p.lon]);

            if (this.heatmapEnabled) {
                segs.push(oldPt.x, oldPt.y, newPt.x, newPt.y);
                continue;
            }
            const [r, g, b] = this._speedToColor(current.speed);
            ctx.strokeStyle = `rgba(${r},${g},${b},0.85)`;
            ctx.lineWidth = this.lineWidth;
            ctx.beginPath();
            ctx.moveTo(oldPt.x, oldPt.y);
            ctx.lineTo(newPt.x, newPt.y);
            ctx.stroke();
        }

        // Over the heatmap all trails are white, so stroke them as one path.
        // (A dark casing was tried: each frame's casing overpaints the previous
        // frame's white, turning the fading trail black.)
        if (segs.length) {
            ctx.beginPath();
            for (let i = 0; i < segs.length; i += 4) {
                ctx.moveTo(segs[i], segs[i + 1]);
                ctx.lineTo(segs[i + 2], segs[i + 3]);
            }
            ctx.strokeStyle = '#fff';
            ctx.lineWidth = this.lineWidth;
            ctx.stroke();
        }

        requestAnimationFrame(() => this._animate());
    }
}
