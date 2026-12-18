'use strict';
/**
 * alerts_check.js - checks BMW's warnings in the cluster theme (shared/bmw_alerts.js) and the "Show BMW warnings" demo
 * (shared/alerts_demo.js) the way the car runs them:
 *
 *   node tools/alerts_check.js [--verbose] [--shared DIR]
 *
 * One line per check ("ok", "FAIL", "info"), exit 1 on any failure. The clock is virtual (tools/page_check.js's world:
 * the real engines, shared/hud.js, on a stand-in cluster-render and kit; setTimeout, setInterval, Date.now and the steady
 * clock process.hrtime move only when a check moves them, and Date.now can be set apart from the others as the head
 * unit's time is), so the minute-long show runs in a moment. --shared DIR checks another copy of shared/.
 *
 *   1. The real path's collision and assistant warnings: every warn-brake symbol (0-18) in pre-warning and warning,
 *      by name and by wire number, an unknown symbol, a symbol without a warning mode, the three assistant warnings,
 *      the order when several hold.
 *   2. The real path's Check Control messages (names read and kept, red first, "ещё N", lasting and stuck numbers, the
 *      setting, the first minute, the hold after a warning): unchanged by the demo's split of now().
 *   3. The script: 10 steps in order, each 4-6 s, at least 1 s between (but the car ahead's early -> urgent), 50-60 s in
 *      all, no cyclist; each step's notification is what the real path gives on the same signal (fed through assist()
 *      / cc() and the cluster's names); Check Control without a number of BMW's.
 *   4. Time: in a step its notification, between steps none, after the end none and not playing; left() falls; a jump
 *      ("at", clamped) lands in its step; the head unit's clock set back or forward changes neither its steps nor its end.
 *   5. Safety: parked only by the car's own data: no start at 3 km/h, on a speed marked invalid right after driving,
 *      without a lever from the car and no valid speed, or with it in D, N or R (no lever at all and the car's own speed
 *      under 3 km/h starts, and 3 km/h stops it); at 3 km/h or out of P it stops within a
 *      tick and doesn't come back; its tick never outlives it (a stop, its end, a double start, a real warning); a new
 *      instance doesn't play (nothing kept); the cluster unable to show it stops it with the reason; nothing of the real
 *      path changes: no name read, nothing saved, names / lasting numbers / the last warning as before, no "BMW
 *      warning" line in the log, no signal watched or called, no sound.
 *   6. A real warning wins: now() puts the car's own first while the show still plays; a collision warning or a fresh
 *      Check Control message during the show shows in the same now() and stops the show for good; a real one at the
 *      start refuses it ('real').
 *   7. The setting off: refused ('alertsOff'); switched off mid-show: nothing shows and the show stops.
 *   8. The engines (Track): the reasons (nocluster on the HUD engine, moving, notP, also with no speed and no lever at
 *      all, alertsOff, real), the alert box and texts of each step drawn, the DEMO tag lit while it plays and dark
 *      after; a real warning or the car moving changes the box, its words and the tag at the same tick of the engine;
 *      stopped, refused and allowed again by each thing that keeps the cluster from showing it: the theme off ('off'),
 *      Maps on cluster, BMW, the screen given away, another app's claim ('held'), the target not shown, the car
 *      switching off ('notready'), the DEMO tag's layer refused or its connection down ('notag'), a theme without the
 *      block ('noWidgets'); one demo at a time on an engine (each stops the other); the status line says it.
 *   9. Every cluster theme (not the calibration pictures), with the map down and, where it has a window, up: the alert
 *      box (amber and red) and the three texts, every character of every text the real path and the demo can show in
 *      their fonts, the longest title / head / line in their boxes (in the font or a "fit" one) and their ink inside
 *      the text's height, "ellipsis" on the title and the line under it (a car's name of any length), the texts inside
 *      their box and the head in its strip, inside what the driver sees (visible.js), clear of the speed and gear
 *      readouts and of the rev scales (bars, the Rally arc, the M blades; a composite dashboard's own is left to the
 *      screenshots: info), the DEMO tag clear of it, and the theme still within 8 layers a connection with the tag.
 *  10. Words: the cluster's texts are Russian (Latin only CHECK CONTROL, BMW, iDrive); the page's step names never say
 *      "Check Control"; no library call newer than Node 8 in the two modules (the car's 8.16.2).
 *  11. (0.30.0) "Map at night" at 80 % in every cluster theme, the map down and up: map_dim only where there is a window,
 *      on the window's connection, under its frame (z), over its whole hole, made as a layer; at most 8 layers a
 *      connection with the DEMO tag.
 *  12. (0.30.0) The tyre card (tyres.js, the box's own level in bmw_alerts.js): once a drive (driveSeq), only after 60 s
 *      and before 10 min of driving, 8 s, red or amber by the shortfall, its words (the box's fonts and sizes are checked
 *      in 9 with the rest); not for a cold tyre, nor without a target; behind a BMW warning and both demos (it waits for
 *      them); in psi with the units on us. The words are in 9's lists.
 *  13. (0.31.0) The run card (shared/runs.js, the box's own level before the tyres'): a real timer fed one launch: the
 *      0-100's card at its finish, the 80-120's replacing it, 6 s, gone; a quicker one: «Рекорд в SPORT · было ...» with
 *      the box's u_line and u_head in the new best's literal green; behind a BMW warning and both demos, before the
 *      tyres' (the literal amber back with them); none with «Предупреждения BMW» off; in every cluster theme every amber
 *      box green for a new best, for another run the theme's line and a light header far from that green and from the
 *      amber (the head role is amber in Track, green in Retro 80s), the literal amber after; no layer more. Its
 *      words (every kind, mode and ending) are in 9's lists.
 *  I3 (0.30.0 integration): the tyre card on two real drives (vehicle_state.js DriveSpan on the car's rpm and speed, an
 *      8 h sleep between them): once on each, after its first minute of driving, never twice in one.
 *  14. (0.33.0) The speed camera, the box's last level (shared/cams_show.js on a stand-in camera service, the world's):
 *      BMW, the demos, the run card and the tyres' card before it; with «Предупреждения BMW внутри темы» off it still
 *      shows (no BMW message up); the tyres' card waits only for a camera ahead: under a section from 50 s of the drive on
 *      it shows at about 60 s and takes the box for its 8 s; a camera ahead from 50 to 75 s: it starts after 75 s (K-8);
 *      «Показать на приборке» (the cameras' show) and BMW's: one at a time, each stops the other.
 *  I4 (0.31.0 integration): the run card and the tyre card in one drive, on a real timer (shared/runs.js): the tyres'
 *      due while the run card shows waits for it (hud.js _tyreTick holds it), then shows whole (8 s) in the literal
 *      amber again; a real BMW warning over a run card with the tyres due: neither shows under it, the box's own colours,
 *      and after it the tyres' card whole.
 *
 * Node 8 or later, no dependencies. Nothing of the repo is written.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ARGS = process.argv.slice(2);
const VERBOSE = ARGS.indexOf('--verbose') >= 0;
const SHARED_ARG = ARGS.indexOf('--shared');
const SHARED = SHARED_ARG >= 0 ? path.resolve(ARGS[SHARED_ARG + 1]) : path.join(ROOT, 'shared');

// page_check's world (it installs the virtual clock and the car's module layout as it loads); its own run stays off
const T = require('./page_check.js')._;
const clock = T.clock;
const BmwAlerts = require(path.join(SHARED, 'bmw_alerts.js'));
const Runs = require(path.join(SHARED, 'runs.js'));
const { color } = require(path.join(SHARED, 'hud_themes.js'));
const AlertsDemo = require(path.join(SHARED, 'alerts_demo.js'));
const visible = require(path.join(SHARED, 'visible.js'));
const APP_JSON = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'cat_clusters', 'app.json'), 'utf8'));

/* ---------------- output ---------------- */
let passed = 0, failed = 0;
function ok(cond, what, why) {
    if (cond) { passed++; console.log('ok   ' + what + (VERBOSE && why ? ': ' + why : '')); } else { failed++; console.log('FAIL ' + what + (why ? ': ' + why : '')); }
    return !!cond;
}
function info(what, why) { console.log('info ' + what + (why ? ': ' + why : '')); }
const J = (x) => JSON.stringify(x);
const same = (a, b) => J(a) === J(b);

/* ---------------- stand-ins ---------------- */
/** A BmwAlerts as hud.js makes one, with everything it does recorded. */
function alertsWith(o) {
    o = o || {};
    const rec = { logs: [], saves: 0, reads: 0, stops: 0, onName: null };
    const log = { info: (m) => rec.logs.push('I ' + m), warn: (m) => rec.logs.push('W ' + m), error: (m) => rec.logs.push('E ' + m), debug: () => {} };
    const a = new BmwAlerts({
        log, enabled: () => (o.enabled ? o.enabled() : true),
        readNames: (cb) => { rec.reads++; rec.onName = cb; return () => { rec.stops++; rec.onName = null; }; },
        store: { load: () => o.kept || {}, save: () => { rec.saves++; } },
        clean: (s) => String(s).replace(/[^\x20-\x7eЀ-ӿ«»·—–]/g, ''),
    });
    a.rec = rec; a.testLog = log;
    return a;
}
/** A car whose own speed and lever a check sets (kit car.js moving(): a number answers, null after driving is moving;
 *  live.stage: the lever, 'P' parked). */
function carAt(kmh) {
    const c = { speed: kmh, invalidMoving: false, live: { stage: 'P' } };
    c.moving = (k) => (typeof c.speed === 'number' ? c.speed >= k : c.speed === null && c.invalidMoving);
    Object.defineProperty(c.live, 'speed', { get: () => c.speed, enumerable: true });   // car.js live.speed
    return c;
}
const ccMsg = (a, b, c) => ({ numberCheckControlMessage1: a || 0, numberCheckControlMessage2: b || 0, numberCheckControlMessage3: c || 0 });
const wbk = (mode, sym) => ({ warnBrakeCoordinator: { modeWBK: mode, symbolWBK: sym } });
const settle = (ms) => clock.tick(ms || 0);

/* ---------------- 1. collision and assistant warnings ---------------- */
function table() {
    const SYMS = ['LDM_WBK_OFF', 'PERSON_MIDDLE_NEAR', 'PERSON_MIDDLE_FAR', 'PERSON_LEFT', 'PERSON_RIGHT', 'PERSON_MIDDLE_RIGHT',
        'PERSON_MIDDLE_LEFT', 'PERSON_LEFT_RIGHT', 'PERSON_LEFT_RIGHT_MIDDLE', 'ANIMAL_LEFT', 'ANIMAL_RIGHT', 'COLLISION_WARNING_VEHICLE',
        'OBJECT_WARNING', 'CROSSTRAFFIC_LEFT', 'CROSSTRAFFIC_RIGHT', 'GIVE_WAY_SIGN', 'STOP_SIGN', 'TRAFFIC_LIGHT', 'NO_ENTRY_VEHICULAR_TRAFFIC_SIGN'];
    const TITLE = ['Опасность впереди', 'Пешеход впереди', 'Пешеход впереди', 'Пешеход слева', 'Пешеход справа', 'Пешеход впереди справа',
        'Пешеход впереди слева', 'Пешеходы слева и справа', 'Пешеходы впереди', 'Животное слева', 'Животное справа', 'Машина впереди',
        'Препятствие впереди', 'Поперечное движение слева', 'Поперечное движение справа', 'Уступите дорогу', 'Знак «Стоп»', 'Светофор', 'Въезд запрещён'];
    const bad = [];
    for (let s = 0; s < SYMS.length; s++) {
        [[2, 'LDM_WBK_MODE_WARNING', 'ОПАСНОСТЬ СТОЛКНОВЕНИЯ', 'Тормозите'], [1, 'LDM_WBK_MODE_PREWARNING', 'ВНИМАНИЕ', '']].forEach((m) => {
            [[m[0], s], [m[1], SYMS[s]]].forEach((v) => {
                const w = BmwAlerts.assistWarning(wbk(v[0], v[1]));
                if (!w || w.kind !== 'collision' || w.head !== m[2] || w.title !== TITLE[s] || w.sub !== m[3]) bad.push(J(v) + ' -> ' + J(w));
            });
        });
    }
    ok(!bad.length, '1: every warn-brake symbol 0-18 in pre-warning and warning, by name and number', bad.slice(0, 4).join('; '));
    const unk = [BmwAlerts.assistWarning(wbk(2, 255)), BmwAlerts.assistWarning(wbk(2, 'SOMETHING_NEW')), BmwAlerts.assistWarning(wbk(1, 99))];
    ok(unk.every((w) => w && w.title === 'Опасность впереди'), '1: an unknown or invalid symbol says «Опасность впереди»', J(unk));
    ok(BmwAlerts.assistWarning(wbk(0, 'STOP_SIGN')) === null && BmwAlerts.assistWarning(wbk('LDM_WBK_MODE_OFF', 11)) === null && BmwAlerts.assistWarning({}) === null && BmwAlerts.assistWarning(null) === null,
        '1: a symbol without a warning mode (a sign the camera read) is no warning');
    const A = [[{ trafficJamAssist: { steeringWheel: 'LDM_STW_RED' } }, 'Возьмите руль'], [{ trafficJamAssist: { steeringWheel: 8 } }, 'Возьмите руль'],
        [{ trafficJamAssist: { staESA: 'LDM_ESA_WARNING_ON' } }, 'Помощь при уклонении'], [{ trafficJamAssist: { staESA: 1 } }, 'Помощь при уклонении'],
        [{ ldmSymColor: 'LDM_CRITICAL' }, 'Возьмите управление'], [{ ldmSymColor: 4 }, 'Возьмите управление']];
    const badA = A.filter((x) => { const w = BmwAlerts.assistWarning(x[0]); return !w || w.kind !== 'assist' || w.head !== 'АССИСТЕНТ ВОЖДЕНИЯ' || w.title !== x[1] || w.sub !== ''; });
    ok(!badA.length, '1: the three assistant warnings, by name and number', J(badA));
    ok(BmwAlerts.assistWarning({ trafficJamAssist: { steeringWheel: 4 } }) === null && BmwAlerts.assistWarning({ ldmSymColor: 'LDM_ACTIVE' }) === null, '1: a yellow wheel, an active symbol: nothing');
    const all = { warnBrakeCoordinator: { modeWBK: 2, symbolWBK: 11 }, trafficJamAssist: { steeringWheel: 8, staESA: 1 }, ldmSymColor: 4 };
    const order = [BmwAlerts.assistWarning(all).head, BmwAlerts.assistWarning(Object.assign({}, all, { warnBrakeCoordinator: { modeWBK: 1, symbolWBK: 11 } })).head,
        BmwAlerts.assistWarning(Object.assign({}, all, { warnBrakeCoordinator: {} })).title, BmwAlerts.assistWarning({ trafficJamAssist: { staESA: 1 }, ldmSymColor: 4 }).title];
    ok(same(order, ['ОПАСНОСТЬ СТОЛКНОВЕНИЯ', 'ВНИМАНИЕ', 'Возьмите руль', 'Помощь при уклонении']), '1: the order when several hold: warning, pre-warning, wheel, evasive aid, critical', J(order));
}

