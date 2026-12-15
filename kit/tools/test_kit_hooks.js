'use strict';
/**
 * test_kit_hooks.js - the kit's hooks for an app that draws its whole page itself (kit/runtime/display.js, mgu.js):
 *
 *   - hideButton('BTN_SETTINGS') takes the Settings tab out of the header where the kit runs the screen (the HMI's
 *     bar keeps the button on the other paths); an app that does not call it keeps the tab, as before;
 *   - ctx.openSettings() presses BTN_SETTINGS as the tab does, and does nothing while the settings are open;
 *   - ctx.onBack(fn): the controller pushed left with nothing left of it asks fn first: true keeps the app's screen
 *     (the page draws again, the controller starts over), false or no fn closes it as before;
 *   - refreshLanguage() tells the app (ctx.onLayout) and draws the kit's parts again;
 *   - the head unit's keyboard (kit/runtime/speller.js) against a stand-in use-case factory: the text on OK, null when
 *     left (ABORTED, COMPLETED without OK), a rejection when it FAILED, did not open or did not answer in time (then
 *     asked to end; a start that answers after that is asked to end again), notifications of any shape never throw,
 *     the text never logged; ctx.spell (kit/runtime/mgu.js
 *     spellOn): the drawn screens give way while it is up and come back after, a speller.js that does not load
 *     rejects; and kit/tools/hu-stub.js's ctx.spell answers with BENCH_SPELL.
 *
 *   node kit/tools/test_kit_hooks.js            (the kit's source, no build)
 * Any uncaught exception or unhandled rejection fails it. Plain Node 8 like the kit.
 */
const assert = require('assert');
const path = require('path');
const EventEmitter = require('events');

const KIT = path.join(__dirname, '..', 'runtime');
const { Display } = require(path.join(KIT, 'display'));

function make(opts) {
    const comps = {}, closed = [], clicks = [];
    const comp = (n) => comps[n] || (comps[n] = Object.assign(new EventEmitter(), { name: n }));
    const ui = {
        rhmi: { getByName: comp },
        onVisible() {}, onFocus() {}, isVisible: () => true,
        close: (n) => { closed.push(n); return Promise.resolve(); },
    };
    comp('BTN_SETTINGS').on('action', () => clicks.push('BTN_SETTINGS'));
    const spec = { id: 'test', title: 'Test', screens: [{ name: 'MAIN', kind: 'canvas', buttons: [['BTN_SETTINGS', 'All settings']] }] };
    const settings = { get: (k) => (k === 'renderer' ? 'software' : undefined), onChange() {} };
    const log = { info() {}, warn() {}, error(m, e) { throw e || new Error(m); }, debug() {} };
    const d = new Display(ui, log, spec, settings, () => ({}));
    d.own = () => !!(opts && opts.own);           // the kit runs the screen (GPU renderer with touch, full layout)
    return { d, closed, clicks };
}

// a controller event as the renderer passes it (knob counter, push button, deflection: 10 = pushed left)
const ccu = (d, df) => d._ccu({ frontRotaryEncoderOperation: 0, frontRotaryEncoderPushButton: 0, frontRotaryEncoderDeflection: df });

