'use strict';
/**
 * test_kit_hooks.js - the kit's hooks for an app that draws its whole page itself (kit/runtime/display.js, mgu.js):
 *
 *   - hideButton('BTN_SETTINGS') takes the Settings tab out of the header where the kit runs the screen (the HMI's
 *     bar keeps the button on the other paths); an app that does not call it keeps the tab, as before;
 *   - ctx.openSettings() presses BTN_SETTINGS as the tab does, and does nothing while the settings are open;
 *   - ctx.onBack(fn): the controller pushed left with nothing left of it asks fn first: true keeps the app's screen
 *     (the page draws again, the controller starts over), false or no fn closes it as before;
 *   - refreshLanguage() tells the app (ctx.onLayout) and draws the kit's parts again.
 *
 *   node kit/tools/test_kit_hooks.js            (the kit's source, no build)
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
console.log('kit hooks: Settings tab, openSettings, onBack, refreshLanguage passed');
