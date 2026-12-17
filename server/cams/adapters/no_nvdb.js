'use strict';
/**
 * no_nvdb - Norway, the road database NVDB (API Les v4, NLOD): object type 162 "ATK, punkt" (fixed speed cameras) and
 * 823 "Streknings-ATK" (average-speed sections). Pages follow metadata.neste.href (same host only) until a page comes
 * back short or empty. The X-Client header names the client (catrec-cams), as NVDB asks. Geometry in srid 4326 is
 * "POINT(lat lon)" / "LINESTRING Z (lat lon z, ...)" / "MULTILINESTRING Z ((...), (...))", latitude first. A section's
 * "Kontrollretning" says whether it is timed along the line (Med metreringsretning) or against it (Mot ...: the line is
 * reversed). The points carry no compass bearing and no limit. Norway: mobile cameras may not be warned about
 * (countries.json mobile: false).
 *
 * Sections (review D-3 of 17.12.2026): a MULTILINESTRING's parts come in any order (and now and then one turned round):
 * they are chained end to start, the longest part setting the way; the objects of one section (the same "Id nummer",
 * else the same "Navn": NVDB cuts some sections into pieces of 7 m to 2.3 km) are chained in driving order into one
 * section, its id the smallest object id; a section under 200 m is dropped, a part or piece that meets no other is left
 * out (counted in dropped).
 */
const U = require('./util');
const G = require('../geo');

const MAX_PAGES = 20;

async function pages(ctx, first) {
    const all = [];
    let url = first, host = new URL(first).host;
    for (let i = 0; i < MAX_PAGES && url; i++) {
        const j = U.json((await ctx.get(url, { accept: 'application/json', headers: { 'x-client': 'catrec-cams' } })).buf);
        const objs = j && Array.isArray(j.objekter) ? j.objekter : null;
        if (!objs) throw Object.assign(new Error('no objekter'), { code: 'bad_json' });
        objs.forEach((o) => all.push(o));
        const m = j.metadata || {};
        const next = m.neste && typeof m.neste.href === 'string' ? m.neste.href : null;
        if (!objs.length || !next || (typeof m.returnert === 'number' && typeof m['sidestørrelse'] === 'number' && m.returnert < m['sidestørrelse'])) break;
        let n;
        try { n = new URL(next); } catch (e) { break; }
        if (n.host !== host) break;
        url = n.href;
    }
    return all;
}

async function fetch(ctx) {
    const points = await pages(ctx, ctx.urls.points);
    const sections = await pages(ctx, ctx.urls.sections);
    return { points, sections };
}

const pointsOf = (body) => body.split(',').map((p) => p.trim().split(/\s+/).map(Number)).filter((p) => p.length >= 2 && U.okPt(p[0], p[1])).map((p) => [p[0], p[1]]);

/** WKT in srid 4326 (latitude first) -> its parts [[[lat, lon], ...], ...] (POINT and LINESTRING: one) or null. */
function wktParts(s) {
    const t = String(s || '');
    let m = /^\s*(POINT|LINESTRING)\s*Z?\s*\(([^()]*)\)\s*$/i.exec(t);
    if (m) { const p = pointsOf(m[2]); return p.length ? [p] : null; }
    m = /^\s*MULTILINESTRING\s*Z?\s*\(\s*(\([^()]*\)(?:\s*,\s*\([^()]*\))*)\s*\)\s*$/i.exec(t);
    if (!m) return null;
    const parts = (m[1].match(/\([^()]*\)/g) || []).map((b) => pointsOf(b.slice(1, -1))).filter((p) => p.length >= 2);
    return parts.length ? parts : null;
}

/** WKT -> [[lat, lon], ...] (the parts of a MULTILINESTRING chained) or null. */
function wkt(s) {
    const parts = wktParts(s);
    if (!parts) return null;
    return parts.length === 1 ? parts[0] : chain(parts, true).line;
}

