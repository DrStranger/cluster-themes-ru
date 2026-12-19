'use strict';
/**
 * cams_data_check.js - checks the data side of the car's speed cameras (Cat Clusters 0.33.0): the built-in base
 * (apps/cat_clusters/cams/base.json from tools/fixtures/cams/base/ by tools/cams_base.js), its ODbL words, and the
 * countries' table of the car (shared/cams_countries.js) against server/cams/countries.json:
 *
 *   node tools/cams_data_check.js [--verbose]
 *
 * One line per check ("ok", "FAIL"; "warn" and "info" for what is no failure), exit 1 on any failure, an uncaught
 * exception or an unhandled rejection. No network (a fuse fails any connection), nothing written.
 *   1. The fixtures: exactly the ten of the base's countries and MANIFEST.json; each gzip JSON with its area and its
 *      OpenStreetMap date; no user, uid, changeset or bounds; road geometry only for the roads of cameras facing
 *      forward or backward; their sha256 and counts as MANIFEST says; import's rules on a made-up answer.
 *   2. The build: tools/cams_base.js build() in memory = base.json and MANIFEST.json byte for byte, twice the same;
 *      base.json read as the car reads it: decode ok, set 'base', serial 0, built = the oldest fixture date, all 56
 *      countries in the header with the default modes, rows only of the base's countries and only warn ones, no mobile
 *      spot or zone, the attribution and licences of OpenStreetMap only, a key shorter than 2 (pack_data.py keeps the
 *      file whole); the numbers of the contract for the data of 16.12.2026.
 *   3. The sizes: 3 000 to 20 000 rows, JSON up to 256 KiB, raw deflate up to 64 KiB; older than 90 days: a warning.
 *   4. The table: 56 rows in the order of countries.json with its cc, ru, mode, mobile, legal and fetch; the English
 *      names; lht, grp and ban as the contract fixes them; the why lines (their words, where one is due, the letters
 *      they may use).
 *   5. line(): one case per branch, Russian and English, an unknown country, an unknown mode, nothing thrown.
 *   6. NOTICE item 11 word for word, SOURCES.md's table of the base.
 *   7. es2017_check on shared/cams_countries.js (the decode of base.json under node:8.16.2 runs in run_cams.sh).
 * Host only: Node 20 or later (it loads server/cams through tools/cams_base.js). Synthetic coordinates around the
 * synthetic point 10.0 N 10.0 E; the fixtures hold camera places and toll plazas of OpenStreetMap only.
 */
const fs = require('fs');
const net = require('net');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const VERBOSE = process.argv.indexOf('--verbose') >= 0;
let failed = 0, passed = 0, warned = 0;
function ok(cond, what, why) {
    if (cond) { passed++; console.log('ok   ' + what + (VERBOSE && why !== undefined ? ': ' + why : '')); } else { failed++; console.log('FAIL ' + what + (why !== undefined ? ': ' + String(why).slice(0, 600) : '')); }
    return !!cond;
}
const info = (s) => console.log('info ' + s);
const warn = (s) => { warned++; console.log('warn ' + s); };
process.on('uncaughtException', (e) => { console.log('FAIL uncaught exception: ' + (e && e.stack || e)); process.exit(1); });
process.on('unhandledRejection', (e) => { console.log('FAIL unhandled rejection: ' + (e && e.stack || e)); process.exit(1); });
// the network fuse: nothing here may connect anywhere
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function () { ok(false, 'no network: a connection was tried'); return realConnect.apply(this, arguments); };

const J = (x) => JSON.stringify(x);
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const B = require('./cams_base.js');
const P = require(path.join(ROOT, 'shared', 'cams_pack.js'));
const C = require(path.join(ROOT, 'shared', 'cams_countries.js'));
const COUNTRIES = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'cams', 'countries.json'), 'utf8')).countries;
const BASE_FILE = B.OUT_FILE;
const MANIFEST = B.MANIFEST_FILE;

/**
 * The contract's numbers (CONTRACT-CAMS §1.5, §D.2) for the OpenStreetMap answers of 2026-12-16T21:21:18Z; bytes and
 * sha256 since Receiver 0.33's section heading (server/cams/publish.js packBearing: 27 of the 30 sections that are no
 * toll corridor's carry the bearing of their first 300 m; was 129 562 B, e73c8d37...).
 */
