'use strict';
/**
 * trips.js - what the receiver derives from the segments it keeps:
 *
 *  - segSummary(parsed): at upload, from one parsed segment, the small summary kept in its seg/SSSSSS.json (API.md
 *    "Storage"): meta, per-column n/min/max/last, distance by the speed, moving time, a 1 s min/max series of every
 *    numeric column, the GPS points (one per second at most, only real samples by the 'fresh' mask), a G-G histogram.
 *    The trip page reads only these files, never the rows, so memory stays the same for a 3 h trip as for 3 min.
 *  - tripMerge / tripRebuild: trip.json, the trip's derived summary, updated per segment or rebuilt from the seg/*.json.
 *  - tripView: what the pages show (start, duration, missing segments, the clock).
 *  - offFor: the utc back-fill (a segment written before the car's clock was set takes its offset from the nearest
 *    segment of the same trip and boot whose clock was set).
 *  - writeCsv / writeGpx: the whole trip, streamed segment by segment.
 */
const zlib = require('zlib');
const util = require('util');
const F = require('./format');

const gunzip = util.promisify(zlib.gunzip);

const SERIES_MAX = 4000;        // 1 s buckets in one segment, at most (a broken mono_ms never makes a huge array)
const GG_RANGE = 1.5;           // the G-G grid spans -1.5 .. +1.5 g ...
const GG_N = 40;                // ... in 40 x 40 cells
const MOVING_KMH = 3;
const GAP_MS = 1000;            // rows further apart than this are a gap for the distance and the moving time
const MAX_GPS_MPS = 200;        // GPS jumps faster than this are dropped

const isNum = (v) => typeof v === 'number' && isFinite(v);

/** The kind of a header column: 'lead' (utc_ms, mono_ms, fresh), 'num', 'text' or 'auto' (a column added later). */
function kindOf(name, j) {
    if (j < F.LEAD_COLS.length) return 'lead';
    const c = F.BY_KEY[name];
    if (!c) return 'auto';
    return c.type === 'text' ? 'text' : 'num';
}

function validLatLon(lat, lon) {
    return lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
}

/** Great-circle distance in metres. */
function haversine(lat1, lon1, lat2, lon2) {
    const R = 6371008.8, rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * segSummary(parsed, info) -> the seg/SSSSSS.json object. parsed: rec_format.parseSegment's result (ok). info: { seq,
 * variant (null or 8 hex), sha, bytes, received }.
 */
