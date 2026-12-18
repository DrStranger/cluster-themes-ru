'use strict';
/**
 * page_status.js - the main screen's one line of state (ui_spec 3.2), the one-off tasks in it, and what the page keeps
 * of them in <data>/panel/checks.json.
 *
 *   const st = new PageStatus(page);  st.start();     // reads checks.json, runs the one-time "on" migration
 *   st.phrase({ tasks })  -> { tone, text, tail, run, task, key }   tone: fault | news | task | demo | wait | map | ok | off
 *   st.tasks()            -> [{ id: 'T1'..'T4', text, run }]   only while each is still to do
 *   st.pending()          -> how many of them wait in More > Checks (T1, T2: the More button's amber dot)
 *   st.get(k), st.mark(k, v)                                   checks.json's fields
 *   st.mirror()           -> { s, err, busy, finished }        the CarPlay mirror helper (mirror_probe.js), for block A
 *
 * The phrase is worked out from the engines' own fields (activeName, vehHeld, claimBy, screen, problem, their
 * cluster-render client and its hello), waze.js info(), the mirror helper's status, the HUD probe, hud_size.json and
 * checks.json; nothing in hud.js changes for it. The first that applies shows: 1 a fault (amber), 1b «Обновлено до …
 * · Что нового» after an update (blue, page.js newsPhrase(), page_news.js, 0.34: only where the page can be pressed,
 * never over a demo playing: the drive's, BMW's warnings' or the cameras' show), 2 a task (amber, a
 * press opens the view for it; "· 2 more" when there are more), 3 a demo, the drive or BMW's warnings (a press stops
 * both), 4 waiting (blue), 5 the
 * map in the theme (amber), 5b (0.34) the HUD map lost during a route while the HUD stepped aside for it (amber),
 * 6 all well (green), or BMW's own on both (grey).
 *
 * checks.json: { onMigrated, mirrorDone, mirrorAskedAt, mirrorNoRemind, probeDone, probeNoRemind, positionSeen,
 * f40Asked, f40EngineAsked, track6Migrated, calPrev }. /run is emptied at every start of the head unit, so what was done is kept here.
 * The one-time migration (ui_spec 3.8): an engine whose theme was "Off" with byMode off gets on = false and its
 * theme back to the default (track / daily), so the on / off switch says what the driver chose.
 * Plain Node 8 (the car's 8.16.2).
 */
const fs = require('fs');
const path = require('path');
const PT = require('./page_text');
const sensors = require('./sensors');

const L = PT.L;
const DEBOUNCE_MS = 5000;        // the HUD waiting for the car: said once it has waited this long
// app.json's defaults (an X3 M40i: 65 L, the B58's 500 Nm / 285 kW and 7,000 rpm) and what the F40 question sets
const F40_X3 = { tankLitres: 65, engineNm: 500, engineKw: 285, redline: 7000 };
const F40_M135I = { tankLitres: 50, engineNm: 450, engineKw: 225, redline: 6500 };
// Track's six cells (0.27.0): what fills a new cell that would show a sensor twice, the old three first
const TRACK6_FILL = ['oil', 'coolant', 'boost', 'intake', 'gearboxOil', 'rearAxleTemp', 'oilPressure', 'chargeAirTemp', 'torque', 'power'];

class PageStatus {
    constructor(page) {
        this.p = page;
        const dir = page.ctx && page.ctx.dataDir;
        this.file = dir ? path.join(dir, 'panel', 'checks.json') : null;
        this.data = {};
        this.mirrorFirst = null;
        this.sockAt = 0; this.sockThere = true;
        this.sizeAt = 0; this.sizeReset = null;
        this.waitSince = {};
    }

    start() {
        this.load();
        this.migrate();
        this.migrateTrack6();
    }

