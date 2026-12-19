'use strict';
/**
 * mirror_helper_check.js - the root helper cat-clusters-mirror in its dormant build (tools/carplay-mirror, 0.4.0, Cat
 * Clusters 0.36): it runs no check, tidies what the probe builds left, says so in its status and stays up.
 *
 *   node tools/mirror_helper_check.js [--verbose]
 *
 * One line per check ("ok", "FAIL"), exit 1 on any failure. Node 8 or later (the car's 8.16.2), core modules only.
 *   H1 component.json: version 0.4.0 (as probe.js says), only probe.js and LICENSE shipped, the descriptions (en, ru)
 *      say it is no longer needed.
 *   H2 probe.js requires only fs and path: no child process, no socket, no grabber, no Bluetooth or SOME/IP module.
 *   H3 Started on a temporary /run and /var/opt holding what 0.3.0 left (probe-last.json, bt-last.json, ctl.sock, the
 *      scratch folder with a frame): status.json { tool, version 0.4.0, dormant true }, the old files gone, a file of
 *      its folders that is not the earlier builds' kept, a symlink in the scratch folder removed as a link (its target
 *      kept).
 *   H4 It is still running a while later (the service never exits by itself) and has no socket in its /run folder.
 *   H5 SIGTERM: it exits 0 within 2 s.
 *   H6 Cat Clusters 0.36.0 still requires it, at this version (the Store then replaces 0.3.0, which probed at every
 *      start); 0.37 drops it.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'tools', 'carplay-mirror');
const VERBOSE = process.argv.indexOf('--verbose') >= 0;

let failed = 0, passed = 0;
function ok(cond, what, why) {
    if (cond) passed++; else failed++;
    console.log((cond ? 'ok   ' : 'FAIL ') + what + (cond && !VERBOSE ? '' : why ? ': ' + why : ''));
    return cond;
}
const J = (x) => JSON.stringify(x);
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } };
const there = (f) => { try { fs.lstatSync(f); return true; } catch (e) { return false; } };
function rmTree(p) {
    let st;
    try { st = fs.lstatSync(p); } catch (e) { return; }
    if (st.isDirectory()) { fs.readdirSync(p).forEach((f) => rmTree(path.join(p, f))); fs.rmdirSync(p); } else fs.unlinkSync(p);
}
const wait = (ms) => new Promise((res) => setTimeout(res, ms));

function staticChecks() {
    let c = null;
    try { c = JSON.parse(read(path.join(DIR, 'component.json'))); } catch (e) { c = null; }
    const src = read(path.join(DIR, 'probe.js'));
    const m = /const VERSION = '([^']+)'/.exec(src);
    const files = c && Array.isArray(c.files) ? c.files.map((f) => f.from).sort() : [];
    const ru = c && c.texts && c.texts.ru ? c.texts.ru.description : '';
    ok(!!c && c.version === '0.4.0' && m && m[1] === c.version && J(files) === J(['LICENSE', 'probe.js']) &&
        /^No longer needed/.test(c.description) && /^Больше не нужен/.test(ru),
        'H1 component.json: version 0.4.0 as probe.js says, only probe.js and LICENSE, «no longer needed» in en and ru',
        J([c && c.version, m && m[1], files, c && c.description && c.description.slice(0, 40), ru.slice(0, 40)]));
    const code = src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
    const req = [];
    const re = /\brequire\(\s*'([^']+)'\s*\)/g;
    let r;
    while ((r = re.exec(code))) req.push(r[1]);
    ok(J(req.sort()) === J(['fs', 'path']) && !/\b(fork|spawn|exec|execFile|createServer|listen)\s*\(/.test(code),
        'H2 probe.js requires only fs and path: no child process, no socket, no grabber, Bluetooth or SOME/IP module', J(req));
    let app = null;
    try { app = JSON.parse(read(path.join(ROOT, 'apps', 'cat_clusters', 'app.json'))); } catch (e) { app = null; }
    const want = app && app.requires ? app.requires['cat-clusters-mirror'] : undefined;
    ok(!!app && /^0\.36\./.test(app.version) && !!c && want === c.version,
        'H6 Cat Clusters 0.36 requires cat-clusters-mirror at its version (' + (c && c.version) + '), so the Store replaces 0.3.0',
        J([app && app.version, want, c && c.version]));
}

async function runChecks() {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror_helper-'));
    const RUN = path.join(tmp, 'run'), VAR = path.join(tmp, 'var'), KEEP = path.join(tmp, 'keep.txt');
    [RUN, VAR, path.join(RUN, 'scratch')].forEach((d) => fs.mkdirSync(d));
    // what 0.3.0 leaves: its last results, its socket file, the grabber's scratch frames, its status
    const old = [path.join(VAR, 'probe-last.json'), path.join(VAR, 'bt-last.json'), path.join(RUN, 'ctl.sock'), path.join(RUN, 'scratch', 'frame.raw'), path.join(RUN, 'scratch', 'shot.jpg')];
    old.forEach((f) => fs.writeFileSync(f, 'x'));
    fs.writeFileSync(path.join(RUN, 'status.json'), J({ schema: 1, tool: 'cat-clusters-mirror', version: '0.3.0', busy: null }));
    fs.writeFileSync(path.join(VAR, 'other.json'), 'keep');
    fs.writeFileSync(KEEP, 'keep');
    let link = false;
    try { fs.symlinkSync(KEEP, path.join(RUN, 'scratch', 'link')); link = true; } catch (e) { link = false; }
    const env = Object.assign({}, process.env, { MIRROR_RUN: RUN, MIRROR_VAR: VAR });
    const child = cp.spawn(process.execPath, [path.join(DIR, 'probe.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', exit = null;
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('exit', (code, sig) => { exit = [code, sig]; });
    let st = null;
    for (let i = 0; i < 40 && !st; i++) {
        await wait(50);
        try { const s = JSON.parse(read(path.join(RUN, 'status.json'))); if (s.version === '0.4.0') st = s; } catch (e) { st = null; }
    }
    const gone = old.filter((f) => there(f));
    ok(!!st && st.tool === 'cat-clusters-mirror' && st.version === '0.4.0' && st.dormant === true && !gone.length && !there(path.join(RUN, 'scratch')) &&
        read(path.join(VAR, 'other.json')) === 'keep' && read(KEEP) === 'keep' && (!link || !there(path.join(RUN, 'scratch', 'link'))),
        'H3 started over 0.3.0\'s files: status { tool, version 0.4.0, dormant }, its results, socket and scratch removed, other files kept, a symlink removed as a link',
        J({ st, left: gone.map((f) => path.relative(tmp, f)), scratch: there(path.join(RUN, 'scratch')), link, out: out.slice(0, 300) }));
    await wait(1200);
    const sockets = fs.readdirSync(RUN).filter((f) => { try { return fs.lstatSync(path.join(RUN, f)).isSocket(); } catch (e) { return false; } });
    ok(exit === null && !sockets.length && /dormant/.test(out), 'H4 still running 1.2 s later, no socket in its /run folder, «dormant» in its journal line', J({ exit, sockets, out: out.slice(0, 200) }));
    const t0 = Date.now();
    child.kill('SIGTERM');
    for (let i = 0; i < 40 && exit === null; i++) await wait(50);
    ok(!!exit && exit[0] === 0 && Date.now() - t0 < 2000, 'H5 SIGTERM: exits 0 within 2 s', J({ exit, ms: Date.now() - t0 }));
    if (exit === null) try { child.kill('SIGKILL'); } catch (e) { /* gone */ }
    try { rmTree(tmp); } catch (e) { /* left */ }
}

const t0 = Date.now();
staticChecks();
runChecks().then(() => {
    console.log('\n' + passed + ' ok, ' + failed + ' failed (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
    process.exit(failed ? 1 : 0);
}, (e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });
