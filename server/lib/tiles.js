'use strict';
/**
 * tiles.js - the map under the owner's tracks (lib/ui_web.js: GET /ui/tiles/<z>/<x>/<y>.png, behind his login), through
 * the receiver: his browser never asks a tile server, so the places of his trips never leave with his address. The
 * receiver asks one in his place and keeps what it got.
 *
 *  - The provider: OpenStreetMap's standard tiles, https://tile.openstreetmap.org/{z}/{x}/{y}.png (RECV_TILES_URL for
 *    another), under the OSM Foundation's tile usage policy (operations.osmfoundation.org/policies/tiles/): a User-Agent
 *    that names the app with a contact (catrec-tiles/<version> (+RECV_TILES_CONTACT, else the site's address)), the
 *    site's own Referer, the provider's cache headers honoured (7 days when it gives none), an expired tile asked again
 *    with If-None-Match / If-Modified-Since, nothing fetched ahead (only what the page shows), two requests at a time.
 *    A 403, 418 or 429 stops all asking for an hour; the cache still answers. The page shows «© участники OpenStreetMap»
 *    linking to openstreetmap.org/copyright.
 *  - The cache: data/tiles/<z>/<x>/<y>.png and its .json ({ exp, etag, lm }), written atomically; at most maxBytes
 *    (RECV_TILES_MAX_MB, 200): past it the least recently used go until 80 % is left. A hit touches its file.
 *  - The log: counts only, once in 10 minutes when there was traffic; never a tile's z, x or y (they encode places).
 *
 * Memory: a tile is at most 1 MiB in flight, two at a time, a queue of 64; the cache's index is only its total size.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const http = require('http');
const https = require('https');
const Files = require('./files');
const Log = require('./log');

const LOG_FIELDS = ['hits', 'misses', 'renewed', 'fails', 'files', 'mb', 'until_min'];
const REFUSED = Log.allow(LOG_FIELDS);
const OSM_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const MAX_Z = 19;
const TIMEOUT_MS = 10000;
const BODY_MAX = 1024 * 1024;
const TTL_DEFAULT = 7 * 86400000;           // the policy's minimum when the provider gives no cache header
const TTL_MIN = 3600000;                    // a provider's max-age=0 still never makes us ask more than hourly
const TTL_MAX = 30 * 86400000;
const BLOCK_MS = 3600000;
const ACTIVE_MAX = 2;
const QUEUE_MAX = 64;
const SUMMARY_MS = 600000;
const DIGITS = /^\d{1,7}$/;

/** z, x, y of a tile that exists (OSM's grid, z 0..19). */
function valid(z, x, y) {
    return Number.isInteger(z) && z >= 0 && z <= MAX_Z && Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < 2 ** z && y < 2 ** z;
}

/** The provider's freshness: Cache-Control max-age, else Expires, else 7 days; clamped to 1 h .. 30 days. -> ms */
function ttlOf(headers, now) {
    let ms = null;
    const cc = String(headers['cache-control'] || '');
    const m = /(?:^|,)\s*max-age=(\d+)/i.exec(cc);
    if (m) ms = Number(m[1]) * 1000;
    else if (headers.expires) {
        const t = Date.parse(String(headers.expires));
        if (isFinite(t)) ms = t - now;
    }
    if (ms === null || !isFinite(ms)) ms = TTL_DEFAULT;
    return Math.max(TTL_MIN, Math.min(TTL_MAX, ms));
}

/** One GET: -> { status, headers, body (Buffer, null past BODY_MAX) }; rejects on a socket error or the time-out. */
function fetchOnce(url, headers) {
    return new Promise((resolve, reject) => {
        const lib = url.indexOf('https:') === 0 ? https : http;
        const req = lib.get(url, { headers, timeout: TIMEOUT_MS }, (res) => {
            const parts = [];
            let n = 0, over = false;
            res.on('data', (c) => {
                n += c.length;
                if (n > BODY_MAX) { over = true; res.destroy(); return; }
                parts.push(c);
            });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: over ? null : Buffer.concat(parts) }));
            res.on('error', reject);
            res.on('close', () => { if (over) resolve({ status: res.statusCode, headers: res.headers, body: null }); });
        });
        req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'timeout' })));
        req.on('error', reject);
    });
}

