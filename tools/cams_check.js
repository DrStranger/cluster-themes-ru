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
 *   3. OpenStreetMap: every rule of osm.js on osm/rules.json, the real samples, the query; user / uid never kept; the
 *      tiles of a big country (their bboxes, the kept ones, a made-up country joined from 4 and 16 tiles = one query),
 *      Overpass's remarks and error pages, a large country.
 *   4. The feeds: each fixture, the code pages, broken input, NVDB and Väylä paging, the portals' resource lookup,
 *      the Serbian toll sections.
 *   5. Merging: distances, directions, families, priorities, folding into sections, hiding, ids, first/last seen; the
 *      grid of the sections' ends against every section, and its time at a country's cap (G).
 *   6. The shrink guard: a source down 30 %, a country down 20 %, zero after 5..19, small numbers, «Принять новое».
 *   7. Network and schedule: mirrors on every kind of failure, the doubling pause and 8 tries, one request at a time,
 *      the gaps, the night window, tiers, feeds, refresh_n, in/ changes without the network, South Tyrol only when
 *      switched on, RECV_CAMS=off, https only, the User-Agent, X-Client; the server's tails of 18.12.2026: headers after
 *      the connect time-out, a mirror whose database is down, Austria's empty answer, the tiles split and kept, Germany
 *      in tiles, a job's tries shared by its tiles, a failed job again after 12 h; the review of 19.12.2026: a tile
 *      without a camera from another backend asked again (T1, OPS-2, H2), one backend's two mirrors (T2), the 12 h
 *      retry's own count (OPS-1), one parse budget for the tiles (H1, OPS-3), the mirror rules CAMS.md names (H3).
 *   8. Publishing: atomic, 5 kept, current.json, same content -> same serial and ETag, off countries, France's zones,
 *      Norway without mobile zones, expired mobile zones, the attribution; South Tyrol's checks of the day never as zones
 *      or once switched off, never merged.
 *   9. The receiver's API: index, 200 / 304 / 400 / 404 / 422 / 401 / 403 / 405 / 429, X-Sha256, marks and their errors.
 *  10. The page /cams: the login, the blocks, every action (same origin, refused fields leave the file alone),
 *      escaping, the footer, a builder that stopped answering.
 *  11. One writer: the builder with in/ read-only, the page with out/ read-only; the receiver (a child, 128 MB heap)
 *      against dense JSON at its caps.
 *  12. End to end: fixtures -> packs -> the receiver -> decode; France off; an accepted mark either way.
 *  13. Privacy: no coordinate, key or OSM user in any log line; no user / uid in out/.
 *  14. Crashes, restarts, the pulse, memory: the builder (a child, compose's --max-old-space-size=384) killed in a request and
 *      started again; 60 MiB and dense answers; close() in a request; the pulse and the owner's changes during a long
 *      job; Serbia's window during a long pass; the window's seed across restarts; a synthetic Europe's heap.
 *  15. File sources (the owner's camera files, SCDB ASC; invented rows only): the parser (P), the kinds (K), the sections
 *      and the car over them, one start with many ends (S), the country of a point (C), the merge with OSM and the official feeds, the hidden ones,
 *      one source twice and the last pass over a set (M), the builder end to end with the page (B, R), the budget of the
 *      file sources and a full builder pass at it, errors that never empty a set, a link for a folder, a crash on a set
 *      (P10, B8, B10-B13, R3), the europe pack over the car's cap at the budget (B14), files copied during a long pass
 *      read within minutes (between tries and jobs, a listing while a request waits, not beside a country's tiles; B15,
 *      B16, B18, B19), the packs' lines after a restart (B17), the pack under node:8.16.2-alpine (G), the docs and
 *      README's install command (D).
 *  16. A section's heading at its start (S1, Receiver 0.33): the pack bearing of a bent section is that of its first
 *      300 m (start -> end kept for 2-point, corridor, reversed and off-end lines); the car over it (cams_store +
 *      cams_match at 60 km/h) takes it at its start and not when crossing it; with today's start -> end it does neither.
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
const FD = require(path.join(ROOT, 'server', 'cams', 'files.js'));
const CO = require(path.join(ROOT, 'server', 'cams', 'country.js'));
const CB = require(path.join(ROOT, 'tools', 'cams_borders.js'));
const SCDB = require(path.join(ROOT, 'server', 'cams', 'files', 'scdb.js'));
const STORE = require(path.join(ROOT, 'shared', 'cams_store.js'));
const MATCH = require(path.join(ROOT, 'shared', 'cams_match.js'));
const CCS = require(path.join(ROOT, 'shared', 'cams_countries.js'));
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
/** Overpass's HTML error page (HTTP 200) as two mirrors gave it on 18.12.2026 while their database was down (g3 probe). */
const ovpPage = (msg) => '<?xml version="1.0" encoding="UTF-8"?>\n<html><head><title>OSM3S Response</title></head><body>\n' +
    '<p>The data included in this document is from www.openstreetmap.org. The data is made available under ODbL.</p>\n' +
    '<p><strong style="color:#FF0000">Error</strong>: runtime error: ' + msg + ' </p>\n</body></html>\n';
const OVP_DOWN_PAGE = ovpPage('open64: 2 No such file or directory /opt/osm/db//osm3s_osm_base Unix_Socket::7');
/** Overpass's own answer when it has no room for a query (HTTP 504 with its page): busy, never a split. */
const OVP_BUSY = { status: 504, body: ovpPage('open64: 0 Success /osm3s_osm_base Dispatcher_Client::request_read_and_idx::timeout. The server is probably too busy to handle your request.'), headers: { 'content-type': 'text/html' } };
/** The page of a mirror's nginx that gave up waiting for the query. */
const NGINX_504 = '<html>\r\n<head><title>504 Gateway Time-out</title></head>\r\n<body>\r\n<center><h1>504 Gateway Time-out</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n';
const els = (f) => fxj(f).elements.filter((e) => e.type !== 'area');

/** The tile of a query: the bbox after the cameras' area filter, or null (the whole country). */
const tileOfQuery = (body) => {
    const q = decodeURIComponent(String(body).replace(/^data=/, '').replace(/\+/g, ' '));
    const m = /node\["highway"="speed_camera"\]\(area\.a\)\((-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\)/.exec(q);
    return m ? m.slice(1, 5).map(Number) : null;
};
/**
 * The elements of a tile as Overpass gives them: nodes inside its bbox (edges included), the ways of those nodes, the
 * relations with a member inside it; every other element as it is.
 */
function inTile(list, box) {
    if (!box) return list;
    const inB = (lat, lon) => lat >= box[0] && lat <= box[2] && lon >= box[1] && lon <= box[3];
    const nodes = new Set(list.filter((e) => e.type === 'node' && inB(e.lat, e.lon)).map((e) => e.id));
    return list.filter((e) => (e.type === 'node' ? nodes.has(e.id) : e.type === 'way' && Array.isArray(e.nodes) ? e.nodes.some((id) => nodes.has(id)) :
        e.type === 'relation' && Array.isArray(e.members) ? e.members.some((m) => (m.type === 'node' && nodes.has(m.ref)) || (typeof m.lat === 'number' && inB(m.lat, m.lon)) ||
            (Array.isArray(m.geometry) && m.geometry.some((g) => g && inB(g.lat, g.lon)))) : true));
}

/** The Overpass of the tests: answers per country from OV[cc] (elements; a tile's query: those in its bbox), empty (with an area) otherwise. */
function overpassHandler(OV, plan) {
    return (req, body, srv) => {
        const cc = ccOfQuery(body);
        if (plan && plan.length) {
            const p = plan.shift();
            if (p) return p;
        }
        return { status: 200, body: { version: 0.6, generator: 'fake', elements: [AREA].concat(inTile(OV[cc] || [], tileOfQuery(body))) } };
    };
}

/**
 * A made-up OpenStreetMap of one country for the tiles (§3, §7): camera nodes on a grid over bbox b (some exactly on the
 * lines that halve it), each on a road of its own and every fourth pair on one road (a road with a forward camera in
 * one tile and a plain one in the next), maxspeed relations whose "from" lies in another tile than their device.
 * answer(box) gives what Overpass gives for the builder's query of that bbox (null: the whole country): the area, the
 * cameras (out meta, with user and uid), their roads (out body; out geom for those of forward / backward cameras), the
 * relations with a member inside (out geom meta); each group by id.
 */
function osmWorld(b, n) {
    const nodes = [], ways = [], rels = [];
    const ml = Math.round((b[0] + b[2]) / 2 * 1e4) / 1e4, mo = Math.round((b[1] + b[3]) / 2 * 1e4) / 1e4;
    for (let i = 0; i < n; i++) {
        const lat = i % 7 === 0 ? ml : G.r6(b[0] + (b[2] - b[0]) * ((i * 37) % 97 + 0.5) / 97), lon = i % 11 === 0 ? mo : G.r6(b[1] + (b[3] - b[1]) * ((i * 53) % 89 + 0.5) / 89);
        const dir = i % 5 === 0 ? 'forward' : i % 5 === 1 ? 'backward' : String((i * 29) % 360);
        nodes.push({ type: 'node', id: 9100000 + i, lat, lon, timestamp: '2026-10-01T00:00:00Z', user: 'someone', uid: 7, version: 3, changeset: 9, tags: { highway: 'speed_camera', direction: dir, maxspeed: i % 3 ? String(50 + 10 * (i % 4)) : undefined } });
    }
    nodes.forEach((nd) => { if (nd.tags.maxspeed === undefined) delete nd.tags.maxspeed; });
    const geo = (id, lat, lon) => ({ type: 'node', id, lat, lon });
    for (let i = 0; i < n; i += 1) {
        const c = nodes[i], c2 = i % 4 === 0 && nodes[i + 1] ? nodes[i + 1] : null;
        const pts = [geo(9500000 + i * 3, c.lat - 0.001, c.lon - 0.001), c].concat(c2 ? [c2] : []).concat([geo(9500000 + i * 3 + 1, (c2 || c).lat + 0.001, (c2 || c).lon + 0.002)]);
        ways.push({ type: 'way', id: 8100000 + i, nodes: pts.map((p) => p.id), geometry: pts.map((p) => ({ lat: p.lat, lon: p.lon })), tags: { highway: i % 6 ? 'primary' : 'motorway', maxspeed: '90' } });
        if (c2) i++;
    }
    for (let k = 0; k + 3 < n; k += 9) {
        const dev = nodes[k + 3], from = nodes[(k + n / 2) % n];
        rels.push({ type: 'relation', id: 7100000 + k, timestamp: '2026-09-01T00:00:00Z', user: 'someone', uid: 7, tags: { type: 'enforcement', enforcement: 'maxspeed', maxspeed: '70' },
            members: [{ type: 'node', ref: 9600000 + k, role: 'from', lat: from.lat, lon: from.lon }, { type: 'node', ref: dev.id, role: 'device', lat: dev.lat, lon: dev.lon }] });
    }
    const inB = (box, lat, lon) => !box || (lat >= box[0] && lat <= box[2] && lon >= box[1] && lon <= box[3]);
    const answer = (box) => {
        const cams = nodes.filter((x) => inB(box, x.lat, x.lon));
        const ids = new Set(cams.map((x) => x.id)), fwd = new Set(cams.filter((x) => /forward|backward/.test(x.tags.direction)).map((x) => x.id));
        const g = ways.filter((w) => w.nodes.some((id) => fwd.has(id)));
        const w = ways.filter((x) => x.nodes.some((id) => ids.has(id)) && g.indexOf(x) < 0).map((x) => Object.assign({}, x, { geometry: undefined }));
        w.forEach((x) => { delete x.geometry; });
        const r = rels.filter((x) => x.members.some((m) => inB(box, m.lat, m.lon)));
        return { version: 0.6, generator: 'world', elements: [AREA].concat(cams, w, g, r) };
    };
    return { nodes, ways, rels, answer, ml, mo };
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
const AUTHB = RC.SESSION;      // the owner's session (receiver_check request(): the login page, its cookie and CSRF token)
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
        /enforcement"~"maxspeed\|average_speed\|traffic_signals"/.test(q) && /out geom meta/.test(q) && /toll_booth/.test(q) && /^\[out:json\]\[timeout:180\]\[maxsize:268435456\];/.test(q),
        '3 the query: area by code (or alpha2), its id printed, cameras meta, parent roads, relations, toll booths for Serbia; 180 s and 256 MiB asked of the mirror');
    ok(!/toll_booth/.test(OSM.query(S.BY_CC.HR, {})) && /\(41\.19,19\.64,70,60\)/.test(OSM.query(S.BY_CC.RU, {})), '3 ... no toll booths elsewhere; Russia clipped to its European bbox (lon <= 60)');
    ok(OSM.badAnswer({ elements: [] }) === 'no_area' && OSM.badAnswer({ remark: 'runtime error: Query timed out in "query" at line 3 after 171 seconds.', elements: [AREA] }) === 'timed_out' &&
        OSM.badAnswer({ remark: 'runtime error: Query ran out of memory in "query" at line 9.', elements: [AREA] }) === 'out_of_memory' &&
        OSM.badAnswer({ remark: 'runtime error: open64: 0 Success /osm3s_osm_base Dispatcher_Client::request_read_and_idx::timeout. The server is probably too busy to handle your request.', elements: [AREA] }) === 'remark' &&
        OSM.badAnswer('x') === 'not_json' && OSM.badAnswer({ elements: [AREA] }) === null && OSM.badAnswer({ remark: 'a note', elements: [AREA] }) === null,
        '3 a good answer: JSON, elements, the area, no remark about an error, a time-out (timed_out) or memory (out_of_memory)');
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

/** §3, 18.12.2026: big countries in bbox tiles, their answers joined; what Overpass's remarks and error pages say. */
function checkOsmTiles() {
    const RS = S.BY_CC.RS, b = RS.bbox;
    const ml = Math.round((b[0] + b[2]) / 2 * 1e4) / 1e4, mo = Math.round((b[1] + b[3]) / 2 * 1e4) / 1e4;
    const q4 = ['0', '1', '2', '3'].map((t) => OSM.tileBox(RS, t));
    ok(OSM.tileBox(RS, '').join() === b.join() && q4[0].join() === [b[0], b[1], ml, mo].join() && q4[1].join() === [b[0], mo, ml, b[3]].join() &&
        q4[2].join() === [ml, b[1], b[2], mo].join() && q4[3].join() === [ml, mo, b[2], b[3]].join() && OSM.tileBox(RS, '03')[0] === OSM.tileBox(RS, '01')[2],
        '3 tiles: \'\' the bbox, each digit halves it (0 south-west, 1 south-east, 2 north-west, 3 north-east), neighbours share their edge', JSON.stringify(q4));
    const dflt = OSM.tilesOf(RS), de = OSM.tilesOf(S.BY_CC.DE), ru = OSM.tilesOf(S.BY_CC.RU);
    ok(dflt.join() === '' && dflt.length === 1 && de.join() === '0,1,2,3' && ru.length === 16 && ru[0] === '00' && ru[15] === '33',
        '3 the tiles of a job: one query by default; countries.json split 1 (Germany) -> 4 tiles, 2 (Russia) -> 16', JSON.stringify([dflt, de, ru.length]));
    const kept = ['3', '1', '00', '01', '02', '03', '2'];
    ok(OSM.tilesOf(RS, kept).join() === '00,01,02,03,1,2,3' && OSM.tilesOf(RS, ['0', '1', '2']).join() === '' && OSM.tilesOf(RS, ['0', '00', '1', '2', '3']).join() === '' &&
        OSM.tilesOf(RS, ['0000', '1', '2', '3']).join() === '' && OSM.tilesOf(RS, [3, '1']).join() === '' && OSM.tilesOf(S.BY_CC.DE, ['bad']).join() === '0,1,2,3',
        '3 ... a run\'s kept tiles when they cover the bbox once (else the default): none missing, none inside another, at most 3 halvings');
    const qt = OSM.query(RS, { tolls: true, tile: q4[2] }), bb = '(' + q4[2].join(',') + ')';
    const qru = OSM.query(S.BY_CC.RU, { tile: OSM.tileBox(S.BY_CC.RU, '00') });
    ok(qt.indexOf('node["highway"="speed_camera"](area.a)' + bb + '->.c;') >= 0 && qt.indexOf('traffic_signals"](area.a)' + bb + ';out geom meta;') >= 0 &&
        qt.indexOf('nwr["barrier"="toll_booth"](area.a)' + bb + ';') >= 0 && qru.indexOf('(41.19,19.64,70,60)') < 0 && qru.indexOf('(' + OSM.tileBox(S.BY_CC.RU, '00').join(',') + ')') >= 0,
        '3 a tile\'s query: the area AND the tile\'s bbox for the cameras, the relations and the toll booths; a tile replaces Russia\'s clip', qt.slice(0, 300));
    // join: each element once, a road with its geometry wins, Overpass's order
    const wNo = { type: 'way', id: 20, nodes: [1, 2], tags: { highway: 'primary' } }, wGeo = Object.assign({}, wNo, { geometry: [{ lat: 1, lon: 1 }, { lat: 1.1, lon: 1 }] });
    const cam = (id) => ({ type: 'node', id, lat: 44, lon: 20, tags: { highway: 'speed_camera' } });
    const rel = { type: 'relation', id: 30, tags: { type: 'enforcement' }, members: [] }, toll = { type: 'node', id: 5, lat: 44, lon: 20, tags: { barrier: 'toll_booth' } };
    const jn = OSM.join([{ elements: [AREA, cam(2), wNo, rel] }, { elements: [AREA, cam(2), cam(1), wGeo, rel, toll] }]);
    ok(jn.elements.map((e) => e.type[0] + e.id).join() === 'a3600000001,n1,n2,w20,r30,n5' && Array.isArray(jn.elements[3].geometry),
        '3 join: each element once by type and id (a camera on a tile\'s edge, a relation in two tiles), the road with its geometry, in Overpass\'s order', jn.elements.map((e) => e.type[0] + e.id).join());
    // a made-up country: the same records from 4 or 16 tiles as from one query, the cameras on the halving lines once
    const W = osmWorld(b, 120);
    const one = OSM.parse(W.answer(null), { cc: 'RS', now: NOW0, fetched: TODAY }).records;
    const viaTiles = (tiles) => {
        const answers = tiles.map((t) => OSM.slim(W.answer(OSM.tileBox(RS, t))));
        return { n: answers.reduce((a, x) => a + x.elements.length, 0), recs: OSM.parse(OSM.join(answers), { cc: 'RS', now: NOW0, fetched: TODAY }).records, answers };
    };
    const t4 = viaTiles(['0', '1', '2', '3']), t16 = viaTiles(OSM.tilesOf(Object.assign({}, RS, { split: 2 })));
    const onLine = W.nodes.filter((x) => x.lat === ml || x.lon === mo).length;
    const same = (a) => JSON.stringify(a) === JSON.stringify(one);
    ok(one.length >= 120 && onLine >= 20 && same(t4.recs) && same(t16.recs) && t4.n > W.answer(null).elements.length && one.some((x) => x.maxspeed === 70) &&
        one.filter((x) => typeof x.bearing === 'number').length > 60,
        '3 a made-up country of 120 cameras (' + onLine + ' on the halving lines, roads and relations across tiles): 4 and 16 tiles joined give the very records of one query',
        one.length + ' ' + t4.recs.length + ' ' + t16.recs.length + ' ' + onLine);
    ok(t4.answers.every((a) => a.elements.every((e) => !('user' in e) && !('uid' in e) && !('changeset' in e))), '3 ... the kept tile answers without user, uid and changeset (slim)');
    // what Overpass says (probe of 18.12.2026: g3/overpass_probe.txt)
    ok(OSM.overpassError(OVP_DOWN_PAGE) === 'db_down' && OSM.overpassError(ovpPage('open64: 0 Success /osm3s_osm_base Dispatcher_Client::request_read_and_idx::rate_limited. Please check /api/status for the quota of your IP address.')) === 'rate_limited' &&
        OSM.overpassError(ovpPage('open64: 0 Success /osm3s_osm_base Dispatcher_Client::request_read_and_idx::timeout. The server is probably too busy to handle your request.')) === 'busy' &&
        OSM.overpassError(ovpPage('Query timed out in "query" at line 3 after 171 seconds.')) === 'timed_out' && OSM.overpassError(ovpPage('Query ran out of memory in "query" at line 9.')) === 'out_of_memory' &&
        OSM.overpassError('<html>runtime error</html>') === null && OSM.overpassError('') === null,
        '3 Overpass\'s HTML error pages told apart: database down, rate limited, too busy, timed out, out of memory; anything else is not_json');
    ok(OSM.overpassError(NGINX_504) === 'gateway_timeout' && OSM.overpassError('<html><title>504 Gateway Timeout</title></html>') === 'gateway_timeout' && OSM.overpassError(OVP_BUSY.body) === 'busy' &&
        OVP.SPLIT.indexOf('gateway_timeout') < 0 && OVP.GATEWAY_TIMEOUT.join() === '504,524',
        '3 a mirror\'s nginx page «504 Gateway Time-out» (or Timeout): gateway_timeout (a split only after a wait and a second backend: §7); Overpass\'s own 504 page «too busy» stays busy');
    ok(OSM.badAnswer({ remark: 'Query timed out in "query" at line 1 after 181 seconds.', elements: [AREA] }) === 'timed_out' &&
        OSM.badAnswer({ remark: 'Query run out of memory using about 256 MB of RAM.', elements: [AREA, cam(1)] }) === 'out_of_memory',
        '3 a remark that a query timed out or ran out of memory, with or without "runtime error": refused (what came before it is never a whole answer)');
    ok(OSM.large(S.BY_CC.AT) && OSM.large(S.BY_CC.RS) && !OSM.large(S.BY_CC.XK) && !OSM.large(S.BY_CC.AM) && !OSM.large(S.BY_CC.MC) &&
        OSM.hasCameras({ elements: [AREA, cam(1)] }) && OSM.hasCameras({ elements: [AREA, rel] }) && !OSM.hasCameras({ elements: [AREA, wNo, toll] }),
        '3 a large country (bbox of 10 square degrees or more: Austria, Serbia; not Kosovo, Armenia, Monaco); an answer has a camera: a speed_camera node or an enforcement relation');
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
    const lim = run([rec({ road: 'other', bearing: 0, maxspeed: 100 }), rec(Object.assign({ id: 'fi:Z', source: 'fi_vayla', bearing: 0 }, mv(rec({}), 0, 45)))]);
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
        run([rec({ type: 'mobile_zone' }), rec(Object.assign({ id: 'fi:1', source: 'fi_vayla', type: 'mobile_zone' }, mv(rec({}), 0, 150)))]).length === 1 &&
        run([rec({ type: 'zone' }), rec(Object.assign({ id: 'fi:1', source: 'fi_vayla', type: 'mobile_zone' }, mv(rec({}), 0, 50)))]).length === 2, '5 zones with zones and mobile zones with mobile zones within 200 m; not with each other');
    // one source that lists one camera twice: within 10 m, directions compatible, one camera (the owner, 18.12.2026)
    const oneSrc = (d, b1, b2, t2, o) => run([rec({ bearing: b1 }), rec(Object.assign({ id: 'osm:n9', bearing: b2, type: t2 || 'fixed' }, mv(rec({}), 0, d)))], o || { twins: true }).length;
    ok(oneSrc(5, null, null) === 1 && oneSrc(9, 80, 110) === 1 && oneSrc(5, null, null, 'red_light') === 1 && oneSrc(12, null, null) === 2 && oneSrc(5, 0, 180) === 2 && oneSrc(5, 0, 90) === 2 && oneSrc(5, null, null, 'mobile_zone') === 2 &&
        oneSrc(5, null, null, 'fixed', {}) === 2,
        '5 (the builder: twins) two points of one source within 10 m with compatible directions are one camera; 12 m apart, opposite or crossing ways, or another family: two; without twins (the car\'s built-in base of 0.33.0): two',
        [oneSrc(5, null, null), oneSrc(9, 80, 110), oneSrc(5, null, null, 'red_light'), oneSrc(12, null, null), oneSrc(5, 0, 180), oneSrc(5, 0, 90), oneSrc(5, null, null, 'mobile_zone')].join(','));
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
    checkMergeGrid();
}

/**
 * Invented sections (every kind of source, OSM ones with devices; a quarter start where the one before does) with their
 * ends on or a hair off the merge grid's 0.001-degree lines, and points 0..70 m around both ends facing every way (in
 * memory only).
 */
function gridShape(r, lat0, lon0, nSec, span) {
    const pick = (a) => a[Math.floor(r() * a.length)];
    const near = (v) => Math.round(v / 0.001) * 0.001 + pick([0, 1e-7, -1e-7, 2e-6, -2e-6]);
    const out = [];
    let n = 0, last = null;
    for (let i = 0; i < nSec; i++) {
        const src = pick(['osm', 'scdb', 'scdb', 'own', 'rs_toll', 'pl_canard']);
        const shared = last && r() < 0.25;
        const lat = shared ? last.lat : G.r6(near(lat0 + r() * span)), lon = shared ? last.lon : G.r6(near(lon0 + r() * span * 1.5));
        const e = G.dest(lat, lon, r() * 360, 250 + r() * 3000);
        const s = rec({ id: src + ':s' + (++n), source: src, ref: 's' + n, lat, lon, type: 'average_section', maxspeed: pick([0, 80, 110]), bearing: G.norm(G.bearing(lat, lon, e[0], e[1])), road: 'fast', conf: 0.7 });
        s.section = { end_lat: G.r6(e[0]), end_lon: G.r6(e[1]), len_m: Math.round(G.dist(lat, lon, e[0], e[1])), line: [[lat, lon], [G.r6(e[0]), G.r6(e[1])]], unofficial: false, corridor: null, ord: null };
        if (src === 'osm') s.devices = [];
        out.push(s);
        last = s;
        [[lat, lon], [s.section.end_lat, s.section.end_lon]].forEach((p) => {
            for (let k = 0; k < 6; k++) {
                const q = G.dest(p[0], p[1], r() * 360, r() < 0.3 ? 45 + r() * 10 : r() * 70);
                const ps = pick(['osm', 'osm', 'scdb', 'scdb', 'own', 'fr_radars', 'be_bxl']), b = r();
                const pt = rec({ id: ps + ':p' + (++n), source: ps, ref: 'p' + n, lat: G.r6(q[0]), lon: G.r6(q[1]), type: r() < 0.2 ? 'red_light' : 'fixed', maxspeed: pick([0, 50, 100]),
                    bearing: b < 0.25 ? null : b < 0.5 ? (s.bearing + Math.floor(r() * 100) - 50 + 360) % 360 : Math.floor(r() * 360), bidir: r() < 0.1, road: r() < 0.3 ? 'fast' : null, conf: pick([0.6, 0.7, 0.9]) });
                if (s.devices && r() < 0.2) s.devices.push(pt.id);
                out.push(pt);
            }
        });
    }
    return out;
}

/** 5 G: the fold of points into sections on the grid of the sections' ends (review B150-5 of 18.12.2026). */
function checkMergeGrid() {
    // G1 the grid finds every section with its start or end within 50 m, in the sections' order
    if (!ok(typeof M.endsIndex === 'function', '5 G1 merge.js has the grid of the sections\' ends (endsIndex)')) return checkMergeTime();
    const r = rng(5101);
    let missed = 0, unsorted = 0, probes = 0, found = 0;
    for (const [lat0, lon0] of [[44.2, 20.4], [70.1, 25.3], [-0.004, -0.006]]) {
        const recs = gridShape(r, lat0, lon0, 300, 0.02);
        const secs = recs.filter((x) => x.type === 'average_section').map((s) => ({ s }));
        const ix = M.endsIndex(secs);
        for (const p of recs.filter((x) => x.type !== 'average_section')) {
            probes++;
            const near = ix.near(p.lat, p.lon) || [];
            if (near.some((x, i) => i > 0 && near[i - 1] >= x)) unsorted++;
            secs.forEach((x, i) => {
                const d = Math.min(G.dist(p.lat, p.lon, x.s.lat, x.s.lon), G.dist(p.lat, p.lon, x.s.section.end_lat, x.s.section.end_lon));
                if (d <= M.END_M) { found++; if (near.indexOf(i) < 0) missed++; }
            });
        }
    }
    const odd = M.endsIndex([{ s: { lat: 44.5, lon: 20.5, section: { end_lat: 44.51, end_lon: 20.5 } } }, { s: { lat: 44.6, lon: 20.6, section: { end_lat: NaN, end_lon: 20.6 } } }, { s: { lat: 44.7, lon: 20.7 } }]);
    ok(probes === 10800 && found > 2000 && !missed && !unsorted && odd.near(44.5, 20.5).join() === '0,1,2' && odd.near(10, 10).join() === '1,2' &&
        odd.near(89.1, 20) === null && odd.near(65, 179.9997) === null && odd.near(65, -179.9997) === null,
        '5 G1 the grid of the sections\' ends: every section with its start or end within 50 m of a point is a candidate, in the sections\' order (ends on and a hair off the 0.001-degree lines, at 44 and 70 N, around 0/0); a section with an end that is no plain number always; near a pole or the 180th meridian: every section',
        JSON.stringify({ probes, found, missed, unsorted }));
    // G2 the same base as when every point met every section (twins on and off; odd ends too)
    const r2 = rng(5102);
    const shapes = [gridShape(r2, 44.2, 20.4, 400, 0.03), gridShape(r2, 69.5, 25.0, 300, 0.03), gridShape(r2, -0.01, -0.01, 300, 0.02)];
    const odd2 = gridShape(r2, 44.0, 21.0, 60, 0.01);
    const nan = odd2.find((x) => x.type === 'average_section');
    nan.section = Object.assign({}, nan.section, { end_lat: NaN });
    shapes.push(odd2);
    const same = [];
    shapes.forEach((recs) => [true, false].forEach((twins) => {
        const a = M.merge(recs, { today: TODAY, seen: {}, twins }), b = M.merge(recs, { today: TODAY, seen: {}, twins, everySection: true });
        same.push(JSON.stringify(a) === JSON.stringify(b) && a.folded > 0 ? a.folded : 'differs');
    }));
    ok(same.every((x) => typeof x === 'number'), '5 G2 the base with the grid is the one of every point against every section, byte for byte (4 invented shapes, twins on and off, a section with a NaN end)', same.join(','));
    checkMergeTime();
}

function checkMergeTime() {
    // G3 a country at the file sources' cap with a third of it sections: near-linear (every point against every section:
    // 24 000 x 12 000 pairs, two distances each, about 15 s)
    const r3 = rng(5103);
    const big = [];
    for (let i = 0; i < 12000; i++) {
        const lat = 43.3 + r3() * 1.2, lon = 19.6 + r3() * 1.8, e = G.dest(lat, lon, r3() * 360, 1000 + r3() * 4000);
        big.push(scdbRec({ id: 'scdb:' + (i + 1) + '-1', ref: String(i + 1), lat: G.r6(lat), lon: G.r6(lon), type: 'average_section', maxspeed: 100, bearing: G.norm(G.bearing(lat, lon, e[0], e[1])),
            section: { end_lat: G.r6(e[0]), end_lon: G.r6(e[1]), len_m: Math.round(G.dist(lat, lon, e[0], e[1])), line: [[G.r6(lat), G.r6(lon)], [G.r6(e[0]), G.r6(e[1])]], unofficial: false, corridor: null, ord: null } }));
    }
    for (let i = 0; i < 24000; i++) big.push(scdbRec({ id: 'scdb:' + (100000 + i), ref: String(100000 + i), lat: G.r6(43.3 + r3() * 1.2), lon: G.r6(19.6 + r3() * 1.8), maxspeed: 80 }));
    const dist0 = G.dist;
    let calls = 0;
    G.dist = function () { calls++; return dist0.apply(null, arguments); };
    const t0 = Date.now();
    let gm;
    try { gm = M.merge(big, { today: TODAY, seen: {}, twins: true }); } finally { G.dist = dist0; }
    const ms = Date.now() - t0;
    info('5 G3 merge of 36 000 rows (12 000 sections): ' + ms + ' ms, ' + calls + ' distances, ' + gm.folded + ' folded');
    ok(gm.records.length > 30000 && calls < 40 * big.length && ms < 5000,
        '5 G3 one country of 36 000 paid rows, 12 000 of them sections: the merge measures under 40 distances a row and takes under 5 s (every point against every section: 576 million distances)',
        JSON.stringify({ rows: gm.records.length, folded: gm.folded, calls, ms }));
}

/* ======================= 6. the shrink guard ======================= */

/** n synthetic camera nodes along a Belgrade street (real start: node 7777750241), 150 m apart; dLat, dLon move the start. */
function camNodes(n, id0, dLat, dLon) {
    const out = [];
    for (let i = 0; i < n; i++) {
        const p = G.dest(44.8149354 + (dLat || 0), 20.4502801 + (dLon || 0), 120, i * 150);
        out.push({ type: 'node', id: (id0 || 960000000) + i, lat: G.r6(p[0]), lon: G.r6(p[1]), timestamp: '2026-10-01T00:00:00Z', tags: { highway: 'speed_camera', maxspeed: '50', direction: '120' } });
    }
    return out;
}

async function checkShrink() {
    const dir = tmpDir();
    const OV = { RS: camNodes(100), HR: camNodes(10, 970000000) };
    const ovp = await fakeServer(overpassHandler(OV));
    writeIn(dir, 'settings.json', settingsFor(['RS', 'HR'], { sources: { rs_toll: false } }));
    // two mirrors (two addresses of one fake): an empty answer is real only when a second mirror says the same
    const B = await builder(dir, { endpoints: [ovp.base + '/api/interpreter', ovp.base + '/m2/api/interpreter'] });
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
    ok(jh.held && jh.held.count === 0 && jh.held.prev === 10, '6 10 before and 0 now (two mirrors say so): held', JSON.stringify(jh.held));
    const dir2 = tmpDir();
    const OV2 = { RS: camNodes(15), HR: camNodes(4, 970000000) };
    const ovp2 = await fakeServer(overpassHandler(OV2));
    writeIn(dir2, 'settings.json', settingsFor(['RS', 'HR'], { sources: { rs_toll: false } }));
    const B2 = await builder(dir2, { endpoints: [ovp2.base + '/api/interpreter', ovp2.base + '/m2/api/interpreter'] });
    await B2.c.pass();
    OV2.RS = camNodes(8);
    OV2.HR = [];
    writeIn(dir2, 'settings.json', settingsFor(['RS', 'HR'], { sources: { rs_toll: false }, refresh_n: 1 }));
    await B2.c.pass();
    ok(!B2.c.state.jobs['osm:RS'].held && B2.c.state.jobs['osm:HR'].held && B2.c.state.jobs['osm:HR'].held.count === 0 && packOf(dir2, 'rs').d.n === 8 && packOf(dir2, 'hr').d.n === 4,
        '6 small numbers are not held: 15 -> 8 (under 20 before); but OpenStreetMap empty where it had cameras never replaces them by itself: 4 -> 0 held (18.12.2026)',
        JSON.stringify([B2.c.state.jobs['osm:RS'].count, B2.c.state.jobs['osm:HR']]));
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
        ['429', { status: 429, body: 'slow down' }], ['502', { status: 502, body: 'bad gateway' }], ['Overpass\'s own 504 «too busy»', OVP_BUSY], ['a time-out', { hang: true }], ['a cut connection', { cut: true }],
        ['HTML instead of JSON', { status: 200, body: '<html>runtime error</html>', headers: { 'content-type': 'text/html' } }],
        ['a remark with a runtime error', { status: 200, body: { remark: 'runtime error: open64: 0 Success /osm3s_osm_base Dispatcher_Client::request_read_and_idx::timeout. The server is probably too busy to handle your request.', elements: [AREA] } }],
        ['Overpass\'s error page of a mirror whose database is down', { status: 200, body: OVP_DOWN_PAGE, headers: { 'content-type': 'text/html' } }],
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

/** §7, 18.12.2026: the server's tails (g3/overpass_probe.txt): headers late, mirrors down, empty answers, big countries in tiles. */
async function checkOverpassTails() {
    const ep = (s, p) => s.base + (p || '') + '/api/interpreter';
    const tileHits = (srv) => srv.hits.filter((h) => tileOfQuery(h.body)).length;
    // the connect time-out ends with the connection: an answer whose headers come later is taken (Overpass sends them
    // only when its query is done: 52 s, 24 s on 18.12.2026, and the builder gave up at 20 s)
    {
        const clock = { now: NOW0 };
        const late = await fakeServer(async (req) => { if (req.url === '/hang') return { hang: true }; await new Promise((r) => setTimeout(r, 1000)); return { status: 200, body: { ok: 1 } }; });
        const net = NET.make({ now: () => clock.now, sleep: async (ms) => { clock.now += ms; }, version: '0.31.0', allowHttpLocal: true, timeouts: { connect: 300, overpass: 3000, other: 2500 } });
        let r = null, code = null, code2 = null;
        try { r = await net.request(late.base + '/late', { kind: 'other' }); } catch (e) { code = e.code; }
        try { await net.request(late.base + '/hang', { kind: 'other' }); } catch (e) { code2 = e.code; }
        ok(r && r.status === 200 && code === null && code2 === 'timeout', '7 headers 1 s after a connect time-out of 300 ms: the answer is taken; one that never comes ends at the whole time-out (timeout)',
            (r && r.status) + ' ' + code + ' ' + code2);
        await late.close();
    }
    // a mirror whose database is down (Overpass's error page, HTTP 200) is skipped for the rest of the job: not asked again
    {
        const dir = tmpDir();
        const A = await fakeServer(() => ({ status: 200, body: OVP_DOWN_PAGE, headers: { 'content-type': 'text/html' } }));
        let n = 0;
        const Bm = await fakeServer((req, body) => (n++ === 0 ? { status: 502, body: 'bad gateway' } : overpassHandler({ RS: camNodes(3) })(req, body)));
        writeIn(dir, 'settings.json', settingsFor(['RS'], { sources: { rs_toll: false } }));
        const B = await builder(dir, { endpoints: [ep(A), ep(Bm)] });
        await B.c.pass();
        const codes = B.lines.filter((l) => /"status":"retry"/.test(l)).map((l) => JSON.parse(l).code);
        ok(A.hits.length === 1 && Bm.hits.length === 2 && B.c.state.jobs['osm:RS'].count === 3 && codes.join() === 'db_down,http_502',
            '7 a mirror whose database is down (db_down): skipped for the rest of the job (the other mirror asked again after its 502)', A.hits.length + ' ' + Bm.hits.length + ' ' + codes.join());
        await B.c.close(); await A.close(); await Bm.close();
    }
    // Austria (18.12.2026): a mirror's valid answer with the area and no camera, for a large country -> 'empty', the next mirror
    {
        const AT = camNodes(4, 980000000, 47.5 - 44.8149354, 14 - 20.4502801);
        const areaOnly = () => ({ status: 200, body: { version: 0.6, elements: [AREA] } });
        const runAt = async (mirrorFns, pre) => {
            const dir = tmpDir();
            const srvs = [];
            for (const f of mirrorFns) srvs.push(await fakeServer(f));
            if (pre) { fs.mkdirSync(path.join(dir, 'out', 'src', 'osm'), { recursive: true }); fs.writeFileSync(path.join(dir, 'out', 'src', 'osm', 'AT.json.gz'), zlib.gzipSync(JSON.stringify(pre))); }
            writeIn(dir, 'settings.json', settingsFor(['AT']));
            const B = await builder(dir, { endpoints: srvs.map((s) => ep(s)) });
            await B.c.pass();
            const r = { j: Object.assign({}, B.c.state.jobs['osm:AT']), hits: srvs.map((s) => s.hits.length), src: outGz(dir, 'src', 'osm', 'AT.json.gz'), held: fs.existsSync(path.join(dir, 'out', 'held', 'osm', 'AT.json.gz')),
                codes: B.lines.filter((l) => /"status":"retry"/.test(l)).map((l) => JSON.parse(l).code).join() };
            await B.c.close();
            for (const s of srvs) await s.close();
            return r;
        };
        const two = await runAt([areaOnly, overpassHandler({ AT })]);
        ok(two.j.count === 4 && two.hits.join() === '1,1' && two.src && two.src.count === 4 && two.codes === 'empty', '7 Austria\'s empty answer (area, no camera: a large country) -> \'empty\', the next mirror\'s cameras taken',
            JSON.stringify(two.j) + ' ' + two.hits.join() + ' ' + two.codes);
        const alone = await runAt([areaOnly]);
        ok(alone.j.err === 'empty' && !alone.j.last_ok && !alone.src && alone.hits.join() === '1', '7 ... with no other mirror: the job fails (empty), nothing taken', JSON.stringify(alone.j));
        const prev = { v: 1, source: 'osm', cc: 'AT', at: NOW0 - 86400000, records: OSM.parse({ elements: [AREA].concat(camNodes(3, 990000000, 47.5 - 44.8149354, 14 - 20.4502801)) }, { cc: 'AT', now: NOW0 }).records };
        const kept = await runAt([areaOnly], prev);
        ok(kept.j.err === 'empty' && kept.src && kept.src.records.length === 3 && !kept.held, '7 ... a country that had cameras: the empty answer never replaces them (the cache stays, nothing held)', JSON.stringify(kept.j));
        // a small country (Montenegro, not large) where the last good answer had cameras: an empty answer is 'empty' too
        {
            const dir = tmpDir();
            const ME = camNodes(3, 995000000, 42.7 - 44.8149354, 19.3 - 20.4502801);
            const prevMe = { v: 1, source: 'osm', cc: 'ME', at: NOW0 - 86400000, records: OSM.parse({ elements: [AREA].concat(ME) }, { cc: 'ME', now: NOW0 }).records };
            fs.mkdirSync(path.join(dir, 'out', 'src', 'osm'), { recursive: true });
            fs.writeFileSync(path.join(dir, 'out', 'src', 'osm', 'ME.json.gz'), zlib.gzipSync(JSON.stringify(prevMe)));
            const A = await fakeServer(areaOnly), Bm = await fakeServer(overpassHandler({ ME: ME.concat(camNodes(1, 996000000, 42.8 - 44.8149354, 19.3 - 20.4502801)) }));
            writeIn(dir, 'settings.json', settingsFor(['ME']));
            const B = await builder(dir, { endpoints: [ep(A), ep(Bm)] });
            await B.c.pass();
            const j = B.c.state.jobs['osm:ME'];
            const codes = B.lines.filter((l) => /"status":"retry"/.test(l)).map((l) => JSON.parse(l).code).join();
            ok(!OSM.large(S.BY_CC.ME) && j.count === 4 && !j.held && A.hits.length === 1 && Bm.hits.length === 1 && codes === 'empty',
                '7 ... a small country (Montenegro) whose last good answer had cameras: an empty answer is \'empty\' as well, the next mirror\'s 4 taken', JSON.stringify(j) + ' ' + codes);
            await B.c.close(); await A.close(); await Bm.close();
        }
        const both = await runAt([areaOnly, areaOnly]);
        ok(both.j.count === 0 && both.j.last_ok && both.hits.join() === '1,1', '7 ... two mirrors with the same empty answer: so it is (taken, 0)', JSON.stringify(both.j) + ' ' + both.hits.join());
        // the server's state of 18.12.2026: osm:AT taken with 0 cameras -> asked again at the first pass after a start
        const dir = tmpDir();
        const T = NOW0;
        fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
        const jobsWas = { 'osm:AT': { source: 'osm', cc: 'AT', last_try: T - 7 * 3600000, unfinished: 0, count: 0, errors: 0, last_ok: T - 7 * 3600000 + 300000, err: null, fails: 0 },
            'osm:XK': { source: 'osm', cc: 'XK', last_try: T - 7 * 3600000, unfinished: 0, count: 0, errors: 0, last_ok: T - 7 * 3600000 + 60000, err: null, fails: 0 } };
        fs.writeFileSync(path.join(dir, 'out', 'status.json'), JSON.stringify({ v: 1, jobs: jobsWas }));
        const ovp = await fakeServer(overpassHandler({ AT, XK: [] }));
        writeIn(dir, 'settings.json', settingsFor(['AT', 'XK']));
        const B = await builder(dir, { endpoints: [ep(ovp)], now: T });
        await B.c.pass();
        const asked = ovp.hits.map((h) => ccOfQuery(h.body)).join();
        ok(asked === 'AT' && B.c.state.jobs['osm:AT'].count === 4, '7 the server\'s osm:AT of 18.12.2026 (taken with 0 cameras, a large country): asked again at the first pass after a start; Kosovo\'s 0 (small) waits for its term',
            asked + ' ' + JSON.stringify(B.c.state.jobs['osm:AT']));
        await B.c.close(); await ovp.close();
    }
    // a country whose whole query times out: split in four, the tiles kept for the next run; a quarter that times out too: in four again
    {
        const dir = tmpDir();
        const RS = S.BY_CC.RS;
        const W = osmWorld(RS.bbox, 80);
        const slow0 = OSM.tileBox(RS, '0').join(',');
        const timedOut = { status: 200, body: { version: 0.6, elements: [AREA], remark: 'runtime error: Query timed out in "query" at line 1 after 181 seconds.' } };
        const ovp = await fakeServer((req, body) => { const t = tileOfQuery(body); return !t || t.join(',') === slow0 ? timedOut : { status: 200, body: W.answer(t) }; });
        writeIn(dir, 'settings.json', settingsFor(['RS'], { sources: { rs_toll: false } }));
        const B = await builder(dir, { endpoints: [ep(ovp)] });
        await B.c.pass();
        const j = B.c.state.jobs['osm:RS'];
        const wantRecs = OSM.parse(W.answer(null), { cc: 'RS', now: NOW0 }).records;
        const want = wantRecs.map((x) => x.id).sort().join();
        const got = (outGz(dir, 'src', 'osm', 'RS.json.gz') || { records: [] }).records.map((x) => x.id).sort().join();
        ok(j.count >= 80 && j.count === wantRecs.length && got === want && (j.tiles || []).join() === '00,01,02,03,1,2,3' && ovp.hits.length === 1 + 4 + 4 && B.lines.filter((l) => /"status":"split"/.test(l)).length === 2,
            '7 the whole query timed out: its four quarters asked, one of them timed out too and went in four; every camera once, the 7 tiles kept (jobs.<key>.tiles)', JSON.stringify(j).slice(0, 300) + ' hits ' + ovp.hits.length);
        const h0 = ovp.hits.length;
        writeIn(dir, 'settings.json', settingsFor(['RS'], { sources: { rs_toll: false }, refresh_n: 1 }));
        await B.c.pass();
        const again = ovp.hits.slice(h0);
        ok(again.length === 7 && again.every((h) => tileOfQuery(h.body) && tileOfQuery(h.body).join(',') !== slow0) && B.c.state.jobs['osm:RS'].count === j.count,
            '7 ... the next run asks the kept 7 tiles straight away: no whole query, no timed-out quarter', again.length + ' ' + JSON.stringify(B.c.state.jobs['osm:RS'].tiles));
        await B.c.close(); await ovp.close();
    }
    // a mirror's gateway gave up on the query after waiting (Russia's 16 tiles, 18.12.2026: http_504, three jobs in a
    // row): split as for timed_out, the tiles kept; a 504 with nginx's page, a bare one, Cloudflare's 524 (the only
    // mirror: its word). Overpass's own 504 «too busy»: the next mirror, no split (§7 above)
    for (const [name, late] of [['a 504 with nginx\'s page', { status: 504, body: NGINX_504, headers: { 'content-type': 'text/html' } }], ['a bare 504', { status: 504, body: '' }],
        ['Cloudflare\'s 524', { status: 524, body: 'error code: 524' }]]) {
        const dir = tmpDir();
        const RS = S.BY_CC.RS;
        const W = osmWorld(RS.bbox, 40);
        let B = null;
        const ovp = await fakeServer((req, body) => { if (tileOfQuery(body)) return { status: 200, body: W.answer(tileOfQuery(body)) }; B.clock.now += 61000; return late; });
        writeIn(dir, 'settings.json', settingsFor(['RS'], { sources: { rs_toll: false } }));
        B = await builder(dir, { endpoints: [ep(ovp)] });
        await B.c.pass();
        const j = B.c.state.jobs['osm:RS'];
        const want = OSM.parse(W.answer(null), { cc: 'RS', now: NOW0 }).records.length;
        const split = B.lines.filter((l) => /"status":"split"/.test(l)).map((l) => JSON.parse(l).code);
        ok(j.count === want && want >= 40 && (j.tiles || []).join() === '0,1,2,3' && ovp.hits.length === 5 && split.join() === 'http_' + late.status && !j.err,
            '7 ' + name + ' for the whole query after 61 s: split in four as a time-out (http_' + late.status + ' logged), every camera taken, the tiles kept', JSON.stringify(j).slice(0, 200) + ' hits ' + ovp.hits.length + ' ' + split.join());
        await B.c.close(); await ovp.close();
    }
    // a mirror whose backend hangs answers a bare 504 to anything, at once: never a split (its tiles would stay); two
    // mirrors: one gateway's cut after a wait, the other mirror answers: no split; both cut it: split
    {
        const RS = S.BY_CC.RS;
        const W = osmWorld(RS.bbox, 40);
        const want = OSM.parse(W.answer(null), { cc: 'RS', now: NOW0 }).records.length;
        const run = async (handlers) => {
            const dir = tmpDir();
            const st = { B: null };
            const srvs = [];
            for (const h of handlers) srvs.push(await fakeServer((req, body) => (tileOfQuery(body) ? { status: 200, body: W.answer(tileOfQuery(body)) } : h(st))));
            writeIn(dir, 'settings.json', settingsFor(['RS'], { sources: { rs_toll: false } }));
            st.B = await builder(dir, { endpoints: srvs.map((x) => ep(x)) });
            await st.B.c.pass();
            const j = st.B.c.state.jobs['osm:RS'];
            const out = { j, hits: srvs.map((x) => x.hits.length), split: st.B.lines.filter((l) => /"status":"split"/.test(l)).length,
                backends: new Set(srvs.map((x) => OVP.group(ep(x)))).size };
            await st.B.c.close();
            for (const x of srvs) await x.close();
            return out;
        };
        const lateCut = (st) => { st.B.clock.now += 61000; return { status: 504, body: '' }; };
        const whole = () => ({ status: 200, body: W.answer(null) });
        const hung = await run([() => ({ status: 504, body: '' })]);
        const one = await run([lateCut, whole]);
        const two = await run([lateCut, lateCut]);
        ok(hung.split === 0 && !hung.j.tiles && hung.j.err === 'http_504' && hung.hits[0] === OVP.TRIES && OVP.GATEWAY_MIN_MS === 15000 &&
            one.split === 0 && !one.j.tiles && one.j.count === want && one.hits.join() === '1,1' && !one.j.err &&
            two.split === 1 && (two.j.tiles || []).join() === '0,1,2,3' && two.j.count === want && two.hits[0] + two.hits[1] === 6 && one.backends === 2 && two.backends === 2,
            '7 a bare 504 at once (a hung backend), the only mirror: no split, the job fails (http_504), no tiles kept; one mirror\'s gateway cuts the query after 61 s, the next (another backend) answers: no split; both cut it: split in four',
            JSON.stringify([hung.split, hung.j.tiles, hung.j.err, hung.hits, one.split, one.j.tiles, one.hits, two.split, two.j.tiles, two.hits, one.backends, two.backends]));
    }
    // the late cuts are counted by backend (overpass.js group()): overpass.private.coffee and overpass.kumi.systems
    // (SAME) are one, so their two late bare 504s are one cut, never a confirmation: no split, the next backend asked;
    // mirrors of two backends: split; the only mirror configured, or the only backend: its late cut alone splits, as
    // before (the default mirrors through a fake network: no request leaves)
    {
        const [O, Pc, , K] = OVP.MIRRORS;
        const cams = Buffer.from(JSON.stringify({ version: 0.6, elements: [AREA].concat(camNodes(3)) }));
        const runG = async (list, cutBy) => {
            const hits = [];
            const net = { request: async (u) => { hits.push(u); return cutBy.indexOf(u) >= 0 ? { status: 504, buf: Buffer.alloc(0), ms: 61000 } : { status: 200, buf: cams, ms: 2000 }; } };
            const r = await OVP.run({ net, sleep: async () => {}, now: () => NOW0, list, state: { last: list[0] } }, 'q', { split: true });
            return { ok: r.ok, split: !!r.split, code: r.code, hits: hits.map((u) => ({ [O]: 'api.de', [Pc]: 'coffee', [K]: 'kumi' })[u] || '?').join() };
        };
        const same = await runG([Pc, K, O], [Pc, K]);
        const sameThen = await runG([Pc, K, O], [Pc, K, O]);
        const diff = await runG([Pc, O], [Pc, O]);
        const alone = await runG([O], [O]);
        const oneBackend = await runG([Pc, K], [Pc, K]);
        ok(/private\.coffee/.test(Pc) && /kumi\.systems/.test(K) && OVP.group(Pc) === OVP.group(K) && OVP.group(O) !== OVP.group(Pc) &&
            same.ok && !same.split && same.hits === 'coffee,kumi,api.de' &&
            sameThen.split && sameThen.code === 'http_504' && sameThen.hits === 'coffee,kumi,api.de' &&
            diff.split && diff.code === 'http_504' && diff.hits === 'coffee,api.de' &&
            alone.split && alone.hits === 'api.de' && oneBackend.split && oneBackend.hits === 'coffee',
            '7 a late bare 504 from overpass.private.coffee, then from overpass.kumi.systems (one backend): one cut, no split, overpass-api.de\'s answer taken (it cuts too: split); mirrors of two backends cut it: split; the only mirror, or the only backend: its late cut alone splits',
            JSON.stringify([same, sameThen, diff, alone, oneBackend]));
    }
    // a page with a status other than 200 that says «timed out»: only Overpass's own runtime error splits at once; a CDN's
    // or a gateway's page (Cloudflare's 522: the backend down; its 524 page; «upstream timed out») is no word on the
    // query: a 504 / 524 one at most a cut (15 s and a second backend), the others never (three default mirrors, a fake
    // network)
    {
        const list = OVP.MIRRORS.slice(0, 3);
        const runP = async (status, body, ms, l) => {
            const net = { request: async () => ({ status, buf: Buffer.from(body), ms }) };
            const r = await OVP.run({ net, sleep: async () => {}, now: () => NOW0, list: l || list, state: { last: (l || list)[0] } }, 'q', { split: true });
            return { split: !!r.split, code: r.code, tries: r.tries };
        };
        const cf522 = await runP(522, '<html><head><title>example.org | 522: Connection timed out</title></head><body>Connection timed out</body></html>', 100);
        const cf524 = await runP(524, '<html><title>524: A timeout occurred</title><p>The origin web server timed out responding to this request.</p></html>', 2000);
        const up502 = await runP(502, 'upstream timed out', 100);
        const own504 = await runP(504, ovpPage('Query timed out in "query" at line 3 after 171 seconds.'), 100);
        const ownMem = await runP(500, ovpPage('Query run out of memory using about 2048 MB of RAM.'), 100);
        const cf524late = await runP(524, '<html><title>524: A timeout occurred</title><p>The origin web server timed out responding to this request.</p></html>', 61000, [OVP.MIRRORS[0], OVP.MIRRORS[2]]);
        ok(!cf522.split && cf522.tries === OVP.TRIES && !cf524.split && cf524.tries === OVP.TRIES && !up502.split && up502.tries === OVP.TRIES &&
            own504.split && own504.tries === 1 && own504.code === 'http_504' && ownMem.split && ownMem.tries === 1 && cf524late.split && cf524late.tries === 2 && cf524late.code === 'http_524' &&
            OVP.OWN_SPLIT.test(ovpPage('Query ran out of memory in "query" at line 9.')) && !OVP.OWN_SPLIT.test('upstream timed out'),
            '7 a page that says «timed out» with another status: Cloudflare\'s 522 «Connection timed out» at once, its 524 page after 2 s, a 502 «upstream timed out»: no split (8 tries); Overpass\'s own ' +
            'runtime error (timed out, out of memory) on a 504 / 500: split at once; Cloudflare\'s 524 page after 61 s from two backends: split as a gateway\'s cut',
            JSON.stringify([cf522, cf524, up502, own504, ownMem, cf524late]));
    }
    // the big ones go in tiles from the start (countries.json split): Germany in 4 queries, never the whole country
    {
        const dir = tmpDir();
        const DE = S.BY_CC.DE;
        const W = osmWorld(DE.bbox, 40);
        const ovp = await fakeServer((req, body) => ({ status: 200, body: W.answer(tileOfQuery(body)) }));
        writeIn(dir, 'settings.json', settingsFor(['DE']));
        const B = await builder(dir, { endpoints: [ep(ovp)] });
        await B.c.pass();
        const boxes = ovp.hits.map((h) => (tileOfQuery(h.body) || ['whole']).join(','));
        ok(boxes.length === 4 && ['0', '1', '2', '3'].every((t) => boxes.indexOf(OSM.tileBox(DE, t).join(',')) >= 0) && B.c.state.jobs['osm:DE'].count >= 40 && tileHits(ovp) === 4,
            '7 Germany (split 1): four tile queries at its first run, never the whole country', boxes.join(' | '));
        await B.c.close(); await ovp.close();
    }
    // all the tiles of a job share its 8 failed tries
    {
        const dir = tmpDir();
        let clock = null;
        const ovp = await fakeServer((req, body) => (tileOfQuery(body) ? { status: 503, body: 'busy' } : { status: 200, body: { elements: [AREA], remark: 'runtime error: Query timed out in "query" at line 1 after 181 seconds.' } }), () => clock.now);
        writeIn(dir, 'settings.json', settingsFor(['RS'], { sources: { rs_toll: false } }));
        const B = await builder(dir, { endpoints: [ep(ovp), ep(ovp, '/m2')] });
        clock = B.clock;
        await B.c.pass();
        const j = B.c.state.jobs['osm:RS'];
        ok(ovp.hits.length === 8 && j.err === 'http_503' && j.fails === 1 && (j.tiles || []).length === 4, '7 the tiles of a job share its 8 failed tries (the whole query, then 7 on its quarters), the split kept for the next run',
            ovp.hits.length + ' ' + JSON.stringify(j));
        await B.c.close(); await ovp.close();
    }
    // a job that failed runs again 12 h after its try, twice, then at its term (Austria, tier 3: 7 days)
    {
        const dir = tmpDir();
        const ovp = await fakeServer(() => ({ status: 503, body: 'busy' }));
        writeIn(dir, 'settings.json', settingsFor(['AT']));
        const B = await builder(dir, { endpoints: [ep(ovp)] });
        const n = [];
        await B.c.pass(); n.push(ovp.hits.length);
        const t1 = B.c.state.jobs['osm:AT'].last_try;
        for (const dt of [11, 12.1, 24.2, 36.3, 48.4]) { B.clock.now = t1 + dt * 3600000; await B.c.pass(); n.push(ovp.hits.length); }
        ok(n.join() === '8,8,16,24,24,24' && B.c.state.jobs['osm:AT'].fails === 3, '7 a failed job: again 12 h after its try, two times, then at its term (8 tries each)', n.join() + ' ' + JSON.stringify(B.c.state.jobs['osm:AT']));
        await B.c.close(); await ovp.close();
    }
}

/**
 * §7, the review of 19.12.2026 (T1, T2, OPS-1..OPS-3, H1..H3 of tails/rev): a tile without a camera from a backend that
 * gave none of the job's cameras is asked again of another; two mirrors of one backend never confirm each other's empty
 * answer; the 12 h retry counts its own failures (not those of a status.json from before); a job's tiles share one
 * parse budget, refused before the parse; and the rules of the mirrors that CAMS.md names (down for an hour, every
 * mirror down, too big or too dense from two mirrors, db_down on any status, Serbia and South Tyrol outside the 12 h rule).
 */
async function checkOverpassReview() {
    const ep = (s, p) => s.base + (p || '') + '/api/interpreter';
    const SE = S.BY_CC.SE;
    const areaOnly = () => ({ status: 200, body: { version: 0.6, elements: [AREA] } });
    const idsOf = (dir, cc) => ((outGz(dir, 'src', 'osm', cc + '.json.gz') || { records: [] }).records).map((x) => x.id).sort().join();
    const wantIds = (W, cc) => OSM.parse(W.answer(null), { cc, now: NOW0 }).records.map((x) => x.id).sort().join();
    // ---- T1: Sweden in 4 tiles; mirror A good but its 2nd request a gateway time-out (maps.mail.ru on 18.12.2026),
    // mirror B with Austria's broken answer (the area, nothing else): tiles 2-4 came from B as empty, Sweden was taken
    // with 21 cameras of 80
    for (const [name, pre] of [['never fetched', false], ['its cache with tile 0 only (as a 0.32.0 server may have kept it)', true]]) {
        const dir = tmpDir();
        const W = osmWorld(SE.bbox, 80);
        let n = 0;
        const A = await fakeServer((req, body) => (++n === 2 ? { status: 504, body: 'gateway' } : { status: 200, body: W.answer(tileOfQuery(body)) }));
        const Bm = await fakeServer(areaOnly);
        if (pre) {
            // strictly inside tile 0 (none on the lines that halve the bbox): tiles 1-3 expect nothing from it
            const recs = OSM.parse(W.answer(OSM.tileBox(SE, '0')), { cc: 'SE', now: NOW0 }).records.filter((x) => x.lat < W.ml && x.lon < W.mo);
            fs.mkdirSync(path.join(dir, 'out', 'src', 'osm'), { recursive: true });
            fs.writeFileSync(path.join(dir, 'out', 'src', 'osm', 'SE.json.gz'), zlib.gzipSync(JSON.stringify({ v: 1, source: 'osm', cc: 'SE', at: NOW0 - 8 * 86400000, records: recs })));
        }
        writeIn(dir, 'settings.json', settingsFor(['SE']));
        const B = await builder(dir, { endpoints: [ep(A), ep(Bm)] });
        await B.c.pass();
        const j = B.c.state.jobs['osm:SE'];
        const again = B.lines.filter((l) => /"status":"again"/.test(l)).map((l) => JSON.parse(l).count);
        const want = OSM.parse(W.answer(null), { cc: 'SE', now: NOW0 }).records.length;
        ok(j.err === null && want >= 80 && j.count === want && idsOf(dir, 'SE') === wantIds(W, 'SE') && Bm.hits.length === 3 && again.join() === '3' && !j.held,
            '7 T1 Sweden in four tiles, ' + name + ': the mirror\'s 2nd answer a 504, then tiles 2-4 from a mirror with Austria\'s broken answer: asked again of the mirror that gave cameras; all taken, not one tile\'s',
            JSON.stringify(j).slice(0, 200) + ' A ' + A.hits.length + ' B ' + Bm.hits.length + ' again ' + again.join());
        await B.c.close(); await A.close(); await Bm.close();
    }
    // ---- a tile that had cameras, answered without one by the mirror that gives the other tiles' cameras: 'empty', the
    // next mirror (the second look trusts that mirror: this rule alone keeps the tile)
    {
        const dir = tmpDir();
        const W = osmWorld(SE.bbox, 80);
        const t3 = OSM.tileBox(SE, '3').join(',');
        const A = await fakeServer((req, body) => { const t = tileOfQuery(body); return t && t.join(',') === t3 ? areaOnly() : { status: 200, body: W.answer(t) }; });
        const Bm = await fakeServer((req, body) => ({ status: 200, body: W.answer(tileOfQuery(body)) }));
        fs.mkdirSync(path.join(dir, 'out', 'src', 'osm'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'out', 'src', 'osm', 'SE.json.gz'), zlib.gzipSync(JSON.stringify({ v: 1, source: 'osm', cc: 'SE', at: NOW0 - 8 * 86400000, records: OSM.parse(W.answer(null), { cc: 'SE', now: NOW0 }).records })));
        writeIn(dir, 'settings.json', settingsFor(['SE']));
        const B = await builder(dir, { endpoints: [ep(A), ep(Bm)] });
        await B.c.pass();
        const j = B.c.state.jobs['osm:SE'];
        const codes = B.lines.filter((l) => /"status":"retry"/.test(l)).map((l) => JSON.parse(l).code).join();
        ok(j.err === null && idsOf(dir, 'SE') === wantIds(W, 'SE') && codes === 'empty' && Bm.hits.length >= 1,
            '7 T1 Sweden in tiles with its cameras cached: the mirror that gives tiles 1-3 gives tile 4 without a camera: \'empty\', the next mirror\'s answer for it; all taken', JSON.stringify(j).slice(0, 200) + ' ' + codes);
        await B.c.close(); await A.close(); await Bm.close();
    }
    // ---- OPS-2: Italy in 4 tiles, never fetched (the server's osm:IT of 18.12.2026); the saved mirror gives the area and
    // nothing else for every tile: the good mirror is asked in the same job, not 12 h (or, with the carried fails, 7 days) later
    {
        const dir = tmpDir();
        const IT = S.BY_CC.IT;
        const W = osmWorld(IT.bbox, 40);
        const bad = await fakeServer(areaOnly), good = await fakeServer((req, body) => ({ status: 200, body: W.answer(tileOfQuery(body)) }));
        fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'out', 'status.json'), JSON.stringify({ v: 1, endpoint: ep(bad), jobs: { 'osm:IT': { source: 'osm', cc: 'IT', last_try: NOW0 - 7 * 3600000, unfinished: 0, err: 'not_json', fails: 1 } } }));
        writeIn(dir, 'settings.json', settingsFor(['IT']));
        const B = await builder(dir, { endpoints: [ep(bad), ep(good)] });
        await B.c.pass();
        const j = B.c.state.jobs['osm:IT'];
        const want = OSM.parse(W.answer(null), { cc: 'IT', now: NOW0 }).records.length;
        ok(j.err === null && want >= 40 && j.count === want && idsOf(dir, 'IT') === wantIds(W, 'IT') && bad.hits.length === 4 && good.hits.length === 4,
            '7 OPS-2 Italy in four tiles, never fetched, its saved mirror with the area only for every tile: the other mirror asked for them in the same job, all taken',
            JSON.stringify(j).slice(0, 200) + ' bad ' + bad.hits.length + ' good ' + good.hits.length);
        await B.c.close(); await bad.close(); await good.close();
    }
    // ---- H2: Sweden in 4 tiles, never fetched, the area only for every tile: one mirror -> 'empty', nothing taken; two
    // mirrors (two backends) saying so for every tile -> so it is (taken with 0, as Austria's single query: §7 above)
    {
        const runSe = async (k) => {
            const dir = tmpDir();
            const srvs = [];
            for (let i = 0; i < k; i++) srvs.push(await fakeServer(areaOnly));
            writeIn(dir, 'settings.json', settingsFor(['SE']));
            const B = await builder(dir, { endpoints: srvs.map((s) => ep(s)) });
            await B.c.pass();
            const r = { j: Object.assign({}, B.c.state.jobs['osm:SE']), hits: srvs.map((s) => s.hits.length).join(), src: outGz(dir, 'src', 'osm', 'SE.json.gz') };
            await B.c.close();
            for (const s of srvs) await s.close();
            return r;
        };
        const one = await runSe(1), two = await runSe(2);
        ok(one.j.err === 'empty' && !one.j.last_ok && !one.src && one.hits === '4' && two.j.err === null && two.j.count === 0 && two.j.last_ok && two.hits === '4,4',
            '7 H2 Sweden in four tiles, never fetched, the area only for every tile: one mirror -> \'empty\', nothing taken; two backends saying so for every tile -> taken with 0 (each tile asked of both)',
            JSON.stringify(one.j) + ' ' + one.hits + ' | ' + JSON.stringify(two.j) + ' ' + two.hits);
    }
    // ---- T2: the default mirrors through a fake network (no request leaves): overpass.private.coffee and
    // overpass.kumi.systems are one backend (same error page and database path on 18.12.2026)
    {
        const [O, Pc, Mr, K, D] = OVP.MIRRORS;
        ok(/private\.coffee/.test(Pc) && /kumi\.systems/.test(K) && OVP.group(Pc) === OVP.group(K) && new Set(OVP.MIRRORS.map(OVP.group)).size === 4 && OVP.group(O) === O,
            '7 T2 overpass.private.coffee and overpass.kumi.systems are one backend (overpass.js group), the other three each its own');
        const buf = (els) => Buffer.from(JSON.stringify({ version: 0.6, elements: [AREA].concat(els) }));
        const fakeNet = (by) => {
            const hits = [];
            return { hits, request: async (u) => {
                hits.push(u);
                const b = by[u] || {};
                if (b.code) throw Object.assign(new Error(b.code), { code: b.code });
                return { status: b.status || 200, buf: typeof b.buf === 'function' ? b.buf() : Buffer.from(b.buf || buf([])) };
            } };
        };
        const net = fakeNet({ [Pc]: { buf: () => buf([]) }, [Mr]: { code: 'ECONNREFUSED' }, [K]: { buf: () => buf([]) }, [D]: { buf: () => buf(camNodes(3)) } });
        const st = { last: Pc };
        const r = await OVP.run({ net, sleep: async () => {}, now: () => NOW0, list: OVP.MIRRORS, state: st }, 'q', { expect: true });
        const short = (l) => l.map((u) => ({ [O]: 'api.de', [Pc]: 'coffee', [Mr]: 'mail', [K]: 'kumi', [D]: 'dresel' })[u] || '?').join();
        ok(r.ok && !r.empty && OSM.hasCameras(r.json) && short(net.hits) === 'coffee,mail,dresel' && st.down[Mr] > NOW0,
            '7 T2 Austria from the default mirrors: private.coffee empty, maps.mail.ru refused (down), kumi.systems not asked (one backend with private.coffee: no confirmation), dresel\'s cameras taken',
            short(net.hits) + ' ' + JSON.stringify({ ok: r.ok, empty: r.empty }));
        const net2 = fakeNet({ [K]: { buf: () => buf([]) }, [D]: { buf: () => buf(camNodes(3)) } });
        const r2 = await OVP.run({ net: net2, sleep: async () => {}, now: () => NOW0, list: OVP.MIRRORS, state: { last: K } }, 'q', { expect: true, seen: [OVP.group(Pc)] });
        ok(r2.ok && OSM.hasCameras(r2.json) && short(net2.hits) === 'dresel', '7 T2 ... the second look at a tile private.coffee gave without a camera: kumi.systems skipped, the next backend asked', short(net2.hits));
        const net3 = fakeNet({ [O]: { buf: () => buf(camNodes(3)) }, [Mr]: { buf: () => buf(camNodes(3)) }, [D]: { buf: () => buf(camNodes(3)) } });
        const r3 = await OVP.run({ net: net3, sleep: async () => {}, now: () => NOW0, list: OVP.MIRRORS, state: { last: Mr } }, 'q', { expect: true, seen: [OVP.group(Pc)], prefer: [OVP.group(O)] });
        ok(r3.ok && short(net3.hits) === 'api.de', '7 T1 the second look asks a backend that gave the job\'s cameras first (prefer), not the next in the round', short(net3.hits));
    }
    // ---- H3: the mirror rules of CAMS.md on a fake network: list [X, Y], X failing as given, Y good; a second query starts at X
    {
        const X = 'https://x.invalid/api/interpreter', Y = 'https://y.invalid/api/interpreter';
        const good = () => Buffer.from(JSON.stringify({ version: 0.6, elements: [AREA].concat(camNodes(2)) }));
        const twice = async (fx) => {
            const hits = [], codes = [];
            const net = { request: async (u) => { hits.push(u); if (u === X) return fx(); return { status: 200, buf: good() }; } };
            const st = { last: X };
            const ctx = { net, sleep: async () => {}, now: () => NOW0, list: [X, Y], state: st, onTry: (h, c) => codes.push(c) };
            const r1 = await OVP.run(ctx, 'q1');
            st.last = X;
            const r2 = await OVP.run(ctx, 'q2');
            return { x: hits.filter((u) => u === X).length, ok: r1.ok && r2.ok, codes: codes.join(), down: st.down[X] === NOW0 + OVP.DOWN_MS };
        };
        const thrown = (code) => () => { throw Object.assign(new Error(code), { code }); };
        const res = {};
        for (const c of ['connect_timeout', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH']) res[c] = await twice(thrown(c));
        res.ECONNRESET = await twice(thrown('ECONNRESET'));
        res.http_504 = await twice(() => ({ status: 504, buf: Buffer.from('gateway') }));
        res.page_503 = await twice(() => ({ status: 503, buf: Buffer.from(OVP_DOWN_PAGE) }));
        const net6 = ['connect_timeout', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH'];
        ok(net6.every((c) => res[c].ok && res[c].x === 1 && res[c].down) && res.ECONNRESET.x === 2 && !res.ECONNRESET.down && res.http_504.x === 2 && !res.http_504.down,
            '7 H3 a mirror that cannot be reached or refuses (' + net6.join(', ') + ') is skipped for an hour (the next query does not ask it); a cut connection or a 504 is not',
            JSON.stringify(res));
        ok(res.page_503.codes === 'db_down' && res.page_503.x === 1 && res.page_503.down, '7 H3 Overpass\'s page of a database that is down with HTTP 503 (not 200): db_down, the mirror skipped for an hour', JSON.stringify(res.page_503));
        // every mirror down: tried anyway
        {
            const hits = [];
            const st = { last: X, down: { [X]: NOW0 + 1000, [Y]: NOW0 + 1000 } };
            const r = await OVP.run({ net: { request: async (u) => { hits.push(u); return { status: 200, buf: good() }; } }, sleep: async () => {}, now: () => NOW0, list: [X, Y], state: st }, 'q');
            ok(r.ok && hits.length === 1, '7 H3 every mirror skipped as down: they are tried anyway (the job does not stop for an hour)', hits.length + ' ' + r.code);
        }
        // too big or too dense from two mirrors: split; from one: the other mirror first; past what the job's tiles left of
        // the budget: refused before the parse, no split (review OPS-3)
        {
            const runX = async (fx, fy, opts, budget) => {
                const hits = [];
                const net = { request: async (u) => { hits.push(u); return (u === X ? fx : fy)(); } };
                const r = await OVP.run({ net, sleep: async () => {}, now: () => NOW0, list: [X, Y], state: { last: X }, budget }, 'q', opts);
                return { ok: r.ok, split: !!r.split, code: r.code, n: hits.length };
            };
            const big = thrown('too_big');
            const ok200 = () => ({ status: 200, buf: good() });
            const cost = NET.parseCost(good());
            const a = await runX(big, big, { split: true });
            const b = await runX(big, ok200, { split: true });
            const c = await runX(ok200, ok200, { split: true }, cost - 1);
            const d = await runX(ok200, ok200, { split: true, left: cost - 1 }, cost * 10);
            const e = await runX(big, big, { split: false });
            ok(a.split && a.n === 2 && b.ok && !b.split && b.n === 2 && c.split && c.code === 'too_dense' && c.n === 2 && !d.ok && !d.split && d.code === 'too_dense' && d.n === 2 && !e.ok && !e.split && e.n === 8,
                '7 H3 too big from two mirrors: split (from one: the other\'s answer taken); too dense from two: split; dense past what the job\'s tiles left of the budget, from two: too_dense, no split; a tile that may not be split: 8 tries',
                JSON.stringify([a, b, c, d, e]));
        }
    }
    // ---- H1, OPS-3: Sweden in 4 tiles, each answer about 40 % of the parse budget: two parsed, the third refused before
    // its parse (too_dense); nothing taken
    {
        const dir = tmpDir();
        const body = (k) => JSON.stringify({ version: 0.6, elements: [AREA].concat(Array.from({ length: 200 }, (x, i) => ({ type: 'node', id: 900000000 + k * 1000 + i, lat: 60 + i / 1000, lon: 15 + k / 10, tags: { highway: 'speed_camera' } }))) });
        const cost = NET.parseCost(Buffer.from(body(1)));
        let k = 0;
        const ovp = await fakeServer(() => ({ status: 200, body: body(++k) }));
        writeIn(dir, 'settings.json', settingsFor(['SE']));
        const B = await builder(dir, { endpoints: [ep(ovp)], over: { parseBudget: Math.round(cost * 2.5) } });
        await B.c.pass();
        const j = B.c.state.jobs['osm:SE'];
        const codes = B.lines.filter((l) => /"status":"retry"/.test(l)).map((l) => JSON.parse(l).code);
        ok(j.err === 'too_dense' && !j.last_ok && !outGz(dir, 'src', 'osm', 'SE.json.gz') && ovp.hits.length === 3 && codes.join() === 'too_dense',
            '7 H1 the tiles of a job share one parse budget: Sweden\'s 3rd tile (each about 40 % of it) refused before its parse (too_dense), the job fails, nothing taken',
            JSON.stringify(j) + ' hits ' + ovp.hits.length + ' ' + codes.join());
        await B.c.close(); await ovp.close();
    }
    // ---- OPS-1: the server's osm:CZ of 18.12.2026 (fails 2 from 0.31's 20-s connect time-out, never ok): failing again
    // after the update it runs 12 h later, twice, as a fresh one; after a good run the count starts again
    {
        const dir = tmpDir();
        let mode = 'busy';
        const W = { CZ: camNodes(3, 970000000, 50 - 44.8149354, 15 - 20.4502801) };
        const ovp = await fakeServer((req, body) => (mode === 'busy' ? { status: 503, body: 'busy' } : overpassHandler(W)(req, body)));
        fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'out', 'status.json'), JSON.stringify({ v: 1, jobs: { 'osm:CZ': { source: 'osm', cc: 'CZ', last_try: NOW0 - 7 * 3600000, unfinished: 0, err: 'not_json', fails: 2 } } }));
        writeIn(dir, 'settings.json', settingsFor(['CZ']));
        const B = await builder(dir, { endpoints: [ep(ovp)] });
        const n = [];
        await B.c.pass(); n.push(ovp.hits.length);
        const t1 = B.c.state.jobs['osm:CZ'].last_try;
        for (const dt of [12.1, 24.2, 36.3]) { B.clock.now = t1 + dt * 3600000; await B.c.pass(); n.push(ovp.hits.length); }
        mode = 'ok';
        const t2 = B.c.state.jobs['osm:CZ'].last_try;
        B.clock.now = t2 + 7.1 * 86400000; await B.c.pass(); n.push(ovp.hits.length);
        const okAgain = B.c.state.jobs['osm:CZ'].again;
        mode = 'busy';
        const t3 = B.c.state.jobs['osm:CZ'].last_try;
        B.clock.now = t3 + 7.1 * 86400000; await B.c.pass(); n.push(ovp.hits.length);
        const t4 = B.c.state.jobs['osm:CZ'].last_try;
        B.clock.now = t4 + 12.1 * 3600000; await B.c.pass(); n.push(ovp.hits.length);
        ok(n.join() === '8,16,24,24,25,33,41' && okAgain === 0, '7 OPS-1 a job with 2 failures carried from before the update (osm:CZ): 12 h after its next failure again, twice, then its term; after a good run the 12 h retry comes back',
            n.join() + ' ' + JSON.stringify(B.c.state.jobs['osm:CZ']));
        await B.c.close(); await ovp.close();
    }
    // ---- H3: Serbia keeps its night window after a failure (no 12 h retry); South Tyrol (every 6 h) keeps its 6 h
    {
        const dir = tmpDir();
        const ovp = await fakeServer(() => ({ status: 503, body: 'busy' }));
        writeIn(dir, 'settings.json', settingsFor(['RS'], { sources: { rs_toll: false } }));
        const B = await builder(dir, { endpoints: [ep(ovp)] });
        const n = [];
        await B.c.pass(); n.push(ovp.hits.length);
        const t1 = B.c.state.jobs['osm:RS'].last_try;
        B.clock.now = t1 + 12.1 * 3600000; await B.c.pass(); n.push(ovp.hits.length);
        B.clock.now = belgrade(t1 + 86400000, 5, 1); await B.c.pass(); n.push(ovp.hits.length);
        ok(n.join() === '8,8,16', '7 H3 Serbia failed: not again 12 h later, at its night window (tier 1)', n.join());
        await B.c.close(); await ovp.close();
    }
    {
        const dir = tmpDir();
        const feed = await fakeServer(() => ({ status: 503, body: 'busy' }));
        writeIn(dir, 'settings.json', settingsFor(['IT'], { sources: { osm: false, it_bz: true } }));
        const B = await builder(dir, { endpoints: [], urls: { it_bz: { wfs: feed.base + '/it' } } });
        const n = [];
        await B.c.pass(); n.push(feed.hits.length);
        const t1 = B.c.state.jobs['it_bz:IT'].last_try;
        B.clock.now = t1 + 6.1 * 3600000; await B.c.pass(); n.push(feed.hits.length);
        ok(n.join() === '1,2' && B.c.state.jobs['it_bz:IT'].err === 'http_503', '7 H3 South Tyrol (every 6 h) failed: again at its 6 h, not 12 h later', n.join() + ' ' + JSON.stringify(B.c.state.jobs['it_bz:IT']));
        await B.c.close(); await feed.close();
    }
}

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

/** §8, 18.12.2026: South Tyrol's checks of the day (it_bz: mobile police) never reach the car as anything else. */
async function checkDayChecks() {
    const bzRecs = AD.it_bz.parse({ geo: fxj('it_bz/speedchecks_hand.geojson') }, { now: NOW0, fetched: TODAY, lifetimeH: 24 }).records;
    // merging: a check of the day stays a record of its own
    const place = rec({ id: 'osm:n5', ref: 'n5', type: 'mobile_zone', zone_len_m: 1000, lat: bzRecs[0].lat, lon: bzRecs[0].lon, country: 'IT' });
    const day = Object.assign({}, bzRecs[0], mv(place, 90, 100));
    const mm = M.merge([place, day], { today: TODAY, seen: {} }).records;
    const mp = mm.find((x) => x.id === 'osm:n5');
    ok(mm.length === 2 && mp && mp.expires === undefined && mp.src.length === 1 && mm.some((x) => x.id === day.id && typeof x.expires === 'number' && x.src.length === 1),
        '5 a check of the day (it_bz, it expires) never merges with another source\'s mobile place 100 m away: the place keeps its id and never expires with it', JSON.stringify(mm.map((x) => [x.id, x.src.length, x.expires])));
    // the builder: Italy on «Только зона», South Tyrol switched on, one own camera near Rome
    const dir = tmpDir();
    const feeds = await feedServer();
    const sIt = (mode) => settingsFor(['IT'], { sources: { osm: false, it_bz: true }, countries: { IT: { mode, fetch: true } } });
    writeIn(dir, 'settings.json', sIt('zone'));
    writeIn(dir, 'manual.json', { v: 1, items: [{ id: 'dddddddddddd', type: 'fixed', lat: 41.9, lon: 12.5, maxspeed: 50, bearing: null, bidir: false, cc: 'IT', note: '', at: NOW0 }] });
    const B = await builder(dir, { urls: feeds.urls });
    await B.c.pass();
    const near = (d) => bzRecs.some((x) => { for (let i = 0; i < d.n; i++) if (G.dist(d.lat[i], d.lon[i], x.lat, x.lon) < 6000) return true; return false; });
    const names = (d) => d.meta.lic.some((l) => l[0] === 'it_bz') || /Bolzano/.test(d.meta.attr);
    const it = packOf(dir, 'it'), eu = packOf(dir, 'europe');
    ok(B.c.state.jobs['it_bz:IT'].count === 2 && it && it.d.n === 1 && it.d.type[0] === 'zone' && !near(it.d) && eu && !near(eu.d) && !names(it.d) && !names(eu.d),
        '8 Italy on «Только зона» with South Tyrol on: its 2 checks of the day in no pack, not as zones either (the owner\'s camera near Rome is a zone); the packs do not name it_bz',
        it && JSON.stringify([it.d.n, it.d.type, it.d.meta.lic.map((l) => l[0])]));
    writeIn(dir, 'settings.json', sIt('warn'));
    B.clock.now += 30000;
    await B.c.pass();
    const it2 = packOf(dir, 'it').d;
    ok(it2.n === 3 && it2.type.filter((t) => t === 'mobile_zone').length === 2 && names(it2), '8 ... on «Предупреждать»: the checks as mobile zones of their own, the pack names it_bz (the owner switched it on; the car keeps Italy\'s mobile rows off while it does)',
        JSON.stringify([it2.n, it2.type]));
    // a base on disk that still has the checks (built before the owner switched South Tyrol off), or rows without the sources in force
    const base = outGz(dir, 'db', 'IT.json.gz').records;
    const warn = { mode: 'warn', mobile: true };
    const dayIds = new Set(base.filter((r) => PUB.dayCheck(r)).map((r) => r.id));
    const dayRows = (list) => list.filter((r) => dayIds.has(r.id) || (r.cams || []).some((x) => dayIds.has(x))).length;
    ok(base.filter((r) => PUB.dayCheck(r)).length === 2 && dayRows(PUB.rows(base, warn, NOW0, { it_bz: true })) === 2 && dayRows(PUB.rows(base, warn, NOW0, { it_bz: false })) === 0 &&
        dayRows(PUB.rows(base, warn, NOW0)) === 0 && dayRows(PUB.rows(base, { mode: 'zone', mobile: true }, NOW0, { it_bz: true })) === 0 && PUB.rows(base, { mode: 'zone', mobile: true }, NOW0, { it_bz: true }).length === 1,
        '8 ... and twice over in publish.js: a check of the day leaves the rows when its source is off (a base built before) or not given (tools/cams_base.js), and never becomes a zone',
        JSON.stringify([base.filter((r) => PUB.dayCheck(r)).length, dayRows(PUB.rows(base, warn, NOW0, { it_bz: true })), dayRows(PUB.rows(base, warn, NOW0, { it_bz: false })), dayRows(PUB.rows(base, warn, NOW0)),
            dayRows(PUB.rows(base, { mode: 'zone', mobile: true }, NOW0, { it_bz: true })), PUB.rows(base, { mode: 'zone', mobile: true }, NOW0, { it_bz: true }).length]));
    await B.c.close(); await feeds.close();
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
    ok(r.status === 303 && r.headers.location === '/login?next=%2Fcams', '10 /cams needs the owner\'s login (303 to the login page)', r.status);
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

// the builder's heap in compose.yaml (cams: --max-old-space-size, 640 MiB): the children run with it (§14, §15 B8)
const HEAP_MB = 384;
/** The builder in a child process (heapMb old space, compose's by default): one pass, then close; its log lines on stdout. */
function spawnBuilder(o, heapMb, nodeArgs) {
    const args = ['--max-old-space-size=' + (heapMb || HEAP_MB)].concat(nodeArgs || [], [__filename, '--child-builder', JSON.stringify(o)]);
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
    for (let i = 0; i < (o.passes || 1); i++) { if (i) virt += 30000; await c.pass(); }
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
    // ---- answers the container's heap cannot take: over the 24 MiB cap, or dense enough to swell past the heap (review S-1)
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
        info('14 a ' + (big.length / 1048576).toFixed(0) + ' MiB answer and a ' + (dense.length / 1048576).toFixed(0) + ' MiB dense one under --max-old-space-size=' + HEAP_MB + ': ' + codes.join(', ') + '; exit ' + c.code);
        ok(c.code === 0 && codes.join(',') === 'too_big,too_dense' && res && res.jobs['osm:RS'].count === 5,
            '14 under the container\'s heap (' + HEAP_MB + ' MB): a 60 MiB answer refused by the cap (too_big), a dense 20 MiB one before its parse (too_dense); the third mirror\'s taken; the process lives',
            'exit ' + c.code + ' ' + c.signal + ' ' + codes.join(',') + ' ' + c.err.slice(-200));
        await A.close(); await Bd.close(); await Cg.close();
        // a feed's job: a dense page, or pages over 24 MiB together (NVDB follows up to 20 pages)
        const page9 = JSON.stringify({ objekter: Array.from({ length: 30000 }, (x, i) => ({ id: 70000000 + i, geometri: { wkt: 'POINT (61.5506 5.6873)' }, egenskaper: [{ navn: 'Merknad', verdi: 'x'.repeat(200) }] })) });
        let nv = null;
        const NV = await fakeServer((req) => {
            if (/dense/.test(req.url)) return { body: '{"objekter":[' + '{},'.repeat(5000000) + '{}]}' };      // about 14 MiB: under the 16 MiB cap, past 60 % of the heap
            const n = Number((/p(\d+)/.exec(req.url) || [0, 1])[1]);
            const j = JSON.parse(page9);
            j.metadata = { returnert: 30000, 'sidestørrelse': 30000, neste: { href: nv.base + '/big/p' + (n + 1) } };
            return { body: j };
        });
        nv = NV;
        for (const [name, pts, want] of [['a dense page of 14 MiB', '/dense', 'too_dense'], ['pages of ' + (page9.length / 1048576).toFixed(0) + ' MiB, over 24 MiB together', '/big/p1', 'too_big']]) {
            const d2 = tmpDir();
            writeIn(d2, 'settings.json', settingsFor(['NO'], { sources: { osm: false } }));
            const cn = spawnBuilder({ dir: d2, endpoints: [], now: NOW0, urls: { no_nvdb: { points: NV.base + pts, sections: NV.base + '/none' } } });
            await cn.done;
            const rn = cn.result(), jn = rn && rn.jobs['no_nvdb:NO'];
            ok(cn.code === 0 && jn && jn.err === want && !jn.count, '14 a feed under the container\'s heap (' + HEAP_MB + ' MB): ' + name + ' -> the job refused (' + want + ') before it can swell the heap; the process lives',
                'exit ' + cn.code + ' ' + JSON.stringify(jn) + ' ' + cn.err.slice(-200));
        }
        await NV.close();
    }
    // ---- a job's tiles under the container's heap (review OPS-3 of 19.12.2026): Sweden in 4 tiles, each a dense answer
    // of 0.95 of the parse budget (one alone may be parsed, as above): the 2nd refused before its parse, never beside the 1st
    {
        const limit = Number(cp.execFileSync(process.execPath, ['--max-old-space-size=' + HEAP_MB, '-p', "require('v8').getHeapStatistics().heap_size_limit"]).toString().trim());
        const dense = Buffer.from('{"elements":[{"type":"area","id":1},' + '{},'.repeat(Math.floor(0.95 * Math.floor(limit * 0.6) / 86)) + '{}]}');
        const A = await fakeServer(() => ({ status: 200, body: dense }));
        const dir = tmpDir();
        writeIn(dir, 'settings.json', settingsFor(['SE']));
        const c = spawnBuilder({ dir, endpoints: [A.base + '/api/interpreter'], now: NOW0, mem: true });
        await c.done;
        const res = c.result(), j = res && res.jobs['osm:SE'];
        const codes = c.lines().filter((l) => /"status":"retry"/.test(l)).map((l) => JSON.parse(l).code);
        const mb = (b) => (b / 1048576).toFixed(0);
        info('14 Sweden in tiles of ' + mb(dense.length) + ' MiB dense answers (0.95 of the parse budget each) under --max-old-space-size=' + HEAP_MB + ': ' + codes.join(', ') + '; exit ' + c.code +
            (res && res.mem ? '; peak heap ' + mb(res.mem.peak) + ' MB of ' + mb(res.mem.limit) : ''));
        ok(c.code === 0 && j && j.err === 'too_dense' && !j.last_ok && A.hits.length === 2 && codes.join() === 'too_dense' && res.mem && res.mem.peak < 0.75 * res.mem.limit,
            '14 OPS-3 a job\'s tiles under the container\'s heap (' + HEAP_MB + ' MB): two dense answers of 0.95 of the parse budget each: the 2nd refused before its parse (too_dense), the peak heap under 3/4 of the limit; the process lives',
            'exit ' + c.code + ' ' + c.signal + ' ' + codes.join(',') + ' ' + JSON.stringify(j) + ' ' + JSON.stringify(res && res.mem) + ' ' + c.err.slice(-200));
        await A.close();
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
            return OVP_BUSY;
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
            // each country its own line, 1.1 km apart: one place in two countries is one camera. A country asked in tiles
            // (countries.json split) gets only what lies in each tile's bbox, as from Overpass: its line inside its bbox
            const b = S.BY_CC[cc].bbox, tiled = OSM.tilesOf(S.BY_CC[cc]).length > 1;
            const nodes = tiled ? camNodes(N[cc], 100000000 + i * 1000000, (b[0] + b[2]) / 2 + 0.5 - 44.8149354, b[1] + (b[3] - b[1]) / 4 - 20.4502801) : camNodes(N[cc], 100000000 + i * 1000000, i * 0.01);
            const ways = nodes.map((n, k) => ({ type: 'way', id: 500000000 + i * 1000000 + k, nodes: [n.id - 1000000000, n.id, n.id + 1000000000], tags: { highway: k % 3 ? 'primary' : 'motorway', maxspeed: '90' } }));
            OVM[cc] = nodes.concat(ways);
        });
        const ovp = await fakeServer(overpassHandler(OVM));
        writeIn(dir, 'settings.json', settingsFor(fetchCc, { sources: { rs_toll: false, pl_canard: false, fr_radars: false, no_nvdb: false, lu_radar: false, be_bxl: false, it_bz: false, fi_vayla: false } }));
        const t0 = Date.now();
        const c = spawnBuilder({ dir, endpoints: [ovp.base + '/api/interpreter'], now: NOW0, mem: true }, HEAP_MB, ['--expose-gc']);
        await c.done;
        const res = c.result(), m = res && res.mem;
        const total = Object.keys(N).reduce((a, k) => a + N[k], 0);
        const eu = packOf(dir, 'europe');
        const grid = fs.existsSync(path.join(dir, 'out', 'cc_grid.json')) ? fs.statSync(path.join(dir, 'out', 'cc_grid.json')).size : 0;
        if (m) info('14 memory: ' + fetchCc.length + ' countries, ' + total + ' cameras (RU ' + N.RU + ') in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s: heap after the pass ' + (m.heap / 1048576).toFixed(1) +
            ' MB, peak heap ' + (m.peak / 1048576).toFixed(0) + ' MB, peak RSS ' + (m.maxRss / 1048576).toFixed(0) + ' MB (heap limit ' + (m.limit / 1048576).toFixed(0) + ' MB); europe ' + (eu ? eu.e.bytes : 0) + ' B; cc_grid ' + grid + ' B');
        const effAll = S.effective({});
        const warnTotal = fetchCc.filter((cc) => effAll.countries[cc].mode === 'warn').reduce((a, cc) => a + N[cc], 0);
        ok(c.code === 0 && m && eu && eu.d.n >= warnTotal, '14 a full pass over ' + total + ' cameras under --max-old-space-size=' + HEAP_MB + ' (no crash), every camera of a warn country in the europe pack',
            'exit ' + c.code + ' rows ' + (eu && eu.d.n) + ' of ' + warnTotal + ' ' + c.err.slice(-200));
        ok(m && m.heap < 24 * 1048576 && m.peak < 85 * 1048576, '14 ... the bases stay on disk: heap after the pass under 24 MB, its peak under 85 MB (one country\'s records at a time; it was 40-44 and 94-100 MB)',
            m && (m.heap / 1048576).toFixed(1) + ' / ' + (m.peak / 1048576).toFixed(1));
        ok(grid > 0 && grid <= S.OUT_MAX.cc_grid && !c.lines().some((l) => /"too_big"/.test(l)), '14 ... the views stay under the receiver\'s caps', grid);
        await ovp.close();
    }
}

