'use strict';
/**
 * fake-waze.js - a stand-in for waze-on-cluster (Maps on cluster) on the Mac bench, to test shared/waze.js ("Show
 * Waze map inside the theme") and, with --patch, the «Карта» section (shared/woc_ctl.js, page_map.js;
 * docs/CONTROL.md). It writes <dir>/status.json once a second like the real render ({ state, target, ... }, 0644, by
 * rename) and listens on <dir>/ctl.sock for its newline JSON commands, logging each one. Like the real control socket
 * it has one owner: with --busy N the first N connections get the "busy" status and are closed.
 *
 *   node bench/fake-waze.js bench/.data/waze [--state showing|idle] [--target map|panel] [--busy N]
 *        [--patch [--state original|patched|pending|busy|error] [--own] [--possible 0|1] [--left N]] [--hud-cam <state>] [--route]
 *   kill -USR1 <pid>   flips the state between showing and idle (the phone's map coming and going)
 *   kill -USR2 <pid>   (0.34) a route starts, or ends: the navigation guides or not (for «Карта на HUD: Только с маршрутом»)
 *   then run the bench with WAZE_STATUS=<dir>/status.json WAZE_CTL=<dir>/ctl.sock (and WOC_PATCH=<dir>/patch.sock,
 *   WOC_PENDING=<dir>/activation-pending with --patch; the bench's server sets them itself)
 * --state takes either the render's state (showing, idle) or, with --patch, patchd's (original, patched, pending,
 * busy, error): the two sets do not overlap, so one may come twice.
 * The render's commands change its status as the real one does (cluster, hud on / off, the HUD map's size, place and
 * "keep shown", turn_card's hud, guide, mirror's mode, crop, zoom, shift and fps), and every status carries the map's
 * fields (cluster, hud, hud_why, hud_width_pct, ... and the copy's mirror* fields). <dir>/extra.json, when there, is
 * laid over each status line (the Studio's scenario "woc": bench/scenarios/map_lost.json says hud_why stream_lost).
 * Hosting (waze-on-cluster 0.14.5): with BENCH_HOST_LAYERS=1 the bench writes <dir>/hosted (1 or 0) as cluster-render's
 * "host" event says, and the status says "hosted": 1 while it is 1, as the real tool does once its map is in a theme.
 * The next turn (the 2026-12-15 render's "turn", "turn_exit_deg", "turn_dist", "turn_src", "turn_age_ms"): from
 * <dir>/turn.json { turn, exit_deg, from (m), since (ms), src } (bench/fake-nav.js "woc" writes it), the distance
 * counting down 10 m a second, confirmed every write (age 150 ms); none without the file ("none", -1).
 * 0.34, Maps on cluster 0.19's «Карта на HUD» (docs/CONTROL.md §5a): every status has "hud_map_when" ("always", or
 * "route" with --route or after {"cmd":"hud_map","when":"route"}). With "route" and the HUD on, a gate of the bench's own,
 * written from the protocol's promises (not from the render's code): no route, nothing on the HUD (hud_why no_route,
 * hud_state off, hud_card no_map, hud_cam absent); a route started (SIGUSR2): route_soon for SOON_MS, then the map;
 * the route over (SIGUSR2): the map HOLD_MS more, then no_route; a gate change writes the status at once. Switched to
 * "route" while a route runs and the map shows: the map stays; back to "always": the map at once.
 * --patch: <dir>/patch.sock, a stand-in patchd (any number of clients): its last log line and, 50 ms later, its status
 * at each connection; every line it gets goes to this log; it answers as patchd 0.17 does: the five map settings 500 ms
 * after the last (refused "profile" with --own), apply and revert (busy, then done after 1 s), reboot (refused: a bench
 * does not restart), carplay-restart (its checks of the asker's word, the 2 min spacing and the 5 a boot, then
 * "restarting" and "done" after 1 s; --possible 0: blocked), status (its status again). --state pending also writes
 * <dir>/activation-pending (without a boot id: in effect). Bench only; never on the car.
 */
const fs = require('fs');
const net = require('net');
const path = require('path');

