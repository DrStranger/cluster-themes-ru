'use strict';
/**
 * cams_web.js - the camera base in the receiver (a module of server/receiver.js, server/CAMS.md): the car's API
 * (Bearer, like the segments), the owner's page /cams (behind the login) and its buttons. The receiver never fetches
 * anything for the cameras: the builder (server/cams/main.js, its own container) writes data/cams/out/, this module
 * only reads it, and writes the owner's decisions to data/cams/in/ (the builder reads them).
 *
 *   GET  /api/v1/cams/index           the sets: { ok, format: 1, on, sets: [{ set, serial, etag, count, bytes, built }], cc }
 *   GET  /api/v1/cams?set=rs&f=1      a pack, gzip as stored (ETag, X-Sha256, X-Cams-Serial, X-Cams-Count); 304 on If-None-Match
 *   POST /api/v1/cams/marks           the car's marks («здесь камера», «камеры нет», «мобильный пост»), JSON <= 16 KiB
 *   GET  /cams                        the page;  POST /cams/<action>: modes sources refresh accept_held manual_add
 *                                     manual_del mark_accept mark_reject unhide
 * Everything read from data/cams/out/ comes from a less trusted process: size-capped, no links followed, every string
 * escaped on the page, pack files named by a strict pattern. The caps (OUT_MAX) are what the builder's real files need
 * with room to spare, no more: dense JSON swells about 22 times when parsed, so a cap is a bound on the heap too (review
 * S-2 of 17.12.2026: 8 + 4 + 4 MiB read at once took a 256 MB receiver down). The page reads its files one after the
 * other. data/cams/in/ is the receiver's alone (compose mounts it read-only into the builder). RECV_CAMS=off: the page
 * says so, the API answers 404 none_yet.
 */
const path = require('path');
const crypto = require('crypto');
const Config = require('./config');
const Log = require('./log');
const H = require('./http');
const Ingest = require('./ingest');

let C = null, loadErr = null;
try {
    C = { S: require('../cams/settings'), FS: require('../cams/fsafe'), G: require('../cams/geo'), PG: require('./cams_page') };
} catch (e) {
    loadErr = String(e && (e.code || e.message) || e).slice(0, 60);
}

const MARKS_MAX_BODY = 16384;
const MARKS_PER_POST = 50;
const PENDING_MAX = 2000;
const DECIDED_KEEP_MS = 180 * 86400000;
const MANUAL_MAX = 5000;
const PACK_MAX = 4 * 1048576;
const MiB = 1048576;
/** The caps of the receiver's own files (data/cams/in); the builder's (out/) are settings.OUT_MAX. */
const IN_MAX = Object.freeze({ settings: 1 * MiB, manual: 4 * MiB, marks: 16 * MiB });
const ACTIONS = ['modes', 'sources', 'refresh', 'accept_held', 'manual_add', 'manual_del', 'mark_accept', 'mark_reject', 'unhide'];
const T0_MARKS = Date.UTC(2020, 0, 1);
const REFUSED = Log.allow(['set']);

