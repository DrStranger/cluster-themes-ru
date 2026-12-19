'use strict';
/**
 * publish.js - the bases of the countries -> the packs for the car (shared/cams_pack.js, server/CAMS.md "Packs"):
 *  - sets: one per country with data whose mode is not off (its ISO code in lower case), 'balkans' (RS HR BA ME MK AL
 *    XK SI BG RO GR HU without the off ones) and 'europe' (every country not off). A country that is off is in no pack
 *    at all; the header still names it with its mode;
 *  - mode 'zone' (France, Monaco): no exact place in the pack. Each camera -> a stretch of L = 4000 m (motorway/trunk or
 *    a limit of 110 or more), 300 m (a limit of 50 or less), else 2000 m, the camera at a share f of it, f in
 *    [0.25, 0.75] from a hash of its id; without a direction a circle of radius L/2 whose centre lies 0.25 L .. 0.45 L
 *    from the camera at a hashed azimuth: the camera is inside, never at or near the centre (review D-4 of 17.12.2026).
 *    Overlapping stretches of one road and direction merge (at most 2L);
 *  - mobile: false (Norway) -> no mobile_zone; hidden -> never; a mobile_zone past its expiry -> not in the pack;
 *  - a check of the day (South Tyrol's day list, it_bz: mobile police) only as a mobile zone of its own, in a country on
 *    «Предупреждать» with mobile zones, while the owner has that source on: never a zone (Italy on «Только зона»: none
 *    at all), never once the source is off; a day list is in the attribution only while its checks are in the pack;
 *  - no camera twice (the owner, 18.12.2026): the last pass over a set's rows (dedupe) makes one of two point rows
 *    (fixed, red_light) within 15 m with compatible directions, or within 30 m in two countries (each country's base is
 *    merged on its own); nearPairs() counts what is left (the builder logs it and /cams shows it: 0);
 *  - a section with its own line carries in the pack the bearing of its first 300 m (packBearing: the car takes a
 *    section by its start), never start -> end where its road bends soon after the start;
 *  - the attribution: OpenStreetMap first, then the files the owner supplies (SCDB), then the rest;
 *  - the pack is rewritten only when its content (all but serial and built) changed: else the same serial and ETag.
 */
const crypto = require('crypto');
const G = require('./geo');
const P = require('../../shared/cams_pack');
const S = require('./settings');
const M = require('./merge');

const MAX_PACK = 2 * 1048576;
const BIG_PACK = 1.5 * 1048576;     // /cams warns when europe grows past this or BIG_ROWS: the car's cap is MAX_PACK
const BIG_ROWS = 200000;
const NEAR_M = 15;
const XBORDER_M = 30;

/** 0..1 from a hash of s (deterministic). */
function frac(s, salt) {
    const h = crypto.createHash('sha256').update(salt + ':' + s).digest();
    return h.readUInt32BE(0) / 4294967296;
}

function zoneLen(r) {
    if (r.road === 'fast' || r.maxspeed >= 110) return 4000;
    if (r.maxspeed > 0 && r.maxspeed <= 50) return 300;
    return 2000;
}

/**
 * Records of a 'zone' country -> zone rows: { id, k, lat, lon, type: 'zone', maxspeed, bearing, bidir: false, len,
 * country, confidence, cams: [id] }. Never a camera's own position.
 */
