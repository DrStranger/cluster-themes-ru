'use strict';
/**
 * cams_store.js - the car's camera base in memory (Cat Clusters 0.33.0): a pack v1 of the owner's server (shared/
 * cams_pack.js, server/CAMS.md) or the built-in one, as typed columns of their final width, 24 bytes a row, sorted by
 * latitude (two binary searches find the rows of a band), and the streaming scanner that reads a gzipped pack into them.
 *
 *   CamStore.fromGzip(src, opts, cb)   src: a Buffer (a body just downloaded) or a file's path (data/cams/pack.json.gz);
 *                                      cb(err, store) once, never throws. err: 'too_big' | 'not_gzip' | 'io' | 'rows' |
 *                                      a decode code of cams_pack.js ('not_object', 'version', 'header', 'length:<col>',
 *                                      'range:<col>', 'sec'). opts: { maxRaw = 16 MiB, maxRows = 250000, sliceRows =
 *                                      8192, later = setImmediate, onTurn(), sha256 (a file's: store.stats.sha256), fs,
 *                                      zlib }
 *   CamStore.fromObject(obj, opts)     -> { err, store }: a pack already parsed (the built-in base: kit/pack.js),
 *                                      cams_pack.decode() first, then the same columns
 *   store.n, store.meta                { v, set, serial, built, attr, lic: [[src, licence, attribution]], cc: { RS: { mode,
 *                                      mobile } }, ccs: [...] } (as cams_pack.decode gives it)
 *   store.lat, store.lon               Int32Array, 1e-5 degrees, absolute, sorted by lat then lon
 *   store.k, store.len                 Uint32Array;  store.brg Int16Array (-1 unknown);  store.lim Uint16Array
 *   store.t, store.bi, store.c, store.q Uint8Array
 *   store.sec                          { n, row: Int32Array (sorted), endLat, endLon: Int32Array, len: Uint32Array,
 *                                      flags: Uint8Array (bit 0 unofficial), corr: Int16Array, ord: Int16Array }
 *   store.corr                         [string]: the corridors' names
 *   store.plazas                       { n, lat, lon: Int32Array, lim: Uint16Array, c: Uint8Array, corr: [string] }: the toll plazas of
 *                                      the unofficial sections with a corridor (rs_toll): their starts and ends merged
 *                                      within 50 m per corridor name (before ':'), the highest limit; at most 400
 *   store.zones                        { n, row: Int32Array (sorted: by latitude too), maxM }: the zone and mobile rows (t 4, 3)
 *                                      and how far from its row the car can be inside one of them (a stretch: its length; a
 *                                      circle or a mobile spot: half of it and 60 m), for the matcher's wider search
 *   store.band(lat1e5, halfE5) -> [from, to)   rows with |lat - lat1e5| <= halfE5;  store.lower(v), store.upper(v)
 *   store.secOf(row) -> i | -1;  store.rowsByCc() -> { RS: n, ... };  store.countries() -> how many have rows
 *   store.hasLic(src) -> bool;  store.stats { raw, gz, ms, turns, longestMs, sha256 }
 * Neither a coordinate nor a key k ever leaves here (no log, nothing in a view).
 *
 * The scanner (fromGzip) takes gunzip's output chunk by chunk (about 16 KiB of text: one turn of the event loop each)
 * and writes the integers of the column keys (lat lon t lim brg bi c q k len) straight into the store's columns: no
 * parts[] of the text, no Buffer.concat of it, no column of another width first (a column before 'n' grows by doubling
 * at its final width). Each value's range is checked before it is written (a narrow column would cut it silently);
 * lat and lon differences are summed into absolute values as they come. A number cut by a chunk's end lives in the
 * scanner's state (no byte copied); any other value (v set serial built attr lic cc ccs n sec corr, unknown keys) is
 * kept as a list of references to the chunks it lies in and given to JSON.parse once at its end (at most 4 MiB:
 * 'header'). The checks that need ccs (c < ccs.length) run at the end in rounds of sliceRows. The rule: whatever this
 * scanner takes, cams_pack.decode(JSON.parse(text)) takes too, with the same columns, header and sections; it may be
 * stricter (a duplicate key, 1.0 or 1e3 in a column, more than 10 digits, a key over 1 KiB), never looser. A scanner
 * error does not stop the gunzip: the rest is inflated and dropped, so 'too_big' and 'not_gzip' come first as they would
 * from a whole gunzip. Over maxRaw of text: 'too_big' and both streams destroyed. Never throws, never loops: every
 * turn moves on by its chunk. ES2017, Node 8 core modules only.
 */
