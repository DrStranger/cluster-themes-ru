'use strict';
/**
 * session.js - the owner's sessions on the web page (Receiver 0.34.0): opaque random ids in a cookie, the records on
 * the server only.
 *
 *   const S = require('./session');
 *   const sessions = new S.Sessions(cfg, log);   cfg needs data and now(); optional cfg.session (tests: shorter
 *                                                 lives) and cfg.cookieInsecure (tests over plain http only)
 *   await sessions.load()
 *   const m = await sessions.mint({ gen, ua })   -> { sid, csrf, rec, cookie }       at a login (always a new id)
 *   const c = await sessions.check(sid, gen)     -> { state: 'ok', rec, cookies: [] | [the rotated id's cookie] }
 *                                                 | { state: 'unknown' | 'expired' | 'changed' }
 *   await sessions.drop(sid) / dropRec(rec) / dropAll()
 *   sessions.maybeSave()                         every minute: the last-seen times, at most every 10 min
 *
 * The cookie: __Host-cc_sid=<43 base64url characters: 32 random bytes, or a rotation's HMAC>; Path=/; Max-Age;
 * HttpOnly; Secure; SameSite=Strict. The __Host- prefix keeps a sibling subdomain from planting or overwriting it.
 * Only sha256(sid) is kept, in memory and in data/auth/sessions.json (0600, atomic, one write at a time), so a deploy
 * does not log the owner out and a leaked backup cannot be replayed. No IP is kept; ua is a coarse device label (deviceLabel).
 *
 * Lives (owner's decision, PLAN D9): 30 days without a visit, 90 days at most from the login. The first request
 * 24 h after the last rotation gets a new id (same record, same CSRF token); the previous id still works for 120 s,
 * so requests already on their way do not fail, and each of them gets the new id's cookie again: the one answer that
 * carried it may never have arrived (a dropped connection, a cancelled tile or fetch). The new id is an HMAC of the
 * previous one under a key this process made at start, so it can be given again while only hashes are kept; after
 * a restart inside those 120 s the previous id moves on to another new id, within the same 120 s.
 * Max-Age = min(idle, what is left of the 90 days). At most 20
 * sessions: a new login pushes out the one seen longest ago. A session made under another gen (password.js) is
 * 'changed' and dropped. All times come from cfg.now().
 *
 * sessions.json: { v: 1, list: [{ h, ph, pu, csrf, gen, created, seen, rot, ua }] }  (h, ph: sha256 hex of the id and
 * of the previous id, pu: until when the previous one works). A broken file is set aside as
 * sessions.json.broken-<ms> (sessions_broken) and everyone logs in again. A file that is there but cannot be read
 * (EACCES, EIO) is not an empty list: load() rejects, and until a load goes through save() writes nothing, so a list
 * that was never read cannot cut the file (login.js holds every login until then, review R034B-1).
 */
const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const Files = require('./files');

const DAY = 86400000;
const LIFE = Object.freeze({ idleMs: 30 * DAY, absMs: 90 * DAY, rotateMs: DAY, graceMs: 120000, max: 20, flushMs: 10 * 60000 });
const PRE_MAX_AGE_S = 3600;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const silent = { info() {}, warn() {}, error() {} };

const sha256hex = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** 32 random bytes as 43 base64url characters: a session id, a CSRF token, a login form token. */
function token() {
    return crypto.randomBytes(32).toString('base64url');
}

/** Two tokens equal, in constant time. Anything that is not a well-formed token is never equal. */
function tokenEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || !TOKEN_RE.test(a) || !TOKEN_RE.test(b)) return false;
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** The lives: LIFE, with cfg.session's numbers over it (tests). */
function lifeOf(cfg) {
    const o = Object.assign({}, LIFE);
    const s = cfg && cfg.session;
    if (s && typeof s === 'object') Object.keys(LIFE).forEach((k) => { if (typeof s[k] === 'number' && s[k] >= 0) o[k] = s[k]; });
    return o;
}

/** The cookie names: __Host-cc_sid / __Host-cc_pre; cc_sid / cc_pre without Secure when cfg.cookieInsecure (tests). */
function names(cfg) {
    const insecure = !!(cfg && cfg.cookieInsecure);
    return { sid: insecure ? 'cc_sid' : '__Host-cc_sid', pre: insecure ? 'cc_pre' : '__Host-cc_pre', secure: !insecure };
}