function segSummary(p, info) {
    const cols = p.cols, rows = p.rows, meta = p.meta;
    const W = cols.length;
    const kinds = cols.map(kindOf);
    const idx = (k) => cols.indexOf(k);
    const iSpeed = idx('speed_kmh'), iLat = idx('lat'), iLon = idx('lon'), iAlt = idx('alt_m');
    const iGLat = idx('gnss_lat'), iGLon = idx('gnss_lon'), iGx = idx('g_lat'), iGy = idx('g_long');
    const bit = (j) => j - F.LEAD_COLS.length;         // fresh bit of header column j
    const stats = {};
    const ser = {};
    let mono0 = null, mono1 = null, utc0 = null, utc1 = null, monoMin = Infinity, monoMax = -Infinity;
    rows.forEach((r) => {
        const m = Number(r[1]);
        if (mono0 === null) mono0 = m;
        mono1 = m;
        if (m < monoMin) monoMin = m;
        if (m > monoMax) monoMax = m;
        if (r[0] !== '') { const u = Number(r[0]); if (utc0 === null) utc0 = u; utc1 = u; }
    });
    const b0 = Math.floor(monoMin / 1000);
    const nb = Math.max(1, Math.min(SERIES_MAX, Math.floor(monoMax / 1000) - b0 + 1));
    let dist = 0, moving = 0, prevM = null, prevV = null, hasSpeed = false;
    const gps = { pos: [], gnss: [] };
    const gpsM = { pos: 0, gnss: 0 };
    const lastPt = { pos: null, gnss: null };
    const jumps = { pos: 0, gnss: 0 };
    const gg = {};
    let ggN = 0;
    // one GPS sample: taken when its 'fresh' bit is set (a file without the mask: when it changed), one per second
    const gpsPoint = (src, r, iA, iB, m, b) => {
        const fresh = r[2];
        const lat = F.cellNumber(r[iA]), lon = F.cellNumber(r[iB]);
        const lp = lastPt[src];
        const take = fresh === '' ? (!lp || lp[1] !== lat || lp[2] !== lon) : (F.freshHas(fresh, bit(iA)) || F.freshHas(fresh, bit(iB)));
        if (!take || !validLatLon(lat, lon)) return;
        const pt = [m, lat, lon, src === 'pos' && iAlt >= 0 ? F.cellNumber(r[iAlt]) : null, iSpeed >= 0 ? F.cellNumber(r[iSpeed]) : null];
        if (lp) {
            const d = haversine(lp[1], lp[2], lat, lon);
            const dt = (m - lp[0]) / 1000;
            if (dt > 0 && d / dt > MAX_GPS_MPS) {
                // a jump: dropped, unless the last point was the odd one (three jumps in a row: start again from here)
                if (++jumps[src] < 3) return;
            } else gpsM[src] += d;
        }
        jumps[src] = 0;
        lastPt[src] = pt;
        const arr = gps[src];
        if (arr.length && Math.floor(arr[arr.length - 1][0] / 1000) === b) arr[arr.length - 1] = pt;
        else arr.push(pt);
    };
    for (let ri = 0; ri < rows.length; ri++) {
        const r = rows[ri];
        const m = Number(r[1]);
        const b = Math.floor(m / 1000);
        const bi = Math.min(nb - 1, Math.max(0, b - b0));
        for (let j = F.LEAD_COLS.length; j < W; j++) {
            const s = r[j];
            if (s === '') continue;
            const k = cols[j];
            let kind = kinds[j];
            let v = null;
            if (kind === 'num' || kind === 'auto') {
                v = F.cellNumber(s);
                if (v === null && kind === 'num') continue;
                if (v === null) kind = 'text';
            }
            let st = stats[k];
            if (!st) st = stats[k] = kind === 'text' ? { n: 0, last: null } : { n: 0, min: null, max: null, last: null };
            st.n++;
            if (kind === 'text' || !('min' in st)) { st.last = s; continue; }
            st.last = v;
            if (st.min === null || v < st.min) st.min = v;
            if (st.max === null || v > st.max) st.max = v;
            let sr = ser[k];
            if (!sr) { sr = ser[k] = { lo: new Array(nb).fill(null), hi: new Array(nb).fill(null) }; }
            if (sr.lo[bi] === null || v < sr.lo[bi]) sr.lo[bi] = v;
            if (sr.hi[bi] === null || v > sr.hi[bi]) sr.hi[bi] = v;
        }
        if (iSpeed >= 0) {
            const v = F.cellNumber(r[iSpeed]);
            if (v !== null) {
                hasSpeed = true;
                if (prevV !== null) {
                    const dt = m - prevM;
                    if (dt > 0 && dt <= GAP_MS) {
                        const avg = (v + prevV) / 2;
                        dist += Math.max(0, avg) / 3.6 * dt / 1000;
                        if (avg > MOVING_KMH) moving += dt;
                    }
                }
                prevM = m; prevV = v;
            } else { prevM = null; prevV = null; }
        }
        if (iLat >= 0 && iLon >= 0) gpsPoint('pos', r, iLat, iLon, m, b);
        if (iGLat >= 0 && iGLon >= 0) gpsPoint('gnss', r, iGLat, iGLon, m, b);
        if (iGx >= 0 && iGy >= 0) {
            const fresh = r[2];
            if (fresh === '' || F.freshHas(fresh, bit(iGx)) || F.freshHas(fresh, bit(iGy))) {
                const x = F.cellNumber(r[iGx]), y = F.cellNumber(r[iGy]);
                if (x !== null && y !== null) {
                    const cx = Math.max(0, Math.min(GG_N - 1, Math.floor((x + GG_RANGE) / (2 * GG_RANGE) * GG_N)));
                    const cy = Math.max(0, Math.min(GG_N - 1, Math.floor((y + GG_RANGE) / (2 * GG_RANGE) * GG_N)));
                    const key = String(cy * GG_N + cx);
                    gg[key] = (gg[key] || 0) + 1;
                    ggN++;
                }
            }
        }
    }
    // the series, compact: {v} when every bucket's min is its max, else {lo, hi}
    const c = {};
    Object.keys(ser).forEach((k) => {
        const sr = ser[k];
        let same = true;
        for (let i = 0; i < nb; i++) if (sr.lo[i] !== sr.hi[i]) { same = false; break; }
        c[k] = same ? { v: sr.lo } : { lo: sr.lo, hi: sr.hi };
    });
    return {
        v: 1,
        seq: info.seq,
        variant: info.variant || null,
        sha: info.sha,
        bytes: info.bytes,
        received: info.received,
        meta: {
            n: meta.n, final: meta.final, why: meta.why, app: meta.app, node: meta.node, boot: meta.boot, clock: meta.clock,
            off_ms: meta.off_ms, tz_min: meta.tz_min, mono0: meta.mono0, mono1: meta.mono1, rows: meta.rows, cols: meta.cols,
            lost: meta.lost, upd: meta.upd
        },
        cols,
        rows: rows.length,
        mono0, mono1, utc0, utc1,
        warnings: p.warnings,
        stats,
        dist_m: Math.round(dist * 10) / 10,
        moving_ms: moving,
        has_speed: hasSpeed,
        gps_m: { pos: Math.round(gpsM.pos * 10) / 10, gnss: Math.round(gpsM.gnss * 10) / 10 },
        series: { b0, nb, c },
        gps_n: { pos: gps.pos.length, gnss: gps.gnss.length },
        gps,
        gg,
        gg_n: ggN
    };
}