// K3: the Settings tab
{
    const { d } = make({ own: true });
    assert.strictEqual(d.hasSettings(), true);
    assert.deepStrictEqual(d._tabList().tabs, ['Settings'], 'an app that leaves the button: the tab as before');
    d.hideButton('BTN_SETTINGS');
    assert.strictEqual(d.hasSettings(), false);
    assert.deepStrictEqual(d._tabList().tabs, [], 'hidden: no Settings tab');
    assert.strictEqual(d._tabList().settings, -1);
    const hmi = make({ own: false }).d;
    hmi.hideButton('BTN_SETTINGS');
    assert.deepStrictEqual(hmi.buttons().map((b) => b.id), ['BTN_SETTINGS'], 'the HMI path keeps the button');
}
// K5: openSettings
{
    const { d, clicks } = make({ own: true });
    d.openSettings();
    assert.deepStrictEqual(clicks, ['BTN_SETTINGS'], 'pressed as the tab presses it');
    d.sheet = { settings: true };
    d.openSettings();
    assert.deepStrictEqual(clicks, ['BTN_SETTINGS'], 'open already: not pressed again (that would close them)');
}
// K4: onBack
{
    const { d, closed } = make({ own: true });
    let ticks = 0;
    d.onTick(() => { ticks++; });
    ccu(d, 0);
    ccu(d, 10);
    assert.deepStrictEqual(closed, ['MAIN'], 'no onBack: pushed left closes the screen, as before');
    const layers = ['picker', 'gallery'];
    d.onBack = () => (layers.length ? !!layers.pop() : false);
    d.focusKey = 'tgt:x';
    ccu(d, 0); ccu(d, 10);
    assert.deepStrictEqual(layers, ['picker'], 'the app closed its top layer');
    assert.deepStrictEqual(closed, ['MAIN'], 'and the screen stays');
    assert.strictEqual(d.focusKey, null, 'the controller starts over on the page');
    assert.strictEqual(ticks, 1, 'the app draws again');
    ccu(d, 0); ccu(d, 10);
    ccu(d, 0); ccu(d, 10);
    assert.deepStrictEqual(layers, []);
    assert.deepStrictEqual(closed, ['MAIN', 'MAIN'], 'nothing left to close: the screen closes');
    d.onBack = () => { throw new Error('app error'); };
    d.log.error = () => {};
    ccu(d, 0); ccu(d, 10);
    assert.deepStrictEqual(closed, ['MAIN', 'MAIN', 'MAIN'], 'an app error in onBack: the screen closes');
}
// refreshLanguage
{
    const { d } = make({ own: true });
    let layout = 0, ticks = 0;
    d.onLayout(() => { layout++; });
    d.onTick(() => { ticks++; });
    const i18n = require(path.join(KIT, 'i18n'));
    const before = make({ own: false }).d.buttons()[0];
    const hmi = make({ own: false }).d;
    hmi.onLayout(() => { layout++; });
    assert.strictEqual(hmi.buttons()[0].w, before.w);
    assert.strictEqual(i18n.forceLanguage('ru'), true, 'the source tree reads its catalog (kit/runtime/locales)');
    hmi.refreshLanguage();
    d.refreshLanguage();
    assert.notStrictEqual(hmi.buttons()[0].w, before.w, 'the bar measured again in Russian ("Все настройки")');
    assert.strictEqual(layout, 2, 'the app hears it (ctx.onLayout)');
    assert.strictEqual(ticks, 1);
    i18n.forceLanguage(null);
    assert.strictEqual(i18n.getLanguage(), 'en');
}

/* ---------------- the head unit's keyboard (speller.js, ctx.spell) ---------------- */
let hardFail = null, finished = false;
process.on('unhandledRejection', (e) => { hardFail = hardFail || e || new Error('unhandled rejection'); });
// a promise that never settles leaves nothing to run and node would end with 0: that is a failure here
process.on('exit', (code) => { if (!finished && code === 0) { console.error('FAIL the keyboard tests never finished (a promise that never settles)'); process.exitCode = 1; } });
process.on('uncaughtException', (e) => { console.error('uncaught: ' + (e && e.stack || e)); process.exit(1); });
const fs = require('fs');
const os = require('os');
const speller = require(path.join(KIT, 'speller'));
const later = (ms) => new Promise((res) => setTimeout(res, ms || 0));
/** settles: { ok: value } or { err } (Node 8 has no assert.rejects) */
const settle = (p) => p.then((v) => ({ ok: v }), (e) => ({ err: e }));

/**
 * A stand-in OnlineApp whose use-case factory opens a keyboard. o: { state ('READY'), after(fire, proxy) runs once
 * started (fire(note) is a notification), hang ('available' | 'start': never answers there), availableMs / startMs (that
 * step answers that late), noFactory, createFails }. k.order: 'start', 'up' (start answered), 'abort' as they happen.
 */
