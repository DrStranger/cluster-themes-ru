'use strict';
/**
 * racebox.js - RaceBox files (server/RACEBOX.md): the reader of a session exported from racebox.pro (CSV or VBO) and
 * the writers of the merged file (racebox_merge.js gives the car's values per sample).
 *
 * Read (R.parse(readable) -> Promise of { ok, error, kind, rb, hz, fields, warnings, meta }; never rejects):
 *   CSV  RaceBox's own layout (presets custom, Telemetry Overlay, RaceRender, fastlap; bike mode), maybe after a
 *        "Key,Value" extended header: Record,Time,Latitude,Longitude,Altitude,Speed,GForceX,GForceY,GForceZ,Lap,GyroX,
 *        GyroY,GyroZ. Time ISO 8601 (UTC with Z, or with an offset); without a zone it is taken as UTC (warning
 *        time_no_zone); seconds (relative or iTOW) are refused (no_time). Speed: by the unit in the header ("(m/s)",
 *        KPH, mph) or, with a bare "Speed", by comparing it with the speed the positions give (km/h, mph, m/s).
 *   VBO  Racelogic's text format as RaceBox writes it: [header], [comments] (UTC Date Started : dd/mm/yyyy hh:mm),
 *        [column names] (time lat lng velocity heading height LongAcc LatAcc VertAcc x/y/z-rotation-gyroscope sats),
 *        [data]. lat and long in minutes, long positive WEST; time hhmmss.ss UTC, the date from the comments (else
 *        the first line, warning vbo_date), past midnight the next day.
 *   rb: { n, utc (ms, Float64), lat, lon (deg, Float64, NaN unknown), alt (m), kmh, hdg (deg), gx (g, + forward),
 *        gy (g, + left), gz (g, + up: 1 at rest), rx, ry, rz (deg/s), sats, lap (Float32, NaN unknown) }
 *   Rows without a time, out of order or repeated are dropped, and so is a time more than 30 min ahead of the row
 *   before (once 50 rows are in) unless 50 rows in a row agree with it: a glitch would cut the session short; rows
 *   among the first 50 that such a gap follows go too. A heading missing from the file is made from the positions
 *   (warning heading_made).
 *
 * Write (one line per sample; vals: the car's columns from racebox_merge.join, NaN unknown, or null):
 *   csvWriter(rb, keys)        Telemetry Overlay's custom CSV: "utc (ms)", "date", "lat (deg)", ... "speed (m/s)",
 *                              "accel x (m/s²)" ..., then the car's "engine (rpm)", "gear", "car speed (km/h)", ...
 *   openlapWriter(rb, keys)    RaceBox's layout (OpenLap reads only that; it takes Rpm and Gear), the car's other
 *                              columns after it as car_<key>; a missing RaceBox value is 0 (OpenLap needs numbers)
 *   vboWriter(rb, keys, opts)  VBO for RaceChrono and Circuit Tools: the RaceBox channels, then the car's (rpm, gear,
 *                              car_speed_kmh, ...) with [channel units]; VBO has no empty cell: unknown is 0, a
 *                              sample without a fix keeps the last position (never 0/0)
 * Node 20+; only core modules.
 */
const F = require('./format');

const FLOOR_MS = Date.UTC(2015, 0, 1);
const MAX_ROWS = 4 * 3600 * 25;              // 4 h at 25 Hz (the receiver's container has 256 MB: 4 h read is ~70 MB)
const MAX_LINE = 4096;
const PRE_MAX = 200;                         // lines of an extended header before the column names
const JUMP_MS = 30 * 60000;                  // a time this far ahead of the row before is a glitch ...
const JUMP_ROWS = 50;                        // ... unless this many rows in a row agree with it (a real pause)
const G0 = 9.80665;
const WARN_RU = {
    time_no_zone: 'Время в файле без часового пояса: принято за UTC. Лучше выгружать с форматом времени UTC.',
    speed_unit_guess: 'Единица скорости не указана и не угадана по координатам: принята за км/ч.',
    heading_made: 'Курса в файле нет: он посчитан по координатам.',
    vbo_date: 'В файле VBO нет даты сессии (UTC Date Started): взята дата создания файла.',
    dropped: 'Часть строк без времени или не по порядку пропущена.',
    cut: 'Файл длиннее 4 часов: взяты первые 4 часа.'
};
const isNum = (v) => typeof v === 'number' && isFinite(v);

/* ---------------- samples ---------------- */

const F64 = ['utc', 'lat', 'lon'];
const F32 = ['alt', 'kmh', 'hdg', 'gx', 'gy', 'gz', 'rx', 'ry', 'rz', 'sats', 'lap'];

