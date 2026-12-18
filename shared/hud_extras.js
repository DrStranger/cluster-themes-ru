'use strict';
/**
 * hud_extras.js - the file Cat Clusters writes for Maps on cluster (woc 0.18 and newer) to draw the speed camera under
 * its turn arrow on the HUD (Cat Clusters 0.33.0): /dev/shm/cat-clusters/hud_extras.json, version 1, one flat object
 * (the reader on that side takes no nested object), the keys always in this order:
 *
 *   {"v":1,"t_mono":5123456,"ttl_ms":1500,"seq":17,"ind":"","autoh":"","acc":"","acc_set":"","cam":"point",
 *    "cam_type":"fixed","cam_lim":60,"cam_m":350,"cam_avg":0,"cam_over":12,"cam_tone":"a"}
 *
 * t_mono: whole ms of process.hrtime() (CLOCK_MONOTONIC, the clock the render's steady_clock reads); ttl_ms 1500: the
 * reader takes the file as fresh while now - t_mono <= ttl_ms; seq: +1 at every write (mod 2^31); ind, autoh, acc,
 * acc_set: '' (the icons of a later release); cam: '' (none), point, avg_ahead, avg, zone_ahead, zone; cam_type: fixed,
 * red_light, average_section, mobile_zone, zone; cam_lim 0 (not known) or 5..250 km/h; cam_m 0 (no distance: a zone's
 * circle, a mobile spot, a ticket) or 10..99999, already in the display's steps (cams_show.js); cam_avg 0..400 (an
 * average-speed section's own average, else 0); cam_over 0..250 (how much faster than the limit, only while amber or
 * red, else 0); cam_tone n, a, r. With cam '' every cam_* is written empty or 0 and the tone n. At most 512 bytes.
 *
 *   const x = new HudExtras({ log, dir, mono, fs, uid, pid })   never throws; nothing on disk until the first camera
 *   x.put(fields | null, t)    what to show (cams_show.js fields(), null: none); written as the pace allows
 *   x.tick(t)                  cams_show.js's 250 ms timer: a change held back by the pace, the camera's rewrite
 *   x.remove()                 the file gone (the app's exit, «Камеры: предупреждать» off)
 *   x.code()                   null, or why it cannot write: 'foreign' (the folder is another user's), 'notdir' (not a
 *                              folder, a link), or the error's code ('EACCES', 'ENOSPC', ...): the page says it
 *   x.down(t)                  the code once Maps on cluster has no fresh camera of ours, else null: 'foreign' and
 *                              'notdir' at once; a failed write at once when the last good file holds no camera (a
 *                              camera's first write) and else once that file is older than its ttl_ms, so a failed
 *                              write in the middle of a camera that the next tick's retry fixes moves nothing
 *   HudExtras.bytes(fields, tMono, seq)   the exact bytes (the tests compare them)
 *
 * The writer: the folder (CAT_HUD_EXTRAS_DIR for the tests, else /dev/shm/cat-clusters) made 0755 and checked before
 * each write: a folder (not a link) of this process's own user, its mode put back to 0755 (the app's umask may be 077);
 * another user's folder or no folder: nothing written, the code for the page, one log line. A write goes to
 * .<pid>.tmp in that folder, chmod 0644 (Maps on cluster runs as another user), then renamed over the file. At most
 * once in 500 ms (a change in between waits for its end: the last one is written); while a camera shows, written again
 * every 1000 ms (a new t_mono: a rewrite up to 500 ms late still finds the file within its 1500 ms; a missed one does
 * not, and the camera leaves the HUD until the next write); the camera gone, one write with cam '' and then nothing (a
 * stale file and an empty one mean the same to the reader). While the file cannot be written and Maps on cluster's copy
 * has gone stale (down() set), cams_show.js draws the camera elsewhere and keeps trying it with each camera's write. Errors: a log line
 * 'cams: hud_extras: <code>' at most once in 10 minutes per code, never a throw. No coordinates, no key of a camera.
 * Plain Node 8 (the car's 8.16.2), core modules only.
 */
