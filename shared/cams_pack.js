'use strict';
/**
 * cams_pack.js - the camera pack the owner's server builds for the car (server/cams/, server/CAMS.md) and the car
 * reads (Cat Clusters 0.33): one JSON object, columnar, gzip level 9 on the wire. ES2017 and Node 8 core modules only:
 * this very file runs on the car (Node 8.16.2) and on the server (Node 24).
 *
 *   const P = require('./cams_pack');
 *   const obj = P.encode(records, header);      // server: the object to JSON.stringify and gzip
 *   const d = P.decode(obj);                    // car: { ok, error, meta, n, lat[], lon[], type[], ... }, never throws
 *   P.gunzipCapped(buf, maxBytes, (err, out) => {});   // car: gunzip with a cap (Node 8 has no maxOutputLength):
 *                                                      // 16 MiB, the format's 400 000 rows (europe of 12.2026: 1.6 MiB)
 *
 * Format v1 (server/CAMS.md "Pack"):
 *   { v: 1, set, serial, built (ISO UTC), attr, lic: [[source, licence, attribution]], cc: { RS: ['warn', flags] },
 *     ccs: ['RS', ...], n,
 *     lat, lon: integers in 1e-5 degrees, rows sorted by (lat, lon, k): the first value absolute, then differences,
 *     t (type code), lim (km/h, 0 unknown), brg (0..359, -1 unknown), bi (0/1), c (index into ccs), q (0..3),
 *     k (31-bit FNV-1a of the record id), len (m: zone or section length, 0 for points),
 *     sec: [[row, endLat1e5, endLon1e5, lenM, flags (bit 0 unofficial), corridorIdx | -1, ord | -1]], corr: ['A1-N', ...] }
 * cc flags: bit 0 = mobile zones may not be warned about in that country.
 * zone (t 4): brg >= 0 - a stretch of len m from (lat, lon) along brg; brg -1 - a circle of radius len/2 around
 * (lat, lon). mobile_zone (t 3): a spot where mobile cameras are often set up; the car warns along its own road within
 * len/2 of it (and in a circle of radius len/2 when it has no heading); a known brg limits the way of travel (bi: both).
 * France and Monaco (mode zone) have only zones: never a camera's place.
 */
const zlib = require('zlib');

const VERSION = 1;
const TYPES = ['fixed', 'red_light', 'average_section', 'mobile_zone', 'zone'];
const MODES = ['warn', 'zone', 'off'];
const COLS = ['t', 'lim', 'brg', 'bi', 'c', 'q', 'k', 'len'];
const MAX_ROWS = 400000;

/** 31-bit FNV-1a of a string (UTF-16 code units folded to bytes as UTF-8 would be overkill: ids are ASCII). */
function key31(s) {
    let h = 0x811c9dc5;
    const str = String(s);
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i) & 0xff;
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h & 0x7fffffff;
}

/** Confidence 0..1 -> the pack's level 0..3. */
function qLevel(conf) {
    const c = typeof conf === 'number' && isFinite(conf) ? conf : 0;
    if (c < 0.45) return 0;
    if (c < 0.7) return 1;
    if (c < 0.95) return 2;
    return 3;
}

const e5 = (v) => Math.round(v * 1e5);
const int = (v, d) => (typeof v === 'number' && isFinite(v) ? Math.round(v) : d);

/**
 * records: [{ id, lat, lon, type, maxspeed, bearing (null), bidir, country, confidence | q, len (m),
 *             section: { end_lat, end_lon, len_m, unofficial, corridor, ord } (average_section only) }]
 * header:  { set, serial, built, attr, lic: [[source, licence, attribution]], cc: { RS: [mode, flags] } }
 * -> the pack object. Deterministic: the same input gives the same object (rows sorted, countries sorted).
 */
