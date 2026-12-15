'use strict';
/**
 * speller.js - the head unit's own full-screen keyboard (BMW's "speller"), for a line of text an app needs typed once
 * (Cat Clusters' recorder: its server's address). An app reaches it through ctx.spell(title) (kit/runtime/mgu.js),
 * which loads this file at first use and hides the drawn screen while the keyboard is up.
 *
 *   const { spell } = require('./speller');
 *   spell(app, 'Server address', { log, timeoutMs: 300000 })   // app: the SDK's OnlineApp
 *       .then((text) => ...)        // the text confirmed with OK; null: left without OK
 *       .catch((err) => ...)        // it did not open, it failed, or no answer in timeoutMs
 *
 * The protocol (an HMI use case; how other iDrive 7 apps open it, facts only):
 *   app.getUseCaseFactory() -> factory.create(USE_CASE) -> an instance { proxy, token };
 *   proxy.init(), proxy.waitUntilAvailable(), proxy.notify.subscribe(fn) -> a subscription id;
 *   proxy.interactionState.getValue() must be 'READY'; then proxy.start({ token, startParameters: Map { 4: title } })
 *   (the title shows at most 22 characters);
 *   each notification: { interactionState, interactionParameters } with parameters Map-like: 102 the text so far,
 *   105 there once OK is pressed; the state ends in COMPLETED, ABORTED or FAILED;
 *   proxy.abort({ token, abortParameters: new Map() }) ends it; proxy.notify.unsubscribe(id).
 * The manifest needs the usecasemanagement proxies UseCaseInstance, UseCaseProvider and UseCaseRegistry (build.py's
 * base manifest has them). Unverified on the F40 (the Store opens the same use case on iDrive 7 for Wi-Fi passwords).
 *
 * Never throws, and nothing it calls can throw past it: every step is guarded, and every way out ends in one settle.
 * Opening (factory to start) must answer within openMs (10 s): the drawn screen stays hidden meanwhile. A start() that
 * answers only after that is aborted again once it has (the first abort went before the keyboard was up). The typed text
 * is never logged (an address is the owner's own), only its length.
 * Written for this kit from the protocol alone (MIT, as the kit). Plain Node 8 (the car's 8.16.2).
 */
const USE_CASE = '02076b22-d19b-4aef-9e8c-0d7305d8b88c';
const PARAM_TITLE = 4, PARAM_TEXT = 102, PARAM_OK = 105;
const OPEN_MS = 10000;
const TYPE_MS = 300000;

/** A parameter of a notification: a Map, a Map-like object of another realm, or a plain object; undefined if none. */
function param(params, id) {
    if (!params || typeof params !== 'object') return undefined;
    if (typeof params.get === 'function' && typeof params.has === 'function') return params.has(id) ? params.get(id) : undefined;
    if (Object.prototype.hasOwnProperty.call(params, id)) return params[id];
    return undefined;
}
const errOf = (e, what) => (e instanceof Error ? e : new Error(what + ': ' + String(e)));

/**
 * The keyboard titled `title`; o: { log, timeoutMs (300000: the whole thing), openMs (10000: until it is up) }.
 * A promise of the text (OK), or null (left without OK); rejected when it could not open, FAILED, or no answer.
 */
function spell(app, title, o) {
    o = o || {};
    const log = o.log || null;
    const typeMs = o.timeoutMs > 0 ? o.timeoutMs : TYPE_MS;
    const openMs = o.openMs > 0 ? Math.min(o.openMs, typeMs) : Math.min(OPEN_MS, typeMs);
    const say = (lvl, m) => { try { if (log && typeof log[lvl] === 'function') log[lvl]('speller: ' + m); } catch (e) { /* the log itself */ } };
    return new Promise((resolve, reject) => {
        let proxy = null, token, sub = null, typed = '', done = false, up = false, starting = false, timer = null;
        const clear = () => { if (timer !== null) { clearTimeout(timer); timer = null; } };
        const arm = (ms, why) => { clear(); timer = setTimeout(() => finish(new Error(why), null, true), ms); };
        // let go of the instance: no more notifications, and (when it may still be up) ask it to close; nothing waits
        const release = (abort) => {
            if (!proxy) return;
            const p = proxy;
            if (abort && typeof p.abort === 'function') {
                Promise.resolve().then(() => p.abort({ token, abortParameters: new Map() })).catch((e) => say('warn', 'abort: ' + (e && e.message || e)));
            }
            if (sub !== null && p.notify && typeof p.notify.unsubscribe === 'function') {
                const id = sub;
                sub = null;
                Promise.resolve().then(() => p.notify.unsubscribe(id)).catch(() => { /* gone with the keyboard */ });
            }
        };
        function finish(err, text, abort) {
            if (done) return;
            done = true;
            clear();
            try { release(abort); } catch (e) { /* guarded above */ }
            if (err) { say('warn', err.message); reject(err); } else { say('info', text === null ? 'left without OK' : 'OK (' + text.length + ' characters)'); resolve(text); }
        }
        const note = (n) => {
            try {
                if (done || !n || typeof n !== 'object') return;
                const params = n.interactionParameters;
                const t = param(params, PARAM_TEXT);
                if (t !== undefined && t !== null) typed = String(t);
                if (param(params, PARAM_OK) !== undefined) { finish(null, typed, false); return; }
                const state = n.interactionState;
                if (state === 'FAILED') finish(new Error('the keyboard failed'), null, false);
                else if (state === 'ABORTED' || state === 'COMPLETED') finish(null, null, false);
            } catch (e) { finish(errOf(e, 'notification'), null, true); }
        };
        arm(openMs, 'the keyboard did not open in ' + openMs + ' ms');
        Promise.resolve()
            .then(() => {
                if (!app || typeof app.getUseCaseFactory !== 'function') throw new Error('no use case factory (an SDK without it)');
                return app.getUseCaseFactory();
            })
            .then((factory) => {
                if (!factory || typeof factory.create !== 'function') throw new Error('no use case factory');
                return factory.create(USE_CASE);
            })
            .then((inst) => {
                if (!inst || !inst.proxy) throw new Error('no keyboard instance');
                proxy = inst.proxy;
                token = inst.token;
                if (done) { release(true); return undefined; }
                return Promise.resolve(proxy.init()).then(() => proxy.waitUntilAvailable());
            })
            .then(() => {
                if (done) return undefined;
                return Promise.resolve(proxy.notify.subscribe(note)).then((id) => {
                    sub = id === undefined || id === null ? null : id;
                    if (done) release(false);       // ended while subscribing: let go of the subscription too
                });
            })
            .then(() => (done ? undefined : proxy.interactionState.getValue()))
            .then((state) => {
                if (done) return undefined;
                if (state !== 'READY') throw new Error('the keyboard is ' + state + ', not READY');
                starting = true;
                return proxy.start({ token, startParameters: new Map([[PARAM_TITLE, String(title == null ? '' : title)]]) });
            })
            .then(() => {
                // start() answered after openMs: the abort went out before the keyboard was up (an HMI may drop it), and
                // the screens have their focus back; so it is asked to end once more, now that it is up
                if (done) { if (starting) release(true); return; }
                up = true;
                say('info', 'up');
                arm(typeMs, 'no answer from the keyboard in ' + typeMs + ' ms');
            })
            .catch((e) => finish(errOf(e, 'open'), null, up || !!proxy));
    });
}

module.exports = { spell, USE_CASE, PARAM_TITLE, PARAM_TEXT, PARAM_OK };
