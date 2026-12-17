'use strict';
/**
 * osm.js - OpenStreetMap through Overpass: the query per country and the answer turned into camera records
 * (server/CAMS.md "OpenStreetMap"). The rules, each with a check in tools/cams_check.js §3:
 *  - type: a node highway=speed_camera -> fixed (mobile=yes or speed_camera=mobile -> mobile_zone; enforcement with
 *    traffic_signals on the node itself -> red_light); a type=enforcement relation with traffic_signals -> red_light
 *    (with its maxspeed if it has one); average_speed -> one average_section per relation: from (or the first device)
 *    to (or the last device), the length of its section ways or else the straight line; a relation with more than one
 *    from or to (a corridor of toll gantries) is not one section: counted in errors; a section under 200 m is dropped
 *    (its device cameras stay points); maxspeed -> the device gets the relation's direction (from -> device) and limit;
 *    toll, check, height, weight, mindistance and any other kind are dropped;
 *  - direction, in order: a number (direction or camera:direction), compass letters, two opposite values ("45;225")
 *    -> both ways on that axis, both / all -> both ways with no bearing, forward / backward -> the parent way's bearing
 *    at the node (+180 for backward), else unknown; the relations of a device win over the node's own: one direction
 *    (all within 45 degrees) -> that one, two opposite ones (135+ apart, the Croatian import gives each camera a pair)
 *    -> both ways on the first's axis, anything else -> unknown;
 *  - limit: the node's maxspeed, else the relation's, else the parent way's; mph -> km/h; "RS:urban" and the like ->
 *    0 with maxspeed_raw; maxspeed:conditional kept raw;
 *  - road: motorway / trunk (and their _link) parent -> 'fast', another parent -> 'other', none -> null;
 *  - edited from timestamp; user, uid and changeset are never kept;
 *  - a camera node that is also a relation's device is one record; so is a relation without a device whose "to" lies
 *    within 30 m of a camera node facing the same way.
 */
const G = require('./geo');

const KINDS = ['maxspeed', 'average_speed', 'traffic_signals'];
const CARD = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const FAST = /^(motorway|trunk)(_link)?$/;

/**
 * The Overpass query for one country: its cameras (out meta), their parent roads (out body: tags and node ids; the
 * geometry only of the roads of cameras whose direction is forward / backward, the one use of it: review O-1 of
 * 17.12.2026, the geometry of every parent road was about 40 % of an answer), the enforcement relations of interest
 * (out geom meta); for Serbia also the toll booths (out center tags). The area line comes first and is printed (.a out
 * ids) so that an area that is missing is told from an area without cameras. clip: the country's bbox as an extra
 * filter (European part only of RU, TR, KZ).
 */
function query(row, opts) {
    const cc = row.cc;
    const bb = row.clip ? '(' + row.bbox.join(',') + ')' : '';
    let q = '[out:json][timeout:300];' +
        '(area["ISO3166-1"="' + cc + '"]["admin_level"="2"];area["ISO3166-1:alpha2"="' + cc + '"]["admin_level"="2"];)->.a;.a out ids;' +
        'node["highway"="speed_camera"](area.a)' + bb + '->.c;.c out meta;' +
        '(node.c["direction"~"forward|backward",i];node.c["camera:direction"~"forward|backward",i];)->.f;' +
        'way(bn.c)["highway"]->.w;way(bn.f)["highway"]->.g;(.w; - .g;);out body;.g out geom;' +
        'rel["type"="enforcement"]["enforcement"~"maxspeed|average_speed|traffic_signals"](area.a)' + bb + ';out geom meta;';
    if (opts && opts.tolls) q += 'nwr["barrier"="toll_booth"](area.a);out center tags;';
    return q;
}

function parseSpeed(v) {
    if (typeof v !== 'string') return { kmh: 0, raw: null };
    const s = v.trim();
    let m = /^(\d{1,3})(?:\s*km\/h)?$/.exec(s);
    if (m) return { kmh: Number(m[1]), raw: null };
    m = /^(\d{1,3})\s*mph$/.exec(s);
    if (m) return { kmh: Math.round(Number(m[1]) * 1.609344), raw: null };
    return { kmh: 0, raw: s.slice(0, 40) };
}