/* ---------------- trip.json ---------------- */

function emptyTrip(car, trip) {
    return {
        v: 1, car, trip, segs: [], extra_cols: [], rows: 0, bytes: 0, dist_m: 0, moving_ms: 0, gps_m: { pos: 0, gnss: 0 }, has_speed: false,
        gps_pos: 0, gps_gnss: 0, max: {}, min: {}, n: {}, app: null, node: null, tz_min: null, lost: 0,
        received_first: null, received_last: null, warn: 0, ver: 0
    };
}

/** The trip's line for one primary segment. */
function segEntry(s, filesBytes) {
    return {
        seq: s.seq, rows: s.rows, bytes: filesBytes, gz: s.bytes, mono0: s.mono0, mono1: s.mono1, utc0: s.utc0,
        off_ms: s.meta.clock === 'ok' ? s.meta.off_ms : null, clock: s.meta.clock, boot: s.meta.boot, final: s.meta.final,
        why: s.meta.why, lost: s.meta.lost, received: s.received, variants: 0, warn: (s.warnings || []).length,
        dist_m: s.dist_m, moving_ms: s.moving_ms
    };
}

/**
 * Adds a primary segment's summary to trip (mutated and returned). filesBytes: its .csv.gz + .json on disk. Variants
 * go through tripVariant. Primary segments never change once stored, so the maxima, sums and counts merge exactly.
 */