/**
 * The samples as they are read: in blocks of BLOCK, joined into one typed array per field at trim(), one field at a
 * time (a growing array that doubles would hold up to three times the samples at once: 3 h at 25 Hz is 18 MB).
 */
const BLOCK = 32768;
class Samples {
    constructor() {
        this.n = 0;
        this.blocks = [];
        this.cur = null;
        this.k = BLOCK;
    }
    /** Appends a sample (o: { utc, lat, ... }, missing keys NaN). */
    push(o) {
        if (this.k === BLOCK) {
            const b = {};
            F64.forEach((f) => { b[f] = new Float64Array(BLOCK).fill(NaN); });
            F32.forEach((f) => { b[f] = new Float32Array(BLOCK).fill(NaN); });
            this.blocks.push(b);
            this.cur = b;
            this.k = 0;
        }
        const b = this.cur, i = this.k++;
        this.n++;
        for (const f of F64) if (o[f] !== undefined) b[f][i] = o[f];
        for (const f of F32) if (o[f] !== undefined) b[f][i] = o[f];
    }
    trim() {
        const n = this.n;
        F64.concat(F32).forEach((f) => {
            const a = F64.indexOf(f) >= 0 ? new Float64Array(n) : new Float32Array(n);
            let off = 0;
            this.blocks.forEach((b) => { const take = Math.min(BLOCK, n - off); a.set(take === BLOCK ? b[f] : b[f].subarray(0, take), off); off += take; b[f] = null; });
            this[f] = a;
        });
        this.blocks = []; this.cur = null;
        return this;
    }
}

/* ---------------- lines ---------------- */

/** Lines of a readable (UTF-8, LF or CRLF; a BOM dropped): fn(line, no) -> false stops. -> Promise of 'ok' | 'stopped' | error code. */
function eachLine(readable, maxBytes, fn) {
    return new Promise((resolve) => {
        let rest = '', no = 0, done = false, bytes = 0;
        const dec = new (require('string_decoder').StringDecoder)('utf8');
        const finish = (r) => { if (!done) { done = true; try { readable.destroy(); } catch (e) { /* gone */ } resolve(r); } };
        const feed = (text) => {
            let s = rest + text, i;
            while ((i = s.indexOf('\n')) >= 0) {
                let line = s.slice(0, i);
                s = s.slice(i + 1);
                if (line.charCodeAt(line.length - 1) === 13) line = line.slice(0, -1);
                if (no === 0 && line.charCodeAt(0) === 0xfeff) line = line.slice(1);
                no++;
                if (line.length > MAX_LINE) { finish('bad'); return false; }
                if (fn(line, no) === false) { finish('stopped'); return false; }
            }
            if (s.length > MAX_LINE) { finish('bad'); return false; }
            rest = s;
            return true;
        };
        readable.on('data', (d) => {
            if (done) return;
            bytes += d.length;
            if (maxBytes && bytes > maxBytes) return finish('too_big');
            feed(dec.write(d));
        });
        readable.on('end', () => {
            if (done) return;
            if (feed(dec.end() + '\n')) finish('ok');
        });
        readable.on('error', (e) => finish(e && /maxOutputLength|buffer/i.test(String(e.message)) ? 'too_big' : e && e.code === 'Z_DATA_ERROR' ? 'bad' : 'io'));
    });
}

/* ---------------- CSV ---------------- */

/** 'Speed (m/s)' -> { name: 'speed', unit: 'm/s' }; 'GForceX' -> { name: 'gforcex', unit: '' }. */
function colName(s) {
    const t = String(s).trim().replace(/^"|"$/g, '');
    const m = /^(.*?)\s*[([]([^)\]]*)[)\]]\s*$/.exec(t);
    const name = (m ? m[1] : t).toLowerCase().replace(/[\s_-]+/g, '');
    return { name, unit: m ? m[2].trim().toLowerCase() : '' };
}

const ALIAS = {
    time: ['time', 'date', 'utctime', 'datetime', 'timestamp'],
    lat: ['latitude', 'lat'],
    lon: ['longitude', 'lon', 'lng', 'long'],
    alt: ['altitude', 'alt', 'height'],
    kmh: ['speed', 'kph', 'kmh', 'mph', 'velocity'],
    hdg: ['heading', 'course', 'bearing'],
    gx: ['gforcex', 'x', 'accx'],
    gy: ['gforcey', 'y', 'accy'],
    gz: ['gforcez', 'z', 'accz'],
    lap: ['lap'],
    rx: ['gyrox'], ry: ['gyroy'], rz: ['gyroz'],
    sats: ['satellites', 'sats', 'numsv']
};

