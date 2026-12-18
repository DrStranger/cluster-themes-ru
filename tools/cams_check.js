'use strict';
/**
 * cams_check.js - checks the camera base of the owner's server (server/cams/, server/lib/cams_web.js,
 * shared/cams_pack.js; server/CAMS.md): offline, on the fixtures of tools/fixtures/cams/ (real samples of the open
 * sources, SOURCES.md) and fake servers on 127.0.0.1, with virtual clocks.
 *
 *   node tools/cams_check.js [--verbose]
 *
 * One line per check ("ok" with --verbose, "FAIL", "skip", "info"), exit 1 on any failure, an uncaught exception, an
 * unhandled rejection or the 120 s watchdog. A network fuse first: https / http requests and DNS lookups to any host but
 * 127.0.0.1 are refused and FAIL.
 *   1. countries.json: the 56 rows, the modes the contract fixes, bboxes, notes; the country guess; sources.json's
 *      defaults (South Tyrol's mobile checks of the day off until the owner switches them on: S-4 of 18.12.2026), and
 *      CAMS.md says so.
 *   2. The pack: encode / decode both ways, differences, the same bytes for the same input, decode's checks, sizes of
 *      synthetic sets, gunzipCapped, es2017_check, decode and gunzipCapped under node:8.16.2-alpine (skip without docker).
 *   3. OpenStreetMap: every rule of osm.js on osm/rules.json, the real samples, the query; user / uid never kept.
 *   4. The feeds: each fixture, the code pages, broken input, NVDB and Väylä paging, the portals' resource lookup,
 *      the Serbian toll sections.
 *   5. Merging: distances, directions, families, priorities, folding into sections, hiding, ids, first/last seen.
 *   6. The shrink guard: a source down 30 %, a country down 20 %, zero after 5..19, small numbers, «Принять новое».
 *   7. Network and schedule: mirrors on every kind of failure, the doubling pause and 8 tries, one request at a time,
 *      the gaps, the night window, tiers, feeds, refresh_n, in/ changes without the network, South Tyrol only when
 *      switched on, RECV_CAMS=off, https only, the User-Agent, X-Client.
 *   8. Publishing: atomic, 5 kept, current.json, same content -> same serial and ETag, off countries, France's zones,
 *      Norway without mobile zones, expired mobile zones, the attribution.
 *   9. The receiver's API: index, 200 / 304 / 400 / 404 / 422 / 401 / 403 / 405 / 429, X-Sha256, marks and their errors.
 *  10. The page /cams: Basic, the blocks, every action (same origin, refused fields leave the file alone), escaping,
 *      the footer, a builder that stopped answering.
 *  11. One writer: the builder with in/ read-only, the page with out/ read-only; the receiver (a child, 128 MB heap)
 *      against dense JSON at its caps.
 *  12. End to end: fixtures -> packs -> the receiver -> decode; France off; an accepted mark either way.
 *  13. Privacy: no coordinate, key or OSM user in any log line; no user / uid in out/.
 *  14. Crashes, restarts, the pulse, memory: the builder (a child, --max-old-space-size=160) killed in a request and
 *      started again; 60 MiB and dense answers; close() in a request; the pulse and the owner's changes during a long
 *      job; Serbia's window during a long pass; the window's seed across restarts; a synthetic Europe's heap.
 * Node 20 or later. Data in temporary folders, removed at the end. About a minute.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const dns = require('dns');
const zlib = require('zlib');
const crypto = require('crypto');
const cp = require('child_process');

const VERBOSE = process.argv.indexOf('--verbose') >= 0;
let failed = 0, passed = 0, skipped = 0;
function ok(cond, name, detail) {
    if (cond) { passed++; if (VERBOSE) console.log('ok   ' + name); } else { failed++; console.log('FAIL ' + name + (detail !== undefined ? ' -- ' + String(detail).slice(0, 400) : '')); }
    return !!cond;
}
const info = (s) => console.log('info ' + s);
const skip = (s) => { skipped++; console.log('skip ' + s); };
process.on('uncaughtException', (e) => { console.log('FAIL uncaught exception: ' + (e && e.stack || e)); process.exit(1); });
process.on('unhandledRejection', (e) => { console.log('FAIL unhandled rejection: ' + (e && e.stack || e)); process.exit(1); });

/* ======================= the network fuse: 127.0.0.1 only ======================= */

const FUSE = { hits: [], expect: false };
function hostOf(a) {
    if (typeof a === 'string') { try { return new URL(a).hostname; } catch (e) { return a; } }
    if (a instanceof URL) return a.hostname;
    if (a && typeof a === 'object') return a.hostname || a.host || 'localhost';
    return '?';
}
function fuse(mod, name, fn) {
    mod[name] = function () {
        const h = String(hostOf(arguments[0])).replace(/:\d+$/, '');
        if (h !== '127.0.0.1') {
            FUSE.hits.push(h);
            if (!FUSE.expect) ok(false, 'network fuse: a request to ' + h + ' (only 127.0.0.1 in this check)');
            throw Object.assign(new Error('network fuse: ' + h), { code: 'EFUSE' });
        }
        return fn.apply(this, arguments);
    };
}
fuse(https, 'request', https.request);
fuse(https, 'get', https.get);
fuse(http, 'request', http.request);
fuse(http, 'get', http.get);
const lookup0 = dns.lookup;
dns.lookup = function (host) {
    const cb = arguments[arguments.length - 1];
    if (host !== '127.0.0.1') {
        FUSE.hits.push(String(host));
        if (!FUSE.expect) ok(false, 'network fuse: a DNS lookup of ' + host);
        if (typeof cb === 'function') process.nextTick(() => cb(Object.assign(new Error('network fuse'), { code: 'EFUSE' })));
        return {};
    }
    return lookup0.apply(this, arguments);
};

const ROOT = path.resolve(__dirname, '..');
const FX = path.join(ROOT, 'tools', 'fixtures', 'cams');
const P = require(path.join(ROOT, 'shared', 'cams_pack.js'));
const S = require(path.join(ROOT, 'server', 'cams', 'settings.js'));
const G = require(path.join(ROOT, 'server', 'cams', 'geo.js'));
const OSM = require(path.join(ROOT, 'server', 'cams', 'osm.js'));
const M = require(path.join(ROOT, 'server', 'cams', 'merge.js'));
const PUB = require(path.join(ROOT, 'server', 'cams', 'publish.js'));
const NET = require(path.join(ROOT, 'server', 'cams', 'net.js'));
const OVP = require(path.join(ROOT, 'server', 'cams', 'overpass.js'));
const U = require(path.join(ROOT, 'server', 'cams', 'adapters', 'util.js'));
const RST = require(path.join(ROOT, 'server', 'cams', 'adapters', 'rs_toll.js'));
const CM = require(path.join(ROOT, 'server', 'cams', 'main.js'));
const R = require(path.join(ROOT, 'server', 'receiver.js'));
const RC = require(path.join(ROOT, 'tools', 'receiver_check.js'));
const CW = require(path.join(ROOT, 'server', 'lib', 'cams_web.js'));
const AD = {};
['pl_canard', 'fr_radars', 'no_nvdb', 'lu_radar', 'be_bxl', 'it_bz', 'fi_vayla'].forEach((id) => { AD[id] = require(path.join(ROOT, 'server', 'cams', 'adapters', id + '.js')); });

const fx = (f) => fs.readFileSync(path.join(FX, f));
const fxj = (f) => JSON.parse(fx(f).toString('utf8'));
const TMP = [];
function tmpDir() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cams-check-')); TMP.push(d); return d; }
function chmodTree(d) {
    try { fs.chmodSync(d, 0o700); } catch (e) { return; }
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    list.forEach((x) => { if (x.isDirectory()) chmodTree(path.join(d, x.name)); });
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const fileSha = (f) => { try { return sha(fs.readFileSync(f)); } catch (e) { return 'missing'; } };
const NOW0 = Date.UTC(2026, 11, 16, 10, 0, 0);
const TODAY = '2026-12-16';
const LOGS = [];
const SECRETS = [];

/* ---------------- fake servers ---------------- */

/** An HTTP server on 127.0.0.1: handler(req, body, srv) -> { status, body, headers, hang, cut, gzip } (or a Promise). */
async function fakeServer(handler, clock) {
    const srv = { hits: [], inFlight: 0, maxIn: 0 };
    srv.http = http.createServer((req, res) => {
        srv.inFlight++;
        srv.maxIn = Math.max(srv.maxIn, srv.inFlight);
        let done = false;
        const fin = () => { if (!done) { done = true; srv.inFlight--; } };
        res.on('finish', fin);
        res.on('close', fin);
        const parts = [];
        req.on('data', (d) => parts.push(d));
        req.on('end', async () => {
            const body = Buffer.concat(parts).toString('utf8');
            srv.hits.push({ url: req.url, at: clock ? clock() : Date.now(), ua: req.headers['user-agent'], xclient: req.headers['x-client'], body, ae: req.headers['accept-encoding'] });
            let r;
            try { r = await handler(req, body, srv); } catch (e) { r = { status: 500, body: 'error' }; }
            if (r.hang) return;
            if (r.cut) { req.socket.destroy(); return; }
            let b = Buffer.isBuffer(r.body) ? r.body : Buffer.from(typeof r.body === 'string' ? r.body : JSON.stringify(r.body));
            const h = Object.assign({ 'content-type': 'application/json' }, r.headers || {});
            if (r.gzip) { b = zlib.gzipSync(b); h['content-encoding'] = 'gzip'; }
            h['content-length'] = String(b.length);
            res.writeHead(r.status || 200, h);
            res.end(b);
        });
    });
    await new Promise((r) => srv.http.listen(0, '127.0.0.1', r));
    srv.port = srv.http.address().port;
    srv.base = 'http://127.0.0.1:' + srv.port;
    srv.close = () => new Promise((r) => { if (srv.http.closeAllConnections) srv.http.closeAllConnections(); srv.http.close(() => r()); });
    return srv;
}

const ccOfQuery = (body) => { const q = decodeURIComponent(String(body).replace(/^data=/, '').replace(/\+/g, ' ')); const m = /"ISO3166-1"="([A-Z]{2})"/.exec(q); return m ? m[1] : ''; };
const AREA = { type: 'area', id: 3600000001 };
const els = (f) => fxj(f).elements.filter((e) => e.type !== 'area');

/** The Overpass of the tests: answers per country from OV[cc] (elements), empty (with an area) otherwise. */
function overpassHandler(OV, plan) {
    return (req, body, srv) => {
        const cc = ccOfQuery(body);
        if (plan && plan.length) {
            const p = plan.shift();
            if (p) return p;
        }
        return { status: 200, body: { version: 0.6, generator: 'fake', elements: [AREA].concat(OV[cc] || []) } };
    };
}

/** The feeds of the tests: every source's fixtures under its own path, the portal answers pointing back here. */
async function feedServer(clock) {
    let srv;
    const handler = (req) => {
        const u = req.url;
        const base = srv.base;
        if (u === '/pl/api') {
            const j = fxj('pl_canard/api_resources.json');
            j.data.forEach((r) => { if (/urz/.test(r.attributes.title) && /lokalizacji/.test(r.attributes.title)) { r.attributes.download_url = base + '/pl/file.csv?id=' + r.id; } });
            return { body: j };
        }
        if (/^\/pl\/file\.csv/.test(u)) return { body: fx('pl_canard/sample.csv'), headers: { 'content-type': 'text/csv' } };
        if (u === '/fr/api') { const j = fxj('fr_radars/api_dataset.json'); j.resources.forEach((r) => { r.url = base + '/fr/' + path.basename(r.url); }); return { body: j }; }
        if (/^\/fr\/.*\.csv$/.test(u)) return { body: fx('fr_radars/sample.csv'), headers: { 'content-type': 'text/csv' }, gzip: true };
        if (u === '/no/162') { const j = fxj('no_nvdb/162_page1.json'); j.metadata.neste.href = base + '/no/162p2'; return { body: j }; }
        if (u === '/no/162p2') { const j = fxj('no_nvdb/162_page2.json'); j.metadata.neste.href = base + '/no/162p3'; return { body: j }; }
        if (u === '/no/823') { const j = fxj('no_nvdb/823.json'); j.metadata.neste.href = 'https://elsewhere.invalid/next'; return { body: j }; }
        if (u === '/lu') return { body: fx('lu_radar/sample.geojson') };
        if (u === '/be/p') return { body: fx('be_bxl/speedcameras.geojson') };
        if (u === '/be/s') return { body: fx('be_bxl/controletrajet.geojson') };
        if (u === '/it') return { body: fx('it_bz/speedchecks_hand.geojson') };
        if (u === '/fi') { const j = fxj('fi_vayla/signs.json'); j.links = [{ rel: 'next', href: base + '/fi2' }]; return { body: j }; }
        if (u === '/fi2') return { body: { type: 'FeatureCollection', features: [], links: [] } };
        return { status: 404, body: { error: 'no' } };
    };
    srv = await fakeServer(handler, clock);
    srv.urls = {
        pl_canard: { api: srv.base + '/pl/api' }, fr_radars: { api: srv.base + '/fr/api' }, no_nvdb: { points: srv.base + '/no/162', sections: srv.base + '/no/823' },
        lu_radar: { geojson: srv.base + '/lu' }, be_bxl: { points: srv.base + '/be/p', sections: srv.base + '/be/s' }, it_bz: { wfs: srv.base + '/it' }, fi_vayla: { items: srv.base + '/fi' }
    };
    return srv;
}

/** Owner settings that collect only the given countries (and only the given feeds). */
function settingsFor(fetchCc, extra) {
    const countries = {};
    S.COUNTRIES.forEach((c) => { countries[c.cc] = { fetch: fetchCc.indexOf(c.cc) >= 0 }; });
    const s = { v: 1, countries, sources: {}, accept: [], refresh_n: 0 };
    return Object.assign(s, extra || {}, { countries: Object.assign(countries, (extra && extra.countries) || {}) });
}
function writeIn(dir, file, obj) {
    fs.mkdirSync(path.join(dir, 'in'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'in', file), JSON.stringify(obj));
}

/** A builder over dir with a virtual clock; opts: { endpoints, urls, env, over }. */
async function builder(dir, opts) {
    const o = opts || {};
    const clock = { now: o.now || NOW0, sleeps: [] };
    const lines = [];
    const c = await CM.start({
        env: Object.assign({ RECV_TZ: 'Europe/Belgrade' }, o.env || {}),
        sink: (l) => { lines.push(l); LOGS.push(l); },
        over: Object.assign({
            now: () => clock.now, sleep: async (ms) => { clock.sleeps.push(ms); clock.now += ms; }, random: () => 0.25, endpoints: o.endpoints, allowHttpLocal: o.local !== false,
            urls: o.urls || {}, dataDir: dir, noTimer: true, timeouts: { connect: 3000, overpass: 1500, other: 1500 }
        }, o.over || {})
    });
    return { c, clock, lines };
}
const outJ = (dir, ...p) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'out', ...p), 'utf8')); } catch (e) { return null; } };
const outGz = (dir, ...p) => { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'out', ...p))).toString('utf8')); } catch (e) { return null; } };
function packOf(dir, set) {
    const cur = outJ(dir, 'packs', 'current.json');
    const e = cur && cur.sets[set];
    if (!e) return null;
    const buf = fs.readFileSync(path.join(dir, 'out', 'packs', e.file));
    return { e, buf, d: P.decode(JSON.parse(zlib.gunzipSync(buf).toString('utf8'))) };
}

/* ---------------- the receiver ---------------- */

const CAR = 'car-ca0001', TOK = crypto.randomBytes(32).toString('hex');
SECRETS.push(TOK);
const PASS = 'correct horse battery';
const AUTHB = 'Basic ' + Buffer.from('owner:' + PASS).toString('base64');
async function receiver(data, env, over) {
    const clock = { now: NOW0 };
    const srv = await R.start({
        env: RC.envFor(data, Object.assign({ RECV_TOKENS: CAR + ':' + TOK, RECV_TZ: 'Europe/Belgrade' }, env || {})),
        over: Object.assign({ now: () => clock.now }, over || {}), sink: (l) => LOGS.push(l)
    });
    srv.clock = clock;
    return srv;
}
const bearer = (extra) => Object.assign({ authorization: 'Bearer ' + TOK }, extra || {});
const apiGet = (srv, p, h) => RC.request(srv, { path: p, headers: bearer(h) });
const postMarks = (srv, body, h) => RC.request(srv, { method: 'POST', path: '/api/v1/cams/marks', headers: bearer(Object.assign({ 'content-type': 'application/json' }, h || {})), body: typeof body === 'string' ? body : JSON.stringify(body) });
const page = (srv, p) => RC.request(srv, { path: p || '/cams', headers: { authorization: AUTHB } });
const form = (srv, p, fields, headers) => {
    const h = Object.assign({ authorization: AUTHB, 'content-type': 'application/x-www-form-urlencoded', origin: 'http://127.0.0.1:' + srv.port, 'sec-fetch-site': 'same-origin' }, headers || {});
    Object.keys(h).forEach((k) => { if (h[k] === null) delete h[k]; });
    return RC.request(srv, { method: 'POST', path: p, body: new URLSearchParams(fields || {}).toString(), headers: h });
};
const msgOf = (r) => { const m = /[?&]m=([a-z_]+)/.exec(String(r.headers.location || '')); return m ? m[1] : null; };

/* ======================= 0. the fuse itself ======================= */

function checkFuse() {
    FUSE.expect = true;
    const before = FUSE.hits.length;
    let threw = false;
    try { https.request('https://example.com/'); } catch (e) { threw = e.code === 'EFUSE'; }
    let threw2 = false;
    try { http.request({ hostname: 'example.com', port: 80, path: '/' }); } catch (e) { threw2 = e.code === 'EFUSE'; }
    FUSE.expect = false;
    ok(threw && threw2 && FUSE.hits.length === before + 2, '0 the network fuse refuses any host but 127.0.0.1 (https and http)', FUSE.hits.slice(before).join(','));
}

/* ======================= 1. countries.json ======================= */

/** suggested_mode of the catalog (camsrc/catalog.json, 16.12.2026), copied here so the check runs without it. */
const CATALOG_MODE = {
    RS: 'warn', HR: 'warn', BA: 'off', ME: 'warn', MK: 'off', AL: 'warn', XK: 'warn', SI: 'warn', BG: 'warn', RO: 'warn', GR: 'warn', HU: 'warn', DE: 'off', AT: 'warn',
    CH: 'off', LI: 'off', PL: 'warn', CZ: 'warn', SK: 'off', FR: 'zone', BE: 'warn', NL: 'warn', LU: 'warn', GB: 'warn', IE: 'warn', MC: 'zone', IT: 'warn', ES: 'warn',
    PT: 'warn', MT: 'warn', CY: 'off', SM: 'warn', AD: 'warn', VA: 'warn', DK: 'warn', NO: 'warn', SE: 'warn', FI: 'warn', IS: 'warn', EE: 'warn', LV: 'warn', LT: 'warn',
    UA: 'warn', MD: 'warn', BY: 'warn', RU: 'warn', TR: 'off', GE: 'warn', AM: 'warn', AZ: 'warn', KZ: 'off', FO: 'off', GI: 'off', IM: 'off', JE: 'off', GG: 'off'
};

