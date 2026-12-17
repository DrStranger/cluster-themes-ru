'use strict';
/**
 * report_text.js - the words of the trip reports (server/REPORTS.md "Texts"): the warnings, the Telegram message of a
 * trip, the answers to /status, /last and /help. Plain text (Telegram gets no parse_mode), Russian, short. Never a
 * coordinate, a place or an address: a report has none to give.
 *
 * Times: in the car's own time zone of that trip (the segments' tz_min, from the car's clock since 0.30.0) when it is
 * known, else in RECV_TZ. A tz_min of 0 is taken only when RECV_TZ is UTC too (0 is also what an unset zone looks like).
 *
 *   const X = require('./report_text').make({ tz, domain });
 *   X.message(report, { multi }) -> '...'      X.status([{ car, state }], multi) -> '...'
 */
const T = require('./trips');
const S = require('./svg');

const WHEEL_RU = { fl: 'ПЛ', fr: 'ПП', rl: 'ЗЛ', rr: 'ЗП' };
const PARTNER = { fl: 'fr', fr: 'fl', rl: 'rr', rr: 'rl' };
const DAYS = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const MAX_CHARS = 1000;
const HELP = '/status — запас, пробег и шины на последнем выключении; /last — последняя поездка';
const NONE = 'Пока нет поездок';
const KIND_RU = { '0-100': '0–100', '80-120': '80–120' };
const CAR_WORD = 'машина';        // a run the car timed itself (Cat Clusters 0.31 and later), not the server's search
const isNum = (v) => typeof v === 'number' && isFinite(v);
const isInt = (v, lo, hi) => typeof v === 'number' && Math.floor(v) === v && v >= lo && v <= hi;

/** A number with a decimal comma (svg.js num), '—' for none. */
function num(v, dec) {
    return isNum(v) ? S.num(v, dec) : '—';
}

