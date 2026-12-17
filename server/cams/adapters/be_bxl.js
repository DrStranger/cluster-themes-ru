'use strict';
/**
 * be_bxl - Belgium, the Brussels-Capital Region (Bruxelles Mobilité WFS, CC0): bm_security:speedcameras (fixed
 * cameras; radar_type 1 speed, 2 and 3 taken as red light (with or without speed), inactive ones dropped) and
 * bm_security:controletrajet (average-speed sections, MultiLineString in driving order, "speed" = the limit).
 */
const U = require('./util');

async function fetch(ctx) {
    const points = U.json((await ctx.get(ctx.urls.points, { accept: 'application/json' })).buf);
    const sections = U.json((await ctx.get(ctx.urls.sections, { accept: 'application/json' })).buf);
    return { points, sections };
}

function parse(raw, ctx) {
    const out = { records: [], errors: 0, dropped: 0, feedDate: null };
    try {
        const conf = U.officialConf(null, ctx.now);
        const pf = raw.points && Array.isArray(raw.points.features) ? raw.points.features : null;
        const sf = raw.sections && Array.isArray(raw.sections.features) ? raw.sections.features : null;
        if (!pf || !sf) { out.errors++; return out; }
        pf.forEach((f) => {
            const p = f && f.properties || {};
            const pt = U.geoPoint(f && f.geometry);
            const id = String(p.gid !== undefined ? p.gid : '').replace(/[^0-9]/g, '');
            if (!pt || !id) { out.errors++; return; }
            if (p.active === false) { out.dropped++; return; }
            const r = U.rec('be_bxl', id, pt[0], pt[1], 'BE', ctx.fetched, conf);
            if (p.radar_type === 2 || p.radar_type === 3) r.type = 'red_light';
            out.records.push(r);
        });
        sf.forEach((f) => {
            const p = f && f.properties || {};
            const line = U.geoLine(f && f.geometry);
            const id = String(p.gid !== undefined ? p.gid : '').replace(/[^0-9]/g, '');
            if (!line || !id) { out.errors++; return; }
            if (p.trajectstatus !== undefined && Number(p.trajectstatus) !== 1) { out.dropped++; return; }
            const r = U.section(U.rec('be_bxl', 's' + id, line[0][0], line[0][1], 'BE', ctx.fetched, conf), line);
            const v = Number(p.speed);
            if (v > 0 && v <= 200) r.maxspeed = Math.round(v);
            out.records.push(r);
        });
    } catch (e) {
        out.errors++;
    }
    return out;
}

module.exports = { id: 'be_bxl', countries: ['BE'], fetch, parse };