const path = require('path');

const DIR = '/dev/shm/cat-clusters';
const FILE = 'hud_extras.json';
const TTL_MS = 1500;
const PACE_MS = 500;
const REWRITE_MS = 1000;
const LOG_EVERY_MS = 600000;
const CAMS = ['', 'point', 'avg_ahead', 'avg', 'zone_ahead', 'zone'];
const TYPES = ['', 'fixed', 'red_light', 'average_section', 'mobile_zone', 'zone'];
const TONES = ['n', 'a', 'r'];

const isInt = (v) => typeof v === 'number' && isFinite(v) && Math.floor(v) === v;
const within = (v, a, b) => (isInt(v) && v >= a && v <= b ? v : 0);
function hrMono() { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; }

/** The fields as they go into the file: white lists, ranges; no camera: all empty. */
function clean(f) {
    if (!f || typeof f !== 'object' || !f.cam || CAMS.indexOf(f.cam) < 0) return { cam: '', cam_type: '', cam_lim: 0, cam_m: 0, cam_avg: 0, cam_over: 0, cam_tone: 'n' };
    const lim = within(f.cam_lim, 5, 250), m = within(f.cam_m, 10, 99999);
    return {
        cam: f.cam, cam_type: TYPES.indexOf(f.cam_type) > 0 ? f.cam_type : 'fixed', cam_lim: lim, cam_m: m,
        cam_avg: f.cam === 'avg' ? within(f.cam_avg, 0, 400) : 0, cam_over: within(f.cam_over, 0, 250), cam_tone: TONES.indexOf(f.cam_tone) >= 0 ? f.cam_tone : 'n',
    };
}

/** The exact bytes of one write (a Buffer, under 512 bytes). */
function bytes(fields, tMono, seq) {
    const c = clean(fields);
    const q = (s) => '"' + s + '"';
    return Buffer.from('{"v":1,"t_mono":' + Math.max(0, Math.floor(Number(tMono) || 0)) + ',"ttl_ms":' + TTL_MS + ',"seq":' + ((Number(seq) || 0) % 2147483648) +
        ',"ind":"","autoh":"","acc":"","acc_set":"","cam":' + q(c.cam) + ',"cam_type":' + q(c.cam_type) + ',"cam_lim":' + c.cam_lim + ',"cam_m":' + c.cam_m +
        ',"cam_avg":' + c.cam_avg + ',"cam_over":' + c.cam_over + ',"cam_tone":' + q(c.cam_tone) + '}', 'utf8');
}

class HudExtras {
    constructor(opts) {
        const o = opts && typeof opts === 'object' ? opts : {};
        this.log = o.log && typeof o.log === 'object' ? o.log : null;
        this.dir = typeof o.dir === 'string' && o.dir ? o.dir : (process.env.CAT_HUD_EXTRAS_DIR || DIR);
        this.file = path.join(this.dir, FILE);
        this.mono = typeof o.mono === 'function' ? o.mono : hrMono;
        this.fs = o.fs || require('fs');
        this.uid = isInt(o.uid) ? o.uid : (typeof process.getuid === 'function' ? process.getuid() : null);
        this.pid = isInt(o.pid) ? o.pid : process.pid;
        this.want = null;          // the fields to show (clean()), null: none
        this.wrote = null;         // the fields last written, null: nothing written yet (or removed)
        this.at = null;            // mono ms of the last write
        this.seq = 0;
        this.err = null;           // the last code, null: fine
        this.logged = Object.create(null);
        this.writes = 0;           // writes done (the tests and the budgets)
    }

    code() { return this.err; }

    down(t) {
        const e = this.err;
        if (!e) return null;
        if (e === 'foreign' || e === 'notdir') return e;
        if (!this.wrote || !this.wrote.cam) return e;           // Maps on cluster holds no camera to keep
        const now = typeof t === 'number' ? t : this.mono();
        return this.at === null || now < this.at || now - this.at > TTL_MS ? e : null;
    }

