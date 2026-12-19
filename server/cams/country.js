'use strict';
/**
 * country.js - the country of a point that came without one (a camera file: SCDB has none), server/CAMS.md "File
 * sources". Per point:
 *   1. the countries whose bbox (or boxes) holds it (settings.candidates); none -> dropped, 'outside';
 *   2. a label of one of them within 100 m -> its country ('exact': the same camera). Labels: the cameras of the
 *      sources whose country is exact (OpenStreetMap by the country's area, an official feed by its country), as
 *      files.js reads them from out/src; never out/db or cc_grid.json, which hold file rows themselves;
 *   3. else the one whose border holds it ('border'): borders.json, Natural Earth's countries at 1:10m clipped to the
 *      bboxes, Gibraltar, Monaco and Pas de la Casa redrawn (tools/cams_borders.js; its lines lie up to some hundred
 *      metres off the real border, so 2. first); within 1.5 km of that one's line, no label of it within 500 m but one
 *      of another candidate: that one ('labels');
 *   4. else, on the other land (borders.json land: the land of the boxes none of the 56 holds there, western Anatolia
 *      in Greece's bbox, northern Iran in Azerbaijan's), a candidate's line within 500 m ('coast'), else dropped;
 *   5. else (the sea: a harbour, a bridge, an island town or a dam Natural Earth's coarse coast leaves out) the
 *      candidate whose border is the nearest land within 10 km, no other land nearer ('coast' within 2 km, else
 *      'sea'); else dropped, 'outside'.
 * Two borders holding one point (only where a box clips a border): the one it lies deeper in.
 * Rule 1 until 0.33.3 (RULE): the nearest label within 15 km, then the one candidate, the one without labels, the
 * smallest bbox. It gave a small country's bbox its neighbours' cameras while they had no labels (Slovakia's bbox holds
 * south-east Moravia, the Netherlands' a strip of Germany) and moved them when OpenStreetMap of the big countries came
 * (18.12.2026: shrinks the guards held, though the new counts were right); a border does not move with the labels
 * (only near its line, 3.).
 * A new rule is taken once without the guards (main.js fileRun: the set the old rule took, with about the cameras its
 * caches hold; a new or a far shorter set goes through the guards).
 */
const fs = require('fs');
const path = require('path');
const G = require('./geo');
const S = require('./settings');

/** The country rule's version: a change makes the builder read the file sources again and take them once unheld. */
const RULE = 2;
const CELL = 0.05;
const EXACT_M = 100;
const COAST_M = 2000;
const SEA_M = 10000;
const LAND_M = 500;
const LINE_M = 1500;
const NEAR_M = 500;
const LAND = '_land';
const BAND = 500;                // the borders' index: bands of 0.05 degrees of latitude (1e-4 degree units)
const CCI = {};
S.COUNTRIES.forEach((c, i) => { CCI[c.cc] = i; });
const BOXES = [];
S.COUNTRIES.forEach((c) => (Array.isArray(c.boxes) ? c.boxes : [c.bbox]).forEach((b) => BOXES.push(b)));

const cellKey = (i, j) => (i + 4000) * 10000 + (j + 5000);

/** In the bbox of any of the 56 (a file's rows elsewhere are dropped before they become objects). */
function inUnion(lat, lon) {
    for (const b of BOXES) if (!(lat < b[0] || lat > b[2] || lon < b[1] || lon > b[3])) return true;
    return false;
}

/* ---------------- the borders (borders.json), read and indexed at the first lookup ---------------- */

let IDX = null;

/**
 * A country's border as typed arrays: x, y (1e-4 degrees) of every point, its edge from there (to eb, in part ep) and
 * the edges of each band of latitude; null when the file has none for it.
 */
