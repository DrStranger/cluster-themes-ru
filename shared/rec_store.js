'use strict';
/**
 * rec_store.js - the trip recorder's segments on the flash (Cat Clusters 0.29.0 «Самописец»), under data/rec/:
 *
 *   car.json    {"car":"car-3f9a2c"}: the car id, from /etc/machine-id when it can be read (the same id after data/ is
 *               wiped), else random; kept here once made
 *   index.json  {"v":1,"next":124,"sent":40,"lastSentAt":...,"lost":{"segs":0,"bytes":0},"badVer":"0.29.0","fin":[..]}:
 *               a cache, rebuilt from the folders when missing or broken
 *   tmp/        writes in progress (emptied at start)
 *   q/          closed segments waiting to be sent, NNNNNNNN_<trip>_SSSSSS.csv.gz (rec_format NAME_RE)
 *   bad/        segments the server refused for good (sent again once after an app update)
 * A segment the server took is deleted (no sent/ folder: the car keeps no GPS history it has no use for).
 *
 * Writes: one at a time, in order: gzip -> room under the cap -> tmp/<name>.<pid> opened 'wx' 0600 -> write -> fsync ->
 * close -> rename into q/ -> fsync q/. At most 3 closed segments wait in memory; a 4th drops the oldest (lost).
 * The ring: data/rec never goes over the cap (32 MiB): before a write the oldest refused segment goes first, then the
 * oldest unsent one (lost). The flash full (ENOSPC / EDQUOT): the cap drops to max(1 MiB, used - 1 MiB), room is made
 * and the write is tried once more; then the state is error 'no_space'. Any other write error: error 'write'. After
 * an ENOSPC the cap comes back at the first write 10 minutes later (another app may have filled the partition for a
 * moment: a cap kept low for days would erase unsent trips); the next ENOSPC lowers it again. EDQUOT (a fixed quota)
 * keeps it low.
 * At exit flushSync() writes the open segment, the waiting ones and the one being written, synchronously, under the
 * same names (a write cut by the exit leaves no partial file and no second copy).
 * car.json, index.json (and the uploader's server.json) are written by writeFileAtomic: a hidden tmp next to the file,
 * 'wx' 0600, fsync, rename, so the file is always whole and always 0600.
 *
 *   const store = new RecStore({ dataDir, capBytes, version, log })   // touches no disk
 *   store.start() -> store.ready (a Promise, never rejects); store.add({ meta, body }); store.list(); store.read(name, cb)
 *   store.markSent(name); store.markBad(name, why); store.onQueue(fn); store.onChange(fn); store.stats(); store.wipe()
 *   store.flushSync(seg)   (at exit)
 * Nothing here throws to a caller: errors become the state (stats().state 'error', why 'no_space' | 'write') and a log
 * line (each kind at most once in 10 minutes). Plain Node 8 (the car's 8.16.2); core modules only.
 */
const path = require('path');
const crypto = require('crypto');
const F = require('./rec_format');

const DEFAULT_CAP = 33554432;     // 32 MiB
const MIN_CAP = 1048576;          // the flash full: the cap goes down to max(MIN_CAP, used - SHRINK)
const SHRINK = 1048576;
const RESERVE = 8192;             // car.json, index.json, server.json
const MAX_PENDING = 3;
const CAP_BACK_MS = 600000;       // an ENOSPC's lower cap: back to the full one at the first write this much later
const MAX_BODY = 16777216;
const LOG_EVERY_MS = 600000;
const FILE_MODE = 0o600;
const DIR_MODE = 0o700;
const SUBDIRS = ['tmp', 'q', 'bad'];

const isInt = (v, lo, hi) => typeof v === 'number' && Math.floor(v) === v && v >= lo && v <= hi;

function codeErr(code, msg) {
    const e = new Error(msg || code);
    e.code = code;
    return e;
}

/** fs[name](...args, cb) as a Promise of { err, val }; never rejects (a sync throw is the err). */
function call(fs, name, args) {
    return new Promise((resolve) => {
        try {
            fs[name].apply(fs, args.concat([(err, val) => resolve({ err: err || null, val })]));
        } catch (e) { resolve({ err: e || codeErr('EIO'), val: undefined }); }
    });
}

function writeAll(fs, fd, buf) {
    return new Promise((resolve) => {
        let off = 0;
        const step = () => {
            if (off >= buf.length) { resolve(null); return; }
            try {
                fs.write(fd, buf, off, buf.length - off, null, (err, n) => {
                    try {
                        if (err) resolve(err);
                        else if (!(n > 0)) resolve(codeErr('EIO', 'short write'));
                        else { off += n; step(); }
                    } catch (e) { resolve(e); }
                });
            } catch (e) { resolve(e); }
        };
        step();
    });
}

function writeAllSync(fs, fd, buf) {
    let off = 0;
    while (off < buf.length) {
        const n = fs.writeSync(fd, buf, off, buf.length - off, null);
        if (!(n > 0)) throw codeErr('EIO', 'short write');
        off += n;
    }
}

/** fsync a folder so a rename into it lasts a power cut; best effort (some file systems refuse it). */
async function syncDir(fs, dir) {
    const r = await call(fs, 'open', [dir, 'r']);
    if (r.err) return;
    await call(fs, 'fsync', [r.val]);
    await call(fs, 'close', [r.val]);
}

function syncDirSync(fs, dir) {
    let fd = null;
    try { fd = fs.openSync(dir, 'r'); fs.fsyncSync(fd); } catch (e) { /* best effort */ }
    if (fd !== null) { try { fs.closeSync(fd); } catch (e) { /* best effort */ } }
}

let tmpCount = 0;
/** The hidden tmp sibling of an atomically written file: .<name>.<pid>.<k>.tmp */
function tmpSibling(file, pid) {
    tmpCount = (tmpCount + 1) % 1e9;
    return path.join(path.dirname(file), '.' + path.basename(file) + '.' + (isInt(pid, 1, 1e9) ? pid : process.pid) + '.' + tmpCount + '.tmp');
}
const TMP_SIBLING_RE = /^\..+\.(\d+)\.\d+\.tmp$/;