const args = process.argv.slice(2);
const dir = path.resolve(args[0] || 'bench/.data/waze');
const opt = (k, d) => { const i = args.indexOf('--' + k); return i > 0 ? args[i + 1] : d; };
const all = (k) => args.map((a, i) => (a === '--' + k ? args[i + 1] : null)).filter((v) => v != null);
const flag = (k) => args.indexOf('--' + k) > 0;
const PATCH_STATES = ['original', 'patched', 'pending', 'busy', 'error'];
const states = all('state');
let state = states.filter((s) => PATCH_STATES.indexOf(s) < 0).pop() || 'showing', target = opt('target', 'map'), busyLeft = Number(opt('busy', 0));
const withPatch = flag('patch');
const patchState = states.filter((s) => PATCH_STATES.indexOf(s) >= 0).pop() || 'patched';
const log = (s) => console.log(new Date().toISOString().slice(11, 19) + ' fake-waze: ' + s);

fs.mkdirSync(dir, { recursive: true });
const sockPath = path.join(dir, 'ctl.sock'), statusPath = path.join(dir, 'status.json');
try { fs.unlinkSync(sockPath); } catch (e) { /* none */ }

// the render's map fields (its control socket changes them, as the real render does)
// --hud-cam <state> (0.33.0): woc 0.18's word on the speed camera under its HUD arrow (on, none, stale, absent, bad, no_map,
// no_room); without it the field is left out, as woc 0.17 does
const hudCam = opt('hud-cam', null);
const map = {
    cluster: 1, hud: 1, hud_state: 'showing', hud_why: '', hud_reason: '', hud_width_pct: 57, hud_max_pct: 100, hud_x: 0, hud_y: 0, hud_width_asked: 0,
    hud_x_asked: 0, hud_y_asked: 0, hud_keep_shown: 0, turn_card: 'off', hud_turn_card: 1, hud_card: 'no_route', hide_bmw_guidance: 0, guide_disabled: 0,
    source: 'phone', mirror: 'off', mirror_state: 'off', mirror_why: '', mirror_screen: 'carplay', mirror_crop: 'map', mirror_crop_now: '', mirror_rect: '',
    mirror_zoom: 0, mirror_dx: 0, mirror_dy: 0, mirror_fps: 10, mirror_rate: 0, mirror_test_min: 0, mirror_retry_s: 0, mirror_detail: '',
};

if (hudCam) map.hud_cam = String(hudCam);

