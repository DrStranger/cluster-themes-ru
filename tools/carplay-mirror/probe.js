'use strict';
// SPDX-License-Identifier: MIT
/**
 * probe.js - Cat Clusters' CarPlay mirror helper, dormant build 0.4.0 (Store tool cat-clusters-mirror, root).
 *
 * Its checks are done: the centre-screen grabber and CarPlay's screen state (answered 14.12.2026; Maps on cluster
 * copies CarPlay's map now) and the read-only Bluetooth probe (answered 19.12.2026). Cat Clusters 0.36 asks it
 * nothing, so this build runs no check at all: no grabber, no SOME/IP child, no Bluetooth probe, no socket. It stays a
 * Store requirement of Cat Clusters for one more release only so the Store replaces 0.3.0, which probed at every boot;
 * Cat Clusters 0.37 drops it, and it can then be removed in the Store.
 *
 * At start, once: what the earlier builds left is removed (the last results in /var/opt/<id>: probe-last.json,
 * bt-last.json; the grabber's scratch files and ctl.sock in /run/<id>), and /run/<id>/status.json says
 * { tool, version, dormant: true }. Then it only waits: the service never exits by itself (a stopped service off the
 * head unit's list restarts the head unit). Node 8.16.2: core modules only, ES2017.
 */
const fs = require('fs');
const path = require('path');

const ID = 'cat-clusters-mirror';
const VERSION = '0.4.0';
const RUN = process.env.MIRROR_RUN || '/run/' + ID;
const VAR = process.env.MIRROR_VAR || '/var/opt/' + ID;
const STATUS = path.join(RUN, 'status.json');
// what the probe builds (0.1.0 - 0.3.0) wrote: the last results, the socket for the app, the grabber's scratch folder
const OLD_FILES = [path.join(VAR, 'probe-last.json'), path.join(VAR, 'bt-last.json'), path.join(RUN, 'ctl.sock'), path.join(STATUS + '.tmp')];
const OLD_SCRATCH = path.join(RUN, 'scratch');

const log = (m) => { try { process.stdout.write(new Date().toISOString() + ' ' + m + '\n'); } catch (e) { /* no stdout */ } };

/** One entry removed, never through a symlink (unlink removes the link itself); true when it was there. */
function drop(f) {
    try { fs.unlinkSync(f); return true; } catch (e) { return false; }
}
/** The earlier builds' files: the results, the socket, the scratch folder's entries and the folder itself. */
function tidy() {
    let n = 0;
    OLD_FILES.forEach((f) => { if (drop(f)) n++; });
    let st = null;
    try { st = fs.lstatSync(OLD_SCRATCH); } catch (e) { st = null; }
    if (st && st.isDirectory()) {
        let names = [];
        try { names = fs.readdirSync(OLD_SCRATCH); } catch (e) { names = []; }
        names.forEach((x) => { if (drop(path.join(OLD_SCRATCH, x))) n++; });
        try { fs.rmdirSync(OLD_SCRATCH); n++; } catch (e) { /* not empty (a folder inside): left for the next boot's empty /run */ }
    } else if (st && drop(OLD_SCRATCH)) n++;
    return n;
}
function writeStatus() {
    const s = { schema: 2, tool: ID, version: VERSION, dormant: true, pid: process.pid, startedAt: Date.now() };
    try {
        fs.writeFileSync(STATUS + '.tmp', JSON.stringify(s), { mode: 0o644 });
        fs.renameSync(STATUS + '.tmp', STATUS);
    } catch (e) { log('status write: ' + e.message); }
}

function main() {
    try { fs.mkdirSync(RUN, 0o755); } catch (e) { /* systemd made it */ }
    const n = tidy();
    writeStatus();
    log(ID + ' ' + VERSION + ' started, dormant: no checks run' + (n ? '; removed ' + n + ' file(s) of the earlier builds' : ''));
    // nothing to do: an hourly no-op keeps the process (and so the service) up
    setInterval(() => {}, 3600000);
}

let stopping = false;
function stop() {
    if (stopping) return;
    stopping = true;
    setTimeout(() => process.exit(0), 50);
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.on('uncaughtException', (e) => log('uncaught: ' + ((e && e.stack) || e)));

main();