function toBuffer(data) {
    return Buffer.isBuffer(data) ? data : Buffer.from(typeof data === 'string' ? data : String(data), 'utf8');
}

/**
 * writeFileAtomic(file, data, { fs, mode: 0o600, pid }, cb(err)) -> Promise of err | null (never rejects).
 * A hidden tmp next to the file ('wx', mode) -> write -> fsync -> close -> rename -> fsync the folder. The file is
 * whole or not there, and has the mode even when it replaced one with another mode.
 */
function writeFileAtomic(file, data, opts, cb) {
    if (typeof opts === 'function') { cb = opts; opts = null; }
    const o = opts && typeof opts === 'object' ? opts : {};
    const fs = o.fs || require('fs');
    const mode = isInt(o.mode, 0, 0o777) ? o.mode : FILE_MODE;
    const run = async () => {
        let tmp = null, fd = null;
        try {
            const buf = toBuffer(data);
            tmp = tmpSibling(file, o.pid);
            const r = await call(fs, 'open', [tmp, 'wx', mode]);
            if (r.err) return r.err;
            fd = r.val;
            let err = await writeAll(fs, fd, buf);
            if (!err) err = (await call(fs, 'fsync', [fd])).err;
            const c = await call(fs, 'close', [fd]);
            fd = null;
            if (!err) err = c.err;
            if (!err) err = (await call(fs, 'rename', [tmp, file])).err;
            if (err) { await call(fs, 'unlink', [tmp]); return err; }
            await syncDir(fs, path.dirname(file));
            return null;
        } catch (e) {
            if (fd !== null) await call(fs, 'close', [fd]);
            if (tmp) await call(fs, 'unlink', [tmp]);
            return e || codeErr('EIO');
        }
    };
    return run().then((err) => {
        if (typeof cb === 'function') { try { cb(err); } catch (e) { /* the caller's own throw stays here */ } }
        return err;
    });
}

/** writeFileAtomicSync(file, data, { fs, mode, pid }) -> null or the error (never throws). */
function writeFileAtomicSync(file, data, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const fs = o.fs || require('fs');
    const mode = isInt(o.mode, 0, 0o777) ? o.mode : FILE_MODE;
    let tmp = null, fd = null;
    try {
        const buf = toBuffer(data);
        tmp = tmpSibling(file, o.pid);
        fd = fs.openSync(tmp, 'wx', mode);
        writeAllSync(fs, fd, buf);
        fs.fsyncSync(fd);
        const f = fd;
        fd = null;
        fs.closeSync(f);
        fs.renameSync(tmp, file);
        tmp = null;
        syncDirSync(fs, path.dirname(file));
        return null;
    } catch (e) {
        if (fd !== null) { try { fs.closeSync(fd); } catch (e2) { /* already failing */ } }
        if (tmp) { try { fs.unlinkSync(tmp); } catch (e2) { /* already failing */ } }
        return e || codeErr('EIO');
    }
}

/** Sorted insert by n (entries keep creation order). */
function insertByN(list, e) {
    let i = list.length;
    while (i > 0 && list[i - 1].n > e.n) i--;
    list.splice(i, 0, e);
}

const copyEntry = (e) => ({ name: e.name, n: e.n, trip: e.trip, seq: e.seq, bytes: e.bytes, final: e.final });
const sum = (list) => list.reduce((s, e) => s + e.bytes, 0);

class RecStore {
    /**
     * opts: dataDir (the app's data folder; the store lives in <dataDir>/rec) or dir (the rec folder itself),
     * capBytes (32 MiB), version (the app's, for bad/), log ({ info, warn, error }); tests only: fs, zlib, now,
     * machineIdPaths, randomHex(bytes), minCapBytes, shrinkBytes, pid. Touches no disk.
     */
    constructor(opts) {
        const o = opts && typeof opts === 'object' ? opts : {};
        this.fs = o.fs || require('fs');
        this.zlib = o.zlib || require('zlib');
        this.dir = typeof o.dir === 'string' && o.dir ? o.dir : path.join(typeof o.dataDir === 'string' && o.dataDir ? o.dataDir : '.', 'rec');
        this.cap = isInt(o.capBytes, 4096, 1e12) ? o.capBytes : DEFAULT_CAP;
        this.minCap = isInt(o.minCapBytes, 1, 1e12) ? o.minCapBytes : MIN_CAP;
        this.shrink = isInt(o.shrinkBytes, 0, 1e12) ? o.shrinkBytes : SHRINK;
        this.version = typeof o.version === 'string' ? o.version : '';
        this.log = o.log && typeof o.log === 'object' ? o.log : null;
        this.now = typeof o.now === 'function' ? o.now : Date.now;
        this.pid = isInt(o.pid, 1, 1e9) ? o.pid : process.pid;
        this.machineIdPaths = Array.isArray(o.machineIdPaths) ? o.machineIdPaths.slice() : ['/etc/machine-id', '/var/lib/dbus/machine-id'];
        this.randomHex = typeof o.randomHex === 'function' ? o.randomHex : (n) => crypto.randomBytes(n).toString('hex');
        this.car = null;          // the car id, once start() has read or made it
        this.carFrom = null;      // 'file' | 'machine' | 'random'
        this._q = [];
        this._bad = [];
        this._pending = [];
        this._job = null;
        this._fin = new Set();
        this._lostTrip = new Map();
        this._index = { sent: 0, lastSentAt: null, lost: { segs: 0, bytes: 0 }, badVer: null };
        this._next = 0;
        this._capEff = this.cap;
        this._shrunk = null;      // the cap lowered: { at (this.now()), quota (an EDQUOT: kept) }
        this._state = 'off';
        this._why = null;
        this._gen = 0;
        this._wiping = null;
        this._started = false;
        this._isReady = false;
        this._indexTaken = false;
        this._scannedSync = false;
        this._queueFns = [];
        this._changeFns = [];
        this._logged = Object.create(null);
        this._idx = { saving: false, dirty: false };
        this.ready = new Promise((res) => { this._readyRes = res; });
    }

