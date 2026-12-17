'use strict';
/**
 * report_store.js - the receiver's files of the trip reports and its side of the Telegram bridge (server/REPORTS.md
 * "Files"). Everything atomic (files.js writeAtomic through report_io.js: tmp -> fsync -> rename), folders 0700:
 *
 *   reports/<car>/index.json        { v, trips: { <trip>: { basis, at, queued, sort, start, runs, ... } } }   (no report read at start)
 *   reports/<car>/<trip>.json       one trip's report
 *   reports/<car>/records.json      derived from index.json at every change
 *   reports/<car>/tyres.json        the last 20 trips with tyre data: [{ trip, sort, med, delta }]
 *   reports/<car>/state.json        the state at the end of the car's latest trip (by time)
 *   reports/tmp/                    tmp of everything the receiver writes here AND in data/tg (see below)
 *   tg/in/control.json              { bind: { code_sha256, exp, n }, unbind_n, test_n }     the receiver writes ...
 *   tg/in/answers.json              { status, last, help, at }
 *   tg/queue/<id>.json              { id, kind, text, silent, created }   ... creates; the bridge deletes after sending
 *   tg/out/*.json                   the bridge's: status, chat, sent, state (read here, never written)
 *
 * Why the tmp of tg/in and tg/queue is reports/tmp and not a folder in data/tg: the bridge's container has data/tg
 * mounted read-write, so a tmp folder there could be swapped for a link; reports/ is the receiver's alone. The
 * receiver sees the whole data/ as one mount, so the rename stays on one file system. Every folder written into is
 * checked to be a real folder first; files of tg/out are read without following links, at most 1 MiB.
 *
 * One writer per file (CONTRACT §3.3): nothing here opens a file of tg/out for writing. Reads never throw.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const IO = require('./report_io');
const F = require('./format');

const QUEUE_MAX = 50;
const QUEUE_RE = /^(trip|test)-[A-Za-z0-9-]{1,110}\.json$/;
const OWN_MAX = 32 * 1024 * 1024;        // our own files (reports/): generous, they are ours
const isNum = (v) => typeof v === 'number' && isFinite(v);

class RepStore {
    constructor(dataRoot) {
        this.root = path.resolve(dataRoot);
        this.rep = path.join(this.root, 'reports');
        this.tmp = path.join(this.rep, 'tmp');
        this.tg = path.join(this.root, 'tg');
        this.tgIn = path.join(this.tg, 'in');
        this.tgOut = path.join(this.tg, 'out');
        this.queue = path.join(this.tg, 'queue');
        this.idx = new Map();           // car -> index object (cached; written through)
        this.cleared = false;
    }

    /**
     * The folders (0700): reports/, reports/tmp/ (emptied once), tg/{in,out,queue}. -> { rep, tg, why, dir } (true when
     * usable; why: the error code of the first failure, dir: which).
     */
    async ensure() {
        let why = null, dir = null, rep = false, tg = false;
        try {
            await IO.ensureDir(this.rep);
            if (!this.cleared) { await IO.clearTmp(this.tmp); this.cleared = true; } else await IO.ensureDir(this.tmp);
            await fsp.access(this.tmp, fs.constants.W_OK);
            rep = true;
        } catch (e) { why = e.code || 'error'; dir = 'reports'; }
        try {
            for (const d of [this.tgIn, this.tgOut, this.queue]) await IO.ensureDir(d);
            await fsp.access(this.tgIn, fs.constants.W_OK);
            await fsp.access(this.queue, fs.constants.W_OK);
            tg = rep;
        } catch (e) { if (!why) { why = e.code || 'error'; dir = 'tg'; } }
        return { rep, tg, why, dir };
    }

    carDir(car) { return path.join(this.rep, car); }

    async write(file, obj) {
        await IO.ensureDir(path.dirname(file));
        await IO.writeJson(file, obj, this.tmp);
    }

    /* ---------------- reports ---------------- */

    /** The car's index (cached). */
    async index(car) {
        if (this.idx.has(car)) return this.idx.get(car);
        let ix = await IO.readJson(path.join(this.carDir(car), 'index.json'), OWN_MAX);
        if (!ix || ix.v !== 1 || !ix.trips || typeof ix.trips !== 'object') ix = { v: 1, trips: {} };
        this.idx.set(car, ix);
        return ix;
    }

    async saveIndex(car) {
        const ix = await this.index(car);
        await this.write(path.join(this.carDir(car), 'index.json'), ix);
    }

    readReport(car, trip) {
        if (!F.CAR_RE.test(car) || !F.TRIP_RE.test(trip)) return Promise.resolve(null);
        return IO.readJson(path.join(this.carDir(car), trip + '.json'), OWN_MAX);
    }
    writeReport(car, trip, r) { return this.write(path.join(this.carDir(car), trip + '.json'), r); }

    async tyres(car) {
        const t = await IO.readJson(path.join(this.carDir(car), 'tyres.json'), OWN_MAX);
        return t && Array.isArray(t.trips) ? t.trips.filter((h) => h && typeof h.trip === 'string' && isNum(h.sort)) : [];
    }
    saveTyres(car, list) { return this.write(path.join(this.carDir(car), 'tyres.json'), { v: 1, trips: list }); }

    readRecords(car) { return IO.readJson(path.join(this.carDir(car), 'records.json'), OWN_MAX); }
    saveRecords(car, rec) { return this.write(path.join(this.carDir(car), 'records.json'), rec); }

    readState(car) { return IO.readJson(path.join(this.carDir(car), 'state.json'), OWN_MAX); }
    saveState(car, st) { return this.write(path.join(this.carDir(car), 'state.json'), st); }

    /** The cars with reports (folders under reports/). */
    async cars() {
        let list = [];
        try { list = await fsp.readdir(this.rep, { withFileTypes: true }); } catch (e) { return []; }
        return list.filter((d) => d.isDirectory() && d.name !== 'tmp' && F.CAR_RE.test(d.name)).map((d) => d.name).sort();
    }

    /* ---------------- Telegram: the receiver's side ---------------- */

    async readOut(name) {
        if (!(await IO.realDir(this.tgOut))) return null;
        return IO.readJson(path.join(this.tgOut, name));
    }
    readTgStatus() { return this.readOut('status.json'); }
    readTgChat() { return this.readOut('chat.json'); }
    readTgSent() { return this.readOut('sent.json'); }
    readTgState() { return this.readOut('state.json'); }
    async readControl() {
        if (!(await IO.realDir(this.tgIn))) return null;
        return IO.readJson(path.join(this.tgIn, 'control.json'));
    }

    writeControl(c) { return IO.writeJson(path.join(this.tgIn, 'control.json'), c, this.tmp); }
    writeAnswers(a) { return IO.writeJson(path.join(this.tgIn, 'answers.json'), a, this.tmp); }

    /** The queue's files (plain files only), oldest first (by mtime, then name). */
    async queueList() {
        let names = [];
        try { names = await IO.listFiles(this.queue, QUEUE_RE); } catch (e) { return []; }
        const out = [];
        for (const f of names) {
            const st = await fsp.lstat(path.join(this.queue, f)).catch(() => null);
            if (st && st.isFile()) out.push({ name: f, mtime: st.mtimeMs });
        }
        return out.sort((a, b) => a.mtime - b.mtime || (a.name < b.name ? -1 : 1));
    }

    /** The message id is in the queue (as anything: a link counts, and is never followed). */
    inQueue(id) { return IO.has(this.queue, id + '.json'); }

    /**
     * A message for the bridge: tg/queue/<id>.json. At most QUEUE_MAX files: the oldest go first (the only deletion the
     * receiver makes there). -> the number removed.
     */
    async enqueue(msg) {
        if (!QUEUE_RE.test(msg.id + '.json')) throw Object.assign(new Error('bad queue id'), { code: 'bad_id' });
        const list = await this.queueList();
        let removed = 0;
        for (let i = 0; i < list.length - (QUEUE_MAX - 1); i++) {
            if (await IO.removeFile(this.queue, list[i].name).catch(() => false)) removed++;
        }
        await IO.writeJson(path.join(this.queue, msg.id + '.json'), msg, this.tmp);
        return removed;
    }
}

module.exports = { RepStore, QUEUE_MAX, QUEUE_RE };
