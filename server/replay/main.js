'use strict';
/**
 * main.js - the trips on the owner's server through the car's camera matcher (server/CAMS.md «Replay», README
 * «Прогон поездок»): how often today's matcher (and, once the car has it, the route gate) warns of a camera that the
 * car then passes, warns of one it never passes, warns late or not at all; how far the car's heading is from its
 * course; whether the car keeps giving fixes in tunnels; what the recorded turns look like. Run on the server, in a
 * one-off container of the receiver's image, the repo read-only, the data read-only, no network:
 *
 *   node server/replay/main.js --data /data [--set europe] [--variants base[,c1]] [--since YYYY-MM-DD]
 *                              [--until YYYY-MM-DD] [--car <id>]
 *
 *   --data       the receiver's data folder (default /data): cars/<car>/trips/<trip>/seg/<seq>.csv.gz, cams/out/packs/
 *   --set        the pack (default europe, else balkans, else the first in cams/out/packs/current.json)
 *   --variants   base (the car of today), c1 (the route gate: needs shared/cams_match.js with setRoute and
 *                shared/nav.js with routeOf, else exit 2 and 'no_route_gate' on stderr)
 *   --since, --until   trips that started on these UTC days (both ends included)
 *   --car        one car's trips (default all)
 * stdout: one JSON object, aggregates only (no id, time, coordinate, camera or row); stderr: counts only, or an error
 * code. Exit 0 ok, 1 an error (no pack, a pack the car would refuse, an unreadable data folder), 2 bad arguments.
 * Writes nothing anywhere. The segments of a trip are read one at a time (seq order, the first version of a seq).
 * Node 20 or later (the receiver's image: Node 24); core modules only.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const SHARED = path.join(__dirname, '..', '..', 'shared');
const F = require(path.join(SHARED, 'rec_format.js'));
const Replay = require('./replay');

const SET_RE = /^[a-z]{2}$|^(balkans|europe)$/;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SEG_RE = /^\d{6}\.csv\.gz$/;
const TRIP_DAY_RE = /^(\d{4})(\d{2})(\d{2})-\d{6}-/;
const VARIANTS = ['base', 'c1'];
const MAX_GZ = 16 * 1048576;
const MAX_PACK_JSON = 64 * 1048576;
const DAY = 86400000;
const USAGE = 'usage: node server/replay/main.js --data <dir> [--set <name>] [--variants base[,c1]] [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--car <id>]';

class Fail extends Error {
    constructor(code, exit) { super(code); this.code = code; this.exit = exit || 1; }
}

function load(name) { try { return require(path.join(SHARED, name)); } catch (e) { return null; } }

/** A UTC day 'YYYY-MM-DD' -> its first ms, or null. */
function dayMs(s) {
    const m = DAY_RE.exec(String(s || ''));
    if (!m) return null;
    const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return new Date(t).toISOString().slice(0, 10) === s ? t : null;
}

/** argv -> { o } or { error } (exit 2). */
function parseArgs(argv) {
    const o = { data: '/data', set: null, variants: ['base'], since: null, until: null, car: null };
    const a = Array.isArray(argv) ? argv.slice() : [];
    const seen = {};
    while (a.length) {
        const k = a.shift();
        if (k === '-h' || k === '--help') return { error: 'help' };
        if (!/^--(data|set|variants|since|until|car)$/.test(k)) return { error: 'bad_arg' };
        if (seen[k]) return { error: 'bad_arg' };
        seen[k] = true;
        if (!a.length) return { error: 'bad_arg' };
        const v = a.shift();
        if (k === '--data') o.data = v;
        else if (k === '--set') { if (!SET_RE.test(v)) return { error: 'bad_set' }; o.set = v; }
        else if (k === '--variants') {
            const list = v.split(',');
            if (!list.length || list.some((x) => VARIANTS.indexOf(x) < 0) || new Set(list).size !== list.length) return { error: 'bad_variants' };
            o.variants = VARIANTS.filter((x) => list.indexOf(x) >= 0);
        } else if (k === '--since' || k === '--until') {
            const t = dayMs(v);
            if (t === null) return { error: 'bad_day' };
            o[k.slice(2)] = t;
        } else if (k === '--car') { if (!F.CAR_RE.test(v)) return { error: 'bad_car' }; o.car = v; }
    }
    if (!o.data || typeof o.data !== 'string') return { error: 'bad_arg' };
    if (o.since !== null && o.until !== null && o.since > o.until) return { error: 'bad_day' };
    return { o };
}

const readJson = (f, max) => {
    const st = fs.statSync(f);
    if (st.size > max) throw new Fail('too_big');
    return JSON.parse(fs.readFileSync(f, 'utf8'));
};

/** The pack the car would take: -> { set, serial, store }. */
function loadPack(data, want, Store) {
    const dir = path.join(data, 'cams', 'out', 'packs');
    let cur;
    try { cur = readJson(path.join(dir, 'current.json'), 1048576); } catch (e) { throw new Fail('no_pack'); }
    const sets = cur && cur.sets && typeof cur.sets === 'object' ? cur.sets : {};
    const names = Object.keys(sets).filter((s) => SET_RE.test(s));
    const set = want ? (names.indexOf(want) >= 0 ? want : null) : names.indexOf('europe') >= 0 ? 'europe' : names.indexOf('balkans') >= 0 ? 'balkans' : names[0] || null;
    if (!set) throw new Fail(want ? 'no_set' : 'no_pack');
    const e = sets[set];
    if (!e || typeof e.file !== 'string' || !new RegExp('^' + set + '-\\d{1,9}\\.json\\.gz$').test(e.file)) throw new Fail('no_pack');
    let obj;
    try {
        const gz = fs.readFileSync(path.join(dir, e.file));
        if (gz.length > MAX_GZ) throw new Fail('pack_too_big');
        obj = JSON.parse(zlib.gunzipSync(gz, { maxOutputLength: MAX_PACK_JSON }).toString('utf8'));
    } catch (x) { throw x instanceof Fail ? x : new Fail('pack_unreadable'); }
    const r = Store.fromObject(obj);
    if (r.err || !r.store) throw new Fail('pack_' + String(r.err || 'bad').replace(/[^a-z_]/g, '_'));
    return { set, serial: Number.isInteger(r.store.meta.serial) ? r.store.meta.serial : 0, store: r.store };
}