function oneDir(s) {
    const t = String(s).trim().toUpperCase();
    if (/^\d{1,3}(\.\d+)?$/.test(t)) { const n = Number(t); return n >= 0 && n <= 360 ? G.norm(n) % 360 : null; }
    const i = CARD.indexOf(t);
    return i >= 0 ? G.norm(i * 22.5) : null;
}

/** The parent way's bearing at the node (the segment leaving it, or arriving at the last node). */
function wayBearing(way, nodeId) {
    const ids = way.nodes || [], g = way.geometry || [];
    if (ids.length !== g.length || ids.length < 2) return null;
    const i = ids.indexOf(nodeId);
    if (i < 0) return null;
    const a = i < ids.length - 1 ? i : i - 1;
    const p = g[a], q = g[a + 1];
    if (!p || !q || typeof p.lat !== 'number' || typeof q.lat !== 'number') return null;
    return G.bearing(p.lat, p.lon, q.lat, q.lon);
}

/** -> { bearing, bidir } from the node's tags and its parent ways. */
function direction(tags, parents, nodeId) {
    const raw = tags.direction !== undefined ? tags.direction : tags['camera:direction'];
    if (raw === undefined) return { bearing: null, bidir: false };
    const s = String(raw).trim().toLowerCase();
    if (s === 'both' || s === 'all') return { bearing: null, bidir: true };
    if (s === 'forward' || s === 'backward') {
        for (const w of parents) {
            const b = wayBearing(w, nodeId);
            if (b !== null) return { bearing: G.norm(s === 'backward' ? b + 180 : b), bidir: false };
        }
        return { bearing: null, bidir: false };
    }
    const parts = s.split(';').map((x) => x.trim()).filter(Boolean);
    if (parts.length === 2) {
        const a = oneDir(parts[0]), b = oneDir(parts[1]);
        if (a !== null && b !== null) return G.angDiff(a, b) >= 135 ? { bearing: a, bidir: true } : { bearing: a, bidir: false };
    }
    const one = oneDir(parts[0] || '');
    return { bearing: one, bidir: false };
}

/** The directions a device's relations give it (from -> device, in the answer's order) -> { bearing, bidir }. */
function relDirection(list) {
    const a = list[0];
    if (list.every((b) => G.angDiff(a, b) <= 45)) return { bearing: a, bidir: false };
    const opposite = list.some((b, i) => list.some((c, j) => j > i && G.angDiff(b, c) >= 135));
    if (opposite && list.every((b) => G.angDiff(a, b) <= 45 || G.angDiff(a, b) >= 135)) return { bearing: a, bidir: true };
    return { bearing: null, bidir: false };
}

function road(parents) {
    if (!parents.length) return null;
    return parents.some((w) => FAST.test(String(w.tags && w.tags.highway))) ? 'fast' : 'other';
}

const day = (ts) => (typeof ts === 'string' && /^\d{4}-\d\d-\d\d/.test(ts) ? ts.slice(0, 10) : null);
const pt = (m) => (m && typeof m.lat === 'number' && typeof m.lon === 'number' ? [m.lat, m.lon] : m && Array.isArray(m.geometry) && m.geometry.length && m.geometry[0] ? [m.geometry[0].lat, m.geometry[0].lon] : null);

function confidence(rec, nowMs) {
    let c = 0.6;
    if (rec.edited && nowMs - Date.parse(rec.edited + 'T00:00:00Z') <= 2 * 365.25 * 86400000) c += 0.1;
    if (rec.maxspeed > 0) c += 0.1;
    if (rec.bearing !== null || rec.bidir) c += 0.1;
    return Math.min(0.9, Math.round(c * 100) / 100);
}

/**
 * An Overpass answer -> { records, errors, dropped, tolls: [{ ref, lat, lon, name }], area: bool }. Never throws.
 * opts: { cc, now (ms), fetched ('YYYY-MM-DD') }.
 */
