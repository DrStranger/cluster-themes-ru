'use strict';
/**
 * cams_borders.js - makes server/cams/borders.json, the borders of the camera base's 56 countries and territories
 * (server/cams/countries.json) that the country rule of the camera files uses (server/cams/country.js, server/CAMS.md
 * "File sources"), from Natural Earth's admin-0 countries at 1:10m (public domain, https://www.naturalearthdata.com/):
 * ne_10m_admin_0_countries.zip of https://naciscdn.org/naturalearth/10m/cultural/, version 5.1.1 (13.05.2022, 4 930 492
 * bytes, sha256 ce1ac7036499a0edd641fbc093cd209a98f96a49d2eca8480aaacad35138a7f6).
 *
 *   node tools/cams_borders.js <path of ne_10m_admin_0_countries.zip> [out file]      (default server/cams/borders.json)
 *
 * The zip is read as data only (its central directory, deflate, the .shp polygons and the .dbf fields; nothing in it is
 * run), each part capped. Per country:
 *   - the Natural Earth records of its code (ISO_A2_EH, else ISO_A2); Cyprus with Northern Cyprus, the UN buffer zone
 *     and the two British bases (OpenStreetMap's Cyprus is the whole island, and no other of the 56 holds them); Finland
 *     with Åland (its eastern islands only: Finland's bbox ends east of Mariehamn); Crimea, a ring of Russia's in
 *     Natural Earth's default view, with Ukraine, as in OpenStreetMap, whose cameras are the rule's other half;
 *   - every point Natural Earth has (they lie 0.1 to 1 km apart: Douglas-Peucker at 50 m would save 4 %), rounded to
 *     1e-4 degrees (11 m north-south, under 8 m east-west here), a point repeated by the rounding once; a vertex two
 *     neighbours share stays shared, so they meet without a gap or an overlap;
 *   - Gibraltar, Monaco and Pas de la Casa redrawn (FIX: Natural Earth has them a kilometre or more off), each polygon
 *     clipped to its country's bbox first (the others keep their land past it: no border would hold it);
 *   - clipped to its bbox, or to each of its boxes (countries.json: the European parts of Russia, Turkey, Kazakhstan;
 *     France without its overseas departments): one part per box, so a point is in a country only where its bbox
 *     holds it, as the candidates of the rule (settings.candidates);
 *   - without the lines that hold no border (cancel): edges of a part that overlap on one line cancel in pairs, as in
 *     the even-odd rule (the clip's bridges along a box edge, the outline a fix cut away and its piece, the line between
 *     two records of one country: Crimea, Cyprus), so every line left has the country on one side only (country.js
 *     measures to the lines: the sea, the coast, the 1.5 km of a line); the inside of every point stays as it was.
 * And the other land: per box of the 56, the land in it that none of the 56 holds there (the country rule drops a point
 * on it, and the sea beside it is not the 56's), Natural Earth's records as they are, its lines that hold no border
 * dropped alike.
 * Out: { v, source, scale: 10000, countries: { CC: [part, ...] }, land: [part, ...] }, a part a list of rings, a ring a
 * flat list of integers (1e-4 degrees): lon, lat of its first point, then the differences to the one before; inside a
 * part by the even-odd rule (a hole is a ring inside another: Italy's around San Marino and the Vatican). One country a
 * line, the land the last. Prints the points per country and the file's size.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const COUNTRIES = require(path.join(ROOT, 'server', 'cams', 'countries.json')).countries;
const SCALE = 10000;
const ZIP_MAX = 16 * 1048576;
const PART_MAX = 32 * 1048576;
/** Natural Earth records (ADM0_A3) added to one of the 56 beside those of its own code. */
const EXTRA = { CYN: 'CY', CNM: 'CY', ESB: 'CY', WSB: 'CY', ALD: 'FI' };
/** Crimea: a ring of Russia's that lies wholly in this box [s, w, n, e] goes to Ukraine. */
const CRIMEA = [44.3, 32.4, 46.3, 36.7];
/**
 * Microstates Natural Earth draws a kilometre or more off at 1:10m, redrawn from public maps (to about 100 m), each a
 * convex polygon of [lat, lon]. set: the country is the polygon (its land and its water: Natural Earth's coast there is
 * as coarse), the others lose what of theirs lies in it, and Natural Earth's own outline of it outside the polygon goes
 * to rest; add: the land of from inside the polygon goes to the country.
 */
