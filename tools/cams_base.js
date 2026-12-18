'use strict';
/**
 * cams_base.js - the car's built-in camera base (apps/cat_clusters/cams/base.json; the build packs the folder into
 * cams.pack): Serbia and its neighbours from OpenStreetMap, made by the server's own code (server/cams) from Overpass
 * answers saved in tools/fixtures/cams/base/. It serves the car until the owner's server gives it a pack; any good pack
 * of the server replaces it whole. A derived database of OpenStreetMap under the ODbL 1.0 (apps/cat_clusters/NOTICE
 * item 11, tools/fixtures/cams/SOURCES.md); this tool is MIT like the rest.
 *
 *   node tools/cams_base.js query <CC>                  prints the Overpass query of one country (the builder's own)
 *   node tools/cams_base.js import <answer.json> <CC>   a saved answer -> tools/fixtures/cams/base/osm_<CC>.json.gz
 *   node tools/cams_base.js build                       the fixtures -> apps/cat_clusters/cams/base.json + MANIFEST.json
 *   node tools/cams_base.js check                       a build in memory equals the files; the fixtures as import
 *                                                       leaves them; an age over 90 days is a warning, not a failure
 *
 * Never touches the network: the answers are saved by hand when the base is renewed (once a release, when it is over
 * 90 days old), e.g. curl --data-urlencode "data=$(node tools/cams_base.js query RS)" <mirror>/api/interpreter -o rs.json.
 * The countries: the server's 'balkans' set with the default modes (RS HR ME AL XK SI BG RO GR HU; Bosnia and North
 * Macedonia are off by default, so never here). Only the sources osm and rs_toll: no other licence, never the owner's
 * own cameras, hidden cameras or modes (never built from a pack of the owner's server).
 * import keeps an answer as the builder's query of 0.31.1 asks for it: user, uid, changeset and bounds removed from
 * every element, and every tag whose value holds an e-mail address (mappers' contacts, e.g. a road survey's credit),
 * the geometry of a road kept only when one of its nodes is a camera facing forward or backward; JSON
 * without spaces, gzip level 9. build: OSM.parse -> rs_toll (Serbia) -> merge -> the default modes -> the rows ->
 * the pack 'base', serial 0, built = the oldest OpenStreetMap date of the fixtures (so that a build repeats byte for
 * byte), JSON.stringify with no line break at the end. Prints counts and sizes only: no coordinate, no name.
 * Host only (Node 20 or later: it loads server/cams); not in the app's package. require('./cams_base') gives the same
 * functions to tools/cams_data_check.js.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const OSM = require(path.join(ROOT, 'server', 'cams', 'osm.js'));
const RST = require(path.join(ROOT, 'server', 'cams', 'adapters', 'rs_toll.js'));
const M = require(path.join(ROOT, 'server', 'cams', 'merge.js'));
const PUB = require(path.join(ROOT, 'server', 'cams', 'publish.js'));
const S = require(path.join(ROOT, 'server', 'cams', 'settings.js'));
const P = require(path.join(ROOT, 'shared', 'cams_pack.js'));

/** The countries of the built-in base: the server's Balkans not off by default. */
const BASE = S.BALKANS.filter((cc) => S.BY_CC[cc].mode !== 'off');
const FIX_DIR = path.join(ROOT, 'tools', 'fixtures', 'cams', 'base');
const MANIFEST_FILE = path.join(FIX_DIR, 'MANIFEST.json');
const OUT_FILE = path.join(ROOT, 'apps', 'cat_clusters', 'cams', 'base.json');
const TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const DROP = ['user', 'uid', 'changeset', 'bounds'];
/** An e-mail address in a tag's value; '30 @ (Mo-Fr 07:00-19:00)' of a conditional limit is not one. */
const MAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
const FB_RE = /forward|backward/i;
const MAX_AGE_DAYS = 90;
const DAY = 86400000;

const fixtureName = (cc) => 'osm_' + cc + '.json.gz';
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const isCamera = (e) => !!(e && e.type === 'node' && e.tags && e.tags.highway === 'speed_camera');

/** The ids of the camera nodes facing forward or backward (direction or camera:direction): their roads keep geometry. */
function fbNodes(json) {
    const ids = new Set();
    (json && Array.isArray(json.elements) ? json.elements : []).forEach((e) => {
        if (isCamera(e) && (FB_RE.test(String(e.tags.direction || '')) || FB_RE.test(String(e.tags['camera:direction'] || '')))) ids.add(e.id);
    });
    return ids;
}

