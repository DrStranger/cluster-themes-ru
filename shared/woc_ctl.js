'use strict';
/**
 * woc_ctl.js - Cat Clusters' link to Maps on cluster (waze-on-cluster: an app of its own, GPL; we talk to it only
 * through its sockets and files, never its code: docs/CONTROL.md) for the «Карта» section (page_map.js). No drawing
 * here: the sockets, the activation marker, which button is allowed when (the contract's C.5), and the exact bytes of
 * every command (C.3).
 *
 *   const woc = new WocCtl({ log, waze: () => <shared/waze.js>, hub, motion }, onChange);
 *   woc.want({ ctl, patch, view, logs })   what the page shows now: ctl, the render's socket (only while the «Карта» view
 *                                    is on top and the screen is seen); patch, patchd's (while «Карта» or «Карта › Ещё»);
 *                                    view, either of them (the car's speed is read every second then); logs, the logs
 *                                    service's socket may stay (0.36: «Карта › Ещё» seen; it is opened only by a press).
 *                                    Applied on the next turn, so a view closed and another opened in one go counts once.
 *   woc.peek()                       the main screen came into view: patchd's status, if the last is over 5 min old
 *                                    (connect, the first status, close; at most once in 5 min)
 *   woc.W()                          the render's status now: its socket's last line while the socket is ours (the
 *                                    render sends its owner every change, and the open socket says it runs), else
 *                                    waze.js's reading of its file; null when neither
 *   woc.ps                           patchd's last status, or null; woc.marker() the activation marker of this boot
 *   woc.installed()                  patchd's socket is there (Maps on cluster is installed)
 *   woc.can(kind)                    { ok, why, n } for 'pair' | 'render' | 'apply' | 'revert' | 'reboot' | 'restart'
 *                                    | 'status' | 'restartShown'; why: a code the page says in its words
 *   woc.parked()                     { ok, why, n } the contract's «стоим», stricter than alerts_demo's parkedWhy()
 *                                    (why 'demo' | 'noSpeed' | 'moving' | 'notP' | 'hold', n: seconds of standing left)
 *   woc.show(where) / hudSize(pct) / hudPos(x, y) / keepShown(on)   a pair: the render's lines, then patchd's
 *   woc.turnCard(on) / guide(hide) / mirror(field, value)          the render alone (it keeps them itself)
 *   woc.turnCardMode(mode)           0.36: the turn card on BMW's own cluster view, 'off' | 'bottom' | 'top';
 *                                    the render alone, only when its status has turn_card and says another value
 *   woc.saveLogs()                   0.36 «Сохранить журналы карты»: {"cmd":"save"} to Maps on cluster's logs service, on
 *                                    the press only, parked, once in 10 s; woc.logs() what it said ({ url, saving, error,
 *                                    saved, n, at, asked } or null): where a phone joined to the car's hotspot fetches them
 *   woc.hudWhen(when)                0.34 «Карта на HUD»: 'always' | 'route' (Maps on cluster 0.19), the render alone, only
 *                                    when its status has hud_map_when and says another value
 *   woc.apply() / revert() / reboot() / restart() / refresh()      patchd alone, each on the owner's press only
 *   woc.msg, woc.rs                  the last answer to show (gone after 30 s, on leaving the views, or once a status
 *                                    makes it moot), and the CarPlay restart's progress (an end kept 10 min at most;
 *                                    0.34: noRoute, the HUD map only with a route and none running)
 *   woc.close()                      at the exit: every socket and timer gone
 *
 * The rules it keeps (the contract's C.2 and C.4):
 *  - ctl.sock has ONE owner: a second connection gets one status line with reason "busy" and is closed. We hold it only
 *    while the «Карта» view is seen; "busy" (the old Maps on cluster page holds it) is tried again after 1 s, then
 *    every 5 s, one connection at a time, never while hidden. Leaving: end(), destroy() a second later.
 *  - patch.sock takes any number of clients: held while «Карта» or «Карта › Ещё» is seen; a peek otherwise. Never
 *    {"cmd":"status"} on its own (patchd sends its status at the connection and after each change), only on the
 *    owner's «Обновить состояние», at most once in 10 s.
 *  - The logs service's socket (0.36) is connected only by the owner's press of «Сохранить журналы карты» (connecting
 *    starts the service), held while «Карта › Ещё» is seen, then closed; it is sent {"cmd":"save"} and nothing else.
 *  - Never sent: aa-*, capture-*, profile, profile-own, patchd's logs, any systemctl. A map setting goes to the render and to
 *    patchd together (the render applies it, patchd saves it for the render's next start): nothing at all unless both
 *    sockets are ours and patchd says no driver has own settings (own_settings false).
 *  - A refusal is shown as it came (our words by its code, its reason under them) and never sent again by itself.
 *  - Whatever restarts CarPlay or iDrive (apply, revert: patchd restarts CarPlay at once where it can; reboot,
 *    carplay-restart) only parked (parked()), and one press is one line: apply, revert and reboot wait for patchd's
 *    next status (or its refusal) before the same can go again.
 * Every socket has its 'error' handler, every JSON.parse is in a try: an uncaught throw would wipe the app's data.
 * The log never carries a position, a street or a destination (patchd's and the render's reasons carry none).
 * Plain Node 8 (the car's 8.16.2), ES2017, core modules only.
 */
const fs = require('fs');
const net = require('net');
const Waze = require('./waze');

const PATHS = {
    ctl: '/dev/shm/waze-on-cluster/ctl.sock',
    patch: '/dev/shm/waze-on-cluster/patch.sock',
    pending: '/dev/shm/waze-on-cluster/activation-pending',
    boot: '/proc/sys/kernel/random/boot_id',
    logs: '/dev/shm/waze-on-cluster/logs.sock',
};
const T = {
    CTL_BUSY_FIRST_MS: 1000,     // "busy": the first try again (the old app lets go a moment after its page hides)
    CTL_RETRY_MS: 5000,          // then, and after an error, every 5 s while the view is seen
    END_MS: 1000,                // end(), then destroy() this much later
    PATCH_RETRY_MS: 5000,
    PEEK_OLD_MS: 300000,         // a peek only when patchd's last status is older than this
    PEEK_EVERY_MS: 300000,       // and at most once in this
    PEEK_WAIT_MS: 3000,          // the peek waits this long for the first status
    STATUS_ASK_MS: 10000,        // «Обновить состояние» at most once in this
    FILES_MS: 5000,              // the marker and boot_id, patch.sock's presence: read at most once in this
    ASKED_MS: 3000,              // a value we asked for is shown until a status has it, but no longer than this
    REPLY_MS: 5000,              // carplay-restart: its first answer within this, else "no answer"
    FINAL_MS: 120000,            // and its end within this
    BACK_MS: 60000,              // the map is back on the HUD within this after the restart, else "not back"
    BACK_SHOWN_MS: 3000,         // «Карта вернулась» shown this long
    SPEED_FRESH_MS: 2000,        // «стоим»: the car's own speed no older than this
    STILL_KMH: 1,                // and under this
    HOLD_MS: 5000,               // without the lever: standing still at least this long
    SPEED_POLL_MS: 1000,         // the speed read this often while a «Карта» view is seen (a standing car notifies none)
    SENT_MS: 10000,              // apply / revert / reboot sent: the same again only after patchd's next status, or this
    MSG_MS: 30000,               // an answer (a refusal, a save not done) shown this long
    RS_KEEP_MS: 600000,          // a CarPlay restart's end (no answer, failed, not back) shown this long
    REFUSED_MS: 60000,           // after a refusal that may pass by itself (busy, lock, record): the button off this long
    LOGS_GAP_MS: 10000,          // «Сохранить журналы карты»: one press, one line; the next at least this much later
    LOGS_URL_MS: 900000,         // the logs page answers a phone this long after a save (the service's own rule)
    LOGS_ASK_MS: 5000,           // no first state from the logs service within this: said so
};
const TURN_CARDS = ['off', 'bottom', 'top'];
/** Refusals of carplay-restart that only patchd's next status can lift (the rest pass by themselves: busy, lock, record). */
const RS_STAYS = ['confirm', 'lever', 'moving', 'call', 'unsupported', 'pending', 'boot-limit', 'blocked', 'not-patched', 'not-armed', 'error', 'stock'];
const RS_ENDS = ['noAnswer', 'failed', 'notBack', 'noRoute'];
const MAX_LINE = 65536;          // a line longer than this without a newline drops the connection
const V2 = 'de.bmw.infotainment.vehicle.Vehicle2';
const MAP_REPLIES = ['cluster-reply', 'hud-reply', 'hud-size-reply', 'hud-pos-reply', 'hud-keep-shown-reply'];
const CROPS = ['map', 'map_cards', 'full'];
const ZOOMS = ['+1', '-1', '0'];
const SHIFTS = ['up', 'down', 'left', 'right', 'reset'];
const FPS = ['5', '10', '15'];