const fsMod = require('fs');
const zlibMod = require('zlib');
const crypto = require('crypto');
let P = null;
try { P = require('./cams_pack'); } catch (e) { P = null; }

const COLS = ['lat', 'lon', 't', 'lim', 'brg', 'bi', 'c', 'q', 'k', 'len'];
const WIDTH = { lat: Int32Array, lon: Int32Array, t: Uint8Array, lim: Uint16Array, brg: Int16Array, bi: Uint8Array, c: Uint8Array, q: Uint8Array, k: Uint32Array, len: Uint32Array };
// the values' ranges (decode's; c up to its column's width here, under ccs.length at the end; lon's error is 'range:lat' as decode has it)
const LO = { lat: -9000000, lon: -18000000, t: 0, lim: 0, brg: -1, bi: 0, c: 0, q: 0, k: 0, len: 0 };
const HI = { lat: 9000000, lon: 18000000, t: 4, lim: 400, brg: 359, bi: 1, c: 255, q: 3, k: 0x7fffffff, len: 1000000 };
const CODE = { lat: 'range:lat', lon: 'range:lat', t: 'range:t', lim: 'range:lim', brg: 'range:brg', bi: 'range:bi', c: 'range:c', q: 'range:q', k: 'range:k', len: 'range:len' };
const MODES = ['warn', 'zone', 'off'];
const DECODE_MAX_ROWS = 400000;     // cams_pack.js MAX_ROWS: a header over it is 'header'
const MAX_RAW = 16777216;
const MAX_ROWS = 250000;
const SLICE_ROWS = 8192;
const HEADER_MAX = 4194304;         // one header value, at most
const KEY_MAX = 1024;
const GROW0 = 1024;
const PLAZA_MERGE_M = 50;
const PLAZA_MAX = 400;
const ZONE_SIDE_M = 60;             // a mobile spot's road: up to this far aside
const M_E5 = 1.11195;               // metres per 1e-5 degree of latitude

// the scanner's states
const S_START = 0, S_KEY0 = 1, S_KEY = 2, S_COLON = 3, S_VAL0 = 4, S_ARR0 = 5, S_NUM = 6, S_ARR_AFTER = 7, S_ARR_NEXT = 8,
    S_HVAL = 9, S_AFTER = 10, S_KEY_NEXT = 11, S_END = 12, S_FAIL = 13;

const isWs = (c) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;
const isInt = (v) => typeof v === 'number' && isFinite(v) && Math.floor(v) === v;
const hrMs = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };

/**
 * The streaming scanner: feed(chunk) as gunzip gives them, then end() -> null | an error code; the result in
 * this.cols / this.hdr. Holds no chunk after feed() returns but the parts of the one header value it is in.
 */
class Scanner {
    constructor(maxRows) {
        this.maxRows = maxRows;
        this.state = S_START;
        this.err = null;
        this.keyParts = null; this.keySize = 0; this.keyEsc = false;
        this.key = null;
        this.seen = Object.create(null);
        this.hdr = Object.create(null);
        this.cols = Object.create(null);    // name -> { arr, len, bad }
        this.n = -1;                         // 'n' when read and good (0..maxRows), else -1
        // the column being read
        this.cn = null; this.arr = null; this.len = 0; this.cap = -1; this.lo = 0; this.hi = 0; this.code = null; this.isLat = false; this.isLon = false;
        this.acc = 0;                        // lat / lon: the running absolute value
        this.neg = false; this.nd = 0; this.v = 0; this.zero = false;
        // the header value being read
        this.hParts = null; this.hSize = 0; this.hDepth = 0; this.hStr = false; this.hEsc = false; this.hScalar = false;
    }

    fail(code) { if (this.state !== S_FAIL) { this.err = code; this.state = S_FAIL; } }