function checkCountries() {
    const C = S.COUNTRIES;
    const ccs = C.map((c) => c.cc);
    ok(C.length === 56 && new Set(ccs).size === 56 && ccs.every((c) => CATALOG_MODE[c]), '1 countries.json: 56 countries and territories, each once, each in the catalog', C.length);
    const badMode = C.filter((c) => c.mode !== CATALOG_MODE[c.cc]).map((c) => c.cc);
    ok(!badMode.length, '1 every mode is the catalog\'s suggested_mode', badMode.join(','));
    const want = (list, mode) => list.split(' ').every((cc) => S.BY_CC[cc] && S.BY_CC[cc].mode === mode);
    ok(want('RS HR SI BG RO GR HU ME AL XK', 'warn') && want('BA MK', 'off') && want('DE CH LI TR SK CY', 'off') && want('FR MC', 'zone') && S.BY_CC.NO.mode === 'warn' && S.BY_CC.NO.mobile === false,
        '1 the fixed modes: RS and neighbours warn, BA MK off, DE CH LI TR SK CY off, FR MC zone, NO warn without mobile');
    ok(C.filter((c) => c.cc !== 'NO').every((c) => c.mobile === true), '1 mobile zones allowed everywhere but Norway');
    ok('KZ FO GI IM JE GG'.split(' ').every((cc) => S.BY_CC[cc].mode === 'off' && S.BY_CC[cc].fetch === false), '1 KZ FO GI IM JE GG: off and not collected');
    ok(C.every((c) => c.fetch === (c.tier <= 2 || c.mode !== 'off')), '1 fetch defaults to tier <= 2 or not off (BA and MK collected, not packed)');
    ok(S.BY_CC.RS.tier === 1 && 'HR BA ME MK AL XK SI BG RO GR HU'.split(' ').every((cc) => S.BY_CC[cc].tier === 2) && C.filter((c) => c.tier === 3).length === 44, '1 tiers: RS 1, the 11 neighbours 2, the rest 3');
    const badBox = C.filter((c) => {
        const b = c.bbox;
        return !Array.isArray(b) || b.length !== 4 || !(b[0] < b[2] && b[1] < b[3]) || b[0] < -90 || b[2] > 90 || b[1] < -180 || b[3] > 180 || b.some((v) => Math.round(v * 100) / 100 !== v);
    }).map((c) => c.cc);
    ok(!badBox.length, '1 bboxes [s, w, n, e] in range, 2 decimals', badBox.join(','));
    ok(C.every((c) => typeof c.note_ru === 'string' && c.note_ru.length > 0 && c.note_ru.length <= 120 && typeof c.ru === 'string' && ['allowed', 'restricted', 'banned', 'unclear'].indexOf(c.legal) >= 0),
        '1 Russian name, legal status and a note of at most 120 characters each');
    ok(S.guessCountry(44.8149, 20.4503) === 'RS' && S.guessCountry(48.8584, 2.2945) === 'FR' && S.guessCountry(43.7384, 7.4246) === 'MC' && S.guessCountry(0.000123, 0.000456) === null &&
        S.candidates(45.7967, 15.9986).indexOf('HR') >= 0 && S.candidates(45.7967, 15.9986).indexOf('SI') >= 0 && S.candidates(44.8149, 20.4503).join() === 'RS,RO' &&
        S.countryByGrid({ cell: 0.05, cells: { '896:409': 'RS' } }, 44.8149, 20.4503, ['RS', 'RO']) === 'RS' && S.countryByGrid({ cell: 0.05, cells: {} }, 44.8149, 20.4503, ['RS', 'RO']) === null,
        '1 the country guess by the smallest bbox (Belgrade, Paris, Monaco, the sea); bboxes overlap at borders: Zagreb is a candidate of HR and SI, Belgrade of RS and RO; the builder\'s grid of cameras decides');
    // S-4: South Tyrol's mobile checks of the day (it_bz) only when the owner switches them on; every other source on
    const e0 = S.effective({}), e1 = S.effective({ sources: { it_bz: true } });
    const notOn = S.SOURCES.filter((x) => x.id !== 'it_bz' && !(e0.sources[x.id] === true && x.default === undefined)).map((x) => x.id);
    ok(S.SRC.it_bz.default === false && e0.sources.it_bz === false && e1.sources.it_bz === true && !notOn.length,
        '1 sources.json: South Tyrol\'s mobile checks of the day (it_bz) off by default, on when the owner says so; every other source on by default (S-4)', JSON.stringify(e0.sources) + ' ' + notOn.join(','));
    // ... and CAMS.md says so where it lists the sources and their schedule (review R-3 of 18.12.2026)
    const md = fs.readFileSync(path.join(ROOT, 'server', 'CAMS.md'), 'utf8');
    const sched = md.slice(md.indexOf('## Schedule and network'), md.indexOf('\n## ', md.indexOf('## Schedule and network') + 3)).replace(/\s+/g, ' ');
    const offSrc = S.SOURCES.filter((x) => x.default === false).map((x) => x.id);
    const undoc = offSrc.filter((id) => !/off by default/.test((new RegExp('^\\| `' + id + '` \\|.*$', 'm').exec(md) || [''])[0]) ||
        !new RegExp('`' + id + '`, off by default\\) every [^.]* once switched on').test(sched));
    ok(offSrc.join() === 'it_bz' && sched.length > 100 && !undoc.length, '1 CAMS.md: a source off by default says so in «Sources (v1)» and in «Schedule and network» (it_bz)', offSrc.join() + ' | ' + undoc.join());
    const catFile = process.env.CAMS_CATALOG;
    if (catFile && fs.existsSync(catFile)) {
        const cat = JSON.parse(fs.readFileSync(catFile, 'utf8')).filter((c) => c.iso2);
        ok(cat.every((c) => S.BY_CC[c.iso2] && S.BY_CC[c.iso2].mode === c.suggested_mode), '1 the modes against the catalog file itself (CAMS_CATALOG)');
    } else skip('1 the catalog file itself (set CAMS_CATALOG=.../catalog.json)');
}

/* ======================= 2. the pack ======================= */

function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** n synthetic records in the given countries (in memory only). */
function synth(n, ccs, seed) {
    const r = rng(seed);
    const out = [];
    for (let i = 0; i < n; i++) {
        const cc = ccs[i % ccs.length];
        const b = S.BY_CC[cc].bbox;
        const lat = G.r6(b[0] + r() * (b[2] - b[0])), lon = G.r6(b[1] + r() * (b[3] - b[1]));
        const t = r();
        const type = t < 0.8 ? 'fixed' : t < 0.9 ? 'red_light' : t < 0.95 ? 'average_section' : 'zone';
        const rec = { id: 'syn:' + cc + i, lat, lon, type, maxspeed: [0, 30, 40, 50, 60, 70, 80, 90, 100, 110, 130][Math.floor(r() * 11)], bearing: r() < 0.3 ? null : Math.floor(r() * 360),
            bidir: r() < 0.1, country: cc, confidence: 0.4 + r() * 0.6, len: type === 'zone' ? 2000 : 0 };
        if (type === 'average_section') {
            const e = G.dest(lat, lon, rec.bearing || 0, 1000 + r() * 9000);
            rec.section = { end_lat: G.r6(e[0]), end_lon: G.r6(e[1]), len_m: Math.round(1000 + r() * 9000), unofficial: r() < 0.2, corridor: r() < 0.2 ? 'A1-N:f' : null, ord: r() < 0.2 ? Math.floor(r() * 12) : null };
        }
        out.push(rec);
    }
    return out;
}
const HDR = (set, extra) => Object.assign({ set, serial: 7, built: '2026-12-16T10:00:00.000Z', attr: '© OpenStreetMap contributors, ODbL', lic: [['osm', 'ODbL-1.0', '© OpenStreetMap contributors, ODbL']], cc: { RS: ['warn', 0], NO: ['warn', 1], DE: ['off', 0] } }, extra || {});

async function checkPack() {
    const recs = [
        { id: 'osm:n7777750241', lat: 44.814935, lon: 20.45028, type: 'fixed', maxspeed: 50, bearing: 86, bidir: false, country: 'RS', confidence: 0.9 },
        { id: 'osm:n7777750242', lat: 44.815034, lon: 20.450397, type: 'fixed', maxspeed: 50, bearing: 266, bidir: false, country: 'RS', confidence: 0.9 },
        { id: 'osm:n13073401985', lat: 44.816161, lon: 20.461039, type: 'red_light', maxspeed: 30, bearing: null, bidir: true, country: 'RS', confidence: 0.6 },
        { id: 'rst:A1-N-0-f', lat: 45.0065, lon: 20.2013, type: 'average_section', maxspeed: 130, bearing: 330, bidir: false, country: 'RS', confidence: 0.4,
            section: { end_lat: 45.0697, end_lon: 20.148, len_m: 8124, unofficial: true, corridor: 'A1-N:f', ord: 0 } },
        { id: 'no:78774532', lat: 61.550591, lon: 5.687338, type: 'fixed', maxspeed: 0, bearing: null, bidir: false, country: 'NO', confidence: 0.95 },
        { id: 'fi:73', lat: 66.00431, lon: 24.700383, type: 'zone', maxspeed: 0, bearing: null, bidir: false, country: 'FI', confidence: 0.5, len: 2000 }
    ];
    const obj = P.encode(recs, HDR('rs'));
    const d = P.decode(JSON.parse(JSON.stringify(obj)));
    const byK = {};
    for (let i = 0; i < d.n; i++) byK[d.k[i]] = i;
    const good = d.ok && d.n === 6 && recs.every((r) => {
        const i = byK[P.key31(r.id)];
        return i !== undefined && Math.abs(d.lat[i] - r.lat) < 0.6e-5 && Math.abs(d.lon[i] - r.lon) < 0.6e-5 && d.type[i] === r.type && d.lim[i] === r.maxspeed &&
            d.brg[i] === (r.bearing === null ? -1 : r.bearing) && d.bi[i] === (r.bidir ? 1 : 0) && d.cc[i] === r.country && d.q[i] === P.qLevel(r.confidence) && d.len[i] === (r.section ? r.section.len_m : (r.len || 0));
    });
    ok(good, '2 encode -> decode: every field of every row back (1e-5 degrees)', JSON.stringify(d).slice(0, 300));
    const si = byK[P.key31('rst:A1-N-0-f')];
    const sec = d.sec[si];
    ok(sec && Math.abs(sec.end_lat - 45.0697) < 1e-5 && sec.len_m === 8124 && sec.unofficial === true && sec.corridor === 'A1-N:f' && sec.ord === 0 && Object.keys(d.sec).length === 1,
        '2 the section of a row: end, length, unofficial, corridor, order', JSON.stringify(sec));
    ok(d.meta.cc.NO.mobile === false && d.meta.cc.RS.mobile === true && d.meta.cc.DE.mode === 'off' && d.meta.set === 'rs' && d.meta.serial === 7 && /OpenStreetMap/.test(d.meta.attr),
        '2 the header: countries with their modes and the no-mobile flag, set, serial, attribution');
    let sum = 0, deltasOk = true;
    obj.lat.forEach((v, i) => { if (i && v < 0) deltasOk = false; sum += v; });
    ok(deltasOk && obj.lat[0] === Math.round(d.lat[0] * 1e5) && sum === Math.round(d.lat[d.n - 1] * 1e5), '2 lat/lon: the first value absolute, then differences (lat sorted, so never negative)');
    const shuffled = recs.slice().reverse();
    ok(JSON.stringify(P.encode(shuffled, HDR('rs'))) === JSON.stringify(obj), '2 the same records in another order -> the same pack (deterministic)');
    const gz1 = zlib.gzipSync(Buffer.from(JSON.stringify(obj)), { level: 9 }), gz2 = zlib.gzipSync(Buffer.from(JSON.stringify(P.encode(shuffled, HDR('rs')))), { level: 9 });
    ok(gz1.equals(gz2), '2 ... and the same gzip bytes');
    const bad = (mut, want, name) => { const o = JSON.parse(JSON.stringify(obj)); mut(o); const r = P.decode(o); ok(!r.ok && r.error === want, '2 decode refuses ' + name, r.error); };
    bad((o) => { o.v = 2; }, 'version', 'another version');
    bad((o) => { o.t.pop(); }, 'length:t', 'a column of another length');
    bad((o) => { o.brg[0] = 400; }, 'range:brg', 'a bearing over 359');
    bad((o) => { o.c[1] = 9; }, 'range:c', 'a country index out of range');
    bad((o) => { o.lat[1] = -5; }, 'range:lat', 'rows out of order');
    bad((o) => { o.sec[0][0] = 0; }, 'sec', 'a section on a row that is not a section');
    bad((o) => { o.n = 'x'; }, 'header', 'a header that is not right');
    bad((o) => { o.lim[2] = 1.5; }, 'range:lim', 'a number that is not whole');
    ok(!P.decode(null).ok && !P.decode([1]).ok && !P.decode('x').ok, '2 decode never throws: null, an array, a string');
    ok(P.key31('osm:n1') === P.key31('osm:n1') && P.key31('osm:n1') !== P.key31('osm:n2') && P.key31('x'.repeat(500)) <= 0x7fffffff && P.key31('a') >= 0, '2 the key: 31-bit FNV-1a, stable');
    ok(P.qLevel(0.4) === 0 && P.qLevel(0.45) === 1 && P.qLevel(0.69) === 1 && P.qLevel(0.7) === 2 && P.qLevel(0.95) === 3 && P.qLevel(1) === 3, '2 q: 0 / 1 / 2 / 3 at 0.45, 0.7, 0.95');
    // sizes (synthetic, in memory only)
    const size = (recsN, set) => zlib.gzipSync(Buffer.from(JSON.stringify(P.encode(recsN, HDR(set)))), { level: 9 }).length;
    const rs = size(synth(500, ['RS'], 1), 'rs');
    const balk = size(synth(6000, S.BALKANS, 2), 'balkans');
    const eu = size(synth(60000, S.COUNTRIES.filter((c) => c.mode !== 'off').map((c) => c.cc), 3), 'europe');
    info('2 pack sizes (synthetic): rs 500 -> ' + rs + ' B, balkans 6000 -> ' + balk + ' B, europe 60000 -> ' + eu + ' B');
    ok(rs <= 8 * 1024, '2 rs with 500 cameras <= 8 KB', rs);
    ok(balk <= 96 * 1024, '2 balkans with 6 000 <= 96 KB', balk);
    ok(eu <= 1.5 * 1048576 && eu <= 2 * 1048576, '2 europe with 60 000 <= 1.5 MiB (any set <= 2 MiB)', eu);
    // gunzipCapped
    const gc = (buf, max) => new Promise((resolve) => P.gunzipCapped(buf, max, (e, out) => resolve({ e, out })));
    const plain = Buffer.from(JSON.stringify(obj));
    let r = await gc(zlib.gzipSync(plain), 1048576);
    ok(!r.e && r.out.equals(plain), '2 gunzipCapped: the pack back');
    r = await gc(zlib.gzipSync(Buffer.alloc(5 * 1048576)), 1048576);
    ok(r.e && r.e.code === 'too_big', '2 gunzipCapped: over the cap -> too_big (a gzip bomb never whole in memory)', r.e && r.e.code);
    r = await gc(Buffer.from('not gzip at all'), 1048576);
    ok(r.e && r.e.code === 'not_gzip', '2 gunzipCapped: not gzip -> not_gzip', r.e && r.e.code);
    // ES2017 and Node 8
    const es = cp.spawnSync(process.execPath, [path.join(ROOT, 'tools', 'es2017_check.js'), path.join(ROOT, 'shared', 'cams_pack.js')], { encoding: 'utf8', timeout: 60000 });
    ok(es.status === 0, '2 es2017_check passes shared/cams_pack.js', (es.stdout || '').split('\n').filter((l) => /FAIL/.test(l)).join(' | '));
    const dock = cp.spawnSync('docker', ['image', 'inspect', 'node:8.16.2-alpine'], { encoding: 'utf8', timeout: 30000 });
    if (dock.status !== 0) { skip('2 decode under node:8.16.2-alpine (no docker or no image)'); return; }
    const t = tmpDir();
    fs.writeFileSync(path.join(t, 'pack.json.gz'), gz1);
    fs.copyFileSync(path.join(ROOT, 'shared', 'cams_pack.js'), path.join(t, 'cams_pack.js'));
    fs.writeFileSync(path.join(t, 'run.js'), "'use strict';const P=require('./cams_pack');const fs=require('fs');\n" +
        "P.gunzipCapped(fs.readFileSync(__dirname+'/pack.json.gz'),1048576,(e,out)=>{if(e){console.log('ERR '+e.code);return;}const d=P.decode(JSON.parse(out.toString('utf8')));\n" +
        "P.gunzipCapped(require('zlib').gzipSync(Buffer.alloc(3*1048576)),1048576,(e2)=>{console.log(JSON.stringify({ok:d.ok,n:d.n,node:process.version,cap:e2&&e2.code,k:d.k[0],sec:Object.keys(d.sec).length}));});});\n");
    fs.chmodSync(t, 0o755);
    ['pack.json.gz', 'cams_pack.js', 'run.js'].forEach((f) => fs.chmodSync(path.join(t, f), 0o644));
    const run = cp.spawnSync('docker', ['run', '--rm', '--pull', 'never', '--network', 'none', '-v', t + ':/w:ro', 'node:8.16.2-alpine', 'node', '/w/run.js'], { encoding: 'utf8', timeout: 120000 });
    let o = null;
    try { o = JSON.parse(String(run.stdout).trim().split('\n').pop()); } catch (e) { o = null; }
    ok(o && o.ok && o.n === 6 && o.node === 'v8.16.2' && o.cap === 'too_big' && o.k === d.k[0] && o.sec === 1, '2 node:8.16.2-alpine: gunzipCapped + decode read the pack, the cap holds', (run.stdout || '') + (run.stderr || '').slice(-200));
}

/* ======================= 3. OpenStreetMap ======================= */