/** The column index of each field in a header line, or null when it is not a RaceBox-like header. */
function mapHeader(cells) {
    const cols = cells.map(colName);
    const idx = {}, unit = {};
    Object.keys(ALIAS).forEach((f) => {
        for (const a of ALIAS[f]) {
            const i = cols.findIndex((c) => c.name === a);
            if (i >= 0) { idx[f] = i; unit[f] = cols[i].unit || (f === 'kmh' ? (a === 'mph' ? 'mph' : a === 'kph' || a === 'kmh' ? 'km/h' : '') : ''); break; }
        }
    });
    if (idx.time === undefined || idx.lat === undefined || idx.lon === undefined || idx.kmh === undefined) return null;
    return { idx, unit };
}

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,9}))?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

/** An ISO 8601 time -> { ms, zone } or null. */
function isoMs(s) {
    const m = ISO_RE.exec(s);
    if (!m) return null;
    const frac = m[7] ? Number((m[7] + '00').slice(0, 3)) + Number('0.' + (m[7].slice(3) || '0')) : 0;
    let ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) + frac;
    let zone = false;
    if (m[8]) {
        zone = true;
        if (m[8].toUpperCase() !== 'Z') {
            const z = m[8].replace(':', '');
            const sign = z[0] === '-' ? -1 : 1;
            ms -= sign * (Number(z.slice(1, 3)) * 60 + Number(z.slice(3, 5))) * 60000;
        }
    }
    return isNum(ms) ? { ms, zone } : null;
}

const num = (s) => {
    if (s === undefined) return NaN;
    const t = s.trim();
    if (t === '' || !/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) return NaN;
    return Number(t);
};

function parseCsv(first, rest, out) {
    // first: the lines before the column names (the extended header), then the column names
    out.meta = {};
    first.pre.forEach((l) => { const c = l.split(','); if (c.length >= 2 && c[0].trim()) out.meta[c[0].trim().slice(0, 40)] = c[1].trim().slice(0, 80); });
    const hm = first.map;
    const sep = first.sep;
    let noZone = false, dropped = 0, last = -Infinity, far = 0;
    return {
        line(line) {
            if (!line.trim()) return true;
            const c = line.split(sep);
            const tc = c[hm.idx.time];
            const t = tc === undefined ? null : isoMs(tc.trim());
            if (!t || t.ms < FLOOR_MS || t.ms <= last) { dropped++; return true; }
            if (t.ms > last + JUMP_MS && out.rb.n >= JUMP_ROWS && ++far < JUMP_ROWS) { dropped++; return true; }
            far = 0;
            if (!t.zone) noZone = true;
            last = t.ms;
            const o = { utc: t.ms };
            ['lat', 'lon', 'alt', 'kmh', 'hdg', 'gx', 'gy', 'gz', 'lap', 'rx', 'ry', 'rz', 'sats'].forEach((f) => { if (hm.idx[f] !== undefined) o[f] = num(c[hm.idx[f]]); });
            if (isNum(o.lat) && isNum(o.lon) && (Math.abs(o.lat) > 90 || Math.abs(o.lon) > 180 || (o.lat === 0 && o.lon === 0))) { o.lat = NaN; o.lon = NaN; }
            out.rb.push(o);
            return out.rb.n < MAX_ROWS || (out.cut = true, false);
        },
        end() {
            if (noZone) out.warnings.push('time_no_zone');
            if (dropped) out.dropped = dropped;
            out.speedUnit = hm.unit.kmh;
            out.fields = Object.keys(hm.idx).filter((f) => f !== 'time');
        }
    };
}

/* ---------------- VBO ---------------- */

const VBO_COL = {
    time: 'time', lat: 'lat', latitude: 'lat', lng: 'lon', long: 'lon', longitude: 'lon', velocity: 'kmh', 'velocitykmh': 'kmh',
    heading: 'hdg', height: 'alt', longacc: 'gx', 'longaccelg': 'gx', latacc: 'gy', 'lataccelg': 'gy', vertacc: 'gz',
    'xrotationgyroscope': 'rx', 'yrotationgyroscope': 'ry', 'zrotationgyroscope': 'rz', sats: 'sats', satellites: 'sats'
};