    load() {
        if (!this.file) return;
        try {
            const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
            if (d && typeof d === 'object') this.data = d;
        } catch (e) { this.data = {}; }
    }
    save() {
        if (!this.file) return;
        try { fs.writeFileSync(this.file, JSON.stringify(this.data, null, 1)); } catch (e) {
            if (!this.saveWarned) { this.saveWarned = true; this.p.ctx.log.warn('page: cannot save ' + this.file + ' (' + e.message + ')'); }
        }
    }
    get(k) { return this.data[k]; }
    mark(k, v) {
        this.data[k] = v === undefined ? new Date().toISOString() : v;
        if (v === null) delete this.data[k];
        this.save();
        this.p.kick();
    }

    /** ui_spec 3.8: once, "Off" with byMode off becomes on = false and the default theme. */
    migrate() {
        if (this.data.onMigrated) return;
        const p = this.p;
        p.order.forEach((id) => {
            const e = p.E[id];
            if (!e.settings || !e.settings.item || !e.settings.item('on')) return;
            const by = e.settings.get('byMode'), lay = e.settings.get('hudLayout');
            if (by === false && lay === 'off') {
                const def = (e.settings.item('hudLayout') || {}).default || (id === 'cluster' ? 'track' : 'daily');
                p.ctx.log.info('page: ' + id + ' was off: now the on switch is off and the theme ' + def);
                e.settings.set('on', false);
                e.settings.set('hudLayout', def);
            }
        });
        this.data.onMigrated = new Date().toISOString();
        this.save();
    }

    /**
     * 0.27.0, once: Track's right column went from three cells to six. Cells 1-3 are the old three rows (the left
     * column now), so a pick stays where it was; 4-6 are new. A new cell whose default a picked cell already shows
     * (cell 3 picked to intake, cell 4's default) gets the first of TRACK6_FILL that no cell shows: what a pick had
     * replaced comes back first (boost), then the rest. A data folder's own track.json without six cells is left alone.
     */
    migrateTrack6() {
        if (this.data.track6Migrated) return;
        const c = this.p.E.cluster, h = c && c.hud;
        if (!h || !h.slotsOf || !h.setSlot || !h.slotSensor) return;          // the cluster did not start: next time
        const slots = h.slotsOf('track'), picks = (h.slotPicks && h.slotPicks.track) || {};
        if (slots.length === 6 && ['1', '2', '3'].some((id) => picks[id])) {
            const shown = slots.map((s) => (h.slotSensor('track', s.id, slots, true) || {}).id);
            slots.forEach((s, i) => {
                if (['4', '5', '6'].indexOf(s.id) < 0 || picks[s.id]) return;
                if (shown.filter((x, j) => j !== i && x === shown[i]).length === 0) return;
                const fill = TRACK6_FILL.find((id) => shown.indexOf(id) < 0 && sensors.get(id));
                if (!fill) return;
                this.p.ctx.log.info('page: Track has six cells now; cell ' + s.id + ' showed ' + shown[i] + ' twice, now ' + fill);
                h.setSlot('track', s.id, fill);
                shown[i] = fill;
            });
        }
        this.data.track6Migrated = new Date().toISOString();
        this.save();
    }

    /* ---------------- the CarPlay mirror helper (block A, T1) ---------------- */
    mirror() {
        let mp = null;
        try { mp = require('./mirror_probe'); } catch (e) { return { s: null, err: 'missing', busy: false, finished: false }; }
        const r = mp.read(), s = r.s;
        const g = s && s.grab;
        const finished = !!(g && g.state === 'done' && Array.isArray(g.stream) && g.stream.length);
        // a test finished before the page first looked counts too (/run empties at every start, so it is recent)
        if (this.mirrorFirst === null && (s || r.err)) {
            this.mirrorFirst = finished;
            if (finished && !this.data.mirrorDone) this.mark('mirrorDone');
        }
        // asked from the page: done once the helper has been busy with it and has finished (not an older result)
        if (this.data.mirrorAskedAt && s && s.busy) this.sawBusy = true;
        if (finished && !s.busy && this.sawBusy && !this.data.mirrorDone) this.mark('mirrorDone');
        return { s, err: r.err, busy: !!(s && s.busy), finished };
    }

