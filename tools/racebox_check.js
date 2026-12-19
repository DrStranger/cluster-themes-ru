'use strict';
/**
 * racebox_check.js - checks the receiver's RaceBox files (server/RACEBOX.md): the reader, the sync with the car's
 * trip, the merged files and the pages, on synthetic files only (made here: no real track, no real position).
 *
 *   node tools/racebox_check.js
 *
 * One line per check ("ok", "FAIL", "info"), exit 1 on any failure.
 *   1. The reader: RaceBox's CSV (custom layout, CRLF, a BOM, the extended header, the Telemetry Overlay and
 *      RaceRender presets, bike mode, mph and m/s by the header and by the positions, a time without a zone), seconds
 *      instead of ISO time (refused: no_time), garbage, an empty file, too big; RaceBox's VBO (minutes, longitude
 *      positive west, the date from the comments, past midnight), a VBO without a date line.
 *   2. The sync (racebox_sync.js): the car's clock off by -2.5 .. +187 s, drifting 0 .. 120 ppm, its speed 2 % high
 *      and quantised, rows jittered: the offset within 20 ms; laps that look alike ('low', laps); another trip
 *      ('bad'); a car standing still ('clock').
 *   3. Through the receiver (real HTTP): a car's trip by its segments, the upload (multipart), the file's page, the
 *      trip page's box, the merged CSV / OpenLap CSV / VBO (one line per RaceBox sample; the car's revs at each
 *      sample's true time within 10 rpm), the source back byte for byte, a duplicate, a second upload of the same
 *      session to another car refused, delete, rematch, the sweep after a late trip, the limits (413, 415, 403, 400),
 *      ids that do not match (404), no script on the pages, the file name cleaned; a stalled download never holds an
 *      upload; refused files leave no open file; a file whose match fails waits an hour, the others go on.
 *   4. Privacy: no coordinate in the receiver's log.
 *   5. Memory: a 3 h session at 25 Hz and a 3 h trip: upload, match, the merged CSV and VBO by a receiver of its own
 *      (node server/receiver.js) under a 96 MB heap; a 3 h session with no trip; the process under 230 MB (its
 *      container has 256 MB).
 * Node 20 or later. Data in temporary folders, removed at the end.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const { Readable } = require('stream');
const child = require('child_process');

const ROOT = path.join(__dirname, '..');
const F = require(path.join(ROOT, 'shared', 'rec_format.js'));
const R = require(path.join(ROOT, 'server', 'lib', 'racebox.js'));
const Y = require(path.join(ROOT, 'server', 'lib', 'racebox_sync.js'));
const U = require(path.join(ROOT, 'server', 'lib', 'racebox_upload.js'));
const Recv = require(path.join(ROOT, 'server', 'receiver.js'));

let passed = 0, failed = 0;
const t00 = Date.now();
function ok(cond, name, detail) {
    if (cond) { passed++; console.log('ok ' + name); }
    else { failed++; console.log('FAIL ' + name + (detail !== undefined ? ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const info = (s) => console.log('info ' + s);
process.on('unhandledRejection', (e) => { console.log('FAIL unhandled rejection :: ' + (e && e.stack || e)); process.exit(1); });

const DIRS = [];
function tmpDir() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rbcheck-')); DIRS.push(d); return d; }

/* ---------------- a synthetic drive ---------------- */

// a made-up place in the open ocean, far from any road: the files here are synthetic
const LAT0 = -10.5, LON0 = -20.25;
let seed = 11;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const gauss = () => { let s = 0; for (let i = 0; i < 6; i++) s += rnd(); return (s - 3) / Math.sqrt(0.5); };

/** A road drive, not periodic: stands 20 s, then speeds from several slow waves, launches and stops. km/h at s seconds. */
function road(s) {
    if (s < 20) return 0;
    const u = s - 20;
    const v = 70 + 35 * Math.sin(u / 23) + 18 * Math.sin(u / 7.3 + 1) + 10 * Math.sin(u / 2.9 + 2) + 25 * Math.sin(u / 61 + 0.5);
    const ramp = Math.min(1, u / 8);
    return Math.max(0, v * ramp);
}
/** Laps on a track: 90 s; vary: how much each lap differs (km/h at the turns and on the straights). */
function trackOf(vary) {
    return (s) => {
        const t = ((s % 90) + 90) % 90, lap = Math.floor(s / 90);
        const k = [[0, 60], [15, 160], [22, 70], [35, 140], [42, 50], [55, 120], [66, 90], [78, 170], [90, 60]];
        const v = (i) => k[i][1] + vary * Math.sin(lap * 1.7 + (i % 8) * 2.3);
        for (let i = 0; i + 1 < k.length; i++) if (t >= k[i][0] && t < k[i + 1][0]) {
            const w = (t - k[i][0]) / (k[i + 1][0] - k[i][0]);
            return v(i) + (v(i + 1) - v(i)) * (0.5 - 0.5 * Math.cos(Math.PI * w));
        }
        return 60;
    };
}
const alike = trackOf(0.02), track = trackOf(4);
const rpmAt = (s) => 3000 + 2000 * Math.sin(2 * Math.PI * s / 20);

/**
 * A RaceBox session: 25 Hz from t0 (utc ms) for dur s of the profile fn (s from the profile's own zero at p0 ms).
 * -> { utc[], kmh[], lat[], lon[], gx[], gy[], hdg[], alt[] }
 */
function session(fn, t0, p0, dur, o) {
    const opt = o || {};
    const n = Math.floor(dur * 25);
    const out = { utc: [], kmh: [], lat: [], lon: [], gx: [], gy: [], gz: [], hdg: [], alt: [], rx: [], ry: [], rz: [], lap: [] };
    let lat = LAT0, lon = LON0, hdg = 30;
    for (let j = 0; j < n; j++) {
        if (opt.drop && j % 97 === 50) continue;                 // a dropped sample now and then (80 ms gap)
        const u = t0 + 40 * j;
        const s = (u - p0) / 1000;
        const v = fn(s);
        const a = (fn(s + 0.02) - fn(s - 0.02)) / 0.04 / 3.6 / 9.80665;
        const turn = 8 * Math.sin(s / 13);                        // deg/s
        hdg = (hdg + turn * 0.04 + 360) % 360;
        const d = v / 3.6 * 0.04;
        lat += d * Math.cos(hdg * Math.PI / 180) / 111320;
        lon += d * Math.sin(hdg * Math.PI / 180) / (111320 * Math.cos(lat * Math.PI / 180));
        out.utc.push(u); out.kmh.push(Math.max(0, v + 0.05 * gauss())); out.lat.push(lat); out.lon.push(lon);
        out.gx.push(a); out.gy.push(-(v / 3.6) * (turn * Math.PI / 180) / 9.80665); out.gz.push(1); out.hdg.push(hdg); out.alt.push(120 + 5 * Math.sin(s / 50));
        out.rx.push(0.1); out.ry.push(-0.2); out.rz.push(-turn); out.lap.push(0);
    }
    return out;
}

const iso = (ms) => new Date(ms).toISOString();
const f = (v, d) => v.toFixed(d);