function parseVbo(out) {
    let sec = '', created = null, started = null, cols = null, idx = null, day0 = null, prevTod = null, dayAdd = 0, dropped = 0, last = -Infinity, velUnit = 'km/h', far = 0;
    const headerNames = [];
    out.meta = {};
    return {
        line(line, no) {
            const l = line.trim();
            if (no === 1) {
                const m = /File created on (\d{2})\/(\d{2})\/(\d{4})/i.exec(l);
                if (m) created = Date.UTC(+m[3], +m[2] - 1, +m[1]);
                return true;
            }
            if (/^\[[^\]]+\]$/.test(l)) { sec = l.toLowerCase(); return true; }
            if (!l) return true;
            if (sec === '[header]') { headerNames.push(l.toLowerCase()); if (/^velocity\s+(mph|knots|m\/s)/i.test(l)) velUnit = /mph/i.test(l) ? 'mph' : /knots/i.test(l) ? 'kn' : 'm/s'; return true; }
            if (sec === '[comments]') {
                const m = /UTC Date Started\s*:\s*(\d{2})\/(\d{2})\/(\d{4})/i.exec(l);
                if (m) started = Date.UTC(+m[3], +m[2] - 1, +m[1]);
                const kv = /^([^:]{1,40}):\s*(.{0,80})$/.exec(l);
                if (kv && !/serial/i.test(kv[1])) out.meta[kv[1].trim()] = kv[2].trim();
                return true;
            }
            if (sec === '[column names]') {
                cols = l.split(/\s+/).map((c) => c.toLowerCase().replace(/[\s_-]+/g, ''));
                idx = {};
                cols.forEach((c, i) => { const f = VBO_COL[c]; if (f && idx[f] === undefined) idx[f] = i; });
                return true;
            }
            if (sec !== '[data]' || !idx) return true;
            if (idx.time === undefined || idx.kmh === undefined) return false;
            if (day0 === null) day0 = started !== null ? started : created;
            if (day0 === null) return false;
            const c = l.split(/\s+/);
            const tm = /^(\d{2})(\d{2})(\d{2}(?:\.\d+)?)$/.exec(c[idx.time] || '');
            if (!tm) { dropped++; return true; }
            const tod = (+tm[1] * 3600 + +tm[2] * 60) * 1000 + Math.round(Number(tm[3]) * 1000);
            if (prevTod !== null && tod < prevTod - 12 * 3600000) dayAdd += 86400000;
            prevTod = tod;
            const ms = day0 + dayAdd + tod;
            if (ms <= last || ms < FLOOR_MS) { dropped++; return true; }
            if (ms > last + JUMP_MS && out.rb.n >= JUMP_ROWS && ++far < JUMP_ROWS) { dropped++; return true; }
            far = 0;
            last = ms;
            const o = { utc: ms };
            ['lat', 'lon', 'alt', 'kmh', 'hdg', 'gx', 'gy', 'gz', 'rx', 'ry', 'rz', 'sats'].forEach((f) => { if (idx[f] !== undefined) o[f] = num(c[idx[f]]); });
            if (isNum(o.lat) && isNum(o.lon)) {
                let la = o.lat, lo = o.lon;
                if (Math.abs(la) > 5400 || Math.abs(lo) > 10800) { la /= 100000; lo /= 100000; }
                o.lat = la / 60; o.lon = -lo / 60;
                if (Math.abs(o.lat) > 90 || Math.abs(o.lon) > 180 || (o.lat === 0 && o.lon === 0)) { o.lat = NaN; o.lon = NaN; }
            }
            out.rb.push(o);
            return out.rb.n < MAX_ROWS || (out.cut = true, false);
        },
        end() {
            if (started === null && created !== null) out.warnings.push('vbo_date');
            if (dropped) out.dropped = dropped;
            out.speedUnit = velUnit;
            out.fields = idx ? Object.keys(idx).filter((f) => f !== 'time') : [];
            out.vboReady = !!idx && idx.time !== undefined && idx.kmh !== undefined && day0 !== null;
        }
    };
}

/* ---------------- after reading ---------------- */

/** The samples from index k on (a new object of exact arrays). */
function cut(rb, k) {
    const o = { n: rb.n - k };
    F64.concat(F32).forEach((f) => { o[f] = rb[f].slice(k); });
    return o;
}