function fakeApp(o) {
    o = o || {};
    const k = { created: [], started: [], aborted: [], unsubscribed: [], fire: null, log: [], order: [] };
    const never = () => new Promise(() => {});
    const proxy = {
        init: () => Promise.resolve(),
        waitUntilAvailable: () => (o.hang === 'available' ? never() : o.availableMs ? later(o.availableMs) : Promise.resolve()),
        notify: {
            subscribe: (fn) => { k.fire = fn; return Promise.resolve(7); },
            unsubscribe: (id) => { k.unsubscribed.push(id); return Promise.resolve(); },
        },
        interactionState: { getValue: () => Promise.resolve(o.state || 'READY') },
        start: (a) => {
            k.started.push(a);
            k.order.push('start');
            if (o.hang === 'start') return never();
            if (o.after) setTimeout(() => o.after(k.fire, proxy), 1);
            if (o.startMs) return later(o.startMs).then(() => { k.order.push('up'); });
            k.order.push('up');
            return Promise.resolve();
        },
        abort: (a) => { k.aborted.push(a); k.order.push('abort'); return Promise.resolve(); },
    };
    k.app = o.noFactory ? {} : {
        getUseCaseFactory: () => Promise.resolve({
            create: (uuid) => { k.created.push(uuid); return o.createFails ? Promise.reject(new Error('no such use case')) : Promise.resolve({ proxy, token: 'tok-1' }); },
        }),
    };
    k.logger = {};
    ['info', 'warn', 'error', 'debug'].forEach((l) => { k.logger[l] = (m) => k.log.push(l + ' ' + m); });
    return k;
}
const params = (pairs) => new Map(pairs);

