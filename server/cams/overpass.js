'use strict';
/**
 * overpass.js - one Overpass query through the mirrors (server/CAMS.md "Overpass"): it starts with the mirror that
 * answered last; 429, 5xx, a time-out, a cut connection, an answer that is not JSON (Overpass's HTML error page: told
 * apart, osm.overpassError), a remark about an error, no elements or no area, an answer over 24 MiB or one that would
 * take more heap to parse than the process can spare ('too_dense', net.parseCost) -> the next mirror 30 s later; a full
 * round of mirrors without success -> a pause of 30 s, doubling up to 4 min; at most 8 failed tries per job (all its
 * tiles together), then the job waits (the base stays as it was). POST data=<query>, gzip accepted.
 *  - a mirror whose database is down ('db_down'), that refuses or cannot be reached is skipped for an hour (all of them
 *    down: tried anyway);
 *  - expect (the country had cameras there, or is large): an answer without a camera is 'empty', the next mirror; a
 *    second mirror with the same empty answer makes it real (returned with empty: true), unless it is the same backend
 *    as the first (group(): never asked for it); seen (backends that already gave this query no camera: the caller's
 *    second look): those are not asked, and the first answer without a camera makes it real; prefer (backends that gave
 *    the job's cameras): asked first;
 *  - left (the parse budget the job's earlier tiles left): an answer dense past it, from two mirrors, ends the job
 *    ('too_dense', no split: its quarters would not take less together);
 *  - split (a tile that may be halved): a query that Overpass says timed out or ran out of memory (its remark, or its
 *    own runtime error on a page: never a gateway's or a CDN's page that says «timed out») returns at once with
 *    split: true, for the caller to ask its four quarters instead; so does one that came back too big or too dense from
 *    two mirrors (from one: maybe that mirror's junk, the next mirror first), and one that the gateways of two mirrors
 *    cut after waiting 15 s or more (504, Cloudflare's 524, an nginx «Gateway Time-out» page; not Overpass's own «too
 *    busy»: Russia's 16 tiles, 18.12.2026; a mirror whose backend hangs answers 504 to anything, and the tiles a split
 *    makes are kept; counted by backend, group(): two mirrors of one backend are one cut, and with one backend
 *    configured, its word).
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
const DOWN_MS = 3600000;
const DOWN = ['db_down', 'connect_timeout', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH'];
const SPLIT = ['timed_out', 'out_of_memory'];
/**
 * Mirrors that are one backend: on 18.12.2026 (g3 probe) both gave the same error page with the same database path,
 * down at the same time. One never confirms the other's empty answer (review T2 of 19.12.2026).
 */
const SAME = [['overpass.private.coffee', 'overpass.kumi.systems']];

/** The backend of a mirror: its SAME group, else the mirror itself. */
function group(ep) {
    let h = '';
    try { h = new URL(ep).hostname; } catch (e) { return String(ep); }
    const g = SAME.find((x) => x.indexOf(h) >= 0);
    return g ? g[0] : ep;
}

/** HTTP statuses of a gateway that gave up waiting for the query (nginx's 504, Cloudflare's 524). */
const GATEWAY_TIMEOUT = [504, 524];
/** A gateway's cut counts as the query's size only after this wait (a hung backend's 504 comes at once). */
const GATEWAY_MIN_MS = 15000;
/** Overpass's own words on a page with a status other than 200 that the query was too big for it (osm.overpassError). */
const OWN_SPLIT = /runtime error: Query (?:timed out|ran out of memory|run out of memory)/i;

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

/** The state one job's queries (its tiles) share: failed tries, the tries since the last good answer, the pause. */
function job() {
    return { fails: 0, tries: 0, round: 0, pause: PAUSE0_MS, after: false, code: 'none', at: null };
}

/**
 * run(ctx, query, opts) -> { ok, json, bytes, cost, endpoint, group, tries, code, empty, split }. ctx: { net, sleep, now,
 * list (mirrors), state ({ last, down }), onTry(endpoint, code, ms, bytes) after a failed try, beforeTry(n) (awaited
 * before each request, n the job's failed tries + 1: the builder's pulse and the owner's changes), closing(), budget
 * (heap bytes a parse may take; default net.parseBudget()) }. opts: { job (shared by a job's tiles; a new one by
 * default), expect, seen and prefer (groups), left (heap bytes left of the budget; the whole budget by default), split }.
 */