class Tiles {
    /**
     * o: { dir (data/tiles), url (a template with {z} {x} {y}), ua, referer, maxBytes, log, now }. start() before get().
     */
    constructor(o) {
        this.dir = o.dir;
        this.tmp = path.join(o.dir, 'tmp');
        this.url = o.url || OSM_URL;
        this.ua = o.ua;
        this.referer = o.referer || null;
        this.maxBytes = o.maxBytes;
        this.log = o.log;
        this.now = o.now || Date.now;
        this.used = 0;
        this.files = 0;
        this.ready = false;
        this.blockedUntil = 0;
        this.inflight = new Map();
        this.active = 0;
        this.queue = [];
        this.pruning = null;
        this.count = { hits: 0, misses: 0, renewed: 0, fails: 0 };
        this.timer = null;
        if (REFUSED.length) this.log.warn('tiles_log', { msg: 'refused log fields: ' + REFUSED.join(',') });
    }

    async start() {
        await Files.mkdirs(this.dir);
        await Files.clearTmp(this.tmp);
        await this.scan();
        this.ready = true;
        this.timer = setInterval(() => this.summary(), SUMMARY_MS);
        if (this.timer.unref) this.timer.unref();
    }

    close() {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        this.summary();
    }

    /** The counts since the last line, when there were any (never a tile's place). */
    summary() {
        const c = this.count;
        if (!(c.hits || c.misses || c.renewed || c.fails)) return;
        this.log.info('tiles', Object.assign({}, c, { files: this.files, mb: Math.round(this.used / 1048576 * 10) / 10 }));
        this.count = { hits: 0, misses: 0, renewed: 0, fails: 0 };
    }

    file(z, x, y) { return path.join(this.dir, String(z), String(x), String(y) + '.png'); }

    /** Every cached tile: [{ file, bytes (with its .json), mtime }] (only the z/x/y.png the cache wrote). */
    async list() {
        const out = [];
        const dirs = async (p) => { try { return (await fsp.readdir(p, { withFileTypes: true })).filter((d) => d.isDirectory() && DIGITS.test(d.name)).map((d) => d.name); } catch (e) { return []; } };
        for (const z of await dirs(this.dir)) {
            for (const x of await dirs(path.join(this.dir, z))) {
                let names = [];
                try { names = await fsp.readdir(path.join(this.dir, z, x)); } catch (e) { names = []; }
                for (const n of names) {
                    if (!/^\d{1,7}\.png$/.test(n)) continue;
                    const f = path.join(this.dir, z, x, n);
                    try {
                        const st = await fsp.lstat(f);
                        if (!st.isFile()) continue;
                        let meta = 0;
                        try { meta = (await fsp.lstat(f.replace(/\.png$/, '.json'))).size; } catch (e) { meta = 0; }
                        out.push({ file: f, bytes: st.size + meta, mtime: st.mtimeMs });
                    } catch (e) { /* gone */ }
                }
            }
        }
        return out;
    }

    async scan() {
        const all = await this.list();
        this.files = all.length;
        this.used = all.reduce((a, t) => a + t.bytes, 0);
        if (this.used > this.maxBytes) await this.prune();
    }

    /** Past maxBytes: the least recently used go until 80 % is left. */
    prune() {
        if (this.pruning) return this.pruning;
        this.pruning = (async () => {
            const all = (await this.list()).sort((a, b) => a.mtime - b.mtime);
            let used = all.reduce((a, t) => a + t.bytes, 0);
            let files = all.length;
            for (const t of all) {
                if (used <= this.maxBytes * 0.8) break;
                await fsp.unlink(t.file).catch(() => {});
                await fsp.unlink(t.file.replace(/\.png$/, '.json')).catch(() => {});
                used -= t.bytes;
                files--;
            }
            this.used = used;
            this.files = files;
        })().finally(() => { this.pruning = null; });
        return this.pruning;
    }

    /** At most ACTIVE_MAX requests to the provider at a time; the queue past QUEUE_MAX is refused. */
    queued(fn) {
        if (this.active >= ACTIVE_MAX && this.queue.length >= QUEUE_MAX) return Promise.resolve({ ok: false, status: 503 });
        return new Promise((resolve) => {
            const run = () => {
                this.active++;
                Promise.resolve().then(fn).then(resolve, () => resolve({ ok: false, status: 502 })).finally(() => {
                    this.active--;
                    const next = this.queue.shift();
                    if (next) next();
                });
            };
            if (this.active < ACTIVE_MAX) run(); else this.queue.push(run);
        });
    }