/* ---------------- 2. Check Control, the real path ---------------- */
async function checkControl() {
    let enabled = true;
    const a = alertsWith({ enabled: () => enabled, kept: { 99: { name: 'Известное', red: false } } });
    a.t0 = Date.now() - 61000;   // past the wake-up minute
    const cc = (x, y, z) => a.cc(ccMsg(x, y, z));
    const now = () => a.now();
    cc(); ok(now() === null, '2: nothing listed: no notification');
    cc(40); let n = now();
    ok(n && n.kind === 'cc' && !n.red && n.title === 'Сообщение BMW №40' && n.head === 'CHECK CONTROL' && n.sub === 'Подробности в iDrive: Мой автомобиль', '2: an unknown 40: amber «Сообщение BMW №40», where to read it', J(n));
    ok(typeof a.rec.onName === 'function', '2: a new number: the cluster\'s names are read');
    a.rec.onName([{ cCIdentifer: 40, cCShortName: 'Нажмите тормоз ✋', cCColor: 'YELLOW' }, { cCIdentifer: 41, cCShortName: 'Давление в шинах', cCColor: 'RED' }]);
    n = now(); ok(n.title === 'Нажмите тормоз' && n.sub === '№40' && a.rec.saves === 1 && a.names[41].red, '2: the name comes, cleaned, kept, "№40" under it', J(n));
    await settle(8100); ok(a.rec.stops === 1, '2: the names are listened to for 8 s only');
    cc(40, 41); n = now(); ok(n.title === 'Давление в шинах' && n.red && n.sub === '№41 · ещё 1', '2: the newest first, red as the cluster says, "· ещё 1"', J(n));
    ok(a.rec.onName === null, '2: both known: no names read');
    cc(40); ok(now().title === 'Нажмите тормоз', '2: 41 gone: back to 40');
    cc(); ok(now() === null, '2: all gone: no notification');
    cc(99); ok(now().title === 'Известное', '2: a name kept in the data folder');
    cc(); cc(275); ok(now() && !!a.lastingTimers[275], '2: 275 (stays listed) shows with its timer');
    await settle(12100); ok(now() === null, '2: 275 hidden after 12 s though still listed');
    cc(275, 77); ok(/77/.test(now().title), '2: 77 shows');
    await settle(30100); ok(now() === null && a.lasting.indexOf(77) >= 0, '2: 77 still listed after 30 s: hidden, lasting from now on');
    cc(275);
    enabled = false; cc(275, 5); ok(now() === null && a.realNow() === null, '2: the setting off: nothing shown'); enabled = true; ok(now() && /5/.test(now().title), '2: the setting on: it shows');
    cc();
    a.assist(wbk(2, 11)); n = now(); ok(n.red && n.head === 'ОПАСНОСТЬ СТОЛКНОВЕНИЯ' && n.title === 'Машина впереди' && n.sub === 'Тормозите', '2: a collision warning, red', J(n));
    cc(40); ok(now().kind === 'collision', '2: a collision warning before a Check Control message');
    a.assist(wbk(0, 0)); ok(now().kind === 'collision' && !!a.holdTimer, '2: over: held');
    await settle(3100); ok(now().kind === 'cc', '2: after 3 s the Check Control message again');
    cc();
    a.assist(wbk('LDM_WBK_MODE_PREWARNING', 'PERSON_LEFT')); n = now(); ok(n.head === 'ВНИМАНИЕ' && n.title === 'Пешеход слева', '2: a pre-warning, by names');
    a.assist(wbk('LDM_WBK_MODE_WARNING', 'PERSON_LEFT')); ok(now().head === 'ОПАСНОСТЬ СТОЛКНОВЕНИЯ', '2: it grows into a warning');
    a.assist(wbk(2, 'PERSON_LEFT')); await settle(20500); a.assist(wbk(2, 'PERSON_LEFT'));
    ok(now() === null, '2: the same warning on for 20 s: stuck, hidden until it changes');
    a.assist({}); await settle(3100);
    a.assist({ trafficJamAssist: { steeringWheel: 'LDM_STW_RED' } }); ok(now().title === 'Возьмите руль', '2: the red wheel');
    a.assist({ trafficJamAssist: { steeringWheel: 4 } }); await settle(3100); ok(now() === null, '2: a yellow wheel: nothing after the hold');
    ok(/^BMW warnings: quiet · CC none, \d+ names · assist last /.test(a.diag()) && !/demo/.test(a.diag()), '2: the page\'s line', a.diag());
    cc(41, 40); ok(now().title === 'Давление в шинах' && now().red, '2: a red 41 before a newer amber 40');
    cc();
    const b = alertsWith({ kept: { names: {}, lasting: [88] } });
    b.cc(ccMsg(12)); ok(b.rec.reads === 0 && !!b.graceTimer, '2: the first minute: names put off');
    ok(b.lasting.indexOf(88) >= 0, '2: lasting numbers kept in the data folder');
    await settle(60100); ok(b.rec.reads === 1, '2: after the minute: read once, the number still listed');
    await settle(8100); b.cc(ccMsg(0)); b.cc(ccMsg(12)); ok(b.rec.reads === 1, '2: no name came: not asked again');
    const c = alertsWith({ enabled: () => false }); c.t0 = Date.now() - 61000; c.cc(ccMsg(7)); ok(c.rec.reads === 0, '2: the setting off: the cluster is not asked for names');
    ok(same(BmwAlerts.ccNote(40, null, 0), { kind: 'cc', red: false, head: 'CHECK CONTROL', title: 'Сообщение BMW №40', sub: 'Подробности в iDrive: Мой автомобиль' })
        && same(BmwAlerts.ccNote(null, { name: 'Давление в шинах', red: false }, 2).sub, 'Подробности в iDrive: Мой автомобиль · ещё 2')
        && BmwAlerts.ccNote(null, null, 0).title === 'Сообщение BMW', '2: ccNote: a number without a name, a name without a number (no made-up number)');
    a.stop(); b.stop(); c.stop();
}

/* ---------------- 3. the script ---------------- */
function script() {
    const S = AlertsDemo.STEPS;
    ok(S.length === 10, '3: 10 steps', S.length);
    const ids = S.map((s) => s.id);
    ok(same(ids, ['carEarly', 'car', 'person', 'animal', 'cross', 'wheel', 'evade', 'takeover', 'ccAmber', 'ccRed']), '3: in order: the car ahead early and urgent, a pedestrian, an animal, cross traffic, take the wheel, the evasive aid, take over, amber and red Check Control', ids.join(' '));
    const lens = S.map((s) => s.to - s.from), gaps = S.slice(1).map((s, i) => s.from - S[i].to);
    ok(lens.every((l) => l >= 4000 && l <= 6000), '3: each 4-6 s', lens.join(' '));
    ok(gaps[0] === 0 && gaps.slice(1).every((g) => g >= 1000 || g === 0) && gaps.filter((g) => g === 0).length <= 2, '3: 1 s or more between (the car ahead grows from early to urgent at once; the red message follows the amber one)', gaps.join(' '));
    ok(S[0].from === 0 && S[S.length - 1].to <= AlertsDemo.SHOW_MS && AlertsDemo.SHOW_MS >= 50000 && AlertsDemo.SHOW_MS <= 60000, '3: 50-60 s in all, the last step inside it', AlertsDemo.SHOW_MS);
    ok(!S.some((s) => /велосип|cycl|bike/i.test(J(s))), '3: no cyclist (BMW sends no symbol for one)');
    // each step's notification is the real path's on the same signal
    const bad = [];
    S.forEach((s) => {
        const a = alertsWith();
        a.t0 = Date.now() - 61000;
        let real;
        if (s.signal.cc) {
            const nums = s.signal.more ? [61, 60] : [60];      // the demo's message newest (its "more": the amber one listed before it)
            a.cc(ccMsg(nums[nums.length - 1])); if (nums.length > 1) a.cc(ccMsg(nums[1], nums[0]));
            if (s.signal.more) a.rec.onName && a.rec.onName([{ cCIdentifer: 61, cCShortName: s.signal.cc.name, cCColor: s.signal.cc.red ? 'RED' : 'YELLOW' }, { cCIdentifer: 60, cCShortName: 'Давление в шинах', cCColor: 'YELLOW' }]);
            else a.rec.onName && a.rec.onName([{ cCIdentifer: 60, cCShortName: s.signal.cc.name, cCColor: s.signal.cc.red ? 'RED' : 'YELLOW' }]);
            real = a.now();
            const tail = (x) => String(x.sub).replace(/^№\d+/, '').replace(/^Подробности в iDrive: Мой автомобиль/, '');
            if (!real || real.kind !== s.note.kind || real.red !== s.note.red || real.head !== s.note.head || real.title !== s.note.title || tail(real) !== tail(s.note)
                || !/^Подробности в iDrive: Мой автомобиль/.test(s.note.sub)) bad.push(s.id + ': ' + J(s.note) + ' vs ' + J(real));
        } else {
            a.assist(s.signal);
            real = a.now();
            if (!same(real, s.note)) bad.push(s.id + ': ' + J(s.note) + ' vs ' + J(real));
        }
        a.stop();
    });
    ok(!bad.length, '3: every step shows what the real path shows on the same signal (Check Control: no number of BMW\'s, where to read it instead)', bad.join('; '));
    ok(S[8].note.kind === 'cc' && !S[8].note.red && S[9].note.red && /· ещё 1$/.test(S[9].note.sub), '3: Check Control amber, then red with «ещё 1»', J([S[8].note, S[9].note]));
    ok(S.slice(0, 8).every((s) => s.note.red), '3: the collision and assistant steps are red');
}

