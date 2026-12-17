'use strict';
/**
 * page_checks.js - More > Checks (ui_spec 3.5, P10): one-off experiments and data for the developer, and its two
 * views, Calibration and Developer details. Views as in page_views.js ({ title, hint, draw, open, leave }).
 *
 *   A  the CarPlay map mirror helper (Store tool cat-clusters-mirror, mirror_probe.js): its 3-minute stream test, the
 *      helper's own lines for a photo. Its task (T1) leaves the main screen when a test has finished, or "Do not remind me".
 *      The test runs again whenever the helper is not busy ("Run again" once one finished: a spoilt run, a new helper).
 *   B  the HUD slot probe (hud_probe.js over the HUD engine's cluster-render connection): step by step, parked in P only,
 *      Stop always; asks once before the first step that the cluster and the HUD may restart. Leaving the view (Back,
 *      the controller, the app closing) stops it. A step that did not come to an answer (stopped, the car moved, no
 *      link, a scene in use...) is repeated by the main button ("Repeat step"), or left for later ("Skip step"); after the
 *      last step the main button goes to the first one still to do. Its task (T2) goes when every step came to an
 *      answer, or "Do not remind me".
 *   Calibration: the test pictures (grid, map window; grid, HUD window) on either display. Turning one on keeps the
 *      display's own theme keys in checks.json; "Remove calibration" puts them back, and so does leaving it on the page
 *      another way (the arrows, the gallery, the switch, page.js uncal()).
 *   Developer details: the engines' status lines, the drive mode check, the warnings' and media checks, the map, the
 *      HUD's pixels and hello, the car's clock (car_clock.js diag), the trip recorder's line (page_recorder.js devLine), the
 *      page's language, the version.
 *      18 px, Latin is fine here.
 * Plain Node 8 (the car's 8.16.2).
 */
const PT = require('./page_text');
const HudProbe = require('./hud_probe');

const L = PT.L;
const X = 292, X1 = 1584, BW = X1 - X;
const C = { text: '#eef2f8', dim: '#8a96a8', label: '#7d899c', blueHi: '#5aa2ff', amber: '#f0a830', live: '#7fd3a0', dev: '#9aa6b8' };
const MIRROR_MS = 180000;

/** The HUD probe, made once (it listens on the HUD engine's connection). */
function probeOf(p) {
    const h = p.E.hud && p.E.hud.hud;
    if (!h || !h.client) return null;
    if (!p.probe) {
        p.probe = new HudProbe(h, p.ctx.log);
        p.probe.onChange(() => p.kick());
        p.probe.onDone(() => p.status.mark('probeDone'));
    }
    return p.probe;
}

/* ---------------- P10 Checks ---------------- */
const checks = {
    title: () => L('Checks'),
    hint: () => L('One-off experiments and data for the developer. You do not need to come here in everyday life.'),
    open(p) { const pr = probeOf(p); if (pr) pr.prepare(); },
    leave(p) { if (p.probe) p.probe.stop(); },
    draw(p, cv, v, bottom) {
        const cw = (BW - 16) / 2, bx = X + cw + 16;
        mirrorBlock(p, cv, X, cw);
        probeBlock(p, cv, bx, cw);
        // in block A's column: block B may take two rows of buttons down to here
        p.button(cv, X, 484, 260, 64, L('Calibration'), () => p.open({ v: 'calibration' }), 'open:calibration', { size: 24 });
        p.button(cv, X + 276, 484, cw - 276, 64, L('Developer details'), () => p.open({ v: 'details' }), 'open:details', { size: 24 });
    },
};

