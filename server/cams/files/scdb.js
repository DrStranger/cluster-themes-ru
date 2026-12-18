'use strict';
/**
 * files/scdb.js - a file source (server/CAMS.md "File sources"): camera files in the SCDB ASC layout, which the owner
 * downloads under his own licence and copies to data/cams/in/paid/scdb/. The format only: no file system, no country,
 * no record (files.js does those). Nothing here comes from the data itself: the tests use invented rows.
 *
 * The layout, as we read it:
 *  - one plain-text file per kind of camera, named SCDB_<Kind>[_<limit>].asc; any other name is skipped;
 *  - one camera per line: `<lon>, <lat>, "[<id>]"`, LONGITUDE FIRST; some ids end in '-' ("[<id>-]"), a flag whose
 *    meaning is unknown (it is not the direction): kept raw in ref, used for nothing;
 *  - the kind and the limit are in the file's name:
 *      Speed_<n>, Speed_variable      a fixed camera, limit n km/h, or a variable limit (0 + maxspeed_raw)
 *      Redlight, Redlight_<n>         a red-light camera, without or with a speed limit
 *      Section_<n>, Section_variable  the start of an average-speed section, with its limit
 *      Section_End, Section_MID       a section's end(s) and points along it; their id is 1e9 + start * 1000 + k (k from 1)
 *      Tunnel                         a point tied by id to a camera or a section start, not at its place: never a
 *                                     row; that camera's ref gets " T"
 *  - no direction, no country, no street.
 * Read as latin-1 (never throws), a UTF-8 BOM at its start dropped; lines split at CR or LF, outer spaces trimmed,
 * empty ones skipped. A line that does not match is counted (bad), never fatal; a file with more bad lines than good
 * ones is skipped whole (not_asc). A point outside every country's bbox (ctx.inUnion) is dropped before it becomes an
 * object (outside). The same id in two lists (other than Tunnel): the first by file name wins (dup).
 */
const G = require('../geo');

const NAME_RE = /^SCDB_(Speed|Redlight|Section|Tunnel)(?:_(\d{1,3}|variable|End|MID))?\.asc$/;
const LINE_RE = /^(-?\d{1,3}\.\d{1,12}),\s*(-?\d{1,2}\.\d{1,12}),\s*"\[(\d{1,15})(-?)\]"$/;
const SEC_BASE = 1e9;
const CAPS = Object.freeze({ fileMax: 8 * 1048576, totalMax: 32 * 1048576, rowsMax: 400000, filesMax: 200 });

/** A file name -> { kind: 'point' | 'start' | 'end' | 'mid' | 'tunnel', type?, lim, raw } or null (not ours). */
function kindOf(name) {
    const m = NAME_RE.exec(String(name));
    if (!m) return null;
    const x = m[2];
    const lim = x !== undefined && /^\d+$/.test(x) ? Number(x) : 0;
    if (lim > 300) return null;
    const raw = x === 'variable' ? 'variable' : null;
    if (m[1] === 'Tunnel') return x === undefined ? { kind: 'tunnel', lim: 0, raw: null } : null;
    if (m[1] === 'Speed') return x === undefined || x === 'End' || x === 'MID' ? null : { kind: 'point', type: 'fixed', lim, raw };
    if (m[1] === 'Redlight') return x === 'End' || x === 'MID' ? null : { kind: 'point', type: 'red_light', lim, raw };
    if (x === 'End') return { kind: 'end', lim: 0, raw: null };
    if (x === 'MID') return { kind: 'mid', lim: 0, raw: null };
    return x === undefined ? null : { kind: 'start', lim, raw };
}

const accept = (name) => kindOf(name) !== null;

/**
 * Growable typed columns of the points (backing stores off the heap). add() appends; dedupe() drops the later rows of
 * an id seen before (also as a section start) and returns the rows that stay in file order; find(live, id) -> row | -1.
 */