function indexOf(parts) {
    if (!Array.isArray(parts) || !parts.length) return null;
    let nv = 0;
    parts.forEach((p) => p.forEach((r) => { nv += r.length >> 1; }));
    const x = new Int32Array(nv), y = new Int32Array(nv), eb = new Int32Array(nv), ep = new Uint16Array(nv);
    let v = 0;
    parts.forEach((p, pi) => p.forEach((r) => {
        const v0 = v;
        let px = 0, py = 0;
        for (let k = 0; k + 1 < r.length; k += 2) { px += r[k]; py += r[k + 1]; x[v] = px; y[v] = py; v++; }
        for (let k = v0; k < v; k++) { eb[k] = k + 1 < v ? k + 1 : v0; ep[k] = pi; }
    }));
    const bands = new Map();
    for (let e = 0; e < nv; e++) {
        const b0 = Math.floor(Math.min(y[e], y[eb[e]]) / BAND), b1 = Math.floor(Math.max(y[e], y[eb[e]]) / BAND);
        for (let b = b0; b <= b1; b++) { const l = bands.get(b); if (l) l.push(e); else bands.set(b, [e]); }
    }
    const byBand = new Map();
    bands.forEach((l, b) => byBand.set(b, Int32Array.from(l)));
    return { x, y, eb, ep, parts: parts.length, bands: byBand, stamp: new Uint32Array(nv), mark: 0 };
}

/** Parts as the file has them: a non-empty list of non-empty lists of rings, each 3 points or more of integers. */
const okParts = (parts) => Array.isArray(parts) && parts.length > 0 &&
    parts.every((p) => Array.isArray(p) && p.length > 0 && p.every((r) => Array.isArray(r) && r.length >= 6 && r.length % 2 === 0 && r.every(Number.isInteger)));

/**
 * The borders of the 56 and the other land (LAND: the land of the boxes none of the 56 holds there), read and indexed
 * at the first call of the builder's life (the parsed file goes again). A file missing, cut or without a country (a
 * hand edit, a countries.json newer than it): throws { code: 'borders' }, the run is not taken (main.js fileRun keeps
 * the caches as they are), never every row 'outside'.
 */
function index(cc) {
    if (!IDX) {
        let o = null;
        try { o = JSON.parse(fs.readFileSync(path.join(__dirname, 'borders.json'), 'utf8')); } catch (e) { o = null; }
        if (!o || o.scale !== 10000 || !o.countries || typeof o.countries !== 'object' || !S.COUNTRIES.every((c) => okParts(o.countries[c.cc])) || !okParts(o.land)) {
            throw Object.assign(new Error('borders.json'), { code: 'borders' });
        }
        const all = {};
        S.COUNTRIES.forEach((c) => { all[c.cc] = indexOf(o.countries[c.cc]); });
        all[LAND] = indexOf(o.land);
        IDX = all;
    }
    return IDX[cc] || null;
}

/** Inside a country's border (even-odd per part, a ray to the east). */
function inside(cc, lat, lon) {
    const I = index(cc);
    if (!I) return false;
    const list = I.bands.get(Math.floor(lat * 1e4 / BAND));
    if (!list) return false;
    const py = lat * 1e4, px = lon * 1e4;
    const odd = new Uint8Array(I.parts);
    for (let k = 0; k < list.length; k++) {
        const a = list[k], b = I.eb[a];
        const ya = I.y[a], yb = I.y[b];
        if ((ya > py) !== (yb > py) && px < I.x[a] + (py - ya) * (I.x[b] - I.x[a]) / (yb - ya)) odd[I.ep[a]] ^= 1;
    }
    for (let p = 0; p < I.parts; p++) if (odd[p]) return true;
    return false;
}