/** A: the CarPlay map mirror helper. */
function mirrorBlock(p, cv, x, w) {
    p.label(cv, x, 78, L('CARPLAY MAP MIRROR · ONCE'), w);
    let y = 112;
    [L('1. Open the map in CarPlay on the centre screen.'), L('2. Press Start and touch nothing for 3 minutes.'), L('3. Take a photo of this screen.')].forEach((s) => {
        y = p.note(cv, x, y, s, w, { color: C.text, lines: 2 });
    });
    const m = p.status.mirror(), mp = mirrorMod();
    const asked = p.status.get('mirrorAskedAt'), askedMs = asked ? Date.now() - Date.parse(asked) : Infinity;
    const done = !!(p.status.get('mirrorDone') || m.finished) && !m.busy;
    // the helper is there (its status read, or unreadable for another reason than its absence: it may be writing it)
    const there = !!mp && (!!m.s || (m.err && m.err !== 'ENOENT' && m.err !== 'missing'));
    let text;
    if (m.busy) {
        const left = askedMs < MIRROR_MS + 60000 ? Math.max(0, MIRROR_MS - askedMs) : 0;
        text = left ? L('Running… {0}', Math.floor(left / 60000) + ':' + ('0' + Math.floor(left / 1000) % 60).slice(-2)) : L('Running… {0}', '');
    } else text = done ? L('Run again') : L('Start');
    const by = y + 6;
    p.button(cv, x, by, 260, 64, text.replace(/\s+$/, ''), () => {
        if (!mp) return;
        p.mirrorMsg = { key: 'asking', at: Date.now() };
        p.status.mark('mirrorAskedAt');
        mp.request({ op: 'probe' }, (err) => {
            p.mirrorMsg = err ? { key: 'error', arg: err.message, at: Date.now() } : { key: 'running', at: Date.now() };
            p.kick();
        });
        p.kick();
    }, 'test:mirror', { primary: !m.busy && !done, disabled: m.busy || !there });
    // the answer: the button's for a minute, else what the helper's status says
    const msg = p.mirrorMsg && Date.now() - p.mirrorMsg.at < 60000 ? p.mirrorMsg : null;
    let ans = '', col = C.text;
    if (!m.s && m.err === 'ENOENT') { ans = L('Helper not installed: Store › Cat Clusters CarPlay mirror, then restart'); col = C.amber; }
    else if (msg && msg.key === 'error') { ans = L('Helper error: {0}', msg.arg); col = C.amber; }
    else if (msg && msg.key === 'asking') ans = L('Asking the helper…');
    else if (m.busy || (msg && msg.key === 'running')) ans = L('Check running: do not close the CarPlay map');
    else if (done) { ans = L('Test done'); col = C.live; }
    p.note(cv, x + 276, by + 26, ans, w - 276, { color: col, lines: 2 });
    // the helper's own lines, for the photo (Latin, as the helper writes them; "status unreadable (...)" when its file
    // cannot be read); none while it is not installed (the answer says so)
    y = by + 92;
    const out = [];
    (there ? mp.lines() : []).forEach((s) => p.wrap(cv, s, 18, w).forEach((t, k) => out.push(k ? '  ' + t : t)));
    out.slice(0, 6).forEach((s, i) => p.tx(cv, s, x, y + i * 22, 18, C.label, { maxW: w, min: 18 }));
    if (!p.status.get('mirrorDone') && !p.status.get('mirrorNoRemind') && m.s) {
        p.button(cv, x, 420, 260, 56, L('Do not remind me'), () => p.status.mark('mirrorNoRemind'), 'mirror:noremind', { size: 22 });
    }
    if (m.busy && !p._mirrorTimer) p._mirrorTimer = setTimeout(() => { p._mirrorTimer = null; p.kick(); }, 1000);
}
function mirrorMod() { try { return require('./mirror_probe'); } catch (e) { return null; } }