function cols() {
    const C = { n: 0, cap: 0 };
    const KINDS = { lat: Float64Array, lon: Float64Array, id: Float64Array, seq: Uint32Array, red: Uint8Array, lim: Uint16Array, vari: Uint8Array, flag: Uint8Array, tun: Uint8Array };
    const grow = () => {
        const cap = Math.max(4096, C.cap * 2);
        Object.keys(KINDS).forEach((k) => { const a = new KINDS[k](cap); if (C[k]) a.set(C[k]); C[k] = a; });
        C.cap = cap;
    };
    grow();
    C.add = (lat, lon, id, seq, red, lim, vari, flag) => {
        if (C.n === C.cap) grow();
        const i = C.n++;
        C.lat[i] = lat; C.lon[i] = lon; C.id[i] = id; C.seq[i] = seq; C.red[i] = red; C.lim[i] = lim; C.vari[i] = vari; C.flag[i] = flag; C.tun[i] = 0;
    };
    let byId = null;            // the live rows sorted by id
    C.dedupe = (starts, stats) => {
        const ord = new Uint32Array(C.n);
        for (let i = 0; i < C.n; i++) ord[i] = i;
        ord.sort((a, b) => (C.id[a] - C.id[b]) || (a - b));
        const dead = new Uint8Array(C.n);
        for (let j = 0; j < C.n; j++) {
            const i = ord[j];
            if (j > 0 && C.id[ord[j - 1]] === C.id[i]) { dead[i] = 1; stats.dup++; continue; }
            const s = starts.get(C.id[i]);
            if (s) { stats.dup++; if (s.seq < C.seq[i]) dead[i] = 1; else starts.delete(C.id[i]); }
        }
        let n = 0;
        for (let i = 0; i < C.n; i++) if (!dead[i]) n++;
        const live = new Uint32Array(n);
        byId = new Uint32Array(n);
        let a = 0, b = 0;
        for (let i = 0; i < C.n; i++) if (!dead[i]) live[a++] = i;
        for (let j = 0; j < C.n; j++) if (!dead[ord[j]]) byId[b++] = ord[j];
        return live;
    };
    C.find = (live, id) => {
        let lo = 0, hi = byId.length - 1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1, v = C.id[byId[mid]];
            if (v === id) return byId[mid];
            if (v < id) lo = mid + 1; else hi = mid - 1;
        }
        return -1;
    };
    return C;
}

/**
 * Cross-track and beyond-the-ends distance of M from the straight line S -> E (m), the line's bearing brg and length L
 * given: which pair of a start a MID is on.
 */
function offLine(S, brg, L, M) {
    const t = G.track(S.lat, S.lon, brg, M.lat, M.lon);
    return Math.abs(t.cross) + (t.along < 0 ? -t.along : t.along > L ? t.along - L : 0);
}

/**
 * A start's MIDs by its ends (sorted by k): with several ends a MID goes to the pair whose straight line passes nearest,
 * the first on a tie; each list in the MIDs' order. Each MID is measured once against every end (review MC-5 of
 * 18.12.2026: every end filtering every MID against every end took 51 s for one start with 300 ends and 3 000 MIDs).
 */
function midsByEnd(x, endsK) {
    if (endsK.length === 1) return [x.mids];
    const own = endsK.map(() => []);
    const brg = endsK.map((E) => G.bearing(x.lat, x.lon, E.lat, E.lon)), len = endsK.map((E) => G.dist(x.lat, x.lon, E.lat, E.lon));
    x.mids.forEach((M) => {
        let best = -1, bx = Infinity;
        for (let e = 0; e < endsK.length; e++) {
            const d = offLine(x, brg[e], len[e], M);
            if (d < bx) { bx = d; best = e; }
        }
        if (best >= 0) own[best].push(M);
    });
    return own;
}