    async readMeta(f) {
        try {
            const st = await fsp.lstat(f);
            if (!st.isFile()) return null;
            const m = JSON.parse(await fsp.readFile(f.replace(/\.png$/, '.json'), 'utf8'));
            return m && typeof m === 'object' && typeof m.exp === 'number' ? m : { exp: 0 };
        } catch (e) { return null; }
    }

    /**
     * A tile: -> { status: 200, file } (fresh, or stale when the provider is not reachable), or { status: 404 } (no such
     * tile), 503 (not ready, blocked or busy, nothing cached), 502 (the provider failed, nothing cached).
     */
    async get(z, x, y) {
        if (!valid(z, x, y)) return { status: 404 };
        if (!this.ready) return { status: 503 };
        const f = this.file(z, x, y);
        const meta = await this.readMeta(f);
        const now = this.now();
        if (meta && meta.exp > now) {
            this.count.hits++;
            fsp.utimes(f, new Date(now), new Date(now)).catch(() => {});
            return { status: 200, file: f };
        }
        if (now < this.blockedUntil) return meta ? { status: 200, file: f } : { status: 503 };
        const key = z + '/' + x + '/' + y;
        let p = this.inflight.get(key);
        if (!p) {
            p = this.queued(() => this.fetch(z, x, y, f, meta));
            this.inflight.set(key, p);
            p.finally(() => this.inflight.delete(key)).catch(() => {});
        }
        const r = await p;
        if (r.ok) return { status: 200, file: f };
        return meta ? { status: 200, file: f } : { status: r.status || 502 };
    }

    async fetch(z, x, y, f, meta) {
        const url = this.url.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
        const headers = { 'user-agent': this.ua, accept: 'image/png,image/*;q=0.8' };
        if (this.referer) headers.referer = this.referer;
        if (meta && typeof meta.etag === 'string') headers['if-none-match'] = meta.etag;
        if (meta && typeof meta.lm === 'string') headers['if-modified-since'] = meta.lm;
        let res;
        try { res = await fetchOnce(url, headers); } catch (e) { this.count.fails++; return { ok: false, status: 502 }; }
        const now = this.now();
        const mf = f.replace(/\.png$/, '.json');
        if (res.status === 304 && meta) {
            const m = Object.assign({}, meta, { exp: now + ttlOf(res.headers, now) });
            try { await Files.writeAtomic(mf, JSON.stringify(m), this.tmp); } catch (e) { /* the old one stays */ }
            fsp.utimes(f, new Date(now), new Date(now)).catch(() => {});
            this.count.renewed++;
            return { ok: true };
        }
        if (res.status === 403 || res.status === 418 || res.status === 429) {
            this.blockedUntil = now + BLOCK_MS;
            this.count.fails++;
            this.log.warn('tiles_blocked', { status: res.status, until_min: BLOCK_MS / 60000 });
            return { ok: false, status: 503 };
        }
        const type = String(res.headers['content-type'] || '');
        if (res.status !== 200 || !res.body || !res.body.length || !/^image\//.test(type)) { this.count.fails++; return { ok: false, status: 502 }; }
        try {
            await Files.mkdirs(path.dirname(f));
            const before = meta ? await fsp.lstat(f).then((s) => s.size).catch(() => 0) : 0;
            const m = { exp: now + ttlOf(res.headers, now), etag: typeof res.headers.etag === 'string' ? res.headers.etag.slice(0, 200) : null, lm: typeof res.headers['last-modified'] === 'string' ? res.headers['last-modified'].slice(0, 60) : null };
            await Files.writeAtomic(f, res.body, this.tmp);
            await Files.writeAtomic(mf, JSON.stringify(m), this.tmp);
            if (!meta) this.files++;
            this.used += res.body.length - before + (meta ? 0 : Buffer.byteLength(JSON.stringify(m)));
        } catch (e) {
            this.count.fails++;
            this.log.error('tiles_write', { code: e.code || 'error' });
            return { ok: false, status: 502 };
        }
        this.count.misses++;
        if (this.used > this.maxBytes) this.prune().catch(() => {});
        return { ok: true };
    }
}

module.exports = { Tiles, valid, ttlOf, OSM_URL, LOG_FIELDS, REFUSED };
