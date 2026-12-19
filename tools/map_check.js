'use strict';
/**
 * map_check.js - checks Cat Clusters' «Карта» section (0.32): shared/woc_ctl.js (Maps on cluster's sockets, the rules,
 * the exact bytes), shared/page_map.js (the card and the views) on the real shared/page.js, and waze.js's status fields.
 *
 *   node tools/map_check.js [--verbose]
 *
 * One line per check ("ok", "FAIL", "skip", "info"), exit 1 on any failure. Node 8 or later, core modules only.
 *
 * How: the real page with the two real engines comes from tools/page_check.js's worlds (required, not run: its virtual
 * clock, its stand-in ctx and kit); Maps on cluster is two stand-ins in this process, on real unix sockets in a
 * temporary folder: the render's control socket (ONE owner: a second connection gets the "busy" line and is closed;
 * busyAll: the old app holds it) and patchd's (any number of clients; it answers as patchd 0.17 does: a status at each
 * connection, the map settings' replies 500 ms after the last, refusals with "profile" while a driver has own settings,
 * apply / revert / reboot / carplay-restart as told). Every line both receive is kept: no test may ever see aa-*,
 * capture-*, profile*, logs or systemctl, nor a status asked for without a press.
 *
 * The checks (the contract's C.10, numbered as there):
 *   1. waze.js keeps the map's new status fields (strings cut, numbers checked, junk dropped); a "showing" file older
 *      than 10 s is no status (a render that hangs), a steady line (idle, not supported) counts while the file is there
 *      (the render writes it only on a change), a file gone is none.
 *   2. ctl.sock: connected only with «Карта» on top and the screen seen; gone within a second of leaving it (Back,
 *      «Ещё», the screen hidden); none in 10 min hidden; "busy": tried after 1 s, then every 5 s, one at a time, no byte
 *      written; a line over 64 KiB drops it; while ours, its last line is the render's status however old (the render
 *      sends its owner only changes).
 *   3. patch.sock: held only with «Карта» or «Карта › Ещё» seen; a peek on the main screen at most once in 5 min, none
 *      hidden; no {"cmd":"status"} in 30 min without a press, one per press of «Обновить состояние», 10 s apart.
 *   4. The pairs: the bytes of every row of C.3 (render first, then patchd; patchd's on as numbers); nothing at all with
 *      own settings, without patchd, with the render busy; a refused "profile" puts the render back (only what differs).
 *   5. The rules of C.5, state by state (patchd's states x the buttons), and «стоим» (each reason its own code; the 5 s
 *      anew after the views were away or the samples stopped); apply and revert parked only, one line a press; a refused
 *      restart keeps its button off until patchd's next status; the button's state in the log; answers that go by
 *      themselves (30 s, the views left, a status that makes them moot).
 *   6. carplay-restart: nothing without «Да»; the bytes with lever P and null; 10 min of the HUD map lost on and off
 *      with no press: nothing; a refusal said, never sent again; no answer in 5 s: said, not sent again, gone after 10
 *      min; a first answer after the 5 s still taken; the view left during the restart and opened after its end: the
 *      end from patchd's status; done and the map back: «Карта вернулась», not back in 60 s: its line; the log's lines.
 *      «Включить карту»: a question first (CarPlay goes dark), one line on «Да», off while moving.
 *   7. Words: every hud_why and restart code in Russian and English; the card's C.6.1 order row by row (patchd's status
 *      held or from a peek); no phrase of three words or more of Maps on cluster's own, Russian or English, case and
 *      punctuation aside (MAPS_APP_DIR: its locales; skipped without).
 *   8. (0.34, CONTRACT-034 §C.10 MH1-MH11) «Карта на HUD», Maps on cluster 0.19's hud_map_when: the exact bytes of
 *      woc.hudWhen() to the render alone, none to patchd; nothing without the render's socket, from a render without the
 *      field, for the value it shows already, for a value it does not take; nothing at all in 30 min of a status coming
 *      and going without a press; «спрошенное» shown 3 s at most; after a CarPlay restart's done with no route: noRoute,
 *      not «не вернулась»; the card's line for no_route (green); the three new hud_why codes in both languages.
 *   9. (0.36, B4 A1) The Store's updater (shared/store_link.js) on a stand-in updater.sock: the hello's bytes and nothing
 *      else in 30 min without a press; the install request's exact bytes, one per press (a second press, a queued or
 *      running one: none); none while moving, in the demo, with the lever not in P, with no speed, with the Store busy,
 *      with the row blocked, while the head unit restarts, for a tool that is not installed or up to date; its answers (queued, running, done; a refusal said, never sent
 *      again; no answer in 10 s); a state line of 300 KB taken, one over 1 MiB drops the link; no socket: no throw; the
 *      page: «Обновить «Карты на приборах»» asks first and sends one line on «Да».
 *  10. (0.36, B4 A2) Maps on cluster's logs service on a stand-in logs.sock: no connection without a press (30 min of
 *      «Карта › Ещё»); a press parked: one connection, {"cmd":"save"} once; none while moving or in the demo, nor twice
 *      in 10 s; the address shown, never in the log; the socket gone within a second of leaving «Карта › Ещё».
 *  11. (0.36, B4 A4) The turn card on BMW's own view: {"cmd":"turn_card","mode":"..."} to the render alone, one per
 *      press, none for the value it shows, a value it does not take, a render without turn_card or not ours.
 *  7l also reads Maps on cluster's README, the old app's README and the Store texts (IA_DIR, the idrive-apps folder;
 *      else two folders above MAPS_APP_DIR): no run of 7 words of our English and of 4 of our Russian is in them.
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const timers = require('timers');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared');
const VERBOSE = process.argv.indexOf('--verbose') >= 0;
const HRTIME = process.hrtime;          // the real one (page_check.js's clock replaces it)
const T0 = HRTIME();
const ONLY = process.env.MAP_ONLY ? process.env.MAP_ONLY.split(',') : null;     // MAP_ONLY=2,6: those steps alone (a test's)

// page_check.js's worlds (its virtual clock comes with it: setTimeout, setInterval, Date.now, process.hrtime)
const PC = require('./page_check.js')._;
const clock = PC.clock;
const realWait = (ms) => new Promise((res) => timers.setTimeout(res, ms));

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'map_check-'));
const SOCK = { ctl: path.join(TMP, 'ctl.sock'), patch: path.join(TMP, 'patch.sock'), pending: path.join(TMP, 'activation-pending'), boot: path.join(TMP, 'boot_id'),
    upd: path.join(TMP, 'updater.sock'), logs: path.join(TMP, 'logs.sock') };
Object.assign(process.env, { WAZE_CTL: SOCK.ctl, WOC_PATCH: SOCK.patch, WOC_PENDING: SOCK.pending, WOC_BOOT_ID: SOCK.boot, MGU_UPDATER_SOCK: SOCK.upd, WOC_LOGS: SOCK.logs });
fs.writeFileSync(SOCK.boot, 'b0b0b0b0-0000-4000-8000-000000000001\n');
process.on('exit', () => { try { rm(TMP); } catch (e) { /* gone */ } });
function rm(p) {
    let st;
    try { st = fs.lstatSync(p); } catch (e) { return; }
    if (st.isDirectory()) { fs.readdirSync(p).forEach((f) => rm(path.join(p, f))); fs.rmdirSync(p); } else fs.unlinkSync(p);
}

const WocCtl = require(path.join(SHARED, 'woc_ctl.js'));
const StoreLink = require(path.join(SHARED, 'store_link.js'));
const Waze = require(path.join(SHARED, 'waze.js'));
const PT = require(path.join(SHARED, 'page_text.js'));
const PM = require(path.join(SHARED, 'page_map.js'));
const i18n = require(path.join(ROOT, 'kit', 'runtime', 'i18n.js'));

/* ---------------- output ---------------- */
let passed = 0, failed = 0, skipped = 0;
function ok(cond, what, why) {
    if (cond) { passed++; console.log('ok   ' + what + (VERBOSE && why ? ': ' + why : '')); } else { failed++; console.log('FAIL ' + what + (why ? ': ' + why : '')); }
    return !!cond;
}
function skip(what, why) { skipped++; console.log('skip ' + what + (why ? ': ' + why : '')); }
function info(what, why) { console.log('info ' + what + (why ? ': ' + why : '')); }
const J = (x) => JSON.stringify(x);
const clip = (x, n) => { x = String(x); n = n || 200; return x.length > n ? x.slice(0, n - 3) + '...' : x; };
process.on('uncaughtException', (e) => { console.log('FAIL uncaught exception: ' + (e && e.stack || e)); process.exit(1); });
process.on('unhandledRejection', (e) => { console.log('FAIL unhandled rejection: ' + (e && e.stack || e)); process.exit(1); });

/* ---------------- time: the virtual clock, with the sockets' real I/O in between ---------------- */
/** The real sockets settled: event-loop turns until the stand-ins saw nothing new for three of them (at most ~150 ms). */
let ACT = 0;
async function io() {
    let quiet = 0, last = ACT;
    for (let i = 0; i < 50 && quiet < 3; i++) {
        await realWait(2); await new Promise((r) => setImmediate(r));
        if (ACT === last) quiet++; else { quiet = 0; last = ACT; }
    }
}
/** ms of virtual time in steps (step ms each), the real sockets settled after each. */
async function pass(ms, step) {
    step = step || 250;
    for (let t = 0; t < ms; t += step) { await clock.tick(Math.min(step, ms - t)); await io(); }
}
async function until(cond, ms) {
    for (let i = 0; i < (ms || 400) / 5 && !cond(); i++) await realWait(5);
    return cond();
}
const vnow = () => clock.now();

/* ---------------- Maps on cluster in this process ---------------- */
const BUSY = '{"ev":"status","state":"error","target":null,"page":null,"reason":"busy"}\n';
const EVERY = [];            // every line either stand-in received, for the whole run: [who, line]

/** The render's control socket: one owner; its status lines (render state), the lines it was sent. */
class FakeRender {
    constructor() {
        this.base = { state: 'showing', target: 'map', hosted: 1, reason: '', cluster: 1, hud: 1, hud_state: 'showing', hud_why: '', hud_reason: '', hud_width_pct: 57, hud_max_pct: 100,
            hud_x: 0, hud_y: 0, hud_width_asked: 0, hud_x_asked: 0, hud_y_asked: 0, hud_keep_shown: 0, hud_turn_card: 1, hud_card: 'on', hide_bmw_guidance: 0 };
        this.reset();
    }
    reset() { this.st = Object.assign({}, this.base); this.connects = []; this.closes = []; this.live = 0; this.maxLive = 0; this.owner = null; this.busyAll = false; this.lines = []; this.data = ''; this.busyData = ''; this.socks = []; this.quiet = false; this.holdHudMap = false; }
    start() {
        try { fs.unlinkSync(SOCK.ctl); } catch (e) { /* none */ }
        this.srv = net.createServer((c) => {
            ACT++;
            this.connects.push(vnow()); this.live++; this.maxLive = Math.max(this.maxLive, this.live); this.socks.push(c);
            c.on('close', () => { ACT++; this.live--; this.closes.push(vnow()); if (this.owner === c) this.owner = null; });
            c.on('error', () => {});
            if (this.owner || this.busyAll) { c.on('data', (d) => { this.busyData += d; }); c.end(BUSY); return; }
            this.owner = c;
            let buf = '';
            c.setEncoding('utf8');
            c.on('data', (d) => {
                ACT++;
                this.data += d; buf += d;
                let i;
                while ((i = buf.indexOf('\n')) >= 0) {
                    const ln = buf.slice(0, i); buf = buf.slice(i + 1);
                    this.lines.push(ln); EVERY.push(['render', ln]);
                    let m = null;
                    try { m = JSON.parse(ln); } catch (e) { m = null; }
                    if (m) this.apply(m);
                }
            });
            // the render greets its owner with its status within a second (control.cpp clears what it sent last); a
            // showing render's line changes every second (its frame counts), a quiet one's only on a change
            setImmediate(() => this.push());
            const beat = setInterval(() => { if (this.owner === c) { if (!this.quiet) this.push(); } else clearInterval(beat); }, 1000);
        });
        return new Promise((res) => this.srv.listen(SOCK.ctl, res));
    }
    apply(m) {
        const s = this.st, n = (v) => Number(v);
        if (m.cmd === 'cluster' && (m.on === '0' || m.on === '1')) s.cluster = n(m.on);
        if (m.cmd === 'hud') {
            if (m.on === '0' || m.on === '1') s.hud = n(m.on);
            if (typeof m.hud_width_pct === 'string') { s.hud_width_asked = n(m.hud_width_pct); s.hud_width_pct = s.hud_width_asked || 57; }
            if (typeof m.hud_x === 'string') { s.hud_x = s.hud_x_asked = n(m.hud_x); s.hud_y = s.hud_y_asked = n(m.hud_y); }
            if (typeof m.hud_keep_shown === 'string') s.hud_keep_shown = n(m.hud_keep_shown);
        }
        if (m.cmd === 'turn_card' && typeof m.hud === 'string') s.hud_turn_card = n(m.hud);
        if (m.cmd === 'guide') s.hide_bmw_guidance = m.hide;
        // 0.34 (Maps on cluster 0.19): the HUD map always or only with a route, kept by the render (unless a check holds it)
        if (m.cmd === 'hud_map' && (m.when === 'always' || m.when === 'route') && !this.holdHudMap) s.hud_map_when = m.when;
        this.push();
    }
    line() { return JSON.stringify(Object.assign({ ev: 'status' }, this.st)) + '\n'; }
    push() { if (this.owner) try { ACT++; this.owner.write(this.line()); } catch (e) { /* gone */ } }
    set(o) { Object.assign(this.st, o); this.push(); }
    stop() { this.socks.forEach((c) => { try { c.destroy(); } catch (e) { /* gone */ } }); return new Promise((res) => this.srv.close(() => res())); }
}

/** patchd: any number of clients; a status at each connection; answers as told (this.mode). */
class FakePatchd {
    constructor() {
        this.base = { ev: 'status', state: 'patched', panel: 'high', mode: 'avb', res: '1088x480', safe: null, mapurl: 'patched', view: 'map', view_applied: 'map', removable: true,
            busy: null, restart: { state: 'idle' }, aa: { state: 'original' }, wifi: { band: '5', iface: 'p2p0', freq: 5745 }, own_settings: false,
            carplay_restart: { possible: true, state: 'idle', left: 5 } };
        this.reset();
    }
    reset() { this.ps = JSON.parse(JSON.stringify(this.base)); this.connects = []; this.closes = []; this.live = 0; this.clients = []; this.lines = []; this.data = ''; this.restartMode = 'accept'; this.saved = null; this.mapAsked = []; }
    start() {
        try { fs.unlinkSync(SOCK.patch); } catch (e) { /* none */ }
        this.srv = net.createServer((c) => {
            ACT++;
            this.connects.push(vnow()); this.live++; this.clients.push(c);
            c.on('close', () => { ACT++; this.live--; this.closes.push(vnow()); const i = this.clients.indexOf(c); if (i >= 0) this.clients.splice(i, 1); });
            c.on('error', () => {});
            let buf = '';
            c.setEncoding('utf8');
            c.on('data', (d) => {
                ACT++;
                this.data += d; buf += d;
                let i;
                while ((i = buf.indexOf('\n')) >= 0) {
                    const ln = buf.slice(0, i); buf = buf.slice(i + 1);
                    this.lines.push(ln); EVERY.push(['patchd', ln]);
                    let m = null;
                    try { m = JSON.parse(ln); } catch (e) { m = null; }
                    if (m) this.handle(c, m);
                }
            });
            // patchd: its last log lines, then (50 ms later) its status
            c.write(JSON.stringify({ ev: 'log', line: 'patchd: a log line' }) + '\n');
            setTimeout(() => this.to(c, this.ps), 50);
        });
        return new Promise((res) => this.srv.listen(SOCK.patch, res));
    }
    to(c, o) { try { ACT++; c.write(JSON.stringify(o) + '\n'); } catch (e) { /* gone */ } }
    all(o) { this.clients.forEach((c) => this.to(c, o)); }
    set(o) { Object.assign(this.ps, o); this.all(this.ps); }
    handle(c, m) {
        const MAP = ['cluster', 'hud', 'hud-size', 'hud-pos', 'hud-keep-shown'];
        const inEffect = () => Object.assign({ cluster: 1, hud: 0, hud_width_pct: 0, hud_offset_x: 0, hud_offset_y: 0, hud_keep_shown: 0 }, this.saved || {});
        if (m.cmd === 'status') { this.to(c, this.ps); return; }
        if (MAP.indexOf(m.cmd) >= 0) {
            if (this.ps.own_settings !== false && !('profile' in m)) {
                this.to(c, { ev: m.cmd + '-reply', ok: false, refused: 'profile', reason: 'a driver has map settings of his own: say the profile', settings: inEffect(), own_settings: true });
                return;
            }
            const bad = (m.cmd === 'cluster' || m.cmd === 'hud' || m.cmd === 'hud-keep-shown') ? (m.on !== 0 && m.on !== 1) : m.cmd === 'hud-size' ? typeof m.hud_width_pct !== 'number' : (typeof m.hud_x !== 'number' || typeof m.hud_y !== 'number');
            if (bad) { this.to(c, { ev: m.cmd + '-reply', ok: false, reason: 'not a number' }); return; }
            this.mapAsked.push({ c, m });
            clearTimeout(this.saveT);
            this.saveT = setTimeout(() => {
                const asked = this.mapAsked; this.mapAsked = [];
                asked.forEach((a) => {
                    const s = this.saved = Object.assign(inEffect(), this.saved || {});
                    if (a.m.cmd === 'cluster' || a.m.cmd === 'hud') s[a.m.cmd] = a.m.on;
                    if (a.m.cmd === 'hud-size') s.hud_width_pct = a.m.hud_width_pct;
                    if (a.m.cmd === 'hud-pos') { s.hud_offset_x = a.m.hud_x; s.hud_offset_y = a.m.hud_y; }
                    if (a.m.cmd === 'hud-keep-shown') s.hud_keep_shown = a.m.on;
                });
                asked.forEach((a) => this.to(a.c, { ev: a.m.cmd + '-reply', ok: true, settings: inEffect() }));
            }, 500);
            return;
        }
        if (m.cmd === 'carplay-restart') {
            const mode = this.restartMode;
            if (mode === 'silent') return;
            if (mode === 'limit') { this.to(c, { ev: 'carplay-restart-reply', ok: false, code: 'limit', reason: 'restarted 40 s ago; possible again in 80 s', possibleAt: Date.now() + 80000 }); return; }
            if (mode === 'blocked') { this.to(c, { ev: 'carplay-restart-reply', ok: false, code: 'blocked', reason: 'recmgr did not load a carplay restart entry this boot' }); return; }
            if (mode === 'stray') {
                // another app's restart ends (to every client) while ours is unanswered, then ours is refused
                this.all({ ev: 'carplay-restart-reply', ok: true, state: 'done', ms: 800 });
                this.all({ ev: 'carplay-restart-reply', ok: false, state: 'failed', code: 'error', reason: 'carplay restart: systemctl start failed: exit 1' });
                setTimeout(() => this.to(c, { ev: 'carplay-restart-reply', ok: false, code: 'boot-limit', reason: '5 restarts this boot' }), 300);
                return;
            }
            if (mode === 'strayAfter') {
                // ours taken ("restarting" to us), then a refusal of a second ask of ours (sent after «no answer») must not end it; our end does
                this.to(c, { ev: 'carplay-restart-reply', ok: true, state: 'restarting' });
                this.set({ busy: 'carplay-restart', carplay_restart: { possible: true, state: 'restarting', left: 4, at: Date.now() } });
                setTimeout(() => this.to(c, { ev: 'carplay-restart-reply', ok: false, code: 'busy', reason: 'a CarPlay restart runs' }), 200);
                setTimeout(() => {
                    this.all({ ev: 'carplay-restart-reply', ok: true, state: 'done', ms: 850 });
                    this.set({ busy: null, carplay_restart: { possible: true, state: 'done', left: 4, at: Date.now(), possibleAt: Date.now() + 120000 } });
                }, 1000);
                return;
            }
            if (mode === 'late') {
                // its checks and the lock took 5.5 s: the first answer then, the end a second later
                this.ps.busy = 'carplay-restart';
                setTimeout(() => {
                    this.to(c, { ev: 'carplay-restart-reply', ok: true, state: 'restarting' });
                    this.set({ carplay_restart: { possible: true, state: 'restarting', left: 4, at: Date.now() } });
                    setTimeout(() => {
                        this.all({ ev: 'carplay-restart-reply', ok: true, state: 'done', ms: 900 });
                        this.set({ busy: null, carplay_restart: { possible: true, state: 'done', left: 4, at: Date.now() - 1000, possibleAt: Date.now() + 119000 } });
                    }, 1000);
                }, 5500);
                return;
            }
            this.to(c, { ev: 'carplay-restart-reply', ok: true, state: 'restarting' });
            this.set({ busy: 'carplay-restart', carplay_restart: { possible: true, state: 'restarting', left: 4, at: Date.now() } });
            setTimeout(() => {
                if (mode === 'fail') this.all({ ev: 'carplay-restart-reply', ok: false, state: 'failed', code: 'error', reason: 'carplay restart: systemctl start failed: exit 1' });
                else if (mode !== 'quietEnd') this.all({ ev: 'carplay-restart-reply', ok: true, state: 'done', ms: 850 });
                this.set({ busy: null, carplay_restart: { possible: true, state: mode === 'fail' ? 'failed' : 'done', left: 4, at: Date.now(), possibleAt: Date.now() + 120000 } });
            }, 1000);
            return;
        }
        if (m.cmd === 'reboot') { this.to(c, { ev: 'reboot-reply', ok: false, reason: 'no restart is pending' }); return; }
        if (m.cmd === 'apply' || m.cmd === 'revert') {
            this.set({ state: 'busy', busy: 'carplay' });
            setTimeout(() => this.set({ state: m.cmd === 'apply' ? 'patched' : 'original', busy: null, mode: 'avb' }), 1000);
            return;
        }
        this.to(c, { ev: 'refused', cmd: m.cmd, reason: 'unknown command' });
    }
    stop() { this.clients.slice().forEach((c) => { try { c.destroy(); } catch (e) { /* gone */ } }); return new Promise((res) => this.srv.close(() => res())); }
}

