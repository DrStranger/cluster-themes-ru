'use strict';
/**
 * store_link.js - Cat Clusters' link to the Store's updater (mgu-updater: a program of its own; we talk to it only
 * through its socket, in our own code: docs/CONTROL.md §8) for one thing: updating Maps on cluster (the tool
 * waze-on-cluster) from «Карта › Ещё», on the owner's press, parked, after a question. Nothing else is ever asked of it:
 * no install of a tool that is not there (0.37 at the earliest), no reading of the sources, no removal, no restart of
 * the head unit (those take the Store's own secret and stay in the Store).
 *
 *   const sl = new StoreLink({ log, parked: () => woc.parked(), app: { id, version } }, onChange);
 *   sl.want(on)        hold the socket while «Карта › Ещё» is seen (connect, say hello, read the state the updater sends
 *                      at once and at each change); off: closed. Applied on the next turn.
 *   sl.status(cb)      cb(row): Maps on cluster's row of the last state (connects for it when not held; null: none)
 *   sl.row()           the same, now, without connecting: { installed, version, status, blocked, queued, pendingReboot,
 *                      problem, error, busy: { phase, progress, total } | null } or null
 *   sl.can()           { ok, why, n } for «Обновить «Карты на приборах»»; why a code the page says in its words
 *   sl.update(cb)      after the question's «Да»: one install request for waze-on-cluster when can() says so (checked
 *                      again here); cb(code): null when the updater took it, else why not (can()'s code, or the
 *                      refusal's: refusalCode()). Its raw words, if any, are in sl.job.raw
 *   sl.job             our request and how it goes: { phase: 'asking' | 'queued' | 'running' | 'done' | 'failed' |
 *                      'noAnswer', from, to, code, raw, busy, reboot, at } or null; an end stays 10 min at most
 *   sl.close()         at the exit
 *
 * The rules it keeps:
 *  - nothing by itself: no request on a timer, in a loop or because something changed; one press, one line; a refusal
 *    or a request that went unanswered is never sent again by itself;
 *  - one request at a time: none while ours waits for its answer, is queued or runs, nor while the updater installs
 *    anything else (its state's busy, the row queued);
 *  - only an update: the row says Maps on cluster is installed and its source has a newer version (status "update");
 *  - only parked (woc_ctl.js parked(): no demo, the car's own speed fresh and 0, the lever in P), checked at the press
 *    and again at «Да».
 * The updater sends its whole state as one line (the components, the sources): lines up to 1 MiB are taken, a longer
 * one drops the connection. Every JSON.parse is in a try and every socket has its 'error' handler: an uncaught throw
 * would wipe the app's data. The log carries versions and codes, never a position.
 * Plain Node 8 (the car's 8.16.2), ES2017, core modules only.
 */
const net = require('net');

const ID = 'waze-on-cluster';
const PATH = '/dev/shm/mgu-updater/updater.sock';
const T = {
    ANSWER_MS: 10000,        // the install request's direct answer within this, else "no answer" (never asked again)
    RETRY_MS: 5000,          // the socket held and lost: again after this, while the view is seen
    STATUS_MS: 3000,         // status(cb) without the socket held: the first state within this, else cb(null)
    END_MS: 600000,          // an end (done, failed, no answer) shown this long at most
    END_CLOSE_MS: 1000,      // end(), then destroy() this much later
};
const MAX_LINE = 1048576;
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const num = (v) => (Number.isFinite(v) ? v : null);
const line = (o) => JSON.stringify(o) + '\n';

/**
 * The updater's refusal (its English words) as a code the page says in its own words; the words themselves go behind
 * «Подробнее». An unknown one: 'refused'.
 */
function refusalCode(s) {
    const t = String(s || '');
    if (/^forbidden$/.test(t)) return 'forbidden';
    if (/^unknown op/.test(t)) return 'oldUpdater';
    if (/restarting/.test(t)) return 'restarting';
    if (/is not in any source|is in no source|no source of its own lists it/.test(t)) return 'notListed';
    if (/is already installed from/.test(t)) return 'otherSource';
    if (/ is for iDrive| this head unit is /.test(t)) return 'incompatible';
    if (/ needs an? .*install .* first/.test(t)) return 'needs';
    return 'refused';
}