/** Distance (m) from a country's border line within D m, else Infinity (flat: good to a metre at 2 km). */
function edgeDist(cc, lat, lon, D) {
    const I = index(cc);
    if (!I) return Infinity;
    const ky = 110574, kx = 111320 * Math.cos(lat * Math.PI / 180);
    const dy = D / ky * 1e4, dx = D / Math.max(1, kx) * 1e4;
    const py = lat * 1e4, px = lon * 1e4;
    if (++I.mark === 0xffffffff) { I.stamp.fill(0); I.mark = 1; }
    let best = Infinity;
    for (let b = Math.floor((py - dy) / BAND); b <= Math.floor((py + dy) / BAND); b++) {
        const list = I.bands.get(b);
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
            const e = list[k];
            if (I.stamp[e] === I.mark) continue;
            I.stamp[e] = I.mark;
            const a = e, c = I.eb[e];
            if ((I.x[a] < px - dx && I.x[c] < px - dx) || (I.x[a] > px + dx && I.x[c] > px + dx) || (I.y[a] < py - dy && I.y[c] < py - dy) || (I.y[a] > py + dy && I.y[c] > py + dy)) continue;
            // metres east and north of the point
            const ax = (I.x[a] - px) / 1e4 * kx, ay = (I.y[a] - py) / 1e4 * ky, cx = (I.x[c] - px) / 1e4 * kx, cy = (I.y[c] - py) / 1e4 * ky;
            const vx = cx - ax, vy = cy - ay, l2 = vx * vx + vy * vy;
            const t = l2 > 0 ? Math.max(0, Math.min(1, -(ax * vx + ay * vy) / l2)) : 0;
            const d = Math.hypot(ax + t * vx, ay + t * vy);
            if (d < best) best = d;
        }
    }
    return best <= D ? best : Infinity;
}

/* ---------------- the labels: cameras of a known country ---------------- */

/** An empty set of labels; add() records with a country, then done() before assign(). */
function labels() {
    const L = { lat: [], lon: [], cc: [], perCc: {}, grid: new Map(), n: 0 };
    L.add = (lat, lon, cc) => {
        if (!(typeof lat === 'number' && isFinite(lat) && typeof lon === 'number' && isFinite(lon)) || CCI[cc] === undefined) return;
        const i = L.n++;
        L.lat.push(lat); L.lon.push(lon); L.cc.push(CCI[cc]);
        L.perCc[cc] = (L.perCc[cc] || 0) + 1;
        const k = cellKey(Math.floor(lat / CELL), Math.floor(lon / CELL));
        const cell = L.grid.get(k);
        if (cell) cell.push(i); else L.grid.set(k, [i]);
    };
    L.done = () => { L.lat = Float64Array.from(L.lat); L.lon = Float64Array.from(L.lon); L.cc = Uint8Array.from(L.cc); return L; };
    return L;
}

/** The nearest label passing ok(i) within D m (a few cells). -> { i, d } | null */
function nearest(L, lat, lon, D, ok) {
    const ci = Math.floor(lat / CELL), cj = Math.floor(lon / CELL);
    const kx = 111000 * Math.max(0.05, Math.cos(lat * Math.PI / 180));
    const ri = Math.ceil(D / 111000 / CELL), rj = Math.ceil(D / kx / CELL);
    let best = -1, bd = Infinity;
    for (let i = ci - ri; i <= ci + ri; i++) {
        for (let j = cj - rj; j <= cj + rj; j++) {
            const cell = L.grid.get(cellKey(i, j));
            if (!cell) continue;
            for (const x of cell) {
                const d = G.dist(lat, lon, L.lat[x], L.lon[x]);
                if (d <= D && d < bd && ok(x)) { bd = d; best = x; }
            }
        }
    }
    return best >= 0 ? { i: best, d: bd } : null;
}