function checkOsm() {
    const j = fxj('osm/rules.json');
    const r = OSM.parse(j, { cc: 'RS', now: NOW0, fetched: TODAY });
    const by = {};
    r.records.forEach((x) => { by[x.id] = x; });
    const g = (id) => by['osm:' + id] || {};
    ok(r.errors === 0 && r.dropped === 5 && r.records.length === 22, '3 rules.json: 22 records, the 5 kinds that are not cameras dropped, no error', r.records.length + ' ' + r.errors + ' ' + r.dropped);
    ok(g('n9000001').bearing === 90 && !g('n9000001').bidir, '3 direction "90" -> 90');
    ok(g('n9000002').bearing === 45, '3 direction "NE" -> 45');
    ok(g('n9000003').bearing === 45 && g('n9000003').bidir === true, '3 direction "45;225" -> both ways on the 45 axis');
    ok(g('n9000004').bearing === null && g('n9000004').bidir === true, '3 direction "both" -> both ways, no bearing');
    const w1 = j.elements.find((e) => e.id === 800000001).geometry;
    const fwd = G.norm(G.bearing(w1[1].lat, w1[1].lon, w1[2].lat, w1[2].lon)), back = G.norm(G.bearing(w1[2].lat, w1[2].lon, w1[3].lat, w1[3].lon) + 180);
    ok(g('n9000005').bearing === fwd && g('n9000006').bearing === back, '3 forward / backward -> the parent way\'s bearing at the node (+180)', g('n9000005').bearing + '/' + fwd + ' ' + g('n9000006').bearing + '/' + back);
    ok(g('n9000007').bearing === null && g('n9000007').bidir === false, '3 no direction -> unknown');
    ok(g('n9000008').maxspeed === 48, '3 maxspeed "30 mph" -> 48 km/h');
    ok(g('n9000009').maxspeed === 0 && g('n9000009').maxspeed_raw === 'RS:urban', '3 maxspeed "RS:urban" -> 0 with maxspeed_raw');
    ok(g('n9000012').maxspeed === 50 && g('n9000012').maxspeed_raw === '30 @ (07:00-17:00)', '3 maxspeed:conditional kept raw');
    ok(g('n9000010').maxspeed === 100 && g('n9000010').road === 'fast', '3 no limit on the node -> the parent way\'s; a motorway parent -> road fast');
    ok(g('n9000011').road === 'other' && g('n9000011').maxspeed === 0 && g('n9000001').road === null, '3 a residential parent -> road other; no parent -> null');
    ok(g('n9000013').type === 'mobile_zone' && g('n9000014').type === 'mobile_zone', '3 mobile=yes and speed_camera=mobile -> mobile_zone');
    const rel1 = j.elements.find((e) => e.id === 700000001);
    const f = rel1.members[0], dv = rel1.members[1];
    ok(g('n9000015').type === 'red_light' && g('n9000015').maxspeed === 60 && g('n9000015').bearing === G.norm(G.bearing(f.lat, f.lon, dv.lat, dv.lon)),
        '3 traffic_signals relation -> red_light at its device, the bearing from -> device, the relation\'s limit when the node has none');
    ok(g('n9000016').type === 'fixed' && g('n9000016').maxspeed === 70 && g('n9000016').bidir === false && typeof g('n9000016').bearing === 'number',
        '3 a maxspeed relation gives its device a direction (from -> device); the node\'s own limit first');
    ok(r.records.filter((x) => x.id === 'osm:n9000016').length === 1 && !by['osm:r700000002'] && !by['osm:r700000009'], '3 a camera node that is a relation\'s device (twice) is one record');
    ok(g('n9000019').type === 'red_light' && g('n9000019').maxspeed === 50, '3 "maxspeed;traffic_signals" -> red_light with its limit');
    ok(g('r700000005').type === 'fixed' && g('r700000005').maxspeed === 70 && typeof g('r700000005').bearing === 'number', '3 a maxspeed relation without a device -> the camera at "to", bearing from -> to');
    const s3 = g('r700000003');
    const rel3 = j.elements.find((e) => e.id === 700000003);
    let len3 = 0;
    rel3.members.filter((m) => m.role === 'section').forEach((m) => { len3 += G.lineLen(m.geometry.map((x) => [x.lat, x.lon])); });
    ok(s3.type === 'average_section' && s3.section && Math.abs(s3.section.len_m - len3) <= 1 && s3.maxspeed === 80 && s3.section.line.length <= 32 && s3.section.line.length >= 2 &&
        s3.lat === G.r6(rel3.members[0].lat), '3 average_speed: one section from "from" to "to", its length the sum of the section ways, at most 32 points', JSON.stringify(s3.section && s3.section.len_m) + ' ' + len3);
    ok(g('r700000004').type === 'average_section' && Math.abs(g('r700000004').section.len_m - 900) <= 2, '3 ... without section ways: the straight line', g('r700000004').section && g('r700000004').section.len_m);
    ok(g('n9000001').edited === '2026-10-12' && g('r700000003').edited === '2026-05-05', '3 the date of the last edit from timestamp');
    const out = JSON.stringify(r.records);
    ok(out.indexOf('someone') < 0 && out.indexOf('"uid"') < 0 && out.indexOf('"user"') < 0 && out.indexOf('changeset') < 0, '3 user, uid and changeset are never kept');
    ok(g('n9000001').conf === 0.9 && g('n9000007').conf === 0.7 && g('n9000002').conf === 0.8, '3 confidence: 0.6 + recent edit + limit + direction, at most 0.9');
    // the real samples
    const bg = OSM.parse(fxj('osm/rs_belgrade.json'), { cc: 'RS', now: NOW0 });
    const a = bg.records.find((x) => x.id === 'osm:n7777750241'), b = bg.records.find((x) => x.id === 'osm:n7777750242');
    ok(bg.records.length === 11 && a && b && G.angDiff(a.bearing, b.bearing) > 170 && G.dist(a.lat, a.lon, b.lat, b.lon) < 20, '3 Belgrade sample: 11 cameras; the pair 15 m apart faces opposite ways', bg.records.length);
    const hr = OSM.parse(fxj('osm/hr_zagreb.json'), { cc: 'HR', now: NOW0 });
    ok(hr.records.length === 2 && hr.records.every((x) => typeof x.bearing === 'number'), '3 Zagreb sample: 4 maxspeed relations on 2 cameras -> 2 records with directions', hr.records.length);
    const av = OSM.parse(fxj('osm/avg_section.json'), { cc: 'CZ', now: NOW0 });
    ok(av.records.filter((x) => x.type === 'average_section').length === 1 && av.records.length === 3, '3 average-speed sample: the section and its 2 device cameras', av.records.length);
    const hu = OSM.parse(fxj('osm/hu_toll.json'), { cc: 'HU', now: NOW0 });
    ok(hu.records.length === 1 && hu.dropped === 2, '3 Hungarian sample: 2 toll gantries dropped, 1 camera', hu.records.length + ' ' + hu.dropped);
    const tl = OSM.parse(fxj('osm/rs_tolls.json'), { cc: 'RS', now: NOW0 });
    ok(tl.records.length === 0 && tl.tolls.length === 156 && tl.area === true, '3 Serbian toll booths: 156 plazas (nodes and ways), no camera', tl.tolls.length);
    const q = OSM.query(S.BY_CC.RS, { tolls: true });
    ok(/area\["ISO3166-1"="RS"\]\["admin_level"="2"\]/.test(q) && /ISO3166-1:alpha2/.test(q) && /\.a out ids/.test(q) && /out meta/.test(q) &&
        /way\(bn\.c\)\["highway"\]->\.w;way\(bn\.f\)\["highway"\]->\.g;\(\.w; - \.g;\);out body;\.g out geom;/.test(q) &&
        /enforcement"~"maxspeed\|average_speed\|traffic_signals"/.test(q) && /out geom meta/.test(q) && /toll_booth/.test(q) && /\[timeout:300\]/.test(q), '3 the query: area by code (or alpha2), its id printed, cameras meta, parent roads, relations, toll booths for Serbia');
    ok(!/toll_booth/.test(OSM.query(S.BY_CC.HR, {})) && /\(41\.19,19\.64,70,60\)/.test(OSM.query(S.BY_CC.RU, {})), '3 ... no toll booths elsewhere; Russia clipped to its European bbox (lon <= 60)');
    ok(OSM.badAnswer({ elements: [] }) === 'no_area' && OSM.badAnswer({ remark: 'runtime error: Query timed out', elements: [AREA] }) === 'remark' && OSM.badAnswer('x') === 'not_json' &&
        OSM.badAnswer({ elements: [AREA] }) === null, '3 a good answer: JSON, elements, the area, no runtime error');
    // the parent roads: geometry only for forward / backward cameras (review O-1 of 17.12.2026)
    ok(/\(node\.c\["direction"~"forward\|backward",i\];node\.c\["camera:direction"~"forward\|backward",i\];\)->\.f;/.test(q) && !/way\(bn\.c\)\["highway"\];out geom/.test(q),
        '3 the query: the parent roads out body (tags and node ids), out geom only for the roads of forward / backward cameras (review O-1)', q);
    const noGeom = JSON.parse(JSON.stringify(fxj('osm/rs_belgrade.json')));
    noGeom.elements.forEach((e) => { if (e.type === 'way') { delete e.geometry; delete e.bounds; } });
    const withG = OSM.parse(fxj('osm/rs_belgrade.json'), { cc: 'RS', now: NOW0 }).records, bodyOnly = OSM.parse(noGeom, { cc: 'RS', now: NOW0 }).records;
    const sameBut = (a, b) => a.length === b.length && a.every((x, i) => x.id === b[i].id && x.road === b[i].road && x.maxspeed === b[i].maxspeed && x.type === b[i].type);
    ok(sameBut(withG, bodyOnly) && withG.some((x) => x.road), '3 ... the parse needs no geometry for the road type and the limit (the same records from out body)');
    // a camera with relations from both sides (review D-1): the Croatian import gives each camera a pair, 125/305
    const hp = OSM.parse(fxj('osm/hr_pairs.json'), { cc: 'HR', now: NOW0 });
    const solin = hp.records.find((x) => x.id === 'osm:n2521418628');
    ok(solin && solin.bidir === true && solin.bearing === 125 && solin.maxspeed === 100,
        '3 a camera that is the device of five maxspeed relations from both sides (Solin, HR: 125, 305, 125, 305, 125): both ways on the first\'s axis, not one way (review D-1)', JSON.stringify(solin && [solin.bearing, solin.bidir]));
    ok(OSM.relDirection([90, 95, 85]).bearing === 90 && OSM.relDirection([90, 95]).bidir === false && OSM.relDirection([10, 190]).bidir === true && OSM.relDirection([10, 190]).bearing === 10 &&
        OSM.relDirection([90, 160]).bearing === null && OSM.relDirection([0, 180, 90]).bearing === null && OSM.relDirection([0, 180, 90]).bidir === false,
        '3 relations\' directions: all within 45 degrees -> that one; opposite -> both ways on the first\'s axis; 45..135 apart -> unknown');
    // too short to be a section; a corridor of gantries (review D-5)
    const barban = hp.records.find((x) => x.id === 'osm:r14585198'), barbanDev = hp.records.find((x) => x.id === 'osm:n9959070544');
    ok(!barban && barbanDev && barbanDev.type === 'fixed' && hp.dropped === 1 && hp.errors === 0, '3 an average_speed relation 12 m long (from, device, to: Barban, HR): no section, its device camera stays a point (review D-5)', hp.dropped);
    const vil = OSM.parse(fxj('osm/be_vilvoorde.json'), { cc: 'BE', now: NOW0 });
    ok(vil.records.length === 1 && vil.records[0].id === 'osm:n12538967173' && vil.records[0].type === 'fixed' && vil.dropped === 1, '3 ... 8 m (from and device, no to: Vilvoorde, BE): no section, the camera stays', JSON.stringify(vil.records.map((x) => x.id)));
    const rsm = OSM.parse(fxj('osm/rs_more.json'), { cc: 'RS', now: NOW0 });
    ok(!rsm.records.some((x) => x.type === 'average_section') && rsm.errors === 1, '3 a corridor relation (A1 Belgrade-Niš: 17 to, 16 device) is no section: counted in errors (rs_toll makes Serbia\'s sections)', rsm.errors);
    // a camera at traffic lights tagged on the node only (review D-9)
    ok(rsm.records.filter((x) => /^osm:n1332405724[78]$/.test(x.id) && x.type === 'red_light' && x.maxspeed === 50 && typeof x.bearing === 'number').length === 2,
        '3 a camera node with enforcement=traffic_signals and no relation (Serbia): red_light, with its limit and direction (review D-9)', JSON.stringify(rsm.records.map((x) => [x.id, x.type])));
}

/* ======================= 4. the feeds ======================= */

async function checkFeeds() {
    const ctx = { now: NOW0, fetched: TODAY, lifetimeH: 24 };
    const types = (r) => { const t = {}; r.records.forEach((x) => { t[x.type] = (t[x.type] || 0) + 1; }); return t; };
    const pl = AD.pl_canard.parse({ csv: fx('pl_canard/sample.csv'), created: '2026-11-19T13:27:05Z' }, ctx);
    const plt = types(pl);
    ok(pl.records.length === 14 && plt.fixed === 6 && plt.red_light === 2 && plt.average_section === 6 && pl.dropped === 1 && pl.errors === 0,
        '4 pl_canard: 6 points, 2 red lights, 3 sections both ways, the level crossing dropped', JSON.stringify(plt) + ' ' + pl.dropped);
    const sec = pl.records.find((x) => /-pt$/.test(x.id)), back = pl.records.find((x) => x.id === sec.id.replace(/-pt$/, '-tp'));
    ok(sec && back && sec.section.len_m > 1000 && G.dist(sec.lat, sec.lon, back.section.end_lat, back.section.end_lon) < 1 && G.angDiff(sec.bearing, back.bearing) > 170 && sec.conf === 0.9 && sec.country === 'PL',
        '4 pl_canard: a section from its start to its end and back, the lengths of the file, CC0 official 0.9');
    let tdText = '';
    try { tdText = new TextDecoder('windows-1250').decode(fx('pl_canard/sample.csv')); } catch (e) { tdText = ''; }
    const own = U.cp1250(fx('pl_canard/sample.csv'));
    ok(/ŚLĄSKIE|DOLNOŚLĄSKIE/.test(own) && (!tdText || tdText === own), '4 cp1250 without ICU: the same text as TextDecoder (Polish letters)', tdText ? 'compared' : 'no TextDecoder');
    const fr = AD.fr_radars.parse({ csv: fx('fr_radars/sample.csv'), modified: '2025-12-30T13:42:47Z' }, ctx);
    ok(fr.records.length === 14 && types(fr).red_light === 2 && fr.dropped === 2 && fr.errors === 0 && fr.records.filter((x) => x.maxspeed > 0).length === 12 && fr.records.every((x) => /^fr:[A-Z0-9]+$/.test(x.id)),
        '4 fr_radars: Latin-1 header read, ETFR red light, ETPN dropped, VMA limits', JSON.stringify(types(fr)));
    const frUtf = AD.fr_radars.parse({ csv: Buffer.from(fx('fr_radars/sample.csv').toString('latin1'), 'utf8') }, ctx);
    ok(frUtf.records.length === 14, '4 fr_radars: the same file in UTF-8 reads the same');
    const pages1 = fxj('no_nvdb/162_page1.json').objekter.concat(fxj('no_nvdb/162_page2.json').objekter);
    const no = AD.no_nvdb.parse({ points: pages1, sections: fxj('no_nvdb/823.json').objekter }, ctx);
    ok(no.records.length === 7 && types(no).fixed === 5 && types(no).average_section === 2 && no.records.every((x) => x.lat > 57 && x.lat < 72 && x.lon > 4 && x.lon < 32),
        '4 no_nvdb: 5 points and 2 sections, latitude first in srid 4326', JSON.stringify(types(no)));
    // MULTILINESTRING sections and sections cut into pieces (review D-3)
    const nm = AD.no_nvdb.parse({ points: [], sections: fxj('no_nvdb/823_multi.json').objekter }, ctx);
    const nb = {};
    nm.records.forEach((x) => { nb[x.id] = x; });
    const near = (r, lat, lon) => r && G.dist(r.lat, r.lon, lat, lon) < 1;
    const nearEnd = (r, lat, lon) => r && G.dist(r.section.end_lat, r.section.end_lon, lat, lon) < 1;
    ok(nm.errors === 0 && nb['no:1015215349'] && Math.abs(nb['no:1015215349'].section.len_m - 19414) <= 2 && nb['no:1015221364'] && Math.abs(nb['no:1015221364'].section.len_m - 8234) <= 2,
        '4 no_nvdb: MULTILINESTRING sections taken whole (Lærdalstunnelen 19.4 km, its 3 parts in order; Bømlafjordtunnelen 8.2 km, its 2 parts in reverse order: review D-3)',
        JSON.stringify(nm.records.map((x) => [x.id, x.section.len_m])) + ' errors ' + nm.errors);
    const s2 = nb['no:373983116'], s3 = nb['no:373983119'];
    ok(nm.records.length === 4 && s2 && Math.abs(s2.section.len_m - 4033) <= 2 && near(s2, 62.22002267, 5.90200295) && nearEnd(s2, 62.21706808, 5.97923293) &&
        s3 && Math.abs(s3.section.len_m - 2335) <= 2 && near(s3, 62.21780162, 5.94706451) && nearEnd(s3, 62.2199045, 5.90249851) && nm.records.every((x) => x.section.len_m >= 200),
        '4 no_nvdb: the pieces of one section (Eiksund S2: 36 + 2328 + 1669 m, Med; S3: 7 + 2328 m, Mot) -> one section each in driving order, none of 7 or 36 m', JSON.stringify(nm.records.map((x) => [x.id, x.section.len_m])));
    ok(JSON.stringify(AD.no_nvdb.wktParts('MULTILINESTRING Z ((60 7 1, 60.1 7 2), (60.1 7 2, 60.2 7 3))')) === '[[[60,7],[60.1,7]],[[60.1,7],[60.2,7]]]' && AD.no_nvdb.wktParts('MULTILINESTRING ((60 7, 60.1 7), junk') === null &&
        AD.no_nvdb.wkt('LINESTRING Z (60 7 1, 60.1 7 2)').length === 2, '4 no_nvdb: WKT POINT, LINESTRING and MULTILINESTRING (Z), broken text refused');
    const lu = AD.lu_radar.parse({ geo: fxj('lu_radar/sample.geojson') }, ctx);
    ok(lu.records.length === 8 && types(lu).average_section === 2 && lu.records.filter((x) => x.section).every((x) => x.section.line.length <= 32), '4 lu_radar: 6 points, 2 lines as sections');
    const be = AD.be_bxl.parse({ points: fxj('be_bxl/speedcameras.geojson'), sections: fxj('be_bxl/controletrajet.geojson') }, ctx);
    ok(be.records.length === 9 && types(be).average_section === 3 && be.records.filter((x) => x.section).every((x) => x.maxspeed === 50), '4 be_bxl: 6 cameras, 3 sections with their limit', JSON.stringify(types(be)));
    const empty = AD.it_bz.parse({ geo: fxj('it_bz/speedchecks.geojson') }, ctx);
    const it = AD.it_bz.parse({ geo: fxj('it_bz/speedchecks_hand.geojson') }, ctx);
    ok(empty.records.length === 0 && empty.errors === 0 && it.records.length === 2 && it.errors === 1 && it.records.every((x) => x.type === 'mobile_zone' && x.expires > NOW0 && x.expires <= NOW0 + 24 * 3600000),
        '4 it_bz: the real (empty) answer, the handwritten features -> mobile zones expiring within 24 h, a feature without geometry an error');
    const fi = AD.fi_vayla.parse({ features: fxj('fi_vayla/signs.json').features }, ctx);
    ok(fi.records.length === 6 && fi.records.every((x) => x.type === 'zone' && x.conf === 0.5 && x.zone_len_m === 2000), '4 fi_vayla: signs -> zones of 2 km, confidence 0.5');
    // broken input never throws
    const junk = [null, undefined, {}, { csv: Buffer.from('\x00\xff;;;\n1;2') }, { geo: 'x' }, { points: [{}], sections: [null] }, { features: [{ geometry: { type: 'Point', coordinates: ['a', 'b'] } }] }];
    let threw = 0, errs = 0;
    Object.keys(AD).forEach((id) => junk.forEach((x) => { try { const r = AD[id].parse(x, ctx); if (r.errors > 0 || r.records.length === 0) errs++; } catch (e) { threw++; } }));
    ok(!threw && errs === Object.keys(AD).length * junk.length, '4 broken input: counted in errors, never a throw', threw + ' threw');
    // the portals' resource lookup
    const api = fxj('pl_canard/api_resources.json');
    const p = AD.pl_canard.pick(api);
    ok(p && /3020728/.test(p.url) && p.created === '2026-11-19T13:27:05Z', '4 pl_canard: the newest CSV titled "...urządzeń rejestrujących w tym ich lokalizacji" of the API answer', p && p.url);
    const api2 = JSON.parse(JSON.stringify(api));
    api2.data.forEach((r) => { r.attributes.download_url = 'https://evil.example/x.csv'; r.attributes.link = 'https://evil.example/x.csv'; });
    ok(AD.pl_canard.pick(api2) === null, '4 pl_canard: a resource on another host is not taken');
    const fapi = fxj('fr_radars/api_dataset.json');
    const fp = AD.fr_radars.pick(fapi);
    ok(fp && /12-2025\.csv$/.test(fp.url), '4 fr_radars: the newest CSV of the dataset', fp && fp.url);
    // NVDB and Väylä paging through a fake server
    const clock = { now: NOW0 };
    const feeds = await feedServer(() => clock.now);
    const net = NET.make({ now: () => clock.now, sleep: async (ms) => { clock.now += ms; }, version: '0.0.0', allowHttpLocal: true });
    const get = async (u, o) => { const r = await net.request(u, Object.assign({ kind: 'other' }, o || {})); if (r.status !== 200) throw Object.assign(new Error('http'), { code: 'http_' + r.status }); return r; };
    const raw = await AD.no_nvdb.fetch({ urls: feeds.urls.no_nvdb, get, now: NOW0 });
    const hits = feeds.hits.map((h) => h.url);
    ok(raw.points.length === 5 && raw.sections.length === 2 && hits.join(' ') === '/no/162 /no/162p2 /no/823', '4 no_nvdb: pages by neste until a short page; a neste on another host not followed', hits.join(' '));
    ok(feeds.hits.every((h) => h.xclient === 'catrec-cams'), '4 no_nvdb: X-Client: catrec-cams on every request');
    const rawFi = await AD.fi_vayla.fetch({ urls: feeds.urls.fi_vayla, get, now: NOW0 });
    ok(rawFi.features.length === 6 && feeds.hits.slice(-2).map((h) => h.url).join(' ') === '/fi /fi2', '4 fi_vayla: pages by the "next" link');
    const rawPl = await AD.pl_canard.fetch({ urls: feeds.urls.pl_canard, get, now: NOW0, allowLocal: true });
    ok(rawPl.csv.length === fx('pl_canard/sample.csv').length && rawPl.created === '2026-11-19T13:27:05Z', '4 pl_canard: the API, then the file it names');
    await feeds.close();
    // the Serbian toll sections
    const b = RST.build(tl(), TODAY);
    ok(b.perCorridor['A1-S'] === 29 && b.perCorridor['A1-N'] === 12 && b.perCorridor.A3 === 5 && b.perCorridor.A2 === 5 && b.records.length === 102 && !b.warnings.length,
        '4 rs_toll: 29 + 12 + 5 + 5 sections per direction from the 2026 plazas', JSON.stringify(b.perCorridor));
    const f0 = b.records.filter((x) => x.section.corridor === 'A1-N:f').sort((x, y) => x.section.ord - y.section.ord);
    const b0 = b.records.filter((x) => x.section.corridor === 'A1-N:b').sort((x, y) => x.section.ord - y.section.ord);
    ok(f0.length === 12 && b0.length === 12 && f0.every((x, i) => i === 0 || G.dist(f0[i - 1].section.end_lat, f0[i - 1].section.end_lon, x.lat, x.lon) < 1) &&
        b0.every((x, i) => i === 0 || G.dist(b0[i - 1].section.end_lat, b0[i - 1].section.end_lon, x.lat, x.lon) < 1) && b.records.every((x) => x.section.unofficial && x.conf === 0.4 && x.maxspeed === 130),
        '4 rs_toll: each direction chains by ord (one section\'s end is the next one\'s start), unofficial, 130, confidence 0.4');
    const less = tl().filter((t) => t.ref !== 'n1858788507');
    const b2 = RST.build(less, TODAY);
    ok(b2.perCorridor['A1-N'] === 10 && b2.warnings.length === 1 && b2.warnings[0].corridor === 'A1-N', '4 rs_toll: a plaza missing from OSM -> its two pairs skipped, a warning', JSON.stringify(b2.warnings));
}
const tl = () => OSM.parse(fxj('osm/rs_tolls.json'), { cc: 'RS', now: NOW0 }).tolls;

/* ======================= 5. merging ======================= */

function rec(o) {
    return Object.assign({ id: 'osm:n1', source: 'osm', ref: 'n1', lat: 44.814935, lon: 20.45028, type: 'fixed', maxspeed: 0, bearing: null, bidir: false, road: null, country: 'RS', edited: null, fetched: TODAY, conf: 0.6 }, o);
}
const mv = (r, brg, d) => { const p = G.dest(r.lat, r.lon, brg, d); return { lat: G.r6(p[0]), lon: G.r6(p[1]) }; };

function checkMerge() {
    const base = rec({ id: 'osm:n7777750241', ref: 'n7777750241', bearing: 86, maxspeed: 50, conf: 0.9 });
    const run = (list, o) => M.merge(list, Object.assign({ today: TODAY, seen: {} }, o || {})).records;
    let out = run([base, rec(Object.assign({ id: 'pl:X1', source: 'pl_canard', ref: 'X1', bearing: 90, conf: 0.9 }, mv(base, 86, 20)))]);
    ok(out.length === 1 && out[0].id === 'pl:X1' && out[0].src.length === 2 && out[0].confidence === 1 && out[0].maxspeed === 50 && out[0].licence.join(',') === 'CC0-1.0,ODbL-1.0',
        '5 the same camera from two sources (20 m, same direction): one record, the official one\'s id and place, the limit from OSM, +0.1 confidence', JSON.stringify(out.map((x) => [x.id, x.src.length, x.confidence])));
    const bg = OSM.parse(fxj('osm/rs_belgrade.json'), { cc: 'RS', now: NOW0 }).records;
    const a = bg.find((x) => x.id === 'osm:n7777750241'), b = bg.find((x) => x.id === 'osm:n7777750242');
    out = run([a, Object.assign({}, b, { source: 'pl_canard', id: 'pl:Y' })]);
    ok(out.length === 2, '5 opposite directions 15 m apart (the real Belgrade pair): two records, whatever the sources', out.length);
    out = run([rec({ bearing: 0 }), rec(Object.assign({ id: 'pl:Z', source: 'pl_canard', bearing: 180 }, mv(rec({}), 0, 1)))]);
    ok(out.length === 2, '5 opposite directions never merge, even 1 m apart');
    out = run([rec({ bearing: 10 }), rec(Object.assign({ id: 'pl:Z', source: 'pl_canard', bearing: 70 }, mv(rec({}), 0, 5)))]);
    const out2 = run([rec({ bearing: 10 }), rec(Object.assign({ id: 'pl:Z', source: 'pl_canard', bearing: 110 }, mv(rec({}), 0, 5)))]);
    ok(out.length === 2 && out2.length === 2, '5 45..135 degrees apart: not merged');
    out = run([rec({ bearing: 10 }), rec(Object.assign({ id: 'pl:Z', source: 'pl_canard', bearing: null }, mv(rec({}), 0, 25)))]);
    const outBi = run([rec({ bearing: 10 }), rec(Object.assign({ id: 'pl:Z', source: 'pl_canard', bidir: true }, mv(rec({}), 0, 25)))]);
    ok(out.length === 1 && outBi.length === 1 && out[0].bearing === 10, '5 an unknown or both-ways direction merges with a known one; the bearing kept');
    out = run([rec({ road: 'fast', bearing: 0 }), rec(Object.assign({ id: 'pl:Z', source: 'pl_canard', bearing: 0 }, mv(rec({}), 0, 45)))]);
    const slow = run([rec({ road: 'other', bearing: 0, maxspeed: 50 }), rec(Object.assign({ id: 'be:Z', source: 'be_bxl', bearing: 0 }, mv(rec({}), 0, 45)))]);
    const lim = run([rec({ road: 'other', bearing: 0, maxspeed: 100 }), rec(Object.assign({ id: 'it:Z', source: 'it_bz', bearing: 0 }, mv(rec({}), 0, 45)))]);
    ok(out.length === 1 && slow.length === 2 && lim.length === 1, '5 45 m apart: one camera on a motorway or at 100+, two on a 50 street (30 m)', out.length + ' ' + slow.length + ' ' + lim.length);
    out = run([rec({}), rec(Object.assign({ id: 'fr:1', source: 'fr_radars', country: 'FR' }, mv(rec({}), 90, 80)))]);
    const pl = run([rec({}), rec(Object.assign({ id: 'pl:1', source: 'pl_canard' }, mv(rec({}), 90, 80)))]);
    ok(out.length === 1 && pl.length === 2, '5 a source\'s own radius: France\'s coarse points merge at 80 m (100), Poland\'s do not (50)');
    out = run([rec({ type: 'fixed', maxspeed: 0 }), rec(Object.assign({ id: 'pl:R', source: 'pl_canard', type: 'red_light' }, mv(rec({}), 0, 10)))]);
    const out3 = run([rec({ type: 'red_light', maxspeed: 60 }), rec(Object.assign({ id: 'pl:R', source: 'pl_canard', type: 'fixed' }, mv(rec({}), 0, 10)))]);
    ok(out.length === 1 && out[0].type === 'red_light' && out3[0].type === 'red_light' && out3[0].maxspeed === 60, '5 fixed + red_light -> red_light, with the limit');
    out = run([rec({ maxspeed: 50, bearing: 80 }), rec(Object.assign({ id: 'pl:P', source: 'pl_canard', maxspeed: 0, bearing: null, conf: 0.9 }, mv(rec({}), 0, 8)))]);
    ok(out.length === 1 && out[0].id === 'pl:P' && out[0].maxspeed === 50 && out[0].bearing === 80 && out[0].lat === mv(rec({}), 0, 8).lat, '5 priorities: place and id from the official source, the limit and the bearing first known');
    const own = rec(Object.assign({ id: 'man:abcdef012345', source: 'own', ref: 'abcdef012345', conf: 1, maxspeed: 40 }, mv(rec({}), 0, 15)));
    out = run([rec({ maxspeed: 50 }), rec(Object.assign({ id: 'pl:P', source: 'pl_canard', conf: 0.9 }, mv(rec({}), 0, 5))), own]);
    ok(out.length === 1 && out[0].id === 'man:abcdef012345' && out[0].maxspeed === 40 && out[0].lat === own.lat && out[0].confidence === 1, '5 own beats every source: its place, id and limit');
    // a section and the cameras at its ends
    const s = rec({ id: 'osm:r1', ref: 'r1', type: 'average_section', bearing: 90, maxspeed: 80 });
    const e = mv(s, 90, 2000);
    s.section = { end_lat: e.lat, end_lon: e.lon, len_m: 2000, line: [[s.lat, s.lon], [e.lat, e.lon]], unofficial: false, corridor: null, ord: null };
    const atStart = rec(Object.assign({ id: 'osm:n2', ref: 'n2', bearing: 92 }, mv(s, 270, 30)));
    const atEndBack = rec(Object.assign({ id: 'osm:n3', ref: 'n3', bearing: 270 }, mv(rec(e), 90, 20)));
    out = run([s, atStart, atEndBack]);
    const sOut = out.find((x) => x.id === 'osm:r1');
    ok(out.length === 2 && sOut.src.some((x) => x.id === 'osm:n2' && x.folded) && out.some((x) => x.id === 'osm:n3'),
        '5 a camera 30 m before a section\'s start, same direction: folded into the section (in its src); one facing back at the end stays', out.map((x) => x.id).join(','));
    const s2 = Object.assign(rec({ id: 'pl:S', source: 'pl_canard', type: 'average_section', bearing: 91 }), mv(s, 0, 50));
    s2.section = Object.assign({}, s.section, mv(rec(e), 0, 60));
    s2.section.end_lat = mv(rec(e), 0, 60).lat; s2.section.end_lon = mv(rec(e), 0, 60).lon;
    const s3 = Object.assign({}, s2, { id: 'pl:S2', bearing: 271 });
    ok(run([s, s2]).length === 1 && run([s, s3]).length === 2, '5 sections: both ends within 100 m and the same direction merge; the other way does not');
    ok(run([rec({ type: 'zone' }), rec(Object.assign({ id: 'fi:1', source: 'fi_vayla', type: 'zone' }, mv(rec({}), 0, 150)))]).length === 1 &&
        run([rec({ type: 'mobile_zone' }), rec(Object.assign({ id: 'it:1', source: 'it_bz', type: 'mobile_zone' }, mv(rec({}), 0, 150)))]).length === 1 &&
        run([rec({ type: 'zone' }), rec(Object.assign({ id: 'it:1', source: 'it_bz', type: 'mobile_zone' }, mv(rec({}), 0, 50)))]).length === 2, '5 zones with zones and mobile zones with mobile zones within 200 m; not with each other');
    ok(run([rec({}), rec(Object.assign({ id: 'osm:n9' }, mv(rec({}), 0, 5)))]).length === 2, '5 two records of the same source are never merged with each other');
    // hiding, ids, dates
    out = run([rec({}), rec(Object.assign({ id: 'pl:P', source: 'pl_canard' }, mv(rec({}), 0, 5)))], { hides: [{ target: 'osm:n1', mark: 'mark-0001', at: NOW0 }] });
    ok(out.length === 1 && out[0].hidden && out[0].hidden.why === 'own_no' && out[0].hidden.mark === 'mark-0001', '5 "no camera here" accepted: the record hidden (by any of its sources\' ids)');
    const many = bg.concat(OSM.parse(fxj('osm/rules.json'), { cc: 'RS', now: NOW0 }).records);
    const i1 = run(many).map((x) => x.id).join(','), i2 = run(many.slice().reverse()).map((x) => x.id).join(',');
    ok(i1 === i2, '5 ids are stable: the same input in another order gives the same records');
    const seen = {};
    M.merge([rec({})], { today: '2026-12-10', seen });
    const later = M.merge([rec({ fetched: '2026-12-16' })], { today: '2026-12-16', seen }).records[0];
    ok(later.first_seen === '2026-12-10' && later.last_seen === '2026-12-16', '5 first_seen: our first date of the id; last_seen: its newest fetch', later.first_seen + ' ' + later.last_seen);
    // folding into a section: only its own devices or a camera facing its way; no direction: 15 m at most (review D-6)
    const sx = rec({ id: 'be:s9', source: 'be_bxl', ref: 's9', type: 'average_section', bearing: 90, maxspeed: 30 });
    const ex = mv(sx, 90, 1000);
    sx.section = { end_lat: ex.lat, end_lon: ex.lon, len_m: 1000, line: [[sx.lat, sx.lon], [ex.lat, ex.lon]], unofficial: false, corridor: null, ord: null };
    const side30 = rec(Object.assign({ id: 'osm:n21', ref: 'n21', maxspeed: 50 }, mv(sx, 0, 30)));
    const at10 = rec(Object.assign({ id: 'osm:n22', ref: 'n22' }, mv(rec(ex), 0, 10)));
    const both = rec(Object.assign({ id: 'osm:n23', ref: 'n23', bidir: true }, mv(sx, 180, 20)));
    const same = rec(Object.assign({ id: 'osm:n24', ref: 'n24', bearing: 95 }, mv(sx, 270, 40)));
    let fo = run([sx, side30, at10, both, same]);
    const fs9 = fo.find((x) => x.id === 'be:s9');
    ok(fo.length === 3 && fs9 && fs9.src.some((x) => x.id === 'osm:n22' && x.folded) && fs9.src.some((x) => x.id === 'osm:n24' && x.folded) && fo.some((x) => x.id === 'osm:n21') && fo.some((x) => x.id === 'osm:n23'),
        '5 folding: a camera of unknown direction 30 m from a section\'s start (another street: Brussels, Gatso on Av. Léopold III) stays; 10 m from its end it folds; one facing the section\'s way folds; a both-ways one stays (review D-6)',
        fo.map((x) => x.id).join(','));
    const osec = Object.assign({}, sx, { id: 'osm:r9', source: 'osm', ref: 'r9', devices: ['osm:n25'] });
    const dev = rec(Object.assign({ id: 'osm:n25', ref: 'n25', bearing: 270 }, mv(sx, 180, 40)));
    fo = run([osec, dev]);
    ok(fo.length === 1 && fo[0].src.some((x) => x.id === 'osm:n25' && x.folded), '5 ... a section\'s own device (its OSM relation) folds whatever way it faces');
    const tiny = Object.assign({}, sx, { id: 'be:s8', ref: 's8', section: Object.assign({}, sx.section, { len_m: 150 }) });
    ok(!run([tiny]).length && run([Object.assign({}, tiny, { id: 'man:abcdefabcdef', source: 'own', ref: 'abcdefabcdef' })]).length === 1, '5 a section under 200 m from a source is dropped; the owner\'s own stays (review D-5)');
    // the official points of Luxembourg and Brussels lie up to 71 m / 32 m off the OSM ones (review D-7)
    const luOff = AD.lu_radar.parse({ geo: fxj('lu_radar/pairs.geojson') }, { now: NOW0, fetched: TODAY }).records;
    const luOsm = OSM.parse(fxj('osm/lu_pairs.json'), { cc: 'LU', now: NOW0 }).records;
    const dists = luOff.map((x) => Math.round(Math.min.apply(null, luOsm.map((y) => G.dist(x.lat, x.lon, y.lat, y.lon)))));
    const lm = run(luOff.concat(luOsm));
    ok(luOff.length === 3 && luOsm.length === 3 && lm.length === 3 && lm.every((x) => x.src.length === 2 && /^lu:/.test(x.id)),
        '5 Luxembourg: each official radar and its OSM twin «LuxRadar NN» (' + dists.join(', ') + ' m apart) are one camera (lu_radar radius 75 m)', lm.map((x) => x.id + ':' + x.src.length).join(','));
    ok(run([rec({ maxspeed: 50, road: 'other' }), rec(Object.assign({ id: 'be:Q', source: 'be_bxl' }, mv(rec({}), 0, 35)))]).length === 1, '5 Brussels: an official point 35 m off an OSM camera merges (be_bxl radius 40 m)');
}

/* ======================= 6. the shrink guard ======================= */

/** n synthetic camera nodes along a Belgrade street (real start: node 7777750241), 150 m apart. */
function camNodes(n, id0) {
    const out = [];
    for (let i = 0; i < n; i++) {
        const p = G.dest(44.8149354, 20.4502801, 120, i * 150);
        out.push({ type: 'node', id: (id0 || 960000000) + i, lat: G.r6(p[0]), lon: G.r6(p[1]), timestamp: '2026-10-01T00:00:00Z', tags: { highway: 'speed_camera', maxspeed: '50', direction: '120' } });
    }
    return out;
}

async function checkShrink() {
    const dir = tmpDir();
    const OV = { RS: camNodes(100), HR: camNodes(10, 970000000) };
    const ovp = await fakeServer(overpassHandler(OV));
    writeIn(dir, 'settings.json', settingsFor(['RS', 'HR'], { sources: { rs_toll: false } }));
    const B = await builder(dir, { endpoints: [ovp.base + '/api/interpreter'] });
    const c = B.c;
    await c.pass();
    const jobRS = () => c.state.jobs['osm:RS'];
    ok(jobRS().count === 100 && packOf(dir, 'rs').d.n === 100, '6 first answer: 100 cameras taken', jobRS() && jobRS().count);
    let refresh = 1;
    const again = async () => { const s = settingsFor(['RS', 'HR'], { sources: { rs_toll: false }, refresh_n: refresh++, accept: (outJ(dir, '..') || {}).accept }); writeIn(dir, 'settings.json', Object.assign(s, { accept: accepts })); await c.pass(); };
    let accepts = [];
    const serial1 = packOf(dir, 'rs').e.serial;
    OV.RS = camNodes(65);
    await again();
    const h = jobRS().held;
    ok(h && h.count === 65 && h.prev === 100 && packOf(dir, 'rs').d.n === 100 && packOf(dir, 'rs').e.serial === serial1 && fs.existsSync(path.join(dir, 'out', 'held', 'osm', 'RS.json.gz')),
        '6 a source down 35 % (>= 20 before, < 70 % now): held, the old base stays, the pack unchanged', JSON.stringify(h));
    await again();
    ok(jobRS().held && jobRS().held.count === 65 && packOf(dir, 'rs').d.n === 100, '6 the builder never lets a held answer through by itself (asked again: still held)');
    accepts = [{ source: 'osm', cc: 'RS', held: jobRS().held.id }];
    OV.RS = camNodes(65);
    const hits0 = ovp.hits.length;
    writeIn(dir, 'settings.json', Object.assign(settingsFor(['RS', 'HR'], { sources: { rs_toll: false }, refresh_n: refresh - 1 }), { accept: accepts }));
    await c.pass();
    ok(!jobRS().held && packOf(dir, 'rs').d.n === 65 && !fs.existsSync(path.join(dir, 'out', 'held', 'osm', 'RS.json.gz')) && ovp.hits.length === hits0,
        '6 «Принять новое» (settings accept): the held answer becomes the base at the next pass, no new request', packOf(dir, 'rs').d.n);
    // a country down 25 %: the source guard lets it through, the country guard holds it
    OV.RS = camNodes(48);
    await again();
    ok(!jobRS().held && c.state.country_held.RS && c.state.country_held.RS.count === 48 && c.state.country_held.RS.prev === 65 && packOf(dir, 'rs').d.n === 65,
        '6 a country down 26 % after merging (< 80 %): its base and packs stay, a warning', JSON.stringify(c.state.country_held.RS));
    accepts = accepts.concat([{ source: 'osm', cc: 'RS', held: c.state.country_held.RS.id }]);
    writeIn(dir, 'settings.json', Object.assign(settingsFor(['RS', 'HR'], { sources: { rs_toll: false }, refresh_n: refresh - 1 }), { accept: accepts }));
    await c.pass();
    ok(!c.state.country_held.RS && packOf(dir, 'rs').d.n === 48, '6 ... accepted on the page: the country published', packOf(dir, 'rs').d.n);
    // 5..19 before and 0 now: held; small numbers are not
    OV.HR = [];
    await again();
    const jh = c.state.jobs['osm:HR'];
    ok(jh.held && jh.held.count === 0 && jh.held.prev === 10, '6 10 before and 0 now: held', JSON.stringify(jh.held));
    const dir2 = tmpDir();
    const OV2 = { RS: camNodes(15), HR: camNodes(4, 970000000) };
    const ovp2 = await fakeServer(overpassHandler(OV2));
    writeIn(dir2, 'settings.json', settingsFor(['RS', 'HR'], { sources: { rs_toll: false } }));
    const B2 = await builder(dir2, { endpoints: [ovp2.base + '/api/interpreter'] });
    await B2.c.pass();
    OV2.RS = camNodes(8);
    OV2.HR = [];
    writeIn(dir2, 'settings.json', settingsFor(['RS', 'HR'], { sources: { rs_toll: false }, refresh_n: 1 }));
    await B2.c.pass();
    ok(!B2.c.state.jobs['osm:RS'].held && !B2.c.state.jobs['osm:HR'].held && packOf(dir2, 'rs').d.n === 8 && !packOf(dir2, 'hr'),
        '6 small numbers are not held: 15 -> 8 (under 20 before), 4 -> 0 (under 5 before)', JSON.stringify([B2.c.state.jobs['osm:RS'].count, B2.c.state.jobs['osm:HR'].count]));
    const errDir = tmpDir();
    const ovp3 = await fakeServer(() => ({ status: 200, body: { elements: [AREA, { type: 'node', id: 1, tags: { highway: 'speed_camera' } }] } }));
    writeIn(errDir, 'settings.json', settingsFor(['RS'], { sources: { rs_toll: false } }));
    const B3 = await builder(errDir, { endpoints: [ovp3.base + '/api/interpreter'] });
    await B3.c.pass();
    ok(B3.c.state.jobs['osm:RS'].err === 'parse' && !fs.existsSync(path.join(errDir, 'out', 'src', 'osm', 'RS.json.gz')) && !fs.existsSync(path.join(errDir, 'out', 'held', 'osm', 'RS.json.gz')),
        '6 an answer that does not parse (no record, errors): not taken and not held');
    // a day list (South Tyrol, lifetimeH): each answer is the day's whole list, often empty: never held (review D-8)
    const itDir = tmpDir();
    let itN = 8, itDay = 1;
    const itFeat = (n) => ({ type: 'FeatureCollection', features: Array.from({ length: n }, (x, i) => {
        const p = G.dest(46.5047802, 11.3466024, 90, i * 60);       // the public position of the hand fixture, 60 m steps
        return { type: 'Feature', id: 'TrafficReport-SpeedChecks.' + i, geometry: { type: 'Point', coordinates: [G.r6(p[1]), G.r6(p[0])] }, properties: { ID: itDay * 1000 + i, END_DATE: null } };
    }) });
    const itSrv = await fakeServer(() => ({ body: itFeat(itN) }));
    writeIn(itDir, 'settings.json', settingsFor(['IT'], { sources: { osm: false, it_bz: true } }));      // off by default (S-4)
    const BI = await builder(itDir, { urls: { it_bz: { wfs: itSrv.base + '/it' } } });
    await BI.c.pass();
    const itMob = () => { const pk = packOf(itDir, 'it'); return pk ? pk.d.type.filter((t) => t === 'mobile_zone').length : 0; };
    const n8 = itMob();
    itN = 0; itDay = 2;
    BI.clock.now += 6 * 3600000 + 60000;
    await BI.c.pass();
    const j0 = BI.c.state.jobs['it_bz:IT'];
    const n0 = itMob();
    itN = 25; itDay = 3;
    BI.clock.now += 6 * 3600000 + 60000;
    await BI.c.pass();
    itN = 12; itDay = 4;
    BI.clock.now += 6 * 3600000 + 60000;
    await BI.c.pass();
    const j12 = BI.c.state.jobs['it_bz:IT'];
    ok(n8 === 8 && n0 === 0 && !j0.held && !j12.held && j12.count === 12 && itMob() === 12 && !fs.existsSync(path.join(itDir, 'out', 'held', 'it_bz')),
        '6 South Tyrol\'s day list: 8 -> 0 and 25 -> 12 taken as they come, never held (the new day\'s checks in the pack)', [n8, n0, itMob(), JSON.stringify(j12.held)].join(' '));
    await BI.c.close(); await itSrv.close();
    await Promise.all([c.close(), B2.c.close(), B3.c.close(), ovp.close(), ovp2.close(), ovp3.close()]);
}

/* ======================= 7. network and schedule ======================= */

async function checkNetwork() {
    // every kind of failure moves to the next mirror
    const kinds = [
        ['429', { status: 429, body: 'slow down' }], ['504', { status: 504, body: 'gateway' }], ['a time-out', { hang: true }], ['a cut connection', { cut: true }],
        ['HTML instead of JSON', { status: 200, body: '<html>runtime error</html>', headers: { 'content-type': 'text/html' } }],
        ['a remark with a runtime error', { status: 200, body: { remark: 'runtime error: Query timed out in "query" at line 1 after 301 seconds.', elements: [] } }],
        ['no area', { status: 200, body: { elements: [] } }], ['an answer over the cap', { status: 200, body: { elements: [AREA].concat(camNodes(400)) } }]
    ];
    for (const [name, bad] of kinds) {
        const dir = tmpDir();
        const A = await fakeServer(() => bad);
        const Bm = await fakeServer(overpassHandler({ RS: camNodes(3) }));
        writeIn(dir, 'settings.json', settingsFor(['RS'], { sources: { rs_toll: false } }));
        const B = await builder(dir, { endpoints: [A.base + '/api/interpreter', Bm.base + '/api/interpreter'], over: { caps: { overpass: 20000 } } });
        await B.c.pass();
        const j = B.c.state.jobs['osm:RS'];
        ok(A.hits.length === 1 && Bm.hits.length === 1 && j.count === 3 && B.clock.sleeps.indexOf(30000) >= 0 && B.c.state.endpoint === Bm.base + '/api/interpreter',
            '7 Overpass: ' + name + ' -> the next mirror 30 s later, the job done there', A.hits.length + ' ' + Bm.hits.length + ' ' + JSON.stringify(j));
        await B.c.close(); await A.close(); await Bm.close();
    }
    // a full round without success: pauses double, 8 tries, then the job waits for its term
    {
        const dir = tmpDir();
        let clock = null;
        const A = await fakeServer(() => ({ status: 503, body: 'busy' }), () => clock.now);
        const Bm = await fakeServer(() => ({ status: 503, body: 'busy' }), () => clock.now);
        writeIn(dir, 'settings.json', settingsFor(['RS'], { sources: { rs_toll: false } }));
        const B = await builder(dir, { endpoints: [A.base + '/api/interpreter', Bm.base + '/api/interpreter'] });
        clock = B.clock;
        await B.c.pass();
        const t = A.hits.concat(Bm.hits).map((h) => h.at).sort((a, b) => a - b).map((x) => (x - t0(A, Bm)) / 1000);
        const j = B.c.state.jobs['osm:RS'];
        ok(t.length === 8 && t.join(',') === '0,30,60,90,150,180,300,330' && j.fails === 1 && j.err === 'http_503',
            '7 a round of mirrors without success: pause 30 s, doubling (30, 60, 120 s), 8 tries, then the job fails', t.join(','));
        const before = A.hits.length + Bm.hits.length;
        B.clock.now += 3600000;
        await B.c.pass();
        ok(A.hits.length + Bm.hits.length === before, '7 ... and waits for its next term (no retry an hour later)');
        await B.c.close(); await A.close(); await Bm.close();
    }
    // one request at a time, the gaps
    {
        const clock = { now: NOW0 };
        const A = await fakeServer(async () => { await new Promise((r) => setTimeout(r, 30)); return { status: 200, body: { ok: 1 } }; }, () => clock.now);
        const Bs = await fakeServer(async () => { await new Promise((r) => setTimeout(r, 30)); return { status: 200, body: { ok: 1 } }; }, () => clock.now);
        const net = NET.make({ now: () => clock.now, sleep: async (ms) => { clock.now += ms; }, version: '0.31.0', allowHttpLocal: true });
        await Promise.all([net.request(A.base + '/1'), net.request(A.base + '/2'), net.request(Bs.base + '/3'), net.request(A.base + '/4'), net.request(Bs.base + '/5')]);
        const all = A.hits.map((h) => ['A', h.at]).concat(Bs.hits.map((h) => ['B', h.at])).sort((a, b) => a[1] - b[1]);
        const gapsOk = all.every((x, i) => i === 0 || x[1] - all[i - 1][1] >= 10000);
        const hostOk = ['A', 'B'].every((hn) => { const ts = all.filter((x) => x[0] === hn).map((x) => x[1]); return ts.every((x, i) => i === 0 || x - ts[i - 1] >= 60000); });
        ok(A.maxIn === 1 && Bs.maxIn === 1 && net.stats.maxInFlight === 1, '7 strictly one request at a time (5 asked at once)', A.maxIn + ' ' + Bs.maxIn + ' ' + net.stats.maxInFlight);
        ok(gapsOk && hostOk, '7 at least 10 s between any two requests, 60 s between two to the same host', JSON.stringify(all.map((x) => [x[0], (x[1] - NOW0) / 1000])));
        ok(A.hits.every((h) => /^catrec-cams\/\d+\.\d+\.\d+$/.test(h.ua) && h.ua.indexOf('@') < 0) && A.hits.every((h) => /gzip/.test(h.ae)), '7 User-Agent catrec-cams/<version>, no e-mail; gzip accepted', A.hits[0].ua);
        let code = null;
        try { await NET.make({ now: () => clock.now, sleep: async () => {}, version: '0', allowHttpLocal: false }).request(A.base + '/x'); } catch (e) { code = e.code; }
        ok(code === 'bad_scheme', '7 http:// without the tests\' flag is refused before any connection', code);
        const R1 = await fakeServer((req) => (req.url === '/r' ? { status: 302, headers: { location: 'http://127.0.0.1:' + R1.port + '/r2' }, body: '' } : { status: 302, headers: { location: '/r' }, body: '' }));
        code = null;
        try { await net.request(R1.base + '/loop'); } catch (e) { code = e.code; }
        ok(code === 'redirects', '7 more than 3 redirects: refused', code);
        await A.close(); await Bs.close(); await R1.close();
    }
    // the schedule over 8 days
    {
        const dir = tmpDir();
        let clock = null;
        const ovp = await fakeServer(overpassHandler({ RS: camNodes(3), HR: camNodes(2, 970000000), AT: camNodes(2, 980000000) }), () => clock.now);
        const feeds = await feedServer(() => clock.now);
        writeIn(dir, 'settings.json', settingsFor(['RS', 'HR', 'AT', 'PL', 'IT'], { sources: { fr_radars: false, no_nvdb: false, lu_radar: false, be_bxl: false, it_bz: true, fi_vayla: false } }));
        const B = await builder(dir, { endpoints: [ovp.base + '/api/interpreter'], urls: feeds.urls, now: Date.UTC(2026, 11, 14, 11, 7, 0) });
        clock = B.clock;
        const start = clock.now;
        for (let i = 0; i < 8 * 48; i++) {
            await B.c.pass();
            clock.now += 30 * 60000 - (clock.now - start) % (30 * 60000);
        }
        const tz = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Belgrade', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
        const at = (cc) => ovp.hits.filter((h) => ccOfQuery(h.body) === cc).map((h) => h.at);
        const rs = at('RS'), hr = at('HR'), aut = at('AT');
        const local = rs.map((t) => tz.format(new Date(t)));
        ok(rs.length >= 8 && local.slice(1).every((s) => s >= '03:00' && s < '05:15'), '7 Serbia: once a day, in the night window 03:00-05:00 Belgrade time (after the first fetch at start)', local.join(' '));
        const gaps = (ts) => ts.slice(1).map((t, i) => (t - ts[i]) / 86400000);
        ok(hr.length === 3 && gaps(hr).every((g) => g >= 3 && g < 3.05), '7 the neighbours (tier 2): every 3 days', gaps(hr).map((g) => g.toFixed(2)).join(' '));
        ok(aut.length === 2 && gaps(aut).every((g) => g >= 7 && g < 7.05), '7 the rest (tier 3): every 7 days', gaps(aut).map((g) => g.toFixed(2)).join(' '));
        const plh = feeds.hits.filter((h) => h.url === '/pl/api').map((h) => h.at), ith = feeds.hits.filter((h) => h.url === '/it').map((h) => h.at);
        ok(plh.length === 2 && gaps(plh)[0] >= 7 && gaps(ith).every((g) => g >= 0.25 && g < 0.3) && ith.length >= 30, '7 the feeds every 7 days; South Tyrol\'s day list every 6 h',
            plh.length + ' ' + ith.length + ' ' + gaps(ith).slice(0, 3).map((g) => (g * 24).toFixed(1)).join(','));
        const maxIn = Math.max(ovp.maxIn, feeds.maxIn);
        ok(maxIn === 1, '7 ... never two requests at once over 8 days of passes', maxIn);
        // refresh_n: tier 1 and 2 now, not the rest
        const n0 = { RS: at('RS').length, HR: at('HR').length, AT: at('AT').length };
        const s = settingsFor(['RS', 'HR', 'AT', 'PL', 'IT'], { refresh_n: 1, sources: { fr_radars: false, no_nvdb: false, lu_radar: false, be_bxl: false, it_bz: true, fi_vayla: false } });
        writeIn(dir, 'settings.json', s);
        await B.c.pass();
        ok(at('RS').length === n0.RS + 1 && at('HR').length === n0.HR + 1 && at('AT').length === n0.AT, '7 «Обновить сейчас» (refresh_n): Serbia and the neighbours at once, the rest on their terms');
        // an in/ change rebuilds without the network
        const hits = ovp.hits.length + feeds.hits.length;
        const serial = outJ(dir, 'packs', 'current.json').serial;
        writeIn(dir, 'manual.json', { v: 1, items: [{ id: 'aaaaaaaaaaaa', type: 'fixed', lat: 44.81, lon: 20.46, maxspeed: 50, bearing: null, bidir: false, cc: 'RS', note: 'x', at: NOW0 }] });
        clock.now += 30000;
        await B.c.pass();
        ok(ovp.hits.length + feeds.hits.length === hits && outJ(dir, 'packs', 'current.json').serial > serial && packOf(dir, 'rs').d.k.indexOf(P.key31('man:aaaaaaaaaaaa')) >= 0,
            '7 a change of in/ (an own record) -> new packs at the next pass, no request');
        await B.c.close(); await ovp.close(); await feeds.close();
    }
    // South Tyrol off by default (S-4): a pass with the defaults makes no it_bz job and asks nothing of its feed; switched on, it does
    {
        const runIt = async (sources) => {
            const dir = tmpDir();
            const feeds = await feedServer();
            writeIn(dir, 'settings.json', settingsFor(['IT'], { sources }));
            const B = await builder(dir, { urls: feeds.urls });
            await B.c.pass();
            const r = { job: B.c.state.jobs['it_bz:IT'], hits: feeds.hits.filter((h) => h.url === '/it').length, mob: (() => { const pk = packOf(dir, 'it'); return pk ? pk.d.type.filter((t) => t === 'mobile_zone').length : 0; })() };
            await B.c.close(); await feeds.close();
            return r;
        };
        const def = await runIt({ osm: false }), on = await runIt({ osm: false, it_bz: true });
        ok(def.job === undefined && def.hits === 0 && def.mob === 0 && on.job && on.job.count > 0 && on.hits === 1 && on.mob === on.job.count,
            '7 South Tyrol with the defaults: no it_bz:IT job, no request to its feed, no mobile zone in the pack; switched on in «Источники»: fetched and packed (S-4)',
            JSON.stringify(def) + ' | ' + JSON.stringify(on).slice(0, 160));
    }
    // RECV_CAMS=off; wrong settings
    {
        const dir = tmpDir();
        const ovp = await fakeServer(overpassHandler({ RS: camNodes(3) }));
        const B = await builder(dir, { endpoints: [ovp.base + '/api/interpreter'], env: { RECV_CAMS: 'off' } });
        await B.c.pass();
        const st = outJ(dir, 'status.json');
        const packs = fs.existsSync(path.join(dir, 'out', 'packs')) ? fs.readdirSync(path.join(dir, 'out', 'packs')) : [];
        ok(ovp.hits.length === 0 && st && st.on === false && st.why === 'off' && !packs.length, '7 RECV_CAMS=off: not one request, no pack, status.json says off', ovp.hits.length + ' ' + JSON.stringify(st).slice(0, 100));
        await B.c.close();
        const dir2 = tmpDir();
        writeIn(dir2, 'settings.json', settingsFor(['RS'], { sources: { rs_toll: false } }));
        const B2 = await builder(dir2, { endpoints: [ovp.base + '/api/interpreter'], local: false });
        await B2.c.pass();
        ok(ovp.hits.length === 0 && B2.c.state.jobs['osm:RS'].err === 'bad_scheme', '7 an http:// mirror without the tests\' flag: refused, no request', JSON.stringify(B2.c.state.jobs['osm:RS']));
        await B2.c.close();
        let e1 = null, e2 = null;
        try { await CM.start({ env: { RECV_CAMS_OVERPASS: 'http://plain.example/api' }, sink: () => {}, over: { noTimer: true, dataDir: tmpDir() } }); } catch (e) { e1 = e.code; }
        try { await CM.start({ env: { RECV_CAMS: 'maybe' }, sink: () => {}, over: { noTimer: true, dataDir: tmpDir() } }); } catch (e) { e2 = e.code; }
        ok(e1 === 'config' && e2 === 'config', '7 RECV_CAMS_OVERPASS must be https, RECV_CAMS on or off (config errors)');
        await ovp.close();
    }
}
function t0(a, b) { return Math.min.apply(null, a.hits.concat(b.hits).map((h) => h.at)); }

/* ======================= 8. publishing ======================= */

async function fullBuild(dir, extra) {
    const OV = { RS: els('osm/rs_belgrade.json').concat(els('osm/rs_tolls.json')), HR: els('osm/hr_zagreb.json'), CZ: els('osm/avg_section.json'), HU: els('osm/hu_toll.json') };
    const ovp = await fakeServer(overpassHandler(OV));
    const feeds = await feedServer();
    writeIn(dir, 'settings.json', settingsFor(['RS', 'HR', 'CZ', 'HU', 'PL', 'FR', 'NO', 'LU', 'BE', 'IT', 'FI'], Object.assign({ sources: { it_bz: true } }, extra || {})));     // South Tyrol: off by default (S-4)
    const B = await builder(dir, { endpoints: [ovp.base + '/api/interpreter'], urls: feeds.urls });
    await B.c.pass();
    return { B, ovp, feeds, OV };
}

async function checkPublish() {
    const dir = tmpDir();
    const F = await fullBuild(dir);
    const c = F.B.c;
    const cur = outJ(dir, 'packs', 'current.json');
    const sets = Object.keys(cur.sets).sort();
    ok(['balkans', 'be', 'cz', 'europe', 'fi', 'fr', 'hr', 'hu', 'it', 'lu', 'no', 'pl', 'rs'].every((s) => sets.indexOf(s) >= 0) && sets.indexOf('de') < 0,
        '8 sets: one per country with data and not off, balkans, europe', sets.join(','));
    const e = cur.sets.europe;
    const buf = fs.readFileSync(path.join(dir, 'out', 'packs', e.file));
    ok(e.sha256 === sha(buf) && e.bytes === buf.length && e.etag === '"' + e.serial + '-' + sha(buf).slice(0, 8) + '"' && cur.serial >= e.serial,
        '8 current.json: serial, sha256, file, bytes, count, built, etag = "<serial>-<sha8>"', JSON.stringify(e).slice(0, 200));
    ok(fs.readdirSync(path.join(dir, 'tmp-b')).length === 0 && !fs.readdirSync(path.join(dir, 'out', 'packs')).some((f) => /\.tmp$/.test(f)), '8 written atomically: nothing left in tmp-b/');
    const eu = packOf(dir, 'europe').d;
    const n = (cc) => eu.cc.filter((x) => x === cc).length;
    info('8 europe on the fixtures: ' + eu.n + ' rows; RS ' + n('RS') + ', HR ' + n('HR') + ', CZ ' + n('CZ') + ', HU ' + n('HU') + ', PL ' + n('PL') + ', FR ' + n('FR') + ', NO ' + n('NO') +
        ', LU ' + n('LU') + ', BE ' + n('BE') + ', IT ' + n('IT') + ', FI ' + n('FI') + '; ' + e.bytes + ' B');
    const attr = packOf(dir, 'europe').d.meta.attr;
    ok(/© OpenStreetMap contributors, ODbL/.test(attr) && /GITD CANARD/.test(attr) && /NVDB/.test(attr) && packOf(dir, 'europe').d.meta.lic.some((l) => l[0] === 'fr_radars' && l[1] === 'etalab-2.0'),
        '8 the attribution of every source of the set in the header', attr);
    // nothing changed -> same serial and ETag
    const s0 = cur.sets.rs;
    writeIn(dir, 'settings.json', settingsFor(['RS', 'HR', 'CZ', 'HU', 'PL', 'FR', 'NO', 'LU', 'BE', 'IT', 'FI'], { refresh_n: 1, sources: { it_bz: true } }));
    await c.pass();
    const cur2 = outJ(dir, 'packs', 'current.json');
    ok(cur2.sets.rs.serial === s0.serial && cur2.sets.rs.etag === s0.etag && F.ovp.hits.filter((h) => ccOfQuery(h.body) === 'RS').length === 2,
        '8 the same data fetched again: the same serial and ETag (no new file)', cur2.sets.rs.serial + ' ' + s0.serial);
    // a change -> serial + 1 (one more), the newest 5 kept
    for (let i = 0; i < 7; i++) {
        writeIn(dir, 'manual.json', { v: 1, items: [{ id: 'bbbbbbbbbbb' + i, type: 'fixed', lat: 44.80 + i * 0.001, lon: 20.46, maxspeed: 50, bearing: null, bidir: false, cc: 'RS', note: '', at: NOW0 }] });
        F.B.clock.now += 30000;
        await c.pass();
    }
    const cur3 = outJ(dir, 'packs', 'current.json');
    const rsFiles = fs.readdirSync(path.join(dir, 'out', 'packs')).filter((f) => /^rs-\d+\.json\.gz$/.test(f));
    ok(cur3.sets.rs.serial > s0.serial && cur3.sets.rs.etag !== s0.etag && rsFiles.length === 5 && rsFiles.indexOf(cur3.sets.rs.file) >= 0,
        '8 a change: a new serial and ETag; the 5 newest files of a set kept', rsFiles.join(','));
    ok(Object.keys(cur3.sets).every((s) => cur3.sets[s].serial <= cur3.serial) && cur3.serial > cur2.serial, '8 serial is monotonic over the whole store');
    // France: zones only
    const fr = packOf(dir, 'fr').d;
    const frCams = AD.fr_radars.parse({ csv: fx('fr_radars/sample.csv') }, { now: NOW0, fetched: TODAY }).records;
    const exact = frCams.filter((x) => { for (let i = 0; i < fr.n; i++) if (Math.abs(fr.lat[i] - x.lat) < 2e-5 && Math.abs(fr.lon[i] - x.lon) < 2e-5) return true; return false; });
    ok(fr.n > 0 && fr.type.every((t) => t === 'zone') && !exact.length, '8 France (mode zone): only zones in the pack, not one exact camera position', fr.n + ' rows, exact: ' + exact.length);
    const inside = frCams.every((x) => { for (let i = 0; i < fr.n; i++) { if (fr.brg[i] === -1 && G.dist(fr.lat[i], fr.lon[i], x.lat, x.lon) <= fr.len[i] / 2) return true; } return false; });
    ok(inside, '8 ... each French camera inside its zone');
    // zones with a direction: the camera at 0.25..0.75 of its stretch
    const dirRecs = frCams.slice(0, 6).map((x, i) => Object.assign({}, x, { bearing: (i * 60) % 360, confidence: 0.9, road: i % 2 ? 'fast' : null }));
    const z = PUB.zones(dirRecs);
    const shares = dirRecs.map((x) => { const zz = z.find((q) => q.cams.indexOf(x.id) >= 0); const t = G.track(zz.lat, zz.lon, zz.bearing, x.lat, x.lon); return { f: t.along / zz.len, cross: Math.abs(t.cross), one: zz.cams.length === 1, len: zz.len, exact: G.dist(zz.lat, zz.lon, x.lat, x.lon) < 1 }; });
    ok(shares.every((s) => s.f >= 0.249 && s.f <= 0.751 && s.cross < 2 && s.one && !s.exact) && shares.some((s) => s.len === 4000) && shares.some((s) => s.len !== 4000),
        '8 zones with a direction: the camera at a share 0.25..0.75 of its stretch (4 km on fast roads)', JSON.stringify(shares.map((s) => s.f.toFixed(2))));
    const twin = [Object.assign({}, dirRecs[0], { id: 'fr:t1', bearing: 90, maxspeed: 80 }), Object.assign({}, dirRecs[0], mv(dirRecs[0], 90, 500), { id: 'fr:t2', bearing: 90, maxspeed: 80 })];
    const zt = PUB.zones(twin);
    ok(zt.length === 1 && zt[0].cams.length === 2 && zt[0].len <= 2 * 2000, '8 overlapping stretches of one road and direction merge, at most 2L', JSON.stringify(zt.map((x) => [x.len, x.cams.length])));
    // circles: the centre 0.25 L .. 0.45 L from the camera, never at it (review D-4); 2 000 made-up ids on the French fixture's places
    const many = [];
    for (let i = 0; i < 2000; i++) { const b = frCams[i % frCams.length]; many.push(Object.assign({}, b, { id: 'fr:Z' + i, bearing: null, bidir: false, confidence: 0.9, maxspeed: [50, 80, 130][i % 3], road: null })); }
    const zc = PUB.zones(many);
    const ratio = many.map((x) => { const z = zc.find((q) => q.cams[0] === x.id); return G.dist(z.lat, z.lon, x.lat, x.lon) / z.len; });
    const rmin = Math.min.apply(null, ratio), rmax = Math.max.apply(null, ratio);
    ok(zc.length === 2000 && rmin >= 0.249 && rmax <= 0.451, '8 zones without a direction: the centre 0.25..0.45 L from the camera (inside the circle of L/2, never at its centre)',
        'min ' + rmin.toFixed(3) + ' max ' + rmax.toFixed(3) + ' (L 300: at least 75 m)');
    // FR to warn -> exact places; HR off -> no HR anywhere
    const s3 = settingsFor(['RS', 'HR', 'CZ', 'HU', 'PL', 'FR', 'NO', 'LU', 'BE', 'IT', 'FI'], { refresh_n: 1, sources: { it_bz: true }, countries: { FR: { mode: 'warn', fetch: true }, HR: { mode: 'off', fetch: true } } });
    writeIn(dir, 'settings.json', s3);
    F.B.clock.now += 30000;
    await c.pass();
    const fr2 = packOf(dir, 'fr').d;
    const exact2 = frCams.filter((x) => { for (let i = 0; i < fr2.n; i++) if (Math.abs(fr2.lat[i] - x.lat) < 2e-5 && Math.abs(fr2.lon[i] - x.lon) < 2e-5) return true; return false; });
    ok(exact2.length === frCams.length && fr2.type.every((t) => t !== 'zone'), '8 France switched to warn by the owner: the exact places', exact2.length);
    const eu2 = packOf(dir, 'europe').d, bk2 = packOf(dir, 'balkans').d;
    ok(!packOf(dir, 'hr') && eu2.cc.indexOf('HR') < 0 && bk2.cc.indexOf('HR') < 0 && eu2.meta.cc.HR.mode === 'off' && eu2.meta.cc.DE.mode === 'off',
        '8 a country off: in no pack at all, only named in the header with its mode', eu2.cc.indexOf('HR'));
    const offRows = PUB.rows(OSM.parse(fxj('osm/hr_zagreb.json'), { cc: 'HR', now: NOW0 }).records.map((x) => Object.assign({ confidence: 0.9, src: [] }, x)), { mode: 'off', mobile: true }, NOW0);
    const offSets = PUB.sets(S.effective({ countries: { HR: { mode: 'off' } } }), () => true);
    ok(offRows.length === 0 && !offSets.hr && offSets.balkans.indexOf('HR') < 0 && offSets.europe.indexOf('HR') < 0 && offSets.europe.indexOf('DE') < 0,
        '8 ... twice over: an off country gives no rows, and is in no set\'s list of countries');
    // Norway: no mobile zones even when there are some; expired mobile zones go
    writeIn(dir, 'manual.json', { v: 1, items: [{ id: 'cccccccccccc', type: 'mobile_zone', lat: 61.5506, lon: 5.6873, maxspeed: 80, bearing: null, bidir: false, cc: 'NO', note: '', at: NOW0 }] });
    F.B.clock.now += 30000;
    await c.pass();
    const nod = packOf(dir, 'no').d;
    ok(nod.n === 7 && nod.type.indexOf('mobile_zone') < 0 && nod.meta.cc.NO.mobile === false, '8 Norway (mobile: false): no mobile zone in its pack, even the owner\'s', nod.n + ' ' + nod.type.join(','));
    const itBefore = packOf(dir, 'it').d;
    F.B.clock.now += 25 * 3600000;
    F.feeds.close();
    await c.pass();
    const itAfter = packOf(dir, 'it');
    ok(itBefore.type.filter((t) => t === 'mobile_zone').length === 2 && (!itAfter || itAfter.d.type.indexOf('mobile_zone') < 0), '8 South Tyrol\'s mobile zones gone from the pack 24 h after their fetch (the feed down)',
        (itAfter ? itAfter.d.type.join(',') : 'no it pack'));
    await c.close();
    await F.ovp.close();
}

/* ======================= 9. the receiver's API ======================= */

async function checkApi() {
    const data = tmpDir();
    const F = await fullBuild(path.join(data, 'cams'));
    const srv = await receiver(data);
    let r = await apiGet(srv, '/api/v1/cams/index');
    const cur = outJ(path.join(data, 'cams'), 'packs', 'current.json');
    ok(r.status === 200 && r.json.ok === true && r.json.format === 1 && r.json.on === true && r.json.sets.length === Object.keys(cur.sets).length &&
        r.json.sets.every((s) => s.etag === cur.sets[s.set].etag && s.serial === cur.sets[s.set].serial && s.count === cur.sets[s.set].count) && r.json.cc.FR[0] === 'zone' && r.json.cc.NO[1] === 1,
        '9 GET /api/v1/cams/index: the sets with serial, ETag, count, bytes, built; the countries\' modes', r.status + ' ' + r.text.slice(0, 200));
    r = await apiGet(srv, '/api/v1/cams?set=rs&f=1');
    const e = cur.sets.rs;
    const d = r.status === 200 ? P.decode(JSON.parse(zlib.gunzipSync(r.buf).toString('utf8'))) : { ok: false };
    ok(r.status === 200 && r.headers['content-type'] === 'application/gzip' && r.headers.etag === e.etag && r.headers['x-sha256'] === sha(r.buf) && r.headers['x-cams-serial'] === String(e.serial) &&
        r.headers['x-cams-count'] === String(e.count) && Number(r.headers['content-length']) === r.buf.length && d.ok && d.n === e.count && r.headers['content-security-policy'],
        '9 GET /api/v1/cams?set=rs: the gzip as stored, ETag, X-Sha256 of the body, X-Cams-Serial, X-Cams-Count; it decodes', r.status + ' ' + JSON.stringify(r.headers).slice(0, 300));
    r = await apiGet(srv, '/api/v1/cams?set=rs', { 'if-none-match': e.etag });
    const r2 = await apiGet(srv, '/api/v1/cams?set=rs', { 'if-none-match': 'W/' + e.etag });
    const r3 = await apiGet(srv, '/api/v1/cams?set=rs', { 'if-none-match': '"1-00000000", ' + e.etag });
    const r4 = await apiGet(srv, '/api/v1/cams?set=rs', { 'if-none-match': '"1-00000000"' });
    ok(r.status === 304 && r.headers.etag === e.etag && !r.buf.length && r2.status === 304 && r3.status === 304 && r4.status === 200, '9 If-None-Match: 304 on the same ETag (also W/ and in a list), 200 on another',
        [r.status, r2.status, r3.status, r4.status].join(' '));
    const bad = async (p, st, code, retry) => { const x = await apiGet(srv, p); return x.status === st && x.json && x.json.error === code && x.json.retry === retry; };
    ok(await bad('/api/v1/cams?set=RS', 400, 'bad_set', 'never') && await bad('/api/v1/cams?set=../x', 400, 'bad_set', 'never') && await bad('/api/v1/cams', 400, 'bad_set', 'never') &&
        await bad('/api/v1/cams?set=abc', 400, 'bad_set', 'never'), '9 400 bad_set (never): a set not ^[a-z]{2}$ or balkans/europe');
    r = await apiGet(srv, '/api/v1/cams?set=zz');
    ok(r.status === 404 && r.json.error === 'none_yet' && r.json.retry === 'later' && r.headers['retry-after'] === '3600', '9 404 none_yet (later, 3600): no such pack yet');
    r = await apiGet(srv, '/api/v1/cams?set=rs&f=2');
    ok(r.status === 422 && r.json.error === 'format_unsupported' && r.headers['retry-after'] === '86400', '9 422 format_unsupported (later, 86400): f over 1');
    ok(await bad('/api/v1/cams?set=rs&f=x', 400, 'bad_request', 'never'), '9 400 bad_request: f not a number');
    for (const p of ['/api/v1/cams?set=rs', '/api/v1/cams/index']) {
        const a = await RC.request(srv, { path: p });
        const b = await RC.request(srv, { path: p, headers: { authorization: 'Bearer ' + 'x'.repeat(43) } });
        ok(a.status === 401 && a.json.error === 'no_token' && b.status === 401 && b.json.error === 'bad_token', '9 ' + p.split('?')[0] + ': 401 without a key and with a wrong one', a.status + ' ' + b.status);
    }
    const a = await RC.request(srv, { method: 'POST', path: '/api/v1/cams/marks', headers: { 'content-type': 'application/json' }, body: '{"marks":[]}' });
    ok(a.status === 401 && a.json.error === 'no_token', '9 /api/v1/cams/marks: 401 without a key', a.status);
    // a pending key: 403
    await form(srv, '/cars/open');
    const pk = crypto.randomBytes(32).toString('hex');
    SECRETS.push(pk);
    const pr = await RC.request(srv, { method: 'POST', path: '/api/v1/pair', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ car: 'car-pend01', key_sha256: sha(pk), app: '0.31.0' }) });
    const pend = await RC.request(srv, { path: '/api/v1/cams?set=rs', headers: { authorization: 'Bearer ' + pk } });
    const pend2 = await RC.request(srv, { method: 'POST', path: '/api/v1/cams/marks', headers: { authorization: 'Bearer ' + pk, 'content-type': 'application/json' }, body: '{}' });
    ok(pr.status === 202 || pr.status === 200 || pr.status === 201, '9 (a pairing to test with)', pr.status + ' ' + pr.text);
    ok(pend.status === 403 && pend.json.error === 'pending' && pend2.status === 403, '9 403 pending: a key the owner has not approved yet', pend.status + ' ' + pend2.status);
    r = await RC.request(srv, { method: 'POST', path: '/api/v1/cams?set=rs', headers: bearer() });
    const r5 = await RC.request(srv, { method: 'GET', path: '/api/v1/cams/marks', headers: bearer() });
    ok(r.status === 405 && r.headers.allow === 'GET' && r5.status === 405 && r5.headers.allow === 'POST', '9 405 with Allow: POST to a pack, GET to the marks');
    // marks
    const mk = (o) => Object.assign({ id: 'mark-' + crypto.randomBytes(4).toString('hex'), t: NOW0 - 60000, lat: 44.814935, lon: 20.45028, hdg: 86, kmh: 52.3, kind: 'camera' }, o);
    const m1 = mk({}), m2 = mk({ kind: 'not_here', k: P.key31('osm:n7777750241'), trip: '20261216-100000-abcd' });
    r = await postMarks(srv, { marks: [m1, m2] });
    ok(r.status === 201 && r.json.ok && r.json.stored === 2 && r.json.dup === 0, '9 POST marks: 201 stored 2', r.status + ' ' + r.text);
    r = await postMarks(srv, { marks: [m1, m2] });
    ok(r.status === 201 && r.json.stored === 0 && r.json.dup === 2, '9 the same ids again: not an error, counted as dup', r.text);
    const kept = JSON.parse(fs.readFileSync(path.join(data, 'cams', 'in', 'marks.json'), 'utf8'));
    ok(kept.marks.length === 2 && kept.marks[0].car === CAR && kept.marks[0].state === 'pending' && kept.marks[1].trip === '20261216-100000-abcd' && kept.marks[1].k === m2.k, '9 kept in data/cams/in/marks.json: pending, with the car, k and trip');
    const fields = [['id', { id: 'BAD ID' }], ['t', { t: 'now' }], ['lat', { lat: 91 }], ['lon', { lon: 'x' }], ['hdg', { hdg: 360 }], ['kmh', { kmh: -1 }], ['kind', { kind: 'radar' }], ['k', { k: -5 }], ['trip', { trip: '../x' }]];
    let allBad = true;
    for (const [f, o] of fields) {
        const x = await postMarks(srv, { marks: [mk(o)] });
        if (!(x.status === 400 && x.json.error === 'bad_marks' && x.json.detail === f && x.json.retry === 'never')) { allBad = false; info('9 bad field ' + f + ': ' + x.status + ' ' + x.text); }
    }
    const many = await postMarks(srv, { marks: Array.from({ length: 51 }, () => mk({})) });
    const none = await postMarks(srv, { marks: [] });
    const junk = await postMarks(srv, 'not json');
    ok(allBad && many.json.detail === 'marks' && none.json.detail === 'marks' && junk.json.detail === 'marks', '9 400 bad_marks (never) naming the field: id, t, lat, lon, hdg, kmh, kind, k, trip; 0 or 51 marks; not JSON');
    r = await RC.request(srv, { method: 'POST', path: '/api/v1/cams/marks', headers: bearer({ 'content-type': 'application/json' }), body: JSON.stringify({ marks: [mk({})] }), chunked: true });
    ok(r.status === 411 && r.json.error === 'length_required', '9 411 length_required: chunked', r.status);
    r = await postMarks(srv, JSON.stringify({ marks: [mk({})], pad: 'x'.repeat(17000) }));
    ok(r.status === 413 && r.json.error === 'too_large', '9 413 too_large: over 16 KiB', r.status);
    r = await postMarks(srv, JSON.stringify({ marks: [mk({})] }), { 'content-type': 'text/plain' });
    ok(r.status === 415 && r.json.error === 'bad_content_type', '9 415 bad_content_type', r.status);
    const full = { v: 1, marks: Array.from({ length: 2000 }, (x, i) => ({ id: 'fill-' + String(i).padStart(6, '0'), car: CAR, t: NOW0, lat: 44.8, lon: 20.4, hdg: null, kmh: 10, kind: 'camera', recv: NOW0, state: 'pending' })) };
    fs.writeFileSync(path.join(data, 'cams', 'in', 'marks.json'), JSON.stringify(full));
    r = await postMarks(srv, { marks: [mk({})] });
    ok(r.status === 507 && r.json.error === 'marks_full' && r.json.retry === 'later' && r.headers['retry-after'] === '86400', '9 507 marks_full (later, 86400): 2000 waiting', r.status + ' ' + r.text);
    await srv.close();
    // the car's limits
    const srvL = await receiver(data, {}, { perCarBurst: 3, perCarRate: 0.01 });
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await apiGet(srvL, '/api/v1/cams/index')).status);
    const m429 = await postMarks(srvL, { marks: [mk({})] });
    ok(codes.join(',') === '200,200,200,429' && m429.status === 429 && m429.json.error === 'rate_limited', '9 429 rate_limited: the car\'s token bucket counts the camera routes too', codes.join(',') + ' ' + m429.status);
    await srvL.close();
    // RECV_CAMS=off
    const srvO = await receiver(data, { RECV_CAMS: 'off' });
    r = await apiGet(srvO, '/api/v1/cams/index');
    const p0 = await apiGet(srvO, '/api/v1/cams?set=rs');
    const m0 = await postMarks(srvO, { marks: [mk({})] });
    const pg = await page(srvO);
    ok(r.status === 200 && r.json.on === false && r.json.sets.length === 0 && p0.status === 404 && p0.json.error === 'none_yet' && m0.status === 404 && /RECV_CAMS=off/.test(pg.text),
        '9 RECV_CAMS=off: index without sets, packs and marks 404 none_yet, the page says so', [r.status, p0.status, m0.status].join(' '));
    await srvO.close();
    let ce = null;
    try { await receiver(tmpDir(), { RECV_CAMS: 'perhaps' }); } catch (e2) { ce = e2.code; }
    ok(ce === 'config', '9 RECV_CAMS other than on/off: the receiver refuses to start (config)', ce);
    ok(CW.REFUSED.length === 0 && CM.REFUSED.length === 0, '9 Log.allow refused none of the modules\' field names');
    await F.B.c.close(); await F.ovp.close(); await F.feeds.close();
}