const listDir = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return null; } };

/** The trips under data/cars, sorted by car and trip: [{ car, trip, segs: [file paths in seq order] }]. */
function listTrips(data, car) {
    const cars = listDir(path.join(data, 'cars'));
    if (cars === null) {
        if (!fs.existsSync(path.join(data, 'cars'))) return [];
        throw new Fail('data_unreadable');
    }
    const out = [];
    cars.filter((x) => x.isDirectory() && F.CAR_RE.test(x.name) && (!car || x.name === car)).map((x) => x.name).sort().forEach((c) => {
        const tdir = path.join(data, 'cars', c, 'trips');
        (listDir(tdir) || []).filter((x) => x.isDirectory() && F.TRIP_RE.test(x.name)).map((x) => x.name).sort().forEach((trip) => {
            const sdir = path.join(tdir, trip, 'seg');
            const segs = (listDir(sdir) || []).filter((x) => x.isFile() && SEG_RE.test(x.name)).map((x) => x.name).sort().map((f) => path.join(sdir, f));
            if (segs.length) out.push({ car: c, trip, segs });
        });
    });
    return out;
}

function readSegment(file) {
    try {
        const gz = fs.readFileSync(file);
        if (gz.length > MAX_GZ) return null;
        const p = F.parseSegment(zlib.gunzipSync(gz, { maxOutputLength: F.DEFAULTS.maxBytes }));
        return p.ok ? p : null;
    } catch (e) { return null; }
}

/** The UTC day a trip started (its id, else its first segment's clock), or null. */
function tripDay(trip, first) {
    const m = TRIP_DAY_RE.exec(trip);
    if (m) return dayMs(m[1] + '-' + m[2] + '-' + m[3]);
    const meta = first && first.meta;
    if (meta && meta.clock === 'ok' && typeof meta.off_ms === 'number' && typeof meta.mono0 === 'number') {
        const t = meta.off_ms + meta.mono0;
        return Math.floor(t / DAY) * DAY;
    }
    return null;
}

/**
 * The run: -> { code, out (the object for stdout) | null, err (a line for stderr) }. deps (the checks): Matcher,
 * Position, RecSignals, countries, Nav, Store, matcherFile.
 */
function run(argv, deps) {
    const a = parseArgs(argv);
    if (a.error) return { code: 2, out: null, err: a.error === 'help' ? USAGE : 'replay: ' + a.error + '\n' + USAGE };
    const o = a.o;
    const d = deps || {};
    const matcherFile = d.matcherFile || path.join(SHARED, 'cams_match.js');
    const Matcher = d.Matcher || load('cams_match.js');
    const Position = d.Position || load('position.js');
    const RecSignals = d.RecSignals || load('rec_signals.js');
    const countries = d.countries || load('cams_countries.js');
    const Store = d.Store || load('cams_store.js');
    const Nav = d.Nav !== undefined ? d.Nav : load('nav.js');
    if (!Matcher || !Position || !RecSignals || !Store) return { code: 1, out: null, err: 'replay: error shared_missing' };
    if (o.variants.indexOf('c1') >= 0 && !(typeof Matcher.prototype.setRoute === 'function' && Nav && typeof Nav.routeOf === 'function')) {
        return { code: 2, out: null, err: 'replay: no_route_gate' };
    }
    try {
        let sha = '';
        try { sha = crypto.createHash('sha256').update(fs.readFileSync(matcherFile)).digest('hex').slice(0, 12); } catch (e) { sha = ''; }
        if (!fs.existsSync(o.data)) throw new Fail('no_data');
        const pk = loadPack(o.data, o.set, Store);
        const E = new Replay({ store: pk.store, Matcher, Position, RecSignals, countries, variants: o.variants });
        const trips = listTrips(o.data, o.car);
        trips.forEach((tr) => {
            const first = readSegment(tr.segs[0]);
            if (o.since !== null || o.until !== null) {
                const day = tripDay(tr.trip, first);
                if (day === null || (o.since !== null && day < o.since) || (o.until !== null && day > o.until)) return;
            }
            E.trip();
            tr.segs.forEach((f, i) => {
                const p = i === 0 ? first : readSegment(f);
                if (p) E.segment(p); else E.bad();
            });
        });
        const res = E.result();
        const out = Object.assign({ v: 1, matcher: sha, set: pk.set, pack: { serial: pk.serial, rows: pk.store.n } }, res);
        const err = 'replay: ' + res.trips + ' trips, ' + res.segments + ' segments (' + res.bad_segments + ' bad), set ' + pk.set + ' ' + pk.store.n + ' rows, variants ' + o.variants.join(',');
        return { code: 0, out, err };
    } catch (e) {
        if (e instanceof Fail) return { code: e.exit, out: null, err: 'replay: error ' + e.code };
        return { code: 1, out: null, err: 'replay: error internal' };
    }
}

module.exports = { run, parseArgs, loadPack, listTrips, readSegment, tripDay, VARIANTS };

if (require.main === module) {
    const r = run(process.argv.slice(2));
    if (r.out) process.stdout.write(JSON.stringify(r.out) + '\n');
    if (r.err) process.stderr.write(r.err + '\n');
    process.exitCode = r.code;
}