// 0.34: the HUD map always or only with a route, and the bench's stand-in gate (see the header)
const SOON_MS = 3000, HOLD_MS = 30000;
let hudWhen = flag('route') ? 'route' : 'always';
let routing = false;                   // the navigation guides (SIGUSR2 flips it)
let gate = 'off', gateAt = Date.now();  // off (not in route, or the HUD off), none, soon, on, hold
let wasUp = false;                     // the HUD map was up at the last look (a switch to route keeps it)
/** The gate's next state now; true when it changed. */
function gateTick() {
    const before = gate, now = Date.now();
    if (hudWhen !== 'route' || map.hud !== 1) gate = 'off';
    else if (gate === 'off') gate = routing ? (wasUp ? 'on' : 'soon') : 'none';
    else if (gate === 'none' && routing) gate = 'soon';
    else if (gate === 'soon' && !routing) gate = 'none';
    else if (gate === 'soon' && now - gateAt >= SOON_MS) gate = 'on';
    else if (gate === 'on' && !routing) gate = 'hold';
    else if (gate === 'hold' && routing) gate = 'on';
    else if (gate === 'hold' && now - gateAt >= HOLD_MS) gate = 'none';
    if (gate !== before) { gateAt = now; log('HUD map gate: ' + before + ' -> ' + gate + (routing ? ' (a route runs)' : ' (no route)')); }
    wasUp = map.hud === 1 && (gate === 'off' ? hudWhen !== 'route' : gate === 'on' || gate === 'hold');
    return gate !== before;
}
/** The map's fields as the gate has them: shut (none, soon) says why, with nothing of the map's on the HUD. */
function gated(s) {
    s.hud_map_when = hudWhen;
    if (gate === 'none' || gate === 'soon') {
        Object.assign(s, { hud_state: 'off', hud_why: gate === 'soon' ? 'route_soon' : 'no_route', hud_reason: gate === 'soon' ? 'bench: a route, the map in a moment' : 'bench: no route',
            hud_card: map.hud_turn_card ? 'no_map' : 'off', hud_cam: 'absent' });
    }
    return s;
}
function hosted() { try { return fs.readFileSync(path.join(dir, 'hosted'), 'utf8').trim() === '1'; } catch (e) { return false; } }
function extra() {
    try {
        const o = JSON.parse(fs.readFileSync(path.join(dir, 'extra.json'), 'utf8'));
        const out = {};
        if (o && typeof o === 'object') Object.keys(o).forEach((k) => { if (typeof o[k] === 'string' || typeof o[k] === 'number') out[k] = o[k]; });
        return out;
    } catch (e) { return {}; }
}
let wasHosted = false;
function turnFields() {
    let t = null;
    try { t = JSON.parse(fs.readFileSync(path.join(dir, 'turn.json'), 'utf8')); } catch (e) { t = null; }
    if (!t || !t.turn) return { turn: 'none', turn_exit_deg: 0, turn_dist: '', turn_src: '', turn_age_ms: -1 };
    const m = Math.max(0, (Number(t.from) || 0) - Math.floor((Date.now() - (Number(t.since) || Date.now())) / 1000) * 10);
    return { turn: String(t.turn), turn_exit_deg: Number(t.exit_deg) || 0, turn_dist: m >= 1000 ? (m / 1000).toFixed(1) + ' km' : m + ' m',
        turn_src: String(t.src || 'carplay'), turn_age_ms: 150 };
}
function statusObj() {
    const s = Object.assign({ state, target, page: state === 'showing' ? 'Waze map, 15 frames/s' : null, reason: state === 'idle' ? 'Waiting for the phone\'s map' : null }, turnFields(), map);
    if (map.mirror !== 'off') { s.source = 'mirror'; s.mirror_state = state === 'showing' ? 'showing' : 'waiting'; s.mirror_rate = state === 'showing' ? map.mirror_fps - 0.2 : 0; }
    const h = hosted();
    if (h) s.hosted = 1;
    if (h !== wasHosted) { wasHosted = h; log(h ? 'map hosted (status "hosted": 1)' : 'map on its own slot'); }
    return Object.assign(gated(s), extra());
}
function writeStatus() {
    fs.writeFileSync(statusPath + '.tmp', JSON.stringify(statusObj()) + '\n', { mode: 0o644 });
    fs.renameSync(statusPath + '.tmp', statusPath);
}
setInterval(writeStatus, 1000);
gateTick();
writeStatus();
// the gate looked at often; its change written at once (the render writes its status then, not on the next second)
setInterval(() => { if (gateTick()) writeStatus(); }, 250);

/** A render command (flat JSON, strings as the real protocol has them) applied to the map's fields. */
function renderCmd(m) {
    const n = (v) => Number(v);
    if (m.cmd === 'cluster' && (m.on === '0' || m.on === '1')) map.cluster = n(m.on);
    if (m.cmd === 'hud') {
        if (m.on === '0' || m.on === '1') { map.hud = n(m.on); map.hud_why = map.hud ? '' : 'off'; map.hud_state = map.hud ? 'showing' : 'off'; }
        if (typeof m.hud_width_pct === 'string') { map.hud_width_asked = n(m.hud_width_pct); map.hud_width_pct = Math.min(map.hud_max_pct, map.hud_width_asked || 57); }
        if (typeof m.hud_x === 'string' && typeof m.hud_y === 'string') { map.hud_x = map.hud_x_asked = n(m.hud_x); map.hud_y = map.hud_y_asked = n(m.hud_y); }
        if (typeof m.hud_keep_shown === 'string') map.hud_keep_shown = n(m.hud_keep_shown);
    }
    if (m.cmd === 'turn_card' && typeof m.hud === 'string') map.hud_turn_card = n(m.hud);
    if (m.cmd === 'guide' && (m.hide === 0 || m.hide === 1)) map.hide_bmw_guidance = m.hide;
    if (m.cmd === 'mirror') {
        if (m.mode === 'off' || m.mode === 'carplay') map.mirror = m.mode;
        if (typeof m.crop === 'string') map.mirror_crop = m.crop;
        if (m.zoom === '0') map.mirror_zoom = 0; else if (m.zoom === '+1' || m.zoom === '-1') map.mirror_zoom = Math.max(-5, Math.min(5, map.mirror_zoom + n(m.zoom)));
        if (m.shift === 'reset') { map.mirror_dx = 0; map.mirror_dy = 0; }
        if (m.shift === 'up') map.mirror_dy--; if (m.shift === 'down') map.mirror_dy++;
        if (m.shift === 'left') map.mirror_dx--; if (m.shift === 'right') map.mirror_dx++;
        if (['5', '10', '15'].indexOf(m.fps) >= 0) map.mirror_fps = n(m.fps);
    }
    if (m.cmd === 'start' && ['map', 'sail', 'panel'].indexOf(m.target) >= 0) target = m.target === 'sail' ? 'map' : m.target;
    if (m.cmd === 'hud_map') {
        if (m.when === 'always' || m.when === 'route') { hudWhen = m.when; log('HUD map: ' + (m.when === 'route' ? 'only with a route' : 'always')); }
        else log('hud_map not taken: "when" is always or route');
    }
    gateTick();
}

