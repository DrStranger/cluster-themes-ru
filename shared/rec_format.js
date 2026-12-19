'use strict';
/**
 * rec_format.js - the trip recorder's segment file (Cat Clusters 0.29.0 «Самописец»): its columns, cells, the
 * '#catrec' meta line, file and trip names, and the parser. The car writes segments with it (shared/recorder.js,
 * shared/rec_store.js); the receiver (server/, Node 24) reads them with the same file.
 *
 * A segment is gzip of UTF-8 text, LF line ends, comma separated, no quoting:
 *   line 1  '#catrec ' + one line of JSON (the meta: v, car, trip, seq, n, final, why, app, node, boot, clock, off_ms,
 *           tz_min, mono0, mono1, rows, cols, upd, lost, runs; see cleanMeta below)
 *   line 2  the header: 'utc_ms,mono_ms,fresh,' + every COLUMNS key in order (always the full set)
 *   then    one row per ~100 ms tick: utc_ms (empty while the wall clock is unset), mono_ms, fresh, the cells.
 * Each cell holds the column's last valid value; empty means unknown. Number cells are -?\d+(\.\d+)? with exactly the
 * column's decimals (no exponent, "-0" written "0", |v| clamped under 1e15); text cells are [A-Za-z0-9_.:]{1,24}.
 *
 * 'fresh' is a hex bitmask, one bit per data column of the file's header in order (bit 0 = the first column after
 * 'fresh', speed_kmh): bit i is 1 when column i got an update (a sample decoded into a value, or the car's "no value"
 * marker) since the previous row. Written most significant digit first, lower case, fixed width ceil(n / 4) digits
 * (16 for the 62 columns of format 1 up to 0.35, 20 for the 80 of 0.36): the cell read as a hex number has bit i for
 * column i, so int(fresh, 16) >> i & 1 in Python. Columns appended later only widen it.
 *
 *   const F = require('./rec_format');
 *   F.cell(F.BY_KEY.speed_kmh, 87.25) -> '87.3'       F.rowLine(utc, mono, F.freshHex(flags), cells) -> 'u,m,f,c1,...'
 *   F.segmentBody(keys, lines) -> header + rows       F.metaLine(meta) -> '#catrec {...}'
 *   F.parseSegment(textOrBuffer, opts) -> { ok, error, errors, warnings, meta, cols, rows }   (never throws)
 *
 * meta.runs (0.31.0): the trip's finished runs (shared/runs.js, the car's own 0-100 and 80-120 km/h timer) since the
 * segment before, at most RUN.MAX_IN_META, each { k: '0-100' | '80-120', t: s, m0, m1: the start and finish in the
 * segment's mono_ms (m0 may lie in an earlier segment of the same boot), n: samples, hz, gap: the longest gap in ms,
 * q: 'ok' | 'low', mode: RUN.MODES, g0, g1: the gear at the start and finish or null }. RUN holds the rules the car
 * times by (the receiver reads the same frozen object, so both judge a run alike). A receiver older than 0.31 drops the
 * field it does not know (format 1 stays 1); this one keeps only good runs (cleanRun) and warns 'meta' / 'runs'.
 *
 * Plain Node 8 (the car's 8.16.2) and Node 24 (the receiver); only the crypto core module. Nothing here throws.
 */
const crypto = require('crypto');

const VERSION = 1;
const CLOCK_FLOOR_MS = 1767225600000;             // 2026-01-01T00:00:00Z: the wall clock is trusted from here on
const TIME_COLS = ['utc_ms', 'mono_ms'];
const LEAD_COLS = ['utc_ms', 'mono_ms', 'fresh'];  // every header starts with these three
const COL_RE = /^[a-z][a-z0-9_]{0,47}$/;
const TRIP_RE = /^[A-Za-z0-9][A-Za-z0-9-]{5,63}$/;
const CAR_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const NAME_RE = /^(\d{8})_([A-Za-z0-9][A-Za-z0-9-]{5,63})_(\d{6})\.csv\.gz$/;
const NUM_RE = /^-?\d+(\.\d+)?$/;
const TEXT_RE = /^[A-Za-z0-9_.:]{1,24}$/;
const FRESH_RE = /^[0-9a-f]{1,32}$/;
const MONO_RE = /^\d{1,15}$/;
const TEXT_BAD = /[^A-Za-z0-9_.:]/g;
const TEXT_MAX = 24;
const NUM_LIMIT = 999999999999999;                // |v| clamped under 1e15: toFixed() goes to exponents at 1e21
const MAX_SEQ = 999999;
const MAX_N = 99999999;
const WHY = ['time', 'clock', 'cut', 'end', 'sleep', 'off', 'exit', 'provider'];
const TYPES = ['num', 'int', 'text'];
const GROUPS = ['fast', 'state', 'slow', 'tyre', 'uds', 'gps'];
const MAX_WARNINGS = 64;
const DEFAULTS = { maxRows: 36000, maxCols: 128, maxLine: 8192, maxBytes: 16777216 };
const HEX = '0123456789abcdef';