async function spellerTests() {
    const TYPED = 'rec.example.ru';
    // OK: the text so far (102), then OK (105)
    {
        const k = fakeApp({ after: (fire) => { fire({ interactionState: 'ACTIVE', interactionParameters: params([[102, 'rec.ex']]) }); fire({ interactionState: 'ACTIVE', interactionParameters: params([[102, TYPED]]) }); fire({ interactionState: 'ACTIVE', interactionParameters: params([[105, 1]]) }); } });
        const r = await settle(speller.spell(k.app, 'Адрес сервера', { log: k.logger }));
        assert.strictEqual(r.ok, TYPED, 'OK: the text typed so far');
        assert.deepStrictEqual(k.created, [speller.USE_CASE]);
        assert.strictEqual(speller.USE_CASE, '02076b22-d19b-4aef-9e8c-0d7305d8b88c', 'the iDrive 7 keyboard');
        assert.strictEqual(k.started.length, 1);
        assert.strictEqual(k.started[0].token, 'tok-1');
        assert.ok(k.started[0].startParameters instanceof Map && k.started[0].startParameters.get(4) === 'Адрес сервера', 'the title is parameter 4');
        await later(5);
        assert.deepStrictEqual(k.unsubscribed, [7], 'let go of its notifications');
        assert.deepStrictEqual(k.aborted, [], 'OK: nothing to end');
        assert.ok(!k.log.some((x) => x.indexOf(TYPED) >= 0 || x.indexOf('rec.ex') >= 0), 'the text is never logged: ' + k.log.join(' | '));
        assert.ok(k.log.some((x) => /OK \(14 characters\)/.test(x)), 'its length is: ' + k.log.join(' | '));
    }
    // the text and OK in one notification, as a plain object (another realm's Map-like) too
    {
        const k = fakeApp({ after: (fire) => fire({ interactionState: 'COMPLETED', interactionParameters: { 102: 'a.example.ru', 105: true } }) });
        assert.strictEqual((await settle(speller.spell(k.app, 't', {}))).ok, 'a.example.ru', 'OK with a plain-object parameter set');
        const other = { has: (id) => id === 102 || id === 105, get: (id) => (id === 102 ? 'b.example.ru' : 1) };
        const k2 = fakeApp({ after: (fire) => fire({ interactionState: 'ACTIVE', interactionParameters: other }) });
        assert.strictEqual((await settle(speller.spell(k2.app, 't', {}))).ok, 'b.example.ru', 'OK with a Map-like of another realm');
        const k3 = fakeApp({ after: (fire) => fire({ interactionParameters: params([[105, 1]]) }) });
        assert.strictEqual((await settle(speller.spell(k3.app, 't', {}))).ok, '', 'OK with nothing typed: an empty text');
    }
    // left without OK: ABORTED, COMPLETED without 105
    for (const st of ['ABORTED', 'COMPLETED']) {
        const k = fakeApp({ after: (fire) => { fire({ interactionState: 'ACTIVE', interactionParameters: params([[102, 'half']]) }); fire({ interactionState: st, interactionParameters: params([[102, 'half']]) }); } });
        const r = await settle(speller.spell(k.app, 't', {}));
        assert.strictEqual(r.ok, null, st + ' without OK: null');
        await later(5);
        assert.deepStrictEqual(k.unsubscribed, [7]);
    }
    // FAILED: a rejection
    {
        const k = fakeApp({ after: (fire) => fire({ interactionState: 'FAILED' }) });
        const r = await settle(speller.spell(k.app, 't', {}));
        assert.ok(r.err && /failed/.test(r.err.message), 'FAILED rejects');
    }
    // no answer in time: rejects, and the keyboard is asked to end
    {
        const k = fakeApp({ after: () => {} });
        const r = await settle(speller.spell(k.app, 't', { timeoutMs: 40 }));
        assert.ok(r.err && /no answer/.test(r.err.message), 'a timeout rejects: ' + (r.err && r.err.message));
        await later(5);
        assert.strictEqual(k.aborted.length, 1, 'and ends the keyboard');
        assert.strictEqual(k.aborted[0].token, 'tok-1');
        assert.ok(k.aborted[0].abortParameters instanceof Map);
        assert.deepStrictEqual(k.unsubscribed, [7]);
        // a notification after the end changes nothing
        k.fire({ interactionParameters: params([[105, 1]]) });
    }
    // it does not open: no factory, create refused, not READY, hangs before it is up (openMs)
    {
        const cases = [
            [{ noFactory: true }, /no use case factory/],
            [{ createFails: true }, /no such use case/],
            [{ state: 'BUSY' }, /BUSY, not READY/],
            [{ hang: 'available' }, /did not open in 30 ms/],
            [{ hang: 'start' }, /did not open in 30 ms/],
        ];
        for (const c of cases) {
            const k = fakeApp(c[0]);
            const r = await settle(speller.spell(k.app, 't', { openMs: 30, timeoutMs: 1000 }));
            assert.ok(r.err && c[1].test(r.err.message), JSON.stringify(c[0]) + ' rejects: ' + (r.err && r.err.message));
            assert.strictEqual(k.started.length, c[0].hang === 'start' ? 1 : 0);
        }
        assert.ok((await settle(speller.spell(null, 't'))).err, 'no app at all: rejects');
    }
    // S2-2: start() sent in time but answering after openMs: the abort at openMs went before the keyboard was up (an
    // HMI may drop it), so once start() answers it is asked to end again; nothing else is sent, the subscription let go once
    {
        const k = fakeApp({ startMs: 60 });
        const r = await settle(speller.spell(k.app, 't', { openMs: 30, timeoutMs: 1000 }));
        assert.ok(r.err && /did not open in 30 ms/.test(r.err.message), 'a late start: rejected at openMs: ' + (r.err && r.err.message));
        await later(5);
        assert.deepStrictEqual(k.order, ['start', 'abort'], 'a late start: the first abort goes at openMs, before start answered');
        await later(90);
        assert.deepStrictEqual(k.order, ['start', 'abort', 'up', 'abort'], 'a late start: asked to end again once start answered: ' + k.order.join(','));
        assert.ok(k.aborted.length === 2 && k.aborted.every((a) => a.token === 'tok-1' && a.abortParameters instanceof Map), 'a late start: both aborts carry the token');
        assert.deepStrictEqual(k.unsubscribed, [7], 'a late start: the subscription let go once');
        // start never answered: one abort only (nothing more to end)
        const k2 = fakeApp({ hang: 'start' });
        await settle(speller.spell(k2.app, 't', { openMs: 30, timeoutMs: 1000 }));
        await later(40);
        assert.strictEqual(k2.aborted.length, 1, 'start never answering: one abort');
        // ended before start was sent (available only after openMs: the rest of the opening goes on, start is skipped):
        // no second abort either
        const k3 = fakeApp({ availableMs: 60 });
        await settle(speller.spell(k3.app, 't', { openMs: 30, timeoutMs: 1000 }));
        await later(90);
        assert.ok(k3.started.length === 0 && k3.aborted.length === 1, 'ended before start: start never sent, one abort: ' + k3.order.join(','));
    }
    // notifications of any shape never throw
    {
        const k = fakeApp({
            after: (fire) => {
                [undefined, null, 5, 'x', {}, { interactionParameters: 5 }, { interactionParameters: null }, { interactionParameters: { has: 1, get: 2 } },
                    { interactionParameters: { has: () => { throw new Error('has broke'); }, get: () => 1 } }].forEach((n) => fire(n));
            },
        });
        const r = await settle(speller.spell(k.app, 't', { timeoutMs: 1000 }));
        assert.ok(r.err && /has broke/.test(r.err.message), 'a notification that throws ends it as an error, never past it: ' + (r.err && r.err.message));
    }
}

