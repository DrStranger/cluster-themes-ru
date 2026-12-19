'use strict';
/**
 * password.js - the owner's password for the web page (Receiver 0.34.0): scrypt from Node's crypto, kept with its own
 * parameters in RECV_DATA/auth/owner.json, so a stronger target later rehashes it at the next good login.
 *
 *   const P = require('./password');
 *   const h = await P.hash(pass, params?)      -> { kdf, N, r, p, salt, hash }  (the password NFC-normalised first)
 *   await P.verify(pass, rec)                  -> true | false, the two hashes compared with crypto.timingSafeEqual
 *   P.rules(pass, user)                        -> null, or why a new password is refused: short, long, same_as_user,
 *                                                 control, encoding (U+FFFD: bytes that were not UTF-8), not_text
 *   const owner = new P.Owner(cfg, log);       the file (below); cfg needs data and now(), optionally scrypt (tests)
 *   await owner.open(env)                      reads it; on the very first start turns today's RECV_UI_USER and
 *                                              RECV_UI_PASS into it (auth_migrated), afterwards the file wins
 *   await owner.refresh()                      picks up a change the CLI (passwd.js) made: at most one stat per 2 s
 *   owner.gen()                                the generation sessions must carry (below)
 *
 * owner.json (0600, its folder data/auth 0700, written atomically through data/auth/tmp):
 *   { v: 1, user, kdf: 'scrypt', N, r, p, salt: base64 of 16 bytes, hash: base64 of 32 bytes,
 *     set: ms, gen: int, unlock: ms | 0, by: 'env' | 'cli' | 'rehash' }
 *   gen   every session carries the gen it was made under; a new gen (new password, --logout-all) ends all older ones.
 *         A new gen is max(old + 1, now), never a number an older file could have had.
 *   unlock a time newer than the last one seen clears the login blocks (passwd.js --unlock).
 *
 * scrypt: N=2^15, r=8, p=3, 32-byte key (OWASP's row for 32 MiB). maxmem is set from the parameters: Node's default
 * (32 MiB) refuses N=2^15 with r=8. A file is checked before it is used, so a tampered one cannot ask for a huge
 * hash: N a power of two from 2^14 (or the test target, when lower) to 2^16, r=8, p 1..4, salt 16 bytes, hash 32 bytes,
 * the user 1..64 characters without ':' or control characters. A file that fails is 'bad': every login fails until the
 * owner sets the password again with the CLI (auth_file_bad). Without a file and without RECV_UI_PASS the state is
 * 'none': every login fails without hashing.
 *
 * A file that is there but cannot be read (EACCES, EMFILE, EIO: a chmod, the root-run CLI before it hands the file
 * over, a moment without file descriptors) is not a broken one: auth_file_read {code} is logged once, the file is read
 * again at every refresh, and the last good record goes on for READ_GRACE_MS. After that, or with no good record (at
 * start), logins fail (state 'bad', why = the code) and gen() is null: no session is honoured and none is ended, so
 * they all work again as soon as the file can be read. Only a parse or bounds failure gives gen() -1. A data/auth that
 * cannot be used at all at start (open() throws) is the same through unusable(); login.js opens it again until it works.
 *
 * One writer at a time: the CLI's set, logoutAll and unlock and the receiver's rehash each read owner.json and write
 * it back while holding data/auth/lock (open 'wx', a random token inside), so a rehash can never put back a password
 * or a gen the CLI has just replaced (review SEC-1). The CLI waits for the lock up to LOCK.waitMs and breaks one older
 * than LOCK.staleMs (its writer died: every holder is done in well under a second); the receiver never waits and never
 * breaks one: its rehash is skipped (password_rehash {result: 'busy'}) and comes again at a later login. The
 * receiver's migration needs no lock: it links its file in only where none exists.
 *
 * Nothing here logs or returns the password, the salt or the hash.
 */
const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const Files = require('./files');
const Log = require('./log');

Log.allow(['by']);

const TARGET = Object.freeze({ N: 32768, r: 8, p: 3 });
const KEYLEN = 32;
const SALT_BYTES = 16;
const MAX_N = 65536;
const BY = new Set(['env', 'cli', 'rehash']);
const CHECK_EVERY_MS = 2000;
const READ_GRACE_MS = 10000;
const LOCK = Object.freeze({ waitMs: 20000, staleMs: 15000, pollMs: 25 });