/* ---------------- 4. time, 5. safety, 6. a real one wins, 7. the setting: one AlertsDemo on stand-ins ---------------- */
/** The intervals made and not cleared while fn runs (an AlertsDemo's tick must never outlive its show). */
async function intervalsLeft(fn) {
    const si = global.setInterval, ci = global.clearInterval, live = new Set();
    const idOf = (h) => (h && typeof h === 'object' ? h.id : Number(h));
    global.setInterval = function () { const h = si.apply(null, arguments); live.add(idOf(h)); return h; };
    global.clearInterval = function (h) { live.delete(idOf(h)); return ci.apply(null, arguments); };
    try { await fn(); } finally { global.setInterval = si; global.clearInterval = ci; }
    return live.size;
}
async function course() {
    let enabled = true;
    const a = alertsWith({ enabled: () => enabled });
    const car = carAt(0), changes = [];
    const d = new AlertsDemo(a, car, a.testLog, { why: () => null, change: () => changes.push(Date.now()) });
    ok(a.demo === d && a.now() === null && !d.playing(), '4: made: nothing shows, not playing');
    ok(d.start() === true && d.playing(), '4: starts parked (the lever in P, standing still)');
    const t0 = Date.now(), S = AlertsDemo.STEPS, wrong = [];
    let lastLeft = d.left() + 1, falling = true;
    for (let ms = 0; ms < AlertsDemo.SHOW_MS + 600; ms += 250) {
        await settle(t0 + ms - Date.now());
        const n = a.now(), st = S.find((s) => ms >= s.from && ms < s.to);
        if (d.playing()) { if (d.left() >= lastLeft) falling = false; lastLeft = d.left(); }
        if (ms < AlertsDemo.SHOW_MS) {
            if (st && !same(n, st.note)) wrong.push(ms + ' ms: ' + J(n));
            if (!st && n !== null) wrong.push(ms + ' ms (a pause): ' + J(n));
            const step = d.step();
            if (!step || (st && step.id !== st.id)) wrong.push(ms + ' ms: step ' + J(step));
        }
    }
    ok(!wrong.length, '4: in each step its notification, in the pauses none, step() names it', wrong.slice(0, 4).join('; '));
    ok(falling, '4: left() falls');
    ok(!d.playing() && a.now() === null && d.ended() && d.ended().key === 'end', '4: after its end: not playing, nothing shows', J(d.ended()));
    ok(changes.length >= 11, '4: change() at the start, each step and the end', changes.length);
    // a jump
    const at = AlertsDemo.stepAt('cross');
    d.start(at); await settle(150);
    ok(d.step().id === 'cross' && a.now().title === 'Поперечное движение слева', '4: a jump ("at") lands in its step', J(d.step()));
    ok(AlertsDemo.stepAt(2) === AlertsDemo.stepAt('person') && AlertsDemo.stepAt(99) === null && AlertsDemo.stepAt('cyclist') === null, '4: stepAt: an index or an id, null for none');
    ok(AlertsDemo.clampAt(99000) === AlertsDemo.SHOW_MS - 1000 && AlertsDemo.clampAt(-5) === 0 && AlertsDemo.clampAt('x') === 0, '4: clampAt: a start point 0 .. SHOW_MS - 1 s (the bench answers it)');
    d.stop('test');
    // the head unit's clock set while it plays (GPS, the network): the show keeps its own steady time
    d.start(); await settle(9000);
    clock.setWall(-3600000);
    await settle(100);
    const back = { playing: d.playing(), left: d.left(), step: d.step() && d.step().id };
    await settle(AlertsDemo.SHOW_MS - 9000);
    const backEnd = { playing: d.playing(), key: d.ended() && d.ended().key };
    clock.setWall(0);
    d.start(); await settle(2000); clock.setWall(30000); await settle(100);
    const fwd = { step: d.step() && d.step().id, left: d.left() };
    clock.setWall(0); d.stop('test');
    ok(back.playing && back.left > 49500 && back.left < 50500 && back.step === 'car' && !backEnd.playing && backEnd.key === 'end' && fwd.step === 'carEarly' && fwd.left > 56000,
        '4: the head unit\'s clock set back an hour or forward 30 s: the show keeps its own time (left, steps, its end)', J({ back, backEnd, fwd }));
    // 5. parked: the car's own lever and speed
    car.speed = 3; ok(d.start() === false && !d.playing() && d.parkedWhy() === 'moving', '5: no start at 3 km/h (the car\'s own speed)');
    car.speed = null; car.invalidMoving = true; ok(d.start() === false && d.parkedWhy() === 'moving', '5: no start on a speed marked invalid right after driving');
    car.speed = undefined; car.invalidMoving = false; car.live.stage = undefined;
    ok(d.start() === false && d.parkedWhy() === 'notP', '5: no start while the car hasn\'t said where its lever is (no gearbox signal, no speed at all)');
    const lever = ['D', 'N', 'R'].filter((g) => { car.live.stage = g; car.speed = 0; return d.start() !== false || d.parkedWhy() !== 'notP'; });
    ok(!lever.length, '5: no start with the lever in D, N or R at 0 km/h', lever.join(' '));
    // a car that never says where its lever is: its own valid speed under 3 km/h alone (no speed or one marked invalid: no)
    car.live.stage = undefined; car.speed = 0;
    ok(d.start() === true && d.playing(), '5: no lever from the car at all, its own speed 0 km/h: starts');
    car.speed = 2.9; await settle(300); ok(d.playing(), '5: no lever from the car, 2.9 km/h: plays on');
    car.speed = 3; await settle(150);
    ok(!d.playing() && a.now() === null && d.ended().key === 'moving', '5: no lever from the car, 3 km/h: stops within a tick', J(d.ended()));
    car.speed = null; car.invalidMoving = false;
    ok(d.start() === false && d.parkedWhy() === 'notP', '5: no lever from the car and its speed marked invalid: no start');
    car.speed = 0; car.live.gear = 1;
    ok(d.start() === false && d.parkedWhy() === 'notP', '5: no lever from the car but a gear in (1st) at 0 km/h: no start');
    car.live.gear = 0; ok(d.parkedWhy() === null, '5: no lever from the car, no gear in, 0 km/h: parked');
    delete car.live.gear;
    car.live.stage = 'P'; car.speed = 2.9; ok(d.start() === true, '5: starts at 2.9 km/h in P');
    await settle(2000); car.speed = 3;
    await settle(100);
    ok(!d.playing() && a.now() === null && d.ended().key === 'moving', '5: at 3 km/h it stops within a tick (100 ms), no slack up to 5', J(d.ended()));
    car.speed = 0; await settle(3000); ok(!d.playing() && a.now() === null, '5: and doesn\'t come back when the car stops');
    d.start(); await settle(1500); car.live.stage = 'D'; await settle(100);
    ok(!d.playing() && a.now() === null && d.ended().key === 'notP', '5: the lever out of P stops it within a tick, at 0 km/h too', J(d.ended()));
    car.live.stage = 'P';
    const d2 = new AlertsDemo(alertsWith(), carAt(0), a.testLog, {});
    ok(!d2.playing() && d2.note() === null, '5: a new one (a restart) doesn\'t play: nothing is kept');
    // its tick never outlives the show (a stop, its end, a double start, the car moving, a real one)
    const left = await intervalsLeft(async () => {
        d.start(); d.start(); await settle(300); d.stop('test');
        d.start(AlertsDemo.SHOW_MS - 1500); await settle(2000);
        d.start(); await settle(200); car.speed = 9; await settle(200); car.speed = 0;
        d.start(); await settle(200); a.assist(wbk(2, 11)); await settle(200); a.assist({}); await settle(3100);
    });
    ok(left === 0, '5: no tick left behind: stop, its end, a double start, the car moving, a real warning', left + ' intervals left');
    d.start(AlertsDemo.stepAt('cross')); await settle(1000);
    const left1 = d.left(), step1 = d.step().id;
    ok(d.start() === true && d.step().id === step1 && Math.abs(d.left() - left1) < 50, '5: start() while it plays changes nothing (no second tick, no new start)', J([step1, left1, d.left()]));
    d.stop('test');
    // 6. a real one wins
    d.start(AlertsDemo.stepAt('person')); await settle(200);
    ok(a.now().title === 'Пешеход впереди', '6: the demo\'s pedestrian shows');
    // now() itself puts the car's own first, whatever stops the show (bmw_alerts.js _realCame put aside here)
    const realCame = a._realCame;
    a._realCame = () => {};
    a.assist(wbk(2, 'OBJECT_WARNING'));
    let n = a.now();
    const first = n && n.title === 'Препятствие впереди' && d.playing();
    a._realCame = realCame;
    ok(first, '6: now() gives the car\'s own warning before the demo\'s while the show still plays (not only because it stops)', J(n));
    a.assist({}); await settle(3100);
    d.stop('test');
    d.start(AlertsDemo.stepAt('person')); await settle(200);
    a.assist(wbk(2, 'OBJECT_WARNING'));
    n = a.now();
    ok(n && n.title === 'Препятствие впереди' && !d.playing() && d.ended().key === 'real', '6: a real collision warning shows in the same now() and stops the show', J(n) + ' ' + J(d.ended()));
    a.assist({}); await settle(3100); ok(a.now() === null && !d.playing(), '6: when it is over, the show doesn\'t come back');
    d.start(AlertsDemo.stepAt('ccAmber')); await settle(200);
    a.cc(ccMsg(40)); n = a.now();
    ok(n && n.title === 'Сообщение BMW №40' && !d.playing() && d.ended().key === 'real', '6: a fresh Check Control message shows at once and stops the show', J(n));
    ok(a.realNow() && same(a.realNow(), n), '6: realNow() is the car\'s own');
    // a real one at the start: hud.js refuses ('real', section 8); here: the show stops at its first tick
    d.start(); await settle(150); ok(!d.playing() && d.ended().key === 'real', '6: a real one already showing: the show stops at once');
    a.cc(ccMsg(0)); await settle(100);
    // 7. the setting
    d.start(AlertsDemo.stepAt('wheel')); await settle(200);
    ok(a.now().title === 'Возьмите руль', '7: the demo\'s wheel shows');
    enabled = false;
    ok(a.now() === null, '7: the setting off: nothing shows, at once');
    await settle(150); ok(!d.playing() && d.ended().key === 'alertsOff', '7: and the show stops', J(d.ended()));
    enabled = true;
    // the cluster can't show it (hud.js _alertsDemoWhy): it stops, with that key
    let why = null;
    const d3 = new AlertsDemo(alertsWith(), carAt(0), a.testLog, { why: () => why });
    d3.start(); await settle(300); why = 'held'; await settle(150);
    ok(!d3.playing() && d3.ended().key === 'held' && /another app or BMW/.test(d3.ended().why), '5: the cluster can\'t show it (hooks.why): it stops, saying why', J(d3.ended()));
    // nothing of the real path changed by a whole show
    const b = alertsWith({ kept: { names: { 12: { name: 'Знакомое', red: false } }, lasting: [88] } });
    b.t0 = Date.now() - 61000;
    const before = J({ names: b.names, lasting: b.lasting, assistLast: b.assistLast, listed: b.listed, ccShow: b.ccShow, ccSeen: b.ccSeen, assistSeen: b.assistSeen, asked: b.asked });
    const logs0 = b.rec.logs.length;
    const d4 = new AlertsDemo(b, carAt(0), b.testLog, {});
    d4.start(); await settle(AlertsDemo.SHOW_MS + 500);
    const after = J({ names: b.names, lasting: b.lasting, assistLast: b.assistLast, listed: b.listed, ccShow: b.ccShow, ccSeen: b.ccSeen, assistSeen: b.assistSeen, asked: b.asked });
    const newLogs = b.rec.logs.slice(logs0);
    ok(before === after, '5: a whole show changes nothing of the real path (names, lasting numbers, the last warning, the lists)', after);
    ok(b.rec.saves === 0 && b.rec.reads === 0, '5: no name read, nothing saved', 'saves ' + b.rec.saves + ', reads ' + b.rec.reads);
    ok(newLogs.length === 2 && newLogs.every((l) => /^I alerts demo: (playing|stopped)/.test(l)) && !newLogs.some((l) => /BMW warning:/.test(l)), '5: the log has only "alerts demo: playing / stopped"', J(newLogs));
    ok(/^BMW warnings: quiet/.test(b.diag()), '5: the page\'s line says quiet after it', b.diag());
    d4.start(); await settle(6000);
    ok(/ · demo 2\/10 car$/.test(b.diag()) && /quiet/.test(b.diag()), '5: while it plays the page\'s line says "demo 2/10" and the car quiet', b.diag());
    d4.stop('test');
    a.stop(); b.stop();
}