/** RaceBox's custom CSV (o: { eol, bom, ext, speed: 'kmh'|'mph'|'mps', head (a header line), time (ms -> text) }). */
function rbCsv(sx, o) {
    const p = o || {};
    const eol = p.eol || '\r\n';
    const k = p.speed === 'mph' ? 1 / 1.609344 : p.speed === 'mps' ? 1 / 3.6 : 1;
    let s = (p.bom ? '\ufeff' : '') + (p.ext ? 'Format,RaceBox\r\nData Source,RaceBox Mini S\r\nDate UTC,' + iso(sx.utc[0]) + '\r\nTrack,Synthetic\r\nLaps,0\r\n\r\n' : '');
    s += (p.head || 'Record,Time,Latitude,Longitude,Altitude,Speed,GForceX,GForceY,GForceZ,Lap,GyroX,GyroY,GyroZ') + eol;
    const time = p.time || iso;
    for (let i = 0; i < sx.utc.length; i++) {
        s += (i + 1) + ',' + time(sx.utc[i], i) + ',' + f(sx.lat[i], 7) + ',' + f(sx.lon[i], 7) + ',' + f(sx.alt[i], 1) + ',' + f(sx.kmh[i] * k, 2) + ',' +
            f(sx.gx[i], 3) + ',' + f(sx.gy[i], 3) + ',' + f(sx.gz[i], 3) + ',' + sx.lap[i] + ',' + f(sx.rx[i], 2) + ',' + f(sx.ry[i], 2) + ',' + f(sx.rz[i], 2) + eol;
    }
    return s;
}

const pad2 = (n) => String(n).padStart(2, '0');
const sgn = (v, w, d) => (v < 0 ? '-' : '+') + Math.abs(v).toFixed(d).padStart(w + d + 1, '0');

/** RaceBox's VBO (o: { noDate }). */
function rbVbo(sx, o) {
    const p = o || {};
    const d0 = new Date(sx.utc[0]);
    const dmy = pad2(d0.getUTCDate()) + '/' + pad2(d0.getUTCMonth() + 1) + '/' + d0.getUTCFullYear();
    let s = 'File created on ' + (p.created || dmy) + ' @ 13:30\r\n\r\n[header]\r\ntime\r\nlatitude\r\nlongitude\r\nvelocity kmh\r\nheading\r\nheight\r\nLongAcc\r\nLatAcc\r\nVertAcc\r\n' +
        'x-rotation-gyroscope\r\ny-rotation-gyroscope\r\nz-rotation-gyroscope\r\nsatellites\r\n\r\n[comments]\r\nGenerated by RaceBox\r\nSerial Number : 1234567890\r\n' +
        (p.noDate ? '' : 'UTC Date Started : ' + dmy + ' ' + pad2(d0.getUTCHours()) + ':' + pad2(d0.getUTCMinutes()) + '\r\n') + 'Venue : Synthetic\r\n\r\n' +
        '[laptiming]\r\nStart        +00000.00000 +000000.00000 +00000.00001 +000000.00001 \u00ac   Start / Finish\r\n\r\n' +
        '[column names]\r\ntime lat lng velocity heading height LongAcc LatAcc VertAcc x-rotation-gyroscope y-rotation-gyroscope z-rotation-gyroscope sats\r\n\r\n[data]\r\n';
    for (let i = 0; i < sx.utc.length; i++) {
        const t = new Date(sx.utc[i]);
        const tod = pad2(t.getUTCHours()) + pad2(t.getUTCMinutes()) + pad2(t.getUTCSeconds()) + '.' + pad2(Math.floor(t.getUTCMilliseconds() / 10));
        s += tod + ' ' + sgn(sx.lat[i] * 60, 5, 5) + ' ' + sgn(-sx.lon[i] * 60, 6, 5) + ' ' + sx.kmh[i].toFixed(3).padStart(7, '0') + ' ' + sx.hdg[i].toFixed(2).padStart(6, '0') + ' ' +
            sgn(sx.alt[i], 5, 2) + ' ' + sgn(sx.gx[i], 1, 3) + ' ' + sgn(sx.gy[i], 1, 3) + ' ' + sgn(sx.gz[i], 1, 3) + ' ' + sgn(sx.rx[i], 1, 3) + ' ' + sgn(sx.ry[i], 1, 3) + ' ' +
            sgn(sx.rz[i], 2, 3) + ' 16\r\n';
    }
    return s;
}

const parse = (text, opts) => R.parse(Readable.from([Buffer.from(text)]), opts);

/* ======================= 1. the reader ======================= */