    feed(buf) {
        const n0 = buf.length;
        let i = 0;
        while (i < n0) {
            const st = this.state;
            if (st === S_FAIL) return;
            if (st === S_NUM || st === S_ARR0 || st === S_ARR_AFTER || st === S_ARR_NEXT) { i = this._column(buf, i, n0); continue; }
            if (st === S_HVAL) { i = this._header(buf, i, n0); continue; }
            if (st === S_KEY) { i = this._keyBytes(buf, i, n0); continue; }
            const c = buf[i];
            if (isWs(c)) { i++; continue; }
            switch (st) {
                case S_START:
                    if (c !== 0x7b) { this.fail('not_object'); return; }
                    this.state = S_KEY0; i++; break;
                case S_KEY0: case S_KEY_NEXT:
                    if (c === 0x7d && st === S_KEY0) { this.state = S_END; i++; break; }
                    if (c !== 0x22) { this.fail('not_object'); return; }
                    this.keyParts = []; this.keySize = 0; this.keyEsc = false; this.keyStart = i; this.state = S_KEY; i++;
                    break;
                case S_COLON:
                    if (c !== 0x3a) { this.fail('not_object'); return; }
                    this.state = S_VAL0; i++; break;
                case S_VAL0:
                    if (WIDTH[this.key] && c === 0x5b) { if (!this._colBegin()) return; this.state = S_ARR0; i++; break; }
                    this.hParts = []; this.hSize = 0; this.hStart = i; this.hDepth = 0; this.hStr = false; this.hEsc = false;
                    if (c === 0x22) { this.hStr = true; this.hScalar = false; i++; } else if (c === 0x7b || c === 0x5b) { this.hDepth = 1; this.hScalar = false; i++; } else this.hScalar = true;
                    this.state = S_HVAL;
                    break;
                case S_AFTER:
                    if (c === 0x2c) { this.state = S_KEY_NEXT; i++; break; }
                    if (c === 0x7d) { this.state = S_END; i++; break; }
                    this.fail('not_object'); return;
                case S_END:
                    this.fail('not_object'); return;
                default:
                    this.fail('not_object'); return;
            }
        }
        // a chunk ends inside a key or a header value: the part of it in this chunk is kept by reference
        if (this.state === S_KEY) {
            this.keyParts.push(buf.slice(this.keyStart, n0));
            this.keySize += n0 - this.keyStart;
            this.keyStart = 0;
            if (this.keySize > KEY_MAX) this.fail('header');
        } else if (this.state === S_HVAL) {
            this.hParts.push(buf.slice(this.hStart, n0));
            this.hSize += n0 - this.hStart;
            this.hStart = 0;
            if (this.hSize > HEADER_MAX) { this.hParts = null; this.fail('header'); }
        }
    }

    /** A key's bytes up to its closing quote; then JSON.parse of the key. -> the next index. */
    _keyBytes(buf, i, n0) {
        let esc = this.keyEsc;
        for (; i < n0; i++) {
            const c = buf[i];
            if (esc) { esc = false; continue; }
            if (c === 0x5c) { esc = true; continue; }
            if (c === 0x22) {
                this.keyParts.push(buf.slice(this.keyStart, i + 1));
                this.keySize += i + 1 - this.keyStart;
                let k;
                try { k = JSON.parse(Buffer.concat(this.keyParts, this.keySize).toString('utf8')); } catch (e) { this.fail('not_object'); return n0; }
                this.keyParts = null;
                if (Object.prototype.hasOwnProperty.call(this.seen, k)) { this.fail('header'); return n0; }
                this.seen[k] = true;
                this.key = k;
                this.state = S_COLON;
                return i + 1;
            }
        }
        this.keyEsc = esc;
        return n0;
    }

    /** A column key's '[': its array of the final width (n known) or a growing one. -> false on a failure. */
    _colBegin() {
        const name = this.key;
        const W = WIDTH[name];
        this.cn = name; this.len = 0; this.code = CODE[name]; this.lo = LO[name]; this.hi = HI[name];
        this.isLat = name === 'lat'; this.isLon = name === 'lon'; this.acc = 0;
        if (this.n >= 0) { this.arr = new W(this.n); this.cap = this.n; } else { this.arr = new W(GROW0); this.cap = -1; }
        return true;
    }