/* ---------------- 8. the engines (Track) ---------------- */
const engOf = (w, id) => { const e = w.engines.find((x) => x.id === id); return e && e.hud; };
function paint(h) { h.widgets.forEach((x) => { try { h._update(x, Date.now(), false); } catch (e) { /* the check below sees it */ } }); }
const txt = (x) => String(x && x.last || '').split('|')[0];
/** The engine's own 50 ms tick (hud.js start() makes it; the check's world doesn't start the engines): stop() ends it. */
function ticking(h) {
    const t = setInterval(() => { try { h._tick(); } catch (e) { /* the checks see it */ } }, 50);
    return { stop: () => clearInterval(t) };
}
/** What the cluster shows of the alert block and the DEMO tag now: { box, head, title, sub, tag }. */
function drawn(c) {
    const g = (id) => c.widgets.get(id);
    const red = g('alert_red'), amber = g('alert_amber');
    return { box: !!((red && red.vis) || (amber && amber.vis)), head: txt(g('alert_head')), title: txt(g('alert_title')), sub: txt(g('alert_sub')), tag: txt(g('demo_tag')) };
}
async function engines() {
    let w = await T.makeWorld({ name: 'alerts engines', lang: 'ru' });
    await settle(1100);
    let c = engOf(w, 'cluster'), h = engOf(w, 'hud');
    ok(h.alertsDemoBlocked() === 'nocluster' && h.playAlertsDemo() === false && !h.alertsDemoPlaying(), '8: the HUD engine: \'nocluster\' (BMW\'s own HUD draws its warnings), never plays');
    ok(c.activeName === 'track' && c._alertWidgets() && c.alertsDemoBlocked() === null, '8: the cluster on Track, parked in P: it can start', c.activeName + ' ' + c.alertsDemoBlocked());
    // the car's own data through the kit's Car (car.js moving(), live.stage)
    const real = c.demo.real;
    real.live.speed = 3; ok(c.alertsDemoBlocked() === 'moving' && c.playAlertsDemo() === false, '8: 3 km/h: \'moving\'');
    real.live.speed = 0; real.live.stage = 'D'; ok(c.alertsDemoBlocked() === 'notP' && c.playAlertsDemo() === false, '8: the lever in D at 0 km/h: \'notP\'');
    // no speed signal at all, the rpm and the gear saying it drives (a dead subscription): never "standing"
    const sp = real.live.speed, ls = real.lastSpeed;
    delete real.live.speed; real.lastSpeed = undefined; delete real.live.stage; real.live.rpm = 2400; real.live.gear = 4;
    ok(c.alertsDemoBlocked() === 'notP' && c.playAlertsDemo() === false && c.alerts.now() === null, '8: no speed and no lever from the car (rpm 2400, 4th gear): \'notP\', nothing shows');
    real.live.speed = 0; real.live.rpm = 800; real.live.gear = 0;
    ok(c.alertsDemoBlocked() === null, '8: no lever from the car, its own speed 0 km/h: it can start', String(c.alertsDemoBlocked()));
    real.live.speed = sp; real.lastSpeed = ls; real.live.stage = 'P';
    // the theme's drawing of each step
    const watches0 = w.signals.watches.length, calls = { n: 0 };
    ['call', 'set', 'proxy'].forEach((k) => { const f = w.signals[k]; w.signals[k] = function () { calls.n++; return f.apply(this, arguments); }; });
    ok(c.playAlertsDemo(0) && c.alertsDemoPlaying(), '8: it starts');
    const g = (id) => c.widgets.get(id), bad = [], t0 = Date.now();
    for (const s of AlertsDemo.STEPS) {
        await settle(t0 + s.from + 400 - Date.now());
        paint(c);
        const red = g('alert_red'), amber = g('alert_amber'), title = g('alert_title'), head = g('alert_head'), tag = g('demo_tag');
        if (!red || !amber || red.vis !== !!s.note.red || amber.vis !== !s.note.red) bad.push(s.id + ': box red ' + (red && red.vis) + ' amber ' + (amber && amber.vis));
        if (txt(title) !== s.note.title || txt(head) !== s.note.head) bad.push(s.id + ': texts ' + txt(head) + ' / ' + txt(title));
        if (!tag || txt(tag) !== 'DEMO') bad.push(s.id + ': DEMO tag ' + J(tag && tag.last));
    }
    ok(!bad.length, '8: each step drawn within 400 ms: the red or amber box, its head and title, the DEMO tag lit', bad.slice(0, 4).join('; '));
    ok(/showing the BMW warnings demo/.test(c.statusText()), '8: the status line says it', c.statusText());
    ok(w.signals.watches.length === watches0 && calls.n === 0, '8: nothing watched or sent to the car while it plays', (w.signals.watches.length - watches0) + ' watches, ' + calls.n + ' calls');
    await settle(AlertsDemo.SHOW_MS + 500); paint(c);
    ok(!c.alertsDemoPlaying() && !g('alert_red').vis && !g('alert_amber').vis && txt(g('alert_title')) === '' && txt(g('demo_tag')) === '',
        '8: at its end: no box, no text, the DEMO tag dark', J([g('alert_red').vis, g('alert_title').last, g('demo_tag').last]));
    ok(!(c.lastStatus || '').match(/BMW warnings demo/), '8: the status line no longer says it');
    // a real one at the start
    c.alerts.assist(wbk(2, 11)); ok(c.alertsDemoBlocked() === 'real', '8: a real warning showing: \'real\'');
    c.alerts.assist({}); await settle(3100); ok(c.alertsDemoBlocked() === null, '8: over: it can start again');
    // the box, its texts and the DEMO tag change at the same tick of the engine (hud.js _alertsTogether): never the demo's
    // words without its box and tag, never a real box with the demo's words
    let tk = ticking(c);
    // the red Check Control step began 60 ms ago (its words just painted): a real warning comes
    c.playAlertsDemo(AlertsDemo.stepAt('ccAmber')); await settle(AlertsDemo.STEPS[9].from + 60 - AlertsDemo.stepAt('ccAmber'));
    const amberUp = drawn(c);
    c.alerts.assist(wbk(1, 'ANIMAL_LEFT'));
    await settle(50);
    const realAt50 = drawn(c);
    ok(amberUp.box && amberUp.title === 'Давление масла двигателя' && amberUp.tag === 'DEMO' && realAt50.box && realAt50.title === 'Животное слева' && realAt50.head === 'ВНИМАНИЕ' && realAt50.tag === '' && !c.alertsDemoPlaying(),
        '8: a real warning during it: at the engine\'s next tick (50 ms) its box, its words and no DEMO tag; the show stopped', J([amberUp, realAt50]));
    c.alerts.assist({}); await settle(3100);
    // the drive demo too: a real warning stops it (never a real box beside the DEMO tag), and it can't start while one shows
    const drivePlays = c.playDemo(); await settle(300);
    c.alerts.assist(wbk(1, 'ANIMAL_LEFT')); await settle(150);
    const realDrive = drawn(c), driveBlocked = c.demoBlocked(), driveAgain = c.playDemo();
    ok(drivePlays && !c.demoPlaying() && realDrive.box && realDrive.title === 'Животное слева' && realDrive.tag === '' && driveBlocked === 'real' && driveAgain === false,
        '8: a real warning during the drive demo: it stops, the real box and words with no DEMO tag, no new start while it shows', J([drivePlays, realDrive, driveBlocked, driveAgain]));
    c.alerts.assist({}); await settle(3100);
    ok(c.demoBlocked() === null, '8: the real warning over: the drive demo can start again', String(c.demoBlocked()));
    // on both displays, as the page starts it: the HUD's drive demo stops with the cluster's (its engine sees no warnings)
    const hE = engOf(w, 'hud');
    const bothPlay = c.playDemo() && hE.playDemo(); await settle(300);
    c.alerts.cc(ccMsg(40)); await settle(150);
    const hudAfter = hE.demoPlaying(), clAfter = c.demoPlaying();
    ok(bothPlay && !clAfter && !hudAfter, '8: a real Check Control message during the drive demo on both displays: both stop', J({ bothPlay, clAfter, hudAfter }));
    c.alerts.cc(ccMsg(0)); await settle(3100);
    // the car moves right after a step changed (the texts just painted): box, words and tag go together
    // 'person' began 60 ms ago: its words were painted then (a text repaints at most every 200 ms otherwise)
    c.playAlertsDemo(AlertsDemo.stepAt('car')); await settle(AlertsDemo.STEPS[2].from + 60 - AlertsDemo.stepAt('car'));
    const mixed = [], was = drawn(c);
    real.live.speed = 12;
    for (let k = 0; k < 40; k++) {
        await settle(10);
        // a word of the warning only with its box and the DEMO tag (the tag alone: a pause between steps)
        const d = drawn(c), words = d.head !== '' || d.title !== '' || d.sub !== '';
        if ((words || d.box) && !(d.box && d.head && d.title && d.tag === 'DEMO')) mixed.push((k + 1) * 10 + ' ms: ' + J(d));
    }
    const gone = drawn(c);
    real.live.speed = 0;
    ok(was.box && was.sub === 'Тормозите' && was.tag === 'DEMO' && !mixed.length && !gone.box && gone.head === '' && gone.sub === '' && gone.tag === '' && !c.alertsDemoPlaying(),
        '8: the car moves just after a step changed: the box, «Тормозите» and the DEMO tag go at the same tick', mixed.slice(0, 3).join('; ') + ' ' + J([was, gone]));
    tk.stop();
    // a long Check Control name (the car's own, any length): cut with ... in the title's font; with "fit" fonts the
    // whole name in the first that holds it, cut only if even the last can't (hud.js: fit before ellipsis)
    const longName = 'Неисправность системы помощи при парковке', nowWas = c.alerts.now;
    c.alerts.now = () => ({ kind: 'cc', red: false, head: 'CHECK CONTROL', title: longName, sub: '№1' });
    const tw = g('alert_title'), fitWas = tw.w.fit, draw = c.text.drawText;
    // what the engine paints: the string and the font it hands the text painter
    const repaint = () => {
        let got = null;
        c.text.drawText = function (bw, bh, str, o) { got = str + ' @' + o.font; return draw.apply(this, arguments); };
        try { tw.last = null; tw.lastPaint = 0; c._update(tw, Date.now(), true); } finally { c.text.drawText = draw; }
        return got;
    };
    const cut = repaint();
    tw.w.fit = ['ru_title@26', 'ru_title@20'];
    const whole = repaint();
    tw.w.fit = ['ru_title@8'].map(() => tw.w.font);
    const cutToo = repaint();
    tw.w.fit = fitWas; c.alerts.now = nowWas; repaint();
    ok(/\.\.\. @/.test(cut) && whole === longName + ' @ru_title@26' && /\.\.\. @/.test(cutToo), '8: a long name: cut with ... without "fit"; whole in a smaller "fit" font; cut only when no fit font holds it', J([cut, whole, cutToo]));
    // the setting
    w.store.set('c_bmwAlerts', false); await settle(50);
    ok(c.alertsDemoBlocked() === 'alertsOff', '8: the setting off: \'alertsOff\'', c.alertsDemoBlocked());
    w.store.set('c_bmwAlerts', true); await settle(50);
    // the cluster can't show it: it stops saying why, and can't start; back to normal: it can start again
    const stopsWith = async (what, key, set, unset) => {
        c.playAlertsDemo(AlertsDemo.stepAt('car')); await settle(300);
        const was = c.alertsDemoPlaying();
        await set(); await settle(300);
        const e = c.alertsDemoEnded(), r = was && !c.alertsDemoPlaying() && e && e.key === key;
        const blocked = c.alertsDemoBlocked();
        await unset(); await settle(300);
        const again = c.alertsDemoBlocked();
        ok(r && blocked === key && again === null, '8: ' + what + ': it stops, can\'t start (\'' + key + '\'), and can once it\'s back', J(e) + ' ' + blocked + ' then ' + again);
    };
    const target = (state, holder) => T.toClient(c.client, { ev: 'target', target: 'panel', state, holder: holder || '', reason: holder ? 'parked behind ' + holder : '' });
    const tag = () => g('demo_tag');
    w.store.set('c_byMode', false); await settle(300);
    await stopsWith('the cluster theme switched off (c_on)', 'off', () => w.store.set('c_on', false), () => w.store.set('c_on', true));
    await stopsWith('the theme set to Off', 'off', () => w.store.set('c_hudLayout', 'off'), () => w.store.set('c_hudLayout', 'track'));
    await stopsWith('Maps on cluster has the cluster (our target parked behind foreign)', 'held', () => target('parked', 'foreign'), () => target('shown'));
    await stopsWith('BMW has the cluster (our target waiting behind stock)', 'held', () => target('waiting', 'stock'), () => target('shown'));
    await stopsWith('our target not shown yet (acquiring)', 'notready', () => target('acquiring'), () => target('shown'));
    await stopsWith('the screen given to the HUD engine (screen yielded)', 'held', () => { c.screen.yielded = true; c._rebuild(); }, () => { c.screen.yielded = false; c._rebuild(); });
    await stopsWith('another app holds it (claim)', 'held', () => { c.claimBy = 'redline'; c._rebuild(); }, () => { c.claimBy = null; c._rebuild(); });
    await stopsWith('the car switching off (vehicle state 12)', 'notready', () => w.signals.feed('VehicleCondition', { statusConditionVehicle: 12 }), async () => { w.signals.feed('VehicleCondition', { statusConditionVehicle: 10 }); await settle(1500); });
    await stopsWith('the DEMO tag\'s layer refused (pixel memory full)', 'notag',
        () => T.toClient(tag().c, { ev: 'layer', ref: tag().ref, state: 'error', reason: 'the service\'s pixel memory is full' }), () => T.toClient(tag().c, { ev: 'layer', ref: tag().ref, state: 'shown' }));
    await stopsWith('the DEMO tag\'s connection down', 'notag', () => { tag().c.ready = false; }, () => { tag().c.ready = true; });
    await stopsWith('a theme without the alert block (the calibration grid)', 'noWidgets', () => w.store.set('c_hudLayout', 'grid'), () => w.store.set('c_hudLayout', 'track'));
    // another theme mid-show: every layer is made anew (its box would be up before its DEMO tag's pixels): it stops
    c.playAlertsDemo(AlertsDemo.stepAt('car')); await settle(300);
    const upBefore = c.alertsDemoPlaying() && !!c.alerts.now();
    w.store.set('c_hudLayout', 'gt3'); await settle(300); paint(c);
    const eRe = c.alertsDemoEnded();
    ok(upBefore && !c.alertsDemoPlaying() && eRe && eRe.key === 'rebuild' && c.alerts.now() === null && !g('alert_red').vis && c.activeName === 'gt3' && c.alertsDemoBlocked() === null,
        '8: another theme picked mid-show: it stops (\'rebuild\'), no box up, and it can start on the new theme', J([eRe, c.activeName, c.alertsDemoBlocked()]));
    w.store.set('c_hudLayout', 'track'); await settle(300);
    // the drive demo in another drive mode's theme (Change with the drive mode, Comfort off): judged by the car's own mode
    const modeWas = c.driveMode;
    w.store.set('c_inComfort', 'off'); w.store.set('c_inSport', 'gt3'); c.driveMode = 'comfort'; w.store.set('c_byMode', true); await settle(300);
    const playedDrive = c.playDemo(); await settle(300);
    ok(playedDrive && c.demoPlaying() && c.activeName === 'gt3' && c.alertsDemoBlocked() === 'off',
        '8: the drive demo showing Sport\'s theme while the car\'s own mode (Comfort) is off: \'off\' (stopping it would leave nothing to show)', J([playedDrive, c.activeName, c.alertsDemoBlocked()]));
    c.stopDemo(); await settle(300);
    w.store.set('c_byMode', false); w.store.set('c_inComfort', 'track'); w.store.set('c_inSport', 'track'); c.driveMode = modeWas; await settle(300);
    // one demo at a time on an engine
    ok(c.playAlertsDemo() && c.playDemo() && c.demoPlaying() && !c.alertsDemoPlaying() && c.alertsDemoEnded().key === 'drive', '8: the drive demo stops BMW\'s warnings');
    ok(c.playAlertsDemo() && !c.demoPlaying() && c.alertsDemoPlaying(), '8: BMW\'s warnings stop the drive demo');
    paint(c); ok(txt(g('demo_tag')) === 'DEMO', '8: the DEMO tag stays lit across the switch');
    c.stopAlertsDemo();
    // a theme without the block: 'noWidgets' (a calibration picture has none)
    w.store.set('c_byMode', false); w.store.set('c_hudLayout', 'grid'); await settle(300);
    ok(c.activeName === 'grid' && c.alertsDemoBlocked() === 'noWidgets', '8: a theme without BMW\'s warnings (the calibration grid): \'noWidgets\'', c.activeName + ' ' + c.alertsDemoBlocked());
    // not ready
    w = await T.makeWorld({ name: 'alerts not ready', lang: 'ru', noRender: true });
    await settle(1100); c = engOf(w, 'cluster');
    ok(c.alertsDemoBlocked() === 'notready', '8: cluster-render not connected: \'notready\'', c.alertsDemoBlocked());
    // the app stops: so does the show
    w = await T.makeWorld({ name: 'alerts app stop', lang: 'ru' });
    await settle(1100); c = engOf(w, 'cluster');
    c.playAlertsDemo(); await settle(200); c.stop();
    ok(!c.alertsDemoPlaying() && c.alertsDemoEnded().key === 'app', '8: the app stops: so does the show');
}

