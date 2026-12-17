'use strict';
/**
 * ingest.js - the car's API (server/API.md): POST /api/v1/segments, POST /api/v1/logs, POST /api/v1/pair,
 * GET /api/v1/ping, GET /healthz.
 *
 * A segment, in order: the key (Bearer), the headers, the car's limits, the disk, then the body read with its cap and
 * hashed on the way, the sha checked, gunzip (16 MiB cap), rec_format.parseSegment, the meta's car / trip / seq
 * against the headers, stored (store.js: data, summary, trip.json), answered. Every error is JSON with the car's retry
 * hint; an error found before the body is read still reads (and drops) a body within the cap first, so the car sees
 * the status instead of a reset connection.
 */
const crypto = require('crypto');
const zlib = require('zlib');
const util = require('util');
const F = require('./format');
const H = require('./http');
const A = require('./auth');
const { Keys } = require('./keys');

const gunzip = util.promisify(zlib.gunzip);
const SEQ_RE = /^(0|[1-9]\d{0,5})$/;
const SHA_RE = /^[0-9a-fA-F]{64}$/;
const LOG_NAME_RE = /^[A-Za-z0-9._-]{1,64}$/;
const GZIP_TYPES = ['application/gzip', 'application/x-gzip'];

/** Content-Length as a number; null when missing, malformed, or the body is chunked. */
function contentLength(req) {
    if (req.headers['transfer-encoding'] !== undefined) return null;
    const v = req.headers['content-length'];
    return typeof v === 'string' && /^\d{1,12}$/.test(v) ? Number(v) : null;
}

function mediaType(req) {
    return String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
}

