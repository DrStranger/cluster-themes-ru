'use strict';
/**
 * cams_show_check.js - checks what the driver sees of the speed cameras (Cat Clusters 0.33.0): shared/cams_show.js (the
 * model), shared/cam_draw.js (the sign, the HUD picture), shared/hud_extras.js (the file for Maps on cluster), their
 * use in shared/bmw_alerts.js, shared/hud.js and shared/page_cams.js, and the wiring of apps/cat_clusters/main.js.
 *
 *   node tools/cams_show_check.js [--verbose] [--png DIR]
 *
 * One line per check ("ok", "FAIL", "info"), exit 1 on any failure. The world is tools/page_check.js's: the real engines
 * (shared/hud.js, the cluster and the HUD) on a stand-in cluster-render, the virtual clock (setTimeout, setInterval,
 * Date.now and process.hrtime move only when a check moves them); the camera service is a stand-in whose status() and
 * view() a check sets (CONTRACT-CAMS §3.1); the file goes to a folder of its own (CAT_HUD_EXTRAS_DIR). --png DIR writes
 * the cluster's warnings box with a camera (composited from the box's uniforms and the texts' pixels) and the HUD's
 * picture, for the eyes.
 *
 *   1. The model: the steps and their words, the shown distance only going down (noise, a jump of 2 steps), the 250 ms
 *      cache, the tone by the table (hysteresis, «Красный при превышении на» 0 / 5 / 10, no limit, no speed, a speed of
 *      2 km/h held 10 minutes), a section's tone by its average, §3.3 row by row (the circle's approach, the ticket only
 *      while amber or red), 'passed' and a section's 'done' showing nothing, one target in the order of §3.3, the words
 *      of the box, the map head and the HUD for every kind in both languages, no «камера» in a zone country.
 *   2. Precedence: BMW > the demos > the run card > the tyres' card > the camera; BMW hidden by the setting still keeps
 *      the camera away; the setting off without BMW: the camera; the run card over a camera for its 6 s, then the camera;
 *      the tyres' card waits only for a camera ahead (a section, a zone: it shows); none in P, during the drive demo, with
 *      the cameras off, with «Показывать на» HUD.
 *   3. The cluster: Track and five more themes (GT3, M with the map and without, Minimal, Rally: centred, Retro 80s: the
 *      smallest sign): the box, the words, the sign's pixels (the red rim, the white disc, dark digits; the text after
 *      it or the two centred), no sign without a limit, the tone of the box (n: RUN_HEAD; a: the literal amber; r: the red
 *      box), u_bar only on a change of its step and 0 for any other note, the night's disc x 0.6, no layer more.
 *   4. Track's map head: the camera's line while the map is up, ARRIVE / MAP again after; at most 340 px in «head», every
 *      character in its atlas.
 *   5. Our own HUD: Daily, Track and Boost (150 x 57) at 480x240, Daily at 800x480: the camera in the directions window;
 *      a turn closer than 300 m first, then a camera ahead within 300 m, then a turn (K-3, D-9); navHide texts hidden;
 *      nothing there while the route is woc; a zone without a limit: the road sign, no camera (K-10).
 *   6. The route: each row of SHOW §4.1 (hud_why off, shared, stream_lost; woc 0.17; no_room), and Maps on cluster
 *      answering no_room by its geometry: 30 s with a camera, the route own all along (K-9).
 *   7. The file: the exact bytes of every target and of cam "", cam_m 0 for a circle and a mobile spot, 0644 in 0755 under
 *      umask 077, another user's folder and a link: nothing written and a code, at most 2 writes a second, a rewrite
 *      every 1000 ms with a camera, one cam "" when it went, gone at the exit and with the cameras off, never a throw.
 *   8. Budgets: 60 s from 1000 m at 130 km/h, then a 4 km section at 140: each text of the box 4 paints a second at most,
 *      its pixels 80 KiB/s on average and 160 KiB in any second, its uniforms 8 a second, the HUD's window 4 pictures
 *      and 48 KiB a second, the file 2 writes a second.
 *   9. «Показать на приборке»: its five steps, why not (camsOff, notCluster, moving, notP, real), it stops at 3 km/h and
 *      out of P, a real BMW message stops it, one show at a time.
 *  10. The log: every 'cams' line is one of §K.8 / §V.8; no distance, no key, no position.
 *  11. Countries: the groups, «*», «(?)», a country off by the live mode (never by the pack's header), BA on.
 *  12. The drive's line: two engines, one line; at the exit; none without a warning; main.js's onDrive without the probe.
 *  13. The sources folded to the page's letters (© to (c), marks to letters, else ?), no empty glyph.
 *  14. The card «КАМЕРЫ НЕ РАБОТАЮТ»: once a drive, 8 s, its words and amber; none with the recorder's watch joined, nor
 *      with «Показывать на» HUD; it waits for a camera ahead and for BMW; «fault» in the drive's line.
 *  15. The countries' words (K-7, D-2, D-8, D-13): the amber line for every banned one on, MC zone none, «· 25», Italy's.
 *  17. The review of 18.12: the camera box at night (its grey head and frame dimmed, the amber too), a grey frame in every
 *      theme under the limit, our own HUD's night colour never amber under the limit, «130» 14 px tall in the smallest
 *      sign, Italy off with it_bz and «Только зона», the update's pointer, «Обычные и зоны».
 *  18. (0.34 smart HUD, CONTRACT-034 §C.6 п. 5, §C.10) Our HUD engine stepped aside for Maps on cluster's map
 *      (camsCanShow() 'wocHeld'): the route none with 'smart' (route_soon, no_picture, no_renderer while the HUD state is
 *      'starting': the map comes), 'mapLost' (a route runs, the map went: stream_lost, frozen, slot_stock; no_renderer in
 *      'error'), 'noRoom' (the map up, the tall card does not fit), 'write' (the map up, the file not written: 0.33's
 *      amber, not 'smart'), 'foreign' (another app's folder, also before the map), woc (the map up, the file written);
 *      no_route on Auto: own, its name and id 'auto' (the page: «в раскладке Авто»); the file cam "" once the route
 *      leaves woc for smart, noRoom or mapLost; the log's 'cams: HUD: none (…)'.
 *
 * Node 8 or later, no dependencies. Nothing of the repo is written.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ARGS = process.argv.slice(2);
const VERBOSE = ARGS.indexOf('--verbose') >= 0;
const PNG_DIR = ARGS.indexOf('--png') >= 0 ? path.resolve(ARGS[ARGS.indexOf('--png') + 1] || 'cams_png') : null;
const SHARED = path.join(ROOT, 'shared');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cams-show-'));
process.env.CAT_HUD_EXTRAS_DIR = path.join(TMP, 'shm', 'cat-clusters');
fs.mkdirSync(path.join(TMP, 'shm'));

const T = require('./page_check.js')._;          // the world: real engines, the stand-in cluster-render, the virtual clock
const clock = T.clock;
const CamsShow = require(path.join(SHARED, 'cams_show.js'));
const HudExtras = require(path.join(SHARED, 'hud_extras.js'));
const camDraw = require(path.join(SHARED, 'cam_draw.js'));
const BmwAlerts = require(path.join(SHARED, 'bmw_alerts.js'));
const PT = require(path.join(SHARED, 'page_text.js'));
const pageCams = require(path.join(SHARED, 'page_cams.js'));
const CC = require(path.join(SHARED, 'cams_countries.js'));
const hudText = require(path.join(SHARED, 'hud_text.js'));
const i18n = require(path.join(ROOT, 'kit', 'runtime', 'i18n.js'));

/* ---------------- output ---------------- */
let passed = 0, failed = 0;
function ok(cond, what, why) {
    if (cond) { passed++; console.log('ok   ' + what + (VERBOSE && why ? ': ' + why : '')); } else { failed++; console.log('FAIL ' + what + (why ? ': ' + why : '')); }
    return !!cond;
}
function info(what, why) { console.log('info ' + what + (why ? ': ' + why : '')); }
const J = (x) => JSON.stringify(x);
const settle = (ms) => clock.tick(ms || 0);
const mono = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };

/* ---------------- a stand-in service and a model on it ---------------- */

/** The status of §3.1 with a camera: kind, phase, m, lim, speed... (the rest as the core gives it). */
function camSt(o) {
    o = o || {};
    const cam = o.cam === null ? null : Object.assign({ kind: 'fixed', phase: 'ahead', m: 350, warn: 500, len: 0, drS: 0, lim: 60, q: 2, dir: true, unofficial: false, cc: 'RS' }, o.cam || {});
    return { v: 1, seq: o.seq || 1, on: true, cam, sec: o.sec || null, speed: o.speed === undefined ? 50 : o.speed };
}
/** A store as the kit's (get, set, onChange). */
function store(values) {
    const v = Object.assign({ camsOn: true, camsWhere: 'both', camsTol: 5 }, values || {});
    const fns = [];
    return { v, get: (k) => v[k], set: (k, x) => { v[k] = x; fns.forEach((f) => f(k, x)); }, onChange: (f) => { fns.push(f); return () => {}; } };
}
/** A model on a stand-in service: { show, svc, st (set it), set (the store), log, hooks }. */
function model(o) {
    o = o || {};
    const svc = { calls: 0, st: camSt(), v: o.view || null, status() { svc.calls++; return svc.st; }, view() { return svc.v; }, checkNow() { return 'ok'; }, retryPos() { return true; } };
    const log = [];
    const lg = { info: (m) => log.push(m), warn: (m) => log.push(m), error: (m) => log.push(m), debug: () => {} };
    const hooks = Object.assign({ stage: () => 'D', demo: () => false, waze: () => null, hud: () => null }, o.hooks || {});
    const set = store(o.values);
    const show = new CamsShow({ cams: svc, settings: set, log: lg, extras: o.extras || null, hooks, pageText: PT });
    return { show, svc, set, log, hooks };
}
/** The model's note now (the cache passed: the clock moved 300 ms first). */
async function noteAfter(m, st, ms) { if (st) m.svc.st = st; await settle(ms === undefined ? 300 : ms); return m.show.note(Date.now()); }