/** A Cookie header -> { name: value }; the first of a repeated name wins. */
function parseCookies(header) {
    const out = Object.create(null);
    const h = Array.isArray(header) ? header.join('; ') : header;
    if (typeof h !== 'string' || h.length > 8192) return out;
    h.split(';').forEach((part) => {
        const i = part.indexOf('=');
        if (i < 1) return;
        const k = part.slice(0, i).trim();
        if (!k || k in out) return;
        out[k] = part.slice(i + 1).trim();
    });
    return out;
}

/** A Set-Cookie value: always Path=/, HttpOnly, SameSite=Strict; Secure unless the names say otherwise. */
function cookie(nm, name, value, maxAgeS) {
    return name + '=' + value + '; Path=/; Max-Age=' + Math.max(0, Math.floor(maxAgeS)) + '; HttpOnly' + (nm.secure ? '; Secure' : '') + '; SameSite=Strict';
}

/**
 * A coarse device label from a User-Agent, for the session list and the Telegram note on a new login: the kind of
 * device and the browser, never a version or anything finer.
 */
function deviceLabel(ua) {
    const s = typeof ua === 'string' ? ua.slice(0, 512) : '';
    const dev = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android' : /Macintosh|Mac OS X/.test(s) ? 'Mac'
        : /Windows/.test(s) ? 'Windows' : /Linux|X11/.test(s) ? 'Linux' : '';
    const br = /YaBrowser/.test(s) ? 'Yandex' : /Edg(e|A|iOS)?\//.test(s) ? 'Edge' : /Firefox|FxiOS/.test(s) ? 'Firefox'
        : /OPR\/|Opera/.test(s) ? 'Opera' : /Chrome|CriOS/.test(s) ? 'Chrome' : /Safari/.test(s) ? 'Safari' : '';
    const label = [dev, br].filter(Boolean).join(' · ');
    return label || 'unknown';
}

/** One stored record, checked; null when anything is off. */
function cleanRec(r) {
    if (!r || typeof r !== 'object') return null;
    const num = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
    if (!HEX64.test(r.h) || !(r.ph === '' || HEX64.test(r.ph)) || !num(r.pu) || !TOKEN_RE.test(r.csrf)) return null;
    if (!Number.isSafeInteger(r.gen) || !num(r.created) || !num(r.seen) || !num(r.rot)) return null;
    return { h: r.h, ph: r.ph, pu: r.pu, csrf: r.csrf, gen: r.gen, created: r.created, seen: r.seen, rot: r.rot, ua: typeof r.ua === 'string' ? r.ua.slice(0, 40) : '' };
}

class Sessions {
    constructor(cfg, log) {
        this.cfg = cfg;
        this.log = log || silent;
        this.life = lifeOf(cfg);
        this.names = names(cfg);
        this.dir = path.join(cfg.data, 'auth');
        this.file = path.join(this.dir, 'sessions.json');
        this.tmp = path.join(this.dir, 'tmp');
        this.recs = new Set();
        this.byH = new Map();         // sha256(sid) -> rec
        this.byPh = new Map();        // sha256(previous sid) -> rec, while its 120 s run
        this.saving = Promise.resolve();
        this.loadFailed = false;      // a load() that did not go through: save() refuses (sessions_save {code: 'not_loaded'})
        this.dirty = false;
        this.savedAt = 0;
        this.rotKey = crypto.randomBytes(32);   // memory only: the ids rotations give (_rotated)
    }

    /** The id a rotation of sid at time rot gives: HMAC-SHA256 under rotKey, 43 base64url characters like token(). */
    _rotated(sid, rot) {
        return crypto.createHmac('sha256', this.rotKey).update(sid + '\u0000' + rot).digest('base64url');
    }

    _now() { return this.cfg.now(); }

    _add(rec) {
        this.recs.add(rec);
        this.byH.set(rec.h, rec);
        if (rec.ph) this.byPh.set(rec.ph, rec);
    }

    _remove(rec) {
        this.recs.delete(rec);
        if (this.byH.get(rec.h) === rec) this.byH.delete(rec.h);
        if (rec.ph && this.byPh.get(rec.ph) === rec) this.byPh.delete(rec.ph);
    }

    _expired(rec, now) {
        return now - rec.seen > this.life.idleMs || now - rec.created > this.life.absMs;
    }