    /* ---------------- the tasks ---------------- */
    _hudReset(h) {
        if (h.sizeMemo) return h.sizeMemo.reset || null;
        const now = Date.now();
        if (now - this.sizeAt > 5000) {
            this.sizeAt = now;
            this.sizeReset = null;
            const dir = h.ctx && h.ctx.dataDir;
            if (dir) { try { const m = JSON.parse(fs.readFileSync(path.join(dir, 'hud_size.json'), 'utf8')); this.sizeReset = m && typeof m.reset === 'string' ? m.reset : null; } catch (e) { /* none */ } }
        }
        return this.sizeReset;
    }
    /**
     * The F40 question (T4): an F-series HUD (480x240) while something is still at the X3 M40i's defaults (the 65 L
     * tank, no badge, the B58's 500 Nm / 285 kW, the 7,000 rpm cut-off). Asked once (f40Asked). Before 0.27.0 the
     * question set only the tank and the badge: asked once more (f40EngineAsked) while the engine is still the B58's.
     */
    f40() {
        const p = this.p, c = p.E.cluster, h = p.E.hud;
        if (!c || !c.hud || !h || !h.hud || this.data.f40EngineAsked) return false;
        const sz = h.hud.size;
        if (!(Array.isArray(sz) && sz[0] === 480 && sz[1] === 240)) return false;
        const engineX3 = p.sget('engineNm') === F40_X3.engineNm && p.sget('engineKw') === F40_X3.engineKw;
        if (this.data.f40Asked) return engineX3;
        return engineX3 || p.sget('tankLitres') === F40_X3.tankLitres || p.get(c, 'badge') === 'none' || p.sget('redline') === F40_X3.redline;
    }
    tasks() {
        const p = this.p, c = p.E.cluster, h = p.E.hud, out = [];
        if (c && c.hud && !this.data.mirrorDone && !this.data.mirrorNoRemind) {
            const m = this.mirror();
            if (m.s && !m.finished) out.push({ id: 'T1', text: L('One check needed: the CarPlay map, 3 minutes parked'), run: () => p.open({ v: 'checks' }) });
        }
        if (h && h.hud && h.hud.client && h.hud.client.hudProbes === true && !this.data.probeDone && !this.data.probeNoRemind && !(p.probe && p.probe.dead)) {
            out.push({ id: 'T2', text: L('A HUD experiment is waiting: parked only, lever in P'), run: () => p.open({ v: 'checks' }) });
        }
        if (h && h.hud) {
            const reset = this._hudReset(h.hud), seen = this.data.positionSeen;
            if (reset && !(typeof seen === 'string' && seen >= reset)) {
                out.push({ id: 'T3', text: L('Check where the HUD is on the windscreen: it was put back in the centre'), run: () => p.open({ v: 'position' }) });
            }
        }
        if (this.f40()) out.push({ id: 'T4', text: L('Is this a BMW M135i (F40)? Set the tank, badge, engine and cut-off'), run: () => this.askF40() });
        return out;
    }
    pending() { return this.tasks().filter((t) => t.id === 'T1' || t.id === 'T2').length; }