const FIX = [
    // the frontier fence north of the airport (Natural Earth's line: 1.5 km south of it, across the runway)
    { cc: 'GI', set: [[36.1000, -5.3700], [36.1553, -5.3700], [36.1553, -5.3200], [36.1000, -5.3200]], rest: 'ES' },
    // Fontvieille to Larvotto below Beausoleil (Natural Earth's Monaco: 3 km too far west, Cap-d'Ail and La Turbie in it,
    // the Rock and Fontvieille in its sea)
    { cc: 'MC', set: [[43.7262, 7.4095], [43.7305, 7.4105], [43.7335, 7.4140], [43.7408, 7.4230], [43.7488, 7.4330], [43.7516, 7.4372], [43.7519, 7.4392],
        [43.7495, 7.4400], [43.7300, 7.4440], [43.7200, 7.4200], [43.7200, 7.4095]], rest: 'FR' },
    // Pas de la Casa, up to the Ariège east of the town (Natural Earth: in France)
    { cc: 'AD', add: [[42.5270, 1.7060], [42.5500, 1.7160], [42.5500, 1.7290], [42.5465, 1.7370], [42.5340, 1.7380]], from: 'FR' }
];

function fail(msg) { throw new Error(msg); }

/** The files of a zip (stored or deflated), from its central directory. -> { name: Buffer } */
function unzip(buf) {
    const out = {};
    let e = buf.length - 22;
    while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
    if (e < 0) fail('not a zip');
    const n = buf.readUInt16LE(e + 10);
    let p = buf.readUInt32LE(e + 16);
    for (let i = 0; i < n; i++) {
        if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) fail('bad zip directory');
        const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
        const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
        const name = buf.slice(p + 46, p + 46 + nl).toString('utf8');
        p += 46 + nl + xl + cl;
        if (usize > PART_MAX || off + 30 > buf.length || buf.readUInt32LE(off) !== 0x04034b50) fail('bad zip entry');
        const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
        if (start + csize > buf.length) fail('bad zip entry');
        const data = buf.slice(start, start + csize);
        if (method === 0) out[path.basename(name)] = data;
        else if (method === 8) out[path.basename(name)] = zlib.inflateRawSync(data, { maxOutputLength: PART_MAX });
    }
    return out;
}

/** The records of a .dbf: [{ FIELD: 'value' }] (padding and NUL bytes off). */
function dbf(buf) {
    const n = buf.readUInt32LE(4), hl = buf.readUInt16LE(8), rl = buf.readUInt16LE(10);
    const fields = [];
    for (let p = 32; p < hl && buf[p] !== 0x0d; p += 32) fields.push({ name: buf.slice(p, p + 11).toString('latin1').replace(/\0.*$/, ''), len: buf[p + 16] });
    if (hl + n * rl > buf.length) fail('short dbf');
    const recs = [];
    for (let i = 0; i < n; i++) {
        let p = hl + i * rl + 1;
        const r = {};
        for (const f of fields) { r[f.name] = buf.slice(p, p + f.len).toString('utf8').replace(/\0/g, ' ').trim(); p += f.len; }
        recs.push(r);
    }
    return recs;
}

/** The polygons of a .shp, in record order: [[ring of [lon, lat]]] (null for a null shape). */
function shp(buf) {
    const out = [];
    let p = 100;
    while (p + 8 <= buf.length) {
        const len = buf.readInt32BE(p + 4) * 2;
        const c = p + 8;
        if (len < 4 || c + len > buf.length) fail('short shp');
        const type = buf.readInt32LE(c);
        if (type === 0) out.push(null);
        else if (type === 5) {
            const np = buf.readInt32LE(c + 36), nv = buf.readInt32LE(c + 40);
            if (np < 0 || nv < 0 || 44 + np * 4 + nv * 16 > len) fail('bad polygon');
            const parts = [];
            for (let k = 0; k < np; k++) parts.push(buf.readInt32LE(c + 44 + k * 4));
            const pts = c + 44 + np * 4;
            const rings = [];
            for (let k = 0; k < np; k++) {
                const a = parts[k], b = k + 1 < np ? parts[k + 1] : nv;
                const ring = [];
                for (let v = a; v < b; v++) ring.push([buf.readDoubleLE(pts + v * 16), buf.readDoubleLE(pts + v * 16 + 8)]);
                rings.push(ring);
            }
            out.push(rings);
        } else fail('shape type ' + type);
        p = c + len;
    }
    return out;
}