/** 0.36: the Store's updater: any number of clients; its state after a hello (or 1 s), at each change; install as told (this.mode). */
class FakeUpdater {
    constructor() { this.reset(); }
    reset() {
        this.row = { id: 'waze-on-cluster', kind: 'tool', title: 'Maps on cluster', version: '0.20.0', installed: '0.19.0', status: 'update', blocked: null, queued: false, pendingReboot: false, problem: null, error: null };
        this.busy = null; this.rebooting = false; this.lines = []; this.connects = []; this.live = 0; this.clients = []; this.mode = 'accept'; this.pad = 0;
    }
    state(rid) {
        const st = { type: 'state', updater: { version: '0.9.0' }, online: true, busy: this.busy, rebooting: this.rebooting,
            components: [{ id: 'cluster-render', kind: 'tool', title: 'Cluster renderer', version: '0.9.5', installed: '0.9.5', status: 'installed', queued: false }, this.row],
            sources: [{ id: 'a-source', status: 'ok' }] };
        if (this.pad) st.offers = [{ id: 'x', description: 'x'.repeat(this.pad) }];
        if (rid !== undefined) st.rid = rid;
        return JSON.stringify(st) + '\n';
    }
    start() {
        try { fs.unlinkSync(SOCK.upd); } catch (e) { /* none */ }
        this.srv = net.createServer((c) => {
            ACT++;
            this.connects.push(vnow()); this.live++; this.clients.push(c);
            c.on('close', () => { ACT++; this.live--; const i = this.clients.indexOf(c); if (i >= 0) this.clients.splice(i, 1); });
            c.on('error', () => {});
            let buf = '', greeted = false;
            const greet = () => { if (!greeted) { greeted = true; this.to(c, this.state()); } };
            const t = setTimeout(greet, 1000);
            c.setEncoding('utf8');
            c.on('data', (d) => {
                ACT++; buf += d;
                let i;
                while ((i = buf.indexOf('\n')) >= 0) {
                    const ln = buf.slice(0, i); buf = buf.slice(i + 1);
                    this.lines.push(ln); EVERY.push(['updater', ln]);
                    let m = null;
                    try { m = JSON.parse(ln); } catch (e) { m = null; }
                    if (!m) continue;
                    if (m.op === 'hello') { clearTimeout(t); greet(); continue; }
                    clearTimeout(t); greeted = true;
                    this.handle(c, m);
                }
            });
        });
        return new Promise((res) => this.srv.listen(SOCK.upd, res));
    }
    to(c, s) { try { ACT++; c.write(s); } catch (e) { /* gone */ } }
    all() { const s = this.state(); this.clients.forEach((c) => this.to(c, s)); }
    handle(c, m) {
        if (m.op !== 'install') { this.to(c, JSON.stringify({ type: 'error', op: m.op, error: 'unknown op ' + JSON.stringify(m.op), rid: m.rid }) + '\n'); return; }
        if (this.mode === 'silent') return;
        if (this.mode === 'refuse') { this.to(c, JSON.stringify({ type: 'error', op: 'install', error: 'waze-on-cluster is not in any source', rid: m.rid }) + '\n'); return; }
        if (this.mode === 'fail') {
            this.row.queued = true; this.to(c, this.state(m.rid));
            setTimeout(() => { this.row.queued = false; this.row.error = 'download: the test source answered 404'; this.all(); }, 1000);
            return;
        }
        // accept: queued at once (the direct answer), downloading 1 s later, installed 3 s later (the render restarts)
        this.row.queued = true; this.to(c, this.state(m.rid));
        setTimeout(() => { this.row.queued = false; this.busy = { id: 'waze-on-cluster', phase: 'download', progress: 1000, total: 4000 }; this.all(); }, 1000);
        setTimeout(() => { this.busy = { id: 'waze-on-cluster', phase: 'install', progress: 4000, total: 4000 }; this.all(); }, 2000);
        setTimeout(() => { this.busy = null; this.row.installed = '0.20.0'; this.row.status = 'installed'; this.row.pendingReboot = true; this.all(); }, 3000);
    }
    stop() { this.clients.slice().forEach((c) => { try { c.destroy(); } catch (e) { /* gone */ } }); return new Promise((res) => this.srv.close(() => res())); }
}

/** 0.36: Maps on cluster's logs service: a state at each connection and change; save: saving, then saved (or this.err) 2 s later. */
class FakeLogs {
    constructor() { this.reset(); }
    reset() { this.lines = []; this.connects = []; this.closes = []; this.live = 0; this.clients = []; this.st = { ev: 'state', url: LOGS_URL, saving: false, error: null, saved: null, archives: [] }; this.err = null; }
    start() {
        try { fs.unlinkSync(SOCK.logs); } catch (e) { /* none */ }
        this.srv = net.createServer((c) => {
            ACT++;
            this.connects.push(vnow()); this.live++; this.clients.push(c);
            c.on('close', () => { ACT++; this.live--; this.closes.push(vnow()); const i = this.clients.indexOf(c); if (i >= 0) this.clients.splice(i, 1); });
            c.on('error', () => {});
            let buf = '';
            c.setEncoding('utf8');
            c.on('data', (d) => {
                ACT++; buf += d;
                let i;
                while ((i = buf.indexOf('\n')) >= 0) {
                    const ln = buf.slice(0, i); buf = buf.slice(i + 1);
                    this.lines.push(ln); EVERY.push(['logs', ln]);
                    let m = null;
                    try { m = JSON.parse(ln); } catch (e) { m = null; }
                    if (m && m.cmd === 'save' && !this.st.saving) {
                        this.set({ saving: true, error: null });
                        setTimeout(() => this.set(this.err ? { saving: false, error: this.err } : { saving: false, saved: 'woc-logs-20261219T120000Z.tar.gz', archives: [{ name: 'woc-logs-20261219T120000Z.tar.gz', size: 812000, mtime: Date.now() }] }), 2000);
                    }
                }
            });
            this.to(c, this.st);
        });
        return new Promise((res) => this.srv.listen(SOCK.logs, res));
    }
    to(c, o) { try { ACT++; c.write(JSON.stringify(o) + '\n'); } catch (e) { /* gone */ } }
    set(o) { Object.assign(this.st, o); this.clients.forEach((c) => this.to(c, this.st)); }
    stop() { this.clients.slice().forEach((c) => { try { c.destroy(); } catch (e) { /* gone */ } }); return new Promise((res) => this.srv.close(() => res())); }
}
const LOGS_URL = 'http://192.0.2.1:8475/0123456789abcdef0123456789abcdef/';

const R = new FakeRender(), P = new FakePatchd(), U = new FakeUpdater(), G = new FakeLogs();

/* ---------------- a world: the real page on its engines, with Maps on cluster here ---------------- */
async function world(name, o) {
    o = o || {};
    R.reset(); P.reset(); U.reset(); G.reset();
    if (o.render) Object.assign(R.st, o.render);
    if (o.ps) Object.assign(P.ps, o.ps);
    const w = await PC.makeWorld(Object.assign({ name, lang: o.lang || 'ru', values: Object.assign({ c_mapInTheme: true, c_hudLayout: 'track', c_byMode: false }, o.values || {}) }, o.world || {}));
    await io();
    w.vis = (v) => { w.visFns.forEach((fn) => fn('MAIN', v)); };
    w.frame = () => PC.frame(w);
    return w;
}
const ERRORS = [];
function done(w) {
    try { if (w && w.woc) w.woc.close(); } catch (e) { /* gone */ }
    if (w && w.logLines) w.logLines.forEach((l) => { if (/^E /.test(l) && ERRORS.length < 50) ERRORS.push(w.name + ': ' + l); });
}
/** Open «Карта» from the main screen (its card), and settle the sockets. */
async function openMap(w) {
    const s = await w.frame();
    const i = s.keys.indexOf('map');
    if (i < 0) throw new Error('no map card on the main screen (' + s.keys.join(' ') + ')');
    await PC.pressAt(w, s, i);
    await pass(600, 100);
    return w.frame();
}
/** 0.36 (A7): from «Карта», «Ещё › Подробнее»: the reasons as they came (page_map.js raw()), and back to «Карта». */
async function rawOf(w) {
    let s = await PC.pressKey(w, await w.frame(), 'open:mapMore');
    s = await PC.pressKey(w, s, 'open:mapRaw');
    await pass(200, 100);
    s = await w.frame();
    const raw = PM.raw(w.page).slice();
    await PC.back(w); await PC.back(w); await pass(300, 100);
    return raw;
}
const ctlOpen = () => R.live > 0 && !!R.owner;
const linesOf = (who) => (who === 'render' ? R.lines : P.lines);
const cmds = (re) => P.lines.filter((l) => re.test(l));

/* ---------------- 1. waze.js: the status file's new fields, the 10 s rule ---------------- */
async function statusFile() {
    const T = '1 status.json';
    const file = path.join(TMP, 'status.json');
    const lines = [];
    const wz = new Waze({ status: file }, { info: (s) => lines.push(s), warn: (s) => lines.push(s), error: (s) => lines.push(s) }, () => {});
    wz.statusPath = file;                 // (page_check.js's WAZE_STATUS points elsewhere)
    const poll = async () => { wz._poll(); await until(() => false, 30); await io(); };
    const full = { state: 'showing', target: 'map', hosted: 1, reason: 'x'.repeat(400), cluster: 1, hud: 0, hud_width_pct: 70, hud_max_pct: 100, hud_x: -40, hud_y: 20, hud_width_asked: 75,
        hud_x_asked: -40, hud_y_asked: 25, hud_keep_shown: 1, hud_turn_card: 0, hud_card: 'no_route', hud_others: 'Cat Clusters', hide_bmw_guidance: 1, hud_why: 'w'.repeat(60),
        source: 'mirror', mirror: 'carplay', mirror_state: 'showing', mirror_why: '', mirror_crop: 'map', mirror_crop_now: 'route', mirror_zoom: 2, mirror_dx: -1, mirror_dy: 3, mirror_fps: 10, mirror_rate: 9.6 };
    fs.writeFileSync(file, JSON.stringify(full));
    await poll();
    const m = wz.st && wz.st.map;
    ok(!!m && m.cluster === 1 && m.hud === 0 && m.hud_width_pct === 70 && m.hud_max_pct === 100 && m.hud_x === -40 && m.hud_y === 20 && m.hud_width_asked === 75 && m.hud_x_asked === -40 &&
        m.hud_y_asked === 25 && m.hud_keep_shown === 1 && m.hud_turn_card === 0 && m.hud_card === 'no_route' && m.hud_others === 'Cat Clusters' && m.hide_bmw_guidance === 1,
        T + ': the map\'s fields kept (cluster, hud, sizes, places, asked, keep shown, turn card, others, BMW\'s arrow)', J(m));
    ok(!!m && m.mirror && m.mirror.mode === 'carplay' && m.mirror.state === 'showing' && m.mirror.crop === 'map' && m.mirror.zoom === 2 && m.mirror.dx === -1 && m.mirror.dy === 3 && m.mirror.fps === 10 &&
        m.mirror.rate === 9.6 && m.mirror.source === 'mirror', T + ': the copy\'s fields kept while the line has "mirror"', J(m && m.mirror));
    ok(!!m && wz.st.reason.length === 160 && m.hud_why.length === 24, T + ': strings cut short (reason 160, hud_why 24)', J([wz.st && wz.st.reason.length, m && m.hud_why.length]));
    fs.writeFileSync(file, JSON.stringify({ state: 'showing', target: 'map', cluster: '1', hud: true, hud_width_pct: '70', hud_x: { a: 1 }, hud_y: null, hud_keep_shown: 2, hud_others: 5, hud_card: ['on'] }));
    await poll();
    const g = wz.st && wz.st.map;
    ok(!!g && g.cluster === null && g.hud === null && g.hud_width_pct === null && g.hud_x === null && g.hud_y === null && g.hud_keep_shown === null && g.hud_others === '' && g.hud_card === '' && g.mirror === null,
        T + ': junk dropped (a string for a number, true for 1, 2 for a switch, an object, an array); no "mirror": no copy', J(g));
    // the 10 s rule: a file 9 s old is the render's status, 11 s old is none
    fs.writeFileSync(file, JSON.stringify({ state: 'showing', target: 'map', cluster: 1 }));
    const at = (s) => { const t = (Date.now() - s * 1000) / 1000; fs.utimesSync(file, t, t); };
    at(9); await poll();
    const fresh = !!wz.st;
    at(11); await poll();
    ok(fresh && wz.st === null && wz.info().code === 'notRunning', T + ': 9 s old: the status; 11 s old: none (Maps on cluster is not running), the 10 s rule as before', J([fresh, wz.st]));
    at(0); await poll();
    ok(!!wz.st && wz.stAt > 0, T + ': read again: kept with the time it was read (woc_ctl.js takes the newer of the file and its socket)', String(wz.stAt));
    // a steady line keeps its old time (the render writes the file only when its line changes): idle with no phone
    // stream, not supported; the file there means the render runs (its runtime folder goes when its service stops)
    fs.writeFileSync(file, JSON.stringify({ state: 'idle', target: 'map', cluster: 1, hud: 1, hud_why: 'no_phone_stream' }));
    at(60); await poll();
    const idle60 = wz.st && wz.st.state;
    fs.writeFileSync(file, JSON.stringify({ state: 'unsupported', target: '', reason: 'Unavailable' }));
    at(600); await poll();
    ok(idle60 === 'idle' && !!wz.st && wz.st.state === 'unsupported' && wz.info().code === 'unsupported', T + ': a steady line 60 s (idle) or 10 min (not supported) old: still the render\'s status', J([idle60, wz.st && wz.st.state]));
    try { fs.unlinkSync(file); } catch (e) { /* gone */ }
    await poll();
    ok(wz.st === null && wz.info().code === 'notRunning', T + ': the file gone (the render\'s service stopped): none', J(wz.st));
    clearInterval(wz.timer);
    try { fs.unlinkSync(file); } catch (e) { /* gone */ }
}