let owner = null;
net.createServer((c) => {
    if (owner || busyLeft > 0) {
        if (busyLeft > 0) busyLeft--;
        log('second connection refused (busy)');
        c.end('{"ev":"status","state":"error","target":null,"page":null,"reason":"busy"}\n');
        return;
    }
    owner = c;
    log('owner connected');
    let buf = '';
    c.setEncoding('utf8');
    c.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i); buf = buf.slice(i + 1);
            let m = null;
            try { m = JSON.parse(line); } catch (e) { log('malformed line, owner dropped: ' + line); c.destroy(); return; }
            // the real parser takes flat objects only (parse_flat_json)
            if (!m || typeof m !== 'object' || Object.keys(m).some((k) => m[k] !== null && typeof m[k] === 'object')) { log('not a flat object, skipped: ' + line); continue; }
            log('command ' + JSON.stringify(m));
            renderCmd(m);
            writeStatus();
            c.write(JSON.stringify(Object.assign({ ev: 'status' }, statusObj())) + '\n');
        }
    });
    // the owner hears the status at once and then whenever it changes (here: once a second)
    c.write(JSON.stringify(Object.assign({ ev: 'status' }, statusObj())) + '\n');
    const beat = setInterval(() => { if (owner === c) c.write(JSON.stringify(Object.assign({ ev: 'status' }, statusObj())) + '\n'); else clearInterval(beat); }, 1000);
    c.on('close', () => { clearInterval(beat); if (owner === c) owner = null; log('owner disconnected'); });
    c.on('error', () => {});
}).listen(sockPath, () => log('listening on ' + sockPath + ', state ' + state + ', target ' + target + (busyLeft ? ', busy for ' + busyLeft : '') + ', HUD map ' + hudWhen));

process.on('SIGUSR1', () => { state = state === 'showing' ? 'idle' : 'showing'; log('state -> ' + state); writeStatus(); });
process.on('SIGUSR2', () => { routing = !routing; log(routing ? 'a route starts (the navigation guides)' : 'the route ends'); gateTick(); writeStatus(); });