/**
 * The runs' rules (0.31.0), shared by the car's timer (shared/runs.js) and the receiver: the kinds that go to the meta
 * and the server, their speeds (km/h), the 0-100's arming (standing at or under STILL_KMH for STILL_MS) and start
 * (crossing START_KMH), the aborts (DROP_KMH under the run's top speed, MAX_MS from the start, a gap over GAP_MS), the
 * quality ('ok': OK_HZ samples a second or more on average and no gap over OK_GAP_MS), the fastest believable times
 * (MIN_S: quicker is a signal fault), the runs a segment carries and the drive mode buckets the bests are kept by.
 */
const RUN = Object.freeze({
    KINDS: Object.freeze(['0-100', '80-120']),
    FROM: Object.freeze({ '0-100': 0, '80-120': 80 }),
    TO: Object.freeze({ '0-100': 100, '80-120': 120 }),
    STILL_KMH: 0.5,
    STILL_MS: 1000,
    START_KMH: 1,
    DROP_KMH: 3,
    MAX_MS: 20000,
    GAP_MS: 500,
    OK_HZ: 8,
    OK_GAP_MS: 250,
    MIN_S: Object.freeze({ '0-100': 3.0, '80-120': 1.5 }),
    MAX_IN_META: 8,
    MODES: Object.freeze(['sport', 'comfort', 'eco', 'other']),
});

/**
 * The data columns, in file order (after utc_ms, mono_ms, fresh). The order is part of format 1: never rename or
 * reorder a column; new ones may only be appended. Fields: key, type 'num' (a measured value) / 'int' (a code or raw
 * integer) / 'text', dec (decimals), group, unit, label (English), ru (Russian); uds: the hook id the value comes in
 * through (shared/sensors.js POLL ids, plus hud.js's boost / intake / fuelPct / baro) and pace: the recorder's own
 * ask in ms (0 never asks; null: the boost rule); geo: true for a coordinate (never in a log line).
 */