/* ---------------- 1. the model ---------------- */
async function modelChecks() {
    i18n.forceLanguage('ru');
    // the steps (SHOW §3.3)
    const STEP = [[0, 10], [4, 10], [5, 10], [14, 10], [15, 20], [495, 500], [499, 500], [500, 500], [524, 500], [525, 550], [975, 1000], [999, 1000], [1000, 1000], [1049, 1000],
        [9949, 9900], [9950, 10000], [12345, 12000]];
    const bad = STEP.filter((x) => CamsShow.step(x[0]) !== x[1]).map((x) => x[0] + ' -> ' + CamsShow.step(x[0]));
    ok(!bad.length, '1 step(): ' + STEP.map((x) => x[0] + '>' + x[1]).join(' '), bad.join(', '));
    const D = [[350, 'ru', '350 м'], [1200, 'ru', '1,2 км'], [12000, 'ru', '12 км'], [350, 'en', '350 m'], [1200, 'en', '1.2 km'], [12000, 'en', '12 km'], [1000, 'ru', '1,0 км'], [9900, 'en', '9.9 km']];
    const badD = D.filter((x) => CamsShow.dist(x[0], x[1]) !== x[2]).map((x) => x.join(' ') + ' -> ' + CamsShow.dist(x[0], x[1]));
    ok(!badD.length, '1 the words of a distance: «350 м», «1,2 км», «12 км» / «350 m», «1.2 km», «12 km»', badD.join(', '));
    // the shown distance only goes down for one target: noise of +-15 m on the way in never raises it; a jump of 2 steps does
    const m = model();
    let prev = null, rises = [], seen = [];
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    // +-15 m from 50 m steps on; under 500 m (10 m steps) +-8 m: a rise of 2 steps (20 m) starts the count again there (§V.2)
    for (let d = 1260; d >= 40; d -= 9) {
        const noise = d >= 515 ? 15 : 8;
        m.svc.st = camSt({ cam: { m: Math.round(d + (rnd() * 2 * noise - noise)), warn: 1000, lim: 80 }, speed: 70 });
        await settle(260);
        const n = m.show.note(Date.now());
        const v = m.show.model().g.shown;
        seen.push(v);
        if (prev !== null && v > prev) rises.push(prev + ' -> ' + v + ' at ' + d);
        prev = v;
        if (!n) rises.push('no note at ' + d);
    }
    ok(!rises.length && seen[seen.length - 1] <= 60, '1 one target: the shown distance only goes down with noise (+-15 m over 500 m, +-8 m under) from 1260 m to 40 m (SM29)', rises.slice(0, 4).join(', ') + ' last ' + seen[seen.length - 1]);
    const c5 = (mm) => camSt({ cam: { m: mm, warn: 1000, lim: 80, n: 5 } });          // one capture (status().cam.n 5)
    m.svc.st = c5(700); await settle(300); m.show.note();
    m.svc.st = c5(742); await settle(300); const a1 = m.show.model().g.shown;
    m.svc.st = c5(820); await settle(300); const a2 = m.show.model().g.shown;
    m.svc.st = c5(700); await settle(300); const a2b = m.show.model().g.shown;
    m.svc.st = c5(820); await settle(300); m.show.model(); await settle(400); m.show.model(); await settle(400); m.show.model();
    await settle(300); const a3 = m.show.model().g.shown;
    ok(a1 === 700 && a2 === 700 && a2b === 700 && a3 === 800, '1 up by one step (742 m after 700): stays 700; by two (820) for one look: still 700 (M-7: one noisy fix); held a second: 800 (a U-turn, a fix)',
        [a1, a2, a2b, a3].join(' '));
    m.svc.st = camSt({ cam: { m: 990, warn: 1000, lim: 80, n: 7 } }); await settle(300);
    ok(m.show.model().g.shown === 1000, '1 a new capture of the same kind and limit (status().cam.n): a new target, its distance at once (1000 after 800)', String(m.show.model().g.shown));
    m.svc.st = camSt({ cam: { kind: 'red', m: 900, warn: 1000, lim: 50 } }); await settle(300);
    ok(m.show.model().g.shown === 900, '1 a new target starts again (another kind: 900 after 1000)', String(m.show.model().g.shown));
    // the cache: 100 calls in 1 s, 4-5 times worked out
    await settle(300);
    m.svc.calls = 0;
    for (let i = 0; i < 100; i++) { m.show.note(); m.show.mapHead(); await settle(10); }
    ok(m.svc.calls >= 4 && m.svc.calls <= 5, '1 the model at most every 250 ms: 100 calls of note() and mapHead() in 1 s read the status ' + m.svc.calls + ' times (SM5)', String(m.svc.calls));
    const n1 = m.show.note(), n2 = m.show.note();
    ok(n1 === n2, '1 between two workings the same object', '');
    // the tone: SHOW §3.4 (lim 50, tol 5)
    const toneRun = async (tol, speeds, lim) => {
        const t = model({ values: { camsTol: tol } });
        const out = [];
        for (const v of speeds) { t.svc.st = camSt({ cam: { m: 300, lim: lim === undefined ? 50 : lim }, speed: v }); await settle(300); const n = t.show.note(); out.push(n ? n.code : '-'); }
        return out.join('');
    };
    ok(await toneRun(5, [80]) === 'r' && await toneRun(5, [53]) === 'a' && await toneRun(5, [50]) === 'n', '1 limit 50, «Красный при превышении на» 5: 80 km/h r, 53 a, 50 n');
    const h1 = await toneRun(5, [49, 50.5, 51, 50.5, 50, 51, 55, 55.5, 56, 55.5, 55, 51, 50]);
    ok(h1 === 'nnaanaaarraan', '1 the hysteresis: n stays at 50.5, a from 51 and still at 50.5, n at 50; r from 56 and still at 55.5, a at 55, n at 50 (SM7)', h1);
    const flick = await toneRun(5, [51, 55, 52, 54, 51, 55, 53]);
    ok(flick === 'aaaaaaa', '1 to and fro between 51 and 55: amber all along, no flicker', flick);
    ok(await toneRun(0, [50, 51, 50]) === 'nrn' && await toneRun(10, [55, 60, 61, 60.5, 60]) === 'aarra', '1 «Красный при превышении на» 0: no amber, red from 51; 10: amber to 60, red from 61 (SV3)');
    ok(await toneRun(5, [90, 120], 0) === 'nn', '1 no limit: n at any speed (SM8)');
    // the words of a note under each tone; no limit; no speed; 2 km/h held (SV2)
    const w = model();
    let n = await noteAfter(w, camSt({ cam: { m: 350, lim: 60 }, speed: 72 }));
    ok(n.head === 'КАМЕРА СКОРОСТИ' && n.title === '350 м' && n.sub === 'Скорость 72 км/ч · +12' && n.sign === 60 && n.code === 'r' && n.red === true && n.ahead === true,
        '1 a camera ahead, 72 in 60: «КАМЕРА СКОРОСТИ», «350 м», «Скорость 72 км/ч · +12», the sign 60, red', J(n));
    n = await noteAfter(w, camSt({ cam: { kind: 'red', m: 120, lim: 0 }, speed: 45 }));
    ok(n.head === 'КАМЕРА НА СВЕТОФОРЕ' && n.title === '120 м' && n.sub === 'Лимит неизвестен · скорость 45' && n.sign === 0 && n.code === 'n',
        '1 a red light camera without a limit: «Лимит неизвестен · скорость 45», no sign, n', J(n));
    n = await noteAfter(w, camSt({ cam: { m: 300, lim: 60 }, speed: null }));
    ok(n.sub === 'Скорость неизвестна' && n.code === 'n', '1 no speed: «Скорость неизвестна», n', J(n));
    w.svc.st = camSt({ cam: { m: 300, lim: 60 }, speed: 2 });
    for (let i = 0; i < 600; i++) { await settle(1000); w.show.note(); }      // the box asks all along (the speed the same)
    n = w.show.note();
    ok(n && n.sub === 'Скорость 2 км/ч' && n.code === 'n', '1 2 km/h and nothing new for 10 minutes: the tone by 2 and «Скорость 2 км/ч», not «неизвестна» (SV2)', J(n));
    n = await noteAfter(w, camSt({ cam: { m: 300, lim: 60, drS: 4 }, speed: 50 }));
    ok(n.sub === 'Скорость 50 км/ч · оценка', '1 4 s without a fix: the tail « · оценка»', n.sub);
    // §3.3 row by row
    const rows = [
        ['fixed ahead', camSt({ cam: { m: 340, warn: 500 } }), { kind: 'point', type: 'fixed', phase: 'ahead', shown: 340, warn: 500 }],
        ['red ahead', camSt({ cam: { kind: 'red', m: 210 } }), { kind: 'point', type: 'red_light', phase: 'ahead', shown: 210 }],
        ['section ahead', camSt({ cam: { kind: 'section', m: 610, len: 12500 } }), { kind: 'avg', type: 'average_section', phase: 'ahead', shown: 600, len: 12500 }],
        ['section inside', camSt({ cam: null, sec: { phase: 'in', avg: 128, lim: 130, left: 4210, len: 7000, unofficial: false, corridor: null, ticket: false, sinceS: 90 }, speed: 150 }),
            { kind: 'avg', type: 'average_section', phase: 'inside', shown: 4200, len: 7000, avg: 128 }],
        ['zone ahead (a stretch)', camSt({ cam: { kind: 'zone', m: 820, len: 2000, cc: 'FR' } }), { kind: 'zone', type: 'zone', phase: 'ahead', shown: 800, len: 2000 }],
        ['zone ahead (a circle\'s edge)', camSt({ cam: { kind: 'zone', m: 230, len: 300, dir: false, cc: 'FR' } }), { kind: 'zone', type: 'zone', phase: 'ahead', shown: 230 }],
        ['zone inside', camSt({ cam: { kind: 'zone', phase: 'in', m: 1210, len: 2000, warn: null, cc: 'FR' } }), { kind: 'zone', type: 'zone', phase: 'inside', shown: 1200 }],
        ['zone inside a circle', camSt({ cam: { kind: 'zone', phase: 'in', m: null, len: 300, warn: null, cc: 'FR' } }), { kind: 'zone', type: 'zone', phase: 'inside', shown: null }],
        ['mobile spot', camSt({ cam: { kind: 'mobile', phase: 'in', m: null, len: 1000, warn: null, lim: 50 } }), { kind: 'zone', type: 'mobile_zone', phase: 'inside', shown: null }],
    ];
    const rb = [];
    for (const r of rows) {
        const x = model();
        x.svc.st = r[1];
        await settle(300);
        const g = x.show.model().g;
        Object.keys(r[2]).forEach((k) => { if (!g || g[k] !== r[2][k]) rb.push(r[0] + ': ' + k + ' ' + (g && g[k]) + ' (' + r[2][k] + ')'); });
    }
    ok(!rb.length, '1 §3.3 row by row: point, avg ahead and inside, zone ahead (a stretch, a circle\'s edge) and inside (a stretch, a circle), a mobile spot', rb.join('; '));
    // the section's tone by its average (SM9); the ticket only while amber or red (SV17)
    const sx = model();
    n = await noteAfter(sx, camSt({ cam: null, sec: { phase: 'in', avg: 134, lim: 130, left: 4200, len: 7000, unofficial: false, corridor: null, ticket: false, sinceS: 60 }, speed: 100 }));
    ok(n && n.code === 'a' && n.title === 'Ø 134' && n.sub === 'Осталось 4,2 км' && n.head === 'СРЕДНЯЯ СКОРОСТЬ', '1 inside a section: «Ø 134», «Осталось 4,2 км», amber by the average (134 in 130) at 100 km/h now (SM9)', J(n));
    const tk = model();
    const ticket = (avg) => camSt({ cam: null, sec: { phase: 'in', avg, lim: 130, left: null, len: 0, unofficial: true, corridor: 'T', ticket: true, sinceS: 600 }, speed: 120 });
    const tn = await noteAfter(tk, ticket(118));
    const tnHead = tk.show.mapHead(), tnFile = tk.show.fields();
    const ta = await noteAfter(tk, ticket(133));
    ok(tn === null && tnHead === null && tnFile === null, '1 a toll ticket under the limit: nothing anywhere (SV17)', J([tn, tnHead, tnFile]));
    ok(ta && ta.title === 'Ø 133' && ta.sub === 'По билету · неофициально' && ta.code === 'a' && tk.show.mapHead() === 'AVG 133 / 130 · TICKET',
        '1 a toll ticket over it: «Ø 133», «По билету · неофициально», amber; the map head «AVG 133 / 130 · TICKET»', J(ta) + ' ' + tk.show.mapHead());
    // 'passed' and 'done': nothing (SV1)
    const ps = model();
    const pn = await noteAfter(ps, camSt({ cam: { phase: 'passed', m: null } }));
    const dn = await noteAfter(ps, camSt({ cam: null, sec: { phase: 'done', avg: 120, lim: 130, left: null, len: 7000, unofficial: false, corridor: null, ticket: false, sinceS: 300 } }));
    ok(pn === null && dn === null, '1 \'passed\' and a section\'s \'done\': no target (the box goes) (SV1)', J([pn, dn]));
    // one target, §3.3's order: a camera ahead inside a section > the section > a zone
    const or = model();
    const sec = { phase: 'in', avg: 120, lim: 130, left: 3000, len: 7000, unofficial: false, corridor: null, ticket: false, sinceS: 60 };
    const o1 = await noteAfter(or, camSt({ cam: { m: 300 }, sec }));
    const o2 = await noteAfter(or, camSt({ cam: { kind: 'zone', phase: 'in', m: 900, len: 2000 }, sec }));
    ok(o1.head === 'КАМЕРА СКОРОСТИ' && o2.head === 'СРЕДНЯЯ СКОРОСТЬ', '1 one target: a camera ahead over the section it is in; the section over a zone', o1.head + ' / ' + o2.head);
    // the words of every kind, both languages
    const WORDS = [
        [{ cam: { kind: 'zone', phase: 'in', m: null, len: 300, cc: 'FR' } }, 'ЗОНА КОНТРОЛЯ', 'в зоне контроля', 'ENFORCEMENT ZONE', 'in the zone', 'ZONE 60'],
        [{ cam: { kind: 'zone', phase: 'in', m: 1210, len: 2000, cc: 'FR' } }, 'ЗОНА КОНТРОЛЯ', 'ещё 1,2 км', 'ENFORCEMENT ZONE', '1.2 km to go', 'ZONE 60 · 1.2 KM'],
        [{ cam: { kind: 'mobile', phase: 'in', m: null, len: 1000 } }, 'МОБИЛЬНЫЕ КАМЕРЫ', 'здесь их часто ставят', 'MOBILE CAMERAS', 'often set up here', 'MOBILE 60'],
        [{ cam: { kind: 'section', m: 350, len: 12500 } }, 'СРЕДНЯЯ СКОРОСТЬ', '350 м', 'AVERAGE SPEED', '350 m', 'AVG 60 · 350 M'],
        [{ cam: { kind: 'red', m: 120, lim: 50 } }, 'КАМЕРА НА СВЕТОФОРЕ', '120 м', 'RED LIGHT CAMERA', '120 m', 'RED LIGHT 50 · 120 M'],
        [{ cam: { m: 1240, lim: 60 } }, 'КАМЕРА СКОРОСТИ', '1,2 км', 'SPEED CAMERA', '1.2 km', 'CAMERA 60 · 1.2 KM'],
    ];
    const wb = [];
    for (const x of WORDS) {
        for (const lang of ['ru', 'en']) {
            i18n.forceLanguage(lang);
            const mm = model();
            const nn = await noteAfter(mm, camSt(x[0]));
            const h = lang === 'ru' ? x[1] : x[3], t = lang === 'ru' ? x[2] : x[4];
            if (!nn || nn.head !== h || nn.title !== t) wb.push(lang + ' ' + J(nn && [nn.head, nn.title]) + ' (' + h + ' / ' + t + ')');
            if (mm.show.mapHead() !== x[5]) wb.push('map head ' + mm.show.mapHead() + ' (' + x[5] + ')');
        }
    }
    i18n.forceLanguage('ru');
    ok(!wb.length, '1 the words of every kind (both languages) and its map head: «в зоне контроля», «здесь их часто ставят», MOBILE, ZONE, AVG, RED LIGHT, CAMERA', wb.join('; '));
    const sub = await noteAfter(model(), camSt({ cam: { kind: 'section', m: 350, len: 12500, unofficial: true } }));
    ok(sub.sub === 'Начало участка · 12,5 км · неофициально', '1 a section ahead: «Начало участка · 12,5 км · неофициально» (one tail)', sub.sub);
    const st0 = await noteAfter(model(), camSt({ cam: { kind: 'section', m: 350, len: 0 } }));
    ok(st0.sub === 'Начало участка', '1 a section ahead of no known length: «Начало участка»', st0.sub);
    // a zone country: no «камера» anywhere, no countdown to the point (SM22)
    const zb = [];
    for (const lang of ['ru', 'en']) {
        i18n.forceLanguage(lang);
        for (const c of [{ kind: 'zone', m: 820, len: 2000, cc: 'FR' }, { kind: 'zone', phase: 'in', m: 1210, len: 2000, cc: 'FR' }, { kind: 'zone', phase: 'in', m: null, len: 300, cc: 'MC' }]) {
            const z = model({ hooks: { hud: () => ({ ok: true, name: 'Daily' }) } });
            const nz = await noteAfter(z, camSt({ cam: c }));
            const all = [nz.head, nz.title, nz.sub, z.show.mapHead(), J(z.show.pill())].join(' ');
            if (/камер|camera/i.test(all)) zb.push(lang + ': ' + all);
            if (z.show.model().g.kind !== 'zone') zb.push(lang + ': kind ' + z.show.model().g.kind);
        }
    }
    i18n.forceLanguage('ru');
    ok(!zb.length, '1 France and Monaco (zones only): no «камера» / «camera» in the box, the map head or the HUD; the distance to the zone, never to the point (SM22)', zb.join('; '));
    // «Показывать на», the cameras off, P, a demo
    const wh = model({ values: { camsWhere: 'hud' }, hooks: { hud: () => ({ ok: true, name: 'Daily' }) } });
    wh.svc.st = camSt(); await settle(300);
    const wc = model({ values: { camsWhere: 'cluster' }, hooks: { hud: () => ({ ok: true, name: 'Daily' }) } });
    wc.svc.st = camSt(); await settle(300);
    ok(wh.show.note() === null && wh.show.mapHead() === null && !!wh.show.pill() && wc.show.pill() === null && wc.show.fields() === null && !!wc.show.note(),
        '1 «Показывать на» HUD: no box, no map head, the HUD; cluster: the box, no HUD, no file (SM27)');
    const off = model({ values: { camsOn: false } });
    off.svc.st = camSt(); await settle(300);
    const inP = model({ hooks: { stage: () => 'P' } });
    inP.svc.st = camSt(); await settle(300);
    const dem = model({ hooks: { demo: () => true } });
    dem.svc.st = camSt(); await settle(300);
    ok(off.show.note() === null && inP.show.note() === null && inP.show.mapHead() === null && dem.show.note() === null && dem.show.pill() === null,
        '1 none with the cameras off (SM28), in P (SM20), while a demo plays (SM21)');
}

/* ---------------- 2. precedence (bmw_alerts.js, the engines) ---------------- */
async function precedence() {
    const a = new BmwAlerts({ log: { info() {}, warn() {}, error() {}, debug() {} }, enabled: () => onSet, store: { load: () => ({}), save() {} }, clean: (s) => s });
    let onSet = true;
    const cam = { kind: 'cam', head: 'КАМЕРА СКОРОСТИ', title: '300 м', sub: '', ahead: true, code: 'n' };
    let camNote = cam, own = null;
    a.cam = (peek) => camNote;
    a.own = () => own;
    ok(a.now() === cam, '2 nothing else: the camera');
    own = { kind: 'run', head: 'RUN' };
    ok(a.now() === own && a.camNow() === cam && a.camAhead() === true, '2 the run card (and the tyres\') before the camera (SM1); camNow() and camAhead() still see it');
    own = null;
    a.cc({ numberCheckControlMessage1: 33 });
    ok(a.now() && a.now().kind === 'cc' && a.camNow() === null && a.camAhead() === false, '2 a real BMW message first; camNow() null under it');
    onSet = false;
    ok(a.now() === null, '2 BMW\'s message with «Предупреждения BMW внутри темы» off: nothing over it, no camera (SM2)', J(a.now()));
    a.cc({ numberCheckControlMessage1: 0 });
    ok(a.now() === cam, '2 the setting off, nothing from BMW: the camera (its own switch)');
    const demo = { playing: () => true, note: () => ({ kind: 'demo' }), ownSwitch: false };
    a.demo = demo;
    ok(a.now() === cam, '2 BMW\'s show with the setting off: not shown (it stops itself), the camera');
    demo.ownSwitch = true;
    ok(a.now().kind === 'demo', '2 the cameras\' own show (ownSwitch) with the setting off: shown');
    onSet = true; demo.ownSwitch = false;
    ok(a.now().kind === 'demo', '2 a demo before the camera');
    a.demo = null;
    ok(a.realNow() === null, '2 the camera is never real (realNow)');
    // the engines: the tyres' card waits only for a camera ahead; P; the drive demo
    const w = await T.makeWorld({ name: 'cams precedence', lang: 'ru', lever: 'D' });
    await settle(1100);
    const c = w.engines[0].hud;
    w.cams.svc.st = camSt({ cam: { m: 300 }, speed: 50 });
    await settle(300);
    ok(c.alerts.camAhead() === true && c.alerts.now() && c.alerts.now().kind === 'cam', '2 the cluster engine: a camera ahead in the box, camAhead()');
    w.cams.svc.st = camSt({ cam: null, sec: { phase: 'in', avg: 120, lim: 130, left: 3000, len: 7000, unofficial: false, corridor: null, ticket: false, sinceS: 9 } });
    await settle(300);
    ok(c.alerts.now() && c.alerts.now().kind === 'cam' && c.alerts.camAhead() === false, '2 inside a section: in the box, not «ahead» (the tyres\' card does not wait for it: K-8)');
    c.demo.real.live.stage = 'P';
    await settle(300);
    ok(c.alerts.now() === null, '2 the lever in P: no camera (SM20)');
    c.demo.real.live.stage = 'D';
    w.cams.svc.st = camSt({ cam: { m: 300 } });
    const realStage = c.demo.real.live.stage;
    w.engines.forEach((e) => { e.hud.demo.real.live.speed = 0; e.hud.demo.real.live.stage = 'P'; });
    const played = c.playDemo();
    w.engines.forEach((e) => { e.hud.demo.real.live.stage = realStage; });
    await settle(300);
    ok(played && c.alerts.now() === null, '2 the drive demo playing (its DEMO tag): no camera (SM21)', J(c.alerts.now()));
    c.stopDemo();
}

