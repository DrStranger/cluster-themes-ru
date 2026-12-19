'use strict';
/**
 * main.js - the camera builder, a process of its own (compose service "cams", server/CAMS.md): outbound requests only,
 * ./data/cams mounted and nothing else, no key and no trip ever seen. It fetches the open sources on a schedule, keeps
 * the last good answer of each source per country, merges them with the owner's own records into one base per country
 * and builds the packs the receiver hands to the car (data/cams/out/packs, shared/cams_pack.js).
 *
 *   node --max-old-space-size=384 server/cams/main.js      settings from the environment:
 *       CAMS_DATA (/data/cams), RECV_TZ (UTC), RECV_CAMS (on | off), RECV_CAMS_OVERPASS (own mirrors, https, comma-separated)
 *   const C = require('./server/cams/main');               tests: const c = await C.start({ env, over, sink }); await c.pass(); await c.close();
 *       over: now, sleep, random, endpoints (Overpass mirrors), allowHttpLocal, urls ({ source: { key: url } }), dataDir,
 *             timeouts ({ connect, overpass, other } ms), noTimer
 *
 * A loop, not cron: a pass every 30 s (cheap: due dates and the mtimes of in/). Serbia once a day at a random minute
 * between 03:00 and 05:00 RECV_TZ (the minute's seed is kept in status.json: stable across restarts); the neighbours
 * (tier 2) every 3 days; the rest of Europe every 7 days; the official feeds every 7 days, South Tyrol's day list every
 * 6 h. A job that failed runs again 12 h after its try, twice, then at its term. The first pass after a start takes
 * whatever is older than its term or was never fetched (a large country taken with 0 cameras counts as never fetched;
 * big countries go in bbox tiles: fetchOsm). A change of in/ (the
 * owner's page) rebuilds from the cache without the network, also between the tries of a long job. Writes only
 * data/cams/out/ and its own tmp-b/; reads data/cams/in/ (the receiver's; mounted read-only in compose).
 *
 * Crashes and restarts (review S-1, O-2 of 17.12.2026): a job's try is written to status.json before its first
 * request, so a job that killed the process (memory, docker's SIGKILL, a reboot) counts as tried: it runs again an hour
 * after that try, and after a second unfinished start only at its next term (shown on /cams). The pulse (status.json
 * every 5 min) goes on during a job, with the job and its try (review O-3). close() cuts the request on the wire.
 * Memory (review O-1): the bases stay on disk (out/db); a rebuild reads one country at a time.
 *
 * Camera files the owner supplies (files.js, server/CAMS.md "File sources"): in/paid/<dir>/ is listed at the start of
 * every pass and, during a long one, between its jobs, before each try of an Overpass job (until a country in tiles
 * has its first tile: fetchOsm) and every 30 s while a request waits (that one only lists); a new set is parsed when
 * its listing (names, sizes, mtimes) is the same as one at least 30 s older with no other between (a copy in progress
 * is never half-read): a set copied during a pass of hours is read within minutes (tail F1 of 18.12.2026). At the start of a pass a set is read again once a day or when
 * the labels of the country rule changed by a tenth. Its records go through take() per country like a feed's (the
 * shrink guard included), its date is the newest file's. When the country rule itself changed (country.js RULE), the
 * set is read again at the next pass and taken once without the guards: every country's rows (its holds of the old rule
 * dropped) and the country guard of the countries it moved; only the set the old rule took, unchanged while it was
 * read, with 0.7 of the cameras its caches hold or more (else, or a new set: the guards), and a held country only when
 * 0.7 of its cache's cameras are still in the set (else its guards); status.json country_rule, one line on /cams. It is
 * used while on, there and at most maxDays old; never fetched, never in freshness.
 */
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const util = require('util');
const Log = require('../lib/log');
const FS = require('./fsafe');
const S = require('./settings');
const G = require('./geo');
const NET = require('./net');
const OSM = require('./osm');
const OVP = require('./overpass');
const M = require('./merge');
const PUB = require('./publish');
const P = require('../../shared/cams_pack');
const RST = require('./adapters/rs_toll');
const FD = require('./files');

const VERSION = '0.34.0';
const gzip = util.promisify(zlib.gzip);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const ADAPTERS = {};
['pl_canard', 'fr_radars', 'no_nvdb', 'lu_radar', 'be_bxl', 'it_bz', 'fi_vayla'].forEach((id) => { ADAPTERS[id] = require('./adapters/' + id); });
const DAY = 86400000;
const PASS_MS = 30000;
const PULSE_MS = 5 * 60000;
const LOOK_MS = 30000;           // the folders of the file sources listed this often while a pass waits for an answer
const SETTLE_MS = 30000;         // a listing is a set when it was the same this long (a copy in progress is never read)
const RETRY_CUT_MS = 3600000;    // a job cut short (crash, kill, stop) runs again this long after its try ...
const CUT_MAX = 2;               // ... unless it was cut this many times in a row: then at its next term
const RETRY_FAIL_MS = 12 * 3600000;     // a job that failed runs again this long after its try ...
const RETRY_FAILS = 2;                  // ... this many times in a row (2: three tries in a day), then at its next term
const RULE_KEEP = 0.7;                  // a new country rule: unguarded only with this share of the cameras the caches hold
const JOB_MAX_BYTES = 24 * 1048576;     // a feed's job: all its answers together (pages)
const KEEP_PACKS = 5;
const MARKS_VIEW_MAX = 2000;
const REFUSED = Log.allow(['source', 'cc', 'endpoint', 'count', 'prev', 'set', 'serial', 'tries', 'jobs', 'kept']);
const FILE_FIELDS = { seen: 's', seen_at: 'n', listed: 'n', sig: 's', tried: 's', done: 's', running: 's', file_at: 'n', run_at: 'n', files: 'n', skipped: 'n', labels: 'n', err: 's', dir_err: 's', state: 's',
    used: 'b', stats: 'o', hashes: 'o', rule: 'n' };
const isNum = (v) => typeof v === 'number' && isFinite(v) && v >= 0;

function tzOk(tz) {
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(0); return true; } catch (e) { return false; }
}

/** Offset (ms) of the time zone at utc ms. */
function tzOffset(dtf, ms) {
    const p = {};
    dtf.formatToParts(new Date(Math.floor(ms / 60000) * 60000)).forEach((x) => { p[x.type] = x.value; });
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute)) - Math.floor(ms / 60000) * 60000;
}

function config(env, over) {
    const e = env || {};
    const o = over || {};
    const cfgErr = (msg) => Object.assign(new Error(msg), { code: 'config' });
    const tz = e.RECV_TZ === undefined || String(e.RECV_TZ).trim() === '' ? 'UTC' : String(e.RECV_TZ).trim();
    if (!tzOk(tz)) throw cfgErr('RECV_TZ is not a time zone');
    const onRaw = e.RECV_CAMS === undefined || String(e.RECV_CAMS).trim() === '' ? 'on' : String(e.RECV_CAMS).trim().toLowerCase();
    if (onRaw !== 'on' && onRaw !== 'off') throw cfgErr('RECV_CAMS must be on or off');
    const mirrors = o.endpoints || OVP.mirrors(e);
    return {
        dir: o.dataDir || (e.CAMS_DATA ? String(e.CAMS_DATA) : '/data/cams'),
        tz, on: onRaw === 'on', mirrors,
        now: o.now || Date.now,
        sleep: o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms))),
        random: o.random || Math.random,
        allowHttpLocal: !!o.allowHttpLocal,
        urls: o.urls || {},
        timeouts: o.timeouts || null,
        caps: o.caps || null,
        parseBudget: o.parseBudget || null,
        fileBudget: o.fileBudget || null,         // checks only: files.js BUDGET otherwise
        noTimer: !!o.noTimer
    };
}