function tripMerge(trip, s, filesBytes) {
    const e = segEntry(s, filesBytes);
    let i = trip.segs.findIndex((x) => x.seq >= s.seq);
    if (i >= 0 && trip.segs[i].seq === s.seq) return trip;   // already in (a rebuild after a crash)
    if (i < 0) i = trip.segs.length;
    trip.segs.splice(i, 0, e);
    trip.rows += s.rows;
    trip.bytes += filesBytes;
    trip.dist_m = Math.round((trip.dist_m + s.dist_m) * 10) / 10;
    trip.moving_ms += s.moving_ms;
    trip.gps_m = { pos: Math.round((trip.gps_m.pos + s.gps_m.pos) * 10) / 10, gnss: Math.round((trip.gps_m.gnss + s.gps_m.gnss) * 10) / 10 };
    trip.has_speed = trip.has_speed || s.has_speed;
    trip.gps_pos += s.gps_n.pos;
    trip.gps_gnss += s.gps_n.gnss;
    trip.lost = Math.max(trip.lost, s.meta.lost || 0);
    trip.warn += e.warn;
    Object.keys(s.stats).forEach((k) => {
        const st = s.stats[k];
        trip.n[k] = (trip.n[k] || 0) + st.n;
        if (isNum(st.max)) trip.max[k] = k in trip.max ? Math.max(trip.max[k], st.max) : st.max;
        if (isNum(st.min)) trip.min[k] = k in trip.min ? Math.min(trip.min[k], st.min) : st.min;
    });
    s.cols.forEach((c, j) => {
        if (j >= F.LEAD_COLS.length && !F.BY_KEY[c] && trip.extra_cols.indexOf(c) < 0) trip.extra_cols.push(c);
    });
    trip.extra_cols.sort();
    const last = trip.segs[trip.segs.length - 1];
    if (last.seq === s.seq) { trip.app = s.meta.app; trip.node = s.meta.node; trip.tz_min = s.meta.tz_min; }
    if (trip.received_first === null || s.received < trip.received_first) trip.received_first = s.received;
    if (trip.received_last === null || s.received > trip.received_last) trip.received_last = s.received;
    trip.ver++;
    return trip;
}

/** A variant of seq arrived (filesBytes on disk). */
function tripVariant(trip, seq, filesBytes) {
    const e = trip.segs.find((x) => x.seq === seq);
    if (e) { e.variants++; e.bytes += filesBytes; }
    trip.bytes += filesBytes;
    trip.ver++;
    return trip;
}

/** trip.json from all the summaries (primary and variants, any order): [{ sum, bytes }]. */
function tripRebuild(car, trip, list) {
    const t = emptyTrip(car, trip);
    list.filter((x) => !x.sum.variant).sort((a, b) => a.sum.seq - b.sum.seq).forEach((x) => tripMerge(t, x.sum, x.bytes));
    list.filter((x) => x.sum.variant).forEach((x) => tripVariant(t, x.sum.seq, x.bytes));
    return t;
}

/**
 * The offset (utc - mono, ms) for segment i of segs (sorted by seq): its own when its clock was set, else the nearest
 * segment's of the same boot whose clock was set (the earlier one on a tie); null when there is none.
 */
function offFor(segs, i) {
    const s = segs[i];
    if (!s) return null;
    if (s.clock === 'ok' && isNum(s.off_ms)) return s.off_ms;
    let best = null, bestD = Infinity;
    for (let j = 0; j < segs.length; j++) {
        const o = segs[j];
        if (j === i || o.clock !== 'ok' || !isNum(o.off_ms) || o.boot !== s.boot) continue;
        const d = Math.abs(o.seq - s.seq);
        if (d < bestD) { bestD = d; best = o.off_ms; }
    }
    return best;
}

/** Seq gaps: [[from, to], ...] between 0 and the last seq. */
function missing(segs) {
    const out = [];
    let expect = 0;
    segs.forEach((s) => {
        if (s.seq > expect) out.push([expect, s.seq - 1]);
        expect = Math.max(expect, s.seq + 1);
    });
    return out;
}