/* ---------------- 3. the cluster's box ---------------- */
const RUN_HEAD = [226, 228, 232];
const uOf = (x, name) => { const l = x && x.c && x.c.layers.get(x.ref); const u = l && l.uniforms && l.uniforms['0:' + name]; return u ? u.v : undefined; };
const rgbU = (v) => String(v || '').split(' ').slice(0, 3).map((n) => Math.round(Number(n) * 255));
function paint(h) { h._alertsTogether(); h.widgets.forEach((x) => { try { h._update(x, Date.now(), true); } catch (e) { /* the checks see it */ } }); }
/** What the title's picture has: { sign: { rim, disc, ink } at the sign's place, text: the first inked column right of it }. */
function titlePixels(x, lim, align) {
    const w = x.w, buf = x.px, d = w.h - 4;
    if (!buf) return null;
    const at = (px, py) => { const o = (py * w.w + px) * 4; return [buf[o], buf[o + 1], buf[o + 2], buf[o + 3]]; };
    let x0 = 0;
    if (align === 'center') { for (x0 = 0; x0 < w.w && at(x0, Math.round(w.h / 2))[3] < 128; x0++) { /* the first ink */ } }
    const cy = Math.round(w.h / 2), cx = x0 + Math.round(d / 2);
    const rim = at(x0 + 1 + Math.round(Math.max(4, Math.round(0.09 * d)) / 2), cy);
    const disc = at(cx, Math.round(cy - d * 0.3));
    let ink = null;
    for (let px = cx - 10; px <= cx + 10 && !ink; px++) for (let py = cy - 6; py <= cy + 6; py++) { const p = at(px, py); if (p[3] > 200 && p[0] < 90 && p[1] < 90) { ink = p; break; } }
    let text = -1;
    for (let px = x0 + d + 2; px < w.w && text < 0; px++) for (let py = 0; py < w.h; py++) { if (at(px, py)[3] > 128) { text = px; break; } }
    return { x0, rim, disc, ink, text, d };
}
async function cluster() {
    const THEMES = [['track', false], ['gt3', false], ['m', false], ['m', true], ['minimal', false], ['rally', false], ['retro80s', false]];
    const w = await T.makeWorld({ name: 'cams cluster', lang: 'ru', lever: 'D', values: { c_byMode: false, mapInTheme: true } });
    await settle(1100);
    const c = w.engines[0].hud;
    const bad = [];
    const layersBefore = {};
    for (const th of THEMES) {
        w.store.set('c_hudLayout', th[0]);
        await settle(400);
        if (th[1]) { c.waze.up = true; c._rebuild(); await settle(400); } else if (c.waze) c.waze.up = false;
        const where = th[0] + (th[1] ? ' with the map' : '');
        const layers0 = c._layerRefs().length;
        layersBefore[where] = layers0;
        c.nightOn = false;
        // a: 64 in 60 (amber), 350 m
        w.cams.svc.st = camSt({ cam: { m: 350, warn: 500, lim: 60 }, speed: 64 });
        await settle(300); paint(c);
        const suf = th[1] ? '_map' : '';
        const g = (id) => c.widgets.get(id + suf) || c.widgets.get(id);
        const amber = g('alert_amber'), red = g('alert_red'), title = g('alert_title'), head = g('alert_head');
        if (!amber || !amber.vis || red.vis) bad.push(where + ': amber box ' + (amber && amber.vis) + ' red ' + (red && red.vis));
        if (String(head.last).split('|')[0] !== 'КАМЕРА СКОРОСТИ' || String(title.last).split('|')[0] !== '350 м') bad.push(where + ': texts ' + head.last + ' / ' + title.last);
        const amberLit = color4(amber.w.line);
        if (J(rgbU(uOf(amber, 'u_line'))) !== J(amberLit)) bad.push(where + ': a: u_line ' + uOf(amber, 'u_line') + ' (the literal amber ' + amberLit + ')');
        const tp = titlePixels(title, 60, title.w.align);
        if (!tp || tp.rim[0] < 180 || tp.rim[1] > 80 || tp.disc[0] < 200 || tp.disc[1] < 200 || !tp.ink) bad.push(where + ': the sign\'s pixels ' + J(tp && [tp.rim, tp.disc, tp.ink]));
        else if (tp.text < tp.x0 + tp.d + 4) bad.push(where + ': the text at ' + tp.text + ', the sign ends at ' + (tp.x0 + tp.d));
        if (title.w.align === 'center' && tp && Math.abs((tp.x0 + (title.w.w - (tp.x0 + 0)) - tp.x0) - title.w.w) > title.w.w) bad.push(where + ': centred group');
        const bar1 = uOf(amber, 'u_bar');
        if (Math.abs(Number(bar1) - 0.7) > 0.011) bad.push(where + ': u_bar ' + bar1 + ' (350 of 500: 0.7)');
        // n: under the limit: the run card's grey head
        w.cams.svc.st = camSt({ cam: { m: 340, warn: 500, lim: 60 }, speed: 55 });
        await settle(300); paint(c);
        if (J(rgbU(uOf(amber, 'u_head'))) !== J(RUN_HEAD)) bad.push(where + ': n: u_head ' + uOf(amber, 'u_head'));
        // r: the red box
        w.cams.svc.st = camSt({ cam: { m: 330, warn: 500, lim: 60 }, speed: 80 });
        await settle(300); paint(c);
        if (!red.vis || amber.vis) bad.push(where + ': r: red ' + red.vis + ' amber ' + amber.vis);
        // no limit: no sign; the text from the left (or the centre)
        w.cams.svc.st = camSt({ cam: { kind: 'red', m: 120, lim: 0 }, speed: 30 });
        await settle(300); paint(c);
        const tp0 = titlePixels(title, 0, title.w.align);
        if (/\|\d+\|/.test(String(title.last)) || (tp0 && tp0.rim[0] > 180 && tp0.rim[1] < 80 && tp0.rim[3] > 200)) bad.push(where + ': a sign without a limit (SM10)');
        // the night: the disc x 0.6
        c.nightOn = true;
        w.cams.svc.st = camSt({ cam: { m: 320, warn: 500, lim: 60 }, speed: 64 });
        await settle(300); paint(c);
        const tn = titlePixels(title, 60, title.w.align);
        // the disc dims with the title's colour (a role the night dims); Retro 80s's title is a literal white: no dim (L-5)
        const litTitle = Array.isArray(title.w.color);
        if (!tn || Math.abs(tn.disc[0] - (litTitle ? 244 : Math.round(244 * 0.6))) > 3) bad.push(where + ': the night\'s disc ' + J(tn && tn.disc) + (litTitle ? ' (a literal title: 244)' : ''));
        c.nightOn = false;
        if (c._layerRefs().length !== layers0) bad.push(where + ': layers ' + layers0 + ' -> ' + c._layerRefs().length);
        if (PNG_DIR) pngBox(c, suf, where);
        w.cams.svc.st = camSt({ cam: null }); await settle(300); paint(c);
    }
    ok(!bad.length, '3 Track, GT3, M (without and with the map), Minimal, Rally (centred), Retro 80s: the box, its words, the sign (red rim, white disc, dark digits; the text after it), the tones (a literal amber, n RUN_HEAD, r the red box), no sign without a limit (SM10), the night\'s disc x 0.6, no layer more',
        bad.slice(0, 6).join('; '));
    // the tone by the camera service's speed (Vehicle2), never by the speed the cluster shows (SM6)
    w.store.set('c_hudLayout', 'track'); await settle(400);
    c.demo.real.live.speed = 95;
    w.cams.svc.st = camSt({ cam: { m: 300, warn: 500, lim: 60 }, speed: 40 }); await settle(300); paint(c);
    const shownSp = c.car.data().speed, tone6 = c.alerts.now();
    ok(shownSp === 95 && tone6 && tone6.code === 'n' && !c.widgets.get('alert_red').vis, '3 the cluster shows 95 km/h, Vehicle2 says 40 in 60: the box under the limit (the tone by the service\'s speed: SM6)', J([shownSp, tone6 && tone6.code]));
    c.demo.real.live.speed = 0;
    // u_bar: sent only when its step changes; 0 for a note that is no camera (SM11)
    w.store.set('c_hudLayout', 'track'); await settle(400);
    const amber = c.widgets.get('alert_amber');
    const sent = () => w.sent.filter((x) => x.m.op === 'uniform' && x.m.name === 'u_bar' && x.m.ref === amber.ref).length;
    w.cams.svc.st = camSt({ cam: { m: 400, warn: 500, lim: 60 }, speed: 50 }); await settle(300); paint(c);
    const n0 = sent();
    for (let i = 0; i < 10; i++) { c._alertTone(c.alerts.now()); }
    const n1 = sent();
    w.cams.svc.st = camSt({ cam: { m: 300, warn: 500, lim: 60 }, speed: 50 }); await settle(300); c._alertTone(c.alerts.now());
    const n2 = sent();
    c.alerts.own = () => ({ kind: 'run', head: 'X', title: 'Y', sub: '', red: false, tone: 'run' });
    c._alertTone(c.alerts.now());
    ok(n1 === n0 && n2 === n1 + 1 && Number(uOf(amber, 'u_bar')) === 0, '3 u_bar: sent only when its step changes (10 ticks the same: none), 0 under the run card (SM11)', [n0, n1, n2, uOf(amber, 'u_bar')].join(' '));
}
/** A layout widget's literal colour as [r, g, b] (or its theme role's). */
function color4(c) { return Array.isArray(c) ? c.slice(0, 3) : c; }

/* ---------------- PNG of the box, for the eyes ---------------- */
function pngBox(c, suf, name) {
    try {
        const { Canvas } = require(path.join(ROOT, 'kit', 'runtime', 'canvas.js'));
        const amber = c.widgets.get('alert_amber' + suf), red = c.widgets.get('alert_red' + suf);
        const box = red && red.vis ? red : amber;
        const bw = box.w, X0 = bw.x - 20, Y0 = bw.y - 20, W = bw.w + 40, H = bw.h + 40;
        const cv = new Canvas(W, H);
        cv.clear([16, 18, 22, 255]);
        const u = (n) => String(uOf(box, n) || '').split(' ').map(Number);
        const line = u('u_line'), head = u('u_head'), fill = u('u_fill'), bar = Number(uOf(box, 'u_bar') || 0);
        const col = (v) => [Math.round(v[0] * 255), Math.round(v[1] * 255), Math.round(v[2] * 255), Math.round((v[3] === undefined ? 1 : v[3]) * 255)];
        const num = (n, d) => { const v = Number(uOf(box, n)); return isFinite(v) && uOf(box, n) !== undefined ? v : d; };
        const bd = num('u_border', bw.border || 2), hh = num('u_headH', 0), r = num('u_radius', 8);
        cv.roundRect(20, 20, bw.w, bw.h, r, col(line));
        cv.roundRect(20 + bd, 20 + bd, bw.w - 2 * bd, bw.h - 2 * bd, Math.max(0, r - bd), fill.length >= 3 ? col(fill) : [0, 0, 0, 255]);
        if (hh > 0) cv.fillRect(20 + bd, 20 + bd, bw.w - 2 * bd, Math.max(0, hh - bd), col(head));
        if (bar > 0) cv.fillRect(20 + bd + 12, 20 + bw.h - bd - 10, (bw.w - 2 * bd - 24) * Math.min(1, bar), 6, col(line));
        c.widgets.forEach((x) => {
            if (x.w.type !== 'text' || !/alert/.test(String(x.w.showWhen || '')) || !x.px) return;
            if (suf && !/_map$/.test(x.w.id)) return;
            if (!suf && /_map$/.test(x.w.id)) return;
            const img = Buffer.from(x.px);
            for (let i = 0; i < img.length; i += 4) { /* straight alpha over the box */ }
            blend(cv, img, x.w.w, x.w.h, x.w.x - X0, x.w.y - Y0);
        });
        if (!fs.existsSync(PNG_DIR)) fs.mkdirSync(PNG_DIR);
        fs.writeFileSync(path.join(PNG_DIR, 'box_' + name.replace(/[^\w]+/g, '_') + '.png'), cv.png());
    } catch (e) { info('png ' + name, e.message); }
}
function blend(cv, img, w, h, dx, dy) {
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const o = (y * w + x) * 4, a = img[o + 3] / 255;
            if (!a) continue;
            const X = dx + x, Y = dy + y;
            if (X < 0 || Y < 0 || X >= cv.w || Y >= cv.h) continue;
            const p = (Y * cv.w + X) * 4;
            for (let k = 0; k < 3; k++) cv.d[p + k] = Math.round(img[o + k] * a + cv.d[p + k] * (1 - a));
            cv.d[p + 3] = 255;
        }
    }
}

/* ---------------- --png: the box with a camera in a few themes, for the eyes ---------------- */
async function previews() {
    if (!PNG_DIR) return;
    const STATES = [
        ['amber', camSt({ cam: { m: 350, warn: 500, lim: 60 }, speed: 64 })], ['red', camSt({ cam: { m: 120, warn: 500, lim: 60 }, speed: 72 })],
        ['under', camSt({ cam: { m: 340, warn: 500, lim: 60 }, speed: 56 })], ['nolimit', camSt({ cam: { kind: 'red', m: 120, warn: 300, lim: 0 }, speed: 45 })],
        ['zone', camSt({ cam: { kind: 'zone', phase: 'in', m: 1210, warn: null, len: 2000, lim: 90, cc: 'FR' }, speed: 95 })],
        ['section', camSt({ cam: null, sec: { phase: 'in', avg: 134, lim: 130, left: 4200, len: 7000, unofficial: false, corridor: null, ticket: false, sinceS: 90 }, speed: 140 })],
        ['section_ahead', camSt({ cam: { kind: 'section', m: 350, warn: 900, len: 12500, lim: 130, unofficial: true }, speed: 128 })],
        ['mobile', camSt({ cam: { kind: 'mobile', phase: 'in', m: null, warn: null, len: 1000, lim: 50 }, speed: 54 })],
    ];
    const w = await T.makeWorld({ name: 'cams previews', lang: 'ru', lever: 'D', values: { c_byMode: false } });
    await settle(1100);
    const c = w.engines[0].hud;
    for (const th of ['track', 'gt3', 'rally', 'retro80s']) {
        w.store.set('c_hudLayout', th); await settle(400);
        c.nightOn = false;
        for (const st of STATES) {
            w.cams.svc.st = st[1]; await settle(300); paint(c);
            pngBox(c, '', th + '_' + st[0]);
        }
    }
    info('pictures', 'the box with a camera in ' + PNG_DIR);
}