/** Sutherland-Hodgman: a ring clipped to box [s, w, n, e]; the even-odd area it holds is the ring's inside the box. */
function clip(ring, box) {
    const [s, w, n, e] = box;
    const edges = [
        [(q) => q[0] >= w, (a, b) => [w, a[1] + (b[1] - a[1]) * (w - a[0]) / (b[0] - a[0])]],
        [(q) => q[0] <= e, (a, b) => [e, a[1] + (b[1] - a[1]) * (e - a[0]) / (b[0] - a[0])]],
        [(q) => q[1] >= s, (a, b) => [a[0] + (b[0] - a[0]) * (s - a[1]) / (b[1] - a[1]), s]],
        [(q) => q[1] <= n, (a, b) => [a[0] + (b[0] - a[0]) * (n - a[1]) / (b[1] - a[1]), n]]
    ];
    let out = ring;
    for (const [inside, cut] of edges) {
        const src = out;
        out = [];
        for (let k = 0; k < src.length; k++) {
            const cur = src[k], prev = src[(k + src.length - 1) % src.length];
            if (inside(cur)) {
                if (!inside(prev)) out.push(cut(prev, cur));
                out.push(cur);
            } else if (inside(prev)) out.push(cut(prev, cur));
        }
        if (!out.length) break;
    }
    return out;
}

/** Sutherland-Hodgman with a convex polygon ([lon, lat], either way round): the even-odd inside of the ring within it. */
function clipConvex(ring, poly) {
    let area = 0;
    for (let k = 0; k < poly.length; k++) { const a = poly[k], b = poly[(k + 1) % poly.length]; area += a[0] * b[1] - b[0] * a[1]; }
    const P = area < 0 ? poly.slice().reverse() : poly;             // counter-clockwise: the inside on the left
    let out = ring;
    for (let k = 0; k < P.length && out.length; k++) {
        const a = P[k], b = P[(k + 1) % P.length];
        const side = (q) => (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
        const cut = (p, q) => { const sp = side(p), sq = side(q), t = sp / (sp - sq); return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; };
        const src = out;
        out = [];
        for (let i = 0; i < src.length; i++) {
            const cur = src[i], prev = src[(i + src.length - 1) % src.length];
            if (side(cur) >= 0) {
                if (side(prev) < 0) out.push(cut(prev, cur));
                out.push(cur);
            } else if (side(prev) >= 0) out.push(cut(prev, cur));
        }
    }
    return out;
}

/**
 * A ring ([lon, lat]) with a point added where an edge crosses the polygon's outline: the piece clipConvex cuts from it
 * then shares that point with it (rounded alike), so the stretch the piece doubles cancels whole (cancel).
 */
function splitAt(ring, poly) {
    const out = [];
    for (let k = 0; k < ring.length; k++) {
        const a = ring[k], b = ring[(k + 1) % ring.length];
        out.push(a);
        const ts = [];
        for (let i = 0; i < poly.length; i++) {
            const c = poly[i], d = poly[(i + 1) % poly.length];
            const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1];
            const den = rx * sy - ry * sx;
            if (!den) continue;
            const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den, u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
            if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
        }
        ts.sort((x, y) => x - y).forEach((t) => out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]));
    }
    return out;
}

/** The rings of each of the 56 ({ CC: [ring of [lon, lat]] }) after FIX, in place (even-odd: a piece added twice goes). */
function applyFix(rings, fixes) {
    const pieces = (list, poly) => list.map((r) => clipConvex(r, poly)).filter((r) => r.length >= 3);
    for (const f of fixes) {
        const poly = (f.set || f.add).map((q) => [q[1], q[0]]);
        const split = (list) => list.map((r) => splitAt(r, poly));
        if (f.set) {
            const own = split(rings[f.cc]);
            Object.keys(rings).forEach((cc) => { if (cc !== f.cc) { const l = split(rings[cc]); rings[cc] = l.concat(pieces(l, poly)); } });
            rings[f.rest] = rings[f.rest].concat(own, pieces(own, poly));
            rings[f.cc] = [poly];
        } else {
            const from = split(rings[f.from]);
            const p = pieces(from, poly);
            if (!p.length) fail('fix ' + f.cc + ': nothing of ' + f.from + ' in its polygon');
            rings[f.cc] = rings[f.cc].concat(p);
            rings[f.from] = from.concat(p);
        }
    }
    return rings;
}

