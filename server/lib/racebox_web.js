'use strict';
/**
 * racebox_web.js - the receiver's module of RaceBox files (server/RACEBOX.md; loaded by receiver.js MODULE_FILES):
 * the owner uploads a session exported from the RaceBox app (CSV or VBO, 25 Hz GNSS and G), the server lines it up with
 * the car's trips by the speeds (racebox_sync.js) and gives one file with both: the RaceBox's position, speed and G at
 * 25 Hz and the car's revs, boost, temperatures, gear... (racebox_merge.js), as CSV (Telemetry Overlay, OpenLap) or VBO
 * (RaceChrono, Circuit Tools). Nothing is sent to the car: the RaceBox never pairs with the head unit.
 *
 *   /racebox                          «RaceBox»: the upload form, the files
 *   /racebox/<car>/<id>               one file: the match with each trip, speed and G charts, the track, downloads
 *   /racebox/<car>/<id>.csv | .vbo    the merged file (streamed): .csv Telemetry Overlay's custom CSV, .csv?f=openlap
 *                                     RaceBox's layout (OpenLap), .vbo; ?src=1: the file as uploaded
 *   POST /racebox/upload              multipart/form-data: file (+ car when there are several), at most 40 MiB; the
 *                                     session's CSRF token in x-csrf-token (the new page) or as the first part, _csrf
 *                                     (the old page's form: http.js puts it there)
 *   POST /racebox/delete, /racebox/rematch   form-encoded: car, id
 *   the «RaceBox» box on /t/<car>/<trip> when a file covers the trip
 *
 * Files (racebox/, folders 0700, files 0600, JSON written atomically):
 *   racebox/<car>/<id>/src.gz         the uploaded bytes, gzip
 *   racebox/<car>/<id>/info.json      { v, id, car, name, kind, sha256, bytes, uploaded, n, hz, t0, t1, fields, warnings }
 *   racebox/<car>/<id>/summary.json   { v, series (1 s min/max of speed and G, svg.Fold), track (<= 4000 points), stats }
 *   racebox/<car>/<id>/match.json     { v, at, trips: [{ trip, basis, start, end, q, boots: { <boot>: model } }], tried: { <trip>: basis },
 *                                     car_series }
 *   racebox/tmp/                      uploads on their way (emptied at start)
 *
 * The match is made at upload and again by a sweep (every minute, one file a pass) when a trip around the file's
 * time came, changed or went, and when racebox_sync.js's version changed. The heavy work (parse, match) runs one at
 * a time, the merged downloads too. The log never gets a position: only ids, counts and codes.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const pipelineCb = require('stream').pipeline;
const Log = require('./log');
const H = require('./http');
const T = require('./trips');
const S = require('./svg');
const IO = require('./report_io');
const Files = require('./files');
const R = require('./racebox');
const Y = require('./racebox_sync');
const M = require('./racebox_merge');
const U = require('./racebox_upload');

const LOG_FIELDS = ['rb_id', 'q', 'boots', 'samples', 'hz', 'matched', 'left'];
const REFUSED = Log.allow(LOG_FIELDS);

const MiB = 1024 * 1024;
const UPLOAD_MAX = 40 * MiB;          // ~4 h of a 25 Hz CSV (racebox.js reads 4 h at most); Caddy lets /racebox/upload through up to 50 MB
const FILES_MAX = 300;                // per car
const SRC_MAX = 64 * MiB;             // a stored src.gz unpacks to at most this
const NEAR_MS = 15 * 60000;           // a trip within 15 min of the file's time is tried
const RETRY_MS = 3600000;             // a file whose match failed (a broken src.gz, a disk error) waits an hour
const MERGE_IDLE_MS = 120000;         // a download whose client reads nothing for 2 min is cut
const ID_RE = /^rb\d{8}T\d{6}-[0-9a-f]{6}$/;
const CAR_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const PAGE_RE = /^\/racebox\/([a-z0-9][a-z0-9-]{0,31})\/(rb\d{8}T\d{6}-[0-9a-f]{6})(\.csv|\.vbo)?$/;
const Q_RU = { ok: 'совпало', low: 'неточно', clock: 'по часам машины', bad: 'не совпало' };
const WHY_RU = {
    r: 'скорости совпали хуже обычного', short: 'мало движения', laps: 'круги похожи: сдвиг может быть на целый круг',
    margin: 'сдвиг найден неуверенно', still: 'машина стояла — сверять нечего, взяты часы машины',
    no_match: 'скорости не совпали: файл не от этой поездки?', no_overlap: 'нет общего времени', no_data: 'нет скорости в записи'
};
const MSG = {
    ok: 'Файл принят.', dup: 'Этот файл уже загружен.', deleted: 'Файл удалён.', rematched: 'Сверка сделана заново.',
    too_big: 'Файл больше 40 МБ.', bad: 'Не похоже на выгрузку RaceBox (CSV или VBO).', no_file: 'Файл не выбран.',
    no_time: 'В файле нет времени GNSS: нечего сверять.', no_car: 'Сначала подключите машину на странице «Машины и сопряжение».',
    which_car: 'Выберите машину.', full: 'Места на диске сервера мало: файл не принят.', many: 'Файлов RaceBox у машины уже ' + FILES_MAX + ': удалите старые.',
    error: 'Не получилось сохранить файл на сервере. Подробности: docker compose logs receiver', nodir: 'Нет доступа к папке data/racebox на сервере. На сервере: sudo chown -R 1000:1000 data'
};
const isNum = (v) => typeof v === 'number' && isFinite(v);
const esc = S.esc;

async function make(ctx) {
    const { cfg, log, store } = ctx;
    const root = path.join(path.resolve(cfg.data), 'racebox');
    const tmpDir = path.join(root, 'tmp');
    const uploadMax = isNum(cfg.raceboxMax) ? cfg.raceboxMax : UPLOAD_MAX;
    const firstMs = isNum(cfg.raceboxFirstMs) ? cfg.raceboxFirstMs : 150000;
    const sweepMs = isNum(cfg.raceboxSweepMs) ? cfg.raceboxSweepMs : 60000;
    const clock = T.tzClock(cfg.tz);
    const p2 = (n) => String(n).padStart(2, '0');
    const date = (ms) => { const p = clock.parts(ms); return p2(p.d) + '.' + p2(p.mo) + '.' + p.y + ' ' + p2(p.h) + ':' + p2(p.mi); };
    const hms = (ms) => { const p = clock.parts(ms); return p2(p.h) + ':' + p2(p.mi) + ':' + p2(p.s); };
    const files = new Map();            // car -> Map(id -> { info, match })
    const failed = new Map();           // 'car/id' -> when its match last failed (the sweep waits RETRY_MS)
    let ready = false, dirWhy = null, timer = null, running = null, closed = false;
    let chain = Promise.resolve();      // the heavy work, one at a time

    if (REFUSED.length) log.warn('racebox_log', { msg: 'refused log fields: ' + REFUSED.join(',') });

    /** Runs fn after the work before it (parse, match): -> its promise. */
    function serial(fn) {
        const p = chain.then(fn, fn);
        chain = p.catch(() => {});
        return p;
    }

    const dirOf = (car, id) => path.join(root, car, id);

    async function ensure() {
        try {
            await IO.ensureDir(root);
            if (!ready) await IO.clearTmp(tmpDir); else await IO.ensureDir(tmpDir);
            ready = true; dirWhy = null;
            return true;
        } catch (e) {
            dirWhy = e.code || 'error';
            log.warn('racebox_dir', { reason: dirWhy, msg: dirWhy === 'unsafe_dir' ? 'not a plain folder' : 'на сервере: sudo chown -R 1000:1000 data' });
            return false;
        }
    }

    async function load() {
        if (!(await ensure())) return;
        let cars = [];
        try { cars = (await fsp.readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory() && CAR_RE.test(d.name)).map((d) => d.name); } catch (e) { return; }
        for (const car of cars) {
            let ids = [];
            try { ids = (await fsp.readdir(path.join(root, car), { withFileTypes: true })).filter((d) => d.isDirectory() && ID_RE.test(d.name)).map((d) => d.name); } catch (e) { continue; }
            for (const id of ids) {
                const info = await IO.readJson(path.join(dirOf(car, id), 'info.json'));
                if (!info || info.v !== 1 || info.id !== id) continue;
                const match = await IO.readJson(path.join(dirOf(car, id), 'match.json'), 8 * MiB);
                put(car, id, info, match);
            }
        }
    }

    function put(car, id, info, match) {
        if (!files.has(car)) files.set(car, new Map());
        files.get(car).set(id, { info, match: match && match.v === Y.V ? match : (match ? Object.assign({ stale: true }, match) : null) });
    }

    function all() {
        const out = [];
        files.forEach((m, car) => m.forEach((e, id) => out.push({ car, id, info: e.info, match: e.match })));
        return out.sort((a, b) => b.info.t0 - a.info.t0);
    }

    /* ---------------- the match ---------------- */

    /**
     * A gzip file unpacked as a stream: a plain file opened without following a link; the file stream and the gunzip
     * are tied (stream.pipeline), so a reader that stops early closes the file too.
     */
    async function openGz(file) {
        const st = await fsp.lstat(file);
        if (!st.isFile()) throw Object.assign(new Error('not a plain file'), { code: 'unsafe_file' });
        return pipelineCb(fs.createReadStream(file, { flags: fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) }), zlib.createGunzip({ maxOutputLength: SRC_MAX }), () => {});
    }

    /** The source as samples. -> R.parse's result. */
    async function readSrc(car, id) {
        return R.parse(await openGz(path.join(dirOf(car, id), 'src.gz')), { maxBytes: SRC_MAX });
    }

    /** The trips of car within NEAR_MS of [t0, t1] (views), oldest first. */
    function nearTrips(car, t0, t1) {
        return store.list().filter((v) => v.car === car && v.timeKnown && isNum(v.end) && v.start <= t1 + NEAR_MS && v.end >= t0 - NEAR_MS)
            .sort((a, b) => a.start - b.start);
    }
    const basisOf = (v) => ({ segs: v.segs, missing: v.missing.length, final: !!v.final, rows: v.rows });
    const sameBasis = (a, b) => !!a && !!b && a.segs === b.segs && a.missing === b.missing && a.final === b.final && a.rows === b.rows;

    /** Lines file (car, id) up with its trips; writes match.json. -> the match. */
    async function matchFile(car, id, rbIn) {
        const e = files.get(car) && files.get(car).get(id);
        if (!e) return null;
        const p = rbIn || await readSrc(car, id);
        if (!p.ok) throw Object.assign(new Error('src unreadable'), { code: p.error || 'bad' });
        const rb = p.rb;
        const trips = [], tried = {};
        const carPts = [];                                  // [utc, kmh] of the car on the file's time, for the chart
        for (const v of nearTrips(car, e.info.t0, e.info.t1)) {
            tried[v.trip] = basisOf(v);
            const t = await store.getTrip(car, v.trip);
            if (!t) continue;
            const sp = await M.speedOf(t, (seq) => store.readSegGz(car, v.trip, seq), cfg.unzipMax);
            const boots = {};
            let best = null;
            Object.keys(sp).forEach((boot) => {
                const m = Y.syncBoot(rb, sp[boot]);
                if (m.why === 'no_overlap' || m.why === 'no_data') return;
                boots[boot] = m;
                if (!best || rank(m.q) > rank(best.q)) best = m;
                if (M.usable(m)) for (let i = 0; i < sp[boot].n; i += 5) carPts.push([Y.toUtc(m, sp[boot].mono[i]), sp[boot].kmh[i]]);
            });
            if (!best) continue;
            trips.push({ trip: v.trip, basis: basisOf(v), start: v.start, end: v.end, q: best.q, boots });
        }
        const match = { v: Y.V, at: cfg.now(), trips, tried, car_series: seriesOf(carPts, rb.utc[0], rb.utc[rb.n - 1]) };
        await IO.writeJson(path.join(dirOf(car, id), 'match.json'), match, tmpDir);
        put(car, id, e.info, match);
        log.info('racebox_match', { car, rb_id: id, matched: trips.length, q: trips.map((x) => x.q).join(',') || 'none' });
        return match;
    }
    const rank = (q) => ({ ok: 3, low: 2, clock: 1, bad: 0 })[q] || 0;

    /** The car's speed on the file's time as 1 s min/max (svg.Fold's series), from [utc, kmh] points. */
    function seriesOf(pts, t0, t1) {
        const b0 = Math.floor(t0 / 1000), n = Math.max(0, Math.min(6 * 3600, Math.floor(t1 / 1000) - b0 + 1));
        const lo = new Array(n).fill(null), hi = new Array(n).fill(null);
        pts.forEach(([u, k]) => {
            const i = Math.floor(u / 1000) - b0;
            if (i < 0 || i >= n) return;
            if (lo[i] === null || k < lo[i]) lo[i] = Math.round(k * 10) / 10;
            if (hi[i] === null || k > hi[i]) hi[i] = Math.round(k * 10) / 10;
        });
        return { b0, c: pts.length ? { car_kmh: { lo, hi } } : {} };
    }

    /** Is the match out of date: another sync version, or the trips around the file came, changed or went. */
    function stale(car, e) {
        if (!e.match || e.match.stale || e.match.v !== Y.V) return true;
        const near = nearTrips(car, e.info.t0, e.info.t1);
        const tried = e.match.tried || {};
        if (near.some((v) => !sameBasis(tried[v.trip], basisOf(v)))) return true;
        return Object.keys(tried).some((trip) => !near.some((v) => v.trip === trip));
    }

    /** Stale and not waiting after a failed match (RETRY_MS). */
    function due(x) {
        const e = files.get(x.car) && files.get(x.car).get(x.id);
        if (!e || !stale(x.car, e)) return false;
        const f = failed.get(x.car + '/' + x.id);
        return !f || cfg.now() - f >= RETRY_MS;
    }

    /** One file a pass: the newest that is due. */
    async function sweep() {
        const x = all().find(due);
        if (!x || closed) return;
        const key = x.car + '/' + x.id;
        try {
            await serial(() => matchFile(x.car, x.id));
            failed.delete(key);
        } catch (err) {
            failed.set(key, cfg.now());
            log.warn('racebox_match', { car: x.car, rb_id: x.id, result: 'error', reason: err.code || 'error' });
        }
        const left = all().filter(due).length;
        if (left) log.info('racebox_sweep', { left });
    }

    function schedule(ms) {
        if (closed) return;
        timer = setTimeout(() => {
            timer = null;
            running = sweep().catch((err) => log.error('racebox_sweep', { msg: String(err && (err.code || err.message) || err) }))
                .then(() => { running = null; schedule(sweepMs); });
        }, ms);
        if (timer.unref) timer.unref();
    }

    /* ---------------- upload, delete, rematch ---------------- */

    function cars() {
        const s = new Set(store.list().map((v) => v.car));
        Object.keys((ctx.keys && ctx.keys.data && ctx.keys.data.cars) || {}).forEach((c) => s.add(c));
        (cfg.tokens || []).forEach((t) => s.add(t.car));
        return Array.from(s).filter((c) => CAR_RE.test(c)).sort();
    }

    const back = (res, m, car, id) => H.redirect(res, (car && id ? '/racebox/' + car + '/' + id : '/racebox') + '?m=' + m);

    /**
     * POST /racebox/upload. o.beforeFile (receiver.js): the session's CSRF check when the request had no x-csrf-token
     * header (the old page's form sends _csrf as the first part): asked before the file's first byte, a no is 403 with
     * Connection: close and nothing written (racebox_upload.js).
     */
    async function upload(req, res, o) {
        // an answer before the body was read: read it away (at most uploadMax), else close the connection after
        const skip = async () => { if ((await H.drain(req, uploadMax)) !== 'ok') { res.setHeader('connection', 'close'); H.closeAfter(req, res); } };
        const boundary = U.boundaryOf(req.headers['content-type']);
        if (!boundary) {
            await skip();
            return H.sendHtml(res, 415, ctx.ui.page('Отклонено', '<h1>Запрос отклонён</h1><p><a href="/racebox">Назад</a></p>'));
        }
        if (!(await ensure())) { await skip(); return back(res, 'nodir'); }
        const free = await store.freeBytes(true);
        if (free !== null && free < cfg.minFree + uploadMax) { await skip(); return back(res, 'full'); }
        const tmp = path.join(tmpDir, Date.now() + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp');
        const hash = crypto.createHash('sha256');
        const gz = zlib.createGzip({ level: 6 });
        const out = fs.createWriteStream(tmp, { flags: 'wx', mode: 0o600 });
        const done = pipeline(gz, out).then(() => null, (err) => err);
        const r = await U.receive(req, {
            boundary, cap: uploadMax, fileField: 'file', beforeFile: o && o.beforeFile ? o.beforeFile : null,
            onData: (buf) => {
                hash.update(buf);
                if (gz.write(buf)) return Promise.resolve();
                // the file may fail meanwhile (ENOSPC): then 'drain' never comes, the pipeline's end does
                return new Promise((ok, no) => {
                    gz.once('drain', ok);
                    done.then((err) => (err ? no(err) : ok()));
                });
            }
        });
        gz.end();
        const werr = await done;
        const drop = () => fsp.unlink(tmp).catch(() => {});
        if (!r.ok || werr) {
            await drop();
            if (werr) log.warn('racebox_upload', { result: 'error', reason: werr.code || 'error' });
            if (r.error === 'too_big') return H.sendHtml(res, 413, ctx.ui.page('Слишком много', '<h1>Файл больше ' + Math.round(uploadMax / MiB) + ' МБ</h1><p><a href="/racebox">Назад</a></p>'), H.closeAfter(req, res));
            if (r.error === 'aborted') { try { res.destroy(); } catch (e) { /* gone */ } return; }
            if (r.error === 'csrf') {
                log.warn('racebox_upload', { result: 'refused', reason: 'csrf' });
                return H.sendHtml(res, 403, ctx.ui.page('Отклонено', '<h1>Запрос отклонён</h1><p>Страница устарела: обновите её и пришлите файл ещё раз. <a href="/racebox">Назад</a></p>'), H.closeAfter(req, res));
            }
            if (r.error === 'bad') return H.sendHtml(res, 400, ctx.ui.page('Отклонено', '<h1>Запрос отклонён</h1><p><a href="/racebox">Назад</a></p>'), H.closeAfter(req, res));
            return back(res, werr ? 'error' : r.error === 'no_file' ? 'no_file' : 'error');
        }
        const sha = hash.digest('hex');
        try {
            return await serial(() => place(res, tmp, sha, r));
        } finally { await drop(); }
    }

    /** After the bytes are in tmp: the parse, which car, a duplicate, the folder, the match. */
    async function place(res, tmp, sha, r) {
        const list = cars();
        if (!list.length) return back(res, 'no_car');
        let car = String(r.fields.car || '');
        if (car && list.indexOf(car) < 0) return back(res, 'which_car');
        const p = await R.parse(await openGz(tmp), { maxBytes: SRC_MAX });
        if (!p.ok) {
            log.info('racebox_upload', { car: car || null, result: 'refused', reason: p.error, bytes: r.bytes });
            return back(res, p.error === 'no_time' ? 'no_time' : 'bad');
        }
        const rb = p.rb;
        if (!car) {
            // not chosen: the only car, else the only one with a trip at the file's time
            const hit = list.length === 1 ? list : list.filter((c) => nearTrips(c, rb.utc[0], rb.utc[rb.n - 1]).length);
            if (hit.length !== 1) return back(res, 'which_car');
            car = hit[0];
        }
        const mine = files.get(car) || new Map();
        for (const [id, e] of mine) if (e.info.sha256 === sha) return back(res, 'dup', car, id);
        if (mine.size >= FILES_MAX) return back(res, 'many');
        const d = new Date(rb.utc[0]);
        const id = 'rb' + d.toISOString().replace(/[-:]/g, '').slice(0, 15) + '-' + sha.slice(0, 6);
        const dir = dirOf(car, id);
        try {
            await IO.ensureDir(path.join(root, car));
            await fsp.mkdir(dir, { mode: 0o700 });
            await fsp.rename(tmp, path.join(dir, 'src.gz'));
            await Files.fsyncDir(dir).catch(() => {});
            const info = {
                v: 1, id, car, name: r.filename, kind: p.kind, sha256: sha, bytes: r.bytes, uploaded: cfg.now(), n: rb.n, hz: p.hz,
                t0: rb.utc[0], t1: rb.utc[rb.n - 1], fields: p.fields, warnings: p.warnings
            };
            await IO.writeJson(path.join(dir, 'summary.json'), R.summary(rb), tmpDir);
            await IO.writeJson(path.join(dir, 'info.json'), info, tmpDir);
            put(car, id, info, null);
            log.info('racebox_upload', { car, rb_id: id, result: 'ok', samples: rb.n, hz: p.hz, bytes: r.bytes });
        } catch (e) {
            log.error('racebox_upload', { car, result: 'error', reason: e.code || 'error' });
            await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
            return back(res, 'error');
        }
        try { await matchFile(car, id, p); } catch (e) { log.warn('racebox_match', { car, rb_id: id, result: 'error', reason: e.code || 'error' }); }
        return back(res, 'ok', car, id);
    }

    async function action(req, res, name, form) {
        const car = String(form.get('car') || ''), id = String(form.get('id') || '');
        const e = CAR_RE.test(car) && ID_RE.test(id) && files.get(car) ? files.get(car).get(id) : null;
        if (!e) return ctx.ui.notFound(res);
        if (name === 'delete') {
            return serial(async () => {
                try {
                    await fsp.rm(dirOf(car, id), { recursive: true, force: true });
                    files.get(car).delete(id);
                    log.info('racebox_delete', { car, rb_id: id });
                    return back(res, 'deleted');
                } catch (err) {
                    log.error('racebox_delete', { car, rb_id: id, reason: err.code || 'error' });
                    return back(res, 'error', car, id);
                }
            });
        }
        if (name === 'rematch') {
            return serial(async () => {
                try { await matchFile(car, id); return back(res, 'rematched', car, id); } catch (err) {
                    log.warn('racebox_match', { car, rb_id: id, result: 'error', reason: err.code || 'error' });
                    return back(res, 'error', car, id);
                }
            });
        }
        return ctx.ui.notFound(res);
    }

    /* ---------------- pages ---------------- */

    const msgLine = (url) => {
        const m = url.searchParams.get('m');
        return Object.prototype.hasOwnProperty.call(MSG, m) ? '<p class="' + (['ok', 'deleted', 'rematched'].indexOf(m) >= 0 ? 'muted' : 'warn') + '">' + esc(MSG[m]) + '</p>' : '';
    };
    const span = (info) => date(info.t0) + '–' + hms(info.t1).slice(0, 5);
    const dur = (ms) => { const s = Math.round(ms / 1000); return (s >= 3600 ? Math.floor(s / 3600) + ' ч ' : '') + Math.floor(s % 3600 / 60) + ' мин ' + (s < 3600 ? s % 60 + ' с' : ''); };
    const num = (v, dec) => (isNum(v) ? S.num(v, dec) : '—');
    const qTag = (q) => '<span class="' + (q === 'ok' ? '' : 'warn') + '">' + esc(Q_RU[q] || q) + '</span>';

    /** «Часы машины отставали на 1,37 с»: a in ms (true utc = the car's + a). */
    function lagText(a) {
        if (!isNum(a)) return '—';
        const s = Math.abs(a) / 1000;
        if (s < 0.005) return 'часы машины точные';
        return 'часы машины ' + (a > 0 ? 'отставали' : 'спешили') + ' на ' + (s >= 100 ? dur(Math.abs(a)) : S.num(s, s >= 10 ? 1 : 2) + ' с');
    }

    function matchRows(car, e) {
        const mt = e.match;
        if (!mt) return '<p class="muted">Сверка с поездками ещё не сделана: обновите страницу через минуту.</p>';
        if (!mt.trips.length) return '<p>Поездок машины в это время нет' + (e.info.t0 ? ' (±15 мин)' : '') + '. Когда они придут, сверка сделается сама.</p>';
        let b = '<div class="wrap"><table><tr><th>Поездка</th><th>Сверка</th><th>Сдвиг</th><th>Уход часов</th><th>Скорости</th><th>Спидометр</th></tr>';
        mt.trips.forEach((x) => {
            Object.keys(x.boots).forEach((boot) => {
                const m = x.boots[boot];
                const link = store.index.has(car + '/' + x.trip) ? '<a href="/t/' + esc(car) + '/' + esc(x.trip) + '">' + date(x.start) + '</a>' : esc(x.trip) + ' <span class="muted">(удалена)</span>';
                b += '<tr><td>' + link + '</td><td>' + qTag(m.q) + (m.why && WHY_RU[m.why] ? ' <span class="muted">' + esc(WHY_RU[m.why]) + '</span>' : '') + '</td>' +
                    '<td>' + (m.q === 'bad' ? '—' : lagText(m.a)) + '</td><td>' + (isNum(m.b) && Math.abs(m.b) >= 5 ? num(m.b, 0) + ' ppm (' + num(Math.abs(m.b) * 3.6e-3, 2) + ' с/ч)' : '—') + '</td>' +
                    '<td>' + (isNum(m.r) ? 'r = ' + num(m.r, 4) + (isNum(m.rms_kmh) ? ', ±' + num(m.rms_kmh, 1) + ' км/ч' : '') : '—') + '</td>' +
                    '<td>' + (isNum(m.scale) ? (m.scale >= 1 ? '+' : '−') + num(Math.abs(m.scale - 1) * 100, 1) + ' %' : '—') + '</td></tr>';
            });
        });
        b += '</table></div>';
        if (mt.stale) b += '<p class="muted">Сверка скоро пересчитается.</p>';
        return b;
    }

    function links(car, id, short) {
        const base = '/racebox/' + esc(car) + '/' + esc(id);
        return '<a href="' + base + '.csv">' + (short ? 'CSV TO' : 'CSV (Telemetry Overlay)') + '</a> · <a href="' + base + '.csv?f=openlap">' + (short ? 'CSV OpenLap' : 'CSV (OpenLap)') +
            '</a> · <a href="' + base + '.vbo">' + (short ? 'VBO' : 'VBO (RaceChrono, Circuit Tools)') + '</a>';
    }

    function form(car, id, name, label) {
        return '<form method="post" action="/racebox/' + name + '"><input type="hidden" name="car" value="' + esc(car) + '"><input type="hidden" name="id" value="' + esc(id) + '"><button>' + esc(label) + '</button></form>';
    }

    function listPage(req, res, url) {
        const list = all();
        const cs = cars();
        let b = '<h1>RaceBox</h1>' + msgLine(url);
        b += '<p>Файл сессии RaceBox сверяется с поездками машины по скорости; на выходе один файл: позиция, скорость и перегрузки RaceBox 25 раз в секунду и данные машины (обороты, передача, наддув, температуры). RaceBox к машине по Bluetooth не подключается.</p>' +
            '<p class="muted">Где взять файл: racebox.pro → My Sessions → сессия → Export → CSV (формат времени UTC) или VBO.</p>';
        b += '<div class="box"><form method="post" action="/racebox/upload" enctype="multipart/form-data">' +
            (cs.length > 1 ? '<label>Машина <select name="car">' + cs.map((c) => '<option>' + esc(c) + '</option>').join('') + '</select></label> ' : '') +
            '<input type="file" name="file" accept=".csv,.vbo,text/csv" required> <button>Загрузить</button></form>' +
            '<p class="muted">До ' + Math.round(uploadMax / MiB) + ' МБ. Сверка с поездкой занимает несколько секунд.</p></div>';
        if (!list.length) { b += '<p>Файлов пока нет.</p>'; return H.sendHtml(res, 200, ctx.ui.page('RaceBox', b)); }
        b += '<div class="wrap"><table><tr><th>Время</th>' + (cs.length > 1 ? '<th>Машина</th>' : '') + '<th>Длительность</th><th>Гц</th><th>Поездки</th><th>Файл</th><th>Скачать</th></tr>';
        list.forEach((x) => {
            const tr = x.match ? x.match.trips : [];
            b += '<tr><td><a href="/racebox/' + esc(x.car) + '/' + esc(x.id) + '">' + span(x.info) + '</a></td>' + (cs.length > 1 ? '<td>' + esc(x.car) + '</td>' : '') +
                '<td>' + dur(x.info.t1 - x.info.t0) + '</td><td>' + num(x.info.hz, 0) + '</td>' +
                '<td>' + (x.match ? (tr.length ? tr.map((t) => qTag(t.q)).join(', ') : 'нет') : '<span class="muted">сверяется</span>') + '</td>' +
                '<td>' + esc(x.info.name) + '</td><td>' + links(x.car, x.id, true) + '</td></tr>';
        });
        b += '</table></div>';
        H.sendHtml(res, 200, ctx.ui.page('RaceBox', b));
    }

    async function filePage(req, res, url, car, id) {
        const e = files.get(car) && files.get(car).get(id);
        if (!e) return ctx.ui.notFound(res);
        const info = e.info;
        const sum = await IO.readJson(path.join(dirOf(car, id), 'summary.json'), 8 * MiB);
        let b = '<h1>RaceBox ' + span(info) + '</h1>' + msgLine(url);
        const st = sum && sum.stats ? sum.stats : {};
        b += '<div class="box"><dl>' +
            '<dt>Файл</dt><dd>' + esc(info.name) + ' · ' + esc(String(info.kind).toUpperCase()) + ' · ' + num(info.bytes / MiB, 1) + ' МБ</dd>' +
            '<dt>Время</dt><dd>' + date(info.t0) + ':' + hms(info.t0).slice(6) + ' – ' + hms(info.t1) + ' (' + dur(info.t1 - info.t0) + ')</dd>' +
            '<dt>Точки</dt><dd>' + info.n + ', ' + num(info.hz, 1) + ' Гц' + (isNum(st.gaps) && st.gaps ? ' · пропусков больше 0,5 с: ' + st.gaps : '') + '</dd>' +
            '<dt>Скорость</dt><dd>макс. ' + num(st.max_kmh, 0) + ' км/ч' + (isNum(st.dist_m) ? ' · ' + num(st.dist_m / 1000, 1) + ' км' : '') + '</dd>' +
            '<dt>Перегрузки</dt><dd>' + (isNum(st.g_lat) ? 'боковые до ' + num(st.g_lat, 2) + ' g, торможение до ' + num(st.g_brake, 2) + ' g, разгон до ' + num(st.g_acc, 2) + ' g' : '—') + '</dd>' +
            (isNum(st.sats) ? '<dt>Спутники</dt><dd>' + num(st.sats, 0) + ' (медиана)</dd>' : '') +
            '</dl></div>';
        (info.warnings || []).forEach((w) => { if (R.WARN_RU[w]) b += '<p class="muted">' + esc(R.WARN_RU[w]) + '</p>'; });
        b += '<h2>Сверка с машиной</h2>' + matchRows(car, e);
        b += '<p>' + links(car, id) + ' · <a href="/racebox/' + esc(car) + '/' + esc(id) + '.' + esc(info.kind) + '?src=1">исходный файл</a></p>';
        b += '<p>' + form(car, id, 'rematch', 'Сверить заново') + ' ' + form(car, id, 'delete', 'Удалить файл') + '</p>';
        if (sum && sum.series) {
            const fold = new S.Fold(info.t0, info.t1, 1000);
            fold.addSeries(sum.series);
            if (e.match && e.match.car_series) fold.addSeries(e.match.car_series);
            const short = info.t1 - info.t0 < 15 * 60000;
            const xLabel = (m) => { const p = clock.parts(m); return p2(p.h) + ':' + p2(p.mi) + (short ? ':' + p2(p.s) : ''); };
            const lg = (series) => series.filter((s) => fold.has(s.key)).map((s) => '<span class="lg"><i style="background:' + s.color + '"></i>' + esc(s.label) + '</span>').join('');
            const sp = [{ key: 'rb_kmh', label: 'RaceBox', color: '#1f77b4' }, { key: 'car_kmh', label: 'Машина (после сверки)', color: '#d62728' }];
            const g = [{ key: 'g_long', label: 'Продольные', color: '#1f77b4' }, { key: 'g_lat', label: 'Боковые', color: '#d62728' }];
            const c1 = S.lineChart(fold, { series: sp, xLabel, title: 'Скорость' });
            if (c1) b += '<h3>Скорость, км/ч</h3><div>' + lg(sp) + '</div>' + c1;
            const c2 = S.lineChart(fold, { series: g, xLabel, title: 'Перегрузки' });
            if (c2) b += '<h3>Перегрузки RaceBox, g</h3><div>' + lg(g) + '</div>' + c2;
        }
        const track = sum && Array.isArray(sum.track) ? S.trackChart(sum.track) : '';
        if (track) b += '<h2>Трек RaceBox</h2><div>' + S.trackLegend() + '</div>' + track;
        H.sendHtml(res, 200, ctx.ui.page('RaceBox ' + span(info), b));
    }

    async function download(req, res, url, car, id, ext) {
        const e = files.get(car) && files.get(car).get(id);
        if (!e) return ctx.ui.notFound(res);
        const info = e.info;
        const base = car + '_' + id;
        if (url.searchParams.get('src') === '1') {
            res.setTimeout(MERGE_IDLE_MS);  // a client that reads nothing for 2 min: its socket goes
            if (ext.slice(1) !== info.kind) return ctx.ui.notFound(res);
            let src;
            try { src = await openGz(path.join(dirOf(car, id), 'src.gz')); } catch (err) { return ctx.ui.notFound(res); }
            res.writeHead(200, H.headers({ 'content-type': info.kind === 'csv' ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8', 'content-disposition': 'attachment; filename="' + base + '_racebox.' + info.kind + '"' }));
            await pipeline(src, res).catch(() => { try { res.destroy(); } catch (x) { /* gone */ } });
            return;
        }
        const vbo = ext === '.vbo', ol = !vbo && url.searchParams.get('f') === 'openlap';
        // made into a tmp file in the queue (a 4 h file read is ~70 MB: one heavy job at a time, a few seconds), then
        // sent from the file outside it: a slow or stalled client holds nothing but its file
        const tmp = tmpName();
        let made;
        try {
            made = await serial(() => makeMerged(tmp, car, id, vbo ? 'vbo' : ol ? 'openlap' : 'csv'));
        } catch (err) {
            await fsp.unlink(tmp).catch(() => {});
            log.error('racebox_merge', { car, rb_id: id, result: 'error', reason: err.code || 'error' });
            return H.sendHtml(res, 500, ctx.ui.page('Ошибка', '<h1>Не получилось собрать файл</h1><p>Подробности: docker compose logs receiver</p>'));
        }
        if (!made) { await fsp.unlink(tmp).catch(() => {}); return ctx.ui.notFound(res); }
        let fh = null;
        try {
            fh = await fsp.open(tmp, 'r');
            const st = await fh.stat();
            await fsp.unlink(tmp).catch(() => {});      // open: the bytes stay until the handle closes
            const rs = fh.createReadStream();
            fh = null;                                  // the stream closes it
            res.setTimeout(MERGE_IDLE_MS);              // a client that reads nothing for 2 min: its socket goes
            res.writeHead(200, H.headers({
                'content-type': vbo ? 'text/plain; charset=utf-8' : 'text/csv; charset=utf-8', 'content-length': String(st.size),
                'content-disposition': 'attachment; filename="' + base + (vbo ? '.vbo' : ol ? '_openlap.csv' : '.csv') + '"'
            }));
            await pipeline(rs, res).catch(() => { try { res.destroy(); } catch (x) { /* gone */ } });
        } finally {
            if (fh) await fh.close().catch(() => {});
            await fsp.unlink(tmp).catch(() => {});
        }
    }

    const tmpName = () => path.join(tmpDir, Date.now() + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp');

    /** The merged file of (car, id) into tmp: kind 'csv' | 'openlap' | 'vbo'. -> true, or false when the file is gone. */
    async function makeMerged(tmp, car, id, kind) {
        const e = files.get(car) && files.get(car).get(id);
        if (!e) return false;
        if (!e.match || e.match.stale) await matchFile(car, id).catch(() => {});
        const p = await readSrc(car, id);
        if (!p.ok) return false;
        const plan = [];
        for (const x of (files.get(car).get(id).match || { trips: [] }).trips) {
            const boots = {};
            Object.keys(x.boots).forEach((k) => { if (M.usable(x.boots[k])) boots[k] = x.boots[k]; });
            if (!Object.keys(boots).length) continue;
            const t = await store.getTrip(car, x.trip);
            if (t) plan.push({ t, boots });
        }
        const keys = M.carColumns(plan.map((x) => x.t));
        const W = kind === 'vbo' ? R.vboWriter(p.rb, keys) : kind === 'openlap' ? R.openlapWriter(p.rb, keys) : R.csvWriter(p.rb, keys);
        const out = fs.createWriteStream(tmp, { flags: 'wx', mode: 0o600 });
        const closed2 = new Promise((ok, no) => { out.on('finish', ok); out.on('error', no); });
        let err = null;
        out.on('error', (x) => { err = x; });
        let buf = W.head();
        const flush = async (end) => {
            if (err) throw err;
            if (!end && buf.length < 65536) return true;
            const more = out.write(buf);
            buf = '';
            if (!more) {
                await new Promise((ok) => {
                    const go = () => { out.removeListener('drain', go); out.removeListener('error', go); ok(); };
                    out.on('drain', go); out.on('error', go);
                });
            }
            if (err) throw err;
            return true;
        };
        await M.join(p.rb, plan, keys, (t, seq) => store.readSegGz(car, t.trip, seq), cfg.unzipMax, (i, vals) => { buf += W.line(i, vals); }, () => flush(false));
        await flush(true);
        out.end();
        await closed2;
        return true;
    }

    /** The box on the trip page: the files that cover this trip. */
    async function tripBox(car, trip) {
        const mine = files.get(car);
        if (!mine) return '';
        const hit = [];
        mine.forEach((e, id) => { if (e.match && e.match.trips.some((x) => x.trip === trip)) hit.push({ id, e }); });
        if (!hit.length) return '';
        let b = '<h2>RaceBox</h2><div class="box">';
        hit.sort((a, c) => a.e.info.t0 - c.e.info.t0).forEach(({ id, e }) => {
            const x = e.match.trips.find((y) => y.trip === trip);
            b += '<p><a href="/racebox/' + esc(car) + '/' + esc(id) + '">' + span(e.info) + '</a>, ' + num(e.info.hz, 0) + ' Гц · сверка: ' + qTag(x.q) + ' · ' + links(car, id) + '</p>';
        });
        return b + '</div>';
    }


    /* ---------------- the same as data for the new page (lib/ui_web.js) ---------------- */

    const msgData = (m) => (Object.prototype.hasOwnProperty.call(MSG, m) ? { code: m, tone: ['ok', 'deleted', 'rematched'].indexOf(m) >= 0 ? 'ok' : 'warn', text: MSG[m] } : null);
    const linkData = (car, id) => {
        const base = '/racebox/' + car + '/' + id;
        return { to: base + '.csv', openlap: base + '.csv?f=openlap', vbo: base + '.vbo' };
    };

    function listData(m) {
        const cs = cars();
        return {
            message: msgData(m), cars: cs, uploadMb: Math.round(uploadMax / MiB), ready, nodir: !ready && !!dirWhy,
            files: all().map((x) => ({
                car: x.car, id: x.id, span: span(x.info), t0: x.info.t0, dur: dur(x.info.t1 - x.info.t0), hz: isNum(x.info.hz) ? Math.round(x.info.hz) : null, name: String(x.info.name || ''),
                matching: !x.match, trips: x.match ? x.match.trips.map((t) => ({ q: t.q, qRu: Q_RU[t.q] || t.q })) : [], links: linkData(x.car, x.id)
            }))
        };
    }

    /** One file: its numbers, the match rows (in words), the charts' series and the track as the summary keeps them. */
    async function fileData(car, id, m) {
        const e = CAR_RE.test(car) && ID_RE.test(id) && files.get(car) && files.get(car).get(id);
        if (!e) return null;
        const info = e.info;
        const sum = await IO.readJson(path.join(dirOf(car, id), 'summary.json'), 8 * MiB);
        const st = sum && sum.stats ? sum.stats : {};
        const mt = e.match;
        const rows = [];
        (mt ? mt.trips : []).forEach((x) => {
            Object.keys(x.boots).forEach((boot) => {
                const b = x.boots[boot];
                rows.push({
                    trip: x.trip, tripThere: store.index.has(car + '/' + x.trip), start: date(x.start), q: b.q, qRu: Q_RU[b.q] || b.q, why: b.why && WHY_RU[b.why] ? WHY_RU[b.why] : null,
                    lag: b.q === 'bad' ? '—' : lagText(b.a), drift: isNum(b.b) && Math.abs(b.b) >= 5 ? num(b.b, 0) + ' ppm (' + num(Math.abs(b.b) * 3.6e-3, 2) + ' с/ч)' : '—',
                    fit: isNum(b.r) ? 'r = ' + num(b.r, 4) + (isNum(b.rms_kmh) ? ', ±' + num(b.rms_kmh, 1) + ' км/ч' : '') : '—',
                    speedo: isNum(b.scale) ? (b.scale >= 1 ? '+' : '−') + num(Math.abs(b.scale - 1) * 100, 1) + ' %' : '—'
                });
            });
        });
        return {
            car, id, message: msgData(m), span: span(info), name: String(info.name || ''), kind: String(info.kind), mb: num(info.bytes / MiB, 1),
            from: date(info.t0) + ':' + hms(info.t0).slice(6), to: hms(info.t1), dur: dur(info.t1 - info.t0), n: info.n, hz: num(info.hz, 1),
            stats: {
                gaps: isNum(st.gaps) ? st.gaps : 0, max_kmh: isNum(st.max_kmh) ? st.max_kmh : null, km: isNum(st.dist_m) ? st.dist_m / 1000 : null,
                g_lat: isNum(st.g_lat) ? st.g_lat : null, g_brake: isNum(st.g_brake) ? st.g_brake : null, g_acc: isNum(st.g_acc) ? st.g_acc : null, sats: isNum(st.sats) ? st.sats : null
            },
            warnings: (info.warnings || []).filter((w) => R.WARN_RU[w]).map((w) => R.WARN_RU[w]),
            match: { state: !mt ? 'none' : !mt.trips.length ? 'empty' : 'ok', stale: !!(mt && mt.stale), rows },
            links: Object.assign(linkData(car, id), { src: '/racebox/' + car + '/' + id + '.' + info.kind + '?src=1' }),
            t0: info.t0, t1: info.t1, series: sum && sum.series ? sum.series : null, carSeries: mt && mt.car_series ? mt.car_series : null,
            track: sum && Array.isArray(sum.track) ? sum.track : null
        };
    }

    /** The files that cover a trip, for the trip page. */
    function tripData(car, trip) {
        const mine = files.get(car);
        if (!mine) return [];
        const hit = [];
        mine.forEach((e, id) => { if (e.match && e.match.trips.some((x) => x.trip === trip)) hit.push({ id, e }); });
        return hit.sort((a, c) => a.e.info.t0 - c.e.info.t0).map(({ id, e }) => {
            const x = e.match.trips.find((y) => y.trip === trip);
            return { car, id, span: span(e.info), hz: isNum(e.info.hz) ? Math.round(e.info.hz) : null, q: x.q, qRu: Q_RU[x.q] || x.q, links: linkData(car, id) };
        });
    }

    await load();
    if (typeof cfg.raceboxHook === 'function') cfg.raceboxHook({ sweep, matchFile, stale, files });

    return {
        name: 'racebox',
        api: {},
        page(p) {
            if (p === '/racebox') return listPage;
            const m = PAGE_RE.exec(p);
            if (!m) return null;
            return (req, res, url) => (m[3] ? download(req, res, url, m[1], m[2], m[3]) : filePage(req, res, url, m[1], m[2]));
        },
        actions: { prefix: '/racebox/', names: ['delete', 'rematch'], run: (req, res, name, form) => action(req, res, name, form) },
        uploads: { prefix: '/racebox/', names: ['upload'], max: uploadMax, run: (req, res, name, o) => upload(req, res, o) },
        nav: [{ href: '/racebox', label: 'RaceBox' }],
        tripBox: (car, trip) => tripBox(car, trip),
        data: { list: listData, file: fileData, trip: tripData },     // the same as data for the new page (lib/ui_web.js)
        async start() { schedule(firstMs); },
        async close() {
            closed = true;
            if (timer) { clearTimeout(timer); timer = null; }
            if (running) await running;
            await chain;
        }
    };
}

module.exports = { make, LOG_FIELDS, REFUSED, UPLOAD_MAX, ID_RE, MSG };
