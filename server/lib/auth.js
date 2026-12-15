'use strict';
/**
 * auth.js - who is asking: the car's Bearer key (looked up in keys.js), the owner's Basic login for the web page, and
 * the failure limiter.
 *
 * Failure limiter: per client address and kind ('bearer' for the car's API, 'basic' for the web page), failMax (20)
 * DIFFERENT wrong credentials within failWindowMs (10 min) block that kind for blockMs (15 min): 429 from the next
 * request on, right credentials included. Counting different ones only means a car that keeps asking with one stale
 * key (it was rejected, or its code ran out) is not mistaken for an attack; the two kinds are apart because the owner's
 * phone and the car share one address on the phone's hotspot, so the car's stale key never locks the owner out of the
 * page. A missing credential is not a failure (a browser always asks once without one).
 */
const crypto = require('crypto');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest();

/** 'Bearer <key>' -> the key, or null. The key is 16-256 characters of base64url (the car's is 43). */
function bearer(req) {
    const h = req.headers.authorization;
    if (typeof h !== 'string') return null;
    const m = /^Bearer ([A-Za-z0-9_-]{16,256})$/.exec(h.trim());
    return m ? m[1] : (h.trim() ? '' : null);
}

/** 'Basic base64(user:pass)' -> { user, pass } or null (missing), '' (malformed). */
function basic(req) {
    const h = req.headers.authorization;
    if (typeof h !== 'string' || !h.trim()) return null;
    const m = /^Basic ([A-Za-z0-9+/=]{1,1024})$/.exec(h.trim());
    if (!m) return '';
    const s = Buffer.from(m[1], 'base64').toString('utf8');
    const i = s.indexOf(':');
    if (i < 0) return '';
    return { user: s.slice(0, i), pass: s.slice(i + 1) };
}

/** Same user and password, in constant time (both are hashed to 32 bytes first). */
function basicOk(cred, cfg) {
    if (!cred || typeof cred !== 'object') return false;
    const u = crypto.timingSafeEqual(sha256(cred.user), sha256(cfg.uiUser));
    const p = crypto.timingSafeEqual(sha256(cred.pass), sha256(cfg.uiPass));
    return u && p;
}

class Limiter {
    constructor(cfg) {
        this.cfg = cfg;
        this.map = new Map();         // kind + ' ' + ip -> { seen: Map(hash8 -> at), until }
    }
    _now() { return this.cfg.now(); }
    _get(kind, ip) {
        const k = kind + ' ' + ip;
        let e = this.map.get(k);
        if (!e) {
            if (this.map.size >= 10000) this._prune(true);
            e = { seen: new Map(), until: 0 };
            this.map.set(k, e);
        }
        return e;
    }
    _prune(hard) {
        const now = this._now();
        for (const [k, e] of this.map) {
            for (const [h, at] of e.seen) if (now - at > this.cfg.failWindowMs) e.seen.delete(h);
            if (!e.seen.size && e.until <= now) this.map.delete(k);
        }
        if (hard && this.map.size >= 10000) {
            // still full: drop the oldest half (insertion order)
            let n = this.map.size >> 1;
            for (const k of this.map.keys()) { if (n-- <= 0) break; this.map.delete(k); }
        }
    }
    /** Seconds this address is still blocked for this kind, 0 when it is not. */
    blocked(kind, ip) {
        const e = this.map.get(kind + ' ' + ip);
        if (!e) return 0;
        const left = e.until - this._now();
        return left > 0 ? Math.ceil(left / 1000) : 0;
    }
    /** A wrong credential (any string; only 8 bytes of its hash are kept). True when this one started a block. */
    fail(kind, ip, credential) {
        const now = this._now();
        const e = this._get(kind, ip);
        for (const [h, at] of e.seen) if (now - at > this.cfg.failWindowMs) e.seen.delete(h);
        const h = sha256(String(credential)).toString('hex').slice(0, 16);
        e.seen.set(h, now);
        if (e.seen.size >= this.cfg.failMax && e.until <= now) {
            e.until = now + this.cfg.blockMs;
            e.seen.clear();
            return true;
        }
        return false;
    }
}

module.exports = { bearer, basic, basicOk, Limiter, sha256 };
