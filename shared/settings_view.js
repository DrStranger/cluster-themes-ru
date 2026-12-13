'use strict';
/**
 * settings_view.js - one engine's view of the app's single settings store (Cat Clusters runs two HudApp engines,
 * the cluster and the HUD, in one process).
 *
 * The kit makes ONE Settings object per process (kit/runtime/mgu.js: data/settings.json, the HMI's settings list and
 * the kit's own sheet are tied to it), so both engines share it. Keys that mean the same thing for both (units,
 * clock, redline...) are stored as they are; each engine's own keys carry its prefix ('c_hudLayout' for the cluster,
 * 'h_hudLayout' for the HUD). The view hands an engine its keys without the prefix, so hud.js, car.js and page.js
 * read 'hudLayout' as before and never see the other engine's keys:
 *
 *   const view = new SettingsView(store, { prefix: 'c_', own: ['hudLayout', 'nightDim'], shared: ['units', 'demo'] });
 *   view.get('hudLayout')      -> store.get('c_hudLayout')       view.get('units') -> store.get('units')
 *   view.get('hudX')           -> undefined (not this engine's)   view.set('hudX', 5) -> nothing written
 *   view.item('hudLayout')     -> the schema entry of c_hudLayout, key 'hudLayout', label without "Cluster: "
 *   view.onChange((k, v) => ...)  only this engine's keys and the shared ones, k without the prefix
 *
 * Strictly a white list: a key in neither list reads as undefined and has no item(), so hud.js's checks through
 * settings.item() (bmwAlerts, nightDim, hudX, hudScale, cameraNotch, inHybrid, smartTemps...) switch the other
 * engine's features off by themselves. A change to a c_ key rebuilds only the cluster, an h_ key only the HUD, a
 * shared key both.
 * view.store is the store underneath (the kit's All settings list works on it), view.prefix the prefix.
 * Plain Node 8 (the car's 8.16.2).
 */

// the settings list shows which engine a key belongs to; an engine's own screens don't need the tag
const LABEL_TAG = /^(?:Cluster|HUD):\s*/;

class SettingsView {
    constructor(store, opts) {
        const o = opts || {};
        this.store = store;
        this.prefix = o.prefix || '';
        this.own = new Set(o.own || []);
        this.shared = new Set(o.shared || []);
        // item(key) is asked many times a second (every text's tokens): copies made once, a lookup after that
        this.items = new Map();
        this.schema = [];            // this engine's entries in the store's (app.json) order, as items
        const all = Array.isArray(store.schema) ? store.schema
            : Array.from(this.own).map((k) => store.item(this.prefix + k)).concat(Array.from(this.shared).map((k) => store.item(k)));
        all.forEach((s) => {
            const k = s ? this._fromStore(s.key) : null;
            if (k === null || this.items.has(k)) return;
            const it = Object.assign({}, s, { key: k });
            if (typeof it.label === 'string') it.label = it.label.replace(LABEL_TAG, '');
            this.items.set(k, it);
            this.schema.push(it);
        });
    }

    /** The store's key for this engine's key k, or null when k is not this engine's. */
    _toStore(k) {
        if (this.own.has(k)) return this.prefix + k;
        if (this.shared.has(k)) return k;
        return null;
    }
    /** This engine's key for the store's key sk, or null when sk belongs to the other engine (or to no one). */
    _fromStore(sk) {
        if (typeof sk !== 'string') return null;
        if (this.shared.has(sk)) return sk;
        if (sk.indexOf(this.prefix) !== 0) return null;
        const k = sk.slice(this.prefix.length);
        return this.own.has(k) ? k : null;
    }

    get(k) {
        const sk = this._toStore(k);
        return sk === null ? undefined : this.store.get(sk);
    }
    set(k, v) {
        const sk = this._toStore(k);
        if (sk !== null) this.store.set(sk, v);
    }
    item(k) { return this.items.get(k); }
    /** Human text for the current value (the store's own wording); '' for a key that isn't this engine's. */
    display(k) {
        const sk = this._toStore(k);
        return sk === null ? '' : this.store.display(sk);
    }
    /** Next value of a choice / number, or a bool flipped; nothing for a key that isn't this engine's. */
    cycle(k) {
        const sk = this._toStore(k);
        if (sk !== null) this.store.cycle(sk);
    }
    /** fn(key, value) for a change to this engine's keys or a shared one, key without the prefix. */
    onChange(fn) {
        this.store.onChange((sk, v) => {
            const k = this._fromStore(sk);
            if (k !== null) fn(k, v);
        });
    }
}

module.exports = SettingsView;