    /* ---------------- paths and small helpers ---------------- */

    _p(sub, name) { return name ? path.join(this.dir, sub, name) : path.join(this.dir, sub); }

    _say(level, msg) {
        try { if (this.log && typeof this.log[level] === 'function') this.log[level](msg); } catch (e) { /* the log never stops the store */ }
    }

    /**
     * One log line per kind of trouble in 10 minutes: text, else the error's code, else a short message; never a
     * file's content.
     */
    _err(kind, e, text) {
        try {
            const t = this.now();
            const last = this._logged[kind];
            if (last !== undefined && t - last < LOG_EVERY_MS && t >= last) return;
            this._logged[kind] = t;
            const what = text || (e && e.code ? e.code : (e && e.message ? String(e.message).slice(0, 120) : String(e).slice(0, 120)));
            this._say('warn', 'rec store: ' + kind + ': ' + what);
        } catch (x) { /* never */ }
    }

    _fail(why, kind, e) {
        this._state = 'error';
        this._why = why === 'no_space' ? 'no_space' : 'write';
        this._err(kind, e);
        this._changed();
    }

    _lose(trip, bytes) {
        this._index.lost.segs++;
        this._index.lost.bytes += isInt(bytes, 0, 1e12) ? bytes : 0;
        if (typeof trip === 'string') this._lostTrip.set(trip, (this._lostTrip.get(trip) || 0) + 1);
    }

    _used() { return sum(this._q) + sum(this._bad) + RESERVE; }

    /** The flash full: the cap drops to max(min, used - shrink); an EDQUOT keeps it there. */
    _shrinkCap(code) {
        const was = this._capEff;
        this._capEff = Math.min(this._capEff, Math.max(this.minCap, this._used() - this.shrink));
        this._shrunk = { at: this.now(), quota: code === 'EDQUOT' || !!(this._shrunk && this._shrunk.quota) };
        return was;
    }

    /** Before a write: an ENOSPC's lower cap goes back to the full one 10 minutes on (or when the clock went back). */
    _capBack() {
        const s = this._shrunk;
        if (!s || s.quota || this._capEff >= this.cap) return;
        const t = this.now();
        if (t - s.at < CAP_BACK_MS && t >= s.at) return;
        this._capEff = this.cap;
        this._shrunk = null;
        this._say('info', 'rec store: the cap is back to ' + Math.round(this.cap / 1024) + ' KB');
    }

    _changed() {
        this._changeFns.slice().forEach((fn) => { try { fn(); } catch (e) { this._err('onChange', e); } });
    }

    _emitQueue() {
        this._queueFns.slice().forEach((fn) => { try { fn(); } catch (e) { this._err('onQueue', e); } });
    }

    /* ---------------- start ---------------- */

    /** Read the folders (async), empty tmp/, make car.json; then writing begins. Returns this.ready. */
    start() {
        try {
            if (this._started) return this.ready;
            this._started = true;
            if (this._state === 'off') this._state = 'starting';
            let finished = false;
            const after = () => {
                if (finished) return;
                finished = true;
                try { this._afterStart(); } catch (e) { this._err('start', e); }
            };
            this._startup().then(after, (e) => { this._fail('write', 'start', e); after(); });
        } catch (e) {
            this._fail('write', 'start', e);
            this._afterStart();
        }
        return this.ready;
    }

    async _mkdirp(dir, depth) {
        const r = await call(this.fs, 'mkdir', [dir, DIR_MODE]);
        if (!r.err || r.err.code === 'EEXIST') return null;
        if (r.err.code === 'ENOENT' && (depth || 0) < 8 && path.dirname(dir) !== dir) {
            const up = await this._mkdirp(path.dirname(dir), (depth || 0) + 1);
            if (up) return up;
            const again = await call(this.fs, 'mkdir', [dir, DIR_MODE]);
            return !again.err || again.err.code === 'EEXIST' ? null : again.err;
        }
        return r.err;
    }

    async _startup() {
        let err = await this._mkdirp(this.dir);
        for (let i = 0; !err && i < SUBDIRS.length; i++) err = await this._mkdirp(this._p(SUBDIRS[i]));
        if (err) this._fail('write', 'mkdir', err);
        const idx = await this._loadIndex();
        await this._loadCar();
        await this._cleanTmp();
        const q = await this._scan('q');
        const bad = await this._scan('bad');
        // a newer app may be accepted: what the server refused goes back to q/ once per version
        if (idx.badVer !== this.version && bad.length) {
            let moved = 0;
            for (let i = 0; i < bad.length; i++) {
                const r = await call(this.fs, 'rename', [this._p('bad', bad[i].name), this._p('q', bad[i].name)]);
                if (!r.err) { insertByN(q, bad[i]); bad.splice(i, 1); i--; moved++; }
            }
            if (moved) this._say('info', 'rec store: ' + moved + ' refused segments queued again for app ' + this.version);
        }
        this._index.badVer = this.version;
        const maxN = q.concat(bad).reduce((m, e) => Math.max(m, e.n), -1);
        this._next = Math.max(this._next, maxN + 1, idx.next);
        const fin = new Set(idx.fin);
        q.concat(bad).forEach((e) => { e.final = fin.has(e.n) || this._fin.has(e.n); if (e.final) this._fin.add(e.n); });
        // the lists are what the disk holds now (a flushSync before this point wrote there too)
        this._q = q;
        this._bad = bad;
        await this._ensureRoom(0);
        await this._saveIndex();    // index.json is there once ready resolves
    }