const mono = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };
const line = (o) => JSON.stringify(o) + '\n';
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
const bit = (v) => (v === 1 ? 1 : v === 0 ? 0 : null);
const STREAM_LOST = /^Stream lost/;

/* ---------------- the rules (the contract's C.5), plain functions: map_check calls them too ---------------- */
/** patchd runs nothing: a status, no operation, no head-unit restart under way. */
function idle(ps) { return !!ps && ps.busy == null && !(ps.restart && ps.restart.state === 'restarting'); }
/** A patch of an older plan: «Обновить карту» (not the stream mode the app applies, a safe area of another plan, old URL edits). */
function stale(ps) { return !!ps && ps.state === 'patched' && (ps.mode !== 'avb' || ps.safe != null || ps.mapurl === 'outdated'); }
/** patchd's conflict that no apply can get past: the map built in already, or a car it does not support. */
function hardConflict(ps) { return !!ps && typeof ps.conflict === 'string' && /^(built in|not supported)/.test(ps.conflict); }
/**
 * «Включить карту» / «Обновить карту»: null (allowed) or why not. M: the activation marker of this boot.
 * 'recovered': allowed, after the question (boot recovery took the patch off by itself).
 */
function applyWhy(ps, M) {
    if (!ps) return 'noLink';
    if (!idle(ps)) return 'busy';
    if (ps.pending || M) return 'pending';
    if (hardConflict(ps)) return 'conflict';
    if (['original', 'unknown', 'error'].indexOf(ps.state) >= 0 || stale(ps) || ps.removed === 'user' || ps.recovered) return null;
    return 'notNeeded';
}
/** The apply line: the stream mode the app needs, and the plain map view when another view was saved. */
function applyCmd(ps) {
    const o = { cmd: 'apply', panel: 'high', mode: 'avb' };
    if (ps && (ps.view === 'wide' || ps.view === 'classic')) o.view = 'map';
    return o;
}
/** Which map the phone's stream lost, by the render's fresh status: 'hud', 'cluster' or null. */
function lostOf(W) {
    if (!W || !W.map) return null;
    if (W.map.hud === 1 && W.map.hud_why === 'stream_lost') return 'hud';
    if (W.map.cluster === 1 && STREAM_LOST.test(W.reason || '')) return 'cluster';
    return null;
}

class WocCtl {
    /**
     * opts: { log, waze: () => the cluster engine's waze.js (or null), hub: the signal hub (the car's speed), motion:
     * { demo() -> bool, stage() -> 'P' | 'R' | 'N' | 'D' | undefined, gear() -> number | undefined }, paths, net }.
     * env WAZE_CTL (as waze.js), WOC_PATCH, WOC_PENDING, WOC_BOOT_ID and WOC_LOGS override the paths (the bench's fake).
     */
    constructor(opts, onChange) {
        opts = opts || {};
        const P = opts.paths || {};
        this.paths = {
            ctl: process.env.WAZE_CTL || P.ctl || PATHS.ctl,
            patch: process.env.WOC_PATCH || P.patch || PATHS.patch,
            pending: process.env.WOC_PENDING || P.pending || PATHS.pending,
            boot: process.env.WOC_BOOT_ID || P.boot || PATHS.boot,
            logs: process.env.WOC_LOGS || P.logs || PATHS.logs,
        };
        this.log = opts.log || { info() {}, warn() {}, error() {} };
        this.wazeOf = typeof opts.waze === 'function' ? opts.waze : () => null;
        this.hub = opts.hub || null;
        this.motion = opts.motion || null;
        this.net = opts.net || net;
        this.onChange = onChange || (() => {});
        this.wanted = { ctl: false, patch: false, view: false, logs: false };
        this.applyQ = false;
        this.closed = false;
        // the render's socket: sock, owner (its first line was no "busy"), busy (told "busy"), busyN (in a row), next try
        this.ctl = { sock: null, owner: false, busy: false, busyN: 0, nextTry: 0, timer: null, st: null, stAt: 0, opened: 0 };
        // patchd's socket: sock, why it is open ('hold' | 'peek'), its last status ps and when (mono), the last peek
        this.pt = { sock: null, kind: null, nextTry: 0, timer: null, peekAt: -Infinity, peekTimer: null, opened: 0 };
        this.ps = null;
        this.psAt = -Infinity;
        this.ownForced = false;          // refused "profile" told us someone has own settings: until the next status
        this.statusAskAt = -Infinity;
        this.files = { at: -Infinity, reading: false, marker: null, installed: null };
        this.asked = {};                 // key -> { v, at }: what we asked the render, shown until a status has it
        this.msg = null;                 // { code, reason, at, kind } the last answer to show
        this.rs = null;                  // the CarPlay restart: { phase, code, reason, ms, at, lever }
        this.rsTimer = null; this.rsWatch = null; this.rsEnd = null; this.msgTimer = null;
        this.sent = null;                // { cmd, at } apply / revert / reboot sent, until patchd's next status or its refusal
        this.restartKey = null;          // the CarPlay restart button's last state, logged when it changes (a view seen)
        this.spd = { sub: null, starting: false, v: null, at: -Infinity, still: 0, n: 0 };
        // 0.36: the logs service's socket: sock, its last state st, the last press (mono), why it did not answer (err)
        this.lg = { sock: null, st: null, at: -Infinity, err: null, timer: null, savedSeen: null };
        this.counts = { ctlConnects: 0, patchConnects: 0, logsConnects: 0, sent: [] };    // for the checks (map_check) and the log
    }

    /** The page's redraw: called (on the next turn) whenever what it shows may have changed. */
    listen(fn) { this.onChange = typeof fn === 'function' ? fn : () => {}; }