const ACCEPT = { osmBase: '2026-12-16T21:21:18Z', rows: 3372, bytes: 129561, sha256: 'cc60e2bdb18b145f206880eba2aba87ee89c46f316c0a87605a3080babda4208',
    perCc: { RS: 567, HR: 1056, HU: 562, GR: 424, RO: 367, SI: 277, BG: 82, AL: 24, ME: 13, XK: 0 }, sections: 132, unofficial: 102, fixtures: 512218 };
const BASE_CC = ['RS', 'HR', 'ME', 'AL', 'XK', 'SI', 'BG', 'RO', 'GR', 'HU'];
const ATTR = '© OpenStreetMap contributors, ODbL; пункты оплаты — OpenStreetMap (ODbL); участки — по сообщениям прессы, неофициально';

/* ---------------- 1. the fixtures ---------------- */

const isCam = (e) => !!(e && e.type === 'node' && e.tags && e.tags.highway === 'speed_camera');
const FB = /forward|backward/i;
const MAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
function checkFixtures() {
    ok(J(B.BASE) === J(BASE_CC), '1 the base\'s countries: the server\'s Balkans not off by default (' + BASE_CC.join(' ') + ')', J(B.BASE));
    let names = [];
    try { names = fs.readdirSync(B.FIX_DIR).sort(); } catch (e) { names = []; }
    const want = BASE_CC.map((cc) => 'osm_' + cc + '.json.gz').concat(['MANIFEST.json']).sort();
    ok(J(names) === J(want), '1 tools/fixtures/cams/base: exactly the ten answers and MANIFEST.json', names.join(' '));
    let man = null;
    try { man = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); } catch (e) { man = null; }
    ok(!!man && man.v === 1 && man.files && typeof man.files === 'object' && man.base && typeof man.base === 'object', '1 MANIFEST.json: v 1, files, base');
    const m = man || { files: {}, base: {} };
    const bad = { read: [], area: [], ts: [], keys: [], mail: [], geom: [], sha: [], count: [] };
    let total = 0, oldest = null, geomKept = 0, fbCams = 0;
    BASE_CC.forEach((cc) => {
        const f = path.join(B.FIX_DIR, 'osm_' + cc + '.json.gz');
        let gz = null, j = null;
        try { gz = fs.readFileSync(f); j = JSON.parse(zlib.gunzipSync(gz).toString('utf8')); } catch (e) { bad.read.push(cc); return; }
        total += gz.length;
        const els = Array.isArray(j.elements) ? j.elements : [];
        if (!els.some((e) => e && e.type === 'area')) bad.area.push(cc);
        const ts = j.osm3s && j.osm3s.timestamp_osm_base;
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(String(ts))) bad.ts.push(cc); else if (!oldest || ts < oldest) oldest = ts;
        if (els.some((e) => e && ['user', 'uid', 'changeset', 'bounds'].some((k) => k in e))) bad.keys.push(cc);
        if (els.some((e) => e && e.tags && Object.keys(e.tags).some((k) => MAIL.test(String(e.tags[k]))))) bad.mail.push(cc);
        const fb = new Set(els.filter((e) => isCam(e) && (FB.test(String(e.tags.direction || '')) || FB.test(String(e.tags['camera:direction'] || '')))).map((e) => e.id));
        fbCams += fb.size;
        els.forEach((e) => {
            if (!e || e.type !== 'way' || !('geometry' in e)) return;
            if ((e.nodes || []).some((id) => fb.has(id))) geomKept++; else bad.geom.push(cc + ' w' + e.id);
        });
        const mf = m.files[cc] || {};
        if (mf.file !== 'osm_' + cc + '.json.gz' || mf.sha256 !== sha256(gz) || mf.osm_base !== ts) bad.sha.push(cc);
        if (mf.cameras !== els.filter(isCam).length) bad.count.push(cc);
    });
    ok(!bad.read.length, '1 each fixture: gzip and JSON', bad.read.join(' '));
    ok(!bad.area.length && !bad.ts.length, '1 each fixture: its area (told from an area without cameras) and osm3s.timestamp_osm_base', J([bad.area, bad.ts]));
    ok(!bad.keys.length, '1 no element keeps user, uid, changeset or bounds', bad.keys.join(' '));
    ok(!bad.mail.length, '1 no tag keeps an e-mail address', bad.mail.join(' '));
    ok(!bad.geom.length, '1 road geometry only for the roads of cameras facing forward or backward (' + geomKept + ' roads of ' + fbCams + ' such cameras)', bad.geom.slice(0, 8).join(' '));
    ok(!bad.sha.length && !bad.count.length && m.osm_base === oldest, '1 MANIFEST.json: each fixture\'s file, sha256, date and cameras; osm_base the oldest date', J([bad.sha, bad.count, m.osm_base, oldest]));
    info('1 fixtures ' + total + ' B (' + BASE_CC.map((cc) => cc + ' ' + (m.files[cc] ? m.files[cc].cameras : '?')).join(', ') + ' cameras)' + (oldest === ACCEPT.osmBase ? ', contract ' + ACCEPT.fixtures + ' B with Node 20\'s zlib' : ''));
    // import's rules on a made-up answer around the synthetic point (10.0 N, 10.0 E)
    const syn = { version: 0.6, generator: 'made up', osm3s: { timestamp_osm_base: '2026-12-01T00:00:00Z' }, elements: [
        { type: 'area', id: 3600000001 },
        { type: 'node', id: 1, lat: 10.0, lon: 10.0, timestamp: '2026-01-01T00:00:00Z', user: 'someone', uid: 7, changeset: 9, version: 2, tags: { highway: 'speed_camera', direction: 'Forward' } },
        { type: 'node', id: 2, lat: 10.01, lon: 10.0, user: 'someone', uid: 7, changeset: 9, tags: { highway: 'speed_camera', 'camera:direction': 'backward' } },
        { type: 'node', id: 3, lat: 10.02, lon: 10.0, user: 'x', tags: { highway: 'speed_camera', direction: '90', surface_survey: '2020-01-01_someone' + '@' + 'example.invalid', 'maxspeed:conditional': '30 @ (Mo-Fr 07:00-19:00)' } },
        { type: 'way', id: 11, nodes: [5, 1, 6], tags: { highway: 'primary' }, bounds: { minlat: 10 }, geometry: [{ lat: 9.99, lon: 10 }, { lat: 10, lon: 10 }, { lat: 10.001, lon: 10 }] },
        { type: 'way', id: 12, nodes: [7, 2], tags: { highway: 'primary' }, geometry: [{ lat: 10.009, lon: 10 }, { lat: 10.01, lon: 10 }] },
        { type: 'way', id: 13, nodes: [8, 3], tags: { highway: 'primary' }, geometry: [{ lat: 10.019, lon: 10 }, { lat: 10.02, lon: 10 }] },
        { type: 'relation', id: 21, user: 'x', uid: 1, changeset: 2, bounds: {}, tags: { type: 'enforcement', enforcement: 'maxspeed' }, members: [] }] };
    const before = J(syn);
    let r = null;
    try { r = B.importAnswer(syn, 'RS'); } catch (e) { r = { err: e.message }; }
    let t = null;
    try { t = r && r.gz ? JSON.parse(zlib.gunzipSync(r.gz).toString('utf8')) : null; } catch (e) { t = null; }
    const el = (id, type) => (t ? t.elements.find((e) => e.id === id && e.type === type) : null) || {};
    ok(!!t && J(syn) === before && t.elements.every((e) => !['user', 'uid', 'changeset', 'bounds'].some((k) => k in e)) && el(1, 'node').version === 2 && el(1, 'node').timestamp === '2026-01-01T00:00:00Z' &&
        J(el(3, 'node').tags) === J({ highway: 'speed_camera', direction: '90', 'maxspeed:conditional': '30 @ (Mo-Fr 07:00-19:00)' }) &&
        'geometry' in el(11, 'way') && 'geometry' in el(12, 'way') && !('geometry' in el(13, 'way')) && r.cameras === 3 && r.relations === 1 && r.osmBase === '2026-12-01T00:00:00Z' &&
        J(Object.keys(t)) === J(Object.keys(syn)) && zlib.gunzipSync(r.gz).toString('utf8') === J(t),
        '1 import on a made-up answer: user, uid, changeset, bounds and a tag with an e-mail gone, the rest kept; geometry only of the roads of forward / backward cameras; minified; the input untouched', J(r && r.err));
    const refused = (j, cc) => { try { B.importAnswer(j, cc); return null; } catch (e) { return e.message; } };
    const noArea = JSON.parse(before); noArea.elements.shift();
    const noTs = JSON.parse(before); delete noTs.osm3s;
    const err = JSON.parse(before); err.remark = 'runtime error: Query timed out';
    ok(!!refused(JSON.parse(before), 'BA') && !!refused(JSON.parse(before), 'DE') && !!refused(noArea, 'RS') && !!refused(noTs, 'RS') && !!refused(err, 'RS') && refused(JSON.parse(before), 'XK') === null,
        '1 import refuses a country off by default (BA, DE), an answer without its area, its date, or with an error remark');
}