function encode(records, header) {
    const h = header || {};
    const rows = (records || []).map((r) => ({
        r,
        la: e5(r.lat),
        lo: e5(r.lon),
        k: typeof r.k === 'number' ? r.k : key31(r.id)
    }));
    rows.sort((a, b) => (a.la - b.la) || (a.lo - b.lo) || (a.k - b.k) || (String(a.r.id) < String(b.r.id) ? -1 : String(a.r.id) > String(b.r.id) ? 1 : 0));
    const ccs = [];
    const ccIdx = {};
    rows.forEach((x) => { const c = String(x.r.country || '').toUpperCase(); if (!(c in ccIdx)) { ccIdx[c] = -1; ccs.push(c); } });
    ccs.sort();
    ccs.forEach((c, i) => { ccIdx[c] = i; });
    const out = {
        v: VERSION, set: String(h.set || ''), serial: int(h.serial, 0), built: String(h.built || ''), attr: String(h.attr || ''),
        lic: (h.lic || []).map((l) => [String(l[0]), String(l[1]), String(l[2])]),
        cc: {}, ccs, n: rows.length, lat: [], lon: [], t: [], lim: [], brg: [], bi: [], c: [], q: [], k: [], len: [], sec: [], corr: []
    };
    Object.keys(h.cc || {}).sort().forEach((c) => { const m = h.cc[c]; out.cc[c] = [String(m[0]), int(m[1], 0)]; });
    const corrIdx = {};
    let pla = 0, plo = 0;
    rows.forEach((x, i) => {
        const r = x.r;
        out.lat.push(i ? x.la - pla : x.la);
        out.lon.push(i ? x.lo - plo : x.lo);
        pla = x.la; plo = x.lo;
        const t = TYPES.indexOf(r.type);
        out.t.push(t < 0 ? 0 : t);
        out.lim.push(Math.max(0, Math.min(400, int(r.maxspeed, 0))));
        const b = typeof r.bearing === 'number' && isFinite(r.bearing) ? ((Math.round(r.bearing) % 360) + 360) % 360 : -1;
        out.brg.push(b);
        out.bi.push(r.bidir ? 1 : 0);
        out.c.push(ccIdx[String(r.country || '').toUpperCase()]);
        out.q.push(typeof r.q === 'number' ? Math.max(0, Math.min(3, Math.round(r.q))) : qLevel(r.confidence));
        out.k.push(x.k);
        const s = r.type === 'average_section' && r.section ? r.section : null;
        out.len.push(Math.max(0, int(s ? s.len_m : r.len, 0)));
        if (s) {
            let ci = -1;
            if (s.corridor) {
                if (!(s.corridor in corrIdx)) { corrIdx[s.corridor] = out.corr.length; out.corr.push(String(s.corridor)); }
                ci = corrIdx[s.corridor];
            }
            out.sec.push([i, e5(s.end_lat), e5(s.end_lon), Math.max(0, int(s.len_m, 0)), s.unofficial ? 1 : 0, ci, typeof s.ord === 'number' ? s.ord : -1]);
        }
    });
    return out;
}

const isInt = (v) => typeof v === 'number' && isFinite(v) && Math.floor(v) === v;

/**
 * obj (parsed JSON) -> { ok, error, meta, n, lat[], lon[], type[], lim[], brg[], bi[], cc[], q[], k[], len[], sec }.
 * Never throws. lat/lon in degrees; type as a string; cc as the ISO code; sec: { row: { end_lat, end_lon, len_m,
 * unofficial, corridor, ord } }. error: 'not_object' | 'version' | 'header' | 'length:<col>' | 'range:<col>' | 'sec'.
 */
