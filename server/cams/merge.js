'use strict';
/**
 * merge.js - one country's records from every source -> the country's base (server/CAMS.md "Merging"):
 *  - two points are one camera when they are at most R apart: 30 m; 50 m when either is on a motorway/trunk or has a
 *    limit of 100 or more; a source's own matchRadiusM (up to 100 m) when its coordinates are coarser. fixed and
 *    red_light are one family; sections match sections whose both ends are within 100 m in the same direction;
 *    mobile_zone and zone each match their own kind within 200 m;
 *  - directions must agree: within 45 degrees, or either unknown, or either both ways. 135 degrees or more apart
 *    (opposite) never merge at any distance, nor do 45..135;
 *  - a group takes at most one record of each source; priority own > official > curated (rs_toll) > osm: the position,
 *    type and id come from the best; the limit is the first non-zero, the bearing the first known, by priority; fixed +
 *    red_light -> red_light; sources and licences are united;
 *  - a point within 50 m of the start or the end of a section folds into the section when it is one of the section's own
 *    devices (OSM), or faces the section's way (within 45 degrees); a point of unknown direction only within 15 m, a
 *    point that faces both ways never (it warns the other way too: review D-6 of 17.12.2026);
 *  - a section under 200 m (other than the owner's own) is no section: dropped (review D-5);
 *  - confidence: the best member's, +0.1 for each further independent source, at most 1.0;
 *  - first_seen: our first date for the member's id (seen, kept across builds); last_seen: its newest fetch;
 *  - an accepted "no camera here" mark hides the record (kept in the base and on /cams, never in a pack).
 */
const G = require('./geo');
const S = require('./settings');

const FAMILY = { fixed: 'point', red_light: 'point', average_section: 'section', mobile_zone: 'mobile', zone: 'zone' };
const CELL = 0.001;

function compat(a, b) {
    if (a.bidir || b.bidir || a.bearing === null || b.bearing === null || a.bearing === undefined || b.bearing === undefined) return true;
    return G.angDiff(a.bearing, b.bearing) <= 45;
}

function radiusOf(source) {
    const s = S.SRC[source];
    return s && s.matchRadiusM > 0 ? Math.min(100, s.matchRadiusM) : 0;
}

/** Do a (a group's best) and r match, and how far apart (null: no). */
function match(a, r) {
    const f = FAMILY[a.type];
    if (f !== FAMILY[r.type]) return null;
    if (f === 'section') {
        if (!a.section || !r.section) return null;
        const d0 = G.dist(a.lat, a.lon, r.lat, r.lon), d1 = G.dist(a.section.end_lat, a.section.end_lon, r.section.end_lat, r.section.end_lon);
        if (d0 > 100 || d1 > 100 || G.angDiff(a.bearing, r.bearing) > 45) return null;
        return d0 + d1;
    }
    if (!compat(a, r)) return null;
    const d = G.dist(a.lat, a.lon, r.lat, r.lon);
    let R = 200;
    if (f === 'point') {
        R = (a.road === 'fast' || r.road === 'fast' || a.maxspeed >= 100 || r.maxspeed >= 100) ? 50 : 30;
        R = Math.max(R, radiusOf(a.source), radiusOf(r.source));
    }
    return d <= R ? d : null;
}

const cellKey = (i, j) => i + ':' + j;

/**
 * recs: the country's source records ({ id, source, ref, lat, lon, type, maxspeed, bearing, bidir, road, country,
 * edited, fetched, conf, section?, zone_len_m?, expires?, note? }).
 * opts: { today: 'YYYY-MM-DD', seen: { id: 'YYYY-MM-DD' } (added to), hides: [{ target, mark, at }] }
 * -> { records (the base, sorted by id), folded: n }
 */