    /* ---------------- what the page shows ---------------- */
    want(o) {
        if (this.closed) return;
        o = o || {};
        this.wanted = { ctl: !!o.ctl, patch: !!o.patch, view: !!(o.view || o.ctl || o.patch), logs: !!o.logs };
        if (this.applyQ) return;
        this.applyQ = true;
        setImmediate(() => { this.applyQ = false; this._apply(); });
    }
    _apply() {
        if (this.closed) return;
        const w = this.wanted;
        if (w.ctl) { if (!this.ctl.sock && mono() >= this.ctl.nextTry) this._ctlOpen(); else if (!this.ctl.sock) this._ctlLater(this.ctl.nextTry - mono()); }
        else this._ctlClose(true);
        if (w.patch) {
            if (this.pt.sock && this.pt.kind === 'peek') this.pt.kind = 'hold';
            if (!this.pt.sock && mono() >= this.pt.nextTry) this._patchOpen('hold'); else if (!this.pt.sock) this._patchLater(this.pt.nextTry - mono());
        } else if (this.pt.kind === 'hold') this._patchClose();
        else { clearTimeout(this.pt.timer); this.pt.timer = null; }
        if (!w.logs) this._logsClose();
        this._speedWatch(w.view);
        if (w.view) this._files();
        else {
            if (this.msg) this._setMsg(null);           // the views left: their answer goes with them
            this.restartKey = null;                     // and the restart button's state is logged anew on the next look
        }
    }

    /** The main screen came into view: a short look at patchd's status, if the last is old (C.2.2). */
    peek() {
        if (this.closed || this.pt.sock) return false;
        const now = mono();
        if (now - this.psAt < T.PEEK_OLD_MS || now - this.pt.peekAt < T.PEEK_EVERY_MS) return false;
        if (this.files.installed === false && now - this.files.at < T.FILES_MS) return false;
        this.pt.peekAt = now;
        this._patchOpen('peek');
        return true;
    }