    /** The integers of a column, straight into its array (see the top). -> the next index. */
    _column(buf, i, n0) {
        let st = this.state;
        while (i < n0) {
            const c = buf[i];
            if (st === S_NUM) {
                if (c >= 0x30 && c <= 0x39) {
                    if (this.zero || this.nd >= 10) { this.fail(this.code); return n0; }
                    if (this.nd === 0 && c === 0x30) this.zero = true;
                    this.v = this.v * 10 + (c - 0x30);
                    this.nd++;
                    i++;
                    continue;
                }
                if (this.nd === 0) { this.fail(this.code); return n0; }
                if (!this._put(this.neg ? -this.v : this.v)) return n0;
                st = S_ARR_AFTER;
                continue;               // the same byte again, as the separator
            }
            if (isWs(c)) { i++; continue; }
            if (st === S_ARR_AFTER) {
                if (c === 0x2c) { st = S_ARR_NEXT; i++; continue; }
                if (c === 0x5d) { i++; if (!this._colEnd()) return n0; this.state = S_AFTER; return i; }
                this.fail(this.code); return n0;
            }
            // S_ARR0 or S_ARR_NEXT: a number starts (or the empty array ends)
            if (c === 0x5d && st === S_ARR0) { i++; if (!this._colEnd()) return n0; this.state = S_AFTER; return i; }
            if (c === 0x2d) { this.neg = true; this.nd = 0; this.v = 0; this.zero = false; st = S_NUM; i++; continue; }
            if (c >= 0x30 && c <= 0x39) { this.neg = false; this.nd = 0; this.v = 0; this.zero = false; st = S_NUM; continue; }
            this.fail(this.code); return n0;
        }
        this.state = st;
        return n0;
    }

    /** One value of the column being read: its range, then its place. -> false on a failure. */
    _put(v) {
        let x = v;
        const idx = this.len;
        if (this.isLat) {
            if (idx > 0) { if (x < 0) { this.fail('range:lat'); return false; } x = this.acc + x; }
            this.acc = x;
        } else if (this.isLon) {
            if (idx > 0) x = this.acc + x;
            this.acc = x;
        }
        if (x < this.lo || x > this.hi) { this.fail(this.code); return false; }
        if (this.cap >= 0) {
            if (idx >= this.cap) { this.fail('length:' + this.cn); return false; }
        } else if (idx >= this.arr.length) {
            if (idx >= this.maxRows) { this.fail('rows'); return false; }
            const W = WIDTH[this.cn];
            const a = new W(Math.min(this.arr.length * 2, this.maxRows));
            a.set(this.arr);
            this.arr = a;
        }
        this.arr[idx] = x;
        this.len = idx + 1;
        return true;
    }

    /** A column's ']'. -> false on a failure. */
    _colEnd() {
        if (this.cap >= 0 && this.len !== this.cap) { this.fail('length:' + this.cn); return false; }
        this.cols[this.cn] = { arr: this.arr, len: this.len, grown: this.cap < 0 };
        this.arr = null;
        return true;
    }

    /** A header value: its bytes up to its end (depth, strings), then JSON.parse once. -> the next index. */
    _header(buf, i, n0) {
        let depth = this.hDepth, str = this.hStr, esc = this.hEsc;
        const scalar = this.hScalar;
        for (; i < n0; i++) {
            const c = buf[i];
            if (str) {
                if (esc) esc = false;
                else if (c === 0x5c) esc = true;
                else if (c === 0x22) { str = false; if (depth === 0) { i++; return this._headerEnd(buf, i); } }
                continue;
            }
            if (scalar) {
                if (isWs(c) || c === 0x2c || c === 0x7d || c === 0x5d) return this._headerEnd(buf, i);
                if (c === 0x22 || c === 0x7b || c === 0x5b) { this.fail('not_object'); return n0; }
                continue;
            }
            if (c === 0x22) { str = true; continue; }
            if (c === 0x7b || c === 0x5b) { depth++; continue; }
            if (c === 0x7d || c === 0x5d) { depth--; if (depth === 0) { i++; return this._headerEnd(buf, i); } }
        }
        this.hDepth = depth; this.hStr = str; this.hEsc = esc;
        return n0;
    }