    put(fields, t) {
        try {
            this.want = fields ? clean(fields) : null;
            if (this.want && !this.want.cam) this.want = null;
            this.tick(t);
        } catch (e) { this._fail(e && e.code || 'error'); }
    }

    tick(t) {
        try {
            const now = typeof t === 'number' ? t : this.mono();
            const key = (x) => (x ? JSON.stringify(x) : '');
            if (!this.want && !this.wrote) return;                       // nothing shown, nothing to take back
            if (!this.want && this.wrote && !this.wrote.cam) return;     // the empty one is written: silence
            const changed = key(this.want || clean(null)) !== key(this.wrote);
            const since = this.at === null || now < this.at ? Infinity : now - this.at;
            if (changed && since >= PACE_MS) return this._write(this.want || clean(null), now);
            if (!changed && this.want && since >= REWRITE_MS) return this._write(this.want, now);
        } catch (e) { this._fail(e && e.code || 'error'); }
        return undefined;
    }

    remove() {
        this.want = null;
        try {
            if (this.wrote !== null || this._exists()) this.fs.unlinkSync(this.file);
        } catch (e) { if (!e || e.code !== 'ENOENT') this._fail(e && e.code || 'error'); }
        this.wrote = null; this.at = null;
    }

    _exists() { try { this.fs.lstatSync(this.file); return true; } catch (e) { return false; } }

    /** The folder ours and a folder: made 0755 if missing; else the code why not. */
    _dirOk() {
        const fs = this.fs;
        try { fs.mkdirSync(this.dir, 0o755); } catch (e) { if (!e || e.code !== 'EEXIST') return e && e.code || 'error'; }
        let st;
        try { st = fs.lstatSync(this.dir); } catch (e) { return e && e.code || 'error'; }
        if (!st || typeof st.isDirectory !== 'function' || !st.isDirectory() || (typeof st.isSymbolicLink === 'function' && st.isSymbolicLink())) return 'notdir';
        if (this.uid !== null && st.uid !== this.uid) return 'foreign';
        try { if (((st.mode | 0) & 0o777) !== 0o755) fs.chmodSync(this.dir, 0o755); } catch (e) { return e && e.code || 'error'; }
        return null;
    }

    _write(fields, now) {
        const why = this._dirOk();
        if (why) { this._fail(why); return; }
        const tmp = path.join(this.dir, '.' + this.pid + '.tmp');
        this.seq = (this.seq + 1) % 2147483648;
        const buf = bytes(fields, Math.floor(now), this.seq);
        try {
            this.fs.writeFileSync(tmp, buf);
            this.fs.chmodSync(tmp, 0o644);
            this.fs.renameSync(tmp, this.file);
        } catch (e) {
            try { this.fs.unlinkSync(tmp); } catch (x) { /* not there */ }
            this._fail(e && e.code || 'error');
            return;
        }
        this.err = null;
        this.wrote = Object.assign({}, fields);
        this.at = now;
        this.writes++;
    }

    _fail(code) {
        this.err = String(code || 'error');
        const t = this.mono();
        const last = this.logged[this.err];
        if (last !== undefined && t >= last && t - last < LOG_EVERY_MS) return;
        this.logged[this.err] = t;
        try { if (this.log) (this.log.warn || this.log.info).call(this.log, 'cams: hud_extras: ' + this.err); } catch (e) { /* no log */ }
    }
}

HudExtras.bytes = bytes;
HudExtras.clean = clean;
HudExtras.DIR = DIR;
HudExtras.FILE = FILE;
HudExtras.PACE_MS = PACE_MS;
HudExtras.REWRITE_MS = REWRITE_MS;
HudExtras.TTL_MS = TTL_MS;
module.exports = HudExtras;