async function checkReader() {
    const T0 = Date.UTC(2026, 11, 14, 9, 0, 0);
    const sx = session(road, T0, T0, 180, { drop: true });
    const n = sx.utc.length;
    const close = (p, what) => {
        if (!p.ok) return false;
        let dp = 0, dv = 0, dt = 0;
        for (let i = 0; i < n; i++) {
            dp = Math.max(dp, Math.abs(p.rb.lat[i] - sx.lat[i]), Math.abs(p.rb.lon[i] - sx.lon[i]));
            dv = Math.max(dv, Math.abs(p.rb.kmh[i] - sx.kmh[i]));
            dt = Math.max(dt, Math.abs(p.rb.utc[i] - sx.utc[i]));
        }
        const good = p.rb.n === n && dp < 2e-7 && dv < (what === 'mps' ? 0.02 : what === 'mph' ? 0.01 : 0.006) && dt === 0;
        if (!good) info('reader ' + what + ': n ' + p.rb.n + '/' + n + ' dpos ' + dp + ' dv ' + dv + ' dt ' + dt);
        return good;
    };
    let p = await parse(rbCsv(sx));
    ok(p.ok && p.kind === 'csv' && close(p, 'csv') && p.unit === 'km/h' && Math.abs(p.hz - 24.7) < 0.3 && p.warnings.indexOf('heading_made') >= 0,
        '1 CSV, custom layout, CRLF: every sample, positions to 1e-7 deg, km/h found from the positions, ~24.7 Hz with drops, the heading made', { e: p.error, hz: p.hz, unit: p.unit, w: p.warnings });
    ok(p.ok && Math.abs(p.rb.gz[0] - 1) < 1e-6 && Math.abs(p.rb.gx[500] - sx.gx[500]) < 6e-4 && Math.abs(p.rb.rz[500] - sx.rz[500]) < 6e-3, '1 CSV: G and gyro columns kept');
    let hd = 0;
    for (let i = 100; i < n; i++) if (sx.kmh[i] > 20) hd = Math.max(hd, Math.min(Math.abs(p.rb.hdg[i] - sx.hdg[i]), 360 - Math.abs(p.rb.hdg[i] - sx.hdg[i])));
    ok(hd < 2, '1 CSV: the heading made from the positions within 2 deg of the true one', hd);
    p = await parse(rbCsv(sx, { eol: '\n', bom: true, ext: true }));
    ok(p.ok && close(p, 'ext') && p.meta['Data Source'] === 'RaceBox Mini S', '1 CSV: LF, a BOM and the extended header (Key,Value lines) before the columns');
    p = await parse(rbCsv(sx, { speed: 'mph' }));
    ok(p.ok && p.unit === 'mph' && close(p, 'mph'), '1 CSV: a bare "Speed" in mph found by the positions');
    p = await parse(rbCsv(sx, { speed: 'mps' }));
    ok(p.ok && p.unit === 'm/s' && close(p, 'mps'), '1 CSV: a bare "Speed" in m/s found by the positions');
    p = await parse(rbCsv(sx, { speed: 'mps', head: 'Record,Time,Latitude,Longitude,Altitude (m),Speed (m/s),GForceX (g),GForceY (g),GForceZ (g),Lap,GyroX,GyroY,GyroZ' }));
    ok(p.ok && p.unit === 'm/s' && close(p, 'mps'), '1 CSV: the Telemetry Overlay preset ("Speed (m/s)")');
    p = await parse(rbCsv(sx, { head: 'Record,Time,Latitude,Longitude,Altitude,KPH,X,Y,Z,Lap,GyroX,GyroY,GyroZ' }));
    ok(p.ok && p.unit === 'km/h' && close(p, 'kph') && Math.abs(p.rb.gy[500] - sx.gy[500]) < 6e-4, '1 CSV: the RaceRender preset (KPH, X, Y, Z)');
    const bike = rbCsv(sx).split('\r\n').map((l) => { const c = l.split(','); if (c.length < 13) return l; c.splice(7, 1); return c.join(','); }).join('\r\n');
    p = await parse(bike);
    ok(p.ok && close(p, 'bike') && p.fields.indexOf('gy') < 0, '1 CSV: bike mode (no GForceY)');
    p = await parse(rbCsv(sx, { time: (ms) => iso(ms).replace('Z', '') }));
    ok(p.ok && close(p, 'nozone') && p.warnings.indexOf('time_no_zone') >= 0, '1 CSV: a time without a zone is taken as UTC, with a warning');
    p = await parse(rbCsv(sx, { time: (ms) => new Date(ms + 3 * 3600000).toISOString().replace('Z', '+03:00') }));
    ok(p.ok && close(p, 'offset'), '1 CSV: a time with an offset (+03:00)');
    p = await parse(rbCsv(sx, { time: (ms) => ((ms - T0) / 1000).toFixed(2) }));
    ok(!p.ok && p.error === 'no_time', '1 CSV: seconds instead of an ISO time are refused (no_time)', p.error);
    p = await parse('hello,world\nthis is not,a racebox file\n');
    ok(!p.ok && p.error === 'bad', '1 garbage is refused (bad)', p.error);
    p = await parse('');
    ok(!p.ok && p.error === 'bad', '1 an empty file is refused', p.error);
    p = await parse(rbCsv(sx).split('\r\n')[0] + '\r\n');
    ok(!p.ok && p.error === 'empty', '1 a header without rows is refused (empty)', p.error);
    p = await parse(rbCsv(sx), { maxBytes: 100000 });
    ok(!p.ok && p.error === 'too_big', '1 a file over maxBytes is refused (too_big)', p.error);
    p = await parse('Record,Time,Latitude,Longitude,Altitude,Speed\r\n1,' + 'x'.repeat(5000) + '\r\n');
    ok(!p.ok && p.error === 'bad', '1 a line over 4 KiB is refused', p.error);

    {
        // a glitch row 2 h ahead mid-file, and a first row years early: dropped, the rest kept
        const lines = rbCsv(sx).split('\r\n');
        const cells = lines[2000].split(',');
        cells[1] = iso(sx.utc[1998] + 7200000);
        lines[2000] = cells.join(',');
        lines.splice(1, 0, '0,2015-06-01T00:00:00.000Z,' + lines[1].split(',').slice(2).join(','));
        p = await parse(lines.join('\r\n'));
        ok(p.ok && p.rb.n === n - 1 && p.rb.utc[0] === sx.utc[0] && p.rb.utc[p.rb.n - 1] === sx.utc[n - 1] && p.warnings.indexOf('dropped') >= 0,
            '1 a time glitch 2 h ahead mid-file and a first row years early: both dropped, the session kept whole', { n: p.ok && p.rb.n, want: n - 1, t0: p.ok && iso(p.rb.utc[0]) });
    }
    p = await parse(rbVbo(sx));
    ok(p.ok && p.kind === 'vbo' && close(p, 'vbo') && p.warnings.length === 0 && Math.abs(p.rb.gy[500] - sx.gy[500]) < 6e-4 && p.rb.sats[0] === 16,
        '1 VBO as RaceBox writes it: minutes, longitude positive west, the date from «UTC Date Started», G, gyro, satellites', { e: p.error, w: p.warnings });
    const mid = session(road, Date.UTC(2026, 11, 14, 23, 59, 0), Date.UTC(2026, 11, 14, 23, 59, 0), 120);
    p = await parse(rbVbo(mid));
    ok(p.ok && p.rb.utc[p.rb.n - 1] === mid.utc[mid.utc.length - 1] && p.rb.n === mid.utc.length, '1 VBO past midnight: the next day', p.ok && iso(p.rb.utc[p.rb.n - 1]));
    p = await parse(rbVbo(sx, { noDate: true, created: '20/12/2026' }));
    ok(p.ok && p.warnings.indexOf('vbo_date') >= 0 && iso(p.rb.utc[0]).slice(0, 10) === '2026-12-20', '1 VBO without «UTC Date Started»: the date of the first line, with a warning');
    {
        // samples without a fix: the VBO keeps the last position, never 0/0
        const q = await parse(rbCsv(sx));
        for (let i = 0; i < 50; i++) { q.rb.lat[i] = NaN; q.rb.lon[i] = NaN; }
        for (let i = 3000; i < 3100; i++) { q.rb.lat[i] = NaN; q.rb.lon[i] = NaN; }
        const W = R.vboWriter(q.rb, []);
        let text = W.head();
        for (let i = 0; i < q.rb.n; i++) text += W.line(i, null);
        const back = await parse(text);
        let zero = 0;
        for (let i = 0; i < back.rb.n; i++) if (!(Math.abs(back.rb.lat[i]) > 1)) zero++;
        ok(back.ok && zero === 0 && Math.abs(back.rb.lat[3050] - sx.lat[2999]) < 2e-7 && Math.abs(back.rb.lat[10] - sx.lat[50]) < 2e-7,
            '1 VBO: a sample without a fix keeps the last position (the first fix before any), never 0/0', { zero });
    }
    p = await parse('File created on 14/12/2026 @ 13:30\r\n\r\n[header]\r\ntime\r\n\r\n[column names]\r\nfoo bar\r\n\r\n[data]\r\n1 2\r\n');
    ok(!p.ok, '1 a VBO without time and speed columns is refused', p.error);

    // the multipart reader
    const body = (parts, b) => Buffer.concat(parts.map((x) => Buffer.from('--' + b + '\r\nContent-Disposition: form-data; name="' + x.name + '"' + (x.filename !== undefined ? '; filename="' + x.filename + '"' : '') + '\r\n' +
        (x.filename !== undefined ? 'Content-Type: text/csv\r\n' : '') + '\r\n' + x.data + '\r\n')).concat([Buffer.from('--' + b + '--\r\n')]));
    const feed = (buf, size) => { const r = Readable.from((function* () { for (let i = 0; i < buf.length; i += size) yield buf.slice(i, i + size); })()); r.complete = true; r.on('end', () => { r.complete = true; }); return r; };
    const B = '----WebKitFormBoundaryAbC123';
    const csv = rbCsv(session(road, T0, T0, 20));
    for (const size of [1, 7, 64, 65536]) {
        const got = [];
        const r = await U.receive(feed(body([{ name: 'car', data: 'car-aaaaaa' }, { name: 'file', filename: 'C:\\fakepath\\RaceBox 14-12.csv', data: csv }], B), size), { boundary: B, cap: 1e7, onData: async (x) => { got.push(x); } });
        ok(r.ok && r.fields.car === 'car-aaaaaa' && r.filename === 'RaceBox 14-12.csv' && Buffer.concat(got).toString() === csv, '1 multipart in pieces of ' + size + ' bytes: the field, the file name without the path, the bytes exactly', r.error);
    }
    let r = await U.receive(feed(body([{ name: 'file', filename: 'a.csv', data: csv }], B), 999), { boundary: B, cap: 1000, onData: async () => {} });
    ok(!r.ok && r.error === 'too_big', '1 multipart over the cap: too_big', r.error);
    r = await U.receive(feed(Buffer.from('--' + B + '\r\nContent-Disposition: form-data; name="file"; filename="a.csv"\r\n\r\nabc'), 5), { boundary: B, cap: 1e6, onData: async () => {} });
    ok(!r.ok && r.error === 'bad', '1 multipart without its closing boundary: bad', r.error);
    r = await U.receive(feed(body([{ name: 'car', data: 'x' }], B), 50), { boundary: B, cap: 1e6, onData: async () => {} });
    ok(!r.ok && r.error === 'no_file', '1 multipart without a file: no_file', r.error);
    r = await U.receive(feed(body([{ name: 'file', filename: 'a', data: 'x' }, { name: 'file', filename: 'b', data: 'y' }], B), 50), { boundary: B, cap: 1e6, onData: async () => {} });
    ok(!r.ok && r.error === 'bad', '1 multipart with two files: bad', r.error);
    let t1 = Date.now();
    r = await U.receive(feed(Buffer.concat([Buffer.from('--' + B), Buffer.alloc(4 * 1024 * 1024, 32)]), 65536), { boundary: B, cap: 1e8, onData: async () => {} });
    ok(!r.ok && r.error === 'bad' && Date.now() - t1 < 2000, '1 multipart: 4 MiB of "padding" after a boundary is refused at once (bad, ' + (Date.now() - t1) + ' ms)', r.error);
    r = await U.receive(feed(body([{ name: 'file', filename: 'a.csv', data: csv }], B), 4096), { boundary: B, cap: 1e8, onData: () => Promise.reject(Object.assign(new Error('disk full'), { code: 'ENOSPC' })) });
    ok(!r.ok && r.error === 'io', '1 multipart: the file\'s writer fails: io, never hangs', r.error);
    ok(U.boundaryOf('multipart/form-data; boundary=' + B) === B && U.boundaryOf('multipart/form-data; boundary="a b"') === 'a b' && U.boundaryOf('text/csv') === null && U.boundaryOf('multipart/form-data') === null,
        '1 the boundary of the content type');
    ok(U.cleanName('/x/y/<script>.csv') === '_script_.csv' && U.cleanName('') === 'racebox', '1 the file name cleaned for showing');
}