/* ---------------- 4. Track's map head ---------------- */
async function mapHead() {
    const w = await T.makeWorld({ name: 'cams map head', lang: 'ru', lever: 'D', values: { c_byMode: false, c_hudLayout: 'track', c_mapInTheme: true } });
    await settle(1100);
    const c = w.engines[0].hud;
    const head = () => { const x = c.widgets.get('map_head'); return x ? String(x.last || '').split('|')[0] : null; };
    c.waze.up = true; c._mapLive(); await settle(300);
    w.cams.svc.st = camSt({ cam: { m: 350, lim: 60 }, speed: 50 }); await settle(300); paint(c);
    const up = head();
    w.cams.svc.st = camSt({ cam: null }); await settle(300); paint(c);
    const gone = head();
    w.cams.svc.st = camSt({ cam: { m: 350, lim: 60 } }); await settle(300);
    c.waze.up = false; c._mapLive(); paint(c);
    const closed = head();
    ok(up === 'CAMERA 60 · 350 M' && gone === 'MAP' && closed === '', '4 Track with the map up: «CAMERA 60 · 350 M»; the camera gone: «MAP» again; the map shut: the head not drawn',
        J([up, gone, closed]));
    const tr = hudText.of('panel'), g = tr.loadFont('head').metrics.glyphs;
    const LONG = ['AVG 123 / 130 · TICKET', 'AVG 123 / 130 · 9.9 KM', 'RED LIGHT 130 · 9.9 KM', 'CAMERA 130 · 950 M', 'ZONE 130 · 9.9 KM', 'MOBILE 130', 'ZONE 130', 'AVG 130 · 950 M', 'AVG -- · 12 KM'];
    const wide = LONG.filter((s) => tr.measure(s, 'head') > 340 || s.split('').some((ch) => ch !== ' ' && !g[ch]));
    ok(!wide.length, '4 the longest map heads fit 340 px in «head» and its atlas has every character', wide.map((s) => s + ' ' + tr.measure(s, 'head')).join(', ') + ' / ' + LONG.map((s) => tr.measure(s, 'head')).join(' '));
}

/* ---------------- 5. our own HUD ---------------- */
const TURN = (m) => ({ kind: 'turn', dir: 'RIGHT', dist: String(m), unit: 'm', road: '' });
async function ownHud() {
    const LAYOUTS = [['daily', '480x240'], ['track', '480x240'], ['boost', '480x240'], ['daily', '800x480']];
    const bad = [];
    for (const L of LAYOUTS) {
        const w = await T.makeWorld({ name: 'cams HUD ' + L.join(' '), lang: 'ru', lever: 'D', hud: L[1], values: { h_byMode: false, h_hudLayout: L[0], h_navDirections: 'route' } });
        await settle(1100);
        const h = w.engines[1].hud, c = w.engines[0].hud;
        let turn = null;
        h._navSource = () => ({ view: () => ({ show: turn }) });
        const nav = () => { let n = null; h.widgets.forEach((x) => { if (x.w.type === 'nav') n = x; }); return n; };
        const at = async (st, t) => { w.cams.svc.st = st; turn = t; await settle(300); const x = nav(); if (x) h._navUpdate(x, Date.now(), true); return x ? String(x.last || '') : 'no nav'; };
        const where = L.join('@');
        const can = h.camsCanShow();
        if (!can.ok) { bad.push(where + ': camsCanShow ' + J(can)); continue; }
        if (w.cams.show.route(false).r !== 'own') bad.push(where + ': route ' + J(w.cams.show.route(false)));
        const r1 = await at(camSt({ cam: { m: 250, lim: 60 }, speed: 50 }), null);
        if (!/^cam\|60\|/.test(r1)) bad.push(where + ': a camera, no turn: ' + r1.slice(0, 40));
        if (!h.navShown) bad.push(where + ': navShown off with the camera up');
        const r2 = await at(camSt({ cam: { m: 250, lim: 60 }, speed: 50 }), TURN(150));
        if (/^cam\|/.test(r2)) bad.push(where + ': camera 250 m + turn 150 m: the camera (the turn first under 300 m: SV11)');
        const r3 = await at(camSt({ cam: { m: 250, lim: 60 }, speed: 50 }), TURN(600));
        if (!/^cam\|/.test(r3)) bad.push(where + ': camera 250 m + turn 600 m: not the camera (SM19)');
        const r4 = await at(camSt({ cam: { m: 400, lim: 60, n: 2 }, speed: 50 }), TURN(600));
        if (/^cam\|/.test(r4)) bad.push(where + ': camera 400 m (not urgent) + turn 600 m: the camera (SM19)');
        const red = camSt({ cam: null, sec: { phase: 'in', avg: 150, lim: 130, left: 3000, len: 7000, unofficial: false, corridor: null, ticket: false, sinceS: 60 } });
        const r5 = await at(red, TURN(200));
        const r6 = await at(red, TURN(400));
        if (/^cam\|/.test(r5) || /^cam\|/.test(r6)) bad.push(where + ': a red average inside + a turn (200 / 400 m): the camera (a red tone is never urgent: SV10)');
        const r7 = await at(camSt({ cam: { kind: 'zone', phase: 'in', m: null, len: 300, lim: 0, cc: 'FR' } }), null);
        if (!/\|section\|/.test(r7)) bad.push(where + ': a zone without a limit: ' + r7.slice(0, 50) + ' (the road sign: SV13)');
        else {
            // its pixels are the road sign's, not a camera's
            const { Canvas } = require(path.join(ROOT, 'kit', 'runtime', 'canvas.js'));
            const p = w.cams.show.pill(), cvS = new Canvas(200, 76), cvC = new Canvas(200, 76);
            const opts = { color: h.theme ? require(path.join(SHARED, 'hud_themes.js')).color(h.theme, nav().w.color || 'fg') : [255, 255, 255], align: nav().w.align === 'left' ? 'left' : 'right', hot: [255, 72, 56] };
            camDraw.pill(cvS, p, opts); camDraw.pill(cvC, Object.assign({}, p, { icon: 'camera' }), opts);
            const px = nav().px;
            if (!px || Buffer.compare(Buffer.from(cvS.d), px) === 0 && Buffer.compare(Buffer.from(cvC.d), px) === 0) bad.push(where + ': the road sign\'s pixels');
            else if (Buffer.compare(Buffer.from(cvC.d), px) === 0) bad.push(where + ': a camera drawn for a zone (SV13)');
        }
        if (L[0] === 'track') {
            await at(camSt({ cam: { m: 250, lim: 60 } }), null);
            h.widgets.forEach((x) => { try { h._update(x, Date.now() + 1000, true); } catch (e) { /* seen */ } });
            const gb = h.widgets.get('g_best_h');
            if (!gb || String(gb.last || '').split('|')[0] !== '') bad.push(where + ': «BEST» (navHide) still drawn under the camera: ' + (gb && gb.last));
        }
        // the route woc: our own window draws no camera (SM18)
        c.waze.st = { state: 'showing', map: { hud: 1, hud_why: '', hud_cam: 'on' } }; c.waze.stAt = mono();
        const r8 = await at(camSt({ cam: { m: 250, lim: 60 } }), null);
        if (w.cams.show.route(false).r !== 'woc' || /^cam\|/.test(r8)) bad.push(where + ': route woc: our own window draws the camera (SM18): ' + r8.slice(0, 30));
        c.waze.st = null; c.waze.stAt = 0;
        if (PNG_DIR && L[1] === '480x240') {
            await at(camSt({ cam: { m: 250, lim: 60 }, speed: 66 }), null);
            const x = nav();
            try {
                const { Canvas } = require(path.join(ROOT, 'kit', 'runtime', 'canvas.js'));
                const cv = new Canvas(200, 76); cv.clear([0, 0, 0, 255]); blend(cv, x.px, 200, 76, 0, 0);
                if (!fs.existsSync(PNG_DIR)) fs.mkdirSync(PNG_DIR);
                fs.writeFileSync(path.join(PNG_DIR, 'hud_' + L.join('_') + '.png'), cv.png());
            } catch (e) { info('png hud', e.message); }
        }
    }
    ok(!bad.length, '5 our own HUD (Daily, Track, Boost 150 x 57 at 480x240; Daily at 800x480): the camera in the directions window; a turn under 300 m first, then a camera ahead within 300 m, then a turn (a red average never urgent); navHide texts hidden; nothing there on the route woc; a zone without a limit: the road sign',
        bad.slice(0, 6).join('; '));
    // the HUD engine off: no HUD connection and no layer for a camera (never a new client)
    const w = await T.makeWorld({ name: 'cams HUD off', lang: 'ru', lever: 'D', hud: '480x240', values: { h_on: false } });
    await settle(1100);
    const h = w.engines[1].hud;
    const n0 = h.clients.filter((x) => x.connected).length;
    w.cams.svc.st = camSt({ cam: { m: 250, lim: 60 } }); await settle(300);
    h.widgets.forEach((x) => { try { h._update(x, Date.now(), true); } catch (e) { /* seen */ } });
    await settle(1000);
    ok(!h.camsCanShow().ok && h._layerRefs().length === 0 && h.clients.filter((x) => x.connected).length === n0 && w.cams.show.route(false).r === 'none',
        '5 our HUD off (Maps on cluster\'s map not there either): no layer, no connection more, the route none (SC-client)', J([h.camsCanShow(), h._layerRefs().length, n0]));
}

/* ---------------- 6. the route ---------------- */
async function route() {
    const wz = (map, age) => ({ st: map ? { state: 'showing', map } : null, stAt: mono() - (age || 0) });
    const R = (o) => { const m = model({ values: o.values, hooks: { stage: () => o.stage || 'D', demo: () => !!o.demo, waze: () => (o.waze === undefined ? null : o.waze), hud: () => o.hud || { ok: false, why: 'noNav' } } }); return m.show.route(false); };
    const own = { ok: true, name: 'Daily' }, map = (x) => Object.assign({ hud: 1, hud_why: '', hud_cam: 'on' }, x);
    const rows = [
        ['the cameras off', { values: { camsOn: false } }, 'off'], ['only the cluster', { values: { camsWhere: 'cluster' } }, 'off'], ['P', { stage: 'P', waze: wz(map()) }, 'off'],
        ['the drive demo', { demo: true, waze: wz(map()) }, 'off'],
        ['woc on the HUD', { waze: wz(map()) }, 'woc'], ['woc shared', { waze: wz(map({ hud_why: 'shared' })) }, 'woc'],
        ['woc hud_why off', { waze: wz(map({ hud: 0, hud_why: 'off' })), hud: own }, 'own'], ['woc stream_lost', { waze: wz(map({ hud_why: 'stream_lost' })) }, 'none'],
        ['woc 0.17 (no hud_cam) and our HUD', { waze: wz(map({ hud_cam: null })), hud: own }, 'own'], ['woc 0.17, no HUD of ours', { waze: wz(map({ hud_cam: null })) }, 'none', 'oldWoc'],
        ['woc no_room', { waze: wz(map({ hud_cam: 'no_room' })), hud: own }, 'own'], ['woc\'s status 5 s old', { waze: wz(map(), 5000), hud: own }, 'own'],
        ['our HUD only', { hud: own }, 'own'], ['our HUD, directions off', { hud: { ok: false, why: 'navOff' } }, 'none', 'navOff'], ['nothing', {}, 'none', 'nowhere'],
    ];
    const bad = rows.filter((x) => { const r = R(x[1]); return r.r !== x[2] || (x[3] && r.why !== x[3]); }).map((x) => x[0] + ': ' + J(R(x[1])));
    ok(!bad.length, '6 the route, SHOW §4.1 row by row (off; woc only on a fresh status with its map on the HUD, hud_why "" or shared, hud_cam there and not no_room; else own; else none and why) (SM17)', bad.join('; '));
    // K-9: Maps on cluster answering by the file and by its geometry (the tall card does not fit): 30 s with a camera
    const dir = path.join(TMP, 'k9');
    const lines = [];
    const fake = { st: null, stAt: 0 };
    const ex = new HudExtras({ dir, log: { info: (m) => lines.push(m), warn: (m) => lines.push(m) } });
    const svc = { st: camSt({ cam: { m: 900, warn: 1000, lim: 60 }, speed: 70 }), status() { return svc.st; }, view() { return null; } };
    const show = new CamsShow({ cams: svc, settings: store(), log: { info: (m) => lines.push(m), warn: (m) => lines.push(m) }, extras: ex, pageText: PT,
        hooks: { stage: () => 'D', demo: () => false, waze: () => fake, hud: () => ({ ok: true, name: 'Daily' }) } });
    show.start();
    const routes = [];
    for (let t = 0; t < 30000; t += 250) {
        // woc: its status once a second: hud_cam by the geometry first (no_room whatever the file says)
        if (t % 1000 === 0) { let file = ''; try { file = fs.readFileSync(path.join(dir, 'hud_extras.json'), 'utf8'); } catch (e) { file = ''; } fake.st = { state: 'showing', map: { hud: 1, hud_why: '', hud_cam: 'no_room', file: !!file } }; fake.stAt = mono(); }
        svc.st = camSt({ cam: { m: Math.max(20, 900 - t / 40), warn: 1000, lim: 60 }, speed: 70 });
        await settle(250);
        routes.push(show.route(false).r);
    }
    show.stop();
    const changes = routes.filter((r, i) => i && r !== routes[i - 1]).length;
    const routeLines = lines.filter((l) => /^cams: HUD: /.test(l));
    ok(routes.every((r) => r === 'own') && changes <= 1 && routeLines.length <= 1, '6 K-9: Maps on cluster says no_room by its geometry: 30 s with a camera, the route own all along, ' + changes + ' changes, ' + routeLines.length + ' route line(s)',
        J([routes.slice(0, 6), routeLines]));
    // Maps on cluster's map on the HUD (hud_cam absent) and the file cannot be written: another user's folder, a file in
    // the folder's place, the disk full; with our HUD layout and without; then writable again
    const cases = [
        ['another user\'s folder', 'foreign', (d) => {
            fs.mkdirSync(d, 0o755);
            const st = fs.lstatSync(d), fo = Object.create(st); Object.defineProperty(fo, 'uid', { value: st.uid + 1 });
            return Object.assign({}, fs, { lstatSync: (p) => (p === d ? fo : fs.lstatSync(p)) });
        }],
        ['a file in the folder\'s place', 'foreign', (d) => { fs.writeFileSync(d, 'x'); return fs; }],
        ['the disk full', 'write', () => Object.assign({}, fs, { writeFileSync: () => { const e = new Error('full'); e.code = 'ENOSPC'; throw e; } })],
    ];
    const WORDS = { foreign: 'On the HUD: the folder belongs to another app', write: 'On the HUD: cannot write the file for Maps on cluster' };
    const bad1 = [];
    i18n.forceLanguage('en');
    for (const x of cases) {
        for (const ours of [true, false]) {
            const d = path.join(TMP, 'nofile-' + x[1] + '-' + x[0].length + (ours ? '-own' : ''));
            const ex1 = new HudExtras({ dir: d, fs: x[2](d), log: { info() {}, warn() {} } });
            const svc1 = { st: camSt({ cam: { m: 400, warn: 500, lim: 60 }, speed: 70 }), status() { return svc1.st; }, view() { return null; } };
            const sh = new CamsShow({ cams: svc1, settings: store(), log: { info() {}, warn() {} }, extras: ex1, pageText: PT,
                hooks: { stage: () => 'D', demo: () => false, waze: () => ({ st: { state: 'showing', map: { hud: 1, hud_why: '', hud_cam: 'absent' } }, stAt: mono() }),
                    hud: () => (ours ? { ok: true, name: 'Daily' } : { ok: false, why: 'noNav' }) } });
            sh.start();
            await settle(1100);
            const r = sh.route(true), pill = sh.pill(), words = pageCams.hudWords({ cams: sh }, r, sh.cfg(), null);
            const good = ours ? r.r === 'own' && !!pill && words[0] === 'On the HUD: in the Daily layout'
                : r.r === 'none' && r.why === x[1] && pill === null && words[0] === WORDS[x[1]] && words[1] === '#f0a830';
            // writable again: the camera's next write goes, Maps on cluster takes the camera
            if (x[0].indexOf('a file') === 0) fs.unlinkSync(d);
            ex1.fs = fs;
            await settle(1100);
            const r2 = sh.route(true), pill2 = sh.pill(), f = path.join(d, 'hud_extras.json');
            const back = r2.r === 'woc' && pill2 === null && fs.existsSync(f) && /"cam":"point"/.test(fs.readFileSync(f, 'utf8'));
            sh.stop();
            if (!good || !back) bad1.push(x[0] + (ours ? ' (our layout)' : '') + ': ' + J([r, !!pill, words, r2.r, !!pill2]));
        }
    }
    i18n.forceLanguage('ru');
    ok(!bad1.length, '6 the file not written while Maps on cluster\'s map is on the HUD (another user\'s folder, a file in its place, the disk full): our layout draws the camera, ' +
        'else none and the page says why in amber; written again once it can, and Maps on cluster takes the camera (W-1)', bad1.join('; '));
    // a write that fails now and then, fixed by the next tick's retry: Maps on cluster's copy stays fresh and nothing
    // moves; every write failing: our layout takes the camera once that copy is older than its ttl_ms (W1-D1)
    {
        let failEvery = 0, calls = 0, fails = 0;
        const flaky = Object.assign({}, fs, { writeFileSync: (p, b) => {
            calls++;
            if (failEvery && calls % failEvery === 0) { fails++; const e = new Error('full'); e.code = 'ENOSPC'; throw e; }
            return fs.writeFileSync(p, b);
        } });
        const ex2 = new HudExtras({ dir: path.join(TMP, 'flaky'), fs: flaky, log: { info() {}, warn() {} } });
        const svc2 = { st: camSt({ cam: { m: 400, warn: 500, lim: 60 }, speed: 70 }), status() { return svc2.st; }, view() { return null; } };
        const sh = new CamsShow({ cams: svc2, settings: store(), log: { info() {}, warn() {} }, extras: ex2, pageText: PT,
            hooks: { stage: () => 'D', demo: () => false, waze: () => ({ st: { state: 'showing', map: { hud: 1, hud_why: 'shared', hud_cam: 'on' } }, stAt: mono() }),
                hud: () => ({ ok: true, name: 'Daily' }) } });
        sh.start();
        await settle(1100);
        const first = sh.route(false).r;
        failEvery = 2;
        const seen = [];
        for (let i = 0; i < 100; i++) { await settle(50); seen.push(sh.route(false).r + (sh.pill() ? '+pill' : '')); }
        const flapFails = fails;
        failEvery = 1;
        let ownAt = -1;
        for (let i = 0; i < 60; i++) { await settle(50); if (ownAt < 0 && sh.route(false).r === 'own' && sh.pill()) ownAt = (i + 1) * 50; }
        sh.stop();
        ok(first === 'woc' && flapFails >= 2 && seen.every((x) => x === 'woc') && ownAt > 0 && ownAt <= 2000,
            '6 every 2nd write failing for 5 s: the route woc all along, our pill never; every write failing: our layout takes the camera ' + ownAt + ' ms later (within 2 s) (W1-D1)',
            J([first, flapFails, seen.filter((x) => x !== 'woc').slice(0, 4), ownAt]));
    }
    // a camera gone (the empty file written), the next one right after and its writes failing: Maps on cluster holds
    // no camera of ours, so our layout takes it with the first failed write, not 1.5 s later (W1-D1-v2)
    {
        let failing = false;
        const fs3 = Object.assign({}, fs, { writeFileSync: (p, b) => { if (failing) { const e = new Error('full'); e.code = 'ENOSPC'; throw e; } return fs.writeFileSync(p, b); } });
        const ex3 = new HudExtras({ dir: path.join(TMP, 'gap'), fs: fs3, log: { info() {}, warn() {} } });
        const svc3 = { st: camSt({ cam: { m: 400, warn: 500, lim: 60 }, speed: 70 }), status() { return svc3.st; }, view() { return null; } };
        const sh = new CamsShow({ cams: svc3, settings: store(), log: { info() {}, warn() {} }, extras: ex3, pageText: PT,
            hooks: { stage: () => 'D', demo: () => false, waze: () => ({ st: { state: 'showing', map: { hud: 1, hud_why: 'shared', hud_cam: 'on' } }, stAt: mono() }),
                hud: () => ({ ok: true, name: 'Daily' }) } });
        sh.start();
        await settle(1100);
        const a = sh.route(false).r, aCam = !!(ex3.wrote && ex3.wrote.cam);
        svc3.st = camSt({ cam: null, speed: 70 });
        let emptyAt = -1;
        for (let i = 0; i < 100 && emptyAt < 0; i++) { await settle(50); if (ex3.wrote && !ex3.wrote.cam) emptyAt = i; }
        failing = true;
        svc3.st = camSt({ cam: { m: 450, warn: 500, lim: 80 }, speed: 70 });
        let ownAt = -1, none = 0;
        for (let i = 0; i < 40; i++) {
            await settle(50);
            const r = sh.route(false).r, p = sh.pill();
            if (ownAt < 0 && r === 'own' && p) ownAt = (i + 1) * 50;
            if (ownAt < 0) none++;
        }
        sh.stop();
        ok(a === 'woc' && aCam && emptyAt >= 0 && ownAt > 0 && ownAt <= 800,
            '6 a camera gone, the empty file written, the next camera at once and every write failing: our layout takes it ' + ownAt + ' ms later (within 800 ms; Maps on cluster has none to keep) (W1-D1)',
            J([a, aCam, emptyAt, ownAt]));
    }
}