function col(key, type, dec, group, unit, label, ru, extra) {
    const c = { key, type, dec, group, unit, label, ru };
    if (extra) Object.keys(extra).forEach((k) => { c[k] = extra[k]; });
    return Object.freeze(c);
}
const uds = (id, pace) => ({ uds: id, pace });
const GEO = { geo: true };
const COLUMNS = Object.freeze([
    // fast group and state (SOME/IP, every row)
    col('speed_kmh', 'num', 1, 'fast', 'km/h', 'Speed', 'Скорость'),
    col('rpm', 'num', 0, 'fast', 'rpm', 'Engine speed', 'Обороты'),
    col('g_long', 'num', 3, 'fast', 'g', 'Longitudinal G', 'Продольное ускорение'),
    col('g_lat', 'num', 3, 'fast', 'g', 'Lateral G', 'Боковое ускорение'),
    col('boost_fes_kpa', 'num', 1, 'fast', 'kPa', 'Boost (FES)', 'Наддув (FES)'),
    col('boost_dme_kpa', 'num', 1, 'uds', 'kPa', 'Boost (engine unit)', 'Наддув (блок мотора)', uds('boost', null)),
    col('torque_nm', 'num', 0, 'fast', 'Nm', 'Torque', 'Крутящий момент'),
    col('power_pct', 'num', 0, 'fast', '%', 'Power (sport display)', 'Мощность, %'),
    col('torque_pct', 'num', 0, 'fast', '%', 'Torque (sport display)', 'Момент, %'),
    col('gear', 'int', 0, 'state', '', 'Gear', 'Передача'),
    col('lever', 'text', 0, 'state', '', 'Selector lever', 'Селектор'),
    col('program', 'text', 0, 'state', '', 'Gearbox program', 'Программа КПП'),
    col('drive_mode', 'text', 0, 'state', '', 'Driving mode', 'Режим езды'),
    col('vstate', 'int', 0, 'state', '', 'Vehicle state', 'Состояние машины'),
    // slow SOME/IP values (sent on change)
    col('coolant_temp_c', 'num', 0, 'slow', '°C', 'Coolant', 'Охлаждающая жидкость'),
    col('oil_temp_c', 'num', 0, 'slow', '°C', 'Engine oil', 'Масло двигателя'),
    col('ambient_temp_c', 'num', 1, 'slow', '°C', 'Outside air', 'Снаружи'),
    col('fuel_l', 'num', 0, 'slow', 'L', 'Fuel', 'Топливо'),
    col('range_km', 'num', 0, 'slow', 'km', 'Range', 'Запас хода'),
    col('odo_km', 'num', 0, 'slow', 'km', 'Odometer', 'Пробег'),
    col('gearbox_oil_temp_c', 'num', 0, 'slow', '°C', 'Gearbox oil', 'Масло КПП', uds('gearboxOil', 5000)),
    col('awd_rear_pct', 'num', 1, 'slow', '%', 'Torque to the rear axle', 'Момент на задний мост'),
    col('rev_max_rpm', 'num', 0, 'slow', 'rpm', 'Allowed maximum revs', 'Допустимые обороты'),
    col('tyre_press_fl_bar', 'num', 2, 'tyre', 'bar', 'Tyre pressure FL', 'Давление в шине ПЛ'),
    col('tyre_press_fr_bar', 'num', 2, 'tyre', 'bar', 'Tyre pressure FR', 'Давление в шине ПП'),
    col('tyre_press_rl_bar', 'num', 2, 'tyre', 'bar', 'Tyre pressure RL', 'Давление в шине ЗЛ'),
    col('tyre_press_rr_bar', 'num', 2, 'tyre', 'bar', 'Tyre pressure RR', 'Давление в шине ЗП'),
    col('tyre_temp_fl_c', 'num', 0, 'tyre', '°C', 'Tyre temperature FL', 'Температура шины ПЛ'),
    col('tyre_temp_fr_c', 'num', 0, 'tyre', '°C', 'Tyre temperature FR', 'Температура шины ПП'),
    col('tyre_temp_rl_c', 'num', 0, 'tyre', '°C', 'Tyre temperature RL', 'Температура шины ЗЛ'),
    col('tyre_temp_rr_c', 'num', 0, 'tyre', '°C', 'Tyre temperature RR', 'Температура шины ЗП'),
    // the engine's units through the one DidPoller (sensors.js units)
    col('oil_press_bar', 'num', 2, 'uds', 'bar', 'Oil pressure', 'Давление масла', uds('oilPressure', 2000)),
    col('boost_target_kpa', 'num', 0, 'uds', 'kPa', 'Boost target', 'Наддув: цель', uds('boostTarget', 2000)),
    col('intake_temp_c', 'num', 0, 'uds', '°C', 'Intake air', 'Воздух на впуске', uds('intake', 2000)),
    col('charge_air_temp_c', 'num', 0, 'uds', '°C', 'Charge air', 'Воздух после интеркулера', uds('chargeAirTemp', 5000)),
    col('exhaust_temp_c', 'num', 0, 'uds', '°C', 'Exhaust', 'Выхлоп', uds('exhaustTemp', 5000)),
    col('battery_v', 'num', 2, 'uds', 'V', 'Battery', 'Аккумулятор', uds('batteryVoltage', 10000)),
    col('radiator_out_temp_c', 'num', 0, 'uds', '°C', 'Radiator outlet', 'Выход радиатора', uds('radiatorOutTemp', 10000)),
    col('rear_axle_temp_c', 'num', 0, 'uds', '°C', 'Rear axle', 'Задний мост', uds('rearAxleTemp', 10000)),
    col('oil_level_l', 'num', 2, 'uds', 'L', 'Oil level', 'Уровень масла', uds('oilLevel', 60000)),
    col('fuel_pct', 'num', 0, 'uds', '%', 'Fuel, %', 'Топливо, %', uds('fuelPct', 10000)),
    col('baro_kpa', 'num', 1, 'uds', 'kPa', 'Air pressure', 'Атмосферное давление', uds('baro', 0)),
    col('fuel_rail_bar', 'num', 0, 'uds', 'bar', 'Fuel rail', 'Давление топлива', uds('fuelRail', 0)),
    col('lambda', 'num', 3, 'uds', '', 'Lambda', 'Лямбда', uds('lambda', 0)),
    col('ign_deg', 'num', 1, 'uds', '°', 'Ignition timing', 'Угол зажигания', uds('ignitionTiming', 0)),
    col('knock_deg', 'num', 1, 'uds', '°', 'Knock retard', 'Откат зажигания', uds('knockRetard', 0)),
    col('brake_press_bar', 'num', 1, 'uds', 'bar', 'Brake pressure', 'Давление в тормозах', uds('brakePressure', 0)),
    col('rear_torque_nm', 'num', 0, 'uds', 'Nm', 'Rear axle torque', 'Момент на задней оси', uds('rearTorque', 0)),
    col('xdrive_load_pct', 'num', 0, 'uds', '%', 'xDrive clutch load', 'Нагрузка муфты xDrive', uds('xdriveClutchLoad', 0)),
    col('rev_limit_rpm', 'num', 0, 'uds', 'rpm', 'Rev limit', 'Отсечка', uds('revLimit', 0)),
    // GPS (Positioning, then GPSData)
    col('lat', 'num', 6, 'gps', '°', 'Latitude', 'Широта', GEO),
    col('lon', 'num', 6, 'gps', '°', 'Longitude', 'Долгота', GEO),
    col('alt_m', 'num', 1, 'gps', 'm', 'Altitude', 'Высота'),
    col('heading_deg', 'num', 1, 'gps', '°', 'Heading', 'Курс'),
    col('map_status', 'text', 0, 'gps', '', 'Map matching', 'Привязка к карте'),
    col('gnss_lat', 'num', 6, 'gps', '°', 'GNSS latitude', 'Широта GNSS', GEO),
    col('gnss_lon', 'num', 6, 'gps', '°', 'GNSS longitude', 'Долгота GNSS', GEO),
    col('gps_fix', 'int', 0, 'gps', '', 'GPS fix', 'Фикс GPS'),
    col('gps_dr', 'int', 0, 'gps', '', 'Dead reckoning', 'Счисление пути'),
    col('gnss_heading_raw', 'int', 0, 'gps', '', 'GNSS heading (raw)', 'Курс GNSS (сырой)'),
    col('gnss_speed_raw', 'int', 0, 'gps', '', 'GNSS speed (raw)', 'Скорость GNSS (сырая)'),
    col('gnss_height_raw', 'int', 0, 'gps', '', 'GNSS height (raw)', 'Высота GNSS (сырая)'),
    // the route's next turn (0.36): Maps on cluster's status through nav.js routeOf, 1 Hz while it writes (rec_signals
    // turn); no road name exists in these fields
    col('turn', 'text', 0, 'gps', '', 'Next manoeuvre', 'Следующий манёвр'),
    col('turn_dist', 'text', 0, 'gps', '', 'Distance shown', 'Расстояние на экране'),
    // turn_m and turn_step_m with 4 decimals: the gate's own numbers back from the cell (0.3 mi = 482.8032 m, its step
    // 160.9344 m), so the server's replay gives it what it had
    col('turn_m', 'num', 4, 'gps', 'm', 'Distance to the manoeuvre', 'До манёвра'),
    col('turn_m_exact', 'int', 0, 'gps', '', 'Exact distance', 'Точное расстояние'),
    col('turn_step_m', 'num', 4, 'gps', 'm', 'Display step', 'Шаг округления'),
    col('turn_age_ms', 'int', 0, 'gps', 'ms', 'Age of the distance', 'Возраст расстояния'),
    col('turn_exit_deg', 'int', 0, 'gps', '°', 'Roundabout exit', 'Съезд с кольца'),
    col('turn_angle', 'int', 0, 'gps', '°', 'Turn angle', 'Угол поворота'),
    col('turn_side', 'text', 0, 'gps', '', 'Traffic side', 'Сторона движения'),
    col('route_state', 'text', 0, 'gps', '', 'Route state', 'Состояние маршрута'),
    col('turn_src', 'text', 0, 'gps', '', 'Route source', 'Источник маршрута'),
    col('turn2', 'text', 0, 'gps', '', 'Then', 'Затем'),
    col('turn2_gap_m', 'num', 0, 'gps', 'm', 'Gap to the next', 'До следующего'),
    // the car's own motion (CDS2, 0.36): recorded only
    col('yaw_dps', 'num', 2, 'fast', '°/s', 'Yaw rate', 'Скорость рыскания'),
    col('indicator', 'text', 0, 'state', '', 'Indicators (raw)', 'Поворотники (сырые)'),
    // Maps on cluster 0.20's own metres as it sent them (turn_m, turn_m_exact, turn_m_age_ms), taken by the gate or not
    // (nav.js WOC_OWN_M; turn_m above is what the gate took): sampled with the turn, empty without them
    col('turn_m_sent', 'num', 0, 'gps', 'm', 'Distance as sent', 'Расстояние как прислано'),
    col('turn_m_sent_exact', 'int', 0, 'gps', '', 'Distance as sent: exact', 'Расстояние как прислано: точное'),
    col('turn_m_sent_age_ms', 'int', 0, 'gps', 'ms', 'Distance as sent: age', 'Расстояние как прислано: возраст')
]);
const KEYS = Object.freeze(COLUMNS.map((c) => c.key));
const BY_KEY = Object.freeze(COLUMNS.reduce((m, c) => { m[c.key] = c; return m; }, Object.create(null)));
const INDEX = Object.freeze(COLUMNS.reduce((m, c, i) => { m[c.key] = i; return m; }, Object.create(null)));
const FRESH_LEN = Math.max(1, Math.ceil(COLUMNS.length / 4));

