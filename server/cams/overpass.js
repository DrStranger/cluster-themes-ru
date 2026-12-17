'use strict';
/**
 * overpass.js - one Overpass query through the mirrors (server/CAMS.md "Overpass"): it starts with the mirror that
 * answered last; 429, 5xx, a time-out, a cut connection, an answer that is not JSON, a remark with a runtime error, no
 * elements or no area, an answer over 24 MiB or one that would take more heap to parse than the process can spare
 * ('too_dense', net.parseCost) -> the next mirror 30 s later; a full round of mirrors without success -> a pause of
 * 30 s, doubling up to 4 min; at most 8 tries per job, then the job waits for its next term (the base stays as it was).
 * POST data=<query>, gzip accepted.
 */
const OSM = require('./osm');
const NET = require('./net');

const MIRRORS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://ovp.dresel.systems/api/interpreter'
];
const TRIES = 8;
const NEXT_MS = 30000;
const PAUSE0_MS = 30000;
const PAUSE_MAX_MS = 240000;

/** RECV_CAMS_OVERPASS: 'https://a/api/interpreter,https://b/...' -> list, or throws { code: 'config' }. */
function mirrors(env) {
    const raw = env && env.RECV_CAMS_OVERPASS;
    if (raw === undefined || String(raw).trim() === '') return MIRRORS.slice();
    const list = String(raw).split(',').map((s) => s.trim()).filter(Boolean);
    list.forEach((u) => {
        let ok = false;
        try { ok = new URL(u).protocol === 'https:'; } catch (e) { ok = false; }
        if (!ok || u.length > 300) throw Object.assign(new Error('RECV_CAMS_OVERPASS: each mirror must be an https:// address, comma-separated'), { code: 'config' });
    });
    if (!list.length || list.length > 10) throw Object.assign(new Error('RECV_CAMS_OVERPASS: 1 to 10 mirrors'), { code: 'config' });
    return list;
}

/**
 * run(ctx, query) -> { ok, json, bytes, endpoint, tries, code }. ctx: { net, sleep, list (mirrors), state ({ last }),
 * onTry(endpoint, code, ms, bytes) after a failed try, beforeTry(n) (awaited before each request: the builder's pulse
 * and the owner's changes), closing(), budget (heap bytes a parse may take; default net.parseBudget()) }.
 */
async function run(ctx, query) {
    const list = ctx.list;
    const n = list.length;
    const start = Math.max(0, list.indexOf(ctx.state.last));
    let pause = PAUSE0_MS, code = 'none';
    for (let i = 0; i < TRIES; i++) {
        if (i > 0) {
            if (i % n === 0) { await ctx.sleep(pause); pause = Math.min(PAUSE_MAX_MS, pause * 2); } else await ctx.sleep(NEXT_MS);
        }
        if (ctx.closing && ctx.closing()) return { ok: false, code: 'closing', tries: i };
        if (ctx.beforeTry) await ctx.beforeTry(i + 1);
        if (ctx.closing && ctx.closing()) return { ok: false, code: 'closing', tries: i };
        const ep = list[(start + i) % n];
        const t0 = Date.now();
        let r;
        try {
            r = await ctx.net.request(ep, { method: 'POST', kind: 'overpass', body: 'data=' + encodeURIComponent(query),
                headers: { 'content-type': 'application/x-www-form-urlencoded' }, accept: 'application/json' });
        } catch (e) {
            code = (e && e.code) || 'error';
            if (code === 'closing') return { ok: false, code, tries: i + 1 };
            if (ctx.onTry) ctx.onTry(NET.host(ep), code, Date.now() - t0, 0);
            continue;
        }
        if (r.status !== 200) {
            code = 'http_' + r.status;
            if (ctx.onTry) ctx.onTry(NET.host(ep), code, Date.now() - t0, r.buf.length);
            continue;
        }
        const bytes = r.buf.length;
        if (NET.parseCost(r.buf) > (ctx.budget || NET.parseBudget())) {
            code = 'too_dense';
            r.buf = null;
            if (ctx.onTry) ctx.onTry(NET.host(ep), code, Date.now() - t0, bytes);
            continue;
        }
        let json = null;
        const text = r.buf.toString('utf8');
        r.buf = null;                                       // the bytes go before the parse, not after it
        try { json = JSON.parse(text); } catch (e) { json = null; }
        const bad = OSM.badAnswer(json);
        if (bad) {
            code = bad;
            if (ctx.onTry) ctx.onTry(NET.host(ep), code, Date.now() - t0, bytes);
            continue;
        }
        ctx.state.last = ep;
        return { ok: true, json, bytes, endpoint: NET.host(ep), tries: i + 1, code: 'ok' };
    }
    return { ok: false, code, tries: TRIES };
}

module.exports = { run, mirrors, MIRRORS, TRIES, NEXT_MS, PAUSE0_MS, PAUSE_MAX_MS };