    _afterStart() {
        this._isReady = true;
        if (this._state === 'starting') this._state = 'ok';
        const st = this.stats();
        this._say('info', 'rec store: ready, ' + st.unsentSegs + ' segments waiting (' + Math.round(st.unsentBytes / 1024) + ' KB), ' +
            st.badSegs + ' refused, cap ' + Math.round(this.cap / 1048576) + ' MiB, car id ' + (this.car || '-') + ' (' + (this.carFrom || '-') + ')');
        try { this._readyRes(); } catch (e) { /* never */ }
        if (this._q.length) this._emitQueue();
        this._changed();
        this._pump();
    }

    /** index.json's fields, checked; its counters are taken into this._index once (a second read changes nothing). */
    _cleanIndex(raw) {
        const r = { next: 0, fin: [], badVer: null };
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return r;
        if (isInt(raw.next, 0, F.MAX_N)) r.next = raw.next;
        if (!this._indexTaken) {
            this._indexTaken = true;
            if (isInt(raw.sent, 0, 1e12)) this._index.sent += raw.sent;
            if (typeof raw.lastSentAt === 'number' && isFinite(raw.lastSentAt) && this._index.lastSentAt === null) this._index.lastSentAt = raw.lastSentAt;
            if (raw.lost && typeof raw.lost === 'object') {
                if (isInt(raw.lost.segs, 0, 1e12)) this._index.lost.segs += raw.lost.segs;
                if (isInt(raw.lost.bytes, 0, 1e15)) this._index.lost.bytes += raw.lost.bytes;
            }
        }
        if (typeof raw.badVer === 'string' && raw.badVer.length <= 32) r.badVer = raw.badVer;
        if (Array.isArray(raw.fin)) r.fin = raw.fin.slice(0, 20000).filter((n) => isInt(n, 0, F.MAX_N));
        return r;
    }

    async _loadIndex() {
        const r = await call(this.fs, 'readFile', [path.join(this.dir, 'index.json'), 'utf8']);
        let raw = null;
        if (!r.err) { try { raw = JSON.parse(r.val); } catch (e) { raw = null; } }
        if (r.err && r.err.code !== 'ENOENT') this._err('index', r.err);
        if (!r.err && !raw) this._say('info', 'rec store: index.json unreadable, rebuilt from the folders');
        return this._cleanIndex(raw);
    }

    _carFromText(text) {
        try {
            const j = JSON.parse(text);
            return j && typeof j.car === 'string' && F.CAR_RE.test(j.car) ? j.car : null;
        } catch (e) { return null; }
    }

    async _loadCar() {
        if (this.car) return;
        const r = await call(this.fs, 'readFile', [path.join(this.dir, 'car.json'), 'utf8']);
        const fromFile = r.err ? null : this._carFromText(r.val);
        if (fromFile) { this.car = fromFile; this.carFrom = 'file'; return; }
        for (let i = 0; i < this.machineIdPaths.length && !this.car; i++) {
            const m = await call(this.fs, 'readFile', [this.machineIdPaths[i], 'utf8']);
            const id = m.err ? null : F.carIdFromMachine(m.val);
            if (id) { this.car = id; this.carFrom = 'machine'; }
        }
        if (!this.car) { this.car = F.carId(this._random(3)); this.carFrom = 'random'; }
        const err = await writeFileAtomic(path.join(this.dir, 'car.json'), JSON.stringify({ car: this.car }), { fs: this.fs, pid: this.pid });
        if (err) this._err('car.json', err);
    }

    _loadCarSync() {
        if (this.car) return;
        let text = null;
        try { text = this.fs.readFileSync(path.join(this.dir, 'car.json'), 'utf8'); } catch (e) { text = null; }
        const fromFile = text === null ? null : this._carFromText(text);
        if (fromFile) { this.car = fromFile; this.carFrom = 'file'; return; }
        for (let i = 0; i < this.machineIdPaths.length && !this.car; i++) {
            let m = null;
            try { m = this.fs.readFileSync(this.machineIdPaths[i], 'utf8'); } catch (e) { m = null; }
            const id = m === null ? null : F.carIdFromMachine(m);
            if (id) { this.car = id; this.carFrom = 'machine'; }
        }
        if (!this.car) { this.car = F.carId(this._random(3)); this.carFrom = 'random'; }
        const err = writeFileAtomicSync(path.join(this.dir, 'car.json'), JSON.stringify({ car: this.car }), { fs: this.fs, pid: this.pid });
        if (err) this._err('car.json', err);
    }

    _random(bytes) {
        try { return String(this.randomHex(bytes)); } catch (e) { return ''; }
    }

    /** Empty tmp/ and the hidden tmp files other processes left in data/rec (this process's own are in use). */
    async _cleanTmp() {
        const mine = new RegExp('\\.' + this.pid + '(\\.s)?$');
        const t = await call(this.fs, 'readdir', [this._p('tmp')]);
        if (!t.err && Array.isArray(t.val)) {
            for (const name of t.val) if (!mine.test(name)) await call(this.fs, 'unlink', [this._p('tmp', name)]);
        }
        const d = await call(this.fs, 'readdir', [this.dir]);
        if (!d.err && Array.isArray(d.val)) {
            for (const name of d.val) {
                const m = TMP_SIBLING_RE.exec(name);
                if (m && Number(m[1]) !== this.pid) await call(this.fs, 'unlink', [path.join(this.dir, name)]);
            }
        }
    }

    /** The segments in q/ or bad/, oldest first; anything else there (and empty files) is deleted. */
    async _scan(sub) {
        const out = [];
        const d = await call(this.fs, 'readdir', [this._p(sub)]);
        if (d.err || !Array.isArray(d.val)) return out;
        for (const name of d.val) {
            const pn = F.parseName(name);
            const st = await call(this.fs, 'stat', [this._p(sub, name)]);
            if (st.err || !st.val || typeof st.val.isFile !== 'function' || !st.val.isFile()) continue;
            if (!pn || !(st.val.size > 0)) { await call(this.fs, 'unlink', [this._p(sub, name)]); continue; }
            insertByN(out, { name, n: pn.n, trip: pn.trip, seq: pn.seq, bytes: st.val.size, final: false });
        }
        return out;
    }