/* ======================= 15. file sources: the owner's camera files (SCDB ASC) ======================= */
// Invented rows only: ids from 1, places on a made-up grid (never a row of a real file). SC: a corner of Serbia that no
// other country's bbox covers (lat 43.27..43.62, lon 20.36..22.36); offsets in metres north and east of it.

const SC = { lat: 43.45, lon: 20.6 };
const at = (dn, de) => { const p = G.dest(SC.lat, SC.lon, 0, dn); const q = G.dest(p[0], p[1], 90, de); return [G.r6(q[0]), G.r6(q[1])]; };
const asc = (p, id, flag) => p[1].toFixed(6) + ', ' + p[0].toFixed(6) + ', "[' + id + (flag ? '-' : '') + ']"';
const secId = (start, k) => 1e9 + start * 1000 + k;
function parseAsc(files) {
    const p = SCDB.parse(Object.keys(files).map((name) => ({ name, buf: Buffer.from(files[name], 'latin1'), mtimeMs: NOW0 })), { inUnion: CO.inUnion });
    p.list = Array.from({ length: p.points.n }, (x, i) => p.points.get(i));
    return p;
}
function labelsOf(list) { const L = CO.labels(); (list || []).forEach((x) => L.add(x[0], x[1], x[2])); return L.done(); }
/** The driver over invented files in a temp in/paid/scdb/ with invented labels [[lat, lon, cc]]. */
async function runAsc(files, labelList, id, extra, before) {
    const d = tmpDir();
    const dir = path.join(d, 'in', 'paid', 'scdb');
    fs.mkdirSync(dir, { recursive: true });
    Object.keys(files).forEach((n) => fs.writeFileSync(path.join(dir, n), files[n]));
    const list = await FD.listing(path.join(d, 'in'), id || 'scdb');
    if (before) before(dir, list);
    const r = await FD.run(id || 'scdb', list, Object.assign({ L: labelsOf(labelList), now: NOW0 }, extra || {}));
    r.list = list;
    r.all = [].concat(...r.ccs.map((cc) => r.records(cc)));
    r.get = (rid) => r.all.find((x) => x.id === rid);
    return r;
}
function scdbRec(o) {
    return Object.assign({ id: 'scdb:1', source: 'scdb', ref: '1', lat: 43.45, lon: 20.6, type: 'fixed', maxspeed: 0, bearing: null, bidir: false, road: null, country: 'RS', edited: null, fetched: TODAY, conf: 0.7 }, o);
}

