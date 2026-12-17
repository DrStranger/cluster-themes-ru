'use strict';
/**
 * it_bz - Italy, South Tyrol only: the province's traffic centre publishes the day's mobile speed checks (WFS layer
 * pczs-Traffic:TrafficReport-SpeedChecks, CC0). Each feature -> a mobile_zone of 1 km at its point that expires 24 h
 * after it was fetched (sources.json lifetimeH), or at its END_DATE when that is sooner. Often empty.
 */
const U = require('./util');

async function fetch(ctx) {
    return { geo: U.json((await ctx.get(ctx.urls.wfs, { accept: 'application/json' })).buf) };
}

function parse(raw, ctx) {
    const out = { records: [], errors: 0, dropped: 0, feedDate: null };
    try {
        const fs = raw.geo && Array.isArray(raw.geo.features) ? raw.geo.features : null;
        if (!fs) { out.errors++; return out; }
        const life = (ctx.lifetimeH || 24) * 3600000;
        fs.forEach((f) => {
            const p = f && f.properties || {};
            const pt = U.geoPoint(f && f.geometry);
            const id = String(p.ID !== undefined ? p.ID : (f && f.id) || '').replace(/[^A-Za-z0-9.-]/g, '');
            if (!pt || !id) { out.errors++; return; }
            const r = U.rec('it_bz', id, pt[0], pt[1], 'IT', ctx.fetched, 0.9);
            r.type = 'mobile_zone';
            r.zone_len_m = 1000;
            let exp = ctx.now + life;
            const m = /^(\d{4}-\d\d-\d\d)/.exec(String(p.END_DATE || ''));
            const end = m ? Date.parse(m[1] + 'T23:59:59Z') : NaN;
            if (isFinite(end) && end < exp) exp = end;
            if (exp <= ctx.now) { out.dropped++; return; }
            r.expires = exp;
            out.records.push(r);
        });
    } catch (e) {
        out.errors++;
    }
    return out;
}

module.exports = { id: 'it_bz', countries: ['IT'], fetch, parse };