const nfc = (s) => String(s).normalize('NFC');
const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest();
const silent = { info() {}, warn() {}, error() {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The parameters new hashes get: cfg.scrypt in tests (small, fast), else TARGET. */
function targetOf(cfg) {
    const s = cfg && cfg.scrypt;
    if (s && typeof s === 'object') return { N: s.N, r: s.r, p: s.p };
    return { N: TARGET.N, r: TARGET.r, p: TARGET.p };
}

/** The lock's times: LOCK, with cfg.lock's numbers over it (tests: a short wait). */
function lockOf(cfg) {
    const o = Object.assign({}, LOCK);
    const s = cfg && cfg.lock;
    if (s && typeof s === 'object') Object.keys(LOCK).forEach((k) => { if (typeof s[k] === 'number' && s[k] >= 0) o[k] = s[k]; });
    return o;
}

/** The smallest N a file may carry: 2^14, or the target when that is lower (tests). */
function minN(target) {
    return Math.min(16384, target.N);
}

/** scrypt's own memory need (OpenSSL: 128*r*(N+2) for V plus 128*r*p for B) and 1 MiB of room. */
function maxmem(N, r, p) {
    return 128 * r * (N + 2 + p) + 1024 * 1024;
}

function scrypt(pass, salt, params) {
    return new Promise((resolve, reject) => {
        crypto.scrypt(Buffer.from(nfc(pass), 'utf8'), salt, KEYLEN,
            { N: params.N, r: params.r, p: params.p, maxmem: maxmem(params.N, params.r, params.p) },
            (e, key) => (e ? reject(e) : resolve(key)));
    });
}

/** A new hash of pass with a fresh random salt. */
async function hash(pass, params) {
    const pr = params || TARGET;
    const salt = crypto.randomBytes(SALT_BYTES);
    const key = await scrypt(pass, salt, pr);
    return { kdf: 'scrypt', N: pr.N, r: pr.r, p: pr.p, salt: salt.toString('base64'), hash: key.toString('base64') };
}

/** pass against a checked record (validRecord): the same derivation, compared in constant time. */
async function verify(pass, rec) {
    const key = await scrypt(typeof pass === 'string' ? pass : '', Buffer.from(rec.salt, 'base64'), rec);
    const want = Buffer.from(rec.hash, 'base64');
    if (key.length !== want.length) return false;
    return crypto.timingSafeEqual(key, want);
}

/** A record hashed below the target is rehashed at the next good login. */
function needsRehash(rec, target) {
    return rec.N < target.N || rec.p < target.p || rec.r !== target.r;
}

/** A login name: 1..64 characters, no ':' (it once went into Basic), no control characters. */
function validUser(u) {
    return typeof u === 'string' && u.length >= 1 && u.length <= 64 && u.indexOf(':') < 0 && !/[\u0000-\u001f\u007f]/.test(u);
}

/** Why a new password is refused, or null. Lengths count the NFC form. */
function rules(pass, user) {
    if (typeof pass !== 'string') return 'not_text';
    const s = nfc(pass);
    if (s.length < 12) return 'short';
    if (s.length > 256) return 'long';
    if (/[\u0000-\u001f\u007f]/.test(s)) return 'control';
    if (s.indexOf('\ufffd') >= 0) return 'encoding';
    if (typeof user === 'string' && s === nfc(user)) return 'same_as_user';
    return null;
}

function b64Len(s, n) {
    if (typeof s !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return false;
    const b = Buffer.from(s, 'base64');
    return b.length === n && b.toString('base64') === s;
}

const isPow2 = (n) => Number.isSafeInteger(n) && n > 1 && (n & (n - 1)) === 0;
const isTime = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;

/** A clean copy of a parsed owner.json, or null when anything is off (the bounds above). */
function validRecord(o, target) {
    const t = target || TARGET;
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    if (o.v !== 1 || o.kdf !== 'scrypt' || !validUser(o.user)) return null;
    if (!isPow2(o.N) || o.N < minN(t) || o.N > MAX_N) return null;
    if (o.r !== 8 || !Number.isSafeInteger(o.p) || o.p < 1 || o.p > 4) return null;
    if (!b64Len(o.salt, SALT_BYTES) || !b64Len(o.hash, KEYLEN)) return null;
    if (!isTime(o.set) || !Number.isSafeInteger(o.gen) || o.gen < 1 || !isTime(o.unlock) || !BY.has(o.by)) return null;
    return { v: 1, user: o.user, kdf: 'scrypt', N: o.N, r: o.r, p: o.p, salt: o.salt, hash: o.hash, set: o.set, gen: o.gen, unlock: o.unlock, by: o.by };
}

/** The next generation: always above the old one and above any an older file could have had. */
function nextGen(prev, now) {
    return Math.max((Number.isSafeInteger(prev) ? prev : 0) + 1, Math.floor(now));
}

/** The owner's file. Used by the receiver (open, refresh, verify, rehash) and by the CLI (set, logoutAll, unlock). */
class Owner {
    constructor(cfg, log) {
        this.cfg = cfg;
        this.log = log || silent;
        this.target = targetOf(cfg);
        this.dir = path.join(cfg.data, 'auth');
        this.file = path.join(this.dir, 'owner.json');
        this.tmp = path.join(this.dir, 'tmp');
        this.lockFile = path.join(this.dir, 'lock');
        this.lockOpt = lockOf(cfg);
        this.rec = null;
        this.state = 'none';          // 'ok' | 'none' (no file) | 'bad' (unreadable or out of bounds)
        this.why = '';
        this.sig = '';
        this.checkedAt = -Infinity;
        this.readErr = '';            // the errno of the read that failed, '' after a good one
        this.readErrAt = 0;           // when that run of failed reads began
        this.chownTo = null;          // { uid, gid }: the CLI run as root hands each new file over before it is renamed in
    }

    _now() { return this.cfg.now(); }

    /** data/auth 0700 and its tmp folder. */
    async ensureDir() {
        await Files.mkdirs(this.tmp);
        await fsp.chmod(this.dir, Files.DIR_MODE);
        await fsp.chmod(this.tmp, Files.DIR_MODE);
    }

    async _sig() {
        try {
            const st = await fsp.stat(this.file);
            return st.ino + ':' + st.size + ':' + st.mtimeMs;
        } catch (e) { return ''; }
    }

    /**
     * Reads owner.json into rec/state. A looser mode than 0600 is tightened. sig (what refresh compares) is taken
     * before the read but kept only when the read worked; a read that fails: _unreadable().
     */
    async read() {
        let raw = null;
        const sig = await this._sig();
        try { raw = await fsp.readFile(this.file, 'utf8'); } catch (e) {
            const code = String(e && e.code || 'read');
            if (code !== 'ENOENT') return this._unreadable(code);
        }
        this.sig = sig;
        this.readErr = '';
        if (raw === null) {
            this.rec = null;
            this.state = 'none';
            this.why = '';
            return this.state;
        }
        let o = null;
        try { o = JSON.parse(raw); } catch (e) { o = null; }
        const rec = validRecord(o, this.target);
        this.rec = rec;
        this.state = rec ? 'ok' : 'bad';
        this.why = rec ? '' : (o ? 'bounds' : 'parse');
        if (rec) {
            try {
                const st = await fsp.stat(this.file);
                if ((st.mode & 0o077) !== 0) await fsp.chmod(this.file, Files.FILE_MODE);
            } catch (e) { /* it was just read; a race with the CLI is harmless */ }
        }
        return this.state;
    }

    /**
     * The file is there but the read failed. sig stays the last good read's, so every refresh reads it again until one
     * succeeds (a chmod back changes neither size nor mtime). The last good record goes on for READ_GRACE_MS from the
     * first failure; then, or without one, the state is 'bad' with why = the code (gen() null).
     */
    _unreadable(code) {
        const now = this._now();
        if (!this.readErr) {
            this.readErr = code;
            this.readErrAt = now;
            this.log.error('auth_file_read', { code });
        }
        if (this.state === 'ok' && this.rec && now - this.readErrAt < READ_GRACE_MS) return this.state;
        this.rec = null;
        this.state = 'bad';
        this.why = code;
        return this.state;
    }

    /**
     * data/auth itself could not be used at start (open() threw: EACCES on a folder root owns, EPERM on its chmod):
     * like a file that cannot be read with no good record, state 'bad' with why = the code and gen() null, so the page
     * says so (login.js 'unreadable') and no session is honoured or ended. login.js calls open() again until it works.
     */
    unusable(code) {
        if (!this.readErr) this.readErrAt = this._now();
        this.readErr = code;
        this.rec = null;
        this.state = 'bad';
        this.why = code;
    }

    /**
     * At start: the file wins when it is there. Without one, RECV_UI_PASS (12..256 characters, the rule config.js
     * had) and RECV_UI_USER (default 'owner') become the file once. -> the state.
     */
    async open(env) {
        await this.ensureDir();
        await Files.clearTmp(this.tmp);
        await this.read();
        const e = env || {};
        const envPass = e.RECV_UI_PASS === undefined || e.RECV_UI_PASS === null ? '' : String(e.RECV_UI_PASS);
        this.checkedAt = this._now();
        if (this.state === 'ok') {
            if (envPass) this.log.warn('auth_env_ignored', {});
            return this.state;
        }
        if (this.state === 'bad') {
            if (!this.readErr) this.log.error('auth_file_bad', { reason: this.why });
            return this.state;
        }
        if (!envPass) {
            this.log.warn('auth_not_set', {});
            return this.state;
        }
        if (envPass.length < 12 || envPass.length > 256) {
            this.log.error('auth_env_bad', { n: envPass.length });
            return this.state;
        }
        const user = e.RECV_UI_USER === undefined || e.RECV_UI_USER === null || e.RECV_UI_USER === '' ? 'owner' : nfc(e.RECV_UI_USER);
        if (!validUser(user)) {
            this.log.error('auth_env_bad', { reason: 'user' });
            return this.state;
        }
        const h = await hash(envPass, this.target);
        const now = this._now();
        const rec = Object.assign({ v: 1, user }, h, { set: now, gen: nextGen(0, now), unlock: 0, by: 'env' });
        const made = await this._create(rec);
        await this.read();
        if (made) this.log.info('auth_migrated', { by: 'env' });
        return this.state;
    }

    /**
     * data/auth/lock (the header): wait (the CLI) waits up to lockOpt.waitMs and breaks a lock older than
     * lockOpt.staleMs; without wait (the receiver) one try. -> the token, or null when another writer holds it.
     */
    async _lock(wait) {
        const t0 = Date.now();
        const tok = process.pid + '.' + crypto.randomBytes(8).toString('hex');
        for (;;) {
            let fh = null;
            try { fh = await fsp.open(this.lockFile, 'wx', Files.FILE_MODE); } catch (e) {
                if (!e || e.code !== 'EEXIST') throw e;
            }
            if (fh) {
                try { await fh.writeFile(tok + '\n'); } catch (e) {
                    await fh.close().catch(() => {});
                    await fsp.unlink(this.lockFile).catch(() => {});
                    throw e;
                }
                await fh.close();
                return tok;
            }
            if (!wait) return null;
            let st = null;
            try { st = await fsp.stat(this.lockFile); } catch (e) {
                if (e && e.code === 'ENOENT') continue;          // just let go: try again at once
                throw e;
            }
            if (Date.now() - st.mtimeMs > this.lockOpt.staleMs) {
                await fsp.unlink(this.lockFile).catch(() => {});
                this.log.warn('auth_lock_stale', {});
                continue;
            }
            if (Date.now() - t0 >= this.lockOpt.waitMs) return null;
            await sleep(this.lockOpt.pollMs);
        }
    }

    /** Lets the lock go: only when it still holds this token (a lock broken as stale is another writer's now). */
    async _unlock(tok) {
        try {
            if ((await fsp.readFile(this.lockFile, 'utf8')).trim() === tok) await fsp.unlink(this.lockFile);
        } catch (e) { /* gone already */ }
    }

    /** fn() under the lock, waiting for it (the CLI). Throws code 'busy' when another writer kept it all along. */
    async _locked(fn) {
        const tok = await this._lock(true);
        if (!tok) throw Object.assign(new Error('busy'), { code: 'busy' });
        try { return await fn(); } finally { await this._unlock(tok); }
    }

    /**
     * rec into owner.json through a file in data/auth/tmp: 0600, handed to chownTo (the CLI run as root) while it is
     * still the tmp file, fsync, then link() (exclusive: fails on an existing name) or rename(), then the folder's fsync.
     * -> false when exclusive and an owner.json is already there.
     */
    async _put(rec, exclusive) {
        const tmp = path.join(this.tmp, 'o.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp');
        let fh = null;
        try {
            fh = await fsp.open(tmp, 'wx', Files.FILE_MODE);
            await fh.writeFile(JSON.stringify(rec) + '\n');
            if (this.chownTo) await fh.chown(this.chownTo.uid, this.chownTo.gid).catch(() => {});    // best effort, as before
            await fh.sync();
            await fh.close();
            fh = null;
            if (exclusive) {
                try { await fsp.link(tmp, this.file); } catch (e) {
                    if (e && e.code === 'EEXIST') return false;
                    throw e;
                }
            } else await fsp.rename(tmp, this.file);
            await Files.fsyncDir(this.dir);
            return true;
        } finally {
            if (fh) await fh.close().catch(() => {});
            await fsp.unlink(tmp).catch(() => {});
        }
    }

    /** Writes rec only when no owner.json exists yet. -> true when it wrote. */
    async _create(rec) {
        return this._put(rec, true);
    }

    /** Replaces owner.json atomically (0600). */
    async write(rec) {
        await this.ensureDir();
        await this._put(rec, false);
        this.rec = rec;
        this.state = 'ok';
        this.why = '';
        this.readErr = '';
        this.sig = await this._sig();
    }

    /**
     * Looks at the file again when the last look is 2 s old. -> null when nothing changed, else
     * { gen: true when the generation changed, unlocked: true when a newer unlock came, state }.
     */
    async refresh(force) {
        const now = this._now();
        if (!force && now - this.checkedAt < CHECK_EVERY_MS) return null;
        this.checkedAt = now;
        const sig = await this._sig();
        if (sig === this.sig) return null;
        const before = this.rec;
        const was = this.state;
        await this.read();
        const after = this.rec;
        if (this.readErr && after === before && this.state === was) return null;     // still unreadable: nothing new yet
        const out = {
            gen: (before ? before.gen : 0) !== (after ? after.gen : 0),
            unlocked: !!(after && after.unlock && (!before || after.unlock > before.unlock)),
            state: this.state
        };
        if (this.state === 'ok') this.log.info('auth_file_changed', { by: after.by, result: out.gen ? 'gen' : 'same_gen' });
        else if (this.state === 'bad') this.log.error('auth_file_bad', { reason: this.why });
        else this.log.warn('auth_not_set', {});
        return out;
    }

    /**
     * The generation sessions must carry: the file's, 0 without one, -1 when it is broken (no session matches), null
     * while it cannot be read (unknown for now: login.js then honours no session and ends none).
     */
    gen() {
        if (this.state === 'ok' && this.rec) return this.rec.gen;
        if (this.state !== 'bad') return 0;
        return this.readErr ? null : -1;
    }

    user() { return this.rec ? this.rec.user : ''; }

    /**
     * user and pass against the file. The password is always hashed, also for a wrong user, so the time does not tell
     * which one was wrong; the user is compared in constant time (both hashed to 32 bytes first).
     * -> { ok, rehash, rec } (rehash: the record is below the target; rec: the record it was checked against, the one
     * held when the hashing began). Without a good file: { ok: false, rec: null } at once.
     * owner.json may change while scrypt runs (passwd.js, then refresh()): the answer is about rec only, so the caller
     * asks holds(rec) before it trusts it, and mints a session under rec.gen, never under a gen read afterwards.
     */
    async verify(user, pass) {
        const rec = this.rec;
        if (this.state !== 'ok' || !rec) return { ok: false, rehash: false, rec: null };
        const passOk = await verify(pass, rec);
        const userOk = crypto.timingSafeEqual(sha256(nfc(typeof user === 'string' ? user : '')), sha256(rec.user));
        const ok = userOk && passOk;
        return { ok, rehash: ok && needsRehash(rec, this.target), rec };
    }

    /**
     * The file still holds the password of rec (the same user, salt, hash and gen; a newer unlock does not matter), so
     * a verify() against rec still decides a login. False without a good file.
     */
    holds(rec) {
        const cur = this.state === 'ok' ? this.rec : null;
        return !!(rec && cur && cur.user === rec.user && cur.salt === rec.salt && cur.hash === rec.hash && cur.gen === rec.gen);
    }

    /**
     * After a good login below the target: the same password under the target's parameters, gen unchanged. Written
     * only when the file still holds the record that was verified (verified: verify()'s rec; the CLI may have changed
     * the file, and the receiver its record, in between), checked and written under the lock, so the CLI cannot land
     * between the check and the rename. The lock held by another writer: skipped (a later login rehashes).
     */
    async rehash(pass, verified) {
        const old = verified || this.rec;
        if (!old) return false;
        const h = await hash(pass, this.target);
        const tok = await this._lock(false);
        if (!tok) {
            this.log.info('password_rehash', { result: 'busy' });
            return false;
        }
        try {
            let cur = null;
            try { cur = validRecord(JSON.parse(await fsp.readFile(this.file, 'utf8')), this.target); } catch (e) { cur = null; }
            if (!cur || cur.user !== old.user || cur.salt !== old.salt || cur.hash !== old.hash || cur.gen !== old.gen) return false;
            await this.write(Object.assign({}, cur, h, { by: 'rehash' }));
        } finally { await this._unlock(tok); }
        this.log.info('password_rehashed', {});
        return true;
    }

    /*
     * ---------------- the CLI's operations (passwd.js): each reads the file and writes it under the lock ----------------
     * (code 'busy' when another writer kept the lock for LOCK.waitMs)
     */

    /** A new password (rules() checked by the caller too): new salt, new gen (ends every session), and an unlock. */
    async set(user, pass) {
        const why = rules(pass, user);
        if (why) throw Object.assign(new Error(why), { code: why });
        if (!validUser(user)) throw Object.assign(new Error('user'), { code: 'user' });
        await this.ensureDir();
        const h = await hash(pass, this.target);
        return this._locked(async () => {
            await this.read();
            const now = this._now();
            const prev = this.state === 'ok' ? this.rec.gen : 0;
            const rec = Object.assign({ v: 1, user: nfc(user) }, h, { set: now, gen: nextGen(prev, now), unlock: now, by: 'cli' });
            await this.write(rec);
            return rec;
        });
    }

    /** No good file: code not_set or bad (asked before the lock too, so a fresh folder is refused, not made). */
    async _needFile() {
        await this.read();
        if (this.state !== 'ok') throw Object.assign(new Error('not_set'), { code: this.state === 'bad' ? 'bad' : 'not_set' });
    }

    /** Ends every session; the password stays. */
    async logoutAll() {
        await this._needFile();
        return this._locked(async () => {
            await this._needFile();
            const rec = Object.assign({}, this.rec, { gen: nextGen(this.rec.gen, this._now()) });
            await this.write(rec);
            return rec;
        });
    }

    /** Clears the login blocks (the receiver sees the newer unlock within 2 s). */
    async unlock() {
        await this._needFile();
        return this._locked(async () => {
            await this._needFile();
            const rec = Object.assign({}, this.rec, { unlock: Math.max(this._now(), this.rec.unlock + 1) });
            await this.write(rec);
            return rec;
        });
    }

    /** What --status prints: never the salt or the hash. */
    status() {
        const r = this.rec;
        if (!r) return { state: this.state, why: this.why };
        return { state: this.state, user: r.user, set: r.set, N: r.N, r: r.r, p: r.p, gen: r.gen, unlock: r.unlock, by: r.by };
    }
}

module.exports = { hash, verify, rules, validUser, validRecord, needsRehash, nextGen, targetOf, lockOf, maxmem, Owner, TARGET, KEYLEN, READ_GRACE_MS, LOCK };