/** A ring as integers (1e-4 degrees), without repeated points and the closing one; null when under 3 points. */
function toInts(ring) {
    const out = [];
    for (const q of ring) {
        const x = Math.round(q[0] * SCALE), y = Math.round(q[1] * SCALE);
        const l = out[out.length - 1];
        if (!l || l[0] !== x || l[1] !== y) out.push([x, y]);
    }
    while (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
    return out.length >= 3 ? out : null;
}

const gcd = (a, b) => { while (b) { const t = a % b; a = b; b = t; } return a; };
/**
 * The rings of one part (integer points) without the lines that hold no border: the even-odd inside of a part is the
 * sum of its edges mod 2, so edges on one line that overlap cancel where they overlap an even number of times (the box
 * clip's bridges along a box edge, the outline a fix cut away and the piece that cancels it, the line between two records
 * of one country: Crimea and Ukraine, the parts of Cyprus). What is left is cut at the points of the edges on its line
 * and chained into rings again; the inside of every point stays as it was, and every line left has the part on one side
 * only (country.js edgeDist measures to it). -> rings of [x, y], 3 points or more
 */
function cancel(rings) {
    const lines = new Map();            // a line (direction reduced, its offset) -> { pts: Map t -> point, ends: [t] }
    rings.forEach((r) => r.forEach((a, k) => {
        const b = r[(k + 1) % r.length];
        let dx = b[0] - a[0], dy = b[1] - a[1];
        if (!dx && !dy) return;
        const g = gcd(Math.abs(dx), Math.abs(dy));
        dx /= g; dy /= g;
        if (dx < 0 || (dx === 0 && dy < 0)) { dx = -dx; dy = -dy; }
        const key = dx + ',' + dy + ',' + (dy * a[0] - dx * a[1]);
        let L = lines.get(key);
        if (!L) lines.set(key, (L = { dx, dy, pts: new Map(), ends: [] }));
        for (const q of [a, b]) { const t = dx * q[0] + dy * q[1]; L.pts.set(t, q); L.ends.push(t); }
    }));
    // per line: the stretches between two neighbouring points covered an odd number of times
    const segs = [];
    lines.forEach((L) => {
        const ts = L.ends.sort((a, b) => a - b);
        let odd = 0;
        for (let i = 0; i < ts.length;) {
            let j = i;
            while (j < ts.length && ts[j] === ts[i]) j++;
            odd ^= (j - i) & 1;
            if (odd && j < ts.length) segs.push([L.pts.get(ts[i]), L.pts.get(ts[j])]);
            i = j;
        }
    });
    // chained again: every point has an even number of stretches, so a walk from a point ends there
    const key = (q) => q[0] + ',' + q[1];
    const at = new Map();
    segs.forEach((s, i) => s.forEach((q) => { const k = key(q); const l = at.get(k); if (l) l.push(i); else at.set(k, [i]); }));
    const used = new Uint8Array(segs.length);
    const out = [];
    for (let i = 0; i < segs.length; i++) {
        if (used[i]) continue;
        used[i] = 1;
        const start = key(segs[i][0]);
        const ring = [segs[i][0]];
        let cur = segs[i][1];
        while (key(cur) !== start) {
            ring.push(cur);
            const next = at.get(key(cur)).find((x) => !used[x]);
            if (next === undefined) fail('borders: an open line at ' + key(cur));
            used[next] = 1;
            cur = key(segs[next][0]) === key(cur) ? segs[next][1] : segs[next][0];
        }
        if (ring.length >= 3) out.push(ring);
    }
    return out;
}

/** The fixes with each polygon clipped to its country's bbox (land past it is in no border of it: the others keep it). */
function fixesIn(fixes, countries) {
    return fixes.map((f) => {
        const c = countries.find((x) => x.cc === f.cc);
        if (!c || Array.isArray(c.boxes)) fail('fix ' + f.cc + ': not a country of one bbox');
        const b = c.bbox;
        const poly = clipConvex((f.set || f.add).map((q) => [q[1], q[0]]), [[b[1], b[0]], [b[3], b[0]], [b[3], b[2]], [b[1], b[2]]]).map((q) => [q[1], q[0]]);
        if (poly.length < 3) fail('fix ' + f.cc + ': its polygon is outside its bbox');
        return Object.assign({}, f, f.set ? { set: poly } : { add: poly });
    });
}

const within = (ring, b) => ring.every((q) => q[1] >= b[0] && q[1] <= b[2] && q[0] >= b[1] && q[0] <= b[3]);
/** Box b [s, w, n, e] without box o: the rectangles of b outside o (none to four). */
function minus(b, o) {
    if (o[0] >= b[2] || o[2] <= b[0] || o[1] >= b[3] || o[3] <= b[1]) return [b];
    const out = [];
    const s = Math.max(b[0], o[0]), n = Math.min(b[2], o[2]);
    if (o[0] > b[0]) out.push([b[0], b[1], o[0], b[3]]);
    if (o[2] < b[2]) out.push([o[2], b[1], b[2], b[3]]);
    if (o[1] > b[1]) out.push([s, b[1], n, o[1]]);
    if (o[3] < b[3]) out.push([s, o[3], n, b[3]]);
    return out;
}
/** [s, w, n, e] of a ring of [lon, lat]. */
const extent = (ring) => ring.reduce((e, q) => [Math.min(e[0], q[1]), Math.min(e[1], q[0]), Math.max(e[2], q[1]), Math.max(e[3], q[0])], [90, 180, -90, -180]);
/** A ring of integers as the file's flat list: the first point, then the differences. */
function flat(ints) {
    const f = [ints[0][0], ints[0][1]];
    for (let k = 1; k < ints.length; k++) f.push(ints[k][0] - ints[k - 1][0], ints[k][1] - ints[k - 1][1]);
    return f;
}

/** -> { obj (the file's object), stats: ['CC n -> m'], vIn, vOut, version } */
function build(zipFile) {
    const buf = fs.readFileSync(zipFile);
    if (buf.length > ZIP_MAX) fail('zip over ' + ZIP_MAX + ' bytes');
    const z = unzip(buf);
    const dbfName = Object.keys(z).find((n) => /admin_0_countries\.dbf$/.test(n)), shpName = Object.keys(z).find((n) => /admin_0_countries\.shp$/.test(n));
    if (!dbfName || !shpName) fail('no ne_10m_admin_0_countries .shp / .dbf in the zip');
    const recs = dbf(z[dbfName]), polys = shp(z[shpName]);
    if (recs.length !== polys.length) fail('dbf and shp differ');
    const vName = Object.keys(z).find((n) => /VERSION\.txt$/.test(n));
    const version = vName ? z[vName].toString('utf8').trim().slice(0, 20) : '?';
    const want = new Set(COUNTRIES.map((c) => c.cc));
    const ccOf = (r) => { const code = r.ISO_A2_EH && r.ISO_A2_EH !== '-99' ? r.ISO_A2_EH : r.ISO_A2; return EXTRA[r.ADM0_A3] || (want.has(code) ? code : null); };
    const rings = {};
    COUNTRIES.forEach((c) => { rings[c.cc] = []; });
    let crimea = 0;
    recs.forEach((r, i) => {
        const cc = ccOf(r);
        if (!cc || !polys[i]) return;
        polys[i].forEach((ring) => {
            if (cc === 'RU' && within(ring, CRIMEA)) { rings.UA.push(ring); crimea++; } else rings[cc].push(ring);
        });
    });
    if (crimea !== 1) fail('Crimea: ' + crimea + ' rings of Russia in its box, not 1');
    COUNTRIES.forEach((c) => { if (!rings[c.cc].length) fail('no polygon for ' + c.cc); });
    applyFix(rings, fixesIn(FIX, COUNTRIES));
    const out = {};
    const stats = [];
    let vIn = 0, vOut = 0;
    for (const c of COUNTRIES) {
        const boxes = Array.isArray(c.boxes) ? c.boxes : [c.bbox];
        const parts = boxes.map(() => []);
        let nIn = 0, nOut = 0;
        for (const ring of rings[c.cc]) {
            nIn += ring.length;
            boxes.forEach((box, bi) => {
                const cl = clip(ring, box);
                const ints = cl.length >= 3 ? toInts(cl) : null;
                if (ints) parts[bi].push(ints);
            });
        }
        out[c.cc] = parts.map((p) => cancel(p).map((r) => { nOut += r.length; return flat(r); })).filter((p) => p.length);
        if (!out[c.cc].length) fail('nothing of ' + c.cc + ' inside its bbox');
        vIn += nIn;
        vOut += nOut;
        stats.push(c.cc + ' ' + nIn + ' -> ' + nOut);
    }
    // the other land, per box of the 56: what of the land in it none of the 56 holds there (another country's, or one of
    // the 56 beyond its own boxes: Anatolia in Greece's bbox, Asian Kazakhstan in Russia's box, a sliver past a bbox's
    // rounding), clipped to the box, or for one of the 56 to the rectangles of the box outside its own boxes
    const boxesOf = {};
    const BOXES = [];
    COUNTRIES.forEach((c) => { boxesOf[c.cc] = Array.isArray(c.boxes) ? c.boxes : [c.bbox]; boxesOf[c.cc].forEach((b) => BOXES.push({ cc: c.cc, b })); });
    const land = BOXES.map(() => []);
    let vLand = 0;
    recs.forEach((r, i) => {
        const cc = ccOf(r);
        const rs = (polys[i] || []).map((ring) => ({ ring, ext: extent(ring) }));
        BOXES.forEach(({ cc: bc, b }, bi) => {
            if (cc === bc) return;
            let rects = [b];
            if (cc) boxesOf[cc].forEach((o) => { rects = [].concat(...rects.map((x) => minus(x, o))); });
            rects.forEach((x) => rs.forEach((q) => {
                if (q.ext[0] > x[2] || q.ext[2] < x[0] || q.ext[1] > x[3] || q.ext[3] < x[1]) return;
                const cl = clip(q.ring, x);
                const ints = cl.length >= 3 ? toInts(cl) : null;
                if (ints) land[bi].push(ints);
            }));
        });
    });
    const landOut = land.map((p) => cancel(p).map((r) => { vLand += r.length; return flat(r); }));
    const obj = {
        v: 1,
        source: 'Natural Earth admin-0 countries 1:10m, version ' + version + ' (public domain, naturalearthdata.com), made by tools/cams_borders.js: ' +
            'rounded to 1e-4 degrees, clipped to the bbox or boxes of countries.json; Crimea with Ukraine, Cyprus the whole island, Finland with Aland; ' +
            'Gibraltar, Monaco and Pas de la Casa redrawn; lines that overlap cancelled (even-odd); land: the land of other countries in the boxes',
        scale: SCALE,
        countries: out,
        land: landOut.filter((p) => p.length)
    };
    stats.push('land ' + vLand);
    return { obj, stats, vIn, vOut, vLand, version };
}

/** The file's text: one country a line (a new Natural Earth reads as a diff per country). */
function text(obj) {
    return '{"v":1,"source":' + JSON.stringify(obj.source) + ',"scale":' + obj.scale + ',"countries":{\n' +
        Object.keys(obj.countries).map((cc) => JSON.stringify(cc) + ':' + JSON.stringify(obj.countries[cc])).join(',\n') + '\n},\n"land":' + JSON.stringify(obj.land || []) + '}\n';
}

if (require.main === module) {
    const args = process.argv.slice(2);
    if (!args[0]) {
        console.error('usage: node tools/cams_borders.js <ne_10m_admin_0_countries.zip> [out.json]');
        process.exit(2);
    }
    const outFile = args[1] || path.join(ROOT, 'server', 'cams', 'borders.json');
    const r = build(args[0]);
    const t = text(r.obj);
    fs.writeFileSync(outFile, t);
    console.log(r.stats.join('\n'));
    console.log('Natural Earth ' + r.version + ': ' + r.vIn + ' points of the 56 -> ' + r.vOut + ' inside their boxes, ' + r.vLand + ' of other land; ' + outFile + ': ' + t.length + ' bytes');
}

module.exports = { build, text, unzip, dbf, shp, clip, clipConvex, splitAt, applyFix, fixesIn, cancel, minus, toInts, SCALE, EXTRA, CRIMEA, FIX };
