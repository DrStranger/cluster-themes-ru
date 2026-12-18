'use strict';
/**
 * country.js - the country of a point that came without one (a camera file: SCDB has none), server/CAMS.md "File
 * sources". Labels: the cameras of the sources whose country is exact (OpenStreetMap by the country's area, an official
 * feed by its country), as files.js reads them from out/src; never out/db or cc_grid.json, which hold file rows
 * themselves after the first build. Per point:
 *   1. the countries whose bbox (or boxes) holds it (settings.candidates); none -> dropped, 'outside';
 *   2. the nearest label of one of them within 100 m -> its country ('exact'); else within 15 km ('near');
 *   3. else the one candidate ('box'); else the one candidate without a single label, its OpenStreetMap empty or
 *      missing ('empty'); else the smallest bbox ('smallest');
 *   4. decided by 'box' or 'smallest', its country has 200 labels or more and none within 60 km -> dropped, 'far': land
 *      outside the 56 inside a rough bbox (western Anatolia in Greece's, northern Iran in Azerbaijan's).
 * The smallest bbox alone is often wrong near borders; a wider net than 15 km pulls the points of a country without
 * labels (Kosovo) into its neighbours.
 */
const G = require('./geo');
const S = require('./settings');

const CELL = 0.05;
const EXACT_M = 100;
const NEAR_M = 15000;
const FAR_M = 60000;
const FAR_MIN = 200;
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

/** Visits the labels within D m of (lat, lon) cell by cell: fn(i, d) -> true stops. */
function scan(L, lat, lon, D, fn) {
    const ci = Math.floor(lat / CELL), cj = Math.floor(lon / CELL);
    const kx = 111000 * Math.max(0.05, Math.cos(lat * Math.PI / 180));
    const ri = Math.ceil(D / 111000 / CELL) + 1, rj = Math.ceil(D / kx / CELL) + 1;
    const dl = D / 111000 * 1.01 + 1e-6, dk = D / kx * 1.01 + 1e-6;
    for (let i = ci - ri; i <= ci + ri; i++) {
        for (let j = cj - rj; j <= cj + rj; j++) {
            const cell = L.grid.get(cellKey(i, j));
            if (!cell) continue;
            for (const x of cell) {
                if (Math.abs(L.lat[x] - lat) > dl || Math.abs(L.lon[x] - lon) > dk) continue;
                const d = G.dist(lat, lon, L.lat[x], L.lon[x]);
                if (d <= D && fn(x, d)) return true;
            }
        }
    }
    return false;
}

/** The nearest label passing ok(i) within D m, searched in growing circles (dense towns stay cheap). -> { i, d } | null */
function nearest(L, lat, lon, D, ok) {
    for (const r of [EXACT_M, 1000, 4000, D]) {
        if (r > D) break;
        let best = -1, bd = Infinity;
        scan(L, lat, lon, r, (i, d) => { if (d < bd && ok(i)) { bd = d; best = i; } return false; });
        if (best >= 0) return { i: best, d: bd };
        if (r === D) break;
    }
    return null;
}

/** -> { cc, how: 'exact' | 'near' | 'box' | 'empty' | 'smallest' } or { cc: null, how: 'outside' | 'far' } */
function assign(L, lat, lon) {
    const cands = S.candidates(lat, lon);
    if (!cands.length) return { cc: null, how: 'outside' };
    const ok = cands.map((c) => CCI[c]);
    const nb = nearest(L, lat, lon, NEAR_M, (i) => ok.indexOf(L.cc[i]) >= 0);
    if (nb) return { cc: S.COUNTRIES[L.cc[nb.i]].cc, how: nb.d <= EXACT_M ? 'exact' : 'near' };
    let cc, how;
    const bare = cands.filter((c) => !(L.perCc[c] > 0));
    if (cands.length === 1) { cc = cands[0]; how = 'box'; } else if (bare.length === 1) { cc = bare[0]; how = 'empty'; } else {
        cc = S.guessCountry(lat, lon);
        if (cands.indexOf(cc) < 0) cc = cands[0];
        how = 'smallest';
    }
    if ((how === 'box' || how === 'smallest') && (L.perCc[cc] || 0) >= FAR_MIN) {
        const want = CCI[cc];
        if (!scan(L, lat, lon, FAR_M, (i) => L.cc[i] === want)) return { cc: null, how: 'far' };
    }
    return { cc, how };
}

module.exports = { labels, assign, nearest, inUnion, CELL, EXACT_M, NEAR_M, FAR_M, FAR_MIN };