function parse(json, opts) {
    const o = opts || {};
    const out = { records: [], errors: 0, dropped: 0, tolls: [], area: false };
    try {
        const els = json && Array.isArray(json.elements) ? json.elements : null;
        if (!els) { out.errors++; return out; }
        const cams = new Map(), ways = new Map(), rels = [];
        for (const e of els) {
            if (!e || typeof e !== 'object') { out.errors++; continue; }
            if (e.type === 'area') { out.area = true; continue; }
            const tags = e.tags && typeof e.tags === 'object' ? e.tags : {};
            if (tags.barrier === 'toll_booth') {
                const p = e.type === 'node' ? pt(e) : pt(e.center);
                if (p) out.tolls.push({ ref: e.type[0] + e.id, lat: G.r6(p[0]), lon: G.r6(p[1]), name: String(tags['name:sr-Latn'] || tags.name || '').slice(0, 60) });
                continue;
            }
            if (e.type === 'node' && tags.highway === 'speed_camera') {
                if (typeof e.lat !== 'number' || typeof e.lon !== 'number' || !isFinite(e.lat) || !isFinite(e.lon)) { out.errors++; continue; }
                cams.set(e.id, e);
            } else if (e.type === 'way' && tags.highway) ways.set(e.id, e);
            else if (e.type === 'relation' && tags.type === 'enforcement') rels.push(e);
        }
        const parentsOf = new Map();
        ways.forEach((w) => (w.nodes || []).forEach((id) => {
            if (!cams.has(id)) return;
            if (!parentsOf.has(id)) parentsOf.set(id, []);
            parentsOf.get(id).push(w);
        }));
        const recs = new Map();
        const base = (id, ref, lat, lon, edited) => ({
            id, source: 'osm', ref, lat: G.r6(lat), lon: G.r6(lon), type: 'fixed', maxspeed: 0, bearing: null, bidir: false, road: null,
            country: o.cc || null, edited: edited || null, fetched: o.fetched || null
        });
        // the nodes first
        cams.forEach((e, id) => {
            const tags = e.tags || {};
            const parents = parentsOf.get(id) || [];
            const r = base('osm:n' + id, 'n' + id, e.lat, e.lon, day(e.timestamp));
            if (tags.mobile === 'yes' || tags.speed_camera === 'mobile') { r.type = 'mobile_zone'; r.zone_len_m = 1000; } else if (/(^|;)\s*traffic_signals\s*(;|$)/.test(String(tags.enforcement || ''))) r.type = 'red_light';
            const d = direction(tags, parents, id);
            r.bearing = d.bearing;
            r.bidir = d.bidir;
            const sp = parseSpeed(tags.maxspeed);
            r.maxspeed = sp.kmh;
            if (sp.raw) r.maxspeed_raw = sp.raw;
            if (tags['maxspeed:conditional']) r.maxspeed_raw = String(tags['maxspeed:conditional']).slice(0, 60);
            r.road = road(parents);
            r._parents = parents;
            recs.set('n' + id, r);
        });
        // then the relations
        const sections = [];
        for (const rel of rels) {
            const tags = rel.tags || {};
            const kinds = String(tags.enforcement || '').split(';').map((x) => x.trim()).filter(Boolean);
            const kind = kinds.indexOf('average_speed') >= 0 ? 'average_speed' : kinds.indexOf('traffic_signals') >= 0 ? 'traffic_signals' : kinds.indexOf('maxspeed') >= 0 ? 'maxspeed' : null;
            if (!kind) { out.dropped++; continue; }
            const mem = Array.isArray(rel.members) ? rel.members : [];
            const by = (role) => mem.filter((m) => m && m.role === role);
            const from = by('from')[0], to = by('to')[0], devices = by('device');
            const rsp = parseSpeed(tags.maxspeed || tags.average_speed);
            const edited = day(rel.timestamp);
            if (kind === 'average_speed') {
                // a corridor (many from / to: toll gantries along a motorway) is no one section; rs_toll makes Serbia's
                if (by('from').length > 1 || by('to').length > 1) { out.errors++; continue; }
                const a = pt(from) || pt(devices[0]), b = pt(to) || pt(devices[devices.length - 1]);
                if (!a || !b || (a[0] === b[0] && a[1] === b[1])) { out.errors++; continue; }
                let line = [];
                by('section').forEach((m) => { if (Array.isArray(m.geometry)) m.geometry.forEach((g) => { if (g && typeof g.lat === 'number') line.push([g.lat, g.lon]); }); });
                const len = line.length > 1 ? G.lineLen(line) : G.dist(a[0], a[1], b[0], b[1]);
                if (len < G.MIN_SECTION_M) { out.dropped++; continue; }
                const r = base('osm:r' + rel.id, 'r' + rel.id, a[0], a[1], edited);
                r.type = 'average_section';
                r.bearing = G.norm(G.bearing(a[0], a[1], b[0], b[1]));
                r.maxspeed = rsp.kmh;
                if (rsp.raw) r.maxspeed_raw = rsp.raw;
                if (!r.maxspeed) devices.forEach((m) => { const c = m.type === 'node' && recs.get('n' + m.ref); if (c && !r.maxspeed) r.maxspeed = c.maxspeed; });
                const devRoads = devices.map((m) => m.type === 'node' && recs.get('n' + m.ref)).filter(Boolean).map((c) => c.road);
                r.road = devRoads.indexOf('fast') >= 0 ? 'fast' : devRoads.length ? devRoads[0] : null;
                if (line.length < 2) line = [a, b];
                r.section = { end_lat: G.r6(b[0]), end_lon: G.r6(b[1]), len_m: Math.round(len), line: G.thin(line, 32), unofficial: false, corridor: null, ord: null };
                r.devices = devices.filter((m) => m.type === 'node').map((m) => 'osm:n' + m.ref);    // they fold into it (merge.js)
                sections.push(r);
                continue;
            }
            // the devices; a relation without one has its camera at "to"
            const dlist = devices.length ? devices : (to ? [to] : []);
            if (!dlist.length) { out.dropped++; continue; }
            dlist.forEach((m, i) => {
                const p = pt(m);
                if (!p) { out.errors++; return; }
                let own = devices.length && m.type === 'node';
                let key = own ? 'n' + m.ref : 'r' + rel.id + (i ? '-' + i : '');
                if (!devices.length) {
                    // no device: a camera node within 30 m of "to" facing the same way is that camera (one record)
                    const f0 = pt(from), b0 = f0 ? G.bearing(f0[0], f0[1], p[0], p[1]) : null;
                    let best = 30;
                    recs.forEach((c, k) => {
                        if (k[0] !== 'n') return;
                        const d = G.dist(c.lat, c.lon, p[0], p[1]);
                        if (d <= best && (b0 === null || c.bidir || c.bearing === null || G.angDiff(c.bearing, b0) <= 45)) { best = d; key = k; own = true; }
                    });
                }
                let r = recs.get(key);
                if (!r) {
                    r = base('osm:' + key, key, p[0], p[1], edited);
                    r._parents = [];
                    recs.set(key, r);
                }
                if (kind === 'traffic_signals') r.type = 'red_light';
                const f = pt(from);
                if (f && G.dist(f[0], f[1], p[0], p[1]) > 1) (r._rel || (r._rel = [])).push(G.norm(G.bearing(f[0], f[1], p[0], p[1])));
                if (!r.maxspeed && rsp.kmh) r.maxspeed = rsp.kmh;
                if (!r.edited || (edited && edited > r.edited)) r.edited = edited || r.edited;
            });
        }
        recs.forEach((r) => {
            if (r._rel) {
                const d = relDirection(r._rel);
                r.bearing = d.bearing;
                r.bidir = d.bidir;
                delete r._rel;
            }
            if (!r.maxspeed) {
                for (const w of r._parents || []) {
                    const sp = parseSpeed(w.tags && w.tags.maxspeed);
                    if (sp.kmh) { r.maxspeed = sp.kmh; break; }
                }
            }
            delete r._parents;
            r.conf = confidence(r, o.now || Date.now());
            out.records.push(r);
        });
        sections.forEach((r) => { r.conf = confidence(r, o.now || Date.now()); out.records.push(r); });
    } catch (e) {
        out.errors++;
    }
    return out;
}

/** A parsed answer is good: a JSON object with an elements array and no runtime error in remark. -> null or the reason. */
function badAnswer(json) {
    if (!json || typeof json !== 'object' || Array.isArray(json)) return 'not_json';
    if (typeof json.remark === 'string' && /error/i.test(json.remark)) return 'remark';
    if (!Array.isArray(json.elements)) return 'no_elements';
    if (!json.elements.some((e) => e && e.type === 'area')) return 'no_area';
    return null;
}

module.exports = { query, parse, parseSpeed, direction, relDirection, badAnswer, KINDS };
