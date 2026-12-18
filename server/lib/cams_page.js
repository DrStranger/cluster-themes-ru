'use strict';
/**
 * cams_page.js - the owner's page /cams (in Russian, no script): the builder's state, the countries and their modes,
 * the sources, the car's marks, the owner's own records, the hidden cameras, the packs. Everything that came from a
 * file is escaped; coordinates appear only in a «на карте» link and in the fields of the forms that accept a mark.
 * The owner's camera files (a paid base, server/CAMS.md "File sources"): their date, counts and warnings only, never a
 * row of them.
 */
const S = require('../cams/settings');
const G = require('../cams/geo');
const T = require('./trips');
const SV = require('./svg');
const PG = require('./pages');

const esc = SV.esc;
const TYPE_RU = { fixed: 'камера', red_light: 'красный свет', average_section: 'участок', mobile_zone: 'мобильная зона', zone: 'зона' };
const MODE_RU = { warn: 'Предупреждать', zone: 'Только зона', off: 'Выключено' };
const KIND_RU = { camera: 'здесь камера', not_here: 'камеры нет', mobile: 'мобильный пост' };
const LEGAL_RU = { allowed: 'разрешено', restricted: 'ограничено', banned: 'запрещено', unclear: 'закон неясен' };
const MSG = {
    saved: 'Сохранено. Сборщик учтёт это при следующем проходе (до минуты).',
    refresh: 'Сборщик соберёт Сербию и соседей при следующем проходе, по очереди, с паузами между запросами.',
    accepted: 'Новое принято: сборщик возьмёт его при следующем проходе.',
    man_added: 'Запись добавлена. В пакетах — после следующего прохода сборщика.',
    man_deleted: 'Запись удалена.',
    mark_accepted: 'Отметка принята.',
    mark_rejected: 'Отметка отклонена.',
    unhidden: 'Камера возвращена.',
    e_cc: 'Неизвестная страна. Выберите страну из списка.',
    e_cc_pick: 'Место у границы нескольких стран: выберите страну из списка.',
    e_mode: 'Неизвестный режим.',
    e_point: 'Координаты — два числа через запятую, например 44.81234, 20.45678.',
    e_end: 'Для участка нужен конец: координаты через запятую, не совпадающие с началом.',
    e_type: 'Неизвестный тип.',
    e_limit: 'Лимит — целое число от 0 до 300 (пусто — неизвестно).',
    e_dir: 'Направление — градусы от 0 до 359, «оба» или пусто.',
    e_note: 'Заметка — не длиннее 80 знаков.',
    e_id: 'Такой записи нет.',
    e_mark: 'Такой отметки нет или она уже решена.',
    e_near: 'Рядом с отметкой нет камеры из базы: скрывать нечего.',
    e_held: 'Задержанного ответа нет.',
    e_full: 'Слишком много своих записей (5000).',
    e_write: 'Не удалось записать файл на сервере. Проверьте права: sudo chown -R 1000:1000 data',
    e_bad: 'Запрос не понят.'
};
const STALE_MS = 15 * 60000;
const CAR_PACK_MAX = 2097152;      // the car's cap on a pack (shared/cams.js PACK_MAX), the builder's publish cap too

function nf(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}
function kb(n) {
    if (!(n >= 0)) return '—';
    return n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' КБ' : (n / 1048576).toFixed(1).replace('.', ',') + ' МБ';
}
const mapLink = (lat, lon) => {
    const a = Number(lat).toFixed(6), b = Number(lon).toFixed(6);
    return '<a rel="noreferrer noopener" href="https://www.openstreetmap.org/?mlat=' + a + '&amp;mlon=' + b + '#map=17/' + a + '/' + b + '">на карте</a>';
};
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
const ccName = (cc) => (S.BY_CC[cc] ? S.BY_CC[cc].ru : String(cc || '—'));
const srcName = (id) => (id === 'own' ? 'свои' : S.SRC[id] ? id : String(id));
const dirText = (b, bi) => (bi ? 'оба' : typeof b === 'number' ? b + '°' : '—');
const fileSrcs = () => S.SOURCES.filter((s) => s.kind === 'file');
const shortOf = (s) => String(s.short || s.id);
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
const NAME_OK = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * «файл от …, в базе N (новых N). Не взяты: вне 56 стран — N, …»: one line per file source with files (counts only).
 * on: the source is ticked in «Источники» (settings.json). The builder lists the folder between its jobs and tries
 * too, so files just copied are read within minutes, also while it collects countries (tail F1 of 18.12.2026); listed
 * is the latest listing's count, so files found are never «файлов нет» (F1b), and a source switched off says so (F2).
 */