    _headerEnd(buf, end) {
        this.hParts.push(buf.slice(this.hStart, end));
        this.hSize += end - this.hStart;
        if (this.hSize > HEADER_MAX) { this.fail('header'); return buf.length; }
        let v;
        try {
            const whole = this.hParts.length === 1 ? this.hParts[0] : Buffer.concat(this.hParts, this.hSize);
            v = JSON.parse(whole.toString('utf8'));
        } catch (e) { this.fail('not_object'); return buf.length; }
        this.hParts = null;
        const k = this.key;
        if (WIDTH[k]) this.cols[k] = { bad: true };                  // a column key with no array: decode says length:<col>
        else this.hdr[k] = v;
        if (k === 'n' && isInt(v) && v >= 0 && v <= DECODE_MAX_ROWS) {
            if (v > this.maxRows) { this.fail('rows'); return buf.length; }
            this.n = v;
        }
        this.state = S_AFTER;
        return end;
    }

    /** The stream's end: the object closed (else 'not_object'). */
    end() {
        if (this.state === S_FAIL) return this.err;
        if (this.state !== S_END) { this.fail('not_object'); return this.err; }
        return null;
    }
}

/** The header's checks, as decode() makes them. -> null | 'version' | 'header' | 'rows'. */
function headerProblem(h, maxRows) {
    if (h.v !== 1) return 'version';
    const n = h.n;
    if (!isInt(n) || n < 0 || n > DECODE_MAX_ROWS || typeof h.set !== 'string' || !isInt(h.serial) || !Array.isArray(h.ccs) || !h.cc || typeof h.cc !== 'object') return 'header';
    for (const c of h.ccs) if (typeof c !== 'string' || !/^[A-Z]{2}$/.test(c)) return 'header';
    for (const c of Object.keys(h.cc)) {
        const m = h.cc[c];
        if (!/^[A-Z]{2}$/.test(c) || !Array.isArray(m) || MODES.indexOf(m[0]) < 0 || !isInt(m[1])) return 'header';
    }
    if (n > maxRows) return 'rows';
    return null;
}

function metaOf(h) {
    const cc = {};
    Object.keys(h.cc).forEach((c) => { cc[c] = { mode: h.cc[c][0], mobile: !(h.cc[c][1] & 1) }; });
    return {
        v: h.v, set: h.set, serial: h.serial, built: typeof h.built === 'string' ? h.built : '', attr: typeof h.attr === 'string' ? h.attr : '',
        lic: Array.isArray(h.lic) ? h.lic.filter((l) => Array.isArray(l)).map((l) => l.map(String)) : [], cc, ccs: h.ccs.slice()
    };
}

/** The sections (decode's checks) into typed arrays sorted by row. -> { sec, corr } or { err: 'sec' }. */
function sectionsOf(list, corrIn, n, t) {
    const corr = Array.isArray(corrIn) ? corrIn : [];
    if (!Array.isArray(list)) return { err: 'sec' };
    const seen = Object.create(null);
    const rows = [];
    for (const s of list) {
        if (!Array.isArray(s) || s.length !== 7 || !s.every(isInt)) return { err: 'sec' };
        const row = s[0];
        if (row < 0 || row >= n || t[row] !== 2 || seen[row]) return { err: 'sec' };
        if (s[1] < -9000000 || s[1] > 9000000 || s[2] < -18000000 || s[2] > 18000000 || s[3] < 0) return { err: 'sec' };
        if (s[5] < -1 || s[5] >= corr.length) return { err: 'sec' };
        if (s[3] > 0xffffffff || s[5] > 32767 || s[6] > 32767) return { err: 'sec' };          // stricter: wider than our columns
        seen[row] = true;
        rows.push(s);
    }
    rows.sort((a, b) => a[0] - b[0]);
    const m = rows.length;
    const sec = { n: m, row: new Int32Array(m), endLat: new Int32Array(m), endLon: new Int32Array(m), len: new Uint32Array(m), flags: new Uint8Array(m),
        corr: new Int16Array(m), ord: new Int16Array(m) };
    rows.forEach((s, i) => {
        sec.row[i] = s[0]; sec.endLat[i] = s[1]; sec.endLon[i] = s[2]; sec.len[i] = s[3]; sec.flags[i] = s[4] & 0xff;
        sec.corr[i] = s[5]; sec.ord[i] = s[6] >= 0 ? s[6] : -1;
    });
    return { sec, corr: corr.map(String) };
}