function zones(recs) {
    const lines = [], circles = [];
    recs.forEach((r) => {
        const L = zoneLen(r);
        const f = 0.25 + 0.5 * frac(r.id, 'f');
        const k = P.key31(r.id);
        if (typeof r.bearing === 'number' && !r.bidir) {
            const s = G.dest(r.lat, r.lon, (r.bearing + 180) % 360, f * L);
            lines.push({ id: r.id, k, lat: s[0], lon: s[1], bearing: r.bearing, len: L, L, maxspeed: r.maxspeed, confidence: r.confidence, country: r.country, cams: [r.id] });
        } else {
            const th = 360 * frac(r.id, 't');
            const c = G.dest(r.lat, r.lon, th, (0.25 + 0.2 * frac(r.id, 'd')) * L);
            circles.push({ id: r.id, k, lat: c[0], lon: c[1], bearing: null, len: L, L, maxspeed: r.maxspeed, confidence: r.confidence, country: r.country, cams: [r.id] });
        }
    });
    // stretches of one road and direction that overlap merge, never longer than 2L
    lines.sort((a, b) => (a.lat - b.lat) || (a.lon - b.lon) || (a.id < b.id ? -1 : 1));
    const used = new Set();
    const merged = [];
    for (let i = 0; i < lines.length; i++) {
        if (used.has(i)) continue;
        const z = Object.assign({}, lines[i]);
        for (let j = i + 1; j < lines.length && lines[j].lat - lines[i].lat <= 0.1; j++) {     // sorted by lat: 2L is at most 8 km
            if (used.has(j)) continue;
            const y = lines[j];
            if (G.angDiff(z.bearing, y.bearing) > 30 || y.maxspeed !== z.maxspeed) continue;
            const t0 = G.track(z.lat, z.lon, z.bearing, y.lat, y.lon);
            if (Math.abs(t0.cross) > 40) continue;
            const a = Math.min(0, t0.along), b = Math.max(z.len, t0.along + y.len);
            if (t0.along > z.len || t0.along + y.len < 0) continue;             // no overlap
            if (b - a > 2 * Math.min(z.L, y.L)) continue;
            if (a < 0) { const s = G.dest(z.lat, z.lon, (z.bearing + 180) % 360, -a); z.lat = s[0]; z.lon = s[1]; }
            z.len = b - a;
            z.cams = z.cams.concat(y.cams);
            z.confidence = Math.max(z.confidence, y.confidence);
            used.add(j);
        }
        used.add(i);
        merged.push(z);
    }
    return merged.concat(circles).map((z) => ({
        id: z.id, k: z.k, lat: G.r6(z.lat), lon: G.r6(z.lon), type: 'zone', maxspeed: z.maxspeed, bearing: z.bearing === null ? null : Math.round(z.bearing) % 360, bidir: false,
        len: Math.round(z.len), country: z.country, confidence: z.confidence, cams: z.cams
    }));
}

/**
 * A check of the day: a record that expires, or one of a day list's (South Tyrol's mobile checks, it_bz: mobile
 * police at work today, not the place of a camera).
 */
function dayCheck(r) {
    if (typeof r.expires === 'number') return true;
    return (Array.isArray(r.src) ? r.src : [{ source: r.source }]).some((s) => s && S.isDayList(s.source));
}

/**
 * Whether a country's record goes into the packs. crow: the country's settings in force; sources: the sources in force
 * (eff.sources). A check of the day goes only as itself (a mobile zone) in a country on «Предупреждать» with mobile
 * zones, and only while the owner has every day list it comes from switched on: never as a zone (France's way, «Только
 * зона»), never when its source is off (a base on disk built before the owner switched it off), never without sources.
 */
function keep(r, crow, nowMs, sources) {
    if (!crow || crow.mode === 'off' || r.hidden) return false;
    if (typeof r.expires === 'number' && r.expires <= nowMs) return false;
    if (crow.mobile === false && r.type === 'mobile_zone') return false;
    if (dayCheck(r)) {
        if (crow.mode !== 'warn' || r.type !== 'mobile_zone' || !sources) return false;
        if (!(Array.isArray(r.src) ? r.src : []).every((s) => !S.isDayList(s.source) || sources[s.source] === true)) return false;
    }
    return true;
}

/** The rows of one country for the packs. crow: the country's settings in force; sources: the sources in force. */
function rows(records, crow, nowMs, sources) {
    if (!crow || crow.mode === 'off') return [];
    const recs = (records || []).filter((r) => keep(r, crow, nowMs, sources));
    if (crow.mode === 'zone') return zones(recs);
    return recs.map((r) => ({
        id: r.id, lat: r.lat, lon: r.lon, type: r.type, maxspeed: r.maxspeed, bearing: packBearing(r), bidir: r.bidir, country: r.country, confidence: r.confidence,
        len: r.type === 'zone' || r.type === 'mobile_zone' ? (r.zone_len_m || 0) : 0, section: r.section, rank: rankOf(r)
    }));
}

const SEC_HEAD_M = 300;         // a section's pack bearing: from its start to the point this far along its line
const SEC_LINE_END_M = 30;      // ... when the line's ends lie this near the section's start and end

