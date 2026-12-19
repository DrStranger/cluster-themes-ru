'use strict';
/**
 * report_pages.js - the owner's pages of the trip reports (server/REPORTS.md "Pages"), in Russian, no script:
 *
 *   the «Отчёт» box on /t/<car>/<trip>   warnings, the drive modes' shares, runs (conditions, «рекорд», «неточно»), tyres,
 *                                        the Telegram line
 *   /records «Рекорды»                    best 0-100 and 80-120, the tens, the latest 20, other records, tyres
 *   /tg «Telegram»                        off / not answering / the binding code / bound (check, unbind), send errors
 *
 * Everything from a file goes through esc(): the bridge's files (tg/out) are written by another process. Times on
 * these pages are in RECV_TZ like the rest of the site.
 */
const H = require('./http');
const S = require('./svg');
const X = require('./report_text');
const C = require('./report_calc');

const esc = S.esc;
const isNum = (v) => typeof v === 'number' && isFinite(v);
const PULSE_STALE_MS = 15 * 60000;
const EMPTY = 'Разгонов пока нет. 0–100 с места и 80–120 замеряет сама машина (Cat Clusters 0.31 и новее), в поездках старых версий их находит сервер.';
const CAR_NOTE = '«Машина» — время замерила сама машина; без пометки — сервер нашёл разгон в записи поездки.';
const SKIP_RU = {
    short: 'короткая поездка', old: 'поездка старше суток', bridge_off: 'Telegram был выключен', no_chat: 'чат не был привязан',
    no_dir: 'ошибка папок на сервере', error: 'ошибка на сервере'
};
const FAIL_RU = { 400: 'Telegram отказал', 403: 'бот заблокирован в чате', expired: 'больше суток в очереди', blocked: 'бот заблокирован в чате' };
/**
 * The drive modes in Russian: report_calc modeCode's names (a plug-in hybrid's without PHEV_) and a run's mode bucket
 * from the car (sport, comfort, eco). A code not here shows as it came.
 */
const MODE_RU = Object.freeze({
    SPORT: 'Спорт', SPORT_DYNAMIC: 'Спорт', SPORT_STANDARD: 'Спорт', SPORT_PLUS: 'Спорт+', SPORT_EXPERT: 'Спорт+',
    SPORT_INDIVIDUAL: 'Спорт индивидуальный',
    COMFORT: 'Комфорт', COMFORT_PLUS: 'Комфорт+', COMFORT_INDIVIDUAL: 'Комфорт индивидуальный',
    ECO: 'Эко Про', ECO_PRO: 'Эко Про', ECO_PRO_EFFICIENT: 'Эко Про', ECO_PRO_PLUS: 'Эко Про+', ECO_PRO_INDIVIDUAL: 'Эко Про индивидуальный',
    ADAPTIVE: 'Адаптивный',
    HYBRID_STANDARD: 'Гибрид', HYBRID_ECO: 'Гибрид Эко Про', HYBRID_COMFORT: 'Гибрид Комфорт',
    ELECTRIC_STANDARD: 'Электро', ELECTRIC_INDIVIDUAL: 'Электро индивидуальный', BATTERYCONTROL: 'Контроль заряда', BOOST: 'Boost'
});
const MODES_SHOWN = 8;

/** A drive_mode (a CSV cell, a wire number, a run's bucket) in Russian; an unknown one as it came; null for none. */
function modeName(x) {
    const code = C.modeCode(x);
    if (code === null) return null;
    return MODE_RU[code.toUpperCase().replace(/\s+/g, '_').replace(/^PHEV_/, '')] || code;
}

/**
 * A report's drive modes (report_calc: [{ mode, ms }]) -> { text: «Спорт индивидуальный 62%, Комфорт 38%», list: [{ code,
 * label, ms, pct }] } or null (none, an older report, a broken entry only). One entry per Russian name (code: its longest
 * code), the longest first, at most MODES_SHOWN; pct whole, of the whole time, summing to 100 by the largest remainders
 * (0 shows as «<1%»; next to one, the longest says 99, not 100).
 */