/* ---------------- 7. the file ---------------- */
const BYTES = [
    [{ cam: 'point', cam_type: 'fixed', cam_lim: 60, cam_m: 350, cam_avg: 0, cam_over: 12, cam_tone: 'a' }, '{"v":1,"t_mono":5123456,"ttl_ms":1500,"seq":17,"ind":"","autoh":"","acc":"","acc_set":"","cam":"point","cam_type":"fixed","cam_lim":60,"cam_m":350,"cam_avg":0,"cam_over":12,"cam_tone":"a"}'],
    [null, '{"v":1,"t_mono":5123456,"ttl_ms":1500,"seq":17,"ind":"","autoh":"","acc":"","acc_set":"","cam":"","cam_type":"","cam_lim":0,"cam_m":0,"cam_avg":0,"cam_over":0,"cam_tone":"n"}'],
];
async function file() {
    const bad = BYTES.filter((b) => HudExtras.bytes(b[0], 5123456, 17).toString() !== b[1]).map((b) => HudExtras.bytes(b[0], 5123456, 17).toString());
    ok(!bad.length, '7 the exact bytes of SHOW §4.4 (a camera, and cam "")', bad.join(' | '));
    // every target through the model: the fields and their bytes
    const T7 = [
        ['point', camSt({ cam: { m: 352, lim: 60 }, speed: 72 }), '"cam":"point","cam_type":"fixed","cam_lim":60,"cam_m":350,"cam_avg":0,"cam_over":12,"cam_tone":"r"'],
        ['red light, no limit', camSt({ cam: { kind: 'red', m: 118, lim: 0 }, speed: 40 }), '"cam":"point","cam_type":"red_light","cam_lim":0,"cam_m":120,"cam_avg":0,"cam_over":0,"cam_tone":"n"'],
        ['avg ahead', camSt({ cam: { kind: 'section', m: 640, len: 7000, lim: 130 }, speed: 120 }), '"cam":"avg_ahead","cam_type":"average_section","cam_lim":130,"cam_m":650,"cam_avg":0,"cam_over":0,"cam_tone":"n"'],
        ['avg', camSt({ cam: null, sec: { phase: 'in', avg: 136, lim: 130, left: 4190, len: 7000, unofficial: false, corridor: null, ticket: false, sinceS: 60 }, speed: 120 }),
            '"cam":"avg","cam_type":"average_section","cam_lim":130,"cam_m":4200,"cam_avg":136,"cam_over":6,"cam_tone":"r"'],
        ['ticket', camSt({ cam: null, sec: { phase: 'in', avg: 133, lim: 130, left: null, len: 0, unofficial: true, corridor: 'T', ticket: true, sinceS: 900 }, speed: 120 }),
            '"cam":"avg","cam_type":"average_section","cam_lim":130,"cam_m":0,"cam_avg":133,"cam_over":3,"cam_tone":"a"'],
        ['zone ahead', camSt({ cam: { kind: 'zone', m: 1230, len: 2000, lim: 90, cc: 'FR' }, speed: 85 }), '"cam":"zone_ahead","cam_type":"zone","cam_lim":90,"cam_m":1200,"cam_avg":0,"cam_over":0,"cam_tone":"n"'],
        ['zone inside', camSt({ cam: { kind: 'zone', phase: 'in', m: 870, len: 2000, lim: 90, cc: 'FR' }, speed: 95 }), '"cam":"zone","cam_type":"zone","cam_lim":90,"cam_m":850,"cam_avg":0,"cam_over":5,"cam_tone":"a"'],
        ['a zone\'s circle', camSt({ cam: { kind: 'zone', phase: 'in', m: null, len: 300, lim: 50, cc: 'FR' }, speed: 45 }), '"cam":"zone","cam_type":"zone","cam_lim":50,"cam_m":0,"cam_avg":0,"cam_over":0,"cam_tone":"n"'],
        ['a mobile spot', camSt({ cam: { kind: 'mobile', phase: 'in', m: null, len: 1000, lim: 50 }, speed: 45 }), '"cam":"zone","cam_type":"mobile_zone","cam_lim":50,"cam_m":0,"cam_avg":0,"cam_over":0,"cam_tone":"n"'],
    ];
    const bad2 = [];
    for (const x of T7) {
        const m = model({ hooks: { waze: () => ({ st: { state: 'showing', map: { hud: 1, hud_why: '', hud_cam: 'on' } }, stAt: mono() }) } });
        m.svc.st = x[1]; await settle(300);
        const f = m.show.fields();
        const b = HudExtras.bytes(f, 1, 1).toString();
        if (b.indexOf(x[2]) < 0 || (b.match(/\{/g) || []).length !== 1 || b.length > 512) bad2.push(x[0] + ': ' + b);
    }
    ok(!bad2.length, '7 every target\'s fields: point, red light, avg_ahead, avg, the ticket, zone_ahead, zone, cam_m 0 for a circle and a mobile spot (SV4), one flat object (SM14)', bad2.join(' | '));
    // the writer on a real folder, umask 077: 0644 in 0755
    const dir = path.join(TMP, 'w1'), um = process.umask(0o077);
    const ex = new HudExtras({ dir, log: { info() {}, warn() {} } });
    ex.put(BYTES[0][0], mono());
    process.umask(um);
    const fst = fs.statSync(path.join(dir, 'hud_extras.json')), dst = fs.statSync(dir);
    ok((fst.mode & 0o777) === 0o644 && (dst.mode & 0o777) === 0o755 && fs.readFileSync(path.join(dir, 'hud_extras.json'), 'utf8').indexOf('"cam":"point"') > 0 && fs.readdirSync(dir).length === 1,
        '7 under umask 077: the file 0644 in a folder 0755 (SM12), no tmp file left', (fst.mode & 0o777).toString(8) + ' ' + (dst.mode & 0o777).toString(8));
    // another user's folder (lstat says so), a link: nothing written, the code for the page
    const lines = [];
    const fsFor = (st) => Object.assign({}, fs, { lstatSync: (p) => (p === st.dir ? st.stat : fs.lstatSync(p)) });
    const dir2 = path.join(TMP, 'w2'); fs.mkdirSync(dir2, 0o755);
    const real = fs.lstatSync(dir2);
    const foreign = Object.create(real); Object.defineProperty(foreign, 'uid', { value: real.uid + 1 });
    const ex2 = new HudExtras({ dir: dir2, fs: fsFor({ dir: dir2, stat: foreign }), log: { info: (m) => lines.push(m), warn: (m) => lines.push(m) } });
    ex2.put(BYTES[0][0], mono());
    const dir3 = path.join(TMP, 'w3'), tgt = path.join(TMP, 'w3target'); fs.mkdirSync(tgt); fs.symlinkSync(tgt, dir3);
    const ex3 = new HudExtras({ dir: dir3, log: { info: (m) => lines.push(m), warn: (m) => lines.push(m) } });
    ex3.put(BYTES[0][0], mono());
    ok(ex2.code() === 'foreign' && !fs.existsSync(path.join(dir2, 'hud_extras.json')) && ex3.code() === 'notdir' && fs.readdirSync(tgt).length === 0 &&
        lines.join('|') === 'cams: hud_extras: foreign|cams: hud_extras: notdir', '7 another user\'s folder: nothing written, «foreign»; a link instead of the folder: nothing, «notdir»; one line each (SM16)', J([ex2.code(), ex3.code(), lines]));
    // the pace: at most 2 a second; a camera written again every 1000 ms; gone: one cam "" and then nothing
    const dir4 = path.join(TMP, 'w4');
    const ex4 = new HudExtras({ dir: dir4, log: { info() {}, warn() {} } });
    const at = [];
    const w0 = ex4.writes;
    for (let i = 0; i < 30; i++) { ex4.put(Object.assign({}, BYTES[0][0], { cam_m: 900 - i * 10 }), mono()); at.push(ex4.writes); await settle(100); ex4.tick(mono()); }
    const changing = ex4.writes - w0;
    const w1 = ex4.writes;
    for (let i = 0; i < 50; i++) { await settle(100); ex4.tick(mono()); }
    const steady = ex4.writes - w1;
    const w2 = ex4.writes;
    ex4.put(null, mono());
    for (let i = 0; i < 50; i++) { await settle(100); ex4.tick(mono()); }
    const after = ex4.writes - w2, last = fs.readFileSync(path.join(dir4, 'hud_extras.json'), 'utf8');
    ok(changing <= 7 && changing >= 5 && steady >= 4 && steady <= 6 && after === 1 && /"cam":""/.test(last),
        '7 a camera changing every 100 ms for 3 s: ' + changing + ' writes (2 a second at most: SM13); steady 5 s: ' + steady + ' rewrites (every 1000 ms); gone: one write of cam "", then none', J([changing, steady, after]));
    // the exit and the cameras off: the file gone
    const dir5 = path.join(TMP, 'w5');
    const ex5 = new HudExtras({ dir: dir5, log: { info() {}, warn() {} } });
    const set = store();
    const svc = { st: camSt(), status() { return svc.st; }, view() { return null; } };
    const show = new CamsShow({ cams: svc, settings: set, log: { info() {}, warn() {} }, extras: ex5, pageText: PT,
        hooks: { stage: () => 'D', demo: () => false, waze: () => ({ st: { state: 'showing', map: { hud: 1, hud_why: '', hud_cam: 'on' } }, stAt: mono() }), hud: () => null } });
    show.start(); await settle(600);
    const had = fs.existsSync(path.join(dir5, 'hud_extras.json'));
    set.set('camsOn', false);
    const offGone = !fs.existsSync(path.join(dir5, 'hud_extras.json'));
    set.set('camsOn', true); await settle(600);
    const back = fs.existsSync(path.join(dir5, 'hud_extras.json'));
    show.stop();
    ok(had && offGone && back && !fs.existsSync(path.join(dir5, 'hud_extras.json')), '7 «Камеры: предупреждать» off: the file gone; the exit: gone (SM15)', J([had, offGone, back]));
    // never a throw: the folder is a file; the disk full
    const f6 = path.join(TMP, 'w6'); fs.writeFileSync(f6, 'x');
    const ex6 = new HudExtras({ dir: f6, log: { info() {}, warn() {} } });
    const full = Object.assign({}, fs, { writeFileSync: () => { const e = new Error('full'); e.code = 'ENOSPC'; throw e; } });
    const ex7 = new HudExtras({ dir: path.join(TMP, 'w7'), fs: full, log: { info() {}, warn() {} } });
    let threw = null;
    try { ex6.put(BYTES[0][0], mono()); ex7.put(BYTES[0][0], mono()); ex6.remove(); ex7.remove(); } catch (e) { threw = e; }
    ok(!threw && ex6.code() === 'notdir' && ex7.code() === 'ENOSPC', '7 the folder a file: «notdir»; the disk full: «ENOSPC»; never a throw', J([ex6.code(), ex7.code(), String(threw)]));
}

/* ---------------- 18. the smart HUD (0.34): our HUD engine stepped aside for Maps on cluster's map ---------------- */
async function smartHud() {
    const held = () => ({ ok: false, why: 'wocHeld' });
    const M = (o) => Object.assign({ hud: 1, hud_why: '', hud_cam: 'absent', hud_map_when: 'route' }, o || {});
    const R = (map, o) => {
        o = o || {};
        const st = { state: 'showing', map };
        if (o.hudSt) st.hud = o.hudSt;          // waze.js _statusOf's hud: { state, why, reason } (hud_state …)
        const m = model({ extras: o.extras || null, hooks: { waze: () => ({ st, stAt: mono() }), hud: o.hud || held } });
        return m.show.route(true);
    };
    const rows = [
        ['route_soon', M({ hud_why: 'route_soon' }), 'none', 'smart'], ['no_picture (just On, no frame yet)', M({ hud_why: 'no_picture' }), 'none', 'smart'],
        ['the map up, hud_cam absent (no camera yet), no file writer', M({ hud_cam: 'absent' }), 'woc'],
        ['stream_lost while a route runs', M({ hud_why: 'stream_lost' }), 'none', 'mapLost'], ['frozen', M({ hud_why: 'frozen' }), 'none', 'mapLost'],
        ['slot_stock', M({ hud_why: 'slot_stock' }), 'none', 'mapLost'], ['no_phone_stream', M({ hud_why: 'no_phone_stream' }), 'none', 'mapLost'],
        ['the map up, hud_cam no_room', M({ hud_cam: 'no_room' }), 'none', 'noRoom'],
    ];
    const bad = rows.filter((x) => { const r = R(x[1]); return r.r !== x[2] || (x[3] && r.why !== x[3]); }).map((x) => x[0] + ': ' + J(R(x[1])));
    ok(!bad.length, '18 smart HUD, the route while our HUD stepped aside (camsCanShow wocHeld): route_soon and no_picture smart, the map up woc, stream_lost / frozen / slot_stock / no_phone_stream mapLost, no_room noRoom', bad.join('; '));
    // just On: the new HUD feed's link to the render is not up yet, the status says no_renderer with the HUD state 'starting'
    // for a moment: the map comes (smart, grey); a render away for long (state 'error') or no HUD state: a lost map (amber)
    const nr = (state) => R(M({ hud_why: 'no_renderer' }), state === undefined ? {} : { hudSt: { state, why: 'no_renderer', reason: '' } });
    const rS = nr('starting'), rE = nr('error'), rN = nr(undefined);
    ok(rS.r === 'none' && rS.why === 'smart' && rE.r === 'none' && rE.why === 'mapLost' && rN.r === 'none' && rN.why === 'mapLost',
        '18 smart HUD: no_renderer just after On (HUD state starting): smart, not mapLost; the render away for long (error) or no HUD state: mapLost', J([rS, rE, rN]));
    // the file not written while the map is up (the disk full): write, with its code, not smart; another app's folder before the map: foreign
    const full = Object.assign({}, fs, { writeFileSync: () => { const e = new Error('no access'); e.code = 'EACCES'; throw e; } });
    const exW = new HudExtras({ dir: path.join(TMP, 's18w'), fs: full, log: { info() {}, warn() {} } });
    exW.put({ cam: 'point', cam_type: 'fixed', cam_lim: 60, cam_m: 350, cam_avg: 0, cam_over: 0, cam_tone: 'n' }, mono());
    const rw = R(M({ hud_cam: 'on' }), { extras: exW });
    const dF = path.join(TMP, 's18f'); fs.mkdirSync(dF, 0o755);
    const st = fs.lstatSync(dF), fo = Object.create(st); Object.defineProperty(fo, 'uid', { value: st.uid + 1 });
    const exF = new HudExtras({ dir: dF, fs: Object.assign({}, fs, { lstatSync: (q) => (q === dF ? fo : fs.lstatSync(q)) }), log: { info() {}, warn() {} } });
    exF.put({ cam: 'point', cam_type: 'fixed', cam_lim: 60, cam_m: 350, cam_avg: 0, cam_over: 0, cam_tone: 'n' }, mono());
    const rf = R(M({ hud_why: 'route_soon' }), { extras: exF });
    ok(rw.r === 'none' && rw.why === 'write' && rw.file === 'EACCES' && rf.r === 'none' && rf.why === 'foreign',
        '18 smart HUD: the map up and the file not written: write (EACCES), 0.33\'s amber, not smart; another app\'s folder at route_soon: foreign', J([rw, rf]));
    // no route: our layout again, Auto by its id (the page names it «Авто»)
    const auto = { ok: true, name: 'Auto', id: 'auto' };
    const ra = R(M({ hud_why: 'no_route', hud_state: 'off' }), { hud: () => auto });
    i18n.forceLanguage('ru');
    const wRu = pageCams.hudWords({ cams: null }, ra, { on: true, where: 'both' }, null);
    i18n.forceLanguage('en');
    const wEn = pageCams.hudWords({ cams: null }, ra, { on: true, where: 'both' }, null);
    ok(ra.r === 'own' && ra.name === 'Auto' && ra.id === 'auto' && wRu[0] === 'На HUD: в раскладке Авто' && wEn[0] === 'On the HUD: in the Auto layout',
        '18 smart HUD: no_route on Auto: own, name Auto, id auto; the page «На HUD: в раскладке Авто» (not the option\'s Latin)', J([ra, wRu[0], wEn[0]]));
    // the page's words for the three: smart grey, noRoom and mapLost amber
    i18n.forceLanguage('ru');
    const ww = ['smart', 'noRoom', 'mapLost'].map((why) => pageCams.hudWords({ cams: null }, { r: 'none', why }, { on: true, where: 'hud' }, null));
    i18n.forceLanguage('en');
    ok(ww[0][0] === 'На HUD: сейчас карта «Карт на приборах»' && ww[0][1] === '#8a96a8' && ww[1][0] === 'На HUD: нет места под картой «Карт на приборах»' && ww[1][1] === '#f0a830' &&
        ww[2][0] === 'На HUD: карта пропала — камеры на HUD нет' && ww[2][1] === '#f0a830', '18 smart HUD: the page says smart in grey, noRoom and mapLost in amber', J(ww));
    // the file: a camera under Maps on cluster's arrow (woc), then the route leaves woc: one cam "" (the plate goes), the log's lines
    const cases = [['smart', M({ hud_why: 'route_soon', hud_cam: 'on' })], ['noRoom', M({ hud_cam: 'no_room' })], ['mapLost', M({ hud_why: 'stream_lost', hud_cam: 'on' })]];
    const bad2 = [];
    for (const c of cases) {
        const d = path.join(TMP, 's18-' + c[0]);
        const ex = new HudExtras({ dir: d, log: { info() {}, warn() {} } });
        const lines = [];
        const fake = { st: { state: 'showing', map: M({ hud_cam: 'on' }) }, stAt: mono() };
        const svc = { st: camSt({ cam: { m: 400, warn: 500, lim: 60 }, speed: 70 }), status() { return svc.st; }, view() { return null; } };
        const show = new CamsShow({ cams: svc, settings: store({ camsWhere: 'hud' }), log: { info: (m) => lines.push(m), warn: (m) => lines.push(m) }, extras: ex, pageText: PT,
            hooks: { stage: () => 'D', demo: () => false, waze: () => fake, hud: held } });
        show.start();
        await settle(600);
        fake.stAt = mono();
        const f = path.join(d, 'hud_extras.json');
        const before = show.route(false).r, had = fs.existsSync(f) && /"cam":"point"/.test(fs.readFileSync(f, 'utf8'));
        fake.st = { state: 'showing', map: c[1] };
        for (let i = 0; i < 11; i++) { fake.stAt = mono(); await settle(1000); }      // waze.js reads the file once a second
        fake.stAt = mono();
        const r = show.route(false), after = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
        show.stop();
        const routeLines = lines.filter((l) => /^cams: HUD: /.test(l));
        if (before !== 'woc' || !had || r.r !== 'none' || r.why !== c[0] || !/"cam":""/.test(after) || routeLines.join('|') !== 'cams: HUD: Maps on cluster|cams: HUD: none (' + c[0] + ')' ||
            lines.some((l) => /\d{2,}\s*(m|km)\b|lat|lon/.test(l))) bad2.push(c[0] + ': ' + J([before, had, r, after.slice(0, 120), routeLines]));
    }
    ok(!bad2.length, '18 smart HUD: a camera under Maps on cluster\'s arrow, then route_soon / no_room / a lost map: the file\'s cam "" (no plate), the route none, the log «cams: HUD: none (smart|noRoom|mapLost)» as 0.33\'s lines', bad2.join('; '));
}

/* ---------------- 8. budgets ---------------- */
async function budgets() {
    const w = await T.makeWorld({ name: 'cams budgets', lang: 'ru', lever: 'D', hud: '480x240', values: { c_byMode: false, c_hudLayout: 'track', h_byMode: false, h_hudLayout: 'daily' } });
    await settle(1100);
    const c = w.engines[0].hud, h = w.engines[1].hud;
    const dir = path.join(TMP, 'b1');
    const ex = new HudExtras({ dir, log: { info() {}, warn() {} } });
    w.cams.show.extras = ex;
    w.cams.show.start();
    // what goes out: per second, per text of the box: paints and bytes; the box's uniforms; the HUD window's pictures
    const per = {};
    const sec = () => Math.floor((Date.now() - T0) / 1000);
    const add = (k, n) => { const s = sec(); per[s] = per[s] || {}; per[s][k] = (per[s][k] || 0) + n; };
    const blit = c._blitDiff.bind(c);
    c._blitDiff = (x, buf) => { const before = x.px; blit(x, buf); if (/^alert_/.test(x.w.id)) { add('paint:' + x.w.id, 1); add('bytes', x.lastBytes || 0); } };
    const boxRefs = new Set(['alert_amber', 'alert_red'].map((id) => c.widgets.get(id) && c.widgets.get(id).ref));
    const sentAt = w.sent.length;
    // the HUD window's pictures as they go out (only the changed rectangle: hud.js changes())
    h.widgets.forEach((x) => {
        if (x.w.type !== 'nav' || !x.c) return;
        const px0 = x.c.pixels.bind(x.c);
        x.c.pixels = (ref, rects, buf) => { if (ref === x.ref) { add('hudpic', 1); add('hudbytes', buf ? buf.length : 0); } return px0(ref, rects, buf); };
    });
    const tk = [c, h].map((e) => setInterval(() => { try { e._tick(); } catch (x) { /* seen */ } }, 50));
    const T0 = Date.now();
    // the file: the same drive on the route woc (a model of its own, Maps on cluster's map on the HUD)
    const exW = new HudExtras({ dir: path.join(TMP, 'b2'), log: { info() {}, warn() {} } });
    const mw = model({ extras: exW, hooks: { waze: () => ({ st: { state: 'showing', map: { hud: 1, hud_why: '', hud_cam: 'on' } }, stAt: mono() }) } });
    mw.show.start();
    const feed = (st) => { w.cams.svc.st = st; mw.svc.st = st; };
    const w0 = exW.writes;
    // 60 s: from 1000 m at 130 km/h (36.1 m/s) to the camera; then 4 km of a section at 140
    for (let t = 0; t < 60000; t += 100) {
        const m = Math.max(0, 1000 - t * 36.1 / 1000 * (1000 / 2166));
        feed(camSt({ cam: m > 5 ? { m: Math.round(m), warn: 1000, lim: 100 } : null, speed: 130 }));
        await settle(100);
    }
    for (let t = 0; t < 103000; t += 100) {
        feed(camSt({ cam: null, sec: { phase: 'in', avg: 140, lim: 130, left: Math.max(0, Math.round(4000 - t * 38.9 / 1000)), len: 4000, unofficial: false, corridor: null, ticket: false, sinceS: Math.floor(t / 1000) }, speed: 140 }));
        await settle(100);
    }
    tk.forEach((x) => clearInterval(x));
    w.cams.show.stop();
    mw.show.stop();
    const secs = Object.keys(per).map(Number);
    const total = sec() + 1;
    const maxPaint = Math.max.apply(null, secs.map((s) => Math.max.apply(null, [0].concat(Object.keys(per[s]).filter((k) => /^paint:/.test(k)).map((k) => per[s][k])))));
    const bytes = secs.reduce((a, s) => a + (per[s].bytes || 0), 0), maxBytes = Math.max.apply(null, secs.map((s) => per[s].bytes || 0));
    const uni = w.sent.slice(sentAt).filter((x) => x.m.op === 'uniform' && boxRefs.has(x.m.ref));
    const uniPer = {}; uni.forEach((x) => { const s = Math.floor((x.t - T0) / 1000); uniPer[s] = (uniPer[s] || 0) + 1; });
    const maxUni = Math.max.apply(null, [0].concat(Object.keys(uniPer).map((k) => uniPer[k])));
    const maxHud = Math.max.apply(null, secs.map((s) => per[s].hudpic || 0)), maxHudB = Math.max.apply(null, secs.map((s) => per[s].hudbytes || 0));
    const writes = exW.writes - w0;
    ok(maxPaint <= 4, '8 each text of the box: at most 4 paints a second (' + maxPaint + ') (SM5)');
    ok(bytes / total <= 80 * 1024 && maxBytes <= 160 * 1024, '8 the box\'s pixels: ' + Math.round(bytes / total / 1024) + ' KiB/s on average (80), ' + Math.round(maxBytes / 1024) + ' KiB in the worst second (160)');
    ok(maxUni <= 8, '8 the box\'s uniforms: at most 8 a second (' + maxUni + ')');
    ok(maxHud <= 4 && maxHudB <= 48 * 1024, '8 our HUD\'s window: ' + maxHud + ' pictures and ' + Math.round(maxHudB / 1024) + ' KiB in the worst second (4, 48)');
    ok(writes > 100 && writes / total <= 2, '8 the file (on the route woc): ' + writes + ' writes in ' + total + ' s (2 a second at most) (SM13)');
}

/* ---------------- 9. «Показать на приборке» ---------------- */
async function camsDemo() {
    const w = await T.makeWorld({ name: 'cams demo', lang: 'ru', lever: 'P' });
    await settle(1100);
    const c = w.engines[0].hud, real = c.demo.real;
    real.live.speed = 0;
    ok(c.camsDemoBlocked() === null && c.playCamsDemo(0) && c.camsDemoPlaying(), '9 parked in P: it starts');
    const t0 = Date.now(), got = [];
    const WANT = [['КАМЕРА СКОРОСТИ', '350 м', 'Скорость 56 км/ч', 'n', 60], ['КАМЕРА СКОРОСТИ', '200 м', 'Скорость 64 км/ч · +4', 'a', 60],
        ['КАМЕРА СКОРОСТИ', '80 м', 'Скорость 72 км/ч · +12', 'r', 60], ['СРЕДНЯЯ СКОРОСТЬ', 'Ø 134', 'Осталось 4,2 км', 'a', 130], ['КАМЕРА НА СВЕТОФОРЕ', '120 м', 'Лимит неизвестен · скорость 45', 'n', 0]];
    for (const at of [2000, 7500, 13000, 18500, 24000]) {
        await settle(t0 + at - Date.now());
        const n = c.alerts.now();
        got.push(n ? [n.head, n.title, n.sub, n.code, n.sign] : null);
    }
    await settle(t0 + 27500 - Date.now());
    ok(J(got) === J(WANT) && !c.camsDemoPlaying() && c.camsDemoEnded().key === 'end', '9 the five steps of SHOW §3.7 (a camera n / a / r, a section, a red light without a limit), 27 s, then it ends', J(got));
    const why = [];
    w.store.set('camsOn', false); why.push(c.camsDemoBlocked()); w.store.set('camsOn', true);
    w.store.set('camsWhere', 'hud'); why.push(c.camsDemoBlocked()); w.store.set('camsWhere', 'both');
    real.live.speed = 3; why.push(c.camsDemoBlocked()); real.live.speed = 0;
    real.live.stage = 'D'; why.push(c.camsDemoBlocked()); real.live.stage = 'P';
    c.alerts.assist({ warnBrakeCoordinator: { modeWBK: 2, symbolWBK: 11 } }); why.push(c.camsDemoBlocked()); c.alerts.assist({}); await settle(3100);
    ok(J(why) === J(['camsOff', 'notCluster', 'moving', 'notP', 'real']), '9 why not: camsOff, notCluster, moving, notP, real', J(why));
    // stops: 3 km/h, out of P, a real BMW message (with BMW's warnings off too: BMW first), another show
    const stops = [];
    const run = async (fn) => { c.playCamsDemo(0); await settle(1500); fn(); await settle(300); stops.push(c.camsDemoPlaying() ? 'playing' : c.camsDemoEnded().key); real.live.speed = 0; real.live.stage = 'P'; await settle(3200); };
    await run(() => { real.live.speed = 3; });
    await run(() => { real.live.stage = 'D'; });
    await run(() => { c.alerts.assist({ warnBrakeCoordinator: { modeWBK: 2, symbolWBK: 11 } }); });
    c.alerts.assist({}); await settle(3200);
    w.store.set('c_bmwAlerts', false); await settle(400);
    await run(() => { c.alerts.cc({ numberCheckControlMessage1: 33 }); });
    c.alerts.cc({ numberCheckControlMessage1: 0 }); w.store.set('c_bmwAlerts', true); await settle(400);
    await run(() => { c.playAlertsDemo(0); });
    c.stopAlertsDemo();
    c.playAlertsDemo(0); await settle(500); c.playCamsDemo(0); await settle(300);
    const one = [c.camsDemoPlaying(), c.alertsDemoPlaying()];
    c.stopCamsDemo();
    ok(J(stops) === J(['moving', 'notP', 'real', 'real', 'drive']) && J(one) === J([true, false]), '9 it stops at 3 km/h, out of P, for a real BMW message (also with BMW\'s warnings off), for BMW\'s show; one show at a time',
        J([stops, one]));
    const ln = w.logLines.filter((l) => /cams demo/.test(l)).map((l) => l.replace(/^. \S+ /, ''));
    ok(ln.length >= 2 && ln.every((l) => /^cams demo: (playing|stopped \(.+\))$/.test(l)), '9 its log: «cams demo: playing» / «cams demo: stopped (why)» only', J(ln.slice(0, 4)));
    LOGS.push.apply(LOGS, w.logLines);
}

/* ---------------- 10. the log ---------------- */
const LOGS = [];
const ALLOWED = [/^cams: (on|off)$/, /^cams: show (cluster and HUD|cluster|HUD)$/, /^cams: HUD: (Maps on cluster|own layout [A-Za-z0-9 ]+|none \([a-zA-Z]+\))$/, /^cams: hud_extras: [A-Za-z_]+$/,
    /^cams demo: (playing|stopped \([^)]+\))$/, /^cams trip: \d+ warnings \(fixed \d+, red-light \d+, section \d+, zone \d+, mobile \d+; amber \d+, red \d+\), \d+ passed, \d+ lost, \d+ parallel(, \d+ route-drop)?(, ticket \d+)?(, fault)?$/,
    /^cams: base built-in: /, /^cams: pack /, /^cams: index /, /^cams: swap waited /, /^cams: tmp: /, /^cams pos: /, /^cams: [a-z][a-z ]*: [A-Za-z_]+$/];
