'use strict';
/**
 * svg.js - the trip page's pictures, plain SVG inside the HTML (no script):
 *
 *  - Fold: folds the segments' 1 s min/max series (trips.js segSummary) into one min/max per pixel column, one segment
 *    at a time; memory is pixels x series, whatever the trip's length. A line breaks where the data stops for more than
 *    2 s.
 *  - lineChart: a time chart of a few series (min and max of each pixel kept, so peaks show), y ticks, x labels.
 *  - ggChart: the G-G picture, a 40 x 40 grid shaded by how often the car was in each cell.
 *  - trackChart: the GPS track, x scaled by cos(latitude), coloured by speed in 8 bands, start and end marked.
 */

const GAP_MS = 2000;
const W = 1000;

function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** A number for a label: dec decimals, a decimal comma, a real minus sign. */
function num(v, dec) {
    const s = Number(v).toFixed(dec);
    return (/^-0(\.0+)?$/.test(s) ? s.slice(1) : s).replace('.', ',').replace('-', '−');
}

class Fold {
    /** t0, t1: the trip's mono ms span; w: pixel columns. */
    constructor(t0, t1, w) {
        this.t0 = t0;
        this.span = Math.max(1000, t1 - t0 + 1000);
        this.w = w || W;
        this.s = new Map();
    }
    _get(key) {
        let s = this.s.get(key);
        if (!s) {
            s = { lo: new Float64Array(this.w).fill(NaN), hi: new Float64Array(this.w).fill(NaN), brk: new Uint8Array(this.w), lastT: -Infinity, n: 0 };
            this.s.set(key, s);
        }
        return s;
    }
    /** One 1 s bucket starting at t (mono ms) with its min and max. */
    add(key, t, lo, hi) {
        let x = Math.floor((t - this.t0) / this.span * this.w);
        if (x < 0) x = 0; else if (x >= this.w) x = this.w - 1;
        const s = this._get(key);
        if (s.n && t - s.lastT > GAP_MS) s.brk[x] = 1;
        s.lastT = t;
        s.n++;
        if (!(s.lo[x] <= lo)) s.lo[x] = lo;
        if (!(s.hi[x] >= hi)) s.hi[x] = hi;
    }
    /** A segment's series (segSummary().series); keys: which columns (default all). */
    addSeries(series, keys) {
        if (!series || !series.c) return;
        const want = keys ? keys.filter((k) => series.c[k]) : Object.keys(series.c);
        want.forEach((k) => {
            const c = series.c[k];
            const lo = c.v || c.lo, hi = c.v || c.hi;
            if (!Array.isArray(lo) || !Array.isArray(hi)) return;
            for (let i = 0; i < lo.length; i++) {
                if (typeof lo[i] !== 'number' || typeof hi[i] !== 'number') continue;
                this.add(k, (series.b0 + i) * 1000, lo[i], hi[i]);
            }
        });
    }
    has(key) { const s = this.s.get(key); return !!(s && s.n); }
    get(key) { return this.s.get(key) || null; }
    keys() { return Array.from(this.s.keys()).filter((k) => this.has(k)); }
}

/** About 4 round steps between lo and hi. */
function ticks(lo, hi) {
    const span = hi - lo;
    const raw = span / 4;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || 10 * mag;
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    return { step, list: out };
}

/**
 * lineChart(fold, { series: [{ key, label, color, dash }], xLabel(t) -> text, h }) -> SVG text, or '' with no data.
 */