/** If-None-Match: does any of its tags (W/ or not) equal etag? */
function inmHit(header, etag) {
    if (typeof header !== 'string' || !etag) return false;
    return header.split(',').map((s) => s.trim().replace(/^W\//, '')).some((t) => t === etag || t === '*');
}

/** One mark of the car's JSON -> { mark } or { bad: field }. */
function checkMark(x, car, now) {
    const S = C.S;
    if (!x || typeof x !== 'object' || Array.isArray(x)) return { bad: 'marks' };
    if (typeof x.id !== 'string' || !S.MARK_RE.test(x.id)) return { bad: 'id' };
    if (!Number.isInteger(x.t) || x.t < T0_MARKS || x.t > now + 86400000) return { bad: 't' };
    if (typeof x.lat !== 'number' || !isFinite(x.lat) || x.lat < -90 || x.lat > 90) return { bad: 'lat' };
    if (typeof x.lon !== 'number' || !isFinite(x.lon) || x.lon < -180 || x.lon > 180) return { bad: 'lon' };
    if (x.hdg !== undefined && x.hdg !== null && !(Number.isInteger(x.hdg) && x.hdg >= 0 && x.hdg <= 359)) return { bad: 'hdg' };
    if (typeof x.kmh !== 'number' || !isFinite(x.kmh) || x.kmh < 0 || x.kmh > 400) return { bad: 'kmh' };
    if (S.KINDS.indexOf(x.kind) < 0) return { bad: 'kind' };
    if (x.k !== undefined && x.k !== null && !(Number.isInteger(x.k) && x.k >= 0 && x.k <= 0x7fffffff)) return { bad: 'k' };
    if (x.trip !== undefined && x.trip !== null && !(typeof x.trip === 'string' && S.TRIP_RE.test(x.trip))) return { bad: 'trip' };
    const m = { id: x.id, car, t: x.t, lat: S.r6(x.lat), lon: S.r6(x.lon), hdg: x.hdg === undefined ? null : x.hdg, kmh: Math.round(x.kmh * 10) / 10, kind: x.kind, recv: now, state: 'pending' };
    if (Number.isInteger(x.k)) m.k = x.k;
    if (typeof x.trip === 'string') m.trip = x.trip;
    return { mark: m };
}

/** "оба" / "both" -> bidir; '' -> unknown; 0..359 -> bearing; else null (refused). */
function parseDir(s) {
    const t = String(s || '').trim().toLowerCase();
    if (t === '') return { bearing: null, bidir: false };
    if (t === 'оба' || t === 'both') return { bearing: null, bidir: true };
    if (/^\d{1,3}$/.test(t) && Number(t) <= 359) return { bearing: Number(t), bidir: false };
    return null;
}

/** A record of the owner's form -> { rec } or { err: message code }. kinds: the allowed types; grid: out/cc_grid.json. */
function formRecord(form, kinds, grid) {
    const S = C.S;
    const type = form.get('t') || '';
    if (kinds.indexOf(type) < 0) return { err: 'e_type' };
    const p = S.parsePoint(form.get('p') || '');
    if (!p) return { err: 'e_point' };
    const rec = { type, lat: p[0], lon: p[1] };
    if (type === 'average_section') {
        const e = S.parsePoint(form.get('e') || '');
        if (!e || (e[0] === p[0] && e[1] === p[1])) return { err: 'e_end' };
        rec.end_lat = e[0];
        rec.end_lon = e[1];
    }
    const v = String(form.get('v') || '').trim();
    if (v !== '' && !(/^\d{1,3}$/.test(v) && Number(v) <= 300)) return { err: 'e_limit' };
    rec.maxspeed = v === '' ? 0 : Number(v);
    const d = parseDir(form.get('d'));
    if (!d) return { err: 'e_dir' };
    rec.bearing = d.bearing;
    rec.bidir = d.bidir;
    const c = String(form.get('c') || '').trim().toUpperCase();
    if (c) rec.cc = c;
    else {
        // by the place: only when one country's bbox holds it; near a border the owner picks
        const cands = S.candidates(p[0], p[1]);
        rec.cc = cands.length === 1 ? cands[0] : cands.length ? S.countryByGrid(grid, p[0], p[1], cands) : null;
        if (cands.length > 1 && !rec.cc) return { err: 'e_cc_pick' };
    }
    if (!rec.cc || !S.BY_CC[rec.cc]) return { err: 'e_cc' };
    rec.unofficial = form.get('u') === '1';
    const n = String(form.get('n') || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    if (n.length > 80) return { err: 'e_note' };
    rec.note = n;
    return { rec };
}

async function make(ctx) {
    const { cfg, log } = ctx;
    const on = Config.choice(ctx.env || {}, 'RECV_CAMS', 'on', ['on', 'off']) === 'on';
    const nav = [{ href: '/cams', label: 'Камеры' }];
    if (!C) {
        // the builder's files are not in this image (server/cams/ not copied): say so, never stop the receiver
        log.error('cams_load', { code: loadErr });
        const none = async (req, res, ip) => {
            const a = await ctx.api.authCar(req, res, ip);
            if (a) await ctx.api.early(req, res, 404, 'none_yet', 'later', 3600);
        };
        return {
            name: 'cams', nav, api: { '/api/v1/cams/index': { GET: none }, '/api/v1/cams': { GET: none }, '/api/v1/cams/marks': { POST: none } },
            page: (p) => (p === '/cams' ? (req, res) => H.sendHtml(res, 200, ctx.ui.page('Камеры', '<h1>Камеры</h1><p class="warn">В образе нет файлов сборщика камер (server/cams/). Пересоберите: docker compose up -d --build</p>')) : null)
        };
    }
    const { S, FS } = C;
    const OUT_MAX = S.OUT_MAX;
    const dir = path.join(cfg.data, 'cams');
    const D = { in: path.join(dir, 'in'), out: path.join(dir, 'out'), tmp: path.join(dir, 'tmp-r') };
    let dirErr = null;
    async function dirs() {
        try {
            await FS.mkdirs(dir);
            await FS.mkdirs(D.in);
            await FS.mkdirs(D.out);
            await FS.clearTmp(D.tmp);
            dirErr = null;
        } catch (e) {
            dirErr = e.code || 'error';
            log.error('cams_dir', { code: dirErr, why: dirErr === 'EACCES' || dirErr === 'EPERM' ? 'на сервере: sudo chown -R 1000:1000 data' : 'data/cams' });
        }
    }
    await dirs();

    let chain = Promise.resolve();
    /** The owner's files are written one change at a time (read, change, write). */
    function locked(fn) {
        const p = chain.then(fn, fn);
        chain = p.then(() => {}, () => {});
        return p;
    }
    const readIn = (f, max) => FS.readJson(path.join(D.in, f), max);
    async function writeIn(f, obj) {
        if (dirErr) await dirs();
        await FS.writeJson(path.join(D.in, f), obj, D.tmp);
    }
    const readOut = (f, max) => FS.readJson(path.join(D.out, f), max);

    async function current() {
        const c = await FS.readJson(path.join(D.out, 'packs', 'current.json'), OUT_MAX.current);
        if (!c || !c.sets || typeof c.sets !== 'object') return null;
        const sets = {};
        Object.keys(c.sets).forEach((s) => {
            const e = c.sets[s];
            if (!S.SET_RE.test(s) || !e || typeof e !== 'object') return;
            if (!Number.isInteger(e.serial) || typeof e.file !== 'string' || !new RegExp('^' + s + '-\\d{1,9}\\.json\\.gz$').test(e.file)) return;
            if (typeof e.etag !== 'string' || !/^"\d{1,9}-[0-9a-f]{8}"$/.test(e.etag)) return;
            sets[s] = { set: s, serial: e.serial, etag: e.etag, file: e.file, count: Number.isInteger(e.count) ? e.count : 0, bytes: Number.isInteger(e.bytes) ? e.bytes : 0,
                built: typeof e.built === 'string' ? e.built.slice(0, 30) : '' };
        });
        return { serial: Number.isInteger(c.serial) ? c.serial : 0, sets };
    }

    async function settings() {
        return S.cleanSettings(await readIn('settings.json', IN_MAX.settings));
    }

    /* ---------------- the car's API ---------------- */

    /** Bearer + the car's limits; -> { a, lim } or null (answered). */
    async function gate(req, res, ip) {
        const a = await ctx.api.authCar(req, res, ip);
        if (!a) return null;
        const lim = ctx.limits.take(a.car);
        if (!lim.ok) { await ctx.api.early(req, res, 429, 'rate_limited', 'backoff', lim.wait); return null; }
        return { a, lim };
    }

    async function apiIndex(req, res, ip) {
        const g = await gate(req, res, ip);
        if (!g) return;
        try {
            if (await H.drain(req, cfg.maxBody) === 'aborted') return;
            const cur = on ? await current() : null;
            const eff = S.effective(await settings());
            const cc = {};
            S.COUNTRIES.forEach((c) => { cc[c.cc] = [eff.countries[c.cc].mode, eff.countries[c.cc].mobile === false ? 1 : 0]; });
            const sets = cur ? Object.keys(cur.sets).sort().map((s) => { const e = cur.sets[s]; return { set: s, serial: e.serial, etag: e.etag, count: e.count, bytes: e.bytes, built: e.built }; }) : [];
            H.sendJson(res, 200, { ok: true, format: 1, on, sets, cc });
        } finally {
            g.lim.done();
        }
    }

    async function apiPack(req, res, ip) {
        const g = await gate(req, res, ip);
        if (!g) return;
        const car = g.a.car;
        let set = '';
        try {
            const q = new URL(req.url, 'http://receiver').searchParams;
            set = q.get('set') || '';
            const f = q.get('f');
            if (!S.SET_RE.test(set)) { log.info('cams_pack', { car, status: 400 }); return await ctx.api.early(req, res, 400, 'bad_set', 'never', 0); }
            if (f !== null && !/^[1-9]\d{0,2}$/.test(f)) return await ctx.api.early(req, res, 400, 'bad_request', 'never', 0);
            if (f !== null && Number(f) > 1) { log.info('cams_pack', { car, set, status: 422 }); return await ctx.api.early(req, res, 422, 'format_unsupported', 'later', 86400); }
            const cur = on ? await current() : null;
            const e = cur && cur.sets[set];
            const buf = e ? await FS.readBuf(path.join(D.out, 'packs', e.file), PACK_MAX) : null;
            if (!buf) { log.info('cams_pack', { car, set, status: 404 }); return await ctx.api.early(req, res, 404, 'none_yet', 'later', 3600); }
            if (await H.drain(req, cfg.maxBody) === 'aborted') return;
            if (inmHit(req.headers['if-none-match'], e.etag)) {
                log.info('cams_pack', { car, set, status: 304 });
                res.writeHead(304, H.headers({ etag: e.etag, 'x-cams-serial': String(e.serial) }));
                res.end();
                return;
            }
            const sha = crypto.createHash('sha256').update(buf).digest('hex');
            log.info('cams_pack', { car, set, status: 200, bytes: buf.length });
            res.writeHead(200, H.headers({
                'content-type': 'application/gzip', 'content-length': buf.length, etag: e.etag, 'x-sha256': sha, 'x-cams-serial': String(e.serial), 'x-cams-count': String(e.count)
            }));
            res.end(buf);
        } finally {
            g.lim.done();
        }
    }

    async function apiMarks(req, res, ip) {
        const a = await ctx.api.authCar(req, res, ip);
        if (!a) return;
        const car = a.car;
        if (Ingest.mediaType(req) !== 'application/json') return ctx.api.early(req, res, 415, 'bad_content_type', 'never', 0);
        const cl = Ingest.contentLength(req);
        if (cl === null) return ctx.api.early(req, res, 411, 'length_required', 'never', 0);
        if (cl > MARKS_MAX_BODY) { H.apiError(res, 413, 'too_large', 'never', 0, { maxBody: MARKS_MAX_BODY }, H.closeAfter(req, res)); return; }
        const lim = ctx.limits.take(car);
        if (!lim.ok) return ctx.api.early(req, res, 429, 'rate_limited', 'backoff', lim.wait);
        try {
            const b = await H.readBody(req, MARKS_MAX_BODY, null);
            if (!b.buf) { if (b.over) H.apiError(res, 413, 'too_large', 'never', 0, { maxBody: MARKS_MAX_BODY }, H.closeAfter(req, res)); return; }
            if (!on) return H.apiError(res, 404, 'none_yet', 'later', 3600);
            let json = null;
            try { json = JSON.parse(b.buf.toString('utf8')); } catch (e) { json = null; }
            const bad = (detail) => { log.info('cams_marks', { car, n: 0, result: 'bad_marks', detail }); H.apiError(res, 400, 'bad_marks', 'never', 0, { detail }); };
            if (!json || typeof json !== 'object' || !Array.isArray(json.marks) || !json.marks.length || json.marks.length > MARKS_PER_POST) return bad('marks');
            const now = cfg.now();
            const got = [];
            for (const x of json.marks) {
                const c = checkMark(x, car, now);
                if (c.bad) return bad(c.bad);
                got.push(c.mark);
            }
            const r = await locked(async () => {
                const cur = S.cleanMarks(await readIn('marks.json', IN_MAX.marks));
                cur.marks = cur.marks.filter((m) => m.state === 'pending' || !(now - (m.decided || m.recv) > DECIDED_KEEP_MS));
                const have = new Set(cur.marks.filter((m) => m.car === car).map((m) => m.id));
                const fresh = [];
                let dup = 0;
                got.forEach((m) => { if (have.has(m.id)) dup++; else { have.add(m.id); fresh.push(m); } });
                const pending = cur.marks.filter((m) => m.state === 'pending').length;
                if (pending + fresh.length > PENDING_MAX) return { full: true };
                if (fresh.length) {
                    cur.marks = cur.marks.concat(fresh);
                    await writeIn('marks.json', cur);
                }
                return { stored: fresh.length, dup };
            });
            if (r.full) {
                log.warn('cams_marks', { car, n: got.length, result: 'marks_full' });
                return H.apiError(res, 507, 'marks_full', 'later', 86400);
            }
            log.info('cams_marks', { car, n: r.stored, result: 'stored' });
            H.sendJson(res, 201, { ok: true, stored: r.stored, dup: r.dup });
        } finally {
            lim.done();
        }
    }

    /* ---------------- the page and its buttons ---------------- */

    /** What the page shows: the files read one after the other (never all their bytes and texts at once). */
    async function pageData() {
        const status = await readOut('status.json', OUT_MAX.status);
        const summary = await readOut('summary.json', OUT_MAX.summary);
        const viewRaw = await readOut('marks_view.json', OUT_MAX.marks_view);
        const view = viewRaw && viewRaw.marks && typeof viewRaw.marks === 'object' ? viewRaw.marks : {};
        const cur = await current();
        const st = S.cleanSettings(await readIn('settings.json', IN_MAX.settings));
        const manual = S.cleanManual(await readIn('manual.json', IN_MAX.manual));
        const marks = S.cleanMarks(await readIn('marks.json', IN_MAX.marks));
        return { on, dirErr, status, summary, view, current: cur, settings: st, eff: S.effective(st), manual, marks, now: cfg.now(), tz: cfg.tz };
    }

    async function pageHandler(req, res, url) {
        const d = await pageData();
        const m = url.searchParams.get('m') || '';
        H.sendHtml(res, 200, ctx.ui.page('Камеры', C.PG.render(d, m)));
    }

    /** The action's change: fn(form) -> message code ('e_...' refused, nothing written). */
    const done = (res, code) => H.redirect(res, '/cams?m=' + encodeURIComponent(code) + (/^e_/.test(code) ? '' : '#' + code.split('_')[0]));

    async function change(file, max, clean, fn) {
        return locked(async () => {
            const obj = clean(await readIn(file, max));
            const r = await fn(obj);
            if (/^e_/.test(r)) return r;
            try { await writeIn(file, obj); } catch (e) { log.error('cams_write', { code: e.code || 'error', name: file }); return 'e_write'; }
            return r;
        });
    }

    async function run(req, res, name, form) {
        const S2 = S;
        let code = 'e_bad';
        const now = cfg.now();
        const grid = name === 'manual_add' || name === 'mark_accept' ? await readOut('cc_grid.json', OUT_MAX.cc_grid) : null;
        if (name === 'modes') {
            const list = String(form.get('cs') || '').split(',').filter(Boolean);
            if (!list.length || list.length > 60 || list.some((cc) => !S2.BY_CC[cc])) code = 'e_cc';
            else if (list.some((cc) => S2.MODES.indexOf(form.get('m_' + cc)) < 0)) code = 'e_mode';
            else {
                code = await change('settings.json', IN_MAX.settings, S2.cleanSettings, (s) => {
                    // only what differs from the table's defaults is kept, so a later change of a default (a server update)
                    // reaches every country the owner left alone
                    list.forEach((cc) => {
                        const row = S2.BY_CC[cc];
                        const y = { mode: form.get('m_' + cc), mobile: form.get('b_' + cc) === '1', fetch: form.get('f_' + cc) === '1' };
                        if (y.mode === row.mode && y.mobile === row.mobile && y.fetch === row.fetch) delete s.countries[cc];
                        else s.countries[cc] = y;
                    });
                    s.at = now;
                    return 'saved';
                });
            }
        } else if (name === 'sources') {
            const list = String(form.get('ss') || '').split(',').filter(Boolean);
            if (!list.length || list.some((id) => !S2.SRC[id])) code = 'e_bad';
            else {
                code = await change('settings.json', IN_MAX.settings, S2.cleanSettings, (s) => {
                    // the same for the sources: one at its default (sources.json "default", else on) is not written
                    list.forEach((id) => {
                        const on = form.get('s_' + id) === '1';
                        if (on === (S2.SRC[id].default !== false)) delete s.sources[id];
                        else s.sources[id] = on;
                    });
                    s.at = now;
                    return 'saved';
                });
            }
        } else if (name === 'refresh') {
            code = await change('settings.json', IN_MAX.settings, S2.cleanSettings, (s) => { s.refresh_n = (s.refresh_n || 0) + 1; s.at = now; return 'refresh'; });
        } else if (name === 'accept_held') {
            const a = { source: form.get('source') || '', cc: form.get('cc') || '', held: form.get('held') || '' };
            if (!S2.SRC[a.source] || !S2.CC_RE.test(a.cc) || !S2.HELD_RE.test(a.held)) code = 'e_held';
            else code = await change('settings.json', IN_MAX.settings, S2.cleanSettings, (s) => { s.accept = s.accept.filter((x) => x.held !== a.held).concat([a]).slice(-50); s.at = now; return 'accepted'; });
        } else if (name === 'manual_add') {
            const r = formRecord(form, S2.TYPES, grid);
            if (r.err) code = r.err;
            else {
                code = await change('manual.json', IN_MAX.manual, S2.cleanManual, (o) => {
                    if (o.items.length >= MANUAL_MAX) return 'e_full';
                    o.items.push(Object.assign({ id: crypto.randomBytes(6).toString('hex'), at: now }, r.rec));
                    return 'man_added';
                });
            }
        } else if (name === 'manual_del') {
            const id = form.get('id') || '';
            if (!S2.MAN_RE.test(id)) code = 'e_id';
            else code = await change('manual.json', IN_MAX.manual, S2.cleanManual, (o) => { const n = o.items.length; o.items = o.items.filter((x) => x.id !== id); return o.items.length === n ? 'e_id' : 'man_deleted'; });
        } else if (name === 'mark_accept' || name === 'mark_reject' || name === 'unhide') {
            const id = form.get('id') || '';
            if (!S2.MARK_RE.test(id)) code = 'e_mark';
            else {
                let rec = null, hide = null;
                if (name === 'mark_accept') {
                    const ms = S2.cleanMarks(await readIn('marks.json', IN_MAX.marks)).marks.find((x) => x.id === id && x.state === 'pending');
                    if (!ms) code = 'e_mark';
                    else if (ms.kind === 'not_here') {
                        const v = await readOut('marks_view.json', OUT_MAX.marks_view);
                        const near = v && v.marks && v.marks[id] && v.marks[id].near;
                        if (!near || typeof near.id !== 'string' || !/^[a-z_]{2,12}:[A-Za-z0-9:._-]{1,64}$/.test(near.id)) code = 'e_near';
                        else hide = near.id;
                    } else {
                        const r = formRecord(form, ms.kind === 'mobile' ? ['mobile_zone', 'zone'] : ['fixed', 'red_light', 'mobile_zone', 'zone'], grid);
                        if (r.err) code = r.err; else rec = r.rec;
                    }
                    if (!rec && !hide) { return done(res, code); }
                }
                code = await change('marks.json', IN_MAX.marks, S2.cleanMarks, (o) => {
                    const mk = o.marks.find((x) => x.id === id && (name === 'unhide' ? x.state === 'accepted' && x.hide : x.state === 'pending'));
                    if (!mk) return 'e_mark';
                    if (name === 'mark_reject') { mk.state = 'rejected'; mk.decided = now; return 'mark_rejected'; }
                    if (name === 'unhide') { mk.state = 'returned'; delete mk.hide; mk.decided = now; return 'unhidden'; }
                    mk.state = 'accepted';
                    mk.decided = now;
                    if (rec) mk.rec = rec;
                    if (hide) mk.hide = hide;
                    return 'mark_accepted';
                });
            }
        }
        log.info('cams_action', { name, result: code });
        return done(res, code);
    }

    return {
        name: 'cams',
        nav,
        api: { '/api/v1/cams/index': { GET: apiIndex }, '/api/v1/cams': { GET: apiPack }, '/api/v1/cams/marks': { POST: apiMarks } },
        page: (p) => (p === '/cams' ? pageHandler : null),
        actions: { prefix: '/cams/', names: ACTIONS, run },
        data: { cams: async (m) => C.PG.data(await pageData(), String(m || '')) },     // the same as data for the new page (lib/ui_web.js)
        start: async () => {},
        close: async () => { await chain; }
    };
}

module.exports = { make, inmHit, parseDir, ACTIONS, MARKS_MAX_BODY, PENDING_MAX, REFUSED, IN_MAX };