/** Maps on cluster's row of a state: the one with its own id (the source that installed it), as kept. */
function rowOf(st) {
    const list = st && Array.isArray(st.components) ? st.components : [];
    const rows = list.filter((c) => c && typeof c === 'object' && c.id === ID);
    const c = rows.find((x) => typeof x.installed === 'string' && x.installed) || rows[0];
    if (!c) return null;
    const b = st.busy && typeof st.busy === 'object' && st.busy.id === ID ? st.busy : null;
    return {
        installed: str(c.installed, 32) || null, version: str(c.version, 32) || null, status: str(c.status, 16),
        blocked: str(c.blocked, 200) || null, queued: c.queued === true, pendingReboot: c.pendingReboot === true,
        problem: str(c.problem, 200) || null, error: str(c.error, 200) || null,
        busy: b ? { phase: str(b.phase, 16), progress: num(b.progress), total: num(b.total) } : null,
    };
}

class StoreLink {
    /** opts: { log, parked: () => { ok, why, n }, app: { id, version }, path, net }; env MGU_UPDATER_SOCK: the bench's path. */
    constructor(opts, onChange) {
        opts = opts || {};
        this.path = process.env.MGU_UPDATER_SOCK || opts.path || PATH;
        this.log = opts.log || { info() {}, warn() {}, error() {} };
        this.parkedOf = typeof opts.parked === 'function' ? opts.parked : () => ({ ok: false, why: 'noSpeed' });
        this.app = opts.app || {};
        this.net = opts.net || net;
        this.onChange = onChange || (() => {});
        this.wanted = false;
        this.wantQ = false;
        this.sock = null;
        this.up = false;             // connected, and the updater said its state at least once on this connection
        this.state = null;           // the last state's parts we read: { busy, rebooting, at }
        this.r = null;               // Maps on cluster's row of the last state (rowOf)
        this.err = null;             // why there is no state: 'noUpdater' | 'lost' | null
        this.timer = null;
        this.waiters = [];           // status(cb) callers waiting for a state
        this.rid = 0;
        this.job = null;
        this.jobTimer = null;
        this.endTimer = null;
        this.closed = false;
        this.counts = { connects: 0, sent: [] };     // for the checks (map_check) and the log
    }

    listen(fn) { this.onChange = typeof fn === 'function' ? fn : () => {}; }