/* ---------------- 2. the build ---------------- */

function checkBuild() {
    let b1 = null, b2 = null, err = null;
    try { b1 = B.build(); b2 = B.build(); } catch (e) { err = e.message; }
    let file = null, manFile = null;
    try { file = fs.readFileSync(BASE_FILE); } catch (e) { file = null; }
    try { manFile = fs.readFileSync(MANIFEST); } catch (e) { manFile = null; }
    ok(!err && b1 && b2 && b1.json.equals(b2.json) && b1.manifest.equals(b2.manifest), '2 cams_base.js build() twice in memory: the same bytes', err);
    ok(!!b1 && !!file && file.equals(b1.json), '2 apps/cat_clusters/cams/base.json = a build in memory, byte for byte (no line break at the end)',
        file && b1 ? file.length + ' B ' + sha256(file).slice(0, 12) + ' vs ' + b1.json.length + ' B ' + sha256(b1.json).slice(0, 12) : 'missing');
    ok(!!b1 && !!manFile && manFile.equals(b1.manifest), '2 MANIFEST.json = a build in memory, byte for byte');
    let obj = null;
    try { obj = JSON.parse((file || Buffer.from('')).toString('utf8')); } catch (e) { obj = null; }
    const d = P.decode(obj);
    ok(d.ok, '2 base.json: cams_pack.decode accepts it', d.error);
    if (!d.ok) return null;
    const man = (() => { try { return JSON.parse(manFile.toString('utf8')); } catch (e) { return {}; } })();
    ok(d.meta.set === 'base' && d.meta.serial === 0 && d.meta.built === man.osm_base && !!b1 && d.meta.built === b1.osmBase && d.meta.v === 1,
        '2 set base, serial 0, built = the oldest OpenStreetMap date of the fixtures (' + d.meta.built + ')', J([d.meta.set, d.meta.serial, d.meta.built, man.osm_base]));
    const hdr = d.meta.cc;
    const wrong = COUNTRIES.filter((c) => !hdr[c.cc] || hdr[c.cc].mode !== c.mode || hdr[c.cc].mobile !== (c.mobile !== false)).map((c) => c.cc);
    ok(Object.keys(hdr).length === 56 && !wrong.length, '2 the header names all 56 countries with the default modes and mobile flags of countries.json', wrong.join(' '));
    const per = {};
    for (let i = 0; i < d.n; i++) per[d.cc[i]] = (per[d.cc[i]] || 0) + 1;
    const out = Object.keys(per).filter((cc) => BASE_CC.indexOf(cc) < 0 || !hdr[cc] || hdr[cc].mode !== 'warn');
    ok(!out.length, '2 rows only of the base\'s countries, and only of countries that warn (' + Object.keys(per).length + ' countries)', out.map((cc) => cc + ' ' + per[cc]).join(', '));
    const mz = d.type.filter((t) => t === 'mobile_zone' || t === 'zone').length;
    ok(mz === 0, '2 no mobile spot and no zone (none in the region\'s OpenStreetMap)', mz);
    ok(d.meta.attr === ATTR && d.meta.attr.indexOf('© OpenStreetMap contributors') === 0, '2 the attribution: OpenStreetMap\'s (ODbL), the toll plazas\', the press', d.meta.attr);
    ok(J(d.meta.lic) === J([['osm', 'ODbL-1.0', '© OpenStreetMap contributors, ODbL'], ['rs_toll', 'ODbL-1.0', 'пункты оплаты — OpenStreetMap (ODbL); участки — по сообщениям прессы, неофициально']]),
        '2 the licences: exactly osm and rs_toll, ODbL-1.0', J(d.meta.lic));
    ok(Object.keys(obj).some((k) => k.length < 2) && ['v', 'n', 't', 'c', 'q', 'k'].every((k) => k in obj), '2 the object has keys shorter than 2 (v n t c q k): pack_data.py keeps the file whole');
    const secs = Object.keys(d.sec).map((k) => d.sec[k]);
    const unoff = secs.filter((s) => s.unofficial).length;
    if (d.meta.built === ACCEPT.osmBase) {
        const perOk = Object.keys(ACCEPT.perCc).every((cc) => (per[cc] || 0) === ACCEPT.perCc[cc]);
        ok(d.n === ACCEPT.rows && file.length === ACCEPT.bytes && sha256(file) === ACCEPT.sha256 && perOk && secs.length === ACCEPT.sections && unoff === ACCEPT.unofficial,
            '2 the data of 16.12.2026 as the contract has it: 3 372 rows (RS 567, HR 1 056, HU 562, GR 424, RO 367, SI 277, BG 82, AL 24, ME 13), 129 561 B, sha256 cc60e2bd..., 132 sections (102 unofficial)',
            J([d.n, file.length, sha256(file).slice(0, 12), per, secs.length, unoff]));
    } else info('2 not the data of 16.12.2026 (' + d.meta.built + '): the contract\'s numbers not compared');
    const known = (cc) => { let n = 0, k = 0; for (let i = 0; i < d.n; i++) if (d.cc[i] === cc && d.type[i] !== 'average_section') { n++; if (d.brg[i] >= 0 || d.bi[i]) k++; } return n ? Math.round(100 * k / n) + ' %' : '-'; };
    info('2 base.json: ' + d.n + ' rows, ' + file.length + ' B, sha256 ' + sha256(file) + '; direction known: ' + BASE_CC.filter((cc) => per[cc]).map((cc) => cc + ' ' + known(cc)).join(', '));
    return { d, file, obj };
}