function modeShares(list) {
    if (!Array.isArray(list)) return null;
    const by = new Map();
    list.slice(0, 64).forEach((x) => {
        if (!x || typeof x !== 'object' || !isNum(x.ms) || x.ms <= 0) return;
        const label = modeName(x.mode);
        if (label === null) return;
        const e = by.get(label);
        if (!e) by.set(label, { code: C.modeCode(x.mode), label, ms: x.ms, top: x.ms });
        else {
            e.ms += x.ms;
            if (x.ms > e.top) { e.top = x.ms; e.code = C.modeCode(x.mode); }
        }
    });
    const all = Array.from(by.values()).sort((a, b) => b.ms - a.ms || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
    if (!all.length) return null;
    const total = all.reduce((a, e) => a + e.ms, 0);
    all.forEach((e) => { const q = e.ms * 100 / total; e.pct = Math.floor(q); e.rest = q - e.pct; });
    let left = 100 - all.reduce((a, e) => a + e.pct, 0);
    all.slice().sort((a, b) => b.rest - a.rest || b.ms - a.ms).forEach((e) => { if (left > 0) { e.pct++; left--; } });
    if (all.length > 1 && all[0].pct === 100) all[0].pct = 99;          // «99%, Эко Про <1%», not «100%, <1%»
    const shown = all.slice(0, MODES_SHOWN).map((e) => ({ code: e.code, label: e.label, ms: Math.round(e.ms), pct: e.pct }));
    return { text: shown.map((e) => e.label + ' ' + (e.pct ? e.pct + '%' : '<1%')).join(', '), list: shown };
}

const MSG = {
    code: 'Код готов.',
    unbind: 'Чат отвязан. Через несколько секунд мост перестанет туда писать.',
    test: 'Пробное сообщение поставлено в очередь.',
    nochat: 'Чат не привязан: сначала получите код и отправьте его боту.',
    nodir: 'Нет доступа к папке data/tg на сервере. На сервере: sudo chown -R 1000:1000 data',
    error: 'Не получилось записать файл на сервере. Подробности: docker compose logs receiver'
};

function make(o) {
    const { cfg, store, rs, text, ui } = o;
    const num = X.num;
    const when = (ms) => (isNum(ms) ? text.day(ms) + ' ' + text.hm(ms) : '—');
    const gearTxt = (g) => (isNum(g) && g >= 1 && g <= 10 ? String(g) : '—');
    /** After a run's time: «машина» for the car's own, «неточно» for a low rate. */
    const tags = (r, rec) => (r.source === 'car' ? ' <span class="muted">' + X.CAR_WORD + '</span>' : '') +
        (r.quality !== 'ok' ? ' <span class="muted">неточно</span>' : rec ? ' <b>рекорд</b>' : '');
    const tripLink = (car, trip, label) => (store.index.has(car + '/' + trip)
        ? '<a href="/t/' + esc(car) + '/' + esc(trip) + '">' + label + '</a>'
        : label + ' <span class="muted">(поездка удалена)</span>');

    /** A run's drive mode in Russian and its gearbox program: «Спорт индивидуальный / S», or ''. */
    const modeProg = (r) => [modeName(r.drive_mode), r.program].filter((x) => typeof x === 'string' && x).join(' / ');

    /** A run's conditions for a table row. */
    function condCells(r) {
        return '<td>' + gearTxt(r.gear_start) + (isNum(r.gear_end) && r.gear_end !== r.gear_start ? '→' + gearTxt(r.gear_end) : '') + '</td>' +
            '<td>' + (isNum(r.ambient_c) ? num(r.ambient_c, 0) + ' °C' : '—') + '</td><td>' + (isNum(r.oil_c) ? num(r.oil_c, 0) + ' °C' : '—') + '</td>' +
            '<td>' + esc(modeProg(r) || '—') + '</td>';
    }
    const condHead = '<th>Передача</th><th>Снаружи</th><th>Масло</th><th>Режим / КПП</th>';

    /* ---------------- the trip page's box ---------------- */

    /** The Telegram line of a report, plain text (the trip page escapes it; the new page's JSON carries it as is). */
    async function tgText(rep) {
        const q = rep.queued;
        if (!q || typeof q.id !== 'string') {
            return 'Сообщение в Telegram: не отправлялось' + (SKIP_RU[rep.tg_skip] ? ' (' + SKIP_RU[rep.tg_skip] + ')' : '') + '.';
        }
        const sent = await rs.readTgSent();
        const list = sent && Array.isArray(sent.sent) ? sent.sent : [];
        let s = null;
        for (let i = list.length - 1; i >= 0; i--) if (list[i] && list[i].id === q.id) { s = list[i]; break; }
        if (s && s.ok === true && isNum(s.at)) return 'Сообщение в Telegram: отправлено ' + text.hm(s.at) + '.';
        if (s && s.ok === false) return 'Сообщение в Telegram: не отправлено (' + (FAIL_RU[s.code] || 'ошибка') + ').';
        if (await rs.inQueue(q.id)) return 'Сообщение в Telegram: ждёт отправки.';
        return 'Сообщение в Telegram: передано мосту ' + (isNum(q.at) ? text.hm(q.at) : '') + '.';
    }
    const tgLine = async (rep) => esc(await tgText(rep));

    async function tripBox(car, trip, view) {
        const rep = await rs.readReport(car, trip);
        const now = cfg.now();
        const ready = o.readiness(view, now, o.waitH);
        let b = '<h2>Отчёт</h2><div class="box">';
        if (!rep || rep.v !== 1) {
            b += ready ? '<p class="muted">Отчёт считается: обновите страницу через минуту.</p>'
                : '<p>Отчёт появится, когда придёт последний сегмент (или через ' + o.waitH + ' ч).</p>';
            return b + '</div>';
        }
        if (!o.sameSegs(rep.basis, o.basisOf(view))) b += '<p class="muted">Пришли ещё сегменты: отчёт скоро пересчитается.</p>';
        else if (!o.sameBasis(rep.basis, o.basisOf(view))) b += '<p class="muted">Отчёт скоро пересчитается по новым правилам.</p>';
        if (rep.complete === 'partial') b += '<p class="muted">Часть сегментов не дошла: отчёт по тому, что есть.</p>';
        (rep.warnings || []).forEach((w) => { b += '<p class="warn">⚠ ' + esc(X.warnText(w)) + '</p>'; });
        const md = modeShares(rep.modes);
        if (md) b += '<p>' + (md.list.length > 1 ? 'Режимы езды' : 'Режим езды') + ': ' + esc(md.text) + '</p>';
        const runs = Array.isArray(rep.runs) ? rep.runs : [];
        if (runs.length) {
            const bestOk = {};
            ['0-100', '80-120'].forEach((k) => { bestOk[k] = C.bestRun(runs, k, true); });
            b += '<h3>Разгоны</h3><div class="wrap"><table><tr><th>Замер</th><th>Время</th><th>Когда</th>' + condHead + '<th>Макс. g</th></tr>';
            runs.slice(0, 30).forEach((r) => {
                const rec = (rep.records || []).indexOf(r.kind) >= 0 && bestOk[r.kind] === r;
                b += '<tr><td>' + esc(X.KIND_RU[r.kind] || r.kind) + '</td><td>' + num(r.t_s, 2) + ' с' + tags(r, rec) + '</td><td>' +
                    (isNum(r.at) ? text.hm(r.at) : '—') + '</td>' + condCells(r) + '<td>' + (isNum(r.max_g_long) ? num(r.max_g_long, 2) : '—') + '</td></tr>';
            });
            b += '</table></div>';
            if (runs.length > 30) b += '<p class="muted">И ещё ' + (runs.length - 30) + '.</p>';
            if (runs.some((r) => r.quality !== 'ok')) b += '<p class="muted">«Неточно»: скорость приходила реже 8 раз в секунду; в рекорды такие не идут.</p>';
            if (runs.some((r) => r.source === 'car')) b += '<p class="muted">' + CAR_NOTE + '</p>';
        } else b += '<p>Разгонов 0–100 и 80–120 в этой поездке нет.</p>';
        const ty = rep.tyres || {};
        const W = ['fl', 'fr', 'rl', 'rr'];
        const anyTyre = ['start', 'end', 'med'].some((k) => ty[k] && W.some((w) => isNum(ty[k][w])));
        if (anyTyre) {
            const cell = (obj, w, dec) => '<td>' + (obj && isNum(obj[w]) ? num(obj[w], dec) : '—') + '</td>';
            b += '<h3>Шины, бар</h3><div class="wrap"><table><tr><th></th>' + W.map((w) => '<th>' + X.WHEEL_RU[w] + '</th>').join('') + '</tr>' +
                '<tr><td>В начале</td>' + W.map((w) => cell(ty.start, w, 2)).join('') + '</tr>' +
                '<tr><td>В движении (медиана)</td>' + W.map((w) => cell(ty.med, w, 2)).join('') + '</tr>' +
                '<tr><td>В конце</td>' + W.map((w) => cell(ty.end, w, 2)).join('') + '</tr>' +
                '<tr><td>Разница с соседним колесом оси</td>' + W.map((w) => cell(ty.delta, w, 2)).join('') + '</tr></table></div>';
        }
        b += '<p>' + await tgLine(rep) + '</p>';
        return b + '</div>';
    }

    /* ---------------- /records ---------------- */

    function bestLine(r, car) {
        if (!r) return '—';
        return num(r.t_s, 2) + ' с' + tags(r, false) + ' · ' + tripLink(car, r.trip, when(isNum(r.at) ? r.at : r.sort)) + ' · передача ' + gearTxt(r.gear_start) +
            ' · снаружи ' + (isNum(r.ambient_c) ? num(r.ambient_c, 0) + ' °C' : '—') + ' · масло ' + (isNum(r.oil_c) ? num(r.oil_c, 0) + ' °C' : '—') +
            ' · ' + esc(modeProg(r) || 'режим неизвестен');
    }

    function runTable(list, car, withKind) {
        let b = '<div class="wrap"><table><tr>' + (withKind ? '<th>Замер</th>' : '<th>№</th>') + '<th>Время</th><th>Поездка</th>' + condHead + '</tr>';
        list.forEach((r, i) => {
            b += '<tr><td>' + (withKind ? esc(X.KIND_RU[r.kind] || r.kind) : i + 1) + '</td><td>' + num(r.t_s, 2) + ' с' + tags(r, false) +
                '</td><td>' + tripLink(car, r.trip, when(isNum(r.at) ? r.at : r.sort)) + '</td>' + condCells(r) + '</tr>';
        });
        return b + '</table></div>';
    }

    async function records(req, res) {
        const cars = await rs.cars();
        const many = cars.length > 1;
        let b = '<h1>Рекорды</h1>';
        let shown = 0;
        for (const car of cars) {
            const rec = await rs.readRecords(car);
            if (!rec || rec.v !== 1) continue;
            shown++;
            if (many) b += '<h2>' + esc(car) + '</h2>';
            const top = rec.top || {};
            const has = ['0-100', '80-120'].some((k) => Array.isArray(top[k]) && top[k].length) || (Array.isArray(rec.last) && rec.last.length);
            if (has) {
                b += '<div class="box"><dl><dt>0–100</dt><dd>' + bestLine((top['0-100'] || [])[0], car) + '</dd><dt>80–120</dt><dd>' +
                    bestLine((top['80-120'] || [])[0], car) + '</dd></dl></div>';
                ['0-100', '80-120'].forEach((k) => {
                    if (Array.isArray(top[k]) && top[k].length) b += '<h3>' + X.KIND_RU[k] + ': десять лучших</h3>' + runTable(top[k], car, false);
                });
                if (Array.isArray(rec.last) && rec.last.length) b += '<h3>Последние разгоны</h3>' + runTable(rec.last, car, true);
                const shownRuns = [].concat(top['0-100'] || [], top['80-120'] || [], Array.isArray(rec.last) ? rec.last : []);
                if (shownRuns.some((r) => r && r.source === 'car')) b += '<p class="muted">' + CAR_NOTE + '</p>';
            } else b += '<p>' + EMPTY + '</p>';
            const other = [];
            if (rec.max_kmh) other.push('<dt>Наибольшая скорость</dt><dd>' + num(rec.max_kmh.v, 0) + ' км/ч · ' + tripLink(car, rec.max_kmh.trip, when(rec.max_kmh.at)) + '</dd>');
            if (rec.g_lat) other.push('<dt>Наибольшее боковое ускорение</dt><dd>' + num(rec.g_lat.v, 2) + ' g · ' + tripLink(car, rec.g_lat.trip, when(rec.g_lat.at)) + '</dd>');
            if (rec.g_brake) other.push('<dt>Сильнейшее торможение</dt><dd>' + num(Math.abs(rec.g_brake.v), 2) + ' g · ' + tripLink(car, rec.g_brake.trip, when(rec.g_brake.at)) + '</dd>');
            if (rec.longest) other.push('<dt>Самая длинная поездка</dt><dd>' + num(rec.longest.dist_km, 1) + ' км · ' + tripLink(car, rec.longest.trip, when(rec.longest.at)) + '</dd>');
            if (other.length) b += '<h3>Прочие рекорды</h3><div class="box"><dl>' + other.join('') + '</dl></div>';
            const hist = (await rs.tyres(car)).slice(-5).reverse();
            if (hist.length) {
                const W = ['fl', 'fr', 'rl', 'rr'];
                const ix = await rs.index(car);
                b += '<h3>Шины за последние поездки, бар</h3><p class="muted">В скобках — разница с соседним колесом той же оси.</p><div class="wrap"><table><tr><th>Поездка</th>' +
                    W.map((w) => '<th>' + X.WHEEL_RU[w] + '</th>').join('') + '</tr>';
                hist.forEach((h) => {
                    const e = ix.trips[h.trip] || {};
                    b += '<tr><td>' + tripLink(car, h.trip, when(isNum(e.start) ? e.start : h.sort)) + '</td>' + W.map((w) => '<td>' +
                        (h.med && isNum(h.med[w]) ? num(h.med[w], 2) : '—') + (h.delta && isNum(h.delta[w]) ? ' (' + (h.delta[w] > 0 ? '+' : '') + num(h.delta[w], 2) + ')' : '') + '</td>').join('') + '</tr>';
                });
                b += '</table></div>';
            }
        }
        if (!shown) b += '<p>' + EMPTY + '</p>';
        H.sendHtml(res, 200, ui.page('Рекорды', b));
    }

    /* ---------------- /tg ---------------- */

    async function tg(req, res, url) {
        const now = cfg.now();
        const mk = url.searchParams.get('m');
        let b = '<h1>Telegram</h1>' + (Object.prototype.hasOwnProperty.call(MSG, mk) ? '<p class="box">' + esc(MSG[mk]) + '</p>' : '');
        const st = await rs.readTgStatus();
        if (!o.dirsOk().tg) b += '<p class="warn">' + esc(MSG.nodir) + '</p>';
        if (!st || st.on !== true) {
            if (st && st.why === 'bad_token') b += '<p class="warn">Telegram не принял токен: проверьте RECV_TG_TOKEN в файле .env на сервере, затем docker compose up -d</p>';
            else {
                b += '<p>Telegram выключен. Чтобы включить: создайте бота у @BotFather, впишите его токен в файл .env на сервере строкой RECV_TG_TOKEN=..., затем docker compose up -d</p>';
            }
            return H.sendHtml(res, 200, ui.page('Telegram', b));
        }
        if (!isNum(st.at) || now - st.at > PULSE_STALE_MS) {
            b += '<p class="warn">Мост Telegram не отвечает' + (isNum(st.at) ? ' с ' + when(st.at) : '') + '. Сообщения ждут в очереди. На сервере: docker compose ps tg; docker compose logs tg</p>';
        } else if (st.why === 'connecting') {
            b += '<p class="warn">Мост запущен, но связи с Telegram пока нет. Сообщения ждут в очереди. На сервере: docker compose logs tg</p>';
        }
        const bot = typeof st.bot === 'string' && /^[A-Za-z0-9_]{3,64}$/.test(st.bot) ? st.bot : null;
        if (bot) b += '<p>Бот: @' + esc(bot) + '</p>';
        const chat = await rs.readTgChat();
        const bound = chat && chat.chat_id !== null && chat.chat_id !== undefined;
        let refresh = '';
        if (bound) {
            const tail = String(Math.abs(Number(chat.chat_id)) || '').slice(-4);
            b += '<p>Отчёты приходят в чат ••••' + esc(tail) + (isNum(chat.bound_at) ? ' с ' + text.day(chat.bound_at) : '') + '.</p>' +
                '<form method="post" action="/tg/test"><button>Проверить</button></form> ' +
                '<form method="post" action="/tg/unbind"><button>Отвязать</button></form>';
        } else {
            const c = o.code();
            const burned = c && isNum(st.burned_n) && st.burned_n === c.n;
            if (c && !burned) {
                const k = c.code;
                const left = Math.max(1, Math.ceil((c.exp - now) / 60000));
                b += '<p>Код: <span class="code">' + esc(k.slice(0, 4) + ' ' + k.slice(4)) + '</span></p><p>Действует ещё ' + left + ' мин.</p>' +
                    (bot ? '<p><a rel="noreferrer noopener" href="https://t.me/' + encodeURIComponent(bot) + '?start=' + esc(k) + '">Открыть бота с кодом</a></p>' : '') +
                    '<p>или отправьте боту: /start ' + esc(k) + '</p><p class="muted">Страница обновляется сама.</p>';
                refresh = '<meta http-equiv="refresh" content="10">';
            } else {
                if (burned) b += '<p class="warn">Код больше не действует, получите новый.</p>';
                b += '<p>Чтобы получать отчёты о поездках, привяжите свой чат с ботом.</p>';
            }
            b += '<form method="post" action="/tg/code"><button>Получить код</button></form>';
        }
        if (st.last_err === 'blocked') b += '<p class="warn">Бот заблокирован в чате: разблокируйте его в Telegram.</p>';
        const sent = await rs.readTgSent();
        const list = sent && Array.isArray(sent.sent) ? sent.sent.slice(-5).reverse() : [];
        if (list.length) {
            b += '<h2>Последние сообщения</h2><div class="wrap"><table><tr><th>Когда</th><th>Что</th><th>Итог</th></tr>';
            list.forEach((s) => {
                if (!s || typeof s !== 'object') return;
                const kind = typeof s.id === 'string' && s.id.indexOf('test-') === 0 ? 'проверка' : 'поездка';
                b += '<tr><td>' + when(s.at) + '</td><td>' + kind + '</td><td>' + (s.ok === true ? 'отправлено' : '<span class="warn">не отправлено: ' + esc(FAIL_RU[s.code] || 'ошибка') + '</span>') + '</td></tr>';
            });
            b += '</table></div>';
        }
        H.sendHtml(res, 200, ui.page('Telegram', b, refresh));
    }

    /* ---------------- the same, as data for the new page (lib/ui_web.js) ---------------- */

    /** A run as data: the numbers and the words the tables show. */
    function runData(car, r, rec) {
        return {
            kind: r.kind, label: X.KIND_RU[r.kind] || r.kind, t_s: isNum(r.t_s) ? r.t_s : null, at: isNum(r.at) ? r.at : (isNum(r.sort) ? r.sort : null),
            trip: typeof r.trip === 'string' ? r.trip : null, tripThere: typeof r.trip === 'string' ? store.index.has(car + '/' + r.trip) : false,
            gear: [isNum(r.gear_start) && r.gear_start >= 1 && r.gear_start <= 10 ? r.gear_start : null, isNum(r.gear_end) && r.gear_end >= 1 && r.gear_end <= 10 ? r.gear_end : null],
            ambient_c: isNum(r.ambient_c) ? r.ambient_c : null, oil_c: isNum(r.oil_c) ? r.oil_c : null,
            mode: modeProg(r) || null,
            max_g: isNum(r.max_g_long) ? r.max_g_long : null, car: r.source === 'car', inexact: r.quality !== 'ok', record: !!rec
        };
    }

    /** The «Отчёт» box as data: state none (not yet: the last segment or waitH hours), computing, or ok. */
    async function tripData(car, trip, view) {
        const rep = await rs.readReport(car, trip);
        const ready = o.readiness(view, cfg.now(), o.waitH);
        if (!rep || rep.v !== 1) return { state: ready ? 'computing' : 'wait', waitH: o.waitH };
        const runs = Array.isArray(rep.runs) ? rep.runs : [];
        const bestOk = {};
        ['0-100', '80-120'].forEach((k) => { bestOk[k] = C.bestRun(runs, k, true); });
        const ty = rep.tyres || {};
        const W = ['fl', 'fr', 'rl', 'rr'];
        const anyTyre = ['start', 'end', 'med'].some((k) => ty[k] && W.some((w) => isNum(ty[k][w])));
        const pick = (obj) => (obj ? W.reduce((a, w) => { a[w] = isNum(obj[w]) ? obj[w] : null; return a; }, {}) : null);
        return {
            state: 'ok',
            stale: !o.sameSegs(rep.basis, o.basisOf(view)) ? 'segs' : !o.sameBasis(rep.basis, o.basisOf(view)) ? 'rules' : null,
            partial: rep.complete === 'partial',
            warnings: (rep.warnings || []).map((w) => X.warnText(w)),
            modes: modeShares(rep.modes),
            runs: runs.slice(0, 30).map((r) => runData(car, r, (rep.records || []).indexOf(r.kind) >= 0 && bestOk[r.kind] === r)),
            runsMore: Math.max(0, runs.length - 30),
            notes: { inexact: runs.some((r) => r.quality !== 'ok'), car: runs.some((r) => r.source === 'car') },
            tyres: anyTyre ? { start: pick(ty.start), med: pick(ty.med), end: pick(ty.end), delta: pick(ty.delta) } : null,
            tg: await tgText(rep)
        };
    }

    async function recordsData() {
        const cars = await rs.cars();
        const out = [];
        for (const car of cars) {
            const rec = await rs.readRecords(car);
            if (!rec || rec.v !== 1) continue;
            const top = rec.top || {};
            const list = (k) => (Array.isArray(top[k]) ? top[k] : []).map((r) => runData(car, r, false));
            const at = (x) => (x ? { v: isNum(x.v) ? x.v : null, trip: x.trip || null, tripThere: typeof x.trip === 'string' && store.index.has(car + '/' + x.trip), at: isNum(x.at) ? x.at : null } : null);
            const ix = await rs.index(car);
            const W = ['fl', 'fr', 'rl', 'rr'];
            const pick = (obj) => (obj ? W.reduce((a, w) => { a[w] = isNum(obj[w]) ? obj[w] : null; return a; }, {}) : null);
            out.push({
                car,
                top: { '0-100': list('0-100'), '80-120': list('80-120') },
                last: (Array.isArray(rec.last) ? rec.last : []).map((r) => runData(car, r, false)),
                other: {
                    max_kmh: at(rec.max_kmh), g_lat: at(rec.g_lat),
                    g_brake: rec.g_brake ? Object.assign(at(rec.g_brake), { v: isNum(rec.g_brake.v) ? Math.abs(rec.g_brake.v) : null }) : null,
                    longest: rec.longest ? { v: isNum(rec.longest.dist_km) ? rec.longest.dist_km : null, trip: rec.longest.trip || null, tripThere: typeof rec.longest.trip === 'string' && store.index.has(car + '/' + rec.longest.trip), at: isNum(rec.longest.at) ? rec.longest.at : null } : null
                },
                tyres: (await rs.tyres(car)).slice(-5).reverse().map((h) => {
                    const e = ix.trips[h.trip] || {};
                    return { trip: h.trip, tripThere: store.index.has(car + '/' + h.trip), at: isNum(e.start) ? e.start : (isNum(h.sort) ? h.sort : null), med: pick(h.med), delta: pick(h.delta) };
                })
            });
        }
        return { cars: out, empty: EMPTY, carNote: CAR_NOTE };
    }

    /** «Telegram» as data; m: the message code after a button (as /tg?m=). */
    async function tgData(m) {
        const now = cfg.now();
        const st = await rs.readTgStatus();
        const out = { message: Object.prototype.hasOwnProperty.call(MSG, m) ? MSG[m] : null, dirOk: !!o.dirsOk().tg, nodir: MSG.nodir, on: !!(st && st.on === true) };
        if (!out.on) {
            out.why = st && st.why === 'bad_token' ? 'bad_token' : 'off';
            return out;
        }
        out.stale = !isNum(st.at) || now - st.at > PULSE_STALE_MS ? { since: isNum(st.at) ? st.at : null } : null;
        out.connecting = !out.stale && st.why === 'connecting';
        out.bot = typeof st.bot === 'string' && /^[A-Za-z0-9_]{3,64}$/.test(st.bot) ? st.bot : null;
        const chat = await rs.readTgChat();
        const bound = chat && chat.chat_id !== null && chat.chat_id !== undefined;
        out.bound = bound ? { tail: String(Math.abs(Number(chat.chat_id)) || '').slice(-4), since: isNum(chat.bound_at) ? chat.bound_at : null } : null;
        if (!bound) {
            const c = o.code();
            const burned = !!(c && isNum(st.burned_n) && st.burned_n === c.n);
            out.code = c && !burned ? { code: c.code, left_min: Math.max(1, Math.ceil((c.exp - now) / 60000)), link: out.bot ? 'https://t.me/' + encodeURIComponent(out.bot) + '?start=' + c.code : null } : null;
            out.burned = burned;
        }
        out.blocked = st.last_err === 'blocked';
        const sent = await rs.readTgSent();
        out.sent = (sent && Array.isArray(sent.sent) ? sent.sent.slice(-5).reverse() : []).filter((x) => x && typeof x === 'object').map((x) => ({
            at: isNum(x.at) ? x.at : null, kind: typeof x.id === 'string' && x.id.indexOf('test-') === 0 ? 'test' : 'trip', ok: x.ok === true,
            why: x.ok === true ? null : (FAIL_RU[x.code] || 'ошибка')
        }));
        return out;
    }

    return { tripBox, records, tg, data: { trip: tripData, records: recordsData, tg: tgData } };
}

module.exports = { make, SKIP_RU, FAIL_RU, MSG, MODE_RU, PULSE_STALE_MS, EMPTY, CAR_NOTE, modeName, modeShares };
