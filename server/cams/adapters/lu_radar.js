'use strict';
/**
 * lu_radar - Luxembourg, fixed radars of the Administration des ponts et chaussées (data.geoportail.lu/radar, CC0):
 * GeoJSON, points -> fixed, LineStrings -> average-speed sections in the order of their coordinates. No type, limit or
 * bearing in the file (ID, TRANCON, DIR, YEAR).
 */
const U = require('./util');

async function fetch(ctx) {
    return { geo: U.json((await ctx.get(ctx.urls.geojson, { accept: 'application/json' })).buf) };
}

function parse(raw, ctx) {
    const out = { records: [], errors: 0, dropped: 0, feedDate: null };
    try {
        const fs = raw.geo && Array.isArray(raw.geo.features) ? raw.geo.features : null;
        if (!fs) { out.errors++; return out; }
        const conf = U.officialConf(null, ctx.now);
        fs.forEach((f, i) => {
            const p = f && f.properties || {};
            const id = String(p.ID !== undefined ? p.ID : p.OBJECTID_1 !== undefined ? p.OBJECTID_1 : 'i' + i).replace(/[^A-Za-z0-9-]/g, '');
            const g = f && f.geometry;
            const pt = U.geoPoint(g);
            if (pt) { out.records.push(U.rec('lu_radar', id, pt[0], pt[1], 'LU', ctx.fetched, conf)); return; }
            const line = U.geoLine(g);
            if (line) { out.records.push(U.section(U.rec('lu_radar', 's' + id, line[0][0], line[0][1], 'LU', ctx.fetched, conf), line)); return; }
            out.errors++;
        });
    } catch (e) {
        out.errors++;
    }
    return out;
}

module.exports = { id: 'lu_radar', countries: ['LU'], fetch, parse };