function fileLine(s, f, mg, day, on) {
    if (!f || typeof f !== 'object') return '';
    const nm = esc(shortOf(s));
    const listed = num(f.listed) || 0;
    // a listing with files the builder has not tried yet: just copied, or a start before the listing settled
    const fresh = listed > 0 && typeof f.seen === 'string' && f.seen !== f.tried && !f.dir_err;
    const found = (n) => 'файлы найдены (' + nf(n) + '), сборщик прочитает их в ближайшие минуты.';
    if (!on) {
        return '<p class="muted">' + nm + ': выключен (снята галочка «Вкл.»)' + (num(f.file_at) > 0 ? ', файл от ' + esc(day(f.file_at)) : '') + '. Камер ' + nm + ' в пакетах нет.</p>';
    }
    if (f.state === 'off') return '<p class="muted">' + nm + ': включён, сборщик возьмёт его файлы в ближайшие минуты.</p>';
    if ((f.dir_err || f.err) && !f.done && !(num(f.file_at) > 0) && !fresh) return '<p class="muted">' + nm + ': файлы не прочитаны — см. «Внимание».</p>';
    // no set in use: the files the latest listing found (also before it settled), else none
    if (!(num(f.file_at) > 0) || f.state === 'none' || !(num(f.files) > 0)) {
        const n = listed > 0 && !f.dir_err ? listed : f.state === 'wait' ? num(f.files) || 0 : 0;
        return '<p class="muted">' + nm + ': ' + (n > 0 ? found(n) : 'файлов нет. Как положить — README, «Купленная база».') + '</p>';
    }
    const x = f.stats && typeof f.stats === 'object' ? f.stats : {};
    const sp = x.suspect && typeof x.suspect === 'object' ? x.suspect : {};
    const m = mg && typeof mg === 'object' ? mg : {};
    const pts = (num(sp.short) || 0) + (num(sp.long) || 0) + (num(sp.bent) || 0) + (num(sp.border) || 0);
    const cnt = (list) => list.filter((p) => num(p[1]) > 0).map((p) => p[0] + ' — ' + nf(p[1]));
    // dropped: outside every bbox, or in one far from any camera of the other sources (country.js rule 4: 'far')
    const gone = cnt([['вне 56 стран', x.outside], ['страна не определена (ни одной камеры других источников ближе 60 км)', x.far]]);
    const parts = (gone.length ? ['не взяты: ' + gone.join(', ')] : []).concat(cnt([['участков стало точками', pts], ['на платных участках Сербии', m.toll], ['плохих строк', x.bad]]));
    const tail = parts.length ? ' ' + parts.join('; ').replace(/^./, (c) => c.toUpperCase()) + '.' : '';
    return '<p class="muted">' + nm + ': файл от ' + esc(num(f.file_at) > 0 ? day(f.file_at) : '—') + ', в базе ' + nf(num(m.total) || 0) + ' (совпали ' + nf(num(m.merged) || 0) + ', новых ' +
        nf(num(m.added) || 0) + ').' + tail + (fresh ? ' Новые ' + found(listed) : '') + ' Частная лицензия, только для этой машины.</p>';
}