async function checkFiles() {
    // ---- P: the parser
    const L6 = [at(0, 0), at(0, 100), at(0, 200), at(0, 300), at(0, 400), at(0, 500)];
    const p1 = parseAsc({ 'SCDB_Speed_50.asc': asc(L6[0], 1) + '\r\n  ' + asc(L6[1], 2) + '  \r' + asc(L6[2], 3) + '\n\n' + asc(L6[3], 4) + '\r\n\t' + asc(L6[4], 5) + '\n' + asc(L6[5], 6) });
    ok(p1.list.length === 6 && p1.stats.lines === 6 && p1.stats.bad === 0, '15 P1 six lines with CRLF, a lone CR, spaces and tabs around, an empty line, no final newline: 6 rows', JSON.stringify(p1.stats));
    const p2 = parseAsc({ 'SCDB_Speed_50.asc': '20.5, 44.8, "[7]"' });
    ok(p2.list.length === 1 && p2.list[0].lat === 44.8 && p2.list[0].lon === 20.5, '15 P2 «20.5, 44.8, "[7]"»: longitude first (lat 44.8, lon 20.5)', JSON.stringify(p2.list[0]));
    const p3 = await runAsc({ 'SCDB_Speed_50.asc': asc(at(0, 0), 7, true) });
    const r3 = p3.get('scdb:7');
    ok(r3 && r3.ref === '7-' && r3.bearing === null && r3.bidir === false && r3.maxspeed === 50, '15 P3 «"[7-]"»: the flag kept raw in ref (7-), no direction made of it', JSON.stringify(r3));
    const p4 = parseAsc({ 'SCDB_Speed_50.asc': [asc(at(0, 0), 1), 'junk', asc(at(0, 100), 2), '20.1; 44.1; [3]', asc(at(0, 200), 4), '20.1, 44.1, "[x]"', asc(at(0, 300), 5)].join('\n') });
    ok(p4.list.length === 4 && p4.stats.bad === 3 && p4.stats.bad_files['SCDB_Speed_50.asc'] === 3 && !p4.err, '15 P4 three bad lines among good ones: counted (bad 3, per file), the rest kept, never fatal', JSON.stringify(p4.stats));
    const p5 = parseAsc({ 'SCDB_Speed_50.asc': ['20.5, 95.0, "[8]"', '0.0, 0.0, "[9]"', asc(at(0, 0), 10)].join('\n') });
    ok(p5.stats.range === 2 && p5.list.length === 1, '15 P5 latitude 95 and (0, 0): out of range (2), not rows', JSON.stringify(p5.stats));
    const p6 = parseAsc({ 'SCDB_Speed_30.asc': [asc(at(0, 0), 11), asc(at(0, 100), 12), 'x', 'y', 'z'].join('\n'), 'SCDB_Speed_50.asc': asc(at(0, 900), 13) });
    ok(p6.stats.not_asc.join() === 'SCDB_Speed_30.asc' && p6.list.length === 1 && p6.list[0].id === '13', '15 P6 a file with more bad lines than good ones: skipped whole (not_asc), never half-loaded', JSON.stringify(p6.stats.not_asc) + ' ' + p6.list.length);
    const p9 = parseAsc({ 'SCDB_Speed_50.asc': '\xEF\xBB\xBF' + [asc(at(0, 0), 14), asc(at(0, 100), 15), asc(at(0, 200), 16)].join('\r\n') });
    ok(p9.list.length === 3 && p9.stats.bad === 0 && p9.list.some((x) => x.id === '14') && !Object.keys(p9.stats.bad_files).length,
        '15 P9 a UTF-8 BOM before the first line (a file an editor saved again): 3 rows of 3, no bad line, the first camera kept', JSON.stringify([p9.list.length, p9.stats.bad]));
    // P7 the driver's caps on a format with small ones: a file over its cap skipped, the others used; over the total or the rows: nothing
    FD.FORMATS.tcap = Object.assign({}, SCDB, { id: 'tcap', caps: { fileMax: 200, totalMax: 900, rowsMax: 12, filesMax: 4 } });
    const big = Array.from({ length: 8 }, (x, i) => asc(at(1000, i * 100), 100 + i)).join('\n');
    const c1 = await runAsc({ 'SCDB_Speed_50.asc': asc(at(0, 0), 20), 'SCDB_Speed_60.asc': big }, [], 'tcap');
    const c2 = await runAsc({ 'SCDB_Speed_50.asc': asc(at(0, 0), 20), 'SCDB_Speed_60.asc': big.split('\n').slice(0, 3).join('\n'), 'SCDB_Speed_70.asc': big.split('\n').slice(3, 6).join('\n'),
        'SCDB_Speed_80.asc': big.split('\n').slice(6).join('\n'), 'SCDB_Speed_90.asc': asc(at(0, 900), 21) }, [], 'tcap');
    const c3 = await runAsc({ 'SCDB_Speed_50.asc': big.split('\n').slice(0, 2).join('\n'), 'SCDB_Speed_60.asc': big.split('\n').slice(2, 4).join('\n'), 'SCDB_Speed_70.asc': big.split('\n').slice(4, 6).join('\n'),
        'SCDB_Speed_80.asc': Array.from({ length: 2 }, (x, i) => asc(at(2000, i * 100), 200 + i)).join('\n') }, [], 'tcap');
    const more = big.split('\n').concat(Array.from({ length: 5 }, (x, i) => asc(at(3000, i * 100), 300 + i)));
    const c4 = await runAsc({ 'SCDB_Speed_50.asc': more.slice(0, 4).join('\n'), 'SCDB_Speed_60.asc': more.slice(4, 8).join('\n'), 'SCDB_Speed_70.asc': more.slice(8, 11).join('\n'), 'SCDB_Speed_80.asc': more.slice(11).join('\n') }, [], 'tcap');
    const c1b = await runAsc({ 'SCDB_Speed_60.asc': big }, [], 'tcap');
    delete FD.FORMATS.tcap;
    ok(c1b.err === 'too_big' && !c1b.ccs.length, '15 P7 ... every file of the set over the per-file cap: too_big, nothing taken (never an empty set)', c1b.err);
    ok(!c1.err && c1.stats.too_big.join() === 'SCDB_Speed_60.asc' && c1.all.length === 1 && c2.err === 'too_big' && !c2.ccs.length && !c3.err && c3.all.length === 8 &&
        c4.err === 'too_big' && !c4.ccs.length,
        '15 P7 caps: a file over the per-file cap skipped (too_big), the others used; more files than the cap, or more lines than the row cap: the run stops, nothing taken',
        [c1.err, c1.stats.too_big, c1.all.length, c2.err, c3.err, c3.all.length, c4.err, c4.list.bytes].join(' | '));
    // P10 the budget of all file sources (rows kept after the country rule; review P-car-1): over it, in all or in one
    // country, with what the other file sources in use hold, the run stops before a record is built
    const five = Array.from({ length: 5 }, (x, i) => asc(at(4000, i * 100), 400 + i)).join('\n');
    const bud = (b, o) => runAsc({ 'SCDB_Speed_50.asc': five }, [], 'scdb', { budget: b, others: o });
    const b1 = await bud({ keptMax: 4, ccMax: 10 }), b2 = await bud({ keptMax: 10, ccMax: 4 }), b3 = await bud({ keptMax: 10, ccMax: 10 }, { n: 6, byCc: {} });
    const b4 = await bud({ keptMax: 10, ccMax: 10 }, { n: 6, byCc: { RS: 6 } }), b5 = await bud({ keptMax: 10, ccMax: 10 }, { n: 5, byCc: { RS: 5 } });
    const oth = FD.othersOf('x', { 'scdb:RS': { source: 'scdb', cc: 'RS', count: 7 }, 'scdb:HU': { source: 'scdb', cc: 'HU', count: 2 }, 'osm:RS': { source: 'osm', cc: 'RS', count: 90 } }, (id) => id === 'scdb');
    const othOff = FD.othersOf('x', { 'scdb:RS': { source: 'scdb', cc: 'RS', count: 7 } }, () => false), othSelf = FD.othersOf('scdb', { 'scdb:RS': { source: 'scdb', cc: 'RS', count: 7 } }, () => true);
    ok(b1.err === 'too_big' && b1.stats.over.rows === 5 && b1.stats.over.max === 4 && !b1.ccs.length && b2.err === 'too_big' && b2.stats.over.cc === 'RS' && b2.stats.over.cc_rows === 5 &&
        b3.err === 'too_big' && b3.stats.over.rows === 11 && b4.err === 'too_big' && b4.stats.over.cc === 'RS' && !b5.err && b5.all.length === 5 &&
        oth.n === 9 && oth.byCc.RS === 7 && oth.byCc.HU === 2 && othOff.n === 0 && othSelf.n === 0 && FD.BUDGET.keptMax === 150000 && FD.BUDGET.ccMax === 60000,
        '15 P10 the budget of the file sources: 5 rows over 4 in all, or over 4 in one country; 5 + 6 of another file source in use over 10 (in all, and in Serbia): too_big, nothing built (stats.over); 5 + 5 at 10: taken; the builder\'s budget 150 000 / 60 000 a country',
        JSON.stringify([b1.err, b2.stats && b2.stats.over, b3.err, b4.err, b5.err, oth, FD.BUDGET]));
    const na = await runAsc({ 'SCDB_Speed_50.asc': 'junk\njunk\n' + asc(at(0, 0), 1), 'SCDB_Speed_60.asc': 'x' });
    const gone = await runAsc({ 'SCDB_Speed_50.asc': asc(at(0, 0), 1), 'SCDB_Speed_60.asc': asc(at(0, 300), 2) }, [], 'scdb', null, (dir) => fs.unlinkSync(path.join(dir, 'SCDB_Speed_60.asc')));
    ok(na.err === 'not_asc' && !na.ccs.length && gone.err === 'unreadable' && !gone.ccs.length,
        '15 P11 no file of the set like the format: not_asc, nothing taken; a file of the listing that cannot be read: unreadable, nothing taken (never the set without it)', JSON.stringify([na.err, gone.err]));
    // ---- K: kinds
    const k1 = await runAsc({ 'SCDB_Speed_50.asc': asc(at(0, 0), 1), 'SCDB_Speed_variable.asc': asc(at(0, 1000), 2), 'SCDB_Redlight.asc': asc(at(0, 2000), 3), 'SCDB_Redlight_60.asc': asc(at(0, 3000), 4) });
    const kk = (id) => k1.get('scdb:' + id) || {};
    ok(kk(1).type === 'fixed' && kk(1).maxspeed === 50 && kk(2).type === 'fixed' && kk(2).maxspeed === 0 && kk(2).maxspeed_raw === 'variable' && kk(3).type === 'red_light' && kk(3).maxspeed === 0 &&
        kk(4).type === 'red_light' && kk(4).maxspeed === 60 && kk(1).country === 'RS' && kk(1).conf === 0.7 && kk(1).source === 'scdb',
        '15 K1 Speed_50 -> fixed 50; Speed_variable -> fixed 0 + maxspeed_raw; Redlight -> red_light 0; Redlight_60 -> red_light 60', JSON.stringify(k1.all.map((x) => [x.id, x.type, x.maxspeed, x.maxspeed_raw])));
    const tun = at(0, 5700);
    const k2 = await runAsc({ 'SCDB_Speed_50.asc': asc(at(0, 5000), 10), 'SCDB_Tunnel.asc': asc(tun, 10) + '\n' + asc(at(5000, 5000), 11) });
    const t10 = k2.get('scdb:10');
    ok(k2.all.length === 1 && t10 && t10.lat === at(0, 5000)[0] && t10.lon === at(0, 5000)[1] && t10.ref === '10 T' && k2.stats.tunnel === 1,
        '15 K2 a Tunnel row 700 m from the Speed row of its id: no row of its own, the camera at the Speed row\'s place, its ref marked " T"', JSON.stringify(k2.all.map((x) => [x.id, x.ref])));
    ok(k2.stats.tunnel_alone === 1 && !k2.get('scdb:11'), '15 K3 a Tunnel row whose id no camera has: dropped, counted (tunnel_alone)', JSON.stringify(k2.stats));
    const k4 = await runAsc({ 'SCDB_Speed_50.asc': asc(at(0, 0), 12), 'SCDB_Redlight.asc': asc(at(0, 0), 12) });
    ok(k4.all.length === 1 && k4.stats.dup === 1 && k4.all[0].type === 'red_light', '15 K4 one id in two lists (Speed_50, Redlight): one row, the first by file name (Redlight), dup 1', JSON.stringify(k4.all.map((x) => x.type)) + ' ' + k4.stats.dup);
    // ---- S: sections
    const A = at(0, 0), M1 = at(300, 1000), M2 = at(300, 2000), E = at(0, 3000);
    const s1 = await runAsc({ 'SCDB_Section_80.asc': asc(A, 5), 'SCDB_Section_End.asc': asc(E, secId(5, 1)), 'SCDB_Section_MID.asc': asc(M2, secId(5, 2)) + '\n' + asc(M1, secId(5, 1)) });
    const sec = s1.get('scdb:5-1');
    const along = G.lineLen([A, M1, M2, E]);
    ok(sec && sec.type === 'average_section' && sec.maxspeed === 80 && sec.bearing === G.norm(G.bearing(A[0], A[1], E[0], E[1])) && Math.abs(sec.section.len_m - along) <= 1 && sec.section.line.length === 4 &&
        sec.section.line[1][1] === M1[1] && s1.all.length === 1,
        '15 S1 a start, its end and 2 MIDs: one section, the start\'s limit, bearing start -> end, the length along the MIDs (+-1 m), the line of 4 points in order', sec && JSON.stringify([sec.section.len_m, Math.round(along), sec.section.line.length]));
    const B0 = at(10000, 0), Ee = at(10000, 3000), En = at(13000, 0);
    const s2 = await runAsc({ 'SCDB_Section_60.asc': asc(B0, 6), 'SCDB_Section_End.asc': asc(Ee, secId(6, 1)) + '\n' + asc(En, secId(6, 2)), 'SCDB_Section_MID.asc': asc(at(10010, 1500), secId(6, 1)) + '\n' + asc(at(11500, 10), secId(6, 2)) });
    const s21 = s2.get('scdb:6-1'), s22 = s2.get('scdb:6-2');
    ok(s21 && s22 && s21.section.line.length === 3 && s22.section.line.length === 3 && s21.section.line[1][1] === at(10010, 1500)[1] && s22.section.line[1][0] === at(11500, 10)[0],
        '15 S2 one start with two ends: scdb:6-1 and scdb:6-2, each MID on the pair it lies along', JSON.stringify(s2.all.map((x) => x.id)));
    const s3 = await runAsc({ 'SCDB_Section_End.asc': asc(at(0, 0), secId(99, 1)), 'SCDB_Section_MID.asc': asc(at(0, 100), secId(99, 1)) });
    ok(s3.stats.orphan === 2 && !s3.all.length, '15 S3 an End and a MID without their start: orphans, no row', JSON.stringify(s3.stats));
    const s4 = await runAsc({ 'SCDB_Section_80.asc': asc(at(-5000, 0), 7), 'SCDB_Section_End.asc': asc(at(-5000, 150), secId(7, 1)) });
    const p7 = s4.get('scdb:7');
    ok(p7 && p7.type === 'fixed' && p7.maxspeed === 80 && p7.lat === at(-5000, 0)[0] && s4.stats.suspect.short === 1 && s4.all.length === 1,
        '15 S4 a 150 m section: the camera at its start as a fixed point with the limit (short), never dropped', JSON.stringify(s4.all.map((x) => [x.id, x.type])));
    const s5 = await runAsc({ 'SCDB_Section_110.asc': asc(at(-2000, 0), 8) + '\n' + asc(at(2000, 0), 9),
        'SCDB_Section_End.asc': asc(at(-2000, 60000), secId(8, 1)) + '\n' + asc(at(2000, 49000), secId(9, 1)) });
    ok(s5.get('scdb:8') && s5.get('scdb:8').type === 'fixed' && s5.stats.suspect.long === 1 && s5.get('scdb:9-1') && s5.get('scdb:9-1').type === 'average_section',
        '15 S5 a 60 km section: a point (long); 49 km: a section', JSON.stringify(s5.all.map((x) => x.id)));
    const sb = at(-10000, 0);
    const s6 = await runAsc({ 'SCDB_Section_70.asc': asc(sb, 30) + '\n' + asc(at(-8000, 0), 31) + '\n' + asc(at(-6000, 0), 32),
        'SCDB_Section_End.asc': asc(at(-10000, 2000), secId(30, 1)) + '\n' + asc(at(-8000, 5000), secId(31, 1)) + '\n' + asc(at(-6000, 3000), secId(32, 1)),
        'SCDB_Section_MID.asc': asc(at(-10000, 1000), secId(30, 1)) + '\n' + asc(at(-10000 + 2500, 1500), secId(30, 2)) + '\n' + asc(G.dest(at(-8000, 0)[0], at(-8000, 0)[1], 150, 400).map(G.r6), secId(31, 1)) + '\n' + asc(at(-8000 - 200, 1500), secId(31, 2)) +
        '\n' + asc(at(-6000 + 900, 1500), secId(32, 1)) });
    const p30 = s6.get('scdb:30'), p31 = s6.get('scdb:31'), q32 = s6.get('scdb:32-1');
    ok(p30 && p30.type === 'fixed' && p31 && p31.type === 'fixed' && p31.bearing === 150 && s6.stats.suspect.bent === 2 && q32 && q32.type === 'average_section',
        '15 S6 bent: a detour 3 times the straight distance (its start straight on), or its first 300 m 60 degrees off: points (the latter facing its first 300 m); 1.2 times: a section',
        JSON.stringify(s6.all.map((x) => [x.id, x.type, x.bearing])) + ' ' + JSON.stringify(s6.stats.suspect));
    const sub = [46.10, 19.70];
    const s7 = await runAsc({ 'SCDB_Section_90.asc': asc(sub, 40) + '\n' + asc(at(-12000, 0), 41), 'SCDB_Section_End.asc': asc([46.30, 19.70], secId(40, 1)) + '\n' + asc(at(-12000, 20000), secId(41, 1)) },
        [[46.1004, 19.7001, 'RS'], [46.31, 19.71, 'HU']]);
    ok(s7.get('scdb:40') && s7.get('scdb:40').type === 'fixed' && s7.get('scdb:40').country === 'RS' && s7.stats.suspect.border === 1 && s7.get('scdb:41-1'),
        '15 S7 a section from Serbia whose end is in Hungary: a point at its start (border); one inside Serbia stays', JSON.stringify(s7.all.map((x) => [x.id, x.country])));
    const s8 = await runAsc({ 'SCDB_Section_variable.asc': asc(at(-14000, 0), 42), 'SCDB_Section_End.asc': asc(at(-14000, 3000), secId(42, 1)) });
    const v42 = s8.get('scdb:42-1');
    ok(v42 && v42.type === 'average_section' && v42.maxspeed === 0 && v42.maxspeed_raw === 'variable', '15 S8 Section_variable: a section with limit 0 and maxspeed_raw, no limit invented', JSON.stringify(v42));
    // S9: a paid section along a toll corridor (Serbia's tickets): folded into the corridor's section; the other way not
    const ta = at(-20000, 0), tb = at(-20000, 30000);
    const corr = (way, a, b) => Object.assign(rec({ id: 'rst:Z9-0-' + way, source: 'rs_toll', ref: 'Z9-0-' + way, lat: a[0], lon: a[1], type: 'average_section', maxspeed: 130, bearing: G.norm(G.bearing(a[0], a[1], b[0], b[1])), road: 'fast', conf: 0.4 }),
        { section: { end_lat: b[0], end_lon: b[1], len_m: Math.round(G.dist(a[0], a[1], b[0], b[1])), line: [a, b], unofficial: true, corridor: 'Z9:' + way, ord: 0 } });
    const paidSec = (id, a, b) => Object.assign(scdbRec({ id, ref: id, lat: a[0], lon: a[1], type: 'average_section', maxspeed: 130, bearing: G.norm(G.bearing(a[0], a[1], b[0], b[1])) }),
        { section: { end_lat: b[0], end_lon: b[1], len_m: Math.round(G.dist(a[0], a[1], b[0], b[1])), line: [a, b], unofficial: false, corridor: null, ord: null } });
    const sf = paidSec('scdb:50-1', at(-19400, 3000), at(-19300, 20000));
    const sbk = paidSec('scdb:51-1', at(-18500, 20000), at(-18500, 3000));
    const far = paidSec('scdb:52-1', at(-16500, 3000), at(-16500, 20000));
    const tm = M.merge([corr('f', ta, tb), corr('b', tb, ta), sf, sbk, far], { today: TODAY, seen: {}, twins: true });
    const cf = tm.records.find((x) => x.id === 'rst:Z9-0-f');
    const cb = tm.records.find((x) => x.id === 'rst:Z9-0-b');
    ok(tm.toll === 2 && !tm.records.some((x) => /^scdb:5[01]-1$/.test(x.id)) && cf.src.some((s) => s.id === 'scdb:50-1' && s.folded && s.toll) && cb.src.some((s) => s.id === 'scdb:51-1' && s.folded && s.toll) &&
        tm.records.some((x) => x.id === 'scdb:52-1') && !cb.src.some((s) => s.id === 'scdb:50-1'),
        '15 S9 paid sections within 2 km of a toll corridor: each folded into the ticket\'s section of its own way (in its src, toll); 3.5 km off: stays', JSON.stringify(tm.records.map((x) => x.id)) + ' toll ' + tm.toll);
    const sOpp = paidSec('scdb:53-1', at(-19400, 20000), at(-19400, 3000));
    const tm2 = M.merge([corr('f', ta, tb), sOpp], { today: TODAY, seen: {}, twins: true });
    ok(tm2.toll === 0 && tm2.records.some((x) => x.id === 'scdb:53-1'), '15 S9 ... against the corridor\'s way (only its other way there): not folded', JSON.stringify(tm2.records.map((x) => x.id)));
    // S10 the same with an OSM camera 10 m from the paid section's start, facing its way (review 18.12.2026): the section
    // still folds into the ticket, and the camera stays a camera of its own (never in the ticket's src: a hide on it
    // would hide the ticket)
    const cam10 = rec(Object.assign({ id: 'osm:n901', ref: 'n901', bearing: sf.bearing, maxspeed: 130, road: null }, mv(sf, sf.bearing, 10)));
    const tm3 = M.merge([corr('f', ta, tb), sf, cam10], { today: TODAY, seen: {}, twins: true });
    const tm3h = M.merge([corr('f', ta, tb), sf, cam10], { today: TODAY, seen: {}, twins: true, hides: [{ target: 'osm:n901', mark: 'mark-00000009', at: NOW0 }] });
    const cf3 = tm3.records.find((x) => x.id === 'rst:Z9-0-f'), cf3h = tm3h.records.find((x) => x.id === 'rst:Z9-0-f');
    ok(tm3.toll === 1 && cf3 && cf3.src.some((x) => x.id === 'scdb:50-1' && x.toll) && !cf3.src.some((x) => x.id === 'osm:n901') && tm3.records.some((x) => x.id === 'osm:n901' && x.src.length === 1) &&
        cf3h && !cf3h.hidden && tm3h.records.find((x) => x.id === 'osm:n901').hidden,
        '15 S10 a paid section on a toll corridor with an OSM camera 10 m from its start: folded into the ticket (toll 1); the camera stays its own row; a hide on it hides it, never the ticket',
        JSON.stringify(tm3.records.map((x) => [x.id, x.src.map((y) => y.id + (y.folded ? '*' : ''))])) + ' toll ' + tm3.toll);
    // S11 a paid section never takes another source's camera at its end (it would leave the pack, and a hide on it
    // would hide the section); at its start it does (the car meets that camera first); a paid point at its end it does
    const e0 = at(-40000, 0), e1 = at(-40000, 5000);
    const ps11 = paidSec('scdb:60-1', e0, e1);
    const endCam = rec(Object.assign({ id: 'osm:n907', ref: 'n907', bearing: ps11.bearing, maxspeed: 100, road: null }, mv({ lat: e1[0], lon: e1[1] }, ps11.bearing + 180, 20)));
    const startCam = rec(Object.assign({ id: 'osm:n908', ref: 'n908', bearing: ps11.bearing, maxspeed: 100, road: null }, mv({ lat: e0[0], lon: e0[1] }, ps11.bearing + 180, 8)));
    const endPaid = scdbRec(Object.assign({ id: 'scdb:61', ref: '61', maxspeed: 100 }, mv({ lat: e1[0], lon: e1[1] }, ps11.bearing + 180, 10)));
    const m11e = M.merge([ps11, endCam, startCam], { today: TODAY, seen: {}, twins: true });
    const m11p = M.merge([ps11, endPaid], { today: TODAY, seen: {}, twins: true });
    const m11h = M.merge([ps11, endCam], { today: TODAY, seen: {}, twins: true, hides: [{ target: 'osm:n907', mark: 'mark-00000007', at: NOW0 }] });
    const s60 = m11e.records.find((x) => x.id === 'scdb:60-1'), s60h = m11h.records.find((x) => x.id === 'scdb:60-1');
    const osmSec = Object.assign({}, ps11, { id: 'osm:r1', source: 'osm', ref: 'r1', conf: 0.6 });
    const m11o = M.merge([osmSec, endCam], { today: TODAY, seen: {}, twins: true });
    ok(s60 && m11e.records.some((x) => x.id === 'osm:n907' && x.src.length === 1) && s60.src.some((x) => x.id === 'osm:n908' && x.folded) && m11p.records.length === 1 && m11p.folded === 1 &&
        !s60.src.some((x) => x.id === 'osm:n907') && s60h && !s60h.hidden && m11h.records.find((x) => x.id === 'osm:n907').hidden && m11o.records.length === 1 && m11o.folded === 1,
        '15 S11 an OSM camera 20 m before a paid section\'s end: its own row (a hide on it hides it, not the section); one 8 m before its start and an SCDB point at its end: folded into it; an OSM section still takes the camera at its end',
        JSON.stringify(m11e.records.map((x) => [x.id, x.src.map((y) => y.id + (y.folded ? '*' : ''))])));
    // S12 ... in the car (merge -> pack -> the car's matcher at 120 km/h, a 5 km paid section with an OSM camera 8 m before
    // its start and one 20 m before its end): from the start it takes the section and is warned of the end camera;
    // joining the road 3 km in, it is still warned of that camera
    {
        const a0 = at(-60000, 0);
        const along = (m) => { const q = G.dest(a0[0], a0[1], 90, m); return [G.r6(q[0]), G.r6(q[1])]; };
        const sec12 = Object.assign(paidSec('scdb:70-1', along(1000), along(6000)), { maxspeed: 120 });
        const c8 = rec(Object.assign({ id: 'osm:n808', ref: 'n808', bearing: 90, maxspeed: 120, road: null }, { lat: along(992)[0], lon: along(992)[1] }));
        const c9 = rec(Object.assign({ id: 'osm:n809', ref: 'n809', bearing: 90, maxspeed: 120, road: null }, { lat: along(5980)[0], lon: along(5980)[1] }));
        const m12 = M.merge([sec12, c8, c9], { today: TODAY, seen: {}, twins: true }).records;
        const obj = P.encode(PUB.rows(m12, { mode: 'warn', mobile: true }, NOW0), { set: 'europe', serial: 1, built: '2026-12-16T00:00:00.000Z', attr: 'syn', lic: [['osm', 'ODbL-1.0', 'syn']], cc: { RS: ['warn', 0] } });
        const st12 = STORE.fromObject(JSON.parse(JSON.stringify(obj))).store;
        const drive = (x0) => {
            const mt = new MATCH({ store: st12, mode: () => 'warn', mobileOk: () => true, lht: () => false });
            let t = 1000, x = x0, nextFix = t, nextTick = t;
            const kmh = 120;
            while (x < 7000) {
                mt.speed(kmh, t);
                if (t >= nextFix) { nextFix += 1000 / 3; const ll = G.dest(a0[0], a0[1], 90, x); mt.fix({ t, lat: ll[0], lon: ll[1], hdg: 90, hdgSrc: 'nav' }); }
                if (t >= nextTick) { nextTick += 200; if (mt.busy(t)) mt.tick(t); }
                x += kmh / 3.6 * 0.1;
                t += 100;
            }
            return mt.events.map((e) => e.e);
        };
        const dS = st12 ? drive(0) : [], dJ = st12 ? drive(3000) : [];
        ok(st12 && dS.indexOf('sec-in') >= 0 && dS.indexOf('passed') > dS.indexOf('sec-in') && dS.indexOf('sec-done') >= 0 && dJ.indexOf('passed') >= 0,
            '15 S12 the car: from the section\'s start it takes the section and passes the end camera\'s warning; joining the road 3 km in, the end camera is still warned of', dS.join(' ') + ' | ' + dJ.join(' '));
    }
    checkFilesFan();
    // ---- C: the country of a point (country.js: a label within 100 m, else the borders of borders.json, else a coast
    // within 2 km; invented points and labels, the places near borders chosen so that Natural Earth's line is far)
    const ov = [46.10, 19.80];          // in the bboxes of Serbia and Hungary, inside Serbia
    const lHu = [[ov[0] + 0.0005, ov[1], 'HU']];
    const c1a = CO.assign(labelsOf(lHu.concat([[ov[0] - 0.003, ov[1], 'RS']])), ov[0], ov[1]);
    ok(S.candidates(ov[0], ov[1]).join() === 'RS,HU' && S.guessCountry(ov[0], ov[1]) === 'RS' && c1a.cc === 'HU' && c1a.how === 'exact' && CO.inside('RS', ov[0], ov[1]),
        '15 C1 in the Serbia + Hungary overlap, inside Serbia\'s border, a Hungarian label 56 m away: HU (exact: the same camera), not the border (RS)', JSON.stringify(c1a));
    // C2 a country with few OpenStreetMap cameras beside one with many (rule 1 gave the point to the many): 8.8 km inside
    // Slovakia (Czechia's bbox holds it too), 40 Czech labels 3-5 km inside Czechia, 12-14.4 km away, no Slovak one
    const pSK = [48.80, 17.80];
    const czL = Array.from({ length: 40 }, (x, i) => { const q = G.dest(pSK[0], pSK[1], 305 + (i % 8) * 5, 12000 + Math.floor(i / 8) * 600); return [q[0], q[1], 'CZ']; });
    const nearSK = G.dest(pSK[0], pSK[1], 330, 8800);        // 111 m inside Slovakia's line
    const lab = (d, cc) => { const q = G.dest(nearSK[0], nearSK[1], cc === 'SK' ? 330 : 150, d); return [q[0], q[1], cc || 'CZ']; };
    const c2a = CO.assign(labelsOf(czL), pSK[0], pSK[1]), c2b = CO.assign(labelsOf(czL.concat([lab(60)])), nearSK[0], nearSK[1]), c2c = CO.assign(labelsOf(czL.concat([lab(600)])), nearSK[0], nearSK[1]);
    ok(S.candidates(pSK[0], pSK[1]).join() === 'CZ,SK' && czL.every((l) => CO.inside('CZ', l[0], l[1]) && !CO.inside('SK', l[0], l[1])) && c2a.cc === 'SK' && c2a.how === 'border' &&
        c2b.cc === 'CZ' && c2b.how === 'exact' && c2c.cc === 'SK' && c2c.how === 'border',
        '15 C2 8.8 km inside Slovakia, 40 Czech labels 12-14 km away and no Slovak one: SK (border), never the neighbour\'s labels; 111 m inside its line, a Czech label 60 m away: CZ (exact), 600 m: SK', JSON.stringify([c2a, c2b, c2c]));
    // C2b Natural Earth's line some hundred metres off: within 1.5 km of it, labels within 500 m of the neighbour only
    // (OpenStreetMap's area is exact): the neighbour; a Slovak label within 500 m too, or the point 8.8 km in: Slovakia
    const c2d = CO.assign(labelsOf(czL.concat([lab(150)])), nearSK[0], nearSK[1]), c2e = CO.assign(labelsOf(czL.concat([lab(150), lab(400, 'SK')])), nearSK[0], nearSK[1]);
    const c2f = CO.assign(labelsOf([lab(150)].map((l) => [l[0] - nearSK[0] + pSK[0], l[1] - nearSK[1] + pSK[1], 'CZ'])), pSK[0], pSK[1]);
    ok(c2d.cc === 'CZ' && c2d.how === 'labels' && c2e.cc === 'SK' && c2e.how === 'border' && c2f.cc === 'SK' && c2f.how === 'border' && CO.LINE_M === 1500 && CO.NEAR_M === 500,
        '15 C2b 111 m inside Slovakia\'s line, a Czech label 150 m away and no Slovak one within 500 m: CZ (labels); with a Slovak label 400 m away: SK; 8.8 km in (beyond 1.5 km of the line), a Czech label 150 m away: SK', JSON.stringify([c2d, c2e, c2f]));
    const c3a = CO.assign(labelsOf([]), SC.lat, SC.lon);
    ok(c3a.cc === 'RS' && c3a.how === 'border', '15 C3 one bbox, no label: its border (RS)', JSON.stringify(c3a));
    // C4 enclaves: San Marino and the Vatican are holes in Italy's border; Monaco beside France
    const itL = Array.from({ length: 50 }, (x, i) => { const q = G.dest(43.936, 12.447, i * 7.2, 3500 + (i % 5) * 300); return [q[0], q[1], 'IT']; });
    const c4e = [[43.936, 12.447], [41.9033, 12.4533], [43.738, 7.424], [41.89, 12.49]].map((q) => CO.assign(labelsOf(itL), q[0], q[1]));
    ok(c4e.map((x) => x.cc + ' ' + x.how).join() === 'SM border,VA border,MC border,IT border' && !CO.inside('IT', 43.936, 12.447) && !CO.inside('IT', 41.9033, 12.4533) && !CO.inside('FR', 43.738, 7.424),
        '15 C4 enclaves: a point in San Marino with 50 Italian labels 3.5-4.7 km around it: SM; in the Vatican: VA (holes of Italy\'s border); in Monaco: MC; in Rome: IT', JSON.stringify(c4e));
    // C5 the sea: 1.3 km off Croatia's coast line (a harbour, a bridge; Natural Earth's coast is coarse): HR (coast);
    // 5.5 km out, Croatia's the nearest land: HR (sea); out in the Adriatic, 58 km from any land: dropped
    const c5a = CO.assign(labelsOf([]), 43.4753, 16.3810), c5b = CO.assign(labelsOf([]), 43.0, 16.0), c5c = CO.assign(labelsOf([]), 43.3, 14.8);
    ok(c5a.cc === 'HR' && c5a.how === 'coast' && Math.abs(CO.edgeDist('HR', 43.4753, 16.3810, 3000) - 1294) < 30 && c5b.cc === 'HR' && c5b.how === 'sea' && CO.edgeDist('HR', 43.0, 16.0, CO.COAST_M) === Infinity &&
        c5c.cc === null && c5c.how === 'outside' && CO.COAST_M === 2000 && CO.SEA_M === 10000,
        '15 C5 1.3 km off Croatia\'s coast line, in no border: HR (coast, within 2 km); 5.5 km out: HR (sea, the nearest land within 10 km); mid-Adriatic: dropped (outside)', JSON.stringify([c5a, c5b, c5c]));
    // C6 land outside the 56 in a rough bbox (western Anatolia in Greece's): dropped however many labels the country has
    // (rule 1 kept it with 199 Greek labels or fewer: far needed 200)
    const grL = (n) => Array.from({ length: n }, (x, i) => { const q = G.dest(38.42, 27.14, 270, 80000 + i * 50); return [q[0], q[1], 'GR']; });
    const c6 = [CO.assign(labelsOf(grL(200)), 38.42, 27.14), CO.assign(labelsOf(grL(5)), 38.42, 27.14)];
    ok(S.candidates(38.42, 27.14).join() === 'GR' && c6.every((x) => x.cc === null && x.how === 'outside'), '15 C6 western Anatolia in Greece\'s bbox, 200 or 5 Greek labels 80 km away: dropped (outside: in no border, none within 2 km)', JSON.stringify(c6));
    const c7a = CO.assign(labelsOf([]), 0.5, -30);
    ok(c7a.cc === null && c7a.how === 'outside' && !CO.inUnion(0.5, -30) && CO.inUnion(SC.lat, SC.lon), '15 C7 the open Atlantic (0.5, -30): outside every bbox, dropped', JSON.stringify(c7a));
    // C9 the European parts: Kazakhstan's bbox and Russia's boxes clip their borders; Crimea with Ukraine (OpenStreetMap's
    // area of Ukraine holds it), Kaliningrad in Russia's own box
    const kzL = Array.from({ length: 20 }, (x, i) => { const q = G.dest(46.35, 48.04, i * 18, 5000 + (i % 4) * 1500); return [q[0], q[1], 'KZ']; });
    const c9 = [[51.23, 51.37], [50.28, 57.2], [46.35, 48.04], [44.95, 34.10], [54.71, 20.51]].map((q) => CO.assign(labelsOf(kzL), q[0], q[1]));
    ok(c9.map((x) => x.cc + ' ' + x.how).join() === 'KZ border,null outside,RU border,UA border,RU border' && S.candidates(50.28, 57.2).join() === 'RU' && S.candidates(46.35, 48.04).join() === 'RU,KZ',
        '15 C9 Kazakhstan inside its bbox: KZ; Kazakhstan east of it (in Russia\'s box only): dropped, never Russia; Russia inside Kazakhstan\'s bbox with 20 Kazakh labels 5-10 km away: RU; Crimea: UA; Kaliningrad: RU', JSON.stringify(c9));
    // C12 the microstates Natural Earth draws a kilometre or more off, redrawn (tools/cams_borders.js FIX): Gibraltar's
    // airport (Natural Earth's line crosses the runway), Monaco's Rock and Fontvieille (in Natural Earth's sea), Cap-d'Ail
    // and La Turbie (in its Monaco), Pas de la Casa (in its France); no labels
    const c12 = [[36.1510, -5.3470, 'GI'], [36.1580, -5.3480, 'ES'], [43.7310, 7.4230, 'MC'], [43.7270, 7.4160, 'MC'], [43.7397, 7.4277, 'MC'], [43.7230, 7.4050, 'FR'], [43.7449, 7.4003, 'FR'],
        [43.7430, 7.4230, 'FR'], [42.5420, 1.7330, 'AD'], [42.5890, 1.7990, 'FR']].map((q) => [q[2], CO.assign(labelsOf([]), q[0], q[1])]);
    ok(c12.every((x) => x[1].cc === x[0] && x[1].how === 'border') && CB.FIX.map((f) => f.cc).join() === 'GI,MC,AD',
        '15 C12 Gibraltar\'s airport: GI, La Línea: ES; Monaco\'s Rock, Fontvieille, the casino: MC; Cap-d\'Ail, La Turbie, Beausoleil: FR; Pas de la Casa: AD, L\'Hospitalet: FR (borders, no label)', JSON.stringify(c12));
    // C13 the sea and the other land: island towns, a bridge Natural Earth's coast leaves out (Ålesund 3.2 km off it,
    // Capri 9.7 km, the Øresund bridge): their country (sea, the nearest land within 10 km); between Samos and Turkey,
    // 1.2 km off Samos but 0.8 km off Turkey: dropped (other land nearer); Turkey 270 m from Georgia's line: GE (Natural
    // Earth's line some hundred metres off), 850 m: dropped (the other land, beyond 500 m); Germany's land past its bbox
    // (west of 5.87 E, the Selfkant) is the other land too: 310 m from the Dutch line, 70 m from where Germany's bbox
    // cuts it: NL (coast)
    const c13 = [[62.4722, 6.1495, 'NO sea'], [40.5532, 14.2222, 'IT sea'], [55.5750, 12.8350, 'SE sea'], [37.6957, 27.0623, 'null outside'], [41.5043, 41.5438, 'GE coast'], [41.4990, 41.5426, 'null outside'],
        [51.008, 5.869, 'NL coast']].map((q) => { const a = CO.assign(labelsOf([]), q[0], q[1]); return [q[2], a.cc + ' ' + a.how, CO.inside(CO.LAND, q[0], q[1])]; });
    ok(c13.every((x) => x[0] === x[1]) && c13.map((x) => x[2]).join() === 'false,false,false,false,true,true,true' && CO.LAND_M === 500 && S.candidates(51.008, 5.869).indexOf('DE') < 0,
        '15 C13 Ålesund, Capri, the Øresund bridge: NO, IT, SE (sea); the strait between Samos and Turkey, nearer Turkey: dropped; Turkish land 270 m from Georgia\'s line: GE (coast), 850 m: dropped; ' +
        'Germany past its bbox: the other land, 310 m from the Dutch line: NL', JSON.stringify(c13));
    // C10 the borders file: all 56, each part inside its bbox or box, the generator's own text, its size; indexed heap
    {
        const text = fs.readFileSync(path.join(ROOT, 'server', 'cams', 'borders.json'), 'utf8');
        const bj = JSON.parse(text);
        let outside = 0, pts = 0, lpts = 0;
        const inBox = (boxes, x, y) => boxes.some((b) => y >= Math.round(b[0] * 1e4) && y <= Math.round(b[2] * 1e4) && x >= Math.round(b[1] * 1e4) && x <= Math.round(b[3] * 1e4));
        const each = (parts, fn) => (parts || []).forEach((part) => part.forEach((r) => { let x = 0, y = 0; for (let k = 0; k < r.length; k += 2) { x += r[k]; y += r[k + 1]; fn(x, y); } }));
        const all = [];
        S.COUNTRIES.forEach((c) => {
            const boxes = Array.isArray(c.boxes) ? c.boxes : [c.bbox];
            boxes.forEach((b) => all.push(b));
            each(bj.countries[c.cc], (x, y) => { pts++; if (!inBox(boxes, x, y)) outside++; });
        });
        each(bj.land, (x, y) => { lpts++; if (!inBox(all, x, y)) outside++; });
        const t0 = Date.now();
        const heap = CO.bordersBytes();
        ok(S.COUNTRIES.every((c) => Array.isArray(bj.countries[c.cc]) && bj.countries[c.cc].length) && Object.keys(bj.countries).length === 56 && outside === 0 && bj.scale === 10000 &&
            /^Natural Earth admin-0 countries 1:10m, version 5\.1\.1 \(public domain/.test(bj.source) && CB.text(bj) === text && text.length < 800000 && pts > 80000 && lpts > 5000 && heap < 3 * 1048576 && Date.now() - t0 < 2000,
            '15 C10 borders.json: the 56 and the other land, every point inside its bbox or box, Natural Earth 1:10m (public domain) named, written as tools/cams_borders.js writes it; ' + text.length + ' bytes, ' + pts +
            ' points of the 56, ' + lpts + ' of the other land, ' + (heap / 1048576).toFixed(1) + ' MB once indexed', outside + ' ' + bj.source);
        // the generator's clip: a U-shaped ring cut by a box keeps the even-odd inside of the ring within the box
        const U = [[0, 0], [10, 0], [10, 10], [7, 10], [7, 3], [3, 3], [3, 10], [0, 10]];
        const cl = CB.clip(U, [1, -1, 6, 11]);
        const pip = (ring, x, y) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { if ((ring[i][1] > y) !== (ring[j][1] > y) && x < (ring[j][0] - ring[i][0]) * (y - ring[i][1]) / (ring[j][1] - ring[i][1]) + ring[i][0]) c = !c; } return c; };
        ok(pip(cl, 1.5, 4) && pip(cl, 8.5, 5) && pip(cl, 5, 2) && !pip(cl, 5, 4) && !pip(cl, 1.5, 0.5) && !pip(cl, 8.5, 7) && CB.toInts([[1, 1], [1.00001, 1], [2, 1], [2, 2], [1, 1]]).length === 3,
            '15 C11 tools/cams_borders.js: a U-shaped ring clipped to a box keeps both arms and the base inside the box, the gap between the arms out; points the rounding repeats once', JSON.stringify(cl));
        // the fixes on invented squares: set (the country is the polygon, its old outline outside goes to rest, the others
        // lose what lies in it), add (the land of from inside the polygon); a box minus another
        const sq = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
        const R = CB.applyFix({ AA: [sq(0, 0, 4, 4)], BB: [sq(4, 0, 10, 4)], CC: [sq(0, 4, 10, 8)] }, [{ cc: 'AA', set: [[1, 3], [1, 6], [5, 6], [5, 3]], rest: 'BB' }]);
        const inRings = (rings, x, y) => rings.reduce((n, r) => n ^ pip(r, x, y), false);
        const who = (x, y) => Object.keys(R).filter((k) => inRings(R[k], x, y)).join('');
        const A2 = CB.applyFix({ AA: [sq(0, 0, 4, 4)], BB: [sq(4, 0, 10, 4)] }, [{ cc: 'AA', add: [[1, 3.5], [3, 3.5], [3, 6], [1, 6]], from: 'BB' }]);
        const whoA = (x, y) => Object.keys(A2).filter((k) => inRings(A2[k], x, y)).join('');
        const conv = CB.clipConvex(sq(0, 0, 10, 10), [[2, 2], [8, 2], [5, 8]]);
        ok(who(2, 2) === 'BB' && who(4.5, 2) === 'AA' && who(4.5, 3.5) === 'AA' && who(4.5, 0.5) === 'BB' && who(4, 4.5) === 'AA' && who(2, 5) === 'CC' && who(2, 7) === 'CC' && who(8, 2) === 'BB' &&
            who(0.5, 0.5) === 'BB' && who(5.5, 5.5) === 'CC' && whoA(4.5, 2) === 'AA' && whoA(4.5, 0.5) === 'BB' && whoA(3.7, 2) === 'AA' && whoA(2, 2) === 'AA' && whoA(7, 2) === 'BB' &&
            conv.length === 3 && pip(conv, 5, 4) && !pip(conv, 1, 1) &&
            JSON.stringify(CB.minus([0, 0, 10, 10], [2, 3, 6, 12])) === '[[0,0,2,10],[6,0,10,10],[2,0,6,3]]' && JSON.stringify(CB.minus([0, 0, 1, 1], [5, 5, 6, 6])) === '[[0,0,1,1]]',
            '15 C11 ... the fixes: set takes the polygon whole (its land and water) from every country, its old outline outside goes to rest; add takes the land of from inside the polygon; a convex clip; a box minus another', JSON.stringify(R));
        // the lines that hold no border (cancel): a U clipped below its base gives two arms and a bridge along the box edge
        // between them; two squares of one country share a line; a fix doubles what it cuts away. Cancelled: the inside of
        // every point as before, no line with the country on both sides or on neither
        const U2 = CB.clip(U, [5, -1, 20, 20]);
        const cU = CB.cancel([U2]);
        const two = CB.cancel([sq(0, 0, 4, 4), sq(4, 0, 10, 4)]);
        const RA = CB.cancel(R.AA), RB = CB.cancel(R.BB);
        const grid = []; for (let x = -0.5; x <= 10.5; x += 0.25) for (let y = -0.5; y <= 10.5; y += 0.25) grid.push([x + 0.013, y + 0.007]);
        const sameIn = (a, b) => grid.every((q) => inRings(a, q[0], q[1]) === inRings(b, q[0], q[1]));
        const onLine = (rings, y, x0, x1) => rings.some((r) => r.some((q, k) => { const p = r[(k + 1) % r.length]; return q[1] === y && p[1] === y && Math.min(q[0], p[0]) < x1 && Math.max(q[0], p[0]) > x0; }));
        const edgesOf = (rings) => rings.reduce((a, r) => a + r.length, 0);
        const sp = CB.splitAt(sq(0, 0, 4, 4), [[2, -2], [6, -2], [6, 2], [2, 2]]);
        ok(onLine([U2], 5, 3, 7) && sameIn([U2], cU) && cU.length === 2 && !onLine(cU, 5, 3, 7) && two.length === 1 && two[0].length === 6 && sameIn([sq(0, 0, 4, 4), sq(4, 0, 10, 4)], two) &&
            !two[0].some((q, k) => q[0] === 4 && two[0][(k + 1) % 6][0] === 4) && sameIn(R.AA, RA) && sameIn(R.BB, RB) && edgesOf(RB) < edgesOf(R.BB) &&
            JSON.stringify(sp) === '[[0,0],[2,0],[4,0],[4,2],[4,4],[0,4]]',
            '15 C11 ... cancel: a U clipped below its base: two arms, the bridge between them on the box edge gone; two squares of one country: one ring, the line between them gone; ' +
            'a fix\'s doubled outline gone; the inside of every point as before; splitAt adds the points where a ring crosses a fix\'s outline', JSON.stringify([cU, two, sp]));
        // the fixes clipped to their bboxes first: Natural Earth's land of Spain past Gibraltar's bbox, of France past Monaco's
        // stays theirs (no border would hold it); Pas de la Casa lies inside Andorra's
        const FI = CB.fixesIn(CB.FIX, S.COUNTRIES);
        const inBb = (f) => { const b = S.BY_CC[f.cc].bbox; return (f.set || f.add).every((q) => q[0] >= b[0] - 1e-9 && q[0] <= b[2] + 1e-9 && q[1] >= b[1] - 1e-9 && q[1] <= b[3] + 1e-9); };
        const lonsOf = (f) => (f.set || f.add).map((q) => q[1]);
        ok(FI.length === 3 && FI.every(inBb) && !CB.FIX.slice(0, 2).some(inBb) && Math.abs(Math.min(...lonsOf(FI[0])) + 5.36) < 1e-9 && Math.abs(Math.max(...lonsOf(FI[0])) + 5.33) < 1e-9 && Math.abs(Math.max(...lonsOf(FI[1])) - 7.44) < 1e-9 &&
            JSON.stringify(FI[2].add) === JSON.stringify(CB.FIX[2].add),
            '15 C11 ... the fix polygons clipped to their bboxes (Gibraltar\'s reached 1 km past it, Monaco\'s 400 m); Pas de la Casa\'s unchanged', JSON.stringify(FI.map((f) => f.set || f.add)));
        // and the file itself: no two edges of a part overlap on a line (cancelling it again changes nothing)
        const decode = (part) => part.map((r) => { const out = []; let x = 0, y = 0; for (let k = 0; k < r.length; k += 2) { x += r[k]; y += r[k + 1]; out.push([x, y]); } return out; });
        let eAll = 0, eKept = 0;
        Object.keys(bj.countries).map((cc) => bj.countries[cc]).concat([bj.land]).forEach((parts) => parts.forEach((part) => { const d = decode(part); eAll += edgesOf(d); eKept += edgesOf(CB.cancel(d)); }));
        ok(eAll > 90000 && eKept === eAll, '15 C10 ... borders.json without lines that hold no border: cancelling any part again keeps all ' + eAll + ' edges', eKept + ' of ' + eAll);
    }
    // C14 the lines left: the box edge over the Sea of Marmara (Turkey's bbox ends at 29.05 E) and the land's box edge over
    // the Black Sea (41.19 N) are no lines; nor the line between the parts of Cyprus in Nicosia; the land of France east
    // of Monaco's bbox (Roquebrune) and of Spain west of Gibraltar's stays theirs (the fix polygons reached past the
    // bboxes: dropped as 'outside' before)
    {
        const L0 = labelsOf([]);
        const c14 = [[43.7456, 7.4401], [36.1525, -5.3625]].map((q) => CO.assign(L0, q[0], q[1]));
        ok(CO.edgeDist('TR', 40.85, 29.0495, 2000) === Infinity && CO.edgeDist(CO.LAND, 41.1905, 39.0, 2000) === Infinity && !CO.inside(CO.LAND, 41.1905, 39.0) &&
            CO.inside('CY', 35.1856, 33.3823) && CO.edgeDist('CY', 35.1856, 33.3823, 2000) === Infinity && c14.map((x) => x.cc + ' ' + x.how).join() === 'FR border,ES border',
            '15 C14 no line along Turkey\'s box edge over the Sea of Marmara, none along the land\'s box edge over the Black Sea, none through Nicosia (Cyprus one island); Roquebrune by Monaco: FR, ' +
            'the land west of Gibraltar\'s bbox: ES (borders)', JSON.stringify([CO.edgeDist('TR', 40.85, 29.0495, 2000), CO.edgeDist(CO.LAND, 41.1905, 39.0, 2000), CO.edgeDist('CY', 35.1856, 33.3823, 2000), c14]));
    }
    // C15 a borders.json missing, cut or without a country (a hand edit, a countries.json newer than it): the lookup throws
    // { code: 'borders' } (the run is not taken), never every row 'outside' (a copy of country.js beside each file)
    {
        const variants = { missing: null, cut: '{"v":1,"scale":10000,"countries":{"RS":[[[1,2', noRs: 'noRs', emptyRs: 'emptyRs', badRing: 'badRing', noLand: 'noLand', good: 'good' };
        const src = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'cams', 'borders.json'), 'utf8'));
        const res = {};
        for (const k of Object.keys(variants)) {
            const d = tmpDir();
            for (const f of ['country.js', 'settings.js', 'geo.js', 'countries.json', 'sources.json']) fs.copyFileSync(path.join(ROOT, 'server', 'cams', f), path.join(d, f));
            const o = JSON.parse(JSON.stringify(src));
            if (k === 'noRs') delete o.countries.RS;
            if (k === 'emptyRs') o.countries.RS = [];
            if (k === 'badRing') o.countries.RS = [[[1, 2, 3]]];
            if (k === 'noLand') o.land = [];
            const v = variants[k];
            if (v !== null) fs.writeFileSync(path.join(d, 'borders.json'), typeof v === 'string' && v[0] === '{' ? v : JSON.stringify(o));
            const C2 = require(path.join(d, 'country.js'));
            try { const a = C2.assign(C2.labels().done(), SC.lat, SC.lon); res[k] = a.cc + ' ' + a.how; } catch (e) { res[k] = 'throws ' + e.code; }
        }
        ok(Object.keys(res).filter((k) => k !== 'good').every((k) => res[k] === 'throws borders') && res.good === 'RS border',
            '15 C15 borders.json missing, cut, without Serbia, Serbia empty, a ring of 1.5 points, no land: the lookup throws { code: borders }; the whole file: RS', JSON.stringify(res));
    }
    {
        const d = tmpDir();
        const w = (src, cc, recs) => { fs.mkdirSync(path.join(d, src), { recursive: true }); fs.writeFileSync(path.join(d, src, cc + '.json.gz'), zlib.gzipSync(JSON.stringify({ v: 1, records: recs }))); };
        w('osm', 'RS', [rec({ lat: SC.lat, lon: SC.lon })]);
        w('scdb', 'RS', [scdbRec({ lat: SC.lat + 0.1 })]);
        w('rs_toll', 'RS', [rec({ source: 'rs_toll', lat: SC.lat + 0.2 })]);
        w('fr_radars', 'FR', [rec({ source: 'fr_radars', country: 'FR', lat: 48.8, lon: 2.3 })]);
        const L = await FD.labels(d);
        ok(L.n === 2 && L.perCc.RS === 1 && L.perCc.FR === 1, '15 C8 labels: out/src of OpenStreetMap and the official feeds only; never a file source\'s rows (nor rs_toll\'s plazas, nor out/db)', JSON.stringify(L.perCc));
    }
    // ---- M: merging with OpenStreetMap and the official feeds (18.12.2026: paid ranks below osm, above other)
    const osm0 = rec({ id: 'osm:n501', ref: 'n501', lat: SC.lat, lon: SC.lon, bearing: 90, maxspeed: 70, road: null });
    const mrun = (list, o) => M.merge(list, Object.assign({ today: TODAY, seen: {}, twins: true }, o || {})).records;
    const p40 = mv(osm0, 0, 40);
    let mo = mrun([osm0, scdbRec(Object.assign({ id: 'scdb:61', ref: '61', maxspeed: 80 }, p40))]);
    ok(mo.length === 1 && mo[0].id === 'osm:n501' && mo[0].lat === osm0.lat && mo[0].lon === osm0.lon && mo[0].bearing === 90 && mo[0].maxspeed === 70 && mo[0].src.some((s) => s.source === 'scdb' && !s.folded) &&
        mo[0].confidence === 0.8 && S.rank('scdb') > S.rank('osm') && S.rank('scdb') < S.ROLE_RANK.other,
        '15 M1 an SCDB point 40 m from an OSM camera (bearing 90, limit 70; SCDB 80): one camera with the OSM id, place, bearing and limit (paid below osm), SCDB in its sources, +0.1', JSON.stringify(mo.map((x) => [x.id, x.lat, x.bearing, x.maxspeed])));
    mo = mrun([rec(Object.assign({}, osm0, { maxspeed: 0 })), scdbRec(Object.assign({ id: 'scdb:61', maxspeed: 80 }, mv(osm0, 0, 10)))]);
    ok(mo.length === 1 && mo[0].maxspeed === 80, '15 M2 OSM without a limit + SCDB 80: 80');
    const m45 = mrun([osm0, scdbRec(Object.assign({ id: 'scdb:62' }, mv(osm0, 0, 45)))]), m60 = mrun([osm0, scdbRec(Object.assign({ id: 'scdb:62' }, mv(osm0, 0, 60)))]);
    ok(m45.length === 1 && m60.length === 2, '15 M3 SCDB\'s radius 50 m: 45 m apart one camera, 60 m apart two', m45.length + ' ' + m60.length);
    const lone = mrun([scdbRec({ id: 'scdb:63', maxspeed: 60 })]);
    const enc = P.decode(P.encode(PUB.rows(lone, { mode: 'warn', mobile: true }, NOW0), { set: 'rs', serial: 1, built: '', attr: '', lic: [], cc: {} }));
    ok(enc.ok && enc.n === 1 && enc.brg[0] === -1 && enc.bi[0] === 0 && enc.lim[0] === 60, '15 M4 an SCDB-only camera: no direction in the pack (brg -1, bi 0)', JSON.stringify([enc.brg[0], enc.bi[0]]));
    mo = mrun([rec(Object.assign({}, osm0, { maxspeed: 0, type: 'fixed' })), scdbRec(Object.assign({ id: 'scdb:64', type: 'red_light', maxspeed: 60 }, mv(osm0, 0, 10)))]);
    ok(mo.length === 1 && mo[0].type === 'red_light' && mo[0].maxspeed === 60, '15 M5 SCDB Redlight_60 + an OSM fixed camera: red_light 60');
    // M5 a plain Redlight row (no limit: often the signal next to a speed camera) turns no camera of the others, and no
    // paid row turns the owner's own record; paid rows alone, or a red light of the others, still do (review 18.12.2026)
    const ownF = rec(Object.assign({}, osm0, { id: 'man:abcdef000003', source: 'own', ref: 'abcdef000003', conf: 1, maxspeed: 60 }));
    const redP = (o) => scdbRec(Object.assign({ id: 'scdb:69', type: 'red_light', maxspeed: 0 }, mv(osm0, 90, 20), o || {}));
    const q1r = mrun([rec(Object.assign({}, osm0, { maxspeed: 60 })), redP()]), q2r = mrun([ownF, redP()]), q3r = mrun([ownF, redP({ maxspeed: 60 })]);
    const q4r = mrun([scdbRec({ id: 'scdb:75', maxspeed: 50 }), scdbRec(Object.assign({ id: 'scdb:76', type: 'red_light' }, mv(scdbRec({}), 0, 5)))]);
    const q5r = mrun([rec(Object.assign({}, osm0, { maxspeed: 60 })), rec(Object.assign({ id: 'pl:1', source: 'pl_canard', ref: '1', type: 'red_light', conf: 0.9 }, mv(osm0, 90, 20)))]);
    ok(q1r.length === 1 && q1r[0].type === 'fixed' && q1r[0].maxspeed === 60 && q2r.length === 1 && q2r[0].id === ownF.id && q2r[0].type === 'fixed' && q3r.length === 1 && q3r[0].type === 'fixed' &&
        q4r.length === 1 && q4r[0].type === 'red_light' && q5r.length === 1 && q5r[0].type === 'red_light',
        '15 M5 a plain SCDB Redlight 20 m from an OSM fixed camera or the owner\'s own record: fixed stays; Redlight_60 next to the own record: fixed; two SCDB rows (fixed + Redlight): red_light; an official red light + OSM fixed: red_light',
        JSON.stringify([q1r, q2r, q3r, q4r, q5r].map((l) => l.map((x) => x.id + ' ' + x.type))));
    const drow = (o) => Object.assign({ id: 'osm:n1', lat: 46.3, lon: 19.8, type: 'fixed', maxspeed: 0, bearing: null, bidir: false, country: 'RS', confidence: 0.6, len: 0, rank: 3 }, o);
    const dq = (d) => { const p = G.dest(46.3, 19.8, 90, d); return { lat: G.r6(p[0]), lon: G.r6(p[1]) }; };
    const dd1 = PUB.dedupe([drow({ maxspeed: 60 }), drow(Object.assign({ id: 'scdb:9', type: 'red_light', rank: 3.5, confidence: 0.7 }, dq(12)))]).rows;
    const dd2 = PUB.dedupe([drow({ id: 'man:a', rank: 0, maxspeed: 60 }), drow(Object.assign({ id: 'scdb:9', type: 'red_light', rank: 3.5, maxspeed: 60 }, dq(12)))]).rows;
    const dd3 = PUB.dedupe([drow({ maxspeed: 60 }), drow(Object.assign({ id: 'scdb:9', type: 'red_light', rank: 3.5, maxspeed: 60 }, dq(12)))]).rows;
    ok(dd1.length === 1 && dd1[0].type === 'fixed' && dd2.length === 1 && dd2[0].type === 'fixed' && dd3.length === 1 && dd3[0].type === 'red_light',
        '15 M5 ... the same in a set\'s last pass: a paid plain red light 12 m off turns no OSM camera, a paid Redlight_60 not the own record; it turns the OSM one', JSON.stringify([dd1, dd2, dd3].map((l) => l.map((x) => x.id + ' ' + x.type))));
    const own = rec(Object.assign({ id: 'man:abcdef000001', source: 'own', ref: 'abcdef000001', conf: 1, maxspeed: 40 }, mv(osm0, 0, 15)));
    mo = mrun([osm0, scdbRec(Object.assign({ id: 'scdb:65', maxspeed: 80 }, mv(osm0, 0, 5))), own]);
    ok(mo.length === 1 && mo[0].id === own.id && mo[0].lat === own.lat && mo[0].maxspeed === 40, '15 M7 a paid row never overrides the owner\'s own record: its id, place and limit', JSON.stringify(mo.map((x) => [x.id, x.maxspeed])));
    const hideList = [{ target: 'osm:n501', mark: 'mark-00000001', at: NOW0 }];
    const s1h = scdbRec(Object.assign({ id: 'scdb:66' }, mv(osm0, 0, 5))), s2h = scdbRec(Object.assign({ id: 'scdb:67' }, mv(osm0, 180, 30))), s3h = scdbRec(Object.assign({ id: 'scdb:68' }, mv(osm0, 180, 70)));
    mo = mrun([osm0, s1h, s2h, s3h], { hides: hideList });
    const h67 = mo.find((x) => x.src.some((s) => s.id === 'scdb:67')), h68 = mo.find((x) => x.id === 'scdb:68'), h501 = mo.find((x) => x.id === 'osm:n501');
    ok(h501 && h501.hidden && h67 && h67.id !== 'osm:n501' && h67.hidden && h67.hidden.mark === 'mark-00000001' && h68 && !h68.hidden,
        '15 M7 ... nor an accepted «камеры нет»: SCDB\'s second point 35 m from the hidden camera hidden too; one 65 m away not', JSON.stringify(mo.map((x) => [x.id, !!x.hidden])));
    mo = mrun([scdbRec({ id: 'scdb:71' }), scdbRec(Object.assign({ id: 'scdb:72' }, mv(scdbRec({}), 0, 8)))]);
    const tw = mrun([osm0, scdbRec(Object.assign({ id: 'scdb:73' }, mv(osm0, 0, 5))), rec(Object.assign({ id: 'osm:n502', ref: 'n502', bearing: 95 }, mv(osm0, 90, 8)))]);
    ok(mo.length === 1 && mo[0].src.length === 2 && tw.length === 1 && tw[0].src.length === 3 && tw[0].id === 'osm:n501',
        '15 M8 one source within 10 m: one camera (two SCDB points 8 m apart; OSM + SCDB + a second OSM node 8 m off)', mo.length + ' ' + tw.length + ' ' + JSON.stringify(tw.map((x) => x.src.map((s) => s.id))));
    // M10: a paid point without a direction between two carriageways (OSM cameras facing 0 and 180 degrees, 20 m apart):
    // it joins the nearest only when that one is at least 10 m nearer, else neither (covered: both ways are there)
    const cwA = rec({ id: 'osm:n601', ref: 'n601', lat: SC.lat, lon: SC.lon, bearing: 0, maxspeed: 0 });
    const cwB = rec(Object.assign({ id: 'osm:n602', ref: 'n602', bearing: 180, maxspeed: 0 }, mv(cwA, 90, 20)));
    const near = M.merge([cwA, cwB, scdbRec(Object.assign({ id: 'scdb:81', maxspeed: 90 }, mv(cwA, 90, 17)))], { today: TODAY, seen: {}, twins: true });
    const nA = near.records.find((x) => x.id === 'osm:n601'), nB = near.records.find((x) => x.id === 'osm:n602');
    const mid = M.merge([cwA, cwB, scdbRec(Object.assign({ id: 'scdb:82', maxspeed: 90 }, mv(cwA, 90, 8)))], { today: TODAY, seen: {}, twins: true });
    const cA = mid.records.find((x) => x.id === 'osm:n601'), cB = mid.records.find((x) => x.id === 'osm:n602');
    const one = M.merge([cwA, rec(Object.assign({}, cwB, { bearing: null })), scdbRec(Object.assign({ id: 'scdb:83', maxspeed: 90 }, mv(cwA, 90, 8)))], { today: TODAY, seen: {}, twins: true });
    ok(near.records.length === 2 && nB.maxspeed === 90 && nB.bearing === 180 && nB.src.some((x) => x.id === 'scdb:81' && !x.folded) && nA.maxspeed === 0 && nA.src.length === 1 && near.covered === 0,
        '15 M10 a paid point 3 m from one carriageway\'s camera and 17 m from the other way\'s: it joins the nearest (its limit there), never the first by id', JSON.stringify(near.records.map((x) => [x.id, x.maxspeed, x.src.map((y) => y.id)])));
    ok(mid.records.length === 2 && mid.covered === 1 && cA.maxspeed === 0 && cB.maxspeed === 0 && cA.src.some((x) => x.id === 'scdb:82' && x.folded && x.covered) && cB.src.length === 1 &&
        !mid.records.some((x) => x.id === 'scdb:82') && one.covered === 0 && one.records.length === 2 && one.records.find((x) => x.id === 'osm:n601').maxspeed === 90,
        '15 M10 ... 8 m from one, 12 m from the other: neither takes it (covered, in the nearer one\'s sources, no limit given); the other camera without a direction: it joins the nearest',
        JSON.stringify([mid.covered, mid.records.map((x) => [x.id, x.maxspeed, x.src.map((y) => y.id + (y.covered ? '*' : ''))]), one.covered]));
    const two = M.merge([cwA, cwB, scdbRec(Object.assign({ id: 'scdb:84', maxspeed: 90 }, mv(cwA, 90, 23))), scdbRec(Object.assign({ id: 'scdb:85', maxspeed: 100 }, mv(cwA, 90, 12)))], { today: TODAY, seen: {}, twins: true });
    const tA = two.records.find((x) => x.id === 'osm:n601'), tB = two.records.find((x) => x.id === 'osm:n602');
    ok(two.records.length === 2 && two.covered === 1 && tA.src.length === 1 && tA.maxspeed === 0 && tB.maxspeed === 90 && tB.src.some((x) => x.id === 'scdb:84' && !x.folded) && tB.src.some((x) => x.id === 'scdb:85' && x.covered),
        '15 M10 ... a second paid point 8 m from the camera that took the first and 12 m from the other way\'s: covered too, never given to the farther camera', JSON.stringify(two.records.map((x) => [x.id, x.maxspeed, x.src.map((y) => y.id + (y.covered ? '*' : ''))])));
    // M11: the place of a merged camera is never the paid row's while a camera of the others is in it; a paid-only one keeps its own
    const p11 = { lat: SC.lat - 0.01, lon: SC.lon };
    const m11 = M.merge([scdbRec(Object.assign({ id: 'scdb:91', maxspeed: 60 }, mv(p11, 0, 20))), rec(Object.assign({ id: 'osm:n701', ref: 'n701', bearing: 270, maxspeed: 50, conf: 0.6 }, p11)),
        scdbRec(Object.assign({ id: 'scdb:92', maxspeed: 60 }, mv(p11, 90, 900)))], { today: TODAY, seen: {}, twins: true }).records;
    const r701 = m11.find((x) => x.id === 'osm:n701'), r92 = m11.find((x) => x.id === 'scdb:92');
    ok(m11.length === 2 && r701 && r701.lat === p11.lat && r701.lon === p11.lon && r701.bearing === 270 && r701.maxspeed === 50 && r701.src.some((x) => x.id === 'scdb:91') && r92 && r92.lat === mv(p11, 90, 900).lat,
        '15 M11 an OSM camera with a direction and an SCDB point 20 m off (listed first, higher confidence): the OSM place and direction stay, never moved to the paid point; an SCDB-only camera keeps its own place', JSON.stringify(m11.map((x) => [x.id, x.lat, x.lon])));
    // M9: the last pass over a set (no camera twice: 15 m, 30 m across a border) and the self-check
    const row = (o) => Object.assign({ id: 'osm:n1', lat: 46.1, lon: 19.8, type: 'fixed', maxspeed: 0, bearing: null, bidir: false, country: 'RS', confidence: 0.6, len: 0, rank: 3 }, o);
    const q = (brg, d) => { const p = G.dest(46.1, 19.8, brg, d); return { lat: G.r6(p[0]), lon: G.r6(p[1]) }; };
    const rowsX = [row({ id: 'own:a', rank: 0, maxspeed: 0 }), row(Object.assign({ id: 'osm:n2', country: 'HU', maxspeed: 70, bearing: 80 }, q(90, 20))),
        row(Object.assign({ id: 'osm:n3', bearing: 0 }, q(0, 500))), row(Object.assign({ id: 'osm:n4', bearing: 180 }, q(0, 505))),
        row(Object.assign({ id: 'osm:n5', bearing: 0 }, q(0, 1000))), row(Object.assign({ id: 'osm:n6', bearing: 90 }, q(0, 1005))),
        row(Object.assign({ id: 'scdb:7', rank: 3.5, confidence: 0.7, maxspeed: 60 }, q(0, 2000))), row(Object.assign({ id: 'osm:n8' }, q(0, 2012))),
        row(Object.assign({ id: 'osm:n9' }, q(0, 3000))), row(Object.assign({ id: 'osm:n10' }, q(0, 3020))),
        row(Object.assign({ id: 'osm:z1', type: 'zone', len: 2000 }, q(0, 4000))), row(Object.assign({ id: 'osm:z2', type: 'zone', len: 2000 }, q(0, 4001)))];
    // a pair 15.006 m apart that the pack's 1e-5 degrees bring to 14.5 m: the check holds for the rows the car reads
    const pr = [row({ id: 'osm:n11', lat: 46.2 }), row({ id: 'osm:n12', lat: 46.20013495 })];
    const ddR = PUB.dedupe(pr);
    const before = PUB.nearPairs(rowsX);
    const dd = PUB.dedupe(rowsX);
    const kept = dd.rows.find((x) => x.id === 'own:a');
    ok(before === 2 && dd.removed === 2 && dd.xborder === 1 && PUB.nearPairs(dd.rows) === 0 && kept && kept.maxspeed === 70 && kept.bearing === 80 && dd.rows.length === rowsX.length - 2 &&
        dd.rows.some((x) => x.id === 'osm:n8' && x.maxspeed === 60) && !dd.rows.some((x) => x.id === 'scdb:7') && rowsX[0].maxspeed === 0 &&
        G.dist(pr[0].lat, pr[0].lon, pr[1].lat, pr[1].lon) > 15 && ddR.removed === 1 && PUB.nearPairs(pr) === 1,
        '15 M9 a set\'s last pass: one camera in two countries 20 m apart -> one (the better rank, with the other\'s limit and direction); 12 m in one country -> one (OSM over a paid row of higher confidence, with its limit); opposite or crossing ways 5 m apart, 20 m apart in one country, zones: kept; 15.006 m apart, 14.5 m as packed: one; the self-check finds 2 before, 0 after',
        before + ' ' + JSON.stringify([dd.removed, dd.xborder, dd.rows.map((x) => x.id)]));
    // ---- B: the builder end to end over in/paid/scdb
    await checkFilesBuilder();
    await checkFilesHeap();
    await checkFilesBytes();
    await checkFilesErrors();
    await checkFilesShared();
    await checkFilesLive();
    await checkFilesRule();
    await checkFilesRuleGuards();
    await checkFilesRuleCuts();
    // ---- D: the docs
    const md = fs.readFileSync(path.join(ROOT, 'server', 'CAMS.md'), 'utf8'), nt = fs.readFileSync(path.join(ROOT, 'server', 'NOTICE'), 'utf8'), rd = fs.readFileSync(path.join(ROOT, 'server', 'README.md'), 'utf8');
    ok(!/SCDB[^.\n]*forbid/i.test(md) && !/SCDB[^.\n]*forbid/i.test(nt) && /## File sources/.test(md) && /`scdb`/.test(md) && /10\. Camera files the owner supplies/.test(nt) && /Купленная база \(SCDB\)/.test(rd) &&
        /scp -p \*\.asc/.test(rd) && /in\/paid\/\.scdb-new/.test(rd),
        '15 D1 CAMS.md and NOTICE no longer say SCDB is forbidden; CAMS.md has «File sources» and the scdb row; NOTICE item 10; README «Купленная база (SCDB)» with the scp steps');
    checkReadmeInstall(rd);
    ok(/\*\*The country of a point\*\* \(`country\.js`, rule 2\)/.test(md) && /\(`exact`: the same camera\)/.test(md) && /holds it \(`border`\)/.test(md) &&
        /within 1\.5 km of that one's line\s+with no label of it within 500 m and one of another candidate there: that one \(`labels`/.test(md) &&
        /on the other land \(land\s+of the boxes none of the 56 holds there/.test(md) && /a candidate's line within 500 m \(`coast`\), farther: dropped/.test(md) &&
        /nearest land within 10 km with no other land nearer \(`coast` within 2 km,[^)]*`sea` beyond/.test(md) && /Gibraltar up to the frontier north of the airport/.test(md) && /Andorra with Pas de la Casa/.test(md) &&
        !/`far`|`smallest`|`near`\)/.test(md) && /Natural Earth's admin-0 countries at 1:10m/.test(md) && /taken once without the guards/.test(md) &&
        /the gateways of two mirrors cut\s+after waiting 15 s or more/.test(md) && /nginx's «Gateway\s+Time-out» page/.test(md) &&
        /11\. Natural Earth - admin-0 countries at 1:10m, version 5\.1\.1/.test(nt) && /Public domain/.test(nt) && /Cyprus the whole island \(Northern Cyprus, the UN\s+buffer zone, the British bases\)/.test(nt) &&
        /Gibraltar, Monaco\s+and Pas de la Casa \(Andorra\) redrawn from public maps/.test(nt) && /«Правило стран обновлено: …»/.test(rd) && /нажимать ничего не нужно/.test(rd),
        '15 D8 CAMS.md: the country rule 2 (exact, border, labels near a line, the other land within 500 m, the sea: coast within 2 km, sea within 10 km; no far, smallest, near), Natural Earth with three ' +
        'microstates redrawn, a new rule taken once, the split on a gateway time-out of two mirrors; NOTICE item 11 (Natural Earth, public domain, what changed); README «Правило стран обновлено»');
    const lht = CCS.ROWS.filter((r) => r[9]).map((r) => r[0]).sort();
    const step = (n) => (rd.split('**Купленная база (SCDB).**')[1] || '').split('\n' + (n + 1) + '. ')[0].split('\n' + n + '. ')[1] || '';
    ok(/data\/cams\/in\/paid\/scdb/.test(step(6)) && /data\/cams\/out\/src\/scdb/.test(step(6)) && /data\/cams\/out\/held\/scdb/.test(step(6)) && /пакеты с SCDB сервер удалит сам после пяти новых\s+сборок/.test(step(6)),
        '15 D3 README step 6: «убрать совсем» names the caches out/src/scdb and out/held/scdb too, and when the old packs go (5 kept per set)', step(6).slice(0, 200));
    ok(/^Обычно через минуту-две \(если сервер в это время ждёт ответа по большой стране — через несколько минут, а если\s+качает её частями — когда докачает, у России это бывает до часа-двух\)/.test(step(4)) && !/после сбора|несколько часов/.test(step(4)) &&
        /«SCDB: файлы найдены \(…\), сборщик прочитает их в\s+ближайшие минуты»;\s+перезапускать сборщик не нужно/.test(step(4)) && /с вашей стороны дороги/.test(step(4)) && lht.join() === 'CY,GB,GG,IE,IM,JE,MT' &&
        ['Великобритания', 'Ирландия', 'Мальта', 'Кипр', 'Мэн', 'Джерси', 'Гернси'].every((w) => step(4).indexOf(w) >= 0) && !/справа по ходу/.test(rd) &&
        md.indexOf('left in left-hand\n  traffic: GB IE MT CY IM JE GG') >= 0 && !/right side only/.test(md),
        '15 D4 README step 4: «через минуту-две», a few minutes while a big country\'s answer is awaited, after a country in tiles (up to an hour or two for Russia: review H4) (never «после сбора»: tail F1), «файлы найдены» until then, no restart; SCDB-only cameras on the driver\'s side: left in the 7 left-hand countries (as the car: shared/cams_countries.js), in README and CAMS.md', step(4).slice(0, 300));
    const intro = (nt.split('The camera builder')[1] || '').split('\n\n')[0].split('\n');
    ok(/open\s+sources below \(1, 3-9\), uses a seed \(2\) and country borders \(11\) that are in the repository and the image, reads\s+camera files the owner supplies under the owner's own licence \(10\)/.test(nt) &&
        /None of the downloaded or supplied camera data is in the image\./.test(nt) && !/None of that data is in the image/.test(nt) && intro.length > 3 && intro.every((l) => l.length <= 118),
        '15 D5 NOTICE: its intro says what is downloaded (1, 3-9), that the seed (2) and the country borders (11) are in the repository and the image, what the owner supplies (10), that no camera data is in the image; wrapped at 118',
        nt.slice(0, 400));
    ok(/between its\s+jobs, before each try of an Overpass job and every 30 s while a request waits/.test(md) && /the same as one at least 30 s older with no other between/.test(md) &&
        /nor between a feed's pages or the tiles of a country once its first tile is in:\s+the answers so far wait on the heap/.test(md) &&
        !/listed at the start of a pass\s+only/.test(md) && !/между двумя\s+проходами/.test(rd) && /не менялась хотя бы полминуты/.test(rd) && /big and pack_over are read back at a start/.test(md) &&
        /SCDB: выключен \(снята галочка «Вкл\.»\)/.test(md) && /файлы найдены \(N\)/.test(md),
        '15 D7 CAMS.md and README: the folder is listed between the jobs and tries of a pass (not once a country in tiles has a tile: B19) and while a request waits, a set taken once its listing is 30 s old (no more «at the start of a pass only», «между двумя проходами»); big and pack_over read back at a start; the page\'s «выключен» and «файлы найдены» lines (tails F1, F1b, F2, F5)');
    const fj = fs.readFileSync(path.join(ROOT, 'server', 'cams', 'files.js'), 'utf8');
    ok(!/pack stays under the car/.test(md) && /The budget bounds rows, not\s+the europe pack's bytes/.test(md) && /keeps the old europe pack/.test(md) && /«Пакет europe не обновлён/.test(md) && /`pack_over`/.test(md) &&
        !/europe pack at the budget stays under/.test(fj) && /The budget bounds rows, not the europe pack's bytes/.test(fj) && /publish keeps the old europe pack/.test(fj) && /pack_over/.test(fj) &&
        /«Пакет europe не обновлён» — новый пакет больше\s+2 МБ, столько машина не берёт: она получает прежний, без новых камер\. Выключите дальние страны в «Страны»\./.test(rd),
        '15 D6 CAMS.md and files.js: the budget bounds rows, not the europe pack\'s bytes (no claim that it always fits the car\'s 2 MiB); over it the old pack stays and /cams says so (pack_over); README says what to do');
}