/** What the pages show of a trip. */
function tripView(t) {
    const segs = t.segs;
    const first = segs[0], last = segs[segs.length - 1];
    const off0 = first ? offFor(segs, 0) : null;
    const offN = last ? offFor(segs, segs.length - 1) : null;
    const start = first && isNum(off0) && isNum(first.mono0) ? Math.round(first.mono0 + off0) : null;
    const end = last && isNum(offN) && isNum(last.mono1) ? Math.round(last.mono1 + offN) : null;
    const gpsDist = t.gps_pos > 0 ? t.gps_m.pos : t.gps_m.gnss;
    const allOk = segs.every((s) => s.clock === 'ok');
    const anyOk = segs.some((s) => s.clock === 'ok');
    return {
        car: t.car, trip: t.trip, start, end,
        duration_ms: first && last && isNum(first.mono0) && isNum(last.mono1) ? Math.max(0, last.mono1 - first.mono0) : 0,
        dist_m: t.has_speed ? t.dist_m : gpsDist,
        dist_src: t.has_speed ? 'speed' : (gpsDist > 0 ? 'gps' : null),
        moving_ms: t.moving_ms,
        segs: segs.length,
        missing: missing(segs),
        final: !!(last && last.final),
        clock: allOk ? 'ok' : anyOk ? 'partial' : 'unset',
        timeKnown: start !== null,
        bytes: t.bytes, rows: t.rows, lost: t.lost, warn: t.warn,
        variants: segs.reduce((a, s) => a + s.variants, 0),
        max: t.max, min: t.min, n: t.n,
        app: t.app, node: t.node,
        received_first: t.received_first, received_last: t.received_last,
        sortKey: start !== null ? start : (t.received_first || 0)
    };
}

/* ---------------- time in RECV_TZ ---------------- */

/** A formatter for one time zone: local parts of a utc ms. The zone's offset is looked up once per minute. */
function tzClock(tz) {
    const dtf = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    const utc = tz === 'UTC' || tz === 'Etc/UTC';
    let key = null, off = 0;
    function offset(ms) {
        if (utc) return 0;
        const k = Math.floor(ms / 60000);
        if (k === key) return off;
        const p = {};
        dtf.formatToParts(new Date(k * 60000)).forEach((x) => { p[x.type] = x.value; });
        const local = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second));
        key = k; off = local - k * 60000;
        return off;
    }
    const pad = (n, w) => { let s = String(n); while (s.length < w) s = '0' + s; return s; };
    /** 'YYYY-MM-DD HH:MM:SS.mmm' (sep: the decimal sign before the ms). */
    function stamp(ms, sep) {
        const d = new Date(ms + offset(ms));
        return pad(d.getUTCFullYear(), 4) + '-' + pad(d.getUTCMonth() + 1, 2) + '-' + pad(d.getUTCDate(), 2) + ' ' +
            pad(d.getUTCHours(), 2) + ':' + pad(d.getUTCMinutes(), 2) + ':' + pad(d.getUTCSeconds(), 2) + (sep || '.') + pad(d.getUTCMilliseconds(), 3);
    }
    /** { y, mo, d, h, mi, s } local. */
    function parts(ms) {
        const d = new Date(ms + offset(ms));
        return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() };
    }
    return { offset, stamp, parts, pad };
}

/* ---------------- streaming ---------------- */

/** Writes text, waiting for 'drain' when the socket's buffer is full. False once the client is gone. */
function write(res, text) {
    if (res.destroyed || res.writableEnded) return Promise.resolve(false);
    if (res.write(text)) return Promise.resolve(true);
    return new Promise((resolve) => {
        const done = (v) => { res.removeListener('drain', onDrain); res.removeListener('close', onClose); resolve(v); };
        const onDrain = () => done(true);
        const onClose = () => done(false);
        res.on('drain', onDrain);
        res.on('close', onClose);
    });
}

/**
 * rec_format parseSegment, plus runsSent: whether the meta line itself held "runs" (a list or not). Cat Clusters 0.31
 * and later always write it, an empty list too; older apps never: their segments get the report's own search of the
 * runs (report_calc.js). cleanMeta gives runs [] either way, so this looks at the line as sent. Never throws.
 */
function parseSeg(input, opts) {
    const p = F.parseSegment(input, opts);
    if (p && p.ok) p.runsSent = metaHas(input, 'runs');
    return p;
}