    _scanSyncDir(sub) {
        const out = [];
        let names = [];
        try { names = this.fs.readdirSync(this._p(sub)); } catch (e) { return out; }
        if (!Array.isArray(names)) return out;
        names.forEach((name) => {
            const pn = F.parseName(name);
            if (!pn) return;
            try {
                const st = this.fs.statSync(this._p(sub, name));
                if (st.isFile() && st.size > 0) insertByN(out, { name, n: pn.n, trip: pn.trip, seq: pn.seq, bytes: st.size, final: false });
            } catch (e) { /* gone */ }
        });
        return out;
    }

    /** flushSync before start() finished: the folders, the counter, the car id and the sizes, synchronously. */
    _scanSync() {
        if (this._isReady || this._scannedSync) return;
        this._scannedSync = true;
        let idx = { next: 0, fin: [], badVer: null };
        try { idx = this._cleanIndex(JSON.parse(this.fs.readFileSync(path.join(this.dir, 'index.json'), 'utf8'))); } catch (e) { /* rebuilt */ }
        if (this._index.badVer === null) this._index.badVer = idx.badVer;   // bad/ was not looked at: keep its version
        this._loadCarSync();
        const q = this._scanSyncDir('q'), bad = this._scanSyncDir('bad');
        const maxN = q.concat(bad).reduce((m, e) => Math.max(m, e.n), -1);
        this._next = Math.max(this._next, maxN + 1, idx.next);
        const fin = new Set(idx.fin);
        q.concat(bad).forEach((e) => { e.final = fin.has(e.n); if (e.final) this._fin.add(e.n); });
        this._q = q;
        this._bad = bad;
    }

    _mkdirsSync() {
        const mk = (dir, depth) => {
            try { this.fs.mkdirSync(dir, DIR_MODE); } catch (e) {
                if (e && e.code === 'ENOENT' && depth < 8 && path.dirname(dir) !== dir) { mk(path.dirname(dir), depth + 1); mk(dir, depth + 1); } else if (!e || e.code !== 'EEXIST') throw e;
            }
        };
        mk(this.dir, 0);
        SUBDIRS.forEach((s) => mk(this._p(s), 0));
    }

    /* ---------------- index.json ---------------- */

    _indexJson() {
        const have = new Set(this._q.concat(this._bad).map((e) => e.n));
        return JSON.stringify({
            v: 1, next: this._next, sent: this._index.sent, lastSentAt: this._index.lastSentAt,
            lost: { segs: this._index.lost.segs, bytes: this._index.lost.bytes }, badVer: this._index.badVer,
            fin: Array.from(this._fin).filter((n) => have.has(n)).sort((a, b) => a - b)
        });
    }

    /**
     * Write index.json soon (one write at a time; changes meanwhile make one more). Returns a Promise that settles
     * (never rejects) when this write, or the one it joined, is done.
     */
    _saveIndex() {
        try {
            if (!this._started && !this._scannedSync) return Promise.resolve();
            if (this._idx.saving) {
                this._idx.dirty = true;
                if (!this._idx.again) this._idx.again = new Promise((res) => { this._idx.againRes = res; });
                return this._idx.again;
            }
            this._idx.saving = true;
            this._idx.dirty = false;
            return writeFileAtomic(path.join(this.dir, 'index.json'), this._indexJson(), { fs: this.fs, pid: this.pid }).then((err) => {
                try {
                    if (err) this._err('index', err);
                    this._idx.saving = false;
                    if (this._idx.dirty) {
                        const res = this._idx.againRes;
                        this._idx.again = null;
                        this._idx.againRes = null;
                        const next = this._saveIndex();
                        if (res) next.then(res);
                    }
                } catch (e) { this._idx.saving = false; }
            });
        } catch (e) { this._idx.saving = false; this._err('index', e); return Promise.resolve(); }
    }

    _saveIndexSync() {
        const err = writeFileAtomicSync(path.join(this.dir, 'index.json'), this._indexJson(), { fs: this.fs, pid: this.pid });
        if (err) this._err('index', err);
    }

    /* ---------------- writing ---------------- */

    /**
     * add({ meta, body }): queue a closed segment. meta: the segment's meta (rec_format §2.3) without n; the store
     * sets n (the global counter), car (its car id) and lost (segments of this trip the ring dropped so far) in a copy
     * (the caller's object is never written). body: rec_format.segmentBody(keys, rows): the header and >= 1 row.
     * Returns true when queued; false (and nothing written) for a malformed segment. Never throws.
     */
    add(seg) {
        try {
            if (!this._validSeg(seg)) { this._err('add', null, 'a malformed segment refused'); return false; }
            if (this._pending.length >= MAX_PENDING) {
                const old = this._pending.shift();
                this._lose(old.meta.trip, 0);
                this._err('pending', null, 'a closed segment dropped: the writer is behind');
            }
            this._pending.push({ meta: seg.meta, body: seg.body });
            this._pump();
            return true;
        } catch (e) { this._err('add', e); return false; }
    }

    _validSeg(seg) {
        if (!seg || typeof seg !== 'object') return false;
        const m = seg.meta, b = seg.body;
        if (!m || typeof m !== 'object' || typeof m.trip !== 'string' || !F.TRIP_RE.test(m.trip) || !isInt(m.seq, 0, F.MAX_SEQ)) return false;
        if (typeof b !== 'string' || b.length > MAX_BODY) return false;
        const lead = F.LEAD_COLS.join(','), start = b.slice(0, lead.length + 1);
        if (start !== lead + ',' && start !== lead + '\n') return false;
        const nl = b.indexOf('\n');
        return nl > 0 && nl < b.length - 1;   // a header and at least one row
    }