    /**
     * The F40 M135i's numbers (ADAC: 225 kW at 5,000 rpm, 450 Nm from 1,750 rpm, a 50 L tank; the B48 engine). The
     * cut-off goes to 6,500 only from the B58's default 7,000 (a cut-off the driver picked stays): BMW gives no B48
     * figure, so the question asks to check it against the stock rev counter; earlier lights are the safe side.
     */
    askF40() {
        const p = this.p;
        const cut = p.sitem('redline') && p.sget('redline') === F40_X3.redline;
        const nm = F40_M135I.engineNm, kw = F40_M135I.engineKw;
        p.ask({
            title: L('Is this a BMW M135i (F40)?'),
            lines: [cut
                ? L('I will set a 50 L tank, the M135i badge, {0} Nm and {1} kW for the engine and a {2} rpm cut-off. Check the cut-off against the stock rev counter.', nm, kw, PT.int(F40_M135I.redline))
                : L('I will set a 50 L tank, the M135i badge and {0} Nm and {1} kW for the engine. The cut-off stays at {2} rpm: check it against the stock rev counter.', nm, kw, PT.int(p.sget('redline')))],
            yes: L('Yes, set it'), no: L('No'),
            run: () => {
                p.sset('tankLitres', F40_M135I.tankLitres);
                const c = p.E.cluster;
                if (c && p.get(c, 'badge') === 'none') p.set(c, 'badge', 'M135i');
                if (p.sitem('engineNm')) p.sset('engineNm', nm);
                if (p.sitem('engineKw')) p.sset('engineKw', kw);
                if (cut) p.sset('redline', F40_M135I.redline);
                this.answered();
            },
            onNo: () => this.answered(),
        });
    }
    answered() {
        if (!this.data.f40Asked) this.data.f40Asked = new Date().toISOString();
        this.mark('f40EngineAsked');
    }

    /* ---------------- the phrase ---------------- */
    _socketThere(h) {
        const now = Date.now();
        if (now - this.sockAt > 2000) {
            this.sockAt = now;
            try { this.sockThere = !h.socketPath || fs.existsSync(h.socketPath); } catch (e) { this.sockThere = true; }
        }
        return this.sockThere;
    }
    _waited(key, on) {
        if (!on) { delete this.waitSince[key]; return false; }
        if (!this.waitSince[key]) this.waitSince[key] = Date.now();
        return Date.now() - this.waitSince[key] >= DEBOUNCE_MS;
    }