const isNum = (v) => typeof v === 'number' && isFinite(v);
const isInt = (v, lo, hi) => typeof v === 'number' && Math.floor(v) === v && v >= lo && v <= hi;

function pad(n, w) {
    let s = String(n);
    while (s.length < w) s = '0' + s;
    return s;
}

/* ---------------- cells ---------------- */

/** A number cell with dec decimals; '' for anything that is not a finite number. */
function numCell(v, dec) {
    if (typeof v !== 'number' || v !== v || v === Infinity || v === -Infinity) return '';
    if (v > NUM_LIMIT) v = NUM_LIMIT; else if (v < -NUM_LIMIT) v = -NUM_LIMIT;
    const d = isInt(dec, 0, 6) ? dec : 0;
    let s = v.toFixed(d);
    if (s.charCodeAt(0) === 45 && /^-0(\.0+)?$/.test(s)) s = s.slice(1);   // "-0", "-0.000" -> "0", "0.000"
    return s;
}

/** A text cell: [A-Za-z0-9_.:], at most 24 characters, others become '_'; '' for nothing to show. */
function textCell(v) {
    let s;
    if (typeof v === 'string') s = v;
    else if (typeof v === 'number' && isFinite(v)) s = String(v);
    else if (typeof v === 'boolean') s = v ? 'true' : 'false';
    else return '';
    if (s.length > TEXT_MAX) s = s.slice(0, TEXT_MAX);
    return s.replace(TEXT_BAD, '_');
}

/** cell(col, v): col is a COLUMNS entry (or any {type, dec}) or a column key. Never throws. */
function cell(c, v) {
    try {
        const d = typeof c === 'string' ? BY_KEY[c] : c;
        if (!d || typeof d !== 'object') return '';
        return d.type === 'text' ? textCell(v) : numCell(v, d.type === 'int' ? 0 : d.dec);
    } catch (e) { return ''; }
}