    _pump() {
        try {
            if (!this._isReady || this._job || this._wiping || !this._pending.length) return;
            const item = this._pending.shift();
            const job = { meta: item.meta, body: item.body, gen: this._gen, superseded: false, done: false, n: null, name: null, text: null, tmp: null, final: false };
            this._job = job;
            job.promise = this._write(job).then(null, (e) => this._fail('write', 'write', e)).then(() => {
                job.done = true;
                if (this._job === job) this._job = null;
                this._pump();
            });
        } catch (e) { this._job = null; this._err('pump', e); }
    }

    /** Give a job its n, name and text (once; the exit flush reuses them, so the name never changes). */
    _prepare(job) {
        if (job.name) return true;
        const meta = Object.assign({}, job.meta);
        if (meta.v === undefined) meta.v = F.VERSION;
        meta.n = this._next;
        if (this.car) meta.car = this.car;
        meta.lost = this._lostTrip.get(meta.trip) || 0;
        const name = F.segmentName(meta.n, meta.trip, meta.seq);
        if (!name) return false;
        this._next++;
        job.n = meta.n;
        job.name = name;
        job.trip = meta.trip;
        job.seq = meta.seq;
        job.final = meta.final === true;
        const body = job.body.charCodeAt(job.body.length - 1) === 10 ? job.body : job.body + '\n';
        job.text = F.metaLine(meta) + '\n' + body;
        return true;
    }

    _gzip(text) {
        return new Promise((resolve) => {
            try {
                this.zlib.gzip(Buffer.from(text, 'utf8'), { level: 6 }, (err, buf) => resolve({ err: err || null, val: buf }));
            } catch (e) { resolve({ err: e, val: null }); }
        });
    }

    _aborted(job) { return job.superseded || job.gen !== this._gen; }

    async _write(job) {
        if (this._aborted(job)) return;
        if (!this._prepare(job)) { this._lose(job.meta.trip, 0); this._fail('write', 'name', codeErr('EINVAL', 'no name')); return; }
        const gz = await this._gzip(job.text);
        if (this._aborted(job)) return;
        if (gz.err || !Buffer.isBuffer(gz.val)) { this._lose(job.trip, 0); this._fail('write', 'gzip', gz.err); return; }
        job.gz = gz.val;
        this._capBack();
        let err = await this._writeFile(job);
        if (err && (err.code === 'ENOSPC' || err.code === 'EDQUOT') && !this._aborted(job)) {
            const was = this._shrinkCap(err.code);
            this._say('warn', 'rec store: the flash is full (' + err.code + '): cap ' + Math.round(was / 1024) + ' -> ' + Math.round(this._capEff / 1024) + ' KB');
            err = await this._writeFile(job);
            if (err && (err.code === 'ENOSPC' || err.code === 'EDQUOT') && !this._aborted(job)) {
                this._lose(job.trip, job.gz.length);
                this._fail('no_space', 'no_space', err);
                return;
            }
        }
        if (this._aborted(job)) return;
        if (err) { this._lose(job.trip, job.gz.length); this._fail(err.code === 'EFBIG' ? 'no_space' : 'write', 'write', err); return; }
        insertByN(this._q, { name: job.name, n: job.n, trip: job.trip, seq: job.seq, bytes: job.gz.length, final: job.final });
        if (job.final) this._fin.add(job.n);
        this._state = 'ok';
        this._why = null;
        this._saveIndex();
        this._emitQueue();
        this._changed();
    }

    /** One try: room, tmp/<name>.<pid> 'wx' 0600, write, fsync, close, rename into q/, fsync q/. null when done (or aborted). */
    async _writeFile(job) {
        const fs = this.fs;
        const room = await this._ensureRoom(job.gz.length);
        if (!room) return codeErr('EFBIG', 'a segment bigger than the cap');
        if (this._aborted(job)) return null;
        const tmp = this._p('tmp', job.name + '.' + this.pid);
        job.tmp = tmp;            // known before the open: an exit flush removes it whatever step the exit caught
        let r = await call(fs, 'open', [tmp, 'wx', FILE_MODE]);
        if (r.err && r.err.code === 'EEXIST') {
            await call(fs, 'unlink', [tmp]);
            r = await call(fs, 'open', [tmp, 'wx', FILE_MODE]);
        }
        if (r.err) { job.tmp = null; return r.err; }
        const fd = r.val;
        let err = await writeAll(fs, fd, job.gz);
        if (!err) err = (await call(fs, 'fsync', [fd])).err;
        const c = await call(fs, 'close', [fd]);
        if (!err) err = c.err;
        if (!err && this._aborted(job)) { if (!job.superseded) await call(fs, 'unlink', [tmp]); return null; }
        if (!err) err = (await call(fs, 'rename', [tmp, this._p('q', job.name)])).err;
        if (err) {
            if (!job.superseded) await call(fs, 'unlink', [tmp]);
            job.tmp = null;
            return err;
        }
        job.tmp = null;
        await syncDir(fs, this._p('q'));
        return null;
    }

    /** Make room for size bytes under the cap: the oldest refused segment first, then the oldest unsent (lost). */
    async _ensureRoom(size) {
        if (size + RESERVE > this._capEff) return false;
        let dropped = 0;
        while (this._used() + size > this._capEff) {
            const fromBad = this._bad.length > 0;
            const v = fromBad ? this._bad.shift() : this._q.shift();
            if (!v) return false;
            if (!fromBad) this._lose(v.trip, v.bytes);
            this._fin.delete(v.n);
            dropped++;
            const r = await call(this.fs, 'unlink', [this._p(fromBad ? 'bad' : 'q', v.name)]);
            if (r.err && r.err.code !== 'ENOENT') this._err('evict', r.err);
        }
        if (dropped) { this._saveIndex(); this._changed(); }
        return true;
    }

    _ensureRoomSync(size) {
        if (size + RESERVE > this._capEff) return false;
        while (this._used() + size > this._capEff) {
            const fromBad = this._bad.length > 0;
            const v = fromBad ? this._bad.shift() : this._q.shift();
            if (!v) return false;
            if (!fromBad) this._lose(v.trip, v.bytes);
            this._fin.delete(v.n);
            try { this.fs.unlinkSync(this._p(fromBad ? 'bad' : 'q', v.name)); } catch (e) { if (!e || e.code !== 'ENOENT') this._err('evict', e); }
        }
        return true;
    }