/* ---------------- 9. every cluster theme ---------------- */
function textsShown() {
    const titles = Object.keys(BmwAlerts.WBK_TEXT).map((k) => BmwAlerts.WBK_TEXT[k]).concat(['Опасность впереди', 'Возьмите руль', 'Помощь при уклонении', 'Возьмите управление', 'Сообщение BMW №65533']);
    AlertsDemo.STEPS.forEach((s) => titles.push(s.note.title));
    // 0.30.0: the tyre card's (tyres.js), its longest lines
    titles.push('Давление ниже нормы');
    const heads = ['ОПАСНОСТЬ СТОЛКНОВЕНИЯ', 'ВНИМАНИЕ', 'АССИСТЕНТ ВОЖДЕНИЯ', 'CHECK CONTROL', 'ШИНЫ'];
    const subs = ['Тормозите', 'Подробности в iDrive: Мой автомобиль · ещё 2', '№65533 · ещё 2', 'Передняя правая: 2,1 из 2,5 бар', 'Передняя правая: 30 из 36 psi',
        'Передняя правая: 5,8 из 6,0 бар'].concat(AlertsDemo.STEPS.map((s) => s.note.sub));
    // 0.31.0: the run card's (runs.js noteRu), every kind, bucket and ending, the widest times that still get a card
    runNotes().forEach((n) => { [[titles, n.title], [heads, n.head], [subs, n.sub]].forEach((p) => { if (p[0].indexOf(p[1]) < 0) p[0].push(p[1]); }); });
    return { titles, heads, subs };
}
/** Every run card the box can show (runs.js noteRu): each kind, bucket and ending, with times and bests of every width. */
function runNotes() {
    const out = [];
    ['0-100', '80-120', '0-60mph'].forEach((k) => ['sport', 'comfort', 'eco', 'other'].forEach((bucket) => {
        [4.93, 9.99, Runs.CARD_MAX_S[k]].forEach((t) => [['new', 'ok', 12.0], ['first', 'ok', null], ['no', 'ok', 12.0], ['no', 'low', null]].forEach((e) => {
            out.push(Runs.noteRu({ k, t, best: e[0], q: e[1], prev: e[2], bucket }));
        }));
    }));
    return out;
}
// the rev scales a block must leave clear: drawn in their whole rect, or along an arc / a blade (sampled below); the
// composite dashboards (M, Sport, Vector, M view) draw theirs inside one full-screen layer: those are seen on screenshots
const REV_RECT = { shiftbar: true, revbar: true, lights: true, segbar: true, ribbon: true };
const COMPOSITE = { mdash: true, sdash: true, vdash: true, mview: true };
const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inRect = (px, py, r) => px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h;
/** Where a rev scale x is under the box r ('' when clear). */
function revUnder(r, x) {
    if (REV_RECT[x.type]) return hit(r, x) ? 'its rect' : '';
    if (x.type === 'revarc' && Array.isArray(x.center)) {
        // the band from r - band to r round the centre (layer px), clockwise from 12 o'clock (shaders.js REVARC)
        const cx = x.x + x.center[0], cy = x.y + x.center[1], band = x.band || 40;
        for (let i = 0; i <= 600; i++) {
            const a = ((x.start || 0) + (x.sweep || 0) * i / 600) * Math.PI / 180;
            for (let k = 0; k <= 4; k++) {
                const rr = x.r - band * k / 4, px = cx + rr * Math.sin(a), py = cy - rr * Math.cos(a);
                if (inRect(px, py, r)) return 'the arc at ' + Math.round(px) + ',' + Math.round(py);
            }
        }
        return '';
    }
    if (x.type === 'mtach') {
        // the blade (shaders.js MTACH): its outer edge xm + k (sqrt(dy^2 + round^2) - round), the width from wBot at 0 rpm
        // to wTop at the top plus wBend round the bend, into the middle; the right one mirrored
        const right = x.side === 'right', round = x.round || 40;
        for (let y = x.y8; y <= x.y0; y += 2) {
            const dy = y - x.ym, k = dy < 0 ? x.kTop : x.kBot, edge = k * (Math.sqrt(dy * dy + round * round) - round);
            const t = (x.y0 - y) / (x.y0 - x.y8), wd = x.wBot + (x.wTop - x.wBot) * t + (x.wBend || 0) * Math.exp(-dy * dy / 22000);
            for (let s = 0; s <= wd; s += 2) {
                const px = right ? x.xm - edge - s : x.xm + edge + s;
                if (inRect(px, y, r)) return 'the blade at ' + Math.round(px) + ',' + y;
            }
        }
        return '';
    }
    return '';
}
/** The rows of ink a string leaves in a text widget's box (its font, the widget's own offset): [top, bottom], or null. */
function inkRows(tr, wd, s) {
    const H = wd.h * 3, W = Math.max(wd.w, Math.ceil(tr.measure(s, wd.font, wd.spacing || 0)) + 4);
    const m = tr.mask(W, H, s, { font: wd.font, spacing: wd.spacing || 0 });
    let top = -1, bot = -1;
    for (let y = 0; y < H; y++) { for (let x = 0; x < W; x++) if (m[y * W + x] >= 40) { if (top < 0) top = y; bot = y; break; } }
    return top < 0 ? null : [top, bot];
}
/** The problems of the alert block in what the cluster shows now (c.shown, c's layers). */
function blockProblems(c, tx) {
    const shown = c.shown || [];
    const has = (sw) => (Array.isArray(sw) ? sw : [sw]);
    const box = (k) => shown.find((x) => x.type === 'box' && has(x.showWhen).indexOf(k) >= 0);
    const texts = shown.filter((x) => x.type === 'text' && /\{\{alert(Head|Title|Sub)\}\}/.test(String(x.text || '')));
    const red = box('alertRed'), amber = box('alertAmber');
    const byTok = (t) => texts.find((x) => x.text.indexOf('{{' + t + '}}') >= 0);
    const head = byTok('alertHead'), title = byTok('alertTitle'), sub = byTok('alertSub');
    if (!red || !amber || !head || !title || !sub) return { missing: J({ red: !!red, amber: !!amber, head: !!head, title: !!title, sub: !!sub }) };
    const probs = [], notes = [];
    if (J([red.x, red.y, red.w, red.h]) !== J([amber.x, amber.y, amber.w, amber.h])) probs.push('the red and amber boxes differ');
    // the words: every character in the fonts, the longest fixed text in its box (in the font or one of its "fit" fonts)
    [[head, tx.heads], [title, tx.titles], [sub, tx.subs]].forEach((p) => {
        const wd = p[0];
        let font;
        try { font = c.text.loadFont(wd.font); } catch (e) { probs.push(wd.id + ': no font ' + wd.font); return; }
        const lack = {};
        p[1].forEach((s) => s.split('').forEach((ch) => { if (ch !== ' ' && !font.metrics.glyphs[ch]) lack[ch] = true; }));
        if (Object.keys(lack).length) probs.push(wd.id + ' (' + wd.font + ') lacks ' + Object.keys(lack).join(''));
        const fits = (s) => [wd.font].concat(Array.isArray(wd.fit) ? wd.fit : []).some((f) => { try { return c.text.measure(s, f, wd.spacing || 0) <= wd.w; } catch (e) { return false; } });
        const wide = p[1].filter((s) => !fits(s));
        if (wide.length) probs.push(wd.id + ': «' + wide[0] + '» ' + Math.round(c.text.measure(wide[0], wd.font, wd.spacing || 0)) + ' px in ' + wd.w);
        // and no line cut at the bottom or the top: the ink of every string inside the widget's height
        let worst = null;
        p[1].forEach((s) => { const r = inkRows(c.text, wd, s); if (r && (!worst || r[1] > worst.r[1])) worst = { s, r }; });
        if (worst && worst.r[1] >= wd.h) probs.push(wd.id + ': «' + worst.s + '» needs ' + (worst.r[1] + 1) + ' px of height, has ' + wd.h);
    });
    // names of any length come from the car (Check Control): the title and the line under it end in ... rather than spill
    [title, sub].forEach((wd) => { if (wd.ellipsis !== true) probs.push(wd.id + ' without "ellipsis": a long Check Control name would spill'); });
    // in their box: across inside its border, and by their ink: the head's words in the head strip, the title and
    // the line under it between the strip and the bottom border
    const bw = red.border || 0, strip = red.head || 0;
    const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
    [head, title, sub].forEach((wd) => {
        if (!inside(wd, red) || wd.x < red.x + bw || wd.x + wd.w > red.x + red.w - bw) probs.push(wd.id + ' ' + [wd.x, wd.y, wd.w, wd.h].join(',') + ' not inside its box');
    });
    const inkIn = (wd, list, top, bottom, what) => {
        let lo = Infinity, hi = -Infinity;
        list.forEach((s) => { const r = inkRows(c.text, wd, s); if (r) { lo = Math.min(lo, wd.y + r[0]); hi = Math.max(hi, wd.y + r[1]); } });
        if (lo < top || hi > bottom) probs.push(wd.id + ': its words at y ' + lo + '..' + hi + ', ' + what + ' ' + top + '..' + bottom);
    };
    if (strip > 0) inkIn(head, tx.heads, red.y + bw, red.y + strip - 1, 'the head strip');
    inkIn(title, tx.titles, red.y + Math.max(strip, bw), red.y + red.h - bw - 1, 'the box below its strip');
    inkIn(sub, tx.subs, red.y + Math.max(strip, bw), red.y + red.h - bw - 1, 'the box below its strip');
    const block = [red, amber, head, title, sub];
    const vis = visible.check(block, 'panel');
    if (vis.length) probs.push('visible: ' + vis.slice(0, 2).join('; '));
    // clear of the speed and gear readouts and the rev scales shown with it (but one hidden while a warning shows)
    const hiddenUp = (x) => has(x.showWhen).some((v) => v === '!alertUp' || v === 'alertUp' || v === 'alertRed' || v === 'alertAmber');
    const keep = shown.filter((x) => /\{\{(speed|gear)[A-Za-z0-9]*\}\}/.test(String(x.text || '')) && !hiddenUp(x));
    const over = keep.filter((x) => hit(red, x));
    if (over.length) probs.push('covers ' + over.map((x) => x.id + ' ' + x.text).join(', '));
    shown.filter((x) => !hiddenUp(x)).forEach((x) => { const u = revUnder(red, x); if (u) probs.push('covers the rev scale ' + x.id + ' (' + x.type + ', ' + u + ')'); });
    shown.filter((x) => COMPOSITE[x.type] && hit(red, x)).forEach((x) => notes.push(x.id + ' (' + x.type + ')'));
    // the DEMO tag clear of the box (a demo warning always seen as one)
    const tag = shown.find((x) => x.id === 'demo_tag');
    if (!tag) probs.push('no DEMO tag');
    else if (hit(red, tag)) probs.push('the DEMO tag under the box');
    const counts = {};
    c._layerRefs().forEach((r) => { counts[r.ci] = (counts[r.ci] || 0) + 1; });
    const most = Math.max.apply(null, Object.keys(counts).map((k) => counts[k]).concat([0]));
    if (most > 8) probs.push(most + ' layers on a connection ' + J(counts));
    return { probs, notes, most, at: [red.x, red.y, red.w, red.h].join(',') };
}
async function themes() {
    const opts = (APP_JSON.settings.find((s) => s.key === 'c_hudLayout') || {}).options || [];
    const names = opts.map((o) => o[0]).filter((n) => ['off', 'grid', 'mapcal', 'wincal'].indexOf(n) < 0);
    ok(names.length >= 13, '9: the cluster themes', names.join(' '));
    const tx = textsShown();
    const w = await T.makeWorld({ name: 'alerts themes', lang: 'ru', values: { c_byMode: false, mapInTheme: true } });
    await settle(1100);
    const c = engOf(w, 'cluster');
    // the map up (the Waze map in the theme's window), forced: a theme with a window builds its map-up layout
    const own = c.setting.bind(c);
    let mapUp = false;
    c.setting = (k) => (k === 'mapUp' ? mapUp : own(k));
    const missing = [], composite = [];
    for (const name of names) {
        for (const up of [false, true]) {
            mapUp = up;
            if (!up) { w.store.set('c_hudLayout', name); await settle(400); } else { c._rebuild(); await settle(400); }
            const where = 'theme ' + name + (up ? ', the map up' : '');
            if (c.activeName !== name || c.problem) { ok(false, '9: ' + where + ': drawn', c.activeName + ' ' + c.problem); break; }
            if (up && !c.mapLayout) break;          // no map window: one state only
            const r = blockProblems(c, tx);
            if (r.missing) {
                missing.push(name);
                ok(false, '9: ' + where + ': BMW\'s warnings drawn (alert_red, alert_amber, {{alertHead}}, {{alertTitle}}, {{alertSub}})', 'has ' + r.missing);
                break;
            }
            if (r.notes.length) composite.push(name + (up ? ' (map up)' : '') + ': ' + r.notes.join(', '));
            ok(!r.probs.length, '9: ' + where + ' (block ' + r.at + '): in its fonts and boxes, cut with ... when long, seen, clear of speed, gear and the rev scale, the DEMO tag clear, ' + r.most + ' layers a connection at most', r.probs.join('; '));
        }
    }
    c.setting = own;
    // warning colours never dim at night (hud.js dimTheme dims the head and accent roles and every grey): the amber box
    // is the literal 255,176,0 in every theme, the red one a role that keeps its colour (hot, or Dyno's warn)
    const AMBER = J([255, 176, 0, 255]), RED_ROLES = { hot: true, warn: true };
    const dims = [];
    names.forEach((name) => {
        let doc = null;
        try { doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'cat_clusters', 'panel', 'layouts', name + '.json'), 'utf8')); } catch (e) { return; }
        (doc.widgets || []).forEach((x) => {
            const id = String(x.id || '');
            if (/^alert_amber/.test(id) && (J(x.headColor) !== AMBER || J(x.line) !== AMBER)) dims.push(name + ' ' + id + ' ' + J([x.headColor, x.line]));
            if (/^alert_red/.test(id) && ![x.headColor, x.line].every((v) => RED_ROLES[v])) dims.push(name + ' ' + id + ' ' + J([x.headColor, x.line]));
        });
    });
    ok(!dims.length, '9: the warning colours never dim at night (amber the literal 255,176,0; red the hot or warn role), every theme', dims.join('; '));
    if (missing.length) info('9: themes without BMW\'s warnings (the driver sees only the chime there)', missing.join(', '));
    if (composite.length) info('9: the block lies over a composite dashboard, whose own rev scale this check can\'t see (screenshots)', composite.join('; '));
}

