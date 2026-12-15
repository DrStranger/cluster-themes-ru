'use strict';
/**
 * keys.js - the cars' keys and pairing (API.md "Pairing"), kept in RECV_DATA/keys.json (atomic writes, one at a time):
 *
 *   { "v": 1,
 *     "cars": { "car-3f9a2c": { "added": ms, "keys": [{ "sha": "<sha256 of the key, hex>", "added": ms, "used": ms|null, "app": "0.29.0" }] } },
 *     "pending": [{ "id": "<16 hex>", "code": "482193", "car", "sha", "app", "ip", "at": ms, "exp": ms }] }
 *
 * Only the key's sha256 is ever stored (the car sends it in /pair; afterwards the key itself comes as Bearer and is
 * hashed to be looked up). RECV_TOKENS' static test keys are kept in memory only.
 *
 * Pairing works only while the owner has opened the window on /cars («Открыть сопряжение», 10 min, in memory: a restart
 * closes it); the first approval closes it again. A car id already known gets the new key added (a car whose data/
 * was wiped comes back under the same id, so its trips stay together). One waiting pairing per address (IPv4, an IPv6
 * /64): a new key from it replaces the one it had (a car's «Подключить заново» too), so a stranger polling /pair holds
 * at most one of the pendingMax places and a car from another address still gets its code; the owner picks the
 * entry by the code the car shows.
 */
const crypto = require('crypto');
const net = require('net');
const path = require('path');
const F = require('./format');

const SHA_RE = /^[0-9a-f]{64}$/;
const APP_RE = /^[0-9.]{1,16}$/;
const ID_RE = /^[0-9a-f]{16}$/;

const sha256hex = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** A client address as pairing counts it: an IPv4 (also IPv4-mapped) as it is, an IPv6 by its /64 (a host has one). */
function addrBucket(ip) {
    const s = String(ip || '').toLowerCase().replace(/%.*$/, '');
    const m = /^::ffff:(\d{1,3}(\.\d{1,3}){3})$/.exec(s);
    if (m) return m[1];
    if (!net.isIPv6(s)) return s;
    const halves = s.split('::');
    const part = (x) => (x ? x.split(':') : []);
    const v4 = (a) => (a.length && a[a.length - 1].indexOf('.') >= 0 ? a.slice(0, -1).concat(['0', '0']) : a);    // a dotted tail: 2 groups
    const head = v4(part(halves[0])), tail = halves.length > 1 ? v4(part(halves[1])) : [];
    const groups = halves.length > 1 ? head.concat(new Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), tail) : head;
    return groups.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16)).join(':') + '::/64';
}

class Keys {
    constructor(cfg, store, log) {
        this.cfg = cfg;
        this.store = store;
        this.log = log;
        this.data = { v: 1, cars: {}, pending: [] };
        this.byHash = new Map();          // sha -> { car, entry, static }
        this.window = 0;                  // pairing open until (ms), 0 closed
        this.saving = Promise.resolve();
        this.dirtyUse = false;
        this.savedAt = 0;
        this.pairCalls = new Map();       // address bucket -> [at, ...]
    }

    /** Reads keys.json; a broken one is set aside as keys.json.broken-<ms> (the cars then pair again). */
    async load() {
        const file = this.store.keysPath();
        const fsp = require('fs').promises;
        let raw = null;
        try { raw = await fsp.readFile(file, 'utf8'); } catch (e) { raw = null; }
        if (raw !== null) {
            let d = null;
            try { d = JSON.parse(raw); } catch (e) { d = null; }
            if (d && d.v === 1 && d.cars && typeof d.cars === 'object' && Array.isArray(d.pending)) this.data = this.clean(d);
            else {
                const aside = file + '.broken-' + this.cfg.now();
                await fsp.rename(file, aside).catch(() => {});
                this.log.error('keys_broken', { name: path.basename(aside) });
            }
        }
        this.reindex();
        return this;
    }

    /** Only well-formed entries survive a load. */
    clean(d) {
        const out = { v: 1, cars: {}, pending: [] };
        Object.keys(d.cars).forEach((car) => {
            const c = d.cars[car];
            if (!F.CAR_RE.test(car) || !c || !Array.isArray(c.keys)) return;
            out.cars[car] = {
                added: Number(c.added) || 0,
                keys: c.keys.filter((k) => k && SHA_RE.test(k.sha)).map((k) => ({
                    sha: k.sha, added: Number(k.added) || 0, used: typeof k.used === 'number' ? k.used : null, app: APP_RE.test(k.app) ? k.app : null
                }))
            };
        });
        out.pending = d.pending.filter((p) => p && ID_RE.test(p.id) && /^\d{6}$/.test(p.code) && F.CAR_RE.test(p.car) && SHA_RE.test(p.sha))
            .map((p) => ({ id: p.id, code: p.code, car: p.car, sha: p.sha, app: APP_RE.test(p.app) ? p.app : null, ip: typeof p.ip === 'string' ? p.ip.slice(0, 64) : '', at: Number(p.at) || 0, exp: Number(p.exp) || 0 }));
        return out;
    }