/** An answer as the builder's query asks for it (see the top): a new object, the input left alone. */
function trim(json) {
    const fb = fbNodes(json);
    const elements = json.elements.map((e) => {
        const x = Object.assign({}, e);
        DROP.forEach((k) => { delete x[k]; });
        if (x.tags && typeof x.tags === 'object' && Object.keys(x.tags).some((k) => MAIL_RE.test(String(x.tags[k])))) {
            const tags = {};
            Object.keys(x.tags).forEach((k) => { if (!MAIL_RE.test(String(x.tags[k]))) tags[k] = x.tags[k]; });
            x.tags = tags;
        }
        if (x.type === 'way' && !(Array.isArray(x.nodes) ? x.nodes : []).some((id) => fb.has(id))) delete x.geometry;
        return x;
    });
    return Object.assign({}, json, { elements });
}

/** Why an answer cannot be a fixture of cc, or null. */
function refuse(json, cc) {
    if (BASE.indexOf(cc) < 0) return 'country not in the base (' + BASE.join(' ') + '): ' + cc;
    const bad = OSM.badAnswer(json);
    if (bad) return 'not a good Overpass answer: ' + bad;
    if (!json.osm3s || !TS_RE.test(String(json.osm3s.timestamp_osm_base))) return 'no osm3s.timestamp_osm_base';
    return null;
}

/** A saved answer of cc -> { gz (the fixture's bytes), osmBase, cameras, relations }; throws with the reason. */
function importAnswer(json, cc) {
    const why = refuse(json, cc);
    if (why) throw new Error(why);
    const t = trim(json);
    const gz = zlib.gzipSync(Buffer.from(JSON.stringify(t)), { level: 9 });
    return { gz, osmBase: t.osm3s.timestamp_osm_base, cameras: t.elements.filter(isCamera).length,
        relations: t.elements.filter((e) => e && e.type === 'relation').length };
}

/** The fixture of cc as JSON (throws when missing or broken). */
function readFixture(cc, dir) {
    return JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir || FIX_DIR, fixtureName(cc)))).toString('utf8'));
}

/**
 * The base from the fixtures, in memory. opts.dir: the fixtures' folder (default tools/fixtures/cams/base).
 * -> { obj, json (Buffer, base.json's bytes), manifest (Buffer, MANIFEST.json's bytes), osmBase, rows, perCc }; throws
 * on a missing or bad fixture, an answer without its area, or a toll plaza of Serbia missing from OpenStreetMap.
 */
function build(opts) {
    const dir = (opts && opts.dir) || FIX_DIR;
    const eff = S.effective({});
    const rows = [], src = new Set(), files = {}, perCc = {};
    let oldest = null;
    BASE.forEach((cc) => {
        const gz = fs.readFileSync(path.join(dir, fixtureName(cc)));
        const json = JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
        const why = refuse(json, cc);
        if (why) throw new Error(fixtureName(cc) + ': ' + why);
        const ts = json.osm3s.timestamp_osm_base;
        if (!oldest || ts < oldest) oldest = ts;
        const now = Date.parse(ts), fetched = ts.slice(0, 10);
        const res = OSM.parse(json, { cc, now, fetched });
        if (!res.area) throw new Error(fixtureName(cc) + ': no area');
        let recs = res.records;
        if (cc === 'RS') {
            const t = RST.build(res.tolls, fetched);
            if (t.warnings && t.warnings.length) throw new Error(fixtureName(cc) + ': rs_toll: ' + t.warnings.map((w) => w.code + ' ' + w.corridor + ' ' + w.n).join(', '));
            recs = recs.concat(t.records);
        }
        const m = M.merge(recs, { today: fetched, seen: {}, hides: [] });
        const mine = PUB.rows(m.records, eff.countries[cc], now);
        mine.forEach((r) => rows.push(r));
        m.records.forEach((r) => (r.src || []).forEach((s) => src.add(s.source)));
        perCc[cc] = mine.length;
        files[cc] = { file: fixtureName(cc), sha256: sha256(gz), osm_base: ts, cameras: json.elements.filter(isCamera).length, rows: mine.length };
    });
    const obj = PUB.pack('base', rows, eff, src, 0, oldest).obj;
    const json = Buffer.from(JSON.stringify(obj));
    const man = { v: 1, osm_base: oldest, files, base: { rows: obj.n, bytes: json.length, sha256: sha256(json) } };
    return { obj, json, manifest: Buffer.from(JSON.stringify(man, null, 1) + '\n'), osmBase: oldest, rows: obj.n, perCc };
}

/**
 * The repository's base against a build in memory and the fixtures against import's rules. -> { problems: [text],
 * warnings: [text], notes: [text] }; never throws. opts.now: the clock for the age (default Date.now()).
 */