/** 12345 -> '12 345'. */
function thousands(v) {
    if (!isNum(v)) return '—';
    const s = String(Math.round(Math.abs(v)));
    return (v < 0 ? '−' : '') + s.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** The text of a warning ({ code, value, wheel }). */
function warnText(w) {
    switch (w.code) {
        case 'oil_hot': return 'Масло до ' + num(w.value, 0) + ' °C';
        case 'coolant_hot': return 'Антифриз до ' + num(w.value, 0) + ' °C';
        case 'gearbox_hot': return 'Масло КПП до ' + num(w.value, 0) + ' °C';
        case 'cold_revs': return 'Высокие обороты на холодном масле';
        case 'tyre_slow': return (WHEEL_RU[w.wheel] || '?') + ' ниже, чем ' + (WHEEL_RU[PARTNER[w.wheel]] || '?') + ', три поездки подряд — проверьте давление';
        case 'tyre_drop': return (WHEEL_RU[w.wheel] || '?') + ' теряет давление в поездке';
        default: return String(w.code);
    }
}

/** h:mm of a duration. */
function hmm(ms) {
    if (!isNum(ms) || ms < 0) return '—';
    const m = Math.round(ms / 60000);
    return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0');
}

function make(opts) {
    const o = opts || {};
    const tz = o.tz || 'UTC';
    const tzClock = T.tzClock(tz);
    const tzUtc = tz === 'UTC' || tz === 'Etc/UTC';
    const p2 = (n) => String(n).padStart(2, '0');

    /** Local parts of ms: by the trip's tz_min when known (see the top), else RECV_TZ. */
    function parts(ms, tzMin) {
        if (isInt(tzMin, -720, 840) && (tzMin !== 0 || tzUtc)) {
            const d = new Date(ms + tzMin * 60000);
            return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
        }
        return tzClock.parts(ms);
    }
    /** 'Вт 16.12 18:42'. */
    function dayTime(ms, tzMin) {
        const p = parts(ms, tzMin);
        return DAYS[new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()] + ' ' + p2(p.d) + '.' + p2(p.mo) + ' ' + p2(p.h) + ':' + p2(p.mi);
    }
    /** '16.12 19:23'. */
    function shortTime(ms, tzMin) {
        const p = parts(ms, tzMin);
        return p2(p.d) + '.' + p2(p.mo) + ' ' + p2(p.h) + ':' + p2(p.mi);
    }
    /** '18:45'. */
    function hm(ms, tzMin) {
        const p = parts(ms, tzMin);
        return p2(p.h) + ':' + p2(p.mi);
    }
    /** '16.12.2026'. */
    function day(ms, tzMin) {
        const p = parts(ms, tzMin);
        return p2(p.d) + '.' + p2(p.mo) + '.' + p.y;
    }
    function link(r) {
        return o.domain ? 'https://' + o.domain + '/t/' + r.car + '/' + r.trip : null;
    }

    /** One run for a line: '0–100 4,9 с (рекорд)'; the car's own time says so: '0–100 4,9 с (машина, рекорд)'. */
    function runText(run, rec) {
        const tags = [];
        if (run.source === 'car') tags.push(CAR_WORD);
        if (run.quality !== 'ok') tags.push('неточно');
        else if (rec) tags.push('рекорд');
        return KIND_RU[run.kind] + ' ' + num(run.t_s, 1) + ' с' + (tags.length ? ' (' + tags.join(', ') + ')' : '');
    }

    /** The trip's message (REPORTS.md "The message"): at most 1000 characters, plain text. o2.multi: the car's id first. */
    function message(r, o2) {
        const lines = [];
        const head = [];
        head.push(r.time_known && isNum(r.start) ? dayTime(r.start, r.tz_min) : 'Поездка (время неизвестно)');
        head.push(num(r.dist_km, 1) + ' км');
        head.push(hmm(r.duration_ms));
        if (isNum(r.avg_kmh)) head.push('Ø ' + num(r.avg_kmh, 0) + ' км/ч');
        if (isNum(r.max_kmh)) head.push('макс ' + num(r.max_kmh, 0));
        lines.push(((o2 && o2.multi) ? r.car + ' · ' : '') + head.join(' · '));
        const runs = [];
        ['0-100', '80-120'].forEach((k) => {
            const b = r.best && r.best[k];
            if (b) runs.push(runText(b, (r.records || []).indexOf(k) >= 0 && b.quality === 'ok'));
        });
        if (runs.length) lines.push(runs.join(' · '));
        const t = r.temps || {};
        const temps = [];
        if (isNum(t.oil_max)) temps.push('масло ' + num(t.oil_max, 0) + '°');
        if (isNum(t.coolant_max)) temps.push('антифриз ' + num(t.coolant_max, 0) + '°');
        if (isNum(t.gearbox_max)) temps.push('КПП ' + num(t.gearbox_max, 0) + '°');
        if (temps.length) lines.push(temps[0].charAt(0).toUpperCase() + temps[0].slice(1) + (temps.length > 1 ? ' · ' + temps.slice(1).join(' · ') : ''));
        (r.warnings || []).forEach((w) => lines.push('⚠ ' + warnText(w)));
        if (r.complete === 'partial') lines.push('Часть сегментов не дошла');
        const l = link(r);
        let text = lines.join('\n');
        if (l) {
            if (text.length + 1 + l.length > MAX_CHARS) text = text.slice(0, MAX_CHARS - l.length - 2) + '…';
            text += '\n' + l;
        } else if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS - 1) + '…';
        return text;
    }

    /** /status: per car, the state at the end of its last trip. list: [{ car, state }] (state: state.json or null). */
    function status(list, multi) {
        const out = [];
        (list || []).forEach((x) => {
            const s = x.state;
            if (!s) return;
            const pieces = [];
            if (isNum(s.odo_km)) pieces.push('пробег ' + thousands(s.odo_km) + ' км');
            if (isNum(s.range_km)) pieces.push('запас ' + thousands(s.range_km) + ' км');
            if (isNum(s.fuel_l)) pieces.push('бак ' + num(s.fuel_l, 0) + ' л');
            else if (isNum(s.fuel_pct)) pieces.push('бак ' + num(s.fuel_pct, 0) + ' %');
            const ty = s.tyres || {};
            const tw = ['fl', 'fr', 'rl', 'rr'].filter((w) => isNum(ty[w]));
            if (tw.length) pieces.push('шины, бар: ' + tw.map((w) => WHEEL_RU[w] + ' ' + num(ty[w], 1)).join(' · '));
            const when = isNum(s.at) ? 'На ' + shortTime(s.at, s.tz_min) + ', конец поездки: ' : 'Конец последней поездки: ';
            out.push((multi ? x.car + ': ' : '') + when + (pieces.length ? pieces.join(' · ') : 'данных нет'));
        });
        return out.length ? out.join('\n') : NONE;
    }

    return { message, status, dayTime, shortTime, hm, day, runText, link, parts, HELP, NONE };
}

module.exports = { make, warnText, num, thousands, hmm, WHEEL_RU, KIND_RU, CAR_WORD, HELP, NONE, MAX_CHARS };