/**
 * The bearing a row carries in the pack. The car uses a section's bearing only to take its start (the angle to its
 * heading there), so a section whose road bends soon after the start (300 m north, then 2 km east) was never taken
 * with the start -> end bearing: a section with a line of 3 or more points whose ends are its start and end (within
 * 30 m), not a toll corridor's, carries the bearing from the start to the point 300 m along its line (its last point
 * when shorter). Everything else, and the record itself (merge matches by start -> end), keeps its bearing.
 */
function packBearing(r) {
    const s = r.type === 'average_section' ? r.section : null;
    const line = s && Array.isArray(s.line) ? s.line : null;
    if (!line || line.length < 3 || s.corridor || typeof r.bearing !== 'number') return r.bearing;
    const a = line[0], z = line[line.length - 1];
    const okPt = (p) => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1]);
    if (!line.every(okPt) || G.dist(a[0], a[1], r.lat, r.lon) > SEC_LINE_END_M || G.dist(z[0], z[1], s.end_lat, s.end_lon) > SEC_LINE_END_M) return r.bearing;
    let left = SEC_HEAD_M, to = z;
    for (let i = 1; i < line.length; i++) {
        const p = line[i - 1], q = line[i];
        const d = G.dist(p[0], p[1], q[0], q[1]);
        if (d >= left) {
            const f = d > 0 ? left / d : 0;
            to = [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
            break;
        }
        left -= d;
    }
    if (G.dist(a[0], a[1], to[0], to[1]) < 1) return r.bearing;
    return G.norm(G.bearing(a[0], a[1], to[0], to[1]));
}

/** The best rank of a record's own (not folded) sources; 9 without any. */
function rankOf(r) {
    let best = 9;
    (Array.isArray(r.src) ? r.src : []).forEach((s) => { if (!s.folded) best = Math.min(best, S.rank(s.source)); });
    return best;
}

const isPoint = (r) => r.type === 'fixed' || r.type === 'red_light';
// the place as the pack carries it (1e-5 degrees): the check holds for the rows the car reads, not only before rounding
const e5 = (v) => Math.round(v * 1e5) / 1e5;
const rk = (r) => (typeof r.rank === 'number' ? r.rank : 9);
const PCELL = 0.0005;
// a small integer per cell (no string or heap number per lookup); longitudes 1.024 degrees apart share one: the distance decides
const pkey = (i, j) => (i + 200000) * 2048 + (((j % 2048) + 2048) % 2048);
/** Point rows near r within the limit (15 m; 30 m across a border), compatible directions: visit(w, d) for each kept one. */
function around(grid, r, visit) {
    const ci = Math.floor(r.lat / PCELL), cj = Math.floor(r.lon / PCELL);
    const dj = Math.ceil(XBORDER_M / (111000 * Math.max(0.05, Math.cos(r.lat * Math.PI / 180))) / PCELL) + 1;
    for (let i = ci - 1; i <= ci + 1; i++) {
        for (let j = cj - dj; j <= cj + dj; j++) {
            const cell = grid.get(pkey(i, j));
            if (!cell) continue;
            for (const w of cell) {
                if (!M.compat(w.r, r)) continue;
                const d = G.dist(e5(w.r.lat), e5(w.r.lon), e5(r.lat), e5(r.lon));
                if (d <= (w.r.country === r.country ? NEAR_M : XBORDER_M)) visit(w, d);
            }
        }
    }
}

/**
 * The last pass over one set's rows: two point rows within 15 m (30 m in two countries), directions compatible, are one.
 * The best by rank, confidence and id stays and takes the other's limit or direction when it has none (red_light when
 * either is, by merge.js's rule for a paid row); the rows given are never changed (sets share them). -> { rows, removed, xborder }
 */