/* ---------------- the fresh mask ---------------- */

/**
 * freshHex(flags, n): the 'fresh' cell from per-column flags (an array-like of truthy / falsy, index = column order),
 * n columns (default flags.length; COLUMNS.length for format 1). Fixed width ceil(n / 4) hex digits.
 */
function freshHex(flags, n) {
    try {
        const len = isInt(n, 0, 1e4) ? n : (flags && isInt(flags.length, 0, 1e4) ? flags.length : 0);
        const w = Math.max(1, Math.ceil(len / 4));
        let s = '';
        for (let k = w - 1; k >= 0; k--) {
            let d = 0;
            for (let b = 0; b < 4; b++) { const i = k * 4 + b; if (i < len && flags && flags[i]) d |= 1 << b; }
            s += HEX[d];
        }
        return s;
    } catch (e) { return '0'; }
}

/** freshHas(hex, i): bit i of a 'fresh' cell. False for anything malformed. */
function freshHas(hex, i) {
    if (typeof hex !== 'string' || !isInt(i, 0, 4 * 64) || !FRESH_RE.test(hex)) return false;
    const k = hex.length - 1 - (i >> 2);
    if (k < 0) return false;
    return ((HEX.indexOf(hex[k]) >> (i & 3)) & 1) === 1;
}

/** freshBits(hex, n) -> array of n booleans. */
function freshBits(hex, n) {
    const out = [];
    const len = isInt(n, 0, 4 * 64) ? n : 0;
    for (let i = 0; i < len; i++) out.push(freshHas(hex, i));
    return out;
}

/* ---------------- lines ---------------- */

/** The header line (no LF): 'utc_ms,mono_ms,fresh,' + keys (default: every COLUMNS key). */
function header(keys) {
    const k = Array.isArray(keys) ? keys.filter((x) => typeof x === 'string' && COL_RE.test(x) && LEAD_COLS.indexOf(x) < 0) : KEYS;
    return LEAD_COLS.concat(k).join(',');
}

/** One row (no LF): utc_ms ('' while null or not finite), mono_ms (floored), fresh, then the cells as given. */
function rowLine(utcMs, monoMs, fresh, cells) {
    const u = isNum(utcMs) && utcMs >= 0 ? String(Math.round(Math.min(utcMs, NUM_LIMIT))) : '';
    const m = isNum(monoMs) && monoMs >= 0 ? String(Math.floor(Math.min(monoMs, NUM_LIMIT))) : '0';
    const f = typeof fresh === 'string' && FRESH_RE.test(fresh) ? fresh : '0';
    const c = cells && typeof cells.length === 'number' ? Array.prototype.join.call(cells, ',') : '';
    return u + ',' + m + ',' + f + (c || (cells && cells.length) ? ',' + c : '');
}

/** The meta line (no LF). */
function metaLine(meta) {
    let json;
    try { json = JSON.stringify(meta && typeof meta === 'object' ? meta : {}); } catch (e) { json = '{}'; }
    return '#catrec ' + (json || '{}');
}

/** Everything after the meta line: the header and the rows, each ending in LF. */
function segmentBody(keys, lines) {
    const rows = Array.isArray(lines) ? lines : [];
    return header(keys) + '\n' + (rows.length ? rows.join('\n') + '\n' : '');
}

/** A whole segment's text (before gzip). */
function segmentText(meta, keys, lines) {
    return metaLine(meta) + '\n' + segmentBody(keys, lines);
}

/* ---------------- names and ids ---------------- */

/** 'NNNNNNNN_<trip>_SSSSSS.csv.gz', or null for a bad n, trip or seq. */
function segmentName(n, trip, seq) {
    if (!isInt(n, 0, MAX_N) || typeof trip !== 'string' || !TRIP_RE.test(trip) || !isInt(seq, 0, MAX_SEQ)) return null;
    return pad(n, 8) + '_' + trip + '_' + pad(seq, 6) + '.csv.gz';
}

/** parseName(name) -> { n, trip, seq } or null. */
function parseName(name) {
    if (typeof name !== 'string' || name.length > 100) return null;
    const m = NAME_RE.exec(name);
    return m ? { n: parseInt(m[1], 10), trip: m[2], seq: parseInt(m[3], 10) } : null;
}

function cleanHex(hex, len) {
    if (typeof hex === 'string' && hex.length >= len && /^[0-9a-fA-F]+$/.test(hex)) return hex.slice(0, len).toLowerCase();
    try { return crypto.randomBytes(Math.ceil(len / 2)).toString('hex').slice(0, len); } catch (e) {
        let s = '';
        while (s.length < len) s += HEX[Math.floor(Math.random() * 16)];
        return s;
    }
}

/**
 * tripId(nowMs, clockOk, hex): 'YYYYMMDD-HHMMSS-xxxx' (UTC) while the clock is trusted, else 't' + 12 hex.
 * hex: random hex from the caller (>= 12 digits); anything else and random bytes are taken here.
 */