function logCheck() {
    const lines = LOGS.map((l) => { const i = l.indexOf('cams'); return i >= 0 ? l.slice(i) : null; }).filter((l) => l && /^cams[ :]/.test(l));
    const bad = lines.filter((l) => !ALLOWED.some((re) => re.test(l)));
    const leak = lines.filter((l) => /\d\s*(m|km|м|км)\b/.test(l) || /\bkey\b|\blat\b|\blon\b|12\.3456|9\.8765/.test(l));
    ok(lines.length > 5 && !bad.length && !leak.length, '10 the log: ' + lines.length + ' «cams» lines, each one of §K.8 / §V.8; no distance, no key, no position (SM23)', J(bad.concat(leak).slice(0, 4)));
}

/* ---------------- 11 and 15: the countries ---------------- */
function countryView(mod) {
    const v = { data: { src: 'server', note: null, attr: '' }, countries: CC.ROWS.map((r) => ({ cc: r[0], mode: r[1], dflt: r[1], mobile: r[2], legal: r[3], rows: r[1] === 'off' ? 0 : 400 })) };
    if (mod) mod(v);
    return v;
}
const setMode = (v, cc, m, mob) => { const x = v.countries.find((y) => y.cc === cc); x.mode = m; if (mob !== undefined) x.mobile = mob; if (m !== 'off' && !x.rows) x.rows = 150; };
function blocksText(v, lang) { i18n.forceLanguage(lang || 'ru'); const b = pageCams.countryBlocks(v, lang === 'en'); i18n.forceLanguage('ru'); return b; }
const has = (b, side, re) => b[side].some((x) => re.test(x[1]));
function countries() {
    const d = blocksText(countryView());
    const off = d.right.map((x) => x[1]).join(' | ');
    ok(/^Германия: водителю нельзя/.test(d.right[1][1]) && has(d, 'right', /^Швейцария: .*Лихтенштейн — считаем так же\.$/) && has(d, 'right', /^Турция: запрещено законом\.$/) &&
        has(d, 'right', /^Босния и Герцеговина, Северная Македония, Словакия, Кипр: закон неясен — выключено по умолчанию\.$/) &&
        has(d, 'right', /^Казахстан \(европейская часть\), Фарерские острова, Гибралтар, Остров Мэн, Джерси, Гернси: не изучено — выключено\.$/) && has(d, 'right', /^КАК ВКЛЮЧИТЬ$/),
    '11 off by group (de, ch, tr, unclear, unstudied), each with its reason; «КАК ВКЛЮЧИТЬ» (SM24)', off);
    const names = d.left.find((x) => x[0] === 'names')[1];
    ok(/Черногория \(\?\)/.test(names) && !/\*/.test(names) && has(d, 'left', /^Норвегия: о мобильных камерах предупреждать нельзя\.$/), '11 «(?)» for an unclear law; no «*» in the defaults; Norway under «БЕЗ МОБИЛЬНЫХ»', names.slice(0, 120));
    const ba = blocksText(countryView((v) => setMode(v, 'BA', 'warn')));
    const baNames = ba.left.find((x) => x[0] === 'names')[1];
    ok(/Босния и Герцеговина\* \(\?\)/.test(baNames) && has(ba, 'left', /^\* включено на вашем сервере$/) && has(ba, 'right', /^Северная Македония, Словакия, Кипр: закон неясен/) && !ba.left.some((x) => x[0] === 'amber'),
        '11 BA on at the server: «Босния и Герцеговина*» with «* включено на вашем сервере», left out of the unclear line, no amber line', baNames.slice(0, 80));
    const at = blocksText(countryView((v) => setMode(v, 'AT', 'off')));
    const atNames = at.left.find((x) => x[0] === 'names')[1];
    ok(!/Австрия/.test(atNames) && has(at, 'right', /^Австрия: выключено на вашем сервере\.$/), '11 a country off by the live mode (its header said warn): not under «ПРЕДУПРЕЖДАЮ», «выключено на вашем сервере» (SV9)', atNames.slice(0, 60));
    // 15. the words (K-7, D-2, D-8, D-13)
    const fr = blocksText(countryView((v) => { setMode(v, 'FR', 'warn'); setMode(v, 'NO', 'warn', true); }));
    ok(has(fr, 'left', /^Включено на вашем сервере, хотя там запрещено: Франция \(точные места\), Норвегия \(мобильные\)\.$/), '15 France warn, Norway with mobile ones: the amber line names both (not only the banned ones: SV16)',
        J(fr.left.filter((x) => x[0] === 'amber')));
    const de = blocksText(countryView((v) => setMode(v, 'DE', 'warn')));
    ok(has(de, 'left', /^Включено на вашем сервере, хотя там запрещено: Германия\.$/), '15 Germany on: the amber line');
    ok(!d.left.some((x) => x[0] === 'amber') && has(d, 'left', /^Франция, Монако: точное место/), '15 MC and FR zones (their default): no amber line');
    const it = blocksText(countryView((v) => { v.data.note = 'it_bz'; }));
    ok(has(it, 'left', /^Италия: мобильные места не показываю — на вашем сервере включены посты дня Южного Тироля \(«Источники»\)\.$/), '15 it_bz in the pack: Italy\'s line under «БЕЗ МОБИЛЬНЫХ»');
    const few = blocksText(countryView((v) => { v.countries.forEach((x) => { if (x.mode === 'warn') x.rows = 25; }); }));
    ok(/Сербия · 25/.test(few.left.find((x) => x[0] === 'names')[1]) && has(few, 'left', /^· N — камер в базе меньше 100: почти пусто, смотрите на знаки\.$/), '15 25 cameras a country: « · 25» and the legend');
    const en = blocksText(countryView((v) => setMode(v, 'DE', 'warn')), 'en');
    ok(has(en, 'left', /^On at your server, though it is banned there: Germany\.$/) && has(en, 'right', /^Switzerland: banned outright, even on a phone\. Liechtenstein: taken as the same\.$/), '15 English: the same lines in English');
}