function lineChart(fold, opts) {
    const H = opts.h || 160, L = 56, R = 8, T = 8, B = 22;
    const pw = fold.w, ph = H - T - B;
    const series = opts.series.filter((s) => fold.has(s.key));
    if (!series.length) return '';
    let lo = Infinity, hi = -Infinity;
    series.forEach((s) => {
        const d = fold.get(s.key);
        for (let x = 0; x < pw; x++) {
            if (d.lo[x] < lo) lo = d.lo[x];
            if (d.hi[x] > hi) hi = d.hi[x];
        }
    });
    if (!(lo <= hi)) return '';
    if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
    const tk = ticks(lo, hi);
    lo = Math.min(lo, tk.list[0]); hi = Math.max(hi, tk.list[tk.list.length - 1]);
    const dec = tk.step >= 1 ? 0 : tk.step >= 0.1 ? 1 : tk.step >= 0.01 ? 2 : 3;
    const sx = (x) => L + (x + 0.5) / pw * (W - L - R);
    const sy = (v) => T + (hi - v) / (hi - lo) * ph;
    const r1 = (v) => Math.round(v * 10) / 10;
    let out = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="ch" role="img" aria-label="' + esc(opts.title || '') + '">';
    out += '<rect x="' + L + '" y="' + T + '" width="' + (W - L - R) + '" height="' + ph + '" fill="#fff" stroke="#ccc"/>';
    tk.list.forEach((v) => {
        const y = r1(sy(v));
        out += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y + '" y2="' + y + '" stroke="#eee"/>';
        out += '<text x="' + (L - 4) + '" y="' + r1(y + 4) + '" text-anchor="end" font-size="11" fill="#555">' + esc(num(v, dec)) + '</text>';
    });
    if (opts.xLabel) {
        for (let i = 0; i <= 4; i++) {
            const x = L + i / 4 * (W - L - R);
            out += '<text x="' + r1(x) + '" y="' + (H - 6) + '" text-anchor="' + (i === 0 ? 'start' : i === 4 ? 'end' : 'middle') +
                '" font-size="11" fill="#555">' + esc(opts.xLabel(fold.t0 + i / 4 * fold.span)) + '</text>';
        }
    }
    series.forEach((s) => {
        const d = fold.get(s.key);
        let pts = [];
        const flush = () => {
            if (pts.length) {
                out += '<polyline fill="none" stroke="' + s.color + '" stroke-width="1.3"' + (s.dash ? ' stroke-dasharray="5 3"' : '') +
                    ' points="' + (pts.length === 1 ? pts[0] + ' ' + pts[0] : pts.join(' ')) + '"/>';
            }
            pts = [];
        };
        for (let x = 0; x < pw; x++) {
            if (!(d.hi[x] === d.hi[x])) continue;      // NaN: no data in this column
            if (d.brk[x]) flush();
            const X = r1(sx(x));
            if (d.hi[x] === d.lo[x]) pts.push(X + ',' + r1(sy(d.hi[x])));
            else { pts.push(X + ',' + r1(sy(d.hi[x]))); pts.push(X + ',' + r1(sy(d.lo[x]))); }
        }
        flush();
    });
    return out + '</svg>';
}

/** The G-G picture from the summed histograms ({ "row*40+col": count }), x = lateral, y = longitudinal (up: +). */
function ggChart(hist, n, range) {
    const N = n || 40, rg = range || 1.5, C = 7, M = 26, S = N * C;
    let max = 0;
    Object.keys(hist).forEach((k) => { if (hist[k] > max) max = hist[k]; });
    if (!max) return '';
    let out = '<svg viewBox="0 0 ' + (S + 2 * M) + ' ' + (S + 2 * M) + '" class="gg" role="img" aria-label="G-G">';
    out += '<rect x="' + M + '" y="' + M + '" width="' + S + '" height="' + S + '" fill="#fff" stroke="#ccc"/>';
    const lg = Math.log(1 + max);
    Object.keys(hist).forEach((k) => {
        const i = Number(k);
        if (!(i >= 0 && i < N * N)) return;
        const row = Math.floor(i / N), col = i % N;
        const op = 0.12 + 0.88 * Math.log(1 + hist[k]) / lg;
        out += '<rect x="' + (M + col * C) + '" y="' + (M + (N - 1 - row) * C) + '" width="' + C + '" height="' + C +
            '" fill="#c0392b" fill-opacity="' + (Math.round(op * 100) / 100) + '"/>';
    });
    const mid = M + S / 2;
    out += '<line x1="' + M + '" x2="' + (M + S) + '" y1="' + mid + '" y2="' + mid + '" stroke="#999"/>';
    out += '<line y1="' + M + '" y2="' + (M + S) + '" x1="' + mid + '" x2="' + mid + '" stroke="#999"/>';
    [-1, 1].forEach((g) => {
        const off = g / rg * S / 2;
        out += '<circle cx="' + mid + '" cy="' + mid + '" r="' + Math.abs(off) + '" fill="none" stroke="#bbb" stroke-dasharray="3 3"/>';
        out += '<text x="' + (mid + off) + '" y="' + (M + S + 16) + '" text-anchor="middle" font-size="11" fill="#555">' + num(g, 0) + ' g</text>';
    });
    out += '<text x="' + (M + S) + '" y="' + (M - 8) + '" text-anchor="end" font-size="11" fill="#555">вверх: разгон</text>';
    return out + '</svg>';
}

