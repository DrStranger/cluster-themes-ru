'use strict';
/**
 * sensor_poll_check.js - checks the 0.27.0 readouts read from the car's units (shared/sensors.js POLL, kit/runtime/dids.js
 * DidPoller, shared/hud.js _startDme / _sensor / tokens):
 *
 *   node tools/sensor_poll_check.js [--verbose]
 *
 * One line per check ("ok", "FAIL"), exit 1 on any failure.
 *   1. Scalings: every candidate of every sensor decodes a known reply to the value BMW's unit description gives
 *      (gearbox oil C + 40 / + 60 by the unit's index, 0.1 K, hPa, mV, 0.002 MPa, 0.75 deg, 10/256 hPa minus the outside
 *      air, signed values, OBD service 01 replies ...); out-of-range replies give nothing.
 *   2. The poller on a stand-in link: one request at a time; a candidate refused 3 times (NRC 31) is dropped and the
 *      next one answers; the gearbox's 4092 scaled by its SGBD index (0F23A0 -60, 0F1C80 -40, an unknown index skipped);
 *      a silent unit asked once a minute, given up after 5 such tries when it never answered, logged once; the link
 *      being down is not the unit's silence; nothing asked while no row wants it; the first answer logged with its bytes;
 *      a silent unit costs one wait a step and each wait is DidPoller.TIMEOUT_MS at most; a unit's index only while wanted.
 *   3. The engine (the cluster, Track, virtual clock): asks only for what a shown readout uses, nothing in demo, its
 *      tokens in the temperature / pressure / units settings, a dash without a value or once it is stale, plausible
 *      demo values; the head unit's BasicDataSet (gearbox oil once it moves, the xDrive split while valid) and
 *      DataPowerTrain2CRC (the engine's allowed maximum, 255 none); every new sensor has a token, a unit and a bar;
 *      the theme switched off asks nothing (not even the cold engine's allowed maximum); boost from the engine unit stays
 *      fresh while a silent gearbox unit is polled; Track's cell bars take the zones of the sensor shown (Dyno's not).
 *   4. The trip recorder's hooks (0.29.0, hud.recHooks): a row's also() is a background pace; a shown row always goes
 *      first (S2-1: with the recorder on, each theme's readouts keep their recorder-off pace within one tick, at a trip's
 *      start too, with a silent unit too); wake() tries a unit that never answered again, as background steps, but
 *      never a refused candidate; the recorder's set is asked only while its gate is open (the real
 *      TripRecorder: a trip, the engine running, no switch-off state); boost still first; at most 5.8 asks a second
 *      with the recorder's set and the sport display's boost stale, 3.2 with it fresh, one at a time; every value read
 *      reaches put() (boost, intake, fuel %, baro and the readouts) with the right number; the "diag link" minute line;
 *      hooks that throw change nothing.
 * Node 8 or later; loads shared/ as the car does, data in a temporary folder.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared');
const APP = path.join(ROOT, 'apps', 'cat_clusters');
const KIT = path.join(ROOT, 'kit', 'runtime');
const VERBOSE = process.argv.indexOf('--verbose') >= 0;

/* ---------------- a virtual clock ---------------- */

const REAL_NOW = Date.now();
let now = REAL_NOW;
const problems = [];
const clock = (() => {
    let seq = 0;
    const q = new Map();
    const add = (fn, ms, args, every) => { const id = ++seq; q.set(id, { at: now + Math.max(1, Number(ms) || 0), ms: Math.max(1, Number(ms) || 0), fn, args, every }); return { id, ref() { return this; }, unref() { return this; } }; };
    const clear = (h) => { if (h) q.delete(typeof h === 'object' ? h.id : Number(h)); };
    global.setTimeout = (fn, ms, ...a) => add(fn, ms, a, false);
    global.setInterval = (fn, ms, ...a) => add(fn, ms, a, true);
    global.clearTimeout = clear; global.clearInterval = clear;
    Date.now = () => now;
    process.hrtime = (prev) => {
        const ms = now - REAL_NOW + 1e6, s = Math.floor(ms / 1000), ns = Math.round((ms - s * 1000) * 1e6);
        if (!prev) return [s, ns];
        let ds = s - prev[0], dns = ns - prev[1];
        if (dns < 0) { ds--; dns += 1e9; }
        return [ds, dns];
    };
    return {
        async tick(ms) {
            const end = now + (ms || 0);
            for (let guard = 0; guard < 500000; guard++) {
                let best = null, bestId = 0;
                q.forEach((t, id) => { if (t.at <= end && (!best || t.at < best.at || (t.at === best.at && id < bestId))) { best = t; bestId = id; } });
                if (!best) break;
                now = Math.max(now, best.at);
                if (best.every) best.at = now + best.ms; else q.delete(bestId);
                try { best.fn.apply(null, best.args); } catch (e) { problems.push('timer: ' + (e && e.stack || e)); }
                await flush();
            }
            now = end;
            await flush();
        },
    };
})();
function flush() { return new Promise((res) => setImmediate(() => setImmediate(() => setImmediate(res)))); }

/* ---------------- the car's module layout, a temporary data folder ---------------- */

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sensor_poll_check-'));
['claims', 'screen', 'share', 'data'].forEach((d) => fs.mkdirSync(path.join(TMP, d)));
Object.assign(process.env, {
    HUD_CLUSTER_SOCKET: path.join(TMP, 'render.sock'), MGU_RENDERD_SOCKET: path.join(TMP, 'no-renderd.sock'),
    WAZE_STATUS: path.join(TMP, 'waze.json'), WAZE_CTL: path.join(TMP, 'waze.sock'), MIRROR_STATUS: path.join(TMP, 'mirror.json'),
    MIRROR_CTL: path.join(TMP, 'mirror.sock'), MGU_HUD_CLAIMS: path.join(TMP, 'claims'), SCREEN_DIR: path.join(TMP, 'screen'),
    REDLINE_SHARE_DIR: path.join(TMP, 'share'),
});
process.on('exit', () => { try { rmTree(TMP); } catch (e) { /* gone */ } });
function rmTree(p) {
    let st;
    try { st = fs.lstatSync(p); } catch (e) { return; }
    if (st.isDirectory()) { fs.readdirSync(p).forEach((f) => rmTree(path.join(p, f))); fs.rmdirSync(p); } else fs.unlinkSync(p);
}
const realResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent, isMain, opts) {
    const m = /^\.\/kit\/(.+)$/.exec(req);
    if (m && parent && parent.filename && path.dirname(parent.filename) === SHARED) return realResolve.call(this, path.join(KIT, m[1]), parent, isMain, opts);
    return realResolve.call(this, req, parent, isMain, opts);
};
const pack = require(path.join(KIT, 'pack.js'));
const packOpen = pack.open;
pack.open = (dir) => packOpen(path.dirname(dir) === SHARED ? path.join(APP, path.basename(dir)) : dir);

let failed = 0, passed = 0;
function ok(cond, what, why) {
    if (cond) { passed++; console.log('ok   ' + what + (VERBOSE && why ? ': ' + why : '')); } else { failed++; console.log('FAIL ' + what + (why ? ': ' + why : '')); }
    return !!cond;
}
const near = (a, b, e) => typeof a === 'number' && Math.abs(a - b) <= (e || 0.01);

const { DidReader, DidPoller } = require(path.join(KIT, 'dids.js'));
const sensors = require(path.join(SHARED, 'sensors.js'));
const HudApp = require(path.join(SHARED, 'hud.js'));
const TripRecorder = require(path.join(SHARED, 'recorder.js'));
const F = require(path.join(SHARED, 'rec_format.js'));

/**
 * A stand-in diagnostic link (DidReader only calls physical()): answers(ecu, sid, data) -> the unit's reply bytes,
 * null (silent) or 'down' (the link itself fails). Counts the requests and how many are out at once.
 */
function fakeLink(answers) {
    const L = { asked: [], out: 0, most: 0 };
    L.physical = (ecu, sid, data, timeoutMs) => {
        L.asked.push({ ecu, sid, data: data.slice(), timeoutMs });
        L.out++; L.most = Math.max(L.most, L.out);
        return new Promise((res) => setImmediate(() => {
            L.out--;
            const a = answers(ecu, sid, data);
            if (a === 'down') return res(Promise.reject(new Error('transport refused: TEST')));
            res(a);
        }));
    };
    return L;
}
const hx = (s) => (s.replace(/\s+/g, '').match(/../g) || []).map((b) => parseInt(b, 16));
/** A unit that answers DIDs from a table ('ECU:DID' -> data hex after the DID, or 'nrc31', or null for silence). */
function unitTable(t) {
    return (ecu, sid, data) => {
        if (sid === 0x01) { const k = ecu + ':OBD' + data[0].toString(16).toUpperCase().padStart(2, '0'); return t[k] ? [0x41, data[0]].concat(hx(t[k])) : [0x7F, 0x01, 0x12]; }
        const did = ((data[0] << 8) | data[1]).toString(16).toUpperCase().padStart(4, '0'), k = ecu + ':' + did;
        if (!(k in t)) return [0x7F, 0x22, 0x31];
        if (t[k] === null || t[k] === 'down') return t[k];
        if (/^nrc/.test(t[k])) return [0x7F, 0x22, parseInt(t[k].slice(3), 16)];
        return [0x62, data[0], data[1]].concat(hx(t[k]));
    };
}
const quiet = () => { const l = { lines: [] }; ['info', 'warn', 'error'].forEach((k) => { l[k] = (m) => l.lines.push(k + ' ' + m); }); return l; };