/* ---------------- 12. the drive's line, main.js ---------------- */
async function trips() {
    const m = model({ view: { counts: { warned: 0, kinds: { fixed: 0, red: 0, section: 0, zone: 0, mobile: 0 }, passed: 0, lost: 0, parallel: 0, sections: 0 }, pos: { state: 'ok' }, data: { src: 'server' } } });
    m.show.drive('start'); m.show.drive('start');
    m.svc.st = camSt({ cam: { m: 300, lim: 60 }, speed: 70 }); await settle(300); m.show.note();
    m.svc.v = Object.assign({}, m.svc.v, { counts: { warned: 3, kinds: { fixed: 2, red: 1, section: 0, zone: 0, mobile: 0 }, passed: 2, lost: 1, parallel: 0, sections: 0 } });
    m.svc.st = camSt({ cam: null }); await settle(300); m.show.note();
    m.show.drive('end:off'); m.show.drive('end:off');
    const tl = m.log.filter((l) => /^cams trip:/.test(l));
    ok(tl.length === 1 && tl[0] === 'cams trip: 3 warnings (fixed 2, red-light 1, section 0, zone 0, mobile 0; amber 0, red 1), 2 passed, 1 lost, 0 parallel', '12 two engines\' start and end of one drive: one line (SV7)', J(tl));
    m.show.drive('start');
    m.show.drive('end:sleep');
    ok(m.log.filter((l) => /^cams trip:/.test(l)).length === 1, '12 a drive without warnings: no line');
    m.show.drive('start');
    m.svc.v = Object.assign({}, m.svc.v, { counts: { warned: 4, kinds: { fixed: 3, red: 1, section: 0, zone: 0, mobile: 0 }, passed: 3, lost: 1, parallel: 0, sections: 0 } });
    m.show.stop();
    ok(m.log.filter((l) => /^cams trip:/.test(l)).length === 2, '12 the exit with a drive open: its line');
    {
        // 0.36: the route gate's drops, only when there were any in the drive (counts.routeDrop; an older matcher has none)
        const c0 = { warned: 0, kinds: { fixed: 0, red: 0, section: 0, zone: 0, mobile: 0 }, passed: 0, lost: 0, parallel: 0, sections: 0, routeDrop: 2 };
        const r = model({ view: { counts: c0, pos: { state: 'ok' }, data: { src: 'server' } } });
        r.show.drive('start');
        r.svc.v = Object.assign({}, r.svc.v, { counts: Object.assign({}, c0, { warned: 3, kinds: { fixed: 3, red: 0, section: 0, zone: 0, mobile: 0 }, passed: 1, routeDrop: 4 }) });
        r.show.drive('end:off');
        r.show.drive('start');
        r.svc.v = Object.assign({}, r.svc.v, { counts: Object.assign({}, r.svc.v.counts, { warned: 4, passed: 2 }) });
        r.show.drive('end:off');
        const rl = r.log.filter((l) => /^cams trip:/.test(l));
        ok(rl.length === 2 && rl[0] === 'cams trip: 3 warnings (fixed 3, red-light 0, section 0, zone 0, mobile 0; amber 0, red 0), 1 passed, 0 lost, 0 parallel, 2 route-drop' &&
            rl[1] === 'cams trip: 1 warnings (fixed 0, red-light 0, section 0, zone 0, mobile 0; amber 0, red 0), 1 passed, 0 lost, 0 parallel',
            '12 (0.36) the drive\'s route-drops after «parallel» (this drive\'s: 4 - 2), none in the next drive: no word of them', J(rl));
        LOGS.push.apply(LOGS, rl);
    }
    // main.js: onDrive for each engine with the probe or the cameras' display; a probe that fails to start leaves it (K-14)
    const src = fs.readFileSync(path.join(ROOT, 'apps', 'cat_clusters', 'main.js'), 'utf8');
    const on = /engines\.forEach\(\(en\) => \{ if \(\(probe \|\| camsShow\) && en\.hud\) en\.hud\.onDrive = \(ev\) => \{ if \(probe\) probe\.drive\(ev\); if \(camsShow\) camsShow\.drive\(ev\); \}; \}\);/.test(src);
    const fail = src.slice(src.indexOf('probe.start()'), src.indexOf('probe.start()') + 600);
    ok(on && !/onDrive = null/.test(fail) && /probe = null;/.test(fail), '12 main.js: onDrive with the probe or the cameras\' display; the probe\'s failed start drops only the probe (K-14, SV14)');
    // and as main.js wires it: a probe that throws at its start, the drive still reaches the cameras
    const engs = [{ hud: {} }, { hud: {} }];
    let probe = { drive() { throw new Error('x'); }, start() { throw new Error('no start'); } };
    const camsShow = m.show;
    const before = m.log.length;
    engs.forEach((en) => { if ((probe || camsShow) && en.hud) en.hud.onDrive = (ev) => { if (probe) probe.drive(ev); if (camsShow) camsShow.drive(ev); }; });
    try { probe.start(); } catch (e) { probe = null; }
    m.svc.v = Object.assign({}, m.svc.v, { counts: { warned: 4, kinds: { fixed: 3, red: 1, section: 0, zone: 0, mobile: 0 }, passed: 3, lost: 1, parallel: 0, sections: 0 } });
    const m2 = model({ view: m.svc.v });
    engs.forEach((en) => { en.hud.onDrive = (ev) => { if (probe) probe.drive(ev); m2.show.drive(ev); }; });
    engs[0].hud.onDrive('start'); engs[1].hud.onDrive('start');
    m2.svc.v = Object.assign({}, m2.svc.v, { counts: { warned: 5, kinds: { fixed: 4, red: 1, section: 0, zone: 0, mobile: 0 }, passed: 4, lost: 1, parallel: 0, sections: 0 } });
    engs[0].hud.onDrive('end:off'); engs[1].hud.onDrive('end:off');
    ok(m2.log.filter((l) => /^cams trip: 1 warnings/.test(l)).length === 1 && m.log.length === before, '12 the probe failed to start: onDrive still hands the drive to the cameras (one «cams trip:»)', J(m2.log));
}