/* ======================= 10. the page ======================= */

async function checkPage() {
    const data = tmpDir();
    const cams = path.join(data, 'cams');
    const OV = { RS: els('osm/rules.json').concat(els('osm/rs_tolls.json')) };
    const ovp = await fakeServer(overpassHandler(OV));
    writeIn(cams, 'settings.json', settingsFor(['RS']));
    const B = await builder(cams, { endpoints: [ovp.base + '/api/interpreter'] });
    await B.c.pass();
    const srv = await receiver(data);
    let r = await RC.request(srv, { path: '/cams' });
    ok(r.status === 401, '10 /cams needs the owner\'s login (401)', r.status);
    r = await page(srv);
    const t = r.text;
    ok(r.status === 200 && ['Внимание', 'Страны', 'Источники', 'Отметки из машины', 'Свои записи', 'Скрытые', 'Пакеты'].filter((h) => t.indexOf('>' + h + '<') >= 0).length >= 6 && /База обновлена/.test(t),
        '10 the page: the state line and the blocks (countries, sources, marks, own records, hidden, packs)', r.status);
    ok(/<a href="\/cams">Камеры<\/a>/.test(t) && /<option value="zone" selected>Только зона<\/option>/.test(t) && /name="m_BA"><option value="warn">[^]*?<option value="off" selected>/.test(t),
        '10 «Камеры» in the header; modes as the countries have them (BA off)');
    const sum = outJ(cams, 'summary.json');
    ok(new RegExp('<td>Сербия</td>[^]*?<td>' + String(sum.countries.RS.total).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + '</td>').test(t), '10 Serbia\'s count on the page = the builder\'s summary', sum.countries.RS.total);
    ok(t.indexOf('© участники OpenStreetMap (ODbL)') >= 0 && t.indexOf('не публикуйте её и не выкладывайте пакеты') >= 0 && t.indexOf('не юридическая консультация') >= 0, '10 the footer: attribution, «не публикуйте», not legal advice');
    ok(t.indexOf('<script') < 0 && t.indexOf('alert(1)') < 0, '10 no script on the page (an OSM tag with <script> in the fixture never shows)');
    const IN = (f) => path.join(cams, 'in', f);
    // same origin on every action
    let allRefused = true;
    for (const a of CW.ACTIONS) {
        const before = [fileSha(IN('settings.json')), fileSha(IN('manual.json')), fileSha(IN('marks.json'))].join();
        const x1 = await form(srv, '/cams/' + a, { cs: 'RS', m_RS: 'off', id: 'aaaaaaaaaaaa' }, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' });
        const x2 = await form(srv, '/cams/' + a, { cs: 'RS', m_RS: 'off' }, { origin: null, 'sec-fetch-site': null });
        const after = [fileSha(IN('settings.json')), fileSha(IN('manual.json')), fileSha(IN('marks.json'))].join();
        if (!(x1.status === 403 && x2.status === 403 && before === after && /href="\/cams"/.test(x1.text))) { allRefused = false; info('10 ' + a + ': ' + x1.status + ' ' + x2.status); }
    }
    ok(allRefused, '10 every action of /cams: another origin or none -> 403 with a link back, nothing written', CW.ACTIONS.join(','));
    // modes
    const cs = 'RS,HR,BA';
    r = await form(srv, '/cams/modes', { cs, m_RS: 'warn', b_RS: '1', f_RS: '1', m_HR: 'off', f_HR: '1', m_BA: 'zone' });
    let s = JSON.parse(fs.readFileSync(IN('settings.json'), 'utf8'));
    ok(r.status === 303 && msgOf(r) === 'saved' && s.countries.HR.mode === 'off' && s.countries.HR.mobile === false && s.countries.HR.fetch === true && s.countries.BA.mode === 'zone' && s.countries.BA.fetch === false,
        '10 «Сохранить» the countries: mode, mobile, collect per country; unchecked boxes = no', JSON.stringify(s.countries.HR));
    const refusedSame = async (p, fields, want) => { const b0 = [fileSha(IN('settings.json')), fileSha(IN('manual.json')), fileSha(IN('marks.json'))].join(); const x = await form(srv, p, fields); const b1 = [fileSha(IN('settings.json')), fileSha(IN('manual.json')), fileSha(IN('marks.json'))].join(); return x.status === 303 && msgOf(x) === want && b0 === b1; };
    ok(await refusedSame('/cams/modes', { cs: 'RS', m_RS: 'loud' }, 'e_mode') && await refusedSame('/cams/modes', { cs: 'ZZ', m_ZZ: 'warn' }, 'e_cc'), '10 a mode or a country not in the table: a message, the file untouched');
    r = await page(srv, '/cams?m=e_mode');
    ok(r.text.indexOf('Неизвестный режим.') >= 0 && (await page(srv, '/cams?m=<script>')).text.indexOf('<script>') < 0, '10 the message by its code, never the text of the URL');
    r = await form(srv, '/cams/sources', { ss: 'osm,fi_vayla', s_osm: '1' });
    s = JSON.parse(fs.readFileSync(IN('settings.json'), 'utf8'));
    ok(msgOf(r) === 'saved' && !('osm' in s.sources) && s.sources.fi_vayla === false && (await refusedSame('/cams/sources', { ss: 'waze', s_waze: '1' }, 'e_bad')),
        '10 sources on and off (one left at its default is not written: S-3b); an unknown source refused', JSON.stringify(s.sources));
    r = await form(srv, '/cams/refresh', {});
    s = JSON.parse(fs.readFileSync(IN('settings.json'), 'utf8'));
    ok(msgOf(r) === 'refresh' && s.refresh_n === 1, '10 «Обновить сейчас»: refresh_n + 1');
    ok(await refusedSame('/cams/accept_held', { source: 'osm', cc: 'RS', held: '<x>' }, 'e_held'), '10 accept_held with a malformed id: refused');
    r = await form(srv, '/cams/accept_held', { source: 'osm', cc: 'RS', held: 'osm-rs-1765879200000' });
    s = JSON.parse(fs.readFileSync(IN('settings.json'), 'utf8'));
    ok(msgOf(r) === 'accepted' && s.accept.length === 1 && s.accept[0].held === 'osm-rs-1765879200000', '10 «Принять новое»: the decision in settings.json accept');
    // own records
    r = await form(srv, '/cams/manual_add', { t: 'fixed', p: '44.81234, 20.45678', v: '50', d: '90', c: '', n: 'суперрадар <b>&</b>' });
    let man = JSON.parse(fs.existsSync(IN('manual.json')) ? fs.readFileSync(IN('manual.json'), 'utf8') : '{"items":[{}]}');
    ok(msgOf(r) === 'man_added' && man.items.length === 1 && man.items[0].cc === 'RS' && man.items[0].bearing === 90 && man.items[0].maxspeed === 50 && /^[0-9a-f]{12}$/.test(man.items[0].id),
        '10 «Добавить» an own camera in Belgrade (in the bboxes of RS and RO: the builder\'s grid of cameras says RS)', JSON.stringify(man.items[0]));
    r = await form(srv, '/cams/manual_add', { t: 'average_section', p: '44.80, 20.40', e: '44.82; 20.42', v: '', d: 'оба', c: 'RS', u: '1' });
    man = JSON.parse(fs.readFileSync(IN('manual.json'), 'utf8'));
    ok(msgOf(r) === 'man_added' && man.items[1].end_lat === 44.82 && man.items[1].bidir === true && man.items[1].unofficial === true, '10 ... an unofficial section with its end ("44.82; 20.42"), both ways');
    const badAdds = [[{ t: 'fixed', p: '91, 20' }, 'e_point'], [{ t: 'fixed', p: 'Belgrade' }, 'e_point'], [{ t: 'average_section', p: '44.8, 20.4' }, 'e_end'], [{ t: 'fixed', p: '44.8, 20.4', v: '999' }, 'e_limit'],
        [{ t: 'fixed', p: '44.8, 20.4', d: 'north' }, 'e_dir'], [{ t: 'fixed', p: '44.8, 20.4', n: 'x'.repeat(81) }, 'e_note'], [{ t: 'fixed', p: '44.8, 20.4', c: 'ZZ' }, 'e_cc'], [{ t: 'radar', p: '44.8, 20.4' }, 'e_type'],
        [{ t: 'fixed', p: '0.000123, 0.000456' }, 'e_cc'], [{ t: 'fixed', p: '45.7967, 15.9986' }, 'e_cc_pick']];
    let allRef = true;
    for (const [f, want] of badAdds) if (!await refusedSame('/cams/manual_add', f, want)) { allRef = false; info('10 manual_add ' + JSON.stringify(f).slice(0, 60) + ' not refused as ' + want); }
    ok(allRef, '10 «Добавить» refuses a bad place, a section without its end, a limit over 300, a direction, a long note, an unknown country or type, a place near a border without a country; manual.json untouched');
    r = await page(srv);
    ok(r.text.indexOf('суперрадар &lt;b&gt;&amp;&lt;/b&gt;') >= 0 && r.text.indexOf('<b>&</b>') < 0, '10 the owner\'s note escaped on the page');
    ok(await refusedSame('/cams/manual_del', { id: '000000000000' }, 'e_id'), '10 «Удалить» an id that is not there: refused');
    r = await form(srv, '/cams/manual_del', { id: man.items[1].id });
    ok(msgOf(r) === 'man_deleted' && JSON.parse(fs.readFileSync(IN('manual.json'), 'utf8')).items.length === 1, '10 «Удалить»');
    // marks: camera, not here, reject, unhide
    const mk = (o) => Object.assign({ id: 'mark-' + crypto.randomBytes(4).toString('hex'), t: NOW0 - 60000, lat: 44.8149354, lon: 20.4502801, hdg: 86, kmh: 36, kind: 'camera' }, o);
    const cam = mk({}), no = mk({ kind: 'not_here', k: P.key31('osm:n9000005') }), rej = mk({ kind: 'mobile' }), lone = mk({ kind: 'not_here', lat: 44.9, lon: 20.9 });
    const g0 = await RC.request(srv, { method: 'POST', path: '/api/v1/cams/marks', headers: bearer({ 'content-type': 'application/json' }), body: JSON.stringify({ marks: [cam, no, rej, lone] }) });
    ok(g0.status === 201, '10 (four marks from the car)', g0.status);
    B.clock.now += 30000;
    await B.c.pass();
    r = await page(srv);
    const back = G.dest(S.r6(cam.lat), S.r6(cam.lon), 266, 20);
    ok(r.text.indexOf('здесь камера') >= 0 && r.text.indexOf('value="' + back[0].toFixed(6) + ', ' + back[1].toFixed(6) + '"') >= 0 && /камеры нет[^]*?камера 50 км\/ч, \d+ м/.test(r.text),
        '10 the marks on the page: the place moved back by 2 s at the speed for «Принять»; the nearest camera and its distance', back.join(',') + ' ' + (r.text.match(/Отметки из машины[^]*?<\/table>/) || [''])[0].replace(/<[^>]+>/g, ' ').slice(0, 700));
    r = await form(srv, '/cams/mark_accept', { id: cam.id, t: 'fixed', p: back[0].toFixed(6) + ', ' + back[1].toFixed(6), v: '50', d: '86' });
    let ms = JSON.parse(fs.readFileSync(IN('marks.json'), 'utf8')).marks;
    const ca = ms.find((x) => x.id === cam.id);
    ok(msgOf(r) === 'mark_accepted' && ca.state === 'accepted' && ca.rec && ca.rec.type === 'fixed' && ca.rec.bearing === 86 && ca.rec.cc === 'RS', '10 «Принять» a camera mark: accepted with its record', JSON.stringify(ca));
    r = await form(srv, '/cams/mark_accept', { id: no.id });
    ms = JSON.parse(fs.readFileSync(IN('marks.json'), 'utf8')).marks;
    ok(msgOf(r) === 'mark_accepted' && ms.find((x) => x.id === no.id).hide === 'osm:n9000005', '10 «Принять» «камеры нет»: the nearest camera of the base (by its key) to hide', JSON.stringify(ms.find((x) => x.id === no.id)));
    ok(await refusedSame('/cams/mark_accept', { id: lone.id }, 'e_near'), '10 «камеры нет» with no camera near: refused');
    ok(await refusedSame('/cams/mark_accept', { id: rej.id, t: 'fixed', p: '44.8, 20.4' }, 'e_type'), '10 a mobile-post mark cannot become a fixed camera');
    r = await form(srv, '/cams/mark_reject', { id: rej.id });
    ok(msgOf(r) === 'mark_rejected' && JSON.parse(fs.readFileSync(IN('marks.json'), 'utf8')).marks.find((x) => x.id === rej.id).state === 'rejected' && await refusedSame('/cams/mark_reject', { id: rej.id }, 'e_mark'),
        '10 «Отклонить»; a decided mark cannot be decided again');
    B.clock.now += 30000;
    await B.c.pass();
    r = await page(srv);
    ok(/Скрытые<\/h2>[^]*?камера[^]*?name="id" value="/.test(r.text) && r.text.indexOf('value="' + no.id + '"><button>Вернуть') >= 0, '10 the hidden camera listed with «Вернуть»');
    r = await form(srv, '/cams/unhide', { id: no.id });
    ok(msgOf(r) === 'unhidden' && JSON.parse(fs.readFileSync(IN('marks.json'), 'utf8')).marks.find((x) => x.id === no.id).state === 'returned', '10 «Вернуть»');
    // escaping of what the builder wrote (a less trusted process), and a builder that stopped
    const st = outJ(cams, 'status.json');
    st.jobs['osm:RS'].err = '<script>e</script>';
    st.jobs['osm:RS'].fails = 3;
    st.warnings = [{ code: 'plaza_missing', corridor: '<img src=x onerror=1>', n: 2 }];
    fs.writeFileSync(path.join(cams, 'out', 'status.json'), JSON.stringify(st));
    const sm = outJ(cams, 'summary.json');
    sm.countries.RS.sources['<b>x</b>'] = 5;
    fs.writeFileSync(path.join(cams, 'out', 'summary.json'), JSON.stringify(sm));
    r = await page(srv);
    ok(r.text.indexOf('<script>e') < 0 && r.text.indexOf('<img src=x') < 0 && r.text.indexOf('<b>x</b>') < 0 && r.text.indexOf('&lt;img src=x onerror=1&gt;') >= 0 && /ошибка 3 раз подряд/.test(r.text),
        '10 whatever the builder wrote is escaped (its files are from a less trusted process); errors 3 times in a row shown');
    st.at = srv.clock.now - 20 * 60000;
    fs.writeFileSync(path.join(cams, 'out', 'status.json'), JSON.stringify(st));
    r = await page(srv);
    ok(/Сборщик камер не отвечает с \d\d\.\d\d \d\d:\d\d\. На сервере: docker compose ps cams; docker compose logs cams/.test(r.text), '10 an old pulse (20 min): «Сборщик камер не отвечает с ...»');
    fs.writeFileSync(path.join(cams, 'out', 'status.json'), '{broken');
    r = await page(srv);
    ok(r.status === 200 && /Сборщик камер ещё не отвечал/.test(r.text), '10 a broken status.json is a missing one: the page still shows');
    await srv.close(); await B.c.close(); await ovp.close();
}

/* ======================= 11. one writer ======================= */

async function checkWriters() {
    const data = tmpDir();
    const cams = path.join(data, 'cams');
    const ovp = await fakeServer(overpassHandler({ RS: els('osm/rs_belgrade.json').concat(els('osm/rs_tolls.json')) }));
    writeIn(cams, 'settings.json', settingsFor(['RS']));
    writeIn(cams, 'manual.json', { v: 1, items: [] });
    writeIn(cams, 'marks.json', { v: 1, marks: [] });
    const srv = await receiver(data);
    const B = await builder(cams, { endpoints: [ovp.base + '/api/interpreter'] });
    const inSha = () => ['settings.json', 'manual.json', 'marks.json'].map((f) => fileSha(path.join(cams, 'in', f))).join();
    const before = inSha();
    fs.chmodSync(path.join(cams, 'in'), 0o500);
    await B.c.pass();
    fs.chmodSync(path.join(cams, 'in'), 0o700);
    const bad = B.lines.filter((l) => /"lvl":"error"/.test(l));
    ok(!bad.length && packOf(cams, 'rs') && inSha() === before, '11 the builder with data/cams/in read-only: a full pass, no write error, in/ untouched', bad.join('').slice(0, 200));
    const outList = () => { const out = []; const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((x) => { const p = path.join(d, x.name); if (x.isDirectory()) walk(p); else out.push(p + ':' + fileSha(p)); }); walk(path.join(cams, 'out')); return out.sort().join(); };
    const o0 = outList();
    chmodRO(path.join(cams, 'out'), true);
    const acts = [['/cams/modes', { cs: 'RS', m_RS: 'warn', f_RS: '1' }], ['/cams/sources', { ss: 'osm', s_osm: '1' }], ['/cams/refresh', {}], ['/cams/accept_held', { source: 'osm', cc: 'RS', held: 'osm-rs-1' }],
        ['/cams/manual_add', { t: 'fixed', p: '44.81, 20.46' }]];
    const res = [];
    for (const [p, f] of acts) res.push(msgOf(await form(srv, p, f)));
    const pg = await page(srv);
    chmodRO(path.join(cams, 'out'), false);
    ok(res.every((m) => m && !/^e_/.test(m)) && pg.status === 200 && outList() === o0, '11 the page\'s actions with data/cams/out read-only: all done, out/ untouched', res.join(','));
    await srv.close(); await B.c.close(); await ovp.close();
}
function chmodRO(d, ro) {
    const walk = (x) => { fs.readdirSync(x, { withFileTypes: true }).forEach((e) => { if (e.isDirectory()) walk(path.join(x, e.name)); }); fs.chmodSync(x, ro ? 0o500 : 0o700); };
    walk(d);
}

/**
 * The receiver against a compromised builder (review S-2 of 17.12.2026): the builder's files written as dense JSON
 * ([{},{},...], about 22 times its bytes on the heap) right at the receiver's caps; the receiver in a child process with a
 * 128 MB heap (half its container's 256 MB) answers /cams and its actions and does not die.
 */
async function checkReceiverHeap() {
    const data = tmpDir();
    const out = path.join(data, 'cams', 'out');
    fs.mkdirSync(path.join(out, 'packs'), { recursive: true });
    const dense = (cap) => { const head = '{"v":1,"x":[', n = Math.floor((cap - head.length - 4) / 3); return head + '{},'.repeat(n) + '{}]}'; };
    const files = { 'status.json': S.OUT_MAX.status, 'summary.json': S.OUT_MAX.summary, 'marks_view.json': S.OUT_MAX.marks_view, 'cc_grid.json': S.OUT_MAX.cc_grid };
    Object.keys(files).forEach((f) => fs.writeFileSync(path.join(out, f), dense(files[f])));
    fs.writeFileSync(path.join(out, 'packs', 'current.json'), dense(S.OUT_MAX.current));
    const sizes = Object.keys(files).map((f) => f + ' ' + (fs.statSync(path.join(out, f)).size / 1048576).toFixed(2) + ' MiB').join(', ');
    const c = cp.spawnSync(process.execPath, ['--max-old-space-size=128', __filename, '--child-receiver', data], { encoding: 'utf8', timeout: 60000 });
    let res = null;
    try { res = JSON.parse(String(c.stdout).trim().split('\n').pop()); } catch (e) { res = null; }
    ok(c.status === 0 && res && res.page === 200 && res.add === 303 && res.after === 200,
        '11 the builder\'s files as dense JSON at the receiver\'s caps (' + sizes + '): /cams answers, an action reading cc_grid answers, the receiver lives (128 MB heap)',
        'exit ' + c.status + ' ' + JSON.stringify(res) + ' ' + String(c.stderr).slice(-200));
    // a status.json one byte over its cap is a missing one (the cap is the receiver's, whatever the builder writes)
    const st = { v: 1, at: NOW0, on: true, jobs: {}, pad: '' };
    st.pad = 'x'.repeat(S.OUT_MAX.status - JSON.stringify(st).length + 1);
    fs.writeFileSync(path.join(out, 'status.json'), JSON.stringify(st));
    st.pad = 'x'.repeat(S.OUT_MAX.status - JSON.stringify(Object.assign({}, st, { pad: '' })).length - 1);
    const srv = await receiver(data);
    const over = await page(srv);
    fs.writeFileSync(path.join(out, 'status.json'), JSON.stringify(st));
    const under = await page(srv);
    await srv.close();
    ok(/Сборщик камер ещё не отвечал/.test(over.text) && !/Сборщик камер ещё не отвечал/.test(under.text) && fs.statSync(path.join(out, 'status.json')).size === S.OUT_MAX.status - 1,
        '11 the receiver reads out/status.json up to ' + S.OUT_MAX.status + ' bytes: one byte over and it counts as missing');
}

async function childReceiver(data) {
    const srv = await receiver(data);
    const r1 = await page(srv);
    const r2 = await form(srv, '/cams/manual_add', { t: 'fixed', p: '44.81, 20.46', c: 'RS' });
    const r3 = await page(srv);
    await srv.close();
    process.stdout.write(JSON.stringify({ page: r1.status, add: r2.status, after: r3.status }) + '\n');
}

/* ======================= 12. end to end ======================= */

async function checkE2E() {
    const data = tmpDir();
    const cams = path.join(data, 'cams');
    const srv = await receiver(data);
    const F = await fullBuild(cams);
    const c = F.B.c;
    let r = await apiGet(srv, '/api/v1/cams/index');
    const sets = r.json.sets.map((s) => s.set);
    r = await apiGet(srv, '/api/v1/cams?set=europe');
    const eu = P.decode(JSON.parse(zlib.gunzipSync(r.buf).toString('utf8')));
    const has = (id) => eu.k.indexOf(P.key31(id)) >= 0;
    const etag0 = r.headers.etag, serial0 = Number(r.headers['x-cams-serial']);
    const nSec = (corr) => Object.keys(eu.sec).filter((row) => eu.sec[row].corridor === corr).length;
    ok(r.status === 200 && eu.ok && has('osm:n7777750241') && has('osm:n7777750242') && has('pl:PDW.O.2.001-pt') && has('no:78774532') && has('lu:68') && has('be:214699') && nSec('A1-S:f') === 29 && nSec('A1-N:b') === 12,
        '12 the builder on the fixtures -> packs -> the receiver -> decode: the cameras of every source, the toll sections by corridor', sets.join(',') + ' ' + eu.n);
    ok(eu.cc.filter((x) => x === 'FR').length > 0 && eu.type.filter((t, i) => eu.cc[i] === 'FR').every((t) => t === 'zone'), '12 France in europe: zones only');
    const s = settingsFor(['RS', 'HR', 'CZ', 'HU', 'PL', 'FR', 'NO', 'LU', 'BE', 'IT', 'FI'], { sources: { it_bz: true } });
    writeIn(cams, 'settings.json', s);
    r = await form(srv, '/cams/modes', { cs: 'FR', m_FR: 'off', f_FR: '1', b_FR: '1' });
    F.B.clock.now += 30000;
    await c.pass();
    r = await apiGet(srv, '/api/v1/cams?set=europe', { 'if-none-match': etag0 });
    const eu2 = r.status === 200 ? P.decode(JSON.parse(zlib.gunzipSync(r.buf).toString('utf8'))) : { cc: ['FR'] };
    const fr = await apiGet(srv, '/api/v1/cams?set=fr');
    ok(r.status === 200 && eu2.cc.indexOf('FR') < 0 && Number(r.headers['x-cams-serial']) > serial0 && r.headers.etag !== etag0 && fr.status === 404 && eu2.meta.cc.FR.mode === 'off',
        '12 the owner sets France «Выключено» on /cams -> next pass: no France in europe, a new serial and ETag, the fr pack gone', r.status + ' ' + r.headers.etag);
    const mk = (o) => Object.assign({ id: 'mark-' + crypto.randomBytes(4).toString('hex'), t: NOW0, lat: 44.8199, lon: 20.4497, hdg: 10, kmh: 0, kind: 'camera' }, o);
    const camMark = mk({ lat: 44.8001, lon: 20.4801 }), noMark = mk({ kind: 'not_here', lat: 44.8149354, lon: 20.4502801, k: P.key31('osm:n7777750241') });
    await postMarks(srv, { marks: [camMark, noMark] });
    F.B.clock.now += 30000;
    await c.pass();
    await form(srv, '/cams/mark_accept', { id: camMark.id, t: 'fixed', p: '44.8001, 20.4801', v: '60', d: '' });
    await form(srv, '/cams/mark_accept', { id: noMark.id });
    F.B.clock.now += 30000;
    await c.pass();
    r = await apiGet(srv, '/api/v1/cams?set=rs');
    const rs = P.decode(JSON.parse(zlib.gunzipSync(r.buf).toString('utf8')));
    const iOwn = rs.k.indexOf(P.key31('own:' + camMark.id));
    ok(iOwn >= 0 && rs.lim[iOwn] === 60 && rs.q[iOwn] === 3, '12 an accepted «здесь камера» -> an own record in the pack (limit 60, q 3)', iOwn);
    ok(rs.k.indexOf(P.key31('osm:n7777750241')) < 0 && rs.k.indexOf(P.key31('osm:n7777750242')) >= 0, '12 an accepted «камеры нет» -> that camera is not in the pack (the opposite one stays)');
    await srv.close(); await c.close(); await F.ovp.close(); await F.feeds.close();
    return data;
}

/* ======================= 14. crashes, restarts, the pulse, memory ======================= */

/** Polls cond (sync or async) every 20 ms for at most ms. */
async function until(cond, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 5000)) { if (await cond()) return true; await new Promise((r) => setTimeout(r, 20)); }
    return !!(await cond());
}