function render(d, m) {
    const clock = T.tzClock(d.tz || 'UTC');
    const p2 = (n) => String(n).padStart(2, '0');
    const when = (ms) => { if (!(typeof ms === 'number' && ms > 0)) return '—'; const p = clock.parts(ms); return p2(p.d) + '.' + p2(p.mo) + ' ' + p2(p.h) + ':' + p2(p.mi); };
    const day = (ms) => { const p = clock.parts(ms); return p2(p.d) + '.' + p2(p.mo) + '.' + p.y; };
    const age = (ms) => {
        if (!(typeof ms === 'number' && ms > 0)) return '—';
        const h = (d.now - ms) / 3600000;
        return h < 1 ? 'меньше часа' : h < 48 ? Math.floor(h) + ' ч' : Math.floor(h / 24) + ' дн.';
    };
    const st = d.status && typeof d.status === 'object' ? d.status : null;
    const sum = d.summary && typeof d.summary === 'object' ? d.summary : {};
    const sc = sum.countries && typeof sum.countries === 'object' ? sum.countries : {};
    const jobs = st && st.jobs && typeof st.jobs === 'object' ? st.jobs : {};
    let b = '<h1>Камеры</h1>';
    if (MSG[m]) b += '<p class="' + (/^e_/.test(m) ? 'warn' : 'muted') + '">' + esc(MSG[m]) + '</p>';

    // the state line
    const sets = d.current ? d.current.sets : {};
    const main = sets.balkans || sets.rs || sets[Object.keys(sets).sort()[0]];
    if (!d.on) b += '<p class="warn">Камеры выключены: в файле .env на сервере RECV_CAMS=off.</p>';
    else if (!st || !(num(st.at) > 0)) b += '<p class="warn">Сборщик камер ещё не отвечал. На сервере: docker compose ps cams; docker compose logs cams</p>';
    else if (d.now - st.at > STALE_MS) b += '<p class="warn">Сборщик камер не отвечает с ' + esc(when(st.at)) + '. На сервере: docker compose ps cams; docker compose logs cams</p>';
    else {
        const built = main ? Date.parse(main.built) : NaN;
        b += '<p>' + (isFinite(built) ? 'База обновлена ' + esc(when(built)) : 'Пакетов ещё нет: сборщик собирает базу') +
            (main ? ' · пакет ' + esc(main.set) + ' №' + esc(main.serial) + ', ' + nf(main.count) + ' ' + PG.plural(main.count, 'камера', 'камеры', 'камер') + ', ' + kb(main.bytes) : '') + '</p>';
    }
    // the job running now (the builder's pulse goes on during it: a long Overpass job is not a builder that stopped)
    const job = st && st.job && typeof st.job === 'object' && typeof st.job.key === 'string' ? st.job : null;
    if (d.on && job && num(st.at) > 0 && d.now - st.at <= STALE_MS) {
        const jk = /^([a-z_]{2,12}):([A-Z]{2})$/.exec(job.key);
        if (jk) {
            b += '<p class="muted">Сейчас: ' + esc(jk[1] === 'osm' ? 'OSM' : jk[1]) + ', ' + esc(ccName(jk[2])) + (num(job.try) > 1 ? ', попытка ' + nf(job.try) : '') +
                (num(job.since) > 0 ? ', с ' + esc(when(job.since)) : '') + '.</p>';
        }
    }
    if (d.dirErr || (st && st.errors_dir)) b += '<p class="warn">Нет записи в data/cams. На сервере: sudo chown -R 1000:1000 data</p>';

    // 1. attention
    const att = [];
    Object.keys(jobs).sort().forEach((k) => {
        const j = jobs[k];
        if (!j || typeof j !== 'object') return;
        const src = String(j.source || ''), cc = String(j.cc || '');
        if (j.held && typeof j.held === 'object' && S.HELD_RE.test(String(j.held.id)) && S.SRC[src] && S.CC_RE.test(cc)) {
            att.push('<li>Источник ' + esc(src === 'osm' ? 'OSM' : src) + ', ' + esc(ccName(cc)) + ': было ' + nf(j.held.prev) + ', пришло ' + nf(j.held.count) + ' — новое не принято. ' +
                '<form method="post" action="/cams/accept_held"><input type="hidden" name="source" value="' + esc(src) + '"><input type="hidden" name="cc" value="' + esc(cc) + '">' +
                '<input type="hidden" name="held" value="' + esc(j.held.id) + '"><button>Принять новое</button></form></li>');
        }
        if (num(j.fails) >= 3) att.push('<li>Источник ' + esc(src) + ', ' + esc(ccName(cc)) + ': ошибка ' + nf(j.fails) + ' раз подряд (' + esc(String(j.err || '')) + '). Работает прежняя база.</li>');
        if (num(j.unfinished) >= 2 && !(job && job.key === k)) {
            att.push('<li>Источник ' + esc(src === 'osm' ? 'OSM' : src) + ', ' + esc(ccName(cc)) + ': сборщик прерывался на этом задании ' + nf(j.unfinished) + ' ' + PG.plural(j.unfinished, 'раз', 'раза', 'раз') +
                ' подряд (не хватило памяти или перезапуск). Следующая попытка — в обычный срок. На сервере: docker compose logs cams</li>');
        }
    });
    const ch = st && st.country_held && typeof st.country_held === 'object' ? st.country_held : {};
    Object.keys(ch).sort().forEach((cc) => {
        const h = ch[cc];
        if (!S.BY_CC[cc] || !h || !S.HELD_RE.test(String(h.id))) return;
        att.push('<li>' + esc(ccName(cc)) + ' целиком: было ' + nf(h.prev) + ', после сборки ' + nf(h.count) + ' — база страны не обновлена. ' +
            '<form method="post" action="/cams/accept_held"><input type="hidden" name="source" value="osm"><input type="hidden" name="cc" value="' + esc(cc) + '">' +
            '<input type="hidden" name="held" value="' + esc(h.id) + '"><button>Принять новое</button></form></li>');
    });
    (st && Array.isArray(st.warnings) ? st.warnings : []).slice(0, 20).forEach((w) => {
        if (w && w.code === 'plaza_missing') att.push('<li>Участки по пунктам оплаты, ' + esc(String(w.corridor || '')) + ': в OSM не нашлось пунктов: ' + nf(w.n) + '. Их участки пропущены.</li>');
    });
    // the owner's camera files: their age (a yearly licence), errors
    const stFiles = st && st.files && typeof st.files === 'object' ? st.files : {};
    fileSrcs().forEach((s) => {
        const f = stFiles[s.id];
        if (!f || typeof f !== 'object') return;
        const nm = esc(shortOf(s));
        const days = num(f.file_at) > 0 ? Math.floor((d.now - f.file_at) / 86400000) : 0;
        if (f.state === 'expired') att.push('<li>' + nm + ': файлу больше года — лицензия годовая, камеры ' + nm + ' выключены. Положите свежий файл (README, «Купленная база»).</li>');
        else if (f.state === 'old') {
            att.push('<li>' + nm + ': файлу ' + nf(days) + ' ' + PG.plural(days, 'день', 'дня', 'дней') + '. Скачайте свежий' + (hostOf(s.link) ? ' на ' + esc(hostOf(s.link)) : '') +
                ' и положите на сервер (README, «Купленная база»).</li>');
        }
        const prev = f.used === true ? 'работает прежняя база' : 'камеры ' + nm + ' не используются';
        const folder = 'data/cams/in/paid/' + esc(String(s.dir || s.id));
        const x = f.stats && typeof f.stats === 'object' ? f.stats : {};
        const ov = x.over && typeof x.over === 'object' ? x.over : null;
        if (f.dir_err === 'unsafe_dir') att.push('<li>' + nm + ': ' + folder + ' — не обычная папка (ссылка?): файлы не читаются.</li>');
        if (f.dir_err === 'unreadable') {
            att.push('<li>' + nm + ': сборщику не хватает прав на чтение ' + folder + ' или её файлов: набор не взят, ' + prev + '. На сервере дайте права — README, «Купленная база», шаг 3.</li>');
        }
        if (f.err === 'too_big' && ov && num(ov.max) > 0) {
            att.push('<li>' + nm + ': в наборе больше камер, чем выдержит сборщик (' + (ov.cc && S.BY_CC[ov.cc] ? esc(ccName(ov.cc)) + ' — ' + nf(ov.cc_rows) + ' при пределе ' + nf(ov.cc_max) :
                nf(ov.rows) + ' при пределе ' + nf(ov.max)) + '): набор не взят, ' + prev + '.</li>');
        } else if (f.err === 'too_big') att.push('<li>' + nm + ': файлы не прочитаны (слишком большие): ' + prev + '.</li>');
        else if (f.err === 'unreadable') att.push('<li>' + nm + ': файлы не прочитаны (нет прав на чтение): ' + prev + '. На сервере дайте права — README, «Купленная база», шаг 3.</li>');
        else if (f.err === 'not_asc') att.push('<li>' + nm + ': ни один файл не похож на ASC: набор не взят, ' + prev + '.</li>');
        else if (f.err === 'crashed') {
            att.push('<li>' + nm + ': сборщик прервался, читая этот набор (не хватило памяти?): камеры ' + nm + ' не используются. Ещё одна попытка — на сервере docker compose restart cams; ' +
                'новый набор файлов сборщик возьмёт сам.</li>');
        } else if (typeof f.err === 'string' && f.err) att.push('<li>' + nm + ': файлы не прочитаны (' + esc(f.err) + '): ' + prev + '.</li>');
        (Array.isArray(x.not_asc) ? x.not_asc : []).slice(0, 5).forEach((n) => { if (NAME_OK.test(String(n))) att.push('<li>' + nm + ': файл ' + esc(n) + ' не похож на ASC — пропущен.</li>'); });
        (Array.isArray(x.too_big) ? x.too_big : []).slice(0, 5).forEach((n) => { if (NAME_OK.test(String(n))) att.push('<li>' + nm + ': файл ' + esc(n) + ' слишком большой — пропущен.</li>'); });
    });
    // a set the builder refused (over the car's 2 MiB): the old pack stays; europe first, the one the car loads
    const over = st && st.pack_over && typeof st.pack_over === 'object' ? st.pack_over : {};
    const kib = (n) => (num(n) > 0 ? nf(Math.ceil(n / 1024)) + ' КБ' : '—');
    const cams = (n) => nf(num(n)) + ' ' + PG.plural(num(n) || 0, 'камера', 'камеры', 'камер');
    Object.keys(over).filter((x) => S.SET_RE.test(x) && over[x] && typeof over[x] === 'object').sort((a, b) => (a === 'europe' ? -1 : b === 'europe' ? 1 : a < b ? -1 : 1)).slice(0, 5).forEach((set) => {
        const o = over[set], old = sets[set] && typeof sets[set] === 'object' ? sets[set] : null;
        const what = 'новый — ' + kib(o.bytes) + ', ' + cams(o.count);
        if (set !== 'europe') {
            att.push('<li>Пакет ' + esc(set) + (old ? ' не обновлён' : ' не собран') + ': ' + what + ', больше предела (' + kib(CAR_PACK_MAX) + ')' + (old ? '; остаётся прежний.' : '.') + '</li>');
            return;
        }
        const bk = sets.balkans && typeof sets.balkans === 'object' ? sets.balkans : null;
        const car = old ? 'Машина получает прежний пакет №' + esc(old.serial) + ' (' + cams(old.count) + ') — без новых камер.' :
            bk ? 'Машина берёт пакет balkans (' + cams(bk.count) + ').' : 'Машине нечего загрузить.';
        att.push('<li>Пакет europe ' + (old ? 'не обновлён' : 'не собран') + ': ' + what + ', больше предела машины (' + kib(CAR_PACK_MAX) + '). ' + car + ' Выключите дальние страны в «Страны».</li>');
    });
    if (st && st.big && typeof st.big === 'object') {
        att.push('<li>Пакет europe: ' + kb(num(st.big.bytes)) + ', ' + nf(num(st.big.count)) + ' ' + PG.plural(num(st.big.count) || 0, 'камера', 'камеры', 'камер') +
            ' — близко к пределу машины (2 МБ). Если вырастет ещё — выключите дальние страны в «Страны».</li>');
    }
    if (att.length) b += '<h2 id="accepted">Внимание</h2><ul>' + att.join('') + '</ul>';

    // 2. countries
    const eff = d.eff;
    const shown = S.COUNTRIES;      // all 56, with data or not (the form takes up to 60): Slovakia and Cyprus are switched on here
    b += '<h2 id="saved">Страны</h2><form method="post" action="/cams/modes"><input type="hidden" name="cs" value="' + shown.map((c) => c.cc).join(',') + '"><div class="wrap"><table>' +
        '<tr><th>Страна</th><th>Режим</th><th>Мобильные</th><th>Собирать</th><th>Всего</th><th>Фикс.</th><th>Красный</th><th>Участки</th><th>Моб.</th><th>Зоны</th><th>Источники</th><th>Свежесть</th><th>Закон</th></tr>';
    shown.forEach((c) => {
        const e = eff.countries[c.cc];
        const x = sc[c.cc] && typeof sc[c.cc] === 'object' ? sc[c.cc] : {};
        const t = x.types && typeof x.types === 'object' ? x.types : {};
        const srcs = x.sources && typeof x.sources === 'object' ? Object.keys(x.sources).sort().map((s) => esc(srcName(s)) + ' ' + nf(x.sources[s])).join(', ') : '';
        b += '<tr><td>' + esc(c.ru) + '</td><td><select name="m_' + c.cc + '">' + S.MODES.map((mo) => '<option value="' + mo + '"' + (e.mode === mo ? ' selected' : '') + '>' + MODE_RU[mo] + '</option>').join('') + '</select></td>' +
            '<td><input type="checkbox" name="b_' + c.cc + '" value="1"' + (e.mobile ? ' checked' : '') + '></td>' +
            '<td><input type="checkbox" name="f_' + c.cc + '" value="1"' + (e.fetch ? ' checked' : '') + '></td>' +
            '<td>' + nf(num(x.total) || 0) + (num(x.hidden) ? ' <span class="muted">(скрыто ' + nf(x.hidden) + ')</span>' : '') + '</td><td>' + nf(num(t.fixed) || 0) + '</td><td>' + nf(num(t.red_light) || 0) + '</td><td>' + nf(num(t.average_section) || 0) +
            '</td><td>' + nf(num(t.mobile_zone) || 0) + '</td><td>' + nf(num(t.zone) || 0) + '</td><td>' + (srcs || '—') + '</td><td>' + esc(age(num(x.fresh))) + '</td>' +
            '<td class="muted" style="white-space:normal;min-width:16em">' + (c.legal === 'unclear' ? '<b>закон неясен</b> ' + esc(c.note_ru.replace(/^Неясно[.,:]?\s*/, '')) : esc(c.note_ru)) + '</td></tr>';
    });
    b += '</table></div><p><button>Сохранить</button> <span class="muted">«Только зона» — в машине нет точных мест, только участки дороги вокруг них. «Выключено» — данных страны в машине нет вовсе.</span></p></form>';

    // 3. sources
    const ss = sum.sources && typeof sum.sources === 'object' ? sum.sources : {};
    const mg = sum.merge && typeof sum.merge === 'object' ? sum.merge : {};
    b += '<h2 id="refresh">Источники</h2><form method="post" action="/cams/sources"><input type="hidden" name="ss" value="' + S.SOURCES.map((s) => s.id).join(',') + '"><div class="wrap"><table>' +
        '<tr><th>Источник</th><th>Что это</th><th>Лицензия</th><th>Последний приход</th><th>Записей</th><th>Совпали</th><th>Новых</th><th>Вкл.</th></tr>';
    S.SOURCES.forEach((s) => {
        const x = ss[s.id] && typeof ss[s.id] === 'object' ? ss[s.id] : {};
        const m = mg[s.id] && typeof mg[s.id] === 'object' ? mg[s.id] : {};
        b += '<tr><td>' + esc(s.id) + '</td><td>' + esc(s.ru) + '</td><td><a rel="noreferrer noopener" href="' + esc(s.link) + '">' + esc(s.lic_ru || s.attribution) + '</a></td><td>' +
            esc(s.kind === 'file' ? (num(x.last_ok) > 0 ? day(x.last_ok) : '—') : when(num(x.last_ok))) + '</td><td>' + nf(num(x.count) || 0) + '</td><td>' + nf(num(m.merged) || 0) + '</td><td>' + nf(num(m.added) || 0) +
            '</td><td><input type="checkbox" name="s_' + s.id + '" value="1"' + (eff.sources[s.id] ? ' checked' : '') + '></td></tr>';
    });
    b += '</table></div>';
    fileSrcs().forEach((s) => { b += fileLine(s, stFiles[s.id], mg[s.id], day, !!eff.sources[s.id]); });
    b += '<p class="muted">«Совпали» — записи источника, которые слились с камерой другого источника; «Новых» — камеры, которые есть только у него.</p>';
    b += '<p><button>Сохранить</button></p></form><form method="post" action="/cams/refresh"><button>Обновить сейчас</button></form> <span class="muted">Внеочередной сбор Сербии и соседей.</span>';

    // 4. the car's marks
    const pending = d.marks.marks.filter((x) => x.state === 'pending').sort((a, b2) => b2.t - a.t);
    b += '<h2 id="mark">Отметки из машины</h2>';
    if (!pending.length) b += '<p class="muted">Отметок нет. Машина пришлёт их, когда водитель нажмёт кнопку.</p>';
    else {
        b += '<div class="wrap"><table><tr><th>Когда</th><th>Что</th><th>Скорость</th><th>Ближайшая камера</th><th></th><th>Решение</th></tr>';
        pending.slice(0, 200).forEach((x) => {
            const v = d.view[x.id] && typeof d.view[x.id] === 'object' ? d.view[x.id] : null;
            const near = v && v.near && typeof v.near === 'object' ? v.near : null;
            const nearText = near ? esc(TYPE_RU[near.type] || String(near.type)) + (num(near.lim) ? ' ' + nf(near.lim) + ' км/ч' : '') + ', ' + nf(near.d) + ' м' : (v ? 'нет в 300 м' : 'сборщик ещё не смотрел');
            let form = '';
            if (x.kind === 'not_here') {
                form = near ? '<form method="post" action="/cams/mark_accept"><input type="hidden" name="id" value="' + esc(x.id) + '"><button>Принять: скрыть камеру</button></form>' : '';
            } else {
                // the driver presses after passing: the point goes back along the course by 2 s at the speed
                const back = typeof x.hdg === 'number' && x.kmh > 0 ? G.dest(x.lat, x.lon, (x.hdg + 180) % 360, x.kmh / 3.6 * 2) : [x.lat, x.lon];
                const type = x.kind === 'mobile' ? 'mobile_zone' : 'fixed';
                const kinds = x.kind === 'mobile' ? ['mobile_zone', 'zone'] : ['fixed', 'red_light', 'mobile_zone', 'zone'];
                form = '<form method="post" action="/cams/mark_accept"><input type="hidden" name="id" value="' + esc(x.id) + '">' +
                    '<select name="t">' + kinds.map((k) => '<option value="' + k + '"' + (k === type ? ' selected' : '') + '>' + TYPE_RU[k] + '</option>').join('') + '</select> ' +
                    '<input name="p" size="22" value="' + back[0].toFixed(6) + ', ' + back[1].toFixed(6) + '"> лимит <input name="v" size="3" value="' + (near && num(near.lim) ? esc(near.lim) : '') + '">' +
                    ' курс <input name="d" size="4" value="' + (typeof x.hdg === 'number' ? x.hdg : '') + '"> страна <input name="c" size="2" value="' + (v && S.CC_RE.test(String(v.cc)) ? v.cc : '') +
                    '"> <button>Принять</button></form>';
            }
            b += '<tr><td>' + esc(when(x.t)) + '</td><td>' + esc(KIND_RU[x.kind]) + '</td><td>' + nf(x.kmh) + ' км/ч</td><td>' + nearText + '</td><td>' + mapLink(x.lat, x.lon) + '</td><td>' + form +
                ' <form method="post" action="/cams/mark_reject"><input type="hidden" name="id" value="' + esc(x.id) + '"><button>Отклонить</button></form></td></tr>';
        });
        b += '</table></div>';
        if (pending.length > 200) b += '<p class="muted">Показаны 200 последних из ' + nf(pending.length) + '.</p>';
    }

    // 5. own records
    b += '<h2 id="man">Свои записи</h2>';
    const items = d.manual.items;
    if (items.length) {
        b += '<div class="wrap"><table><tr><th>Тип</th><th>Лимит</th><th>Направление</th><th>Страна</th><th>Заметка</th><th></th><th></th></tr>';
        items.slice(0, 500).forEach((x) => {
            b += '<tr><td>' + esc(TYPE_RU[x.type]) + (x.unofficial ? ' <span class="muted">(неофиц.)</span>' : '') + '</td><td>' + (x.maxspeed ? nf(x.maxspeed) + ' км/ч' : '—') + '</td><td>' + esc(dirText(x.bearing, x.bidir)) +
                '</td><td>' + esc(ccName(x.cc)) + '</td><td>' + esc(x.note) + '</td><td>' + mapLink(x.lat, x.lon) + '</td><td><form method="post" action="/cams/manual_del"><input type="hidden" name="id" value="' + esc(x.id) +
                '"><button>Удалить</button></form></td></tr>';
        });
        b += '</table></div>';
    } else b += '<p class="muted">Своих записей нет.</p>';
    b += '<form method="post" action="/cams/manual_add" class="box" style="display:block"><b>Добавить</b><br>' +
        '<select name="t">' + S.TYPES.map((k) => '<option value="' + k + '">' + TYPE_RU[k] + '</option>').join('') + '</select> ' +
        'место <input name="p" size="22" placeholder="44.81234, 20.45678"> конец участка <input name="e" size="22" placeholder="только для участка"><br>' +
        'лимит <input name="v" size="3"> направление <input name="d" size="5" placeholder="0–359, оба"> страна <select name="c"><option value="">по месту</option>' +
        S.COUNTRIES.map((c) => '<option value="' + c.cc + '">' + esc(c.ru) + '</option>').join('') + '</select> ' +
        '<label><input type="checkbox" name="u" value="1"> неофициально</label><br>заметка <input name="n" size="40" maxlength="80"> <button>Добавить</button></form>';

    // 6. hidden
    const hidden = Array.isArray(sum.hidden) ? sum.hidden : [];
    b += '<h2 id="unhidden">Скрытые</h2>';
    if (!hidden.length) b += '<p class="muted">Скрытых камер нет.</p>';
    else {
        b += '<div class="wrap"><table><tr><th>Тип</th><th>Лимит</th><th>Страна</th><th></th><th></th></tr>';
        hidden.slice(0, 200).forEach((x) => {
            if (!x || typeof x !== 'object' || !S.MARK_RE.test(String(x.mark)) || !(num(x.lat) !== null && num(x.lon) !== null)) return;
            b += '<tr><td>' + esc(TYPE_RU[x.type] || String(x.type)) + '</td><td>' + (num(x.maxspeed) ? nf(x.maxspeed) + ' км/ч' : '—') + '</td><td>' + esc(ccName(x.cc)) + '</td><td>' + mapLink(x.lat, x.lon) +
                '</td><td><form method="post" action="/cams/unhide"><input type="hidden" name="id" value="' + esc(x.mark) + '"><button>Вернуть</button></form></td></tr>';
        });
        b += '</table></div>';
    }

    // 7. packs
    b += '<h2>Пакеты</h2>';
    const names = Object.keys(sets).sort((a, c) => (a.length - c.length) || (a < c ? -1 : 1));
    if (!names.length) b += '<p class="muted">Пакетов пока нет.</p>';
    else {
        b += '<div class="wrap"><table><tr><th>Набор</th><th>№</th><th>Камер</th><th>Размер</th><th>Собран</th></tr>';
        names.forEach((s) => { const e = sets[s]; b += '<tr><td>' + esc(s) + '</td><td>' + nf(e.serial) + '</td><td>' + nf(e.count) + '</td><td>' + kb(e.bytes) + '</td><td>' + esc(when(Date.parse(e.built))) + '</td></tr>'; });
        b += '</table></div>';
    }
    // the self-check: one camera twice in a pack (15 m, 30 m across a border)
    const dups = sum.dups && typeof sum.dups === 'object' ? sum.dups : null;
    const dx = dups && (dups.europe || dups[names[names.length - 1]]);
    if (dx && typeof dx === 'object') {
        b += '<p class="' + (num(dx.left) > 0 ? 'warn' : 'muted') + '">Одна камера дважды (ближе 15 м, через границу — 30 м): при сборке europe сведено ' + nf(num(dx.removed) || 0) +
            (num(dx.xborder) > 0 ? ' (через границу — ' + nf(dx.xborder) + ')' : '') + ', осталось ' + nf(num(dx.left) || 0) + '.</p>';
    }

    // 8. footer (a paid base named only while it is in use)
    const paidOn = fileSrcs().filter((s) => stFiles[s.id] && stFiles[s.id].used === true && eff.sources[s.id]);
    b += '<p class="muted">Данные: © участники OpenStreetMap (ODbL)' + (paidOn.length ? ', открытые государственные наборы и купленная база ' + paidOn.map((s) => esc(shortOf(s))).join(', ') + ' (частная лицензия)' : ' и открытые государственные наборы') +
        ', см. список источников. База только для вашей машины: не публикуйте её и не выкладывайте пакеты.</p>' +
        '<p class="muted">Предупреждения по базе мест — не радар-детектор; режимы стран — не юридическая консультация.</p>';
    return b;
}

module.exports = { render, MSG, TYPE_RU, CAR_PACK_MAX };