function dedupe(rowList) {
    const pts = [], rest = [];
    rowList.forEach((r) => (isPoint(r) ? pts : rest).push(r));
    pts.sort((a, b) => (rk(a) - rk(b)) || ((b.confidence || 0) - (a.confidence || 0)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const grid = new Map(), kept = [];
    let removed = 0, xborder = 0;
    for (const r of pts) {
        let hit = null, hd = Infinity;
        around(grid, r, (w, d) => { if (d < hd) { hit = w; hd = d; } });
        if (!hit) {
            const w = { r };
            kept.push(w);
            const k = pkey(Math.floor(r.lat / PCELL), Math.floor(r.lon / PCELL));
            const cell = grid.get(k);
            if (cell) cell.push(w); else grid.set(k, [w]);
            continue;
        }
        removed++;
        if (hit.r.country !== r.country) xborder++;
        const x = hit.r, add = {};
        if (!(x.maxspeed > 0) && r.maxspeed > 0) add.maxspeed = r.maxspeed;
        if (x.bearing === null && !x.bidir && (typeof r.bearing === 'number' || r.bidir)) { add.bearing = r.bearing; add.bidir = r.bidir; }
        // red_light as in merge.js: a paid-only row turns another camera only with a limit, the owner's own one never
        const paidR = rk(r) === S.ROLE_RANK.paid, paidX = rk(x) === S.ROLE_RANK.paid;
        if (x.type === 'fixed' && r.type === 'red_light' && (!paidR || paidX || (r.maxspeed > 0 && rk(x) !== S.ROLE_RANK.own))) add.type = 'red_light';
        if (Object.keys(add).length) hit.r = Object.assign({}, x, add);
    }
    return { rows: rest.concat(kept.map((w) => w.r)), removed, xborder };
}

/** The self-check: pairs of point rows left within 15 m (30 m across a border) with compatible directions (0 after dedupe). */
function nearPairs(rowList) {
    const grid = new Map();
    let n = 0;
    rowList.filter(isPoint).forEach((r) => {
        around(grid, r, () => { n++; });
        const k = pkey(Math.floor(r.lat / PCELL), Math.floor(r.lon / PCELL));
        const cell = grid.get(k);
        if (cell) cell.push({ r }); else grid.set(k, [{ r }]);
    });
    return n;
}

/** The sets and their countries: { rs: ['RS'], ..., balkans: [...], europe: [...] } for countries not off with data. */
function sets(eff, haveData) {
    const out = {};
    const on = S.COUNTRIES.filter((c) => eff.countries[c.cc].mode !== 'off' && haveData(c.cc)).map((c) => c.cc);
    on.forEach((cc) => { out[cc.toLowerCase()] = [cc]; });
    const b = S.BALKANS.filter((cc) => on.indexOf(cc) >= 0);
    if (b.length) out.balkans = b;
    if (on.length) out.europe = on.slice();
    return out;
}

/** The header's countries: every country with [mode, flags] (bit 0: no mobile zones). */
function ccHeader(eff) {
    const cc = {};
    S.COUNTRIES.forEach((c) => { const e = eff.countries[c.cc]; cc[c.cc] = [e.mode, e.mobile === false ? 1 : 0]; });
    return cc;
}

/** The attribution line and licence list of the sources present in rows: OpenStreetMap, the owner's files, the rest. */
function attribution(srcIds) {
    const rest = Array.from(srcIds).filter((s) => s !== 'osm' && s !== 'own').sort();
    const ids = ['osm'].concat(rest.filter((s) => S.isFile(s)), rest.filter((s) => !S.isFile(s)));
    const lic = ids.filter((id) => S.SRC[id]).map((id) => [id, S.SRC[id].licence, S.SRC[id].attribution]);
    return { attr: lic.map((l) => l[2]).join('; '), lic };
}

/** The pack object and its content hash (all but serial and built). */
function pack(set, rowList, eff, srcIds, serial, built) {
    const a = attribution(srcIds);
    const obj = P.encode(rowList, { set, serial, built, attr: a.attr, lic: a.lic, cc: ccHeader(eff) });
    const content = crypto.createHash('sha256').update(JSON.stringify(Object.assign({}, obj, { serial: 0, built: '' }))).digest('hex');
    return { obj, content };
}

const etag = (serial, gz) => '"' + serial + '-' + crypto.createHash('sha256').update(gz).digest('hex').slice(0, 8) + '"';

module.exports = { zones, rows, packBearing, keep, dayCheck, rankOf, dedupe, nearPairs, sets, ccHeader, attribution, pack, etag, zoneLen, frac, MAX_PACK, BIG_PACK, BIG_ROWS, NEAR_M, XBORDER_M };