    /* ---------------- the socket follows the view ---------------- */
    want(on) {
        if (this.closed) return;
        this.wanted = !!on;
        if (this.wantQ) return;
        this.wantQ = true;
        setImmediate(() => { this.wantQ = false; this._apply(); });
    }
    _apply() {
        if (this.closed) return;
        if (this.wanted) { if (!this.sock && !this.timer) this._open(); }
        else {
            clearTimeout(this.timer); this.timer = null;
            if (this.sock && !this.waiters.length) this._close();
        }
    }
    _open() {
        clearTimeout(this.timer); this.timer = null;
        let sock;
        try { sock = this.net.connect(this.path); } catch (e) { this._gone(null, e); return; }
        this.sock = sock; this.up = false;
        this.counts.connects++;
        let buf = '';
        sock.setEncoding('utf8');
        sock.on('error', (e) => { if (this.sock === sock) this.lastErr = e; });
        sock.on('close', () => this._gone(sock, this.lastErr));
        sock.on('data', (d) => {
            if (this.sock !== sock) return;
            buf += d;
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const ln = buf.slice(0, i); buf = buf.slice(i + 1);
                this._line(ln);
                if (this.sock !== sock) return;
            }
            if (buf.length > MAX_LINE) { this.log.warn('store: the updater sent a line over 1 MiB: dropped'); buf = ''; try { sock.destroy(); } catch (e) { /* gone */ } }
        });
        // who we are, and English: the components' texts in other languages are left out of the state (smaller lines)
        const hello = { op: 'hello', id: str(this.app.id, 64) || 'cat_clusters', version: str(this.app.version, 32) || '0', language: 'en' };
        this._write(line(hello));
    }
    _gone(sock, e) {
        if (sock && this.sock !== sock) return;
        this.sock = null;
        const was = this.up;
        this.up = false;
        this.lastErr = null;
        this.err = was ? 'lost' : 'noUpdater';
        if (!was && e && e.code) this.log.info('store: no updater socket (' + str(e.code, 16) + ')');
        this._answerWaiters();
        // our request's answer can't come now: said so, never asked again
        if (this.job && this.job.phase === 'asking') this._jobSet({ phase: 'noAnswer', code: 'noAnswer' });
        if (this.wanted && !this.closed) this.timer = setTimeout(() => { this.timer = null; if (this.wanted && !this.sock && !this.closed) this._open(); }, T.RETRY_MS);
        this._changed();
    }
    _close() {
        const s = this.sock;
        if (!s) return;
        this.sock = null; this.up = false;
        try { s.end(); } catch (e) { /* gone */ }
        const t = setTimeout(() => { try { s.destroy(); } catch (e) { /* gone */ } }, T.END_CLOSE_MS);
        if (t && t.unref) t.unref();
        if (this.job && this.job.phase === 'asking') this._jobSet({ phase: 'noAnswer', code: 'noAnswer' });
        this._changed();
    }
    _write(s) {
        if (!this.sock) return false;
        try { this.sock.write(s); } catch (e) { return false; }
        if (this.counts.sent.length < 100) this.counts.sent.push(s.trim());
        return true;
    }

    /* ---------------- what the updater says ---------------- */
    _line(ln) {
        let j = null;
        try { j = JSON.parse(ln); } catch (e) { return; }
        if (!j || typeof j !== 'object') return;
        const mine = this.job && this.job.phase === 'asking' && j.rid === this.job.rid;
        if (j.type === 'error') {
            if (mine) {
                const raw = str(j.error, 200), code = refusalCode(raw);
                this.log.info('store: the update of Maps on cluster refused (' + code + '): ' + raw);
                this._jobSet({ phase: 'failed', code, raw });
                this._changed();
            }
            return;
        }
        if (j.type !== 'state') return;
        this.state = { busy: j.busy && typeof j.busy === 'object' ? { id: str(j.busy.id, 64), phase: str(j.busy.phase, 16) } : null, rebooting: j.rebooting === true, at: Date.now() };
        this.r = rowOf(j);
        this.err = null;
        this.up = true;
        if (mine) this._taken();
        else this._follow();
        this._answerWaiters();
        if (!this.wanted && this.sock && !this.waiters.length) this._close();
        this._changed();
    }
    /** The direct answer to our request was a state: queued, running, or what the row says went wrong. */
    _taken() {
        clearTimeout(this.jobTimer); this.jobTimer = null;
        const r = this.r;
        if (r && (r.queued || r.busy)) {
            this.log.info('store: the update of Maps on cluster taken (' + (this.job.from || '?') + ' -> ' + (this.job.to || '?') + ')');
            this._jobSet({ phase: r.busy ? 'running' : 'queued', busy: r.busy });
        } else if (r && r.installed && r.installed === this.job.to) this._done(r);
        else {
            const raw = (r && (r.error || r.blocked)) || '';
            this.log.info('store: the update of Maps on cluster not taken' + (raw ? ': ' + raw : ''));
            this._jobSet({ phase: 'failed', code: raw ? refusalCode(raw) : 'notTaken', raw });
        }
    }
    /** A state while ours is queued or runs (or after the socket came back): how it goes, and how it ended. */
    _follow() {
        const j = this.job, r = this.r;
        if (!j || ['queued', 'running', 'noAnswer'].indexOf(j.phase) < 0 || !r) return;
        if (r.busy) { if (j.phase !== 'running') this.log.info('store: Maps on cluster is being updated'); this._jobSet({ phase: 'running', busy: r.busy }); return; }
        if (r.queued) { if (j.phase !== 'queued') this._jobSet({ phase: 'queued', busy: null }); return; }
        if (r.installed && j.to && r.installed === j.to) { this._done(r); return; }
        if (j.phase === 'noAnswer') return;                  // no answer, and nothing of ours in the state: stays said
        const raw = r.error || '';
        this.log.info('store: the update of Maps on cluster failed' + (raw ? ': ' + raw : ''));
        this._jobSet({ phase: 'failed', code: raw ? 'failed' : 'notTaken', raw });
    }
    _done(r) {
        this.log.info('store: Maps on cluster updated to ' + r.installed + (r.pendingReboot ? ' (in effect after an iDrive restart)' : ''));
        this._jobSet({ phase: 'done', busy: null, reboot: r.pendingReboot });
    }
    _jobSet(o) {
        const j = this.job = Object.assign({}, this.job || {}, o, { at: Date.now() });
        clearTimeout(this.endTimer); this.endTimer = null;
        if (['done', 'failed', 'noAnswer'].indexOf(j.phase) >= 0) {
            clearTimeout(this.jobTimer); this.jobTimer = null;
            this.endTimer = setTimeout(() => { this.endTimer = null; if (this.job === j) { this.job = null; this._changed(); } }, T.END_MS);
            if (this.endTimer && this.endTimer.unref) this.endTimer.unref();
        }
    }
    _answerWaiters() {
        const w = this.waiters; this.waiters = [];
        w.forEach((x) => { clearTimeout(x.t); try { x.cb(this.r); } catch (e) { /* the caller's */ } });
    }

    /* ---------------- what the page asks ---------------- */
    row() { return this.r; }
    /** cb(row) from the state the updater sends (connects for it when not held; null after 3 s without one). */
    status(cb) {
        if (typeof cb !== 'function' || this.closed) return;
        if (this.sock && this.up) { cb(this.r); return; }
        const x = { cb, t: null };
        x.t = setTimeout(() => { const i = this.waiters.indexOf(x); if (i >= 0) this.waiters.splice(i, 1); try { cb(null); } catch (e) { /* the caller's */ } if (!this.wanted && this.sock && !this.waiters.length) this._close(); }, T.STATUS_MS);
        this.waiters.push(x);
        if (!this.sock) this._open();
    }
    /**
     * { ok, why, n } for the update button. why: 'noUpdater' | 'connecting' | 'notListed' | 'notInstalled' | 'upToDate'
     * | 'blocked' | 'restarting' | 'storeBusy' (the updater installs something) | 'asking' | 'ours' (ours queued or
     * runs) | woc_ctl.js parked()'s reasons ('demo', 'noSpeed', 'moving', 'notP', 'hold' with n seconds).
     */
    can() {
        const no = (why, n) => ({ ok: false, why, n: n === undefined ? null : n });
        if (!this.sock || !this.up) return no(this.sock ? 'connecting' : this.err === 'lost' ? 'connecting' : 'noUpdater');
        const r = this.r;
        if (!r) return no('notListed');
        if (!r.installed) return no('notInstalled');
        if (r.status !== 'update' || !r.version) return no('upToDate');
        if (r.blocked) return no('blocked');
        if (this.state && this.state.rebooting) return no('restarting');
        const j = this.job;
        if (j && j.phase === 'asking') return no('asking');
        if (j && (j.phase === 'queued' || j.phase === 'running')) return no('ours');
        if (r.queued || r.busy || (this.state && this.state.busy)) return no('storeBusy');
        let pk;
        try { pk = this.parkedOf() || { ok: false, why: 'noSpeed' }; } catch (e) { pk = { ok: false, why: 'noSpeed' }; }
        if (!pk.ok) return no(pk.why || 'noSpeed', pk.n);
        return { ok: true, why: null, n: null };
    }
    /** After «Да»: one install request when can() still says so; cb(null) when it went, else cb(why). */
    update(cb) {
        const done = (x) => { if (typeof cb === 'function') { try { cb(x); } catch (e) { /* the caller's */ } } return x; };
        if (this.closed) return done('noUpdater');
        const c = this.can();
        if (!c.ok) return done(c.why);
        const r = this.r, rid = ++this.rid;
        const sent = this._write(JSON.stringify({ op: 'install', id: ID, rid }) + '\n');
        if (!sent) return done('noUpdater');
        this.log.info('store: update of Maps on cluster asked (' + r.installed + ' -> ' + r.version + ')');
        this.job = null;
        this._jobSet({ phase: 'asking', rid, from: r.installed, to: r.version, code: null, raw: '', busy: null, reboot: false });
        clearTimeout(this.jobTimer);
        this.jobTimer = setTimeout(() => {
            this.jobTimer = null;
            if (this.job && this.job.phase === 'asking') { this.log.info('store: no answer from the updater in 10 s'); this._jobSet({ phase: 'noAnswer', code: 'noAnswer' }); this._changed(); }
        }, T.ANSWER_MS);
        this._changed();
        return done(null);
    }

    _changed() {
        if (this.changeQ || this.closed) return;
        this.changeQ = true;
        setImmediate(() => { this.changeQ = false; try { this.onChange(); } catch (e) { /* the page's */ } });
    }
    close() {
        if (this.closed) return;
        this.closed = true;
        [this.timer, this.jobTimer, this.endTimer].forEach((t) => clearTimeout(t));
        this.waiters.forEach((x) => clearTimeout(x.t));
        this.waiters = [];
        if (this.sock) { try { this.sock.destroy(); } catch (e) { /* gone */ } }
        this.sock = null;
    }
}

StoreLink.ID = ID;
StoreLink.PATH = PATH;
StoreLink.T = T;
StoreLink.refusalCode = refusalCode;
StoreLink.rowOf = rowOf;
module.exports = StoreLink;
