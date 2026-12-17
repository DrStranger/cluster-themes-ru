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
 *  - the pack is rewritten only when its content (all but serial and built) changed: else the same serial and ETag.
 */
const crypto = require('crypto');
const G = require('./geo');
const P = require('../../shared/cams_pack');
const S = require('./settings');

const MAX_PACK = 2 * 1048576;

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

/** The rows of one country for the packs. crow: the country's settings in force. */
function rows(records, crow, nowMs) {
    if (!crow || crow.mode === 'off') return [];
    let recs = (records || []).filter((r) => !r.hidden && !(typeof r.expires === 'number' && r.expires <= nowMs));
    if (crow.mobile === false) recs = recs.filter((r) => r.type !== 'mobile_zone');
    if (crow.mode === 'zone') return zones(recs);
    return recs.map((r) => ({
        id: r.id, lat: r.lat, lon: r.lon, type: r.type, maxspeed: r.maxspeed, bearing: r.bearing, bidir: r.bidir, country: r.country, confidence: r.confidence,
        len: r.type === 'zone' || r.type === 'mobile_zone' ? (r.zone_len_m || 0) : 0, section: r.section
    }));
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

/** The attribution line and licence list of the sources present in rows. */
function attribution(srcIds) {
    const ids = ['osm'].concat(Array.from(srcIds).filter((s) => s !== 'osm' && s !== 'own').sort());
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

module.exports = { zones, rows, sets, ccHeader, attribution, pack, etag, zoneLen, frac, MAX_PACK };