/* ---------------- 3. the sizes ---------------- */

function checkSizes(b) {
    if (!b) { ok(false, '3 the sizes: no base to measure'); return; }
    const raw = zlib.deflateRawSync(b.file, { level: 9, memLevel: 9 });
    ok(b.d.n >= 3000 && b.d.n <= 20000, '3 rows between 3 000 and 20 000', b.d.n);
    ok(b.file.length <= 256 * 1024, '3 JSON at most 256 KiB', b.file.length);
    ok(raw.length <= 64 * 1024, '3 raw deflate level 9 (as pack_data.py stores it) at most 64 KiB', raw.length);
    info('3 base.json ' + b.file.length + ' B, raw deflate ' + raw.length + ' B, gzip ' + zlib.gzipSync(b.file, { level: 9 }).length + ' B');
    const age = Math.floor((Date.now() - Date.parse(b.d.meta.built)) / 86400000);
    if (age > B.MAX_AGE_DAYS) warn('3 the base is ' + age + ' days old (OpenStreetMap of ' + b.d.meta.built.slice(0, 10) + '): renew it (tools/cams_base.js import, build)');
    else info('3 the base is ' + age + ' days old (renew after ' + B.MAX_AGE_DAYS + ')');
}

/* ---------------- 4. the table ---------------- */