/** The builder in a child process (heapMb old space, as in compose): one pass, then close; its log lines on stdout. */
function spawnBuilder(o, heapMb, nodeArgs) {
    const args = ['--max-old-space-size=' + (heapMb || 160)].concat(nodeArgs || [], [__filename, '--child-builder', JSON.stringify(o)]);
    const r = { out: '', err: '', code: undefined, signal: undefined };
    r.ch = cp.spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    r.ch.stdout.on('data', (d) => { r.out += d; });
    r.ch.stderr.on('data', (d) => { r.err += d; });
    r.done = new Promise((res) => r.ch.on('exit', (code, signal) => { r.code = code; r.signal = signal; r.lines().forEach((l) => { if (/^\{"t"/.test(l)) LOGS.push(l); }); res(r); }));
    r.lines = () => r.out.split('\n').filter(Boolean);
    r.result = () => { const l = r.lines().filter((x) => /"child":"done"/.test(x)).pop(); try { return JSON.parse(l); } catch (e) { return null; } };
    return r;
}

/** The child side: o = { dir, endpoints, now, urls, overpassMs, mem }; a virtual clock that sleeps cost nothing. */
async function childBuilder(o) {
    const t0 = Date.now();
    let virt = 0, peak = 0;
    const sampler = o.mem ? setInterval(() => { const h = process.memoryUsage().heapUsed; if (h > peak) peak = h; }, 5) : null;
    const c = await CM.start({
        env: { RECV_TZ: 'Europe/Belgrade' }, sink: (l) => process.stdout.write(l + '\n'),
        over: { now: () => o.now + virt + (Date.now() - t0), sleep: async (ms) => { virt += ms; }, endpoints: o.endpoints, allowHttpLocal: true, urls: o.urls || {}, dataDir: o.dir, noTimer: true,
            timeouts: { connect: 3000, overpass: o.overpassMs || 20000, other: 5000 } }
    });
    await c.pass();
    let mem = null;
    if (o.mem) {
        clearInterval(sampler);
        if (global.gc) global.gc();
        mem = { heap: process.memoryUsage().heapUsed, peak, maxRss: process.resourceUsage().maxRSS * 1024, limit: require('v8').getHeapStatistics().heap_size_limit };
    }
    await c.close();
    process.stdout.write(JSON.stringify({ child: 'done', jobs: c.state.jobs, mem }) + '\n');
}

/** Belgrade local time of the day of ms -> utc ms. */
function belgrade(ms, hh, mm) {
    const d = new Date(ms);
    const guess = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hh, mm);
    const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Belgrade', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(guess)).split(':').map(Number);
    return guess - ((f[0] * 60 + f[1]) - (hh * 60 + mm)) * 60000;
}