/**
 * D2 (review P-hygiene-1): README's install command for the SCDB files, run as it is in a sandbox (HOME a temp folder,
 * chown and sudo stubs): it may run twice; a sudo that fails (no terminal) leaves the live set and the new one as they
 * were, and the same command again puts the new one in place.
 */
/**
 * Invented SCDB sections of one start with many ends (a fan) and its MIDs: { files, start, ends: [{ k, lat, lon }],
 * mids: [{ k, lat, lon }] } as parse() reads them (6 decimals). Ends at random bearings, some twice at one place (a tie
 * for every MID), some on another end's line, one at the start; MIDs near the lines, anywhere, at the start, behind it.
 */
function fanAsc(r, id, nEnds, nMids, p0) {
    const v = (x) => G.r6(Number(x.toFixed(6)));
    const start = { lat: v(p0[0]), lon: v(p0[1]) };
    const ends = [], mids = [];
    const way = [];
    for (let k = 1; k <= nEnds; k++) {
        const kind = r();
        let b = r() * 360, d = 300 + r() * 8000;
        if (k > 3 && kind < 0.1) { const w = way[Math.floor(r() * way.length)]; b = w[0]; d = w[1]; } else if (k > 3 && kind < 0.2) { const w = way[Math.floor(r() * way.length)]; b = w[0]; d = w[1] * 0.5; }
        const e = k === nEnds ? [start.lat, start.lon] : G.dest(start.lat, start.lon, b, d);
        way.push([b, d]);
        ends.push({ k: ((k - 1) % 999) + 1, lat: v(e[0]), lon: v(e[1]) });
    }
    for (let m = 0; m < nMids; m++) {
        const x = r();
        let q;
        if (x < 0.05) q = [start.lat, start.lon];
        else if (x < 0.15) q = G.dest(start.lat, start.lon, r() * 360, r() * 9000);
        else { const w = way[Math.floor(r() * (way.length - 1))]; q = G.dest(start.lat, start.lon, w[0] + (r() - 0.5) * 0.6, w[1] * (r() * 1.3 - 0.15)); }
        mids.push({ k: 1 + Math.floor(r() * 999), lat: v(q[0]), lon: v(q[1]) });
    }
    const files = {
        'SCDB_Section_90.asc': asc([start.lat, start.lon], id),
        'SCDB_Section_End.asc': ends.map((e) => asc([e.lat, e.lon], secId(id, e.k))).join('\n'),
        'SCDB_Section_MID.asc': mids.map((q) => asc([q.lat, q.lon], secId(id, q.k))).join('\n')
    };
    return { files, start, ends, mids };
}

