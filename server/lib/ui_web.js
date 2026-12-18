'use strict';
/**
 * ui_web.js - the owner's new web page (server/web: React, Tailwind, shadcn/ui), a receiver module (receiver.js
 * MODULE_FILES). Behind the same Basic login as the old pages:
 *
 *   /ui/, /ui/<screen>     the page (dist/index.html): one script and one style sheet of its own, nothing from elsewhere
 *   /ui/assets/<file>      its built files (names carry a hash: cached for a year)
 *   /ui/api/app            the frame: version, time zone, which modules there are, pairings waiting
 *   /ui/api/trips?p=N      the trips, newest first; disk use
 *   /ui/api/trip?car=&trip=[&more=1]   one trip: its numbers, the charts' columns, the G-G grid, the track (in metres
 *                          from its own corner: no latitude or longitude, only the first point for «на карте»), the report
 *   /ui/api/thumbs?car=&trips=a,b   the list's little pictures: speed (48 points) and the track's shape (0..100, no coordinates)
 *   /ui/api/cars?m=        pairing and the cars' keys; m: the message after a button, as /cars?m=
 *   /ui/api/records        «Рекорды»;   /ui/api/tg?m=   «Telegram» (both from the reports module, lib/report_web.js)
 *
 * GET only. The page's buttons post the very forms of the old pages (/cars/*, /tg/*), checked there as before
 * (receiver.js: same origin, form-encoded); the page then reads the message code from where that answer redirects.
 * Without dist/ (not built) /ui/ says how to build it and the old pages go on as they are.
 */
const fs = require('fs');
const path = require('path');
const H = require('./http');
const F = require('./format');
const T = require('./trips');
const S = require('./svg');
const PG = require('./pages');

const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; " +
    "connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const TYPES = {
    '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
    '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
    '.txt': 'text/plain; charset=utf-8'
};
const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const SCREEN_RE = /^\/ui(\/(t\/[a-z0-9][a-z0-9-]{0,31}\/[A-Za-z0-9][A-Za-z0-9-]{5,63}|cars|records|tg|cams)?)?\/?$/;
const COLS = 600;                       // the charts' columns
const TRACK_MAX = 3000;                 // the track's points at most
const COLORS = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#a855f7', '#14b8a6', '#ec4899', '#64748b'];
const NOT_CHARTED = new Set(['lat', 'lon', 'gnss_lat', 'gnss_lon']);
const isNum = (v) => typeof v === 'number' && isFinite(v);