    /**
     * Reads sessions.json; drops the expired; a broken file is set aside. Rejects (and save() then refuses) when the
     * folder or a file that is there cannot be read: only a missing file is an empty list.
     */
    async load() {
        this.loadFailed = true;
        await Files.mkdirs(this.tmp);
        await fsp.chmod(this.dir, Files.DIR_MODE).catch(() => {});
        let raw = null;
        try { raw = await fsp.readFile(this.file, 'utf8'); } catch (e) {
            if (!e || e.code !== 'ENOENT') throw e;
        }
        this.recs = new Set();
        this.byH = new Map();
        this.byPh = new Map();
        this.loadFailed = false;
        if (raw === null) return this;
        let d = null;
        try { d = JSON.parse(raw); } catch (e) { d = null; }
        if (!d || d.v !== 1 || !Array.isArray(d.list)) {
            const aside = this.file + '.broken-' + this._now();
            await fsp.rename(this.file, aside).catch(() => {});
            this.log.error('sessions_broken', { name: path.basename(aside) });
            return this;
        }
        const now = this._now();
        d.list.map(cleanRec).filter((r) => r && !this._expired(r, now)).slice(0, this.life.max).forEach((r) => this._add(r));
        return this;
    }

    /**
     * sessions.json written atomically, one write at a time. Rejects when the write fails (also logged), and after a
     * load() that did not go through (code 'not_loaded': the file is left as it is).
     */
    save() {
        const next = this.saving.then(async () => {
            if (this.loadFailed) throw Object.assign(new Error('not loaded'), { code: 'not_loaded' });
            await Files.mkdirs(this.tmp);
            const list = Array.from(this.recs).map((r) => ({ h: r.h, ph: r.ph, pu: r.pu, csrf: r.csrf, gen: r.gen, created: r.created, seen: r.seen, rot: r.rot, ua: r.ua }));
            await Files.writeAtomic(this.file, JSON.stringify({ v: 1, list }), this.tmp);
        });
        this.saving = next.catch((e) => { this.log.error('sessions_save', { code: String(e && e.code || 'error') }); });
        this.savedAt = this._now();
        this.dirty = false;
        return next;
    }

    async _saveQuiet() {
        try { await this.save(); } catch (e) { /* logged by save(); the session still works in memory */ }
    }

    /** The last-seen times, when they changed and the last save is 10 min old (called every minute). */
    maybeSave() {
        if (this.dirty && this._now() - this.savedAt >= this.life.flushMs) return this._saveQuiet();
        return Promise.resolve();
    }

    /** The sid cookie for rec: Max-Age is the shorter of the idle life and what is left of the absolute one. */
    cookie(sid, rec) {
        const now = this._now();
        const left = Math.min(this.life.idleMs, rec.created + this.life.absMs - now);
        return cookie(this.names, this.names.sid, sid, left / 1000);
    }

    /** The login form's token cookie (1 h). */
    preCookie(tok) {
        return cookie(this.names, this.names.pre, tok, PRE_MAX_AGE_S);
    }

    /** A cookie that removes 'sid' or 'pre'. */
    clearCookie(which) {
        return cookie(this.names, which === 'pre' ? this.names.pre : this.names.sid, '', 0);
    }

    /** A new session (a login): new id, new CSRF token. The one seen longest ago goes when there are more than max. */
    async mint(o) {
        const now = this._now();
        const sid = token();
        const rec = { h: sha256hex(sid), ph: '', pu: 0, csrf: token(), gen: o && Number.isSafeInteger(o.gen) ? o.gen : 0, created: now, seen: now, rot: now, ua: deviceLabel(o && o.ua) };
        this._add(rec);
        while (this.recs.size > this.life.max) {
            let old = null;
            this.recs.forEach((r) => { if (!old || r.seen < old.seen) old = r; });
            this._remove(old);
        }
        await this._saveQuiet();
        return { sid, csrf: rec.csrf, rec, cookie: this.cookie(sid, rec) };
    }

    /** The record of a sid: by its own hash, or by the previous one while its grace runs. -> { rec, prev } or null. */
    _find(sid) {
        if (typeof sid !== 'string' || !TOKEN_RE.test(sid)) return null;
        const h = sha256hex(sid);
        const rec = this.byH.get(h);
        if (rec && crypto.timingSafeEqual(Buffer.from(rec.h, 'hex'), Buffer.from(h, 'hex'))) return { rec, prev: false };
        const old = this.byPh.get(h);
        if (old && old.ph && crypto.timingSafeEqual(Buffer.from(old.ph, 'hex'), Buffer.from(h, 'hex'))) {
            if (this._now() <= old.pu) return { rec: old, prev: true };
            this.byPh.delete(h);
        }
        return null;
    }