/* ======================= 2. the sync ======================= */

/** The car's speed samples for syncBoot: rows at 10 Hz (+-30 ms), its clock off by D ms and drifting ppm. */
function carSpeed(fn, p0, off, M0, dur, D, ppm, o) {
    const opt = o || {};
    const mono = [], kmh = [];
    let last = null;
    for (let k = 0; k < dur * 10; k++) {
        const m = M0 + 100 * k + 30 * (rnd() * 2 - 1);
        const tau = m + off + D + ppm * 1e-6 * (m - M0);
        const v = Math.round(10 * (opt.scale || 1.02) * fn((tau - (opt.lag || 80) - p0) / 1000)) / 10;
        // on change, and at every segment's edge (merge.speedOf takes those too)
        if (v !== last || k % 600 === 0 || k % 600 === 599) { mono.push(m); kmh.push(v); last = v; }
    }
    return { n: mono.length, mono: Float64Array.from(mono), kmh: Float32Array.from(kmh), off };
}

function rbOf(sx) { return { n: sx.utc.length, utc: Float64Array.from(sx.utc), kmh: Float32Array.from(sx.kmh) }; }

async function checkSync() {
    const T0 = Date.UTC(2026, 11, 14, 10, 0, 0);
    const cases = [[1370, 0, 1800], [-2450, 40, 3600], [187000, 0, 900], [80, -120, 7200], [420, 0, 300]];
    for (const [D, ppm, dur] of cases) {
        const sx = session(road, T0, T0, dur);
        const off = T0 - 5e6, M0 = 5e6 - 60000;
        const car = carSpeed(road, T0, off, M0, dur + 120, D, ppm);
        const t = Date.now();
        const m = Y.syncBoot(rbOf(sx), car);
        const want = D - 80 + ppm * 1e-6 * (m.mref - M0);
        const err = m.a - want;
        ok(m.q === 'ok' && Math.abs(err) <= 20 && Math.abs(m.b - ppm) <= 15 && Math.abs(m.scale - 1.02) < 0.005,
            '2 sync: clock off ' + (D / 1000) + ' s, drift ' + ppm + ' ppm, ' + Math.round(dur / 60) + ' min: ok, offset within 20 ms (' + err.toFixed(1) + '), drift ' + m.b + ', scale ' + m.scale + ', ' + (Date.now() - t) + ' ms',
            m);
    }
    {
        const off = T0 - 5e6, M0 = 5e6 - 60000;
        let sx = session(track, T0, T0, 900);
        let m = Y.syncBoot(rbOf(sx), carSpeed(track, T0, off, M0, 1020, 600, 0));
        ok(m.q === 'ok' && Math.abs(m.a - 520) <= 20, '2 sync: laps of a track (each lap ±4 km/h), the car clock 0.6 s off: ok (' + m.a + ', other laps tried ' + m.laps + ', next r ' + m.lap_dr + ' worse)', m);
        m = Y.syncBoot(rbOf(sx), carSpeed(track, T0, off, M0, 1020, 90600, 0));
        ok(m.q === 'ok' && Math.abs(m.a - 90520) <= 20, '2 sync: the same laps, the car clock a whole lap (90.6 s) off: the right lap found', m);
        sx = session(alike, T0, T0, 900);
        m = Y.syncBoot(rbOf(sx), carSpeed(alike, T0, off, M0, 1020, 600, 0));
        ok(m.q === 'low' && m.why === 'laps' && Math.abs(m.a - 520) <= 20, '2 sync: laps all alike: the lap nearest the car clock, «неточно» (laps)', m);
    }
    {
        const sx = session(road, T0, T0, 900);
        const other = (s) => road(s * 1.37 + 311);
        const m = Y.syncBoot(rbOf(sx), carSpeed(other, T0, T0 - 5e6, 5e6 - 60000, 1020, 0, 0));
        ok(m.q === 'bad', '2 sync: another drive at the same time: bad', m);
    }
    {
        // the same drive, but the car's trip ends 40 s into the file: 40 s of moving prove nothing (the drive to the track)
        const sx = session(road, T0, T0, 900);
        const off = T0 - 5e6, M0 = 5e6 - 600000;
        const m = Y.syncBoot(rbOf(sx), carSpeed(road, T0, off, M0, 640, 900, 0));
        ok(m.q === 'bad' && m.why === 'short', '2 sync: only 40 s of moving in common: bad (short), never «неточно»', m);
    }
    {
        const sx = session(() => 0, T0, T0, 600);
        const m = Y.syncBoot(rbOf(sx), carSpeed(() => 0, T0, T0 - 5e6, 5e6 - 60000, 720, 300, 0));
        ok(m.q === 'clock' && m.a === 0, '2 sync: the car stood still: the car clock as it is (clock)', m);
    }
    {
        const sx = session(road, T0, T0, 900);
        const m = Y.syncBoot(rbOf(sx), carSpeed(road, T0, T0 - 5e6, 5e6 - 60000, 1020, 30 * 60000, 0));
        ok(m.q === 'bad', '2 sync: the car clock 30 min off (beyond the 10 min searched): not matched (bad)', m);
    }
}

/* ======================= 3. through the receiver ======================= */

const PASS = 'correct horse battery';
const RC = require(path.join(ROOT, 'tools', 'receiver_check.js'));
const AUTH = RC.SESSION;            // the owner's session: request() logs in through the login page (receiver_check login())
const LOGS = [];
const CAR = 'car-aaaaaa', CAR2 = 'car-bbbbbb';
const TOK = 'T'.repeat(40), TOK2 = 'U'.repeat(40);
let NOW = Date.UTC(2026, 11, 14, 12, 0, 0);
let HOOK = null;                    // racebox_web's sweep and match (cfg.raceboxHook)

/** request() with headers.authorization === AUTH: the owner's session cookie (and its CSRF token on a POST) instead. */
async function request(srv, o) {
    if (!o.headers || o.headers.authorization !== AUTH) return send(srv, o);
    const go = async () => {
        const s = await RC.sessionOf(srv);
        const h = Object.assign({}, o.headers, { cookie: s.cookie });
        delete h.authorization;
        if ((o.method || 'GET') !== 'GET' && h['x-csrf-token'] === undefined) h['x-csrf-token'] = s.csrf;
        return send(srv, Object.assign({}, o, { headers: h }));
    };
    let r = await go();
    if (r.status === 303 && /^\/login(\?|$)/.test(String(r.headers.location || ''))) { RC.forget(srv); r = await go(); }
    return r;
}