function make(ctx) {
    const { cfg, store, keys } = ctx;
    const dist = path.resolve(ctx.env && ctx.env.RECV_WEB_DIR ? String(ctx.env.RECV_WEB_DIR) : path.join(__dirname, '..', 'web', 'dist'));
    const built = () => fs.existsSync(path.join(dist, 'index.html'));
    ctx.uiLink = built();
    const mod = (name) => (ctx.mods || []).find((m) => m.name === name) || null;
    const clock = T.tzClock(cfg.tz);

    /* ---------------- the files ---------------- */

    function sendFile(res, file, cache) {
        return new Promise((resolve) => {
            const rs = fs.createReadStream(file);
            rs.on('error', () => { if (!res.headersSent) ctx.ui.notFound(res); else res.destroy(); resolve(); });
            rs.on('open', () => {
                let size = null;
                try { size = fs.fstatSync(rs.fd).size; } catch (e) { /* unknown */ }
                const h = { 'content-type': path.extname(file) === '.html' ? 'text/html; charset=utf-8' : TYPES[path.extname(file)] || 'application/octet-stream', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff' };
                if (size !== null) h['content-length'] = String(size);
                if (cache) h['cache-control'] = 'private, max-age=31536000, immutable';
                res.writeHead(200, H.headers(h));
                rs.pipe(res);
            });
            rs.on('end', resolve);
            res.on('close', () => { rs.destroy(); resolve(); });
        });
    }

    function index(req, res) {
        if (!built()) {
            return H.sendHtml(res, 503, ctx.ui.page('Новый вид', '<h1>Новый вид не собран</h1><p>Соберите его: <code>docker compose up -d --build</code> ' +
                '(или на машине разработчика <code>npm ci &amp;&amp; npm run build</code> в server/web).</p><p><a href="/">Старые страницы</a> работают как раньше.</p>'));
        }
        return sendFile(res, path.join(dist, 'index.html'), false);
    }

    function asset(req, res, name, dir) {
        if (!FILE_RE.test(name) || name.indexOf('..') >= 0 || !TYPES[path.extname(name)]) return ctx.ui.notFound(res);
        const file = path.join(dist, dir, name);
        if (path.dirname(file) !== path.join(dist, dir)) return ctx.ui.notFound(res);
        return sendFile(res, file, dir === 'assets');
    }

    /* ---------------- the data ---------------- */

    const json = (res, obj) => H.sendJson(res, 200, obj);
    const round = (v, dec) => (isNum(v) ? Math.round(v * Math.pow(10, dec)) / Math.pow(10, dec) : null);
    const decOf = (k) => { const c = F.BY_KEY[k]; return c && isNum(c.dec) ? Math.min(3, c.dec) : 2; };
    const unitOf = (k) => { const c = F.BY_KEY[k]; return c ? (PG.UNITS[c.unit] !== undefined ? PG.UNITS[c.unit] : c.unit) : ''; };
    const labelOf = (k) => (F.BY_KEY[k] ? F.BY_KEY[k].ru : k);

    function maxOf(m) {
        const boost = Math.max(isNum(m.boost_fes_kpa) ? m.boost_fes_kpa : -Infinity, isNum(m.boost_dme_kpa) ? m.boost_dme_kpa : -Infinity);
        return {
            speed: round(m.speed_kmh, 0), rpm: round(m.rpm, 0), boost: isFinite(boost) ? Math.round(boost) : null,
            oil: round(m.oil_temp_c, 0), coolant: round(m.coolant_temp_c, 0), gearbox: round(m.gearbox_oil_temp_c, 0)
        };
    }

    function app(req, res) {
        json(res, {
            version: ctx.version || null, tz: cfg.tz, built: built(),
            modules: { cams: !!mod('cams'), reports: !!mod('reports') },
            pending: keys.pendingList().length, pairOpen: keys.windowLeft() > 0
        });
    }

    function trips(req, res, url) {
        const all = store.list();
        const per = cfg.listPage;
        const pages = Math.max(1, Math.ceil(all.length / per));
        let pg = Number(url.searchParams.get('p') || 1);
        if (!(pg >= 1 && pg <= pages)) pg = 1;
        const now = cfg.now();
        let km30 = 0, n30 = 0, ms30 = 0;
        const days = new Map();                 // the last 14 days in RECV_TZ: km and trips per calendar day
        const day = (ms) => { const p = clock.parts(ms); return p.y + '-' + String(p.mo).padStart(2, '0') + '-' + String(p.d).padStart(2, '0'); };
        for (let i = 13; i >= 0; i--) days.set(day(now - i * 86400000), { km: 0, n: 0 });
        all.forEach((t) => {
            if (!t.timeKnown) return;
            if (now - t.start < 30 * 86400000) { km30 += t.dist_m / 1000; n30++; ms30 += t.moving_ms || 0; }
            const d = days.get(day(t.start));
            if (d) { d.km += t.dist_m / 1000; d.n++; }
        });
        json(res, {
            disk: { used: store.used, max: cfg.maxBytes, free: store.statfs.free, pct: round(store.used / cfg.maxBytes * 100, 1) },
            pending: keys.pendingList().length,
            total: all.length, month: { trips: n30, km: round(km30, 1), moving_ms: ms30 },
            days: Array.from(days, ([k, v]) => ({ day: k, km: round(v.km, 1), n: v.n })),
            page: pg, pages, manyCars: new Set(all.map((t) => t.car)).size > 1,
            trips: all.slice((pg - 1) * per, pg * per).map((t) => ({
                car: t.car, trip: t.trip, start: t.timeKnown ? t.start : null, duration_ms: t.duration_ms, moving_ms: t.moving_ms,
                km: round(t.dist_m / 1000, 1), max: maxOf(t.max), segs: t.segs, missing: t.missing, final: t.final, bytes: t.bytes
            }))
        });
    }

    async function trip(req, res, url) {
        const car = url.searchParams.get('car') || '', tripId = url.searchParams.get('trip') || '';
        if (!F.CAR_RE.test(car) || !F.TRIP_RE.test(tripId)) return H.sendJson(res, 404, { error: 'not_found' });
        const t = await store.getTrip(car, tripId);
        if (!t || !t.segs.length) return H.sendJson(res, 404, { error: 'not_found' });
        const more = url.searchParams.get('more') === '1';
        const v = T.tripView(t);
        const t0 = t.segs[0].mono0, t1 = t.segs[t.segs.length - 1].mono1;
        const fold = new S.Fold(t0, t1, COLS);
        const usePos = t.gps_pos > 0;
        let pts = [], stride = 1, k = 0;
        const gg = {};
        for (const e of t.segs) {
            const sum = await store.readSegSummary(car, tripId, e.seq);
            if (!sum) continue;
            fold.addSeries(sum.series);
            if (!more) {
                ((sum.gps ? (usePos ? sum.gps.pos : sum.gps.gnss) : null) || []).forEach((pt) => {
                    if (k++ % stride) return;
                    pts.push(pt);
                    if (pts.length > TRACK_MAX) { pts = pts.filter((x, i) => i % 2 === 0); stride *= 2; }
                });
                Object.keys(sum.gg || {}).forEach((c) => { gg[c] = (gg[c] || 0) + sum.gg[c]; });
            }
        }
        const series = (key) => {
            const s = fold.get(key);
            if (!s || !s.n) return null;
            const d = decOf(key);
            const lo = [], hi = [], brk = [];
            let same = true;
            for (let i = 0; i < COLS; i++) {
                lo.push(round(s.lo[i], d));
                hi.push(round(s.hi[i], d));
                if (lo[i] !== hi[i]) same = false;
                if (s.brk[i]) brk.push(i);
            }
            return same ? { v: lo, brk } : { lo, hi, brk };
        };
        const charted = new Set();
        const chart = (title, unit, list, h) => {
            const ser = list.map((x, i) => {
                const key = Array.isArray(x) ? x[0] : x;
                return { key, label: labelOf(key), color: COLORS[i % COLORS.length], dash: Array.isArray(x) && !!x[1] };
            }).filter((s) => fold.has(s.key));
            if (!ser.length) return null;
            ser.forEach((s) => charted.add(s.key));
            return { title, unit, h: h || null, series: ser };
        };
        const charts = PG.CHARTS.map((c) => chart(c.title, c.unit, c.keys, c.h)).filter(Boolean);
        const rest = fold.keys().filter((k1) => !charted.has(k1) && !NOT_CHARTED.has(k1) && !(F.BY_KEY[k1] && F.BY_KEY[k1].geo));
        const others = [];
        const byUnit = new Map();
        rest.forEach((k1) => {
            const g = F.BY_KEY[k1] ? unitOf(k1) : '?';
            if (!byUnit.has(g)) byUnit.set(g, []);
            byUnit.get(g).push(k1);
        });
        byUnit.forEach((ks, u) => {
            for (let i = 0; i < ks.length; i += 6) {
                const part = ks.slice(i, i + 6);
                const one = part.length === 1 && F.BY_KEY[part[0]];
                const title = u === '?' ? 'Новые столбцы' : one ? F.BY_KEY[part[0]].ru : 'Прочее';
                others.push(chart(title, u === '?' ? '' : u, part, 140));
            }
        });
        const data = {};
        (more ? rest : Array.from(charted)).forEach((k1) => { const s = series(k1); if (s) data[k1] = s; });
        if (more) return json(res, { t0, t1, cols: COLS, others: others.filter(Boolean), data });

        const off = v.timeKnown ? v.start - t0 : null;
        // the track in metres from its south-west corner: the shape and the speed, never where it was
        let track = null;
        const tp = pts.filter((p) => p && isNum(p[1]) && isNum(p[2]));
        if (tp.length >= 2) {
            let la0 = Infinity, la1 = -Infinity, lo0 = Infinity, lo1 = -Infinity;
            tp.forEach((p) => { la0 = Math.min(la0, p[1]); la1 = Math.max(la1, p[1]); lo0 = Math.min(lo0, p[2]); lo1 = Math.max(lo1, p[2]); });
            const kx = 111320 * Math.cos((la0 + la1) / 2 * Math.PI / 180), ky = 110540;
            track = {
                src: usePos ? 'pos' : 'gnss', w: Math.round((lo1 - lo0) * kx), h: Math.round((la1 - la0) * ky),
                pts: tp.map((p) => [Math.round((p[2] - lo0) * kx), Math.round((p[1] - la0) * ky), isNum(p[4]) ? Math.round(p[4]) : null, p[0] - t0]),
                bands: S.BANDS.map((b) => [isFinite(b[0]) ? b[0] : null, b[1]]),
                osm: 'https://www.openstreetmap.org/?mlat=' + tp[0][1].toFixed(6) + '&mlon=' + tp[0][2].toFixed(6) + '#map=15/' + tp[0][1].toFixed(6) + '/' + tp[0][2].toFixed(6)
            };
        }
        const reports = mod('reports');
        let report = null;
        if (reports && reports.data) {
            try { report = await reports.data.trip(car, tripId, v); } catch (e) { ctx.log.error('ui_trip_report', { msg: String(e && (e.code || e.message) || e) }); }
        }
        const base = '/t/' + car + '/' + tripId;
        json(res, {
            car, trip: tripId,
            view: {
                start: v.start, end: v.end, timeKnown: v.timeKnown, clock: v.clock, duration_ms: v.duration_ms, moving_ms: v.moving_ms,
                km: round(v.dist_m / 1000, 1), dist_src: v.dist_src, avg: v.moving_ms > 0 ? round(v.dist_m / 1000 / (v.moving_ms / 3600000), 0) : null,
                max: Object.assign(maxOf(v.max), { boost_fes: round(v.max.boost_fes_kpa, 0), boost_dme: round(v.max.boost_dme_kpa, 0), intake: round(v.max.intake_temp_c, 0) }),
                ambient: [round(v.min.ambient_temp_c, 1), round(v.max.ambient_temp_c, 1)],
                g: { long: [round(v.min.g_long, 2), round(v.max.g_long, 2)], lat: [round(v.min.g_lat, 2), round(v.max.g_lat, 2)] },
                segs: v.segs, missing: v.missing, final: v.final, variants: v.variants, rows: v.rows, bytes: v.bytes, app: v.app || null,
                lost: v.lost || 0, warn: v.warn || 0
            },
            t0, t1, off, cols: COLS, charts, others: others.filter(Boolean).map((c) => ({ title: c.title, unit: c.unit, n: c.series.length })), data,
            gg: Object.keys(gg).length ? { n: T.GG_N, range: T.GG_RANGE, cells: gg } : null,
            track, report,
            files: { csv: base + '.csv', excel: base + '.csv?excel=1', gpx: track ? base + '.gpx' : null }
        });
    }

    /**
     * The trip list's little pictures: speed over the trip (48 points, the highest of each stretch) and the track's
     * shape (up to 64 points, 0..100 keeping its proportions; no coordinates). Kept in memory by the trip's size, so a
     * trip that grows is drawn again.
     */
    const thumbCache = new Map();
    async function thumbOf(car, tripId) {
        const t = await store.getTrip(car, tripId);
        if (!t || !t.segs.length) return null;
        const ck = car + '/' + tripId + '/' + t.segs.length + '/' + t.bytes;
        if (thumbCache.has(ck)) { const v = thumbCache.get(ck); thumbCache.delete(ck); thumbCache.set(ck, v); return v; }
        const N = 48;
        const t0 = t.segs[0].mono0, span = Math.max(1000, t.segs[t.segs.length - 1].mono1 - t0 + 1000);
        const sp = new Array(N).fill(null);
        const usePos = t.gps_pos > 0;
        let pts = [], stride = 1, k = 0;
        for (const e of t.segs) {
            const sum = await store.readSegSummary(car, tripId, e.seq);
            if (!sum) continue;
            const c = sum.series && sum.series.c && sum.series.c.speed_kmh;
            const hi = c ? (c.v || c.hi) : null;
            if (Array.isArray(hi)) {
                for (let i = 0; i < hi.length; i++) {
                    if (!isNum(hi[i])) continue;
                    const x = Math.min(N - 1, Math.max(0, Math.floor(((sum.series.b0 + i) * 1000 - t0) / span * N)));
                    if (sp[x] === null || hi[i] > sp[x]) sp[x] = hi[i];
                }
            }
            ((sum.gps ? (usePos ? sum.gps.pos : sum.gps.gnss) : null) || []).forEach((pt) => {
                if (k++ % stride) return;
                if (isNum(pt[1]) && isNum(pt[2])) pts.push(pt);
                if (pts.length > 256) { pts = pts.filter((x, i) => i % 2 === 0); stride *= 2; }
            });
        }
        let track = null;
        if (pts.length >= 2) {
            let la0 = Infinity, la1 = -Infinity, lo0 = Infinity, lo1 = -Infinity;
            pts.forEach((p) => { la0 = Math.min(la0, p[1]); la1 = Math.max(la1, p[1]); lo0 = Math.min(lo0, p[2]); lo1 = Math.max(lo1, p[2]); });
            const kx = Math.cos((la0 + la1) / 2 * Math.PI / 180);
            const w = (lo1 - lo0) * kx, h = la1 - la0, sc = 100 / Math.max(w, h, 1e-9);
            const step = Math.max(1, Math.ceil(pts.length / 64));
            track = pts.filter((p, i) => i % step === 0 || i === pts.length - 1).map((p) => [Math.round((p[2] - lo0) * kx * sc), Math.round((la1 - p[1]) * sc)]);
        }
        const v = { speed: sp.map((x) => (x === null ? null : Math.round(x))), track };
        thumbCache.set(ck, v);
        if (thumbCache.size > 300) thumbCache.delete(thumbCache.keys().next().value);
        return v;
    }

    async function thumbs(req, res, url) {
        const car = url.searchParams.get('car') || '';
        const list = String(url.searchParams.get('trips') || '').split(',').filter(Boolean).slice(0, 50);
        if (!F.CAR_RE.test(car) || !list.every((x) => F.TRIP_RE.test(x))) return H.sendJson(res, 404, { error: 'not_found' });
        const out = {};
        for (const tr of list) out[tr] = await thumbOf(car, tr);
        json(res, out);
    }

    async function cars(req, res, url) {
        const left = keys.windowLeft();
        const mk = url.searchParams.get('m');
        const MSG = PG.MSG || {};
        const m = Object.prototype.hasOwnProperty.call(MSG, mk) ? (mk === 'open' && !(left > 0) ? MSG.expired : mk === 'expired' ? null : MSG[mk]) : null;
        const list = keys.carsList();
        const onDisk = await store.carsOnDisk();
        onDisk.forEach((c) => { if (!list.some((x) => x.car === c)) list.push({ car: c, added: 0, keys: [] }); });
        const out = [];
        for (const c of list) {
            const logs = await store.listLogs(c.car);
            out.push({
                car: c.car,
                keys: c.keys.map((k1) => ({ fp: k1.fp, static: !!k1.static, added: k1.static ? null : k1.added || null, used: k1.used || null, app: k1.app || null })),
                logs: logs.slice(0, 5).map((l) => ({ name: l.name, bytes: l.bytes, href: '/cars/' + c.car + '/logs/' + l.name })), logsMore: Math.max(0, logs.length - 5)
            });
        }
        json(res, {
            message: m, pair: cfg.pair === 'off' ? 'off' : 'on', left: left > 0 ? left : 0,
            pending: keys.pendingList().map((p) => ({ id: p.id, code: p.code, car: p.car, app: p.app || null, ip: p.ip || null, at: p.at })),
            cars: out
        });
    }

    async function fromReports(res, fn, arg) {
        const r = mod('reports');
        if (!r || !r.data) return H.sendJson(res, 404, { error: 'no_reports' });
        return json(res, await r.data[fn](arg));
    }

    const API = {
        '/ui/api/app': app,
        '/ui/api/trips': trips,
        '/ui/api/trip': trip,
        '/ui/api/thumbs': thumbs,
        '/ui/api/cars': cars,
        '/ui/api/records': (req, res) => fromReports(res, 'records'),
        '/ui/api/tg': (req, res, url) => fromReports(res, 'tg', url.searchParams.get('m'))
    };

    function page(p) {
        if (p.indexOf('/ui') !== 0) return null;
        if (API[p]) return API[p];
        let m = /^\/ui\/assets\/([^/]+)$/.exec(p);
        if (m) return (req, res) => asset(req, res, m[1], 'assets');
        m = /^\/ui\/([^/]+\.(svg|png|ico|webmanifest|txt))$/.exec(p);
        if (m) return (req, res) => asset(req, res, m[1], '');
        if (p === '/ui') return (req, res) => H.redirect(res, '/ui/');
        if (SCREEN_RE.test(p)) return index;
        return null;
    }

    return { name: 'ui', api: {}, page, nav: [] };
}

module.exports = { make, CSP };