/** B: the HUD slot probe. */
function probeBlock(p, cv, x, w) {
    p.label(cv, x, 78, L('PLACE ON THE HUD ABOVE THE SPEED · EXPERIMENT'), w);
    let y = 112;
    // what the run needs first (probe_design 4): BMW's route takes slot 0x350, Maps on cluster the scene ids 0x010004f0/f1
    [L('Parked only, lever in P, no BMW route, Maps on cluster closed.'),
        L('At each step a mark shows on the HUD for 15 s: can you see it above BMW\'s speed? Take a photo of the HUD.'),
        L('If the cluster or HUD blinks, press Stop: everything comes back by itself.')].forEach((s) => { y = p.note(cv, x, y, s, w, { lines: 2 }); });
    const pr = probeOf(p);
    // no probe object: the HUD engine did not start (or has no cluster-render connection)
    const st = pr ? pr.state() : { avail: false, blocked: 'nohud', step: 0, total: 0, status: 'ready' };
    y = Math.max(y + 10, 292);
    const stepText = st.step ? L('Step {0} of {1}', st.step, st.total) : L('Step {0} of {1}', 1, st.total || 1);
    const sw = p.tx(cv, stepText, x, y, 28, '#ffffff', { font: 'bold', maxW: w / 2 });
    if (st.slot) p.tx(cv, L('slot {0} · scene {1}', st.slot, st.scene), x + sw + 16, y - 2, 20, C.dim, { maxW: w - sw - 16, min: 20 });
    // the status line: what blocks first, then the step's own (two lines at most: an action for the driver may need them)
    let line, col = C.text;
    if (st.blocked === 'nohud') { line = L('HUD did not start: see Developer details'); col = C.amber; }
    else if (st.blocked === 'nofw') { line = L('Cluster renderer needs an update'); col = C.amber; }
    else if (st.status === 'gone') { line = L('The cluster or HUD restarted: the experiment stopped'); col = C.amber; }
    else if (st.blocked === 'off') {
        line = st.off ? L('Step refused: {0}', PT.probeWhy(st.off)) : L('Experiments are off in Cluster renderer: until it restarts');
        col = C.amber;
    } else if (st.blocked === 'wait') line = L('Connecting to Cluster renderer…');
    else if (st.blocked === 'notP' || st.blocked === 'moving') { line = L('Put the lever in P and stop'); col = C.amber; }
    else {
        line = statusText(st);
        if (st.need || (st.status === 'wait' && waitActs(st.why))) col = C.amber;
    }
    if (!line && st.blocked) line = L('Put the lever in P and stop');
    const lines = p.wrap(cv, line || '', 22, w).slice(0, 2);
    lines.forEach((s, i) => p.tx(cv, s, x, y + 38 + i * 28, 22, col, { maxW: w }));
    const can = !!pr && !st.blocked;
    const by = y + 56 + (lines.length - 1) * 28;
    p.button(cv, x, by, 200, 64, L('Previous'), () => pr && pr.prev(), 'probe:prev', { disabled: !can || st.step <= 1 });
    // the main button: the next step, this one again (it came to no answer), the first one still to do, or from the start
    const main = st.action === 'repeat' ? L('Repeat step') : st.action === 'goto' ? L('Go to step {0}', st.gotoStep)
        : st.action === 'restart' ? L('Start again') : L('Next');
    p.button(cv, x + 216, by, 200, 64, main, () => {
        if (!pr) return;
        if (pr.asked) { pr.next(); return; }
        p.ask({
            title: L('HUD experiment'), lines: [L('The cluster and HUD may restart for a few seconds. Only parked, lever in P.')],
            yes: L('Go on'), no: L('Cancel'), run: () => { pr.asked = true; pr.next(); },
        });
    }, 'probe:next', { primary: true, disabled: !can });
    p.button(cv, x + 432, by, 200, 64, L('Stop'), () => { if (pr) pr.stop(); p.kick(); }, 'probe:stop', { color: '#c0392b', primary: !!(st.running) });
    let bx = x;
    if (can && st.canSkip) { p.button(cv, x, by + 72, 260, 56, L('Skip step'), () => pr.skip(), 'probe:skip', { size: 22 }); bx += 276; }
    if (!p.status.get('probeDone') && !p.status.get('probeNoRemind') && st.avail) {
        p.button(cv, bx, by + 72, 260, 56, L('Do not remind me'), () => p.status.mark('probeNoRemind'), 'probe:noremind', { size: 22 });
    }
}
/** A wait the driver can end (BMW's own picture or message in the way). */
function waitActs(why) { return /not probed while it does|parked behind|pop-up/.test(String(why || '')); }
/** While a "for now" refusal is asked again: what it waits for, and what the driver can do about it. */
function waitText(why) {
    const w = String(why || '');
    if (/not probed while it does|parked behind/.test(w)) return L('Waiting: BMW shows its own picture there (a route or a list). Close it: the step starts by itself');
    if (/pop-up/.test(w)) return L('Waiting: close BMW\'s message on the HUD, the step starts by itself');
    if (/not connected|disconnected/.test(w)) return L('Waiting for the link to Cluster renderer…');
    if (/target hud is not shown|no visible layer/.test(w)) return L('Waiting for the HUD to show…');
    if (/display service is not up/.test(w)) return L('Waiting for the cluster to start…');
    if (/heartbeat/.test(w)) return L('Waiting for the cluster to answer…');
    if (/which is in use/.test(w)) return L('Waiting for the scene to be free…');
    return L('Waiting for the HUD, trying again…');
}
/** A step that ended on a scene another target holds: what the driver does, then "Repeat step". */
const NEED = {
    theme: () => L('The cluster theme holds this scene: turn it off on the main screen, then press Repeat step'),
    maps: () => L('Maps on cluster holds this scene: close it, then press Repeat step'),
    scene: () => L('This scene is in use now: press Repeat step later'),
};
function statusText(st) {
    const s = Math.ceil(st.leftMs / 1000);
    // after the last step: the ones still to do
    const left = st.action === 'goto' && st.left && st.left.length ? st.left.join(', ') : '';
    switch (st.status) {
        case 'ready': return L('Ready to start');
        case 'prep': case 'moving': return L('Moving the HUD…');
        case 'wait': return waitText(st.why);
        case 'shown': return L('Mark on the HUD · {0} s left', s);
        case 'stepDone': return left ? L('Step done. Steps left: {0}', left) : L('Step done: press Next');
        case 'refused':
            if (st.need && NEED[st.need]) return NEED[st.need]();
            return L('Step refused: {0}', PT.probeWhy(st.why)) + (left ? ' · ' + L('steps left: {0}', left) : '');
        // the step ended with nothing on the HUD (0.28.0): said so, and why; one still to do has "Повторить шаг"
        case 'notShown': return L('Step not shown: {0}', PT.probeWhy(st.why)) + (left ? ' · ' + L('steps left: {0}', left) : '');
        case 'stopped': return st.action === 'repeat' ? L('Stopped: press Repeat step') : L('Stopped');
        case 'done': return L('All steps done, thank you!');
        default: return '';
    }
}