function send(srv, o) {
    return new Promise((resolve, reject) => {
        const headers = Object.assign({}, o.headers || {});
        const body = o.body === undefined ? null : Buffer.isBuffer(o.body) ? o.body : Buffer.from(String(o.body));
        if (body && headers['content-length'] === undefined) headers['content-length'] = String(body.length);
        const req = http.request({ host: '127.0.0.1', port: srv.port, method: o.method || 'GET', path: o.path, headers, agent: false }, (res) => {
            const parts = [];
            res.on('data', (d) => parts.push(d));
            res.on('end', () => { const buf = Buffer.concat(parts); resolve({ status: res.statusCode, headers: res.headers, buf, text: buf.toString('utf8') }); });
            res.on('error', reject);
        });
        req.on('error', (e) => (o.softError ? resolve({ status: 0, error: e.code, text: '' }) : reject(e)));
        req.setTimeout(60000, () => req.destroy(new Error('no answer: ' + o.path)));
        if (body) req.end(body); else req.end();
    });
}
const get = (srv, p) => request(srv, { path: p, headers: { authorization: AUTH } });
const same = (srv) => ({ origin: 'http://127.0.0.1:' + srv.port, 'sec-fetch-site': 'same-origin' });

function multipart(fields, file, b) {
    const parts = [];
    Object.keys(fields).forEach((k) => parts.push(Buffer.from('--' + b + '\r\nContent-Disposition: form-data; name="' + k + '"\r\n\r\n' + fields[k] + '\r\n')));
    if (file) parts.push(Buffer.from('--' + b + '\r\nContent-Disposition: form-data; name="file"; filename="' + file.name + '"\r\nContent-Type: text/csv\r\n\r\n'), Buffer.from(file.data), Buffer.from('\r\n'));
    parts.push(Buffer.from('--' + b + '--\r\n'));
    return Buffer.concat(parts);
}
function sendFile(srv, file, fields, headers) {
    const b = '----rbcheck' + crypto.randomBytes(6).toString('hex');
    return request(srv, { method: 'POST', path: '/racebox/upload', body: multipart(fields || {}, file, b), headers: Object.assign({ authorization: AUTH, 'content-type': 'multipart/form-data; boundary=' + b }, same(srv), headers || {}), softError: true });
}
const formPost = (srv, p, fields) => request(srv, { method: 'POST', path: p, body: new URLSearchParams(fields).toString(), headers: Object.assign({ authorization: AUTH, 'content-type': 'application/x-www-form-urlencoded' }, same(srv)) });

/**
 * The car's trip as segments of 600 rows (60 s): speed (fn, 2 % high, 80 ms late) and revs (rpmAt, the same lag) at
 * each row's true time; the clock D ms off. -> [{ gz, sha, meta }]
 */
function tripSegments(car, trip, fn, p0, startUtc, dur, D, o) {
    const opt = o || {};
    const segs = [];
    const keys = F.KEYS;
    const iv = F.INDEX.speed_kmh, ir = F.INDEX.rpm, ig = F.INDEX.gear, io = F.INDEX.oil_temp_c, ilat = F.INDEX.lat;
    const mono0 = 4e6;
    const off = startUtc - mono0;
    const nSeg = Math.ceil(dur / 60);
    for (let s = 0; s < nSeg; s++) {
        const lines = [];
        let mono = 0;
        const m0 = mono0 + s * 60000;
        for (let i = 0; i < 600; i++) {
            mono = m0 + i * 100 + Math.round(30 * (rnd() * 2 - 1));
            const tau = mono + off + D;
            const sec = (tau - 80 - p0) / 1000;
            const cells = keys.map(() => '');
            const flags = keys.map(() => false);
            cells[iv] = F.cell(F.BY_KEY.speed_kmh, 1.02 * fn(sec)); flags[iv] = true;
            cells[ir] = F.cell(F.BY_KEY.rpm, rpmAt(sec)); flags[ir] = true;
            cells[ig] = F.cell(F.BY_KEY.gear, 3); flags[ig] = i === 0;
            cells[io] = F.cell(F.BY_KEY.oil_temp_c, 101); flags[io] = i === 0;
            if (opt.pos) { cells[ilat] = F.cell(F.BY_KEY.lat, LAT0); flags[ilat] = i % 10 === 0; }
            lines.push(F.rowLine(mono + off, mono, F.freshHex(flags, keys.length), cells));
        }
        const meta = {
            v: 1, car, trip, seq: s, n: s + 1, final: s === nSeg - 1, why: s === nSeg - 1 ? 'end' : 'time', app: '0.34.0', node: 'v8.16.2',
            boot: opt.boot || '3f1c2b9a-0000-4000-8000-0000000000aa', clock: 'ok', off_ms: off, tz_min: 60, mono0: m0, mono1: mono, rows: 600,
            cols: keys.length + 3, upd: { speed_kmh: 600, rpm: 600 }, lost: 0, runs: []
        };
        const text = F.metaLine(meta) + '\n' + F.segmentBody(keys, lines);
        const gz = zlib.gzipSync(Buffer.from(text));
        segs.push({ gz, sha: crypto.createHash('sha256').update(gz).digest('hex'), meta });
    }
    return segs;
}
async function putTrip(srv, tok, segs) {
    for (const g of segs) {
        const r = await request(srv, {
            method: 'POST', path: '/api/v1/segments', body: g.gz, headers: {
                authorization: 'Bearer ' + tok, 'content-type': 'application/gzip', 'x-car-id': g.meta.car, 'x-trip-id': g.meta.trip,
                'x-seq': String(g.meta.seq), 'x-sha256': g.sha, 'x-rec-format': '1', 'user-agent': 'cat-clusters/0.34.0 node/v8.16.2'
            }
        });
        if (r.status !== 201) throw new Error('segment ' + g.meta.seq + ': ' + r.status + ' ' + r.text.slice(0, 200));
    }
}

/** The merged CSV's rows: [{ utc, rpm, kmhCar, ... }] by the header. */
function readCsv(text) {
    const lines = text.trim().split('\n');
    const head = lines[0].split(',');
    return { head, rows: lines.slice(1).map((l) => l.split(',')) };
}