/** mgu.js spellOn (ctx.spell), taken from its source as hu-stub.js takes wireSettings: the SDK is not here. */
function spellOnFrom(fakeRequire) {
    const src = fs.readFileSync(path.join(KIT, 'mgu.js'), 'utf8').replace(/\r\n/g, '\n');
    const m = src.match(/\nfunction spellOn[\s\S]*?\n}\n/);
    assert.ok(m, 'mgu.js has spellOn');
    assert.ok(/\n\s+spell: spellOn\(app, ui, log, /.test(src), 'mgu.js ctx.spell is spellOn(...)');
    return new Function('require', m[0] + '\nreturn spellOn;')(fakeRequire);
}
async function ctxSpellTests() {
    const focus = [], errors = [];
    const ui = { isVisible: (n) => n === 'MAIN', _setFocus: (n, on) => focus.push(n + ' ' + on) };
    const log = { error: (m) => errors.push(m), warn() {}, info() {}, debug() {} };
    let answer = null;
    const fakeSp = { spell: (app, title, o) => { fakeSp.args = [app, title, o]; return new Promise((res, rej) => { answer = { res, rej }; }); } };
    const spellOn = spellOnFrom((m) => { assert.strictEqual(m, './speller'); return fakeSp; });
    const app = { id: 'app' };
    const spell = spellOn(app, ui, log, ['MAIN', 'SETTINGS']);
    // up: the shown screen gives way; OK: it comes back, the text through
    let p = spell('Адрес сервера');
    assert.deepStrictEqual(focus, ['MAIN false'], 'while the keyboard is up the drawn screen gives way (hidden ones untouched)');
    assert.strictEqual(fakeSp.args[0], app);
    assert.strictEqual(fakeSp.args[1], 'Адрес сервера');
    assert.strictEqual(fakeSp.args[2].log, log);
    answer.res('rec.example.ru');
    assert.strictEqual(await p, 'rec.example.ru');
    assert.deepStrictEqual(focus, ['MAIN false', 'MAIN true'], 'back after');
    // left: null (also from undefined); failed: rejects, the screen back
    p = spell('t'); answer.res(undefined);
    assert.strictEqual(await p, null);
    p = spell('t'); answer.rej(new Error('did not open'));
    const r = await settle(p);
    assert.ok(r.err && r.err.message === 'did not open');
    assert.deepStrictEqual(focus.slice(-2), ['MAIN false', 'MAIN true'], 'a failure gives the screen back too');
    // a second keyboard while one is up: only the latest gives the screen back
    focus.length = 0;
    const p1 = spell('a'), a1 = answer, p2 = spell('b'), a2 = answer;
    a1.res('x'); await p1;
    assert.ok(focus.indexOf('MAIN true') < 0, 'an older keyboard ending keeps the screen hidden');
    a2.res('y'); await p2;
    assert.strictEqual(focus[focus.length - 1], 'MAIN true');
    // speller.js that throws as it loads (R3): rejects, logged, the screens untouched; the default load is ./speller
    focus.length = 0;
    const broken = spellOnFrom(() => { throw new SyntaxError('Unexpected token'); })(app, ui, log, ['MAIN']);
    const rb = await settle(broken('t'));
    assert.ok(rb.err instanceof SyntaxError && errors.length === 1 && /speller did not load/.test(errors[0]), 'a speller.js that does not load rejects');
    assert.deepStrictEqual(focus, []);
    // the real speller.js through ctx.spell, on an app without the SDK's factory: rejects, the screen back
    const real = spellOnFrom((m) => require(path.join(KIT, m)))({}, ui, log, ['MAIN']);
    const rr = await settle(real('t'));
    assert.ok(rr.err && /no use case factory/.test(rr.err.message), rr.err && rr.err.message);
    assert.deepStrictEqual(focus, ['MAIN false', 'MAIN true']);
    // a spell that throws at once: rejects, the screen back
    focus.length = 0;
    const thrower = spellOnFrom(() => ({ spell: () => { throw new Error('boom'); } }))(app, ui, log, ['MAIN']);
    assert.ok((await settle(thrower('t'))).err.message === 'boom');
    assert.deepStrictEqual(focus, ['MAIN false', 'MAIN true']);
}

