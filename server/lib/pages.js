'use strict';
/**
 * pages.js - the owner's web page, in Russian, made on the server (no script on the page), behind the login page
 * (lib/login.js; receiver.js lets a request through only with a live session):
 *
 *   /                      the trips, newest first; disk use, pairings waiting
 *   /t/<car>/<trip>        one trip: its numbers, the charts (svg.js), the GPS track, the downloads
 *   /t/<car>/<trip>.csv    the whole trip as one CSV (?excel=1: for Excel in Russian), streamed
 *   /t/<car>/<trip>.gpx    the track
 *   /cars                  pairing (open the window, «Принять» / «Отклонить»), the cars' keys («Отключить ключ»), app logs
 *   POST /cars/open|close|approve|reject|revoke   checked to come from this page (http.js sameOrigin) and to carry the
 *                          session's CSRF token (receiver.js; http.js sendHtml puts it into every form)
 *   «Выйти» in the header: POST /logout (login.js)
 *
 * Every value from the car goes through esc(); ids must match rec_format's strict patterns, anything else is 404.
 */
const fs = require('fs');
const F = require('./format');
const H = require('./http');
const T = require('./trips');
const S = require('./svg');

const esc = S.esc;
const UNITS = { 'km/h': 'км/ч', rpm: 'об/мин', kPa: 'кПа', '°C': '°C', bar: 'бар', g: 'g', '%': '%', Nm: 'Н·м', L: 'л', km: 'км', V: 'В', m: 'м', '°': '°', '': '' };
const COLORS = ['#1f77b4', '#d62728', '#2ca02c', '#ff7f0e', '#9467bd', '#8c564b', '#e377c2', '#17becf'];

/** The fixed charts of the trip page; the rest go under «Остальные датчики». */
const CHARTS = [
    { title: 'Скорость', unit: 'км/ч', keys: ['speed_kmh'] },
    { title: 'Обороты', unit: 'об/мин', keys: ['rpm', ['rev_limit_rpm', true]] },
    { title: 'Передача', unit: '', keys: ['gear'], h: 100 },
    { title: 'Наддув', unit: 'кПа', keys: ['boost_fes_kpa', 'boost_dme_kpa', ['boost_target_kpa', true]] },
    { title: 'Температуры', unit: '°C', keys: ['coolant_temp_c', 'oil_temp_c', 'gearbox_oil_temp_c', 'intake_temp_c', 'charge_air_temp_c', 'ambient_temp_c'] },
    { title: 'Давление масла', unit: 'бар', keys: ['oil_press_bar'] },
    { title: 'Перегрузки', unit: 'g', keys: ['g_long', 'g_lat'] }
];
const NOT_CHARTED = new Set(['lat', 'lon', 'gnss_lat', 'gnss_lon']);

const CSS = 'body{font:15px/1.4 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;color:#222;background:#f6f6f6}' +
    'header{background:#222;color:#fff;padding:8px 14px}header a{color:#fff;margin-right:14px;text-decoration:none}' +
    'main{padding:12px 14px;max-width:1100px}h1{font-size:22px;margin:6px 0 12px}h2{font-size:18px;margin:22px 0 8px}h3{font-size:16px;margin:14px 0 6px}' +
    'table{border-collapse:collapse;background:#fff;font-size:14px}td,th{border:1px solid #ddd;padding:4px 7px;text-align:left;white-space:nowrap}' +
    'th{background:#eee}.wrap{overflow-x:auto}.warn{color:#a35b00;font-weight:600}.muted{color:#777}.code{font:600 26px/1.1 monospace;letter-spacing:2px}' +
    'svg{display:block;width:100%;height:auto;margin:4px 0 2px}svg.gg{max-width:340px}svg.trk{max-width:640px}' +
    '.lg{display:inline-block;margin-right:12px;font-size:13px}.lg i{display:inline-block;width:12px;height:12px;margin-right:4px;vertical-align:-1px}' +
    'button{font:inherit;padding:5px 12px;cursor:pointer}form{display:inline}dl{display:grid;grid-template-columns:max-content 1fr;gap:3px 14px;margin:0}' +
    'dt{color:#666}dd{margin:0}.box{background:#fff;border:1px solid #ddd;padding:10px 12px;margin:8px 0}' +
    'header form{float:right}header form button{padding:0 2px;border:0;background:none;color:#fff;cursor:pointer;font:inherit;text-decoration:underline}' +
    'form.login{display:block;max-width:320px}form.login input{font:inherit;width:100%;box-sizing:border-box;padding:6px 8px;margin-top:2px}';