async function checkReceiver() {
    const dir = tmpDir();
    const env = { RECV_DATA: dir, RECV_UI_PASS: PASS, PORT: '0', RECV_HOST: '127.0.0.1', RECV_TOKENS: CAR + ':' + TOK + ',' + CAR2 + ':' + TOK2 };
    const over = { now: () => NOW, raceboxFirstMs: 3600000, raceboxMax: 8 * 1024 * 1024, raceboxHook: (h) => { HOOK = h; }, scrypt: RC.SCRYPT_FAST };
    let srv = await Recv.start({ env, over, sink: (l) => LOGS.push(l) });
    const T0 = Date.UTC(2026, 11, 14, 10, 0, 0);           // the drive's true start
    const D = 1730;                                          // the car's clock is 1.73 s behind
    const TRIP = '20261214-1000aa-c0ffee01';
    // the car records 22 min from 09:59:30 (its clock); the RaceBox 20 min from 10:00:00 (GNSS)
    await putTrip(srv, TOK, tripSegments(CAR, TRIP, road, T0, T0 - 30000 - D, 22 * 60, D));
    const sx = session(road, T0, T0, 20 * 60, { drop: true });
    const csv = rbCsv(sx, { ext: true });

    let r = await get(srv, '/racebox');
    ok(r.status === 200 && /RaceBox/.test(r.text) && /enctype="multipart\/form-data"/.test(r.text) && !/<script/i.test(r.text) && /href="\/racebox"/.test(r.text),
        '3 /racebox: the upload form, the header link, no script', r.status);

    r = await sendFile(srv, { name: 'RaceBox <14-12>.csv', data: csv });
    const loc = r.headers && r.headers.location || '';
    const m = /^\/racebox\/(car-aaaaaa)\/(rb20261214T100000-[0-9a-f]{6})\?m=ok$/.exec(loc);
    ok(r.status === 303 && m, '3 upload: 303 to the file\'s page (the car picked by itself, the id from the session\'s start)', { s: r.status, loc, t: r.text && r.text.slice(0, 200) });
    const id = m ? m[2] : 'rb20261214T100000-000000';
    const base = '/racebox/' + CAR + '/' + id;
    r = await get(srv, base + '?m=ok');
    ok(r.status === 200 && /совпало/.test(r.text) && /часы машины отставали на 1,[67]\d с/.test(r.text) && /RaceBox _14-12_\.csv/.test(r.text) && !/<script/i.test(r.text) &&
        /<svg/.test(r.text) && /Трек RaceBox/.test(r.text),
        '3 the file\'s page: «совпало», the car\'s clock 1.65 s behind (1.73 s less the speed\'s 80 ms), the name cleaned, charts and the track, no script', (/<table>[\s\S]*?<\/table>/.exec(r.text) || [''])[0].replace(/<[^>]+>/g, ' ').slice(0, 300));
    r = await get(srv, '/t/' + CAR + '/' + TRIP);
    ok(r.status === 200 && /<h2>RaceBox<\/h2>/.test(r.text) && r.text.indexOf(base + '.vbo') >= 0, '3 the trip page: the RaceBox box with the links');

    // the merged CSV (Telemetry Overlay)
    r = await get(srv, base + '.csv');
    const c = readCsv(r.text);
    const iU = c.head.indexOf('utc (ms)'), iR = c.head.indexOf('engine (rpm)'), iV = c.head.indexOf('car speed (km/h)'), iG = c.head.indexOf('gear'), iS = c.head.indexOf('speed (m/s)'), iLat = c.head.indexOf('lat (deg)');
    ok(r.status === 200 && /attachment; filename="car-aaaaaa_rb20261214T100000-[0-9a-f]{6}\.csv"/.test(r.headers['content-disposition']) && c.rows.length === sx.utc.length && iR > 0 && iV > 0 && iG > 0 &&
        c.head.indexOf('car engine oil (°C)') > 0 && c.head.every((h) => !/lat|lon/.test(h) || /^l(at|on) \(deg\)$/.test(h)),
        '3 merged CSV: one row per RaceBox sample, the car\'s columns (no car position), Telemetry Overlay\'s names', { n: c.rows.length, want: sx.utc.length, head: c.head.slice(13) });
    let maxE = 0, sumE = 0, nE = 0, emptyEdge = 0, speedE = 0;
    for (const row of c.rows) {
        const u = Number(row[iU]);
        const want = rpmAt((u - T0) / 1000);
        if (row[iR] === '') { emptyEdge++; continue; }
        const e = Math.abs(Number(row[iR]) - want);
        maxE = Math.max(maxE, e); sumE += e; nE++;
        speedE = Math.max(speedE, Math.abs(Number(row[iV]) - 1.02 * road((u - T0) / 1000)));
    }
    ok(nE > c.rows.length * 0.98 && maxE <= 10 && sumE / nE <= 3 && speedE < 0.6 && c.rows[100][iG] === '3' && Math.abs(Number(c.rows[100][iS]) - sx.kmh[100] / 3.6) < 0.002 && Number(c.rows[100][iLat]).toFixed(7) === sx.lat[100].toFixed(7),
        '3 merged CSV: the car\'s revs at each sample\'s true time within 10 rpm (max ' + maxE.toFixed(1) + ', mean ' + (sumE / nE).toFixed(2) + ' rpm = ' + (sumE / nE / 0.63).toFixed(1) + ' ms), speed, gear, the RaceBox\'s m/s and position',
        { nE, empty: emptyEdge, maxE, speedE });

    r = await get(srv, base + '.csv?f=openlap');
    const o = readCsv(r.text);
    ok(r.status === 200 && o.head.slice(0, 15).join(',') === 'Record,Time,Latitude,Longitude,Altitude,Speed,GForceX,GForceY,GForceZ,Lap,GyroX,GyroY,GyroZ,Rpm,Gear' &&
        o.rows.length === sx.utc.length && o.rows.every((x) => /^\d+$/.test(x[0]) && x[14] !== '' && x[13] !== ''),
        '3 OpenLap CSV: RaceBox\'s layout, then Rpm and Gear (never empty: OpenLap needs numbers)', o.head.slice(0, 16));
    const op = await parse(r.text);
    ok(op.ok && op.rb.n === sx.utc.length, '3 OpenLap CSV reads back as a RaceBox file', op.error);

    r = await get(srv, base + '.vbo');
    const vb = await parse(r.text);
    const dl = r.text.split('\r\n');
    const di = dl.indexOf('[data]');
    const names = dl[dl.indexOf('[column names]') + 1].split(' ');
    const row0 = dl[di + 1 + 1000].split(' ');                // sample 1000
    ok(r.status === 200 && /^File created on 14\/12\/2026 @ 10:00:00\r\n/.test(r.text) && vb.ok && vb.kind === 'vbo' && vb.rb.n === sx.utc.length && names.indexOf('rpm') > 12 &&
        Math.abs(vb.rb.lat[1000] - sx.lat[1000]) < 2e-7 && Math.abs(vb.rb.lon[1000] - sx.lon[1000]) < 2e-7 && row0.length === names.length &&
        Math.abs(Number(row0[names.indexOf('rpm')]) - rpmAt((sx.utc[1000] - T0) / 1000)) <= 10,
        '3 VBO: the first line, every sample, the columns named, positions back to 2e-7 deg (minutes, west positive), the revs in their column',
        { first: r.text.slice(0, 40), e: vb.error, n: vb.ok && vb.rb.n, names: names.slice(12), dlat: vb.ok && vb.rb.lat[1000] - sx.lat[1000], dlon: vb.ok && vb.rb.lon[1000] - sx.lon[1000], row: row0.length + '/' + names.length, rpm: row0[names.indexOf('rpm')], want: rpmAt((sx.utc[1000] - T0) / 1000) });

    r = await get(srv, base + '.csv?src=1');
    ok(r.status === 200 && r.text === csv, '3 the source back byte for byte');
    r = await get(srv, base + '.vbo?src=1');
    ok(r.status === 404, '3 the source only under its own kind (.csv for a CSV)', r.status);

    // the same file again; the same session for another car
    r = await sendFile(srv, { name: 'again.csv', data: csv });
    ok(r.status === 303 && r.headers.location === base + '?m=dup', '3 the same file again: «уже загружен», nothing new', r.headers && r.headers.location);
    r = await sendFile(srv, { name: 'b.csv', data: csv }, { car: CAR2 });
    ok(r.status === 303 && /\/racebox\/car-bbbbbb\/rb20261214T100000-/.test(r.headers.location), '3 the same session for another car (chosen in the form) is its own file', r.headers && r.headers.location);
    r = await get(srv, '/racebox');
    ok(/<select name="car">/.test(r.text) && (r.text.match(/<tr><td><a href="\/racebox\//g) || []).length === 2, '3 two cars: the car is chosen in the form; both files listed');
    const id2 = /\/racebox\/car-bbbbbb\/(rb\d{8}T\d{6}-[0-9a-f]{6})/.exec(r.text)[1];
    r = await get(srv, '/racebox/' + CAR2 + '/' + id2);
    ok(/Поездок машины в это время нет/.test(r.text), '3 the other car has no trip then: said so', (/<h2>Сверка[\s\S]{0,300}/.exec(r.text) || [''])[0]);
    r = await sendFile(srv, { name: 'x.csv', data: csv }, { car: 'car-zzzzzz' });
    ok(r.status === 303 && /m=which_car/.test(r.headers.location), '3 a car that is not here: «Выберите машину»', r.headers && r.headers.location);

    // VBO of the same session
    r = await sendFile(srv, { name: 'session.vbo', data: rbVbo(sx) }, { car: CAR });
    ok(r.status === 303 && /m=ok$/.test(r.headers.location), '3 a VBO upload', r.headers && r.headers.location);
    const idV = /\/racebox\/car-aaaaaa\/(rb\d{8}T\d{6}-[0-9a-f]{6})/.exec(r.headers.location)[1];
    r = await get(srv, '/racebox/' + CAR + '/' + idV);
    ok(/совпало/.test(r.text) && /часы машины отставали на 1,[67]\d с/.test(r.text), '3 the VBO matches as well as the CSV');

    // a stalled download (the client reads nothing) never holds the queue: an upload meanwhile still answers
    {
        const stallCookie = (await RC.sessionOf(srv)).cookie;
        const stall = await new Promise((resolve) => {
            const q = http.request({ host: '127.0.0.1', port: srv.port, path: base + '.csv', headers: { cookie: stallCookie }, agent: false }, (res) => { res.pause(); resolve({ q, res }); });
            q.end();
        });
        const t1 = Date.now();
        r = await sendFile(srv, { name: 'during.csv', data: rbCsv(session(road, T0 + 7200000, T0 + 7200000, 120)) }, { car: CAR });
        ok(stall.res.statusCode === 200 && r.status === 303 && /m=ok$/.test(r.headers.location) && Date.now() - t1 < 10000,
            '3 a download whose client reads nothing: an upload meanwhile answers in ' + (Date.now() - t1) + ' ms', r.status);
        stall.q.destroy();
    }
    // a refused file leaves no open file behind
    const fds = () => { try { return fs.readdirSync('/dev/fd').length; } catch (e) { return -1; } };
    const fd0 = fds();
    for (let k = 0; k < 10; k++) await sendFile(srv, { name: 'long-line.csv', data: 'Record,Time,Latitude,Longitude,Altitude,Speed\r\n1,' + 'x'.repeat(5000) + '\r\n' }, { car: CAR });
    await new Promise((ok2) => setTimeout(ok2, 200));
    ok(fd0 < 0 || fds() - fd0 < 3, '3 ten refused files (a line over 4 KiB) leave no open file behind', { before: fd0, after: fds() });

    // refusals
    r = await sendFile(srv, { name: 'junk.csv', data: 'a,b\n1,2\n' }, { car: CAR });
    ok(r.status === 303 && /m=bad/.test(r.headers.location), '3 not a RaceBox file: «Не похоже на выгрузку RaceBox»', r.headers && r.headers.location);
    r = await sendFile(srv, { name: 'big.csv', data: Buffer.alloc(9 * 1024 * 1024, 65) }, { car: CAR });
    ok(r.status === 413 || r.error === 'ECONNRESET' || r.error === 'EPIPE', '3 over the cap: 413 (or the socket closed while sending)', r.status || r.error);
    r = await sendFile(srv, { name: 'a.csv', data: csv }, { car: CAR }, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' });
    ok(r.status === 403, '3 an upload from another site: 403', r.status);
    r = await request(srv, { method: 'POST', path: '/racebox/upload', body: 'file=x', headers: Object.assign({ authorization: AUTH, 'content-type': 'application/x-www-form-urlencoded' }, same(srv)) });
    ok(r.status === 415, '3 an upload that is not multipart: 415', r.status);
    r = await request(srv, { method: 'POST', path: '/racebox/upload', body: '--x\r\nbroken', headers: Object.assign({ authorization: AUTH, 'content-type': 'multipart/form-data; boundary=x' }, same(srv)) });
    ok(r.status === 400, '3 a broken multipart body: 400', r.status);
    r = await request(srv, { method: 'POST', path: '/racebox/upload', body: 'x', headers: { 'content-type': 'multipart/form-data; boundary=x' } });
    ok(r.status === 401 && r.headers.connection === 'close', '3 an upload without the owner\'s session: 401 at once, Connection: close (the body never read)', r.status);
    r = await sendFile(srv, { name: 'a.csv', data: csv }, { car: CAR }, { 'x-csrf-token': 'A'.repeat(43) });
    // the server answers before reading the file and closes: the client may see the reset while still sending (as over the cap)
    ok((r.status === 403 && r.headers.connection === 'close') || r.error === 'ECONNRESET' || r.error === 'EPIPE',
        '3 an upload with the session but a wrong token: 403 before the file is read (or the socket closed while sending)', r.status || r.error);
    for (const p of ['/racebox/car-aaaaaa/rb20261214T100000-zzzzzz', '/racebox/car-aaaaaa/../keys.json', '/racebox/CAR/' + id, '/racebox/car-aaaaaa/rb20261214T100000-000000.csv', base + '.gpx']) {
        r = await get(srv, p);
        ok(r.status === 404, '3 404: ' + p, r.status);
    }

    // rematch, a late trip (the sweep), delete
    r = await formPost(srv, '/racebox/rematch', { car: CAR, id });
    ok(r.status === 303 && r.headers.location === base + '?m=rematched', '3 «Сверить заново»', r.headers && r.headers.location);
    const sy = session(road, T0 + 3600000, T0 + 3600000, 600);
    r = await sendFile(srv, { name: 'later.csv', data: rbCsv(sy) }, { car: CAR });
    const idL = /\/racebox\/car-aaaaaa\/(rb\d{8}T\d{6}-[0-9a-f]{6})/.exec(r.headers.location)[1];
    r = await get(srv, '/racebox/' + CAR + '/' + idL);
    ok(/Поездок машины в это время нет/.test(r.text), '3 a file before its trip came: no trip yet');
    const TRIP2 = '20261214-1100aa-c0ffee02';
    await putTrip(srv, TOK, tripSegments(CAR, TRIP2, road, T0 + 3600000, T0 + 3600000 - 20000 + 400, 11 * 60, -400, { boot: '3f1c2b9a-0000-4000-8000-0000000000bb' }));
    // the sweep: started by hand here (its timer waits an hour in this test)
    await HOOK.sweep();
    r = await get(srv, '/racebox/' + CAR + '/' + idL);
    ok(/совпало/.test(r.text) && /часы машины спешили на 0,[34]\d с/.test(r.text), '3 the sweep matched the file once the trip came (the car clock 0.4 s ahead)', (/<table>[\s\S]*?<\/table>/.exec(r.text) || [''])[0].replace(/<[^>]+>/g, ' ').slice(0, 300));
    // a file whose match fails waits an hour; the next stale file is swept meanwhile
    {
        const bad = path.join(dir, 'racebox', CAR, idV, 'src.gz');
        const keep = fs.readFileSync(bad);
        fs.writeFileSync(bad, 'not gzip');
        HOOK.files.get(CAR).get(idV).match = null;
        HOOK.files.get(CAR).get(id).match = null;
        const n0 = LOGS.filter((l) => l.indexOf(idV) >= 0 && /"result":"error"/.test(l)).length;
        for (let k = 0; k < 4; k++) await HOOK.sweep();
        const n1 = LOGS.filter((l) => l.indexOf(idV) >= 0 && /"result":"error"/.test(l)).length;
        ok(n1 - n0 === 1 && HOOK.files.get(CAR).get(id).match && HOOK.files.get(CAR).get(id).match.trips.length === 1,
            '3 the sweep: a broken file fails once and waits (not every minute); the next stale file is matched meanwhile', { errors: n1 - n0 });
        fs.writeFileSync(bad, keep);
        NOW += 3600001;
        await HOOK.sweep();
        ok(HOOK.files.get(CAR).get(idV).match && HOOK.files.get(CAR).get(idV).match.trips.length === 1, '3 the sweep: an hour later the mended file is matched');
    }
    r = await formPost(srv, '/racebox/delete', { car: CAR, id: idL });
    ok(r.status === 303 && r.headers.location === '/racebox?m=deleted' && !fs.existsSync(path.join(dir, 'racebox', CAR, idL)), '3 «Удалить файл»: the folder goes');
    r = await formPost(srv, '/racebox/delete', { car: CAR, id: 'rb20261214T100000-000000' });
    ok(r.status === 404, '3 delete of a file that is not here: 404', r.status);
    // files: modes
    const st = fs.statSync(path.join(dir, 'racebox', CAR, id, 'src.gz'));
    const sd = fs.statSync(path.join(dir, 'racebox', CAR, id));
    ok((st.mode & 0o777) === 0o600 && (sd.mode & 0o777) === 0o700 && fs.readdirSync(path.join(dir, 'racebox', 'tmp')).length === 0, '3 files 0600, folders 0700, nothing left in tmp');

    // a restart keeps everything
    await srv.close();
    srv = await Recv.start({ env, over, sink: (l) => LOGS.push(l) });
    r = await get(srv, base);
    ok(r.status === 200 && /совпало/.test(r.text), '3 after a restart: the files and their matches are read back');
    await srv.close();
}


/* ======================= 4. privacy ======================= */

function checkPrivacy() {
    const lines = LOGS.join('');
    const coord = /-?\d{1,3}\.\d{4,}/;
    const hits = LOGS.filter((l) => coord.test(l) || /-10\.\d|-20\.\d/.test(l));
    ok(LOGS.length > 10 && hits.length === 0, '4 no coordinate in the receiver\'s log (' + LOGS.length + ' lines)', hits.slice(0, 3));
    ok(/racebox_upload/.test(lines) && /racebox_match/.test(lines), '4 the uploads and matches are logged (ids and counts only)');
}

/* ======================= 5. memory ======================= */

/** MB a bare node keeps resident after one production scrypt (password.js's parameters), at most 40. */
function scryptResidueMb() {
    const code = "const c=require('crypto');const a=process.memoryUsage().rss;c.scrypt('x',Buffer.alloc(16),32,{N:32768,r:8,p:3,maxmem:128*8*32773+1048576},()=>{" +
        "setTimeout(()=>{process.stdout.write(String((process.memoryUsage().rss-a)/1048576));},200);});";
    const r = child.spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', timeout: 20000 });
    const v = Number(String(r.stdout).trim());
    return isFinite(v) && v > 0 ? Math.min(40, v) : 0;
}

async function checkMemory() {
    // the receiver as its own process (server/receiver.js, as in the image) under a 96 MB heap; this process makes the files
    const dir = tmpDir();
    const env = Object.assign({}, process.env, { RECV_DATA: dir, RECV_UI_PASS: PASS, PORT: '0', RECV_HOST: '127.0.0.1', RECV_TOKENS: CAR + ':' + TOK });
    const p = child.spawn(process.execPath, ['--max-old-space-size=96', path.join(ROOT, 'server', 'receiver.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', port = null, rssPeak = 0;
    const started = new Promise((resolve) => {
        p.stdout.on('data', (d) => {
            out += d;
            const m = /"ev":"start"[^\n]*"port":(\d+)/.exec(out);
            if (m && !port) { port = Number(m[1]); resolve(); }
        });
        p.stderr.on('data', (d) => { out += d; });
        p.on('exit', () => resolve());
    });
    await started;
    if (!port) { ok(false, '5 the receiver started as its own process', out.slice(-400)); return; }
    const srv = { port };
    const poll = setInterval(() => {
        const r = child.spawnSync('ps', ['-o', 'rss=', '-p', String(p.pid)], { encoding: 'utf8' });
        const kb = Number(String(r.stdout).trim());
        if (kb > rssPeak) rssPeak = kb;
    }, 50);
    try {
        const T0 = Date.UTC(2026, 11, 14, 10, 0, 0);
        const H3 = Number(process.env.RB_MEM_H || 3) * 3600;
        await putTrip(srv, TOK, tripSegments(CAR, '20261214-1000aa-c0ffee09', road, T0, T0 - 60000, H3 + 120, 900));
        const sx = session(road, T0, T0, H3);
        const csv = rbCsv(sx);
        const phase = [];
        const mark = (what) => { phase.push(what + ' ' + (rssPeak / 1024).toFixed(0)); };
        mark('trip in');
        let t = Date.now();
        const r = await sendFile(srv, { name: 'long.csv', data: csv }, { car: CAR });
        mark('upload');
        const tUp = Date.now() - t;
        const loc = String(r.headers && r.headers.location || '').replace(/\?.*$/, '');
        t = Date.now();
        const c = await get(srv, loc + '.csv');
        const tCsv = Date.now() - t;
        mark('csv');
        t = Date.now();
        const v = await get(srv, loc + '.vbo');
        const tVbo = Date.now() - t;
        mark('vbo');
        info('5 the process\'s peak after each step, MB: ' + phase.join(', '));
        // the same session a day later: no trip then, every sample without the car (it all came out at once: review 1)
        const late = rbCsv(session(road, T0 + 86400000, T0 + 86400000, H3));
        const r2 = await sendFile(srv, { name: 'late.csv', data: late }, { car: CAR });
        const loc2 = String(r2.headers && r2.headers.location || '').replace(/\?.*$/, '');
        const c2 = await get(srv, loc2 + '.csv');
        mark('no trip csv');
        const rows2 = c2.status === 200 ? c2.text.split('\n').length - 2 : 0;
        ok(p.exitCode === null && rows2 === H3 * 25, '5 the same with no trip at the file\'s time: the merged CSV without the car\'s columns, the receiver alive', { rows2, alive: p.exitCode === null });
        const pg = await get(srv, loc);
        const rows = c.status === 200 ? c.text.split('\n').length - 2 : 0;
        const alive = p.exitCode === null;
        ok(alive && /m=ok$/.test(r.headers.location) && rows === sx.utc.length && v.status === 200 && /совпало/.test(pg.text),
            '5 a 3 h session at 25 Hz (' + (csv.length / 1048576).toFixed(0) + ' MB) and a 3 h trip, a receiver under a 96 MB heap: upload and match ' + tUp + ' ms, merged CSV ' + tCsv +
            ' ms (' + (c.buf.length / 1048576).toFixed(0) + ' MB), VBO ' + tVbo + ' ms; the process at most ' + (rssPeak / 1024).toFixed(0) + ' MB',
            { alive, loc: r.headers && r.headers.location, rows, want: sx.utc.length, tail: out.slice(-300) });
        // the login's scrypt (password.js, 32 MiB, Receiver 0.34.0): macOS keeps the freed buffer resident (counted in
        // RSS until the system wants it), Linux (the container: musl, glibc) unmaps it at once. What stays here after
        // one scrypt in a bare node is measured and not counted against the container's limit (about 0 on Linux).
        const left = scryptResidueMb();
        info('5 the platform keeps ' + left.toFixed(1) + ' MB resident after a scrypt of the login (not counted below; 0 on Linux)');
        ok(rssPeak > 0 && rssPeak / 1024 - left < 230, '5 the process stays under 230 MB (the container has 256 MB)', (rssPeak / 1024).toFixed(1) + ' MB, ' + left.toFixed(1) + ' MB of it the scrypt\'s freed buffer');
    } finally {
        clearInterval(poll);
        p.kill('SIGTERM');
        await new Promise((resolve) => { if (p.exitCode !== null) resolve(); else p.on('exit', resolve); });
    }
}

/* ---------------- main ---------------- */

(async () => {
    try {
        await checkReader();
        await checkSync();
        await checkReceiver();
        checkPrivacy();
        await checkMemory();
    } finally {
        DIRS.forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
    }
    console.log((failed ? 'FAIL' : 'ok') + ' racebox_check: ' + passed + ' passed, ' + failed + ' failed (' + ((Date.now() - t00) / 1000).toFixed(1) + ' s)');
    process.exit(failed ? 1 : 0);
})();