async function checkLife() {
    // ---- a job that kills the process: tried once more an hour later, then only at its term (review S-1, O-2).
    // Serbia answers, then Croatia's request hangs and the process is killed in it: Croatia's job is the second of the
    // pass, so status.json was written moments before it (the pulse alone would not have saved its try).
    {
        const data = tmpDir(), dir = path.join(data, 'cams');
        let mode = 'hang';
        const ovp = await fakeServer((req, body) => (ccOfQuery(body) === 'HR' && mode === 'hang' ? { hang: true } :
            { status: 200, body: { elements: [AREA].concat(ccOfQuery(body) === 'HR' ? camNodes(2, 970000000) : camNodes(3)) } }));
        writeIn(dir, 'settings.json', settingsFor(['RS', 'HR'], { sources: { rs_toll: false } }));
        const ep = [ovp.base + '/api/interpreter'];
        const st = () => outJ(dir, 'status.json') || {};
        const job = () => (st().jobs || {})['osm:HR'] || {};
        const hrHits = () => ovp.hits.filter((h) => ccOfQuery(h.body) === 'HR').length;
        const killAtHit = async (now) => {
            const n0 = hrHits();
            const c = spawnBuilder({ dir, endpoints: ep, now });
            const hit = await until(() => hrHits() > n0, 20000);
            c.ch.kill('SIGKILL');
            await c.done;
            return hit;
        };
        const quiet = async (now) => {
            const n0 = ovp.hits.length;
            const c = spawnBuilder({ dir, endpoints: ep, now });
            await c.done;
            return { asked: ovp.hits.slice(n0).map((h) => ccOfQuery(h.body)).sort().join(','), code: c.code };
        };
        const T = NOW0;
        const h1 = await killAtHit(T);
        const j1 = job();
        ok(h1 && j1.last_try >= T && j1.last_try < T + 120000 && j1.unfinished === 1 && st().job && st().job.key === 'osm:HR' && (st().jobs['osm:RS'] || {}).count === 3,
            '14 the builder killed during its Overpass request (Croatia, the pass\'s second job): the try is already in status.json (last_try, unfinished 1, the job)', JSON.stringify(j1));
        const srv0 = await receiver(data);
        const pg0 = await page(srv0);
        ok(/Сейчас: OSM, Хорватия/.test(pg0.text) && pg0.text.indexOf('не отвечает') < 0, '14 /cams while a job runs (a fresh pulse): «Сейчас: OSM, Хорватия», not «не отвечает» (review O-3)');
        await srv0.close();
        const q1 = await quiet(T + 30 * 60000);
        ok(q1.code === 0 && q1.asked === '' && job().unfinished === 1, '14 ... a restart 30 min later asks nothing (the hour holds across a crash)', JSON.stringify(q1));
        const h2 = await killAtHit(T + 61 * 60000);
        ok(h2 && job().unfinished === 2, '14 ... an hour after the try it is tried once more; killed again: unfinished 2', JSON.stringify(job()));
        const q2 = await quiet(T + 3 * 3600000);
        ok(q2.code === 0 && q2.asked === '', '14 ... cut short twice in a row: not again until its term (Croatia: 3 days), however often it restarts', JSON.stringify(q2));
        const srv = await receiver(data);
        const pg = await page(srv);
        ok(/OSM, Хорватия: сборщик прерывался на этом задании 2 раза подряд/.test(pg.text), '14 ... /cams says the job keeps cutting the builder short');
        await srv.close();
        mode = 'ok';
        const q3 = await quiet(T + 4 * 86400000);
        ok(q3.code === 0 && q3.asked === 'HR,RS' && job().unfinished === 0 && job().count === 2, '14 ... at its term it runs; done: unfinished 0', JSON.stringify(q3) + ' ' + JSON.stringify(job()));
        await ovp.close();
    }
    // ---- answers the 160 MB heap cannot take: over the 24 MiB cap, or dense enough to swell past the heap (review S-1)
    {
        const dir = tmpDir();
        const big = '{"elements":[{"type":"area","id":1},' + Array(400000).fill(JSON.stringify(camNodes(1)[0])).join(',') + ']}';     // about 60 MiB unpacked, gzip on the wire
        const dense = '{"elements":[{"type":"area","id":1},' + '{},'.repeat(7000000) + '{}]}';                                         // about 20 MiB: under the cap
        const A = await fakeServer(() => ({ status: 200, body: big, gzip: true }));
        const Bd = await fakeServer(() => ({ status: 200, body: dense }));
        const Cg = await fakeServer(overpassHandler({ RS: camNodes(5) }));
        writeIn(dir, 'settings.json', settingsFor(['RS'], { sources: { rs_toll: false } }));
        const c = spawnBuilder({ dir, endpoints: [A.base + '/api/interpreter', Bd.base + '/api/interpreter', Cg.base + '/api/interpreter'], now: NOW0 });
        await c.done;
        const codes = c.lines().filter((l) => /"status":"retry"/.test(l)).map((l) => JSON.parse(l).code);
        const res = c.result();
        info('14 a ' + (big.length / 1048576).toFixed(0) + ' MiB answer and a ' + (dense.length / 1048576).toFixed(0) + ' MiB dense one under --max-old-space-size=160: ' + codes.join(', ') + '; exit ' + c.code);
        ok(c.code === 0 && codes.join(',') === 'too_big,too_dense' && res && res.jobs['osm:RS'].count === 5,
            '14 under the container\'s heap (160 MB): a 60 MiB answer refused by the cap (too_big), a dense 20 MiB one before its parse (too_dense); the third mirror\'s taken; the process lives',
            'exit ' + c.code + ' ' + c.signal + ' ' + codes.join(',') + ' ' + c.err.slice(-200));
        await A.close(); await Bd.close(); await Cg.close();
        // a feed's job: a dense page, or pages over 24 MiB together (NVDB follows up to 20 pages)
        const page9 = JSON.stringify({ objekter: Array.from({ length: 30000 }, (x, i) => ({ id: 70000000 + i, geometri: { wkt: 'POINT (61.5506 5.6873)' }, egenskaper: [{ navn: 'Merknad', verdi: 'x'.repeat(200) }] })) });
        let nv = null;
        const NV = await fakeServer((req) => {
            if (/dense/.test(req.url)) return { body: '{"objekter":[' + '{},'.repeat(2500000) + '{}]}' };
            const n = Number((/p(\d+)/.exec(req.url) || [0, 1])[1]);
            const j = JSON.parse(page9);
            j.metadata = { returnert: 30000, 'sidestørrelse': 30000, neste: { href: nv.base + '/big/p' + (n + 1) } };
            return { body: j };
        });
        nv = NV;
        for (const [name, pts, want] of [['a dense page of 7 MiB', '/dense', 'too_dense'], ['pages of ' + (page9.length / 1048576).toFixed(0) + ' MiB, over 24 MiB together', '/big/p1', 'too_big']]) {
            const d2 = tmpDir();
            writeIn(d2, 'settings.json', settingsFor(['NO'], { sources: { osm: false } }));
            const cn = spawnBuilder({ dir: d2, endpoints: [], now: NOW0, urls: { no_nvdb: { points: NV.base + pts, sections: NV.base + '/none' } } });
            await cn.done;
            const rn = cn.result(), jn = rn && rn.jobs['no_nvdb:NO'];
            ok(cn.code === 0 && jn && jn.err === want && !jn.count, '14 a feed under the 160 MB heap: ' + name + ' -> the job refused (' + want + ') before it can swell the heap; the process lives',
                'exit ' + cn.code + ' ' + JSON.stringify(jn) + ' ' + cn.err.slice(-200));
        }
        await NV.close();
    }
    // ---- stopping during a request: cut within docker's 15 s, counted as cut short (review O-2)
    {
        const dir = tmpDir();
        const ovp = await fakeServer(() => ({ hang: true }));
        writeIn(dir, 'settings.json', settingsFor(['RS'], { sources: { rs_toll: false } }));
        const B = await builder(dir, { endpoints: [ovp.base + '/api/interpreter'], over: { timeouts: { connect: 10000, overpass: 10000, other: 1500 } } });
        const p = B.c.pass();
        await until(() => ovp.hits.length === 1, 5000);
        const t0 = Date.now();
        await B.c.close();
        await p;
        const ms = Date.now() - t0;
        const j = (outJ(dir, 'status.json') || { jobs: {} }).jobs['osm:RS'] || {};
        ok(ms < 2000 && j.unfinished === 1 && !j.fails && !j.err, '14 close() during an Overpass request cuts it at once (' + ms + ' ms; docker kills after 15 s), the job counted as cut short, not failed', JSON.stringify(j));
        await ovp.close();
    }
    // ---- the pulse during a long job, the owner's changes between its tries (review O-3)
    {
        const dir = tmpDir();
        let B = null;
        const snaps = [];
        const ovp = await fakeServer(() => {
            const s0 = outJ(dir, 'status.json') || {};
            snaps.push({ lag: B.clock.now - s0.at, key: s0.job && s0.job.key, n: s0.job && s0.job.try, own: !!(packOf(dir, 'rs') && packOf(dir, 'rs').d.k.indexOf(P.key31('man:dddddddddddd')) >= 0) });
            if (snaps.length === 3) writeIn(dir, 'manual.json', { v: 1, items: [{ id: 'dddddddddddd', type: 'fixed', lat: 44.81, lon: 20.46, maxspeed: 50, bearing: null, bidir: false, cc: 'RS', note: '', at: NOW0 }] });
            B.clock.now += 300000;                          // the answer takes 5 min (a busy Overpass), then fails
            return { status: 504, body: 'busy' };
        });
        writeIn(dir, 'settings.json', settingsFor(['RS'], { sources: { rs_toll: false } }));
        B = await builder(dir, { endpoints: [ovp.base + '/api/interpreter'] });
        await B.c.pass();
        ok(snaps.length === 8 && snaps.every((x, i) => x.lag <= 5 * 60000 && x.key === 'osm:RS' && x.n === i + 1),
            '14 a job of 8 tries of 5 min each (44 virtual minutes): status.json never older than the 5 min pulse, with the job and its try', JSON.stringify(snaps.map((x) => [Math.round(x.lag / 60000), x.n])));
        ok(!snaps[2].own && snaps[4].own && snaps[7].own, '14 ... an own record added during the job is in the pack before the job ends (between two tries)', JSON.stringify(snaps.map((x) => x.own)));
        await B.c.close(); await ovp.close();
    }
    // ---- Serbia's window opens during a long pass: its job goes next (review O-3)
    {
        const dir = tmpDir();
        let B = null;
        const order = [];
        const ovp = await fakeServer((req, body) => {
            const cc = ccOfQuery(body);
            order.push([cc, B.clock.now]);
            if (cc !== 'RS') B.clock.now += 40 * 60000;        // each of the others takes 40 min
            return { status: 200, body: { elements: [AREA].concat(cc === 'RS' ? camNodes(3) : camNodes(2, 980000000 + order.length * 10)) } };
        });
        const day = NOW0 + 86400000;                        // 17.12, 11:00 in Belgrade (belgrade() takes the date of its UTC day)
        const winOf = (seed) => { const key = new Date(day).toISOString().slice(0, 10); return 3 * 60 + Math.floor(crypto.createHash('sha256').update(seed + key).digest().readUInt32BE(0) / 4294967296 * 120); };
        let seed = null;
        for (let i = 0; i < 5000 && !seed; i++) { const x = crypto.createHash('sha256').update('s' + i).digest('hex').slice(0, 16); const w = winOf(x); if (w >= 3 * 60 + 5 && w <= 3 * 60 + 25) seed = x; }
        const yest = belgrade(day - 86400000, 5, 0), old = day - 9 * 86400000;
        const others = ['AT', 'CZ', 'NL', 'IE', 'DK'];
        const jobs = { 'osm:RS': { source: 'osm', cc: 'RS', last_try: yest, last_ok: yest, count: 3, unfinished: 0 } };
        others.forEach((cc) => { jobs['osm:' + cc] = { source: 'osm', cc, last_try: old, last_ok: old, count: 2, unfinished: 0 }; });
        fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'out', 'status.json'), JSON.stringify({ v: 1, jobs, seed, pub: {} }));
        writeIn(dir, 'settings.json', settingsFor(['RS'].concat(others), { sources: { rs_toll: false } }));
        B = await builder(dir, { endpoints: [ovp.base + '/api/interpreter'], now: belgrade(day, 2, 50) });
        await B.c.pass();
        const ccs = order.map((x) => x[0]);
        const tz = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Belgrade', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
        ok(seed && ccs.length === 6 && ccs[1] === 'RS' && ccs.indexOf('RS') === ccs.lastIndexOf('RS'),
            '14 a pass of 5 slow tier-3 jobs from 02:50; Serbia\'s window opens during the first: Serbia is the second job, not after the pass', order.map((x) => x[0] + ' ' + tz.format(new Date(x[1]))).join(', '));
        await B.c.close(); await ovp.close();
    }
    // ---- the night window's minute survives restarts (review O-5)
    {
        const dir = tmpDir();
        let clock = null;
        const ovp = await fakeServer(overpassHandler({ RS: camNodes(3) }), () => clock.now);
        writeIn(dir, 'settings.json', settingsFor(['RS'], { sources: { rs_toll: false } }));
        let B = await builder(dir, { endpoints: [ovp.base + '/api/interpreter'] });
        clock = B.clock;
        const nightEnd = belgrade(NOW0 + 86400000, 5, 30);
        while (clock.now < nightEnd) { await B.c.pass(); clock.now += 10 * 60000; }
        const seed0 = (outJ(dir, 'status.json') || {}).seed;
        await B.c.close();
        const rsHits = () => ovp.hits.filter((h) => ccOfQuery(h.body) === 'RS').length;
        const n0 = rsHits();
        const seeds = [];
        for (let i = 0; i < 8; i++) {
            B = await builder(dir, { endpoints: [ovp.base + '/api/interpreter'], now: belgrade(NOW0 + 86400000, 12, i) });
            clock = B.clock;
            await B.c.pass();
            seeds.push((outJ(dir, 'status.json') || {}).seed);
            await B.c.close();
        }
        ok(n0 === 2 && rsHits() === n0 && seeds.every((x) => x === seed0) && /^[0-9a-f]{16}$/.test(seed0),
            '14 Serbia fetched in its night window, then 8 restarts at noon: no fetch by day (the window\'s seed kept in status.json)', n0 + ' ' + rsHits() + ' ' + seeds.filter((x) => x !== seed0).length + ' seeds changed');
        await ovp.close();
    }
    // ---- memory: a Europe of synthetic cameras through the builder under the container's heap (review O-1)
    {
        const dir = tmpDir();
        const N = { RU: 9600 };
        const fetchCc = S.COUNTRIES.filter((c) => c.fetch).map((c) => c.cc);
        fetchCc.forEach((cc, i) => { if (!N[cc]) N[cc] = 1100; });
        const OVM = {};
        fetchCc.forEach((cc, i) => {
            const nodes = camNodes(N[cc], 100000000 + i * 1000000);
            const ways = nodes.map((n, k) => ({ type: 'way', id: 500000000 + i * 1000000 + k, nodes: [n.id - 1000000000, n.id, n.id + 1000000000], tags: { highway: k % 3 ? 'primary' : 'motorway', maxspeed: '90' } }));
            OVM[cc] = nodes.concat(ways);
        });
        const ovp = await fakeServer(overpassHandler(OVM));
        writeIn(dir, 'settings.json', settingsFor(fetchCc, { sources: { rs_toll: false, pl_canard: false, fr_radars: false, no_nvdb: false, lu_radar: false, be_bxl: false, it_bz: false, fi_vayla: false } }));
        const t0 = Date.now();
        const c = spawnBuilder({ dir, endpoints: [ovp.base + '/api/interpreter'], now: NOW0, mem: true }, 160, ['--expose-gc']);
        await c.done;
        const res = c.result(), m = res && res.mem;
        const total = Object.keys(N).reduce((a, k) => a + N[k], 0);
        const eu = packOf(dir, 'europe');
        const grid = fs.existsSync(path.join(dir, 'out', 'cc_grid.json')) ? fs.statSync(path.join(dir, 'out', 'cc_grid.json')).size : 0;
        if (m) info('14 memory: ' + fetchCc.length + ' countries, ' + total + ' cameras (RU ' + N.RU + ') in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s: heap after the pass ' + (m.heap / 1048576).toFixed(1) +
            ' MB, peak heap ' + (m.peak / 1048576).toFixed(0) + ' MB, peak RSS ' + (m.maxRss / 1048576).toFixed(0) + ' MB (heap limit ' + (m.limit / 1048576).toFixed(0) + ' MB); europe ' + (eu ? eu.e.bytes : 0) + ' B; cc_grid ' + grid + ' B');
        const effAll = S.effective({});
        const warnTotal = fetchCc.filter((cc) => effAll.countries[cc].mode === 'warn').reduce((a, cc) => a + N[cc], 0);
        ok(c.code === 0 && m && eu && eu.d.n >= warnTotal, '14 a full pass over ' + total + ' cameras under --max-old-space-size=160 (no crash), every camera of a warn country in the europe pack',
            'exit ' + c.code + ' rows ' + (eu && eu.d.n) + ' of ' + warnTotal + ' ' + c.err.slice(-200));
        ok(m && m.heap < 24 * 1048576 && m.peak < 85 * 1048576, '14 ... the bases stay on disk: heap after the pass under 24 MB, its peak under 85 MB (one country\'s records at a time; it was 40-44 and 94-100 MB)',
            m && (m.heap / 1048576).toFixed(1) + ' / ' + (m.peak / 1048576).toFixed(1));
        ok(grid > 0 && grid <= S.OUT_MAX.cc_grid && !c.lines().some((l) => /"too_big"/.test(l)), '14 ... the views stay under the receiver\'s caps', grid);
        await ovp.close();
    }
}