function tripId(nowMs, clockOk, hex) {
    const h = cleanHex(hex, 12);
    if (clockOk && isNum(nowMs) && nowMs >= CLOCK_FLOOR_MS && nowMs < 253402300800000) {
        const d = new Date(nowMs);
        return pad(d.getUTCFullYear(), 4) + pad(d.getUTCMonth() + 1, 2) + pad(d.getUTCDate(), 2) + '-' +
            pad(d.getUTCHours(), 2) + pad(d.getUTCMinutes(), 2) + pad(d.getUTCSeconds(), 2) + '-' + h.slice(0, 4);
    }
    return 't' + h;
}

/** carId(hex) -> 'car-' + 6 hex (random when hex is not at least 6 hex digits). */
function carId(hex) {
    return 'car-' + cleanHex(hex, 6);
}

const CAR_SALT = 'cat_clusters/recorder/car-id/1:';

/**
 * carIdFromMachine(text): the car id from /etc/machine-id's text: 'car-' + the first 6 hex of
 * sha256(salt + id), so the same head unit keeps its id after data/ is wiped. null for anything not an id.
 */
function carIdFromMachine(text) {
    try {
        if (typeof text !== 'string' && !Buffer.isBuffer(text)) return null;
        const id = String(text).trim().toLowerCase();
        if (!/^[0-9a-f-]{16,64}$/.test(id) || /^[0-]+$/.test(id)) return null;
        return 'car-' + crypto.createHash('sha256').update(CAR_SALT + id).digest('hex').slice(0, 6);
    } catch (e) { return null; }
}

/* ---------------- parsing ---------------- */

/** The number in a cell, or null for an empty or malformed one. */
function cellNumber(s) {
    if (typeof s !== 'string' || s === '' || s.length > 24 || !NUM_RE.test(s)) return null;
    const v = Number(s);
    return isFinite(v) ? v : null;
}

/**
 * One run of meta.runs as kept (a new plain object with exactly its fields), or null for anything not a good run
 * (RUN's kinds and modes, t 0..60 s, m0 < m1 whole mono ms that agree with t to 10 ms, n 2..100000, hz 0..500, gap
 * 0..60000 ms, q ok / low, g0 / g1 null or a gear -1..10). Never throws.
 */
function cleanRun(r) {
    try {
        if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
        const own = (k) => Object.prototype.hasOwnProperty.call(r, k) ? r[k] : undefined;
        const k = own('k'), t = own('t'), m0 = own('m0'), m1 = own('m1'), n = own('n'), hz = own('hz'), gap = own('gap');
        const q = own('q'), mode = own('mode'), g0 = own('g0'), g1 = own('g1');
        const gear = (g) => g === null || isInt(g, -1, 10);
        if (RUN.KINDS.indexOf(k) < 0 || !isNum(t) || t < 0 || t > 60) return null;
        if (!isInt(m0, 0, NUM_LIMIT) || !isInt(m1, 0, NUM_LIMIT) || m1 <= m0 || Math.abs(m1 - m0 - Math.round(t * 1000)) > 10) return null;
        if (!isInt(n, 2, 100000) || !isNum(hz) || hz < 0 || hz > 500 || !isInt(gap, 0, 60000)) return null;
        if ((q !== 'ok' && q !== 'low') || RUN.MODES.indexOf(mode) < 0 || !gear(g0) || !gear(g1)) return null;
        return { k, t, m0, m1, n, hz, gap, q, mode, g0, g1 };
    } catch (e) { return null; }
}

/**
 * The meta as the receiver may use it: only the known fields, each of its type (others dropped). Returns
 * { meta, error, field, warnings }: error 'format_unsupported' for another v, 'meta_field' for a bad car, trip or seq.
 */