/** Metres between two points in 1e-5 degrees (flat: plazas are merged within 50 m). */
function metresE5(la1, lo1, la2, lo2) {
    const kx = M_E5 * Math.cos((la1 + la2) / 2e5 * Math.PI / 180);
    const dx = (lo2 - lo1) * kx, dy = (la2 - la1) * M_E5;
    return Math.sqrt(dx * dx + dy * dy);
}

/** The zone and mobile rows (see the top): how far the car can be from its row inside one, in metres. */
function zoneExtent(s, i) { return s.t[i] === 4 && s.brg[i] >= 0 ? s.len[i] : s.len[i] / 2 + ZONE_SIDE_M; }
function zonesOf(s) {
    let n = 0, maxM = 0;
    for (let i = 0; i < s.n; i++) if (s.t[i] === 3 || s.t[i] === 4) n++;
    const row = new Int32Array(n);
    let j = 0;
    for (let i = 0; i < s.n && j < n; i++) {
        if (s.t[i] !== 3 && s.t[i] !== 4) continue;
        row[j++] = i;
        const e = zoneExtent(s, i);
        if (e > maxM) maxM = e;
    }
    return { n, row, maxM };
}

/** The toll plazas (see the top). */
function plazasOf(s) {
    const pts = [];
    const sec = s.sec;
    for (let i = 0; i < sec.n; i++) {
        if (!(sec.flags[i] & 1) || sec.corr[i] < 0) continue;
        const row = sec.row[i];
        const name = String(s.corr[sec.corr[i]] || '').split(':')[0];
        const lim = s.lim[row], c = s.c[row];
        [[s.lat[row], s.lon[row]], [sec.endLat[i], sec.endLon[i]]].forEach((p) => {
            const same = pts.find((q) => q.corr === name && metresE5(q.la, q.lo, p[0], p[1]) <= PLAZA_MERGE_M);
            if (same) { if (lim > same.lim) same.lim = lim; return; }
            if (pts.length < PLAZA_MAX) pts.push({ la: p[0], lo: p[1], corr: name, lim, c });
        });
    }
    const out = { n: pts.length, lat: new Int32Array(pts.length), lon: new Int32Array(pts.length), lim: new Uint16Array(pts.length), c: new Uint8Array(pts.length),
        corr: pts.map((p) => p.corr) };
    pts.forEach((p, i) => { out.lat[i] = p.la; out.lon[i] = p.lo; out.lim[i] = p.lim; out.c[i] = p.c; });
    return out;
}

class CamStore {
    constructor() {
        this.n = 0;
        this.meta = null;
        COLS.forEach((c) => { this[c] = new WIDTH[c](0); });
        this.sec = { n: 0, row: new Int32Array(0), endLat: new Int32Array(0), endLon: new Int32Array(0), len: new Uint32Array(0), flags: new Uint8Array(0), corr: new Int16Array(0), ord: new Int16Array(0) };
        this.corr = [];
        this.plazas = { n: 0, lat: new Int32Array(0), lon: new Int32Array(0), lim: new Uint16Array(0), c: new Uint8Array(0), corr: [] };
        this.zones = { n: 0, row: new Int32Array(0), maxM: 0 };
        this.stats = { raw: 0, gz: 0, ms: 0, turns: 0, longestMs: 0, sha256: null };
        this._byCc = null;
    }

    /** The first row with lat >= v. */
    lower(v) {
        let lo = 0, hi = this.n;
        const a = this.lat;
        while (lo < hi) { const m = (lo + hi) >>> 1; if (a[m] < v) lo = m + 1; else hi = m; }
        return lo;
    }

    /** The first row with lat > v. */
    upper(v) {
        let lo = 0, hi = this.n;
        const a = this.lat;
        while (lo < hi) { const m = (lo + hi) >>> 1; if (a[m] <= v) lo = m + 1; else hi = m; }
        return lo;
    }

    /** [from, to): the rows with |lat - lat1e5| <= halfE5. */
    band(lat1e5, halfE5) { return [this.lower(lat1e5 - halfE5), this.upper(lat1e5 + halfE5)]; }

    /** The section of a row (its index in store.sec) or -1. */
    secOf(row) {
        const a = this.sec.row;
        let lo = 0, hi = this.sec.n;
        while (lo < hi) { const m = (lo + hi) >>> 1; if (a[m] < row) lo = m + 1; else hi = m; }
        return lo < this.sec.n && a[lo] === row ? lo : -1;
    }