    /* ---------------- the render's socket (one owner) ---------------- */
    _ctlOpen() {
        clearTimeout(this.ctl.timer); this.ctl.timer = null;
        let sock;
        try { sock = this.net.connect(this.paths.ctl); } catch (e) { this._ctlGone(null, 'error'); return; }
        const c = this.ctl;
        c.sock = sock; c.owner = false; c.opened = mono();
        this.counts.ctlConnects++;
        let buf = '';
        sock.setEncoding('utf8');
        sock.on('error', () => { /* 'close' follows */ });
        sock.on('close', () => this._ctlGone(sock, c.busy ? 'busy' : 'closed'));
        sock.on('data', (d) => {
            if (c.sock !== sock) return;
            buf += d;
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const ln = buf.slice(0, i); buf = buf.slice(i + 1);
                this._ctlLine(sock, ln);
                if (c.sock !== sock) return;
            }
            if (buf.length > MAX_LINE) { this.log.warn('map: the render\'s socket sent a line over 64 KiB: dropped'); buf = ''; this._ctlDrop(sock); }
        });
    }
    _ctlLine(sock, ln) {
        let j = null;
        try { j = JSON.parse(ln); } catch (e) { return; }
        if (!j || typeof j !== 'object' || j.ev !== 'status') return;            // {"ev":"log"} and anything else: skipped
        const c = this.ctl;
        if (!c.owner && j.reason === 'busy' && j.state === 'error' && j.target === null) {
            if (!c.busy) this.log.info('map: Maps on cluster\'s own page holds the render\'s socket (busy)');
            c.busy = true;
            this._changed();
            return;                                                             // it closes the connection itself
        }
        if (!c.owner) { c.owner = true; c.busy = false; c.busyN = 0; this.log.info('map: the render\'s socket is ours'); }
        c.st = WocCtl.statusOf(j);
        c.stAt = mono();
        this._seen();
        this._changed();
    }
    /** The connection went (closed by the other side, an error, or ours): again later while the view is seen. */
    _ctlGone(sock, why) {
        const c = this.ctl;
        if (sock && c.sock !== sock) return;
        c.sock = null;
        const was = c.owner;
        c.owner = false;
        if (was) this.log.info('map: the render\'s socket closed');
        if (!this.wanted.ctl || this.closed) { c.busy = false; c.busyN = 0; this._changed(); return; }
        const wait = why === 'busy' && c.busyN++ === 0 ? T.CTL_BUSY_FIRST_MS : T.CTL_RETRY_MS;
        c.nextTry = mono() + wait;
        this._ctlLater(wait);
        this._changed();
    }
    _ctlLater(ms) {
        if (this.ctl.timer) return;
        this.ctl.timer = setTimeout(() => { this.ctl.timer = null; if (this.wanted.ctl && !this.ctl.sock && !this.closed) this._ctlOpen(); }, Math.max(0, ms));
    }
    /** Ours no more: end() now, destroy() a second later; no try again. */
    _ctlClose(forget) {
        const c = this.ctl;
        clearTimeout(c.timer); c.timer = null;
        if (forget) { c.busyN = 0; c.nextTry = 0; }
        const s = c.sock;
        if (!s) { if (c.busy) { c.busy = false; this._changed(); } return; }
        c.sock = null; c.owner = false; c.busy = false;
        this._end(s);
        this._changed();
    }
    _ctlDrop(sock) { try { sock.destroy(); } catch (e) { /* gone */ } }
    _end(s) {
        try { s.end(); } catch (e) { /* gone */ }
        const t = setTimeout(() => { try { s.destroy(); } catch (e) { /* gone */ } }, T.END_MS);
        if (t && t.unref) t.unref();
    }

    /* ---------------- patchd's socket (any number of clients) ---------------- */
    _patchOpen(kind) {
        const p = this.pt;
        clearTimeout(p.timer); p.timer = null;
        let sock;
        try { sock = this.net.connect(this.paths.patch); } catch (e) { this._patchGone(null); return; }
        p.sock = sock; p.kind = kind; p.opened = mono();
        this.counts.patchConnects++;
        let buf = '';
        sock.setEncoding('utf8');
        sock.on('error', () => { /* 'close' follows */ });
        sock.on('close', () => this._patchGone(sock));
        sock.on('data', (d) => {
            if (p.sock !== sock) return;
            buf += d;
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const ln = buf.slice(0, i); buf = buf.slice(i + 1);
                this._patchLine(ln);
                if (p.sock !== sock) return;
            }
            if (buf.length > MAX_LINE) { this.log.warn('map: patchd sent a line over 64 KiB: dropped'); buf = ''; try { sock.destroy(); } catch (e) { /* gone */ } }
        });
        if (kind === 'peek') {
            clearTimeout(p.peekTimer);
            p.peekTimer = setTimeout(() => { p.peekTimer = null; if (p.sock === sock && p.kind === 'peek') this._patchClose(); }, T.PEEK_WAIT_MS);
        }
    }
    _patchGone(sock) {
        const p = this.pt;
        if (sock && p.sock !== sock) return;
        const kind = p.kind;
        p.sock = null; p.kind = null;
        clearTimeout(p.peekTimer); p.peekTimer = null;
        this._replyLost();
        if (this.closed) return;
        if (kind === 'hold' && this.wanted.patch) { p.nextTry = mono() + T.PATCH_RETRY_MS; this._patchLater(T.PATCH_RETRY_MS); }
        this._changed();
    }
    _patchLater(ms) {
        if (this.pt.timer) return;
        this.pt.timer = setTimeout(() => { this.pt.timer = null; if (this.wanted.patch && !this.pt.sock && !this.closed) this._patchOpen('hold'); }, Math.max(0, ms));
    }
    _patchClose() {
        const p = this.pt;
        clearTimeout(p.timer); p.timer = null;
        clearTimeout(p.peekTimer); p.peekTimer = null;
        const s = p.sock;
        if (!s) return;
        p.sock = null; p.kind = null;
        this._end(s);
        this._replyLost();
        this._changed();
    }
    _patchLine(ln) {
        let j = null;
        try { j = JSON.parse(ln); } catch (e) { return; }
        if (!j || typeof j !== 'object' || typeof j.ev !== 'string') return;
        if (j.ev === 'status') {
            this.ps = j;
            this.psAt = mono();
            this.ownForced = false;
            this.sent = null;
            // an answer this status makes moot: own settings no more, or the refused operation's own run under way
            const m = this.msg;
            if (m && ((m.kind === 'own' && j.own_settings === false) || (m.kind === 'refused' && ['apply', 'revert', 'reboot'].indexOf(m.cmd) >= 0 && j.busy != null))) this._setMsg(null);
            this._restartSeen(j.carplay_restart);
            if (this.pt.kind === 'peek') this._patchClose();
            this._changed();
            return;
        }
        if (j.ev === 'carplay-restart-reply') { this._restartReply(j); return; }
        if (j.ev === 'refused') { if (this.sent && this.sent.cmd === j.cmd) this.sent = null; this._said('refused', j.cmd, j.reason); return; }
        if (j.ev === 'reboot-reply') {
            if (this.sent && this.sent.cmd === 'reboot') this.sent = null;
            this.log.info('map: reboot ' + (j.ok ? 'taken' : 'refused: ' + str(j.reason, 160)));
            if (j.ok) this._said('rebooting', 'reboot', ''); else this._said('refused', 'reboot', j.reason);
            return;
        }
        if (MAP_REPLIES.indexOf(j.ev) >= 0) { this._mapReply(j); return; }
        // the logs, capture, profile and Android Auto events: not ours
    }

    /* ---------------- the files (marker, boot id, patch.sock) ---------------- */
    /** The activation marker of this boot (C.2.3): { action, reason } or null; read at most once in 5 s, only when asked. */
    marker() { this._files(); return this.files.marker; }
    /** Maps on cluster installed: patchd's socket is there (null: not looked yet). */
    installed() { this._files(); return this.files.installed; }
    _files() {
        const f = this.files;
        if (f.reading || this.closed || mono() - f.at < T.FILES_MS) return;
        f.reading = true;
        const done = (marker, inst) => {
            f.reading = false;
            f.at = mono();
            const was = JSON.stringify([f.marker, f.installed]);
            f.marker = marker; f.installed = inst;
            if (was !== JSON.stringify([marker, inst])) this._changed();
        };
        try {
            fs.stat(this.paths.patch, (e) => {
                const inst = !e;
                fs.readFile(this.paths.pending, 'utf8', (e2, txt) => {
                    if (e2) { done(null, inst); return; }
                    let m = null;
                    try { m = JSON.parse(txt); } catch (x) { m = null; }
                    if (!m || typeof m !== 'object') { done(null, inst); return; }
                    const mk = { action: str(m.action, 16), reason: str(m.reason, 120) };
                    if (typeof m.boot !== 'string' || !m.boot) { done(mk, inst); return; }       // no boot: in effect
                    fs.readFile(this.paths.boot, 'utf8', (e3, b) => done(!e3 && String(b).trim() === m.boot.trim() ? mk : null, inst));
                });
            });
        } catch (e) { done(null, null); }
    }

    /* ---------------- the render's status: its socket's last line or waze.js's file ---------------- */
    W() {
        const c = this.ctl;
        let wz = null;
        try { const w = this.wazeOf(); wz = w && w.st ? { st: w.st, at: w.stAt || 0 } : null; } catch (e) { wz = null; }
        // ours: the render sends its owner every change, and a render that stops closes the socket (_ctlGone)
        if (c.owner && c.sock && c.st) return c.st;
        return wz ? wz.st : null;
    }
    /** Value k of the render's map fields, or what we asked a moment ago (until a status has it, 3 s at most). */
    shown(k) {
        const W = this.W(), now = mono(), a = this.asked[k];
        const v = W && W.map ? W.map[k] : null;
        if (a && now - a.at < T.ASKED_MS && v !== a.v) return a.v;
        if (a) delete this.asked[k];
        return v;
    }
    _ask(k, v) { this.asked[k] = { v, at: mono() }; }
    _seen() {
        // a status that has what we asked: shown as it is from now on
        const W = this.W();
        Object.keys(this.asked).forEach((k) => { if (W && W.map && W.map[k] === this.asked[k].v) delete this.asked[k]; });
    }

    /* ---------------- the car's speed (C.5 «стоим») ---------------- */
    _speedWatch(on) {
        const s = this.spd;
        if (on && !s.sub && !s.starting && this.hub && typeof this.hub.watch === 'function') {
            this._speedReset();                      // a stop seen before the views were left counts for nothing now
            s.starting = true;
            let p;
            try { p = Promise.resolve(this.hub.watch(V2, '1', { statusCarSpeed2: (v) => this._speed(v) }, this.log, { pollMs: T.SPEED_POLL_MS })); } catch (e) { p = Promise.reject(e); }
            p.then((r) => {
                s.starting = false;
                if (!r || typeof r.shutdown !== 'function') return;
                if (!this.wanted.view || this.closed) { this._quiet(r); return; }
                s.sub = r;
            }, (e) => { s.starting = false; this.log.warn('map: the car\'s speed: ' + (e && e.message || e)); });
        } else if (!on) {
            if (s.sub) { const r = s.sub; s.sub = null; this._quiet(r); }
            this._speedReset();                      // no samples while the views are away: whatever was seen is old
        }
    }
    _speedReset() { const s = this.spd; s.v = null; s.at = -Infinity; s.still = 0; }
    _quiet(r) { try { Promise.resolve(r.shutdown()).catch(() => {}); } catch (e) { /* gone */ } }
    /** A speed sample (Vehicle2 statusCarSpeed2: 1/64 km/h, 65535 none). */
    _speed(v) {
        const raw = v && v.speedVehicleCentreOfGravity, now = mono(), s = this.spd;
        const kmh = typeof raw === 'number' && raw !== 65535 && raw >= 0 ? raw / 64 : null;
        if (now - s.at > T.SPEED_FRESH_MS) s.still = 0;          // after a gap the standing counts from this sample
        s.v = kmh; s.at = now; s.n++;
        if (kmh !== null && kmh < T.STILL_KMH) { if (!s.still) s.still = now; } else s.still = 0;
    }
    /** «Стоим» (C.5): { ok, why: 'demo' | 'noSpeed' | 'moving' | 'notP' | 'hold', n: for 'hold', the seconds left }. */
    parked() {
        const m = this.motion || {}, s = this.spd, now = mono();
        const call = (f) => { try { return typeof m[f] === 'function' ? m[f]() : undefined; } catch (e) { return undefined; } };
        if (call('demo')) return { ok: false, why: 'demo' };
        if (s.v === null || now - s.at > T.SPEED_FRESH_MS) return { ok: false, why: 'noSpeed' };
        if (!(s.v < T.STILL_KMH)) return { ok: false, why: 'moving' };
        const stage = call('stage');
        if (stage !== undefined && stage !== null) return stage === 'P' ? { ok: true, why: null } : { ok: false, why: 'notP' };
        const gear = call('gear');
        if (typeof gear === 'number' && gear !== 0) return { ok: false, why: 'notP' };
        if (!s.still || now - s.still < T.HOLD_MS) return { ok: false, why: 'hold', n: Math.max(1, Math.ceil((T.HOLD_MS - (s.still ? now - s.still : 0)) / 1000)) };
        return { ok: true, why: null };
    }

    /* ---------------- what is allowed now (C.5) ---------------- */
    owner() { return !!(this.ctl.sock && this.ctl.owner); }
    patchUp() { return !!(this.pt.sock && this.pt.kind === 'hold' && this.ps); }
    own() { return this.ownForced || !this.ps || this.ps.own_settings !== false; }
    /**
     * { ok, why, n }: kind 'pair' (a map setting: both sockets ours, no own settings), 'render' (the render alone),
     * 'apply', 'revert', 'reboot', 'restart' (CarPlay alone), 'restartShown' (the «Вернуть карту на HUD» button seen:
     * why 'hud' | 'cluster'), 'status' («Обновить состояние»). n: seconds or minutes for 'wait'.
     */
    can(kind) {
        const ps = this.ps, M = this.marker(), now = Date.now();
        const no = (why, n) => ({ ok: false, why, n: n === undefined ? null : n });
        const yes = (why) => ({ ok: true, why: why || null, n: null });
        if (kind === 'render') return this.owner() ? yes() : no(this.ctl.busy ? 'busy' : 'noCtl');
        if (kind === 'pair') {
            if (this.ctl.busy) return no('busy');
            if (!this.patchUp()) return no('noPatch');
            if (this.own()) return no('own');
            if (!this.owner()) return no('noCtl');
            return yes();
        }
        if (kind === 'restartShown') { const l = lostOf(this.W()); return l ? yes(l) : no(null); }
        if (kind === 'status') {
            if (!this.patchUp()) return no('noLink');
            const left = T.STATUS_ASK_MS - (mono() - this.statusAskAt);
            return left > 0 ? no('wait', Math.ceil(left / 1000)) : yes();
        }
        if (kind === 'restart') return this._noteRestart(this._canRestart(ps, M, now, no, yes));
        // parked: why not, in the reason's own code (C.5's «стоим», O-7: each its words)
        const unparked = () => { const pk = this.parked(); return pk.ok ? null : no(pk.why, pk.n); };
        // 0.36 «Сохранить журналы карты»: the logs service, not patchd; one save at a time, a press at most once in 10 s
        if (kind === 'logs') {
            if (this.lg.st && this.lg.st.saving) return no('saving');
            const left = T.LOGS_GAP_MS - (mono() - this.lg.at);
            if (left > 0) return no('wait', Math.ceil(left / 1000));
            return unparked() || yes();
        }
        if (!this.patchUp()) return no('noLink');
        // the same press again before patchd said anything (its status or its refusal): one press, one line
        const sentNow = (cmd) => !!(this.sent && this.sent.cmd === cmd && !(this.psAt > this.sent.at) && mono() - this.sent.at < T.SENT_MS);
        if (kind === 'apply') {
            const why = applyWhy(ps, M);
            if (why) return no(why);
            if (sentNow('apply')) return no('busy');
            // patchd restarts CarPlay at once where it can (CarPlay dark ~20 s): parked only, as carplay-restart
            return unparked() || yes(ps.recovered ? 'recovered' : stale(ps) ? 'update' : null);
        }
        if (kind === 'revert') {
            if (!idle(ps) || sentNow('revert')) return no('busy');
            if (ps.removable !== true) return no('notRemovable');
            return unparked() || yes();
        }
        if (kind === 'reboot') {
            if (!idle(ps) || sentNow('reboot')) return no('busy');
            if (!(ps.pending === 'apply' || ps.pending === 'revert' || ps.carplay === 'deferred' || M)) return no('noPending');
            const at = ps.restart && num(ps.restart.possibleAt);
            if (at !== null && at > now) return no('waitMin', Math.max(1, Math.ceil((at - now) / 60000)));
            return unparked() || yes();
        }
        return no('unknownKind');
    }
    /** «Вернуть карту на HUD» / «Перезапустить CarPlay» (C.5, the first reason that holds). */
    _canRestart(ps, M, now, no, yes) {
        if (!this.patchUp()) return no('noLink');
        const cr = ps.carplay_restart;
        if (!cr || typeof cr !== 'object') return no('old');
        if (cr.possible === false) return no('impossible');
        if (cr.possible !== true) return no('unknown');
        if (!idle(ps) || cr.state === 'restarting' || (this.rs && ['asking', 'restarting'].indexOf(this.rs.phase) >= 0)) return no('busy');
        if (ps.pending || M) return no('pending');
        if (ps.state !== 'patched') return no('notPatched');
        const pk = this.parked();
        if (!pk.ok) return no(pk.why, pk.n);
        const at = num(cr.possibleAt);
        if (at !== null && at > now) return no('wait', Math.max(1, Math.ceil((at - now) / 1000)));
        if (!(num(cr.left) > 0)) return no('limit');
        // patchd refused our last one and nothing newer came from it: the button stays off under that refusal
        const rs = this.rs;
        // no answer in 5 s, but patchd may still be at its checks: not asked twice until it says something (a minute at most)
        if (rs && rs.phase === 'noAnswer' && !(this.psAt > rs.at) && mono() - rs.at < T.REFUSED_MS) return no('busy');
        if (rs && rs.phase === 'failed' && !(this.psAt > rs.at)) {
            const pa = num(rs.possibleAt);
            if (pa !== null && pa > now) return no('wait', Math.max(1, Math.ceil((pa - now) / 1000)));
            if (RS_STAYS.indexOf(rs.code) >= 0 || mono() - rs.at < T.REFUSED_MS) return no('refused');
        }
        return yes();
    }
    /** The CarPlay restart button's state in the log when it changes, while a view is seen (checked after a drive). */
    _noteRestart(c) {
        const key = c.ok ? 'on' : String(c.why);
        if (this.wanted.view && key !== this.restartKey) {
            this.restartKey = key;
            this.log.info('map: the CarPlay restart button ' + (c.ok ? 'on' : 'off (' + key + ')'));
        }
        return c;
    }

    /* ---------------- sending ---------------- */
    _write(which, lines) {
        const s = which === 'ctl' ? this.ctl.sock : this.pt.sock;
        if (!s) return false;
        try { s.write(lines.join('')); } catch (e) { return false; }
        lines.forEach((l) => { if (this.counts.sent.length < 400) this.counts.sent.push(which + ' ' + l.trim()); });
        return true;
    }
    /** A pair (C.3): the render's lines, then patchd's, in one go; nothing unless both may be sent. */
    _pair(render, patch, what) {
        if (!this.can('pair').ok) return false;
        if (!this._write('ctl', render.map(line))) return false;
        this._write('patch', patch.map(line));
        this.log.info('map: ' + what);
        this._setMsg(null);
        this._changed();
        return true;
    }
    /** «Показывать на»: 'cluster' | 'hud' | 'both' | 'none'. */
    show(where) {
        const c = where === 'cluster' || where === 'both' ? 1 : 0, h = where === 'hud' || where === 'both' ? 1 : 0;
        if (['cluster', 'hud', 'both', 'none'].indexOf(where) < 0) return false;
        const ok = this._pair([{ cmd: 'cluster', on: String(c) }, { cmd: 'hud', on: String(h) }], [{ cmd: 'cluster', on: c }, { cmd: 'hud', on: h }], 'shown on: cluster ' + c + ', HUD ' + h);
        if (ok) { this._ask('cluster', c); this._ask('hud', h); }
        return ok;
    }
    /** The HUD map's size: 0 (the default box) or 20-100 %. */
    hudSize(pct) {
        if (!(pct === 0 || (Number.isInteger(pct) && pct >= 20 && pct <= 100))) return false;
        const ok = this._pair([{ cmd: 'hud', hud_width_pct: String(pct) }], [{ cmd: 'hud-size', hud_width_pct: pct }], 'HUD map size ' + pct + ' %');
        if (ok) { this._ask('hud_width_asked', pct); this._ask('hud_width_pct', pct); }
        return ok;
    }
    /** Where the HUD map is, from the centre (HUD pixels, -800..800). */
    hudPos(x, y) {
        const okN = (v) => Number.isInteger(v) && v >= -800 && v <= 800;
        if (!okN(x) || !okN(y)) return false;
        const ok = this._pair([{ cmd: 'hud', hud_x: String(x), hud_y: String(y) }], [{ cmd: 'hud-pos', hud_x: x, hud_y: y }], 'HUD map moved (' + x + ', ' + y + ')');
        if (ok) { this._ask('hud_x', x); this._ask('hud_y', y); this._ask('hud_x_asked', x); this._ask('hud_y_asked', y); }
        return ok;
    }
    /** The HUD map kept over BMW's pop-ups. */
    keepShown(on) {
        const v = on ? 1 : 0;
        const ok = this._pair([{ cmd: 'hud', hud_keep_shown: String(v) }], [{ cmd: 'hud-keep-shown', on: v }], 'HUD map over BMW\'s windows ' + (v ? 'on' : 'off'));
        if (ok) this._ask('hud_keep_shown', v);
        return ok;
    }
    _render(o, what) {
        if (!this.can('render').ok) return false;
        if (!this._write('ctl', [line(o)])) return false;
        this.log.info('map: ' + what);
        this._setMsg(null);
        this._changed();
        return true;
    }
    /** The turn arrow over the HUD map (the render keeps it). */
    turnCard(on) { const v = on ? 1 : 0; const ok = this._render({ cmd: 'turn_card', hud: String(v) }, 'HUD turn arrow ' + (v ? 'on' : 'off')); if (ok) this._ask('hud_turn_card', v); return ok; }
    /**
     * 0.34 «Карта на HUD»: Maps on cluster 0.19's HUD map 'always' or only with a 'route' (the render keeps it). Only to a
     * render whose status has hud_map_when, only a value it does not show already: one press, one line.
     */
    hudWhen(when) {
        if (when !== 'always' && when !== 'route') return false;
        const now = this.shown('hud_map_when');
        if (now !== 'always' && now !== 'route') return false;
        if (now === when) return false;
        const ok = this._render({ cmd: 'hud_map', when }, 'HUD map ' + (when === 'route' ? 'only with a route' : 'always'));
        if (ok) this._ask('hud_map_when', when);
        return ok;
    }
    /**
     * 0.36: the turn card on BMW's own cluster view (the theme off, or the map not in it): 'off' | 'bottom' |
     * 'top'. The render keeps it; only to a render whose status has turn_card, only a value it does not show already.
     */
    turnCardMode(mode) {
        if (TURN_CARDS.indexOf(mode) < 0) return false;
        const now = this.shown('turn_card');
        if (TURN_CARDS.indexOf(now) < 0 || now === mode) return false;
        const ok = this._render({ cmd: 'turn_card', mode }, 'turn card on BMW\'s view: ' + mode);
        if (ok) this._ask('turn_card', mode);
        return ok;
    }
    /** BMW's own turn box hidden (the render keeps it). */
    guide(hide) { const v = hide ? 1 : 0; const ok = this._render({ cmd: 'guide', hide: v }, 'BMW\'s turn box ' + (v ? 'hidden' : 'shown')); if (ok) this._ask('hide_bmw_guidance', v); return ok; }
    /** The copy of CarPlay's screen: field 'mode' (off | carplay), 'crop', 'zoom', 'shift' or 'fps'. */
    mirror(field, value) {
        const allowed = { mode: ['off', 'carplay'], crop: CROPS, zoom: ZOOMS, shift: SHIFTS, fps: FPS }[field];
        if (!allowed || allowed.indexOf(value) < 0) return false;
        const o = { cmd: 'mirror' };
        o[field] = value;
        return this._render(o, 'copy ' + field + ' ' + value);
    }

    _patch(o, what) {
        if (!this._write('patch', [line(o)])) return false;
        this.log.info('map: ' + what);
        this._changed();
        return true;
    }
    /** apply, revert or reboot: once allowed, then not again until patchd's next status or its refusal. */
    _op(cmd, o, what) {
        if (!this.can(cmd).ok) return false;
        this._setMsg(null);
        if (!this._patch(o, what)) return false;
        this.sent = { cmd, at: mono() };
        return true;
    }
    /** «Включить карту» / «Обновить карту». */
    apply() { const o = applyCmd(this.ps); return this._op('apply', o, 'apply asked' + (o.view ? ' (view map)' : '')); }
    /** «Выключить карту». */
    revert() { return this._op('revert', { cmd: 'revert' }, 'revert asked'); }
    /** «Перезапустить iDrive». */
    reboot() { return this._op('reboot', { cmd: 'reboot' }, 'reboot asked'); }
    /** «Обновить состояние»: patchd reads its state anew (a process of ~200 MB for a moment: never in a loop). */
    refresh() {
        if (!this.can('status').ok) return false;
        this.statusAskAt = mono();
        return this._patch({ cmd: 'status' }, 'status asked');
    }
    /* ---------------- 0.36: the logs service (Maps on cluster's «save logs», its page for a phone) ---------------- */
    /**
     * «Сохранить журналы карты»: { ok, why, n }. Connects to the logs service (which starts it) and sends {"cmd":"save"}
     * once; the socket stays while «Карта › Ещё» is seen (the service answers a phone while a client is there, and 15 min
     * after a save).
     */
    saveLogs() {
        const c = this.can('logs');
        if (!c.ok || this.closed) return c;
        const lg = this.lg;
        lg.at = mono(); lg.err = null;
        if (!lg.sock) this._logsOpen();
        if (!lg.sock) return { ok: false, why: 'noLogs', n: null };
        const l = line({ cmd: 'save' });
        try { lg.sock.write(l); } catch (e) { return { ok: false, why: 'noLogs', n: null }; }
        if (this.counts.sent.length < 400) this.counts.sent.push('logs ' + l.trim());
        this.log.info('map: logs save asked');
        this._changed();
        return { ok: true, why: null, n: null };
    }
    /**
     * What the logs service said last: { url (null: no address on the car's hotspot), saving, error, saved, n, at, asked }
     * or null (never asked, or the address too old to be of use); err: 'noLogs' (no such service: an older Maps on
     * cluster) | 'noAnswer'.
     */
    logs() {
        const lg = this.lg;
        if (lg.err) return { err: lg.err, asked: lg.at };
        if (!lg.st) return lg.sock ? { connecting: true, asked: lg.at } : null;
        if (!lg.sock && Date.now() - lg.st.at > T.LOGS_URL_MS) return null;
        return Object.assign({ asked: lg.at, held: !!lg.sock }, lg.st);
    }
    _logsOpen() {
        const lg = this.lg;
        let sock;
        try { sock = this.net.connect(this.paths.logs); } catch (e) { lg.err = 'noLogs'; return; }
        lg.sock = sock;
        this.counts.logsConnects++;
        let buf = '', heard = false;
        sock.setEncoding('utf8');
        sock.on('error', (e) => { if (lg.sock === sock && !heard) lg.err = e && e.code === 'ENOENT' || e && e.code === 'ECONNREFUSED' ? 'noLogs' : 'noAnswer'; });
        sock.on('close', () => {
            if (lg.sock !== sock) return;
            lg.sock = null;
            clearTimeout(lg.timer); lg.timer = null;
            // the service went while it packed (it never quits by itself then): that save did not end as far as we can
            // see («no answer»), and no «saving» is kept that would hold the button off until the app restarts
            if (lg.st && lg.st.saving) { lg.st = null; lg.err = lg.err || 'noAnswer'; }
            if (!heard && !lg.err) lg.err = 'noAnswer';
            if (lg.err) this.log.info('map: the logs service did not answer (' + lg.err + ')');
            this._changed();
        });
        sock.on('data', (d) => {
            if (lg.sock !== sock) return;
            buf += d;
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const ln = buf.slice(0, i); buf = buf.slice(i + 1);
                let j = null;
                try { j = JSON.parse(ln); } catch (e) { j = null; }
                if (j && typeof j === 'object' && j.ev === 'state') { heard = true; clearTimeout(lg.timer); lg.timer = null; this._logsState(j); }
            }
            if (buf.length > MAX_LINE) { buf = ''; try { sock.destroy(); } catch (e) { /* gone */ } }
        });
        clearTimeout(lg.timer);
        lg.timer = setTimeout(() => { lg.timer = null; if (lg.sock === sock && !heard) { lg.err = 'noAnswer'; this._logsClose(); } }, T.LOGS_ASK_MS);
    }
    _logsState(j) {
        const lg = this.lg, list = Array.isArray(j.archives) ? j.archives : [];
        const first = list[0] && typeof list[0] === 'object' ? list[0] : null;
        // the address carries the service's token: shown on the screen for the phone, never logged
        const url = typeof j.url === 'string' && /^http:\/\/[0-9.]{7,15}(:\d{1,5})?\/[0-9a-f]{0,64}\/?$/.test(j.url) ? j.url : null;
        const st = { url, saving: j.saving === true, error: str(j.error, 24) || null, saved: str(j.saved, 64) || null, n: list.length,
            size: first && num(first.size) !== null ? first.size : null, at: Date.now() };
        if (st.saved && st.saved !== lg.savedSeen && !st.saving) { lg.savedSeen = st.saved; this.log.info('map: logs saved (' + (st.size !== null ? Math.round(st.size / 1024) + ' KB' : '?') + ')'); }
        if (st.error && !st.saving && (!lg.st || lg.st.error !== st.error)) this.log.info('map: logs not saved (' + st.error + ')');
        lg.st = st;
        this._changed();
    }
    _logsClose() {
        const lg = this.lg;
        clearTimeout(lg.timer); lg.timer = null;
        // left while it packed: how that save ends is not ours to see; no «saving» kept that would hold the button off
        // (also with the socket gone already)
        if (lg.st && lg.st.saving) lg.st = null;
        const s = lg.sock;
        if (!s) return;
        lg.sock = null;
        this._end(s);
        this._changed();
    }

    /** «Вернуть карту на HUD» / «Перезапустить CarPlay», after the owner's «Да»: every rule again first. */
    restart() {
        const c = this.can('restart');
        if (!c.ok) return c;
        const stage = this.motion && typeof this.motion.stage === 'function' ? (() => { try { return this.motion.stage(); } catch (e) { return undefined; } })() : undefined;
        const lever = stage === 'P' ? 'P' : null;
        const o = { cmd: 'carplay-restart', confirm: 1, lever, speed_kmh: 0, call: null, by: 'cat-clusters' };
        if (!this._write('patch', [line(o)])) return { ok: false, why: 'noLink', n: null };
        this.log.info('map: carplay-restart asked (lever ' + (lever ? 'P' : 'unknown') + ', 0 km/h)');
        this._setMsg(null);
        this.rs = null;
        this._rsSet({ phase: 'asking', mine: false, code: null, reason: '', ms: null, at: mono(), wall: Date.now() });
        clearTimeout(this.rsTimer);
        this.rsTimer = setTimeout(() => {
            this.rsTimer = null;
            if (this.rs && this.rs.phase === 'asking') { this.log.info('map: carplay-restart: no answer from patchd in 5 s'); this._rsSet({ phase: 'noAnswer', at: mono() }); }
        }, T.REPLY_MS);
        this._changed();
        return { ok: true, why: null, n: null };
    }
    _rsSet(o) {
        const rs = this.rs = Object.assign({}, this.rs || {}, o);
        clearTimeout(this.rsEnd); this.rsEnd = null;
        if (RS_ENDS.indexOf(rs.phase) >= 0) {
            // an end shown a while, then gone by itself (a later restart, someone else's, is not taken for ours)
            this.rsEnd = setTimeout(() => { this.rsEnd = null; if (this.rs === rs) { this.rs = null; this._changed(); } }, T.RS_KEEP_MS);
            if (this.rsEnd && this.rsEnd.unref) this.rsEnd.unref();
        }
    }
    _restartReply(j) {
        const rs = this.rs;
        const code = str(j.code, 24), reason = str(j.reason, 200);
        if (j.ok === true && j.state === 'restarting') {
            this.log.info('map: carplay-restart reply: restarting');
            // only the asker gets this line: ours, also when it came after the 5 s (patchd's checks can take that long)
            if (rs && (rs.phase === 'asking' || (rs.phase === 'noAnswer' && !rs.mine))) {
                clearTimeout(this.rsTimer);
                this._rsSet({ phase: 'restarting', mine: true, at: mono() });
                this.rsTimer = setTimeout(() => {
                    this.rsTimer = null;
                    if (this.rs && this.rs.phase === 'restarting') { this.log.info('map: carplay-restart: no end from patchd'); this._rsSet({ phase: 'noAnswer', at: mono() }); this._changed(); }
                }, T.FINAL_MS);
            }
        } else if (j.ok === true && j.state === 'done') {
            this.log.info('map: carplay-restart reply: done' + (num(j.ms) !== null ? ' in ' + Math.round(j.ms) + ' ms' : ''));
            // the end goes to every client: ours only once patchd said "restarting" to us (before that it is another app's)
            if (rs && rs.mine && (rs.phase === 'restarting' || rs.phase === 'noAnswer')) {
                clearTimeout(this.rsTimer); this.rsTimer = null;
                this._rsSet({ phase: 'done', ms: num(j.ms), at: mono() });
                this._watchBack();
            }
        } else if (j.ok === false) {
            this.log.info('map: carplay-restart reply: ' + (j.state === 'failed' ? 'failed' : 'refused') + ' (' + (code || '?') + ')' + (reason ? ': ' + reason : ''));
            // a failed end (state "failed") goes to every client: ours only after our "restarting"; a refusal (no state)
            // goes to the asker alone: ours while we wait for the first answer
            const end = j.state === 'failed';
            if (rs && (rs.phase === 'asking' || rs.phase === 'restarting' || rs.phase === 'noAnswer') && (end ? rs.mine : !rs.mine)) {
                clearTimeout(this.rsTimer); this.rsTimer = null;
                this._rsSet({ phase: 'failed', code: code || 'error', reason, at: mono(), possibleAt: num(j.possibleAt) });
            }
        }
        this._changed();
    }
    /**
     * A status that says how our restart ended (its end's own line missed: the socket closed meanwhile, the screen was
     * hidden, or its first answer came after we said "no answer"): its state done or failed, taken at or after we asked
     * (and, after "no answer", not long after: a later restart is someone else's).
     */
    _restartSeen(cr) {
        const rs = this.rs;
        if (!rs || (rs.phase !== 'restarting' && rs.phase !== 'noAnswer') || !cr || typeof cr !== 'object' || !(num(cr.at) >= (rs.wall || 0) - 5000)) return;
        if (rs.phase === 'noAnswer' && !(num(cr.at) <= (rs.wall || 0) + T.REPLY_MS + 60000)) return;
        if (cr.state === 'done') {
            clearTimeout(this.rsTimer); this.rsTimer = null;
            this.log.info('map: carplay-restart: done (patchd\'s status)');
            this._rsSet({ phase: 'done', at: mono() });
            this._watchBack();
        } else if (cr.state === 'failed') {
            clearTimeout(this.rsTimer); this.rsTimer = null;
            this.log.info('map: carplay-restart: failed (patchd\'s status, ' + str(cr.code, 24) + ')');
            this._rsSet({ phase: 'failed', code: str(cr.code, 24) || 'error', reason: str(cr.reason, 200), at: mono() });
        }
    }
    /**
     * After «done»: the map back on the HUD (hud_why "" or shared) within 60 s, else not back. 0.34: Maps on cluster 0.19
     * with its HUD map only for routes and none running (hud_why no_route or route_wait): noRoute, the map comes with one
     * (still watched: back within the 60 s is «Карта вернулась»).
     */
    _watchBack() {
        clearInterval(this.rsWatch);
        const t0 = mono();
        const back = () => {
            const W = this.W(), m = W && W.map;
            if (!m) return false;
            if (m.hud === 1) return m.hud_why === '' || m.hud_why === 'shared';
            return m.cluster === 1 && W.state === 'showing';
        };
        const noRoute = () => { const W = this.W(), m = W && W.map; return !!(m && m.hud === 1 && (m.hud_why === 'no_route' || m.hud_why === 'route_wait')); };
        this.rsWatch = setInterval(() => {
            if (this.closed) { clearInterval(this.rsWatch); return; }
            if (!back() && noRoute()) {
                if (!(this.rs && this.rs.phase === 'noRoute')) {
                    this.log.info('map: no route after the CarPlay restart: the HUD map comes with one');
                    this._rsSet({ phase: 'noRoute', at: mono() });
                    this._changed();
                }
                if (mono() - t0 >= T.BACK_MS) { clearInterval(this.rsWatch); this.rsWatch = null; }
            } else if (back()) {
                clearInterval(this.rsWatch); this.rsWatch = null;
                this.log.info('map: the map came back after the CarPlay restart');
                this._rsSet({ phase: 'back', at: mono() });
                this._changed();
                const t = setTimeout(() => { if (this.rs && this.rs.phase === 'back') { this.rs = null; this._changed(); } }, T.BACK_SHOWN_MS);
                if (t && t.unref) t.unref();
            } else if (mono() - t0 >= T.BACK_MS) {
                clearInterval(this.rsWatch); this.rsWatch = null;
                if (this.rs && this.rs.phase === 'noRoute') return;      // said already: the map comes with a route
                this.log.info('map: the map did not come back within 60 s of the CarPlay restart');
                this._rsSet({ phase: 'notBack', at: mono() });
                this._changed();
            }
        }, 1000);
    }
    /** patchd's socket went with a restart's answer still due: said so, never asked again. */
    _replyLost() {
        if (this.rs && this.rs.phase === 'asking') { clearTimeout(this.rsTimer); this.rsTimer = null; this._rsSet({ phase: 'noAnswer', at: mono() }); }
    }

    /* ---------------- answers ---------------- */
    _said(kind, cmd, reason) {
        this._setMsg({ kind, cmd: str(cmd, 24), reason: str(reason, 200), at: mono() });
        if (kind === 'refused') this.log.info('map: ' + (cmd || 'command') + ' refused by patchd: ' + str(reason, 160));
        this._changed();
    }
    /** A map setting's reply: ok false shows why and puts the render back to the settings patchd keeps (only what differs). */
    _mapReply(j) {
        if (j.ok === true) return;
        const cmd = j.ev.replace(/-reply$/, '');
        if (j.refused === 'profile') this.ownForced = true;
        this._setMsg({ kind: j.refused === 'profile' ? 'own' : 'refused', cmd, reason: str(j.reason, 200), at: mono() });
        this.log.info('map: ' + cmd + ' not saved by patchd' + (j.refused ? ' (' + str(j.refused, 16) + ')' : '') + ': ' + str(j.reason, 160));
        const s = j.settings && typeof j.settings === 'object' ? j.settings : null;
        if (s && this.owner()) {
            const lines = [], diff = (k, v) => bit(v) !== null || num(v) !== null ? this.shown(k) !== v : false;
            if (bit(s.cluster) !== null && diff('cluster', s.cluster)) { lines.push({ cmd: 'cluster', on: String(s.cluster) }); this._ask('cluster', s.cluster); }
            if (bit(s.hud) !== null && diff('hud', s.hud)) { lines.push({ cmd: 'hud', on: String(s.hud) }); this._ask('hud', s.hud); }
            if (num(s.hud_width_pct) !== null && diff('hud_width_asked', s.hud_width_pct)) { lines.push({ cmd: 'hud', hud_width_pct: String(s.hud_width_pct) }); this._ask('hud_width_asked', s.hud_width_pct); this._ask('hud_width_pct', s.hud_width_pct); }
            const x = num(s.hud_offset_x), y = num(s.hud_offset_y);
            if (x !== null && y !== null && (diff('hud_x_asked', x) || diff('hud_y_asked', y))) { lines.push({ cmd: 'hud', hud_x: String(x), hud_y: String(y) }); this._ask('hud_x_asked', x); this._ask('hud_y_asked', y); this._ask('hud_x', x); this._ask('hud_y', y); }
            if (bit(s.hud_keep_shown) !== null && diff('hud_keep_shown', s.hud_keep_shown)) { lines.push({ cmd: 'hud', hud_keep_shown: String(s.hud_keep_shown) }); this._ask('hud_keep_shown', s.hud_keep_shown); }
            if (lines.length) { this._write('ctl', lines.map(line)); this.log.info('map: the render put back to the settings patchd keeps'); }
        }
        this._changed();
    }

    /** The answer to show (null: none); it goes by itself after MSG_MS. */
    _setMsg(m) {
        this.msg = m;
        clearTimeout(this.msgTimer); this.msgTimer = null;
        if (!m) return;
        this.msgTimer = setTimeout(() => { this.msgTimer = null; if (this.msg === m) { this.msg = null; this._changed(); } }, T.MSG_MS);
        if (this.msgTimer && this.msgTimer.unref) this.msgTimer.unref();
    }

    _changed() {
        if (this.changeQ || this.closed) return;
        this.changeQ = true;
        setImmediate(() => { this.changeQ = false; try { this.onChange(); } catch (e) { /* the page's */ } });
    }

    /** At the exit: every socket, timer and watch gone. */
    close() {
        if (this.closed) return;
        this.closed = true;
        [this.ctl.timer, this.pt.timer, this.pt.peekTimer, this.rsTimer, this.rsEnd, this.msgTimer, this.lg.timer].forEach((t) => clearTimeout(t));
        clearInterval(this.rsWatch);
        [this.ctl.sock, this.pt.sock, this.lg.sock].forEach((s) => { if (s) { try { s.destroy(); } catch (e) { /* gone */ } } });
        this.ctl.sock = null; this.pt.sock = null; this.lg.sock = null;
        if (this.spd.sub) { this._quiet(this.spd.sub); this.spd.sub = null; }
    }
}

/** The render's status line as kept: waze.js's own reading (_statusOf, its map fields _mapOf), one way for both. */
WocCtl.statusOf = (j) => Waze._statusOf(j);
WocCtl.idle = idle;
WocCtl.stale = stale;
WocCtl.applyWhy = applyWhy;
WocCtl.applyCmd = applyCmd;
WocCtl.lostOf = lostOf;
WocCtl.T = T;
WocCtl.PATHS = PATHS;
WocCtl.CROPS = CROPS;
WocCtl.TURN_CARDS = TURN_CARDS;
module.exports = WocCtl;