function cleanMeta(raw) {
    const warn = [];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { meta: null, error: 'meta_json', field: null, warnings: warn };
    const own = (k) => Object.prototype.hasOwnProperty.call(raw, k) ? raw[k] : undefined;
    if (own('v') !== VERSION) return { meta: null, error: 'format_unsupported', field: 'v', warnings: warn };
    const car = own('car'), trip = own('trip'), seq = own('seq');
    if (typeof car !== 'string' || !CAR_RE.test(car)) return { meta: null, error: 'meta_field', field: 'car', warnings: warn };
    if (typeof trip !== 'string' || !TRIP_RE.test(trip)) return { meta: null, error: 'meta_field', field: 'trip', warnings: warn };
    if (!isInt(seq, 0, MAX_SEQ)) return { meta: null, error: 'meta_field', field: 'seq', warnings: warn };
    const m = { v: VERSION, car, trip, seq };
    const pick = (k, test, dflt) => {
        const v = own(k);
        if (v === undefined) { m[k] = dflt; return; }
        if (test(v)) m[k] = v; else { m[k] = dflt; warn.push({ code: 'meta', col: k }); }
    };
    pick('n', (v) => isInt(v, 0, MAX_N), null);
    pick('final', (v) => typeof v === 'boolean', false);
    pick('why', (v) => WHY.indexOf(v) >= 0, null);
    pick('app', (v) => typeof v === 'string' && /^[0-9A-Za-z.+-]{1,32}$/.test(v), null);
    pick('node', (v) => typeof v === 'string' && /^v?[0-9.]{1,16}$/.test(v), null);
    pick('boot', (v) => typeof v === 'string' && /^[0-9a-f-]{0,64}$/.test(v), '');
    pick('clock', (v) => v === 'ok' || v === 'unset', 'unset');
    pick('off_ms', (v) => v === null || (isNum(v) && Math.abs(v) <= NUM_LIMIT), null);
    pick('tz_min', (v) => v === null || isInt(v, -840, 840), null);
    pick('mono0', (v) => v === null || (isNum(v) && v >= 0 && v <= NUM_LIMIT), null);
    pick('mono1', (v) => v === null || (isNum(v) && v >= 0 && v <= NUM_LIMIT), null);
    pick('rows', (v) => isInt(v, 0, 1e7), null);
    pick('cols', (v) => isInt(v, 0, 1e4), null);
    pick('lost', (v) => isInt(v, 0, 1e9), 0);
    if (m.clock === 'ok' && m.off_ms === null) { m.clock = 'unset'; warn.push({ code: 'meta', col: 'clock' }); }
    const upd = own('upd');
    m.upd = {};
    if (upd !== undefined) {
        if (!upd || typeof upd !== 'object' || Array.isArray(upd)) warn.push({ code: 'meta', col: 'upd' });
        else {
            let bad = 0;
            Object.keys(upd).slice(0, 256).forEach((k) => {
                if (COL_RE.test(k) && LEAD_COLS.indexOf(k) < 0 && isInt(upd[k], 0, 1e7)) m.upd[k] = upd[k]; else bad++;
            });
            if (bad) warn.push({ code: 'meta', col: 'upd' });
        }
    }
    // the runs (0.31.0): [] by default; not a list -> [] and a warning; a bad one left out, more than MAX_IN_META cut to
    // the first ones, each with the one warning
    const runs = own('runs');
    m.runs = [];
    if (runs !== undefined) {
        if (!Array.isArray(runs)) warn.push({ code: 'meta', col: 'runs' });
        else {
            let bad = false;
            for (let i = 0; i < runs.length && i < 1000; i++) {
                const r = cleanRun(runs[i]);
                if (!r) bad = true;
                else if (m.runs.length < RUN.MAX_IN_META) m.runs.push(r);
                else bad = true;
            }
            if (runs.length > 1000) bad = true;
            if (bad) warn.push({ code: 'meta', col: 'runs' });
        }
    }
    return { meta: m, error: null, field: null, warnings: warn };
}

/** parseMeta(line) -> { ok, error, meta, warnings } for one '#catrec {json}' line. */
function parseMeta(line) {
    try {
        if (typeof line !== 'string' || line.slice(0, 8) !== '#catrec ') return { ok: false, error: 'no_meta', meta: null, warnings: [] };
        if (line.length > DEFAULTS.maxLine) return { ok: false, error: 'line_too_long', meta: null, warnings: [] };
        let raw;
        try { raw = JSON.parse(line.slice(8)); } catch (e) { return { ok: false, error: 'meta_json', meta: null, warnings: [] }; }
        const r = cleanMeta(raw);
        return { ok: !r.error, error: r.error, field: r.field, meta: r.meta, warnings: r.warnings };
    } catch (e) { return { ok: false, error: 'internal', meta: null, warnings: [] }; }
}

/** The cell check of one header column: a function (cell) -> true when the cell is fine as it is. */
function checker(name) {
    if (name === 'utc_ms') return (s) => s === '' || MONO_RE.test(s);
    if (name === 'mono_ms') return (s) => MONO_RE.test(s);
    if (name === 'fresh') return (s) => s === '' || FRESH_RE.test(s);
    const c = BY_KEY[name];
    if (c && c.type === 'text') return (s) => s === '' || TEXT_RE.test(s);
    if (c) {
        const dec = c.type === 'int' ? 0 : c.dec;
        return (s) => {
            if (s === '') return true;
            if (s.length > 24 || !NUM_RE.test(s)) return false;
            const dot = s.indexOf('.');
            return (dot < 0 ? 0 : s.length - dot - 1) === dec;
        };
    }
    return (s) => s === '' || (s.length <= 24 && NUM_RE.test(s)) || TEXT_RE.test(s);   // a column added later
}

/**
 * parseSegment(text | Buffer, { maxRows: 36000, maxCols: 128, maxLine: 8192, maxBytes: 16 MiB })
 *   -> { ok, error: null | code, errors: [{ code, line, field }], warnings: [{ code, col, n, row }], meta, cols, rows }
 * Errors are structural and stop the parse (ok false): not_text, too_big, no_meta, meta_json, meta_field (field),
 * format_unsupported, line_too_long (line), no_header, lead_cols, bad_column, dup_column, too_many_cols, row_width
 * (line), too_many_rows, no_rows, internal. Warnings never stop it: a malformed cell is returned empty ('cell', with
 * the column, the count and the first row; a malformed mono_ms becomes the row before's), a meta field of the wrong type
 * is dropped ('meta'), 'rows' / 'cols' not as counted, 'crlf' line ends, mono_ms going back ('mono_order').
 * Never throws, whatever the input.
 */