const MEET_M = 50;      // two pieces of one line meet when an end of one lies within this of an end of the other

/**
 * Pieces of one line -> { line, left }: the longest piece first, then each piece whose start meets the line's end (or
 * whose end meets its start); turn: a piece may also be turned round to meet. left: the pieces that met nothing.
 */
function chain(pieces, turn) {
    const rest = pieces.slice().sort((a, b) => G.lineLen(b) - G.lineLen(a));
    let line = rest.shift();
    for (;;) {
        let best = null;
        rest.forEach((p, i) => {
            const a = p[0], z = p[p.length - 1], h = line[0], e = line[line.length - 1];
            const ways = [[G.dist(e[0], e[1], a[0], a[1]), true, false], [G.dist(z[0], z[1], h[0], h[1]), false, false]];
            if (turn) ways.push([G.dist(e[0], e[1], z[0], z[1]), true, true], [G.dist(a[0], a[1], h[0], h[1]), false, true]);
            ways.forEach((w) => { if (w[0] <= MEET_M && (!best || w[0] < best.d)) best = { d: w[0], i, after: w[1], turned: w[2] }; });
        });
        if (!best) break;
        let p = rest.splice(best.i, 1)[0];
        if (best.turned) p = p.slice().reverse();
        line = best.after ? line.concat(p) : p.concat(line);
    }
    return { line, left: rest.length };
}

const prop = (o, name) => { const e = (Array.isArray(o.egenskaper) ? o.egenskaper : []).find((x) => x && x.navn === name); return e ? e.verdi : undefined; };

function parse(raw, ctx) {
    const out = { records: [], errors: 0, dropped: 0, feedDate: null };
    try {
        const conf = U.officialConf(null, ctx.now);
        (raw.points || []).forEach((o) => {
            const p = o && o.geometri && wkt(o.geometri.wkt);
            if (!p || !Number.isInteger(o.id)) { out.errors++; return; }
            out.records.push(U.rec('no_nvdb', o.id, p[0][0], p[0][1], 'NO', ctx.fetched, conf));
        });
        // each object -> one line in driving order; then the objects of one section -> one section
        const groups = new Map();
        (raw.sections || []).forEach((o) => {
            const parts = o && o.geometri && wktParts(o.geometri.wkt);
            if (!parts || !Number.isInteger(o.id)) { out.errors++; return; }
            const c = parts.length === 1 ? { line: parts[0], left: 0 } : chain(parts, true);
            out.dropped += c.left;
            let line = c.line;
            if (line.length < 2) { out.errors++; return; }
            const dir = String(prop(o, 'Kontrollretning') || prop(o, 'Kontollretning') || '');
            if (/^mot/i.test(dir)) line = line.slice().reverse();
            const idn = String(prop(o, 'Id nummer') || '').trim(), navn = String(prop(o, 'Navn') || '').trim().toLowerCase().replace(/\s+/g, ' ');
            const key = idn ? 'id:' + idn : navn ? 'navn:' + navn : 'obj:' + o.id;
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push({ id: o.id, line });
        });
        groups.forEach((objs) => {
            let rest = objs.slice();
            while (rest.length) {
                const c = chain(rest.map((x) => x.line), false);
                const used = rest.filter((x) => !c.line.length || c.line.indexOf(x.line[0]) >= 0);
                rest = rest.filter((x) => used.indexOf(x) < 0);
                if (G.lineLen(c.line) < G.MIN_SECTION_M) { out.dropped++; continue; }
                const id = Math.min.apply(null, used.map((x) => x.id));
                out.records.push(U.section(U.rec('no_nvdb', id, c.line[0][0], c.line[0][1], 'NO', ctx.fetched, conf), c.line));
            }
        });
    } catch (e) {
        out.errors++;
    }
    return out;
}

module.exports = { id: 'no_nvdb', countries: ['NO'], fetch, parse, wkt, wktParts, chain };