/** The lines of a fan's sections by the rule as 0.33.0 wrote it: each end takes the MIDs whose nearest pair it is, measured against every end. */
function fanLines(f) {
    const S = f.start;
    const off = (E, M) => {
        const L = G.dist(S.lat, S.lon, E.lat, E.lon);
        const t = G.track(S.lat, S.lon, G.bearing(S.lat, S.lon, E.lat, E.lon), M.lat, M.lon);
        return Math.abs(t.cross) + (t.along < 0 ? -t.along : t.along > L ? t.along - L : 0);
    };
    const endsK = f.ends.slice().sort((a, b) => a.k - b.k);
    let ties = 0;
    f.mids.forEach((M) => { const d = endsK.map((E) => off(E, M)), lo = Math.min.apply(null, d); if (d.filter((x) => x === lo).length > 1) ties++; });
    const lines = endsK.map((E) => {
        const own = f.mids.filter((M) => {
            let best = null, bx = Infinity;
            endsK.forEach((E2) => { const d = off(E2, M); if (d < bx) { bx = d; best = E2; } });
            return best === E;
        });
        const brg = G.bearing(S.lat, S.lon, E.lat, E.lon);
        const ord = own.map((M) => ({ M, a: G.track(S.lat, S.lon, brg, M.lat, M.lon).along })).sort((a, b) => (a.a - b.a) || (a.M.k - b.M.k)).map((o) => [o.M.lat, o.M.lon]);
        return [[S.lat, S.lon]].concat(ord, [[E.lat, E.lon]]);
    });
    return { lines, ties };
}

/** 15 S13, S14: one start with many ends (review MC-5 of 18.12.2026: 300 ends and 3 000 MIDs took 51 s). */
function checkFilesFan() {
    const r = rng(1513);
    const f1 = fanAsc(r, 81, 40, 400, at(20000, 20000)), f2 = fanAsc(r, 82, 3, 60, at(30000, 40000));
    const files = {};
    Object.keys(f1.files).forEach((n) => { files[n] = f1.files[n] + '\n' + f2.files[n]; });
    const p = parseAsc(files);
    const got = (id) => p.sections.filter((x) => x.start === String(id)).map((x) => x.line);
    const w1 = fanLines(f1), w2 = fanLines(f2);
    const tiedOwn = (w1.lines[0] || []).length;
    ok(JSON.stringify(got(81)) === JSON.stringify(w1.lines) && JSON.stringify(got(82)) === JSON.stringify(w2.lines) && w1.lines.length === 40 && w1.ties >= 20 && tiedOwn > 22,
        '15 S13 one start with 40 ends (two at one place, some on one line, one at the start) and 400 MIDs, another with 3: every section\'s line as when each end measured every MID against every end, the first end on a tie',
        JSON.stringify({ secs: p.sections.length, ties: w1.ties, first: tiedOwn }));
    const f3 = fanAsc(r, 83, 200, 2000, at(25000, 70000));
    const track0 = G.track;
    let calls = 0;
    G.track = function () { calls++; return track0.apply(null, arguments); };
    const t0 = Date.now();
    let p3;
    try { p3 = parseAsc(f3.files); } finally { G.track = track0; }
    const ms = Date.now() - t0;
    info('15 S14 parse of one start with 200 ends and 2 000 MIDs: ' + ms + ' ms, ' + calls + ' tracks');
    ok(p3.sections.length === 200 && calls <= 2 * 200 * 2000 && ms < 3000,
        '15 S14 one start with 200 ends and 2 000 MIDs: each MID measured once against every end (at most 2 x 200 x 2 000 tracks; each end against every pair: 80 million), under 3 s',
        JSON.stringify({ calls, ms }));
}

function checkReadmeInstall(rd) {
    const line = rd.split('\n').find((l) => l.indexOf('mv .scdb-new scdb') >= 0) || '';
    const m = /^\s*ssh -t \S+ '([^']+)'\s*$/.exec(line);
    const home = tmpDir();
    const paidDir = path.join(home, 'dash', 'server', 'data', 'cams', 'in', 'paid');
    const stubs = path.join(home, 'stubs');
    fs.mkdirSync(stubs);
    const stub = (name, rc) => { fs.writeFileSync(path.join(stubs, name), '#!/bin/sh\nexit ' + rc + '\n'); fs.chmodSync(path.join(stubs, name), 0o755); };
    const setUp = () => {
        fs.rmSync(paidDir, { recursive: true, force: true });
        fs.mkdirSync(path.join(paidDir, 'scdb'), { recursive: true });
        fs.mkdirSync(path.join(paidDir, '.scdb-new'));
        fs.writeFileSync(path.join(paidDir, 'scdb', 'SCDB_Speed_50.asc'), 'old');
        fs.writeFileSync(path.join(paidDir, '.scdb-new', 'SCDB_Speed_50.asc'), 'new');
    };
    const run = (chownRc) => { stub('chown', chownRc); stub('sudo', 1); return cp.spawnSync('sh', ['-c', m[1]], { env: { HOME: home, PATH: stubs + ':/usr/bin:/bin' }, encoding: 'utf8', timeout: 20000 }).status; };
    const live = () => { try { return fs.readFileSync(path.join(paidDir, 'scdb', 'SCDB_Speed_50.asc'), 'utf8'); } catch (e) { return null; } };
    const has = (n) => fs.existsSync(path.join(paidDir, n));
    const res = {};
    if (m) {
        setUp();
        res.a1 = run(0);
        res.a1live = live();
        res.a1left = has('.scdb-new') || has('.scdb-old');
        res.mode = (fs.statSync(path.join(paidDir, 'scdb')).mode & 0o777).toString(8) + '/' + (fs.statSync(path.join(paidDir, 'scdb', 'SCDB_Speed_50.asc')).mode & 0o777).toString(8);
        res.a2 = run(0);
        res.a2live = live();
        setUp();
        res.b1 = run(1);
        res.b1live = live();
        res.b1new = has('.scdb-new');
        res.b2 = run(0);
        res.b2live = live();
    }
    ok(m && res.a1 === 0 && res.a1live === 'new' && !res.a1left && res.mode === '700/600' && res.a2 !== 0 && res.a2live === 'new' && res.b1 !== 0 && res.b1live === 'old' && res.b1new &&
        res.b2 === 0 && res.b2live === 'new',
        '15 D2 README\'s install command, run as written (ssh -t): puts the new set in place (700/600); run again it changes nothing; when chown and sudo fail (no terminal) the live set and the new one stay, and the same command again works',
        JSON.stringify(res) + ' ' + line.slice(0, 120));
}

/**
 * B13 (review P-car-1): the budget is one for all file sources. A second file format beside SCDB (as POIbase will be:
 * here SCDB's own parser under another id, for this check only), 30 rows each, a budget of 50: the second set is
 * refused while SCDB holds 30, both are taken under a budget of 60.
 */
