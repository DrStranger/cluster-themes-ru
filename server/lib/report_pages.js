'use strict';
/**
 * report_pages.js - the owner's pages of the trip reports (server/REPORTS.md "Pages"), in Russian, no script:
 *
 *   the «Отчёт» box on /t/<car>/<trip>   runs (conditions, «рекорд», «неточно»), warnings, tyres, the Telegram line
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

    /** A run's conditions for a table row. */
    function condCells(r) {
        return '<td>' + gearTxt(r.gear_start) + (isNum(r.gear_end) && r.gear_end !== r.gear_start ? '→' + gearTxt(r.gear_end) : '') + '</td>' +
            '<td>' + (isNum(r.ambient_c) ? num(r.ambient_c, 0) + ' °C' : '—') + '</td><td>' + (isNum(r.oil_c) ? num(r.oil_c, 0) + ' °C' : '—') + '</td>' +
            '<td>' + esc([r.drive_mode, r.program].filter((x) => typeof x === 'string' && x).join(' / ') || '—') + '</td>';
    }
    const condHead = '<th>Передача</th><th>Снаружи</th><th>Масло</th><th>Режим / КПП</th>';

    /* ---------------- the trip page's box ---------------- */

    async function tgLine(rep) {
        const q = rep.queued;
        if (!q || typeof q.id !== 'string') {
            return 'Сообщение в Telegram: не отправлялось' + (SKIP_RU[rep.tg_skip] ? ' (' + SKIP_RU[rep.tg_skip] + ')' : '') + '.';
        }
        const sent = await rs.readTgSent();
        const list = sent && Array.isArray(sent.sent) ? sent.sent : [];
        let s = null;
        for (let i = list.length - 1; i >= 0; i--) if (list[i] && list[i].id === q.id) { s = list[i]; break; }
        if (s && s.ok === true && isNum(s.at)) return 'Сообщение в Telegram: отправлено ' + text.hm(s.at) + '.';
        if (s && s.ok === false) return 'Сообщение в Telegram: не отправлено (' + esc(FAIL_RU[s.code] || 'ошибка') + ').';
        if (await rs.inQueue(q.id)) return 'Сообщение в Telegram: ждёт отправки.';
        return 'Сообщение в Telegram: передано мосту ' + (isNum(q.at) ? text.hm(q.at) : '') + '.';
    }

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
            ' · ' + esc([r.drive_mode, r.program].filter((x) => typeof x === 'string' && x).join(' / ') || 'режим неизвестен');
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

    return { tripBox, records, tg };
}

module.exports = { make, SKIP_RU, FAIL_RU, MSG, PULSE_STALE_MS, EMPTY, CAR_NOTE };