/* ---------------- 11. "Map at night" in every theme ---------------- */
async function mapDimThemes() {
    const opts = (APP_JSON.settings.find((s) => s.key === 'c_hudLayout') || {}).options || [];
    const names = opts.map((o) => o[0]).filter((n) => ['off', 'grid', 'mapcal', 'wincal'].indexOf(n) < 0);
    const w = await T.makeWorld({ name: 'map at night', lang: 'ru', values: { c_byMode: false, c_mapInTheme: true, c_mapNight: 80 } });
    await settle(1100);
    const c = engOf(w, 'cluster');
    const own = c.setting.bind(c);
    let mapUp = false;
    c.setting = (k) => (k === 'mapUp' ? mapUp : own(k));
    const windows = [], bad = [], most = [];
    for (const name of names) {
        for (const up of [false, true]) {
            mapUp = up;
            if (!up) { w.store.set('c_hudLayout', name); await settle(400); } else { c._rebuild(); await settle(400); }
            const where = name + (up ? ' (map up)' : '');
            const shown = c.shown || [], frame = shown.find((x) => x.holeWhen === 'mapUp' && Array.isArray(x.hole)), dim = shown.find((x) => x.id === 'map_dim');
            if (c.activeName !== name) { bad.push(where + ': not drawn'); break; }
            // a theme may build its window only with the map up (M: its backdrop_map)
            if (!frame) { if (dim) bad.push(where + ': map_dim without a map window'); if (up || !c.mapLayout) continue; }
            if (!frame) continue;
            if (windows.indexOf(name) < 0) windows.push(name);
            const x = c.widgets.get('map_dim');
            if (!dim || !x || !x.ref) { bad.push(where + ': no map_dim layer'); continue; }
            if (c._connOf(dim) !== c._connOf(frame)) bad.push(where + ': map_dim on connection ' + c._connOf(dim) + ', the window on ' + c._connOf(frame));
            if (!(dim.z < (frame.z || 0)) || (dim.class || 'content') !== (frame.class || 'content')) bad.push(where + ': map_dim z ' + dim.z + ' ' + dim.class + ', the frame z ' + frame.z);
            if (J([dim.x, dim.y, dim.w, dim.h]) !== J(frame.hole)) bad.push(where + ': map_dim ' + J([dim.x, dim.y, dim.w, dim.h]) + ', the hole ' + J(frame.hole));
            const counts = {};
            c._layerRefs().forEach((r) => { counts[r.ci] = (counts[r.ci] || 0) + 1; });
            const m = Math.max.apply(null, Object.keys(counts).map((k) => counts[k]));
            most.push(where + ' ' + Object.keys(counts).sort().map((k) => counts[k]).join('+'));
            if (m > 8 || !c.widgets.get('demo_tag')) bad.push(where + ': ' + J(counts) + ' layers' + (c.widgets.get('demo_tag') ? '' : ', no DEMO tag'));
        }
    }
    c.setting = own;
    ok(!bad.length && windows.slice().sort().join(' ') === 'gt3 m mview sport track vector',
        '11: "Map at night" 80 %: map_dim in the six themes with a window only, on its connection, under its frame, over its hole; 8 layers a connection at most with the DEMO tag',
        bad.join('; ') + ' | ' + windows.join(' ') + ' | ' + most.join(', '));
    if (VERBOSE) info('11: layers with map_dim', most.join(', '));
}

/* ---------------- 12. the tyre card ---------------- */
async function tyreCard() {
    const w = await T.makeWorld({ name: 'tyre card', lang: 'ru', values: { c_byMode: false } });
    await settle(1100);
    const c = engOf(w, 'cluster');
    ok(c.activeName === 'track' && !!c.tyreWatch && typeof c.alerts.own === 'function', '12: the cluster on Track with its tyre watch, the warnings box\'s own level set');
    const tk = ticking(c);
    const set = (p, tgt, t) => { ['FL', 'FR', 'RL', 'RR'].forEach((k) => { c.tyres.p[k] = 2.5; c.tyres.tgt[k] = tgt; c.tyres.t[k] = t; }); c.tyres.p.FR = p; };
    const box = () => { const g = (id) => c.widgets.get(id); return (g('alert_red') && g('alert_red').vis) ? 'red' : (g('alert_amber') && g('alert_amber').vis) ? 'amber' : ''; };
    set(2.1, 2.5, 20);
    c.driveSeq = 1; c.tripMs = 30000;
    await settle(2500);
    ok(!drawn(c).box, '12: a loss (2.1 of 2.5 bar), under 60 s of driving: no card yet');
    c.tripMs = 61000;
    await settle(1100);
    const d = drawn(c), col = box();
    ok(d.box && col === 'red' && d.head === 'ШИНЫ' && d.title === 'Давление ниже нормы' && d.sub === 'Передняя правая: 2,1 из 2,5 бар' && d.tag === '',
        '12: after 60 s: «ШИНЫ» / «Давление ниже нормы» / «Передняя правая: 2,1 из 2,5 бар» in the red box (0.4 bar under), no DEMO tag', J([d, col]));
    await settle(7000);
    const still = drawn(c).box;
    await settle(1100);
    ok(still && !drawn(c).box, '12: 8 s, then gone');
    await settle(20000);
    ok(!drawn(c).box, '12: once a drive (the loss still there: no second card)');
    c.driveSeq = 2;
    set(2.3, 2.5, 20);
    await settle(1100);
    ok(drawn(c).box && box() === 'amber' && drawn(c).sub === 'Передняя правая: 2,3 из 2,5 бар', '12: the next drive (driveSeq + 1): again, amber at 0.2 bar under', J(drawn(c)));
    await settle(9000);
    c.driveSeq = 3; c.tripMs = 601000;
    await settle(2500);
    ok(!drawn(c).box, '12: after 10 min of driving: no card');
    c.tripMs = 120000;
    c.driveSeq = 4; set(2.2, 2.5, -5);
    await settle(2500);
    ok(!drawn(c).box, '12: a cold morning (2.2 bar at -5 C against 2.5): no card');
    c.driveSeq = 5; set(2.1, null, 20);
    await settle(2500);
    ok(!drawn(c).box, '12: no target from the car: no card');
    // a BMW warning first: the card waits for it
    c.driveSeq = 6; set(2.1, 2.5, 20);
    c.alerts.cc(ccMsg(40));
    await settle(2500);
    const bmw = drawn(c);
    c.alerts.cc(ccMsg(0));
    await settle(3500);
    const after = drawn(c);
    ok(/№40|Сообщение BMW/.test(bmw.title) && bmw.head === 'CHECK CONTROL' && after.box && after.head === 'ШИНЫ', '12: a BMW warning up: it shows, the card waits and comes after it', J([bmw, after]));
    await settle(9000);
    // the card up, a BMW warning comes: BMW's at once (the card gives way)
    c.driveSeq = 61;
    await settle(1100);
    const up = drawn(c);
    c.alerts.assist(wbk(2, 11));
    await settle(100);
    const over = drawn(c);
    c.alerts.assist({}); await settle(3100);
    ok(up.head === 'ШИНЫ' && over.head === 'ОПАСНОСТЬ СТОЛКНОВЕНИЯ' && over.title === 'Машина впереди', '12: the card up, a collision warning comes: BMW\'s at the next tick', J([up, over]));
    await settle(9000);
    // the drive demo: the card waits for it too (never beside a DEMO tag)
    c.driveSeq = 7;
    const plays = c.playDemo();
    await settle(2500);
    const inDemo = drawn(c);
    c.stopDemo ? c.stopDemo() : c.demo.stop('check');
    await settle(2500);
    const afterDemo = drawn(c);
    ok(plays && inDemo.head !== 'ШИНЫ' && afterDemo.head === 'ШИНЫ' && afterDemo.tag === '', '12: the drive demo playing: no card beside its DEMO tag; after it, the card', J([plays, inDemo, afterDemo]));
    await settle(9000);
    // the warnings demo too: its notes first
    c.driveSeq = 8;
    const ad = c.playAlertsDemo(0);
    await settle(2500);
    const inAd = drawn(c);
    c.stopAlertsDemo();
    await settle(2500);
    ok(ad && inAd.head !== 'ШИНЫ' && drawn(c).head === 'ШИНЫ', '12: the BMW warnings demo playing: its notes, not the card; after it, the card', J([ad, inAd, drawn(c)]));
    await settle(9000);
    // psi with the units on us
    w.store.set('units', 'us');
    await settle(600);
    c.driveSeq = 9; set(30 / 14.5038, 36 / 14.5038, 20);
    await settle(1100);
    ok(drawn(c).sub === 'Передняя правая: 30 из 36 psi', '12: in psi with the units on us', drawn(c).sub);
    tk.stop();
}

/* ---------------- 13. the run card ---------------- */
/** A stand-in timer whose card a check sets (hud.js asks card() and the class's noteRu). */
class FakeRuns {
    constructor() { this.c = null; }
    card() { return this.c; }
}
FakeRuns.noteRu = Runs.noteRu;
FakeRuns.hudText = Runs.hudText;
const rgbaOf = (c) => [c[0] / 255, c[1] / 255, c[2] / 255, (c[3] === undefined ? 255 : c[3]) / 255].join(' ');
/** The u_line / u_head every amber box of what the cluster shows was sent last: [{ id, line, head }]. */
function amberTones(c) {
    const out = [];
    c.widgets.forEach((x) => {
        if (x.w.type !== 'box' || x.sheet || [].concat(x.w.showWhen || []).indexOf('alertAmber') < 0 || !x.c || !x.ref) return;
        const l = x.c.layers.get(x.ref), u = (l && l.uniforms) || {};
        out.push({ id: x.w.id, line: u['0:u_line'] && u['0:u_line'].v, head: u['0:u_head'] && u['0:u_head'].v, w: x.w });
    });
    return out;
}
/** A uniform's "r g b a" (0-1) as [r, g, b] 0-255. */
const rgbOfU = (u) => String(u || '').split(' ').slice(0, 3).map((x) => Math.round(Number(x) * 255));
const apart = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
/**
 * A run card's header that is no new best: light (the ink head text reads on it) and far (100 and more in RGB) from the
 * new best's green and from the box's own head (BMW's warnings, the tyres: the literal amber). The theme's head role is
 * neither in every theme: amber in Track, green in Retro 80s (0.31.0 review L-1, O-4).
 */