async function checkFilesShared() {
    const fake = Object.assign({}, S.SRC.scdb, { id: 'tfile', short: 'TF', dir: 'tfile', attribution: 'TF (test)', lic_ru: 'TF' });
    S.SOURCES.push(fake);
    S.SRC.tfile = fake;
    FD.FORMATS.tfile = Object.assign({}, SCDB, { id: 'tfile', dir: 'tfile' });
    let B = null;
    try {
        const cams = path.join(tmpDir(), 'cams');
        const day0 = NOW0 - 2 * 86400000;
        [['scdb', 0], ['tfile', 3000]].forEach(([dir, de]) => {
            const d = path.join(cams, 'in', 'paid', dir);
            fs.mkdirSync(d, { recursive: true });
            fs.writeFileSync(path.join(d, 'SCDB_Speed_50.asc'), Array.from({ length: 30 }, (x, i) => asc(at(60000 + i * 200, de), 800 + i)).join('\n'));
            fs.utimesSync(path.join(d, 'SCDB_Speed_50.asc'), new Date(day0), new Date(day0));
        });
        writeIn(cams, 'settings.json', settingsFor([]));
        const run = async (budget, ms) => {
            if (B) await B.c.close();
            B = await builder(cams, { now: B ? B.clock.now + (ms || 0) : NOW0, over: { fileBudget: budget } });
            for (let i = 0; i < 3; i++) { B.clock.now += 30000; await B.c.pass(); }
            const sj = outJ(cams, 'status.json');
            const e = packOf(cams, 'europe');
            return { scdb: sj.files.scdb.state, tfile: sj.files.tfile.state, err: sj.files.tfile.err || null, over: sj.files.tfile.stats && sj.files.tfile.stats.over, eu: e ? e.d.n : 0 };
        };
        const a = await run({ keptMax: 50, ccMax: 50 });
        const b = await run({ keptMax: 60, ccMax: 60 }, 25 * 3600000);
        ok(a.scdb === 'ok' && a.err === 'too_big' && a.over && a.over.rows === 60 && a.eu === 30 && b.scdb === 'ok' && b.tfile === 'ok' && !b.err && b.eu === 60,
            '15 B13 the budget is shared: a second file source of 30 rows beside SCDB\'s 30 under a budget of 50: refused (60 over 50), SCDB used; under 60 both taken', JSON.stringify([a, b]));
    } finally {
        if (B) await B.c.close();
        S.SOURCES.pop();
        delete S.SRC.tfile;
        delete FD.FORMATS.tfile;
    }
}

/**
 * B10-B12 (review 18.12.2026): errors that never empty a set, a link for a folder, and a crash on a set. A world of its
 * own: 40 invented SCDB rows and one own record in Serbia; the builder and the receiver over it.
 */
async function checkFilesErrors() {
    const data = tmpDir();
    const cams = path.join(data, 'cams');
    const paid = path.join(cams, 'in', 'paid'), pdir = path.join(paid, 'scdb');
    fs.mkdirSync(pdir, { recursive: true });
    const day0 = NOW0 - 2 * 86400000;
    const put = (name, text, mode) => { const f = path.join(pdir, name); fs.writeFileSync(f, text); fs.utimesSync(f, new Date(day0), new Date(day0)); if (mode !== undefined) fs.chmodSync(f, mode); };
    const sixty = (n) => Array.from({ length: n }, (x, i) => asc(at(40000, i * 1500), 600 + i)).join('\n');
    put('SCDB_Speed_50.asc', Array.from({ length: 30 }, (x, i) => asc(at(30000 + Math.floor(i / 6) * 1500, (i % 6) * 1500), 500 + i)).join('\n'));
    writeIn(cams, 'settings.json', settingsFor([]));
    writeIn(cams, 'manual.json', { v: 1, items: [{ id: 'abcdef000009', type: 'fixed', lat: at(50000, 0)[0], lon: at(50000, 0)[1], maxspeed: 0, bearing: null, bidir: false, cc: 'RS', note: '', at: NOW0 }] });
    const root = typeof process.getuid === 'function' && process.getuid() === 0;
    // the first set has a file the builder may not read (README step 3 skipped): never «в базе 0», nothing taken
    put('SCDB_Speed_60.asc', sixty(10), root ? 0o600 : 0o000);
    let B = await builder(cams, {});
    const pass = async (ms) => { B.clock.now += ms || 30000; await B.c.pass(); };
    const st = () => outJ(cams, 'status.json');
    const cnt = () => { const c = outGz(cams, 'src', 'scdb', 'RS.json.gz'); return c ? c.count : -1; };
    const euN = () => { const e = packOf(cams, 'europe'); return e ? e.d.n : -1; };
    const srv = await receiver(data);
    const pageNow = async () => { srv.clock.now = B.clock.now; return (await page(srv)).text; };
    await pass(); await pass(); await pass();
    if (root) skip('15 B10 files the builder may not read (running as root: the rights do not bind)');
    else {
        const f1 = st().files.scdb, pg1 = await pageNow();
        ok(f1.dir_err === 'unreadable' && f1.state === 'error' && f1.used !== true && cnt() === -1 && pg1.indexOf('SCDB: файлы не прочитаны — см. «Внимание».') >= 0 &&
            pg1.indexOf('сборщику не хватает прав на чтение data/cams/in/paid/scdb или её файлов: набор не взят, камеры SCDB не используются') >= 0 && pg1.indexOf('в базе 0') < 0,
            '15 B10 the first set with a file the builder may not read: not taken, no «в базе 0», «не хватает прав» with README step 3', JSON.stringify(f1).slice(0, 300));
        fs.chmodSync(path.join(pdir, 'SCDB_Speed_60.asc'), 0o600);
        await pass(); await pass();
    }
    const n0 = cnt(), e0 = euN();
    ok(n0 === 40 && e0 === 41 && st().files.scdb.state === 'ok', '15 B10 ... the rights given: the set read (40 rows, 41 in europe with the own record)', n0 + ' ' + e0 + ' ' + st().files.scdb.state);
    if (!root) {
        // a file, the folder, in/paid not readable; a newer file put in place unreadable: the last set stays
        const res = [];
        const cases = [['a file', path.join(pdir, 'SCDB_Speed_60.asc'), 0o600], ['the folder', pdir, 0o700], ['in/paid', paid, 0o700], ['a newer file', null, 0o600]];
        for (const [what, target, back] of cases) {
            if (target) fs.chmodSync(target, 0o000); else { fs.unlinkSync(path.join(pdir, 'SCDB_Speed_60.asc')); put('SCDB_Speed_60.asc', sixty(2), 0o000); }
            await pass(); await pass(); await pass();
            const s1 = st().files.scdb, pg = await pageNow();
            res.push({ what, dir_err: s1.dir_err, state: s1.state, used: s1.used, n: cnt(), eu: euN(), held: !!(st().jobs['scdb:RS'] || {}).held, line: pg.indexOf('сборщику не хватает прав на чтение') >= 0 && pg.indexOf('работает прежняя база') >= 0, none: pg.indexOf('файлов нет') >= 0 });
            fs.chmodSync(target || path.join(pdir, 'SCDB_Speed_60.asc'), back);
            if (!target) { fs.unlinkSync(path.join(pdir, 'SCDB_Speed_60.asc')); put('SCDB_Speed_60.asc', sixty(10)); }
            await pass(); await pass();
        }
        const back = st().files.scdb;
        ok(res.every((x) => x.dir_err === 'unreadable' && x.state === 'error' && x.used === true && x.n === 40 && x.eu === 41 && !x.held && x.line && !x.none) && back.state === 'ok' && !back.dir_err && cnt() === 40,
            '15 B10 a file, the folder or in/paid the builder may not read, or a newer file put in unreadable: the last set stays in use (no SCDB dropped, nothing held, never «файлов нет»), «не хватает прав» on the page; read again once the rights are back',
            JSON.stringify(res));
    }
    // B11 in/paid, then in/paid/scdb, a link to a folder with an invented row: never read (unsafe_dir), the last set stays
    {
        const tgt = path.join(data, 'linktgt');
        fs.mkdirSync(path.join(tgt, 'scdb'), { recursive: true });
        fs.writeFileSync(path.join(tgt, 'scdb', 'SCDB_Speed_50.asc'), asc(at(3000, 3000), 777));
        fs.utimesSync(path.join(tgt, 'scdb', 'SCDB_Speed_50.asc'), new Date(day0), new Date(day0));
        const res = [];
        for (const how of ['paid', 'scdb']) {
            if (how === 'paid') { fs.renameSync(paid, paid + '.real'); fs.symlinkSync(tgt, paid); } else { fs.renameSync(pdir, pdir + '.real'); fs.symlinkSync(path.join(tgt, 'scdb'), pdir); }
            await pass(); await pass(); await pass();
            const c = outGz(cams, 'src', 'scdb', 'RS.json.gz'), s1 = st().files.scdb, pg = await pageNow();
            res.push({ how, dir_err: s1.dir_err, used: s1.used, n: cnt(), read777: !!(c && c.records.some((x) => x.id === 'scdb:777')), line: pg.indexOf('data/cams/in/paid/scdb — не обычная папка (ссылка?): файлы не читаются.') >= 0 });
            if (how === 'paid') { fs.unlinkSync(paid); fs.renameSync(paid + '.real', paid); } else { fs.unlinkSync(pdir); fs.renameSync(pdir + '.real', pdir); }
        }
        await pass(); await pass();
        ok(res.every((x) => x.dir_err === 'unsafe_dir' && !x.read777 && x.line && x.used === true && x.n === 40) && !st().files.scdb.dir_err && st().files.scdb.state === 'ok',
            '15 B11 in/paid or in/paid/scdb a link to a folder of files: refused (unsafe_dir), nothing read through it, the page line, the last set stays in use', JSON.stringify(res));
    }
    // B12 a builder killed while it read a set or built with it (docker's OOM kill): running is on disk before the parse
    // and gone after the pass; at its next start the builder skips that set (crashed: SCDB unused) instead of dying
    // on it again, also in the daily run; a start after that tries it once more
    const run0 = FD.run;
    let calls = 0, onDisk = null;
    FD.run = async function () { calls++; onDisk = ((outJ(cams, 'status.json') || {}).files || {}).scdb || null; return run0.apply(this, arguments); };
    try {
        put('SCDB_Speed_70.asc', asc(at(45000, 0), 700));
        await pass(); await pass();
        const sig = st().files.scdb.sig;
        const ran = { calls, running: onDisk && onDisk.running === sig, after: st().files.scdb.running || null, n: cnt() };
        await B.c.close();
        const sj = st();
        sj.files.scdb.running = sj.files.scdb.sig;
        fs.writeFileSync(path.join(cams, 'out', 'status.json'), JSON.stringify(sj));
        B = await builder(cams, { now: B.clock.now });
        calls = 0;
        await pass(); await pass(25 * 3600000); await pass();
        const sc = st().files.scdb, euC = packOf(cams, 'europe'), pgC = await pageNow();
        const skipped = { calls, err: sc.err, state: sc.state, used: sc.used, running: sc.running || null, eu: euC && euC.d.n, lic: !!(euC && euC.d.meta.lic.some((l) => l[0] === 'scdb')),
            line: pgC.indexOf('SCDB: сборщик прервался, читая этот набор (не хватило памяти?): камеры SCDB не используются. Ещё одна попытка — на сервере docker compose restart cams') >= 0,
            log: B.lines.some((l) => /"ev":"files"[^]*"code":"crashed"/.test(l)) };
        await B.c.close();
        B = await builder(cams, { now: B.clock.now });
        calls = 0;
        await pass(); await pass();
        const again = { calls, err: st().files.scdb.err || null, state: st().files.scdb.state, used: st().files.scdb.used, eu: euN() };
        ok(ran.calls === 1 && ran.running && !ran.after && ran.n === 41 && skipped.calls === 0 && skipped.err === 'crashed' && skipped.state === 'error' && skipped.used === false && !skipped.running &&
            skipped.eu === 1 && !skipped.lic && skipped.line && skipped.log && again.calls === 1 && !again.err && again.state === 'ok' && again.used === true && again.eu === 42,
            '15 B12 a crash on a set: running on disk during the parse, gone after the pass; a start that finds it skips the set (crashed: SCDB unused, the page line), also in the daily run; the next start tries it once more',
            JSON.stringify([ran, skipped, again]));
    } finally {
        FD.run = run0;
    }
    // R3 the page's lines for the file source (P-hygiene-5, -6; P-car-1, -2): crafted states of status.json
    const sj = st();
    const craft = async (f, job, only) => {
        const o = JSON.parse(JSON.stringify(sj));
        o.files.scdb = Object.assign({}, only ? {} : o.files.scdb, f);
        if (job) o.job = { key: 'osm:RS', since: B.clock.now - 60000, try: 1 };
        o.at = B.clock.now;
        fs.writeFileSync(path.join(cams, 'out', 'status.json'), JSON.stringify(o));
        return pageNow();
    };
    const pW = await craft({ state: 'wait', file_at: null, done: null, err: null, listed: 3 }, true), pN = await craft({ state: 'none', files: 0, listed: 0 }, true);
    const pW0 = await craft({ state: 'wait', file_at: null, done: null, err: null, listed: 3 });
    // F1b: right after a first start (one listing, not settled yet: nothing else known), a new set beside the one in use,
    // new files in a folder that was empty; F1b with a status.json of 0.31.2 (no listed)
    const pS = await craft({ seen: 'a1b2c3d4e5f60718', seen_at: B.clock.now - 10000, listed: 42, state: 'wait', dir_err: null }, true, true);
    const pF = await craft({ seen: 'ffff000011112222', seen_at: B.clock.now - 10000, listed: 4 });
    const pE = await craft({ state: 'none', sig: 'none', files: 0, seen: 'eeee000011112222', listed: 2 });
    const pV = await craft({ seen: 'a1b2c3d4e5f60718', sig: 'a1b2c3d4e5f60718', files: 5, state: 'wait', done: null, file_at: null, err: null, listed: undefined }, false, true);
    const pL = await craft({ stats: Object.assign({}, sj.files.scdb.stats, { outside: 3, far: 2, bad: 4 }) });
    const pO = await craft({ err: 'too_big', stats: Object.assign({}, sj.files.scdb.stats, { over: { rows: 150001, max: 150000, cc: null, cc_rows: 0, cc_max: 60000 } }) });
    const pC = await craft({ err: 'too_big', stats: Object.assign({}, sj.files.scdb.stats, { over: { rows: 70000, max: 150000, cc: 'PL', cc_rows: 60001, cc_max: 60000 } }) });
    const pA = await craft({ err: 'not_asc' }), pU = await craft({ err: 'unreadable' });
    const found = (n) => '<p class="muted">SCDB: файлы найдены (' + n + '), сборщик прочитает их в ближайшие минуты.</p>';
    const out = [
        pW.indexOf(found(3)) >= 0 && pW0.indexOf(found(3)) >= 0 && !/до минуты|после текущего сбора|после сбора|файлов нет/.test(pW + pW0),
        pN.indexOf('<p class="muted">SCDB: файлов нет. Как положить — README, «Купленная база».</p>') >= 0,
        pL.indexOf('Не взяты: вне 56 стран — 3; плохих строк — 4.') >= 0 && pL.indexOf('страна не определена') < 0 && pL.indexOf('далеко от своих стран') < 0,
        pO.indexOf('SCDB: в наборе больше камер, чем выдержит сборщик (150\u00a0001 при пределе 150\u00a0000): набор не взят, работает прежняя база.') >= 0,
        pC.indexOf('SCDB: в наборе больше камер, чем выдержит сборщик (Польша — 60\u00a0001 при пределе 60\u00a0000): набор не взят, работает прежняя база.') >= 0,
        pA.indexOf('SCDB: ни один файл не похож на ASC: набор не взят, работает прежняя база.') >= 0 && pU.indexOf('SCDB: файлы не прочитаны (нет прав на чтение): работает прежняя база. На сервере дайте права — README, «Купленная база», шаг 3.') >= 0
    ];
    ok(out.every(Boolean), '15 R3 /cams: files found (with their count; read within minutes, also while a pass collects countries: tail F1), no files; the dropped rows named (outside the 56: an old status.json\'s far not named); over the budget (in all, in one country); none like ASC; no read rights',
        JSON.stringify(out) + ' ' + ((pO.match(/SCDB: в наборе[^<]*/) || [''])[0]) + ' ' + ((pC.match(/SCDB: в наборе[^<]*/) || [''])[0]));
    const line1 = (pg) => (pg.match(/<p class="muted">SCDB: [^<]*<\/p>/) || [''])[0];
    ok(line1(pS) === found(42) && line1(pE) === found(2) && line1(pV) === found(5) && /^<p class="muted">SCDB: файл от [^<]*\. Новые файлы найдены \(4\), сборщик прочитает их в ближайшие минуты\. Частная лицензия, только для этой машины\.<\/p>$/.test(line1(pF)) &&
        !/файлов нет/.test(pS + pE + pV),
        '15 R3 /cams (tail F1b): files the latest listing found are never «файлов нет»: right after a start (42 found, not settled yet), a new set beside the one in use («Новые файлы найдены»), new files in a folder that was empty, a status.json of 0.31.2',
        [line1(pS), line1(pF), line1(pE), line1(pV)].join(' | '));
    fs.writeFileSync(path.join(cams, 'out', 'status.json'), JSON.stringify(sj));
    await srv.close();
    await B.c.close();
}

/**
 * B15-B19 (tails F1, F1b, F5 of 18.12.2026): files copied while the builder collects countries are read within minutes,
 * not after the pass (between the tries of a long Overpass job until a country in tiles has its first tile; between
 * jobs, once a listing taken while a request waited has settled); /cams says «файлы найдены (N)» until then; the packs' lines in «Внимание» from a restart on.
 * Invented rows in Serbia (SC), fake Overpass servers, virtual clocks.
 */
async function checkFilesLive() {
    const day0 = NOW0 - 2 * 86400000;
    // n invented rows in k files (SCDB_Speed_50.asc, _60, ...)
    const copySet = (cams, n, k) => {
        const d = path.join(cams, 'in', 'paid', 'scdb');
        fs.mkdirSync(d, { recursive: true });
        const rows = Array.from({ length: n }, (x, i) => asc(at(70000 + Math.floor(i / 6) * 1500, (i % 6) * 1500), 1500 + i));
        for (let i = 0; i < (k || 1); i++) {
            const f = path.join(d, 'SCDB_Speed_' + (50 + 10 * i) + '.asc');
            fs.writeFileSync(f, rows.filter((r, j) => j % (k || 1) === i).join('\n'));
            fs.utimesSync(f, new Date(day0), new Date(day0));
        }
    };
    const srcN = (cams) => { const c = outGz(cams, 'src', 'scdb', 'RS.json.gz'); return c ? c.count : 0; };
    const run0 = FD.run;
    // B15 a job of 8 Overpass tries of 5 min each (all fail): the set copied during the 2nd try is listed before the
    // 3rd, read before the 4th (its listing the same 5 min later), inside the job; running on disk during the parse,
    // gone after the step; the page says «файлы найдены (3)» while the set waits
    {
        const data = tmpDir(), cams = path.join(data, 'cams');
        let B = null, srv = null;
        const snaps = [], inRun = [];
        const ovp = await fakeServer(async () => {
            const sj = outJ(cams, 'status.json') || {}, f = (sj.files || {}).scdb || {};
            srv.clock.now = B.clock.now;
            const line = ((await page(srv)).text.match(/<p class="muted">SCDB: [^<]*<\/p>/) || [''])[0];
            snaps.push({ n: srcN(cams), listed: f.listed, running: f.running || null, line, eu: !!(packOf(cams, 'europe') && packOf(cams, 'europe').d.meta.lic.some((l) => l[0] === 'scdb')) });
            if (snaps.length === 2) copySet(cams, 12, 3);
            B.clock.now += 300000;
            return OVP_BUSY;
        });
        writeIn(cams, 'settings.json', settingsFor(['RS'], { sources: { rs_toll: false } }));
        B = await builder(cams, { endpoints: [ovp.base + '/api/interpreter'] });
        srv = await receiver(data);
        FD.run = async function () { const sj = outJ(cams, 'status.json') || {}; inRun.push({ job: sj.job && sj.job.key, running: ((sj.files || {}).scdb || {}).running || null }); return run0.apply(this, arguments); };
        try { await B.c.pass(); } finally { FD.run = run0; }
        const j = B.c.state.jobs['osm:RS'] || {};
        const found3 = '<p class="muted">SCDB: файлы найдены (3), сборщик прочитает их в ближайшие минуты.</p>';
        ok(snaps.length === 8 && snaps.slice(0, 3).every((x) => x.n === 0) && snaps.slice(3).every((x) => x.n === 12 && x.eu && !x.running) && snaps[2].listed === 3 && snaps[2].line === found3 &&
            inRun.length === 1 && inRun[0].job === 'osm:RS' && /^[0-9a-f]{16}$/.test(String(inRun[0].running)) && j.fails === 1 && j.unfinished === 0,
            '15 B15 SCDB (3 files, 12 rows) copied during the 2nd of 8 five-minute Overpass tries: «файлы найдены (3)» at the 3rd, read and in europe before the 4th (the job still running: before, only after the pass); running on disk during the parse, gone after its step; the job ends as usual',
            JSON.stringify(snaps.map((x) => [x.n, x.listed, x.eu, x.line.slice(22, 60)])) + ' ' + JSON.stringify(inRun) + ' ' + JSON.stringify([j.fails, j.unfinished]));
        await srv.close(); await B.c.close(); await ovp.close();
    }
    // B16 a pass of three 40-minute jobs (tier 3, one try each): the set copied during the first, listed while its request
    // waits (the builder's 30 s timer: look), is read between the first and the second job (not inside the second: a
    // crash there would count as its cut try); without that listing, after the second
    for (const withLook of [true, false]) {
        const data = tmpDir(), cams = path.join(data, 'cams');
        let B = null;
        const seen = [], inRun = [];
        const ovp = await fakeServer(async (req, body) => {
            seen.push([ccOfQuery(body), srcN(cams)]);
            if (seen.length === 1) { copySet(cams, 9); if (withLook) await B.c.look(); }
            B.clock.now += 40 * 60000;
            return { status: 200, body: { elements: [AREA].concat(camNodes(2, 990000000 + seen.length * 10)) } };
        });
        writeIn(cams, 'settings.json', settingsFor(['AT', 'CZ', 'DK'], { sources: { rs_toll: false } }));
        B = await builder(cams, { endpoints: [ovp.base + '/api/interpreter'] });
        FD.run = async function () { const sj = outJ(cams, 'status.json') || {}; inRun.push(sj.job ? sj.job.key : null); return run0.apply(this, arguments); };
        try { await B.c.pass(); } finally { FD.run = run0; }
        const got = seen.map((x) => x[0] + ':' + x[1]).join(' ');
        if (withLook) {
            ok(got === 'AT:0 CZ:9 DK:9' && inRun.length === 1 && inRun[0] === null && B.c.state.files.scdb.state === 'ok',
                '15 B16 SCDB copied during the 1st of three 40-minute jobs, listed while its request waits (look): read between the 1st and the 2nd job (no job running), in the cache before the 2nd job\'s request', got + ' ' + JSON.stringify(inRun));
        } else {
            ok(got === 'AT:0 CZ:0 DK:9' && inRun.length === 1 && inRun[0] === null,
                '15 B16 ... with no listing during the request: seen between the 1st and the 2nd job, read between the 2nd and the 3rd (its listing the same 40 min later), not after the pass', got + ' ' + JSON.stringify(inRun));
        }
        await B.c.close(); await ovp.close();
    }
    // B19 a country in tiles (Sweden: four): the file step runs before a try while the job holds no tile's answer yet
    // (the 2nd try of its 1st tile), never once a tile's answer is on the heap (the parse of a set beside it could
    // exhaust the heap): a set copied during the 1st tile's good answer is read after the job, not before the 2nd tile
    for (const firstFails of [true, false]) {
        const data = tmpDir(), cams = path.join(data, 'cams');
        let B = null, n = 0;
        const seen = [], inRun = [];
        const ovp = await fakeServer(async (req, body) => {
            n++;
            seen.push((tileOfQuery(body) ? 't' : 'w') + ':' + srcN(cams));
            if (n === 1) { copySet(cams, 9); await B.c.look(); }
            B.clock.now += 5 * 60000;
            if (firstFails && n === 1) return OVP_BUSY;
            return { status: 200, body: { elements: [AREA].concat(camNodes(2, 993000000 + n * 10)) } };
        });
        writeIn(cams, 'settings.json', settingsFor(['SE'], { sources: { rs_toll: false } }));
        B = await builder(cams, { endpoints: [ovp.base + '/api/interpreter'] });
        FD.run = async function () { const sj = outJ(cams, 'status.json') || {}; inRun.push(sj.job ? sj.job.key + '#' + n : null); return run0.apply(this, arguments); };
        try { await B.c.pass(); } finally { FD.run = run0; }
        const got = seen.join(' '), tiles = (B.c.state.jobs['osm:SE'] || {}).tiles;
        if (firstFails) {
            ok(got === 't:0 t:9 t:9 t:9 t:9' && JSON.stringify(inRun) === JSON.stringify(['osm:SE#1']) && JSON.stringify(tiles) === JSON.stringify(['0', '1', '2', '3']),
                '15 B19 Sweden in four tiles, its 1st tile\'s 1st try busy, a set copied during it: read before that tile\'s 2nd try (the job holds no tile yet), in the cache for all four tiles',
                got + ' ' + JSON.stringify(inRun) + ' ' + JSON.stringify(tiles));
        } else {
            ok(got === 't:0 t:0 t:0 t:0' && JSON.stringify(inRun) === JSON.stringify([null]) && srcN(cams) === 9,
                '15 B19 ... a set copied during the 1st tile\'s good answer: not read before the 2nd, 3rd or 4th tile (a tile\'s answer on the heap), read after the job',
                got + ' ' + JSON.stringify(inRun) + ' ' + srcN(cams));
        }
        await B.c.close(); await ovp.close();
    }
    // B18 during a pass only a new set is read: a set in use is read again for the labels (OpenStreetMap moved by a
    // tenth) at the start of the next pass only, once, as before tail F1 (not after each job of a long pass)
    {
        const cams = path.join(tmpDir(), 'cams');
        copySet(cams, 6);
        let n = 0, B = null, phase = 'pass 1';
        const runs = [];
        const ovp = await fakeServer(async () => { n++; B.clock.now += 40 * 60000; return { status: 200, body: { elements: [AREA].concat(camNodes(150, 991000000 + n * 1000)) } }; });
        writeIn(cams, 'settings.json', settingsFor(['AT', 'CZ'], { sources: { rs_toll: false } }));
        B = await builder(cams, { endpoints: [ovp.base + '/api/interpreter'] });
        FD.run = async function () { runs.push([n, phase, B.c.state.job ? B.c.state.job.key : null]); return run0.apply(this, arguments); };
        try {
            await B.c.pass();
            B.clock.now += 30000;
            phase = 'pass 2';
            await B.c.pass();
        } finally { FD.run = run0; }
        ok(n === 2 && JSON.stringify(runs) === JSON.stringify([[1, 'pass 1', null], [2, 'pass 2', null]]) && srcN(cams) === 6,
            '15 B18 a set in use is not read again between the jobs when OpenStreetMap moved its labels (150 cameras a job): read once after the 1st job (new), again at the start of the next pass (the labels), never after the 2nd job',
            JSON.stringify(runs) + ' ' + n);
        await B.c.close(); await ovp.close();
    }
    // B17 a restart: the packs' lines of «Внимание» (a set refused over the car's cap, europe near it) are in the builder's
    // status from its start, also in a status.json it writes before its first publish (here: a file run at the start),
    // until that publish computes them again; what is not a set or a number is not taken
    {
        const data = tmpDir(), cams = path.join(data, 'cams');
        copySet(cams, 6);
        writeIn(cams, 'settings.json', settingsFor([]));
        const list = await FD.listing(path.join(cams, 'in'), 'scdb');
        fs.mkdirSync(path.join(cams, 'out'), { recursive: true });
        const over = { pl: { bytes: 2200000, count: 61000 }, Europe: { bytes: 2300000, count: 1 }, hr: { bytes: 'many', count: 5 } };
        fs.writeFileSync(path.join(cams, 'out', 'status.json'), JSON.stringify({ v: 1, jobs: {}, pub: {}, seed: '0123456789abcdef', files: { scdb: { seen: list.sig, seen_at: NOW0 - 3600000, listed: 1 } },
            pack_over: over, big: { bytes: 1600000, count: 150000 } }));
        const B = await builder(cams, {});
        const srv = await receiver(data);
        const atRun = [];
        FD.run = async function () {
            const sj = outJ(cams, 'status.json') || {};
            srv.clock.now = B.clock.now;
            const pg = (await page(srv)).text;
            atRun.push({ over: sj.pack_over, big: sj.big, pl: /<li>Пакет pl не собран: новый — 2\s149 КБ, 61\s000 камер, больше предела \(2\s048 КБ\)\.<\/li>/.test(pg), near: /<li>Пакет europe: 1,5 МБ, 150\s000 камер — близко к пределу машины/.test(pg) });
            return run0.apply(this, arguments);
        };
        try { await B.c.pass(); } finally { FD.run = run0; }
        const a = atRun[0] || {}, after = { over: B.c.state.pack_over, big: B.c.state.big };
        ok(atRun.length === 1 && JSON.stringify(a.over) === JSON.stringify({ pl: over.pl }) && a.big && a.big.count === 150000 && a.pl && a.near && after.over === null && after.big === null && srcN(cams) === 6,
            '15 B17 a restart: pack_over and big from the last status.json in the builder\'s first writes (the page shows «Пакет pl не собран», «близко к пределу машины» from the start: tail F5), only sets and numbers; the first publish computes them again',
            JSON.stringify([a, after]).slice(0, 400));
        await srv.close(); await B.c.close();
    }
}

/**
 * B20 the country rule changed (country.js RULE; a status.json of 0.33.3 or older has none): the set in use is read
 * again at the first pass and taken once without the guards. The state 0.33.3 left on the server, invented: rule 1 gave
 * Slovakia 70 rows that lie in Czechia (before Czechia had OpenStreetMap labels), then held Slovakia's drop to its own
 * 30 when they came; Serbia's base held by the country guard. After the pass: Slovakia's 30 taken, its hold and held
 * file gone, its country guard not fired (the rule moved it); Serbia's old hold gone (country holds live in memory) and
 * judged again at the first pass's rebuild (held anew: the rule did not move it); one log line, «Правило стран
 * обновлено» on /cams for 3 days; the guards as before at the next change.
 */
async function checkFilesRule() {
    const data = tmpDir(), cams = path.join(data, 'cams');
    const pdir = path.join(cams, 'in', 'paid', 'scdb');
    fs.mkdirSync(pdir, { recursive: true });
    const day0 = NOW0 - 2 * 86400000;
    const pSK = [48.80, 17.80];
    const sk = Array.from({ length: 30 }, (x, i) => G.dest(pSK[0], pSK[1], 120, i * 150));
    const cz = Array.from({ length: 70 }, (x, i) => G.dest(pSK[0], pSK[1], 305 + (i % 7) * 5, 12000 + Math.floor(i / 7) * 600));
    const rs = Array.from({ length: 30 }, (x, i) => at(Math.floor(i / 6) * 1500, (i % 6) * 1500));
    const setOf = (nSk) => sk.slice(0, nSk).map((q, i) => asc(q, 4000 + i)).concat(cz.map((q, i) => asc(q, 5000 + i)), rs.map((q, i) => asc(q, 6000 + i))).join('\n');
    const put = (nSk, mt) => { const f = path.join(pdir, 'SCDB_Speed_50.asc'); fs.writeFileSync(f, setOf(nSk)); fs.utimesSync(f, new Date(mt), new Date(mt)); };
    put(30, day0);
    writeIn(cams, 'settings.json', settingsFor([]));
    let B = await builder(cams, {});
    await B.c.pass();
    B.clock.now += 31000;
    await B.c.pass();
    const n0 = (cc) => { const c = outGz(cams, 'src', 'scdb', cc + '.json.gz'); return c ? c.count : -1; };
    const premise = sk.every((q) => CO.inside('SK', q[0], q[1])) && cz.every((q) => CO.inside('CZ', q[0], q[1]) && S.candidates(q[0], q[1]).indexOf('SK') >= 0);
    const st1 = outJ(cams, 'status.json');
    ok(premise && n0('SK') === 30 && n0('CZ') === 70 && n0('RS') === 30 && st1.files.scdb.rule === CO.RULE && CO.RULE === 2 && st1.country_rule === null && !B.lines.some((l) => /"ev":"country_rule"/.test(l)) &&
        st1.files.scdb.stats && !('far' in st1.files.scdb.stats),
        '15 B20 a first set under the new rule: Slovakia 30, the 70 rows in Czechia CZ, Serbia 30; files.scdb.rule = 2, nothing to take over (no country_rule); the stats without rule 1\'s far',
        [n0('SK'), n0('CZ'), n0('RS'), st1.files.scdb.rule, st1.country_rule, Object.keys(st1.files.scdb.stats || {}).join('/')].join(' '));
    const now1 = B.clock.now;
    await B.c.close();
    // what 0.33.3 left: no rule; Slovakia's cache with the 70 Czech rows, its drop to 30 held; Serbia held whole
    const s = outJ(cams, 'status.json');
    delete s.files.scdb.rule;
    const skC = outGz(cams, 'src', 'scdb', 'SK.json.gz'), czC = outGz(cams, 'src', 'scdb', 'CZ.json.gz');
    if (!skC || !czC || !s.jobs['scdb:SK']) { ok(false, '15 B20 the first set has no Slovakia or Czechia: the rest skipped'); return; }
    const old = skC.records.concat(czC.records.map((r) => Object.assign({}, r, { country: 'SK' })));
    fs.writeFileSync(path.join(cams, 'out', 'src', 'scdb', 'SK.json.gz'), zlib.gzipSync(JSON.stringify(Object.assign({}, skC, { count: old.length, records: old }))));
    fs.mkdirSync(path.join(cams, 'out', 'held', 'scdb'), { recursive: true });
    const heldId = 'scdb-sk-' + (now1 - 5000);
    fs.writeFileSync(path.join(cams, 'out', 'held', 'scdb', 'SK.json.gz'), zlib.gzipSync(JSON.stringify({ v: 1, id: heldId, source: 'scdb', cc: 'SK', at: now1 - 5000, count: 30, prev: 100, records: skC.records })));
    Object.assign(s.jobs['scdb:SK'], { count: 100, held: { id: heldId, count: 30, prev: 100, at: now1 - 5000, hash: s.files.scdb.hashes.SK } });
    s.pub.SK = Object.assign({}, s.pub.SK, { n: 100 });
    s.pub.RS = Object.assign({}, s.pub.RS, { n: 100 });
    const rsHeld = 'country-rs-' + (now1 - 4000);
    s.country_held = { RS: { id: rsHeld, count: 30, prev: 100, at: now1 - 4000 } };
    fs.writeFileSync(path.join(cams, 'out', 'status.json'), JSON.stringify(s));
    // the update: the builder started again
    B = await builder(cams, { now: now1 + 60000 });
    await B.c.pass();
    const st2 = outJ(cams, 'status.json');
    const ruleLines = B.lines.filter((l) => /"ev":"country_rule"/.test(l)).map((l) => JSON.parse(l));
    const rl = ruleLines[0] || {};
    ok(n0('SK') === 30 && !st2.jobs['scdb:SK'].held && !fs.existsSync(path.join(cams, 'out', 'held', 'scdb', 'SK.json.gz')) && st2.pub.SK.n === 30 && !st2.country_held.SK &&
        st2.files.scdb.rule === CO.RULE && st2.country_rule && st2.country_rule.v === CO.RULE && st2.country_rule.moved.join() === 'SK' && st2.country_rule.dropped === 1 &&
        ruleLines.length === 1 && rl.source === 'scdb' && rl.version === CO.RULE && rl.n === 1 && rl.removed === 1,
        '15 B20 after the update, at the first pass: the set read again; Slovakia\'s 30 taken without «Принять новое» (100 -> 30: neither the source nor the country guard holds), its held file gone; one log line (country_rule, n 1, removed 1)',
        JSON.stringify([n0('SK'), st2.jobs['scdb:SK'].held, st2.pub.SK, st2.country_rule, ruleLines.length]));
    const hr = st2.country_held.RS;
    ok(hr && hr.id !== rsHeld && hr.count === 30 && hr.prev === 100 && n0('RS') === 30,
        '15 B20 ... a country hold of the old rule goes; Serbia, which the rule did not move, is judged again by the country guard: held anew (30 of 100)', JSON.stringify(hr));
    const srv = await receiver(data);
    srv.clock.now = B.clock.now;
    const pg = (await page(srv)).text;
    srv.clock.now = B.clock.now + 3 * 86400000 + 60000;
    const pgLate = (await page(srv)).text;
    // a server the rule moved nothing on and held nothing of: the line without the countries and without «снято»
    const sNone = outJ(cams, 'status.json');
    sNone.country_rule = { v: CO.RULE, at: B.clock.now, moved: [], dropped: 0 };
    fs.writeFileSync(path.join(cams, 'out', 'status.json'), JSON.stringify(sNone));
    srv.clock.now = B.clock.now + 60000;
    const pgNone = (await page(srv)).text;
    fs.writeFileSync(path.join(cams, 'out', 'status.json'), JSON.stringify(st2));
    await srv.close();
    const noteNone = (pgNone.match(/<p class="muted">Правило стран обновлено: [^<]*<\/p>/) || [''])[0];
    ok(/теперь определяют границы стран, а не ближайшая камера OSM \(\d\d\.\d\d \d\d:\d\d\)\.<\/p>$/.test(noteNone) && noteNone.indexOf('снято') < 0 && noteNone.indexOf('Пересчитаны') < 0,
        '15 B20 /cams: a new rule that moved no country and removed no hold: «Правило стран обновлено: …» alone, never «Задержанное по старому правилу снято»', noteNone || pgNone.slice(0, 200));
    const note = (pg.match(/<p class="muted">Правило стран обновлено: [^<]*<\/p>/) || [''])[0];
    ok(/страну камер из файлов \(SCDB\) теперь определяют границы стран, а не ближайшая камера OSM \(\d\d\.\d\d \d\d:\d\d\)\. Пересчитаны без «Принять новое»: Словакия\. Задержанное по старому правилу снято\./.test(note) &&
        pg.indexOf('value="' + heldId + '"') < 0 && pg.indexOf('Сербия целиком: было 100, после сборки 30') >= 0 && pgLate.indexOf('Правило стран обновлено') < 0,
        '15 B20 /cams: «Правило стран обновлено: …» once (Slovakia named), no «Принять новое» of the old hold, Serbia\'s new hold shown; 3 days later the line is gone', note || pg.slice(0, 200));
    // the next day's read: the rule taken already, nothing again; then a real drop of Slovakia: held as ever
    B.clock.now += 86400000 + 60000;
    await B.c.pass();
    const again = B.lines.filter((l) => /"ev":"country_rule"/.test(l)).length;
    put(10, day0 + 86400000);
    B.clock.now += 1000;
    await B.c.pass();
    B.clock.now += 31000;
    await B.c.pass();
    const st3 = outJ(cams, 'status.json');
    const hs = st3.jobs['scdb:SK'].held;
    ok(again === 1 && st2.country_rule && st3.country_rule && st3.country_rule.at === st2.country_rule.at && hs && hs.count === 10 && hs.prev === 30 && n0('SK') === 30,
        '15 B20 ... the next day\'s read of the set: no second take-over; a new set with Slovakia down to 10 of 30: held by the shrink guard as before', JSON.stringify([again, hs]));
    await B.c.close();
}

