'use strict';
/**
 * test_settings.js - the kit's settings store (kit/runtime/mgu.js class Settings, 0.31.0): every write through
 * settings.json.tmp, fsync, close and rename; settings.json.bak the last good copy; a settings.json that is gone or
 * torn at the start comes back from it.
 *
 *   node kit/tools/test_settings.js [--verbose]
 *
 * The class is taken from the source as tools/page_check.js takes it (kitSettings: its text run in a context of its own
 * with only fs, path, DATA_DIR and log), here with an fs that writes every call down and can fail a write half way, a
 * log that keeps its lines, and a Date whose now() the check moves. One line per check, exit 1 on any failure.
 *   - settings.json cut in half, empty, rubbish, [] or null with a good .bak: the .bak's values, settings.json written
 *     back from it, the torn file kept as settings.json.torn, one log.error, restored { from: 'bak', why: 'torn', bytes,
 *     bakAt };
 *   - settings.json gone with a good .bak: restored the same, one log.warn (no error), restored why 'missing';
 *   - both torn: the defaults, one log.error, .torn kept, the .bak not touched, restored from 'none';
 *   - neither there (a fresh install): not a word, nothing written, restored null;
 *   - writeSync failing half way (ENOSPC): settings.json as it was, byte for byte, no .tmp left, one warning per new
 *     error, the value kept in memory;
 *   - the order of a write: open the .tmp, write, fsync, close, rename (fsync before rename), never writeFileSync;
 *   - a .tmp left by the last run is gone at the start;
 *   - the .bak: written at the start from a good settings.json that differs, after a set() with the same text at
 *     most once in 10 min, never from a torn file;
 *   - the theme move and the "reset" marks go the same way (tmp, fsync, rename);
 *   - kit/tools/hu-stub.js's fresh stand removes settings.json.bak too.
 * Plain Node 8 like the kit; data goes to a temporary folder.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const KIT = path.join(__dirname, '..', 'runtime');
const VERBOSE = process.argv.indexOf('--verbose') >= 0;
let passed = 0, failed = 0;
function ok(cond, what, why) {
    if (cond) { passed++; console.log('ok   ' + what + (VERBOSE && why ? ': ' + why : '')); } else { failed++; console.log('FAIL ' + what + (why ? ': ' + why : '')); }
    return !!cond;
}
const J = (x) => JSON.stringify(x);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'test_settings-'));
function rmTree(p) {
    let st;
    try { st = fs.lstatSync(p); } catch (e) { return; }
    if (st.isDirectory()) { fs.readdirSync(p).forEach((f) => rmTree(path.join(p, f))); fs.rmdirSync(p); } else fs.unlinkSync(p);
}
process.on('exit', () => { try { rmTree(TMP); } catch (e) { /* gone */ } });
let uncaught = null;
process.on('uncaughtException', (e) => { uncaught = e; console.log('FAIL uncaught: ' + (e && e.stack || e)); process.exit(1); });

