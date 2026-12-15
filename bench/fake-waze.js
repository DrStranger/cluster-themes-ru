'use strict';
/**
 * fake-waze.js - a stand-in for waze-on-cluster on the Mac bench, to test shared/waze.js ("Show Waze map inside
 * the theme"). It writes <dir>/status.json once a second like the real tool ({ state, target, ... }, 0644, by
 * rename) and listens on <dir>/ctl.sock for its newline JSON commands, logging each one. Like the real control
 * socket it has one owner: with --busy N the first N connections get the "busy" status and are closed.
 *
 *   node bench/fake-waze.js bench/.data/waze [--state showing|idle] [--target map|panel] [--busy N]
 *   kill -USR1 <pid>   flips the state between showing and idle (the phone's map coming and going)
 *   then run the bench with WAZE_STATUS=<dir>/status.json WAZE_CTL=<dir>/ctl.sock
 * Hosting (waze-on-cluster 0.14.5): with BENCH_HOST_LAYERS=1 the bench writes <dir>/hosted (1 or 0) as cluster-render's
 * "host" event says, and the status says "hosted": 1 while it is 1, as the real tool does once its map is in a theme.
 * The next turn (the 2026-12-15 render's "turn", "turn_exit_deg", "turn_dist", "turn_src", "turn_age_ms"): from
 * <dir>/turn.json { turn, exit_deg, from (m), since (ms), src } (bench/fake-nav.js "woc" writes it), the distance
 * counting down 10 m a second, confirmed every write (age 150 ms); none without the file ("none", -1).
 * Bench only; never on the car.
 */
const fs = require('fs');
const net = require('net');
const path = require('path');

const args = process.argv.slice(2);
const dir = path.resolve(args[0] || 'bench/.data/waze');
const opt = (k, d) => { const i = args.indexOf('--' + k); return i > 0 ? args[i + 1] : d; };
let state = opt('state', 'showing'), target = opt('target', 'map'), busyLeft = Number(opt('busy', 0));
const log = (s) => console.log(new Date().toISOString().slice(11, 19) + ' fake-waze: ' + s);

fs.mkdirSync(dir, { recursive: true });
const sockPath = path.join(dir, 'ctl.sock'), statusPath = path.join(dir, 'status.json');
try { fs.unlinkSync(sockPath); } catch (e) { /* none */ }

function hosted() { try { return fs.readFileSync(path.join(dir, 'hosted'), 'utf8').trim() === '1'; } catch (e) { return false; } }
let wasHosted = false;
function turnFields() {
    let t = null;
    try { t = JSON.parse(fs.readFileSync(path.join(dir, 'turn.json'), 'utf8')); } catch (e) { t = null; }
    if (!t || !t.turn) return { turn: 'none', turn_exit_deg: 0, turn_dist: '', turn_src: '', turn_age_ms: -1 };
    const m = Math.max(0, (Number(t.from) || 0) - Math.floor((Date.now() - (Number(t.since) || Date.now())) / 1000) * 10);
    return { turn: String(t.turn), turn_exit_deg: Number(t.exit_deg) || 0, turn_dist: m >= 1000 ? (m / 1000).toFixed(1) + ' km' : m + ' m',
        turn_src: String(t.src || 'carplay'), turn_age_ms: 150 };
}
function writeStatus() {
    const s = Object.assign({ state, target, page: state === 'showing' ? 'Waze map, 15 frames/s' : null, reason: state === 'idle' ? 'Waiting for the phone\'s map' : null }, turnFields());
    const h = hosted();
    if (h) s.hosted = 1;
    if (h !== wasHosted) { wasHosted = h; log(h ? 'map hosted (status "hosted": 1)' : 'map on its own slot'); }
    fs.writeFileSync(statusPath + '.tmp', JSON.stringify(s) + '\n', { mode: 0o644 });
    fs.renameSync(statusPath + '.tmp', statusPath);
}
setInterval(writeStatus, 1000);
writeStatus();

let owner = null;
net.createServer((c) => {
    if (owner || busyLeft > 0) {
        if (busyLeft > 0) busyLeft--;
        log('second connection refused (busy)');
        c.end('{"ev":"status","state":"error","target":null,"page":null,"reason":"busy"}\n');
        return;
    }
    owner = c;
    let buf = '';
    c.setEncoding('utf8');
    c.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i); buf = buf.slice(i + 1);
            let m = null;
            try { m = JSON.parse(line); } catch (e) { log('malformed line, owner dropped: ' + line); c.destroy(); return; }
            log('command ' + JSON.stringify(m));
            if (m.cmd === 'start' && ['map', 'sail', 'panel'].indexOf(m.target) >= 0) { target = m.target === 'sail' ? 'map' : m.target; writeStatus(); }
            c.write(JSON.stringify({ ev: 'status', state, target }) + '\n');
        }
    });
    c.on('close', () => { if (owner === c) owner = null; log('owner disconnected'); });
    c.on('error', () => {});
}).listen(sockPath, () => log('listening on ' + sockPath + ', state ' + state + ', target ' + target + (busyLeft ? ', busy for ' + busyLeft : '')));

process.on('SIGUSR1', () => { state = state === 'showing' ? 'idle' : 'showing'; log('state -> ' + state); writeStatus(); });