/* ---------------- --patch: a stand-in patchd ---------------- */
if (withPatch) {
    const patchPath = path.join(dir, 'patch.sock'), pendingPath = path.join(dir, 'activation-pending');
    try { fs.unlinkSync(patchPath); } catch (e) { /* none */ }
    try { fs.unlinkSync(pendingPath); } catch (e) { /* none */ }
    const SPACING = 120000, MAX = 5;     // docs/CONTROL.md §5: one CarPlay restart per 2 minutes, 5 per head-unit start
    const taken = [];                  // the wall time of each carplay-restart taken (ms)
    const saved = { cluster: 1, hud: 0, hud_width_pct: 0, hud_offset_x: 0, hud_offset_y: 0, hud_keep_shown: 0 };
    let busy = patchState === 'busy' ? 'carplay' : null, restarting = false, outcome = null;
    const ps = {
        state: patchState === 'pending' ? 'unknown' : patchState === 'busy' ? 'busy' : patchState, panel: 'high', mode: 'avb', res: '1088x480', safe: null, mapurl: 'patched',
        view: 'map', view_applied: patchState === 'patched' ? 'map' : null, removable: patchState === 'patched' || patchState === 'pending',
        restart: { state: 'idle' }, aa: { state: 'original' }, wifi: { band: '5', iface: 'p2p0', freq: 5745 }, own_settings: flag('own'),
    };
    if (patchState === 'pending') {
        Object.assign(ps, { pending: 'apply', carplay: 'deferred', reason: 'the patch takes effect at the next head-unit start' });
        fs.writeFileSync(pendingPath, JSON.stringify({ action: 'apply', reason: 'bench' }) + '\n', { mode: 0o644 });
    }
    if (patchState === 'error') ps.reason = 'the bench says error';
    const possible = opt('possible', '1') === '0' ? false : true;
    const BLOCKED = 'the bench says CarPlay cannot restart alone this boot';
    const left0 = opt('left') !== undefined ? Math.max(0, Math.min(MAX, Number(opt('left')))) : MAX;
    for (let i = 0; i < MAX - left0; i++) taken.push(Date.now() - SPACING);
    const lastTaken = () => (taken.length ? taken[taken.length - 1] : null);
    /**
     * The status's carplay_restart, from the field list in docs/CONTROL.md §5. As Maps on cluster 0.17 sends it (a fact
     * of the protocol), possibleAt is there while the 2 minutes run and a restart is left.
     */
    function restartField() {
        const used = taken.length, at = lastTaken(), left = Math.max(0, MAX - used), until = at === null ? 0 : at + SPACING;
        return Object.assign({ possible, state: restarting ? 'restarting' : outcome || (used ? 'done' : 'idle'), left },
            possible ? {} : { blocked: BLOCKED }, at === null ? {} : { at }, left > 0 && until > Date.now() ? { possibleAt: until } : {});
    }
    /**
     * carplay-restart's refusals, [code, holds, reason], the first that holds answers. The order is Maps on cluster
     * 0.17's (a fact of the protocol: its head-unit-start limit is answered before its 2 minutes).
     */
    function restartRefusals(m) {
        const ago = lastTaken() === null ? Infinity : Date.now() - lastTaken(), s = (ms) => Math.round(ms / 1000);
        const told = (what) => what + ' (the asker\'s word)';
        return [
            ['confirm', m.confirm !== 1, 'confirm 1 is required'],
            ['lever', ['P', null].indexOf(m.lever) < 0, told('the lever is not in P')],
            ['moving', m.speed_kmh !== 0, told('the car moves')],
            ['call', [0, null].indexOf(m.call) < 0, told('a call is on')],
            ['busy', !!busy, 'another operation is running'],
            ['pending', !!ps.pending, 'a CarPlay change waits for the next head-unit start'],
            ['boot-limit', taken.length >= MAX, MAX + ' CarPlay restarts used since the head unit started (the bench)'],
            ['limit', ago < SPACING, 'restarted ' + s(ago) + ' s ago; possible again in ' + s(SPACING - ago) + ' s'],
            ['blocked', !possible, BLOCKED],
            ['not-patched', ps.state !== 'patched', 'the bench\'s patch is off: turn the map on first'],
        ];
    }
    const status = () => Object.assign({ ev: 'status' }, ps, { busy, carplay_restart: restartField() });
    const clients = new Set();
    const to = (c, o) => { try { c.write(JSON.stringify(o) + '\n'); } catch (e) { /* gone */ } };
    const send = (o) => clients.forEach((c) => to(c, o));
    let asked = [], saveTimer = null;
    const MAP = ['cluster', 'hud', 'hud-size', 'hud-pos', 'hud-keep-shown'];
    function handle(c, m) {
        if (m.cmd === 'status') { to(c, status()); return; }
        if (MAP.indexOf(m.cmd) >= 0) {
            if (ps.own_settings && !('profile' in m)) {
                log('patchd: ' + m.cmd + ' not saved: a driver has own settings');
                to(c, { ev: m.cmd + '-reply', ok: false, refused: 'profile', reason: 'a driver has map settings of his own', settings: saved, own_settings: true });
                return;
            }
            const bit = (v) => v === 0 || v === 1;
            const bad = (m.cmd === 'cluster' || m.cmd === 'hud' || m.cmd === 'hud-keep-shown') ? !bit(m.on)
                : m.cmd === 'hud-size' ? !(m.hud_width_pct === 0 || (Number.isInteger(m.hud_width_pct) && m.hud_width_pct >= 20 && m.hud_width_pct <= 100))
                    : !(Number.isInteger(m.hud_x) && Number.isInteger(m.hud_y) && Math.abs(m.hud_x) <= 800 && Math.abs(m.hud_y) <= 800);
            if (bad) { to(c, { ev: m.cmd + '-reply', ok: false, reason: 'not the types patchd takes (numbers)' }); return; }
            asked.push({ c, m });
            clearTimeout(saveTimer);
            saveTimer = setTimeout(() => {
                const a = asked; asked = [];
                a.forEach((x) => {
                    if (x.m.cmd === 'cluster' || x.m.cmd === 'hud') saved[x.m.cmd] = x.m.on;
                    if (x.m.cmd === 'hud-size') saved.hud_width_pct = x.m.hud_width_pct;
                    if (x.m.cmd === 'hud-pos') { saved.hud_offset_x = x.m.hud_x; saved.hud_offset_y = x.m.hud_y; }
                    if (x.m.cmd === 'hud-keep-shown') saved.hud_keep_shown = x.m.on;
                });
                log('patchd: saved ' + JSON.stringify(saved));
                a.forEach((x) => to(x.c, { ev: x.m.cmd + '-reply', ok: true, settings: saved }));
            }, 500);
            return;
        }
        if (m.cmd === 'carplay-restart') {
            const hit = restartRefusals(m).find((k) => k[1]);
            if (hit) {
                // only the asker hears a refusal; the 2 minutes' one says when (possibleAt)
                const reply = Object.assign({ ev: 'carplay-restart-reply', ok: false, code: hit[0], reason: hit[2] }, hit[0] === 'limit' ? { possibleAt: lastTaken() + SPACING } : {});
                log('patchd: carplay-restart not taken: ' + hit[0]);
                to(c, reply);
                return;
            }
            taken.push(Date.now());
            restarting = true; busy = 'carplay-restart';
            const reply = { ev: 'carplay-restart-reply', ok: true };
            to(c, Object.assign({}, reply, { state: 'restarting' }));
            log('patchd: carplay-restart taken from ' + (String(m.by).match(/^[a-z0-9-]{1,32}$/) || ['other'])[0] + ', lever ' + (m.lever || 'unknown') + '; CarPlay back in a second (the bench)');
            send(status());
            setTimeout(() => {
                restarting = false; busy = null; outcome = 'done';
                send(Object.assign({}, reply, { state: 'done', ms: 1000 }));
                send(status());
                log('patchd: carplay-restart over, ' + Math.max(0, MAX - taken.length) + ' left');
            }, 1000);
            return;
        }
        if (m.cmd === 'reboot') { to(c, { ev: 'reboot-reply', ok: false, reason: 'a bench does not restart' }); return; }
        if (busy) { to(c, { ev: 'refused', cmd: m.cmd, reason: 'another operation is running' }); return; }
        if (m.cmd === 'apply' || m.cmd === 'revert') {
            busy = 'carplay';
            ps.state = 'busy';
            send(status());
            setTimeout(() => {
                busy = null;
                ps.state = m.cmd === 'apply' ? 'patched' : 'original';
                ps.mode = m.mode === 'avb' || m.mode === 'udp' ? m.mode : 'fifo';
                ps.removable = m.cmd === 'apply';
                ps.view_applied = m.cmd === 'apply' ? 'map' : null;
                if (m.cmd === 'revert') ps.removed = 'user'; else delete ps.removed;
                log('patchd: ' + m.cmd + ' done (mode ' + ps.mode + ')');
                send(status());
            }, 1000);
            return;
        }
        to(c, { ev: 'refused', cmd: m.cmd, reason: 'not a command of this stand-in' });
    }
    net.createServer((c) => {
        clients.add(c);
        log('patchd: client connected (' + clients.size + ')');
        let buf = '';
        c.setEncoding('utf8');
        c.on('data', (d) => {
            buf += d;
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, i); buf = buf.slice(i + 1);
                log('patchd command ' + line);
                let m = null;
                try { m = JSON.parse(line); } catch (e) { m = null; }
                if (m && typeof m === 'object') handle(c, m);
            }
        });
        c.on('close', () => { clients.delete(c); log('patchd: client gone (' + clients.size + ')'); });
        c.on('error', () => {});
        to(c, { ev: 'log', line: 'fake patchd: up' });
        setTimeout(() => to(c, status()), 50);
    }).listen(patchPath, () => log('patchd listening on ' + patchPath + ', state ' + patchState + (ps.own_settings ? ', own settings' : '') + ', restart ' + (possible ? 'possible' : 'blocked') + ', ' + left0 + ' left'));
}
