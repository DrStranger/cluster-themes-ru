'use strict';
/**
 * fsafe.js - files of the camera base, for both sides of data/cams: the builder (cams/main.js, its own container,
 * ./data/cams mounted) and the receiver's module (lib/cams_web.js, all of ./data). The same discipline as
 * lib/files.js (tmp 'wx' 0600 -> write -> fsync -> rename -> fsync the folder; folders 0700), plus what a folder
 * shared with another, less trusted process needs (review S-1, S-2 of 16.12.2026):
 *  - a folder written to or cleared must be a real folder, not a link (lstat), else 'unsafe_dir';
 *  - clearTmp removes only plain files named like our tmp files, never recursively;
 *  - reads open with O_NOFOLLOW | O_NONBLOCK, take only plain files, and refuse a file over its cap unread.
 * Every reader answers null on any trouble (missing, a link, too big, broken): a broken file is a missing file.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const util = require('util');

const gunzip = util.promisify(zlib.gunzip);
const gzip = util.promisify(zlib.gzip);
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const TMP_RE = /^\d{1,10}\.\d{1,12}\.[0-9a-f]{8}\.tmp$/;
const RFLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
let seq = 0;

function unsafe(dir) {
    return Object.assign(new Error('not a plain folder: ' + path.basename(dir)), { code: 'unsafe_dir' });
}

/** dir must be a real folder (not a link). Rejects 'unsafe_dir', or ENOENT. */
async function checkDir(dir) {
    const st = await fsp.lstat(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) throw unsafe(dir);
}

/** Makes dir (0700, with parents) and checks it. */
async function mkdirs(dir) {
    await fsp.mkdir(dir, { recursive: true, mode: DIR_MODE });
    await checkDir(dir);
}

async function fsyncDir(dir) {
    let fh = null;
    try { fh = await fsp.open(dir, 'r'); await fh.sync(); } catch (e) { /* best effort */ } finally { if (fh) await fh.close().catch(() => {}); }
}

/** tmpDir/<pid>.<n>.<hex>.tmp 'wx' 0600 -> write -> fsync -> rename to file -> fsync its folder. Rejects on failure. */
async function writeAtomic(file, data, tmpDir) {
    await checkDir(tmpDir);
    await checkDir(path.dirname(file));
    const tmp = path.join(tmpDir, process.pid + '.' + (++seq) + '.' + crypto.randomBytes(4).toString('hex') + '.tmp');
    let fh = null;
    try {
        fh = await fsp.open(tmp, 'wx', FILE_MODE);
        await fh.writeFile(data);
        await fh.sync();
        await fh.close();
        fh = null;
        await fsp.rename(tmp, file);
        await fsyncDir(path.dirname(file));
    } catch (e) {
        if (fh) await fh.close().catch(() => {});
        await fsp.unlink(tmp).catch(() => {});
        throw e;
    }
}

const writeJson = (file, obj, tmpDir) => writeAtomic(file, JSON.stringify(obj), tmpDir);
async function writeGzJson(file, obj, tmpDir) {
    await writeAtomic(file, await gzip(Buffer.from(JSON.stringify(obj)), { level: 6 }), tmpDir);
}

/** The bytes of a plain file of at most max bytes, or null. */
async function readBuf(file, max) {
    let fh = null;
    try {
        fh = await fsp.open(file, RFLAGS);
        const st = await fh.stat();
        if (!st.isFile() || st.size > max) return null;
        const buf = Buffer.alloc(st.size);
        let off = 0;
        while (off < st.size) {
            const r = await fh.read(buf, off, st.size - off, off);
            if (!r.bytesRead) break;
            off += r.bytesRead;
        }
        return off === st.size ? buf : null;
    } catch (e) {
        return null;
    } finally {
        if (fh) await fh.close().catch(() => {});
    }
}

async function readJson(file, max) {
    const b = await readBuf(file, max || 4 * 1048576);
    if (!b) return null;
    try { return JSON.parse(b.toString('utf8')); } catch (e) { return null; }
}

/** A gzipped JSON file: at most max bytes on disk, maxOut unpacked. */
async function readGzJson(file, max, maxOut) {
    const b = await readBuf(file, max || 16 * 1048576);
    if (!b) return null;
    try { return JSON.parse((await gunzip(b, { maxOutputLength: maxOut || 128 * 1048576 })).toString('utf8')); } catch (e) { return null; }
}

/** { mtimeMs, size } of a plain file (not a link), or null. */
async function stamp(file) {
    try {
        const st = await fsp.lstat(file);
        return st.isFile() ? { mtimeMs: st.mtimeMs, size: st.size } : null;
    } catch (e) { return null; }
}

/** Makes tmpDir and removes our leftover tmp files in it: plain files with our names only, never a folder or a link. */
async function clearTmp(tmpDir) {
    await mkdirs(tmpDir);
    let n = 0;
    for (const d of await fsp.readdir(tmpDir, { withFileTypes: true })) {
        if (d.isFile() && TMP_RE.test(d.name)) { await fsp.unlink(path.join(tmpDir, d.name)).catch(() => {}); n++; }
    }
    return n;
}

/** Plain files in dir (names), [] when it is missing or not a plain folder. */
async function listFiles(dir) {
    try {
        await checkDir(dir);
        return (await fsp.readdir(dir, { withFileTypes: true })).filter((d) => d.isFile()).map((d) => d.name);
    } catch (e) { return []; }
}

async function remove(file) {
    try { await fsp.unlink(file); return true; } catch (e) { return false; }
}

module.exports = { checkDir, mkdirs, fsyncDir, writeAtomic, writeJson, writeGzJson, readBuf, readJson, readGzJson, stamp, clearTmp, listFiles, remove, TMP_RE, DIR_MODE, FILE_MODE };