/** -> { cc, how: 'exact' | 'border' | 'labels' | 'coast' | 'sea' } or { cc: null, how: 'outside' } */
function assign(L, lat, lon) {
    const cands = S.candidates(lat, lon);
    if (!cands.length) return { cc: null, how: 'outside' };
    const ok = cands.map((c) => CCI[c]);
    const nb = nearest(L, lat, lon, EXACT_M, (i) => ok.indexOf(L.cc[i]) >= 0);
    if (nb) return { cc: S.COUNTRIES[L.cc[nb.i]].cc, how: 'exact' };
    const holds = cands.filter((c) => inside(c, lat, lon));
    if (holds.length === 1) return labelled(L, ok, lat, lon, { cc: holds[0], how: 'border' });
    if (holds.length > 1) {
        // deeper in: farther from its own line (none within 2 km: deeper than any that has one)
        let cc = holds[0], deep = -1;
        holds.forEach((c) => { const d = edgeDist(c, lat, lon, COAST_M); const v = d === Infinity ? COAST_M + 1 : d; if (v > deep) { deep = v; cc = c; } });
        return labelled(L, ok, lat, lon, { cc, how: 'border' });
    }
    if (inside(LAND, lat, lon)) {
        // land none of the 56 holds there: a candidate's line within 500 m (Natural Earth's lie some hundred metres off)
        let cc = null, bd = Infinity;
        cands.forEach((c) => { const d = edgeDist(c, lat, lon, LAND_M); if (d < bd) { bd = d; cc = c; } });
        return cc ? labelled(L, ok, lat, lon, { cc, how: 'coast' }) : { cc: null, how: 'outside' };
    }
    const r = sea(cands, lat, lon);
    if (!r) return { cc: null, how: 'outside' };
    return r.how === 'coast' ? labelled(L, ok, lat, lon, r) : r;
}

/**
 * Natural Earth's line some hundred metres off: within 1.5 km of the decided country's line, no label of it within
 * 500 m and one of another candidate there (OpenStreetMap's area is exact): that one ('labels'). r: { cc, how }
 */
function labelled(L, ok, lat, lon, r) {
    if (ok.length < 2 || edgeDist(r.cc, lat, lon, LINE_M) === Infinity) return r;
    const me = CCI[r.cc];
    if (nearest(L, lat, lon, NEAR_M, (i) => L.cc[i] === me)) return r;
    const nb = nearest(L, lat, lon, NEAR_M, (i) => ok.indexOf(L.cc[i]) >= 0);
    return nb ? { cc: S.COUNTRIES[L.cc[nb.i]].cc, how: 'labels' } : r;
}

/**
 * On none of Natural Earth's land (the sea by a coast, a harbour; an island town, a dam, a bridge it leaves out): the
 * candidate whose border is the nearest land within 10 km, no other country's land nearer ('coast' within 2 km, else
 * 'sea'). -> { cc, how } | null
 */
function sea(cands, lat, lon) {
    let cc = null, bd = Infinity;
    cands.forEach((c) => { const d = edgeDist(c, lat, lon, SEA_M); if (d < bd) { bd = d; cc = c; } });
    if (!cc) return null;
    const kx = 111320 * Math.cos(lat * Math.PI / 180), dLat = bd / 110574, dLon = bd / Math.max(1, kx);
    const near = (b) => !(lat < b[0] - dLat || lat > b[2] + dLat || lon < b[1] - dLon || lon > b[3] + dLon);
    if (edgeDist(LAND, lat, lon, bd) < bd) return null;
    for (const c of S.COUNTRIES) {
        if (cands.indexOf(c.cc) >= 0 || !(Array.isArray(c.boxes) ? c.boxes : [c.bbox]).some(near)) continue;
        if (edgeDist(c.cc, lat, lon, bd) < bd) return null;
    }
    return { cc, how: bd <= COAST_M ? 'coast' : 'sea' };
}

/** The heap the borders hold once indexed (bytes; checks and measurements). */
function bordersBytes() {
    let n = 0;
    index('RS');
    Object.keys(IDX).forEach((cc) => {
        const I = IDX[cc];
        if (!I) return;
        n += I.x.byteLength * 3 + I.ep.byteLength + I.stamp.byteLength;
        I.bands.forEach((l) => { n += l.byteLength + 16; });
    });
    return n;
}

module.exports = { RULE, labels, assign, nearest, inside, edgeDist, inUnion, bordersBytes, CELL, EXACT_M, COAST_M, SEA_M, LAND_M, LINE_M, NEAR_M, LAND };