function check(opts) {
    const o = opts || {};
    const out = { problems: [], warnings: [], notes: [] };
    const no = (t) => { out.problems.push(t); };
    let b = null;
    try { b = build(o); } catch (e) { no('build: ' + e.message); return out; }
    let again = null;
    try { again = build(o); } catch (e) { no('second build: ' + e.message); }
    if (again && !again.json.equals(b.json)) no('two builds differ');
    const read = (f) => { try { return fs.readFileSync(f); } catch (e) { return null; } };
    const file = read(o.out || OUT_FILE), man = read(o.manifest || MANIFEST_FILE);
    if (!file) no('apps/cat_clusters/cams/base.json missing');
    else if (!file.equals(b.json)) no('apps/cat_clusters/cams/base.json differs from a build (' + file.length + ' B, sha256 ' + sha256(file).slice(0, 12) + ' vs ' + b.json.length + ' B, ' + sha256(b.json).slice(0, 12) + ')');
    if (!man) no('MANIFEST.json missing');
    else if (!man.equals(b.manifest)) no('MANIFEST.json differs from a build');
    const dir = o.dir || FIX_DIR;
    let names = [];
    try { names = fs.readdirSync(dir).filter((f) => f !== 'MANIFEST.json').sort(); } catch (e) { no('no fixtures folder'); }
    const want = BASE.map(fixtureName).sort();
    if (JSON.stringify(names) !== JSON.stringify(want)) no('the fixtures are not exactly ' + want.join(' ') + ': ' + names.join(' '));
    BASE.forEach((cc) => {
        let j = null;
        try { j = readFixture(cc, dir); } catch (e) { no(fixtureName(cc) + ': not gzip JSON'); return; }
        if (JSON.stringify(trim(j)) !== JSON.stringify(j)) no(fixtureName(cc) + ': not as import leaves it (user, uid, changeset, bounds, an e-mail in a tag or a road geometry left)');
    });
    const d = P.decode(b.obj);
    if (!d.ok) no('decode: ' + d.error);
    const age = Math.floor(((o.now === undefined ? Date.now() : o.now) - Date.parse(b.osmBase)) / DAY);
    if (age > MAX_AGE_DAYS) out.warnings.push('the base is ' + age + ' days old (OpenStreetMap of ' + b.osmBase.slice(0, 10) + '): renew it with import and build');
    out.notes.push(b.rows + ' rows (' + BASE.map((cc) => cc + ' ' + b.perCc[cc]).join(', ') + '), ' + b.json.length + ' B, sha256 ' + sha256(b.json) + ', OpenStreetMap of ' + b.osmBase + ', ' + age + ' days old');
    return out;
}

function main(argv) {
    const cmd = argv[0];
    if (cmd === 'query') {
        const cc = String(argv[1] || '').toUpperCase();
        if (BASE.indexOf(cc) < 0) { console.error('usage: node tools/cams_base.js query <' + BASE.join('|') + '>'); return 2; }
        console.log(OSM.query(S.BY_CC[cc], { tolls: cc === 'RS' }));
        return 0;
    }
    if (cmd === 'import') {
        const file = argv[1], cc = String(argv[2] || '').toUpperCase();
        if (!file || !cc) { console.error('usage: node tools/cams_base.js import <answer.json> <CC>'); return 2; }
        let r;
        try { r = importAnswer(JSON.parse(fs.readFileSync(file, 'utf8')), cc); } catch (e) { console.error('import ' + cc + ': ' + e.message); return 1; }
        fs.mkdirSync(FIX_DIR, { recursive: true });
        fs.writeFileSync(path.join(FIX_DIR, fixtureName(cc)), r.gz);
        console.log(cc + ' osm_base ' + r.osmBase + ', ' + r.cameras + ' cameras, ' + r.relations + ' relations, ' + r.gz.length + ' B -> tools/fixtures/cams/base/' + fixtureName(cc));
        return 0;
    }
    if (cmd === 'build') {
        let b;
        try { b = build(); } catch (e) { console.error('build: ' + e.message); return 1; }
        fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
        fs.writeFileSync(OUT_FILE, b.json);
        fs.writeFileSync(MANIFEST_FILE, b.manifest);
        console.log('base: ' + b.rows + ' rows (' + BASE.map((cc) => cc + ' ' + b.perCc[cc]).join(', ') + '), ' + b.json.length + ' B, sha256 ' + sha256(b.json) + ', OpenStreetMap of ' + b.osmBase);
        return 0;
    }
    if (cmd === 'check') {
        const r = check();
        r.notes.forEach((t) => console.log('info ' + t));
        r.warnings.forEach((t) => console.log('warn ' + t));
        r.problems.forEach((t) => console.log('FAIL ' + t));
        console.log(r.problems.length ? 'cams_base check: ' + r.problems.length + ' problem(s)' : 'cams_base check: ok');
        return r.problems.length ? 1 : 0;
    }
    console.error('usage: node tools/cams_base.js query <CC> | import <answer.json> <CC> | build | check');
    return 2;
}

module.exports = { BASE, FIX_DIR, MANIFEST_FILE, OUT_FILE, MAX_AGE_DAYS, fixtureName, fbNodes, trim, refuse, importAnswer, readFixture, build, check };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
