'use strict';
/**
 * rs_toll - Serbia: unofficial average-speed sections between the toll plazas of the four tolled corridors
 * (seed/rs_corridors.json: the plazas in driving order from Belgrade, as OpenStreetMap ids). No fetch of its own: it
 * takes the toll booths of the fresh Serbian OpenStreetMap answer (osm.js parse().tolls). Every pair of neighbouring
 * plazas present -> two sections (there: '<corridor>:f', back: '<corridor>:b'), unofficial, the corridor's limit,
 * confidence 0.4, the straight line between the plazas as the length; ord counts in driving order of each direction
 * (the car may chain sections of one corridor by it). A plaza missing from OSM -> its pairs are skipped, with a warning.
 */
const G = require('../geo');

const SEED = require('../seed/rs_corridors.json');

/** tolls: [{ ref: 'n123' | 'w45', lat, lon }] -> { records, errors, dropped, warnings: [{ code, corridor, n }], perCorridor } */
function build(tolls, fetched, seed) {
    const s = seed || SEED;
    const out = { records: [], errors: 0, dropped: 0, warnings: [], perCorridor: {} };
    const at = new Map();
    (tolls || []).forEach((t) => { if (t && typeof t.ref === 'string' && isFinite(t.lat) && isFinite(t.lon)) at.set(t.ref, t); });
    (s.corridors || []).forEach((c) => {
        const pl = (c.plazas || []).map((e) => {
            const alts = Array.isArray(e) ? e : [e];
            for (const ref of alts) if (at.has(ref)) return at.get(ref);
            return null;
        });
        const missing = pl.filter((p) => !p).length;
        if (missing) out.warnings.push({ code: 'plaza_missing', corridor: c.id, n: missing });
        let n = 0;
        const last = pl.length - 2;
        for (let i = 0; i <= last; i++) {
            const a = pl[i], b = pl[i + 1];
            if (!a || !b) continue;
            const len = Math.round(G.dist(a.lat, a.lon, b.lat, b.lon));
            if (len < 200) { out.dropped++; continue; }
            [['f', a, b, i], ['b', b, a, last - i]].forEach((d) => {
                const p = d[1], q = d[2];
                out.records.push({
                    id: 'rst:' + c.id + '-' + i + '-' + d[0], source: 'rs_toll', ref: c.id + '-' + i + '-' + d[0] + ' ' + p.ref + '-' + q.ref, lat: G.r6(p.lat), lon: G.r6(p.lon),
                    type: 'average_section', maxspeed: c.limit || 0, bearing: G.norm(G.bearing(p.lat, p.lon, q.lat, q.lon)), bidir: false, road: 'fast',
                    country: 'RS', edited: null, fetched, conf: 0.4,
                    section: { end_lat: G.r6(q.lat), end_lon: G.r6(q.lon), len_m: len, line: [[G.r6(p.lat), G.r6(p.lon)], [G.r6(q.lat), G.r6(q.lon)]], unofficial: true, corridor: c.id + ':' + d[0], ord: d[3] }
                });
                n++;
            });
        }
        out.perCorridor[c.id] = n / 2;
    });
    return out;
}

module.exports = { id: 'rs_toll', countries: ['RS'], build, SEED };
