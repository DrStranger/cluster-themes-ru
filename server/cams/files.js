'use strict';
/**
 * files.js - the driver of the file sources (server/CAMS.md "File sources"): camera files the owner has the rights to
 * and copies to data/cams/in/paid/<dir>/ himself (scp; the builder sees in/ read-only and never writes there). Generic
 * for every file format: a format is a module files/<id>.js (SCDB ASC: files/scdb.js) with
 *   { id, dir, accept(name), caps: { fileMax, totalMax, rowsMax, filesMax }, parse(files, ctx) -> { points, sections, stats, feedDate } }
 * and one sources.json entry ("kind": "file", its role, radius, attribution, warnDays, maxDays).
 *
 * This module lists a source's folder (a real folder, plain files only, names the format accepts; dot-folders such as
 * in/paid/.scdb-new are never read), reads the files within the caps, has them parsed, gives every point and section its
 * country (country.js; a format that brings a country keeps it when that country's bbox holds the point), turns the
 * suspect sections into a point at their start and returns the records per country within the budget of all file
 * sources (BUDGET), with counts for the page: never a position, never a file name the format does not accept.
 *
 * Sections, for every file source: one record per start-end pair, its length along the line it came with. Suspect ones
 * become one fixed point at the start (several ends of one start: one point), its direction from the line when a point
 * of it lies 300 m or more away, else unknown:
 *   short   under 200 m (geo.MIN_SECTION_M: the merge would drop it, and the camera with it);
 *   long    over 50 km (the car ends a section by the straight distance to its end);
 *   bent    the line 1.5 times its straight distance or more, or its first 300 m more than 45 degrees off the straight way;
 *   border  the end in another country than the start.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const FS = require('./fsafe');
const G = require('./geo');
const S = require('./settings');
const CO = require('./country');

const FORMATS = { scdb: require('./files/scdb') };
const LONG_M = 50000;
const BENT = 1.5;
const TURN_DEG = 45;
const TURN_AT_M = 300;
const CONF = 0.7;
const TYPES = ['fixed', 'red_light', 'mobile_zone', 'zone'];
const ID_RE = /^[A-Za-z0-9._-]{1,48}$/;
const NAMES_MAX = 5;
// what the builder may hold of all file sources together (their rows after the country rule; merge, bases and packs
// hold exactly these): in all and in one country. The line caps of a format bound the parse only. The container is
// sized for it (compose.yaml: 640 MiB, --max-old-space-size=384). Measured on 18.12.2026 on synthetic sets with a
// synthetic full OpenStreetMap, node:22 with the same limits: at the budget (spread over ten countries, 60 000 in two,
// the B8 grid) a pass peaks at about 300-385 MiB, under 60 % of the limit; one row more, twice the budget or twice
// a country's cap: refused (too_big) at about 100-145 MiB. The budget bounds rows, not the europe pack's bytes (the
// car's cap: 2 MiB, shared/cams.js PACK_MAX): at the budget points alone made it about 1.4 MB (three countries) to
// 1.9 MB (thirty, beside a synthetic full OpenStreetMap); a section takes two to three times a point's bytes, so a set
// with more sections goes over (a third of 150 000: 2.2 MB). Then publish keeps the old europe pack, without the new
// cameras, and /cams says so (status pack_over; §15 B14). The first budget (80 000, 25 000 a country) had 256 MiB and
// a 160 MB heap: about 207 MiB.
const BUDGET = Object.freeze({ keptMax: 150000, ccMax: 60000 });
const DENIED = new Set(['EACCES', 'EPERM']);

/** The file sources of sources.json that have a format here. */
const ids = () => S.SOURCES.filter((s) => s.kind === 'file' && FORMATS[s.id]).map((s) => s.id);

/** May the builder read this plain file (its rights; README step 3 gives them)? */
async function readable(file) {
    try { await fs.promises.access(file, fs.constants.R_OK); return true; } catch (e) { return false; }
}

/**
 * A source's folder: in/paid/<dir>/ (both a real folder, not a link). -> { files: [{ name, size, mtimeMs }], skipped (n),
 * unread (n), bytes, newest (ms), sig (names, sizes, mtimes), err: null | 'unsafe_dir' | 'unreadable' }. A folder that is
 * missing: no files (sig 'none'); one the builder may not enter or list, or a file of the format it may not read:
 * 'unreadable' (the caller keeps its last listing: an unreadable set is never an empty one).
 */
