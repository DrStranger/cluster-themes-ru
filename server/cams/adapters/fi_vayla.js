'use strict';
/**
 * fi_vayla - Finland, the transport agency's open OGC API (CC BY 4.0): traffic signs "Kameravalvonta" (camera
 * enforcement). A sign marks a monitored stretch, not a pole, so each becomes a zone of 2 km at the sign, confidence
 * 0.5. Pages follow the "next" link (same host only). Signs with an end date in the past are dropped.
 */
const U = require('./util');

const MAX_PAGES = 10;

async function fetch(ctx) {
    const features = [];
    let url = ctx.urls.items;
    const host = new URL(url).host;
    for (let i = 0; i < MAX_PAGES && url; i++) {
        const j = U.json((await ctx.get(url, { accept: 'application/geo+json,application/json' })).buf);
        const fs = j && Array.isArray(j.features) ? j.features : null;
        if (!fs) throw Object.assign(new Error('no features'), { code: 'bad_json' });
        fs.forEach((f) => features.push(f));
        const next = (Array.isArray(j.links) ? j.links : []).find((l) => l && l.rel === 'next' && typeof l.href === 'string');
        url = null;
        if (next && fs.length) { try { const n = new URL(next.href); if (n.host === host) url = n.href; } catch (e) { url = null; } }
    }
    return { features };
}

function parse(raw, ctx) {
    const out = { records: [], errors: 0, dropped: 0, feedDate: null };
    try {
        (raw.features || []).forEach((f) => {
            const p = f && f.properties || {};
            const pt = U.geoPoint(f && f.geometry);
            const id = String(p.internal_id !== undefined ? p.internal_id : p.oid || '').replace(/[^A-Za-z0-9.-]/g, '');
            if (!pt || !id) { out.errors++; return; }
            const end = Date.parse(p.loppu || p.paattyen || '');
            if (isFinite(end) && end < ctx.now) { out.dropped++; return; }
            const r = U.rec('fi_vayla', id, pt[0], pt[1], 'FI', ctx.fetched, 0.5);
            r.type = 'zone';
            r.zone_len_m = 2000;
            const ed = String(p.muokattu || '');
            r.edited = /^\d{4}-\d\d-\d\d/.test(ed) ? ed.slice(0, 10) : null;
            out.records.push(r);
        });
    } catch (e) {
        out.errors++;
    }
    return out;
}

module.exports = { id: 'fi_vayla', countries: ['FI'], fetch, parse };