function merge(recs, opts) {
    const o = opts || {};
    const today = o.today || new Date().toISOString().slice(0, 10);
    const seen = o.seen || {};
    const list = recs.filter((r) => r && FAMILY[r.type] && isFinite(r.lat) && isFinite(r.lon) &&
        !(r.type === 'average_section' && r.source !== 'own' && !(r.section && r.section.len_m >= G.MIN_SECTION_M))).slice();
    list.sort((a, b) => (S.rank(a.source) - S.rank(b.source)) || ((b.conf || 0) - (a.conf || 0)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const groups = [];
    const grid = new Map();
    for (const r of list) {
        const ci = Math.floor(r.lat / CELL), cj = Math.floor(r.lon / CELL);
        const span = FAMILY[r.type] === 'point' ? 100 : 200;
        const di = Math.ceil(span / 111000 / CELL) + 1, dj = Math.ceil(span / (111000 * Math.max(0.05, Math.cos(r.lat * Math.PI / 180))) / CELL) + 1;
        let best = null, bestD = Infinity;
        for (let i = ci - di; i <= ci + di; i++) {
            for (let j = cj - dj; j <= cj + dj; j++) {
                const cell = grid.get(cellKey(i, j));
                if (!cell) continue;
                for (const g of cell) {
                    if (g.sources.has(r.source)) continue;
                    const d = match(g.m[0], r);
                    if (d !== null && d < bestD) { best = g; bestD = d; }
                }
            }
        }
        if (best) {
            best.m.push(r);
            best.sources.add(r.source);
        } else {
            const g = { m: [r], sources: new Set([r.source]) };
            groups.push(g);
            const k = cellKey(ci, cj);
            if (!grid.has(k)) grid.set(k, []);
            grid.get(k).push(g);
        }
    }
    let out = groups.map((g) => build(g.m, today, seen));
    // points at the ends of a section fold into it: its own devices, or a camera facing its way
    let folded = 0;
    const secs = [];
    out.forEach((r, i) => {
        if (r.type !== 'average_section') return;
        const devs = new Set();
        groups[i].m.forEach((x) => (Array.isArray(x.devices) ? x.devices : []).forEach((d) => devs.add(d)));
        secs.push({ s: r, devs });
    });
    if (secs.length) {
        const gone = new Set();
        out.forEach((p, idx) => {
            if (FAMILY[p.type] !== 'point') return;
            for (const { s, devs } of secs) {
                const d = Math.min(G.dist(p.lat, p.lon, s.lat, s.lon), G.dist(p.lat, p.lon, s.section.end_lat, s.section.end_lon));
                if (d > 50) continue;
                const known = typeof p.bearing === 'number' && !p.bidir;
                const own = devs.size > 0 && p.src.some((x) => devs.has(x.id));
                if (own || (known && G.angDiff(p.bearing, s.bearing) <= 45) || (!known && !p.bidir && d <= 15)) {
                    p.src.forEach((x) => s.src.push(Object.assign({}, x, { folded: true })));
                    p.licence.forEach((l) => { if (s.licence.indexOf(l) < 0) s.licence.push(l); });
                    gone.add(idx);
                    folded++;
                    break;
                }
            }
        });
        out = out.filter((r, i) => !gone.has(i));
    }
    // "no camera here", accepted by the owner
    const hides = o.hides || [];
    if (hides.length) {
        out.forEach((r) => {
            const h = hides.find((x) => x.target === r.id || r.src.some((s) => s.id === x.target));
            if (h) r.hidden = { why: 'own_no', mark: h.mark, at: h.at };
        });
    }
    out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return { records: out, folded };
}

function build(m, today, seen) {
    const b = m[0];
    const r = { id: b.id, lat: b.lat, lon: b.lon, type: b.type, maxspeed: 0, bearing: null, bidir: false };
    if (FAMILY[b.type] === 'point' && m.some((x) => x.type === 'red_light') && m.some((x) => x.type === 'fixed')) r.type = 'red_light';
    for (const x of m) if (x.maxspeed > 0) { r.maxspeed = x.maxspeed; break; }
    if (!r.maxspeed) { const raw = m.find((x) => x.maxspeed_raw); if (raw) r.maxspeed_raw = raw.maxspeed_raw; }
    for (const x of m) if (x.bearing !== null && x.bearing !== undefined || x.bidir) { r.bearing = x.bearing === undefined ? null : x.bearing; r.bidir = !!x.bidir; break; }
    if (b.section) r.section = b.section;
    if (b.type === 'zone' || b.type === 'mobile_zone') r.zone_len_m = b.zone_len_m || 1000;
    r.road = null;
    for (const x of m) if (x.road) { r.road = x.road; break; }
    r.country = b.country;
    r.src = m.map((x) => ({
        source: x.source, ref: x.ref, id: x.id, licence: x.source === 'own' ? 'own' : (S.SRC[x.source] ? S.SRC[x.source].licence : 'unknown'),
        edited: x.edited || null, fetched: x.fetched || today
    }));
    r.licence = [];
    r.src.forEach((s) => { if (r.licence.indexOf(s.licence) < 0) r.licence.push(s.licence); });
    let first = null, last = null;
    m.forEach((x) => {
        if (!seen[x.id]) seen[x.id] = today;
        if (!first || seen[x.id] < first) first = seen[x.id];
        const f = x.fetched || today;
        if (!last || f > last) last = f;
    });
    r.first_seen = first;
    r.last_seen = last;
    const sources = new Set(m.map((x) => x.source));
    const top = Math.max.apply(null, m.map((x) => x.conf || 0));
    r.confidence = Math.min(1, Math.round((top + 0.1 * (sources.size - 1)) * 100) / 100);
    const exp = m.map((x) => x.expires).filter((x) => typeof x === 'number');
    if (exp.length) r.expires = Math.min.apply(null, exp);
    const note = m.find((x) => x.note);
    if (note) r.note = note.note;
    if (b.unofficial) r.unofficial = true;
    return r;
}

module.exports = { merge, match, compat, FAMILY };