    /**
     * A request's sid under the current gen. 'ok' marks it seen and, 24 h after the last rotation, gives it a new id
     * (the cookie in .cookies; the old id works 120 s more). A request on the previous id within those 120 s gets the
     * same new id's cookie again; it never starts another rotation and never makes the 120 s longer.
     */
    async check(sid, gen) {
        const f = this._find(sid);
        if (!f) return { state: 'unknown' };
        const rec = f.rec;
        const now = this._now();
        if (rec.gen !== gen) {
            this._remove(rec);
            await this._saveQuiet();
            return { state: 'changed' };
        }
        if (this._expired(rec, now)) {
            this._remove(rec);
            await this._saveQuiet();
            return { state: 'expired' };
        }
        rec.seen = now;
        this.dirty = true;
        if (f.prev) {
            const again = this._rotated(sid, rec.rot);
            const h = sha256hex(again);
            if (h !== rec.h) {
                // made by an earlier process (a restart since the rotation): that id cannot be made again, so a new
                // one takes its place. A request on the previous id after the restart means the browser never stored it
                this.byH.delete(rec.h);
                rec.h = h;
                this.byH.set(h, rec);
                await this._saveQuiet();
            }
            return { state: 'ok', rec, cookies: [this.cookie(again, rec)] };
        }
        if (now - rec.rot < this.life.rotateMs) return { state: 'ok', rec, cookies: [] };
        const fresh = this._rotated(sid, now);
        if (rec.ph) this.byPh.delete(rec.ph);
        this.byH.delete(rec.h);
        rec.ph = rec.h;
        rec.pu = now + this.life.graceMs;
        rec.h = sha256hex(fresh);
        rec.rot = now;
        this.byH.set(rec.h, rec);
        this.byPh.set(rec.ph, rec);
        await this._saveQuiet();
        return { state: 'ok', rec, cookies: [this.cookie(fresh, rec)] };
    }

    /** Ends the session of this sid (its current or previous id). -> true when there was one. */
    async drop(sid) {
        const f = this._find(sid);
        if (!f) return false;
        return this.dropRec(f.rec);
    }

    async dropRec(rec) {
        if (!rec || !this.recs.has(rec)) return false;
        this._remove(rec);
        await this._saveQuiet();
        return true;
    }

    /** Ends every session. -> how many there were. */
    async dropAll() {
        const n = this.recs.size;
        this.recs = new Set();
        this.byH = new Map();
        this.byPh = new Map();
        await this._saveQuiet();
        return n;
    }

    /** Drops the expired ones and those of another gen (called every minute). -> how many went. */
    async prune(gen) {
        const now = this._now();
        let n = 0;
        Array.from(this.recs).forEach((r) => { if (this._expired(r, now) || (gen !== undefined && r.gen !== gen)) { this._remove(r); n++; } });
        if (n) await this._saveQuiet();
        return n;
    }

    /** [{ ua, created, seen }] of the live sessions of gen, newest first (for --status and a later sessions list). */
    list(gen) {
        const now = this._now();
        return Array.from(this.recs).filter((r) => r.gen === gen && !this._expired(r, now))
            .sort((a, b) => b.seen - a.seen).map((r) => ({ ua: r.ua, created: r.created, seen: r.seen }));
    }

    /** How many live sessions of gen a sessions.json holds, read only (the CLI; it never writes this file). */
    static async peek(cfg, gen) {
        const s = new Sessions(cfg, silent);
        let d = null;
        try { d = JSON.parse(await fsp.readFile(s.file, 'utf8')); } catch (e) { d = null; }
        if (!d || d.v !== 1 || !Array.isArray(d.list)) return 0;
        const now = s._now();
        return d.list.map(cleanRec).filter((r) => r && r.gen === gen && !s._expired(r, now)).length;
    }
}

module.exports = { Sessions, token, tokenEqual, parseCookies, deviceLabel, names, lifeOf, LIFE, TOKEN_RE, PRE_MAX_AGE_S, sha256hex };