    /**
     * flushSync(seg): at exit. Writes, synchronously and in order, the segment being written (under its name), the
     * waiting ones, then seg ({ meta, body } as for add(); null for none). Returns { written, error: null | 'no_space' |
     * 'write' }. Never throws. The store stays usable after it.
     */
    flushSync(seg) {
        const out = { written: 0, error: null };
        try {
            const items = [];
            const job = this._job;
            if (job && !job.done && !this._aborted(job)) { job.superseded = true; items.push(job); }
            this._pending.forEach((p) => items.push({ meta: p.meta, body: p.body, gen: this._gen }));
            this._pending = [];
            if (seg && this._validSeg(seg)) items.push({ meta: seg.meta, body: seg.body, gen: this._gen });
            else if (seg) out.error = 'write';
            if (!items.length) {
                if (this._isReady) this._saveIndexSync();
                return out;
            }
            this._mkdirsSync();
            this._scanSync();
            if (!this.car) this._loadCarSync();
            items.forEach((it) => {
                const e = this._writeSync(it);
                if (e) out.error = out.error || e; else out.written++;
            });
            syncDirSync(this.fs, this._p('q'));
            this._saveIndexSync();
            this._changed();
        } catch (e) {
            this._err('flush', e);
            out.error = out.error || 'write';
        }
        return out;
    }

    _writeSync(it) {
        const fs = this.fs;
        let tmp = null, fd = null;
        try {
            if (!this._prepare(it)) { this._lose(it.meta && it.meta.trip, 0); return 'write'; }
            const gz = this.zlib.gzipSync(Buffer.from(it.text, 'utf8'), { level: 6 });
            const once = () => {
                if (!this._ensureRoomSync(gz.length)) throw codeErr('EFBIG', 'a segment bigger than the cap');
                tmp = this._p('tmp', it.name + '.' + this.pid + '.s');
                try { fd = fs.openSync(tmp, 'wx', FILE_MODE); } catch (e) {
                    if (!e || e.code !== 'EEXIST') throw e;
                    fs.unlinkSync(tmp);
                    fd = fs.openSync(tmp, 'wx', FILE_MODE);
                }
                writeAllSync(fs, fd, gz);
                fs.fsyncSync(fd);
                const f = fd;
                fd = null;
                fs.closeSync(f);
                fs.renameSync(tmp, this._p('q', it.name));
                tmp = null;
            };
            const clean = () => {
                if (fd !== null) { try { fs.closeSync(fd); } catch (e) { /* failing */ } fd = null; }
                if (tmp) { try { fs.unlinkSync(tmp); } catch (e) { /* failing */ } tmp = null; }
            };
            try { once(); } catch (e) {
                clean();
                if (!e || (e.code !== 'ENOSPC' && e.code !== 'EDQUOT')) throw e;
                this._shrinkCap(e.code);
                try { once(); } catch (e2) { clean(); throw e2; }
            }
            // the async write's own tmp file, if the exit caught it half way
            if (it.tmp) { try { fs.unlinkSync(it.tmp); } catch (e) { /* not there */ } it.tmp = null; }
            if (!this._q.some((x) => x.name === it.name)) insertByN(this._q, { name: it.name, n: it.n, trip: it.trip, seq: it.seq, bytes: gz.length, final: it.final });
            if (it.final) this._fin.add(it.n);
            return null;
        } catch (e) {
            if (fd !== null) { try { fs.closeSync(fd); } catch (x) { /* failing */ } }
            if (tmp) { try { fs.unlinkSync(tmp); } catch (x) { /* failing */ } }
            const why = e && (e.code === 'ENOSPC' || e.code === 'EDQUOT' || e.code === 'EFBIG') ? 'no_space' : 'write';
            this._lose(it.trip || (it.meta && it.meta.trip), 0);
            this._state = 'error';
            this._why = why;
            this._err('flush', e);
            return why;
        }
    }

    /* ---------------- the uploader's side ---------------- */

    /** The segments waiting in q/, oldest first: [{ name, n, trip, seq, bytes, final }] (copies). */
    list() {
        try { return this._q.map(copyEntry); } catch (e) { return []; }
    }

    /**
     * read(name, cb(err, buf)) -> also a Promise of { err, buf }: the gzip bytes of a waiting segment. err.code ENOENT
     * when it is not (or no longer: the ring took it) in q/, EINVAL for a name that is not a segment's.
     */
    read(name, cb) {
        return new Promise((resolve) => {
            const done = (err, buf) => {
                if (typeof cb === 'function') { try { cb(err, buf); } catch (e) { this._err('read callback', e); } }
                resolve({ err, buf });
            };
            try {
                if (!F.parseName(name)) { setImmediate(() => done(codeErr('EINVAL', 'not a segment name'))); return; }
                if (!this._q.some((x) => x.name === name)) { setImmediate(() => done(codeErr('ENOENT', 'not waiting'))); return; }
                this.fs.readFile(this._p('q', name), (err, buf) => done(err || null, err ? undefined : buf));
            } catch (e) { setImmediate(() => done(e)); }
        });
    }

    /**
     * markSent(name): the server has it (2xx): out of list() at once, counted, lastSentAt = now, then deleted.
     * A name not waiting (the ring took it meanwhile, or sent twice) changes nothing: false, no error.
     */
    markSent(name) {
        try {
            if (!F.parseName(name)) return Promise.resolve(false);
            const i = this._q.findIndex((x) => x.name === name);
            if (i < 0) return Promise.resolve(false);
            const e = this._q.splice(i, 1)[0];
            this._fin.delete(e.n);
            this._index.sent++;
            this._index.lastSentAt = this.now();
            this._saveIndex();
            this._changed();
            return call(this.fs, 'unlink', [this._p('q', name)]).then((r) => {
                if (r.err && r.err.code !== 'ENOENT') this._err('unlink', r.err);
                return true;
            });
        } catch (x) { this._err('markSent', x); return Promise.resolve(false); }
    }