/**
 * B21 a new country rule takes without the guards only the set the old rule took, with about the cameras the caches hold
 * (invented Serbian rows; status.json of 0.33.3: no files.scdb.rule): A a hold over a cut copy (5 rows and half a line
 * of 30) stays; B a cut copy that came with the update, C one copied after a start with SCDB off: held; D a set that
 * fails (over the budget) while the rule waits: read once, not at every pass; E borders.json unread: the caches stay,
 * /cams names the file, read again once after a restart.
 */
async function checkFilesRuleGuards() {
    const rs = (n) => Array.from({ length: n }, (x, i) => asc(at(Math.floor(i / 6) * 1500, (i % 6) * 1500), 6000 + i)).join('\n');
    const mk = (extra) => { const data = tmpDir(), cams = path.join(data, 'cams'); const pdir = path.join(cams, 'in', 'paid', 'scdb'); fs.mkdirSync(pdir, { recursive: true }); writeIn(cams, 'settings.json', settingsFor([], extra)); return { data, cams, pdir }; };
    const put = (pdir, text, mt) => { const f = path.join(pdir, 'SCDB_Speed_50.asc'); fs.writeFileSync(f, text); fs.utimesSync(f, new Date(mt), new Date(mt)); };
    const day0 = NOW0 - 2 * 86400000;
    const cut = rs(5) + '\n20.61';
    const n0 = (cams) => { const c = outGz(cams, 'src', 'scdb', 'RS.json.gz'); return c ? c.count : -1; };
    const db = (cams) => { const c = outGz(cams, 'db', 'RS.json.gz'); return c ? c.records.length : -1; };
    const twice = async (B) => { await B.c.pass(); B.clock.now += 31000; await B.c.pass(); };
    // 30 rows taken, then status.json as 0.33.3 left it (no rule)
    const start = async (w) => {
        put(w.pdir, rs(30), day0);
        const B = await builder(w.cams, {});
        await twice(B);
        return B;
    };
    const asOld = async (B, w) => { const t = B.clock.now; await B.c.close(); const s = outJ(w.cams, 'status.json'); delete s.files.scdb.rule; fs.writeFileSync(path.join(w.cams, 'out', 'status.json'), JSON.stringify(s)); return t; };
    const ruleLine = (B) => B.lines.filter((l) => /"ev":"country_rule"/.test(l)).map((l) => JSON.parse(l));
    // A
    const wA = mk();
    let B = await start(wA);
    put(wA.pdir, cut, day0 + 3600000);
    B.clock.now += 1000;
    await twice(B);
    const heldA0 = outJ(wA.cams, 'status.json').jobs['scdb:RS'].held;
    let t = await asOld(B, wA);
    B = await builder(wA.cams, { now: t + 60000 });
    await B.c.pass();
    const sA = outJ(wA.cams, 'status.json');
    const rA = ruleLine(B);
    const A = { n: n0(wA.cams), db: db(wA.cams), held: sA.jobs['scdb:RS'].held, cr: sA.country_rule, rule: sA.files.scdb.rule, line: rA[0] };
    const srvA = await receiver(wA.data);
    srvA.clock.now = B.clock.now;
    const pgA = (await page(srvA)).text;
    await srvA.close();
    await B.c.close();
    ok(heldA0 && heldA0.count === 5 && heldA0.prev === 30 && A.n === 30 && A.db === 30 && A.held && A.held.count === 5 && A.held.prev === 30 && A.cr && A.cr.guarded === 'short' && A.cr.moved.length === 0 &&
        A.cr.dropped === 0 && A.rule === CO.RULE && rA.length === 1 && A.line.reason === 'short' && A.line.n === 0 &&
        /Правило стран обновлено: [^<]*В наборе намного меньше камер, чем в базе, — взят с обычными проверками: уменьшения ждут «Принять новое»\./.test(pgA) && pgA.indexOf('было 30, пришло 5 — новое не принято') >= 0,
        '15 B21 A a cut copy (5 of 30 rows) held under the old rule; the update: the set read again, 5 rows under 0.7 of the 30 the caches hold: taken with the guards, the hold stays (30 in the base), ' +
        'country_rule guarded short, /cams says why', JSON.stringify(A));
    // B
    const wB = mk();
    B = await start(wB);
    t = await asOld(B, wB);
    put(wB.pdir, cut, day0 + 3600000);
    B = await builder(wB.cams, { now: t + 60000 });
    await twice(B);
    const sB = outJ(wB.cams, 'status.json');
    const Bx = { n: n0(wB.cams), db: db(wB.cams), held: sB.jobs['scdb:RS'].held, cr: sB.country_rule, rule: sB.files.scdb.rule };
    const srvB = await receiver(wB.data);
    srvB.clock.now = B.clock.now;
    const pgB = (await page(srvB)).text;
    await srvB.close();
    await B.c.close();
    ok(Bx.n === 30 && Bx.db === 30 && Bx.held && Bx.held.count === 5 && Bx.held.prev === 30 && Bx.cr && Bx.cr.guarded === 'new_set' && Bx.rule === CO.RULE &&
        /Набор файлов новый — взят с обычными проверками: уменьшения ждут «Принять новое»\./.test(pgB),
        '15 B21 B a cut copy that came with the update (a new set, not the one the old rule took): taken with the guards, held (30 in the base); country_rule guarded new_set', JSON.stringify(Bx));
    // C
    const wC = mk();
    B = await start(wC);
    t = await asOld(B, wC);
    writeIn(wC.cams, 'settings.json', settingsFor([], { sources: { scdb: false } }));
    B = await builder(wC.cams, { now: t + 60000 });
    await twice(B);
    const ruleOff = outJ(wC.cams, 'status.json').files.scdb.rule;
    put(wC.pdir, cut, B.clock.now - 3600000);
    writeIn(wC.cams, 'settings.json', settingsFor([]));
    B.clock.now += 1000;
    await twice(B);
    B.clock.now += 31000;
    await B.c.pass();
    const sC = outJ(wC.cams, 'status.json');
    const Cx = { off: ruleOff, n: n0(wC.cams), db: db(wC.cams), held: sC.jobs['scdb:RS'].held, cr: sC.country_rule, rule: sC.files.scdb.rule };
    await B.c.close();
    ok(Cx.off === undefined && Cx.n === 30 && Cx.db === 30 && Cx.held && Cx.held.count === 5 && Cx.cr && Cx.cr.guarded === 'new_set' && Cx.rule === CO.RULE,
        '15 B21 C SCDB off at the update (the rule waits), a cut copy and the tick later: taken with the guards, held', JSON.stringify(Cx));
    // D
    const wD = mk();
    B = await start(wD);
    t = await asOld(B, wD);
    put(wD.pdir, rs(40), day0 + 3600000);
    B = await builder(wD.cams, { now: t + 60000, over: { fileBudget: { keptMax: 35, ccMax: 35 } } });
    for (let i = 0; i < 6; i++) { await B.c.pass(); B.clock.now += 31000; }
    const runsD = B.lines.filter((l) => /"ev":"files"/.test(l)).map((l) => JSON.parse(l)).map((l) => l.status + ':' + (l.code || ''));
    const sD = outJ(wD.cams, 'status.json');
    await B.c.close();
    ok(runsD.join() === 'error:too_big' && sD.files.scdb.err === 'too_big' && sD.files.scdb.rule === undefined && n0(wD.cams) === 30,
        '15 B21 D a set over the budget while the rule waits: read once in 6 passes (not every 30 s), the rule still waiting, the caches as they were', JSON.stringify([runsD, sD.files.scdb.err, sD.files.scdb.rule]));
    // E
    const wE = mk();
    B = await start(wE);
    const assign0 = CO.assign;
    CO.assign = () => { throw Object.assign(new Error('borders.json'), { code: 'borders' }); };
    let Ex;
    try {
        put(wE.pdir, rs(28), day0 + 3600000);
        B.clock.now += 1000;
        await twice(B);
        for (let i = 0; i < 3; i++) { B.clock.now += 31000; await B.c.pass(); }
        const runs1 = B.lines.filter((l) => /"ev":"files"/.test(l) && /"code":"borders"/.test(l)).length;
        const sE = outJ(wE.cams, 'status.json');
        const srvE = await receiver(wE.data);
        srvE.clock.now = B.clock.now;
        const pgE = (await page(srvE)).text;
        await srvE.close();
        const tE = B.clock.now;
        await B.c.close();
        B = await builder(wE.cams, { now: tE + 60000 });
        await B.c.pass();
        B.clock.now += 31000;
        await B.c.pass();
        const runs2 = B.lines.filter((l) => /"ev":"files"/.test(l) && /"code":"borders"/.test(l)).length;
        Ex = { runs1, runs2, err: sE.files.scdb.err, n: n0(wE.cams), used: sE.files.scdb.used,
            page: /SCDB: на сервере повреждён или не найден файл границ стран \(server\/cams\/borders\.json\): набор не взят, работает прежняя база\. Обновите сервер заново \(README, «Обновление»\)\./.test(pgE) };
    } finally { CO.assign = assign0; }
    await B.c.close();
    ok(Ex.runs1 === 1 && Ex.runs2 === 1 && Ex.err === 'borders' && Ex.n === 30 && Ex.used === true && Ex.page,
        '15 B21 E borders.json unread: the run not taken (the 30 rows stay in use), /cams names the server\'s file; read once a process, again once after a restart', JSON.stringify(Ex));
}

/**
 * B22 a new country rule without the guards, but not over what the files lost or what changed while they were read
 * (invented Serbian and Hungarian rows; status.json of 0.33.3: no files.scdb.rule): A a hold over a cut file of one
 * country (Hungary 25 -> 0, a fifth of the set: the total keeps 0.7) stays while a hold the rule caused (Montenegro's
 * cache of rows that lie in Serbia) goes; B a cache that cannot be written (the disk full) while the rule waits: the
 * set read once, not at every pass, /cams says so, read again once after a restart; C a copy that lands between the
 * listing and the read (same size, another mtime) and D a re-copy of the same file during the read (a cut read, the
 * listing the same after it): taken with the guards.
 */
async function checkFilesRuleCuts() {
    const FSA = require(path.join(ROOT, 'server', 'cams', 'fsafe.js'));
    const HU0 = [47.0, 19.5];
    const hu = Array.from({ length: 25 }, (x, i) => G.dest(HU0[0], HU0[1], 90, i * 400).map(G.r6));
    const rsRows = (n) => Array.from({ length: n }, (x, i) => asc(at(Math.floor(i / 10) * 1500, (i % 10) * 1500), 6000 + i));
    const huRows = (n) => hu.slice(0, n).map((q, i) => asc(q, 8000 + i));
    const full = rsRows(100).concat(huRows(25)).join('\n');
    const cut = rsRows(100).concat(huRows(5)).join('\n');
    const mk = () => { const data = tmpDir(), cams = path.join(data, 'cams'); const pdir = path.join(cams, 'in', 'paid', 'scdb'); fs.mkdirSync(pdir, { recursive: true }); writeIn(cams, 'settings.json', settingsFor([])); return { data, cams, pdir }; };
    const file = (w) => path.join(w.pdir, 'SCDB_Speed_50.asc');
    const put = (w, text, mt) => { fs.writeFileSync(file(w), text); fs.utimesSync(file(w), new Date(mt), new Date(mt)); };
    const day0 = NOW0 - 2 * 86400000;
    const cnt = (cams, cc) => { const c = outGz(cams, 'src', 'scdb', cc + '.json.gz'); return c ? c.count : -1; };
    const dbN = (cams, cc) => { const c = outGz(cams, 'db', cc + '.json.gz'); return c ? c.records.filter((r) => (r.src || []).some((s) => s.source === 'scdb')).length : -1; };
    const twice = async (B) => { await B.c.pass(); B.clock.now += 31000; await B.c.pass(); };
    const asOld = async (B, w, edit) => { const t = B.clock.now; await B.c.close(); const s = outJ(w.cams, 'status.json'); delete s.files.scdb.rule; if (edit) edit(s, t); fs.writeFileSync(path.join(w.cams, 'out', 'status.json'), JSON.stringify(s)); return t; };
    const start = async (w) => { put(w, full, day0); const B = await builder(w.cams, {}); await twice(B); return B; };
    const premise = hu.every((q) => CO.inside('HU', q[0], q[1]));
    // A
    const wA = mk();
    let B = await start(wA);
    const fullA = [cnt(wA.cams, 'RS'), cnt(wA.cams, 'HU'), dbN(wA.cams, 'HU')];
    put(wA, rsRows(100).join('\n'), day0 + 3600000);             // Hungary's rows cut away (a broken copy): held
    B.clock.now += 1000;
    await twice(B);
    const heldA0 = outJ(wA.cams, 'status.json').jobs['scdb:HU'].held;
    const rsC = outGz(wA.cams, 'src', 'scdb', 'RS.json.gz');
    let t = await asOld(B, wA, (s, t0) => {
        // the old rule gave Montenegro 30 of the rows that lie in Serbia, then held its drop to 0 when they went
        const me = rsC.records.slice(0, 30).map((r) => Object.assign({}, r, { country: 'ME' }));
        fs.writeFileSync(path.join(wA.cams, 'out', 'src', 'scdb', 'ME.json.gz'), zlib.gzipSync(JSON.stringify(Object.assign({}, rsC, { cc: 'ME', count: 30, records: me }))));
        fs.mkdirSync(path.join(wA.cams, 'out', 'held', 'scdb'), { recursive: true });
        fs.writeFileSync(path.join(wA.cams, 'out', 'held', 'scdb', 'ME.json.gz'), zlib.gzipSync(JSON.stringify({ v: 1, id: 'scdb-me-' + (t0 - 5000), source: 'scdb', cc: 'ME', at: t0 - 5000, count: 0, prev: 30, records: [] })));
        s.jobs['scdb:ME'] = { source: 'scdb', cc: 'ME', count: 30, last_ok: t0 - 9000, held: { id: 'scdb-me-' + (t0 - 5000), count: 0, prev: 30, at: t0 - 5000, hash: 'x' } };
    });
    B = await builder(wA.cams, { now: t + 60000 });
    await B.c.pass();
    const sA = outJ(wA.cams, 'status.json');
    const lA = B.lines.filter((l) => /"ev":"country_rule"/.test(l)).map((l) => JSON.parse(l));
    const A = { full: fullA, held0: heldA0, hu: cnt(wA.cams, 'HU'), huHeld: sA.jobs['scdb:HU'].held, huFile: fs.existsSync(path.join(wA.cams, 'out', 'held', 'scdb', 'HU.json.gz')), huDb: dbN(wA.cams, 'HU'),
        pubHU: sA.pub.HU && sA.pub.HU.n, chHU: sA.country_held.HU || null, me: cnt(wA.cams, 'ME'), meHeld: sA.jobs['scdb:ME'].held, meFile: fs.existsSync(path.join(wA.cams, 'out', 'held', 'scdb', 'ME.json.gz')),
        cr: sA.country_rule, line: lA[0] };
    const srvA = await receiver(wA.data);
    srvA.clock.now = B.clock.now;
    const pgA = (await page(srvA)).text;
    await srvA.close();
    await B.c.close();
    ok(premise && A.full.join() === '100,25,25' && A.held0 && A.held0.count === 0 && A.held0.prev === 25 && A.hu === 25 && A.huHeld && A.huHeld.count === 0 && A.huHeld.prev === 25 && A.huFile && A.huDb === 25 &&
        A.pubHU === 25 && !A.chHU && A.me === 0 && !A.meHeld && !A.meFile && A.cr && A.cr.guarded === null && A.cr.moved.join() === 'ME' && A.cr.dropped === 1 && A.cr.kept.join() === 'HU' &&
        lA.length === 1 && A.line.kept === 1 && A.line.removed === 1 && !('reason' in A.line),
        '15 B22 A the update over a hold of a cut file (Hungary 25 -> 0, the set keeps 100 of the 125 cameras the caches hold): Hungary\'s hold stays (25 in the base, its held file), ' +
        'Montenegro\'s hold of rows that lie in Serbia goes (the rule moved them); country_rule kept HU, one log line (kept 1)', JSON.stringify(A));
    const noteA = (pgA.match(/<p class="muted">Правило стран обновлено: [^<]*<\/p>/) || [''])[0];
    ok(/Пересчитаны без «Принять новое»: Черногория\. Задержанное по старому правилу снято\. Задержанное осталось: Венгрия — в файлах нет большей части прежних камер\.<\/p>$/.test(noteA) &&
        pgA.indexOf('Источник scdb, Венгрия: было 25, пришло 0 — новое не принято.') >= 0 && pgA.indexOf('Черногория: было') < 0,
        '15 B22 A /cams: «Задержанное осталось: Венгрия — …» in the rule\'s line, Hungary\'s «Принять новое» still there, Montenegro\'s gone', noteA || pgA.slice(0, 200));
    // B
    const wB = mk();
    B = await start(wB);
    t = await asOld(B, wB, (s) => { s.files.scdb.hashes = {}; });   // the old rule's records differ (as on a server)
    const gz0 = FSA.writeGzJson;
    const run0 = FD.run;
    let runs = 0, Bx;
    FSA.writeGzJson = async function (f) {
        if (/[\\/]out[\\/]src[\\/]scdb[\\/]RS\.json\.gz$/.test(String(f))) throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
        return gz0.apply(this, arguments);
    };
    FD.run = async function () { runs++; return run0.apply(this, arguments); };
    try {
        B = await builder(wB.cams, { now: t + 60000 });
        for (let i = 0; i < 6; i++) { await B.c.pass(); B.clock.now += 31000; }
        const s1 = outJ(wB.cams, 'status.json');
        const fl = B.lines.filter((l) => /"ev":"files"/.test(l)).map((l) => JSON.parse(l));
        const passErr = B.lines.filter((l) => /"ev":"cams_pass"/.test(l)).length;
        const srvB = await receiver(wB.data);
        srvB.clock.now = B.clock.now;
        const pgB = (await page(srvB)).text;
        await srvB.close();
        const tB = B.clock.now;
        await B.c.close();
        FSA.writeGzJson = gz0;                                   // the owner frees the disk and restarts
        const runs1 = runs;
        B = await builder(wB.cams, { now: tB + 60000 });
        await B.c.pass();
        B.clock.now += 31000;
        await B.c.pass();
        const s2 = outJ(wB.cams, 'status.json');
        Bx = { runs1, runs2: runs - runs1, passErr, files: fl.map((l) => l.status + ':' + (l.code || '') + ':' + (l.why || '')), err1: s1.files.scdb.err, state1: s1.files.scdb.state, rule1: s1.files.scdb.rule,
            hu1: s1.jobs['scdb:HU'] && s1.jobs['scdb:HU'].count, err2: s2.files.scdb.err, rule2: s2.files.scdb.rule, cr2: s2.country_rule, rs: cnt(wB.cams, 'RS'), hu: cnt(wB.cams, 'HU'),
            page: pgB.indexOf('SCDB: набор взят не весь — не удалось записать в data/cams (кончилось место на диске или нет прав). Ещё попытка — через сутки, с новыми файлами или после docker compose restart cams.') >= 0 };
    } finally { FSA.writeGzJson = gz0; FD.run = run0; }
    await B.c.close();
    ok(Bx.runs1 === 1 && Bx.passErr === 0 && Bx.files.join() === 'error:write:ENOSPC' && Bx.err1 === 'write' && Bx.state1 === 'error' && Bx.rule1 === undefined && Bx.hu1 === 25 && Bx.page &&
        Bx.runs2 === 1 && Bx.err2 === null && Bx.rule2 === CO.RULE && Bx.cr2 && Bx.cr2.guarded === null && Bx.cr2.moved.indexOf('HU') >= 0 && Bx.cr2.moved.indexOf('RS') >= 0 && Bx.rs === 100 && Bx.hu === 25,
        '15 B22 B a cache not written (ENOSPC) while the rule waits: read once in 6 passes (not every 30 s), files.scdb.err write, /cams says so; after a restart read once more and the rule taken (Hungary taken again)', JSON.stringify(Bx));
    // C and D: a copy during the read of the rule's take
    const during = async (cutWith, after) => {
        const w = mk();
        let b = await start(w);
        const t2 = await asOld(b, w, (s) => { s.files.scdb.hashes = {}; });
        let once = false;
        FD.run = async function () {
            if (once) return run0.apply(this, arguments);
            once = true;
            fs.writeFileSync(file(w), cutWith);
            const res = await run0.apply(this, arguments);
            if (after) after(w);
            return res;
        };
        let X;
        try {
            b = await builder(w.cams, { now: t2 + 60000 });
            await b.c.pass();
            const s = outJ(w.cams, 'status.json');
            X = { hu: cnt(w.cams, 'HU'), held: s.jobs['scdb:HU'].held, huDb: dbN(w.cams, 'HU'), cr: s.country_rule, rule: s.files.scdb.rule };
        } finally { FD.run = run0; }
        await b.c.close();
        return X;
    };
    const padded = cut + '\n'.repeat(full.length - cut.length);
    const Cx = await during(padded, null);
    ok(padded.length === full.length && Cx.hu === 25 && Cx.held && Cx.held.count === 5 && Cx.held.prev === 25 && Cx.huDb === 25 && Cx.cr && Cx.cr.guarded === 'new_set' && Cx.cr.moved.length === 0 && Cx.rule === CO.RULE,
        '15 B22 C a copy of the same size that lands between the listing and the read of the rule\'s take (Hungary 25 -> 5): the listing after the read differs, taken with the guards, held (25 in the base)', JSON.stringify(Cx));
    const Dx = await during(cut, (w) => put(w, full, day0));
    ok(Dx.hu === 25 && Dx.held && Dx.held.count === 5 && Dx.held.prev === 25 && Dx.huDb === 25 && Dx.cr && Dx.cr.guarded === 'new_set' && Dx.rule === CO.RULE,
        '15 B22 D the same file copied again during the read (cut when read, the listing the same after it): a file read with another size than listed, taken with the guards, held', JSON.stringify(Dx));
}

/** World of B: synthetic OSM caches (labels) and SCDB files in data/cams, the builder and the receiver over them. */
async function checkFilesBuilder() {
    const data = tmpDir();
    const cams = path.join(data, 'cams');
    const pdir = path.join(cams, 'in', 'paid', 'scdb');
    fs.mkdirSync(pdir, { recursive: true });
    fs.mkdirSync(path.join(cams, 'in', 'paid', '.scdb-new'), { recursive: true });
    // labels: an invented OpenStreetMap of the grid (40 cameras) and one camera in Hungary near the Serbian border
    const osmRecs = Array.from({ length: 40 }, (x, i) => { const p = at(20000 + Math.floor(i / 8) * 1000, (i % 8) * 1000); return rec({ id: 'osm:n' + (7000 + i), ref: 'n' + (7000 + i), lat: p[0], lon: p[1], bearing: 90, maxspeed: 60, road: null }); });
    const huCam = G.dest(46.10, 19.80, 90, 20);
    fs.mkdirSync(path.join(cams, 'out', 'src', 'osm'), { recursive: true });
    // and a second node of one camera 6 m from the second one (one source twice: one camera in the builder's base)
    const osmTwin = rec(Object.assign({ id: 'osm:n7999', ref: 'n7999', bearing: 95, maxspeed: 60, road: null }, mv(osmRecs[1], 0, 6)));
    fs.writeFileSync(path.join(cams, 'out', 'src', 'osm', 'RS.json.gz'), zlib.gzipSync(JSON.stringify({ v: 1, source: 'osm', cc: 'RS', at: NOW0, count: 41, records: osmRecs.concat([osmTwin]) })));
    fs.writeFileSync(path.join(cams, 'out', 'src', 'osm', 'HU.json.gz'), zlib.gzipSync(JSON.stringify({ v: 1, source: 'osm', cc: 'HU', at: NOW0, count: 1,
        records: [rec({ id: 'osm:n8000', ref: 'n8000', lat: G.r6(huCam[0]), lon: G.r6(huCam[1]), country: 'HU', maxspeed: 50 })] })));
    // the files: 30 Speed_50 points (one 40 m from an OSM camera), a red light, a section, a Tunnel row, junk around them
    const spd = Array.from({ length: 30 }, (x, i) => asc(i === 0 ? [mv(osmRecs[0], 0, 40).lat, mv(osmRecs[0], 0, 40).lon] : at(Math.floor(i / 6) * 1500, 500 + (i % 6) * 1500), i + 1)).join('\n');
    const files = {
        'SCDB_Speed_50.asc': spd, 'SCDB_Redlight_60.asc': asc(at(9000, 9000), 31), 'SCDB_Section_80.asc': asc(at(-5000, 0), 32), 'SCDB_Section_End.asc': asc(at(-5000, 4000), secId(32, 1)),
        'SCDB_Tunnel.asc': asc(at(1000, 500), 2), 'SCDB_Foo.asc': asc(at(0, 0), 900), 'x.txt': 'hello', 'SCDB_Speed_50.bmp': 'BM'
    };
    const day0 = NOW0 - 2 * 86400000;
    const writeFiles = (fl, mt) => Object.keys(fl).forEach((n) => { fs.writeFileSync(path.join(pdir, n), fl[n]); fs.utimesSync(path.join(pdir, n), new Date(mt || day0), new Date(mt || day0)); });
    writeFiles(files);
    fs.writeFileSync(path.join(cams, 'in', 'paid', '.scdb-new', 'SCDB_Speed_90.asc'), asc(at(11000, 11000), 999));
    writeIn(cams, 'settings.json', settingsFor([]));
    writeIn(cams, 'manual.json', { v: 1, items: [{ id: 'abcdef000002', type: 'fixed', lat: 46.1, lon: 19.8, maxspeed: 0, bearing: null, bidir: false, cc: 'RS', note: '', at: NOW0 }] });
    const fuse0 = FUSE.hits.length;
    const B = await builder(cams, {});
    const pass = async (ms) => { B.clock.now += ms || 30000; await B.c.pass(); };
    const srcF = (cc) => path.join(cams, 'out', 'src', 'scdb', cc + '.json.gz');
    await B.c.pass();
    const notYet = !fs.existsSync(srcF('RS'));
    // F1b: after the first pass (the set listed, not settled yet) /cams says the files were found, with their count
    const srv0 = await receiver(data);
    srv0.clock.now = B.clock.now;
    const pg0 = (await page(srv0)).text;
    await srv0.close();
    ok(notYet && outJ(cams, 'status.json').files.scdb.state === 'wait' && pg0.indexOf('<p class="muted">SCDB: файлы найдены (5), сборщик прочитает их в ближайшие минуты.</p>') >= 0 && pg0.indexOf('файлов нет') < 0,
        '15 R1 the first pass after a start lists the set (not read yet): /cams says «SCDB: файлы найдены (5), сборщик прочитает их в ближайшие минуты», never «файлов нет» (tail F1b)', (pg0.match(/<p class="muted">SCDB: [^<]*/) || [''])[0]);
    await pass();
    const cRS = outGz(cams, 'src', 'scdb', 'RS.json.gz');
    const eu = packOf(cams, 'europe');
    const st = () => outJ(cams, 'status.json');
    const ids = cRS ? cRS.records.map((x) => x.id) : [];
    ok(notYet && cRS && cRS.count === 32 && ids.indexOf('scdb:32-1') >= 0 && ids.indexOf('scdb:999') < 0 && ids.indexOf('scdb:900') < 0 && eu && eu.d.meta.lic.some((l) => l[0] === 'scdb' && l[1] === 'private' && l[2] === 'SCDB.info (private licence)') &&
        /^© OpenStreetMap contributors, ODbL; SCDB\.info \(private licence\)/.test(eu.d.meta.attr) && eu.d.n >= 40 + 30 &&
        PUB.attribution(new Set(['be_bxl', 'scdb', 'own', 'osm', 'pl_canard'])).lic.map((l) => l[0]).join() === 'osm,scdb,be_bxl,pl_canard',
        '15 B1 in/paid/scdb -> out/src/scdb/RS (32 records), the base, the europe pack; lic has scdb (private), attr names it right after OpenStreetMap', (cRS && cRS.count) + ' ' + (eu && eu.d.meta.attr));
    const dbRS = outGz(cams, 'db', 'RS.json.gz');
    const twinRec = dbRS && dbRS.records.find((x) => x.src.some((y) => y.id === 'osm:n7999'));
    ok(twinRec && twinRec.id === 'osm:n7001' && twinRec.src.length === 2 && !dbRS.records.some((x) => x.id === 'osm:n7999'),
        '15 M8 builder: two OpenStreetMap nodes of one camera 6 m apart are one camera in the base (the builder merges with twins)', twinRec && JSON.stringify(twinRec.src.map((y) => y.id)));
    const fst = st().files.scdb;
    ok(fst.files === 5 && fst.skipped === 3 && fst.state === 'ok' && fst.used === true && fst.stats.tunnel === 1 && !JSON.stringify(st()).match(/SCDB_Foo|x\.txt|\.bmp|scdb-new/),
        '15 P8 the folder: 5 files of the format read; SCDB_Foo.asc, x.txt and the .bmp skipped (counted, never named); the dot-folder .scdb-new never read', JSON.stringify(fst).slice(0, 300));
    const r1 = eu.d;
    let i1 = -1;
    const want = osmRecs[0];
    for (let i = 0; i < r1.n; i++) if (Math.abs(r1.lat[i] - want.lat) < 2e-5 && Math.abs(r1.lon[i] - want.lon) < 2e-5) i1 = i;
    const lone7 = at(Math.floor(7 / 6) * 1500, 500 + (7 % 6) * 1500);
    let i7 = -1;
    for (let i = 0; i < r1.n; i++) if (Math.abs(r1.lat[i] - lone7[0]) < 2e-5 && Math.abs(r1.lon[i] - lone7[1]) < 2e-5) i7 = i;
    ok(i1 >= 0 && r1.k[i1] === P.key31('osm:n7000') && r1.brg[i1] === 90 && i7 >= 0 && r1.k[i7] === P.key31('scdb:8') && r1.brg[i7] === -1,
        '15 M6 in the pack: the merged camera keeps its OSM id (key), place and bearing; an SCDB-only one is scdb:<id>, direction unknown', i1 + ' ' + i7);
    ok(!B.c.state.jobs['scdb:RS'].last_try && FUSE.hits.length === fuse0 && !B.lines.some((l) => /"ev":"fetch"[^]*"source":"scdb"[^]*"status":"retry"/.test(l)),
        '15 B9 a file source is never fetched: no job, no request (the fuse saw nothing)', JSON.stringify(B.c.state.jobs['scdb:RS']));
    const sum = outJ(cams, 'summary.json');
    ok(sum.merge && sum.merge.scdb && sum.merge.scdb.total === 32 && sum.merge.scdb.merged === 1 && sum.merge.scdb.added === 31 && sum.dups.europe.left === 0 && sum.dups.europe.xborder === 1 &&
        B.lines.some((l) => /"ev":"publish"[^]*"set":"europe"[^]*"removed":1[^]*"n":0/.test(l)),
        '15 M9 builder: per source in summary (SCDB 32, merged 1, new 31); the own camera in Serbia and the OSM one in Hungary 20 m apart are one in europe; the self-check logs 0 left', JSON.stringify([sum.merge.scdb, sum.dups.europe]));
    // M6 the same files again (a day later: the daily run): the same pack, serial and ETag; B3 in/ untouched by it
    const inList = () => { const out = []; const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((x) => { const p = path.join(d, x.name); if (x.isDirectory()) walk(p); else out.push(p + ':' + fileSha(p)); }); walk(path.join(cams, 'in')); return out.sort().join(); };
    const e0 = outJ(cams, 'packs', 'current.json').sets.europe;
    const inA = inList(), srcA = fileSha(srcF('RS'));
    await pass(25 * 3600000);
    const e1 = outJ(cams, 'packs', 'current.json').sets.europe;
    ok(st().files.scdb.run_at === B.clock.now && e1.serial === e0.serial && e1.etag === e0.etag && fileSha(srcF('RS')) === srcA, '15 M6 the same files parsed again a day later: the same pack (serial, ETag), the cache not even rewritten', e0.serial + ' ' + e1.serial);
    const inRW = inList() === inA;
    // B2 a file changes: parsed only after one pass with the same listing
    fs.appendFileSync(path.join(pdir, 'SCDB_Speed_50.asc'), '\n' + asc(at(12000, 12000), 33));
    fs.utimesSync(path.join(pdir, 'SCDB_Speed_50.asc'), new Date(day0 + 60000), new Date(day0 + 60000));
    await pass();
    const n1 = outGz(cams, 'src', 'scdb', 'RS.json.gz').count;
    await pass();
    const n2 = outGz(cams, 'src', 'scdb', 'RS.json.gz').count;
    ok(n1 === 32 && n2 === 33, '15 B2 a file changed between passes: parsed only after a pass that saw the same listing (a copy in progress is never half-read)', n1 + ' ' + n2);
    // R1 the page
    const srv = await receiver(data);
    srv.clock.now = B.clock.now;
    let pg = (await page(srv)).text;
    const fdate = new Date(day0 + 60000);
    const dstr = String(fdate.getUTCDate()).padStart(2, '0') + '.' + String(fdate.getUTCMonth() + 1).padStart(2, '0') + '.' + fdate.getUTCFullYear();
    const sm2 = outJ(cams, 'summary.json');
    const nfx = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    ok(/<td>scdb<\/td><td>SCDB: купленная база камер \(файлы владельца\)<\/td><td><a [^>]*href="https:\/\/www\.scdb\.info\/">SCDB\.info — частная лицензия, только для этой машины<\/a><\/td><td>/.test(pg) &&
        new RegExp('<td>scdb</td>[^\\n]*?<td>' + dstr.replace(/\./g, '\\.') + '</td><td>33</td><td>1</td><td>32</td>').test(pg) &&
        pg.indexOf('SCDB: файл от ' + dstr + ', в базе ' + nfx(sm2.merge.scdb.total) + ' (совпали 1, новых 32). Частная лицензия, только для этой машины.') >= 0 &&
        pg.indexOf('купленная база SCDB (частная лицензия)') >= 0 && /сведено 1 \(через границу — 1\), осталось 0\./.test(pg),
        '15 R1 /cams: the scdb row (licence, the file\'s date, records, merged, new), the SCDB line, the footer names SCDB while in use, the self-check line', (pg.match(/<td>scdb<\/td>.*?<\/tr>/) || [''])[0] + ' | ' + (pg.match(/SCDB: файл[^<]*/) || [''])[0]);
    // B3 in/ read-only: the builder still works and writes nothing there (and wrote nothing in the daily run above)
    const in0 = inList();
    chmodRO(path.join(cams, 'in'), true);
    await pass(25 * 3600000);
    chmodRO(path.join(cams, 'in'), false);
    ok(inRW && inList() === in0 && !B.lines.some((l) => /"lvl":"error"/.test(l)) && st().files.scdb.state === 'ok', '15 B3 the file pass writes nothing under in/ (in/paid): a daily run with in/ writable, and one with in/ read-only (0500), no error');
    // B5 the file's age: 31 days -> amber; 366 days -> no longer used
    const ageTo = (days) => Object.keys(files).forEach((n) => { const t = new Date(B.clock.now - days * 86400000); fs.utimesSync(path.join(pdir, n), t, t); });
    ageTo(31);
    await pass(); await pass();
    srv.clock.now = B.clock.now;
    pg = (await page(srv)).text;
    const old31 = st().files.scdb.state === 'old' && packOf(cams, 'europe').d.meta.lic.some((l) => l[0] === 'scdb') && /SCDB: файлу 31 день\. Скачайте свежий на scdb\.info и положите на сервер/.test(pg);
    ageTo(366);
    await pass(); await pass();
    srv.clock.now = B.clock.now;
    pg = (await page(srv)).text;
    const eu366 = packOf(cams, 'europe').d;
    ok(old31 && st().files.scdb.state === 'expired' && !eu366.meta.lic.some((l) => l[0] === 'scdb') && eu366.n === 41 && /SCDB: файлу больше года — лицензия годовая, камеры SCDB выключены/.test(pg) &&
        pg.indexOf('купленная база SCDB') < 0,
        '15 B5 the newest file 31 days old: an amber line, still used; 366 days: SCDB no longer used (the pack without it), a red line, the footer without it', st().files.scdb.state + ' ' + eu366.n);
    ageTo(2);
    await pass(); await pass();
    // B6 switched off in «Источники»: no SCDB row, the files still listed
    const belgradeDay = (ms) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Belgrade', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(ms)).replace(/\//g, '.');
    const sLine = (pg) => (pg.match(/<p class="muted">SCDB: [^<]*<\/p>/) || [''])[0];
    writeIn(cams, 'settings.json', settingsFor([], { sources: { scdb: false } }));
    srv.clock.now = B.clock.now;
    const offNow = sLine((await page(srv)).text);
    await pass();
    const eOff = packOf(cams, 'europe').d;
    ok(eOff.n === 41 && !eOff.meta.lic.some((l) => l[0] === 'scdb') && st().files.scdb.state === 'off' && st().files.scdb.files === 5, '15 B6 SCDB off in «Источники»: no SCDB row in any pack; its files still listed', eOff.n + ' ' + st().files.scdb.state);
    srv.clock.now = B.clock.now;
    const offPg = (await page(srv)).text, offWant = '<p class="muted">SCDB: выключен (снята галочка «Вкл.»), файл от ' + belgradeDay(st().files.scdb.file_at) + '. Камер SCDB в пакетах нет.</p>';
    writeIn(cams, 'settings.json', settingsFor([]));
    const onNow = sLine((await page(srv)).text);
    await pass(); await pass();
    srv.clock.now = B.clock.now;
    const onPg = sLine((await page(srv)).text);
    ok(offNow === offWant && sLine(offPg) === offWant && offPg.indexOf('в базе 0') < 0 && onNow === '<p class="muted">SCDB: включён, сборщик возьмёт его файлы в ближайшие минуты.</p>' &&
        /^<p class="muted">SCDB: файл от [^<]*, в базе [1-9]/.test(onPg),
        '15 B6 /cams with SCDB off: «SCDB: выключен (снята галочка «Вкл.»), файл от …» from the save on (never «в базе 0 (совпали 0, новых 0)»: tail F2); ticked again: «включён …» until the builder has taken it, then its line',
        [offNow, sLine(offPg), onNow, onPg].join(' | '));
    const backOn = packOf(cams, 'europe').d.n;
    // B7 a new file with under 70 % of a country's rows: held; «Принять новое» takes it
    fs.writeFileSync(path.join(pdir, 'SCDB_Speed_50.asc'), Array.from({ length: 10 }, (x, i) => asc(at(Math.floor(i / 6) * 1500, 500 + (i % 6) * 1500), i + 1)).join('\n'));
    fs.utimesSync(path.join(pdir, 'SCDB_Speed_50.asc'), new Date(B.clock.now - 86400000), new Date(B.clock.now - 86400000));
    await pass(); await pass();
    const held = st().jobs['scdb:RS'].held;
    srv.clock.now = B.clock.now;
    pg = (await page(srv)).text;
    const heldShown = held && /Источник scdb, Сербия: было 33, пришло 12 — новое не принято/.test(pg) && outGz(cams, 'src', 'scdb', 'RS.json.gz').count === 33;
    const fr = await form(srv, '/cams/accept_held', { source: 'scdb', cc: 'RS', held: held ? held.id : 'x' });
    await pass();
    ok(heldShown && msgOf(fr) === 'accepted' && outGz(cams, 'src', 'scdb', 'RS.json.gz').count === 12 && !st().jobs['scdb:RS'].held, '15 B7 a new file with 12 of 33 rows for Serbia: held (the old ones stay), «Принять новое» takes it',
        JSON.stringify(held) + ' ' + backOn);
    // P7 builder: over the caps -> nothing taken, the old caches stay, the page says so
    const orig = FD.FORMATS.scdb;
    FD.FORMATS.scdb = Object.assign({}, orig, { caps: Object.assign({}, orig.caps, { totalMax: 100 }) });
    fs.appendFileSync(path.join(pdir, 'SCDB_Redlight_60.asc'), '\n' + asc(at(9500, 9500), 34));
    await pass(); await pass();
    FD.FORMATS.scdb = orig;
    srv.clock.now = B.clock.now;
    pg = (await page(srv)).text;
    ok(st().files.scdb.err === 'too_big' && outGz(cams, 'src', 'scdb', 'RS.json.gz').count === 12 && /SCDB: файлы не прочитаны \(слишком большие\): работает прежняя база\./.test(pg) && st().files.scdb.used === true,
        '15 P7 builder: a set over the caps: nothing taken, the old caches stay in use, «файлы не прочитаны (слишком большие)» on the page', st().files.scdb.err);
    // R1 escaping of what the builder wrote
    const sj = st();
    sj.files.scdb.stats.not_asc = ['<img src=x onerror=1>', 'SCDB_Speed_7.asc'];
    sj.files.scdb.stats.too_big = ['<img src=y onerror=2>', 'SCDB_Speed_8.asc'];
    sj.files.scdb.err = '<b>x</b>';
    sj.big = { bytes: 1600000, count: 210000 };
    fs.writeFileSync(path.join(cams, 'out', 'status.json'), JSON.stringify(sj));
    pg = (await page(srv)).text;
    ok(pg.indexOf('<img src=') < 0 && pg.indexOf('onerror') < 0 && pg.indexOf('<b>x</b>') < 0 && pg.indexOf('файл SCDB_Speed_7.asc не похож на ASC — пропущен') >= 0 && pg.indexOf('файл SCDB_Speed_8.asc слишком большой — пропущен') >= 0,
        '15 R1 the file source\'s fields from the builder escaped; a name not of the format never shown, not even escaped (not_asc, too_big)');
    ok(/<li>Пакет europe: [^<]*210\s000 камер — близко к пределу машины \(2 МБ\)/.test(pg) && PUB.BIG_PACK === 1.5 * 1048576 && PUB.BIG_ROWS === 200000 && B.c.state.big === null,
        '15 R1 europe past 1.5 MiB or 200 000 rows: «Внимание» says it is near the car\'s cap (none while under)', (pg.match(/<li>Пакет europe[^<]*/) || [''])[0]);
    await pass();
    // B4 the files removed: SCDB gone, nothing held
    fs.readdirSync(pdir).forEach((n) => fs.unlinkSync(path.join(pdir, n)));
    await pass(); await pass();
    const eGone = packOf(cams, 'europe').d;
    const s4 = st();
    ok(eGone.n === 41 && !eGone.meta.lic.some((l) => l[0] === 'scdb') && !s4.jobs['scdb:RS'].held && !Object.keys(s4.country_held || {}).length && s4.files.scdb.state === 'none',
        '15 B4 the files removed: SCDB rows gone from the packs, no held answer, no country held', eGone.n + ' ' + JSON.stringify(s4.country_held));
    srv.clock.now = B.clock.now;
    pg = (await page(srv)).text;
    ok(pg.indexOf('SCDB: файлов нет. Как положить — README, «Купленная база».') >= 0 && pg.indexOf('купленная база SCDB') < 0, '15 R1 no files: «SCDB: файлов нет», the footer without SCDB');
    // R2 the views and the log: counts only, never an SCDB row's place
    const coords = [];
    Object.keys(files).forEach((n) => files[n].split('\n').forEach((l) => { const m = /^(-?\d+\.\d+), (-?\d+\.\d+)/.exec(l); if (m) coords.push(m[1].slice(0, -1), m[2].slice(0, -1)); }));
    const views = ['status.json', 'summary.json', 'marks_view.json', 'cc_grid.json'].map((f) => { try { return fs.readFileSync(path.join(cams, 'out', f), 'utf8'); } catch (e) { return ''; } }).join('\n');
    const leak = coords.filter((c) => views.indexOf(c) >= 0 || B.lines.some((l) => l.indexOf(c) >= 0));
    ok(coords.length > 50 && !leak.length, '15 R2 status, summary, marks_view, cc_grid and the builder\'s log: no place of an SCDB row', leak.slice(0, 3).join(','));
    await srv.close();
    await B.c.close();
    await checkFilesNode8(eu.buf);
}