function runHeadOk(c, b) {
    const h = rgbOfU(b.head), green = require(path.join(SHARED, 'hud_themes.js')).VERDICT['SPOT ON'];
    const own = color(c.theme, b.w.headColor || 'head');
    return h.length === 3 && 0.299 * h[0] + 0.587 * h[1] + 0.114 * h[2] >= 150 && apart(h, green) >= 100 && apart(h, own) >= 100;
}
/**
 * Every amber box in the tone: 'record' (the green), 'run' (the theme's line, a neutral light header: runHeadOk), ''
 * (the layout's own colours).
 */
function tonesAre(c, tone) {
    const g = rgbaOf(require(path.join(SHARED, 'hud_themes.js')).VERDICT['SPOT ON']);
    const list = amberTones(c);
    return list.length > 0 && list.every((b) => {
        if (tone === 'run') return b.line === rgbaOf(color(c.theme, 'line')) && runHeadOk(c, b);
        const want = tone === 'record' ? [g, g] : [rgbaOf(color(c.theme, b.w.line || 'line')), rgbaOf(color(c.theme, b.w.headColor || 'head'))];
        return b.line === want[0] && b.head === want[1];
    });
}
async function runCard() {
    // a real timer, fed one launch (standing, 0.5 g to 60, 0.4 g to 125) through its sample(): the cards in the box
    const w = await T.makeWorld({ name: 'run card', lang: 'ru', values: { c_byMode: false } });
    await settle(1100);
    const c = engOf(w, 'cluster');
    const quiet = { info() {}, warn() {}, error(m) { console.log('info runs error: ' + m); } };
    const runs = new Runs({ settings: w.store, log: quiet, mono: () => clock.now() });
    runs.conditions = () => ({ mode: 'sport', gear: 1 });
    c.runs = runs;
    const tk = ticking(c);
    const feed = (kmh) => runs.sample({ speedVehicleCentreOfGravity: Math.round(kmh * 64) }, clock.now());
    const seen = [];
    const launch = async (g1, g2) => {
        for (let i = 0; i < 15; i++) { feed(0); await settle(100); }
        const t0 = clock.now();
        const v1 = g1 * 35.30394, v2 = g2 * 35.30394, k = 60 / v1 * 1000;
        for (let i = 0; i < 160; i++) {
            const t = clock.now() - t0, v = t < k ? t / 1000 * v1 : Math.min(125, 60 + (t - k) / 1000 * v2);
            feed(v);
            await settle(100);
            const d = drawn(c), last = seen[seen.length - 1];
            const key = d.box ? d.head + ' | ' + d.title + ' | ' + d.sub : '';
            if (!last || last.key !== key) seen.push({ key, at: clock.now(), tones: d.box ? ['record', 'run', ''].filter((x) => tonesAre(c, x)) : [] });
        }
        for (let i = 0; i < 10; i++) { feed(Math.max(0, 125 - i * 15)); await settle(100); }
        feed(0);
    };
    const counts0 = J(c._layerRefs().map((r) => r.ci).reduce((m, k) => { m[k] = (m[k] || 0) + 1; return m; }, {}));
    await launch(0.45, 0.35);
    const shown = seen.filter((x) => x.key);
    const c100 = shown[0], c120 = shown[1], gone = seen.find((x, i) => i > 0 && !x.key && seen[i - 1].key === (c120 && c120.key));
    ok(shown.length === 2 && /^РАЗГОН 0-100 \| \d,\d\d с \| Первый замер в SPORT$/.test(c100.key) && /^РАЗГОН 80-120 \| \d,\d\d с \| Первый замер в SPORT$/.test(c120.key) &&
        c120.at - c100.at > 1000 && c120.at - c100.at < 2500 && gone && Math.abs(gone.at - c120.at - Runs.CARD_MS) <= 200 && J(c100.tones) === J(['run']) && J(c120.tones) === J(['run']),
        '13 one launch: «РАЗГОН 0-100» / «N,NN с» / «Первый замер в SPORT», replaced by the 80-120\'s at its finish, 6 s, then gone; the theme\'s line and a neutral header on the amber box',
        J(seen.map((x) => [x.key, x.at - seen[0].at, x.tones])));
    const counts1 = J(c._layerRefs().map((r) => r.ci).reduce((m, k) => { m[k] = (m[k] || 0) + 1; return m; }, {}));
    seen.length = 0;
    await launch(0.5, 0.4);
    const rec = seen.filter((x) => x.key)[0];
    ok(rec && /^РАЗГОН 0-100 \| \d,\d\d с \| Рекорд в SPORT · было \d,\d\d с$/.test(rec.key) && J(rec.tones) === J(['record']),
        '13 a quicker one: «Рекорд в SPORT · было N,NN с», the amber box\'s u_line and u_head in the new best\'s literal green', J(rec));
    await settle(8000);
    ok(drawn(c).box === false && tonesAre(c, '') && counts0 === counts1 && counts1 === J(c._layerRefs().map((r) => r.ci).reduce((m, k) => { m[k] = (m[k] || 0) + 1; return m; }, {})),
        '13 after the card: the box hidden, its own literal amber again; no layer more on any connection (' + counts1 + ')', J(amberTones(c).map((b) => [b.id, b.line])));
    tk.stop();
    // the order: BMW's, the demos', ours, then the tyres'
    const fake = new FakeRuns();
    c.runs = fake;
    const tk2 = ticking(c);
    const note = (best) => ({ k: '0-100', t: 4.93, q: 'ok', best, prev: best === 'first' ? null : 5.02, bucket: 'sport', mode: 'sport' });
    fake.c = note('new');
    c.alerts.cc(ccMsg(40));
    await settle(2500);
    const bmw = drawn(c);
    c.alerts.cc(ccMsg(0));
    await settle(3500);
    const after = drawn(c);
    ok(bmw.head === 'CHECK CONTROL' && after.head === 'РАЗГОН 0-100' && after.sub === 'Рекорд в SPORT · было 5,02 с' && tonesAre(c, 'record'),
        '13 a BMW warning first: the run card waits behind it (and is the green one after)', J([bmw, after]));
    const plays = c.playDemo();
    await settle(2500);
    const inDemo = drawn(c);
    c.stopDemo();
    await settle(1500);
    const ad = c.playAlertsDemo(0);
    await settle(2500);
    const inAd = drawn(c);
    c.stopAlertsDemo();
    await settle(1500);
    ok(plays && inDemo.head !== 'РАЗГОН 0-100' && ad && inAd.head !== 'РАЗГОН 0-100' && inAd.box && drawn(c).head === 'РАЗГОН 0-100',
        '13 the drive demo (its DEMO tag) and the BMW warnings demo: no run card while they play; after them, the card', J([plays, inDemo.head, ad, inAd.head, drawn(c).head]));
    // the tyre card due at the same time: ours first, then the tyres' in the literal amber
    ['FL', 'FR', 'RL', 'RR'].forEach((k) => { c.tyres.p[k] = 2.5; c.tyres.tgt[k] = 2.5; c.tyres.t[k] = 20; });
    c.tyres.p.FR = 2.3;
    c.driveSeq = 41; c.tripMs = 61000;
    fake.c = note('first');
    await settle(1500);
    const both = drawn(c), bothTone = tonesAre(c, 'run');
    fake.c = null;
    await settle(1100);
    const tyre = drawn(c);
    ok(both.head === 'РАЗГОН 0-100' && both.sub === 'Первый замер в SPORT' && bothTone && tyre.head === 'ШИНЫ' && tonesAre(c, ''),
        '13 the tyre card due too: the run card first (the theme\'s line, a neutral header), then the tyres\' in the box\'s own amber', J([both, tyre]));
    await settle(9000);
    w.store.set('c_bmwAlerts', false);
    fake.c = note('new');
    await settle(1100);
    ok(!drawn(c).box && c.alerts.now() === null, '13 «Предупреждения BMW» off: no run card in the theme (one box, one switch)', J(drawn(c)));
    w.store.set('c_bmwAlerts', true);
    await settle(600);
    tk2.stop();
    // every cluster theme: green for a new best, the theme's line and a neutral light header for another run (never the
    // green nor the box's amber), the literal colours after
    const opts = (APP_JSON.settings.find((x) => x.key === 'c_hudLayout') || {}).options || [];
    const names = opts.map((o) => o[0]).filter((n) => ['off', 'grid', 'mapcal', 'wincal'].indexOf(n) < 0);
    const bad = [];
    for (const name of names) {
        w.store.set('c_hudLayout', name);
        await settle(400);
        if (c.activeName !== name) { bad.push(name + ': not drawn'); continue; }
        const layers0 = c._layerRefs().length;
        const tk3 = ticking(c);
        fake.c = note('new'); await settle(200);
        const g = tonesAre(c, 'record'), n = amberTones(c).length;
        fake.c = note('no'); await settle(200);
        const r = tonesAre(c, 'run');
        fake.c = null; await settle(200);
        const l = tonesAre(c, '');
        tk3.stop();
        if (!g || !r || !l || c._layerRefs().length !== layers0) bad.push(name + ' ' + J({ boxes: n, green: g, roles: r, literal: l, layers: [layers0, c._layerRefs().length] }));
    }
    ok(names.length >= 13 && !bad.length, '13 every cluster theme (' + names.length + '): each amber box green for a new best; for another run the theme\'s line and a light header far from that green and from the amber; its literal colours after; no layer more',
        bad.join('; '));
    const tr = c.text, wide = (list, font) => Math.max.apply(null, list.map((s) => Math.ceil(tr.measure(s, font, 0))));
    w.store.set('c_hudLayout', 'track');
    await settle(400);
    const sub = c.shown.find((x) => /\{\{alertSub\}\}/.test(String(x.text || ''))), head = c.shown.find((x) => /\{\{alertHead\}\}/.test(String(x.text || '')));
    const notes = runNotes();
    if (sub && head) info('13 Track: the run card\'s longest sub ' + wide(notes.map((n) => n.sub), sub.font) + ' px of ' + sub.w + ', head ' + wide(notes.map((n) => n.head), head.font) + ' px of ' + head.w);
}