/** The raw meta JSON (the first line, at most 8 KiB as parseSegment allows) has its own key k. */
function metaHas(input, k) {
    try {
        let line;
        if (Buffer.isBuffer(input)) {
            const nl = input.indexOf(10);
            line = input.toString('utf8', 0, Math.min(nl < 0 ? input.length : nl, F.DEFAULTS.maxLine + 1));
        } else if (typeof input === 'string') {
            const nl = input.indexOf('\n');
            line = input.slice(0, Math.min(nl < 0 ? input.length : nl, F.DEFAULTS.maxLine + 1));
        } else return false;
        if (line.slice(0, 8) !== '#catrec ') return false;
        const raw = JSON.parse(line.slice(8));
        return !!raw && typeof raw === 'object' && !Array.isArray(raw) && Object.prototype.hasOwnProperty.call(raw, k);
    } catch (e) { return false; }
}

/**
 * Each primary segment of the trip, parsed (parseSeg), in seq order: fn(parsed, entry, off) per segment. readGz(seq)
 * -> Buffer. A segment that can no longer be read or parsed is skipped. Stops when fn returns false.
 */
async function eachSegment(t, readGz, unzipMax, fn) {
    for (let i = 0; i < t.segs.length; i++) {
        const e = t.segs[i];
        let p = null;
        try {
            const text = await gunzip(await readGz(e.seq), { maxOutputLength: unzipMax });
            p = parseSeg(text, { maxBytes: unzipMax });
        } catch (err) { p = null; }
        if (!p || !p.ok) continue;
        const go = await fn(p, e, offFor(t.segs, i));
        p = null;
        if (go === false) return;
    }
}

/**
 * The merged CSV of a trip: header utc_ms,time,mono_ms,fresh, then every format-1 column in order, then the trip's
 * later (unknown) columns sorted by name. utc_ms is back-filled (offFor); time is the local time in RECV_TZ; 'fresh'
 * is the car's mask, re-numbered for this header when a segment's own header differs. excel: ';' separators, decimal
 * commas, a UTF-8 BOM, CRLF, and 'fresh' as 0x<hex> (bare, Excel reads 00000000000000e5 as 0E+5 and an all-digit
 * mask as a number: the bits would be lost; int(s, 16) and Excel's HEX2BIN take the 0x form).
 */
async function writeCsv(res, t, readGz, opts) {
    const excel = !!opts.excel;
    const clock = tzClock(opts.tz);
    const SEP = excel ? ';' : ',';
    const EOL = excel ? '\r\n' : '\n';
    const dataCols = F.KEYS.concat(t.extra_cols || []);
    const head = ['utc_ms', 'time', 'mono_ms', 'fresh'].concat(dataCols);
    const numCol = dataCols.map((k) => !F.BY_KEY[k] || F.BY_KEY[k].type !== 'text');
    let buf = (excel ? '﻿' : '') + head.join(SEP) + EOL;
    const fileHead = F.LEAD_COLS.concat(dataCols).join(',');
    let alive = true;
    await eachSegment(t, readGz, opts.unzipMax, async (p, e, off) => {
        const same = p.cols.join(',') === fileHead;
        const map = dataCols.map((k) => p.cols.indexOf(k));           // header column of each merged column, or -1
        const nIn = p.cols.length - F.LEAD_COLS.length;
        for (let ri = 0; ri < p.rows.length; ri++) {
            const r = p.rows[ri];
            const mono = Number(r[1]);
            let utc = r[0] === '' ? (isNum(off) ? Math.round(mono + off) : null) : Number(r[0]);
            const time = utc === null ? '' : clock.stamp(utc, excel ? ',' : '.');
            let fresh = r[2];
            let cells;
            if (same) cells = r.slice(F.LEAD_COLS.length);
            else {
                cells = map.map((j) => (j >= 0 ? r[j] : ''));
                if (fresh !== '') {
                    const bits = F.freshBits(fresh, nIn);
                    fresh = F.freshHex(map.map((j) => (j >= 0 ? bits[j - F.LEAD_COLS.length] : false)), dataCols.length);
                }
            }
            if (excel) {
                cells = cells.map((s, j) => (numCol[j] && s.indexOf('.') >= 0 && F.NUM_RE.test(s) ? s.replace('.', ',') : s));
                if (fresh !== '') fresh = '0x' + fresh;
            }
            buf += (utc === null ? '' : String(utc)) + SEP + time + SEP + r[1] + SEP + fresh + SEP + cells.join(SEP) + EOL;
            if (buf.length >= 65536) {
                if (!(await write(res, buf))) { alive = false; return false; }
                buf = '';
            }
        }
        return true;
    });
    if (alive && buf) alive = await write(res, buf);
    if (alive) res.end();
    return alive;
}