const EN = ['Serbia', 'Croatia', 'Bosnia and Herzegovina', 'Montenegro', 'North Macedonia', 'Albania', 'Kosovo', 'Slovenia', 'Bulgaria', 'Romania', 'Greece', 'Hungary', 'Germany', 'Austria',
    'Switzerland', 'Liechtenstein', 'Poland', 'Czechia', 'Slovakia', 'France', 'Belgium', 'Netherlands', 'Luxembourg', 'United Kingdom', 'Ireland', 'Monaco', 'Italy', 'Spain', 'Portugal',
    'Malta', 'Cyprus', 'San Marino', 'Andorra', 'Vatican City', 'Denmark', 'Norway', 'Sweden', 'Finland', 'Iceland', 'Estonia', 'Latvia', 'Lithuania', 'Ukraine', 'Moldova', 'Belarus',
    'Russia (European part)', 'Turkey (Thrace)', 'Georgia', 'Armenia', 'Azerbaijan', 'Kazakhstan (European part)', 'Faroe Islands', 'Gibraltar', 'Isle of Man', 'Jersey', 'Guernsey'];
const LHT = ['GB', 'IE', 'MT', 'CY', 'IM', 'JE', 'GG'];
const BAN = ['DE', 'CH', 'LI', 'TR', 'FR', 'MC', 'NO'];
const GRP = { DE: 'de', CH: 'ch', LI: 'ch', TR: 'tr', BA: 'unclear', MK: 'unclear', SK: 'unclear', CY: 'unclear', KZ: 'unstudied', FO: 'unstudied', GI: 'unstudied', IM: 'unstudied', JE: 'unstudied', GG: 'unstudied' };
/** The why lines of the contract (§3.4): by country, else by the group, else by the law. */
const WHY = {
    DE: ['водителю нельзя: 75 евро и балл', 'drivers may not use it: 75 euros and a point'], CH: ['запрещено законом, даже в телефоне', 'banned by law, even on a phone'],
    LI: ['как в Швейцарии: считаем запрещённым', 'as in Switzerland: taken as banned'], TR: ['запрещено законом', 'banned by law'],
    FR: ['только зона: точное место нельзя по закону', 'zones only: exact places are banned by law'], MC: ['только зона, как во Франции', 'zones only, as in France'],
    NO: ['только стационарные: о мобильных камерах нельзя', 'fixed cameras only: no mobile cameras'],
    unclear: ['закон неясен — выключено, включается на сервере', 'law unclear: off, can be switched on at your server'], unstudied: ['не изучено — выключено', 'not researched: off'],
    warnUnclear: ['закон неясен, запрета не нашли', 'law unclear, no ban found'], none: ['', '']
};
const whyOf = (c) => WHY[c.cc] || WHY[GRP[c.cc]] || (c.legal === 'unclear' ? WHY.warnUnclear : WHY.none);
const RU_OK = /^[А-Яа-яЁё0-9 ,.:—\-«»()]*$/;
function checkTable() {
    const R = C.ROWS;
    ok(Array.isArray(R) && R.length === 56 && J(R.map((r) => r[0])) === J(COUNTRIES.map((c) => c.cc)), '4 cams_countries.js: 56 rows in the order of countries.json');
    const diff = [];
    COUNTRIES.forEach((c, i) => {
        const r = C.byCc(c.cc);
        if (!r) { diff.push(c.cc + ' missing'); return; }
        ['ru', 'mode', 'legal'].forEach((k) => { if (r[k] !== c[k]) diff.push(c.cc + ' ' + k); });
        if (r.mobile !== (c.mobile !== false)) diff.push(c.cc + ' mobile');
        if (r.fetch !== (c.fetch !== false)) diff.push(c.cc + ' fetch');
        if (R[i] && (R[i][1] !== r.mode || R[i][5] !== r.ru)) diff.push(c.cc + ' row/byCc');
    });
    ok(!diff.length, '4 cc, ru, mode, mobile, legal and fetch equal countries.json', diff.join(', '));
    const en = COUNTRIES.map((c) => (C.byCc(c.cc) || {}).en);
    ok(J(en) === J(EN), '4 the English names', en.filter((x, i) => x !== EN[i]).join(', '));
    const lht = COUNTRIES.filter((c) => (C.byCc(c.cc) || {}).lht === true).map((c) => c.cc);
    const ban = COUNTRIES.filter((c) => (C.byCc(c.cc) || {}).ban === true).map((c) => c.cc);
    const grp = COUNTRIES.filter((c) => (C.byCc(c.cc) || {}).grp !== (GRP[c.cc] || '')).map((c) => c.cc);
    ok(J(lht.slice().sort()) === J(LHT.slice().sort()) && COUNTRIES.every((c) => typeof (C.byCc(c.cc) || {}).lht === 'boolean'), '4 lht exactly at GB IE MT CY IM JE GG', lht.join(' '));
    ok(J(ban.slice().sort()) === J(BAN.slice().sort()) && COUNTRIES.every((c) => typeof (C.byCc(c.cc) || {}).ban === 'boolean'), '4 ban exactly at DE CH LI TR FR MC NO', ban.join(' '));
    ok(!grp.length, '4 grp: de DE; ch CH LI; tr TR; unclear BA MK SK CY; unstudied KZ FO GI IM JE GG; else empty', grp.join(' '));
    const due = [], words = [], letters = [];
    COUNTRIES.forEach((c) => {
        const r = C.byCc(c.cc) || {};
        const need = c.mode !== 'warn' || c.mobile === false || c.legal !== 'allowed';
        if (need && (!r.whyRu || !r.whyEn)) due.push(c.cc);
        const w = whyOf(c);
        if (r.whyRu !== w[0] || r.whyEn !== w[1]) words.push(c.cc + ' ' + J([r.whyRu, r.whyEn]));
        const ru = String(r.whyRu), enw = String(r.whyEn);
        if (ru.length > 56 || !RU_OK.test(ru) || !/^[\x20-\x7e]*$/.test(enw) || /[€§Ö©]/.test(ru + enw + r.ru + r.en)) letters.push(c.cc);
    });
    ok(!due.length, '4 a why in Russian and English for every country not warn, without mobile spots, or whose law is not allowed', due.join(' '));
    ok(!words.length, '4 the why lines word for word as the contract\'s table (§3.4)', words.slice(0, 4).join(' | '));
    ok(!letters.length, '4 the why lines: Russian at most 56 letters of Cyrillic, digits, space and ,.:—-«»(); English ASCII; no € § Ö © anywhere', letters.join(' '));
}