/* ---------------- 13. the sources folded ---------------- */
function fold() {
    const f = pageCams.foldRaw('© OpenStreetMap; Väylävirasto; Ministère; Straße; Ω', (ch) => /[Ѐ-ӿ]/.test(ch));
    ok(f === '(c) OpenStreetMap; Vaylavirasto; Ministere; Strasse; ?', '13 ©, è, ä, é, ß: (c), e, a, e, ss; a character of no table: ? (SV8)', f);
    const fonts = require(path.join(ROOT, 'kit', 'runtime', 'fonts.js'));
    const all = pageCams.foldRaw('© OpenStreetMap contributors, ODbL; Ministère de l\'Intérieur, data.gouv.fr (Licence Ouverte 2.0); Statens vegvesen, NVDB (NLOD); Väylävirasto (CC BY 4.0); Kraków, Łódź, Øresund, Ærø, Šibenik, Đakovo, Ćuprija, Türkiye, İzmir');
    const miss = [];
    [18, 20].forEach((size) => { const fnt = fonts.get('label', size, all); for (const ch of all) { if (!fnt.glyphs[ch.codePointAt(0)]) miss.push(ch); } });
    ok(!miss.length && !/[^\x20-\x7e]/.test(all), '13 the folded sources: every character in the page\'s label atlas (no empty glyph)', all + ' / ' + miss.join(''));
}

/* ---------------- 14. the card «КАМЕРЫ НЕ РАБОТАЮТ» ---------------- */
async function fault() {
    const view = (o) => Object.assign({ counts: { warned: 0, kinds: { fixed: 0, red: 0, section: 0, zone: 0, mobile: 0 }, passed: 0, lost: 0, parallel: 0, sections: 0 }, pos: { state: 'none', joined: false }, data: { src: 'server' } }, o);
    const drive = async (m, secs, speed) => { for (let i = 0; i < secs * 4; i++) { m.svc.st = camSt({ cam: null, speed }); await settle(250); } };
    const m = model({ view: view() });
    m.show.start();
    m.show.drive('start');
    await drive(m, 59, 30);
    const early = m.show.note();
    await drive(m, 2, 30);
    const n = m.show.note();
    await settle(7000);
    const still = m.show.note();
    await settle(1500);
    const gone = m.show.note();
    await drive(m, 70, 30);
    const again = m.show.note();
    m.show.drive('end:off');
    const tl = m.log.filter((l) => /^cams trip:/.test(l));
    ok(early === null && n && n.head === 'КАМЕРЫ НЕ РАБОТАЮТ' && n.title === 'нет позиции' && n.sub === 'Подробно: «Камеры» в Cat Clusters' && n.code === 'a' && !n.red && n.sign === 0 && n.bar === 0 &&
        !!still && still.head === n.head && still.title === n.title && gone === null && again === null && tl.length === 1 && /, fault$/.test(tl[0]),
    '14 no position, 60 s at 20 km/h in a drive: «КАМЕРЫ НЕ РАБОТАЮТ» / «нет позиции» / «Подробно: «Камеры» в Cat Clusters», amber, 8 s, once a drive (SV15); «fault» in the drive\'s line', J([early, n && n.title, still && still.title, gone, again, tl]));
    m.show.drive('start');
    await drive(m, 61, 30);
    const next = m.show.note();
    m.show.stop();
    ok(next && next.title === 'нет позиции', '14 the next drive: again');
    const nb = model({ view: view({ pos: { state: 'ok' }, data: { src: 'none' } }) }); nb.show.start(); nb.show.drive('start'); await drive(nb, 61, 30);
    const jn = model({ view: view({ pos: { state: 'skipped', joined: true } }) }); jn.show.start(); jn.show.drive('start'); await drive(jn, 61, 30);
    const hd = model({ view: view(), values: { camsWhere: 'hud' } }); hd.show.start(); hd.show.drive('start'); await drive(hd, 61, 30);
    const slow = model({ view: view() }); slow.show.start(); slow.show.drive('start'); await drive(slow, 120, 15);
    const r = [nb.show.note(), jn.show.note(), hd.show.note(), slow.show.note()];
    [nb, jn, hd, slow].forEach((x) => x.show.stop());
    ok(r[0] && r[0].title === 'нет базы' && r[1] === null && r[2] === null && r[3] === null, '14 no base: «нет базы»; the recorder\'s watch joined: none; «Показывать на» HUD: none; 2 min at 15 km/h: none', J(r.map((x) => x && x.title)));
    // it waits for a camera ahead and for BMW
    const wa = model({ view: view() }); wa.show.start(); wa.show.drive('start'); await drive(wa, 61, 30);
    wa.svc.st = camSt({ cam: { m: 300, lim: 60 }, speed: 30 }); await settle(300);
    const cam = wa.show.note();
    wa.svc.st = camSt({ cam: null, speed: 30 }); await settle(300);
    const after = wa.show.note();
    const a = new BmwAlerts({ log: { info() {}, warn() {}, error() {}, debug() {} }, enabled: () => true, store: { load: () => ({}), save() {} }, clean: (s) => s });
    const wb = model({ view: view() }); wb.show.start(); wb.show.drive('start'); await drive(wb, 61, 30);
    a.cam = (peek) => wb.show.note(Date.now(), peek);
    a.cc({ numberCheckControlMessage1: 33 });
    const under = a.now(), ahead = a.camAhead();
    await settle(10000);
    a.cc({ numberCheckControlMessage1: 0 });
    const out = a.now();
    await settle(7500);
    const out2 = a.now();
    [wa, wb].forEach((x) => x.show.stop());
    ok(cam && cam.head === 'КАМЕРА СКОРОСТИ' && after && after.title === 'нет позиции' && under.kind === 'cc' && ahead === false && out && out.title === 'нет позиции' && out2 && out2.title === 'нет позиции',
        '14 a camera ahead: the camera first, the card after it; a BMW message: the card waits under it and then shows its whole 8 s', J([cam && cam.head, after && after.title, under && under.kind, out && out.title, out2 && out2.title]));
    LOGS.push.apply(LOGS, m.log.concat(nb.log, wa.log, wb.log));
}

/* ---------------- 15b. the page's R3 ---------------- */
async function pageR3() {
    const w = await T.makeWorld({ name: 'cams R3', lang: 'ru' });
    await settle(1100);
    const s = await T.open(w, 'cams');
    ok(s.has(/вкл\. 42 \(с камерами 38\) · выкл\. 14/), '15 «Страны» on the view «Камеры»: «вкл. 42 (с камерами 38) · выкл. 14» (D-13)', s.all.filter((x) => /вкл\./.test(x)).join(' | '));
    LOGS.push.apply(LOGS, w.logLines);
}

/* ---------------- 17. the review of 18.12: the fixes (L-1..L-5, O-2, O-4, O-5, O-7) ---------------- */
async function review() {
    // L-1, L-2 (O-4): a camera under the limit: a grey frame in every theme (Retro's line is amber), RUN_HEAD; at night both
    // dimmed as the theme is, and the amber of over the limit too
    const w = await T.makeWorld({ name: 'cams review', lang: 'ru', lever: 'D', values: { c_byMode: false } });
    await settle(1100);
    const c = w.engines[0].hud;
    const tones = {};
    const grey = (x) => Math.max(x[0], x[1], x[2]) - Math.min(x[0], x[1], x[2]) < 40;
    for (const th of ['track', 'retro80s']) {
        w.store.set('c_hudLayout', th); await settle(400);
        for (const night of [false, true]) {
            c._sunNight = () => night; c._rebuild(); await settle(400);
            const amber = c.widgets.get('alert_amber');
            w.cams.svc.st = camSt({ cam: { m: 340, warn: 500, lim: 60, n: 1 }, speed: 55 }); await settle(300); paint(c);
            const n = [rgbU(uOf(amber, 'u_line')), rgbU(uOf(amber, 'u_head'))];
            w.cams.svc.st = camSt({ cam: { m: 330, warn: 500, lim: 60, n: 1 }, speed: 64 }); await settle(300); paint(c);
            const a = [rgbU(uOf(amber, 'u_line')), rgbU(uOf(amber, 'u_head'))];
            tones[th + (night ? ' night' : ' day')] = { nightOn: c.nightOn, n, a };
            w.cams.svc.st = camSt({ cam: null }); await settle(300); paint(c);
        }
    }
    const dim = (v) => v.map((x) => Math.round(x * 0.6));
    const tn = tones['track night'], td = tones['track day'], rd = tones['retro80s day'], rn = tones['retro80s night'];
    ok(tn.nightOn && J(td.n[1]) === J(RUN_HEAD) && J(tn.n[1]) === J(dim(RUN_HEAD)) && grey(tn.n[0]) && tn.n[0][0] < td.n[0][0] && J(tn.a[0]) === J(dim([255, 176, 0])) && J(tn.a[1]) === J(dim([255, 176, 0])) &&
        J(td.a[0]) === J([255, 176, 0]), '17 L-1: Track at night: a camera under the limit\'s head RUN_HEAD x 0.6 (136), its frame dimmed; over the limit the amber x 0.6; by day as before', J([td, tn]));
    ok(grey(rd.n[0]) && J(rd.n[1]) === J(RUN_HEAD) && grey(rn.n[0]) && J(rn.n[1]) === J(dim(RUN_HEAD)) && !grey(rd.a[0]),
        '17 L-2 / O-4: Retro 80s, a camera under the limit: a grey frame and bar (its theme\'s line is amber), the grey head; over it the amber', J([rd, rn]));
    LOGS.push.apply(LOGS, w.logLines || []);
    // L-3: our own HUD at night (its theme's colour amber-ish): under the limit not in an amber-ish colour, over it amber
    const { Canvas } = require(path.join(ROOT, 'kit', 'runtime', 'canvas.js'));
    const amberish = (cv, x0) => { let n = 0; for (let y = 0; y < 76; y++) for (let x = x0; x < 200; x++) { const o = (y * 200 + x) * 4, d = cv.d; if (d[o + 3] > 200 && d[o] > 200 && d[o + 1] >= 100 && d[o + 1] <= 215 && d[o + 2] < 150) n++; } return n; };
    const nightFg = [255, 179, 71];
    const pn = new Canvas(200, 76), pa = new Canvas(200, 76), pd = new Canvas(200, 76);
    const P = { lim: 60, icon: 'camera', l1: '350', u1: 'м', l2: '', over: '' };
    const xn = camDraw.pill(pn, Object.assign({}, P, { code: 'n' }), { color: nightFg, align: 'left' }).x;
    camDraw.pill(pa, Object.assign({}, P, { code: 'a', l2: 'Скорость 64', over: '+4' }), { color: nightFg, align: 'left' });
    camDraw.pill(pd, Object.assign({}, P, { code: 'n' }), { color: [255, 255, 255], align: 'left' });
    ok(amberish(pn, xn) === 0 && amberish(pa, xn + 68) > 50 && amberish(pd, xn) === 0, '17 L-3: our own HUD with its night colour (255, 179, 71): under the limit drawn in no amber-ish pixel, over it amber',
        [amberish(pn, xn), amberish(pa, xn + 68)].join(' '));
    // L-4: a three-digit limit in the smallest sign (44 px): its digits 14 px tall at least, all inside the disc
    const tr = hudText.of('panel');
    const ink = (d, lim) => {
        const W = 90, H = 90, buf = Buffer.alloc(W * H * 4);
        camDraw.signInto(buf, W, H, 2, d, lim, { text: tr });
        const R = d / 2, cx = 2 + R, cy = H / 2, Ri = R - Math.max(4, Math.round(0.09 * d));
        let y0 = H, y1 = -1, out = 0;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const o = (y * W + x) * 4;
            if (buf[o + 3] > 0 && buf[o] < 100 && buf[o + 1] < 100 && buf[o + 2] < 100) { if (y < y0) y0 = y; if (y > y1) y1 = y; if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > Ri) out++; }
        }
        return { h: y1 - y0 + 1, out };
    };
    const k44 = ink(44, 130), k54 = ink(54, 130), k65 = ink(65, 130);
    ok(k44.h >= 14 && k54.h >= 16 && k65.h >= 20 && !k44.out && !k54.out && !k65.out, '17 L-4: «130» in a sign of 44 / 54 / 65 px: 14 / 16 / 20 px tall at least (by its ink, not the advance), all inside the disc',
        J([k44, k54, k65]));
    // O-2: Italy off in the car (it_bz with «Только зона»): its own line, not «выключено на вашем сервере»
    const iz = blocksText(countryView((v) => { v.data.note = 'it_bz_zone'; setMode(v, 'IT', 'off'); }));
    ok(has(iz, 'right', /^Италия: выключено — на вашем сервере у неё «Только зона» и посты дня Южного Тироля \(«Источники»\): посты стали бы зонами\.$/) &&
        !has(iz, 'right', /Италия: выключено на вашем сервере/) && !has(iz, 'left', /^Италия: мобильные места не показываю/), '17 O-2: note it_bz_zone, Italy off: its own line in «ВЫКЛЮЧЕНО»', J(iz.right.map((x) => x[1])));
    // O-5: the update's pointer, as it is for Receiver 0.31.2 (all 56 listed) and older
    const d5 = blocksText(countryView());
    ok(has(d5, 'right', /^Нет Словакии и Кипра в списке — обновите сервер \(его README, «Обновление»\)\.$/), '17 O-5: «КАК ВКЛЮЧИТЬ»: «Нет Словакии и Кипра в списке — обновите сервер (его README, «Обновление»).»',
        J(d5.right.map((x) => x[1]).filter((x) => /Словак/.test(x))));
    // O-7: the chip and the setting say that zones go with it
    const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'cat_clusters', 'app.json'), 'utf8'));
    const fixedSet = (app.settings || []).find((x) => x.key === 'camsFixed');
    const ru = JSON.parse(fs.readFileSync(path.join(ROOT, 'kit', 'runtime', 'locales', 'ru.json'), 'utf8'));
    ok(PT.RU && PT.RU['Fixed and zones'] === 'Обычные и зоны' && fixedSet && fixedSet.label === 'Speed cameras: fixed and zones' && ru['Speed cameras: fixed and zones'] === 'Камеры: обычные и зоны',
        '17 O-7: «Обычные и зоны» on the chip, «Камеры: обычные и зоны» the setting (it switches France\'s and Monaco\'s zones too)', J(fixedSet && fixedSet.label));
}


function rmTree(p) {
    try {
        const st = fs.lstatSync(p);
        if (st.isDirectory()) { fs.readdirSync(p).forEach((f) => rmTree(path.join(p, f))); fs.rmdirSync(p); } else fs.unlinkSync(p);
    } catch (e) { /* gone */ }
}
const PARTS = [['1 model', modelChecks], ['2 precedence', precedence], ['3 cluster', cluster], ['4 map head', mapHead], ['5 own HUD', ownHud], ['6 route', route],
    ['7 file', file], ['8 budgets', budgets], ['9 demo', camsDemo], ['11 countries', countries], ['12 trips', trips], ['13 fold', fold], ['14 fault', fault], ['15 R3', pageR3],
    ['17 review', review], ['18 smart HUD', smartHud], ['10 log', logCheck], ['16 previews', previews]];
(async () => {
    const t0 = mono();
    const only = ARGS.filter((a) => /^\d+$/.test(a)).map(Number);
    for (const [name, fn] of PARTS) {
        if (only.length && only.indexOf(parseInt(name, 10)) < 0) continue;
        try { await fn(); } catch (e) { ok(false, name + ' ran through', (e && e.stack || String(e)).split('\n').slice(0, 4).join(' | ')); }
    }
    console.log('\n' + passed + ' ok, ' + failed + ' failed (' + ((mono() - t0) / 1000).toFixed(1) + ' s virtual)');
    rmTree(TMP);
    process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