    /** { RS: rows, ... } (for the page), counted once. */
    rowsByCc() {
        if (!this._byCc) {
            const per = new Uint32Array(256);
            for (let i = 0; i < this.n; i++) per[this.c[i]]++;
            const out = {};
            const ccs = (this.meta && this.meta.ccs) || [];
            for (let j = 0; j < ccs.length && j < 256; j++) if (per[j]) out[ccs[j]] = (out[ccs[j]] || 0) + per[j];
            this._byCc = out;
        }
        return Object.assign({}, this._byCc);
    }

    /** How many countries have rows. */
    countries() { return Object.keys(this.rowsByCc()).length; }

    /** Whether the pack's licences name the source src (it_bz: South Tyrol's posts of the day). */
    hasLic(src) { return !!(this.meta && this.meta.lic.some((l) => l[0] === src)); }

    /** The built-in base, parsed already: decode() first, then the columns. Never throws. -> { err, store }. */
    static fromObject(obj, opts) {
        try {
            const o = opts && typeof opts === 'object' ? opts : {};
            const maxRows = isInt(o.maxRows) && o.maxRows > 0 ? o.maxRows : MAX_ROWS;
            if (!P || typeof P.decode !== 'function') return { err: 'not_object', store: null };
            const t0 = hrMs();
            const d = P.decode(obj);
            if (!d.ok) return { err: d.error, store: null };
            if (d.n > maxRows) return { err: 'rows', store: null };
            const s = new CamStore();
            const n = d.n;
            s.n = n;
            COLS.forEach((c) => { s[c] = new WIDTH[c](n); });
            let la = 0, lo = 0;
            for (let i = 0; i < n; i++) {
                la = i ? la + obj.lat[i] : obj.lat[i];
                lo = i ? lo + obj.lon[i] : obj.lon[i];
                s.lat[i] = la; s.lon[i] = lo;
                if (obj.c[i] > 255) return { err: 'range:c', store: null };
                s.t[i] = obj.t[i]; s.lim[i] = obj.lim[i]; s.brg[i] = obj.brg[i]; s.bi[i] = obj.bi[i]; s.c[i] = obj.c[i]; s.q[i] = obj.q[i]; s.k[i] = obj.k[i]; s.len[i] = obj.len[i];
            }
            const so = sectionsOf(obj.sec, obj.corr, n, s.t);
            if (so.err) return { err: so.err, store: null };
            s.sec = so.sec; s.corr = so.corr;
            s.meta = d.meta;
            s.plazas = plazasOf(s);
            s.zones = zonesOf(s);
            s.stats.ms = Math.round(hrMs() - t0);
            return { err: null, store: s };
        } catch (e) {
            return { err: 'not_object', store: null };
        }
    }