/* ---------------- Calibration ---------------- */
const CAL = [
    ['cluster', 'grid', () => L('Grid on the cluster')],
    ['cluster', 'mapcal', () => L('Map window on the cluster')],
    ['hud', 'grid', () => L('Grid on the HUD')],
    ['hud', 'wincal', () => L('HUD window')],
];
const calibration = {
    title: () => L('Calibration'),
    hint: () => L('Test pictures for the photos on the car. Remove them when done.'),
    draw(p, cv) {
        const items = CAL.filter((c) => p.E[c[0]] && p.E[c[0]].hud && hasLayout(p, p.E[c[0]], c[1])).map((c) => {
            const e = p.E[c[0]], on = p.get(e, 'byMode') !== true && p.get(e, 'on') !== false && p.get(e, 'hudLayout') === c[1];
            return { text: c[2](), on, run: () => calOn(p, e, c[1]), key: 'cal:' + c[0] + ':' + c[1] };
        });
        let x = X, y = 64;
        items.forEach((it) => {
            const w = cv.textWidth(it.text, 22, { font: 'bold', literal: true }) + 36;
            if (x + w > X1) { x = X; y += 64; }
            x = p.chips(cv, x, y, [it]);
        });
        const prev = p.status.get('calPrev') || {};
        p.button(cv, X, y + 84, 360, 64, L('Remove calibration'), () => calOff(p), 'cal:off', { disabled: !Object.keys(prev).length && !items.some((i) => i.on) });
    },
};
function hasLayout(p, e, name) { return !!((p.item(e, 'hudLayout') || {}).options || []).find((o) => o[0] === name); }
const CALS = ['grid', 'mapcal', 'wincal'];
const inCal = (p, e) => CALS.indexOf(p.get(e, 'hudLayout')) >= 0;
/** One calibration on: the display's own theme keys kept (once for a run of calibrations; afresh when it is not in one
 *  now, it was left another way), then its picture alone. */
function calOn(p, e, name) {
    const prev = Object.assign({}, p.status.get('calPrev') || {});
    if (!prev[e.id] || !inCal(p, e) || p.get(e, 'byMode') === true) {
        const lay = p.get(e, 'hudLayout');
        prev[e.id] = { on: p.get(e, 'on'), byMode: p.get(e, 'byMode'), hudLayout: CALS.indexOf(lay) < 0 ? lay : (p.item(e, 'hudLayout') || {}).default };
    }
    p.status.mark('calPrev', prev);
    p.set(e, 'byMode', false);
    p.set(e, 'hudLayout', name);
    p.set(e, 'on', true);
}
/** All calibrations off: each display still in one gets its theme keys back as they were (one left another way keeps
 *  what was chosen since: page.js uncal() put them back then). */
function calOff(p) {
    const prev = p.status.get('calPrev') || {};
    Object.keys(prev).forEach((id) => {
        const e = p.E[id], k = prev[id];
        if (!e || !inCal(p, e)) return;
        if (k.hudLayout !== undefined) p.set(e, 'hudLayout', k.hudLayout);
        if (k.byMode !== undefined) p.set(e, 'byMode', k.byMode);
        if (k.on !== undefined) p.set(e, 'on', k.on);
    });
    // a calibration turned on another way (the settings list), or kept from before: back to the display's default theme
    ['cluster', 'hud'].forEach((id) => {
        const e = p.E[id];
        if (e && inCal(p, e)) p.set(e, 'hudLayout', (p.item(e, 'hudLayout') || {}).default);
    });
    p.status.mark('calPrev', null);
}