    reindex() {
        this.byHash = new Map();
        Object.keys(this.data.cars).forEach((car) => {
            this.data.cars[car].keys.forEach((k) => this.byHash.set(k.sha, { car, entry: k, static: false }));
        });
        this.cfg.tokens.forEach((t) => {
            const sha = sha256hex(t.token);
            if (!this.byHash.has(sha)) this.byHash.set(sha, { car: t.car, entry: { sha, added: 0, used: null, app: null }, static: true });
        });
    }

    /** keys.json written atomically, one write at a time. */
    save() {
        const next = this.saving.then(() => this.store.writeAtomic(this.store.keysPath(), JSON.stringify(this.data)));
        this.saving = next.catch((e) => { this.log.error('keys_save', { code: e.code || 'error' }); });
        this.savedAt = this.cfg.now();
        this.dirtyUse = false;
        return next;
    }

    /** Saves the keys' last-used times when they changed and the last save is 5 min old (called every minute). */
    maybeSaveUse() {
        if (this.dirtyUse && this.cfg.now() - this.savedAt >= 5 * 60000) return this.save().catch(() => {});
        return Promise.resolve();
    }

    expire() {
        const now = this.cfg.now();
        const before = this.data.pending.length;
        this.data.pending = this.data.pending.filter((p) => p.exp > now);
        return before !== this.data.pending.length;
    }

    /**
     * The key from a Bearer header -> { state: 'ok', car, fp, static } | { state: 'pending', car } | { state: 'unknown' }.
     * 'ok' also marks the key used.
     */
    lookup(key) {
        if (typeof key !== 'string' || !key) return { state: 'unknown' };
        const sha = sha256hex(key);
        const hit = this.byHash.get(sha);
        if (hit && crypto.timingSafeEqual(Buffer.from(hit.entry.sha, 'hex'), Buffer.from(sha, 'hex'))) {
            if (!hit.static) { hit.entry.used = this.cfg.now(); this.dirtyUse = true; }
            return { state: 'ok', car: hit.car, fp: sha.slice(0, 8), static: hit.static };
        }
        this.expire();
        const p = this.data.pending.find((x) => x.sha === sha);
        if (p) return { state: 'pending', car: p.car };
        return { state: 'unknown' };
    }

    /* ---------------- the pairing window ---------------- */

    windowLeft() {
        const left = this.window - this.cfg.now();
        return left > 0 ? left : 0;
    }
    openWindow() {
        this.window = this.cfg.now() + this.cfg.pairWindowMs;
        this.log.info('pair_window', { result: 'open', until: new Date(this.window).toISOString() });
    }
    closeWindow() {
        if (this.window) this.log.info('pair_window', { result: 'closed' });
        this.window = 0;
    }

    /** Pair calls per address (an IPv6 by its /64): true when this one is over the limit (pairPerIp in 10 min). */
    pairTooOften(ip) {
        const now = this.cfg.now();
        const b = addrBucket(ip);
        const list = (this.pairCalls.get(b) || []).filter((t) => now - t < 10 * 60000);
        list.push(now);
        if (this.pairCalls.size > 10000) this.pairCalls.clear();
        this.pairCalls.set(b, list);
        return list.length > this.cfg.pairPerIp;
    }

    /** Checks a /pair body: { car, key_sha256, app }. -> the clean fields or null. */
    static pairBody(b) {
        if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
        const car = b.car, sha = b.key_sha256, app = b.app;
        if (typeof car !== 'string' || !F.CAR_RE.test(car)) return null;
        if (typeof sha !== 'string' || !SHA_RE.test(sha)) return null;
        if (typeof app !== 'string' || !APP_RE.test(app)) return null;
        return { car, sha, app };
    }