/* ---------------- 10. words ---------------- */
function words() {
    const LATIN_OK = /CHECK CONTROL|BMW|iDrive/g;
    const all = [];
    AlertsDemo.STEPS.forEach((s) => ['head', 'title', 'sub'].forEach((k) => all.push(s.note[k])));
    Object.keys(BmwAlerts.WBK_TEXT).forEach((k) => all.push(BmwAlerts.WBK_TEXT[k]));
    const latin = all.filter((s) => /[A-Za-z]/.test(String(s).replace(LATIN_OK, '')));
    ok(!latin.length, '10: the cluster\'s texts are Russian (Latin only CHECK CONTROL, BMW, iDrive)', latin.join(', '));
    let PT = null;
    try { PT = require(path.join(SHARED, 'page_text.js')); } catch (e) { PT = null; }
    if (PT && PT.ALERT_STEPS) {
        const ids = AlertsDemo.STEPS.map((s) => s.id), en = ids.map((id) => PT.ALERT_STEPS[id]), ru = en.map((k) => PT.RU[k]);
        ok(en.every(Boolean) && ru.every(Boolean), '10: the page names every step, in English and Russian', J(ids.filter((id, i) => !en[i] || !ru[i])));
        ok(!en.concat(ru).some((s) => /check\s*control/i.test(String(s))), '10: the page never says "Check Control" (BMW messages)');
    } else ok(false, '10: page_text.js exports ALERT_STEPS');
    const NEW = [[/\.flat(Map)?\(/, 'flat'], [/Object\.fromEntries/, 'fromEntries'], [/\.finally\(/, 'finally'], [/\?\.|\?\?/, '?. / ??'], [/\.trim(Start|End)\(/, 'trimStart'], [/\bglobalThis\b/, 'globalThis'], [/\.at\(-?\d/, 'at()']];
    const bad = [];
    ['alerts_demo.js', 'bmw_alerts.js'].forEach((f) => {
        const src = fs.readFileSync(path.join(SHARED, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/.*$/gm, '$1').replace(/'(?:\\.|[^'\\\n])*'/g, "''");
        src.split('\n').forEach((ln, i) => NEW.forEach((n) => { if (n[0].test(ln)) bad.push(f + ':' + (i + 1) + ' ' + n[1]); }));
    });
    ok(!bad.length, '10: no library call newer than Node 8 in alerts_demo.js and bmw_alerts.js', bad.join(', '));
    const shared = APP_JSON.shared || [];
    ok(shared.indexOf('alerts_demo.js') >= 0 && shared.indexOf('bmw_alerts.js') >= 0, '10: app.json "shared" lists alerts_demo.js (else the build leaves it out)');
    const f = AlertsDemo.fixed;
    ok(f('collision').title === 'Машина впереди' && f('cc_red').red && f('cross_right').title === 'Поперечное движение справа' && f('off') === null && f('nonsense') === undefined,
        '10: the bench\'s fixed alerts (BENCH_FAKE_ALERT)');
}

/* ---------------- the run ---------------- */
/* ---------------- I3. the tyre card on two real drives ---------------- */
async function tyreCardDrives() {
    const w = await T.makeWorld({ name: 'tyre card, two drives', lang: 'ru', values: { c_byMode: false }, lever: 'D' });
    await settle(1100);
    const c = engOf(w, 'cluster');
    // the head unit's sleep as DriveSpan sees it: the wall clock and /proc/uptime move on, the monotonic clock stands
    let wallShift = 0, slept = 0;
    const t0 = clock.now();
    c.drive.now = () => Date.now() + wallShift;
    c.drive.uptime = () => (clock.now() - t0 + slept) / 1000 + 1000;
    const tk = ticking(c);
    ['FL', 'FR', 'RL', 'RR'].forEach((k) => { c.tyres.p[k] = 2.5; c.tyres.tgt[k] = 2.5; c.tyres.t[k] = 20; });
    c.tyres.p.FR = 2.1;
    let cards = 0, up = false, firstAt = null;
    const look = (ms) => { const on = drawn(c).head === 'ШИНЫ'; if (on && !up) { cards++; if (firstAt === null) firstAt = ms; } up = on; };
    const go = async (ms, kmh, r) => {
        for (let t = 0; t < ms; t += 100) {
            w.signals.feed('statusCarSpeed2', { speedVehicleCentreOfGravity: Math.round(kmh / 0.015625) });
            w.signals.feed('statusEngineSpeed2', { actualValueRPMEngineCrankshaft: Math.round(r / 0.25) });
            await settle(100);
            if (t % 500 === 0) look(t);
        }
    };
    await go(50000, 50, 2000);
    const early = [cards, c.driveSeq, Math.round(c.tripMs / 1000)];
    await go(40000, 50, 2000);
    const one = [cards, c.driveSeq, firstAt];
    ok(early[0] === 0 && early[1] === 1 && one[0] === 1 && one[1] === 1 && firstAt >= 9000 && firstAt <= 13000,
        'I3 the first real drive (DriveSpan on the car\'s rpm and speed): the card once, after its first minute of driving', J({ early, one }));
    // parked, the engine off, then an 8 h sleep
    await go(30000, 0, 0);
    wallShift += 8 * 3600000; slept += 8 * 3600000;
    await settle(2000);
    const asleep = [c.drive.on, c.driveSeq];
    cards = 0; up = false; firstAt = null;
    await go(50000, 50, 2000);
    const early2 = [cards, c.driveSeq];
    await go(40000, 50, 2000);
    ok(asleep[0] === false && asleep[1] === 1 && early2[0] === 0 && early2[1] === 2 && cards === 1 && c.driveSeq === 2,
        'I3 after an 8 h sleep, the next drive (driveSeq 2): nothing in its first minute, then the card once more', J({ asleep, early2, cards, seq: c.driveSeq }));
    tk.stop();
}

/* ---------------- I4. the run card and the tyre card in one drive ---------------- */
async function runThenTyres() {
    const w = await T.makeWorld({ name: 'I4 run card and tyres', lang: 'ru', values: { c_byMode: false } });
    await settle(1100);
    const c = engOf(w, 'cluster');
    const quiet = { info() {}, warn() {}, error(m) { console.log('info runs error: ' + m); } };
    const runs = new Runs({ settings: w.store, log: quiet, mono: () => clock.now() });
    runs.conditions = () => ({ mode: 'sport', gear: 1 });
    c.runs = runs;
    const tk = ticking(c);
    const feed = (kmh) => runs.sample({ speedVehicleCentreOfGravity: Math.round(kmh * 64) }, clock.now());
    const key = () => { const d = drawn(c); return d.box ? d.head + ' | ' + d.sub : ''; };
    const tone = () => ['record', 'run', ''].filter((x) => tonesAre(c, x)).join('/');
    // what the box shows, as it changes: [key, at, tone]
    const trace = [];
    const look = () => { const k = key(), last = trace[trace.length - 1]; if (!last || last.k !== k) trace.push({ k, at: clock.now(), tone: tone() }); };
    const tyresLow = (seq) => {
        ['FL', 'FR', 'RL', 'RR'].forEach((k) => { c.tyres.p[k] = 2.5; c.tyres.tgt[k] = 2.5; c.tyres.t[k] = 20; });
        c.tyres.p.FR = 2.3;
        c.driveSeq = seq; c.tripMs = 61000;
    };
    // a launch from standing to 105 km/h at 0.5 g; the tyres fall due once the run card shows
    const launch = async (onCard) => {
        for (let i = 0; i < 15; i++) { feed(0); await settle(100); }
        const t0 = clock.now();
        let fired = false;
        for (let i = 0; i < 80; i++) {
            feed(Math.min(105, (clock.now() - t0) / 1000 * 0.5 * 35.30394));
            await settle(100);
            look();
            if (!fired && /^РАЗГОН 0-100/.test(key())) { fired = true; onCard(); }
        }
        return fired;
    };
    // 1. the tyres due while the run card shows: they wait, then show whole in the literal amber
    const on1 = await launch(() => tyresLow(51));
    for (let i = 0; i < 160; i++) { feed(105); await settle(100); look(); }
    const run1 = trace.find((x) => /^РАЗГОН 0-100/.test(x.k)), i1 = trace.indexOf(run1);
    const tyre1 = trace.slice(i1 + 1).find((x) => /^ШИНЫ/.test(x.k)), it = trace.indexOf(tyre1), after1 = trace[it + 1];
    const runMs = tyre1 ? tyre1.at - run1.at : -1, tyreMs = tyre1 && after1 ? after1.at - tyre1.at : -1;
    ok(on1 && run1 && run1.tone === 'run' && tyre1 && trace.slice(i1 + 1, it).every((x) => !x.k || /^РАЗГОН/.test(x.k)) && runMs >= Runs.CARD_MS - 200 && runMs <= Runs.CARD_MS + 1200 &&
        tyre1.tone === '' && tyreMs >= 7800 && tyreMs <= 8300 && after1 && after1.k === '',
        'I4 one drive: the run card (6 s, the theme\'s line, a neutral header), the tyres\' due under it waits, then shows whole (8 s) in the box\'s own amber',
        J(trace.map((x) => [x.k, x.at - (run1 ? run1.at : 0), x.tone])));
    // 2. a real BMW warning over a run card with the tyres due: it covers both; after it, the tyres' card whole
    trace.length = 0;
    const on2 = await launch(() => { tyresLow(52); c.alerts.cc(ccMsg(40)); });
    for (let i = 0; i < 60; i++) { feed(105); await settle(100); look(); }
    const under = trace.slice(trace.findIndex((x) => /^CHECK CONTROL/.test(x.k)));
    const bmwOnly = under.length > 0 && under.every((x) => /^CHECK CONTROL/.test(x.k) && x.tone === '');
    c.alerts.cc(ccMsg(0));
    trace.length = 0;
    for (let i = 0; i < 120; i++) { feed(105); await settle(100); look(); }
    const tyre2 = trace.find((x) => /^ШИНЫ/.test(x.k)), after2 = trace[trace.indexOf(tyre2) + 1];
    const tyreMs2 = tyre2 && after2 ? after2.at - tyre2.at : -1;
    ok(on2 && bmwOnly && tyre2 && tyre2.tone === '' && tyreMs2 >= 7800 && tyreMs2 <= 8300 && !trace.some((x) => /^РАЗГОН/.test(x.k)),
        'I4 a BMW warning over the run card with the tyres due: only the warning, the box\'s own colours; after it, the tyres\' card whole (8 s), the run card over by then',
        J({ under: under.map((x) => [x.k, x.tone]).slice(0, 3), after: trace.map((x) => [x.k, x.tone, x.at - trace[0].at]) }));
    tk.stop();
    runs.stop();
}

/* ---------------- 14. (0.33.0) the speed camera in the box ---------------- */
const camSt = (cam, sec, speed) => ({ v: 1, seq: 1, on: true, cam: cam || null, sec: sec || null, speed: speed === undefined ? 50 : speed });
const CAM = { kind: 'fixed', phase: 'ahead', m: 300, warn: 500, len: 0, drS: 0, lim: 60, q: 2, dir: true, unofficial: false, cc: 'RS' };
const SEC = { phase: 'in', avg: 120, lim: 130, left: 3000, len: 7000, unofficial: false, corridor: null, ticket: false, sinceS: 60 };
async function camsBox() {
    const w = await T.makeWorld({ name: 'cams box', lang: 'ru', lever: 'D', values: { c_byMode: false } });
    await settle(1100);
    const c = engOf(w, 'cluster');
    if (!w.cams) { ok(false, '14: the world has the cameras (page_check.js camsWorld)'); return; }
    const tk = ticking(c);
    // the order: the camera last
    w.cams.svc.st = camSt(CAM);
    await settle(400);
    const cam = drawn(c);
    c.alerts.cc(ccMsg(40)); await settle(300);
    const bmw = drawn(c);
    c.alerts.cc(ccMsg(0)); await settle(3500);
    w.store.set('c_bmwAlerts', false); await settle(400);
    const offCam = drawn(c);
    c.alerts.cc(ccMsg(41)); await settle(300);
    const offBmw = drawn(c);
    c.alerts.cc(ccMsg(0)); w.store.set('c_bmwAlerts', true); await settle(3500);
    ok(cam.head === 'КАМЕРА СКОРОСТИ' && cam.title === '300 м' && bmw.head === 'CHECK CONTROL' && offCam.head === 'КАМЕРА СКОРОСТИ' && !offBmw.box,
        '14: a camera ahead in the box; a BMW message over it; «Предупреждения BMW внутри темы» off: the camera still, and nothing over a BMW message then', J([cam, bmw, offCam, offBmw]));
    // the tyres' card: under a section it shows (K-8)
    const set = (p, tgt, t) => { ['FL', 'FR', 'RL', 'RR'].forEach((k) => { c.tyres.p[k] = 2.5; c.tyres.tgt[k] = tgt; c.tyres.t[k] = t; }); c.tyres.p.FR = p; };
    set(2.1, 2.5, 20);
    w.cams.svc.st = camSt(null, SEC, 140);
    c.driveSeq = 21; c.tripMs = 50000;
    await settle(2200);
    const sec50 = drawn(c);
    c.tripMs = 61000;
    await settle(1100);
    const tyre = drawn(c);
    await settle(6500);
    const tyre7 = drawn(c);
    await settle(2000);
    const back = drawn(c);
    ok(sec50.head === 'СРЕДНЯЯ СКОРОСТЬ' && tyre.head === 'ШИНЫ' && tyre7.head === 'ШИНЫ' && back.head === 'СРЕДНЯЯ СКОРОСТЬ',
        '14: under a section the tyres\' card shows at about 60 s of the drive and takes the box for its 8 s, then the section again (K-8, SV12)', J([sec50.head, tyre.head, tyre7.head, back.head]));
    // a camera ahead from 50 to 75 s: the card after it
    c.driveSeq = 22; c.tripMs = 50000;
    w.cams.svc.st = camSt(CAM);
    await settle(1100);
    c.tripMs = 61000;
    await settle(14000);
    const held = drawn(c);
    w.cams.svc.st = camSt(null);
    await settle(1600);
    const after = drawn(c);
    ok(held.head === 'КАМЕРА СКОРОСТИ' && after.head === 'ШИНЫ', '14: a camera ahead from 50 to 75 s: the tyres\' card waits for it and starts after it (SM3)', J([held.head, after.head]));
    await settle(9000);
    tk.stop();
    // the cameras' show and BMW's: one at a time
    const w2 = await T.makeWorld({ name: 'cams shows', lang: 'ru', lever: 'P' });
    await settle(1100);
    const c2 = engOf(w2, 'cluster');
    c2.demo.real.live.speed = 0;
    const a1 = c2.playAlertsDemo(0); await settle(500);
    const a2 = c2.playCamsDemo(0); await settle(500);
    const both1 = [c2.alertsDemoPlaying(), c2.camsDemoPlaying(), c2.alerts.now() && c2.alerts.now().kind];
    c2.playAlertsDemo(0); await settle(500);
    const both2 = [c2.alertsDemoPlaying(), c2.camsDemoPlaying(), c2.alerts.now() && c2.alerts.now().kind];
    c2.stopAlertsDemo();
    ok(a1 && a2 && J(both1) === J([false, true, 'cam']) && J(both2) === J([true, false, 'collision']), '14: «Показать на приборке» and «Показать уведомления BMW»: one at a time, each stops the other', J([both1, both2]));
}

async function main() {
    const t0 = Date.now();
    table();
    await checkControl();
    script();
    await course();
    await engines();
    await themes();
    words();
    await mapDimThemes();
    await tyreCard();
    await tyreCardDrives();
    await runCard();
    await runThenTyres();
    await camsBox();
    console.log('\n' + passed + ' ok, ' + failed + ' failed');
    void t0;
    process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e && e.stack || e); process.exit(2); });
