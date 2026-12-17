'use strict';
/**
 * The bench's own fake Waze on Cluster (bench/fake-waze.js), started by server.js when it set WAZE_STATUS and
 * WAZE_CTL itself (bench/studio/API.md §1): data in bench/.data/waze, idle at first. The studio's «Карта Waze» toggle
 * flips it between idle and showing with SIGUSR1 (fake-waze.js flips on each), only when the state has to change.
 * 0.32: with its stand-in patchd (--patch, patched) for «Карта»; a scenario's "woc" fields are laid over its status
 * (extra(): <dir>/extra.json; none: the file removed).
 * Bench only.
 */
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

function make(benchDir, dir, log) {
    const script = path.join(benchDir, 'fake-waze.js');
    const statusFile = path.join(dir, 'status.json');
    // the running fake's pid, so a fake left by a bench that was killed outright (SIGKILL: no exit handler ran) is
    // stopped before ours starts; two fakes in one folder fight over its socket and status file
    const pidFile = path.join(dir, 'fake.pid');
    let proc = null, want = 'idle', stopping = false;
    let sent = null, sentAt = 0;     // the state a SIGUSR1 just asked for: trusted over the file for a moment
    let ready = false;               // the fake said "listening": its SIGUSR1 handler is in (before that the signal kills it)

    /** Stops a fake of this folder left over from an earlier bench (checked by its command line, not just the pid). */
    function stopLeftover() {
        let pid;
        try { pid = Number(fs.readFileSync(pidFile, 'utf8').trim()); } catch (e) { return; }
        if (!(pid > 1) || pid === process.pid) return;
        let cmd = '';
        try { cmd = execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }); } catch (e) { return; }   // not running
        if (cmd.indexOf(script + ' ' + dir + ' --state') < 0) return;      // the pid is someone else's now (or another folder's fake)
        try { process.kill(pid, 'SIGTERM'); log('info', 'waze: stopped a fake Waze left over from an earlier bench (pid ' + pid + ')'); } catch (e) { /* gone */ }
    }
    function start() {
        try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* there */ }
        stopLeftover();
        proc = spawn(process.execPath, [script, dir, '--state', 'idle', '--patch', '--state', 'patched'], { stdio: ['ignore', 'pipe', 'pipe'] });
        try { fs.writeFileSync(pidFile, String(proc.pid)); } catch (e) { /* no folder: nothing to clean up later either */ }
        ready = false;
        sent = 'idle'; sentAt = Date.now();
        const pipe = (stream, level) => {
            let rest = '';
            stream.on('data', (d) => {
                const lines = (rest + d).split('\n');
                rest = lines.pop();
                lines.forEach((ln) => {
                    if (!ln.trim()) return;
                    log(level, 'waze: ' + ln.replace(/^\S+ fake-waze: /, ''));
                    if (!ready && /listening on/.test(ln)) { ready = true; sent = 'idle'; sentAt = Date.now(); if (want !== 'idle') set(want); }
                });
            });
        };
        pipe(proc.stdout, 'info');
        pipe(proc.stderr, 'info');
        const p = proc;
        p.on('exit', (code, sig) => {
            if (proc === p) proc = null;
            if (!stopping) log('warn', 'waze: the fake Waze on Cluster exited (code ' + code + (sig ? ', ' + sig : '') + '); not restarted, the map toggle does nothing until the bench restarts');
        });
        p.on('error', (e) => log('warn', 'waze: cannot start bench/fake-waze.js: ' + e.message));
    }
    /** The state the fake reports now ('idle' | 'showing'), from its status file. */
    function state() {
        if (sent && Date.now() - sentAt < 1500) return sent;
        try { return JSON.parse(fs.readFileSync(statusFile, 'utf8')).state === 'showing' ? 'showing' : 'idle'; } catch (e) { return want; }
    }
    /** Turn the phone's map on ('showing') or off ('idle'). */
    function set(s) {
        want = s;
        if (!proc || !ready) return !!proc;      // applied once it is up
        const now = state();
        if (now !== s) {
            try { proc.kill('SIGUSR1'); } catch (e) { return false; }
            sent = s; sentAt = Date.now();
        }
        return true;
    }
    function stop() {
        stopping = true;
        if (!proc) return;
        try { proc.kill('SIGTERM'); } catch (e) { /* gone */ }
        try { if (fs.readFileSync(pidFile, 'utf8').trim() === String(proc.pid)) fs.unlinkSync(pidFile); } catch (e) { /* gone */ }
    }
    /** A scenario's "woc" fields over every status line of the fake (bench/scenarios/map_lost.json), or none (null). */
    function extra(o) {
        const f = path.join(dir, 'extra.json');
        try {
            if (o && typeof o === 'object' && Object.keys(o).length) fs.writeFileSync(f, JSON.stringify(o));
            else fs.unlinkSync(f);
        } catch (e) { /* no folder yet, or nothing to remove */ }
    }
    return { start, set, state, stop, extra, running: () => !!proc };
}

module.exports = { make };