    /**
     * A checked pairing request from ip. -> { status, body, retryAfter? } as API.md /api/v1/pair says.
     */
    async pair(req, ip) {
        const now = this.cfg.now();
        const known = this.byHash.get(req.sha);
        if (known) {
            if (known.car === req.car) return { status: 200, body: { ok: true, approved: true } };
            return { status: 403, body: { ok: false, error: 'wrong_car', retry: 'later' }, retryAfter: 1800 };
        }
        const changed = this.expire();
        const same = this.data.pending.find((p) => p.sha === req.sha);
        if (same) {
            if (changed) await this.save().catch(() => {});
            return { status: 201, body: { ok: true, code: same.code, ttl_s: Math.max(1, Math.round((same.exp - now) / 1000)) } };
        }
        if (!this.windowLeft()) {
            if (changed) await this.save().catch(() => {});
            return { status: 403, body: { ok: false, error: 'pairing_closed', retry: 'later' }, retryAfter: 10 };
        }
        // only calls that would make a new code count against the address (a car asking again while the window is
        // closed, or for the code it already has, costs nothing and must not lock it out once the owner opens it)
        if (this.pairTooOften(ip)) return { status: 429, body: { ok: false, error: 'rate_limited', retry: 'backoff' }, retryAfter: 60 };
        // one waiting pairing per address: a new key from it replaces the one it had (never too_many_pending for it)
        const bucket = addrBucket(ip);
        const mine = this.data.pending.findIndex((x) => addrBucket(x.ip) === bucket);
        if (mine >= 0) this.data.pending.splice(mine, 1);
        if (this.data.pending.length >= this.cfg.pendingMax) {
            return { status: 429, body: { ok: false, error: 'too_many_pending', retry: 'backoff' }, retryAfter: 60 };
        }
        let code;
        do { code = String(crypto.randomInt(0, 1000000)).padStart(6, '0'); } while (this.data.pending.some((p) => p.code === code));
        const p = { id: crypto.randomBytes(8).toString('hex'), code, car: req.car, sha: req.sha, app: req.app, ip: String(ip).slice(0, 64), at: now, exp: now + this.cfg.pairTtlMs };
        this.data.pending.push(p);
        await this.save();
        this.log.info('pair_pending', { car: req.car, app: req.app, ip });
        return { status: 201, body: { ok: true, code, ttl_s: Math.round(this.cfg.pairTtlMs / 1000) } };
    }

    pendingList() {
        this.expire();
        return this.data.pending.slice().sort((a, b) => b.at - a.at);
    }

    /** «Принять»: the pending key joins its car (made when new); the window closes. -> the car id or null. */
    async approve(id) {
        this.expire();
        const i = this.data.pending.findIndex((p) => p.id === id);
        if (i < 0) return null;
        const p = this.data.pending[i];
        this.data.pending.splice(i, 1);
        const now = this.cfg.now();
        if (!this.data.cars[p.car]) this.data.cars[p.car] = { added: now, keys: [] };
        const entry = { sha: p.sha, added: now, used: null, app: p.app };
        this.data.cars[p.car].keys.push(entry);
        this.byHash.set(p.sha, { car: p.car, entry, static: false });
        this.closeWindow();
        await this.save();
        this.log.info('pair_approved', { car: p.car, fp: p.sha.slice(0, 8) });
        return p.car;
    }

    /** «Отклонить». */
    async reject(id) {
        const i = this.data.pending.findIndex((p) => p.id === id);
        if (i < 0) return false;
        const p = this.data.pending.splice(i, 1)[0];
        await this.save();
        this.log.info('pair_rejected', { car: p.car });
        return true;
    }

    /** «Отключить ключ»: the key with this fingerprint (8 hex of its sha256) of this car. Static keys stay. */
    async revoke(car, fp) {
        const c = this.data.cars[car];
        if (!c || !/^[0-9a-f]{8}$/.test(fp)) return false;
        const i = c.keys.findIndex((k) => k.sha.slice(0, 8) === fp);
        if (i < 0) return false;
        const k = c.keys.splice(i, 1)[0];
        this.byHash.delete(k.sha);
        await this.save();
        this.log.info('key_revoked', { car, fp });
        return true;
    }

    /** [{ car, added, keys: [{ fp, added, used, app, static }] }] by car id. */
    carsList() {
        const map = new Map();
        Object.keys(this.data.cars).forEach((car) => {
            map.set(car, { car, added: this.data.cars[car].added, keys: this.data.cars[car].keys.map((k) => ({ fp: k.sha.slice(0, 8), added: k.added, used: k.used, app: k.app, static: false })) });
        });
        this.byHash.forEach((h, sha) => {
            if (!h.static) return;
            if (!map.has(h.car)) map.set(h.car, { car: h.car, added: 0, keys: [] });
            map.get(h.car).keys.push({ fp: sha.slice(0, 8), added: 0, used: null, app: null, static: true });
        });
        return Array.from(map.values()).sort((a, b) => (a.car < b.car ? -1 : 1));
    }
}

module.exports = { Keys, sha256hex, addrBucket, SHA_RE, APP_RE, ID_RE };