async function start(opts) {
    const op = opts || {};
    const log = Log.make(op.sink);
    const cfg = config(op.env || process.env, op.over);
    const dtf = new Intl.DateTimeFormat('en-US', { timeZone: cfg.tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    const D = {
        in: path.join(cfg.dir, 'in'), out: path.join(cfg.dir, 'out'), tmp: path.join(cfg.dir, 'tmp-b')
    };
    const F = (...p) => path.join(D.out, ...p);
    const net = NET.make({ now: cfg.now, sleep: cfg.sleep, version: VERSION, allowHttpLocal: cfg.allowHttpLocal, timeouts: cfg.timeouts, caps: cfg.caps });
    const st = {
        on: cfg.on, why: cfg.on ? null : 'off', started: cfg.now(), at: 0, pass_at: 0, version: VERSION, jobs: {}, endpoint: null,
        applied: { refresh_n: null }, warnings: [], country_held: {}, pub: {}, errors_dir: null, next_expiry: null, job: null, files: {}, big: null, pack_over: null, country_rule: null,
        seed: crypto.randomBytes(8).toString('hex')        // the night window's minute per day (kept: review O-5)
    };
    const ovpState = { last: null };
    const caches = new Map();       // 'source/CC' -> { count, at } of out/src (the records stay on disk)
    const meta = new Map();         // CC -> { n, hash } of out/db/<CC>.json.gz (the records stay on disk: review O-1)
    let current = { v: 1, serial: 0, sets: {} };
    let seen = {};
    let inp = null;                  // the owner's files as last read
    const acceptedNow = new Set();   // countries whose held drop the owner just accepted: no country guard on their next build
    const crashedHere = new Set();   // file sources whose set this process found it had died on: not again until a restart
    const ranHere = new Set();       // file sources this process ran (borders.json unread, a cache not written: again once after a restart)
    let inSig = null, ready = false, closing = false, busy = null, timer = null, pulseTimer = null, lastDirLog = 0, lastStatusWrite = 0, first = true, stepping = false, looking = null;
    let statusChain = Promise.resolve();
    const today = () => new Date(cfg.now()).toISOString().slice(0, 10);

    log.info('cams_start', { version: VERSION, tz: cfg.tz, n: cfg.mirrors.length, why: cfg.on ? 'on' : 'off' });

    /* ---------------- files ---------------- */

    async function ensureDirs() {
        try {
            await FS.mkdirs(D.out);
            for (const d of [F('db'), F('src'), F('held'), F('packs')]) await FS.mkdirs(d);
            await FS.clearTmp(D.tmp);
            st.errors_dir = null;
            return true;
        } catch (e) {
            st.errors_dir = e.code || 'error';
            if (cfg.now() - lastDirLog >= 60000) {
                lastDirLog = cfg.now();
                log.error('cams_dir', { code: e.code || 'error', why: e.code === 'EACCES' || e.code === 'EPERM' ? 'на сервере: sudo chown -R 1000:1000 data' : 'data/cams' });
            }
            return false;
        }
    }

    /** A view for the receiver (out/<name>.json), warned about when over the cap the receiver reads it with. */
    async function writeView(name, cap, obj, file) {
        const text = JSON.stringify(obj);
        if (text.length > cap) log.warn('cams_write', { name, code: 'too_big', bytes: text.length });
        await FS.writeAtomic(file || F(name + '.json'), text, D.tmp);
    }

    /** status.json now (one write at a time: the pulse timer and the pass may ask together). */
    function writeStatus() {
        st.at = cfg.now();
        lastStatusWrite = st.at;
        const out = JSON.stringify(Object.assign({}, st, { v: 1, serial: current.serial }));
        if (out.length > S.OUT_MAX.status) log.warn('cams_write', { name: 'status', code: 'too_big', bytes: out.length });
        const p = statusChain.then(() => FS.writeAtomic(F('status.json'), out, D.tmp))
            .catch((e) => { log.error('cams_write', { code: e.code || 'error', name: 'status' }); });
        statusChain = p;
        return p;
    }

    /** The pulse: status.json when the last write is PULSE_MS old (during a long job too: review O-3). */
    async function pulse() {
        if (cfg.now() - lastStatusWrite >= PULSE_MS) await writeStatus();
    }

    async function loadState() {
        const s = await FS.readJson(F('status.json'), 1048576);
        if (s && s.jobs && typeof s.jobs === 'object') {
            Object.keys(s.jobs).forEach((k) => { const j = s.jobs[k]; if (j && typeof j === 'object' && /^[a-z_]+:[A-Z]{2}$/.test(k)) st.jobs[k] = j; });
            if (s.applied && Number.isInteger(s.applied.refresh_n)) st.applied.refresh_n = s.applied.refresh_n;
            if (s.pub && typeof s.pub === 'object') st.pub = s.pub;
            if (typeof s.endpoint === 'string' && cfg.mirrors.indexOf(s.endpoint) >= 0) { st.endpoint = s.endpoint; ovpState.last = s.endpoint; }
            if (typeof s.seed === 'string' && /^[0-9a-f]{16}$/.test(s.seed)) st.seed = s.seed;
            if (s.job && typeof s.job === 'object' && typeof s.job.key === 'string') log.warn('cams_cut', { source: String(s.job.key).split(':')[0].slice(0, 12), cc: String(s.job.key).split(':')[1] || '', tries: Number(s.job.try) || 0 });
            // the file sources' last listing and run: a restart does not parse an unchanged set again
            if (s.files && typeof s.files === 'object') {
                FD.ids().forEach((id) => {
                    const x = s.files[id];
                    if (!x || typeof x !== 'object') return;
                    const f = {};
                    Object.keys(FILE_FIELDS).forEach((k) => {
                        const t = FILE_FIELDS[k], v = x[k];
                        if ((t === 's' && typeof v === 'string' && v.length <= 64) || (t === 'n' && typeof v === 'number' && isFinite(v)) || (t === 'b' && typeof v === 'boolean') ||
                            (t === 'o' && v && typeof v === 'object')) f[k] = v;
                    });
                    st.files[id] = f;
                });
            }
            // the packs' lines on /cams (a set refused over the car's cap, europe near it) as the last publish left them:
            // the page is right from the start, not only after this process's first publish (tail F5 of 18.12.2026)
            if (s.pack_over && typeof s.pack_over === 'object') {
                const o = {};
                Object.keys(s.pack_over).slice(0, 80).forEach((k) => {
                    const x = s.pack_over[k];
                    if (S.SET_RE.test(k) && x && typeof x === 'object' && isNum(x.bytes) && isNum(x.count)) o[k] = { bytes: x.bytes, count: x.count };
                });
                st.pack_over = Object.keys(o).length ? o : null;
            }
            if (s.big && typeof s.big === 'object' && isNum(s.big.bytes) && isNum(s.big.count)) st.big = { bytes: s.big.bytes, count: s.big.count };
            // the last change of the country rule (the line on /cams stays for its days across a restart)
            const cr = s.country_rule;
            if (cr && typeof cr === 'object' && Number.isInteger(cr.v) && isNum(cr.at)) {
                st.country_rule = { v: cr.v, at: cr.at, moved: (Array.isArray(cr.moved) ? cr.moved : []).filter((cc) => S.BY_CC[cc]).slice(0, 60), dropped: isNum(cr.dropped) ? cr.dropped : 0,
                    guarded: cr.guarded === 'new_set' || cr.guarded === 'short' ? cr.guarded : null, kept: (Array.isArray(cr.kept) ? cr.kept : []).filter((cc) => S.BY_CC[cc]).slice(0, 60) };
            }
        }
        const c = await FS.readJson(F('packs', 'current.json'), S.OUT_MAX.current);
        if (c && Number.isInteger(c.serial) && c.sets && typeof c.sets === 'object') current = { v: 1, serial: c.serial, sets: c.sets };
        const sn = await FS.readGzJson(F('seen.json.gz'), 64 * 1048576);
        if (sn && sn.cc && typeof sn.cc === 'object') seen = sn.cc;
    }

    /** The last good answer of a source for a country: its count in memory, its records read from out/src when asked (heap). */
    async function cache(source, cc, withRecords) {
        const k = source + '/' + cc;
        if (caches.has(k) && !withRecords) return caches.get(k);
        const c = await FS.readGzJson(F('src', source, cc + '.json.gz'));
        const v = c && Array.isArray(c.records) ? { count: c.records.length, at: c.at || 0 } : null;
        caches.set(k, v);
        return v && withRecords ? Object.assign({ records: c.records }, v) : v;
    }

    async function readIn() {
        const settings = S.cleanSettings(await FS.readJson(path.join(D.in, 'settings.json'), 1048576));
        const manual = S.cleanManual(await FS.readJson(path.join(D.in, 'manual.json'), 4 * 1048576));
        const marks = S.cleanMarks(await FS.readJson(path.join(D.in, 'marks.json'), 16 * 1048576));
        return { settings, eff: S.effective(settings), manual, marks };
    }

    async function inSignature() {
        const parts = [];
        for (const f of ['settings.json', 'manual.json', 'marks.json']) {
            const s = await FS.stamp(path.join(D.in, f));
            parts.push(s ? s.mtimeMs + ':' + s.size : '-');
        }
        return parts.join('|');
    }

    /* ---------------- schedule ---------------- */

    function localDayStart(ms) {
        const off = tzOffset(dtf, ms);
        const l = new Date(ms + off);
        const mid = Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate());
        return { mid: mid - tzOffset(dtf, mid - off), key: l.toISOString().slice(0, 10) };
    }

    /** The night window's moment of the local day holding ms: 03:00 + a random minute up to 05:00. */
    function windowAt(ms) {
        const d = localDayStart(ms);
        const h = crypto.createHash('sha256').update(st.seed + d.key).digest().readUInt32BE(0) / 4294967296;
        return d.mid + 3 * 3600000 + Math.floor(h * 120) * 60000;
    }

    function periodOf(job) {
        if (job.source === 'osm') {
            const t = S.BY_CC[job.cc].tier;
            return t === 1 ? DAY : t === 2 ? 3 * DAY : 7 * DAY;
        }
        const s = S.SRC[job.source];
        return s.everyHours ? s.everyHours * 3600000 : (s.everyDays || 7) * DAY;
    }

    /**
     * When the job is due next (ms). Never fetched: now. Cut short once (the process died or stopped in it): an hour after
     * that try; cut short CUT_MAX times in a row: its next term. The first pass after a start: whatever is older than its
     * term (unless it was tried within the hour: a restart loop must not hammer the sources). Else a term after the last
     * try, good or not; Serbia (tier 1): the night window of the day after the last try.
     */
    function dueAt(job, j, first) {
        const per = periodOf(job);
        // a large country taken with no camera (Austria, 18.12.2026: a mirror's broken answer) counts as never fetched
        const none = job.source === 'osm' && j && j.count === 0 && OSM.large(S.BY_CC[job.cc]);
        const ok = j && !none && j.last_ok || 0, tr = j && j.last_try || 0;
        const cut = j && Number.isInteger(j.unfinished) ? j.unfinished : 0;
        if (!ok && !tr) return 0;
        if (cut > 0 && cut < CUT_MAX) return tr + RETRY_CUT_MS;
        if (cut === 0 && first && cfg.now() - ok >= per && cfg.now() - tr >= RETRY_CUT_MS) return 0;
        // a job that failed runs again RETRY_FAIL_MS after its try, RETRY_FAILS times in a row, then at its term (not
        // Serbia: its night window). again: the failed runs in a row as this rule counts them, from 0.32.1 on (fails of
        // an older status.json carry the failures of 0.31's 20-s connect time-out: review OPS-1 of 19.12.2026)
        const tier1 = job.source === 'osm' && S.BY_CC[job.cc].tier === 1;
        if (cut === 0 && !tier1 && j && j.err && j.again > 0 && j.again <= RETRY_FAILS && RETRY_FAIL_MS < per) return tr + RETRY_FAIL_MS;
        const last = Math.max(ok, tr);
        if (job.source === 'osm' && S.BY_CC[job.cc].tier === 1) {
            const w = windowAt(last);
            return w > last ? w : windowAt(last + DAY);
        }
        return last + per;
    }

    function jobsOf(eff) {
        const out = [];
        if (eff.sources.osm) S.COUNTRIES.forEach((c) => { if (eff.countries[c.cc].fetch) out.push({ key: 'osm:' + c.cc, source: 'osm', cc: c.cc }); });
        Object.keys(ADAPTERS).forEach((id) => {
            const cc = ADAPTERS[id].countries[0];
            if (eff.sources[id] && eff.countries[cc].fetch) out.push({ key: id + ':' + cc, source: id, cc });
        });
        return out;
    }

    /* ---------------- one job: fetch, parse, guard ---------------- */

    const urlsOf = (id) => Object.assign({}, S.SRC[id].urls || {}, cfg.urls[id] || {});

    /**
     * A parsed result of a source for a country: accept it into the cache, or hold it (shrink guard; never when force: a
     * file source's first run under a new country rule). -> 'ok' | 'held' | 'error'
     */
    async function take(source, cc, res, ms, bytes, endpoint, force) {
        const j = st.jobs[source + ':' + cc] || (st.jobs[source + ':' + cc] = { source, cc });
        if (!res.records.length && res.errors > 0) {
            j.err = 'parse';
            log.warn('fetch', { source, cc, status: 'error', code: 'parse', ms, bytes, count: 0 });
            return 'error';
        }
        const prev = await cache(source, cc);
        const n = res.records.length;
        const pn = prev ? prev.count : 0;
        // a day list (it_bz: lifetimeH) is a new list each time, often empty: never held (review D-8)
        const daily = !!(S.SRC[source] && S.SRC[source].lifetimeH);
        // OpenStreetMap empty where it had cameras: never taken by itself, whatever the count (two mirrors said so)
        const hold = !force && !daily && ((pn >= 20 && n < 0.7 * pn) || (pn >= 5 && pn < 20 && n === 0) || (source === 'osm' && pn > 0 && n === 0));
        if (hold) {
            const id = source + '-' + cc.toLowerCase() + '-' + cfg.now();
            await FS.mkdirs(F('held', source));
            await FS.writeGzJson(F('held', source, cc + '.json.gz'), { v: 1, id, source, cc, at: cfg.now(), count: n, prev: pn, records: res.records }, D.tmp);
            j.held = { id, count: n, prev: pn, at: cfg.now() };
            log.warn('held', { source, cc, count: n, prev: pn });
            log.info('fetch', { source, cc, status: 'held', ms, bytes, count: n, endpoint });
            return 'held';
        }
        await FS.mkdirs(F('src', source));
        const c = { v: 1, source, cc, at: cfg.now(), fetched: today(), feed: res.feedDate || null, count: n, errors: res.errors, dropped: res.dropped, records: res.records };
        await FS.writeGzJson(F('src', source, cc + '.json.gz'), c, D.tmp);
        caches.set(source + '/' + cc, { count: n, at: c.at });
        if (j.held) { await FS.remove(F('held', source, cc + '.json.gz')); j.held = null; }
        j.count = n;
        j.errors = res.errors;
        j.last_ok = cfg.now();
        j.err = null;
        log.info('fetch', { source, cc, status: 'ok', ms, bytes, count: n, endpoint });
        return 'ok';
    }

    /**
     * Between the tries of a job: the pulse, and the owner's changes of in/ (a long job must not keep them waiting).
     * files: the job holds nothing of its own now (an Overpass try before the job's first tile is in): the file
     * sources' step too, its rebuild with the owner's changes. A feed's pages, or the tiles of a country after its first
     * (fetchOsm): no file step (the answers so far are on the heap, up to the parse budget; a set read beside them
     * could exhaust it): such a set is read after the job.
     */
    async function between(files) {
        await pulse();
        if (closing || !ready) return;
        const sig = await inSignature();
        const moved = sig !== inSig;
        if (moved) {
            inSig = sig;
            inp = await readIn();
            await promoteAccepted(inp);
        }
        if (files) {
            if (await filesStep(inp, moved, null, false) || moved) await writeStatus();
        } else if (moved) {
            await rebuild(inp);
            await writeStatus();
        }
    }

    /**
     * One country from Overpass, in tiles (osm.tilesOf: the tiles of its last run, its own split, or one query): a tile
     * that timed out or was too big is asked again as its four quarters (up to 64 tiles), and the tiles are kept in
     * jobs.<key>.tiles for the next run. A tile where the last good answer had cameras expects some (so does the whole of
     * a large country): an answer without one is 'empty' (overpass.js), and a second backend must say the same. Then a
     * second look (review T1, OPS-2 of 19.12.2026: a never-fetched Sweden was taken with one tile of four when the mirror
     * switched to one with Austria's broken answer; a never-fetched Italy failed with all its tiles from such a mirror):
     * a tile whose answer had no camera, from a backend that gave none of the job's cameras, is asked once more of
     * another backend (those that gave cameras first) when another tile had cameras, or, in a large country or one that
     * had cameras, when no tile had one; that backend's answer stands (none either: it is so). All tiles of a job share
     * its 8 failed tries and one parse budget (each request gets what the answers kept so far left of it, refused before
     * its parse past that: review OPS-3); their answers are joined into one (each element once) before the parse.
     * -> { json, bytes, endpoint }; throws { code } (the cache stays as it was).
     */
    async function fetchOsm(job, j) {
        const row = S.BY_CC[job.cc];
        const prev = await cache('osm', job.cc, true);
        const pts = prev ? prev.records.map((r) => [r.lat, r.lon]) : [];
        const fail = (code) => Object.assign(new Error('overpass'), { code });
        const budget = cfg.parseBudget || NET.parseBudget();
        const J = OVP.job();
        const queue = OSM.tilesOf(row, j.tiles).map((t) => ({ t }));
        const got = new Map();          // tile -> { json (slim unless the whole country), cost, group, cams, sure }
        const trust = [];               // the backends (OVP.group) that gave the job's cameras
        let bytes = 0, cost = 0, endpoint = null, looked = false;
        const ctx = {
            net, sleep: cfg.sleep, now: cfg.now, list: cfg.mirrors, state: ovpState, closing: () => closing, budget,
            beforeTry: async (n) => { st.job.try = n; await between(!got.size); },
            onTry: (ep, code, ms, b) => log.warn('fetch', { source: 'osm', cc: job.cc, status: 'retry', code, ms, bytes: b, endpoint: ep })
        };
        for (;;) {
            while (queue.length) {
                const q = queue.shift(), t = q.t;
                const box = OSM.tileBox(row, t);
                const expect = !!q.seen || pts.some((p) => OSM.inBox(box, p[0], p[1])) || (t === '' && OSM.large(row));
                const was = got.get(t);
                const r = await OVP.run(ctx, OSM.query(row, { tolls: job.cc === 'RS', tile: t ? box : null }),
                    { job: J, expect, seen: q.seen, prefer: q.seen ? trust : null, left: budget - cost, split: t.length < OSM.TILE_DEPTH });
                if (!r.ok && r.split) {
                    got.delete(t);
                    queue.unshift({ t: t + '0' }, { t: t + '1' }, { t: t + '2' }, { t: t + '3' });
                    j.tiles = Array.from(got.keys()).concat(queue.map((x) => x.t)).sort();     // learnt even if the job fails later: no whole query next time
                    log.info('fetch', { source: 'osm', cc: job.cc, status: 'split', code: r.code, count: j.tiles.length });
                    if (was) cost -= was.cost;
                    continue;
                }
                if (!r.ok) throw fail(r.code);
                cost += r.cost - (was ? was.cost : 0);           // all tiles together (review S-1): never past the budget
                bytes += r.bytes;
                const cams = OSM.hasCameras(r.json);
                if (cams && trust.indexOf(r.group) < 0) trust.push(r.group);
                got.set(t, { json: t ? OSM.slim(r.json) : r.json, cost: r.cost, group: r.group, cams, sure: r.empty || !!q.seen });
                r.json = null;
                endpoint = r.endpoint;
            }
            if (looked) break;
            looked = true;
            // the second look: no camera, from a backend that gave none of the job's cameras (review T1, OPS-2)
            got.forEach((x, t) => {
                if (!x.cams && !x.sure && (trust.length ? trust.indexOf(x.group) < 0 : pts.length > 0 || OSM.large(row))) queue.push({ t, seen: [x.group] });
            });
            if (!queue.length) break;
            log.info('fetch', { source: 'osm', cc: job.cc, status: 'again', count: queue.length });
        }
        const tiles = Array.from(got.keys()).sort();
        if (tiles.length > 1) j.tiles = tiles; else delete j.tiles;
        return { json: OSM.join(tiles.map((t) => got.get(t).json)), bytes, endpoint };
    }

    async function runJob(job) {
        const j = st.jobs[job.key] || (st.jobs[job.key] = { source: job.source, cc: job.cc });
        const t0 = Date.now();
        // the try is on disk before the first request: a crash or a kill in the job still counts (review S-1, O-2)
        j.last_try = cfg.now();
        j.unfinished = (Number.isInteger(j.unfinished) ? j.unfinished : 0) + 1;
        st.job = { key: job.key, since: j.last_try, try: 1 };
        await writeStatus();
        const fetched = today();
        let changed = false;
        try {
            if (job.source === 'osm') {
                const r = await fetchOsm(job, j);
                st.endpoint = ovpState.last;
                const res = OSM.parse(r.json, { cc: job.cc, now: cfg.now(), fetched });
                res.records = res.records.filter((x) => x.country === job.cc);
                const t = await take('osm', job.cc, res, Date.now() - t0, r.bytes, r.endpoint);
                changed = t === 'ok';
                if (job.cc === 'RS' && t === 'ok') {
                    const b = RST.build(res.tolls, fetched);
                    st.warnings = st.warnings.filter((w) => w.source !== 'rs_toll').concat(b.warnings.map((w) => Object.assign({ source: 'rs_toll' }, w)));
                    st.rs_toll = b.perCorridor;
                    await take('rs_toll', 'RS', b, 0, 0, r.endpoint);
                    const jr = st.jobs['rs_toll:RS'];
                    if (jr) jr.last_try = cfg.now();
                }
            } else {
                const ad = ADAPTERS[job.source];
                let bytes = 0, cost = 0, n = 0;
                const budget = cfg.parseBudget || NET.parseBudget();
                const raw = await ad.fetch({
                    urls: urlsOf(job.source), now: cfg.now(), allowLocal: cfg.allowHttpLocal,
                    get: async (u, o) => {
                        st.job.try = ++n;
                        await between(false);
                        if (closing) throw Object.assign(new Error('closing'), { code: 'closing' });
                        const r = await net.request(u, Object.assign({ kind: 'other' }, o || {}));
                        bytes += r.buf.length;
                        if (r.status !== 200) throw Object.assign(new Error('http'), { code: 'http_' + r.status });
                        // all pages of a job together: bytes and what parsing them may take (review S-1)
                        cost += NET.parseCost(r.buf);
                        if (bytes > JOB_MAX_BYTES) throw Object.assign(new Error('too big'), { code: 'too_big' });
                        if (cost > budget) throw Object.assign(new Error('too dense'), { code: 'too_dense' });
                        return r;
                    }
                });
                const res = ad.parse(raw, { now: cfg.now(), fetched, cc: job.cc, lifetimeH: S.SRC[job.source].lifetimeH });
                changed = (await take(job.source, job.cc, res, Date.now() - t0, bytes, NET.host(Object.values(urlsOf(job.source))[0] || ''))) === 'ok';
            }
            j.fails = 0;
            j.again = 0;
            j.unfinished = 0;
        } catch (e) {
            const code = String(e && e.code || 'error').slice(0, 30);
            if (code === 'closing') {
                // stopped: cut short, not failed (it runs again an hour after this try)
                log.info('fetch', { source: job.source, cc: job.cc, status: 'cut', code, ms: Date.now() - t0 });
            } else {
                j.fails = (j.fails || 0) + 1;
                j.again = (Number.isInteger(j.again) ? j.again : 0) + 1;
                j.err = code;
                j.unfinished = 0;
                log.warn('fetch', { source: job.source, cc: job.cc, status: 'error', code, ms: Date.now() - t0 });
            }
        }
        st.job = null;
        return changed;
    }

    /* ---------------- the base and the packs ---------------- */

    function ownRecords(inp) {
        const byCc = {};
        const add = (r) => { (byCc[r.country] || (byCc[r.country] = [])).push(r); };
        const fromItem = (x, id, ref, at) => {
            const r = {
                id, source: 'own', ref, lat: x.lat, lon: x.lon, type: x.type, maxspeed: x.maxspeed || 0, bearing: x.bearing === null || x.bearing === undefined ? null : x.bearing,
                bidir: !!x.bidir, road: null, country: x.cc, edited: at ? new Date(at).toISOString().slice(0, 10) : null, fetched: today(), conf: 1.0
            };
            if (x.note) r.note = x.note;
            if (x.type === 'average_section') {
                const len = G.dist(x.lat, x.lon, x.end_lat, x.end_lon);
                r.bearing = G.norm(G.bearing(x.lat, x.lon, x.end_lat, x.end_lon));
                r.bidir = false;
                r.section = { end_lat: x.end_lat, end_lon: x.end_lon, len_m: Math.round(len), line: [[x.lat, x.lon], [x.end_lat, x.end_lon]], unofficial: !!x.unofficial, corridor: null, ord: null };
            }
            if (x.type === 'zone' || x.type === 'mobile_zone') r.zone_len_m = 1000;
            if (x.unofficial) r.unofficial = true;
            return r;
        };
        inp.manual.items.forEach((x) => add(fromItem(x, 'man:' + x.id, x.id, x.at)));
        inp.marks.marks.forEach((m) => { if (m.state === 'accepted' && m.rec && m.kind !== 'not_here') add(fromItem(m.rec, 'own:' + m.id, m.id, m.decided)); });
        const hides = inp.marks.marks.filter((m) => m.state === 'accepted' && m.kind === 'not_here' && m.hide).map((m) => ({ target: m.hide, mark: m.id, at: m.decided || 0 }));
        return { byCc, hides };
    }

    /** { n, hash } of a country's base on disk (out/db), or null: kept in memory, the records are not (review O-1). */
    async function metaOf(cc) {
        if (meta.has(cc)) return meta.get(cc);
        const old = await FS.readGzJson(F('db', cc + '.json.gz'));
        const m = old && Array.isArray(old.records) ? { n: old.records.length, hash: sha(JSON.stringify(old.records)) } : null;
        meta.set(cc, m);
        return m;
    }

    /** A country's base read from disk (records), or null. */
    async function loadRecs(cc) {
        const old = await FS.readGzJson(F('db', cc + '.json.gz'));
        return old && Array.isArray(old.records) ? old.records : null;
    }

    async function rebuildCountry(cc, inp, own) {
        const eff = inp.eff;
        const recs = [];
        const sig = [];
        for (const id of ['osm', 'rs_toll'].concat(Object.keys(ADAPTERS), FD.ids())) {
            const s = S.SRC[id];
            if (!eff.sources[id] || (s.countries[0] !== '*' && s.countries.indexOf(cc) < 0)) continue;
            if (S.isFile(id) && !fileUse(id, eff)) continue;            // off, gone or too old: its caches stay on disk, unused
            const c = await cache(id, cc, true);
            if (c) { c.records.forEach((r) => recs.push(r)); sig.push(id); }
        }
        (own.byCc[cc] || []).forEach((r) => recs.push(r));
        const before = await metaOf(cc);
        if (!recs.length && !before) return false;
        const seenCc = Object.assign({}, seen[cc] || {});
        const m = M.merge(recs, { today: today(), seen: seenCc, hides: own.hides, twins: true });
        // the country guard counts what stays: a day list's checks (expires) come and go every day (review D-8)
        const n = m.records.filter((r) => typeof r.expires !== 'number').length;
        const prevPub = st.pub[cc] ? st.pub[cc].n : 0;
        const sigStr = sig.join(',');
        const accepted = acceptedNow.has(cc) || inp.settings.accept.some((a) => a.source === 'osm' && a.cc === cc && st.country_held[cc] && a.held === st.country_held[cc].id);
        acceptedNow.delete(cc);
        const sameSources = !st.pub[cc] || st.pub[cc].sig === sigStr;
        if (prevPub >= 20 && n < 0.8 * prevPub && sameSources && !accepted) {
            if (!st.country_held[cc] || st.country_held[cc].count !== n) {
                st.country_held[cc] = { id: 'country-' + cc.toLowerCase() + '-' + cfg.now(), count: n, prev: prevPub, at: cfg.now() };
                log.warn('held', { source: 'all', cc, count: n, prev: prevPub });
            }
            return false;                                   // the base on disk stays as it was
        }
        delete st.country_held[cc];
        seen[cc] = {};
        m.records.forEach((r) => r.src.forEach((s) => { if (seenCc[s.id]) seen[cc][s.id] = seenCc[s.id]; }));
        const json = JSON.stringify(m.records);
        const hash = sha(json);
        const same = !!before && before.hash === hash;
        st.pub[cc] = { n, sig: sigStr, at: cfg.now() };
        if (!same) {
            const text = '{"v":1,"cc":' + JSON.stringify(cc) + ',"built":' + JSON.stringify(new Date(cfg.now()).toISOString()) + ',"records":' + json + '}';
            await FS.writeAtomic(F('db', cc + '.json.gz'), await gzip(Buffer.from(text), { level: 6 }), D.tmp);
        }
        meta.set(cc, { n, hash });
        return !same;
    }

    function freshness(cc) {
        let t = 0;
        Object.keys(st.jobs).forEach((k) => { const j = st.jobs[k]; if (j.cc === cc && j.last_ok > t && !S.isFile(j.source)) t = j.last_ok; });
        return t || null;
    }

    /* ---------------- the owner's camera files (in/paid/<dir>/: files.js) ---------------- */

    /**
     * A file source's records are used: on, its folder has files, its last good set at most maxDays old, and the builder
     * did not die on its set (crashed: its caches may be half the new set's, and they killed it).
     */
    function fileUse(id, eff) {
        const f = st.files[id];
        const s = S.SRC[id];
        return !!(eff.sources[id] && f && f.done && f.sig && f.sig !== 'none' && f.err !== 'crashed' && f.file_at && cfg.now() - f.file_at <= (s.maxDays || 365) * DAY);
    }

    /** The count of the country rule's labels as the jobs know it (a run again when it changed by a tenth). */
    function labelSum() {
        let n = 0;
        Object.keys(st.jobs).forEach((k) => { const j = st.jobs[k]; if (!S.isFile(j.source) && j.source !== 'rs_toll') n += j.count || 0; });
        return n;
    }

    /**
     * One run of a file source: parse its files, take its records per country. -> the countries whose cache changed.
     * `running` is on disk before the parse and cleared after the step's rebuild (filesStep): a builder killed in between
     * (memory: docker's OOM kill) finds it at its start and skips that set (crashed) instead of dying on it again.
     */
    async function fileRun(id, list, f, changed, eff) {
        const t0 = Date.now();
        // a set taken under another country rule: this run may be taken without the guards (once: f.rule after it)
        const newRule = !!f.done && f.rule !== FD.RULE;
        ranHere.add(id);
        f.tried = list.sig;
        f.run_at = cfg.now();
        f.labels = labelSum();
        f.running = list.sig;
        await writeStatus();
        let r;
        try {
            r = await FD.run(id, list, { L: await FD.labels(F('src')), now: cfg.now(), others: FD.othersOf(id, st.jobs, (o) => fileUse(o, eff)), budget: cfg.fileBudget || undefined });
        } catch (e) {
            r = { err: String(e && e.code || 'error').slice(0, 30), stats: null };
        }
        f.err = r.err || null;
        if (r.stats) f.stats = r.stats;
        if (r.err) {
            log.warn('files', { source: id, status: 'error', code: f.err, n: list.files.length, bytes: list.bytes, ms: Date.now() - t0 });
            return;
        }
        // every country with rows now or a cache before: one whose rows are all gone gets 0 (the shrink guard decides);
        // the records of one country at a time (heap); the same records as last time: nothing to take (the daily run)
        const ccs = new Set(r.ccs);
        for (const c of S.COUNTRIES) if (!ccs.has(c.cc) && await cache(id, c.cc)) ccs.add(c.cc);
        // a new rule takes without the guards only the very set the old rule took (a new one, maybe a cut copy, or one
        // the source was off for at the update: the guards; so is one that changed while it was read: a copy that came
        // between the listing and the read), and only with about the cameras the caches hold: a rule moves rows between
        // countries and drops few, so far fewer rows are a cut set, not the rule. The caches count each camera once
        // (the old rule's holds left a row in two countries' caches). A held country goes without its guards only when
        // most of the cameras of its cache are still in the set, in whatever country (the rule moved them); a hold over
        // rows the files lost (a cut file of one country) stays
        let force = false, guarded = null;
        const keepHeld = new Set();
        if (newRule) {
            if (list.sig !== f.done || r.changed || (await FD.listing(D.in, id)).sig !== list.sig) guarded = 'new_set';
            else {
                const ids = new Set();
                const heldIds = new Map();
                for (const c of S.COUNTRIES) {
                    const x = await cache(id, c.cc, true);
                    if (!x) continue;
                    x.records.forEach((q) => ids.add(q && q.id));
                    const j = st.jobs[id + ':' + c.cc];
                    if (j && j.held && x.records.length) heldIds.set(c.cc, x.records.map((q) => q && q.id));
                }
                if (r.stats.rows < RULE_KEEP * ids.size) guarded = 'short';
                else if (heldIds.size) {
                    ids.clear();
                    r.ccs.forEach((cc) => r.records(cc).forEach((q) => ids.add(q.id)));
                    heldIds.forEach((list2, cc) => { if (list2.filter((x) => ids.has(x)).length < RULE_KEEP * list2.length) keepHeld.add(cc); });
                }
            }
            force = !guarded;
        }
        const hashes = f.hashes && typeof f.hashes === 'object' ? f.hashes : {};
        f.hashes = {};
        const moved = new Map();        // a new rule: country -> how many rows it moved (the page names the most first)
        let dropped = 0;
        try {
            for (const cc of Array.from(ccs).sort()) {
                const recs = r.records(cc);
                const h = sha(JSON.stringify(recs)).slice(0, 16);
                const j = st.jobs[id + ':' + cc];
                const fc = force && !keepHeld.has(cc);
                if (hashes[cc] === h && j && (j.held ? !fc && j.held.hash === h : await cache(id, cc))) { f.hashes[cc] = h; continue; }
                if (fc && j && j.held) dropped++;
                const before = j ? j.count || 0 : 0;
                const t = await take(id, cc, { records: recs, errors: 0, dropped: 0, feedDate: r.feedDate }, 0, 0, null, fc);
                if (t === 'ok') { changed.add(cc); st.jobs[id + ':' + cc].last_ok = list.newest; if (fc) moved.set(cc, Math.abs(recs.length - before)); }
                if (t === 'held') st.jobs[id + ':' + cc].held.hash = h;
                if (t !== 'error') f.hashes[cc] = h;
            }
        } catch (e) {
            // a cache that could not be written (the disk full, out/src not writable): the countries taken so far stay,
            // the rest keep their caches and hashes; the set failed (read again a day on, with new files or once after
            // a restart: never every pass), a new rule still waits and takes the countries it took here once more
            f.hashes = Object.assign({}, hashes, f.hashes);
            moved.forEach((n, cc) => { delete f.hashes[cc]; });
            f.err = 'write';
            log.warn('files', { source: id, status: 'error', code: 'write', why: String(e && e.code || 'error').slice(0, 30), n: list.files.length, bytes: list.bytes, ms: Date.now() - t0 });
            return;
        }
        f.done = list.sig;
        f.file_at = list.newest;
        if (newRule) {
            // the countries the rule moved: no country guard in the rebuild of this step (the country holds live in
            // memory: a rule comes with a start, whose first pass judges every other country again)
            moved.forEach((n, cc) => acceptedNow.add(cc));
            const order = Array.from(moved.keys()).sort((a, b) => (moved.get(b) - moved.get(a)) || (a < b ? -1 : 1));
            // the holds that stay (the files lost most of that country's cameras): the page names them
            const kept = Array.from(keepHeld).filter((cc) => st.jobs[id + ':' + cc] && st.jobs[id + ':' + cc].held).sort();
            st.country_rule = { v: FD.RULE, at: cfg.now(), moved: order, dropped, guarded, kept };
            log.info('country_rule', Object.assign({ source: id, version: FD.RULE, n: moved.size, removed: dropped }, guarded ? { reason: guarded } : {}, kept.length ? { kept: kept.length } : {}));
        }
        f.rule = FD.RULE;
        log.info('files', { source: id, status: 'ok', n: list.files.length, bytes: list.bytes, rows: r.stats.rows, ms: Date.now() - t0 });
    }

    /**
     * A listing of a file source's folder seen (filePass, look): a new one starts its watch (seen, seen_at), the same one
     * again keeps it; listed is its number of files (the page: «файлы найдены» before they are read). -> it is a set
     * now: the same listing at least SETTLE_MS, no other between.
     */
    function watch(f, list) {
        f.listed = list.files.length;
        if (list.sig !== f.seen) { f.seen = list.sig; f.seen_at = cfg.now(); return false; }
        return cfg.now() - (isNum(f.seen_at) ? f.seen_at : 0) >= SETTLE_MS;
    }

    /**
     * While a pass waits for an answer (the timer, every LOOK_MS): each folder listed, nothing parsed, nothing built, so
     * a set copied during a long request is a set at the next step of the pass. Never during the step itself.
     */
    function look() {
        if (!ready || closing || stepping || looking || !st.on) return looking || Promise.resolve();
        looking = (async () => {
            let moved = false;
            for (const id of FD.ids()) {
                const list = await FD.listing(D.in, id);
                if (list.err || stepping) continue;
                const f = st.files[id] || (st.files[id] = {});
                const before = f.seen + ':' + f.listed;
                watch(f, list);
                if (f.seen + ':' + f.listed !== before) moved = true;
            }
            if (moved && !closing) await writeStatus();
        })().catch(() => {}).then(() => { looking = null; });
        return looking;
    }

    /**
     * The file sources' step: filePass, the rebuild of what it changed (everything when all, or when a source came into
     * use or went out of it; also: more countries to rebuild), then `running` off the disk. At the start of a pass
     * (start: a set read again, a day on or when the labels moved) and during a long one, for a new set only: after each
     * job, before each Overpass try while the job holds no answer (passBody, between). -> st.files changed (status.json
     * to write)
     */
    async function filesStep(inp, all, also, start) {
        const before = JSON.stringify(st.files);
        if (looking) await looking;
        stepping = true;
        try {
            const fp = await filePass(inp, !!start);
            if (all || fp.full) await rebuild(inp);
            else {
                const ccs = new Set(also || []);
                fp.changed.forEach((cc) => ccs.add(cc));
                if (ccs.size) await rebuild(inp, Array.from(ccs).sort());
            }
        } finally {
            stepping = false;
            // the file runs of this step and the rebuild with them are over (or threw: no crash): running off the disk
            let ran = false;
            FD.ids().forEach((id) => { const f = st.files[id]; if (f && f.running) { delete f.running; ran = true; } });
            if (ran) await writeStatus();
        }
        return JSON.stringify(st.files) !== before;
    }

    /**
     * The file sources: list each folder; parse a set whose listing has settled (watch) and is new, or at the start of a
     * pass (start) a day old or the labels changed by a tenth (once a pass, as before). -> { changed: Set of countries,
     * full: in use changed }
     */
    async function filePass(inp, start) {
        const out = { changed: new Set(), full: false };
        for (const id of FD.ids()) {
            const s = S.SRC[id];
            const f = st.files[id] || (st.files[id] = {});
            const list = await FD.listing(D.in, id);
            const errBefore = f.dir_err || null;
            f.dir_err = list.err;
            // the builder died during the last run of this very set (a pass sets running and clears it when done)
            if (f.running) {
                if (f.running === list.sig) {
                    f.err = 'crashed';
                    crashedHere.add(id);
                    log.warn('files', { source: id, status: 'error', code: 'crashed', n: list.files.length, bytes: list.bytes });
                }
                delete f.running;
            }
            // a folder or file the builder may not read, or a link: the last listing stays (f.seen, f.sig, f.files; never
            // an empty set: review 18.12.2026), nothing is parsed, nothing dropped. Else a listing that has not settled
            // yet (new, or the same for under SETTLE_MS): a later step first
            if (list.err) {
                if (list.err !== errBefore) log.warn('files', { source: id, status: 'error', code: list.err, n: list.files.length });
            } else if (watch(f, list)) {
                f.sig = list.sig;
                f.files = list.files.length;
                f.skipped = list.skipped;
                const ls = labelSum();
                // a set it died on: not again in this process, only when its files change or the builder is started
                // again (docker compose restart cams: one more try; the kill's own restart finds running and skips it).
                // A new country rule: at the next pass, unless that set's last run failed (too big, unreadable: then a
                // day on or new files, never every pass: also when a cache could not be written). The server's
                // borders.json unread or a cache not written: once after a restart (an update mends the file, the owner
                // frees the disk)
                const again = f.err === 'crashed' ? !crashedHere.has(id) : (cfg.now() - (f.run_at || 0) >= DAY || Math.abs(ls - (f.labels || 0)) > Math.max(100, 0.1 * (f.labels || 0)) ||
                    (!!f.done && f.rule !== FD.RULE && !f.err) || ((f.err === 'borders' || f.err === 'write') && !ranHere.has(id)));
                const due = list.sig !== 'none' && inp.eff.sources[id] && (list.sig !== f.tried || (start && again));
                if (due) await fileRun(id, list, f, out.changed, inp.eff);
            }
            const use = fileUse(id, inp.eff);
            if (use !== !!f.used) { f.used = use; out.full = true; }
            const age = f.file_at ? cfg.now() - f.file_at : 0;
            f.state = !inp.eff.sources[id] ? 'off' : f.dir_err ? 'error' : !f.sig ? 'wait' : f.sig === 'none' ? 'none' : !f.done ? (f.err ? 'error' : 'wait') :
                age > (s.maxDays || 365) * DAY ? 'expired' : f.err ? 'error' : age > (s.warnDays || 30) * DAY ? 'old' : 'ok';
        }
        return out;
    }

    /**
     * The packs and the page's views from the bases on disk, one country's records in memory at a time (review O-1):
     * each country gives its pack rows, its sources, its next expiry, its summary, its cells and the marks near it.
     */
    async function publish(inp) {
        const eff = inp.eff;
        const nowMs = cfg.now();
        const rowsBy = {}, srcBy = {};
        let nextExp = null;
        // the views
        const countries = {};
        const hidden = [];
        const cells = {};
        const pending = inp.marks.marks.filter((m) => m.state === 'pending').slice(0, MARKS_VIEW_MAX)
            .map((m) => ({ m, cands: S.candidates(m.lat, m.lon), keyAt: Infinity, keyHit: null, best: 300, near: null }));
        // per source: its records in the bases, those merged with another source's, the cameras it alone brings
        const bySrc = {};
        for (const c of S.COUNTRIES) {
            const recs = await loadRecs(c.cc);
            if (!recs) continue;
            const x = { total: 0, types: {}, sources: {}, hidden: 0, fresh: freshness(c.cc), packed: 0 };
            const ids = new Set();
            recs.forEach((r) => {
                if (typeof r.expires === 'number' && r.expires > nowMs && (nextExp === null || r.expires < nextExp)) nextExp = r.expires;
                // a check of the day that stays out of the pack leaves its source out of the attribution too (the car reads
                // a pack that names it_bz as one with South Tyrol's posts in it)
                if (!PUB.dayCheck(r) || PUB.keep(r, eff.countries[c.cc], nowMs, eff.sources)) r.src.forEach((s) => ids.add(s.source));
                x.total++;
                x.types[r.type] = (x.types[r.type] || 0) + 1;
                new Set(r.src.filter((s) => !s.folded).map((s) => s.source)).forEach((s) => { x.sources[s] = (x.sources[s] || 0) + 1; });
                const all = new Set(r.src.map((s) => s.source));
                r.src.forEach((s) => {
                    const b = bySrc[s.source] || (bySrc[s.source] = { total: 0, merged: 0, added: 0, toll: 0 });
                    b.total++;
                    if (all.size > 1) b.merged++;
                    if (s.toll) b.toll++;
                });
                if (all.size === 1) bySrc[r.src[0].source].added++;
                if (r.hidden) {
                    x.hidden++;
                    if (hidden.length < 500) hidden.push({ id: r.id, cc: c.cc, type: r.type, maxspeed: r.maxspeed, lat: r.lat, lon: r.lon, mark: r.hidden.mark });
                }
                // where each country's cameras are (0.05 degree cells): the receiver's page guesses the country of a place near a border by it
                const k = Math.floor(r.lat / 0.05) + ':' + Math.floor(r.lon / 0.05);
                cells[k] = cells[k] && cells[k] !== c.cc ? '*' : c.cc;
            });
            countries[c.cc] = x;
            if (recs.length) {
                rowsBy[c.cc] = PUB.rows(recs, eff.countries[c.cc], nowMs, eff.sources);
                srcBy[c.cc] = ids;
            }
            // the pending marks: the camera the car named (its key) in the first country of the mark that has it, else the nearest
            const here = pending.filter((p) => p.cands.indexOf(c.cc) >= 0);
            if (here.length) {
                let byKey = null;
                here.forEach((p) => {
                    const ci = p.cands.indexOf(c.cc);
                    if (p.m.k !== undefined && ci < p.keyAt) {
                        if (!byKey) byKey = new Map(recs.map((r) => [P.key31(r.id), r]));
                        const r = byKey.get(p.m.k);
                        if (r && G.dist(p.m.lat, p.m.lon, r.lat, r.lon) <= 1000) { p.keyAt = ci; p.keyHit = r; }
                    }
                    recs.forEach((r) => {
                        if (Math.abs(r.lat - p.m.lat) > 0.01) return;
                        const d = G.dist(p.m.lat, p.m.lon, r.lat, r.lon);
                        if (d < p.best) { p.best = d; p.near = r; }
                    });
                });
            }
        }
        st.next_expiry = nextExp;
        const sets = PUB.sets(eff, (cc) => !!rowsBy[cc] || !!srcBy[cc]);
        let changed = false;
        const built = new Date(nowMs).toISOString();
        const keep = {};
        const over = {};        // the sets built over the car's cap: not published, the old pack (if any) stays
        const dups = {};
        for (const set of Object.keys(sets).sort()) {
            const all = [];
            const srcIds = new Set();
            sets[set].forEach((cc) => {
                (rowsBy[cc] || []).forEach((r) => all.push(r));
                (srcBy[cc] || new Set()).forEach((x) => srcIds.add(x));
            });
            // no camera twice in a pack (15 m; 30 m across a border), then the self-check counts what is left (0)
            const dd = PUB.dedupe(all);
            const rows = dd.rows;
            dups[set] = { removed: dd.removed, xborder: dd.xborder, left: PUB.nearPairs(rows) };
            if (dups[set].left) log.warn('pack_check', { set, n: dups[set].left, removed: dd.removed });
            const cur = current.sets[set];
            const trial = PUB.pack(set, rows, eff, srcIds, 0, '');
            if (cur && cur.content === trial.content) { keep[set] = cur; continue; }
            const serial = current.serial + 1;
            const p = PUB.pack(set, rows, eff, srcIds, serial, built);
            const gz = await gzip(Buffer.from(JSON.stringify(p.obj)), { level: 9 });
            if (gz.length > PUB.MAX_PACK) {
                log.warn('publish', { set, status: 'too_big', bytes: gz.length, count: rows.length });
                over[set] = { bytes: gz.length, count: rows.length };
                if (cur) keep[set] = cur;
                continue;
            }
            const file = set + '-' + serial + '.json.gz';
            await FS.writeAtomic(F('packs', file), gz, D.tmp);
            current.serial = serial;
            keep[set] = { serial, sha256: sha(gz), file, bytes: gz.length, count: rows.length, built, etag: PUB.etag(serial, gz), content: p.content };
            log.info('publish', { set, serial, count: rows.length, bytes: gz.length, removed: dd.removed, n: dups[set].left });
            changed = true;
        }
        if (Object.keys(current.sets).some((x) => !keep[x])) changed = true;
        current.sets = keep;
        // /cams: a refused set says so (the car keeps the old europe pack, without the new cameras); «near the cap» is of
        // the europe pack this pass published or kept unchanged, never of an old one kept because the new one is too big
        st.pack_over = Object.keys(over).length ? over : null;
        const eu = over.europe ? null : keep.europe;
        st.big = eu && (eu.bytes > PUB.BIG_PACK || eu.count > PUB.BIG_ROWS) ? { bytes: eu.bytes, count: eu.count } : null;
        if (changed) {
            await writeView('current', S.OUT_MAX.current, current, F('packs', 'current.json'));
            // the 5 newest files of each set stay; the others (and the sets that are gone) go
            const files = await FS.listFiles(F('packs'));
            const bySet = {};
            files.forEach((f) => { const m = /^([a-z]+)-(\d+)\.json\.gz$/.exec(f); if (m) (bySet[m[1]] || (bySet[m[1]] = [])).push(Number(m[2])); });
            for (const set of Object.keys(bySet)) {
                const list = bySet[set].sort((a, b) => b - a);
                const drop = keep[set] ? list.slice(KEEP_PACKS) : list;
                for (const x of drop) await FS.remove(F('packs', set + '-' + x + '.json.gz'));
            }
        }
        // the views of the page (summary, the pending marks, the country cells)
        const sources = {};
        Object.keys(st.jobs).forEach((k) => {
            const j = st.jobs[k];
            const x = sources[j.source] || (sources[j.source] = { last_ok: 0, count: 0, fails: 0 });
            if (j.last_ok > x.last_ok) x.last_ok = j.last_ok;
            x.count += j.count || 0;
            x.fails = Math.max(x.fails, j.fails || 0);
        });
        // a file source's «Последний приход» is its file's date; «Записей» what is in use
        FD.ids().forEach((id) => {
            const f = st.files[id];
            if (!sources[id] && !(f && f.file_at)) return;
            const x = sources[id] || (sources[id] = { last_ok: 0, count: 0, fails: 0 });
            x.last_ok = f && f.file_at ? f.file_at : 0;
            if (!fileUse(id, eff)) x.count = 0;
        });
        await writeView('summary', S.OUT_MAX.summary, { v: 1, at: cfg.now(), countries, sources, merge: bySrc, dups, hidden, rs_toll: st.rs_toll || null });
        const view = {};
        pending.forEach((p) => {
            const near = p.keyHit || p.near;
            const cc = near ? near.country : S.guessCountry(p.m.lat, p.m.lon);
            view[p.m.id] = { cc, near: near ? { id: near.id, type: near.type, d: Math.round(G.dist(p.m.lat, p.m.lon, near.lat, near.lon)), lim: near.maxspeed, hidden: !!near.hidden } : null };
        });
        await writeView('marks_view', S.OUT_MAX.marks_view, { v: 1, at: cfg.now(), marks: view });
        await writeView('cc_grid', S.OUT_MAX.cc_grid, { v: 1, cell: 0.05, cells });
        return changed;
    }

    async function rebuild(inp, only) {
        const own = ownRecords(inp);
        const list = only || S.COUNTRIES.map((c) => c.cc);
        for (const cc of list) await rebuildCountry(cc, inp, own);
        await publish(inp);
        await FS.writeGzJson(F('seen.json.gz'), { v: 1, cc: seen }, D.tmp);
    }

    /* ---------------- the pass ---------------- */

    async function promoteAccepted(inp) {
        let n = 0;
        for (const a of inp.settings.accept) {
            if (a.cc === '*') continue;
            const j = st.jobs[a.source + ':' + a.cc];
            if (!j || !j.held || j.held.id !== a.held) continue;
            const h = await FS.readGzJson(F('held', a.source, a.cc + '.json.gz'));
            if (!h || h.id !== a.held || !Array.isArray(h.records)) continue;
            const c = { v: 1, source: a.source, cc: a.cc, at: h.at, fetched: new Date(h.at).toISOString().slice(0, 10), count: h.records.length, records: h.records };
            await FS.mkdirs(F('src', a.source));
            await FS.writeGzJson(F('src', a.source, a.cc + '.json.gz'), c, D.tmp);
            caches.set(a.source + '/' + a.cc, { count: c.count, at: c.at });
            await FS.remove(F('held', a.source, a.cc + '.json.gz'));
            j.held = null;
            j.count = c.count;
            j.last_ok = Math.max(j.last_ok || 0, h.at);
            acceptedNow.add(a.cc);
            log.info('fetch', { source: a.source, cc: a.cc, status: 'accepted', count: c.count });
            n++;
        }
        return n;
    }

    async function passBody() {
        if (!st.on) {
            if (cfg.now() - lastStatusWrite >= PULSE_MS && await ensureDirs()) await writeStatus();
            return;
        }
        const t0 = Date.now();
        if (!await ensureDirs()) return;
        if (!ready) { await loadState(); ready = true; }
        inp = await readIn();
        let sig = await inSignature();
        let dirty = sig !== inSig;
        inSig = sig;
        if (await promoteAccepted(inp)) dirty = true;
        if (st.next_expiry && cfg.now() >= st.next_expiry) dirty = true;
        const filesMoved = await filesStep(inp, dirty || !st.pass_at, null, true);
        const force = new Set();
        if (st.applied.refresh_n === null) st.applied.refresh_n = inp.settings.refresh_n;
        if (inp.settings.refresh_n > st.applied.refresh_n) {
            st.applied.refresh_n = inp.settings.refresh_n;
            jobsOf(inp.eff).forEach((j) => { if (S.BY_CC[j.cc].tier <= 2) force.add(j.key); });
        }
        const due = jobsOf(inp.eff).filter((j) => force.has(j.key) || dueAt(j, st.jobs[j.key], first) <= cfg.now());
        first = false;
        due.sort((a, b) => (S.BY_CC[a.cc].tier - S.BY_CC[b.cc].tier) || (a.key < b.key ? -1 : 1));
        const todo = due.slice(), ran = new Set();
        while (todo.length && !closing) {
            // Serbia's night window may open while a long pass runs: its job goes next (review O-3)
            let job = null;
            if (S.BY_CC[todo[0].cc].tier !== 1) {
                job = jobsOf(inp.eff).find((x) => S.BY_CC[x.cc].tier === 1 && !ran.has(x.key) && dueAt(x, st.jobs[x.key], false) <= cfg.now()) || null;
                if (job) { const i = todo.findIndex((x) => x.key === job.key); if (i >= 0) todo.splice(i, 1); else due.push(job); }
            }
            if (!job) job = todo.shift();
            ran.add(job.key);
            const changed = await runJob(job);
            await writeStatus();
            if (closing) break;
            // the owner's changes, the job's country, and the file sources' step between the jobs (a set copied during
            // a pass of hours is read now, not after it: tail F1 of 18.12.2026)
            sig = await inSignature();
            const moved = sig !== inSig;
            if (moved) { inSig = sig; inp = await readIn(); }
            if (await filesStep(inp, moved, changed ? [job.cc] : null, false)) await writeStatus();
        }
        st.pass_at = cfg.now();
        if (due.length || dirty || filesMoved || cfg.now() - lastStatusWrite >= PULSE_MS) await writeStatus();
        if (due.length) log.info('pass', { ms: Date.now() - t0, jobs: due.length });
    }

    /** One pass (never rejects). Passes never overlap: a second call waits for the first. */
    function pass() {
        if (busy) return busy;
        busy = passBody().catch((e) => { log.error('cams_pass', { code: String(e && e.code || 'error').slice(0, 30), msg: String(e && e.message || e).slice(0, 100) }); })
            .then(() => { busy = null; });
        return busy;
    }

    if (!cfg.noTimer) {
        const tick = () => { if (!closing) pass().then(() => { if (!closing) timer = setTimeout(tick, PASS_MS); }); };
        timer = setTimeout(tick, 1000);
        // the pulse while a job waits for an answer (a request may take 330 s, a job of 8 tries about 50 min), and the
        // folders of the file sources listed (look: a set copied now is read at the pass's next step)
        pulseTimer = setInterval(() => { if (busy && !closing && ready) { pulse().catch(() => {}); look(); } }, LOOK_MS);
        if (pulseTimer.unref) pulseTimer.unref();
    }

    /** Stops: the request on the wire is cut (docker gives 15 s), the pass ends after its job, status.json written. */
    async function close() {
        closing = true;
        if (timer) clearTimeout(timer);
        if (pulseTimer) clearInterval(pulseTimer);
        net.abort();
        if (busy) await busy;
        if (looking) await looking;
        await statusChain;
    }

    return { pass, close, state: st, cfg, net, current: () => current, meta, pulse, look, VERSION };
}

module.exports = { start, VERSION, config, REFUSED };

if (require.main === module) {
    const log = Log.make();
    process.on('uncaughtException', (e) => log.error('uncaught', { msg: String(e && (e.code || e.message) || e) }));
    process.on('unhandledRejection', (e) => log.error('unhandled', { msg: String(e && (e.code || e.message) || e) }));
    start({}).then((c) => {
        const stop = () => { c.close().then(() => process.exit(0)); };
        process.on('SIGTERM', stop);
        process.on('SIGINT', stop);
    }, (e) => {
        // a wrong setting: say so and sleep (restart: unless-stopped would otherwise loop)
        log.error('cams_start', { code: e && e.code === 'config' ? 'config' : 'error', msg: String(e && e.message || e).slice(0, 120) });
        setInterval(() => {}, 3600000);
        process.on('SIGTERM', () => process.exit(0));
    });
}