/* ---------------- words and numbers ---------------- */

function num(v, dec) {
    if (typeof v !== 'number' || !isFinite(v)) return '—';
    return S.num(v, dec);
}
function bytes(n) {
    if (!(n >= 0)) return '—';
    if (n < 1024 * 1024) return num(n / 1024, n < 10240 ? 1 : 0) + ' КБ';
    if (n < 1024 * 1024 * 1024) return num(n / 1048576, n < 10 * 1048576 ? 1 : 0) + ' МБ';
    return num(n / 1073741824, 1) + ' ГБ';
}
function dur(ms) {
    if (!(ms >= 0)) return '—';
    const s = Math.round(ms / 1000);
    if (s < 60) return s + ' с';
    const m = Math.floor(s / 60);
    if (m < 60) return m + ' мин';
    return Math.floor(m / 60) + ' ч ' + String(m % 60).padStart(2, '0') + ' мин';
}
function plural(n, one, few, many) {
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b > 1 && b < 5) return few;
    if (b === 1) return one;
    return many;
}
function ranges(list) {
    return list.slice(0, 5).map((r) => (r[0] === r[1] ? String(r[0]) : r[0] + '–' + r[1])).join(', ') + (list.length > 5 ? ', …' : '');
}

/** The messages of /cars after a button (?m=), shared with the new page (lib/ui_web.js). */
const MSG = {
    open: 'Сопряжение открыто на 10 минут.',
    expired: 'Сопряжение закрылось: 10 минут прошли.',
    closed: 'Сопряжение закрыто.',
    approved: 'Машина подключена. Сопряжение закрыто.',
    rejected: 'Запрос отклонён.',
    revoked: 'Ключ отключён: машина с ним больше ничего не отправит.',
    gone: 'Этого запроса уже нет: код истёк или уже принят.'
};

