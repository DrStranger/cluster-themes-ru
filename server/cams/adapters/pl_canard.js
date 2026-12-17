'use strict';
/**
 * pl_canard - Poland, GITD CANARD on dane.gov.pl (dataset 4364, CC0): every recording device with coordinates.
 * The CSV's name has its date in it, so each fetch asks the portal's API for the dataset's resources and takes the
 * newest CSV titled "Dane dotyczące urządzeń rejestrujących w tym ich lokalizacji". cp1250, ';', decimal comma.
 * Rows: "punktowe" -> fixed; "czerwone światło" -> red_light; "odcinkowy pomiar prędkości" -> an average-speed section
 * from the start to the end point, one record per direction that has a length (P-T: start -> end, T-P: back);
 * "czerwone światło kolejowe" (level crossings) is dropped. No limit and no bearing in the file.
 */
const U = require('./util');

const TITLE = /urz[aą]dze[nń] rejestruj[aą]cych w tym ich lokalizacji/i;
const HOSTS = ['api.dane.gov.pl', 'dane.gov.pl'];

/** The newest matching CSV resource of the API answer -> { url, created } or null. */
/** allowLocal (tests): a resource on http://127.0.0.1 is taken too. */
function pick(api, allowLocal) {
    const data = api && Array.isArray(api.data) ? api.data : [];
    let best = null;
    data.forEach((r) => {
        const a = r && r.attributes;
        if (!a || String(a.format).toLowerCase() !== 'csv' || !TITLE.test(String(a.title || ''))) return;
        const url = a.download_url || a.link;
        if (typeof url !== 'string') return;
        let h = '';
        try { h = new URL(url).hostname; } catch (e) { return; }
        if (HOSTS.indexOf(h) < 0 && !(allowLocal && h === '127.0.0.1')) return;
        if (!best || String(a.created) > best.created) best = { url, created: String(a.created || '') };
    });
    return best;
}

async function fetch(ctx) {
    const api = U.json((await ctx.get(ctx.urls.api, { accept: 'application/json' })).buf);
    const res = pick(api, ctx.allowLocal);
    if (!res) throw Object.assign(new Error('no resource'), { code: 'no_resource' });
    const csv = (await ctx.get(res.url, { accept: 'text/csv,*/*' })).buf;
    return { csv, created: res.created };
}

function parse(raw, ctx) {
    const out = { records: [], errors: 0, dropped: 0, feedDate: raw && raw.created ? String(raw.created).slice(0, 10) : null };
    try {
        const ls = U.lines(U.text(raw.csv, 'cp1250'));
        if (!ls.length) { out.errors++; return out; }
        const head = U.splitLine(ls[0], ';').map((h) => h.trim().toLowerCase());
        const col = (re) => head.findIndex((h) => re.test(h));
        const C = {
            kind: col(/^rodzaj urz/), code: col(/^kod lokalizacji/), serial: col(/^numer seryjny/), lenPT: col(/kierunek p-t/), lenTP: col(/kierunek t-p/),
            lat0: col(/^szeroko.*pocz/), lon0: col(/^d.ugo.*geograficzna.*pocz/), lat1: col(/^szeroko.*koniec/), lon1: col(/^d.ugo.*geograficzna.*koniec/)
        };
        if (Object.keys(C).some((k) => C[k] < 0)) { out.errors++; return out; }
        const conf = U.officialConf(out.feedDate, ctx.now);
        const seen = {};
        for (let i = 1; i < ls.length; i++) {
            const c = U.splitLine(ls[i], ';');
            const kind = String(c[C.kind] || '').trim().toLowerCase();
            let code = String(c[C.code] || '').trim().replace(/[^A-Za-z0-9.-]/g, '');
            if (!code) code = String(c[C.serial] || '').trim().replace(/[^A-Za-z0-9.-]/g, '');
            if (!code) { out.errors++; continue; }
            if (seen[code]) code += '-' + (++seen[code]); else seen[code] = 1;
            const lat = U.num(c[C.lat0]), lon = U.num(c[C.lon0]);
            if (kind.indexOf('kolejow') >= 0) { out.dropped++; continue; }
            if (!U.okPt(lat, lon)) { out.errors++; continue; }
            if (kind === 'punktowe') {
                out.records.push(U.rec('pl_canard', code, lat, lon, 'PL', ctx.fetched, conf));
            } else if (kind.indexOf('czerwone') === 0) {
                const r = U.rec('pl_canard', code, lat, lon, 'PL', ctx.fetched, conf);
                r.type = 'red_light';
                out.records.push(r);
            } else if (kind.indexOf('odcinkowy') === 0) {
                const lat1 = U.num(c[C.lat1]), lon1 = U.num(c[C.lon1]);
                if (!U.okPt(lat1, lon1)) { out.errors++; continue; }
                const pt = U.num(c[C.lenPT]), tp = U.num(c[C.lenTP]);
                if (!(tp > 0) || pt > 0) {
                    const r = U.section(U.rec('pl_canard', code + '-pt', lat, lon, 'PL', ctx.fetched, conf), [[lat, lon], [lat1, lon1]]);
                    if (pt > 0) r.section.len_m = Math.round(pt);
                    out.records.push(r);
                }
                if (tp > 0) {
                    const r = U.section(U.rec('pl_canard', code + '-tp', lat1, lon1, 'PL', ctx.fetched, conf), [[lat1, lon1], [lat, lon]]);
                    r.section.len_m = Math.round(tp);
                    out.records.push(r);
                }
            } else out.errors++;
        }
    } catch (e) {
        out.errors++;
    }
    return out;
}

module.exports = { id: 'pl_canard', countries: ['PL'], fetch, parse, pick };