/* ---------------- 5. line() ---------------- */

function checkLine() {
    const T = {
        ru: { off: 'выключено на вашем сервере', banOn: 'включено на вашем сервере, хотя там это запрещено', banExact: 'точные места включены на вашем сервере, хотя там это запрещено',
            banMobile: 'мобильные включены на вашем сервере, хотя там это запрещено', on: 'включено на вашем сервере', none: 'камер в базе нет' },
        en: { off: 'switched off at your server', banOn: 'on at your server, though it is banned there', banExact: 'exact places on at your server, though that is banned there',
            banMobile: 'mobile cameras on at your server, though that is banned there', on: 'switched on at your server', none: 'no cameras in the base' }
    };
    const cases = [];
    ['ru', 'en'].forEach((lang) => {
        const t = T[lang], i = lang === 'ru' ? 0 : 1;
        const name = (cc) => (C.byCc(cc) || {})[lang];
        cases.push(
            ['RS warn', ['RS', 'warn', lang], [name('RS'), '', false]],
            ['DE off (the default)', ['DE', 'off', lang], [name('DE'), WHY.DE[i], false]],
            ['DE warn (banned, on at the server)', ['DE', 'warn', lang], [name('DE'), t.banOn, true]],
            ['CH zone (banned, on at the server)', ['CH', 'zone', lang], [name('CH'), t.banOn, true]],
            ['FR warn (exact places)', ['FR', 'warn', lang], [name('FR'), t.banExact, true]],
            ['FR zone (the default)', ['FR', 'zone', lang], [name('FR'), WHY.FR[i], false]],
            ['FR off', ['FR', 'off', lang], [name('FR'), t.off, false]],
            ['NO warn (the default, no mobile)', ['NO', 'warn', lang], [name('NO'), WHY.NO[i], false]],
            ['NO warn with mobile spots', ['NO', 'warn', lang, true], [name('NO'), t.banMobile, true]],
            ['BA warn (unclear, on at the server)', ['BA', 'warn', lang], [name('BA'), t.on, false]],
            ['SK zone (unclear, on at the server)', ['SK', 'zone', lang], [name('SK'), t.on, false]],
            ['RS off', ['RS', 'off', lang], [name('RS'), t.off, false]],
            ['RS warn with no rows', ['RS', 'warn', lang, true, 0], [name('RS'), t.none, false]],
            ['XK warn with no rows (its why first)', ['XK', 'warn', lang, true, 0], [name('XK'), WHY.warnUnclear[i], false]],
            ['RS a mode none of the three', ['RS', 'x', lang], [name('RS'), '', false]],
            ['DE a mode none of the three', ['DE', 'maybe', lang], [name('DE'), WHY.DE[i], false]]);
    });
    const bad = [];
    cases.forEach((c) => {
        let r;
        try { r = C.line.apply(null, c[1]); } catch (e) { r = 'threw ' + e.message; }
        const got = r && typeof r === 'object' ? [r.name, r.text, r.warn] : r;
        if (J(got) !== J(c[2])) bad.push(c[1][2] + ' ' + c[0] + ': ' + J(got));
    });
    ok(!bad.length, '5 line(): one case per branch (off at the server, banned on: warn, exact places, mobile spots; on; the default\'s why; no rows), Russian and English (' + cases.length + ' cases)', bad.slice(0, 4).join(' | '));
    let odd = [];
    try { odd = [C.line('ZZ', 'warn', 'ru'), C.line(null), C.line(undefined, undefined, undefined), C.line('rs', 'warn', 'ru'), C.line({}, 'warn', 'en')]; } catch (e) { odd = ['threw ' + e.message]; }
    ok(odd.length === 5 && odd.every((x) => x === null), '5 line(): an unknown country (ZZ, null, lower case, an object) -> null, nothing thrown', J(odd));
    let noLang = null;
    try { noLang = C.line('DE', 'off'); } catch (e) { noLang = 'threw'; }
    ok(!!noLang && noLang.text === WHY.DE[0] && noLang.name === 'Германия', '5 line() without a language: Russian', J(noLang));
}