/**
 * The GPX track: the car's position (Positioning lat/lon) when the trip has it, else the GNSS one. A point for each
 * row whose 'fresh' bit says the position really came then (a segment without the mask: when it changed); a new
 * <trkseg> after a missing segment.
 */
async function writeGpx(res, t, readGz, opts) {
    const pos = t.gps_pos > 0;
    const kLat = pos ? 'lat' : 'gnss_lat', kLon = pos ? 'lon' : 'gnss_lon';
    const name = String(t.car) + ' ' + String(t.trip);
    let buf = '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<gpx version="1.1" creator="Cat Clusters receiver" xmlns="http://www.topografix.com/GPX/1/1">\n' +
        '<trk><name>' + name + '</name>\n<trkseg>\n';
    let prevSeq = null, lastLat = null, lastLon = null, alive = true;
    await eachSegment(t, readGz, opts.unzipMax, async (p, e, off) => {
        const iLat = p.cols.indexOf(kLat), iLon = p.cols.indexOf(kLon), iAlt = pos ? p.cols.indexOf('alt_m') : -1;
        if (iLat < 0 || iLon < 0) { prevSeq = e.seq; return true; }
        if (prevSeq !== null && e.seq !== prevSeq + 1) buf += '</trkseg>\n<trkseg>\n';
        prevSeq = e.seq;
        const bLat = iLat - F.LEAD_COLS.length, bLon = iLon - F.LEAD_COLS.length;
        for (let ri = 0; ri < p.rows.length; ri++) {
            const r = p.rows[ri];
            const lat = F.cellNumber(r[iLat]), lon = F.cellNumber(r[iLon]);
            if (!validLatLon(lat, lon)) continue;
            const fresh = r[2];
            const take = fresh === '' ? (lat !== lastLat || lon !== lastLon) : (F.freshHas(fresh, bLat) || F.freshHas(fresh, bLon));
            if (!take) continue;
            lastLat = lat; lastLon = lon;
            const mono = Number(r[1]);
            const utc = r[0] === '' ? (isNum(off) ? Math.round(mono + off) : null) : Number(r[0]);
            const alt = iAlt >= 0 ? F.cellNumber(r[iAlt]) : null;
            buf += '<trkpt lat="' + r[iLat] + '" lon="' + r[iLon] + '">' + (alt !== null ? '<ele>' + r[iAlt] + '</ele>' : '') +
                (utc !== null ? '<time>' + new Date(utc).toISOString() + '</time>' : '') + '</trkpt>\n';
            if (buf.length >= 65536) {
                if (!(await write(res, buf))) { alive = false; return false; }
                buf = '';
            }
        }
        return true;
    });
    if (!alive) return false;
    buf += '</trkseg>\n</trk>\n</gpx>\n';
    alive = await write(res, buf);
    if (alive) res.end();
    return alive;
}

module.exports = {
    segSummary, emptyTrip, tripMerge, tripVariant, tripRebuild, offFor, missing, tripView, tzClock, haversine,
    validLatLon, writeCsv, writeGpx, eachSegment, parseSeg, GG_N, GG_RANGE, write
};