function decode(obj) {
    const bad = (error) => ({ ok: false, error, meta: null, n: 0 });
    try {
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return bad('not_object');
        if (obj.v !== VERSION) return bad('version');
        const n = obj.n;
        if (!isInt(n) || n < 0 || n > MAX_ROWS || typeof obj.set !== 'string' || !isInt(obj.serial) || !Array.isArray(obj.ccs) ||
            !obj.cc || typeof obj.cc !== 'object') return bad('header');
        for (const c of obj.ccs) if (typeof c !== 'string' || !/^[A-Z]{2}$/.test(c)) return bad('header');
        const cc = {};
        for (const c of Object.keys(obj.cc)) {
            const m = obj.cc[c];
            if (!/^[A-Z]{2}$/.test(c) || !Array.isArray(m) || MODES.indexOf(m[0]) < 0 || !isInt(m[1])) return bad('header');
            cc[c] = { mode: m[0], mobile: !(m[1] & 1) };
        }
        const cols = ['lat', 'lon'].concat(COLS);
        for (const col of cols) {
            const a = obj[col];
            if (!Array.isArray(a) || a.length !== n) return bad('length:' + col);
            for (let i = 0; i < n; i++) if (!isInt(a[i])) return bad('range:' + col);
        }
        const lat = new Array(n), lon = new Array(n), type = new Array(n), ccOut = new Array(n);
        let la = 0, lo = 0;
        for (let i = 0; i < n; i++) {
            la = i ? la + obj.lat[i] : obj.lat[i];
            lo = i ? lo + obj.lon[i] : obj.lon[i];
            if (la < -9000000 || la > 9000000 || lo < -18000000 || lo > 18000000) return bad('range:lat');
            if (i && obj.lat[i] < 0) return bad('range:lat');          // sorted by lat
            lat[i] = la / 1e5;
            lon[i] = lo / 1e5;
            const t = obj.t[i];
            if (t < 0 || t >= TYPES.length) return bad('range:t');
            type[i] = TYPES[t];
            if (obj.lim[i] < 0 || obj.lim[i] > 400) return bad('range:lim');
            if (obj.brg[i] < -1 || obj.brg[i] > 359) return bad('range:brg');
            if (obj.bi[i] !== 0 && obj.bi[i] !== 1) return bad('range:bi');
            if (obj.c[i] < 0 || obj.c[i] >= obj.ccs.length) return bad('range:c');
            ccOut[i] = obj.ccs[obj.c[i]];
            if (obj.q[i] < 0 || obj.q[i] > 3) return bad('range:q');
            if (obj.k[i] < 0 || obj.k[i] > 0x7fffffff) return bad('range:k');
            if (obj.len[i] < 0 || obj.len[i] > 1000000) return bad('range:len');
        }
        const sec = {};
        const corr = Array.isArray(obj.corr) ? obj.corr : [];
        if (!Array.isArray(obj.sec)) return bad('sec');
        for (const s of obj.sec) {
            if (!Array.isArray(s) || s.length !== 7 || !s.every(isInt)) return bad('sec');
            const row = s[0];
            if (row < 0 || row >= n || type[row] !== 'average_section' || sec[row]) return bad('sec');
            if (s[1] < -9000000 || s[1] > 9000000 || s[2] < -18000000 || s[2] > 18000000 || s[3] < 0) return bad('sec');
            if (s[5] < -1 || s[5] >= corr.length) return bad('sec');
            sec[row] = { end_lat: s[1] / 1e5, end_lon: s[2] / 1e5, len_m: s[3], unofficial: !!(s[4] & 1), corridor: s[5] >= 0 ? String(corr[s[5]]) : null, ord: s[6] >= 0 ? s[6] : null };
        }
        const meta = {
            v: obj.v, set: obj.set, serial: obj.serial, built: typeof obj.built === 'string' ? obj.built : '', attr: typeof obj.attr === 'string' ? obj.attr : '',
            lic: Array.isArray(obj.lic) ? obj.lic.filter((l) => Array.isArray(l)).map((l) => l.map(String)) : [], cc, ccs: obj.ccs.slice()
        };
        return {
            ok: true, error: null, meta, n, lat, lon, type, lim: obj.lim.slice(), brg: obj.brg.slice(), bi: obj.bi.slice(), cc: ccOut,
            q: obj.q.slice(), k: obj.k.slice(), len: obj.len.slice(), sec
        };
    } catch (e) {
        return bad('not_object');
    }
}

/**
 * Gunzips buf, giving up past maxBytes of output: cb(err, Buffer). err.code 'too_big' | 'not_gzip'. Streams, so a
 * gzip bomb never sits in memory whole. Calls cb once.
 */
function gunzipCapped(buf, maxBytes, cb) {
    let done = false;
    const finish = (err, out) => { if (!done) { done = true; cb(err, out); } };
    let z;
    try { z = zlib.createGunzip(); } catch (e) { finish(Object.assign(new Error('not_gzip'), { code: 'not_gzip' })); return; }
    const parts = [];
    let n = 0;
    z.on('data', (d) => {
        if (done) return;
        n += d.length;
        if (n > maxBytes) {
            finish(Object.assign(new Error('too_big'), { code: 'too_big' }));
            try { z.destroy ? z.destroy() : z.close(); } catch (e) { /* gone */ }
            return;
        }
        parts.push(d);
    });
    z.on('end', () => finish(null, Buffer.concat(parts, n)));
    z.on('error', () => finish(Object.assign(new Error('not_gzip'), { code: 'not_gzip' })));
    try { z.end(buf); } catch (e) { finish(Object.assign(new Error('not_gzip'), { code: 'not_gzip' })); }
}

module.exports = { VERSION, TYPES, MODES, encode, decode, gunzipCapped, key31, qLevel };