/* ======================= 13. privacy ======================= */

function checkPrivacy(dirs) {
    const coord = /-?\d{1,3}\.\d{4,}/;
    const noTime = LOGS.map((l) => { try { const o = JSON.parse(l); delete o.t; return JSON.stringify(o); } catch (e) { return l; } });
    const withCoord = noTime.filter((l) => coord.test(l));
    ok(LOGS.length > 50 && !withCoord.length, '13 no coordinate (a number with 4+ decimals) in any log line of the builder or the receiver', withCoord.slice(0, 2).join(' '));
    ok(!SECRETS.some((k) => LOGS.some((l) => l.indexOf(k) >= 0)), '13 no key in the log');
    ok(!LOGS.some((l) => /someone|"(uid|user|lat|lon|url)":/.test(l)), '13 no OSM user, no lat/lon/url field in the log', LOGS.filter((l) => /someone|"(uid|user|lat|lon|url)":/.test(l)).slice(0, 2).join(' '));
    const bad = [];
    dirs.forEach((d) => {
        const walk = (x) => fs.readdirSync(x, { withFileTypes: true }).forEach((e) => {
            const p = path.join(x, e.name);
            if (e.isDirectory()) return walk(p);
            let b = fs.readFileSync(p);
            if (/\.gz$/.test(p)) { try { b = zlib.gunzipSync(b); } catch (e2) { /* not gzip */ } }
            const s = b.toString('utf8');
            if (/"user"|"uid"|"changeset"|someone/.test(s)) bad.push(path.relative(d, p));
        });
        if (fs.existsSync(path.join(d, 'out'))) walk(path.join(d, 'out'));
    });
    ok(!bad.length && dirs.length > 0, '13 no user / uid / changeset anywhere in out/ (bases, caches, packs)', bad.join(','));
}