    /** The streaming scanner (see the top). cb(err, store) once; never throws. */
    static fromGzip(src, opts, cb) {
        const o = opts && typeof opts === 'object' ? opts : {};
        const call = typeof cb === 'function' ? cb : () => {};
        const maxRaw = isInt(o.maxRaw) && o.maxRaw > 0 ? o.maxRaw : MAX_RAW;
        const maxRows = isInt(o.maxRows) && o.maxRows > 0 ? o.maxRows : MAX_ROWS;
        const sliceRows = isInt(o.sliceRows) && o.sliceRows > 0 ? o.sliceRows : SLICE_ROWS;
        const later = typeof o.later === 'function' ? o.later : setImmediate;
        const onTurn = typeof o.onTurn === 'function' ? o.onTurn : null;
        const fs = o.fs || fsMod;
        const zlib = o.zlib || zlibMod;
        const stats = { raw: 0, gz: 0, ms: 0, turns: 0, longestMs: 0, sha256: null };
        const t0 = hrMs();
        let done = false, z = null, rs = null, zErr = false, big = false, ended = false;
        const sc = new Scanner(maxRows);
        const hash = o.sha256 && typeof src === 'string' ? crypto.createHash('sha256') : null;
        const turn = (fn) => {
            const a = hrMs();
            try { fn(); } catch (e) { sc.fail('not_object'); }
            const ms = hrMs() - a;
            stats.turns++;
            if (ms > stats.longestMs) stats.longestMs = ms;
            if (onTurn) { try { onTurn(); } catch (e) { /* the caller's */ } }
        };
        const kill = () => {
            try { if (rs) { rs.unpipe && rs.unpipe(); rs.destroy(); } } catch (e) { /* gone */ }
            try { if (z) { if (typeof z.destroy === 'function') z.destroy(); else z.close(); } } catch (e) { /* gone */ }
        };
        const finish = (err, store) => {
            if (done) return;
            done = true;
            stats.ms = Math.round(hrMs() - t0);
            if (store) store.stats = stats;
            try { call(err, err ? null : store); } catch (e) { /* the caller's own throw stays there */ }
        };
        const stop = (code) => { if (done) return; kill(); finish(code, null); };
        const atEnd = () => {
            if (done || ended) return;
            ended = true;
            if (big) return stop('too_big');
            if (zErr) return stop('not_gzip');
            let e;
            try { e = sc.end(); } catch (x) { e = 'not_object'; }
            if (e) return stop(e);
            if (hash) { try { stats.sha256 = hash.digest('hex'); } catch (x) { stats.sha256 = null; } }
            CamStore._finish(sc, { maxRows, sliceRows, later, turn }, (err, store) => finish(err, store));
        };
        try {
            z = zlib.createGunzip();
            z.on('data', (d) => {
                if (done || big) return;
                stats.raw += d.length;
                if (stats.raw > maxRaw) { big = true; stop('too_big'); return; }
                if (sc.state === S_FAIL) return;            // drained: too_big and not_gzip still come first
                turn(() => sc.feed(d));
            });
            z.on('end', () => atEnd());
            z.on('error', () => { zErr = true; if (!done) { kill(); stop('not_gzip'); } });
            if (Buffer.isBuffer(src)) {
                stats.gz = src.length;
                z.end(src);
            } else if (typeof src === 'string') {
                rs = fs.createReadStream(src, { highWaterMark: 65536 });
                rs.on('error', () => stop('io'));
                rs.on('data', (c) => { stats.gz += c.length; if (hash) { try { hash.update(c); } catch (e) { /* digest below */ } } });
                rs.pipe(z);
            } else stop('not_gzip');
        } catch (e) { stop('not_gzip'); }
    }

    /** After the stream: the header, the lengths, c < ccs.length in rounds, the sections, the plazas. */
    static _finish(sc, o, cb) {
        let s = null;
        try {
            const h = sc.hdr;
            const hp = headerProblem(h, o.maxRows);
            if (hp) return cb(hp, null);
            const n = h.n;
            s = new CamStore();
            s.n = n;
            for (const name of COLS) {
                const col = sc.cols[name];
                if (!col || col.bad || col.len !== n) return cb('length:' + name, null);
                s[name] = col.grown ? col.arr.slice(0, n) : col.arr;
                sc.cols[name] = null;
            }
            s.meta = metaOf(h);
        } catch (e) { return cb('not_object', null); }
        const nccs = s.meta.ccs.length;
        let at = 0;
        const round = () => {
            let bad = false;
            o.turn(() => {
                const end = Math.min(s.n, at + o.sliceRows);
                const c = s.c;
                for (let i = at; i < end; i++) if (c[i] >= nccs) { bad = true; break; }
                at = end;
            });
            if (bad) return cb('range:c', null);
            if (at < s.n) { o.later(round); return; }
            let err = null;
            o.turn(() => {
                const so = sectionsOf(sc.hdr.sec, sc.hdr.corr, s.n, s.t);
                if (so.err) { err = so.err; return; }
                s.sec = so.sec; s.corr = so.corr;
                s.plazas = plazasOf(s);
                s.zones = zonesOf(s);
            });
            if (err) return cb(err, null);
            cb(null, s);
        };
        o.later(round);
    }
}

CamStore.COLS = COLS;
CamStore.LIMITS = Object.freeze({ MAX_RAW, MAX_ROWS, SLICE_ROWS, HEADER_MAX, PLAZA_MERGE_M, PLAZA_MAX });
CamStore.Scanner = Scanner;
CamStore.metresE5 = metresE5;
CamStore.zoneExtent = zoneExtent;

module.exports = CamStore;