/**
 * files: [{ name, buf, mtimeMs }] (the accepted files, capped by files.js); ctx: { inUnion(lat, lon), rowsMax }.
 * -> { points: { n, get(i) -> { id, ref, lat, lon, type, maxspeed, maxspeed_raw? } } (columns: one object per call, so
 *      a big set never sits on the heap as objects),
 *      sections: [{ id, start, ref, lat, lon, end_lat, end_lon, line, maxspeed, maxspeed_raw? }],
 *      stats: { files, lines, bad, bad_files, not_asc, range, dup, orphan, outside, tunnel, tunnel_alone, no_end, skipped },
 *      feedDate, err? ('too_big': more lines than the cap) }
 */
function parse(files, ctx) {
    const c = ctx || {};
    const inUnion = typeof c.inUnion === 'function' ? c.inUnion : () => true;
    const rowsMax = c.rowsMax > 0 ? c.rowsMax : CAPS.rowsMax;
    const stats = { files: 0, lines: 0, bad: 0, bad_files: {}, not_asc: [], range: 0, dup: 0, orphan: 0, outside: 0, tunnel: 0, tunnel_alone: 0, no_end: 0, skipped: 0 };
    // the points as typed columns (about 34 B a row, off the heap), the few section starts as objects
    const C = cols();
    const starts = new Map();       // id -> { id, seq, flag, lat, lon, lim, raw, ends, mids, tunnel }
    let seq = 0;
    const ends = [], mids = [], tunnels = [];      // flat: id, lat, lon
    let newest = 0;
    const list = (Array.isArray(files) ? files : []).slice().sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const f of list) {
        const k = kindOf(f.name);
        if (!k || !Buffer.isBuffer(f.buf)) { stats.skipped++; continue; }
        const text = f.buf.toString('latin1').replace(/^\xEF\xBB\xBF/, '');      // a UTF-8 BOM (an editor's save) is no part of line 1
        const rows = [];             // flat: lat, lon, id, flag (a file's rows wait until the file is known to be ours)
        const re = /[^\r\n]+/g;
        let m, n = 0, bad = 0, range = 0;
        while ((m = re.exec(text)) !== null) {
            const line = m[0].trim();
            if (!line) continue;
            n++;
            const x = LINE_RE.exec(line);
            if (!x) { bad++; continue; }
            const lon = Number(x[1]), lat = Number(x[2]);
            if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) || (lat === 0 && lon === 0)) { range++; continue; }
            rows.push(lat, lon, Number(x[3]), x[4] === '-' ? 1 : 0);
        }
        stats.lines += n;
        if (stats.lines > rowsMax) return { points: { n: 0, get: () => null }, sections: [], stats, feedDate: null, err: 'too_big' };
        if (bad) { stats.bad += bad; stats.bad_files[f.name] = bad; }
        if (bad * 2 > n) { stats.not_asc.push(f.name); continue; }
        stats.files++;
        stats.range += range;
        if (f.mtimeMs > newest) newest = f.mtimeMs;
        for (let i = 0; i < rows.length; i += 4) {
            const lat = G.r6(rows[i]), lon = G.r6(rows[i + 1]), id = rows[i + 2], flag = rows[i + 3];
            if (k.kind === 'end' || k.kind === 'mid') { (k.kind === 'end' ? ends : mids).push(id, lat, lon); continue; }
            if (k.kind === 'tunnel') { tunnels.push(id, lat, lon); continue; }
            seq++;
            if (k.kind === 'start') {
                // kept until its ends are linked, also outside the bboxes (then dropped as a whole)
                if (starts.has(id)) { stats.dup++; continue; }
                starts.set(id, { id, seq, flag: flag === 1, lat, lon, lim: k.lim, raw: k.raw, ends: [], mids: [], tunnel: false });
                continue;
            }
            if (!inUnion(lat, lon)) { stats.outside++; continue; }
            C.add(lat, lon, id, seq, k.type === 'red_light' ? 1 : 0, k.lim, k.raw ? 1 : 0, flag);
        }
    }
    // the same id twice (two lists, or a list and a section start): the first by file name stays
    const live = C.dedupe(starts, stats);
    // a section's ends and points: by id
    const link = (arr, key) => {
        for (let i = 0; i < arr.length; i += 3) {
            const id = arr[i];
            const s = id > SEC_BASE ? starts.get(Math.floor((id - SEC_BASE) / 1000)) : null;
            const k = id > SEC_BASE ? (id - SEC_BASE) % 1000 : 0;
            if (!s || k < 1) { stats.orphan++; continue; }
            s[key].push({ k, lat: arr[i + 1], lon: arr[i + 2] });
        }
    };
    link(ends, 'ends');
    link(mids, 'mids');
    // Tunnel rows: a mark on the camera (or section start) of the same id, never a row of their own
    for (let i = 0; i < tunnels.length; i += 3) {
        const id = tunnels[i];
        const r = C.find(live, id);
        if (r >= 0) { C.tun[r] = 1; stats.tunnel++; } else if (starts.has(id)) { starts.get(id).tunnel = true; stats.tunnel++; } else if (!inUnion(tunnels[i + 1], tunnels[i + 2])) stats.outside++; else stats.tunnel_alone++;
    }
    const sections = [], noEnd = [];
    starts.forEach((x) => {
        if (!inUnion(x.lat, x.lon)) { stats.outside++; return; }
        // a start without an end: the camera at the start, a point
        if (!x.ends.length) { stats.no_end++; noEnd.push(x); return; }
        const endsK = x.ends.slice().sort((a, b) => a.k - b.k);
        const mine = midsByEnd(x, endsK);
        endsK.forEach((E, e) => {
            // a section's MIDs ordered along start -> end
            const brg = G.bearing(x.lat, x.lon, E.lat, E.lon);
            const ord = mine[e].map((M) => ({ M, a: G.track(x.lat, x.lon, brg, M.lat, M.lon).along })).sort((a, b) => (a.a - b.a) || (a.M.k - b.M.k)).map((o) => [o.M.lat, o.M.lon]);
            const s = {
                id: x.id + '-' + E.k, start: String(x.id), ref: String(x.id) + (x.flag ? '-' : '') + '/' + E.k + (x.tunnel ? ' T' : ''), lat: x.lat, lon: x.lon,
                end_lat: E.lat, end_lon: E.lon, line: [[x.lat, x.lon]].concat(ord, [[E.lat, E.lon]]), maxspeed: x.lim
            };
            if (!x.lim && x.raw) s.maxspeed_raw = x.raw;
            sections.push(s);
        });
    });
    const nl = live.length;
    const points = {
        n: nl + noEnd.length,
        get(j) {
            if (j >= nl) {
                const x = noEnd[j - nl];
                const q = { id: String(x.id), ref: String(x.id) + (x.flag ? '-' : '') + (x.tunnel ? ' T' : ''), lat: x.lat, lon: x.lon, type: 'fixed', maxspeed: x.lim };
                if (!x.lim && x.raw) q.maxspeed_raw = x.raw;
                return q;
            }
            const i = live[j];
            const p = { id: String(C.id[i]), ref: String(C.id[i]) + (C.flag[i] ? '-' : '') + (C.tun[i] ? ' T' : ''), lat: C.lat[i], lon: C.lon[i], type: C.red[i] ? 'red_light' : 'fixed', maxspeed: C.lim[i] };
            if (!C.lim[i] && C.vari[i]) p.maxspeed_raw = 'variable';
            return p;
        }
    };
    return { points, sections, stats, feedDate: newest > 0 ? new Date(newest).toISOString().slice(0, 10) : null };
}

module.exports = { id: 'scdb', dir: 'scdb', accept, caps: CAPS, parse, kindOf, NAME_RE, LINE_RE };