    /** markBad(name, why): the server refused it for good: into bad/ (out of list() at once). */
    markBad(name, why) {
        try {
            if (!F.parseName(name)) return Promise.resolve(false);
            const i = this._q.findIndex((x) => x.name === name);
            if (i < 0) return Promise.resolve(false);
            const e = this._q.splice(i, 1)[0];
            insertByN(this._bad, e);
            const code = String(why === undefined || why === null ? '' : why).replace(/[^A-Za-z0-9_]/g, '').slice(0, 32) || '-';
            this._say('info', 'rec store: the server refused segment ' + e.n + ' for good (' + code + ')');
            this._saveIndex();
            this._changed();
            return call(this.fs, 'rename', [this._p('q', name), this._p('bad', name)]).then((r) => {
                if (!r.err) return true;
                const j = this._bad.indexOf(e);
                if (j >= 0) this._bad.splice(j, 1);
                this._fin.delete(e.n);
                if (r.err.code !== 'ENOENT') { this._err('markBad', r.err); return call(this.fs, 'unlink', [this._p('q', name)]).then(() => false); }
                return false;
            });
        } catch (x) { this._err('markBad', x); return Promise.resolve(false); }
    }

    /** onQueue(fn): fn() when a segment lands in q/ (and once after start when q/ is not empty). Returns an unsubscribe. */
    onQueue(fn) { return this._listen(this._queueFns, fn); }

    /** onChange(fn): fn() after anything stats() shows changed. Returns an unsubscribe. */
    onChange(fn) { return this._listen(this._changeFns, fn); }

    _listen(list, fn) {
        if (typeof fn !== 'function') return () => {};
        list.push(fn);
        return () => { const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); };
    }

    /**
     * stats() -> { state: 'off' | 'starting' | 'ok' | 'error', why: null | 'no_space' | 'write', ready, bytes, cap, capEff,
     *   segs, trips, unsentSegs, unsentBytes, sentSegs, badSegs, badBytes, lostSegs, lostBytes, lastSentAt, pending, car }
     */
    stats() {
        try {
            const all = this._q.concat(this._bad);
            const trips = new Set(all.map((e) => e.trip));
            const qb = sum(this._q), bb = sum(this._bad);
            return {
                state: this._state, why: this._why, ready: this._isReady,
                bytes: qb + bb, cap: this.cap, capEff: this._capEff,
                segs: all.length, trips: trips.size,
                unsentSegs: this._q.length, unsentBytes: qb,
                sentSegs: this._index.sent, badSegs: this._bad.length, badBytes: bb,
                lostSegs: this._index.lost.segs, lostBytes: this._index.lost.bytes,
                lastSentAt: this._index.lastSentAt,
                pending: this._pending.length + (this._job && !this._job.done ? 1 : 0),
                car: this.car
            };
        } catch (e) {
            return { state: 'error', why: 'write', ready: false, bytes: 0, cap: this.cap, capEff: this.cap, segs: 0, trips: 0, unsentSegs: 0, unsentBytes: 0,
                sentSegs: 0, badSegs: 0, badBytes: 0, lostSegs: 0, lostBytes: 0, lastSentAt: null, pending: 0, car: null };
        }
    }

    /**
     * wipe() -> Promise of { ok, error }: the owner's «Стереть всё». Drops what waits in memory, lets the write in
     * progress finish, then deletes everything in q/, bad/ and tmp/. car.json, server.json and the counters stay.
     */
    wipe() {
        try {
            if (this._wiping) return this._wiping;
            this._gen++;
            this._pending = [];
            const job = this._job;
            const run = async () => {
                if (this._started) await this.ready;
                if (job && job.promise) await job.promise;
                let failed = null;
                for (const sub of ['q', 'bad', 'tmp']) {
                    const d = await call(this.fs, 'readdir', [this._p(sub)]);
                    if (d.err) { if (d.err.code !== 'ENOENT') failed = d.err; continue; }
                    if (!Array.isArray(d.val)) continue;
                    for (const name of d.val) {
                        const r = await call(this.fs, 'unlink', [this._p(sub, name)]);
                        if (r.err && r.err.code !== 'ENOENT') failed = r.err;
                    }
                }
                this._q = [];
                this._bad = [];
                this._fin.clear();
                this._lostTrip.clear();
                this._index.lost = { segs: 0, bytes: 0 };
                this._capEff = this.cap;
                this._shrunk = null;
                if (this._state === 'error') { this._state = this._isReady ? 'ok' : this._state; this._why = null; }
                this._saveIndex();
                if (failed) { this._err('wipe', failed); return { ok: false, error: 'write' }; }
                this._say('info', 'rec store: wiped');
                return { ok: true, error: null };
            };
            this._wiping = run().then(null, (e) => { this._err('wipe', e); return { ok: false, error: 'write' }; }).then((r) => {
                this._wiping = null;
                this._changed();
                this._pump();
                return r;
            });
            return this._wiping;
        } catch (e) {
            this._err('wipe', e);
            return Promise.resolve({ ok: false, error: 'write' });
        }
    }
}

RecStore.DEFAULT_CAP = DEFAULT_CAP;
RecStore.MIN_CAP = MIN_CAP;
RecStore.RESERVE = RESERVE;
RecStore.MAX_PENDING = MAX_PENDING;
RecStore.CAP_BACK_MS = CAP_BACK_MS;
RecStore.SUBDIRS = SUBDIRS;
RecStore.writeFileAtomic = writeFileAtomic;
RecStore.writeFileAtomicSync = writeFileAtomicSync;
RecStore.TMP_SIBLING_RE = TMP_SIBLING_RE;

module.exports = RecStore;