function make(ctx) {
    const { cfg, log, store, keys, limiter, limits } = ctx;

    /**
     * An answer before the body was read: drain a body within the cap first; a body declared over the cap gets its
     * answer with Connection: close at once.
     */
    async function early(req, res, status, code, retry, retryAfter, extra) {
        const cl = contentLength(req);
        if (cl !== null && cl > cfg.maxBody) {
            H.apiError(res, status, code, retry, retryAfter, extra, H.closeAfter(req, res));
            return;
        }
        const d = await H.drain(req, cfg.maxBody);
        if (d === 'aborted') return;
        H.apiError(res, status, code, retry, retryAfter, extra, d === 'over' ? H.closeAfter(req, res) : null);
    }

    function tooLarge(req, res) {
        H.apiError(res, 413, 'too_large', 'never', 0, { maxBody: cfg.maxBody }, H.closeAfter(req, res));
    }

    /** The car's key: -> { car, fp } or null (answered: 401, 403 pending, 429 while blocked). */
    async function authCar(req, res, ip) {
        const blocked = limiter.blocked('bearer', ip);
        if (blocked) { await early(req, res, 429, 'too_many_failures', 'backoff', blocked); return null; }
        const key = A.bearer(req);
        if (key === null) { await early(req, res, 401, 'no_token', 'later', 1800); return null; }
        const r = keys.lookup(key);
        if (r.state === 'unknown') {
            if (limiter.fail('bearer', ip, key || String(req.headers.authorization))) log.warn('blocked', { ip, kind: 'bearer' });
            log.warn('auth_failed', { ip, kind: 'bearer' });
            await early(req, res, 401, 'bad_token', 'later', 1800);
            return null;
        }
        if (r.state === 'pending') { await early(req, res, 403, 'pending', 'later', 60); return null; }
        return r;
    }

    /** The checks every upload shares: length, type, X-Car-Id = the key's car, the limits, the disk. -> the limit token or null. */
    async function uploadChecks(req, res, a, car, types) {
        const cl = contentLength(req);
        if (cl === null) { await early(req, res, 411, 'length_required', 'never', 0); return null; }
        if (cl > cfg.maxBody) { tooLarge(req, res); return null; }
        if (cl === 0) { await early(req, res, 400, 'bad_header', 'never', 0, { detail: 'content-length' }); return null; }
        if (types.indexOf(mediaType(req)) < 0) { await early(req, res, 415, 'bad_content_type', 'never', 0); return null; }
        if (car !== a.car) { await early(req, res, 403, 'wrong_car', 'later', 1800); return null; }
        const lim = limits.take(car);
        if (!lim.ok) { await early(req, res, 429, 'rate_limited', 'backoff', lim.wait); return null; }
        // from here the slot is ours until done(): a throw (prune's rm refused: EACCES, EPERM, EIO; a statfs that
        // fails) gives it back before the route answers 500, else 4 such uploads would leave the car 429 until a restart
        try {
            let full = await store.full();
            if (full.full && cfg.onFull === 'prune') {
                await store.prune(car + '/' + String(req.headers['x-trip-id'] || ''));
                full = await store.full(true);
            }
            if (full.full) {
                lim.done();
                log.warn('storage_full', { car, reason: full.why });
                await early(req, res, 507, 'storage_full', 'later', 3600);
                return null;
            }
        } catch (e) {
            lim.done();
            throw e;
        }
        return lim;
    }

    /** The body, hashed on the way. -> { buf, sha } or null (cut off: nothing to answer, nothing written). */
    async function body(req, res) {
        const hash = crypto.createHash('sha256');
        const b = await H.readBody(req, cfg.maxBody, (d) => hash.update(d));
        if (b.aborted) return null;
        if (b.over) { tooLarge(req, res); return null; }
        return { buf: b.buf, sha: hash.digest('hex') };
    }

    async function segments(req, res, ip) {
        const t0 = Date.now();
        const a = await authCar(req, res, ip);
        if (!a) return;
        const h = req.headers;
        const fmt = h['x-rec-format'];
        if (typeof fmt !== 'string' || !/^\d{1,3}$/.test(fmt)) return early(req, res, 400, 'bad_header', 'never', 0, { detail: 'x-rec-format' });
        if (fmt !== String(F.VERSION)) return early(req, res, 422, 'format_unsupported', 'later', 86400);
        const car = h['x-car-id'], trip = h['x-trip-id'], seqS = h['x-seq'], sha = h['x-sha256'];
        if (typeof car !== 'string' || !F.CAR_RE.test(car)) return early(req, res, 400, 'bad_header', 'never', 0, { detail: 'x-car-id' });
        if (typeof trip !== 'string' || !F.TRIP_RE.test(trip)) return early(req, res, 400, 'bad_header', 'never', 0, { detail: 'x-trip-id' });
        if (typeof seqS !== 'string' || !SEQ_RE.test(seqS)) return early(req, res, 400, 'bad_header', 'never', 0, { detail: 'x-seq' });
        if (typeof sha !== 'string' || !SHA_RE.test(sha)) return early(req, res, 400, 'bad_header', 'never', 0, { detail: 'x-sha256' });
        const seq = Number(seqS);
        const lim = await uploadChecks(req, res, a, car, GZIP_TYPES);
        if (!lim) return;
        try {
            const b = await body(req, res);
            if (!b) { log.info('segment', { car, trip, seq, result: 'aborted' }); return; }
            const refuse = (status, code, retry, ra, extra) => {
                log.warn('segment', { car, trip, seq, status, code, detail: extra && extra.detail });
                H.apiError(res, status, code, retry, ra, extra);
            };
            if (b.sha !== sha.toLowerCase()) return refuse(422, 'bad_checksum', 'never', 0);
            let text;
            try {
                text = await gunzip(b.buf, { maxOutputLength: cfg.unzipMax });
            } catch (e) {
                if (e && e.code === 'ERR_BUFFER_TOO_LARGE') return refuse(422, 'bad_csv', 'never', 0, { detail: 'too_big' });
                return refuse(422, 'not_gzip', 'never', 0);
            }
            const p = F.parseSegment(text, { maxBytes: cfg.unzipMax });
            text = null;
            if (!p.ok) {
                if (p.error === 'format_unsupported') return refuse(422, 'format_unsupported', 'later', 86400);
                const e0 = p.errors[0] || {};
                const extra = { detail: p.error };
                if (e0.line) extra.line = e0.line;
                if (e0.field) extra.field = e0.field;
                return refuse(422, 'bad_csv', 'never', 0, extra);
            }
            if (p.meta.car !== car || p.meta.trip !== trip || p.meta.seq !== seq) return refuse(422, 'bad_csv', 'never', 0, { detail: 'meta_mismatch' });
            const r = await store.putSegment({ car, trip, seq, sha: b.sha, buf: b.buf, parsed: p });
            if (r.stored === 'too_many_variants') return refuse(409, 'too_many_variants', 'never', 0);
            log.info('segment', { car, trip, seq, bytes: b.buf.length, rows: p.rows.length, result: r.stored, ms: Date.now() - t0, warnings: (r.warnings || []).length });
            if (r.stored === 'duplicate') return H.sendJson(res, 200, { ok: true, stored: 'duplicate' });
            return H.sendJson(res, 201, { ok: true, stored: r.stored, rows: r.rows, warnings: r.warnings || [] });
        } finally {
            lim.done();
        }
    }

    async function logs(req, res, ip) {
        const a = await authCar(req, res, ip);
        if (!a) return;
        const h = req.headers;
        const car = h['x-car-id'], name = h['x-log-name'], sha = h['x-sha256'];
        if (typeof car !== 'string' || !F.CAR_RE.test(car)) return early(req, res, 400, 'bad_header', 'never', 0, { detail: 'x-car-id' });
        if (typeof name !== 'string' || !LOG_NAME_RE.test(name)) return early(req, res, 400, 'bad_header', 'never', 0, { detail: 'x-log-name' });
        if (typeof sha !== 'string' || !SHA_RE.test(sha)) return early(req, res, 400, 'bad_header', 'never', 0, { detail: 'x-sha256' });
        const lim = await uploadChecks(req, res, a, car, GZIP_TYPES);
        if (!lim) return;
        try {
            const b = await body(req, res);
            if (!b) return;
            if (b.sha !== sha.toLowerCase()) return H.apiError(res, 422, 'bad_checksum', 'never', 0);
            try { await gunzip(b.buf, { maxOutputLength: cfg.unzipMax }); } catch (e) { return H.apiError(res, 422, 'not_gzip', 'never', 0); }
            const stored = await store.putLog(car, name, b.buf);
            log.info('app_log', { car, bytes: b.buf.length, name: stored });
            return H.sendJson(res, 201, { ok: true, stored });
        } finally {
            lim.done();
        }
    }

    async function pair(req, res, ip) {
        if (cfg.pair === 'off') return early(req, res, 403, 'pairing_off', 'later', 3600);
        if (mediaType(req) !== 'application/json') return early(req, res, 415, 'bad_content_type', 'never', 0);
        const cl = contentLength(req);
        if (cl === null) return early(req, res, 411, 'length_required', 'never', 0);
        if (cl > cfg.pairBodyMax) {
            H.apiError(res, 413, 'too_large', 'never', 0, null, H.closeAfter(req, res));
            return;
        }
        const b = await H.readBody(req, cfg.pairBodyMax, null);
        if (!b.buf) { if (b.over) H.apiError(res, 413, 'too_large', 'never', 0, null, H.closeAfter(req, res)); return; }
        let json = null;
        try { json = JSON.parse(b.buf.toString('utf8')); } catch (e) { json = null; }
        const clean = Keys.pairBody(json);
        if (!clean) {
            keys.pairTooOften(ip);              // junk counts against the address
            return H.apiError(res, 400, 'bad_pair', 'never', 0);
        }
        const r = await keys.pair(clean, ip);
        const hdrs = {};
        if (r.retryAfter && r.body.retry !== 'never') hdrs['retry-after'] = String(r.retryAfter);
        return H.sendJson(res, r.status, r.body, hdrs);
    }

    async function ping(req, res, ip) {
        const a = await authCar(req, res, ip);
        if (!a) return;
        const d = await H.drain(req, cfg.maxBody);
        if (d === 'aborted') return;
        H.sendJson(res, 200, { ok: true, time: cfg.now(), car: a.car, format: F.VERSION, maxBody: cfg.maxBody });
    }

    async function healthz(req, res) {
        const d = await H.drain(req, 65536);
        if (d === 'aborted') return;
        const h = await store.checkHealth(false);
        H.sendJson(res, h.ok ? 200 : 503, { ok: h.ok });
    }

    return { segments, logs, pair, ping, healthz, early, authCar };
}

module.exports = { make, contentLength, mediaType };
