'use strict';
/**
 * fr_radars - France, "Liste des radars fixes en France" on data.gouv.fr (Licence Ouverte 2.0). The CSV's name has its
 * date in it: each fetch asks the dataset's API for its newest CSV. Latin-1, ';', columns: Numéro de radar; Type de
 * radar; Date de mise en service; VMA; Latitude; Longitude. Types: ETF, ETD, ETT, ETU -> fixed; ETFR -> red_light;
 * ETVM (average speed, no section geometry in the file) -> fixed at its point; ETPN (level crossings) dropped.
 * France runs in mode 'zone' by default: the pack never has these exact points (server/cams/publish.js).
 */
const U = require('./util');

const HOSTS = ['static.data.gouv.fr', 'www.data.gouv.fr', 'data.gouv.fr'];
const TYPES = { ETF: 'fixed', ETD: 'fixed', ETT: 'fixed', ETU: 'fixed', ETVM: 'fixed', ETFR: 'red_light' };

/** allowLocal (tests): a resource on http://127.0.0.1 is taken too. */
function pick(api, allowLocal) {
    const list = api && Array.isArray(api.resources) ? api.resources : [];
    let best = null;
    list.forEach((r) => {
        if (!r || String(r.format).toLowerCase() !== 'csv' || typeof r.url !== 'string' || !/radars-fixes/i.test(r.url + ' ' + r.title)) return;
        let h = '';
        try { h = new URL(r.url).hostname; } catch (e) { return; }
        if (HOSTS.indexOf(h) < 0 && !(allowLocal && h === '127.0.0.1')) return;
        const at = String(r.last_modified || r.created_at || '');
        if (!best || at > best.modified) best = { url: r.url, modified: at };
    });
    return best;
}

async function fetch(ctx) {
    const api = U.json((await ctx.get(ctx.urls.api, { accept: 'application/json' })).buf);
    const res = pick(api, ctx.allowLocal);
    if (!res) throw Object.assign(new Error('no resource'), { code: 'no_resource' });
    const csv = (await ctx.get(res.url, { accept: 'text/csv,*/*' })).buf;
    return { csv, modified: res.modified };
}

function parse(raw, ctx) {
    const out = { records: [], errors: 0, dropped: 0, feedDate: raw && raw.modified ? String(raw.modified).slice(0, 10) : null };
    try {
        const ls = U.lines(U.text(raw.csv, 'latin1'));
        if (!ls.length) { out.errors++; return out; }
        const head = U.splitLine(ls[0], ';').map((h) => h.trim().toLowerCase());
        const col = (re) => head.findIndex((h) => re.test(h));
        const C = { id: col(/^num/), type: col(/^type/), vma: col(/^vma/), lat: col(/^latitude/), lon: col(/^longitude/) };
        if (Object.keys(C).some((k) => C[k] < 0)) { out.errors++; return out; }
        const conf = U.officialConf(out.feedDate, ctx.now);
        for (let i = 1; i < ls.length; i++) {
            const c = U.splitLine(ls[i], ';');
            const t = String(c[C.type] || '').trim().toUpperCase();
            const id = String(c[C.id] || '').trim().replace(/[^A-Za-z0-9-]/g, '');
            if (t === 'ETPN') { out.dropped++; continue; }
            const type = TYPES[t];
            const lat = U.num(c[C.lat]), lon = U.num(c[C.lon]);
            if (!type || !id || !U.okPt(lat, lon)) { out.errors++; continue; }
            const r = U.rec('fr_radars', id, lat, lon, 'FR', ctx.fetched, conf);
            r.type = type;
            const v = U.num(c[C.vma]);
            if (v > 0 && v <= 200) r.maxspeed = Math.round(v);
            out.records.push(r);
        }
    } catch (e) {
        out.errors++;
    }
    return out;
}

module.exports = { id: 'fr_radars', countries: ['FR'], fetch, parse, pick };
