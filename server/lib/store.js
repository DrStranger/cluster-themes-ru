'use strict';
/**
 * store.js - the receiver's files under RECV_DATA (API.md "Storage"):
 *
 *   keys.json                                         keys.js: cars, key hashes, pending pairings
 *   cars/<car>/trips/<trip>/seg/SSSSSS.csv.gz         the segment exactly as uploaded (never changed afterwards)
 *   cars/<car>/trips/<trip>/seg/SSSSSS.json           its summary (trips.js segSummary)
 *   cars/<car>/trips/<trip>/seg/SSSSSS~xxxxxxxx.*     another version of the same seq (other bytes), at most 3
 *   cars/<car>/trips/<trip>/trip.json                 derived, rebuilt from seg/*.json when missing or out of step
 *   cars/<car>/logs/<utc>_<name>.gz                   the car's app logs, the newest 20
 *   tmp/                                              writes in progress (same file system: rename is atomic)
 *
 * Every file is written tmp ('wx', 0600) -> write -> fsync -> close -> rename -> fsync the folder. The data file goes
 * first, its summary second, trip.json last; a crash in between is repaired at the next start (a segment without its
 * summary gets one, a trip.json out of step is rebuilt, tmp/ is emptied). One lock per trip, so a car's retry that
 * overlaps its first try cannot race it. Folders 0700, files 0600.
 *
 * Disk: the bytes under cars/ are counted at start and on every write. full() says when RECV_MAX_BYTES is reached or
 * the file system has less than RECV_MIN_FREE left; then the receiver answers 507 and deletes nothing, unless
 * RECV_ON_FULL=prune (prune(): the oldest trips go until 90 % of the cap).
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const zlib = require('zlib');
const util = require('util');
const crypto = require('crypto');
const F = require('./format');
const T = require('./trips');

const gunzip = util.promisify(zlib.gunzip);
const SEG_FILE_RE = /^(\d{6})(?:~([0-9a-f]{8}))?\.(csv\.gz|json)$/;
const LOG_FILE_RE = /^(\d{8}T\d{9}Z)_([A-Za-z0-9._-]{1,64})\.gz$/;
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;

const pad6 = (n) => String(n).padStart(6, '0');
const segBase = (seq, variant) => pad6(seq) + (variant ? '~' + variant : '');

class Store {
    constructor(cfg, log) {
        this.cfg = cfg;
        this.log = log;
        this.root = path.resolve(cfg.data);
        this.tmp = path.join(this.root, 'tmp');
        this.cars = path.join(this.root, 'cars');
        this.locks = new Map();
        this.index = new Map();          // 'car/trip' -> { car, trip, view, jsonBytes }
        this.logs = new Map();           // car -> bytes of its logs
        this.used = 0;                   // bytes under cars/
        this.statfs = { at: 0, free: null };
        this.health = { ok: false, why: 'starting', at: 0 };
        this.warnedAt = 0;
        this.k = 0;
    }

    /* ---------------- paths ---------------- */

    carDir(car) { return path.join(this.cars, car); }
    tripDir(car, trip) { return path.join(this.cars, car, 'trips', trip); }
    segDir(car, trip) { return path.join(this.tripDir(car, trip), 'seg'); }
    segPath(car, trip, seq, variant, ext) { return path.join(this.segDir(car, trip), segBase(seq, variant) + '.' + ext); }
    logDir(car) { return path.join(this.cars, car, 'logs'); }
    keysPath() { return path.join(this.root, 'keys.json'); }

    /* ---------------- writes ---------------- */

    async mkdirs(dir) {
        await fsp.mkdir(dir, { recursive: true, mode: DIR_MODE });
    }

    async fsyncDir(dir) {
        let fh = null;
        try { fh = await fsp.open(dir, 'r'); await fh.sync(); } catch (e) { /* best effort */ } finally { if (fh) await fh.close().catch(() => {}); }
    }

    /** tmp/<random>.tmp 'wx' 0600 -> write -> fsync -> close -> rename to file -> fsync its folder. Rejects on failure (tmp removed). */
    async writeAtomic(file, data) {
        const tmp = path.join(this.tmp, process.pid + '.' + (++this.k) + '.' + crypto.randomBytes(4).toString('hex') + '.tmp');
        let fh = null;
        try {
            fh = await fsp.open(tmp, 'wx', FILE_MODE);
            await fh.writeFile(data);
            await fh.sync();
            await fh.close();
            fh = null;
            if (this.cfg.hooks && this.cfg.hooks.afterTmpWrite) await this.cfg.hooks.afterTmpWrite(tmp, file);
            await fsp.rename(tmp, file);
            await this.fsyncDir(path.dirname(file));
        } catch (e) {
            if (fh) await fh.close().catch(() => {});
            await fsp.unlink(tmp).catch(() => {});
            throw e;
        }
    }

    /** fn() under the lock of key; the next one waits for it. */
    withLock(key, fn) {
        const prev = this.locks.get(key) || Promise.resolve();
        const run = prev.then(() => fn());
        const tail = run.then(() => {}, () => {});
        this.locks.set(key, tail);
        tail.then(() => { if (this.locks.get(key) === tail) this.locks.delete(key); });
        return run;
    }

    /* ---------------- start ---------------- */

    /**
     * Folders, a write test (refuses to start when RECV_DATA cannot be written: Error .code 'config'), tmp/ emptied,
     * every trip scanned: missing summaries made again, trip.json rebuilt when out of step, the bytes counted.
     */
    async open() {
        try {
            await this.mkdirs(this.root);
            await this.mkdirs(this.tmp);
            await this.mkdirs(this.cars);
            await this.probe();
        } catch (e) {
            const err = new Error('RECV_DATA (' + this.root + ') is not writable for the receiver (uid ' +
                (process.getuid ? process.getuid() : '?') + '): ' + (e.code || e.message) + '. On the host: sudo chown 1000:1000 data');
            err.code = 'config';
            throw err;
        }
        let removed = 0;
        for (const f of await fsp.readdir(this.tmp)) {
            await fsp.rm(path.join(this.tmp, f), { recursive: true, force: true }).catch(() => {});
            removed++;
        }
        let rebuilt = 0, trips = 0;
        for (const car of await this.ls(this.cars)) {
            if (!F.CAR_RE.test(car)) continue;
            this.logs.set(car, await this.logBytes(car));
            this.used += this.logs.get(car);
            for (const trip of await this.ls(path.join(this.cars, car, 'trips'))) {
                if (!F.TRIP_RE.test(trip)) continue;
                const r = await this.scanTrip(car, trip);
                if (r.rebuilt) rebuilt++;
                if (r.ok) trips++;
            }
        }
        this.health = { ok: true, why: null, at: this.cfg.now() };
        await this.checkHealth(true);
        return { trips, rebuilt, removed, used: this.used };
    }

    async ls(dir) {
        try { return (await fsp.readdir(dir)).sort(); } catch (e) { return []; }
    }

    /** A write test in tmp/. Rejects when it fails. */
    async probe() {
        const f = path.join(this.tmp, '.probe.' + process.pid + '.' + (++this.k));
        const fh = await fsp.open(f, 'wx', FILE_MODE);
        try { await fh.writeFile('ok'); await fh.sync(); } finally { await fh.close().catch(() => {}); await fsp.unlink(f).catch(() => {}); }
    }

    /** One trip at start: summaries made for segments without one, trip.json rebuilt when out of step. */
    async scanTrip(car, trip) {
        const dir = this.segDir(car, trip);
        const files = await this.ls(dir);
        const gz = new Map(), js = new Set();
        for (const f of files) {
            const m = SEG_FILE_RE.exec(f);
            if (!m) continue;
            const base = m[1] + (m[2] ? '~' + m[2] : '');
            if (m[3] === 'json') js.add(base); else gz.set(base, { seq: Number(m[1]), variant: m[2] || null });
        }
        let made = 0;
        for (const [base, g] of gz) {
            if (js.has(base)) continue;
            if (await this.remakeSummary(car, trip, g.seq, g.variant)) { js.add(base); made++; }
        }
        let t = await this.readJson(path.join(this.tripDir(car, trip), 'trip.json'));
        const primary = Array.from(js).filter((b) => b.indexOf('~') < 0).length;
        const variants = js.size - primary;
        const ok = t && t.v === 1 && t.car === car && t.trip === trip && Array.isArray(t.segs) && t.segs.length === primary &&
            t.segs.reduce((a, s) => a + (s.variants || 0), 0) === variants && t.gps_m && typeof t.gps_m === 'object';
        let rebuilt = false;
        if (!ok) {
            if (!js.size) return { ok: false, rebuilt: false };
            t = await this.rebuildTrip(car, trip);
            rebuilt = true;
        }
        if (!t) return { ok: false, rebuilt };
        const st = await fsp.stat(path.join(this.tripDir(car, trip), 'trip.json')).catch(() => null);
        const jsonBytes = st ? st.size : 0;
        this.used += t.bytes + jsonBytes;
        this.index.set(car + '/' + trip, { car, trip, view: T.tripView(t), jsonBytes });
        return { ok: true, rebuilt: rebuilt || made > 0 };
    }

    async readJson(file) {
        try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch (e) { return null; }
    }

    /** A segment's summary made again from its .csv.gz (after a crash between the two writes). */
    async remakeSummary(car, trip, seq, variant) {
        const file = this.segPath(car, trip, seq, variant, 'csv.gz');
        try {
            const buf = await fsp.readFile(file);
            const st = await fsp.stat(file);
            const text = await gunzip(buf, { maxOutputLength: this.cfg.unzipMax });
            const p = F.parseSegment(text, { maxBytes: this.cfg.unzipMax });
            if (!p.ok) { this.log.warn('seg_unreadable', { car, trip, seq, code: p.error }); return false; }
            const sum = T.segSummary(p, {
                seq, variant, sha: crypto.createHash('sha256').update(buf).digest('hex'), bytes: buf.length, received: Math.round(st.mtimeMs)
            });
            await this.writeAtomic(this.segPath(car, trip, seq, variant, 'json'), JSON.stringify(sum));
            this.log.info('seg_summary_made', { car, trip, seq });
            return true;
        } catch (e) {
            this.log.warn('seg_unreadable', { car, trip, seq, code: e.code || 'error' });
            return false;
        }
    }

    /** trip.json from every seg/*.json. -> the trip object or null. */
    async rebuildTrip(car, trip) {
        const dir = this.segDir(car, trip);
        const list = [];
        for (const f of await this.ls(dir)) {
            const m = SEG_FILE_RE.exec(f);
            if (!m || m[3] !== 'json') continue;
            const sum = await this.readJson(path.join(dir, f));
            if (!sum || sum.v !== 1 || sum.seq !== Number(m[1])) continue;
            const gzSt = await fsp.stat(path.join(dir, f.replace(/\.json$/, '.csv.gz'))).catch(() => null);
            const jsSt = await fsp.stat(path.join(dir, f)).catch(() => null);
            if (!gzSt) continue;
            list.push({ sum: this.slim(sum), bytes: gzSt.size + (jsSt ? jsSt.size : 0) });
        }
        if (!list.length) return null;
        const t = T.tripRebuild(car, trip, list);
        await this.writeAtomic(path.join(this.tripDir(car, trip), 'trip.json'), JSON.stringify(t));
        this.log.info('trip_rebuilt', { car, trip, segs: t.segs.length });
        return t;
    }

    /** A summary without its series and points (what tripMerge needs), so a rebuild holds little. */
    slim(sum) {
        return Object.assign({}, sum, { series: null, gps: null, gg: null, gps_n: sum.gps_n || { pos: 0, gnss: 0 } });
    }

    async logBytes(car) {
        let n = 0;
        for (const f of await this.ls(this.logDir(car))) {
            if (!LOG_FILE_RE.test(f)) continue;
            const st = await fsp.stat(path.join(this.logDir(car), f)).catch(() => null);
            if (st) n += st.size;
        }
        return n;
    }

    /* ---------------- disk ---------------- */

    async freeBytes(fresh) {
        const now = this.cfg.now();
        if (!fresh && now - this.statfs.at < this.cfg.statfsEveryMs && this.statfs.at) return this.statfs.free;
        try {
            const s = await fsp.statfs(this.root);
            this.statfs = { at: now, free: Number(s.bavail) * Number(s.bsize) };
        } catch (e) { this.statfs = { at: now, free: null }; }
        return this.statfs.free;
    }

    /** -> { full: bool, why: null | 'cap' | 'disk' }. Warns in the log from 80 % of the cap (once an hour). */
    async full(fresh) {
        const cap = this.cfg.maxBytes;
        const now = this.cfg.now();
        if (this.used >= cap * 0.8 && now - this.warnedAt > 3600000) {
            this.warnedAt = now;
            this.log.warn('disk_warn', { used: this.used, maxBytes: cap, pct: Math.round(this.used / cap * 100) });
        }
        if (this.used >= cap) return { full: true, why: 'cap' };
        const free = await this.freeBytes(fresh);
        if (free !== null && free < this.cfg.minFree) return { full: true, why: 'disk' };
        return { full: false, why: null };
    }

    /** /healthz's answer, refreshed every healthEveryMs: data writable and the disk not below RECV_MIN_FREE. */
    async checkHealth(force) {
        const now = this.cfg.now();
        if (!force && now - this.health.at < this.cfg.healthEveryMs) return this.health;
        this.health.at = now;
        let ok = true, why = null;
        try { await this.probe(); } catch (e) { ok = false; why = 'not_writable'; }
        if (ok) {
            const free = await this.freeBytes(true);
            if (free !== null && free < this.cfg.minFree) { ok = false; why = 'disk'; }
        }
        if (ok !== this.health.ok) this.log[ok ? 'info' : 'warn']('health', { result: ok ? 'ok' : 'bad', reason: why });
        this.health = { ok, why, at: now };
        return this.health;
    }

    /**
     * RECV_ON_FULL=prune: the oldest trips (by start) go, except exceptKey ('car/trip'), until the bytes are under 90 %
     * of the cap and the disk has RECV_MIN_FREE again. -> how many went.
     */
    async prune(exceptKey) {
        const list = Array.from(this.index.values()).filter((e) => e.car + '/' + e.trip !== exceptKey)
            .sort((a, b) => a.view.sortKey - b.view.sortKey);
        let n = 0;
        for (const e of list) {
            const free = await this.freeBytes(true);
            if (this.used <= this.cfg.maxBytes * 0.9 && (free === null || free >= this.cfg.minFree)) break;
            const key = e.car + '/' + e.trip;
            await this.withLock(key, async () => {
                await fsp.rm(this.tripDir(e.car, e.trip), { recursive: true, force: true });
                this.used -= e.view.bytes + e.jsonBytes;
                this.index.delete(key);
            });
            this.log.warn('pruned', { car: e.car, trip: e.trip, bytes: e.view.bytes });
            if (++n >= 1000) break;
        }
        return n;
    }

    /* ---------------- segments ---------------- */

    /** The sha256 (hex) of a stored segment: from its summary, else from the file. null when it is not there. */
    async storedSha(car, trip, seq, variant) {
        const sum = await this.readJson(this.segPath(car, trip, seq, variant, 'json'));
        if (sum && typeof sum.sha === 'string') return sum.sha;
        try { return crypto.createHash('sha256').update(await fsp.readFile(this.segPath(car, trip, seq, variant, 'csv.gz'))).digest('hex'); } catch (e) { return null; }
    }

    async exists(file) {
        try { await fsp.access(file); return true; } catch (e) { return false; }
    }

    /**
     * Stores one checked segment: { car, trip, seq, sha (hex), buf (the gzip bytes as uploaded), parsed }.
     * -> { stored: 'new' | 'duplicate' | 'variant' | 'too_many_variants', rows, warnings }. Under the trip's lock.
     */
    putSegment(s) {
        const key = s.car + '/' + s.trip;
        return this.withLock(key, async () => {
            const dir = this.segDir(s.car, s.trip);
            await this.mkdirs(dir);
            const main = this.segPath(s.car, s.trip, s.seq, null, 'csv.gz');
            let variant = null;
            if (await this.exists(main)) {
                if ((await this.storedSha(s.car, s.trip, s.seq, null)) === s.sha) {
                    await this.repairTrip(s.car, s.trip, s.seq);
                    return { stored: 'duplicate' };
                }
                const prefix = pad6(s.seq) + '~';
                const vs = (await this.ls(dir)).filter((f) => f.indexOf(prefix) === 0 && /\.csv\.gz$/.test(f));
                for (const f of vs) {
                    const m = SEG_FILE_RE.exec(f);
                    if (m && (await this.storedSha(s.car, s.trip, s.seq, m[2])) === s.sha) return { stored: 'duplicate' };
                }
                variant = s.sha.slice(0, 8);
                if (vs.length >= this.cfg.variantsMax || await this.exists(this.segPath(s.car, s.trip, s.seq, variant, 'csv.gz'))) {
                    return { stored: 'too_many_variants' };
                }
            }
            const received = this.cfg.now();
            const sum = T.segSummary(s.parsed, { seq: s.seq, variant, sha: s.sha, bytes: s.buf.length, received });
            const json = JSON.stringify(sum);
            // the data first, its summary second, trip.json last (a crash in between is repaired at the next start)
            await this.writeAtomic(this.segPath(s.car, s.trip, s.seq, variant, 'csv.gz'), s.buf);
            await this.writeAtomic(this.segPath(s.car, s.trip, s.seq, variant, 'json'), json);
            const filesBytes = s.buf.length + Buffer.byteLength(json);
            const tripFile = path.join(this.tripDir(s.car, s.trip), 'trip.json');
            let t = await this.readJson(tripFile);
            if (!t || t.v !== 1 || !Array.isArray(t.segs)) t = await this.rebuildTrip(s.car, s.trip);
            else {
                if (variant) T.tripVariant(t, s.seq, filesBytes);
                else T.tripMerge(t, this.slim(sum), filesBytes);
                await this.writeAtomic(tripFile, JSON.stringify(t));
            }
            this.account(key, t, tripFile);
            return { stored: variant ? 'variant' : 'new', rows: sum.rows, warnings: sum.warnings };
        });
    }

    /**
     * After a duplicate: when the first try stored the segment but failed before trip.json (a disk error, a crash),
     * trip.json lacks it; it is rebuilt now rather than at the next start.
     */
    async repairTrip(car, trip, seq) {
        const key = car + '/' + trip;
        const tripFile = path.join(this.tripDir(car, trip), 'trip.json');
        const t = await this.readJson(tripFile);
        if (t && Array.isArray(t.segs) && t.segs.some((x) => x.seq === seq)) return;
        if (!(await this.exists(this.segPath(car, trip, seq, null, 'json')))) await this.remakeSummary(car, trip, seq, null);
        const nt = await this.rebuildTrip(car, trip);
        if (nt) this.account(key, nt, tripFile);
    }

    /** The index and the byte count after trip.json changed (t: the trip as written). */
    account(key, t, tripFile) {
        if (!t) return;
        let jsonBytes = 0;
        try { jsonBytes = fs.statSync(tripFile).size; } catch (e) { jsonBytes = 0; }
        const old = this.index.get(key);
        this.used += (t.bytes - (old ? old.view.bytes : 0)) + (jsonBytes - (old ? old.jsonBytes : 0));
        const i = key.indexOf('/');
        this.index.set(key, { car: key.slice(0, i), trip: key.slice(i + 1), view: T.tripView(t), jsonBytes });
    }

    /** The trip.json of a trip (rebuilt when missing). null when the trip is not here. */
    async getTrip(car, trip) {
        if (!F.CAR_RE.test(car) || !F.TRIP_RE.test(trip)) return null;
        const t = await this.readJson(path.join(this.tripDir(car, trip), 'trip.json'));
        if (t && t.v === 1 && Array.isArray(t.segs)) return t;
        if (!this.index.has(car + '/' + trip)) return null;
        return this.withLock(car + '/' + trip, () => this.rebuildTrip(car, trip));
    }

    readSegGz(car, trip, seq) { return fsp.readFile(this.segPath(car, trip, seq, null, 'csv.gz')); }
    readSegSummary(car, trip, seq) { return this.readJson(this.segPath(car, trip, seq, null, 'json')); }

    /** The index: every trip's view, newest first. */
    list() {
        return Array.from(this.index.values()).map((e) => e.view).sort((a, b) => b.sortKey - a.sortKey);
    }

    /* ---------------- the car's logs ---------------- */

    /** Keeps buf as cars/<car>/logs/<utc>_<name>.gz; the oldest beyond logsKeep go. */
    async putLog(car, name, buf) {
        const dir = this.logDir(car);
        await this.mkdirs(dir);
        const d = new Date(this.cfg.now());
        const stamp = d.toISOString().replace(/[-:.]/g, '');      // 20261215T083012345Z
        const file = path.join(dir, stamp + '_' + name + '.gz');
        const had = await fsp.stat(file).catch(() => null);
        await this.writeAtomic(file, buf);
        this.used += buf.length - (had ? had.size : 0);
        const files = (await this.ls(dir)).filter((f) => LOG_FILE_RE.test(f));
        let n = files.length;
        for (const f of files) {
            if (n <= this.cfg.logsKeep) break;
            const st = await fsp.stat(path.join(dir, f)).catch(() => null);
            await fsp.unlink(path.join(dir, f)).catch(() => {});
            if (st) this.used -= st.size;
            n--;
        }
        this.logs.set(car, await this.logBytes(car));
        return path.basename(file);
    }

    /** [{ name, bytes, at }] newest first. */
    async listLogs(car) {
        const out = [];
        for (const f of await this.ls(this.logDir(car))) {
            const m = LOG_FILE_RE.exec(f);
            if (!m) continue;
            const st = await fsp.stat(path.join(this.logDir(car), f)).catch(() => null);
            if (st) out.push({ name: f, bytes: st.size });
        }
        return out.reverse();
    }

    logFile(car, name) {
        if (!F.CAR_RE.test(car) || !LOG_FILE_RE.test(name)) return null;
        return path.join(this.logDir(car), name);
    }

    /** Car folders on disk (with trips or logs). */
    async carsOnDisk() {
        return (await this.ls(this.cars)).filter((c) => F.CAR_RE.test(c));
    }
}

module.exports = { Store, SEG_FILE_RE, LOG_FILE_RE, segBase };