function haversine(la1, lo1, la2, lo2) {
    const R = 6371008.8, r = Math.PI / 180;
    const a = Math.sin((la2 - la1) * r / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin((lo2 - lo1) * r / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** The speed the positions give vs the file's speed: -> 'km/h' | 'mph' | 'm/s' | null (cannot tell). */
function guessUnit(rb) {
    const ratios = [];
    for (let i = 5; i < rb.n && ratios.length < 4000; i += 5) {
        const j = i - 5;
        if (!isNum(rb.lat[i]) || !isNum(rb.lat[j]) || !isNum(rb.kmh[i]) || !isNum(rb.kmh[j])) continue;
        const dt = (rb.utc[i] - rb.utc[j]) / 1000;
        if (!(dt > 0 && dt < 1)) continue;
        const v = haversine(rb.lat[j], rb.lon[j], rb.lat[i], rb.lon[i]) / dt * 3.6;
        const s = (rb.kmh[i] + rb.kmh[j]) / 2;
        if (v > 20 && v < 400 && s > 0) ratios.push(s / v);
    }
    if (ratios.length < 25) return null;
    ratios.sort((a, b) => a - b);
    const med = ratios[ratios.length >> 1];
    const cand = [['km/h', 1], ['mph', 1 / 1.609344], ['m/s', 1 / 3.6]];
    for (const [u, k] of cand) if (Math.abs(Math.log(med / k)) < 0.15) return u;
    return null;
}

/** The heading from the positions (deg, 0 = north), held while slow or unknown. */
function makeHeading(rb) {
    let h = NaN;
    for (let i = 0; i < rb.n; i++) {
        let j = i - 1;
        while (j >= 0 && rb.utc[i] - rb.utc[j] < 200) j--;
        if (j >= 0 && isNum(rb.lat[i]) && isNum(rb.lat[j]) && rb.kmh[i] > 5 && rb.utc[i] - rb.utc[j] <= 1000) {
            const r = Math.PI / 180;
            const y = Math.sin((rb.lon[i] - rb.lon[j]) * r) * Math.cos(rb.lat[i] * r);
            const x = Math.cos(rb.lat[j] * r) * Math.sin(rb.lat[i] * r) - Math.sin(rb.lat[j] * r) * Math.cos(rb.lat[i] * r) * Math.cos((rb.lon[i] - rb.lon[j]) * r);
            h = (Math.atan2(y, x) / r + 360) % 360;
        }
        rb.hdg[i] = h;
    }
}

/**
 * Reads a RaceBox export. opts { maxBytes }: the unpacked bytes read at most. -> Promise of
 * { ok, error: null | 'bad' | 'no_time' | 'too_big' | 'io' | 'empty', kind: 'csv' | 'vbo', rb, hz, fields, warnings, meta }.
 */
async function parse(readable, opts) {
    const o = opts || {};
    const out = { ok: false, error: null, kind: null, rb: new Samples(), hz: null, fields: [], warnings: [], meta: {}, cut: false };
    let impl = null, pre = [], err = null;
    const r = await eachLine(readable, o.maxBytes, (line, no) => {
        if (impl) return impl.line(line, no);
        if (no === 1 && /^\s*File created on /i.test(line)) { out.kind = 'vbo'; impl = parseVbo(out); return impl.line(line, no); }
        if (no === 1 && /^\s*\[header\]\s*$/i.test(line)) { out.kind = 'vbo'; impl = parseVbo(out); return impl.line('', 1) && impl.line(line, 2); }
        // CSV: the column names line, maybe after an extended header
        const sep = line.indexOf(',') >= 0 ? ',' : line.indexOf(';') >= 0 ? ';' : line.indexOf('\t') >= 0 ? '\t' : ',';
        const map = mapHeader(line.split(sep));
        if (map) { out.kind = 'csv'; impl = parseCsv({ pre, map, sep }, null, out); return true; }
        pre.push(line);
        if (pre.length > PRE_MAX) { err = 'bad'; return false; }
        return true;
    });
    if (r === 'too_big' || r === 'io') return Object.assign(out, { error: r, rb: null });
    if (r === 'bad' || err || !impl) return Object.assign(out, { error: 'bad', rb: null });
    impl.end();
    if (out.kind === 'vbo' && !out.vboReady) return Object.assign(out, { error: out.rb.n ? 'bad' : 'no_time', rb: null });
    let rb = out.rb.trim();
    // a glitch among the first rows (a time far before the rest) would stretch the file's span: those rows go
    for (let i = 0; i + 1 < Math.min(rb.n, JUMP_ROWS); i++) {
        if (rb.utc[i + 1] - rb.utc[i] > JUMP_MS) { rb = cut(rb, i + 1); out.dropped = (out.dropped || 0) + i + 1; break; }
    }
    if (rb.n < 2) {
        // a CSV whose times are seconds, not ISO: nothing to line up
        return Object.assign(out, { error: out.kind === 'csv' && out.dropped ? 'no_time' : 'empty', rb: null });
    }
    // the speed's unit
    let unit = out.speedUnit;
    if (unit !== 'km/h' && unit !== 'mph' && unit !== 'm/s' && unit !== 'kn') {
        unit = guessUnit(rb);
        if (!unit) { unit = 'km/h'; out.warnings.push('speed_unit_guess'); }
    }
    const k = unit === 'mph' ? 1.609344 : unit === 'm/s' ? 3.6 : unit === 'kn' ? 1.852 : 1;
    if (k !== 1) for (let i = 0; i < rb.n; i++) rb.kmh[i] *= k;
    if (out.fields.indexOf('hdg') < 0) { makeHeading(rb); out.warnings.push('heading_made'); out.fields.push('hdg'); }
    if (out.dropped) out.warnings.push('dropped');
    if (out.cut) out.warnings.push('cut');
    const span = rb.utc[rb.n - 1] - rb.utc[0];
    out.hz = span > 0 ? Math.round((rb.n - 1) / span * 10000) / 10 : null;
    out.rb = rb;
    out.ok = true;
    out.unit = unit;
    delete out.vboReady; delete out.speedUnit;
    return out;
}

/* ---------------- the summary for the pages ---------------- */

/** { v, series (1 s min/max: rb_kmh, g_long, g_lat; svg.Fold), track ([t, lat, lon, alt, kmh], <= 4000), stats }. */
function summary(rb) {
    const b0 = Math.floor(rb.utc[0] / 1000);
    const nB = Math.min(24 * 3600 + 1, Math.floor(rb.utc[rb.n - 1] / 1000) - b0 + 1);
    const mk = () => ({ lo: new Array(nB).fill(null), hi: new Array(nB).fill(null) });
    const c = { rb_kmh: mk(), g_long: mk(), g_lat: mk() };
    const add = (s, i, v, dec) => {
        if (!isNum(v) || i < 0 || i >= nB) return;
        const x = Math.round(v * dec) / dec;
        if (s.lo[i] === null || x < s.lo[i]) s.lo[i] = x;
        if (s.hi[i] === null || x > s.hi[i]) s.hi[i] = x;
    };
    let maxKmh = null, gLat = null, gBrake = null, gAcc = null, dist = 0, gaps = 0, lapMax = null;
    let pLat = NaN, pLon = NaN, pT = 0;
    const sats = [];
    const stride = Math.max(1, Math.ceil(rb.n / 4000));
    const track = [];
    for (let i = 0; i < rb.n; i++) {
        const t = rb.utc[i], bi = Math.floor(t / 1000) - b0;
        add(c.rb_kmh, bi, rb.kmh[i], 10);
        add(c.g_long, bi, rb.gx[i], 100);
        add(c.g_lat, bi, rb.gy[i], 100);
        if (isNum(rb.kmh[i]) && (maxKmh === null || rb.kmh[i] > maxKmh)) maxKmh = rb.kmh[i];
        if (isNum(rb.gy[i]) && (gLat === null || Math.abs(rb.gy[i]) > gLat)) gLat = Math.abs(rb.gy[i]);
        if (isNum(rb.gx[i])) { if (gBrake === null || -rb.gx[i] > gBrake) gBrake = -rb.gx[i]; if (gAcc === null || rb.gx[i] > gAcc) gAcc = rb.gx[i]; }
        if (isNum(rb.lap[i]) && (lapMax === null || rb.lap[i] > lapMax)) lapMax = rb.lap[i];
        if (i && t - rb.utc[i - 1] > 500) gaps++;
        if (isNum(rb.sats[i]) && i % 25 === 0) sats.push(rb.sats[i]);
        if (isNum(rb.lat[i])) {
            if (isNum(pLat) && t - pT <= 2000 && rb.kmh[i] > 1) {
                const d = haversine(pLat, pLon, rb.lat[i], rb.lon[i]);
                if (d / Math.max(0.001, (t - pT) / 1000) < 150) dist += d;
            }
            pLat = rb.lat[i]; pLon = rb.lon[i]; pT = t;
            if (i % stride === 0) track.push([t, Math.round(rb.lat[i] * 1e7) / 1e7, Math.round(rb.lon[i] * 1e7) / 1e7, isNum(rb.alt[i]) ? Math.round(rb.alt[i] * 10) / 10 : null, isNum(rb.kmh[i]) ? Math.round(rb.kmh[i] * 10) / 10 : null]);
        }
    }
    sats.sort((a, b) => a - b);
    const r2 = (v) => (v === null ? null : Math.round(v * 100) / 100);
    return {
        v: 1, series: { b0, c }, track,
        stats: { max_kmh: maxKmh === null ? null : Math.round(maxKmh * 10) / 10, g_lat: r2(gLat), g_brake: r2(gBrake), g_acc: r2(gAcc), dist_m: Math.round(dist), gaps, laps: lapMax, sats: sats.length ? sats[sats.length >> 1] : null }
    };
}

/* ---------------- writers ---------------- */

/** A number with d decimals ('' when unknown; "-0" written "0"). rec_format's numCell stops at 6 decimals: a position needs 7. */
function fx(v, d) {
    if (!isNum(v)) return '';
    const s = v.toFixed(d);
    return s.charCodeAt(0) === 45 && /^-0(\.0+)?$/.test(s) ? s.slice(1) : s;
}
const iso = (ms) => new Date(ms).toISOString();

/** The car's column as Telemetry Overlay names it: "engine (rpm)", "gear", "boost FES (kPa)". */
function toName(k) {
    if (k === 'rpm') return 'engine (rpm)';
    if (k === 'gear') return 'gear';
    if (k === 'speed_kmh') return 'car speed (km/h)';
    const c = F.BY_KEY[k];
    const label = (c ? c.label : k).replace(/[(),]/g, '').replace(/\s+/g, ' ').trim();
    return 'car ' + label.charAt(0).toLowerCase() + label.slice(1) + (c && c.unit ? ' (' + c.unit + ')' : '');
}
const decOf = (k) => (F.BY_KEY[k] ? F.BY_KEY[k].dec : 2);

function csvWriter(rb, keys) {
    const head = ['utc (ms)', 'date', 'lat (deg)', 'lon (deg)', 'alt (m)', 'speed (m/s)', 'heading (deg)',
        'accel x (m/s²)', 'accel y (m/s²)', 'accel z (m/s²)', 'gyro x (deg/s)', 'gyro y (deg/s)', 'gyro z (deg/s)', 'satellites', 'lap']
        .concat(keys.map(toName));
    const dec = keys.map(decOf);
    return {
        head: () => head.join(',') + '\n',
        line(i, vals) {
            let s = Math.round(rb.utc[i]) + ',' + iso(rb.utc[i]) + ',' + fx(rb.lat[i], 7) + ',' + fx(rb.lon[i], 7) + ',' + fx(rb.alt[i], 1) + ',' +
                fx(rb.kmh[i] / 3.6, 3) + ',' + fx(rb.hdg[i], 1) + ',' + fx(rb.gx[i] * G0, 3) + ',' + fx(rb.gy[i] * G0, 3) + ',' + fx(rb.gz[i] * G0, 3) + ',' +
                fx(rb.rx[i], 2) + ',' + fx(rb.ry[i], 2) + ',' + fx(rb.rz[i], 2) + ',' + fx(rb.sats[i], 0) + ',' + fx(rb.lap[i], 0);
            for (let k = 0; k < keys.length; k++) s += ',' + (vals ? fx(vals[k], dec[k]) : '');
            return s + '\n';
        }
    };
}

function openlapWriter(rb, keysIn) {
    // Rpm and Gear right after RaceBox's columns, the others after them
    const keys = keysIn.filter((k) => k === 'rpm' || k === 'gear').concat(keysIn.filter((k) => k !== 'rpm' && k !== 'gear'));
    const name = (k) => (k === 'rpm' ? 'Rpm' : k === 'gear' ? 'Gear' : 'car_' + k);
    const head = ['Record', 'Time', 'Latitude', 'Longitude', 'Altitude', 'Speed', 'GForceX', 'GForceY', 'GForceZ', 'Lap', 'GyroX', 'GyroY', 'GyroZ'].concat(keys.map(name));
    const dec = keys.map(decOf);
    const z = (v, d) => (isNum(v) ? fx(v, d) : fx(0, d));
    return {
        head: () => head.join(',') + '\n',
        line(i, vals) {
            let s = (i + 1) + ',' + iso(rb.utc[i]) + ',' + z(rb.lat[i], 7) + ',' + z(rb.lon[i], 7) + ',' + z(rb.alt[i], 1) + ',' + z(rb.kmh[i], 2) + ',' +
                z(rb.gx[i], 3) + ',' + z(rb.gy[i], 3) + ',' + z(rb.gz[i], 3) + ',' + z(rb.lap[i], 0) + ',' + z(rb.rx[i], 2) + ',' + z(rb.ry[i], 2) + ',' + z(rb.rz[i], 2);
            for (let k = 0; k < keys.length; k++) s += ',' + (vals && isNum(vals[k]) ? fx(vals[k], dec[k]) : (keys[k] === 'rpm' || keys[k] === 'gear' ? '0' : ''));
            return s + '\n';
        }
    };
}

/** A signed fixed-width number as RaceBox writes VBO cells: sign, w digits before the point, d after. */
function vnum(v, w, d) {
    const x = isNum(v) ? v : 0;
    const s = Math.abs(x).toFixed(d);
    const [a, b] = s.split('.');
    return (x < 0 && Number(s) !== 0 ? '-' : '+') + a.padStart(w, '0') + (d ? '.' + b : '');
}
const p2 = (n) => String(n).padStart(2, '0');

function vboWriter(rb, keys, opts) {
    const o = opts || {};
    const d0 = new Date(rb.utc[0]);
    const dmy = p2(d0.getUTCDate()) + '/' + p2(d0.getUTCMonth() + 1) + '/' + d0.getUTCFullYear();
    const name = (k) => (k === 'speed_kmh' ? 'car_speed_kmh' : k);
    const unit = (k) => (F.BY_KEY[k] && F.BY_KEY[k].unit ? F.BY_KEY[k].unit.replace('°C', 'C').replace('°', 'deg') : '-');
    const std = ['satellites', 'time', 'latitude', 'longitude', 'velocity kmh', 'heading', 'height', 'LongAcc', 'LatAcc', 'VertAcc', 'x-rotation-gyroscope', 'y-rotation-gyroscope', 'z-rotation-gyroscope'];
    const colNames = ['sats', 'time', 'lat', 'long', 'velocity', 'heading', 'height', 'LongAcc', 'LatAcc', 'VertAcc', 'x-rotation-gyroscope', 'y-rotation-gyroscope', 'z-rotation-gyroscope'];
    const dec = keys.map(decOf);
    // VBO has no empty cell: a sample without a fix keeps the last one (the first one before any), never 0/0
    const first = (a) => { for (let i = 0; i < rb.n; i++) if (isNum(a[i])) return a[i]; return 0; };
    const hold = { lat: first(rb.lat), lon: first(rb.lon), alt: first(rb.alt), hdg: first(rb.hdg) };
    const held = (f, i) => (isNum(rb[f][i]) && (f !== 'lat' || isNum(rb.lon[i])) && (f !== 'lon' || isNum(rb.lat[i])) ? (hold[f] = rb[f][i]) : hold[f]);
    return {
        head() {
            return 'File created on ' + dmy + ' @ ' + p2(d0.getUTCHours()) + ':' + p2(d0.getUTCMinutes()) + ':' + p2(d0.getUTCSeconds()) + '\r\n\r\n' +
                '[header]\r\n' + std.concat(keys.map(name)).join('\r\n') + '\r\n\r\n' +
                '[channel units]\r\ng\r\ng\r\ng\r\ndeg/s\r\ndeg/s\r\ndeg/s\r\n' + keys.map(unit).map((u) => u + '\r\n').join('') + '\r\n' +
                '[comments]\r\nGenerated by Cat Clusters receiver (RaceBox + car)\r\nUTC Date Started : ' + dmy + ' ' + p2(d0.getUTCHours()) + ':' + p2(d0.getUTCMinutes()) + '\r\n' +
                (o.note ? o.note + '\r\n' : '') + '\r\n' +
                '[column names]\r\n' + colNames.concat(keys.map(name)).join(' ') + '\r\n\r\n[data]\r\n';
        },
        line(i, vals) {
            const t = new Date(Math.round(rb.utc[i] / 10) * 10);
            const tod = p2(t.getUTCHours()) + p2(t.getUTCMinutes()) + p2(t.getUTCSeconds()) + '.' + p2(Math.floor(t.getUTCMilliseconds() / 10));
            let s = String(isNum(rb.sats[i]) ? Math.round(rb.sats[i]) : 0).padStart(3, '0') + ' ' + tod + ' ' +
                vnum(held('lat', i) * 60, 5, 5) + ' ' + vnum(-held('lon', i) * 60, 6, 5) + ' ' + vnum(rb.kmh[i], 3, 3).slice(1) + ' ' + vnum(held('hdg', i), 3, 2).slice(1) + ' ' +
                vnum(held('alt', i), 5, 2) + ' ' + vnum(rb.gx[i], 1, 3) + ' ' + vnum(rb.gy[i], 1, 3) + ' ' + vnum(rb.gz[i], 1, 3) + ' ' +
                vnum(rb.rx[i], 3, 3) + ' ' + vnum(rb.ry[i], 3, 3) + ' ' + vnum(rb.rz[i], 3, 3);
            for (let k = 0; k < keys.length; k++) s += ' ' + vnum(vals ? vals[k] : NaN, 1, Math.max(1, dec[k]));
            return s + '\r\n';
        }
    };
}

module.exports = { parse, summary, csvWriter, openlapWriter, vboWriter, toName, colName, isoMs, mapHeader, guessUnit, haversine, Samples, WARN_RU, MAX_ROWS };