/* ---------------- 2. ctl.sock ---------------- */
async function ctlSocket() {
    const T = '2 ctl.sock';
    let w = await world(T + ' open');
    await pass(2000);
    ok(R.connects.length === 0, T + ': the main screen alone: no connection to the render', String(R.connects.length));
    let s = await openMap(w);
    ok(R.connects.length === 1 && ctlOpen() && w.woc.owner(), T + ': «Карта» opened, the screen seen: one connection, ours', J([R.connects.length, ctlOpen()]));
    // Back: gone within a second
    let t = vnow();
    await PC.back(w); await pass(1000, 100);
    ok(R.live === 0 && R.closes.length === 1 && R.closes[0] - t <= 1000, T + ': «‹ Назад» (the controller\'s back): the connection gone within 1 s', J([R.live, R.closes.map((x) => x - t)]));
    // the «‹ Назад» button
    s = await openMap(w);
    t = vnow();
    await PC.pressKey(w, s, 'back'); await pass(1000, 100);
    ok(R.live === 0 && R.closes.length === 2 && R.closes[1] - t <= 1000, T + ': the «‹ Назад» button: gone within 1 s', J([R.live, R.closes.length]));
    // «Ещё ›» over it: the render's socket goes, patchd's stays
    s = await openMap(w);
    const pc0 = P.connects.length;
    t = vnow();
    s = await PC.pressKey(w, s, 'open:mapMore'); await pass(1000, 100);
    ok(R.live === 0 && R.closes[R.closes.length - 1] - t <= 1000 && P.live === 1 && P.connects.length === pc0, T + ': «Ещё ›» opened over «Карта»: the render\'s socket gone within 1 s, patchd\'s kept',
        J([R.live, P.live, P.connects.length - pc0]));
    // back to «Карта»: ours again
    await PC.back(w); await pass(600, 100);
    ok(R.live === 1 && ctlOpen(), T + ': back to «Карта» from «Ещё»: the render\'s socket ours again', J([R.live]));
    // the screen hidden: gone within 1 s; 10 min hidden: no connection at all, to either
    t = vnow();
    w.vis(false); await pass(1000, 100);
    ok(R.live === 0 && P.live === 0, T + ': the screen hidden with «Карта» on top: both sockets gone within 1 s', J([R.live, P.live]));
    const rc = R.connects.length, pcn = P.connects.length;
    await pass(600000, 5000);
    ok(R.connects.length === rc && P.connects.length === pcn, T + ': 10 min hidden: 0 connections (render ' + (R.connects.length - rc) + ', patchd ' + (P.connects.length - pcn) + ')');
    w.vis(true); await pass(600, 100);
    ok(R.live === 1 && ctlOpen(), T + ': seen again with «Карта» on top: ours again');
    done(w);
    await pass(1500, 250);
    // hidden from the start: «Карта» opened while not seen (its open hook): no connection
    w = await world(T + ' hidden');
    w.vis(false); await pass(4000, 250);          // (the page's start had its peek: patchd's status)
    const hp = P.connects.length;
    w.page.open({ v: 'map' }); await pass(3000, 250);
    ok(R.connects.length === 0 && P.connects.length === hp, T + ': «Карта» on top while the screen is hidden: 0 connections', J([R.connects.length, P.connects.length - hp]));
    done(w);
    await pass(1500, 250);

    // busy: the old app holds the socket
    w = await world(T + ' busy');
    R.busyAll = true;
    s = await openMap(w);
    const c0 = R.connects[0];
    await pass(60000, 250);
    const gaps = R.connects.slice(1).map((x, i) => x - R.connects[i]);
    ok(R.connects.length >= 2 && gaps[0] >= 1000 && gaps[0] < 2000 && gaps.slice(1).every((g) => g >= 5000) && R.connects.length <= 14,
        T + ': "busy": tried again after 1 s, then every 5 s (' + R.connects.length + ' connections in 60 s)', J(gaps.slice(0, 6)));
    ok(R.maxLive <= 1, T + ': "busy": never more than one connection at a time', String(R.maxLive));
    ok(R.busyData === '' && R.lines.length === 0, T + ': "busy": not a byte written to the render', clip(R.busyData));
    s = await w.frame();
    ok(s.has(/Открыты «Карты на приборах»: закройте их, чтобы менять здесь/) && s.keys.indexOf('set:show') < 0 && s.keys.indexOf('set:mapInTheme') >= 0,
        T + ': "busy": said under the title, the rows that need the render take no press', clip(s.keys.join(' ')));
    const before = R.connects.length;
    await PC.back(w); await pass(30000, 1000);
    ok(R.connects.length === before, T + ': "busy": left the view: tried no more', String(R.connects.length - before));
    R.busyAll = false;
    done(w);
    await pass(1500, 250);

    // while ours, the render's last line stands however old: it sends its owner only changes (O-2)
    {
        R.reset(); P.reset();
        R.quiet = true;
        R.st = Object.assign({}, R.base, { state: 'idle', hud_why: 'no_phone_stream', hud_state: 'idle' });
        const wc = await link();
        await pass(12000, 1000);
        const W12 = wc.W();
        ok(wc.owner() && !!W12 && W12.state === 'idle' && W12.map && W12.map.hud_why === 'no_phone_stream' && wc.shown('hud_width_pct') === 57,
            T + ': ours, the render quiet 12 s (nothing changed): its last line still the status (the HUD rows stay)', J([wc.owner(), W12 && W12.state]));
        R.quiet = false;
        wc.close();
        await pass(1500, 250);
    }
    // a line of 64 KiB without a newline drops it
    w = await world(T + ' long line');
    s = await openMap(w);
    const was = R.closes.length;
    R.owner.write('{"ev":"status","reason":"' + 'x'.repeat(66000));
    await pass(300, 50);
    ok(R.closes.length > was, T + ': a line over 64 KiB without a newline: the connection dropped', J([R.closes.length - was]));
    await PC.back(w);
    done(w);
    await pass(1500, 250);
    ok(c0 >= 0, T + ': (the stand-in ran)');
}

/* ---------------- 3. patch.sock ---------------- */
async function patchSocket() {
    const T = '3 patch.sock';
    let w = await world(T);
    // the page started with the screen seen: one peek (patchd's status never seen), closed once the status came
    await pass(4000, 250);
    ok(P.connects.length === 1 && P.live === 0 && !!w.woc.ps, T + ': the main screen seen: one peek, closed after the status', J([P.connects.length, P.live]));
    // within 5 min: no more peeks however often the main screen comes into view
    for (let i = 0; i < 4; i++) { w.vis(false); await pass(30000, 5000); w.vis(true); await pass(30000, 5000); }
    ok(P.connects.length === 1, T + ': the main screen seen again 4 times in 4 min: no other peek', String(P.connects.length));
    await pass(90000, 5000);
    w.vis(false); await pass(1000); w.vis(true); await pass(4000, 250);
    ok(P.connects.length === 2 && P.live === 0, T + ': over 5 min later, the main screen seen: one more peek', String(P.connects.length));
    // hidden: none
    w.vis(false);
    const n = P.connects.length;
    await pass(700000, 10000);
    ok(P.connects.length === n, T + ': 11 min hidden: no peek', String(P.connects.length - n));
    w.vis(true); await pass(4000, 250);
    // «Карта»: held; «Карта › Ещё»: still the same; the main screen: gone
    const n2 = P.connects.length;
    let s = await openMap(w);
    ok(P.live === 1 && P.connects.length === n2 + 1, T + ': «Карта» seen: patchd\'s socket held', J([P.live, P.connects.length - n2]));
    s = await PC.pressKey(w, s, 'open:mapMore'); await pass(1000, 100);
    ok(P.live === 1 && P.connects.length === n2 + 1, T + ': «Карта › Ещё»: the same connection held', J([P.live, P.connects.length - n2]));
    // 30 min of work without a press: not one {"cmd":"status"}
    await PC.back(w); await pass(600, 100);
    for (let i = 0; i < 30; i++) { P.set({ wifi: { band: i % 2 ? '5' : '2.4' } }); await pass(60000, 10000); }
    ok(cmds(/"cmd":"status"/).length === 0, T + ': 30 min with «Карта» open and statuses coming: 0 {"cmd":"status"}', String(cmds(/"cmd":"status"/).length));
    // «Обновить состояние» (0.36: the developer's row): one per press, 10 s apart
    const D = require(path.join(SHARED, 'page_dev.js')), devWas = D.devOn;
    D.devOn = () => true;
    s = await PC.pressKey(w, await w.frame(), 'open:mapMore'); await pass(300, 100);
    s = await w.frame();
    s = await PC.pressKey(w, s, 'status'); await pass(300, 100);
    s = await w.frame();
    const st1 = cmds(/"cmd":"status"/).length;
    ok(st1 === 1 && s.keys.indexOf('status') < 0 && s.has(/можно снова через \d+ с/), T + ': «Обновить состояние»: one {"cmd":"status"}, the button waits 10 s', J([st1, s.keys.indexOf('status')]));
    w.woc.refresh(); await pass(300, 100);
    ok(cmds(/"cmd":"status"/).length === 1, T + ': pressed again within 10 s: nothing sent', String(cmds(/"cmd":"status"/).length));
    await pass(10000, 1000);
    s = await w.frame();
    s = await PC.pressKey(w, s, 'status'); await pass(300, 100);
    ok(cmds(/"cmd":"status"/).length === 2, T + ': 10 s later: one more', String(cmds(/"cmd":"status"/).length));
    D.devOn = devWas;
    s = await w.frame();
    ok(s.keys.indexOf('status') < 0 && !s.has(/^Обновить состояние$/), T + ': (0.36) without the developer mode no «Обновить состояние» on «Карта › Ещё»', s.keys.join(' '));
    // the main screen: patchd's socket goes
    await PC.back(w); await PC.back(w); await pass(1000, 100);
    ok(P.live === 0, T + ': back on the main screen: patchd\'s socket gone', String(P.live));
    done(w);
    await pass(1500, 250);
}