function parseSegment(input, opts) {
    const o = {};
    Object.keys(DEFAULTS).forEach((k) => {
        const v = opts && typeof opts === 'object' ? opts[k] : undefined;
        o[k] = isInt(v, 1, 1e9) ? v : DEFAULTS[k];
    });
    const res = { ok: false, error: null, errors: [], warnings: [], meta: null, cols: [], rows: [] };
    const fail = (code, line, field) => {
        res.ok = false; res.error = code;
        const e = { code };
        if (line !== undefined && line !== null) e.line = line;
        if (field) e.field = field;
        res.errors = [e];
        res.rows = [];
        return res;
    };
    try {
        let text;
        if (typeof input === 'string') text = input;
        else if (Buffer.isBuffer(input)) {
            if (input.length > o.maxBytes) return fail('too_big');
            text = input.toString('utf8');
        } else return fail('not_text');
        if (text.length > o.maxBytes) return fail('too_big');
        // meta + header + maxRows rows + the last LF's empty part = maxRows + 3 parts at most
        const lines = text.split('\n', o.maxRows + 4);
        if (lines.length >= o.maxRows + 4) return fail('too_many_rows');
        if (lines.length && lines[lines.length - 1] === '') lines.pop();
        if (lines.length - 2 > o.maxRows) return fail('too_many_rows');
        let crlf = 0;
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].length > o.maxLine + 1) return fail('line_too_long', i + 1);
            if (lines[i].charCodeAt(lines[i].length - 1) === 13) { lines[i] = lines[i].slice(0, -1); crlf++; }
            if (lines[i].length > o.maxLine) return fail('line_too_long', i + 1);
        }
        if (!lines.length) return fail('no_meta', 1);
        const pm = parseMeta(lines[0]);
        if (!pm.ok) return fail(pm.error, 1, pm.field);
        const warn = new Map();
        const addWarn = (code, colName, row) => {
            const k = code + '\u0000' + (colName || '');
            const w = warn.get(k);
            if (w) w.n++;
            else if (warn.size < MAX_WARNINGS) {
                const x = { code, n: 1 };
                if (colName) x.col = colName;
                if (row !== undefined) x.row = row;
                warn.set(k, x);
            }
        };
        pm.warnings.forEach((w) => addWarn(w.code, w.col));
        if (crlf) for (let i = 0; i < crlf; i++) addWarn('crlf');
        if (lines.length < 2) return fail('no_header', 2);
        const cols = lines[1].split(',');
        if (cols.length > o.maxCols) return fail('too_many_cols', 2);
        for (let i = 0; i < LEAD_COLS.length; i++) if (cols[i] !== LEAD_COLS[i]) return fail('lead_cols', 2);
        const seen = Object.create(null);
        for (let i = 0; i < cols.length; i++) {
            if (!COL_RE.test(cols[i])) return fail('bad_column', 2);
            if (seen[cols[i]]) return fail('dup_column', 2);
            seen[cols[i]] = true;
        }
        if (lines.length < 3) return fail('no_rows', 3);
        const checks = cols.map(checker);
        const width = cols.length;
        const rows = [];
        let lastMono = -1;
        for (let i = 2; i < lines.length; i++) {
            const cells = lines[i].split(',');
            if (cells.length !== width) return fail('row_width', i + 1);
            let monoBad = false;
            for (let j = 0; j < width; j++) {
                if (checks[j](cells[j])) continue;
                addWarn('cell', cols[j], rows.length);
                if (j === 1) { monoBad = true; cells[1] = String(Math.max(0, lastMono)); } else cells[j] = '';   // mono_ms: the last good one
            }
            if (!monoBad) {
                const mono = Number(cells[1]);
                if (mono < lastMono) addWarn('mono_order', null, rows.length);
                lastMono = mono;
            }
            rows.push(cells);
        }
        const meta = pm.meta;
        // upd keys must be columns of this file
        Object.keys(meta.upd).forEach((k) => { if (!seen[k]) { delete meta.upd[k]; addWarn('meta', 'upd'); } });
        if (meta.rows !== null && meta.rows !== rows.length) addWarn('rows');
        if (meta.cols !== null && meta.cols !== width) addWarn('cols');
        res.ok = true;
        res.meta = meta;
        res.cols = cols;
        res.rows = rows;
        res.warnings = Array.from(warn.values());
        return res;
    } catch (e) {
        return fail('internal');
    }
}

module.exports = {
    VERSION, CLOCK_FLOOR_MS, TIME_COLS, LEAD_COLS, COLUMNS, KEYS, BY_KEY, INDEX, FRESH_LEN,
    COL_RE, TRIP_RE, CAR_RE, NAME_RE, NUM_RE, TEXT_RE, FRESH_RE, WHY, TYPES, GROUPS, NUM_LIMIT, MAX_SEQ, MAX_N, DEFAULTS, RUN,
    cell, numCell, textCell, freshHex, freshHas, freshBits,
    header, rowLine, metaLine, segmentBody, segmentText,
    segmentName, parseName, tripId, carId, carIdFromMachine,
    cellNumber, cleanRun, parseMeta, parseSegment
};