const BANDS = [[20, '#2c7bb6'], [40, '#00a6ca'], [60, '#00ccbc'], [80, '#90eb9d'], [100, '#f9d057'], [130, '#f29e2e'], [160, '#e76818'], [Infinity, '#d7191c']];
function bandOf(kmh) {
    if (kmh === null || kmh === undefined || !isFinite(kmh)) return -1;
    for (let i = 0; i < BANDS.length; i++) if (kmh < BANDS[i][0]) return i;
    return BANDS.length - 1;
}

/** The track: points [[t, lat, lon, alt, kmh], ...] in time order. -> SVG text, or '' with fewer than 2 points. */
function trackChart(points) {
    const pts = points.filter((p) => p && isFinite(p[1]) && isFinite(p[2]));
    if (pts.length < 2) return '';
    let la0 = Infinity, la1 = -Infinity, lo0 = Infinity, lo1 = -Infinity;
    pts.forEach((p) => { la0 = Math.min(la0, p[1]); la1 = Math.max(la1, p[1]); lo0 = Math.min(lo0, p[2]); lo1 = Math.max(lo1, p[2]); });
    const k = Math.cos((la0 + la1) / 2 * Math.PI / 180);
    const wDeg = Math.max(1e-6, (lo1 - lo0) * k), hDeg = Math.max(1e-6, la1 - la0);
    const MW = 640, MH = 480, P = 14;
    const sc = Math.min((MW - 2 * P) / wDeg, (MH - 2 * P) / hDeg);
    const w = Math.round(wDeg * sc + 2 * P), h = Math.round(hDeg * sc + 2 * P);
    const X = (p) => Math.round((P + (p[2] - lo0) * k * sc) * 10) / 10;
    const Y = (p) => Math.round((P + (la1 - p[1]) * sc) * 10) / 10;
    let out = '<svg viewBox="0 0 ' + Math.max(w, 60) + ' ' + Math.max(h, 60) + '" class="trk" role="img" aria-label="GPS">';
    out += '<rect x="0" y="0" width="' + Math.max(w, 60) + '" height="' + Math.max(h, 60) + '" fill="#fafafa" stroke="#ccc"/>';
    let run = [], band = null, prev = null;
    const flush = () => {
        if (run.length >= 2) {
            const color = band >= 0 ? BANDS[band][1] : '#999';
            out += '<polyline fill="none" stroke="' + color + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="' + run.join(' ') + '"/>';
        }
    };
    pts.forEach((p) => {
        const b = bandOf(p[4]);
        const xy = X(p) + ',' + Y(p);
        if (prev && p[0] - prev[0] > 10000) { flush(); run = []; band = null; }
        if (band === null) { band = b; run = [xy]; } else if (b !== band) { run.push(xy); flush(); band = b; run = [xy]; } else run.push(xy);
        prev = p;
    });
    flush();
    const a = pts[0], z = pts[pts.length - 1];
    out += '<circle cx="' + X(a) + '" cy="' + Y(a) + '" r="5" fill="#2e7d32"/>';
    out += '<rect x="' + (X(z) - 4.5) + '" y="' + (Y(z) - 4.5) + '" width="9" height="9" fill="#b71c1c"/>';
    return out + '</svg>';
}

/** The legend of trackChart's colours. */
function trackLegend() {
    let lo = 0;
    return BANDS.map((b) => {
        const s = '<span class="lg"><i style="background:' + b[1] + '"></i>' + (b[0] === Infinity ? 'от ' + lo : lo + '–' + b[0]) + '</span>';
        lo = b[0];
        return s;
    }).join(' ') + ' км/ч';
}

module.exports = { Fold, lineChart, ggChart, trackChart, trackLegend, ticks, num, esc, BANDS, GAP_MS };