async function listing(inDir, id) {
    const mod = FORMATS[id];
    const paid = path.join(inDir, 'paid');
    const dir = path.join(paid, mod.dir);
    const out = { files: [], skipped: 0, unread: 0, bytes: 0, newest: 0, sig: 'none', err: null, dir };
    for (const d of [paid, dir]) {
        try { await FS.checkDir(d); } catch (e) { if (e.code === 'unsafe_dir') out.err = 'unsafe_dir'; else if (DENIED.has(e.code)) out.err = 'unreadable'; return out; }
    }
    let names;
    try { names = (await fs.promises.readdir(dir, { withFileTypes: true })).filter((d) => d.isFile()).map((d) => d.name); } catch (e) { if (DENIED.has(e.code)) out.err = 'unreadable'; return out; }
    for (const name of names.sort()) {
        const st = mod.accept(name) ? await FS.stamp(path.join(dir, name)) : null;
        if (!st) { out.skipped++; continue; }
        if (!await readable(path.join(dir, name))) { out.unread++; out.err = 'unreadable'; continue; }
        out.files.push({ name, size: st.size, mtimeMs: st.mtimeMs });
        out.bytes += st.size;
        if (st.mtimeMs > out.newest) out.newest = st.mtimeMs;
    }
    if (out.files.length) out.sig = crypto.createHash('sha256').update(out.files.map((f) => f.name + ':' + f.size + ':' + Math.round(f.mtimeMs)).join('|')).digest('hex').slice(0, 16);
    return out;
}

/** Labels for the country rule: the records of every source in out/src but the file sources and rs_toll (its plazas). */
async function labels(srcDir) {
    const L = CO.labels();
    for (const s of S.SOURCES) {
        if (s.kind === 'file' || s.id === 'rs_toll') continue;
        for (const c of S.COUNTRIES) {
            const x = await FS.readGzJson(path.join(srcDir, s.id, c.cc + '.json.gz'));
            if (x && Array.isArray(x.records)) x.records.forEach((r) => { if (r && r.country === c.cc) L.add(r.lat, r.lon, c.cc); });
        }
    }
    return L.done();
}

/** The direction at a line's start: towards its first inner point 300 m or more away, else null. */
function dirAt(line) {
    for (let i = 1; i < line.length - 1; i++) {
        if (G.dist(line[0][0], line[0][1], line[i][0], line[i][1]) >= TURN_AT_M) return G.norm(G.bearing(line[0][0], line[0][1], line[i][0], line[i][1]));
    }
    return null;
}

/** Why a section is not packed as one: 'short' | 'long' | 'bent' | null (border: by the caller). */
function suspect(line, len, straight) {
    if (len < G.MIN_SECTION_M) return 'short';
    if (len > LONG_M) return 'long';
    if (line.length > 2) {
        if (straight > 0 && len / straight > BENT) return 'bent';
        let first = null;
        for (let i = 1; i < line.length; i++) {
            if (G.dist(line[0][0], line[0][1], line[i][0], line[i][1]) >= TURN_AT_M) { first = line[i]; break; }
        }
        const last = line[line.length - 1];
        if (first && G.angDiff(G.bearing(line[0][0], line[0][1], first[0], first[1]), G.bearing(line[0][0], line[0][1], last[0], last[1])) > TURN_DEG) return 'bent';
    }
    return null;
}

const okPt = (lat, lon) => typeof lat === 'number' && typeof lon === 'number' && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;

/** The rows the other file sources in use hold (their caches, by the jobs' counts): { n, byCc } for run()'s budget. */
function othersOf(id, jobs, used) {
    const out = { n: 0, byCc: {} };
    Object.keys(jobs || {}).forEach((k) => {
        const j = jobs[k];
        if (!j || j.source === id || !S.isFile(j.source) || !used(j.source) || !(j.count > 0)) return;
        out.n += j.count;
        out.byCc[j.cc] = (out.byCc[j.cc] || 0) + j.count;
    });
    return out;
}