/** kit/tools/hu-stub.js ctx.spell: BENCH_SPELL's text, null when unset, "!fail" rejects. */
async function huStubTests() {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kit_hooks-'));
    try {
        const kit = path.join(tmp, 'stage', 'source', 'javascript', 'kit');
        fs.mkdirSync(path.join(tmp, 'stage'));
        fs.mkdirSync(path.join(tmp, 'stage', 'source'));
        fs.mkdirSync(path.join(tmp, 'stage', 'source', 'javascript'));
        fs.mkdirSync(kit);
        fs.readdirSync(KIT).forEach((f) => fs.symlinkSync(path.join(KIT, f), path.join(kit, f)));
        fs.writeFileSync(path.join(kit, 'app-spec.json'), JSON.stringify({ id: 'test', title: 'Test', version: '0.0.1', screens: [{ name: 'MAIN', kind: 'canvas' }], settings: [] }));
        fs.mkdirSync(path.join(tmp, 'data'));
        const { headUnit } = require(path.join(__dirname, 'hu-stub'));
        const quiet = { info() {}, warn() {}, error() {}, debug() {} };
        // the software path: no renderer to look for (its 5 s poll would keep this test alive)
        const r0 = process.env.MGU_RENDERER;
        process.env.MGU_RENDERER = 'software';
        const hu = headUnit(path.join(tmp, 'stage'), { dataDir: path.join(tmp, 'data'), image: () => {}, log: quiet });
        if (r0 === undefined) delete process.env.MGU_RENDERER; else process.env.MGU_RENDERER = r0;
        const env0 = process.env.BENCH_SPELL;
        delete process.env.BENCH_SPELL;
        assert.strictEqual(await hu.ctx.spell('t'), null, 'hu-stub: unset, left without OK');
        process.env.BENCH_SPELL = 'rec.example.ru';
        assert.strictEqual(await hu.ctx.spell('t'), 'rec.example.ru', 'hu-stub: BENCH_SPELL');
        process.env.BENCH_SPELL = '!fail';
        assert.ok((await settle(hu.ctx.spell('t'))).err, 'hu-stub: !fail rejects');
        if (env0 === undefined) delete process.env.BENCH_SPELL; else process.env.BENCH_SPELL = env0;
    } finally {
        (function rm(p) { let st; try { st = fs.lstatSync(p); } catch (e) { return; } if (st.isDirectory()) { fs.readdirSync(p).forEach((f) => rm(path.join(p, f))); fs.rmdirSync(p); } else fs.unlinkSync(p); })(tmp);
    }
}

spellerTests().then(ctxSpellTests).then(huStubTests).then(() => later(20)).then(() => {
    if (hardFail) throw hardFail;
    finished = true;
    console.log('kit hooks: Settings tab, openSettings, onBack, refreshLanguage, the keyboard (speller.js, ctx.spell, hu-stub) passed');
}).catch((e) => { console.error('FAIL ' + (e && e.stack || e)); process.exit(1); });