    phrase(opts) {
        const o = opts || {}, p = this.p, live = p.live;
        const isHud = (e) => e.id === 'hud';
        // 1. faults
        const offline = live.filter((e) => e.hud.client && !e.hud.client.ready);
        if (offline.length && !offline.some((e) => e.hud.client.quarantined) && !this._socketThere(offline[0].hud)) {
            return { tone: 'fault', text: L('Cluster renderer not found: install it from the Store and restart iDrive') };
        }
        const failed = p.order.map((id) => p.E[id]).filter((e) => !e.hud);
        if (failed.length) return { tone: 'fault', text: isHud(failed[0]) ? L('HUD did not start: details in More › Checks') : L('Cluster did not start: details in More › Checks') };
        const bad = live.find((e) => e.hud.problem || (e.hud.client && !e.hud.client.ready && e.hud.client.quarantined));
        if (bad) return { tone: 'fault', text: isHud(bad) ? L('Error on the HUD: details in More › Checks') : L('Error on the cluster: details in More › Checks') };
        // 1b. «Что нового» after an update (page_news.js): only where the page can be pressed, never over a demo playing
        //     (the drive's, BMW's warnings', the cameras' «Показать на приборке»: the same set as the header's DEMO chip)
        const demoNow = live.some((e) => (e.hud.demoPlaying && e.hud.demoPlaying()) || (e.hud.alertsDemoPlaying && e.hud.alertsDemoPlaying()) || (e.hud.camsDemoPlaying && e.hud.camsDemoPlaying()));
        if (o.tasks !== false && !demoNow && typeof p.newsPhrase === 'function') {
            const n = p.newsPhrase();
            if (n) return n;
        }
        // 2. tasks (only where the page can be pressed)
        if (o.tasks !== false) {
            const t = this.tasks();
            if (t.length) return { tone: 'task', text: t[0].text, tail: t.length > 1 ? L('· {0} more', t.length - 1) : '', run: t[0].run, task: t[0].id };
        }
        // 3. a demo: the drive, or BMW's warnings on the cluster (alerts_demo.js); a press stops both
        const demo = live.filter((e) => e.hud.demoPlaying && e.hud.demoPlaying());
        const warns = live.filter((e) => e.hud.alertsDemoPlaying && e.hud.alertsDemoPlaying());
        if (demo.length || warns.length) {
            const stopAll = () => { live.forEach((e) => { if (e.hud.demoPlaying && e.hud.demoPlaying()) e.hud.stopDemo(); if (e.hud.alertsDemoPlaying && e.hud.alertsDemoPlaying()) e.hud.stopAlertsDemo(); }); p.kick(); };
            if (warns.length) {
                const left = Math.max.apply(null, warns.map((e) => e.hud.alertsDemoLeft()));
                return { tone: 'demo', text: L('BMW warnings demo · {0} s left: press to stop', Math.ceil(left / 1000)), run: stopAll };
            }
            const left = Math.max.apply(null, demo.map((e) => e.hud.demoLeft ? e.hud.demoLeft() : 0));
            return { tone: 'demo', text: L('Demo running · {0} s left: press to stop', Math.ceil(left / 1000)), run: stopAll };
        }
        // 4. waiting
        if (offline.length) return { tone: 'wait', text: L('Connecting to the cluster…') };
        if (live.some((e) => e.hud.activeName === 'off' && e.hud.vehHeld && !e.hud.wocHeld)) return { tone: 'wait', text: L('The car is off: the themes come back by themselves') };
        const held = live.find((e) => e.hud.activeName === 'off' && e.hud.claimBy);
        if (held) {
            const by = String(held.hud.claimBy), name = by.charAt(0).toUpperCase() + by.slice(1);
            return { tone: 'wait', text: isHud(held) ? L('The HUD is taken by {0}: it comes back by itself', name) : L('The cluster is taken by {0}: it comes back by itself', name) };
        }
        const waiting = live.find((e) => this._waited(e.id, !!(e.hud.activeName && e.hud.activeName !== 'off' && e.hud.targetState &&
            (e.hud.targetState.state === 'waiting' || e.hud.targetState.state === 'parked'))));
        if (waiting) return { tone: 'wait', text: isHud(waiting) ? L('The HUD is waiting for the car') : L('The cluster is waiting for the car') };
        // 5. the map in the theme
        const c = p.E.cluster;
        if (c && c.hud && p.get(c, 'mapInTheme') === true && p.get(c, 'on') !== false) {
            const m = p.mapInfo();
            if (!m.ok) return { tone: 'map', text: L('Everything works except the map: {0}', m.text) };
        }
        // 5b. 0.34 smart HUD: a HUD engine stepped aside for a route whose map went (stream_lost, slot_*, ...): BMW's own HUD
        //     is on the glass, not the map
        const lostOf = (e) => { const wm = e.hud.wocHeld === true && typeof e.hud.wocMapNow === 'function' ? e.hud.wocMapNow() : null; return wm && wm.now === 'lost' ? wm : null; };
        const lostHud = live.find((e) => e.hud.activeName === 'off' && lostOf(e));
        if (lostHud) { const wm = lostOf(lostHud); return { tone: 'map', text: L('Everything works except the map: {0}', PT.hudWhy(wm.why, wm.others)) }; }
        // 6. all well (0.34: a HUD engine stepped aside for Maps on cluster's map, up or coming, counts as shown: «HUD: карта»)
        const toMap = (e) => e.hud.activeName === 'off' && e.hud.wocHeld === true;
        const shown = live.filter((e) => (e.hud.activeName && e.hud.activeName !== 'off') || toMap(e));
        if (!shown.length) return { tone: 'off', text: L('Showing BMW\'s own cluster and HUD') };
        const name = (e) => (toMap(e) ? L('the map') : p.themeName(e, e.hud.activeName));
        const sc = shown.find((e) => e.id === 'cluster'), sh = shown.find((e) => e.id === 'hud');
        const tail = sc && sh ? L('· cluster: {0} · HUD: {1}', name(sc), name(sh)) : sc ? L('· cluster: {0}', name(sc)) : L('· HUD: {0}', name(sh));
        return { tone: 'ok', text: L('Everything works'), tail };
    }
}

module.exports = PageStatus;