/**
 * One run of a file source over its listing: read (caps), parse, country, sections. Nothing is written here, and the
 * records are built one country at a time when asked (records(cc)): a big set never sits on the heap as objects.
 * opts: { L (labels), now, others ({ n, byCc }: othersOf), budget (BUDGET) }.
 * -> { err: null | 'too_big' | 'unreadable' | 'not_asc', ccs: [CC with rows], records(cc) -> [records sorted by id], stats,
 * feedDate, changed: the files read with another size than the listing gave }.
 * On an error nothing is to be taken: a file it may not read, no file of the set like the format, more than the caps
 * (the lines, or the rows kept with the other file sources' over BUDGET: stats.over).
 */
async function run(id, list, opts) {
    const mod = FORMATS[id];
    const caps = mod.caps;
    const L = opts.L;
    const out = { err: null, ccs: [], records: () => [], stats: null, feedDate: null, changed: 0 };
    if (list.files.length > caps.filesMax || list.bytes > caps.totalMax) { out.err = 'too_big'; return out; }
    const files = [], tooBig = [];
    let unread = 0;
    for (const f of list.files) {
        if (f.size > caps.fileMax) { tooBig.push(f.name); continue; }
        const buf = await FS.readBuf(path.join(list.dir, f.name), caps.fileMax);
        if (buf) files.push({ name: f.name, buf, mtimeMs: f.mtimeMs }); else unread++;
        // a file of another size than its listing's: copied over while this set was read (changed: the caller decides)
        if (buf && buf.length !== f.size) out.changed++;
    }
    // a file that could not be read: never a set without it (each of its countries would come with fewer rows)
    if (unread) { out.err = 'unreadable'; return out; }
    const p = mod.parse(files, { now: opts.now, inUnion: CO.inUnion, rowsMax: caps.rowsMax });
    files.length = 0;
    const st = Object.assign({}, p.stats || {}, { too_big: tooBig.slice(0, NAMES_MAX), unread, suspect: { short: 0, long: 0, bent: 0, border: 0 }, by: {}, rows: 0, bad_type: 0 });
    st.not_asc = (Array.isArray(st.not_asc) ? st.not_asc : []).filter((n) => mod.accept(n)).slice(0, NAMES_MAX);
    const bf = st.bad_files || {};
    st.bad_files = {};
    Object.keys(bf).sort().filter((n) => mod.accept(n)).slice(0, NAMES_MAX).forEach((n) => { st.bad_files[n] = bf[n]; });
    out.stats = st;
    if (p.err) { out.err = p.err; return out; }
    // not one file of the set parsed (each not like the format, or over the per-file cap): nothing to take
    if (list.files.length && !(st.files > 0)) { out.err = tooBig.length ? 'too_big' : 'not_asc'; return out; }
    const fetched = p.feedDate || new Date(opts.now).toISOString().slice(0, 10);
    out.feedDate = p.feedDate || null;
    const CCS = S.COUNTRIES.map((c) => c.cc);
    const ccIdx = {};
    CCS.forEach((c, i) => { ccIdx[c] = i; });
    const countryOf = (x) => {
        if (x.country && S.BY_CC[x.country] && S.candidates(x.lat, x.lon).indexOf(x.country) >= 0) return { cc: x.country, how: 'given' };
        return CO.assign(L, x.lat, x.lon);
    };
    const point = (x, cc) => {
        const r = {
            id: id + ':' + x.id, source: id, ref: String(x.ref === undefined ? x.id : x.ref).slice(0, 64), lat: G.r6(x.lat), lon: G.r6(x.lon), type: x.type,
            maxspeed: Number.isInteger(x.maxspeed) && x.maxspeed > 0 && x.maxspeed <= 300 ? x.maxspeed : 0,
            bearing: typeof x.bearing === 'number' && isFinite(x.bearing) ? G.norm(x.bearing) : null, bidir: !!x.bidir, road: null, country: cc, edited: null, fetched, conf: CONF
        };
        if (!r.maxspeed && typeof x.maxspeed_raw === 'string') r.maxspeed_raw = x.maxspeed_raw.slice(0, 20);
        if (r.type === 'zone' || r.type === 'mobile_zone') r.zone_len_m = 1000;
        return r;
    };
    // points: a format gives an array or columns ({ n, get(i) }); each keeps only its country's index here
    const pts = Array.isArray(p.points) ? { n: p.points.length, get: (i) => p.points[i] } : p.points && p.points.n >= 0 && typeof p.points.get === 'function' ? p.points : { n: 0, get: () => null };
    const where = new Uint8Array(pts.n).fill(255);
    const perCc = {};
    for (let i = 0; i < pts.n; i++) {
        const x = pts.get(i);
        if (!x || !ID_RE.test(String(x.id)) || TYPES.indexOf(x.type) < 0 || !okPt(x.lat, x.lon)) { st.bad_type++; continue; }
        const a = countryOf(x);
        if (!a.cc) { st[a.how] = (st[a.how] || 0) + 1; continue; }
        st.by[a.how] = (st.by[a.how] || 0) + 1;
        where[i] = ccIdx[a.cc];
        perCc[a.cc] = (perCc[a.cc] || 0) + 1;
    }
    // sections (few): records now; the suspect ones become one point at their start
    const secBy = {};
    const asPoint = new Map();
    const addSec = (r) => { (secBy[r.country] || (secBy[r.country] = [])).push(r); perCc[r.country] = (perCc[r.country] || 0) + 1; };
    for (const x of Array.isArray(p.sections) ? p.sections : []) {
        if (!x || !ID_RE.test(String(x.id)) || !okPt(x.lat, x.lon) || !okPt(x.end_lat, x.end_lon)) { st.bad_type++; continue; }
        const a = countryOf(x);
        if (!a.cc) { st[a.how] = (st[a.how] || 0) + 1; continue; }
        st.by[a.how] = (st.by[a.how] || 0) + 1;
        const line = Array.isArray(x.line) && x.line.length >= 2 && x.line.every((q) => Array.isArray(q) && okPt(q[0], q[1])) ? x.line : [[x.lat, x.lon], [x.end_lat, x.end_lon]];
        const len = G.lineLen(line), straight = G.dist(x.lat, x.lon, x.end_lat, x.end_lon);
        let why = suspect(line, len, straight);
        if (!why && CO.assign(L, x.end_lat, x.end_lon).cc !== a.cc) why = 'border';
        if (why) {
            st.suspect[why]++;
            const key = ID_RE.test(String(x.start)) ? String(x.start) : String(x.id);
            if (!asPoint.has(key)) asPoint.set(key, point({ id: key, ref: x.ref, lat: x.lat, lon: x.lon, type: 'fixed', maxspeed: x.maxspeed, maxspeed_raw: x.maxspeed_raw, bearing: dirAt(line) }, a.cc));
            continue;
        }
        const r = point({ id: x.id, ref: x.ref, lat: x.lat, lon: x.lon, type: 'fixed', maxspeed: x.maxspeed, maxspeed_raw: x.maxspeed_raw }, a.cc);
        r.type = 'average_section';
        r.bearing = G.norm(G.bearing(x.lat, x.lon, x.end_lat, x.end_lon));
        r.bidir = false;
        r.section = { end_lat: G.r6(x.end_lat), end_lon: G.r6(x.end_lon), len_m: Math.round(len), line: G.thin(line, 32), unofficial: false, corridor: null, ord: null };
        addSec(r);
    }
    asPoint.forEach(addSec);
    // the budget, before a record is built: with what the other file sources in use hold, in all and per country
    const B = opts.budget || BUDGET;
    const oth = opts.others || { n: 0, byCc: {} };
    const kept = Object.keys(perCc).reduce((a, cc) => a + perCc[cc], 0);
    const overCc = Object.keys(perCc).sort().find((cc) => perCc[cc] + (oth.byCc[cc] || 0) > B.ccMax) || null;
    if (kept + oth.n > B.keptMax || overCc) {
        st.over = { rows: kept + oth.n, max: B.keptMax, cc: overCc, cc_rows: overCc ? perCc[overCc] + (oth.byCc[overCc] || 0) : 0, cc_max: B.ccMax };
        out.err = 'too_big';
        return out;
    }
    out.ccs = Object.keys(perCc).sort();
    st.rows = out.ccs.reduce((a, cc) => a + perCc[cc], 0);
    out.records = (cc) => {
        const ci = ccIdx[cc];
        const list2 = (secBy[cc] || []).slice();
        if (ci !== undefined) for (let i = 0; i < pts.n; i++) if (where[i] === ci) list2.push(point(pts.get(i), cc));
        // the same order whatever the files' order: by id
        return list2.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    };
    return out;
}

module.exports = { FORMATS, ids, listing, labels, run, othersOf, suspect, dirAt, BUDGET, LONG_M, BENT, TURN_DEG, TURN_AT_M, CONF, RULE: CO.RULE };