/** Poll one sensor's list against a unit table until it gives a value (or n steps): [value, poller, link, log]. */
async function pollOnce(id, table, opts) {
    const link = fakeLink(unitTable(table)), log = quiet();
    const p = new DidPoller(new DidReader(link), log, Object.assign({ baro: () => 101.3, names: sensors.UNIT_NAMES }, opts || {}));
    let got = null;
    p.add({ key: id, list: sensors.POLL[id].list, everyMs: 1, put: (v) => { got = v; } });
    for (let i = 0; i < 20 && got === null; i++) { await p.step(Date.now() + i * 10); }
    return [got, p, link, log];
}

(async () => {
    /* ---------------- 1. scalings ---------------- */
    const D = 0x12, E = 0x18, L = 0x19, S = 0x29;
    const cases = [
        ['gearboxOil', { [E + ':403D']: '5A' }, 50, '403D 0x5A: 90 - 40'],
        ['gearboxOil', { [E + ':403D']: 'nrc31', [E + ':4451']: '5A' }, 50, '4451 0x5A: 90 - 40'],
        ['gearboxOil', { [E + ':F150']: '0F23A0', [E + ':4092']: '6E' }, 50, '4092 on GSAW02FH (0F23A0): 110 - 60'],
        ['gearboxOil', { [E + ':F150']: '0F23A8', [E + ':4092']: '6E 22 33' }, 50, '4092 on GSAW02FP (0F23A8): byte 0, 110 - 60'],
        ['gearboxOil', { [E + ':F150']: '0F1C80', [E + ':4092']: '5A' }, 50, '4092 on GSAW01 (0F1C80): 90 - 40'],
        ['gearboxOil', { [E + ':F150']: '0F9999', [E + ':4092']: '5A', [D + ':4650']: '83' }, 50.25, 'an unknown gearbox index: 4092 skipped, DME 4650 0x83 x 0.75 - 48'],
        ['rearAxleTemp', { [L + ':4018']: '0CA0' }, 50.05, '4018 3232 x 0.1 - 273.15'],
        ['rearTorque', { [L + ':401D']: '01F4' }, 500, '401D 500 Nm'],
        ['xdriveClutchLoad', { [L + ':403A']: '0032' }, 50, '403A 50 %'],
        ['xdriveClutchLoad', { [L + ':403A']: 'FFFF' }, -1, '403A signed 0xFFFF = -1'],
        ['revLimit', { [D + ':5544']: '82' }, 6500, '5544 130 x 50'],
        ['revLimit', { [D + ':5544']: 'FF', [E + ':4286']: '78' }, 6000, '5544 255 x 50 out of range: EGS 4286 120 x 50'],
        ['oilPressure', { [D + ':586F']: '0DAC' }, 3.5, '586F 3500 hPa'],
        ['oilPressure', { [D + ':586F']: 'FF9C' }, -0.1, '586F signed -100 hPa'],
        ['oilPressure', { [D + ':4436']: '11A1' }, 3.5, '4436 4513 hPa absolute minus 1013'],
        ['chargeAirTemp', { [D + ':59D4']: '335C' }, 35.01, '59D4 13148 x 0.0234375 - 273.15'],
        ['chargeAirTemp', { [D + ':F477']: '01 4B' }, 35, 'F477 at 1: 75 - 40'],
        ['chargeAirTemp', { [D + ':580F']: '6F' }, 35.25, '580F 111 x 0.75 - 48'],
        ['exhaustTemp', { [D + ':582F']: '240F' }, 649.96, '582F 9231 x 0.1 - 273.14'],
        ['exhaustTemp', { [D + ':5896']: '240F' }, 649.96, '5896 the same'],
        ['batteryVoltage', { [D + ':5853']: '37DC' }, 14.3, '5853 14300 mV'],
        ['batteryVoltage', { [D + ':OBD42']: '37DC' }, 14.3, 'OBD service 01 PID 42 14300 mV'],
        ['oilLevel', { [D + ':5811']: '6E' }, 1.1, '5811 110 cl'],
        ['fuelRail', { [D + ':5658']: '2710' }, 200, '5658 10000 x 0.02 bar'],
        ['fuelRail', { [D + ':58EF']: '9C40' }, 200, '58EF 40000 x 0.005 bar'],
        ['fuelRail', { [D + ':F423']: '07D0' }, 200, 'F423 2000 x 0.1 bar'],
        ['ignitionTiming', { [D + ':59FA']: 'EC' }, -15, '59FA signed -20 x 0.75'],
        ['ignitionTiming', { [D + ':F40E']: '9E' }, 15, 'F40E 158 x 0.5 - 64'],
        ['knockRetard', { [D + ':554C']: 'FC' }, 1.5, '554C signed -4 x 0.375, as a size'],
        ['boostTarget', { [D + ':4AB0']: 'E600' }, 2.3 - 1.013, '4AB0 58880 x 10/256 hPa absolute minus 1013 hPa'],
        ['boostTarget', { [D + ':F470']: '1F 1CC0' }, 2.3 - 1.013, 'F470 at 1: 7360 / 32 kPa absolute minus 101.3'],
        ['radiatorOutTemp', { [D + ':5890']: 'A0' }, 72, '5890 160 x 0.75 - 48'],
        ['brakePressure', { [S + ':DBE5']: '01F4 0000' }, 50, 'DBE5 circuit 1 500 x 0.1 bar'],
        ['brakePressure', { [S + ':DBE5']: 'FFEC 0000' }, -2, 'DBE5 signed -20 x 0.1 bar'],
        ['lambda', { [D + ':5889']: '1000' }, 1, '5889 4096 / 4096'],
        ['lambda', { [D + ':5889']: '0CCD' }, 0.8, '5889 3277 / 4096'],
    ];
    for (const c of cases) {
        const r = await pollOnce(c[0], c[1]);
        ok(near(r[0], c[2], 0.02), 'scaling ' + c[0] + ': ' + c[3] + ' = ' + (Math.round(c[2] * 100) / 100), 'got ' + r[0]);
    }
    const outOf = [['lambda', { [D + ':5889']: '0100' }, '5889 256 / 4096 = 0.06 (fuel cut-off)'], ['gearboxOil', { [E + ':403D']: 'FF', [E + ':4451']: 'FF', [E + ':F150']: '', [D + ':4650']: 'FF' }, 'every gearbox value 255'],
        ['batteryVoltage', { [D + ':5853']: '0000' }, '5853 0 mV'], ['fuelRail', { [D + ':5658']: '0000' }, '5658 0 bar (engine off)']];
    for (const c of outOf) {
        const r = await pollOnce(c[0], c[1]);
        ok(r[0] === null, 'out of range gives nothing: ' + c[0] + ' ' + c[2], 'got ' + r[0]);
    }
    ok(Object.keys(sensors.POLL).every((id) => sensors.POLL[id].list.every((c) => typeof c.ecu === 'number' && (c.did || c.obd) && c.min !== undefined && c.max !== undefined)),
        'every candidate names its unit and has bounds');

    /* ---------------- 2. the poller's rules ---------------- */
    {
        const r = await pollOnce('gearboxOil', { [E + ':403D']: 'nrc31', [E + ':4451']: 'nrc31', [E + ':F150']: '0F23A0', [E + ':4092']: '6E' });
        const [, p, link, log] = r;
        ok(link.most === 1, 'one request at a time', 'at most ' + link.most + ' out');
        let n = 0;
        for (let i = 0; i < 12; i++) { const before = link.asked.length; await p.step(Date.now() + 1000 * (i + 1)); n += link.asked.filter((a, k) => k >= before && ((a.data[0] << 8) | a.data[1]) === 0x403D).length; }
        ok(n === 0, 'once 4092 answered, it is asked first: the refused 403D is not asked again', n + ' more asks of 403D');
        ok(log.lines.some((l) => /raw gearboxOil: 18 4092 -> 62 40 92 6E = 50/.test(l)), 'the first answer goes to the log with its bytes', log.lines.filter((l) => /raw/.test(l)).join(' | '));
        ok(log.lines.some((l) => /unit 18 is SGBD index 0F23A0 \(GSAW02FH\)/.test(l)), 'the unit\'s SGBD index goes to the log with its name');
        ok(log.lines.filter((l) => /SGBD index/.test(l)).length === 1, 'the index is read once');
    }
    {
        // refused everywhere: each candidate dropped after 3 refusals, then the row, each said once; nothing asked after
        const link = fakeLink(unitTable({ [D + ':59FA']: 'nrc31', [D + ':F40E']: 'nrc11' })), log = quiet();
        const p = new DidPoller(new DidReader(link), log, { logIndex: false });
        p.add({ key: 'ignitionTiming', list: sensors.POLL.ignitionTiming.list, everyMs: 500, put: () => {} });
        for (let i = 0; i < 10; i++) await p.step(1e6 + 500 * i);
        ok(link.asked.length === 6 && log.lines.filter((l) => /refused 3 times/.test(l)).length === 2 && log.lines.filter((l) => /no unit has it/.test(l)).length === 1,
            'a candidate refused 3 times (NRC 31 / 11) is dropped, then the row: 6 asks in all, said once each', link.asked.length + ' asks; ' + log.lines.join(' | '));
        const p2 = new DidPoller(new DidReader(fakeLink(unitTable({ [D + ':59FA']: 'nrc22' }))), quiet(), { logIndex: false });
        p2.add({ key: 'ignitionTiming', list: sensors.POLL.ignitionTiming.list.slice(0, 1), everyMs: 500, put: () => {} });
        for (let i = 0; i < 10; i++) await p2.step(1e6 + 500 * i);
        ok(p2.rows[0].cands[0].gone === false, 'NRC 22 (conditions not correct) is asked again later, not dropped');
    }
    {
        // a silent xDrive unit: 3 tries, then once a minute; never answered: given up after 5 such minutes
        const link = fakeLink(unitTable({ [L + ':401D']: null })), log = quiet();
        const p = new DidPoller(new DidReader(link), log, {});
        p.add({ key: 'rearTorque', list: sensors.POLL.rearTorque.list, everyMs: 500, put: () => {} });
        let t = 1e6;
        const asks = [];
        for (let i = 0; i < 2000; i++) { t += 500; const b = link.asked.length; await p.step(t); if (link.asked.length > b) asks.push(t); }
        const gaps = asks.slice(1).map((x, i) => x - asks[i]);
        ok(asks.length === 3 + 5 && gaps.slice(2).every((g) => g >= DidPoller.SLOW_MS), 'a silent unit: 3 tries, then once a minute, then given up after 5', asks.length + ' asks, gaps ' + gaps.join(' '));
        ok(log.lines.filter((l) => /did not answer 3 times/.test(l)).length === 1 && log.lines.filter((l) => /never answered/.test(l)).length === 1, 'the silence and the giving up are said once each');
    }
    {
        // a unit that answered once and then fell silent stays on the once-a-minute list (never given up)
        let silent = false;
        const link = fakeLink((ecu, sid, data) => (silent ? null : [0x62, data[0], data[1], 0x01, 0xF4]));
        const p = new DidPoller(new DidReader(link), quiet(), { logIndex: false });
        p.add({ key: 'rearTorque', list: sensors.POLL.rearTorque.list, everyMs: 500, put: () => {} });
        let t = 1e6;
        await p.step(t += 500);
        silent = true;
        for (let i = 0; i < 2000; i++) await p.step(t += 500);
        const b = link.asked.length;
        await p.step(t += 61000);
        ok(link.asked.length === b + 1, 'a unit that answered before is still asked once a minute after a long silence');
    }
    {
        // the link down: not the unit's silence (nothing given up), the row waits
        const link = fakeLink(() => 'down'), log = quiet();
        const p = new DidPoller(new DidReader(link), log, {});
        p.add({ key: 'oilLevel', list: sensors.POLL.oilLevel.list, everyMs: 100, put: () => {} });
        for (let i = 0; i < 20; i++) await p.step(1e6 + i * 100);
        ok(link.asked.length >= 15 && !log.lines.some((l) => /did not answer|refused|never/.test(l)), 'the link failing is not the unit\'s silence, nothing dropped', link.asked.length + ' tries');
        const p2 = new DidPoller(new DidReader(fakeLink(() => null)), quiet(), { ready: () => false });
        p2.add({ key: 'oilLevel', list: sensors.POLL.oilLevel.list, everyMs: 1, put: () => {} });
        ok(!p2.due(1e6) && (await p2.step(1e6)) === false, 'nothing asked while the link is not up');
    }
    {
        const link = fakeLink(unitTable({ [D + ':5889']: '1000' }));
        const p = new DidPoller(new DidReader(link), quiet(), {});
        let want = false, got = 0;
        p.add({ key: 'lambda', list: sensors.POLL.lambda.list, everyMs: 1000, want: () => want, put: () => { got++; } });
        await p.step(1e6); await p.step(1e6 + 5000);
        ok(link.asked.length === 0, 'nothing asked while no readout wants it');
        want = true;
        for (let t = 0; t <= 5000; t += 100) await p.step(2e6 + t);
        ok(got >= 5 && got <= 6, 'a row at 1000 ms is asked once a second', got + ' answers in 5 s');
    }
    {
        // a silent gearbox unit: one ask (one wait) per step, each waiting the poller's short timeout, then the engine unit
        const link = fakeLink(unitTable({ [E + ':403D']: null, [E + ':4451']: null, [E + ':4092']: null, [D + ':4650']: 'A0' }));
        const p = new DidPoller(new DidReader(link), quiet(), {});
        let got = null;
        p.add({ key: 'gearboxOil', list: sensors.POLL.gearboxOil.list, everyMs: 1, put: (v) => { got = v; } });
        const per = [];
        for (let i = 0; i < 8 && got === null; i++) { const b = link.asked.length; await p.step(1e6 + i * 10); per.push(link.asked.length - b); }
        ok(got === 72 && per.every((n) => n <= 1), 'a silent unit: one ask per step, so one wait at most; the engine unit\'s 4650 next (72)', 'asks per step ' + per.join(' ') + ', got ' + got);
        ok(link.asked.every((a) => a.timeoutMs > 0 && a.timeoutMs <= DidPoller.TIMEOUT_MS) && DidPoller.TIMEOUT_MS <= 1000,
            'every ask waits ' + DidPoller.TIMEOUT_MS + ' ms at most (not DidReader\'s 4 s: the link is shared with boost)', link.asked.map((a) => a.timeoutMs).join(' '));
    }
    {
        // a unit's SGBD index: asked only while a row of that unit is wanted
        const link = fakeLink(unitTable({ [E + ':403D']: '5A', [E + ':F150']: '0F23A0' }));
        const p = new DidPoller(new DidReader(link), quiet(), {});
        let want = true;
        p.add({ key: 'gearboxOil', list: sensors.POLL.gearboxOil.list, everyMs: 1000, want: () => want, put: () => {} });
        await p.step(1e6);
        want = false;
        const b = link.asked.length;
        const stepped = await p.step(1e6 + 5000);
        ok(b === 1 && !p.due(1e6 + 5000) && !stepped && link.asked.length === b, 'a unit\'s SGBD index is not asked while nothing of that unit is wanted');
        want = true;
        await p.step(1e6 + 6000);
        ok(link.asked.length === b + 1 && ((link.asked[b].data[0] << 8) | link.asked[b].data[1]) === 0xF150, 'wanted again: its index is asked first');
    }

    /* ---------------- 3. the engine ---------------- */
    const APP_JSON = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    const fromMain = (name) => {
        const src = fs.readFileSync(path.join(APP, 'main.js'), 'utf8'), at = src.indexOf('const ' + name + ' =');
        let j = src.indexOf('=', at) + 1;
        while (/\s/.test(src[j])) j++;
        const open = src[j], close = open === '{' ? '}' : ']';
        let depth = 0, k = j, str = null;
        for (; k < src.length; k++) {
            const ch = src[k];
            if (str) { if (ch === '\\') k++; else if (ch === str) str = null; continue; }
            if (ch === '"' || ch === "'" || ch === '`') { str = ch; continue; }
            if (ch === '/' && src[k + 1] === '/') { k = src.indexOf('\n', k); continue; }
            if (ch === open) depth++; else if (ch === close && --depth === 0) break;
        }
        return vm.runInNewContext('(' + src.slice(j, k + 1) + ')');
    };
    const ENGINES = fromMain('ENGINES'), SHARED_KEYS = fromMain('SHARED');
    const crc = require(path.join(SHARED, 'cluster_render_client.js'));
    const CR = crc.ClusterRender || crc;
    CR.prototype._open = function () {
        if (this.closed || this.sock) return;
        this.sock = { write() { return true; }, destroy() {}, end() {}, on() {}, once() {}, removeAllListeners() {}, setNoDelay() {} };
        this.connected = true;
        setImmediate(() => this._event({ ev: 'hello', proto: 1, backend: 'id7', targets: 'map:1088x480,panel:1920x720,hud:480x240', host_layers: 1, text: 1, canvas: 1, values: 1 }));
    };
    CR.prototype._write = function () {};
    const SettingsView = require(path.join(SHARED, 'settings_view.js'));
    class Store {
        constructor(schema, values) { this.byKey = new Map(); schema.forEach((s) => { if (!this.byKey.has(s.key)) this.byKey.set(s.key, s); }); this.values = {}; schema.forEach((s) => { this.values[s.key] = s.default; }); Object.assign(this.values, values || {}); this.l = []; }
        get(k) { return this.values[k]; }
        set(k, v) { this.values[k] = v; this.l.forEach((fn) => fn(k, v)); }
        onChange(fn) { this.l.push(fn); }
        item(k) { return this.byKey.get(k); }
        display(k) { return String(this.values[k]); }
    }
    async function engine(values, table, pre) {
        const store = new Store(APP_JSON.settings, Object.assign({ c_hudLayout: 'track', c_on: true, demo: 'off' }, values || {}));
        const e = ENGINES.cluster, settings = new SettingsView(store, { prefix: e.prefix, own: e.own, shared: SHARED_KEYS });
        const all = APP_JSON.config || {}, config = {};
        Object.keys(all).forEach((k) => { if (!ENGINES[k]) config[k] = all[k]; });
        Object.assign(config, all.cluster);
        const h = {};
        const signals = {
            watch(iface, inst, handlers) { Object.keys(handlers || {}).forEach((f) => { (h[iface + '.' + f] = h[iface + '.' + f] || []).push(handlers[f]); }); return Promise.resolve({ iface, available: true, proxy: null, error: null, shutdown: () => Promise.resolve() }); },
            proxy() { return Promise.reject(new Error('none')); }, call() { return Promise.reject(new Error('none')); }, set() { return Promise.reject(new Error('none')); },
            on() { return Promise.resolve(); }, onAvailable() { return Promise.resolve(); }, loadConfig() { throw new Error('none'); }, hasNative() { return false; },
        };
        const log = quiet();
        const hud = new HudApp({ log, settings, signals, spec: Object.assign({}, APP_JSON, { id: e.hello, config }), dataDir: fs.mkdtempSync(path.join(TMP, 'data', 'c')) });
        if (pre) pre(hud, { signals, store, log });
        hud.start();
        await clock.tick(500);
        const link = fakeLink(unitTable(table || {}));
        const rd0 = hud.sensPoll ? hud.sensPoll.rd : null;      // its own reader, on the link boost uses too
        if (hud.sensPoll) { hud.sensPoll.rd = new DidReader(link); hud.sensPoll.opts.ready = () => true; }
        const feed = (iface, f, v) => (h[iface + '.' + f] || []).forEach((fn) => fn(v));
        feed('de.bmw.infotainment.vehicle.CDS', 'statusEngineTemperature', { temperatureEngineDrive: 138, temperatureEngineOilDrive: 138 });   // 90 C: no cold reads
        return { hud, store, log, link, feed, rd0 };
    }
    const asked = (link, did) => link.asked.filter((a) => a.sid === 0x22 && ((a.data[0] << 8) | a.data[1]) === did).length;
    {
        const X = await engine({}, { [E + ':403D']: '5A', [L + ':4018']: '0CA0', [D + ':5889']: '1000', [D + ':586F']: '0DAC' });
        const hud = X.hud;
        ok(hud.sensPoll && hud.sensPoll.rows.length === Object.keys(sensors.POLL).length, 'the engine polls every diagnostic sensor through one DidPoller');
        const slots = (hud.layoutSlots || []).map((s) => hud.slotSensor('track', s.id, hud.layoutSlots).id);
        await clock.tick(12000);
        const sh = (id) => slots.indexOf(id) >= 0;
        ok(sh('gearboxOil') === asked(X.link, 0x403D) > 0 && sh('rearAxleTemp') === asked(X.link, 0x4018) > 0, 'Track: the shown readouts are asked (' + slots.join(', ') + ')',
            '403D x' + asked(X.link, 0x403D) + ', 4018 x' + asked(X.link, 0x4018));
        ok(asked(X.link, 0x5889) === 0 && asked(X.link, 0x586F) === 0, 'readouts not shown are not asked (lambda, oil pressure)');
        ok(X.link.most === 1, 'one request at a time on the engine\'s link too');
        if (sh('gearboxOil')) ok(hud._token('gearboxOil') === '50' && hud._raw('gearboxOil') === 50, 'the gearbox oil from EGS 403D shows 50', hud._token('gearboxOil'));
        const n = X.link.asked.length;
        await clock.tick(12000);
        const perS = (X.link.asked.length - n) / 12;
        ok(perS <= 2.6, 'the readouts take at most one ask per 400 ms tick of the link', perS.toFixed(2) + ' asks a second');
        hud.setSlot('track', '1', 'lambda');
        await clock.tick(5000);
        ok(asked(X.link, 0x5889) > 0 && hud._token('lambda') === '1.00', 'a readout slot set to lambda: asked, shows 1.00', hud._token('lambda'));
        hud.setSlot('track', '1', null);
        // units
        hud.sensVals = hud.sensVals || {};
        const put = (id, v) => { hud.sensVals[id] = { v, at: Date.now(), staleMs: 10000 }; };
        put('gearboxOil', 50); put('oilPressure', 3.5); put('fuelRail', 200); put('boostTarget', 1.287); put('rearTorque', 500); put('batteryVoltage', 14.3);
        put('knockRetard', 1.5); put('brakePressure', -2); put('exhaustTemp', 649.96); put('oilLevel', 1.1);
        const T = (k) => hud._token(k);
        ok(T('gearboxOil') === '50' && T('oilPressure') === '3.5' && T('fuelRail') === '200' && T('boostTarget') === '1.29' && T('rearTorque') === '500' &&
            T('batteryVoltage') === '14.3' && T('knockRetard') === '1.5' && T('brakePressure') === '0' && T('exhaustTemp') === '650' && T('oilLevel') === '1.1',
            'tokens in metric units', ['gearboxOil', 'oilPressure', 'fuelRail', 'boostTarget', 'rearTorque', 'batteryVoltage', 'knockRetard', 'brakePressure', 'exhaustTemp', 'oilLevel'].map((k) => k + ' ' + T(k)).join(', '));
        X.store.set('tempUnits', 'f'); X.store.set('pressureUnits', 'psi'); X.store.set('units', 'us');
        ok(T('gearboxOil') === '122' && T('oilPressure') === '51' && T('fuelRail') === '2901' && T('boostTarget') === '18.7' && T('rearTorque') === '369',
            'tokens in °F, psi and lb-ft', ['gearboxOil', 'oilPressure', 'fuelRail', 'boostTarget', 'rearTorque'].map((k) => k + ' ' + T(k)).join(', '));
        const us = (id) => hud.sensorUnit(sensors.get(id));
        ok(us('gearboxOil') === '°F' && us('oilPressure') === 'PSI' && us('rearTorque') === 'LB-FT' && us('batteryVoltage') === 'V', 'units follow the settings', ['gearboxOil', 'oilPressure', 'rearTorque', 'batteryVoltage'].map(us).join(' '));
        X.store.set('tempUnits', 'c'); X.store.set('pressureUnits', 'bar'); X.store.set('units', 'metric');
        await clock.tick(60000);
        ok(['oilPressure', 'fuelRail', 'boostTarget', 'batteryVoltage', 'knockRetard', 'exhaustTemp'].every((k) => T(k) === '--'), 'a value not asked again goes stale: a dash');
        hud.stop();
    }
    {
        // nothing: dashes; the head unit's own values
        const X = await engine({}, {});
        const hud = X.hud;
        await clock.tick(3000);
        const missing = sensors.LIST.filter((s) => sensors.POLL[s.id] || s.id === 'awdSplit').filter((s) => hud._token(s.tok) !== '--');
        ok(!missing.length, 'with no answer every new readout shows a dash, never a number', missing.map((s) => s.id + ' ' + hud._token(s.tok)).join(', '));
        const BDS = 'de.bmw.infrastructure.analytics.BasicDataSet', VI = 'de.bmw.infrastructure.VehicleInformation';
        X.feed(BDS, 'basicDataSet', { valueTemperatureTransmissionOil: 98, valueDistributionLongitudinalTorqueRearAxisFrontAxis: 2500, qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis: 'SIGNALWERT_IST_GUELTIG' });
        ok(hud._token('gearboxOil') === '--', 'BasicDataSet gearbox oil: not used before it moves (some cars leave it at one number)');
        ok(hud._token('awdSplit') === '25', 'BasicDataSet xDrive split 2500: 25 %', hud._token('awdSplit'));
        X.feed(BDS, 'basicDataSet', { valueTemperatureTransmissionOil: 99, valueDistributionLongitudinalTorqueRearAxisFrontAxis: 2500, qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis: 'SIGNALWERT_IST_UNGUELTIG' });
        ok(hud._token('gearboxOil') === '51', 'BasicDataSet gearbox oil once it moved: 99 - 48 = 51', hud._token('gearboxOil'));
        X.feed(BDS, 'basicDataSet', { valueTemperatureTransmissionOil: 255, valueDistributionLongitudinalTorqueRearAxisFrontAxis: 65535 });
        await clock.tick(31000);
        ok(hud._token('gearboxOil') === '--' && hud._token('awdSplit') === '--', 'BasicDataSet: 255 / 65535 are no value, the last one goes stale');
        X.feed(VI, 'DataPowerTrain2CRC', { rPMEngineMaximumAllowed: 130, reductionDownControlRPMDrive2: 1 });
        ok(hud._token('revLimit') === '6500', 'DataPowerTrain2CRC rPMEngineMaximumAllowed 130: 6500 rpm', hud._token('revLimit'));
        ok(X.log.lines.some((l) => /rev limit from the engine: 6500 rpm, cut-off lowered 1, oil 90 C/.test(l)), 'its changes go to the log with the oil temperature');
        X.feed(VI, 'DataPowerTrain2CRC', { rPMEngineMaximumAllowed: 255, reductionDownControlRPMDrive2: 0 });
        ok(hud._token('revLimit') === '--', 'rPMEngineMaximumAllowed 255: no value');
        // demo: plausible values, nothing asked
        X.store.set('demo', 'on');
        await clock.tick(8000);
        const before = X.link.asked.length;
        hud.setSlot('track', '1', 'lambda');
        await clock.tick(8000);
        ok(X.link.asked.length === before, 'demo data: nothing asked from the car\'s units');
        const bad = sensors.LIST.filter((s) => sensors.POLL[s.id] || s.id === 'awdSplit').filter((s) => !/^-?\d+(\.\d+)?$/.test(hud._token(s.tok)));
        ok(!bad.length, 'demo data: every new readout shows a plausible number', bad.map((s) => s.id + ' ' + hud._token(s.tok)).join(', '));
        hud.stop();
    }

    /* ---------------- 4. the trip recorder's hooks (0.29.0) ---------------- */
    async function recorderHooks() {
        {
            // also(): the background want's pace (the recorder's): a row no theme shows is asked at it; 0 or a throw is none
            const count = async (shown, also, ms) => {
                const link = fakeLink(unitTable({ [D + ':5889']: '1000' }));
                const p = new DidPoller(new DidReader(link), quiet(), { logIndex: false });
                p.add({ key: 'lambda', list: sensors.POLL.lambda.list, everyMs: 5000, want: () => shown, also, put: () => {} });
                for (let t = 0; t <= ms; t += 100) await p.step(1e6 + t);
                return link.asked.length;
            };
            const bg = await count(false, () => 1000, 5000), none = await count(false, () => 0, 5000), thrown = await count(false, () => { throw new Error('also'); }, 5000);
            const odd = await count(false, () => 'fast', 5000), fg = await count(true, () => 0, 10000), both = await count(true, () => 1000, 5000);
            ok(bg >= 5 && bg <= 6 && none === 0 && thrown === 0 && odd === 0 && fg >= 2 && fg <= 3 && both >= 5 && both <= 6,
                'also(): a row no theme shows asked at the background pace (1 s); none for 0, a throw or a non-number; a shown row at everyMs (5 s), and at 1 s with also() too',
                [bg, none, thrown, odd, fg, both].join(' / ') + ' asks');
        }
        {
            // S2-1: a shown row always goes before the background: rows only the background wants, never asked (at 0: the
            // most overdue there is), do not take a step from it; they get the steps it leaves
            const run = async (withBg) => {
                const link = fakeLink(unitTable({ [D + ':586F']: '0DAC', [D + ':4AB0']: 'E600', [D + ':59D4']: '335C', [D + ':582F']: '240F', [D + ':5853']: '37DC', [D + ':5811']: '6E' }));
                const p = new DidPoller(new DidReader(link), quiet(), { logIndex: false });
                const fgAt = [], bgAt = [];
                p.add({ key: 'oilPressure', list: sensors.POLL.oilPressure.list, everyMs: 1000, want: () => true, put: () => fgAt.push(t) });
                if (withBg) ['boostTarget', 'chargeAirTemp', 'exhaustTemp', 'batteryVoltage', 'radiatorOutTemp'].forEach((id) => p.add({ key: id, list: sensors.POLL[id].list, everyMs: sensors.POLL[id].every, want: () => false, also: () => 2000, put: () => bgAt.push(t) }));
                let t = 1e6;
                for (let i = 0; i < 150; i++) { await p.step(t); t += 400; }
                const gaps = fgAt.slice(1).map((x, i) => x - fgAt[i]);
                return { gaps, first: fgAt[0], bg: bgAt.length };
            };
            const off = await run(false), on = await run(true);
            ok(on.first === off.first && on.gaps.join() === off.gaps.join() && Math.max.apply(null, on.gaps) === 1200 && on.bg >= 60,
                'S2-1 a shown row (1 s, a step each 400 ms tick) with five background rows never asked: asked exactly as without them (every 1.2 s from the first step), the background gets the other steps',
                'first ' + (on.first - 1e6) + ' / ' + (off.first - 1e6) + ', max gap ' + Math.max.apply(null, on.gaps) + ' / ' + Math.max.apply(null, off.gaps) + ', background reads ' + on.bg);
        }
        {
            // wake(): a unit that never answered (given up) is tried again as background steps; SILENT_AFTER more silences
            // end the try (as it was: given up); a row its unit refused stays dropped; a unit that answers a try is back
            const link = fakeLink(unitTable({ [L + ':401D']: null, [D + ':59FA']: 'nrc31', [D + ':F40E']: 'nrc31' })), log = quiet();
            const p = new DidPoller(new DidReader(link), log, { logIndex: false });
            p.add({ key: 'rearTorque', list: sensors.POLL.rearTorque.list, everyMs: 500, put: () => {} });
            p.add({ key: 'ignitionTiming', list: sensors.POLL.ignitionTiming.list, everyMs: 500, put: () => {} });
            let t = 1e6;
            for (let i = 0; i < 2000; i++) await p.step(t += 500);
            const gone = p.unit(L).gone, dropped = p.rows[1].gone && p.rows[1].cands.every((k) => k.gone);
            const before = link.asked.length;
            for (let i = 0; i < 20; i++) await p.step(t += 500);
            const idle = link.asked.length - before;
            const woke = p.wake();
            const b2 = link.asked.length;
            for (let i = 0; i < 20; i++) await p.step(t += 500);
            const again = link.asked.slice(b2);
            ok(gone && dropped && idle === 0, 'before wake(): the silent unit given up, the refused ignition timing row dropped, nothing asked',
                'gone ' + gone + ', dropped ' + dropped + ', ' + idle + ' asks');
            ok(woke && again.filter((a) => a.ecu === L).length === DidPoller.SILENT_AFTER && !again.some((a) => a.ecu === D) && p.rows[1].gone && p.unit(L).gone && !p.unit(L).probe,
                'wake(): the unit that never answered is tried ' + DidPoller.SILENT_AFTER + ' times, then given up again; the row its unit refused stays dropped',
                again.map((a) => a.ecu.toString(16) + ':' + a.data.map((x) => x.toString(16)).join('')).slice(0, 6).join(' '));
            ok(log.lines.filter((l) => /poll: woken, units tried again: 19\b/.test(l)).length === 1 && p.wake() === true && p.wake() === false,
                'wake() is logged when it changes something; while its tries go on, it changes nothing', log.lines.filter((l) => /woken/.test(l)).join(' | '));
            // the unit wakes up: its try is answered, it is back as a unit that answered
            const p2 = new DidPoller(new DidReader(fakeLink(unitTable({ [L + ':401D']: '01F4' }))), quiet(), { logIndex: false });
            const u2 = p2.unit(L);
            let got = null;
            p2.add({ key: 'rearTorque', list: sensors.POLL.rearTorque.list, everyMs: 500, put: (v) => { got = v; } });
            u2.gone = true; u2.miss = 9;
            p2.wake();
            for (let i = 0; i < 4 && got === null; i++) await p2.step(t += 500);
            ok(got !== null && !u2.gone && !u2.probe && u2.miss === 0 && u2.answered, 'wake(): a given-up unit that answers its try is back', JSON.stringify({ got, gone: u2.gone, miss: u2.miss }));
        }
        // the engine's link with every unit answering (20 ms a reply); the recorder's hooks a stand-in
        const table = { [D + ':F470']: '0F 00 00 12 C0 00 00 00 00 00', [D + ':F433']: '65', [D + ':F40F']: '4B', [D + ':OBD2F']: '80', [E + ':403D']: '5A', [L + ':4018']: '0CA0',
            [L + ':401D']: '01F4', [L + ':403A']: '0032', [D + ':5544']: '82', [D + ':586F']: '0DAC', [D + ':59D4']: '335C', [D + ':582F']: '240F', [D + ':5853']: '37DC', [D + ':5811']: '6E',
            [D + ':5658']: '2710', [D + ':59FA']: 'EC', [D + ':554C']: 'FC', [D + ':4AB0']: 'E600', [D + ':5890']: 'A0', [S + ':DBE5']: '01F4 0000', [D + ':5889']: '1000' };
        const wire = (X) => {
            const ln = X.rd0.diag, tab = unitTable(table), W = { out: 0, most: 0, asks: [] };
            X.hud.sensPoll.rd = X.rd0;
            ln.physical = (ecu, sid, data, timeoutMs) => new Promise((res) => {
                W.out++; W.most = Math.max(W.most, W.out);
                W.asks.push({ t: Date.now(), ecu, sid, did: sid === 0x22 ? ((data[0] << 8) | data[1]) : 0x100 + data[0] });
                ln.stats.sent++;
                setTimeout(() => { W.out--; ln.stats.replies++; ln.stats.timed++; ln.stats.ms += 20; res(tab(ecu, sid, data)); }, 20);
            });
            return W;
        };
        const BOOST_DIDS = [0xF470, 0xF487, 0xF40B, 0x10B];
        const POLL_DIDS = {};
        Object.keys(sensors.POLL).forEach((id) => sensors.POLL[id].list.forEach((c) => { if (c.did && BOOST_DIDS.indexOf(parseInt(c.did, 16)) < 0) POLL_DIDS[parseInt(c.did, 16)] = id; }));
        {
            const PACE = TripRecorder.PACE, taps = [];
            let fesFresh = false, polled = null;
            const hooks = { want: (id) => (id === 'boost' ? (fesFresh ? 0 : 400) : PACE[id] || (id === 'intake' ? 2000 : id === 'fuelPct' ? 10000 : 0)), put: (id, v) => taps.push([id, v]), poll: (p) => { polled = p; } };
            const X = await engine({}, {}, (hud) => { hud.recHooks = hooks; });
            const W = wire(X);
            await clock.tick(10000);
            const from = Date.now(), n0 = W.asks.length;
            await clock.tick(60000);
            const stale = (W.asks.length - n0) / 60;
            ok(polled === X.hud.sensPoll, 'hooks.poll gets the engine\'s DidPoller');
            ok(stale <= 5.8 && stale >= 4.5 && W.most === 1, 'the recorder\'s set wanted, the sport display\'s boost stale: ' + stale.toFixed(2) + ' asks a second (at most 5.8), one at a time',
                'at most ' + W.most + ' out');
            // boost first: in each round of asks (20 ms apart), the boost read comes before any readout's
            const rounds = [];
            W.asks.filter((a) => a.t >= from).forEach((a, i, all) => { if (!i || a.t - all[i - 1].t > 100) rounds.push([]); rounds[rounds.length - 1].push(a); });
            const late = rounds.filter((r) => { const b = r.findIndex((a) => BOOST_DIDS.indexOf(a.did) >= 0), p = r.findIndex((a) => POLL_DIDS[a.did]); return p >= 0 && (b < 0 || b > p); });
            ok(rounds.length > 100 && !late.length, 'boost is still asked first: before the readouts in every round (' + rounds.length + ' rounds)', late.length + ' rounds with a readout first');
            const recIds = Object.keys(PACE).filter((id) => PACE[id] > 0 && sensors.POLL[id]);
            const askedIds = {};
            W.asks.forEach((a) => { if (POLL_DIDS[a.did]) askedIds[POLL_DIDS[a.did]] = (askedIds[POLL_DIDS[a.did]] || 0) + 1; });
            ok(recIds.every((id) => askedIds[id] > 0) && !askedIds.brakePressure && !askedIds.lambda, 'the recorder\'s readouts are asked (brake pressure and lambda, which it never wants and Track does not show, are not)',
                JSON.stringify(askedIds));
            const tap = (id) => (taps.filter((x) => x[0] === id).pop() || [])[1];
            ok(near(tap('boost'), 0.49) && tap('baro') === 101 && tap('intake') === 35 && near(tap('fuelPct'), 50.2, 0.1) && tap('oilPressure') === 3.5 && tap('gearboxOil') === 50 &&
                near(tap('batteryVoltage'), 14.3) && near(tap('boostTarget'), 1.287, 0.01) && near(tap('exhaustTemp'), 649.96) && tap('oilLevel') === 1.1,
                'put(): boost (150 - 101 kPa = 0.49 bar), baro, intake, fuel %, and every readout read reach the recorder with their values',
                ['boost', 'baro', 'intake', 'fuelPct', 'oilPressure', 'gearboxOil', 'batteryVoltage', 'boostTarget'].map((id) => id + ' ' + tap(id)).join(', '));
            ok(X.log.lines.some((l) => /info diag link, last minute: sent \d+, replies \d+, avg 20 ms, missed 0, silent 0, blocked 0/.test(l)), 'the "diag link, last minute" line',
                X.log.lines.filter((l) => /diag link/.test(l))[0]);
            // the sport display's boost fresh: the recorder does not want boost, nor does the theme
            fesFresh = true;
            const n1 = W.asks.length, b1 = W.asks.filter((a) => BOOST_DIDS.indexOf(a.did) >= 0).length;
            for (let i = 0; i < 60; i++) { X.feed('de.bmw.infotainment.drivingexcitement.FES', 'statusSwitchDriveDynamicSport2', { displayBoostPressure: 50 }); await clock.tick(1000); }
            const fresh = (W.asks.length - n1) / 60, b2 = W.asks.filter((a) => BOOST_DIDS.indexOf(a.did) >= 0).length - b1;
            ok(fresh <= 3.2 && b2 <= 2 && W.most === 1, 'the sport display\'s boost fresh: ' + fresh.toFixed(2) + ' asks a second (at most 3.2), boost not asked (' + b2 + ')');
            X.hud.stop();
        }
        {
            // S2-1: with the recorder on, a theme's readouts keep the pace they have with it off, at a trip's start too
            // (its rows never asked before, or last a trip ago: the most overdue there are) and in a silent gearbox unit's
            // case (wake() at the trip's start): the engine's own loop (400 ms ticks, 20 ms replies, a silent unit waits
            // its timeout), the recorder's real paces (TripRecorder.PACE), the sport display's boost fresh
            const PACE = TripRecorder.PACE;
            const DID = { oilPressure: 0x586F, boostTarget: 0x4AB0, ignitionTiming: 0x59FA, knockRetard: 0x554C, rearTorque: 0x401D, gearboxOil: 0x403D, rearAxleTemp: 0x4018 };
            const pace = async (slotsSet, clearOthers, rec, watch, silentEgs) => {
                let trip = false;
                const hooks = { want: (id) => (!rec || !trip || id === 'boost' ? 0 : PACE[id] > 0 ? PACE[id] : 0), put: () => {}, poll: (p) => { hooks.p = p; } };
                const X = await engine({}, {}, (hud) => { hud.recHooks = hooks; });
                const tab = Object.assign({}, table);
                if (silentEgs) ['403D', '4451', '4092', 'F150', '4286'].forEach((d) => { tab[E + ':' + d] = null; });
                const ln = X.rd0.diag, unitOf = unitTable(tab), asks = [];
                X.hud.sensPoll.rd = X.rd0;
                ln.physical = (ecu, sid, data, timeoutMs) => new Promise((res) => {
                    asks.push({ t: Date.now(), did: sid === 0x22 ? ((data[0] << 8) | data[1]) : 0x100 + data[0] });
                    const a = unitOf(ecu, sid, data);
                    setTimeout(() => res(a), a === null ? (timeoutMs || 4000) : 20);
                });
                const slots = (X.hud.layoutSlots || []).map((s) => s.id);
                if (clearOthers) slots.forEach((s) => X.hud.setSlot('track', s, null));
                Object.keys(slotsSet).forEach((s) => X.hud.setSlot('track', s, slotsSet[s]));
                await clock.tick(20000);                    // the theme alone (ignition on, no trip)
                const t0 = Date.now();
                trip = true;
                if (rec && hooks.p) hooks.p.wake();         // what the recorder does at a trip's start
                await clock.tick(45000);
                X.hud.stop();
                const out = {};
                watch.forEach((id) => {
                    const ts = asks.filter((a) => a.did === DID[id]).map((a) => a.t), g = [];
                    for (let i = 1; i < ts.length; i++) g.push([ts[i - 1] - t0, ts[i] - ts[i - 1]]);
                    const start = g.filter((x) => x[0] >= -3000 && x[0] < 15000).map((x) => x[1]), steady = g.filter((x) => x[0] >= 20000).map((x) => x[1]).sort((a, b) => a - b);
                    out[id] = { start: Math.max.apply(null, start), p50: steady[steady.length >> 1], max: steady[steady.length - 1] };
                });
                out.rec = asks.filter((a) => a.t >= t0 && a.did === DID.boostTarget).length;
                return out;
            };
            const cases = [['oil pressure alone', { '1': 'oilPressure' }, true, ['oilPressure']],
                ['boost target, ignition, knock (the link full)', { '1': 'boostTarget', '2': 'ignitionTiming', '3': 'knockRetard' }, true, ['boostTarget', 'ignitionTiming', 'knockRetard']],
                ['rear torque and oil pressure', { '1': 'rearTorque', '2': 'oilPressure' }, true, ['rearTorque', 'oilPressure']],
                ['Track as it comes', {}, false, ['gearboxOil', 'rearAxleTemp']],
                ['oil pressure, the gearbox unit silent (Track shows its oil)', { '1': 'oilPressure' }, true, ['oilPressure', 'rearAxleTemp'], true],
                ['oil pressure, the gearbox unit silent and asked only for the recorder', { '1': 'oilPressure', '5': 'coolant', '6': 'ambient' }, false, ['oilPressure'], true]];
            for (const c of cases) {
                const off = await pace(c[1], c[2], false, c[3], c[4]), on = await pace(c[1], c[2], true, c[3], c[4]);
                const bad = c[3].filter((id) => !(on[id].start <= off[id].start + 400 && on[id].p50 <= off[id].p50 + 400 && on[id].max <= off[id].max + 400));
                ok(!bad.length, 'S2-1 recorder on vs off, ' + c[0] + ': each shown readout\'s longest wait in the trip\'s first 15 s and later within one 400 ms tick of the recorder off',
                    c[3].map((id) => id + ' start ' + off[id].start + '->' + on[id].start + ', p50 ' + off[id].p50 + '->' + on[id].p50 + ', max ' + off[id].max + '->' + on[id].max).join('; ') +
                    (c[3].indexOf('boostTarget') < 0 ? '; recorder boost target reads ' + on.rec : ''));
            }
        }
        {
            // the ceiling: the recorder wanting every readout every 500 ms still gets one readout ask a 400 ms tick
            const all = {};
            Object.keys(sensors.POLL).forEach((id) => { if (id !== 'brakePressure') all[id] = 500; });
            const hooks = { want: (id) => (id === 'boost' ? 400 : all[id] || 0), put: () => {}, poll: () => {} };
            const X = await engine({}, {}, (hud) => { hud.recHooks = hooks; });
            const W = wire(X);
            await clock.tick(10000);
            const n0 = W.asks.length, r0 = W.asks.filter((a) => POLL_DIDS[a.did]).length;
            await clock.tick(60000);
            const total = (W.asks.length - n0) / 60, reads = (W.asks.filter((a) => POLL_DIDS[a.did]).length - r0) / 60;
            ok(reads <= 2.6 && reads >= 2 && total <= 5.8 && W.most === 1, 'every readout wanted every 500 ms: still one readout ask a tick (' + reads.toFixed(2) + ' a second, at most 2.6), ' +
                total.toFixed(2) + ' asks a second in all (at most 5.8), one at a time');
            X.hud.stop();
        }
        {
            // no theme shows boost (the theme off): the engine unit's boost is asked for the recorder alone, and only while it wants it
            let want = 400;
            const hooks = { want: (id) => (id === 'boost' ? want : 0), put: () => {}, poll: () => {} };
            const X = await engine({ c_on: false }, {}, (hud) => { hud.recHooks = hooks; });
            const W = wire(X);
            const boosts = () => W.asks.filter((a) => BOOST_DIDS.indexOf(a.did) >= 0).length;
            await clock.tick(10000);
            const b0 = boosts();
            await clock.tick(20000);
            const on = (boosts() - b0) / 20;
            want = 0;
            const b1 = boosts();
            await clock.tick(20000);
            ok(on >= 2 && on <= 2.6 && boosts() === b1 && !X.hud.needsBoost, 'no theme shows boost: asked for the recorder alone (' + on.toFixed(2) + ' a second), none once it no longer wants it');
            X.hud.stop();
        }
        {
            // hooks that throw (or answer nonsense): the readouts go on as before
            const bad = { want: () => { throw new Error('want'); }, put: () => { throw new Error('put'); }, poll: () => { throw new Error('poll'); } };
            const X = await engine({}, {}, (hud) => { hud.recHooks = bad; });
            const W = wire(X);
            await clock.tick(12000);
            ok(X.hud._token('gearboxOil') === '50' && W.asks.length > 0 && !asked({ asked: W.asks.map((a) => ({ sid: 0x22, data: [a.did >> 8, a.did & 0xFF] })) }, 0x586F) &&
                !X.log.lines.some((l) => /hud engine unit boost/.test(l)),
                'hooks that throw: the theme\'s readouts as before, nothing of the recorder\'s asked, no error in the engine\'s timer', X.hud._token('gearboxOil'));
            const odd = { want: () => 'fast', put: () => {}, poll: () => {} };
            X.hud.recHooks = odd;
            const n = W.asks.length;
            await clock.tick(12000);
            ok(W.asks.length > n && !W.asks.slice(n).some((a) => a.did === 0x586F), 'a want() that is not a number is no want');
            X.hud.stop();
            const Y = await engine({ c_on: false }, {}, (hud) => { hud.recHooks = bad; });
            wire(Y);
            await clock.tick(5000);
            ok(!Y.log.lines.some((l) => /hud engine unit boost|error/.test(l)), 'hooks that throw with no theme on: the engine\'s timer runs clean', Y.log.lines.filter((l) => /error/.test(l))[0]);
            Y.hud.stop();
        }
        {
            // the real recorder: its set asked only while its gate is open (a trip, the engine turning, no switch-off)
            let rec = null;
            const X = await engine({ recOn: true, timeZone: 0 }, {}, (hud, o) => {
                rec = new TripRecorder({ hub: o.signals, settings: o.store, log: quiet(), dataDir: fs.mkdtempSync(path.join(TMP, 'data', 'r')), spec: { version: '0.29.0' }, Uploader: null });
                hud.recHooks = rec.hooks();
            });
            rec.start();
            const W = wire(X);
            const CDS = 'de.bmw.infotainment.vehicle.CDS', VC = 'de.bmw.infrastructure.VehicleCondition';
            const oilP = () => W.asks.filter((a) => a.did === 0x586F).length;
            await clock.tick(20000);
            const idle = oilP();
            for (let i = 0; i < 300; i++) { X.feed(CDS, 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: 8000 + i % 40 }); await clock.tick(100); }
            const running = oilP();
            const cell = rec.sig.cell[F.INDEX.oil_press_bar];
            await clock.tick(5000);
            const r1 = oilP();
            await clock.tick(20000);
            const stopped = oilP() - r1;
            for (let i = 0; i < 50; i++) { X.feed(CDS, 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: 8000 + i % 40 }); await clock.tick(100); }
            X.feed(VC, 'VehicleCondition', { statusConditionVehicle: 12 });
            const r2 = oilP();
            for (let i = 0; i < 100; i++) { X.feed(CDS, 'statusEngineSpeed2', { actualValueRPMEngineCrankshaft: 8000 + i % 40 }); await clock.tick(100); }
            const offState = oilP() - r2;
            ok(idle === 0 && running >= 12 && running <= 17 && cell === '3.50', 'the real recorder: its readouts (oil pressure every 2 s) asked only during a trip with the engine turning, the value in its column',
                'idle ' + idle + ', running ' + running + ', cell ' + cell);
            ok(stopped === 0 && offState === 0, 'the rpm no longer coming (2 s), or a switch-off state: nothing of the recorder\'s asked', stopped + ' / ' + offState);
            rec.stop();
            X.hud.stop();
        }
    }
    const CDS = 'de.bmw.infotainment.vehicle.CDS';
    {
        // the theme switched off (the page's switch; Maps on cluster holding the cluster, stepping aside and the switch-off
        // guard go the same way): nothing asked, not even the cold engine's allowed maximum (DME 5544) for the log
        const X = await engine({}, { [E + ':403D']: '5A', [L + ':4018']: '0CA0', [D + ':5544']: '82' });
        const hud = X.hud;
        X.feed(CDS, 'statusEngineTemperature', { temperatureEngineDrive: 68, temperatureEngineOilDrive: 68 });   // 20 C
        await clock.tick(25000);
        const on = X.link.asked.length, cold = asked(X.link, 0x5544);
        X.store.set('c_on', false);
        await clock.tick(1000);
        const b = X.link.asked.length;
        await clock.tick(60000);
        ok(on > 0 && cold > 0 && hud.activeName === 'off' && !hud.sensPoll.due(Date.now()) && X.link.asked.length === b && !Object.keys(hud.sensNeeds || {}).length,
            'the theme off: nothing asked from the car\'s units, not even the cold engine\'s allowed maximum',
            on + ' asks while on (5544 x' + cold + '), ' + (X.link.asked.length - b) + ' in 60 s off, needs ' + JSON.stringify(hud.sensNeeds));
        X.store.set('c_on', true);
        await clock.tick(12000);
        ok(X.link.asked.length > b && asked(X.link, 0x403D) > 0, 'on again: the shown readouts are asked again');
        hud.stop();
    }
    {
        // boost from the engine unit (no sport display boost) while the gearbox unit is silent: each silent ask waits its
        // timeout on the shared link; boost is read first in each turn, so it never goes stale ("--") past FRESH_MS
        const X = await engine({}, {});
        const hud = X.hud;
        hud.sensPoll.rd = X.rd0;
        const tab = unitTable({ [D + ':F470']: '0F 00 00 12 C0 00 00 00 00 00', [D + ':F433']: '65', [E + ':403D']: null, [E + ':4451']: null, [E + ':4092']: null,
            [E + ':F150']: null, [D + ':4650']: 'A0', [L + ':4018']: null });
        const waits = [];
        X.rd0.diag.physical = (ecu, sid, data, timeoutMs) => new Promise((res) => {
            const a = tab(ecu, sid, data);
            if (a === null) { waits.push(timeoutMs); setTimeout(() => res(null), timeoutMs || 4000); } else setTimeout(() => res(a), 20);
        });
        let worst = 0, first = null, dashes = 0;
        for (let i = 0; i < 600; i++) {
            await clock.tick(100);
            if (first === null && isFinite(hud.boostDmeAt) && hud.boostDmeAt > 0) first = Date.now();
            if (first !== null) { worst = Math.max(worst, Date.now() - hud.boostDmeAt); if (hud._token('boost') === '--') dashes++; }
        }
        ok(hud.needsBoost && first !== null && first - (Date.now() - 60000) < 1500 && worst < 3000 && !dashes && waits.length >= 3,
            'a silent gearbox unit never holds boost from the engine unit: boost read within 1.5 s, never older than 3 s, no "--"',
            'first after ' + (first === null ? '-' : first - (Date.now() - 60000)) + ' ms, oldest ' + worst + ' ms, ' + dashes + ' dashes, ' + waits.length + ' silent waits of ' + waits.slice(0, 3).join(' / ') + ' ms');
        ok(hud._token('gearboxOil') === '72', 'the gearbox oil from the engine unit (4650) once the gearbox unit is found silent', hud._token('gearboxOil'));
        hud.stop();
    }
    {
        // Track's cell bars take the colours and zones of the sensor shown (SLOT_ZONES); Dyno's meters keep the layout's
        const X = await engine({}, {});
        const hud = X.hud;
        await clock.tick(2000);
        const r6 = Array.from(hud.widgets.values()).find((x) => x.w.id === 'r6_bar');
        const sent = {};
        const u0 = r6.c.uniform;
        r6.c.uniform = function (ref, name, v, o) { if (ref === r6.ref) sent[name] = v; return u0.call(this, ref, name, v, o); };
        const rgb = (c) => [c[0] / 255, c[1] / 255, c[2] / 255].map((v) => Math.round(v * 1000) / 1000);
        const got = (n) => (sent[n] || []).map((v) => Math.round(v * 1000) / 1000).join(',');
        const t = hud.theme, blue = rgb([61, 139, 255]).join(','), fg = rgb(t.fg).join(','), hot = rgb(t.hot).join(',');
        hud.setSlot('track', '6', 'revLimit');
        await clock.tick(1000);
        ok(got('u_c1') === fg && got('u_c2') === fg && got('u_c3') === fg && got('u_at') === '1,1', 'a cell set to the allowed engine speed: one plain colour (no red tail at 6,500 rpm)',
            'c1 ' + got('u_c1') + ' c3 ' + got('u_c3') + ' at ' + got('u_at'));
        hud.setSlot('track', '6', 'batteryVoltage');
        await clock.tick(1000);
        ok(got('u_c3') === fg && got('u_at') === '1,1', 'a cell set to the battery voltage: plain (14.3 V is not red)');
        hud.setSlot('track', '6', 'coolant');
        await clock.tick(1000);
        ok(got('u_c1') === blue && got('u_c2') === fg && got('u_c3') === hot && got('u_at') === '0.222,0.833', 'a cell set to coolant: blue under 60 C, red past the warning 115 C',
            'c1 ' + got('u_c1') + ' c3 ' + got('u_c3') + ' at ' + got('u_at'));
        X.store.set('warnCoolant', 110);
        await clock.tick(1000);
        ok(got('u_at') === '0.222,0.778', 'the coolant warning moved to 110 C: the red moves with it', got('u_at'));
        hud.setSlot('track', '6', null);
        await clock.tick(1000);
        ok(got('u_c1') === blue && got('u_at') === '0.2,0.8', 'back to the default (rear axle drive): its own zones, blue under 40 C, red from 100 C', got('u_at'));
        hud.stop();
        const Y = await engine({ c_hudLayout: 'dyno' }, {});
        await clock.tick(2000);
        const b1 = Array.from(Y.hud.widgets.values()).find((x) => x.w.type === 'meter' && x.w.slot === '1');
        const seen = [];
        const v0 = b1.c.uniform;
        b1.c.uniform = function (ref, name, v, o) { if (ref === b1.ref && name !== 'u_value' && name !== 'u_peak') seen.push(name); return v0.call(this, ref, name, v, o); };
        Y.hud.setSlot('dyno', '1', 'batteryVoltage');
        await clock.tick(1000);
        ok(Y.hud.activeName === 'dyno' && !seen.length, 'Dyno\'s bars keep the layout\'s colours (no "zones": "sensor")', seen.join(' '));
        Y.hud.stop();
    }
    {
        // every new sensor: a token (digits, '.', '-' only), a unit, a heading, a bar, the research's ids
        const ids = ['gearboxOil', 'rearAxleTemp', 'rearTorque', 'xdriveClutchLoad', 'awdSplit', 'revLimit', 'oilPressure', 'chargeAirTemp', 'exhaustTemp',
            'batteryVoltage', 'oilLevel', 'fuelRail', 'ignitionTiming', 'knockRetard', 'boostTarget', 'radiatorOutTemp', 'brakePressure', 'lambda'];
        const gone = ids.filter((id) => !sensors.get(id));
        ok(!gone.length, 'sensors.js has the 18 new ids', gone.join(' '));
        const src = fs.readFileSync(path.join(SHARED, 'hud.js'), 'utf8');
        ok(ids.every((id) => sensors.get(id) && sensors.get(id).tok === id && /^[A-Z][A-Z %]+$/.test(sensors.get(id).head) && typeof sensors.get(id).unit === 'function'),
            'each has a token named as its id, an upper-case heading and a unit');
        ok(ids.every((id) => new RegExp('\\b' + id + ': \\{ raw: \'' + id + '\'').test(src)), 'each has a tile bar (TILE_BAR)');
        ok(ids.filter((id) => id !== 'awdSplit').every((id) => sensors.POLL[id] && sensors.POLL[id].list.length && sensors.POLL[id].every >= 500), 'each diagnostic one has candidates, asked at most every 500 ms');
        ok(['gearboxOil', 'rearAxleTemp', 'chargeAirTemp', 'exhaustTemp', 'radiatorOutTemp'].every((id) => sensors.get(id).unit.kind === 'temp') &&
            ['oilPressure', 'fuelRail', 'boostTarget', 'brakePressure'].every((id) => sensors.get(id).unit.kind === 'pressure'), 'temperatures and pressures follow their units settings');
    }
    await recorderHooks();
    ok(!problems.length, 'no exceptions', problems.slice(0, 3).join(' | '));
    console.log('\n' + passed + ' ok, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL the check itself: ' + (e && e.stack || e)); process.exit(1); });
