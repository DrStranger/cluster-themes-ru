'use strict';
/**
 * report_io.js - careful file access between the receiver and the Telegram bridge (server/REPORTS.md "Files"). Both
 * run as uid 1000; the bridge's container has data/tg mounted read-write, so it could put a link, a FIFO or a huge file
 * where the receiver reads or writes (srv review S-1, S-2). The rules, for both sides:
 *
 *   - a folder we write into, list or clear must be a real folder (lstat), never a link: else Error code 'unsafe_dir';
 *   - a file we read is opened O_NOFOLLOW | O_NONBLOCK (a link is refused, a FIFO never blocks), must be a plain file,
 *     at most `max` bytes (1 MiB by default), and broken JSON is null;
 *   - tmp folders hold only our own tmp files: clearTmp removes plain files named like them, never a folder, never
 *     recursively, never through a link;
 *   - the queue is listed as plain files only, and a file is removed by unlink (a link goes, never its target).
 *
 * Writes go through files.js writeAtomic (tmp 'wx' 0600 -> fsync -> rename -> fsync the folder), after the checks.
 * Node 20 or later; only core modules. Nothing here logs.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const Files = require('./files');

const MAX_READ = 1024 * 1024;
const TMP_RE = /^\d+\.\d+\.[0-9a-f]{8}\.tmp$/;
const C = fs.constants;
const READ_FLAGS = C.O_RDONLY | (C.O_NOFOLLOW || 0) | (C.O_NONBLOCK || 0);

function unsafe(dir) {
    return Object.assign(new Error('not a plain folder: ' + path.basename(dir)), { code: 'unsafe_dir' });
}

/** True when dir is a real folder (not a link, not missing). */
async function realDir(dir) {
    try { return (await fsp.lstat(dir)).isDirectory(); } catch (e) { return false; }
}

/** Makes dir (0700, with its parents) and checks it is a real folder. Rejects 'unsafe_dir' or the mkdir error. */
async function ensureDir(dir) {
    try {
        const st = await fsp.lstat(dir);
        if (!st.isDirectory()) throw unsafe(dir);
        return;
    } catch (e) {
        if (e.code !== 'ENOENT') throw e;
    }
    await Files.mkdirs(dir);
    if (!(await realDir(dir))) throw unsafe(dir);
}

/** -> { value, why }: why null | 'missing' | 'link' | 'not_file' | 'too_big' | 'broken' | <errno code>. Never rejects. */
async function readJsonEx(file, max) {
    const cap = max > 0 ? max : MAX_READ;
    let fh = null;
    try {
        fh = await fsp.open(file, READ_FLAGS);
        const st = await fh.stat();
        if (!st.isFile()) return { value: null, why: 'not_file' };
        if (st.size > cap) return { value: null, why: 'too_big' };
        const buf = Buffer.alloc(st.size);
        let off = 0;
        while (off < st.size) {
            const r = await fh.read(buf, off, st.size - off, off);
            if (!r.bytesRead) break;
            off += r.bytesRead;
        }
        try { return { value: JSON.parse(buf.slice(0, off).toString('utf8')), why: null }; } catch (e) { return { value: null, why: 'broken' }; }
    } catch (e) {
        if (e.code === 'ENOENT') return { value: null, why: 'missing' };
        if (e.code === 'ELOOP' || e.code === 'EMLINK') return { value: null, why: 'link' };
        return { value: null, why: e.code || 'error' };
    } finally {
        if (fh) await fh.close().catch(() => {});
    }
}

/** The object (only a plain object or array), or null. */
async function readJson(file, max) {
    const r = await readJsonEx(file, max);
    return r.value !== null && typeof r.value === 'object' ? r.value : null;
}

/** JSON.stringify(obj) into file, atomically through tmpDir; both folders must be real. Rejects on failure. */
async function writeJson(file, obj, tmpDir) {
    if (!(await realDir(path.dirname(file)))) throw unsafe(path.dirname(file));
    if (!(await realDir(tmpDir))) throw unsafe(tmpDir);
    await Files.writeAtomic(file, JSON.stringify(obj), tmpDir);
}

/** Makes tmpDir (a real folder) and removes the tmp files a crash left in it. -> how many went. */
async function clearTmp(tmpDir) {
    await ensureDir(tmpDir);
    let n = 0;
    for (const d of await fsp.readdir(tmpDir, { withFileTypes: true })) {
        if (!d.isFile() || !TMP_RE.test(d.name)) continue;
        await fsp.unlink(path.join(tmpDir, d.name)).then(() => { n++; }, () => {});
    }
    return n;
}

/** The plain files of dir whose names match re, sorted by name. Rejects 'unsafe_dir' for a link; [] when missing. */
async function listFiles(dir, re) {
    let st;
    try { st = await fsp.lstat(dir); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    if (!st.isDirectory()) throw unsafe(dir);
    const out = [];
    for (const d of await fsp.readdir(dir, { withFileTypes: true })) if (d.isFile() && (!re || re.test(d.name))) out.push(d.name);
    return out.sort();
}

/** True when name (a plain name) is in dir as anything (a link included); never follows it. */
async function has(dir, name) {
    if (!/^[A-Za-z0-9._-]{1,200}$/.test(name) || name === '.' || name === '..') return false;
    try { await fsp.lstat(path.join(dir, name)); return true; } catch (e) { return false; }
}

/** Removes dir/name (a link itself, never its target). -> true when it went. Rejects 'unsafe_dir' for a linked dir. */
async function removeFile(dir, name) {
    if (!/^[A-Za-z0-9._-]{1,200}$/.test(name) || name === '.' || name === '..') return false;
    if (!(await realDir(dir))) throw unsafe(dir);
    try { await fsp.unlink(path.join(dir, name)); return true; } catch (e) { return false; }
}

module.exports = { realDir, ensureDir, readJsonEx, readJson, writeJson, clearTmp, listFiles, has, removeFile, MAX_READ, TMP_RE };