/** G1: the europe pack with SCDB rows read under node:8.16.2-alpine by decode and the car's CamStore: the same rows. */
async function checkFilesNode8(gz) {
    const dock = cp.spawnSync('docker', ['image', 'inspect', 'node:8.16.2-alpine'], { encoding: 'utf8', timeout: 30000 });
    if (dock.status !== 0) { skip('15 G1 the pack with SCDB under node:8.16.2-alpine (no docker or no image)'); return; }
    const d = P.decode(JSON.parse(zlib.gunzipSync(gz).toString('utf8')));
    const t = tmpDir();
    fs.writeFileSync(path.join(t, 'pack.json.gz'), gz);
    ['cams_pack.js', 'cams_store.js'].forEach((f) => fs.copyFileSync(path.join(ROOT, 'shared', f), path.join(t, f)));
    fs.writeFileSync(path.join(t, 'run.js'), "'use strict';const P=require('./cams_pack');const C=require('./cams_store');const fs=require('fs');const z=require('zlib');\n" +
        "const d=P.decode(JSON.parse(z.gunzipSync(fs.readFileSync(__dirname+'/pack.json.gz')).toString('utf8')));let ks=0;for(let i=0;i<d.n;i++)ks=(ks+d.k[i]*(i+1))%1000000007;\n" +
        "C.fromGzip(fs.readFileSync(__dirname+'/pack.json.gz'),{},(e,s)=>{let ss=0;if(s)for(let i=0;i<s.n;i++)ss=(ss+s.k[i])%1000000007;console.log(JSON.stringify({ok:d.ok,n:d.n,ks,err:e||null,sn:s?s.n:-1,ss,lic:s?s.hasLic('scdb'):false,node:process.version}));});\n");
    fs.chmodSync(t, 0o755);
    ['pack.json.gz', 'cams_pack.js', 'cams_store.js', 'run.js'].forEach((f) => fs.chmodSync(path.join(t, f), 0o644));
    const run = cp.spawnSync('docker', ['run', '--rm', '--pull', 'never', '--network', 'none', '-v', t + ':/w:ro', 'node:8.16.2-alpine', 'node', '/w/run.js'], { encoding: 'utf8', timeout: 120000 });
    let o = null;
    try { o = JSON.parse(String(run.stdout).trim().split('\n').pop()); } catch (e) { o = null; }
    let ks = 0, ss = 0;
    for (let i = 0; i < d.n; i++) { ks = (ks + d.k[i] * (i + 1)) % 1000000007; ss = (ss + d.k[i]) % 1000000007; }
    ok(o && o.ok && o.node === 'v8.16.2' && o.n === d.n && o.ks === ks && !o.err && o.sn === d.n && o.ss === ss && o.lic === true,
        '15 G1 node:8.16.2-alpine: decode and the car\'s CamStore read the europe pack with SCDB rows: the same rows as here, scdb in its licences', (run.stdout || '') + (run.stderr || '').slice(-200));
}

/**
 * B8 (review P-car-1; the budget raised 18.12.2026): a synthetic 200 000-line set, 150 000 of its rows in three
 * countries (the budget: 60 000, 60 000 - a country's cap -, 30 000), the rest in the open Atlantic. The file pass alone
 * in a child with the container's heap (its peak while parsing), then the whole builder over it in a child with the
 * container's heap: two passes, the set taken, merged, the bases and the packs written, no crash. One row more, in all
 * or in one country: refused.
 */
const B8_AT = { PL: [51.92, 19.13], HU: [47.17, 19.5], ES: [39.87, -2.49], LV: [56.88, 24.6] };
const B8_HEAP_MB = 230;     // the whole builder's heap peak at the budget stays under this: about half of the heap limit compose's flag gives (400-430 MB)
function b8Lines(per) {
    const out = [];
    let id = 0;
    Object.keys(per).forEach((cc) => {
        const o = B8_AT[cc], cols = 200, dLon = 0.0009 / Math.cos(o[0] * Math.PI / 180);
        for (let i = 0; i < per[cc]; i++) out.push((o[1] + (i % cols) * dLon).toFixed(6) + ', ' + (o[0] + Math.floor(i / cols) * 0.0009).toFixed(6) + ', "[' + (++id) + (id % 3 ? '' : '-') + ']"');
    });
    return { lines: out, next: id };
}
async function checkFilesHeap() {
    // the children run as compose runs the builder (its heap; the container's memory is sized for this budget)
    const cy = fs.readFileSync(path.join(ROOT, 'server', 'compose.yaml'), 'utf8');
    const camsPart = (/\n {2}cams:\n([\s\S]*?)\n {2}tg:/.exec(cy) || [])[1] || '';
    ok(camsPart.indexOf('"--max-old-space-size=' + HEAP_MB + '"') >= 0 && /\n {4}mem_limit: 640m\n/.test(camsPart),
        '15 B8 compose runs the builder with the heap these children get (--max-old-space-size=' + HEAP_MB + ') in 640 MiB', (/--max-old-space-size=\d+/.exec(camsPart) || ['-'])[0] + ' ' + (/mem_limit: \S+/.exec(camsPart) || ['-'])[0]);
    const d = tmpDir();
    const dir = path.join(d, 'in', 'paid', 'scdb');
    fs.mkdirSync(dir, { recursive: true });
    const inside = b8Lines({ PL: 60000, HU: 60000, ES: 30000 });
    const placed = Object.keys(B8_AT).every((cc) => S.candidates(B8_AT[cc][0], B8_AT[cc][1]).join() === cc && S.candidates(B8_AT[cc][0] + 0.28, B8_AT[cc][1] + 0.33).join() === cc);
    const lines = inside.lines.slice();
    for (let n = 0; n < 50000; n++) lines.push((-30 + (n % 400) * 0.001).toFixed(6) + ', ' + (0.01 + Math.floor(n / 400) * 0.001).toFixed(6) + ', "[' + (inside.next + n + 1) + ']"');
    for (let k = lines.length - 1; k > 0; k--) { const j = (k * 7919) % (k + 1); const t = lines[k]; lines[k] = lines[j]; lines[j] = t; }      // the countries in every file
    const day = new Date(NOW0 - 86400000);
    for (let f = 0; f < 50; f++) {
        const fn = path.join(dir, 'SCDB_Speed_' + (10 + f) + '.asc');
        fs.writeFileSync(fn, lines.slice(f * 4000, (f + 1) * 4000).join('\r\n'));
        fs.utimesSync(fn, day, day);
    }
    // the parse: the heap in use when each collection starts (--trace-gc: "<used before> (<size>) -> <after> ..."), the
    // whole pass runs between two of them only in a sampler's blind spot
    const r = cp.spawnSync(process.execPath, ['--max-old-space-size=' + HEAP_MB, '--expose-gc', '--trace-gc', __filename, '--child-files', d], { encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1048576 });
    let o = null;
    try { o = JSON.parse(String(r.stdout).split('\n').filter((l) => /^\{"rows"/.test(l)).pop()); } catch (e) { o = null; }
    let gcPeak = 0, gcs = 0;
    String(r.stdout).split('\n').forEach((l) => { const m = /(\d+(?:\.\d+)?) \(\d+(?:\.\d+)?\) -> \d+(?:\.\d+)? \(/.exec(l); if (m) { gcs++; gcPeak = Math.max(gcPeak, Number(m[1]) * 1048576); } });
    if (o) o.peak = Math.max(o.peak, gcPeak);
    if (o) info('15 B8 200 000 lines, 50 files: ' + o.rows + ' records kept (' + o.outside + ' outside) in ' + o.ms + ' ms, heap before ' + (o.base / 1048576).toFixed(1) + ' MB, peak +' + ((o.peak - o.base) / 1048576).toFixed(1) + ' MB (' + gcs + ' collections)');
    ok(placed && r.status === 0 && o && o.rows === 150000 && o.outside === 50000 && !o.err && gcs > 0 && o.peak - o.base < 40 * 1048576,
        '15 B8 a 200 000-line set under --max-old-space-size=' + HEAP_MB + ' (150 000 rows kept: the budget): the file pass peaks under 40 MB of heap', (r.stdout || '').slice(-200) + (r.stderr || '').slice(-200));
    // the whole builder at the budget, as in compose (384 MB of heap): two passes (list, then read, take, merge, publish)
    writeIn(d, 'settings.json', settingsFor([]));
    const t0 = Date.now();
    const c = spawnBuilder({ dir: d, endpoints: ['http://127.0.0.1:9/api/interpreter'], now: NOW0, mem: true, passes: 2 }, HEAP_MB, ['--expose-gc']);
    await c.done;
    const res = c.result(), m = res && res.mem;
    const sj = outJ(d, 'status.json');
    const f = sj && sj.files && sj.files.scdb;
    const eu = packOf(d, 'europe');
    if (m) info('15 B8 the builder at the budget (150 000 file rows, 3 countries) in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s: peak heap ' + (m.peak / 1048576).toFixed(0) + ' MB, peak RSS ' +
        (m.maxRss / 1048576).toFixed(0) + ' MB (heap limit ' + (m.limit / 1048576).toFixed(0) + ' MB); europe ' + (eu ? eu.d.n + ' rows, ' + eu.e.bytes + ' B' : '-'));
    ok(c.code === 0 && m && f && f.state === 'ok' && f.used === true && !f.err && !f.running && f.stats.rows === 150000 && eu && eu.d.n === 150000 && m.peak < B8_HEAP_MB * 1048576 &&
        !c.lines().some((l) => /"lvl":"error"/.test(l)),
        '15 B8 the whole builder at the budget under --max-old-space-size=' + HEAP_MB + ': the set taken, merged, published (europe 150 000 rows), no crash, heap peak under ' + B8_HEAP_MB + ' MB',
        'exit ' + c.code + ' ' + JSON.stringify(f && { state: f.state, err: f.err, rows: f.stats && f.stats.rows }) + ' ' + (eu && eu.d.n) + ' ' + c.err.slice(-300));
    // one row more: in all (150 001: one in Latvia), or in one country (60 001 in Poland): refused before a record is built
    fs.appendFileSync(path.join(dir, 'SCDB_Speed_10.asc'), '\r\n' + b8Lines({ LV: 1 }).lines[0].replace(/"\[\d+/, '"[' + 300001));
    const l1 = await FD.listing(path.join(d, 'in'), 'scdb');
    const x1 = await FD.run('scdb', l1, { L: CO.labels().done(), now: NOW0 });
    const d2 = tmpDir();
    fs.mkdirSync(path.join(d2, 'in', 'paid', 'scdb'), { recursive: true });
    fs.writeFileSync(path.join(d2, 'in', 'paid', 'scdb', 'SCDB_Speed_50.asc'), b8Lines({ PL: 60001 }).lines.join('\n'));
    const x2 = await FD.run('scdb', await FD.listing(path.join(d2, 'in'), 'scdb'), { L: CO.labels().done(), now: NOW0 });
    fs.writeFileSync(path.join(d2, 'in', 'paid', 'scdb', 'SCDB_Speed_50.asc'), b8Lines({ PL: 60000 }).lines.join('\n'));
    const x3 = await FD.run('scdb', await FD.listing(path.join(d2, 'in'), 'scdb'), { L: CO.labels().done(), now: NOW0 });
    ok(x1.err === 'too_big' && x1.stats.over && x1.stats.over.rows === 150001 && !x1.ccs.length && x2.err === 'too_big' && x2.stats.over.cc === 'PL' && x2.stats.over.cc_rows === 60001 && !x3.err && x3.ccs.join() === 'PL',
        '15 B8 one row over the budget: 150 001 in all, or 60 001 in Poland: too_big before a record is built; 60 000 in Poland: taken', JSON.stringify([x1.err, x1.stats && x1.stats.over, x2.err, x2.stats && x2.stats.over, x3.err]));
}

/**
 * B14 (review C150-1 of 18.12.2026): the budget bounds rows, not bytes. Synthetic sets of sections only (invented, 1-5 km;
 * a section takes two to three times a point's bytes): 75 000 (45 000 in Poland, 30 000 in Hungary) make europe near the
 * car's 2 MiB: published, «близко к пределу машины». 150 000, the budget (60 000 in Poland and in Spain too), make it
 * over: publish keeps the old europe pack, status.json pack_over has the refused set's bytes and rows, no «близко к
 * пределу» of the old pack, and /cams says europe was not updated and what the car gets. Poland and Spain off, as the
 * line says: published, the line gone.
 */
function b14Set(dir, keep) {
    let seed = 1401;
    const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const one = (cc, p) => S.candidates(p[0], p[1]).join() === cc;
    const files = {};
    const add = (n, p, id) => (files[n] || (files[n] = [])).push(p[1].toFixed(6) + ', ' + p[0].toFixed(6) + ', "[' + id + ']"');
    let id = 0, n = 0;
    [['PL', 60000], ['ES', 60000], ['HU', 30000]].forEach(([cc, per]) => {
        const o = B8_AT[cc];
        for (let i = 0; i < per; i++) {
            let a, e;
            do { a = [o[0] + (rnd() - 0.5) * 1.6, o[1] + (rnd() - 0.5) * 2.4]; } while (!one(cc, a));
            do { e = G.dest(a[0], a[1], rnd() * 360, 1000 + rnd() * 4000); } while (!one(cc, e));
            const lim = 50 + 10 * Math.floor(rnd() * 8);
            id++;
            if (!keep(cc, i)) continue;
            add('SCDB_Section_' + lim + '.asc', a, id);
            add('SCDB_Section_End.asc', e, secId(id, 1));
            n++;
        }
    });
    writeAscSet(dir, files);
    return n;
}
function writeAscSet(dir, files) {
    fs.readdirSync(dir).forEach((n) => fs.unlinkSync(path.join(dir, n)));
    const day = new Date(NOW0 - 86400000);
    Object.keys(files).forEach((n) => { const f = path.join(dir, n); fs.writeFileSync(f, files[n].join('\r\n')); fs.utimesSync(f, day, day); });
}
async function checkFilesBytes() {
    const data = tmpDir(), cams = path.join(data, 'cams'), dir = path.join(cams, 'in', 'paid', 'scdb');
    fs.mkdirSync(dir, { recursive: true });
    writeIn(cams, 'settings.json', settingsFor([]));
    const run = async () => { const c = spawnBuilder({ dir: cams, endpoints: ['http://127.0.0.1:9/api/interpreter'], now: NOW0, passes: 2 }); await c.done; return c; };
    const nf = (x) => String(x).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    const carMax = Number((/\nconst PACK_MAX = (\d+);/.exec(fs.readFileSync(path.join(ROOT, 'shared', 'cams.js'), 'utf8')) || [])[1]);
    const CP = require(path.join(ROOT, 'server', 'lib', 'cams_page.js'));
    const srv = await receiver(data);
    const line = (pg) => (pg.match(/<li>Пакет europe[^<]*/g) || []).join(' | ');
    // 75 000 sections: europe near the car's cap, published, «близко к пределу машины»
    const n0 = b14Set(dir, (cc, i) => cc === 'HU' || (cc === 'PL' && i < 45000));
    const c0 = await run();
    const sj0 = outJ(cams, 'status.json') || {}, eu0 = packOf(cams, 'europe');
    const pg0 = (await page(srv)).text;
    ok(n0 === 75000 && c0.code === 0 && eu0 && eu0.d.n === 75000 && eu0.e.bytes > PUB.BIG_PACK && eu0.e.bytes <= PUB.MAX_PACK && sj0.pack_over === null && sj0.big && sj0.big.bytes === eu0.e.bytes &&
        /<li>Пакет europe: [^<]*75 000 камер — близко к пределу машины \(2 МБ\)/.test(pg0) && line(pg0).indexOf('не обновлён') < 0,
        '15 B14 75 000 sections: europe between 1.5 and 2 MiB, published, «близко к пределу машины» on /cams', JSON.stringify([n0, c0.code, eu0 && eu0.d.n, eu0 && eu0.e.bytes, sj0.pack_over, sj0.big]) + ' ' + line(pg0));
    // the budget, 150 000 sections: europe over the car's 2 MiB
    const n1 = b14Set(dir, () => true);
    const t0 = Date.now();
    const c1 = await run();
    const sj = outJ(cams, 'status.json') || {}, f = sj.files && sj.files.scdb, ov = sj.pack_over && sj.pack_over.europe;
    const eu1 = packOf(cams, 'europe'), pl1 = packOf(cams, 'pl');
    const refused = c1.lines().map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter((l) => l && l.ev === 'publish' && l.status === 'too_big');
    info('15 B14 150 000 sections at the budget in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s: europe ' + (ov ? ov.bytes + ' B, ' + ov.count + ' rows' : '-') + ' refused (75 000: ' +
        (eu0 ? eu0.e.bytes : '-') + ' B); pl ' + (pl1 ? pl1.e.bytes + ' B' : '-'));
    ok(n1 === 150000 && c1.code === 0 && f && f.state === 'ok' && f.used === true && f.stats.rows === 150000 &&
        ov && ov.bytes > PUB.MAX_PACK && ov.count === 150000 && refused.length === 1 && refused[0].set === 'europe' && refused[0].bytes === ov.bytes &&
        eu1 && eu0 && eu1.e.serial === eu0.e.serial && eu1.d.n === 75000 && sj.big === null && pl1 && pl1.d.n === 60000 && PUB.MAX_PACK === carMax && CP.CAR_PACK_MAX === carMax,
        '15 B14 150 000 sections, the budget: europe over the car\'s 2 MiB refused (status pack_over, its bytes and rows), the old europe pack kept, no «near the cap» of it; the country packs published',
        JSON.stringify([n1, c1.code, f && f.state, f && f.stats && f.stats.rows, ov, refused.length, eu1 && eu1.e.serial, eu0 && eu0.e.serial, sj.big, carMax]));
    // the page: what the car gets
    const pg1 = (await page(srv)).text;
    const want1 = '<li>Пакет europe не обновлён: новый — ' + nf(Math.ceil((ov ? ov.bytes : 0) / 1024)) + ' КБ, 150 000 камер, больше предела машины (2 048 КБ). Машина получает прежний пакет №' +
        (eu0 ? eu0.e.serial : '-') + ' (75 000 камер) — без новых камер. Выключите дальние страны в «Страны».</li>';
    const curFile = path.join(cams, 'out', 'packs', 'current.json'), cur = fs.readFileSync(curFile, 'utf8');
    const without = (drop) => { const c = JSON.parse(cur); drop.forEach((x) => delete c.sets[x]); fs.writeFileSync(curFile, JSON.stringify(c)); };
    without(['europe']);
    const pg2 = (await page(srv)).text;
    without(['europe', 'balkans']);
    const pg3 = (await page(srv)).text;
    fs.writeFileSync(curFile, cur);
    ok(pg1.indexOf(want1) >= 0 && pg1.indexOf('близко к пределу машины') < 0 &&
        /<li>Пакет europe не собран: новый — [^<]*, больше предела машины \(2 048 КБ\)\. Машина берёт пакет balkans \(30 000 камер\)\. Выключите/.test(pg2) &&
        /<li>Пакет europe не собран: [^<]*\. Машине нечего загрузить\. Выключите/.test(pg3),
        '15 B14 /cams: «Пакет europe не обновлён», its size, the car\'s cap and the old pack the car keeps (never «близко к пределу» of it); without an old one: balkans, else nothing to load',
        line(pg1) + ' || ' + line(pg2) + ' || ' + line(pg3));
    // what the line says to do: Poland and Spain off in «Страны» -> europe (Hungary's 30 000) published, the line gone
    writeIn(cams, 'settings.json', settingsFor([], { countries: { PL: { fetch: false, mode: 'off' }, ES: { fetch: false, mode: 'off' } } }));
    const c2 = await run();
    const sj2 = outJ(cams, 'status.json') || {}, eu2 = packOf(cams, 'europe');
    const pg4 = (await page(srv)).text;
    ok(c2.code === 0 && sj2.pack_over === null && sj2.big === null && eu2 && eu0 && eu2.d.n === 30000 && eu2.e.serial > eu0.e.serial && eu2.e.bytes <= PUB.MAX_PACK && line(pg4) === '',
        '15 B14 ... Poland and Spain off in «Страны»: europe (30 000) published, pack_over empty, no line on /cams', JSON.stringify([c2.code, sj2.pack_over, eu2 && eu2.d.n, eu2 && eu2.e.bytes, line(pg4)]));
    await srv.close();
}

async function childFiles(d) {
    if (global.gc) global.gc();
    const base = process.memoryUsage().heapUsed;
    let peak = base;
    const smp = setInterval(() => { const h = process.memoryUsage().heapUsed; if (h > peak) peak = h; }, 2);
    const t0 = Date.now();
    const list = await FD.listing(path.join(d, 'in'), 'scdb');
    const r = await FD.run('scdb', list, { L: CO.labels().done(), now: NOW0 });
    const h = process.memoryUsage().heapUsed;
    if (h > peak) peak = h;
    clearInterval(smp);
    const rows = r.stats.rows;
    process.stdout.write(JSON.stringify({ rows, outside: r.stats.outside, ms: Date.now() - t0, base, peak, err: r.err }) + '\n');
}

/* ======================= 16. a section's heading at its start (S1) ======================= */

/**
 * S1 (Receiver 0.33): a section with a line of its own carries in the pack the bearing of its first 300 m, since the
 * car uses a section's bearing only to take its start. Synthetic places around 10.0 N 10.0 E only.
 */
function checkSectionHeading() {
    const O = [10.0, 10.0];
    const pt = (n, e) => { const p = G.dest(O[0], O[1], 0, n); const q = G.dest(p[0], p[1], 90, e); return [G.r6(q[0]), G.r6(q[1])]; };
    // 300 m north, then 2 km east: start -> end is about 81 degrees, the road at the start goes north
    const bentLine = [pt(0, 0), pt(150, 0), pt(300, 0), pt(300, 500), pt(300, 1000), pt(300, 1500), pt(300, 2000)];
    const secRec = (ref, line, extra) => {
        const r = U.section(U.rec('osm', ref, line[0][0], line[0][1], 'RS', TODAY, 0.8), line);
        r.maxspeed = 60;
        r.src = [{ source: 'osm', id: r.id }];
        if (extra) Object.assign(r.section, extra);
        return r;
    };
    const crow = { mode: 'warn', mobile: true };
    const bent = secRec('s1', bentLine);
    const se = Math.round(G.bearing(O[0], O[1], bentLine[6][0], bentLine[6][1]));
    const row = (r) => PUB.rows([r], crow, NOW0)[0];
    const b1 = row(bent);
    ok(Math.abs(se - 81) <= 1 && Math.abs(((b1.bearing + 180) % 360) - 180) <= 1 && bent.bearing === se && b1.section === bent.section,
        '16 S1a a section 300 m north then 2 km east (start -> end ' + se + ' deg): pack bearing 0 (its first 300 m); the record keeps start -> end (merge matches by it)',
        JSON.stringify([se, b1.bearing, bent.bearing]));
    const two = secRec('s2', [pt(0, 0), pt(300, 2000)]);
    const corr = secRec('s3', bentLine, { corridor: 'A1-N:f', unofficial: true, ord: 1 });
    const rev = secRec('s4', bentLine.slice().reverse());
    rev.lat = bentLine[0][0]; rev.lon = bentLine[0][1];             // the start where the line ends: the line is reversed
    rev.section.end_lat = bentLine[6][0]; rev.section.end_lon = bentLine[6][1];
    rev.bearing = G.norm(G.bearing(rev.lat, rev.lon, rev.section.end_lat, rev.section.end_lon));
    const far = secRec('s5', bentLine);
    far.section.end_lat = pt(400, 2000)[0];                          // the line's last point 100 m off the section's end
    const short = secRec('s6', [pt(0, 0), pt(100, 0), pt(100, 100)]);
    const mob = Object.assign(U.rec('osm', 'n6', O[0], O[1], 'RS', TODAY, 0.8), { bearing: 81, type: 'fixed' });
    ok(row(two).bearing === two.bearing && row(corr).bearing === corr.bearing && row(rev).bearing === rev.bearing && Math.abs(rev.bearing - se) <= 1 &&
        row(far).bearing === far.bearing && row(mob).bearing === 81,
        '16 S1a start -> end kept: a 2-point section, a toll corridor\'s, a reversed line, a line not ending at the section\'s end, a camera point',
        JSON.stringify([row(two).bearing, row(corr).bearing, row(rev).bearing, row(far).bearing, row(mob).bearing]));
    ok(row(short).bearing === 45, '16 S1a a line shorter than 300 m: the bearing to its last point (100 m north, 100 m east: 45)', row(short).bearing);
    // the car takes a section only by its start: the pack through cams_store and cams_match, a drive at 60 km/h
    const storeOf = (rowList) => {
        const obj = P.encode(rowList, { set: 'europe', serial: 1, built: '2026-12-19T00:00:00.000Z', attr: 'syn', lic: [['osm', 'ODbL-1.0', 'syn']], cc: { RS: ['warn', 0] } });
        return STORE.fromObject(JSON.parse(JSON.stringify(obj))).store;
    };
    const path0 = [pt(-1000, 0)].concat(bentLine, [pt(300, 2300)]);
    const crossPath = [pt(0, -1000), pt(0, 1000)];
    const drive = (st, pts) => {
        const mt = new MATCH({ store: st, mode: () => 'warn', mobileOk: () => true, lht: () => false });
        const segs = [];
        let tot = 0;
        for (let i = 1; i < pts.length; i++) { const d = G.dist(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]); segs.push({ a: pts[i - 1], b: pts[i], s0: tot, d }); tot += d; }
        const at = (x) => {
            const g = segs.find((q) => x <= q.s0 + q.d) || segs[segs.length - 1];
            const h = G.bearing(g.a[0], g.a[1], g.b[0], g.b[1]);
            const p = G.dest(g.a[0], g.a[1], h, Math.min(g.d, x - g.s0));
            return { lat: p[0], lon: p[1], h };
        };
        const kmh = 60;
        let t = 1000, x = 0, nextFix = t, nextTick = t;
        while (x < tot) {
            mt.speed(kmh, t);
            if (t >= nextFix) { nextFix += 1000; const q = at(x); mt.fix({ t, lat: q.lat, lon: q.lon, hdg: q.h, hdgSrc: 'nav' }); }
            if (t >= nextTick) { nextTick += 200; if (mt.busy(t)) mt.tick(t); }
            x += kmh / 3.6 * 0.1;
            t += 100;
        }
        return mt.events.map((e) => (e.e === 'acquire' ? 'acquire:' + e.kind : e.e));
    };
    const st1 = storeOf([b1]), st0 = storeOf([Object.assign({}, b1, { bearing: bent.bearing })]);
    const ev = st1 ? drive(st1, path0) : [];
    const acq = ev.filter((e) => e.indexOf('acquire') === 0);
    ok(acq.length === 1 && acq[0] === 'acquire:section' && ev.indexOf('sec-in') > ev.indexOf('acquire:section') && ev.indexOf('sec-done') > ev.indexOf('sec-in') &&
        !ev.some((e) => /^(lost|parallel|sec-left|sec-noend|lost-nofix)/.test(e)),
        '16 S1b the car (cams_store + cams_match) along the bent section at 60 km/h: one acquire of the section on the approach, sec-in at the start, no lost / sec-left / sec-noend while the heading turns to 90, sec-done at the end',
        ev.join(' '));
    const evX = st1 ? drive(st1, crossPath) : [];
    ok(st1 && !evX.some((e) => e.indexOf('acquire') === 0), '16 S1b a car crossing the start heading 90: no acquire', evX.join(' '));
    // what S1 fixes (its revert fails S1b): the start -> end bearing of today
    const ev0 = st0 ? drive(st0, path0) : [], evX0 = st0 ? drive(st0, crossPath) : [];
    ok(st0 && !ev0.some((e) => e.indexOf('acquire') === 0) && evX0.some((e) => e.indexOf('acquire') === 0),
        '16 S1c with the start -> end bearing (Receiver 0.32): the drive along the section never takes it, the car crossing its start does (S1\'s revert fails S1b)', ev0.join(' ') + ' | ' + evX0.join(' '));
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
    if (process.argv[2] === '--child-files') return childFiles(process.argv[3]);
    const t0 = Date.now();
    const watchdog = setTimeout(() => { console.log('FAIL cams_check did not finish in 240 s'); process.exit(1); }, 240000);
    watchdog.unref();
    try {
        checkFuse();
        checkCountries();
        await checkPack();
        checkOsm();
        checkOsmTiles();
        await checkFeeds();
        checkMerge();
        await checkShrink();
        await checkNetwork();
        await checkOverpassTails();
        await checkOverpassReview();
        await checkPublish();
        checkSectionHeading();
        await checkDayChecks();
        await checkApi();
        await checkPage();
        await checkWriters();
        await checkReceiverHeap();
        const e2e = await checkE2E();
        await checkLife();
        await checkFiles();
        checkPrivacy(TMP.filter((d) => fs.existsSync(path.join(d, 'out')) || fs.existsSync(path.join(d, 'cams', 'out'))).map((d) => (fs.existsSync(path.join(d, 'cams')) ? path.join(d, 'cams') : d)).concat([path.join(e2e, 'cams')]));
    } finally {
        TMP.forEach((d) => { try { chmodTree(d); fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* left */ } });
    }
    ok(FUSE.hits.length === 2, '13 the fuse saw no request but its own two (nothing left the machine)', FUSE.hits.join(','));
    console.log((failed ? 'FAIL' : 'ok') + ' cams_check: ' + passed + ' passed, ' + failed + ' failed, ' + skipped + ' skipped (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
    process.exit(failed ? 1 : 0);
}

if (require.main === module) main();