/** The class Settings from kit/runtime/mgu.js's text (its braces counted as page_check's kitSettings counts them). */
function classSource() {
    const src = fs.readFileSync(path.join(KIT, 'mgu.js'), 'utf8');
    const at = src.indexOf('class Settings {');
    let depth = 0, k = src.indexOf('{', at), str = null;
    for (; k < src.length; k++) {
        const ch = src[k];
        if (str) { if (ch === '\\') k++; else if (ch === str) str = null; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { str = ch; continue; }
        if (ch === '/' && src[k + 1] === '/') { k = src.indexOf('\n', k); continue; }
        if (ch === '/' && src[k + 1] === '*') { k = src.indexOf('*/', k) + 1; continue; }
        if (ch === '{') depth++;
        else if (ch === '}' && --depth === 0) break;
    }
    return src.slice(at, k + 1);
}
const SRC = classSource();

/** fs that writes every call down; fail: 'write' makes writeSync write half and throw ENOSPC. */
function spyFs() {
    const s = Object.create(fs);
    s.calls = [];
    s.fail = null;
    ['openSync', 'writeSync', 'fsyncSync', 'closeSync', 'renameSync', 'writeFileSync', 'unlinkSync', 'readFileSync'].forEach((k) => {
        s[k] = function () {
            const a = Array.prototype.slice.call(arguments);
            s.calls.push([k, typeof a[0] === 'string' ? path.basename(a[0]) : 'fd', k === 'renameSync' ? path.basename(a[1]) : undefined]);
            if (k === 'writeSync' && s.fail === 'write') {
                const data = typeof a[1] === 'string' ? Buffer.from(a[1]) : a[1];
                fs.writeSync(a[0], data, 0, Math.floor(data.length / 2));
                const e = new Error('ENOSPC: no space left on device, write');
                e.code = 'ENOSPC';
                throw e;
            }
            return fs[k].apply(fs, a);
        };
    });
    return s;
}
/** A data folder with the given files (text or a Buffer; null: none). */
function folder(files) {
    const dir = fs.mkdtempSync(path.join(TMP, 'd'));
    Object.keys(files || {}).forEach((f) => { if (files[f] !== null) fs.writeFileSync(path.join(dir, f), files[f]); });
    return dir;
}
const SCHEMA = [{ key: 'units', default: 'metric' }, { key: 'theme', default: 'mtri' }, { key: 'demo', default: 'off', reset: 1 }, { key: 'n', default: 0 }];
/** A Settings on dir: { st, logs, fs, now(ms) }. */
function make(dir, o) {
    o = o || {};
    const sfs = spyFs();
    const logs = [];
    const log = { warn: (m) => logs.push('warn ' + m), error: (m) => logs.push('error ' + m), info: (m) => logs.push('info ' + m), debug() {} };
    let now = o.now || Date.UTC(2026, 11, 1, 12, 0, 0);
    const FakeDate = function () { return new (Function.prototype.bind.apply(Date, [null].concat(Array.prototype.slice.call(arguments))))(); };
    FakeDate.now = () => now;
    FakeDate.UTC = Date.UTC;
    const Settings = vm.runInNewContext(SRC + '\nSettings', { fs: sfs, path, DATA_DIR: dir, log, JSON, Object, Map, Date: FakeDate });
    let st = null, err = null;
    try { st = new Settings(o.schema || SCHEMA); } catch (e) { err = e; }
    return { st, err, logs, fs: sfs, Settings, at: (ms) => { now = ms; }, now: () => now };
}
const read = (dir, f) => { try { return fs.readFileSync(path.join(dir, f)); } catch (e) { return null; } };
const text = (dir, f) => { const b = read(dir, f); return b === null ? null : b.toString('utf8'); };
const GOOD = J({ units: 'us', theme: 'carbon', _themeV: 2, demo: 'off', _reset_demo: 1, n: 7 }, null, 1);
const BAK = J({ units: 'us', theme: 'carbon', _themeV: 2, demo: 'off', _reset_demo: 1, n: 5 }, null, 1);
const writes = (sfs) => sfs.calls.filter((c) => ['openSync', 'writeSync', 'fsyncSync', 'closeSync', 'renameSync', 'writeFileSync'].indexOf(c[0]) >= 0)
    .map((c) => c[0] + (c[1] !== 'fd' ? ':' + c[1] : '') + (c[2] ? '>' + c[2] : ''));

/* ---------------- a torn settings.json, a good .bak ---------------- */
[['cut in half', GOOD.slice(0, Math.floor(GOOD.length / 2))], ['empty', ''], ['rubbish', Buffer.from([0, 255, 254, 1, 2, 3, 0x7b])], ['[]', '[]'], ['null', 'null']].forEach((c) => {
    const dir = folder({ 'settings.json': c[1], 'settings.json.bak': BAK });
    const bakAt = fs.statSync(path.join(dir, 'settings.json.bak')).mtime.getTime();
    const m = make(dir);
    const torn = read(dir, 'settings.json.torn'), errs = m.logs.filter((l) => /^error /.test(l));
    const r = m.st && m.st.restored;
    const bytes = Buffer.isBuffer(c[1]) ? c[1].length : Buffer.byteLength(c[1]);
    ok(!m.err && m.st.get('n') === 5 && m.st.get('units') === 'us' && text(dir, 'settings.json') === BAK && torn && Buffer.compare(torn, Buffer.isBuffer(c[1]) ? c[1] : Buffer.from(c[1])) === 0 &&
        errs.length === 1 && m.logs.length === 1 && new RegExp('^error settings: settings\\.json torn \\(' + bytes + ' bytes, not JSON\\): restored from settings\\.json\\.bak \\(saved \\d{4}-\\d\\d-\\d\\dT').test(errs[0]) &&
        J(r) === J({ from: 'bak', why: 'torn', bytes, bakAt }) && text(dir, 'settings.json.bak') === BAK,
        'settings.json ' + c[0] + ', a good .bak: its values, settings.json written back from it, the torn bytes kept as settings.json.torn, one log.error, restored ' + J(r),
        m.err ? m.err.stack : J({ logs: m.logs, r }));
});

/* ---------------- gone, with a good .bak ---------------- */
{
    const dir = folder({ 'settings.json.bak': BAK });
    const m = make(dir);
    const r = m.st.restored;
    ok(m.st.get('n') === 5 && text(dir, 'settings.json') === BAK && m.logs.length === 1 && /^warn settings: settings\.json missing: restored from settings\.json\.bak \(saved /.test(m.logs[0]) &&
        r && r.from === 'bak' && r.why === 'missing' && r.bytes === null && typeof r.bakAt === 'number' && read(dir, 'settings.json.torn') === null,
        'settings.json gone, a good .bak: restored from it, one log.warn (no error), restored why missing', J({ logs: m.logs, r }));
    // restored counts as saved: the theme move as with a file (the mark there: nothing more)
    const dir2 = folder({ 'settings.json.bak': J({ theme: 'carbon', n: 3 }) });
    const m2 = make(dir2);
    let doc = null;
    try { doc = JSON.parse(text(dir2, 'settings.json')); } catch (e) { doc = null; }
    ok(doc && doc._themeV === 2 && doc.theme === 'mtri' && doc.n === 3 && doc._reset_demo === 1 && m2.st.get('theme') === 'mtri',
        'restored from the .bak counts as a saved file: the theme move and the reset marks written as for one', J(doc));
}

/* ---------------- both torn; neither there ---------------- */
{
    const tornBak = '{"n": 5,';
    const dir = folder({ 'settings.json': '{"n": 7, "units"', 'settings.json.bak': tornBak });
    const m = make(dir);
    const errs = m.logs.filter((l) => /^error /.test(l));
    ok(m.st.get('n') === 0 && m.st.get('units') === 'metric' && errs.length === 1 && m.logs.length === 1 && text(dir, 'settings.json.bak') === tornBak &&
        text(dir, 'settings.json.torn') === '{"n": 7, "units"' && J(m.st.restored) === J({ from: 'none', why: 'torn', bytes: 16, bakAt: null }),
        'both torn: the defaults, one log.error, the torn one kept as .torn, the .bak not touched, restored from none', J({ logs: m.logs, r: m.st.restored }));
    const fresh = folder({});
    const f = make(fresh);
    ok(f.st.restored === null && !f.logs.length && !fs.readdirSync(fresh).length && !writes(f.fs).length && f.st.get('theme') === 'mtri',
        'neither there (a fresh install): not a word, nothing written, restored null', J({ logs: f.logs, files: fs.readdirSync(fresh) }));
    f.st.set('n', 1);
    ok(text(fresh, 'settings.json') !== null && text(fresh, 'settings.json.bak') === text(fresh, 'settings.json'), 'a fresh install\'s first set(): settings.json and its .bak');
}

/* ---------------- writes: their order, a failure half way ---------------- */
{
    const dir = folder({ 'settings.json': GOOD, 'settings.json.bak': GOOD });
    const m = make(dir);
    ok(!writes(m.fs).length && !m.logs.length, 'a good settings.json the same as its .bak: nothing written at the start, not a word', J(writes(m.fs)));
    m.fs.calls.length = 0;
    m.st.set('n', 8);
    const w = writes(m.fs);
    ok(J(w.slice(0, 5)) === J(['openSync:settings.json.tmp', 'writeSync', 'fsyncSync', 'closeSync', 'renameSync:settings.json.tmp>settings.json']) &&
        w.indexOf('writeFileSync') < 0 && JSON.parse(text(dir, 'settings.json')).n === 8 && read(dir, 'settings.json.tmp') === null,
        'set(): settings.json.tmp opened, written, fsync, closed, renamed over settings.json (fsync before the rename; no writeFileSync)', J(w));
    const before = read(dir, 'settings.json');
    m.fs.fail = 'write';
    m.at(m.now() + 3600000);
    m.st.set('n', 9);
    m.st.set('n', 10);
    const warns = m.logs.filter((l) => /^warn settings save: settings\.json: ENOSPC/.test(l));
    ok(Buffer.compare(before, read(dir, 'settings.json')) === 0 && read(dir, 'settings.json.tmp') === null && warns.length === 1 && m.st.get('n') === 10 &&
        JSON.parse(text(dir, 'settings.json.bak')).n === 8,
        'writeSync failing half way (ENOSPC), twice: settings.json byte for byte as it was, no .tmp left, one warning, the value kept in memory, the .bak not touched', J(m.logs));
    m.fs.fail = null;
    m.st.set('n', 11);
    ok(JSON.parse(text(dir, 'settings.json')).n === 11, 'the next write that works: saved', text(dir, 'settings.json'));
}

/* ---------------- a .tmp left from the last run; the .bak ---------------- */
{
    const dir = folder({ 'settings.json': GOOD, 'settings.json.tmp': GOOD.slice(0, 10), 'settings.json.bak.tmp': 'x' });
    const m = make(dir);
    ok(read(dir, 'settings.json.tmp') === null && read(dir, 'settings.json.bak.tmp') === null && m.st.get('n') === 7, 'a .tmp left by the last run (cut short): gone at the start');
    ok(text(dir, 'settings.json.bak') === GOOD && J(writes(m.fs)) === J(['openSync:settings.json.bak.tmp', 'writeSync', 'fsyncSync', 'closeSync', 'renameSync:settings.json.bak.tmp>settings.json.bak']),
        'the start: no .bak (or another one): written from the good settings.json, the same way (tmp, fsync, rename)', J(writes(m.fs)));
    m.fs.calls.length = 0;
    m.st.set('n', 1);
    const b1 = text(dir, 'settings.json.bak'), main1 = text(dir, 'settings.json');
    m.at(m.now() + 5 * 60000);
    m.st.set('n', 2);
    const b2 = text(dir, 'settings.json.bak');
    m.at(m.now() + 6 * 60000);
    m.st.set('n', 3);
    const b3 = text(dir, 'settings.json.bak');
    ok(b1 === main1 && JSON.parse(b1).n === 1 && b2 === b1 && JSON.parse(b3).n === 3 && b3 === text(dir, 'settings.json'),
        'after set(): the .bak the very text just written, at most once in 10 min (5 min later not, 11 min later again)', [b1, b2, b3].map((t) => JSON.parse(t).n).join(' '));
    // never from a torn file: a torn settings.json with no .bak leaves none
    const dir2 = folder({ 'settings.json': '{"n":' });
    make(dir2);
    ok(read(dir2, 'settings.json.bak') === null, 'never a .bak from a torn settings.json');
}

/* ---------------- the theme move and the reset marks ---------------- */
{
    const dir = folder({ 'settings.json': J({ units: 'us', theme: 'carbon', demo: 'on' }), 'settings.json.bak': 'x' });
    const m = make(dir);
    const doc = JSON.parse(text(dir, 'settings.json'));
    const w = writes(m.fs);
    const toMain = w.filter((x) => /settings\.json(\.tmp)?(>settings\.json)?$/.test(x) && !/bak/.test(x));
    ok(doc._themeV === 2 && doc.theme === 'mtri' && doc.demo === 'off' && doc._reset_demo === 1 && w.indexOf('writeFileSync') < 0 &&
        J(toMain) === J(['openSync:settings.json.tmp', 'renameSync:settings.json.tmp>settings.json', 'openSync:settings.json.tmp', 'renameSync:settings.json.tmp>settings.json']) &&
        text(dir, 'settings.json.bak') === text(dir, 'settings.json'),
        'the theme move and the reset mark: each written through settings.json.tmp, fsync and rename; then the .bak from the result', J(w));
}

/* ---------------- hu-stub's fresh stand ---------------- */
{
    const src = fs.readFileSync(path.join(__dirname, 'hu-stub.js'), 'utf8');
    const at = src.indexOf('if (o.fresh) {'), end = src.indexOf('\n    }', at);
    const branch = at >= 0 ? src.slice(at, end) : '';
    ok(/fs\.unlinkSync\(settings\.file\)/.test(branch) && /fs\.unlinkSync\(settings\.file \+ '\.bak'\)/.test(branch),
        'kit/tools/hu-stub.js: a fresh stand removes settings.json and settings.json.bak (else the copy would bring the old settings back)', branch.split('\n').slice(0, 4).join(' / '));
    // and the stub takes the class as it is (its own pattern)
    const m = src.match(/src\.match\((\/class Settings[^\n]*?\/)\)/);
    const mgu = fs.readFileSync(path.join(KIT, 'mgu.js'), 'utf8').replace(/\r\n/g, '\n');
    const got = mgu.match(/class Settings[\s\S]*?\n}\n/);
    ok(!!m && got && got[0].trim() === SRC.trim(), 'kit/tools/hu-stub.js\'s pattern takes the whole class (its end is the class\'s own)', got ? got[0].length + ' of ' + SRC.length : 'none');
}

ok(!uncaught, 'no uncaught exception', uncaught && uncaught.stack);
console.log('\n' + passed + ' ok, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