function make(ctx) {
    const { cfg, store, keys } = ctx;
    const clock = T.tzClock(cfg.tz);
    const p2 = (n) => String(n).padStart(2, '0');
    const date = (ms) => { if (typeof ms !== 'number') return '—'; const p = clock.parts(ms); return p2(p.d) + '.' + p2(p.mo) + '.' + p.y + ' ' + p2(p.h) + ':' + p2(p.mi); };
    const hm = (ms, sec) => { const p = clock.parts(ms); return p2(p.h) + ':' + p2(p.mi) + (sec ? ':' + p2(p.s) : ''); };

    /**
     * A whole page. opts.bare: no header (the login page and the answers to a request without a session: no links into
     * the site, no «Выйти»). The header's «Выйти» is a form: http.js sendHtml gives it the session's token.
     */
    function page(title, body, extraHead, opts) {
        const bare = !!(opts && opts.bare);
        return '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
            '<meta name="robots" content="noindex"><title>' + esc(title) + '</title><style>' + CSS + '</style>' + (extraHead || '') + '</head><body>' +
            (bare ? '' : '<header><a href="/">Поездки</a>' + (ctx.nav || []).map((n) => '<a href="' + esc(n.href) + '">' + esc(n.label) + '</a>').join('') +
                '<a href="/cars">Машины и сопряжение</a>' + (ctx.uiLink ? '<a href="/?old=0">Новый вид</a>' : '') +
                '<form method="post" action="/logout"><button type="submit">Выйти</button></form></header>') +
            '<main>' + body + '</main></body></html>';
    }

    /** opts.bare: without the site's header (an answer before the session gate: ui_web.js publicFile). */
    function notFound(res, opts) {
        H.sendHtml(res, 404, page('Не найдено', '<h1>Не найдено</h1><p>Такой страницы нет.</p>', '', opts));
    }

    /* ---------------- / ---------------- */

    function list(req, res, url) {
        const all = store.list();
        const per = cfg.listPage;
        const pages = Math.max(1, Math.ceil(all.length / per));
        let pg = Number(url.searchParams.get('p') || 1);
        if (!(pg >= 1 && pg <= pages)) pg = 1;
        const trips = all.slice((pg - 1) * per, pg * per);
        const manyCars = new Set(all.map((t) => t.car)).size > 1;
        const pend = keys.pendingList().length;
        let b = '<h1>Поездки</h1>';
        const pct = store.used / cfg.maxBytes * 100;
        b += '<p>Диск: ' + bytes(store.used) + ' из ' + bytes(cfg.maxBytes) + ' (' + num(pct, 0) + ' %)' +
            (store.statfs.free !== null ? ' · свободно на сервере ' + bytes(store.statfs.free) : '') + '</p>';
        if (pct >= 100) b += '<p class="warn">Место для поездок кончилось — новые сегменты не принимаются (RECV_MAX_BYTES).</p>';
        else if (pct >= 80) b += '<p class="warn">Место для поездок почти кончилось.</p>';
        if (pend) b += '<p class="warn"><a href="/cars">Ждут подтверждения: ' + pend + '</a></p>';
        if (!trips.length) {
            b += '<p>Поездок пока нет. Подключите машину на странице <a href="/cars">«Машины и сопряжение»</a>.</p>';
            return H.sendHtml(res, 200, page('Поездки', b));
        }
        b += '<div class="wrap"><table><tr><th>Начало</th>' + (manyCars ? '<th>Машина</th>' : '') +
            '<th>Длительность</th><th>Км</th><th>Макс. км/ч</th><th>Макс. об/мин</th><th>Наддув, кПа</th><th>Масло, °C</th><th>ОЖ, °C</th><th>КПП, °C</th><th>Сегменты</th><th>Размер</th></tr>';
        trips.forEach((t) => {
            const boost = Math.max(t.max.boost_fes_kpa === undefined ? -Infinity : t.max.boost_fes_kpa, t.max.boost_dme_kpa === undefined ? -Infinity : t.max.boost_dme_kpa);
            const segs = t.segs + (t.missing.length ? ' <span class="warn">пропущены ' + esc(ranges(t.missing)) + '</span>' : '') + (t.final ? '' : ' <span class="muted">(не закончена)</span>');
            b += '<tr><td><a href="/t/' + esc(t.car) + '/' + esc(t.trip) + '">' + (t.timeKnown ? date(t.start) : 'время неизвестно · ' + esc(t.trip)) + '</a></td>' +
                (manyCars ? '<td>' + esc(t.car) + '</td>' : '') +
                '<td>' + dur(t.duration_ms) + '</td><td>' + num(t.dist_m / 1000, 1) + '</td><td>' + num(t.max.speed_kmh, 0) + '</td><td>' + num(t.max.rpm, 0) +
                '</td><td>' + num(boost, 0) + '</td><td>' + num(t.max.oil_temp_c, 0) + '</td><td>' + num(t.max.coolant_temp_c, 0) + '</td><td>' + num(t.max.gearbox_oil_temp_c, 0) +
                '</td><td>' + segs + '</td><td>' + bytes(t.bytes) + '</td></tr>';
        });
        b += '</table></div>';
        if (pages > 1) {
            b += '<p>';
            for (let i = 1; i <= pages; i++) b += (i === pg ? '<b>' + i + '</b>' : '<a href="/?p=' + i + '">' + i + '</a>') + ' ';
            b += '</p>';
        }
        H.sendHtml(res, 200, page('Поездки', b));
    }

    /* ---------------- /t/<car>/<trip> ---------------- */

    async function trip(req, res, car, tripId) {
        const t = await store.getTrip(car, tripId);
        if (!t || !t.segs.length) return notFound(res);
        const v = T.tripView(t);
        const t0 = t.segs[0].mono0, t1 = t.segs[t.segs.length - 1].mono1;
        const fold = new S.Fold(t0, t1, 1000);
        const usePos = t.gps_pos > 0;
        let pts = [], stride = 1, k = 0;
        const gg = {};
        for (const e of t.segs) {
            const sum = await store.readSegSummary(car, tripId, e.seq);
            if (!sum) continue;
            fold.addSeries(sum.series);
            const src = sum.gps ? (usePos ? sum.gps.pos : sum.gps.gnss) : null;
            (src || []).forEach((pt) => {
                if (k++ % stride) return;
                pts.push(pt);
                if (pts.length > 4000) { pts = pts.filter((x, i) => i % 2 === 0); stride *= 2; }
            });
            Object.keys(sum.gg || {}).forEach((c) => { gg[c] = (gg[c] || 0) + sum.gg[c]; });
        }
        const off = v.timeKnown ? v.start - t0 : null;
        const short = t1 - t0 < 15 * 60000;
        const xLabel = (m) => (off !== null ? hm(m + off, short) : '+' + dur(m - t0));
        let b = '<h1>Поездка ' + (v.timeKnown ? date(v.start) : '(время неизвестно)') + '</h1>';
        const avg = v.moving_ms > 0 ? v.dist_m / 1000 / (v.moving_ms / 3600000) : null;
        const temp = (k1) => num(v.max[k1], 0);
        b += '<div class="box"><dl>' +
            '<dt>Машина</dt><dd>' + esc(car) + ' · поездка ' + esc(tripId) + '</dd>' +
            '<dt>Длительность</dt><dd>' + dur(v.duration_ms) + (v.moving_ms ? ', в движении ' + dur(v.moving_ms) : '') + '</dd>' +
            '<dt>Расстояние</dt><dd>' + num(v.dist_m / 1000, 1) + ' км' + (v.dist_src === 'gps' ? ' (по GPS)' : '') + '</dd>' +
            '<dt>Скорость</dt><dd>макс. ' + num(v.max.speed_kmh, 0) + ' км/ч' + (avg !== null ? ', средняя в движении ' + num(avg, 0) + ' км/ч' : '') + '</dd>' +
            '<dt>Обороты</dt><dd>макс. ' + num(v.max.rpm, 0) + ' об/мин</dd>' +
            '<dt>Наддув</dt><dd>макс. ' + num(v.max.boost_fes_kpa, 0) + ' кПа (FES), ' + num(v.max.boost_dme_kpa, 0) + ' кПа (блок мотора)</dd>' +
            '<dt>Температуры, макс.</dt><dd>масло ' + temp('oil_temp_c') + ' °C, ОЖ ' + temp('coolant_temp_c') + ' °C, КПП ' + temp('gearbox_oil_temp_c') + ' °C, впуск ' + temp('intake_temp_c') + ' °C</dd>' +
            '<dt>Снаружи</dt><dd>' + num(v.min.ambient_temp_c, 1) + ' … ' + num(v.max.ambient_temp_c, 1) + ' °C</dd>' +
            '<dt>Перегрузки</dt><dd>продольные ' + num(v.min.g_long, 2) + ' … ' + num(v.max.g_long, 2) + ' g, боковые ' + num(v.min.g_lat, 2) + ' … ' + num(v.max.g_lat, 2) + ' g</dd>' +
            '<dt>Сегменты</dt><dd>' + v.segs + (v.missing.length ? ' <span class="warn">пропущены ' + esc(ranges(v.missing)) + '</span>' : '') +
            (v.final ? '' : ' <span class="muted">(последний ещё не пришёл)</span>') + (v.variants ? ' · другие версии: ' + v.variants : '') + '</dd>' +
            '<dt>Данные</dt><dd>' + v.rows + ' ' + plural(v.rows, 'строка', 'строки', 'строк') + ', ' + bytes(v.bytes) + (v.app ? ' · Cat Clusters ' + esc(v.app) : '') + '</dd>' +
            '</dl></div>';
        if (!v.timeKnown) b += '<p class="warn">Часы машины не были выставлены: время записи неизвестно, на графиках — минуты от начала.</p>';
        else if (v.clock === 'partial') b += '<p class="muted">Часть сегментов записана до того, как машина выставила часы; их время досчитано по соседним.</p>';
        if (v.lost) b += '<p class="warn">Машина потеряла ' + v.lost + ' ' + plural(v.lost, 'сегмент', 'сегмента', 'сегментов') + ' этой поездки: на флеше кончилось место.</p>';
        if (v.warn) b += '<p class="muted">В ' + v.warn + ' ' + plural(v.warn, 'сегменте', 'сегментах', 'сегментах') + ' были испорченные ячейки — они оставлены пустыми.</p>';
        // the modules' boxes (server/receiver.js MODULE_FILES): a module that throws is logged, the page still shows
        for (const mod of ctx.mods || []) {
            if (typeof mod.tripBox !== 'function') continue;
            try { b += (await mod.tripBox(car, tripId, v)) || ''; } catch (e) { ctx.log.error('trip_box', { name: mod.name, msg: String(e && (e.code || e.message) || e) }); }
        }
        const base = '/t/' + esc(car) + '/' + esc(tripId);
        b += '<p><a href="' + base + '.csv">CSV</a> · <a href="' + base + '.csv?excel=1">CSV для Excel</a>' + (pts.length ? ' · <a href="' + base + '.gpx">GPX</a>' : '');
        if (pts.length) {
            const lat = pts[0][1].toFixed(6), lon = pts[0][2].toFixed(6);
            b += ' · <a rel="noreferrer noopener" href="https://www.openstreetmap.org/?mlat=' + lat + '&amp;mlon=' + lon + '#map=15/' + lat + '/' + lon + '">Открыть на OpenStreetMap</a>';
        }
        b += '</p>';
        const charted = new Set();
        const legend = (series) => series.map((s) => '<span class="lg"><i style="background:' + s.color + '"></i>' + esc(s.label) + (s.dash ? ' (пунктир)' : '') + '</span>').join('');
        const chartHtml = (title, unit, keysList, h) => {
            const series = keysList.map((x, i) => {
                const key = Array.isArray(x) ? x[0] : x;
                const c = F.BY_KEY[key];
                return { key, label: c ? c.ru : key, color: COLORS[i % COLORS.length], dash: Array.isArray(x) && x[1] };
            }).filter((s) => fold.has(s.key));
            if (!series.length) return '';
            series.forEach((s) => charted.add(s.key));
            const svg = S.lineChart(fold, { series, xLabel, h, title });
            return '<h3>' + esc(title) + (unit ? ', ' + esc(unit) : '') + '</h3>' + (series.length > 1 ? '<div>' + legend(series) + '</div>' : '') + svg;
        };
        b += '<h2>Графики</h2>';
        CHARTS.forEach((c) => { b += chartHtml(c.title, c.unit, c.keys, c.h); });
        const ggSvg = S.ggChart(gg, T.GG_N, T.GG_RANGE);
        if (ggSvg) b += '<h3>Перегрузки: продольные и боковые вместе</h3>' + ggSvg;
        const track = S.trackChart(pts);
        if (track) b += '<h2>Трек GPS</h2><div>' + S.trackLegend() + '</div>' + track + '<p class="muted">' + (usePos ? 'Положение по навигации машины.' : 'Положение по приёмнику GNSS.') + '</p>';
        // everything else, grouped by unit
        const rest = fold.keys().filter((k1) => !charted.has(k1) && !NOT_CHARTED.has(k1) && !(F.BY_KEY[k1] && F.BY_KEY[k1].geo));
        if (rest.length) {
            const byUnit = new Map();
            rest.forEach((k1) => {
                const c = F.BY_KEY[k1];
                const u = c ? (UNITS[c.unit] !== undefined ? UNITS[c.unit] : c.unit) : '';
                const g = c ? u : '?';
                if (!byUnit.has(g)) byUnit.set(g, []);
                byUnit.get(g).push(k1);
            });
            let inner = '';
            byUnit.forEach((ks, u) => {
                for (let i = 0; i < ks.length; i += 6) {
                    const part = ks.slice(i, i + 6);
                    const one = part.length === 1 && F.BY_KEY[part[0]];
                    const title = u === '?' ? 'Новые столбцы' : one ? F.BY_KEY[part[0]].ru : 'Прочее';
                    inner += chartHtml(title, u === '?' ? '' : u, part, 140);
                }
            });
            b += '<details><summary>Остальные датчики (' + rest.length + ')</summary>' + inner + '</details>';
        }
        H.sendHtml(res, 200, page('Поездка ' + (v.timeKnown ? date(v.start) : tripId), b));
    }

    /* ---------------- downloads ---------------- */

    async function csv(req, res, car, tripId, url) {
        const t = await store.getTrip(car, tripId);
        if (!t || !t.segs.length) return notFound(res);
        const excel = url.searchParams.get('excel') === '1';
        res.writeHead(200, H.headers({
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': 'attachment; filename="' + car + '_' + tripId + (excel ? '_excel' : '') + '.csv"'
        }));
        await T.writeCsv(res, t, (seq) => store.readSegGz(car, tripId, seq), { excel, tz: cfg.tz, unzipMax: cfg.unzipMax });
    }

    async function gpx(req, res, car, tripId) {
        const t = await store.getTrip(car, tripId);
        if (!t || !t.segs.length || !(t.gps_pos > 0 || t.gps_gnss > 0)) return notFound(res);
        res.writeHead(200, H.headers({
            'content-type': 'application/gpx+xml; charset=utf-8',
            'content-disposition': 'attachment; filename="' + car + '_' + tripId + '.gpx"'
        }));
        await T.writeGpx(res, t, (seq) => store.readSegGz(car, tripId, seq), { unzipMax: cfg.unzipMax });
    }

    function logFile(req, res, car, name) {
        const file = store.logFile(car, name);
        if (!file) return notFound(res);
        return new Promise((resolve) => {
            const rs = fs.createReadStream(file);
            rs.on('error', () => { if (!res.headersSent) notFound(res); else res.destroy(); resolve(); });
            rs.on('open', () => {
                res.writeHead(200, H.headers({ 'content-type': 'application/gzip', 'content-disposition': 'attachment; filename="' + name + '"' }));
                rs.pipe(res);
            });
            rs.on('end', resolve);
            res.on('close', () => { rs.destroy(); resolve(); });
        });
    }

    /* ---------------- /cars ---------------- */


    async function cars(req, res, url) {
        const pend = keys.pendingList();
        const left = keys.windowLeft();
        // ?m=open is what the page reloads every 10 s while open: once the window ran out it says so, not «открыто»
        const mk = url.searchParams.get('m');
        const m = Object.prototype.hasOwnProperty.call(MSG, mk) ? (mk === 'open' && !(left > 0) ? MSG.expired : mk === 'expired' ? null : MSG[mk]) : null;
        let b = '<h1>Машины и сопряжение</h1>' + (m ? '<p class="box">' + esc(m) + '</p>' : '');
        b += '<h2>Сопряжение</h2>';
        if (cfg.pair === 'off') b += '<p>Сопряжение выключено (RECV_PAIR=off).</p>';
        else if (left > 0) {
            b += '<p>Сопряжение открыто ещё ' + Math.max(1, Math.ceil(left / 60000)) + ' мин. В машине: «Ещё › Самописец › Сервер» — наберите адрес этого сайта. ' +
                'Здесь появится код: сверьте его с кодом на экране машины и нажмите «Принять».</p>' +
                '<form method="post" action="/cars/close"><button>Закрыть сопряжение</button></form>';
        } else {
            b += '<p>Чтобы подключить машину, откройте сопряжение, затем в машине: «Ещё › Самописец › Сервер» — наберите адрес этого сайта.</p>' +
                '<form method="post" action="/cars/open"><button>Открыть сопряжение на 10 минут</button></form>';
        }
        if (pend.length) {
            b += '<div class="wrap"><table><tr><th>Код</th><th>Машина</th><th>Версия</th><th>Адрес</th><th>Когда</th><th></th></tr>';
            pend.forEach((p) => {
                b += '<tr><td class="code">' + esc(p.code.slice(0, 3) + ' ' + p.code.slice(3)) + '</td><td>' + esc(p.car) + '</td><td>' + esc(p.app || '—') +
                    '</td><td>' + esc(p.ip || '—') + '</td><td>' + date(p.at) + '</td><td>' +
                    '<form method="post" action="/cars/approve"><input type="hidden" name="id" value="' + esc(p.id) + '"><button>Принять</button></form> ' +
                    '<form method="post" action="/cars/reject"><input type="hidden" name="id" value="' + esc(p.id) + '"><button>Отклонить</button></form></td></tr>';
            });
            b += '</table></div>';
        } else if (left > 0) b += '<p class="muted">Запросов пока нет. Страница обновляется сама.</p>';
        b += '<h2>Машины</h2>';
        const list = keys.carsList();
        const onDisk = await store.carsOnDisk();
        onDisk.forEach((c) => { if (!list.some((x) => x.car === c)) list.push({ car: c, added: 0, keys: [] }); });
        if (!list.length) b += '<p>Пока ни одной.</p>';
        for (const c of list) {
            b += '<h3>' + esc(c.car) + '</h3>';
            if (c.keys.length) {
                b += '<div class="wrap"><table><tr><th>Ключ</th><th>Добавлен</th><th>Последний раз</th><th>Версия</th><th></th></tr>';
                c.keys.forEach((k1) => {
                    b += '<tr><td><code>' + esc(k1.fp) + '</code></td><td>' + (k1.static ? 'RECV_TOKENS (для проверки)' : date(k1.added)) + '</td><td>' +
                        (k1.used ? date(k1.used) : '—') + '</td><td>' + esc(k1.app || '—') + '</td><td>' +
                        (k1.static ? '' : '<form method="post" action="/cars/revoke"><input type="hidden" name="car" value="' + esc(c.car) +
                            '"><input type="hidden" name="fp" value="' + esc(k1.fp) + '"><button>Отключить ключ</button></form>') + '</td></tr>';
                });
                b += '</table></div>';
            } else b += '<p class="muted">Ключей нет: машина не сможет отправлять, пока её не подключат снова.</p>';
            const logs = await store.listLogs(c.car);
            if (logs.length) {
                b += '<p>Журналы приложения: ' + logs.slice(0, 5).map((l) => '<a href="/cars/' + esc(c.car) + '/logs/' + esc(l.name) + '">' + esc(l.name) + '</a> (' + bytes(l.bytes) + ')').join(', ') +
                    (logs.length > 5 ? ' и ещё ' + (logs.length - 5) : '') + '</p>';
            }
        }
        const refresh = left > 0 && !pend.length ? '<meta http-equiv="refresh" content="10">' : '';
        H.sendHtml(res, 200, page('Машины и сопряжение', b, refresh));
    }

    /** The POST actions of /cars (form bodies, already checked to come from this page). */
    async function action(req, res, name, form) {
        if (name === 'open') {
            if (cfg.pair === 'off') return H.redirect(res, '/cars');
            keys.openWindow();
            return H.redirect(res, '/cars?m=open');
        }
        if (name === 'close') { keys.closeWindow(); return H.redirect(res, '/cars?m=closed'); }
        if (name === 'approve') {
            const id = form.get('id') || '';
            const car = /^[0-9a-f]{16}$/.test(id) ? await keys.approve(id) : null;
            if (car) await store.mkdirs(store.carDir(car)).catch(() => {});
            return H.redirect(res, '/cars?m=' + (car ? 'approved' : 'gone'));
        }
        if (name === 'reject') {
            const id = form.get('id') || '';
            const ok = /^[0-9a-f]{16}$/.test(id) && await keys.reject(id);
            return H.redirect(res, '/cars?m=' + (ok ? 'rejected' : 'gone'));
        }
        if (name === 'revoke') {
            const car = form.get('car') || '', fp = form.get('fp') || '';
            const ok = F.CAR_RE.test(car) && await keys.revoke(car, fp);
            return H.redirect(res, '/cars' + (ok ? '?m=revoked' : ''));
        }
        return notFound(res);
    }

    return { list, trip, csv, gpx, cars, action, logFile, notFound, page };
}

module.exports = { make, esc, bytes, dur, plural, ranges, UNITS, CHARTS, MSG };