/* ---------------- 4. the pairs and every byte of C.3 ---------------- */
/** A WocCtl of its own on the stand-ins, both sockets held (no page). */
async function link(o) {
    o = o || {};
    const lines = [];
    const hub = o.hub || null;
    const wc = new WocCtl({ log: { info: (s) => lines.push(s), warn: (s) => lines.push('W ' + s), error: (s) => lines.push('E ' + s) }, hub, motion: o.motion || { demo: () => false, stage: () => 'P', gear: () => 0 } });
    wc.lines = lines;
    wc.want({ ctl: true, patch: true, view: true });
    await pass(800, 100);
    return wc;
}
const BYTES = [
    ['show cluster', (w) => w.show('cluster'), '{"cmd":"cluster","on":"1"}\n{"cmd":"hud","on":"0"}\n', '{"cmd":"cluster","on":1}\n{"cmd":"hud","on":0}\n'],
    ['show HUD', (w) => w.show('hud'), '{"cmd":"cluster","on":"0"}\n{"cmd":"hud","on":"1"}\n', '{"cmd":"cluster","on":0}\n{"cmd":"hud","on":1}\n'],
    ['show both', (w) => w.show('both'), '{"cmd":"cluster","on":"1"}\n{"cmd":"hud","on":"1"}\n', '{"cmd":"cluster","on":1}\n{"cmd":"hud","on":1}\n'],
    ['show nowhere', (w) => w.show('none'), '{"cmd":"cluster","on":"0"}\n{"cmd":"hud","on":"0"}\n', '{"cmd":"cluster","on":0}\n{"cmd":"hud","on":0}\n'],
    ['HUD size 60', (w) => w.hudSize(60), '{"cmd":"hud","hud_width_pct":"60"}\n', '{"cmd":"hud-size","hud_width_pct":60}\n'],
    ['HUD place 10, -20', (w) => w.hudPos(10, -20), '{"cmd":"hud","hud_x":"10","hud_y":"-20"}\n', '{"cmd":"hud-pos","hud_x":10,"hud_y":-20}\n'],
    ['over BMW\'s windows', (w) => w.keepShown(true), '{"cmd":"hud","hud_keep_shown":"1"}\n', '{"cmd":"hud-keep-shown","on":1}\n'],
    ['the HUD\'s turn arrow', (w) => w.turnCard(true), '{"cmd":"turn_card","hud":"1"}\n', ''],
    ['BMW\'s arrow hidden', (w) => w.guide(true), '{"cmd":"guide","hide":1}\n', ''],
    ['the window: the map', (w) => w.mirror('mode', 'off'), '{"cmd":"mirror","mode":"off"}\n', ''],
    ['the window: a copy', (w) => w.mirror('mode', 'carplay'), '{"cmd":"mirror","mode":"carplay"}\n', ''],
    ['crop map', (w) => w.mirror('crop', 'map'), '{"cmd":"mirror","crop":"map"}\n', ''],
    ['crop map_cards', (w) => w.mirror('crop', 'map_cards'), '{"cmd":"mirror","crop":"map_cards"}\n', ''],
    ['crop full', (w) => w.mirror('crop', 'full'), '{"cmd":"mirror","crop":"full"}\n', ''],
    ['zoom +1', (w) => w.mirror('zoom', '+1'), '{"cmd":"mirror","zoom":"+1"}\n', ''],
    ['zoom -1', (w) => w.mirror('zoom', '-1'), '{"cmd":"mirror","zoom":"-1"}\n', ''],
    ['zoom 0', (w) => w.mirror('zoom', '0'), '{"cmd":"mirror","zoom":"0"}\n', ''],
    ['shift up', (w) => w.mirror('shift', 'up'), '{"cmd":"mirror","shift":"up"}\n', ''],
    ['shift down', (w) => w.mirror('shift', 'down'), '{"cmd":"mirror","shift":"down"}\n', ''],
    ['shift left', (w) => w.mirror('shift', 'left'), '{"cmd":"mirror","shift":"left"}\n', ''],
    ['shift right', (w) => w.mirror('shift', 'right'), '{"cmd":"mirror","shift":"right"}\n', ''],
    ['shift reset', (w) => w.mirror('shift', 'reset'), '{"cmd":"mirror","shift":"reset"}\n', ''],
    ['fps 5', (w) => w.mirror('fps', '5'), '{"cmd":"mirror","fps":"5"}\n', ''],
    ['fps 10', (w) => w.mirror('fps', '10'), '{"cmd":"mirror","fps":"10"}\n', ''],
    ['fps 15', (w) => w.mirror('fps', '15'), '{"cmd":"mirror","fps":"15"}\n', ''],
    ['turn the map off', (w) => w.revert(), '', '{"cmd":"revert"}\n'],
    ['read the state again', (w) => w.refresh(), '', '{"cmd":"status"}\n'],
];
/** A fresh sample of standing still (the lever P comes from link()'s motion). */
function park(wc) { wc.spd.v = 0; wc.spd.at = mono(); wc.spd.still = mono() - 10000; }
async function pairs() {
    const T = '4 pairs';
    R.reset(); P.reset();
    const wc = await link();
    ok(wc.owner() && wc.patchUp() && wc.can('pair').ok, T + ': both sockets held, no own settings: a pair may go', J(wc.can('pair')));
    for (const b of BYTES) {
        const r0 = R.data.length, p0 = P.data.length, s0 = wc.counts.sent.length;
        park(wc);
        b[1](wc);
        await pass(700, 100);
        const r = R.data.slice(r0), p = P.data.slice(p0);
        ok(r === b[2] && p === b[3], T + ': ' + b[0] + ': the render ' + J(b[2]) + (b[3] ? ', patchd ' + J(b[3]) : ''), 'got ' + J(r) + ' / ' + J(p));
        if (b[2] && b[3]) {
            const order = wc.counts.sent.slice(s0).map((x) => x.split(' ')[0]);
            const last = order.lastIndexOf('ctl'), first = order.indexOf('patch');
            ok(last >= 0 && first > last, T + ': ' + b[0] + ': every line to the render before patchd\'s', order.join(' '));
        }
    }
    // patchd's replies: ok (nothing more); each line of a pair answered
    ok(P.lines.filter((l) => /"on":"/.test(l)).length === 0, T + ': patchd never got "on" as a string', clip(P.lines.join(' | ')));
    // apply: plain, with "view":"map" over a wide or classic view; reboot; carplay-restart
    const apply = async (ps) => {
        wc.ps = Object.assign({}, P.ps, ps); wc.psAt = mono();
        park(wc);
        const p0 = P.data.length;
        wc.apply();
        await pass(100, 50);
        return P.data.slice(p0);
    };
    const base = { state: 'original', busy: null, restart: { state: 'idle' }, pending: undefined, conflict: undefined };
    ok(await apply(Object.assign({}, base, { view: 'map' })) === '{"cmd":"apply","panel":"high","mode":"avb"}\n', T + ': apply over the map view: {"cmd":"apply","panel":"high","mode":"avb"}');
    ok(await apply(Object.assign({}, base, { view: undefined })) === '{"cmd":"apply","panel":"high","mode":"avb"}\n', T + ': apply without a view in the status: no "view"');
    ok(await apply(Object.assign({}, base, { view: 'wide' })) === '{"cmd":"apply","panel":"high","mode":"avb","view":"map"}\n', T + ': apply over the wide view: "view":"map" last');
    ok(await apply(Object.assign({}, base, { view: 'classic' })) === '{"cmd":"apply","panel":"high","mode":"avb","view":"map"}\n', T + ': apply over the classic view: "view":"map" last');
    // K-5: one press, one line: a second apply before patchd's next status (or its refusal) sends nothing
    {
        await pass(1500, 250);
        wc.ps = Object.assign({}, P.ps, base, { view: 'map' }); wc.psAt = mono();
        park(wc);
        const a0 = cmds(/"cmd":"apply"/).length;
        const r1 = wc.apply(), r2 = wc.apply();
        await pass(200, 50);
        const busyNow = wc.can('apply');
        await pass(2000, 250);
        ok(r1 === true && r2 === false && cmds(/"cmd":"apply"/).length - a0 === 1 && busyNow.why !== null,
            T + ': apply pressed twice before patchd\'s status: one line (the second waits for patchd)', J([r1, r2, cmds(/"cmd":"apply"/).length - a0, busyNow]));
        // a refusal of the operation already under way goes once patchd's status shows it running
        wc._said('refused', 'apply', 'another operation is running');
        P.set({ busy: 'carplay' });
        await pass(200, 50);
        ok(wc.msg === null, T + ': a refusal of apply, then patchd\'s status with the operation under way: the refusal gone', J(wc.msg));
        P.set({ busy: null });
        await pass(200, 50);
    }
    wc.close();
    await pass(1500, 250);
    R.reset(); P.reset();

    // nothing at all: own settings, no patchd, the render busy
    const none = async (what, set, after) => {
        const w2 = await link();
        await set(w2);
        await pass(300, 100);
        const r0 = R.data.length, p0 = P.data.length;
        const rets = [w2.show('both'), w2.hudSize(60), w2.hudPos(10, 10), w2.keepShown(true)];
        await pass(800, 100);
        ok(rets.every((x) => x === false) && R.data.length === r0 && P.data.length === p0 && !w2.can('pair').ok, T + ': ' + what + ': not a byte to either socket, the rows off (' + w2.can('pair').why + ')',
            J([R.data.slice(r0), P.data.slice(p0)]));
        if (after) await after(w2);
        w2.close();
        await pass(1500, 250);
        R.reset(); P.reset();
    };
    await none('own settings (own_settings true)', (w2) => { w2.ps = Object.assign({}, w2.ps, { own_settings: true }); });
    await none('a status without own_settings (an older patchd)', (w2) => { const o = Object.assign({}, w2.ps); delete o.own_settings; w2.ps = o; });
    await none('no patchd (its socket not there)', (w2) => { w2.want({ ctl: true, patch: false, view: true }); });
    await none('the render busy (the old app holds it)', async (w2) => {
        R.busyAll = true;
        try { R.owner.destroy(); } catch (e) { /* gone */ }
        await pass(6500, 250);
        ok(w2.ctl.busy === true, T + ': (the old app took the render\'s socket: "busy")', J([w2.ctl.busy, R.connects.length]));
    }, async () => { ok(R.busyData === '', T + ': the render busy: not a byte on its "busy" connections', clip(R.busyData)); R.busyAll = false; });

    // refused "profile": the render put back to patchd's settings, only what differs; own settings until the next status
    R.st.cluster = 1; R.st.hud = 0;
    const w3 = await link();
    w3.ps.own_settings = false;
    P.ps.own_settings = true;                       // patchd learnt of a driver's own settings since its last status
    P.saved = { cluster: 1, hud: 0, hud_width_pct: 0, hud_offset_x: 0, hud_offset_y: 0, hud_keep_shown: 0 };
    const r0 = R.lines.length;
    w3.show('both');
    await pass(1200, 100);
    const back = R.lines.slice(r0);
    ok(J(back) === J(['{"cmd":"cluster","on":"1"}', '{"cmd":"hud","on":"1"}', '{"cmd":"hud","on":"0"}']),
        T + ': refused "profile": the render gets back only what differs (hud 0; cluster was 1 already)', J(back));
    ok(!w3.can('pair').ok && w3.can('pair').why === 'own' && w3.msg && w3.msg.kind === 'own', T + ': refused "profile": own settings from now on (the rows off, said)', J([w3.can('pair'), w3.msg]));
    const p1 = P.data.length;
    w3.hudSize(70);
    await pass(300, 100);
    ok(P.data.length === p1, T + ': refused "profile": the next press sends nothing', clip(P.data.slice(p1)));
    P.set({ own_settings: false });
    await pass(300, 100);
    ok(w3.can('pair').ok, T + ': the next status says no own settings: the rows on again', J(w3.can('pair')));
    ok(w3.msg === null, T + ': ... and «Свои настройки водителей…» gone with it (O-9)', J(w3.msg));
    // O-9: an answer goes by itself after 30 s, and when the views are left
    w3._said('refused', 'reboot', 'no restart is pending');
    await pass(29000, 1000);
    const still29 = !!w3.msg;
    await pass(2000, 500);
    ok(still29 && w3.msg === null, T + ': a refusal shown 30 s, then gone by itself', J([still29, w3.msg]));
    w3._said('refused', 'reboot', 'no restart is pending');
    w3.want({ ctl: false, patch: false, view: false });
    await pass(300, 100);
    ok(w3.msg === null, T + ': the views left: the answer gone with them', J(w3.msg));
    // a reply ok:false for another reason: said, the render put back the same way
    P.ps.own_settings = false;
    w3.close();
    await pass(1500, 250);
}

/* ---------------- 5. the rules of C.5 ---------------- */
function rulesLink(ps, o) {
    o = o || {};
    const wc = new WocCtl({ log: { info() {}, warn() {}, error() {} }, motion: o.motion || { demo: () => false, stage: () => 'P', gear: () => 0 } });
    wc.ctl.sock = { write() { return true; }, end() {}, destroy() {} }; wc.ctl.owner = true;
    wc.pt.sock = { write() { return true; }, end() {}, destroy() {} }; wc.pt.kind = 'hold';
    wc.ps = ps; wc.psAt = 0;
    wc.files = { at: Infinity, reading: false, marker: o.M || null, installed: true };
    const t = process.hrtime(), now = t[0] * 1000 + t[1] / 1e6;
    wc.spd = { sub: null, starting: false, v: o.kmh === undefined ? 0 : o.kmh, at: now - (o.age || 100), still: (o.kmh || 0) < 1 ? now - (o.stillMs === undefined ? 10000 : o.stillMs) : 0, n: 1 };
    return wc;
}
const PS = (o) => Object.assign({ ev: 'status', state: 'patched', mode: 'avb', safe: null, mapurl: 'patched', view: 'map', removable: true, busy: null, restart: { state: 'idle' }, own_settings: false,
    carplay_restart: { possible: true, state: 'idle', left: 5 } }, o || {});
function rules() {
    const T = '5 rules';
    const row = (name, ps, o, want) => {
        const wc = rulesLink(ps, o);
        const got = {};
        Object.keys(want).forEach((k) => { const c = wc.can(k); got[k] = c.ok ? (c.why ? 'ok:' + c.why : 'ok') : c.why + (c.n !== null && c.n !== undefined ? ':' + c.n : ''); });
        ok(Object.keys(want).every((k) => (want[k] instanceof RegExp ? want[k].test(got[k]) : got[k] === want[k])), T + ': ' + name + ' -> ' + Object.keys(want).map((k) => k + ' ' + want[k]).join(', '), J(got));
        wc.close();
    };
    const fut = () => Date.now() + 5 * 60000;
    // patchd's states x «Включить карту» (apply), «Выключить карту» (revert), «Перезапустить iDrive» (reboot)
    row('original', PS({ state: 'original', removable: false }), {}, { apply: 'ok', revert: 'notRemovable', reboot: 'noPending' });
    row('original, removed by the owner', PS({ state: 'original', removed: 'user', removable: true }), {}, { apply: 'ok', revert: 'ok' });
    row('original, recovered 3 (asked first)', PS({ state: 'original', recovered: 3 }), {}, { apply: 'ok:recovered' });
    row('patched, all well', PS(), {}, { apply: 'notNeeded', revert: 'ok', reboot: 'noPending' });
    row('patched, a safe area of another plan', PS({ safe: '504x368+286+72' }), {}, { apply: 'ok:update' });
    row('patched, URL edits outdated', PS({ mapurl: 'outdated' }), {}, { apply: 'ok:update' });
    row('patched, mode fifo', PS({ mode: 'fifo' }), {}, { apply: 'ok:update' });
    row('unknown with a reason', PS({ state: 'unknown', reason: 'carplay_patch status failed' }), {}, { apply: 'ok' });
    row('error', PS({ state: 'error', reason: 'x' }), {}, { apply: 'ok' });
    row('pending apply', PS({ state: 'unknown', pending: 'apply', carplay: 'deferred' }), {}, { apply: 'pending', reboot: 'ok', restart: 'pending' });
    row('pending revert', PS({ state: 'unknown', pending: 'revert', carplay: 'deferred' }), {}, { apply: 'pending', reboot: 'ok' });
    row('the marker of this boot, nothing pending in the status', PS({ state: 'original' }), { M: { action: 'apply' } }, { apply: 'pending', reboot: 'ok', restart: 'pending' });
    row('carplay deferred alone', PS({ carplay: 'deferred' }), {}, { reboot: 'ok' });
    ['carplay', 'aa', 'restart', 'carplay-restart'].forEach((b) => row('busy ' + b, PS({ state: 'original', busy: b, pending: 'apply' }), {}, { apply: 'busy', revert: 'busy', reboot: 'busy', restart: 'busy' }));
    row('a head-unit restart under way', PS({ state: 'original', restart: { state: 'restarting' } }), {}, { apply: 'busy', reboot: 'busy' });
    row('conflict "built in on this cluster (...)"', PS({ state: 'original', conflict: 'built in on this cluster (ID7 HIGH)' }), {}, { apply: 'conflict' });
    row('conflict "not supported on this car (...)"', PS({ state: 'original', conflict: 'not supported on this car (head unit: X)' }), {}, { apply: 'conflict' });
    row('conflict "carplay was modified by something else"', PS({ state: 'original', conflict: 'carplay was modified by something else' }), {}, { apply: 'ok' });
    row('reboot: the restart limit (possibleAt in 5 min)', PS({ pending: 'apply', restart: { state: 'idle', possibleAt: fut() } }), {}, { reboot: /^waitMin:5$/ });
    row('reboot: the last one failed (its reason shown), possible', PS({ pending: 'apply', restart: { state: 'failed', code: 'refused', reason: 'nsm refused' } }), {}, { reboot: 'ok' });
    row('reboot: moving', PS({ pending: 'apply' }), { kmh: 30 }, { reboot: 'moving' });
    // K-2 / O-4: turning the patch on or off restarts CarPlay at once where patchd can: parked only, as the restart
    row('apply: moving', PS({ state: 'original', removable: false }), { kmh: 30 }, { apply: 'moving' });
    row('apply: the lever in D', PS({ mapurl: 'outdated' }), { motion: { demo: () => false, stage: () => 'D' } }, { apply: 'notP' });
    row('apply: no speed', PS({ state: 'original', recovered: 3 }), { kmh: null }, { apply: 'noSpeed' });
    row('revert: moving', PS(), { kmh: 30 }, { revert: 'moving' });
    row('revert: the demo', PS(), { motion: { demo: () => true, stage: () => 'P' } }, { revert: 'demo' });
    row('apply, revert: parked, the lever not told, standing 2 s', PS({ state: 'original', removed: 'user', removable: true }), { stillMs: 2000, motion: { demo: () => false, stage: () => undefined, gear: () => 0 } }, { apply: 'hold:3', revert: 'hold:3' });
    // the CarPlay restart (C.5's reasons, the first that holds)
    row('carplay_restart: none (woc 0.16.10)', PS({ carplay_restart: undefined }), {}, { restart: 'old' });
    row('carplay_restart: possible false', PS({ carplay_restart: { possible: false, blocked: 'recmgr did not load a carplay restart entry this boot', state: 'idle', left: 5 } }), {}, { restart: 'impossible' });
    row('carplay_restart: possible null', PS({ carplay_restart: { possible: null, state: 'idle', left: 5 } }), {}, { restart: 'unknown' });
    row('carplay_restart: left 0', PS({ carplay_restart: { possible: true, state: 'done', left: 0 } }), {}, { restart: 'limit' });
    row('carplay_restart: possibleAt in 80 s', PS({ carplay_restart: { possible: true, state: 'done', left: 4, possibleAt: Date.now() + 80000 } }), {}, { restart: 'wait:80' });
    row('carplay_restart: restarting', PS({ busy: 'carplay-restart', carplay_restart: { possible: true, state: 'restarting', left: 4 } }), {}, { restart: 'busy' });
    row('carplay_restart: the patch off', PS({ state: 'original' }), {}, { restart: 'notPatched' });
    row('carplay_restart: all well, parked', PS(), {}, { restart: 'ok' });
    row('no patchd', null, {}, { apply: 'noLink', reboot: 'noLink', restart: 'noLink', revert: 'noLink' });
    // «стоим»
    const pk = (name, o, want) => {
        const wc = rulesLink(PS(), o);
        const p = wc.parked();
        ok(p.ok === want, T + ': «стоим»: ' + name + ' -> ' + (want ? 'parked' : 'not (' + p.why + ')'), J(p));
        wc.close();
    };
    pk('P, 0 km/h', { kmh: 0, motion: { demo: () => false, stage: () => 'P' } }, true);
    pk('D, 0 km/h', { kmh: 0, motion: { demo: () => false, stage: () => 'D' } }, false);
    pk('the lever not told, 0 km/h for 6 s, no gear', { kmh: 0, stillMs: 6000, motion: { demo: () => false, stage: () => undefined, gear: () => 0 } }, true);
    pk('the lever not told, 0 km/h for 2 s', { kmh: 0, stillMs: 2000, motion: { demo: () => false, stage: () => undefined, gear: () => 0 } }, false);
    pk('the lever not told, 0 km/h for 6 s, gear 3 in', { kmh: 0, stillMs: 6000, motion: { demo: () => false, stage: () => undefined, gear: () => 3 } }, false);
    pk('P, 3 km/h', { kmh: 3, motion: { demo: () => false, stage: () => 'P' } }, false);
    pk('P, 0.9 km/h', { kmh: 0.9, motion: { demo: () => false, stage: () => 'P' } }, true);
    pk('P, the speed 3 s old', { kmh: 0, age: 3000, motion: { demo: () => false, stage: () => 'P' } }, false);
    pk('P, no speed at all', { kmh: null, motion: { demo: () => false, stage: () => 'P' } }, false);
    pk('the demo', { kmh: 0, motion: { demo: () => true, stage: () => 'P' } }, false);
    // O-7: each reason of «стоим» its own code (its own words on the page)
    row('carplay_restart: D', PS(), { motion: { demo: () => false, stage: () => 'D' } }, { restart: 'notP' });
    row('carplay_restart: 3 km/h', PS(), { kmh: 3 }, { restart: 'moving' });
    row('carplay_restart: no speed', PS(), { kmh: null }, { restart: 'noSpeed' });
    row('carplay_restart: the lever not told, standing 2 s', PS(), { stillMs: 2000, motion: { demo: () => false, stage: () => undefined, gear: () => 0 } }, { restart: 'hold:3', reboot: 'noPending' });
    row('carplay_restart: the lever not told, a gear in', PS(), { motion: { demo: () => false, stage: () => undefined, gear: () => 2 } }, { restart: 'notP' });
    row('carplay_restart: the demo', PS(), { motion: { demo: () => true, stage: () => 'P' } }, { restart: 'demo' });
    // L-4: refused, and nothing newer from patchd since: the button off under the refusal
    const refusedRow = (name, rs, psNewer, want) => {
        const wc = rulesLink(PS(), {});
        wc.rs = Object.assign({ phase: 'failed', reason: 'x', at: mono() }, rs);
        wc.psAt = psNewer ? mono() + 1 : mono() - 1000;
        const c = wc.can('restart');
        const got = c.ok ? 'ok' : c.why + (c.n != null ? ':' + c.n : '');
        ok(want instanceof RegExp ? want.test(got) : got === want, T + ': carplay_restart refused (' + name + ')' + (psNewer ? ', a newer status since' : ', nothing newer') + ' -> restart ' + want, got);
        wc.close();
    };
    refusedRow('not-armed', { code: 'not-armed' }, false, 'refused');
    refusedRow('not-patched', { code: 'not-patched' }, false, 'refused');
    refusedRow('boot-limit', { code: 'boot-limit' }, false, 'refused');
    refusedRow('limit, possibleAt in 80 s', { code: 'limit', possibleAt: Date.now() + 80000 }, false, /^wait:(79|80)$/);
    refusedRow('lock, a minute ago', { code: 'lock', at: mono() - 61000 }, false, 'ok');
    refusedRow('not-armed', { code: 'not-armed' }, true, 'ok');
    // K-4: no answer in 5 s, patchd perhaps still at its checks: not asked twice before it says something
    refusedRow('no answer yet', { phase: 'noAnswer', code: null }, false, 'busy');
    refusedRow('no answer, a minute ago', { phase: 'noAnswer', code: null, at: mono() - 61000 }, false, 'ok');
    refusedRow('no answer', { phase: 'noAnswer', code: null }, true, 'ok');
}

/** «стоим» on the car's own speed samples through the hub (polled every second while a «Карта» view is seen). */
async function speedSamples() {
    const T = '5 the car\'s speed';
    const subs = [];
    const hub = { watch: (iface, inst, handlers, log, opts) => { const s = { iface, handlers, opts, shut: 0 }; subs.push(s); return Promise.resolve({ shutdown: () => { s.shut++; return Promise.resolve(); } }); } };
    R.reset(); P.reset();
    const wc = await link({ hub, motion: { demo: () => false, stage: () => undefined, gear: () => 0 } });
    ok(subs.length === 1 && subs[0].iface === 'de.bmw.infotainment.vehicle.Vehicle2' && subs[0].opts && subs[0].opts.pollMs === 1000 && typeof subs[0].handlers.statusCarSpeed2 === 'function',
        T + ': the view seen: Vehicle2 statusCarSpeed2 watched, read every second', J(subs.map((s) => [s.iface, s.opts])));
    const feed = (kmh) => subs[0].handlers.statusCarSpeed2({ speedVehicleCentreOfGravity: kmh === null ? 65535 : Math.round(kmh * 64) });
    feed(0);
    let p = wc.parked();
    ok(!p.ok && p.why === 'hold', T + ': the lever not told, 0 km/h just now: not yet (5 s)', J(p));
    for (let i = 0; i < 6; i++) { await pass(1000); feed(0); }
    p = wc.parked();
    ok(p.ok, T + ': 0 km/h for 6 s, samples each second: parked', J(p));
    await pass(2500);
    ok(!wc.parked().ok && wc.parked().why === 'noSpeed', T + ': no sample for 2.5 s: not parked (no speed)', J(wc.parked()));
    feed(4); feed(0);
    ok(!wc.parked().ok && wc.parked().why === 'hold', T + ': a sample of 4 km/h between: the 5 s start again', J(wc.parked()));
    feed(null);
    ok(!wc.parked().ok, T + ': an invalid sample (65535): not parked', J(wc.parked()));
    // O-6: a gap in the samples: the standing counts from the first sample after it
    for (let i = 0; i < 6; i++) { feed(0); await pass(1000); }
    feed(0);
    const before = wc.parked();
    await pass(3000);
    feed(0);
    ok(before.ok && !wc.parked().ok && wc.parked().why === 'hold', T + ': standing, then 3 s with no sample, then 0 km/h: the 5 s anew', J([before, wc.parked()]));
    for (let i = 0; i < 6; i++) { await pass(1000); feed(0); }
    ok(wc.parked().ok, T + ': ... 0 km/h for 6 s again: parked', J(wc.parked()));
    // O-8: the CarPlay restart button's state in the log, a line when it changes (checked after a drive, not read on the move)
    wc.ps = Object.assign({}, wc.ps, { state: 'patched', busy: null, pending: undefined, carplay_restart: { possible: true, state: 'idle', left: 5 } });
    wc.files = { at: Infinity, reading: false, marker: null, installed: true };
    const logOf = () => wc.lines.filter((l) => /CarPlay restart button/.test(l));
    const l0 = logOf().length;
    wc.can('restart'); wc.can('restart');
    feed(20);
    wc.can('restart'); wc.can('restart');
    ok(J(logOf().slice(l0)) === J(['map: the CarPlay restart button on', 'map: the CarPlay restart button off (moving)']),
        T + ': the restart button in the log when its state changes (on; off (moving)), once each', J(logOf().slice(l0)));
    for (let i = 0; i < 6; i++) { feed(0); await pass(1000); }
    feed(0);
    const parkedBefore = wc.parked().ok;
    wc.want({ ctl: false, patch: false, view: false });
    await pass(300, 100);
    ok(subs[0].shut === 1, T + ': the view gone: the speed watch shut down', String(subs[0].shut));
    // K-1: the views left at a standstill (the car may drive off unseen and stop again); the view again: the 5 s
    // counted anew from what it sees, never from a stop seen before (here back within a second, so no gap rule helps)
    wc.want({ ctl: true, patch: true, view: true });
    await pass(800, 100);
    const feed2 = (kmh) => subs[subs.length - 1].handlers.statusCarSpeed2({ speedVehicleCentreOfGravity: Math.round(kmh * 64) });
    feed2(0);
    p = wc.parked();
    ok(parkedBefore && subs.length === 2 && !p.ok && p.why === 'hold', T + ': parked 6 s, the view left, opened again at a stop: 0 km/h just now is not 5 s of standing', J([parkedBefore, subs.length, p]));
    wc.close();
    await pass(1500, 250);
}

/* ---------------- 6. carplay-restart ---------------- */
const LOST = { state: 'idle', reason: 'Stream lost', hud: 1, hud_state: 'idle', hud_why: 'stream_lost', hud_reason: 'Stream lost: the stream arrives with nothing decoded since 00:18:22' };
const SHOWING = { state: 'showing', reason: '', hud: 1, hud_state: 'showing', hud_why: '', hud_reason: '' };
async function restart() {
    const T = '6 carplay-restart';
    const parkP = (w) => { w.woc.spd.v = 0; w.woc.spd.at = mono(); w.woc.spd.still = mono() - 10000; };
    const keepParked = (w) => { parkP(w); const t = setInterval(() => parkP(w), 500); return () => clearInterval(t); };
    // no «Да»: nothing
    let w = await world(T + ' no', { render: LOST });
    let s = await openMap(w);
    let stop = keepParked(w);
    await pass(600, 100);
    s = await w.frame();
    const i = s.keys.indexOf('restore');
    ok(i >= 0 && s.has(/^Вернуть карту на HUD$/), T + ': the HUD map lost: «Вернуть карту на HUD», active', clip(s.keys.join(' ')));
    if (i >= 0) {
        s = await PC.pressAt(w, s, i);
        ok(!!w.page.confirm && s.has(/^Перезапустить CarPlay\?$/), T + ': pressed: the question first', clip(s.all.join(' / ')));
        await pass(300, 100);
        ok(cmds(/carplay-restart/).length === 0, T + ': the question open: not a byte to patchd', clip(P.lines.join(' | ')));
        s = await PC.pressKey(w, s, 'confirm:no');
        await pass(300, 100);
        s = await PC.pressAt(w, await w.frame(), (await w.frame()).keys.indexOf('restore'));
        s = await PC.pressKey(w, s, 'confirm:close');
        await pass(300, 100);
        ok(cmds(/carplay-restart/).length === 0, T + ': «Отмена» or a press beside the question: nothing sent', String(cmds(/carplay-restart/).length));
        // «Да» with the lever in P (the car tells it): the bytes; the log
        s = await PC.pressAt(w, await w.frame(), (await w.frame()).keys.indexOf('restore'));
        s = await PC.pressKey(w, s, 'confirm:yes');
        await pass(300, 100);
        ok(J(cmds(/carplay-restart/)) === J(['{"cmd":"carplay-restart","confirm":1,"lever":"P","speed_kmh":0,"call":null,"by":"cat-clusters"}']),
            T + ': «Да», the lever in P: {"cmd":"carplay-restart","confirm":1,"lever":"P","speed_kmh":0,"call":null,"by":"cat-clusters"}', J(cmds(/carplay-restart/)));
        ok(w.logLines.some((l) => / map: carplay-restart asked \(lever P, 0 km\/h\)$/.test(l)), T + ': the log: "map: carplay-restart asked (lever P, 0 km/h)"', clip(w.logLines.filter((l) => /map:/.test(l)).join(' | '), 300));
        s = await w.frame();
        ok(s.has(/Перезапускаю CarPlay…/), T + ': taken: «Перезапускаю CarPlay…»', clip(s.all.join(' / ')));
        await pass(1200, 100);
        s = await w.frame();
        ok(s.has(/CarPlay перезапущен, ждём карту…/), T + ': done: «CarPlay перезапущен, ждём карту…»', clip(s.all.join(' / ')));
        R.set(SHOWING);
        await pass(1500, 250);
        s = await w.frame();
        ok(s.has(/^Карта вернулась$/) && s.keys.indexOf('restore') < 0, T + ': the HUD map shown again within 60 s: «Карта вернулась»', clip(s.all.join(' / ')));
        ok(w.logLines.some((l) => /map: carplay-restart reply: restarting/.test(l)) && w.logLines.some((l) => /map: carplay-restart reply: done in 850 ms/.test(l)) &&
            w.logLines.some((l) => /map: the map came back/.test(l)), T + ': the log: a line for each answer, and the map back', clip(w.logLines.filter((l) => /map:/.test(l)).join(' | '), 400));
        ok(!w.logLines.some((l) => /\d{1,3}\.\d{4,}/.test(l) && /map:/.test(l)), T + ': no position in the map\'s log lines');
        await pass(3500, 500);
        s = await w.frame();
        ok(!s.has(/^Карта вернулась$/), T + ': «Карта вернулась» gone after 3 s', clip(s.all.join(' / ')));
    }
    stop(); await PC.back(w); done(w); await pass(1500, 250);

    // the lever not told: lever null
    w = await world(T + ' lever null', { render: LOST });
    if (process.env.MAP_DEBUG) console.log('DBG', J(R.st), R.connects.length, R.live, !!R.owner);
    w.engines.forEach((e) => { if (e.hud && e.hud.demo && e.hud.demo.real) e.hud.demo.real.live.stage = undefined; });
    s = await openMap(w);
    if (process.env.MAP_DEBUG) console.log('DBG2', R.connects.length, R.live, !!R.owner, w.woc.ctl.owner, !!w.woc.ctl.sock, w.woc.ctl.busy, J(w.woc.wanted), w.page.top().v, w.page.seen);
    stop = keepParked(w);
    await pass(600, 100);
    s = await w.frame();
    if (process.env.MAP_DEBUG) console.log('DBG4', R.connects.length, R.live, R.closes.length, w.woc.ctl.owner, !!w.woc.ctl.sock, J(w.woc.W() && w.woc.W().map && w.woc.W().map.hud_why), w.woc.ctl.stAt, mono(), J(w.woc.can('restart')));
    if (s.keys.indexOf('restore') >= 0) { s = await PC.pressKey(w, s, 'restore'); s = await PC.pressKey(w, s, 'confirm:yes'); await pass(300, 100); }
    ok(J(cmds(/carplay-restart/)) === J(['{"cmd":"carplay-restart","confirm":1,"lever":null,"speed_kmh":0,"call":null,"by":"cat-clusters"}']),
        T + ': the lever not told (no gear, standing 5 s): "lever":null', J(cmds(/carplay-restart/)));
    ok(w.logLines.some((l) => / map: carplay-restart asked \(lever unknown, 0 km\/h\)$/.test(l)), T + ': the log says lever unknown');
    // not back within 60 s
    await pass(1200, 200);
    await pass(61000, 1000);
    s = await w.frame();
    ok(s.has(/Карта не вернулась: выключите и включите машину/), T + ': not back within 60 s: «Карта не вернулась: выключите и включите машину»', clip(s.all.join(' / ')));
    stop(); await PC.back(w); done(w); await pass(1500, 250);

    // 10 min of the HUD map lost on and off, parked, no press: nothing sent
    w = await world(T + ' flicker', { render: LOST });
    s = await openMap(w);
    stop = keepParked(w);
    for (let k = 0; k < 120; k++) { R.set(k % 2 ? SHOWING : LOST); await pass(5000, 1000); if (k % 10 === 0) await w.frame(); }
    ok(cmds(/carplay-restart/).length === 0, T + ': 10 min of "stream_lost" on and off, parked, no press: 0 sent', String(cmds(/carplay-restart/).length));
    stop(); await PC.back(w); done(w); await pass(1500, 250);

    // refused: limit, blocked: said, never sent again
    for (const mode of ['limit', 'blocked']) {
        w = await world(T + ' ' + mode, { render: LOST });
        P.restartMode = mode;
        s = await openMap(w);
        stop = keepParked(w);
        await pass(300, 100);
        s = await w.frame();
        if (process.env.MAP_DEBUG) console.log('DBG3', J(w.woc.can('restart')), J(w.woc.parked()), J(w.woc.ps && w.woc.ps.carplay_restart), w.woc.ps && w.woc.ps.busy, J(w.woc.spd), J(w.woc.files));
        if (s.keys.indexOf('restore') >= 0) { s = await PC.pressKey(w, s, 'restore'); s = await PC.pressKey(w, s, 'confirm:yes'); }
        await pass(500, 100);
        s = await w.frame();
        const words = mode === 'limit' ? /можно снова через 80 с/ : /здесь CarPlay отдельно не перезапустить: нужен перезапуск iDrive/;
        const raw = mode === 'limit' ? /restarted 40 s ago; possible again in 80 s/ : /recmgr did not load a carplay restart entry this boot/;
        const why = await rawOf(w);
        ok(s.has(words) && !s.has(raw) && why.some((x) => raw.test(x)), T + ': refused (' + mode + '): our words on «Карта», patchd\'s reason in «Ещё › Подробнее» (0.36)', clip(s.all.join(' / ')) + ' | ' + clip(why.join(' | ')));
        await pass(300000, 5000);
        ok(cmds(/carplay-restart/).length === 1, T + ': refused (' + mode + '): never sent again (5 min)', String(cmds(/carplay-restart/).length));
        stop(); await PC.back(w); done(w); await pass(1500, 250);
    }
    // no answer within 5 s: said, not sent again
    w = await world(T + ' silent', { render: LOST });
    P.restartMode = 'silent';
    s = await openMap(w);
    stop = keepParked(w);
    await pass(300, 100);
    s = await w.frame();
    if (s.keys.indexOf('restore') >= 0) { s = await PC.pressKey(w, s, 'restore'); s = await PC.pressKey(w, s, 'confirm:yes'); }
    await pass(4500, 500);
    s = await w.frame();
    const early = s.has(/нет ответа от «Карт на приборах»/);
    await pass(1000, 250);
    s = await w.frame();
    ok(!early && s.has(/нет ответа от «Карт на приборах»/), T + ': no answer: said after 5 s («нет ответа от «Карт на приборах»»)', clip(s.all.join(' / ')));
    await pass(120000, 5000);
    ok(cmds(/carplay-restart/).length === 1, T + ': no answer: never sent again (2 min)', String(cmds(/carplay-restart/).length));
    await pass(490000, 10000);
    s = await w.frame();
    ok(!s.has(/нет ответа от «Карт на приборах»/) && w.woc.rs === null, T + ': «нет ответа» gone by itself after 10 min', J(w.woc.rs));
    stop(); await PC.back(w); done(w); await pass(1500, 250);
    // failed (error): our words, the reason
    w = await world(T + ' failed', { render: LOST });
    P.restartMode = 'fail';
    s = await openMap(w);
    stop = keepParked(w);
    await pass(300, 100);
    s = await w.frame();
    if (s.keys.indexOf('restore') >= 0) { s = await PC.pressKey(w, s, 'restore'); s = await PC.pressKey(w, s, 'confirm:yes'); }
    await pass(1500, 250);
    s = await w.frame();
    const why2 = await rawOf(w);
    ok(s.has(/CarPlay не перезапустился: выключите и включите машину/) && why2.some((x) => /systemctl start failed/.test(x)), T + ': failed (error): our words, patchd\'s reason in «Подробнее»', clip(s.all.join(' / ')) + ' | ' + clip(why2.join(' | ')));
    stop(); await PC.back(w); done(w); await pass(1500, 250);
    // the end's own line missed (only the status says done): taken from the status
    w = await world(T + ' quiet end', { render: LOST });
    P.restartMode = 'quietEnd';
    s = await openMap(w);
    stop = keepParked(w);
    await pass(300, 100);
    s = await w.frame();
    if (s.keys.indexOf('restore') >= 0) { s = await PC.pressKey(w, s, 'restore'); s = await PC.pressKey(w, s, 'confirm:yes'); }
    await pass(1500, 250);
    s = await w.frame();
    ok(s.has(/CarPlay перезапущен, ждём карту…/), T + ': the end\'s line missed, patchd\'s status says done: «CarPlay перезапущен, ждём карту…»', clip(s.all.join(' / ')));
    stop(); await PC.back(w); done(w); await pass(1500, 250);
    // «Да» after things changed (the car drove off meanwhile): said, nothing sent
    w = await world(T + ' changed', { render: LOST });
    s = await openMap(w);
    parkP(w);
    s = await w.frame();
    if (s.keys.indexOf('restore') >= 0) {
        s = await PC.pressKey(w, s, 'restore');
        w.woc.spd.v = 12; w.woc.spd.still = 0; w.woc.spd.at = mono();
        s = await PC.pressKey(w, s, 'confirm:yes');
    }
    await pass(300, 100);
    s = await w.frame();
    ok(cmds(/carplay-restart/).length === 0 && s.has(/^машина едет$/), T + ': «Да» once the car moved: every rule checked again, the reason said, nothing sent', clip(s.all.join(' / ')));
    await PC.back(w); done(w); await pass(1500, 250);

    // M1: patchd sends a restart's end to every client: one that comes while ours is unanswered is another app's
    w = await world(T + ' stray end', { render: LOST });
    P.restartMode = 'stray';
    s = await openMap(w);
    stop = keepParked(w);
    await pass(300, 100);
    s = await w.frame();
    if (s.keys.indexOf('restore') >= 0) { s = await PC.pressKey(w, s, 'restore'); s = await PC.pressKey(w, s, 'confirm:yes'); }
    await pass(100, 50);
    const strayMid = w.woc.rs && w.woc.rs.phase;
    await pass(600, 100);
    s = await w.frame();
    ok(strayMid === 'asking' && w.woc.rs && w.woc.rs.phase === 'failed' && w.woc.rs.code === 'boot-limit' && !s.has(/CarPlay перезапущен|Карта вернулась|выключите и включите машину/),
        T + ': another app\'s end (done, then failed) while ours is unanswered: not ours; our refusal (boot-limit) is shown',
        J([strayMid, w.woc.rs]) + ' ' + clip(s.all.join(' / ')));
    stop(); await PC.back(w); done(w); await pass(1500, 250);
    // M1: once ours runs, a refusal (of a second ask of ours, as after «no answer»: refusals go to the asker alone) does not end it; our end does
    w = await world(T + ' stray refusal', { render: LOST });
    P.restartMode = 'strayAfter';
    s = await openMap(w);
    stop = keepParked(w);
    await pass(300, 100);
    s = await w.frame();
    if (s.keys.indexOf('restore') >= 0) { s = await PC.pressKey(w, s, 'restore'); s = await PC.pressKey(w, s, 'confirm:yes'); }
    await pass(500, 100);
    const strayRun = w.woc.rs && w.woc.rs.phase;
    await pass(1000, 250);
    s = await w.frame();
    ok(strayRun === 'restarting' && s.has(/CarPlay перезапущен, ждём карту…/),
        T + ': a refusal after our «restarting» (a second ask\'s) does not end the running one: still restarting, then our end', J([strayRun, w.woc.rs && w.woc.rs.phase]) + ' ' + clip(s.all.join(' / ')));
    stop(); await PC.back(w); done(w); await pass(1500, 250);

    // K-4: patchd's first answer after the 5 s (its checks and the lock can take that long): still ours
    w = await world(T + ' late', { render: LOST });
    P.restartMode = 'late';
    s = await openMap(w);
    stop = keepParked(w);
    await pass(300, 100);
    s = await w.frame();
    if (s.keys.indexOf('restore') >= 0) { s = await PC.pressKey(w, s, 'restore'); s = await PC.pressKey(w, s, 'confirm:yes'); }
    await pass(5300, 100);
    const lateNo = w.woc.rs && w.woc.rs.phase;
    await pass(400, 100);
    s = await w.frame();
    const lateYes = w.woc.rs && w.woc.rs.phase;
    ok(lateNo === 'noAnswer' && lateYes === 'restarting' && s.has(/Перезапускаю CarPlay…/), T + ': no answer in 5 s, then patchd\'s «restarting» at 5.5 s: taken (it goes to the asker alone)',
        J([lateNo, lateYes]) + ' ' + clip(s.all.join(' / ')));
    await pass(1600, 250);
    s = await w.frame();
    ok(s.has(/CarPlay перезапущен, ждём карту…/) && !s.has(/нет ответа от «Карт на приборах»/),
        T + ': ... and its end at 6.5 s: «CarPlay перезапущен, ждём карту…»', J(w.woc.rs && w.woc.rs.phase) + ' ' + clip(s.all.join(' / ')));
    stop(); await PC.back(w); done(w); await pass(1500, 250);

    // O-3: the view left during the restart, its end missed; 2 min later the view again: the end from patchd's status
    w = await world(T + ' hidden end', { render: LOST });
    P.restartMode = 'accept';
    s = await openMap(w);
    stop = keepParked(w);
    await pass(300, 100);
    s = await w.frame();
    if (s.keys.indexOf('restore') >= 0) { s = await PC.pressKey(w, s, 'restore'); s = await PC.pressKey(w, s, 'confirm:yes'); }
    await pass(200, 100);
    stop(); await PC.back(w); await pass(1000, 100);
    const leftAs = w.woc.rs && w.woc.rs.phase;
    await pass(125000, 5000);
    const awayAs = w.woc.rs && w.woc.rs.phase;
    s = await openMap(w);
    stop = keepParked(w);
    await pass(600, 100);
    s = await w.frame();
    ok(leftAs === 'restarting' && awayAs === 'noAnswer' && !s.has(/нет ответа от «Карт на приборах»/) && /^(done|back|notBack)$/.test(w.woc.rs && w.woc.rs.phase || ''),
        T + ': left during the restart, back after its end: patchd\'s status says done, no «нет ответа»', J([leftAs, awayAs, w.woc.rs && w.woc.rs.phase]) + ' ' + clip(s.all.join(' / ')));
    stop(); await PC.back(w); done(w); await pass(1500, 250);

    // K-2 / O-4: «Включить карту» restarts CarPlay where patchd can: a question first, one line on «Да», off while moving
    w = await world(T + ' apply', { render: { state: 'idle', hud_why: 'no_phone_stream', hud_state: 'idle' } });
    P.ps.state = 'original'; P.ps.removable = false; P.ps.removed = 'user';
    s = await openMap(w);
    stop = keepParked(w);
    await pass(300, 100);
    s = await w.frame();
    const ap0 = cmds(/"cmd":"apply"/).length;
    if (s.keys.indexOf('apply') >= 0) s = await PC.pressKey(w, s, 'apply');
    await pass(300, 100);
    ok(!!w.page.confirm && s.has(/^Включить карту\?$/) && s.has(/экран погаснет на 15-20 секунд/) && cmds(/"cmd":"apply"/).length === ap0,
        T + ': «Включить карту»: the question first (CarPlay dark 15-20 s), nothing sent yet', J(cmds(/"cmd":"apply"/).length - ap0) + ' ' + clip(s.all.join(' / ')));
    if (w.page.confirm) s = await PC.pressKey(w, s, 'confirm:yes');
    await pass(300, 100);
    ok(cmds(/"cmd":"apply"/).length === ap0 + 1, T + ': «Включить»: one apply line', String(cmds(/"cmd":"apply"/).length - ap0));
    await pass(1500, 250);
    P.set({ state: 'original', removed: 'user', busy: null });
    await pass(300, 100);
    stop();
    w.woc.spd.v = 40; w.woc.spd.still = 0; w.woc.spd.at = mono();
    s = await w.frame();
    ok(s.keys.indexOf('apply') < 0 && s.has(/^Включить карту$/) && s.has(/^машина едет$/), T + ': moving: «Включить карту» off, «машина едет» under it', clip(s.all.join(' / ')));
    await PC.back(w); done(w); await pass(1500, 250);
    P.restartMode = 'accept';
}
function mono() { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; }

/* ---------------- 7. words ---------------- */
function words() {
    const T = '7 words';
    const codes = ['', 'shared', 'off', 'disabled', 'no_renderer', 'refused', 'no_phone_stream', 'stream_lost', 'no_picture', 'blank', 'frozen', 'host_hidden', 'slot_stock', 'slot_foreign',
        'under_alert', 'waiting', 'stalled'];
    const both = (fn) => { i18n.forceLanguage('ru'); const ru = fn(); i18n.forceLanguage('en'); const en = fn(); return [ru, en]; };
    const bad = [];
    codes.forEach((c) => { const x = both(() => PT.hudWhy(c, 'Cat Clusters')); if (!x[0] || !x[1] || !/[а-яё]/i.test(x[0]) || /[а-яё]/i.test(x[1])) bad.push(c + ' ' + J(x)); });
    ok(!bad.length, T + ': every hud_why code (' + codes.length + ') has Russian and English words', bad.join('; '));
    const unk = both(() => PT.hudWhy('brand_new'));
    ok(unk[0] === 'brand_new' && unk[1] === 'brand_new', T + ': an unknown hud_why: the code as it is', J(unk));
    const rc = ['confirm', 'lever', 'moving', 'call', 'busy', 'unsupported', 'pending', 'limit', 'boot-limit', 'blocked', 'not-patched', 'not-armed', 'lock', 'record', 'error', 'stock'];
    const bad2 = [];
    rc.forEach((c) => { const x = both(() => PT.restartCode(c, 42)); if (!x[0] || !x[1] || !/[а-яё]/i.test(x[0]) || /[а-яё]/i.test(x[1]) || (c === 'limit' && !/42/.test(x[0] + x[1]))) bad2.push(c + ' ' + J(x)); });
    ok(!bad2.length, T + ': every carplay-restart code (' + rc.length + ') has Russian and English words (limit with its seconds)', bad2.join('; '));
    ok(both(() => PT.restartCode('brand-new'))[0] === null, T + ': an unknown code: no words of ours (patchd\'s reason shown as it is)');
    const why = ['noLink', 'old', 'impossible', 'unknown', 'busy', 'pending', 'notPatched', 'noSpeed', 'hold', 'notP', 'moving', 'demo', 'wait', 'waitMin', 'limit', 'conflict'];
    const bad3 = why.filter((c) => { const x = both(() => PT.mapWhy(c, 3)); return !x[0] || !x[1] || !/[а-яё]/i.test(x[0]); });
    ok(!bad3.length, T + ': every reason a button waits for has its words', bad3.join(' '));
    i18n.forceLanguage('ru');
    const park4 = ['noSpeed', 'hold', 'notP', 'moving'].map((c) => PT.mapWhy(c, 3));
    ok(new Set(park4).size === 4 && park4[1].indexOf('3') >= 0, T + ': «стоим»\'s reasons each in its own words (O-7)', J(park4));
    const waits = [PT.mapWhy('wait', 80), PT.mapWhy('waitMin', 5), PT.restartCode('limit', 80)];
    ok(J(waits) === J(['можно снова через 80 с', 'можно снова через 5 мин', 'можно снова через 80 с']), T + ': a wait said one way, seconds or minutes (O-10)', J(waits));
    const imp = [PT.mapWhy('impossible'), PT.mapWhy('limit')];
    ok(imp[0] !== imp[1], T + ': «impossible» (not this boot) and the limit in different words (O-5)', J(imp));
    i18n.forceLanguage('en');
    i18n.forceLanguage('ru');
    const sl = PT.wazeText('streamLost');
    ok(sl === 'пропала карта телефона: переподключите телефон', T + ': the phone\'s map lost, our own words (0.29.1\'s matched the old app\'s)', sl);
    i18n.forceLanguage('en');
}

/** The card's line, C.6.1, row by row: each row where it alone holds, and above every row below it. */
async function cardOrder() {
    const T = '7 the card (C.6.1)';
    i18n.forceLanguage('ru');
    const W = (o) => Object.assign({ state: 'showing', target: 'map', hosted: 1, reason: '', cluster: 1, hud: 1, hud_why: '', hud_state: 'showing' }, o || {});
    const PSX = (o) => Object.assign({ ev: 'status', state: 'patched', mode: 'avb', safe: null, mapurl: 'patched', view: 'map', removable: true, busy: null, restart: { state: 'idle' },
        own_settings: false, carplay_restart: { possible: true, state: 'idle', left: 5 } }, o || {});
    const page = (o) => {
        const wc = new WocCtl({ log: { info() {}, warn() {}, error() {} }, waze: () => null });
        wc.files = { at: Infinity, reading: false, marker: o.M || null, installed: o.inst !== false };
        if (o.W) { wc.ctl.sock = { write() { return true; }, end() {}, destroy() {} }; wc.ctl.owner = true; wc.ctl.st = Waze._statusOf(o.W); wc.ctl.stAt = mono(); }
        // o.peek: patchd's status from the main screen's peek (its socket closed since), as the main screen has it
        if (o.ps && o.peek) { wc.ps = o.ps; wc.psAt = mono(); }
        else if (o.ps) { wc.pt.sock = { write() { return true; }, end() {}, destroy() {} }; wc.pt.kind = 'hold'; wc.ps = o.ps; }
        const p = { woc: wc, E: { cluster: { id: 'cluster', hud: { activeName: 'track' } } }, themeName: (e, v) => (v === 'track' ? 'Track' : v),
            mapInfo: () => ({ ok: false, text: 'слова waze.js' }) };
        return p;
    };
    const rows = [
        [1, 'not installed', { W: null, inst: false }, /^не установлена: «Карты на приборах» в Store$/, 'grey'],
        [2, 'not running', { W: null }, /^не запущена$/, 'amber'],
        [3, 'not supported', { W: W({ state: 'unsupported' }), ps: PSX({ state: 'original', pending: 'apply' }) }, /^эта машина не поддерживается$/, 'grey'],
        [4, 'the marker', { W: W({ cluster: 0, hud: 0 }), ps: PSX({ state: 'original' }), M: { action: 'apply' } }, /^перезапустите iDrive, чтобы закончить$/, 'amber'],
        [4, 'pending', { W: W(LOST), ps: PSX({ state: 'unknown', pending: 'revert' }) }, /^перезапустите iDrive, чтобы закончить$/, 'amber'],
        [5, 'to turn on', { W: W(Object.assign({}, LOST)), ps: PSX({ state: 'original' }) }, /^нужно включить карту$/, 'amber'],
        [5, 'to update', { W: W({ cluster: 0, hud: 0 }), ps: PSX({ mapurl: 'outdated' }) }, /^нужно обновить карту$/, 'amber'],
        // K-3 / O-1: the main screen only peeks (patchd's socket closed after its status): row 5 all the same
        [5, 'to turn on, a peek, the render idle', { W: W({ state: 'idle', hud: 0, hud_why: 'no_phone_stream' }), ps: PSX({ state: 'original', removed: 'user' }), peek: true }, /^нужно включить карту$/, 'amber'],
        [5, 'recovered, a peek', { W: W({ state: 'idle', hud: 0, hud_why: 'no_phone_stream' }), ps: PSX({ state: 'original', recovered: 3 }), peek: true }, /^нужно включить карту$/, 'amber'],
        [5, 'to update, a peek, the map showing', { W: W(), ps: PSX({ mapurl: 'outdated' }), peek: true }, /^нужно обновить карту$/, 'amber'],
        [6, 'built in', { W: W({ cluster: 0, hud: 0 }), ps: PSX({ state: 'original', conflict: 'built in on this cluster (x)' }) }, /^карта уже встроена в приборку$/, 'grey'],
        [7, 'off', { W: W({ cluster: 0, hud: 0, state: 'frozen' }), ps: PSX() }, /^выключена$/, 'grey'],
        [8, 'the HUD map lost', { W: W(Object.assign({}, LOST, { state: 'frozen' })), ps: PSX() }, /^пропала карта телефона: «Вернуть карту на HUD» или переподключите телефон$/, 'amber'],
        [8, 'the cluster map lost', { W: W({ state: 'idle', reason: 'Stream lost: x', hud: 0 }), ps: PSX() }, /^пропала карта телефона: «Вернуть карту» или переподключите телефон$/, 'amber'],
        [8, 'the HUD map lost, woc 0.16.10', { W: W(LOST), ps: PSX({ carplay_restart: undefined }) }, /^пропала карта телефона: переподключите телефон$/, 'amber'],
        // O-5: patchd cannot restart CarPlay this boot: no button to name
        [8, 'the HUD map lost, the restart not possible', { W: W(LOST), ps: PSX({ carplay_restart: { possible: false, blocked: 'not loaded this boot', state: 'idle', left: 5 } }) }, /^пропала карта телефона: переподключите телефон$/, 'amber'],
        [9, 'frozen', { W: W({ state: 'frozen', hud: 0 }), ps: PSX() }, /^картинка застыла: переподключите телефон$/, 'amber'],
        [10, 'in the theme and on the HUD', { W: W(), ps: PSX() }, /^в теме Track и на HUD$/, 'green'],
        [10, 'a copy, the HUD shared', { W: W({ source: 'mirror', mirror: 'carplay', hud_why: 'shared', hud_others: 'X' }), ps: PSX() }, /^копия CarPlay в теме Track и на HUD$/, 'green'],
        [10, 'BMW\'s own, HUD: BMW has it', { W: W({ hosted: 0, hud_why: 'slot_stock' }), ps: PSX() }, /^на приборке BMW · на HUD: сейчас у BMW$/, 'green'],
        [10, 'the HUD alone', { W: W({ state: 'idle', cluster: 0 }), ps: PSX() }, /^на HUD$/, 'green'],
        [11, 'no map from the phone', { W: W({ state: 'idle', hud: 0, hud_why: 'off' }), ps: PSX() }, /^нет карты от телефона: включите навигацию в CarPlay$/, 'grey'],
        [12, 'waze.js\'s own words', { W: W({ state: 'error', hud: 0 }), ps: PSX() }, /^слова waze\.js$/, 'amber'],
    ];
    const bad = [];
    rows.forEach((r) => {
        const p = page(r[2]);
        const ln = PM.cardLine(p);
        if (!r[3].test(ln.text) || ln.tone !== r[4]) bad.push(r[0] + ' ' + r[1] + ': ' + J(ln));
        p.woc.close();
    });
    ok(!bad.length, T + ': ' + rows.length + ' situations, each to its row (the first that holds) and colour', bad.join('; '));
    i18n.forceLanguage('en');
}

/**
 * C.7: no phrase of 3 words or more of Maps on cluster's own locales (MAPS_APP_DIR: robertn_waze_cluster), Russian (their
 * values) or English (their keys, the English they are written in), case and punctuation aside. Read here, never kept.
 */
function licence() {
    const T = '7 licence';
    const dir = process.env.MAPS_APP_DIR;
    if (!dir) { noticeClaim(); skip(T + ': our words vs Maps on cluster\'s', 'MAPS_APP_DIR not set (the old app\'s folder: its locales/ru.json and package/locales/ru.json)'); return; }
    let files = [];
    try { files = ['locales', 'package/locales'].map((d) => JSON.parse(fs.readFileSync(path.join(dir, d, 'ru.json'), 'utf8'))); } catch (e) { ok(false, T + ': Maps on cluster\'s locales readable', e.message); return; }
    const norm = (x) => String(x).toLowerCase().replace(/[—–\-:;,.«»"'’…!?()]/g, ' ').replace(/\s+/g, ' ').trim();
    const words3 = (x) => norm(x).split(' ').length >= 3;
    const ruTheirs = new Set([].concat(...files.map((f) => Object.values(f))).map(norm));
    const enTheirs = new Set([].concat(...files.map((f) => Object.keys(f))).map(norm));
    const ruMine = Object.values(PT.RU || {}), enMine = Object.keys(PT.RU || {});
    // C.7 lets a name of 1-3 words the owner uses himself stay (his contract names the crop «Только карта (авто)»)
    const OWNER_NAMES = ['Только карта (авто)'];
    const ru = ruMine.filter((x) => words3(x) && ruTheirs.has(norm(x)) && OWNER_NAMES.indexOf(x) < 0), en = enMine.filter((x) => words3(x) && enTheirs.has(norm(x)));
    ok(ruTheirs.size > 50 && !ru.length, T + ': none of our ' + ruMine.length + ' Russian strings is one of Maps on cluster\'s (' + ruTheirs.size + ') of 3 words or more', J(ru));
    ok(enTheirs.size > 50 && !en.length, T + ': none of our ' + enMine.length + ' English strings is one of Maps on cluster\'s English (' + enTheirs.size + ') of 3 words or more', J(en));
    // 0.36 (B4): Maps on cluster's own README, the old app's README and their Store texts (the hole of the 0.34 review):
    // no run of 7 words of our English strings is in the English ones, no run of 4 of our Russian ones in the Russian
    const IA = process.env.IA_DIR || path.resolve(dir, '..', '..');
    noticeClaim();
    const at = (rel) => path.join(IA, rel);
    if (!fs.existsSync(at('native/waze-on-cluster/README.md')) || !fs.existsSync(at('release/texts/ru.json'))) {
        skip(T + ': our words vs Maps on cluster\'s README and the Store texts', 'not found under ' + IA + ' (IA_DIR: the idrive-apps folder)');
        return;
    }
    const enText = [], ruText = [];
    try {
        enText.push(fs.readFileSync(at('native/waze-on-cluster/README.md'), 'utf8'), fs.readFileSync(at('apps/robertn_waze_cluster/README.md'), 'utf8'));
        ['native/waze-on-cluster/component.json', 'apps/robertn_waze_cluster/mgu-app.json'].forEach((f) => {
            try { const j = JSON.parse(fs.readFileSync(at(f), 'utf8')); enText.push(String(j.title || '') + '. ' + String(j.description || '')); } catch (e) { /* not there */ }
        });
        const texts = JSON.parse(fs.readFileSync(at('release/texts/ru.json'), 'utf8'));
        Object.keys(texts).forEach((k) => ruText.push(String(texts[k].title || '') + '. ' + String(texts[k].description || '')));
    } catch (e) { ok(false, T + ': Maps on cluster\'s README and the Store texts readable', e.message); return; }
    const toks = (x) => String(x).toLowerCase().replace(/[`*_#|<>\[\]{}()—–\-:;,.«»"'’…!?\/\\=]/g, ' ').split(/\s+/).filter(Boolean);
    const grams = (x, n, set) => { const w = toks(x); for (let i = 0; i + n <= w.length; i++) set.add(w.slice(i, i + n).join(' ')); return set; };
    const EN = new Set(), RU = new Set();
    enText.forEach((t) => grams(t, 7, EN));
    ruText.forEach((t) => grams(t, 4, RU));
    const hitEn = enMine.filter((k) => Array.from(grams(k, 7, new Set())).some((g) => EN.has(g)));
    const hitRu = ruMine.filter((v) => Array.from(grams(v, 4, new Set())).some((g) => RU.has(g)));
    ok(EN.size > 5000 && RU.size > 20 && !hitEn.length && !hitRu.length, T + ': no run of 7 words of our ' + enMine.length + ' English strings in Maps on cluster\'s README, the old app\'s README or its Store texts (' + EN.size +
        '), none of 4 of our Russian ones in the Store\'s Russian texts (' + RU.size + ')', J(hitEn.concat(hitRu).slice(0, 6)));
}

/**
 * 0.36 (B4): NOTICE item 2 tells the truth about cluster_render_client.js (MPL-2.0): changed for Cat Clusters, each change
 * marked, and its header says so. Run with the licence step, and on its own when MAPS_APP_DIR is not set.
 */
function noticeClaim() {
    if (noticeClaim.done) return;
    noticeClaim.done = true;
    const T = '7l NOTICE';
    let notice = '', client = '';
    try { notice = fs.readFileSync(path.join(ROOT, 'apps', 'cat_clusters', 'NOTICE'), 'utf8'); client = fs.readFileSync(path.join(SHARED, 'cluster_render_client.js'), 'utf8'); } catch (e) { ok(false, T + ': NOTICE and the client readable', e.message); return; }
    const item = (/\n2\. cluster_render_client\.js:[\s\S]*?(?=\n\n)/.exec(notice) || [''])[0];
    const marks = (client.match(/Cat Clusters change/g) || []).length, head = client.split('\n').slice(0, 4).join('\n');
    ok(marks > 0 && !/Unmodified/i.test(item) && /modified for Cat Clusters/.test(item) && /Cat Clusters change/.test(item) && /^\/\/ Modified for Cat Clusters/m.test(head) && /SPDX-License-Identifier: MPL-2\.0/.test(head),
        T + ': item 2 says cluster_render_client.js is modified (its ' + marks + ' «Cat Clusters change» marks), its header too, still MPL-2.0', J([item, head]));
}

/* ---------------- 8. «Карта на HUD» (0.34, Maps on cluster 0.19) ---------------- */
async function smartHud() {
    const T = '8 «Карта на HUD»';
    const ROUTE = '{"cmd":"hud_map","when":"route"}\n', ALWAYS = '{"cmd":"hud_map","when":"always"}\n';
    // MH1: the bytes, the render alone; MH9: the asked value shown until the status has it, 3 s at most
    R.reset(); P.reset();
    R.st.hud_map_when = 'always';
    let wc = await link();
    let r0 = R.data.length, p0 = P.data.length;
    const a = wc.hudWhen('route');
    await pass(700, 100);
    const got1 = [R.data.slice(r0), P.data.slice(p0), wc.shown('hud_map_when')];
    r0 = R.data.length; p0 = P.data.length;
    const b = wc.hudWhen('always');
    await pass(700, 100);
    const got2 = [R.data.slice(r0), P.data.slice(p0), wc.shown('hud_map_when')];
    ok(a === true && b === true && got1[0] === ROUTE && got2[0] === ALWAYS && got1[1] === '' && got2[1] === '' && got1[2] === 'route' && got2[2] === 'always',
        T + ' MH1: «Только с маршрутом» ' + J(ROUTE) + ', «Всегда» ' + J(ALWAYS) + ' to the render alone, not a byte to patchd; the status then says it', J([a, b, got1, got2]));
    R.holdHudMap = true;
    r0 = R.data.length;
    wc.hudWhen('route');
    const at0 = wc.shown('hud_map_when');
    await pass(2500, 250);
    const at25 = wc.shown('hud_map_when');
    await pass(700, 100);
    const at32 = wc.shown('hud_map_when');
    ok(R.data.slice(r0) === ROUTE && at0 === 'route' && at25 === 'route' && at32 === 'always', T + ' MH9: the value asked shown until the status has it, 3 s at most, then the status\'s', J([at0, at25, at32]));
    R.holdHudMap = false;
    // MH4: the value the status shows already; MH5: values the render does not take
    r0 = R.data.length; p0 = P.data.length;
    const same = wc.hudWhen('always');
    const odd = [wc.hudWhen('x'), wc.hudWhen(1), wc.hudWhen(null), wc.hudWhen('ROUTE'), wc.hudWhen()];
    await pass(500, 100);
    ok(same === false && R.data.length === r0 && P.data.length === p0, T + ' MH4: the value the status shows already: nothing sent', J([same, R.data.slice(r0)]));
    ok(odd.every((x) => x === false) && R.data.length === r0 && P.data.length === p0, T + ' MH5: hudWhen(\'x\'), (1), (null), (\'ROUTE\'), (): false, nothing sent', J(odd));
    // MH3: a render without the field (0.18 and older)
    delete R.st.hud_map_when; R.push();
    await pass(500, 100);
    r0 = R.data.length;
    const old = [wc.hudWhen('route'), wc.hudWhen('always')];
    await pass(500, 100);
    ok(old.every((x) => x === false) && R.data.length === r0, T + ' MH3: a render without hud_map_when (0.18): nothing sent', J(old));
    wc.close();
    await pass(1200, 200);
    // MH2: the render's socket not ours (the old app's page holds it; «Карта» not on top), while waze.js's file says the
    // field: nothing, false
    const fileSays = { st: Waze._statusOf(Object.assign({}, R.base, { hud_map_when: 'always' })), stAt: mono() };
    const mh2 = [];
    for (const how of ['busy', 'not on top']) {
        R.reset(); P.reset();
        R.st.hud_map_when = 'always';
        R.busyAll = how === 'busy';
        const lines = [];
        wc = new WocCtl({ log: { info: (x) => lines.push(x), warn: (x) => lines.push(x), error: (x) => lines.push(x) }, waze: () => fileSays, hub: null,
            motion: { demo: () => false, stage: () => 'P', gear: () => 0 } });
        wc.want({ ctl: how === 'busy', patch: true, view: true });
        await pass(800, 100);
        fileSays.stAt = mono();
        const r = [wc.shown('hud_map_when'), wc.can('render').ok, wc.hudWhen('route'), wc.hudWhen('always')];
        await pass(500, 100);
        mh2.push([how, r, R.data.length, R.busyData.length, P.data.length]);
        wc.close();
        await pass(1200, 200);
    }
    ok(mh2.every((x) => x[1][0] === 'always' && x[1][1] === false && x[1][2] === false && x[1][3] === false && x[2] === 0 && x[3] === 0 && x[4] === 0),
        T + ' MH2: the render\'s socket not ours (busy; «Карта» not on top), its file saying the field: false, not a byte to either socket', J(mh2));
    // MH8: a CarPlay restart done, and no route (the HUD map only with one): noRoute, not «не вернулась»
    R.reset(); P.reset();
    Object.assign(R.st, { hud: 1, hud_state: 'off', hud_why: 'no_route', hud_map_when: 'route', hud_card: 'no_map', hud_cam: 'absent' });
    wc = await link();
    wc.rs = { phase: 'done', at: mono(), mine: true };
    wc._watchBack();
    await pass(2500, 250);
    const ph1 = wc.rs && wc.rs.phase;
    await pass(62000, 2000);
    const ph2 = wc.rs && wc.rs.phase;
    ok(ph1 === 'noRoute' && ph2 === 'noRoute' && wc.lines.some((l) => /no route after the CarPlay restart/.test(l)) && !wc.lines.some((l) => /did not come back/.test(l)),
        T + ' MH8: after the restart\'s done, the status no_route: phase noRoute within 3 s, still noRoute after 60 s (not notBack)', J([ph1, ph2]));
    // ... and a route then: the map back within the minute is «Карта вернулась»
    wc.rs = { phase: 'done', at: mono(), mine: true };
    wc._watchBack();
    await pass(2500, 250);
    R.set({ hud_why: '', hud_state: 'showing' });
    await pass(2500, 250);
    ok(wc.rs && wc.rs.phase === 'back', T + ' MH8: noRoute, then a route and the map within the minute: «Карта вернулась»', J(wc.rs));
    wc.close();
    await pass(1200, 200);
    // MH6: 30 min of the status coming and going (no_route, route_soon, '', stream_lost) with «Карта» open: nothing sent
    R.reset(); P.reset();
    Object.assign(R.st, { hud_map_when: 'route', hud_why: 'no_route' });
    const w = await world(T + ' MH6', { render: { hud_map_when: 'route', hud_why: 'no_route' } });
    try {
        await openMap(w);
        const rl = R.lines.length, pl = P.lines.length;
        const seq = ['no_route', 'route_soon', '', 'stream_lost', 'route_wait', 'shared'];
        for (let i = 0; i < 180; i++) { R.set({ hud_why: seq[i % seq.length] }); await pass(10000, 5000); }
        const sent = R.lines.slice(rl).concat(P.lines.slice(pl));
        ok(!sent.length, T + ' MH6: 30 min of hud_why coming and going with «Карта» open, no press: not a byte to either socket', J(sent.slice(0, 4)));
    } finally { done(w); }
    // MH10: the card's line (C.5): no route on the HUD, green; with the map in the theme, after the theme's words
    i18n.forceLanguage('ru');
    const card = (o) => {
        const c = new WocCtl({ log: { info() {}, warn() {}, error() {} }, waze: () => null });
        c.files = { at: Infinity, reading: false, marker: null, installed: true };
        c.ctl.sock = { write() { return true; }, end() {}, destroy() {} }; c.ctl.owner = true; c.ctl.st = Waze._statusOf(o); c.ctl.stAt = mono();
        const p = { woc: c, E: { cluster: { id: 'cluster', hud: { activeName: 'track' } } }, themeName: (e, v) => (v === 'track' ? 'Track' : v), mapInfo: () => ({ ok: true, text: '' }) };
        const ln = PM.cardLine(p);
        c.close();
        return ln;
    };
    const base = { state: 'idle', target: 'map', hosted: 1, reason: '', cluster: 0, hud: 1, hud_state: 'off', hud_map_when: 'route' };
    const c1 = card(Object.assign({}, base, { hud_why: 'no_route' }));
    const c2 = card(Object.assign({}, base, { hud_why: 'route_wait' }));
    const c3 = card(Object.assign({}, base, { hud_why: 'route_soon' }));
    const c4 = card(Object.assign({}, base, { state: 'showing', cluster: 1, hud_why: 'no_route' }));
    ok(c1.text === 'на HUD: нет маршрута, карта будет с маршрутом' && c1.tone === 'green' && c2.text === 'на HUD: проверяем, есть ли маршрут (до минуты)' && c2.tone === 'green' &&
        c3.text === 'на HUD: маршрут есть, карта сейчас будет' && c3.tone === 'green' && c4.text === 'в теме Track · на HUD: нет маршрута, карта будет с маршрутом' && c4.tone === 'green',
        T + ' MH10: the card: the cluster off and no route «на HUD: нет маршрута, карта будет с маршрутом» (and the other two codes), green; in the theme «в теме Track · на HUD: …»', J([c1, c2, c3, c4]));
    // MH11: the three new hud_why codes, Russian and English
    const codes = { no_route: ['нет маршрута, карта будет с маршрутом', 'no route, the map comes with one'], route_wait: ['проверяем, есть ли маршрут (до минуты)', 'checking for a route (a minute at most)'],
        route_soon: ['маршрут есть, карта сейчас будет', 'a route runs, the map is coming'] };
    const bad = Object.keys(codes).filter((k) => { i18n.forceLanguage('ru'); const ru = PT.hudWhy(k); i18n.forceLanguage('en'); const en = PT.hudWhy(k); return ru !== codes[k][0] || en !== codes[k][1]; });
    ok(!bad.length, T + ' MH11: hud_why no_route, route_wait, route_soon in Russian and English, our own words', bad.join(' '));
    i18n.forceLanguage('en');
}

/* ---------------- 9. the Store's updater (0.36, B4 A1: shared/store_link.js) ---------------- */
function storeLink(pk, extra) {
    const lines = [];
    const sl = new StoreLink(Object.assign({ log: { info: (x) => lines.push(x), warn: (x) => lines.push('W ' + x), error: (x) => lines.push('E ' + x) }, parked: () => pk.v,
        app: { id: 'cat_clusters', version: '9.9.9' } }, extra || {}));
    sl.lines = lines;
    return sl;
}
const parkW = (w) => { w.woc.spd.v = 0; w.woc.spd.at = mono(); w.woc.spd.still = mono() - 10000; };
async function store() {
    const T = '9 the Store';
    const HELLO = '{"op":"hello","id":"cat_clusters","version":"9.9.9","language":"en"}';
    const INSTALL = (n) => '{"op":"install","id":"waze-on-cluster","rid":' + n + '}';
    const PARKED = { ok: true, why: null }, pk = { v: PARKED };
    // the hello's bytes; then nothing in 30 min of states coming and going, parked and not, with no press
    U.reset();
    let sl = storeLink(pk);
    sl.want(true);
    await pass(600, 100);
    const r0 = sl.row();
    ok(J(U.lines) === J([HELLO]) && r0 && r0.installed === '0.19.0' && r0.version === '0.20.0' && r0.status === 'update' && sl.can().ok,
        T + ' 9a: connected while wanted: the hello ' + HELLO + ', the row read (0.19.0, the Store has 0.20.0), the button allowed parked', J([U.lines, r0, sl.can()]));
    for (let i = 0; i < 30; i++) { U.row.problem = i % 2 ? 'the test\'s problem' : null; U.all(); pk.v = i % 3 ? PARKED : { ok: false, why: 'moving' }; await pass(60000, 10000); }
    ok(U.lines.length === 1, T + ' 9a: 30 min of states, parked and moving, no press: nothing but the hello', J(U.lines.slice(1, 4)));
    // not parked, each reason: no line, the reason as the code
    const why = [];
    for (const w of ['moving', 'demo', 'notP', 'noSpeed', 'hold']) { pk.v = { ok: false, why: w, n: 3 }; why.push([w, sl.update(), sl.can().n]); }
    await pass(500, 100);
    ok(U.lines.length === 1 && why.every((x) => x[0] === x[1]) && why[4][2] === 3, T + ' 9b: moving, the demo, the lever not in P, no speed, standing too short: no line, the reason as the answer', J(why));
    // one press, one line: a second press while ours waits, and while it is queued or runs: none
    pk.v = PARKED;
    const a = sl.update(), b = sl.update();
    await pass(300, 100);
    const ph1 = sl.job && sl.job.phase, c = sl.update();
    ok(a === null && b === 'asking' && J(U.lines.slice(1)) === J([INSTALL(1)]) && ph1 === 'queued' && c === 'ours',
        T + ' 9c: parked: ' + INSTALL(1) + ' once; pressed again before the answer: «asking», once queued: «ours», nothing more', J([a, b, ph1, c, U.lines.slice(1)]));
    await pass(1200, 200);
    const ph2 = sl.job && sl.job.phase, pr = sl.job && sl.job.busy;
    await pass(2500, 250);
    const ph3 = sl.job && sl.job.phase;
    ok(ph2 === 'running' && pr && pr.phase === 'download' && ph3 === 'done' && sl.job.reboot === true && sl.can().why === 'upToDate' && U.lines.length === 2,
        T + ' 9c: then running (download), done with «after an iDrive restart»; the row up to date, no other line', J([ph2, pr, ph3, sl.job, sl.can(), U.lines.length]));
    ok(sl.lines.some((l) => /update of Maps on cluster asked \(0\.19\.0 -> 0\.20\.0\)/.test(l)) && sl.lines.some((l) => /updated to 0\.20\.0/.test(l)) && !sl.lines.some((l) => /^E /.test(l)),
        T + ' 9c: the log: asked (versions), updated; no error', J(sl.lines));
    sl.close(); await pass(500, 100);
    // a refusal: its code, its words kept; never sent again
    for (const mode of ['refuse', 'fail']) {
        U.reset(); U.mode = mode;
        sl = storeLink(pk); sl.want(true); await pass(600, 100);
        sl.update(); await pass(1500, 250);
        const j = sl.job;
        await pass(300000, 10000);
        const want = mode === 'refuse' ? ['failed', 'notListed', 'waze-on-cluster is not in any source'] : ['failed', 'failed', 'download: the test source answered 404'];
        ok(j && j.phase === want[0] && j.code === want[1] && j.raw === want[2] && U.lines.filter((l) => /install/.test(l)).length === 1,
            T + ' 9d: ' + (mode === 'refuse' ? 'refused' : 'failed after queued') + ': ' + want[1] + ' with the Store\'s words; never sent again (5 min)', J([j, U.lines.length]));
        sl.close(); await pass(500, 100);
    }
    // no answer within 10 s: said, not asked again
    U.reset(); U.mode = 'silent';
    sl = storeLink(pk); sl.want(true); await pass(600, 100);
    sl.update(); await pass(9000, 1000);
    const early = sl.job && sl.job.phase;
    await pass(1500, 250);
    const late = sl.job && sl.job.phase;
    await pass(120000, 10000);
    ok(early === 'asking' && late === 'noAnswer' && U.lines.filter((l) => /install/.test(l)).length === 1, T + ' 9e: no answer in 10 s: «noAnswer», never sent again (2 min)', J([early, late, U.lines]));
    sl.close(); await pass(500, 100);
    // the Store busy with another component; Maps on cluster not installed; up to date: no button, nothing sent
    U.reset();
    sl = storeLink(pk); sl.want(true); await pass(600, 100);
    U.busy = { id: 'cluster-render', phase: 'download', progress: 1, total: 9 }; U.all(); await pass(400, 100);
    const busy = [sl.can().why, sl.update()];
    // an update there, but the row blocked by the Store, or the updater restarting the head unit: no line either
    U.busy = null; U.row.blocked = 'held back by the test'; U.all(); await pass(400, 100);
    const blocked = [sl.can().why, sl.update()];
    U.row.blocked = null; U.rebooting = true; U.all(); await pass(400, 100);
    const restarting = [sl.can().why, sl.update()];
    U.rebooting = false; U.all(); await pass(400, 100);
    const free = sl.can().ok;
    U.row.installed = null; U.row.status = 'available'; U.all(); await pass(400, 100);
    const notInst = [sl.can().why, sl.update()];
    U.row.installed = '0.20.0'; U.row.status = 'installed'; U.all(); await pass(400, 100);
    const upToDate = [sl.can().why, sl.update()];
    U.row = null; U.all(); await pass(400, 100);
    const unlisted = [sl.can().why, sl.update()];
    ok(J([busy, notInst, upToDate, unlisted]) === J([['storeBusy', 'storeBusy'], ['notInstalled', 'notInstalled'], ['upToDate', 'upToDate'], ['notListed', 'notListed']]) && U.lines.length === 1,
        T + ' 9f: the Store busy with another, not installed (0.36 installs nothing), up to date, in no source: no line, each its code', J([busy, notInst, upToDate, unlisted, U.lines.length]));
    ok(J([blocked, restarting]) === J([['blocked', 'blocked'], ['restarting', 'restarting']]) && free && U.lines.length === 1,
        T + ' 9f: an update there, but the row blocked by the Store, or the head unit restarting: no line, «blocked» / «restarting»; both gone: the button back', J([blocked, restarting, free, U.lines.length]));
    sl.close(); await pass(500, 100);
    // a state of 300 KB taken; one over 1 MiB drops the connection (and it comes back while wanted)
    U.reset(); U.pad = 300000;
    sl = storeLink(pk); sl.want(true); await pass(600, 100);
    const big = !!sl.row();
    U.pad = 1100000; U.all(); await pass(600, 100);
    const dropped = sl.lines.some((l) => /over 1 MiB/.test(l));
    U.pad = 0; await pass(6000, 500);
    ok(big && dropped && !!sl.row() && U.connects.length === 2, T + ' 9g: a state of 300 KB read; one over 1 MiB drops the link (logged), connected again 5 s later', J([big, dropped, U.connects.length]));
    sl.close(); await pass(500, 100);
    // no updater at all: no throw, «noUpdater», tried again every 5 s only while wanted
    sl = storeLink(pk, { path: path.join(TMP, 'none.sock') });
    const env = process.env.MGU_UPDATER_SOCK; delete process.env.MGU_UPDATER_SOCK;
    const sl2 = storeLink(pk, { path: path.join(TMP, 'none.sock') });
    process.env.MGU_UPDATER_SOCK = env;
    sl2.want(true); await pass(11000, 500);
    const none = [sl2.can().why, sl2.update(), sl2.counts.connects];
    sl2.want(false); await pass(30000, 5000);
    ok(none[0] === 'noUpdater' && none[1] === 'noUpdater' && none[2] >= 2 && none[2] <= 4 && sl2.counts.connects === none[2], T + ' 9h: no updater socket: «noUpdater», no throw; tried every 5 s while wanted, never after', J([none, sl2.counts.connects]));
    sl.close(); sl2.close();
    // status(cb) without the view: connects for one state, answers the row, closes (the hello, nothing else)
    U.reset();
    const sl3 = storeLink(pk);
    let got = 'none';
    sl3.status((r) => { got = r; });
    await pass(1500, 100);
    ok(got && got !== 'none' && got.installed === '0.19.0' && got.version === '0.20.0' && U.connects.length === 1 && U.live === 0 && J(U.lines) === J([HELLO]),
        T + ' 9h: status(cb) without the view: one connection, the hello, the row answered, closed again', J([got, U.connects.length, U.live, U.lines]));
    sl3.close();
    // the Store's refusals in codes
    const RC = [['forbidden', 'forbidden'], ['unknown op "install"', 'oldUpdater'], ['the head unit is restarting', 'restarting'], ['waze-on-cluster is not in any source', 'notListed'],
        ['waze-on-cluster is in no source', 'notListed'], ['waze-on-cluster: no source of its own lists it', 'notListed'], ['waze-on-cluster is already installed from x', 'otherSource'],
        ['"Maps on cluster" is for iDrive 8', 'incompatible'], ['"Maps on cluster" needs a renderer: install Cluster renderer first', 'needs'], ['something new', 'refused']];
    const badRC = RC.filter((x) => StoreLink.refusalCode(x[0]) !== x[1]);
    ok(!badRC.length, T + ' 9i: the Store\'s refusals as codes (' + RC.length + ')', J(badRC));
    // main.js: the link made once, after the map link, parked by its rule, given to the page before start(); app.json ships it
    const mainSrc = fs.readFileSync(path.join(ROOT, 'apps', 'cat_clusters', 'main.js'), 'utf8'), app = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'cat_clusters', 'app.json'), 'utf8'));
    const at = (x) => mainSrc.indexOf(x);
    ok(at('new WocCtl(') > 0 && at('new StoreLink(') > at('new WocCtl(') && /new StoreLink\(\{ log: base\.log, parked: \(\) => wc\.parked\(\)/.test(mainSrc) && at('page.updater = updater;') > at('new Page(') &&
        at('page.updater = updater;') < at('page.start();') && (app.shared || []).indexOf('store_link.js') >= 0 && !/"waze-on-cluster"/.test(JSON.stringify(app.requires || {})),
        T + ' 9k: main.js makes the Store link after the map link, parked by its rule, and gives it to the page before start(); app.json ships store_link.js and requires no waze-on-cluster');
    // the page: «Обновить «Карты на приборах»» in «Карта › Ещё»: a question first, one line on «Да», none twice
    const w = await world(T + ' page');
    try {
        let s0 = await openMap(w);
        const stop = (() => { parkW(w); const t = setInterval(() => parkW(w), 500); return () => clearInterval(t); })();
        let s = await PC.pressKey(w, s0, 'open:mapMore'); await pass(1500, 250);
        s = await w.frame();
        const n0 = U.lines.length;
        const has = s.keys.indexOf('storeUpdate') >= 0 && s.has(/^«Карты на приборах» 0\.19\.0, в Store есть 0\.20\.0$/);
        s = await PC.pressKey(w, s, 'storeUpdate'); await pass(300, 100);
        const asked = !!w.page.confirm && U.lines.length === n0;
        s = await PC.pressKey(w, await w.frame(), 'confirm:yes'); await pass(400, 100);
        s = await w.frame();
        const sent = U.lines.slice(n0);
        ok(has && asked && J(sent) === J([INSTALL(1)]) && s.keys.indexOf('storeUpdate') < 0, T + ' 9j: the page: the button parked, a question first (nothing sent), ' + INSTALL(1) + ' on «Да», the button gone',
            J([has, asked, sent, s.keys]));
        await pass(4000, 250);
        s = await w.frame();
        ok(s.has(/^Обновлено до 0\.20\.0: заработает после перезапуска iDrive$/) && U.lines.slice(n0).length === 1, T + ' 9j: then «Обновлено до 0.20.0: заработает после перезапуска iDrive», no other line', clip(s.all.join(' / ')));
        await PC.back(w); await pass(1500, 250);
        ok(U.live === 0, T + ' 9j: «Карта› Ещё» left for «Карта»: the updater\'s socket closed', String(U.live));
        stop();
    } finally { done(w); }
    await pass(1500, 250);
}

/* ---------------- 10. the logs service (0.36, B4 A2: woc_ctl.js saveLogs) ---------------- */
async function logs() {
    const T = '10 the logs';
    let w = await world(T);
    try {
        let s = await openMap(w);
        s = await PC.pressKey(w, s, 'open:mapMore'); await pass(600, 100);
        // no press: no connection (connecting would start the service) in 30 min
        parkW(w);
        for (let i = 0; i < 30; i++) { parkW(w); await pass(60000, 10000); }
        ok(G.connects.length === 0, T + ': 30 min of «Карта › Ещё», no press: no connection to the logs service', String(G.connects.length));
        // moving: the button off, nothing
        w.woc.spd.v = 30; w.woc.spd.at = mono(); w.woc.spd.still = 0;
        s = await w.frame();
        const offMoving = s.keys.indexOf('logsSave') < 0 && s.has(/^машина едет$/), r1 = w.woc.saveLogs();
        // the demo: nothing either
        parkW(w);
        const m0 = w.woc.motion;
        w.woc.motion = Object.assign({}, m0, { demo: () => true });
        const r2 = w.woc.saveLogs();
        w.woc.motion = m0;
        await pass(500, 100);
        ok(offMoving && r1.why === 'moving' && r2.why === 'demo' && G.connects.length === 0, T + ': moving and in the demo: no press possible, no connection', J([offMoving, r1, r2, G.connects.length]));
        // parked: one press, one connection, one line; again within 10 s: nothing
        parkW(w);
        s = await w.frame();
        s = await PC.pressKey(w, s, 'logsSave'); await pass(300, 100);
        const again = w.woc.saveLogs();
        await pass(300, 100);
        ok(G.connects.length === 1 && J(G.lines) === J(['{"cmd":"save"}']) && again.why === 'saving', T + ': parked: one connection, {"cmd":"save"} once; again at once: «saving», nothing sent', J([G.connects.length, G.lines, again]));
        s = await w.frame();
        const saving = s.has(/^Сохраняю журналы…$/);
        await pass(2500, 250);
        s = await w.frame();
        const url = s.has(new RegExp('^' + LOGS_URL.replace(/\./g, '\\.') + '$')) && s.has(/^Сохранено\. На телефоне в точке доступа машины откройте:$/);
        const waitOff = s.keys.indexOf('logsSave') < 0 || w.woc.can('logs').ok;
        ok(saving && url, T + ': «Сохраняю журналы…», then «Сохранено…» and the address for the phone', clip(s.all.join(' / ')));
        // the save over, a press within 10 s of the last: nothing (one press, one line), the button off meanwhile
        parkW(w);
        const soon = w.woc.saveLogs();
        await pass(300, 100);
        ok(soon.why === 'wait' && soon.n > 0 && G.lines.length === 1 && (await w.frame()).keys.indexOf('logsSave') < 0, T + ': the save over, pressed again within 10 s: «wait», nothing sent, the button off', J([soon, G.lines.length]));
        await pass(10000, 1000);
        parkW(w);
        const r3 = w.woc.saveLogs();
        await pass(300, 100);
        ok(r3.ok && J(G.lines) === J(['{"cmd":"save"}', '{"cmd":"save"}']) && G.connects.length === 1 && waitOff, T + ': 10 s later a press saves again on the same connection', J([r3, G.lines, G.connects.length]));
        ok(!w.logLines.some((l) => l.indexOf(LOGS_URL) >= 0 || /0123456789abcdef0123456789abcdef/.test(l)) && w.logLines.some((l) => /map: logs saved \(793 KB\)/.test(l)),
            T + ': the log says «logs saved (793 KB)», never the address or its token', clip(w.logLines.filter((l) => /logs/.test(l)).join(' | ')));
        // leaving «Карта › Ещё»: the socket gone within a second
        await PC.back(w); await pass(1200, 200);
        ok(G.live === 0, T + ': «Карта › Ещё» left: the logs service\'s socket closed within a second', String(G.live));
        // left while it packs: back 10 s later, no «saving» held over: the button there again, nothing sent by itself
        await pass(10000, 1000);
        s = await PC.pressKey(w, await w.frame(), 'open:mapMore'); await pass(300, 100);
        parkW(w);
        s = await PC.pressKey(w, await w.frame(), 'logsSave'); await pass(200, 100);
        const nSave = G.lines.length;
        await PC.back(w); await pass(1200, 200);
        await pass(10000, 1000);
        s = await PC.pressKey(w, await w.frame(), 'open:mapMore'); await pass(300, 100);
        parkW(w);
        s = await w.frame();
        ok(G.live === 0 && s.keys.indexOf('logsSave') >= 0 && !s.has(/^Сохраняю журналы…$/) && G.lines.length === nSave && G.connects.length === 2,
            T + ': left while saving, back 10 s later: no «Сохраняю журналы…» held over, the button there, no connection by itself', J([G.live, s.keys.indexOf('logsSave'), G.lines.length, G.connects.length]));
        await PC.back(w); await pass(1200, 200);
    } finally { done(w); }
    await pass(1500, 250);
    // no logs service (an older Maps on cluster): said, no throw
    w = await world(T + ' none');
    try {
        await G.stop();
        let s = await openMap(w);
        s = await PC.pressKey(w, s, 'open:mapMore'); await pass(300, 100);
        parkW(w);
        s = await PC.pressKey(w, await w.frame(), 'logsSave'); await pass(600, 100);
        s = await w.frame();
        ok(s.has(/^Эти «Карты на приборах» не умеют сохранять журналы: обновите их$/), T + ': no logs service: «Эти «Карты на приборах» не умеют сохранять журналы: обновите их»', clip(s.all.join(' / ')));
    } finally { done(w); await G.start(); }
    await pass(1500, 250);
    // RT-1 (0.36.0): the service drops its socket while it says «saving» (it died mid-save): no «saving» held until the
    // app restarts: «нет ответа от «Карт на приборах»», the button back once the 10 s are over; left and back: the same
    w = await world(T + ' died');
    try {
        let s = await openMap(w);
        s = await PC.pressKey(w, s, 'open:mapMore'); await pass(300, 100);
        parkW(w);
        s = await PC.pressKey(w, await w.frame(), 'logsSave'); await pass(300, 100);
        const was = w.woc.logs();
        G.clients.slice().forEach((c) => { try { c.destroy(); } catch (e) { /* gone */ } });
        await pass(600, 100);
        await pass(10000, 1000);
        parkW(w);
        s = await w.frame();
        const c1 = w.woc.can('logs'), st1 = w.woc.lg.st;
        const ok1 = !!was && was.saving === true && c1.ok && !(st1 && st1.saving) && s.keys.indexOf('logsSave') >= 0 && s.has(/^нет ответа от «Карт на приборах»$/) && !s.has(/^Сохраняю журналы…$/);
        await PC.back(w); await pass(1200, 200);
        s = await PC.pressKey(w, await w.frame(), 'open:mapMore'); await pass(300, 100);
        parkW(w);
        s = await w.frame();
        const c2 = w.woc.can('logs');
        ok(ok1 && c2.ok && s.keys.indexOf('logsSave') >= 0 && !s.has(/^Сохраняю журналы…$/),
            T + ': the service gone mid-save: «нет ответа от «Карт на приборах»», no «Сохраняю журналы…» held, the button back after 10 s (and after leaving and coming back)', J([was, c1, st1, c2, clip(s.all.join(' / '), 200)]));
        await PC.back(w); await pass(1200, 200);
    } finally { done(w); }
    await pass(2500, 250);
}

/* ---------------- 11. the turn card on BMW's own view (0.36, B4 A4) ---------------- */
async function turnCardMode() {
    const T = '11 the turn card';
    R.reset(); P.reset();
    Object.assign(R.st, { hosted: 0, turn_card: 'top' });
    let wc = await link();
    let r0 = R.data.length, p0 = P.data.length;
    const a = wc.turnCardMode('bottom');
    await pass(500, 100);
    const got = [R.data.slice(r0), P.data.slice(p0), wc.shown('turn_card')];
    ok(a === true && got[0] === '{"cmd":"turn_card","mode":"bottom"}\n' && got[1] === '', T + ': «Внизу карты»: {"cmd":"turn_card","mode":"bottom"} to the render alone, nothing to patchd', J([a, got]));
    R.st.turn_card = 'bottom'; R.push(); await pass(300, 100);
    r0 = R.data.length;
    const same = wc.turnCardMode('bottom'), odd = [wc.turnCardMode('middle'), wc.turnCardMode(1), wc.turnCardMode(), wc.turnCardMode('TOP')];
    await pass(300, 100);
    ok(same === false && odd.every((x) => x === false) && R.data.length === r0, T + ': the value it shows, values it does not take: nothing', J([same, odd]));
    delete R.st.turn_card; R.push(); await pass(300, 100);
    r0 = R.data.length;
    const old = wc.turnCardMode('off');
    await pass(300, 100);
    ok(old === false && R.data.length === r0, T + ': a render without turn_card: nothing', String(old));
    wc.close(); await pass(1200, 200);
    // the render not ours (the old app's page holds it): nothing
    R.reset(); P.reset();
    Object.assign(R.st, { hosted: 0, turn_card: 'top' });
    R.busyAll = true;
    wc = await link();
    const busy = wc.turnCardMode('off');
    await pass(300, 100);
    ok(busy === false && R.data.length === 0 && R.busyData.length === 0, T + ': the render\'s socket not ours: nothing', J([busy, R.data.length]));
    wc.close(); await pass(1200, 200);
}

/* ---------------- the whole run ---------------- */
async function main() {
    await R.start(); await P.start(); await U.start(); await G.start();
    const steps = [['1', statusFile], ['2', ctlSocket], ['3', patchSocket], ['4', pairs], ['5', rules], ['5s', speedSamples], ['6', restart], ['7', words], ['7c', cardOrder], ['7l', licence],
        ['8', smartHud], ['9', store], ['10', logs], ['11', turnCardMode]];
    for (const st of steps) {
        if (ONLY && ONLY.indexOf(st[0]) < 0) continue;
        try { await st[1](); } catch (e) { ok(false, 'step ' + st[0] + ' ran', e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : String(e)); }
    }
    // over the whole run: never what Cat Clusters must not send
    const never = EVERY.filter((x) => /"cmd":"(aa-[a-z-]+|capture-[a-z]+|profile[a-z-]*|logs)"/.test(x[1]) || /systemctl/.test(x[1]) || /"profile"\s*:/.test(x[1]));
    ok(never.length === 0, 'the whole run (' + EVERY.length + ' lines): no aa-*, capture-*, profile*, logs or systemctl to either', J(never.slice(0, 5)));
    // MH7 (0.34): «Карта на HUD» is the render's alone: patchd never sees hud_map, its lines stay the 0.32 list (C.4.1)
    const pd = EVERY.filter((x) => x[0] === 'patchd'), c41 = /"cmd":"(cluster|hud|hud-size|hud-pos|hud-keep-shown|apply|revert|reboot|carplay-restart|status)"/;
    ok(!pd.some((x) => /hud_map/.test(x[1])) && pd.every((x) => c41.test(x[1])), 'the whole run MH7: patchd got ' + pd.length + ' lines, each of C.4.1 0.32\'s list, never hud_map',
        J(pd.filter((x) => /hud_map/.test(x[1]) || !c41.test(x[1])).slice(0, 4)));
    ok(!ERRORS.length, 'no error logged by the page, the engines or the map link', ERRORS.slice(0, 6).join(' | '));
    // 0.36 (B4): the updater got hellos and install requests only, the logs service {"cmd":"save"} only
    const up = EVERY.filter((x) => x[0] === 'updater'), lg = EVERY.filter((x) => x[0] === 'logs');
    ok(up.every((x) => /^\{"op":"(hello|install)",/.test(x[1])) && lg.every((x) => x[1] === '{"cmd":"save"}'), 'the whole run (0.36): the Store\'s updater got ' + up.length + ' lines, each a hello or an install; the logs service ' + lg.length + ', each {"cmd":"save"}',
        J(up.filter((x) => !/^\{"op":"(hello|install)",/.test(x[1])).concat(lg.filter((x) => x[1] !== '{"cmd":"save"}')).slice(0, 4)));
    await R.stop(); await P.stop(); await U.stop(); await G.stop();
    const dt = HRTIME(T0);
    console.log('\n' + passed + ' ok, ' + failed + ' failed, ' + skipped + ' skipped (' + (dt[0] + dt[1] / 1e9).toFixed(1) + ' s)');
    process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(2); });