/* ======================= main ======================= */

async function main() {
    if (process.argv[2] === '--child-builder') return childBuilder(JSON.parse(process.argv[3]));
    if (process.argv[2] === '--child-receiver') return childReceiver(process.argv[3]);
    const t0 = Date.now();
    const watchdog = setTimeout(() => { console.log('FAIL cams_check did not finish in 240 s'); process.exit(1); }, 240000);
    watchdog.unref();
    try {
        checkFuse();
        checkCountries();
        await checkPack();
        checkOsm();
        await checkFeeds();
        checkMerge();
        await checkShrink();
        await checkNetwork();
        await checkPublish();
        await checkApi();
        await checkPage();
        await checkWriters();
        await checkReceiverHeap();
        const e2e = await checkE2E();
        await checkLife();
        checkPrivacy(TMP.filter((d) => fs.existsSync(path.join(d, 'out')) || fs.existsSync(path.join(d, 'cams', 'out'))).map((d) => (fs.existsSync(path.join(d, 'cams')) ? path.join(d, 'cams') : d)).concat([path.join(e2e, 'cams')]));
    } finally {
        TMP.forEach((d) => { try { chmodTree(d); fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* left */ } });
    }
    ok(FUSE.hits.length === 2, '13 the fuse saw no request but its own two (nothing left the machine)', FUSE.hits.join(','));
    console.log((failed ? 'FAIL' : 'ok') + ' cams_check: ' + passed + ' passed, ' + failed + ' failed, ' + skipped + ' skipped (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
    process.exit(failed ? 1 : 0);
}

if (require.main === module) main();