/* ---------------- 6. NOTICE and SOURCES ---------------- */

const NOTICE_11 = [
    '11. The built-in camera base (cams/base.json, packed into cams.pack) is a database derived from OpenStreetMap: the',
    '   speed-camera nodes and enforcement relations of Serbia, Croatia, Montenegro, Albania, Kosovo, Slovenia, Bulgaria,',
    '   Romania, Greece and Hungary, and Serbia\'s toll plazas for the unofficial average-speed sections (which plazas form',
    '   the measured corridors is a fact reported by the Serbian press in July 2025; no press text is copied).',
    '   © OpenStreetMap contributors. The base is available under the Open Data Commons Open Database License (ODbL) 1.0,',
    '   https://opendatacommons.org/licenses/odbl/1-0/ (see https://www.openstreetmap.org/copyright); the app\'s code stays',
    '   MIT. It is rebuilt byte for byte from the saved OpenStreetMap answers in tools/fixtures/cams/base/ by',
    '   tools/cams_base.js. The camera packs the app downloads from the owner\'s own server carry their own attribution',
    '   (shown on the cameras page) and are never redistributed.'].join('\n');
function checkNotice() {
    let notice = '', sources = '';
    try { notice = fs.readFileSync(path.join(ROOT, 'apps', 'cat_clusters', 'NOTICE'), 'utf8'); } catch (e) { notice = ''; }
    try { sources = fs.readFileSync(path.join(ROOT, 'tools', 'fixtures', 'cams', 'SOURCES.md'), 'utf8'); } catch (e) { sources = ''; }
    const at11 = notice.indexOf(NOTICE_11), at10 = notice.indexOf('\n10. '), atEnd = notice.indexOf('\n----');
    ok(at11 > at10 && at10 > 0 && at11 < atEnd && /Open Database License/.test(notice) && /cams\/base\.json/.test(notice),
        '6 apps/cat_clusters/NOTICE: item 11 word for word, after item 10 and before the licence texts (Open Database License, cams/base.json)', J([at10, at11, atEnd]));
    const row = sources.split('\n').find((l) => /^\| `base\/osm_<CC>\.json\.gz` for /.test(l)) || '';
    ok(/The built-in camera base \(tools\/cams_base\.js, apps\/cat_clusters\/cams\/base\.json\)/.test(sources) && BASE_CC.every((cc) => row.indexOf(' ' + cc + ' ') > 0 || row.indexOf(' ' + cc + ' |') > 0) &&
        /ODbL 1\.0/.test(row) && /tools\/cams_base\.js import/.test(row) && /data of 2026-12-16T21:21:18Z/.test(row),
        '6 tools/fixtures/cams/SOURCES.md: the table of base/osm_<CC>.json.gz (the ten countries, the source, ODbL, how it was cut)', row.slice(0, 120));
}

/* ---------------- 7. ES2017 ---------------- */

function checkEs() {
    const ES = require('./es2017_check.js');
    const f = path.join(ROOT, 'shared', 'cams_countries.js');
    const r = ES.checkSource(fs.readFileSync(f, 'utf8'), f, true);
    ok(!r.compile && !r.token && !r.syntax.length && !r.lib.length, '7 shared/cams_countries.js: ES2017, no library call newer than Node 8 (es2017_check)', J([r.compile, r.token, r.syntax, r.lib]).slice(0, 300));
    const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'cat_clusters', 'app.json'), 'utf8'));
    ok((app.shared || []).indexOf('cams_countries.js') >= 0 && (app.shared || []).indexOf('cams_pack.js') >= 0, '7 app.json "shared" lists cams_countries.js and cams_pack.js (the car reads base.json with them)');
}

function main() {
    const t0 = Date.now();
    checkFixtures();
    const b = checkBuild();
    checkSizes(b);
    checkTable();
    checkLine();
    checkNotice();
    checkEs();
    console.log('\n' + passed + ' ok, ' + failed + ' failed, ' + warned + ' warnings (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s, ' + process.version + ')');
    process.exit(failed ? 1 : 0);
}

main();