/* ---------------- Developer details ---------------- */
const details = {
    title: () => L('Developer details'),
    hint: () => '',
    draw(p, cv, v, bottom) {
        const lines = [];
        let i18n = null;
        try { i18n = require('./kit/i18n'); } catch (e) { i18n = null; }
        p.order.forEach((id) => {
            const e = p.E[id], h = e.hud;
            if (!h) { lines.push(id + ': failed to start (see the log)'); return; }
            lines.push(h.lastStatus || (id + ': no status yet'));
            if (h.client) lines.push('  hello: ' + (h.client.backend || '-') + ' ' + (h.client.targets || '-') + (id === 'hud' ? ' · hud_probe ' + (h.client.hudProbes ? 1 : h.client.hudProbeKnown ? 0 : 'none') + (h.client.hudProbeRange ? ' ' + h.client.hudProbeRange : '') : ''));
        });
        const c = p.E.cluster && p.E.cluster.hud, h = p.E.hud && p.E.hud.hud, any = c || h;
        if (any && any.modeDiagLines) any.modeDiagLines((p.any().cfg && p.any().cfg.modeCheck) || ['HMI', 'MDrive', 'Engine', 'Sport2']).forEach((s) => lines.push(s));
        if (c && c.alertsDiagLine && c.alertsDiagLine()) lines.push(c.alertsDiagLine());
        if (any && any.mediaDiagLine && any.mediaDiagLine()) lines.push(any.mediaDiagLine());
        if (c && c.waze) {
            // Maps on cluster's own word on the HUD map (0.16.10: why it is not shown, and its reason), when its status has one
            const hm = c.waze.hudInfo ? c.waze.hudInfo() : null;
            lines.push('Waze: ' + c.waze.info().text + (hm ? ' · HUD map: ' + hm.state + (hm.why && hm.why !== hm.state ? ' ' + hm.why : '') + (hm.reason ? ' (' + hm.reason + ')' : '') : ''));
        }
        if (h && h.placeInfo) {
            const pi = h.placeInfo(), sz = pi.size || [800, 480];
            lines.push('HUD place: x ' + (pi.setX || 0) + ' y ' + (pi.setY || 0) + ' (' + pi.x + ', ' + pi.y + ' px on the ' + sz[0] + ' x ' + sz[1] + ' HUD), ' + Math.round((pi.scale || 1) * 100) + ' %' + (pi.estimated ? ', window estimated' : ''));
        }
        if (p.probe) { const st = p.probe.state(); lines.push('HUD probe: step ' + st.step + '/' + st.total + ' ' + st.status + (st.why ? ' (' + st.why + ')' : '') + (st.range ? ' · range ' + st.range : '')); }
        // the car's clock (car_clock.js diag: offsets and zone codes only)
        if (p.clock && typeof p.clock.diag === 'function') { try { lines.push(p.clock.diag()); } catch (e) { lines.push('Clock: ' + e.message); } } else lines.push('Clock: none (car_clock.js did not start)');
        // the trip recorder (page_recorder.js devLine: never its key, the server or a position)
        if (p.recPage && p.recPage.devLine) { try { lines.push(p.recPage.devLine(p)); } catch (e) { lines.push('Recorder: ' + e.message); } } else lines.push('Recorder: page_recorder.js did not load (see the log)');
        if (i18n && i18n.languageInfo) { const li = i18n.languageInfo(); lines.push('UI language: ' + li.language + (li.hmi ? ' (HMI ' + li.hmi + ')' : '') + (li.forced ? ', fixed by Page language' : '')); }
        lines.push('Cat Clusters ' + ((p.ctx.spec && p.ctx.spec.version) || ''));
        let y = 78;
        const out = [];
        lines.forEach((s) => p.wrap(cv, s, 18, BW).forEach((t, k) => out.push(k ? '    ' + t : t)));
        out.forEach((s) => { if (y > bottom - 8) return; p.tx(cv, s, X, y, 18, C.dev, { maxW: BW, min: 18 }); y += 23; });
    },
};

/* ---------------- More's tiles 10-11 ---------------- */
function tiles(p) {
    const n = p.status.pending();
    return [
        { id: 'checks', icon: 'tick', title: L('Checks'), value: n ? L('waiting: {0}', n) : L('CarPlay mirror') + ' · ' + L('place on the HUD'), warn: n > 0, run: () => p.open({ v: 'checks' }) },
        { id: 'all', icon: 'list', title: L('All settings as a list'), value: L('every setting in one list'), run: () => { if (p.ctx.openSettings) p.ctx.openSettings(); } },
    ];
}

const VIEWS = { checks, calibration, details };
module.exports = { VIEWS, tiles, statusText };