async function run(ctx, query, opts) {
    const o = opts || {};
    const J = o.job || job();
    const list = ctx.list;
    const n = list.length;
    const now = ctx.now || Date.now;
    const down = ctx.state.down || (ctx.state.down = {});
    const empty = Array.isArray(o.seen) ? o.seen.slice() : [];    // backends (group()) whose answer to this query had no camera
    const heavy = [];                       // mirrors whose answer to it was too big or too dense
    // where the job's last try left off (after a failure: the next mirror, also for a tile split off), else the last good one
    let at = J.at !== null ? J.at : Math.max(0, list.indexOf(ctx.state.last));
    let tries = 0;
    const failed = (ep, code, ms, bytes) => {
        J.fails++;
        J.round++;
        J.after = true;
        J.code = code;
        if (DOWN.indexOf(code) >= 0) down[ep] = now() + DOWN_MS;
        if (ctx.onTry) ctx.onTry(NET.host(ep), code, ms, bytes);
        at = J.at = (list.indexOf(ep) + 1) % n;
    };
    // too big or too dense: a second mirror saying so (or the only one there is) makes it the query's size, not one
    // mirror's junk: then split
    const tooBig = (ep) => { if (heavy.indexOf(ep) < 0) heavy.push(ep); return heavy.length >= Math.min(2, n); };
    // the same for a gateway that gave up waiting for the query (its own page, or 504 / 524 without Overpass's)
    // counted by backend (group()): two mirrors of one backend that hangs are one cut, never a confirmation
    const late = [];
    const backends = list.map(group).filter((g, i, a) => a.indexOf(g) === i).length;
    const tooLong = (ep) => { const g = group(ep); if (late.indexOf(g) < 0) late.push(g); return late.length >= Math.min(2, backends); };
    for (;;) {
        if (J.fails >= TRIES) return { ok: false, code: J.code, tries };
        let avail = list.filter((ep) => empty.indexOf(group(ep)) < 0 && !(down[ep] > now()));
        if (!avail.length) avail = list.filter((ep) => empty.indexOf(group(ep)) < 0);        // every mirror down: try them anyway
        if (!avail.length) return { ok: false, code: 'empty', tries };                       // every backend answered 'empty'
        const pref = Array.isArray(o.prefer) ? avail.filter((x) => o.prefer.indexOf(group(x)) >= 0) : [];
        const pool = pref.length ? pref : avail;
        let ep = null;
        for (let s = 0; s < n && !ep; s++) if (pool.indexOf(list[(at + s) % n]) >= 0) ep = list[(at + s) % n];
        if (J.after) {
            if (J.round >= avail.length) { await ctx.sleep(J.pause); J.pause = Math.min(PAUSE_MAX_MS, J.pause * 2); J.round = 0; } else await ctx.sleep(NEXT_MS);
        }
        if (ctx.closing && ctx.closing()) return { ok: false, code: 'closing', tries };
        if (ctx.beforeTry) await ctx.beforeTry(J.fails + 1);          // the job's try as /cams shows it: failed ones + 1
        if (ctx.closing && ctx.closing()) return { ok: false, code: 'closing', tries };
        J.tries++;
        tries++;
        const t0 = Date.now();
        let r;
        try {
            r = await ctx.net.request(ep, { method: 'POST', kind: 'overpass', body: 'data=' + encodeURIComponent(query),
                headers: { 'content-type': 'application/x-www-form-urlencoded' }, accept: 'application/json' });
        } catch (e) {
            const code = (e && e.code) || 'error';
            if (code === 'closing') return { ok: false, code, tries };
            failed(ep, code, Date.now() - t0, 0);
            if (code === 'too_big' && o.split && tooBig(ep)) return { ok: false, code, tries, split: true };
            continue;
        }
        const bytes = r.buf.length;
        if (r.status !== 200) {
            const page = r.buf.slice(0, 4000).toString('utf8');
            const k = OSM.overpassError(page);
            const code = k === 'db_down' ? k : 'http_' + r.status;
            failed(ep, code, Date.now() - t0, bytes);
            // Overpass's own runtime error that the query timed out or ran out of memory: split at once. Another page
            // that says «timed out» is a gateway's or a CDN's (Cloudflare's 522 «Connection timed out»: the backend is
            // down; «upstream timed out»): no word on the query, at most a cut as below
            if (o.split && SPLIT.indexOf(k) >= 0 && OWN_SPLIT.test(page)) return { ok: false, code, tries, split: true };
            // the query outran the gateway (504 / 524 without Overpass's own word, or nginx's page): as timed_out when it
            // waited and a second backend's (group()) did the same; a mirror that says it is busy: the next one
            const cut = k === 'gateway_timeout' || (GATEWAY_TIMEOUT.indexOf(r.status) >= 0 && (k === null || SPLIT.indexOf(k) >= 0));
            if (o.split && cut && r.ms >= GATEWAY_MIN_MS && tooLong(ep)) return { ok: false, code, tries, split: true };
            continue;
        }
        const cost = NET.parseCost(r.buf);
        const whole = ctx.budget || NET.parseBudget();
        if (cost > (typeof o.left === 'number' ? Math.min(o.left, whole) : whole)) {
            r.buf = null;
            failed(ep, 'too_dense', Date.now() - t0, bytes);
            // past the whole budget: the tile's quarters may pass; past what the job's earlier tiles left of it (review
            // OPS-3 of 19.12.2026: two such answers on the heap at once) the job ends, refused before the parse
            if (cost > whole) {
                if (o.split && tooBig(ep)) return { ok: false, code: 'too_dense', tries, split: true };
            } else if (tooBig(ep)) return { ok: false, code: 'too_dense', tries };
            continue;
        }
        let json = null;
        const text = r.buf.toString('utf8');
        r.buf = null;                                       // the bytes go before the parse, not after it
        try { json = JSON.parse(text); } catch (e) { json = null; }
        const bad = json === null ? OSM.overpassError(text) || 'not_json' : OSM.badAnswer(json);
        if (bad) {
            failed(ep, bad, Date.now() - t0, bytes);
            if (o.split && SPLIT.indexOf(bad) >= 0) return { ok: false, code: bad, tries, split: true };      // Overpass says so itself
            continue;
        }
        let isEmpty = false;
        const g = group(ep);
        if (o.expect && !OSM.hasCameras(json)) {
            if (!empty.length) {
                empty.push(g);
                failed(ep, 'empty', Date.now() - t0, bytes);
                continue;
            }
            isEmpty = true;                                 // a second backend says the same: it is so
        }
        J.after = false;
        J.round = 0;
        J.pause = PAUSE0_MS;
        J.at = list.indexOf(ep);
        ctx.state.last = ep;
        return { ok: true, json, bytes, cost, endpoint: NET.host(ep), group: g, tries, code: 'ok', empty: isEmpty };
    }
}

module.exports = { run, job, mirrors, group, MIRRORS, SAME, TRIES, NEXT_MS, PAUSE0_MS, PAUSE_MAX_MS, DOWN_MS, DOWN, SPLIT, GATEWAY_TIMEOUT, GATEWAY_MIN_MS, OWN_SPLIT };
