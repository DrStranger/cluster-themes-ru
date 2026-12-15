'use strict';
/**
 * hud_probe.js - the page's side of cluster-render's HUD slot probe (PROTOCOL.md "Probing the HUD's slots",
 * DrStranger/idrive7-cluster): does another of the car's HUD slots, or another scene id, put our HUD above BMW's own
 * speed readout? The driver looks at the HUD at each step and photographs it; nothing is decided here.
 *
 *   const probe = new HudProbe(hudApp, log);       // hudApp: the HUD engine (shared/hud.js), its connection 0
 *   probe.state()    -> { avail, step, total, slot, scene, ref, leftMs, status, why, phase, running,
 *                         action, gotoStep, canSkip, left, need }
 *   probe.next(), probe.prev(), probe.skip(), probe.stop()   // the page's buttons; stop() is always allowed
 *   probe.blocked()  -> 'nofw' (the hello has no hud_probe field: an older cluster-render) | 'wait' (not connected yet:
 *                       the F Series HUD's client connects again after the auto move) | 'off' (the hello's hud_probe 0,
 *                       probes refused for good, or the display went away: none more until cluster-render restarts) |
 *                       'notP' | 'moving' | null
 *   probe.onChange(fn), probe.onDone(fn)          // redraw; all steps done (the page's checks.json)
 *   probe.prepare()  // the page's Checks view opened: ask cluster-render's status (the HUD's own slot, the slot table)
 *
 * The steps: 1 is the reference, the test pattern in the HUD's own slot with no probe; then the candidates of
 * wf5/probe_design.md section 4, least risky first: slots 0x371, 0x351, 0x352, 0x372, 0x350 (within the HUD's
 * probe range), other slots the live slot table lists in that range, then the HUD's own slot with scene ids
 * 0x010004f1, 0x010004f0, 0x010004f8 (the last one left out when the status says the cluster fell back from it on
 * this car: the KOMBI does not know it). Each step is 15 s on the HUD, all included (moving, asking, shown). Steps
 * "10+" of the design (the slots that showed, with the three ids: two unknowns at once) are not here: only the driver
 * knows whether 1-9 found nothing.
 *
 * The pattern: one image layer of ours on the HUD engine's connection (target hud, the whole HUD, class alert, z
 * 1000, exclusive: what is under it hides), by time from "shown": A 4 s opaque bright quarters (green, cyan, yellow,
 * magenta) with a 4 px white frame (where does the scene land, which corner of it), B 4 s opaque black (black emits
 * nothing on a HUD: if BMW's speed vanishes, ours is above it), C to the end transparent, the frame only. The step's
 * number big in each quarter in A and C (0.28.0: a photo of any part says its step), small top right in B. Before
 * "shown" (P) only the frame and the number small top right.
 *
 * Gate (the service cannot see the gear or the speed: parked 1 says we did): gear P (the HUD engine's car data, the
 * car's own, never the demo's) and standing still (kit/runtime/parked.js on the engine's signal hub, and the engine's
 * own car data) for 2 s before each step; a step that runs ends at once (hud_probe_end) when either changes, and on
 * stop(). A "for now" refusal (another probe runs, the last one ended under 10 s ago, the HUD not shown 3 s yet, a
 * pop-up...) is asked again every 2 s, for at most 90 s; a refusal of this slot or id ends the step; "scene 0x... is
 * target panel's (map's), which is in use" ends it too, with what the driver does about it (need: 'theme', the
 * cluster's theme holds the scene while it shows; 'maps', Maps on cluster): asked again after that, it waits for the
 * scene as for now. One that turns probes off ends the run. The run stops at the first display_gone, wherever it
 * comes (also a second "ended" after "back"): the KOMBI restarted, and cluster-render takes no probe until it
 * restarts itself.
 *
 * What each step came to: 'shown' (the driver judged it), 'notShown' (the car did not show it in that slot: an answer
 * too), 'skipped' (refused for this slot or id), or 'open' (stopped, cut short, the car moved, no link, no answer, a
 * "for now" refusal that lasted, a scene in use, the place still held by a picture right after our release: "slot
 * 0x373 shows 0x1000400 (stock)" before anything showed). A step that ended with nothing shown has the status
 * 'notShown' (the page: «Шаг не показан» and why), whatever it came to. Next repeats an open step (action 'repeat'), goes on after a settled
 * one, and after the last step to the first one still to do ('goto'); skip() leaves an open step for later. All steps
 * done (none open or not run): status 'done', onDone (the page's T2 goes), and Next starts again ('restart').
 * Plain Node 8 (the car's 8.16.2).
 */
let Canvas = null;
try { Canvas = require('./kit/canvas').Canvas; } catch (e) { Canvas = null; }
let parkedMod = null;
try { parkedMod = require('./kit/parked'); } catch (e) { parkedMod = null; }

const MS = 15000;                 // each step on the HUD, all included (PROTOCOL.md: 1000-15000)
const PHASE_A = 4000, PHASE_B = 8000;    // from "shown": green until 4 s, black until 8 s, the frame only after that
const REF_MS = 12000;             // the reference step (no probe): about what a probe shows
const RETRY_MS = 2000;            // a "for now" refusal: asked again after this
const WAIT_MAX_MS = 90000;        // ... for at most this long
const ASK_MAX_MS = 12000;         // a probe asked for and no answer at all
const BACK_WAIT_MS = 6000;        // an ended step with no "back" to come (nothing else wants hud)
const STILL_MS = 2000;            // gear P and standing still this long before a step
const TICK_MS = 250;
const OWN = { slot: 0x373, scene: 0x1000400 };     // the F Series HUD's own slot and scene (until the status says)
const SLOTS = [0x371, 0x351, 0x352, 0x372, 0x350];
const IDS = [0x010004f1, 0x010004f0, 0x010004f8];

// PROTOCOL.md's refusals: for now (wait and ask again), and for good (no probe more on this connection)
// ("which is in use", another target's scene id: for now in PROTOCOL.md, but it lasts while that target shows, the
// cluster's theme for 0x010004f8: the step ends at once with what to do, rather than 90 s of asking)
const FOR_NOW = [/a probe of .* runs/, /display service is not up/, /target hud is not shown/, /gives way to a stock pop-up/,
    /shown since less than/, /still finding its slot/, /ended less than \d+ ms ago/, /replies stopped less than/,
    /not probed while it does/, /no visible layer on hud/];
const IN_USE = /target (\w+)'s, which is in use/;
const PANEL_SCENE = 0x010004f8;   // the cluster's own scene id where the KOMBI knows it (cluster-render falls back if not)
const FOR_GOOD = [/iDrive 7's/, /hud_probe is 0/, /no hud target/, /no HUD slots/, /takes slots over/, /is in no HUD's slots/,
    /off until cluster-render restarts/, /probe memory/];
// an end with no picture that says nothing of the slot (the moment's, or ours): the step is still to do
const NOT_THE_SLOT = /pop-up|parked behind|heartbeat|client is gone|disconnected|ended by the client|asked for again|stopping|layers on hud|wants|wanting/;
// ... and, before the picture ever showed, "slot 0x373 shows 0x1000400 (stock)": right after our own release the slot
// table still lists a picture there (on the F40, 14.12, steps 8 and 10: our own scene, which cluster-render took for
// BMW's and ended the step without asking the car). The place is still held: still to do, "Повторить шаг" (0.28.0).
// A cluster-render with the fix waits for our own scene to leave, and if it doesn't within the step's time says
// "slot 0x373 still shows 0x1000400 (hud's own, leaving) after 3000 ms": the same, still held
const STILL_HELD = /shows 0x[0-9a-f]+ \((?:stock|foreign|hud's own, leaving)\)(?!: not probed)/i;
const SETTLED = { shown: true, cut: true, notShown: true, skipped: true };

const hex = (n) => '0x' + Number(n).toString(16);
const any = (list, s) => list.some((re) => re.test(s));
/** What the driver does about a scene another target holds: 'theme' (the cluster's), 'maps' (Maps on cluster's map or
 *  guide hold), 'scene' (another). */
function needOf(reason) {
    const m = IN_USE.exec(String(reason || ''));
    if (!m) return '';
    return m[1] === 'panel' ? 'theme' : m[1] === 'map' || m[1] === 'guide' ? 'maps' : 'scene';
}

class HudProbe {
    constructor(hud, log, opts) {
        this.hud = hud || null;
        this.log = log || { info() {}, warn() {} };
        this.opts = opts || {};
        this.c = hud && hud.client ? hud.client : null;
        this.step = 0;               // the step shown: 0 before the first, else 1..total
        this.status = 'ready';       // ready | prep | wait | moving | shown | stepDone | refused | stopped | done | gone
        this.why = '';               // cluster-render's reason (English, for the page's probeWhy and the details)
        this.run = null;             // the step running
        this.list = null;            // the steps, fixed at the first one
        this.res = [];               // what each step came to (index n - 1): shown | notShown | skipped | open
        this.finished = false;       // all steps settled (onDone told) since the run (re)started
        this.need = '';              // the last step ended on a scene in use: 'theme' | 'maps' | 'scene'
        this.needAt = {};            // ... the steps that did so (n -> need): asked again, they wait for the scene
        this.layer = 0; this.layerSize = ''; this.drawn = '';
        this.own = null; this.range = null; this.listed = [];
        this.panelScene = 0;         // the cluster's scene id in the status (0: not known yet)
        this.off = '';               // probes refused for good: the reason
        this.dead = false;           // the display went away after a step: none more this run
        this.okSince = 0;
        this.ids = Date.now() % 1000000;
        this.timer = null;
        this.listeners = [];
        this.doneFns = [];
        this.asked = false;          // the driver said yes to "may restart" (the page asks once a session)
        this.parked = null;
        if (this.c) this._wire();
    }

    onChange(fn) { this.listeners.push(fn); }
    onDone(fn) { this.doneFns.push(fn); }
    _changed() { this.listeners.forEach((fn) => { try { fn(); } catch (e) { this.log.warn('hud probe listener: ' + e); } }); }

    _wire() {
        const c = this.c;
        c.on('hud_probe', (ev) => this._guard(() => this._event(ev)));
        c.on('refused', (op, ref, reason) => { if (op === 'hud_probe') this._guard(() => this._refused(String(reason || ''))); });
        c.on('status', (text) => this._guard(() => this._statusText(String(text || ''))));
        c.on('ready', () => this._guard(() => this._range(c.hudProbeRange)));
        // the connection went: a probe of ours ends by itself (the client tells it as a local "ended"); our pattern goes
        // with it, never replayed on the next connection (that one may be another size)
        c.on('disconnected', () => this._guard(() => {
            if (this.run && this.run.cand.ref) this._end('stopped', 'disconnected', 'open');
            this._draw(null);
        }));
    }
    _guard(fn) { try { fn(); } catch (e) { this.log.warn('hud probe: ' + (e && e.stack || e)); } }

    /** The Checks view opened: the status has the HUD's own slot and the slot table. */
    prepare() {
        if (this.c && this.c.ready) this.c.status();
        this._range(this.c && this.c.hudProbeRange);
    }

    _range(s) {
        const m = /0x([0-9a-f]+)\s*-\s*0x([0-9a-f]+)/i.exec(String(s || ''));
        if (m) this.range = [parseInt(m[1], 16), parseInt(m[2], 16)];
    }
    /** cluster-render's status: "target hud: slot 0x373 scene 0x1000400 ...", "hud probe: on, slots 0x350-0x37f", the
     *  slot table's lines "slot 0x352 status 1: ...". */
    _statusText(text) {
        const t = /target hud:[^\n]*?slot (0x[0-9a-f]+)[^\n]*?scene (0x[0-9a-f]+)/i.exec(text);
        // during a probe the line names the probe's slot and id, its own slot in brackets ("(probe 1: own slot 0x373,
        // ends in 6.2 s)"): the own one is kept then, never the probe's
        const during = /target hud:[^\n]*\(probe[^\n]*?own slot (0x[0-9a-f]+)/i.exec(text);
        if (during) this.own = { slot: parseInt(during[1], 16), scene: this.own ? this.own.scene : OWN.scene };
        else if (t) this.own = { slot: parseInt(t[1], 16), scene: parseInt(t[2], 16) };
        const pn = /target panel:[^\n]*?scene (0x[0-9a-f]+)/i.exec(text);
        if (pn) this.panelScene = parseInt(pn[1], 16);
        const r = /hud probe: on, slots (0x[0-9a-f]+\s*-\s*0x[0-9a-f]+)/i.exec(text);
        if (r) this._range(r[1]);
        this._rows(text);
    }
    _rows(text) {
        const re = /slot (0x[0-9a-f]+) status \d/gi;
        let m;
        while ((m = re.exec(String(text || '')))) {
            const s = parseInt(m[1], 16);
            if (this.listed.indexOf(s) < 0) this.listed.push(s);
        }
    }

    /** The steps: the reference, then the candidates (see the top). */
    candidates() {
        const own = this.own || OWN, range = this.range;
        const inRange = (s) => !range || (s >= range[0] && s <= range[1]);
        const out = [{ ref: true, slot: own.slot, scene: own.scene }], seen = {};
        seen[own.slot] = true;
        SLOTS.concat(this.listed.slice().sort((a, b) => a - b)).forEach((s) => {
            if (seen[s] || !inRange(s)) return;
            seen[s] = true;
            out.push({ slot: s, scene: 0 });
        });
        // 0x010004f8: not where the cluster fell back from it (the KOMBI refused it as unknown on this car)
        const fellBack = this.panelScene && this.panelScene !== PANEL_SCENE;
        IDS.forEach((id) => { if (id !== own.scene && !(id === PANEL_SCENE && fellBack)) out.push({ slot: own.slot, scene: id }); });
        return out;
    }

    /* ---------------- the gate ---------------- */
    _moving() {
        const h = this.hud;
        if (!this.parked && parkedMod && h && h.ctx && h.ctx.signals && h.ctx.signals.watch) {
            try { this.parked = parkedMod.watch({ signals: h.ctx.signals }, this.log); } catch (e) { this.parked = { moving: () => false }; }
        }
        const p = this.parked && this.parked.moving();
        let own = false;
        try { own = !!(h && h.car && h.car.moving && h.car.moving(3)); } catch (e) { own = false; }
        return !!(p || own);
    }
    _stage() {
        const car = this.hud && this.hud.car;
        if (!car || !car.data) return undefined;
        const d = car.data();
        // demo data is not the car: its own last value (car.js keeps it apart) or nothing
        return d.demo ? (car.live && car.live.stage) : d.stage;
    }
    blocked() {
        const c = this.c;
        let b = null;
        if (this.off || this.dead) b = 'off';
        else if (!this.hud || !c || !c.ready) b = 'wait';
        // the hello's hud_probe: 0 is "known, not available" (off in the conf, after a display loss or 30 probes, until
        // cluster-render restarts); no field at all: a cluster-render from before the probe
        else if (c.hudProbes !== true) b = c.hudProbeKnown ? 'off' : 'nofw';
        else if (this._moving()) b = 'moving';
        else if (this._stage() !== 'P') b = 'notP';
        const now = Date.now();
        if (b) this.okSince = 0; else if (!this.okSince) this.okSince = now;
        return b;
    }

    /* ---------------- the page's buttons ---------------- */
    /** What Next does now: 'next' (the step after), 'repeat' (this one again: it ended open), 'goto' (after the last,
     *  the first step still to do: gotoStep), 'restart' (all done: from the start again). */
    _action() {
        const list = this.list || this.candidates(), total = list.length;
        if (this.step && !this.run && this.res[this.step - 1] === 'open') return { action: 'repeat', to: this.step };
        if (this.status === 'done' && !this.run && this._allSettled()) return { action: 'restart', to: 1 };
        if (this.step < total) return { action: 'next', to: this.step + 1 };
        const k = this._firstToDo(0);
        return k ? { action: 'goto', to: k } : { action: 'restart', to: 1 };
    }
    /** The first step not settled, other than skip (0: none). */
    _firstToDo(skip) {
        const list = this.list || this.candidates();
        for (let n = 1; n <= list.length; n++) if (n !== skip && !SETTLED[this.res[n - 1]]) return n;
        return 0;
    }
    next() {
        if (this.blocked()) return false;
        this.list = this.list || this.candidates();
        const a = this._action();
        this._leave();
        this._quiet();
        if (a.action === 'restart') { this.res = []; this.finished = false; this.log.info('hud probe: from the start again'); }
        this._begin(a.to);
        return true;
    }
    prev() {
        if (this.blocked()) return false;
        if (!this.list || this.step <= 1) return false;
        this._leave();
        this._quiet();
        this._begin(this.step - 1);
        return true;
    }
    /** An open step left for later: the step after it (after the last, the first other one still to do). */
    skip() {
        if (this.blocked() || !this._canSkip()) return false;
        const to = this.step < this.list.length ? this.step + 1 : this._firstToDo(this.step);
        this._quiet();
        this.log.info('hud probe: step ' + this.step + ' left for later');
        this._begin(to);
        return true;
    }
    _canSkip() {
        return !!(this.list && this.step && !this.run && this.res[this.step - 1] === 'open' &&
            (this.step < this.list.length || this._firstToDo(this.step)));
    }
    stop() {
        const r = this.run;
        if (r && r.state === 'ended') { this._done(); return; }    // over already: only its "back" was to come
        if (r) this._settle(r.n, 'open');
        this._quiet();
        if (r) { this.status = 'stopped'; this.why = ''; }
        this._changed();
    }
    /** The driver goes to another step while this one runs: seen through green and black, it is an answer; else to do. */
    _leave() {
        const r = this.run;
        if (!r || r.state === 'ended') return;           // (an ended one has come to what it came to)
        this._settle(r.n, r.state === 'shown' && Date.now() - r.shownAt >= PHASE_B ? 'shown' : 'open');
    }
    /** The step running ends now (no status of its own). */
    _quiet() {
        const r = this.run;
        if (r && r.sent && r.state !== 'ended' && this.c) { this.c.hudProbeEnd(r.id); this.log.info('hud probe: step ' + r.n + ' ended by the page'); }
        this.run = null;
        this._draw(null);
        this._timer(false);
    }

    _begin(n) {
        const cand = this.list[n - 1];
        const now = Date.now();
        this.step = n;
        this.why = '';
        this.need = '';
        // asked again after it ended on a scene in use: the driver did something about it, the scene may take a while to
        // be free: waited for as for now
        this.run = { n, cand, id: ++this.ids, state: 'prep', at: now, sent: false, shownAt: 0, left: MS, leftAt: now, waitSince: 0, retryAt: 0,
            inUseWait: !!this.needAt[n] };
        this.log.info('hud probe: step ' + n + ' of ' + this.list.length + (cand.ref ? ' (the reference, own slot ' + hex(cand.slot) + ', no probe)'
            : ': slot ' + hex(cand.slot) + (cand.scene ? ' scene ' + hex(cand.scene) : '')));
        if (cand.ref) {
            this.run.state = 'shown'; this.run.shownAt = now; this.run.left = REF_MS; this.run.leftAt = now;
            this.status = 'shown';
            this._draw('A');
        } else {
            this.status = 'prep';
            this._draw('P');      // ours on the HUD first: a probe needs a visible layer of the client on hud
        }
        this._timer(true);
        this._tick();
    }

    _timer(on) {
        if (on && !this.timer) this.timer = setInterval(() => this._guard(() => this._tick()), TICK_MS);
        if (!on && this.timer) { clearInterval(this.timer); this.timer = null; }
    }

    _tick() {
        const r = this.run;
        if (!r) { this._timer(false); return; }
        const now = Date.now(), b = this.blocked();
        if (b) {
            if (r.state === 'ended') { this._done(); return; }     // over already: what it came to stands
            this.log.info('hud probe: step ' + r.n + ' stopped: ' + (b === 'notP' ? 'not in P' : b === 'moving' ? 'the car moves' : b));
            this._settle(r.n, 'open');
            this._quiet();
            this.status = 'stopped';
            this._changed();
            return;
        }
        if (r.state === 'shown') {
            const t = now - r.shownAt;
            this._draw(t < PHASE_A ? 'A' : t < PHASE_B ? 'B' : 'C');
            if (r.cand.ref && now - r.shownAt >= REF_MS) { this._end('stepDone', '', 'shown'); return; }
        } else if (r.state === 'prep' || r.state === 'wait') {
            if (now - this.okSince < STILL_MS || now < r.retryAt) { this._changed(); return; }
            if (r.waitSince && now - r.waitSince > WAIT_MAX_MS) {
                const why = r.waitWhy || 'no answer';
                if (needOf(why)) this.needAt[r.n] = needOf(why);
                this._end('refused', why, 'open');
                this.need = needOf(why);
                return;
            }
            const opts = { slot: r.cand.slot, ms: MS, id: r.id, parked: 1 };
            if (r.cand.scene) opts.scene = r.cand.scene;
            if (this.c && this.c.hudProbe(opts)) { r.state = 'asked'; r.sent = true; r.askedAt = now; }
            else { r.state = 'wait'; r.retryAt = now + RETRY_MS; r.waitSince = r.waitSince || now; r.waitWhy = 'not connected'; this.status = 'wait'; }
        } else if (r.state === 'asked') {
            if (now - r.askedAt > ASK_MAX_MS) { this._end('refused', 'no answer', 'open'); return; }
        } else if (r.state === 'moving' || r.state === 'asking') {
            if (now - r.askedAt > MS + ASK_MAX_MS) { this._end('refused', 'no answer', 'open'); return; }
        } else if (r.state === 'ended') {
            if (now - r.endedAt >= BACK_WAIT_MS) { this._done(); return; }
        }
        this._changed();
    }

    _refused(reason) {
        const r = this.run;
        if (!r || r.state !== 'asked') return;
        const now = Date.now();
        this.log.info('hud probe: step ' + r.n + ' refused: ' + reason);
        const need = needOf(reason);
        if (any(FOR_NOW, reason) || (need && r.inUseWait)) {
            r.state = 'wait'; r.retryAt = now + RETRY_MS; r.waitSince = r.waitSince || now; r.waitWhy = reason;
            this.status = 'wait'; this.why = reason;
            this._changed();
            return;
        }
        if (need) {
            // the step waits for the driver: the cluster's theme off, or Maps on cluster closed; then "Repeat step"
            this.needAt[r.n] = need;
            this._end('refused', reason, 'open');
            this.need = need;
            this._changed();
            return;
        }
        if (any(FOR_GOOD, reason)) { this.off = reason; this._end('refused', reason, 'open'); return; }
        this._end('refused', reason, 'skipped');      // this slot or id: another candidate may be taken
    }

    _event(ev) {
        // a display loss after the step (a second "ended"), or during it: the run stops, wherever it comes
        if (ev.state === 'ended' && ev.result === 'display_gone') { this._gone(ev); return; }
        const r = this.run;
        if (ev.rows) this._rows(String(ev.rows).replace(/;/g, '\n'));
        if (!r || !r.sent || ev.id !== r.id) return;       // an earlier step's, or another app's
        const now = Date.now();
        if (ev.state === 'moving' || ev.state === 'asking') {
            r.state = ev.state; this.status = 'moving'; this.why = '';
            this._draw('P');
        } else if (ev.state === 'shown') {
            r.state = 'shown'; r.shownAt = now; r.left = Number(ev.left_ms) || 0; r.leftAt = now;
            this.status = 'shown';
            this._draw('A');
        } else if (ev.state === 'ended') {
            r.state = 'ended'; r.endedAt = now; r.result = ev.result; r.reason = ev.reason || '';
            this._draw(null);
            // never on the HUD this step: "Шаг не показан" and why (the page), not "refused"
            const unshown = ev.result === 'not_shown' || (ev.result !== 'shown' && !r.shownAt);
            this.status = ev.result === 'shown' ? 'stepDone' : ev.reason === 'ended by the client' ? 'stopped' : unshown ? 'notShown' : 'refused';
            this.why = ev.result === 'shown' ? '' : r.reason;
            // what the step came to: a picture the driver judged; none, or cut short, for the moment's reasons (a pop-up,
            // BMW's content, the link, ours, the place still held by a picture): still to do; else the car's answer
            const held = unshown && STILL_HELD.test(r.reason);
            this._settle(r.n, ev.result === 'shown' ? 'shown' : NOT_THE_SLOT.test(r.reason) || held ? 'open' : ev.result === 'cut_short' ? 'cut' : 'notShown');
            if (this._allSettled()) this.status = 'done';
        } else if (ev.state === 'back') {
            if (r.state === 'ended') { this._done(); return; }
        }
        this.log.info('hud probe: step ' + r.n + ' ' + ev.state + (ev.result ? ' ' + ev.result : '') + (ev.reason ? ' (' + ev.reason + ')' : '') +
            (ev.shown_ms ? ', shown ' + ev.shown_ms + ' ms' : '') + (ev.rows ? '; ' + ev.rows : ''));
        this._changed();
    }

    /** The step is over (its "back" came, or none will): what the driver sees next. */
    _done() {
        const r = this.run;
        this.run = null;
        this._draw(null);
        this._timer(false);
        if (r && this.status !== 'refused' && this.status !== 'notShown' && this.status !== 'stopped' && this.status !== 'done') this.status = 'stepDone';
        if (r && this._allSettled()) this.status = 'done';
        this._changed();
    }
    /** A step ends here (the reference's time, a refusal, no answer): status, why and what it came to (how). */
    _end(status, why, how) {
        const r = this.run;
        if (r && r.sent && r.state !== 'ended' && this.c) this.c.hudProbeEnd(r.id);     // (nothing running: nothing happens)
        this.run = null;
        this._draw(null);
        this._timer(false);
        if (r && how) this._settle(r.n, how);
        this.status = r && this._allSettled() ? 'done' : status;
        this.why = why || '';
        this._changed();
    }
    /** Step n came to how; every step settled for the first time since the run (re)started: all done (onDone). */
    _settle(n, how) {
        if (!this.list || !n) return;
        this.res[n - 1] = how;
        if (SETTLED[how]) delete this.needAt[n];
        if (!this.finished && this._allSettled()) {
            this.finished = true;
            this.log.info('hud probe: all ' + this.list.length + ' steps done');
            this.doneFns.forEach((fn) => { try { fn(); } catch (e) { this.log.warn('hud probe done: ' + e); } });
        }
    }
    _allSettled() { return !!this.list && this.list.every((c, i) => SETTLED[this.res[i]]); }
    _gone(ev) {
        this.log.warn('hud probe: the display service went away (step ' + (this.run ? this.run.n : this.step) + ', ' + (ev.reason || '') + '): the run stops');
        this.dead = true;
        this.run = null;
        this._draw(null);
        this._timer(false);
        this.status = 'gone';
        this.why = ev.reason || '';
        this._changed();
    }

    /* ---------------- the pattern on the HUD ---------------- */
    /** phase 'A' the bright quarters, 'B' black, 'C' the frame and the numbers, 'P' (before "shown") the frame only; null: none. */
    _draw(phase) {
        const c = this.c;
        if (!c || !Canvas) return;
        if (!phase) {
            if (this.layer) { c.drop(this.layer); this.layer = 0; }
            this.drawn = '';
            return;
        }
        const size = (this.hud && Array.isArray(this.hud.size) && this.hud.size) || [800, 480];
        const w = size[0], h = size[1], key = w + 'x' + h;
        const n = this.run ? this.run.n : this.step;
        if (this.drawn === phase + ':' + n + ':' + key && this.layer) return;
        if (this.layer && this.layerSize !== key) { c.drop(this.layer); this.layer = 0; }
        if (!this.layer) {
            this.layer = c.image({ target: 'hud', klass: 'alert', z: 1000, exclusive: 1, x: 0, y: 0, w, h, iw: w, ih: h });
            this.layerSize = key;
            if (!this.layer) return;
        }
        c.pixels(this.layer, null, HudProbe.paint(phase, n, w, h));
        this.drawn = phase + ':' + n + ':' + key;
    }

    /**
     * The pattern as straight RGBA (w x h x 4 bytes). A: four bright quarters (top left green, top right cyan, bottom
     * left yellow, bottom right magenta), each with the step's number big in black, so a photo of any part of the scene
     * a slot shows (on the F40 one slot showed a small box of its bottom left corner) says the step and which corner
     * it is (0.28.0); B: black, the number small top right (black emits nothing: does BMW's speed vanish?); C: the
     * white frame, the number big in each quarter in its quarter's colour; P (before "shown"): the frame, the number
     * small top right.
     */
    static paint(phase, n, w, h) {
        const cv = new Canvas(w, h);
        const hw = Math.floor(w / 2), hh = Math.floor(h / 2);
        const quarters = [[0, 0, '#00ff00'], [hw, 0, '#00ffff'], [0, hh, '#ffff00'], [hw, hh, '#ff00ff']];
        if (phase === 'A') { cv.clear([0, 0, 0, 255]); quarters.forEach((q) => cv.fillRect(q[0], q[1], (q[0] ? w - hw : hw), (q[1] ? h - hh : hh), q[2])); }
        else if (phase === 'B') cv.clear('#000000');
        else cv.clear([0, 0, 0, 0]);
        if (phase !== 'B') {
            const f = 4, white = '#ffffff';
            cv.fillRect(0, 0, w, f, white); cv.fillRect(0, h - f, w, f, white);
            cv.fillRect(0, 0, f, h, white); cv.fillRect(w - f, 0, f, h, white);
        }
        if (phase === 'A' || phase === 'C') {
            // the step's number in each quarter, as big as the quarter takes (two digits included)
            const big = Math.max(12, Math.round(Math.min(hh * 0.62, hw * 0.5)));
            quarters.forEach((q) => cv.text(String(n), q[0] + hw / 2, q[1] + hh / 2 + big * 0.36, big, phase === 'A' ? '#000000' : q[2],
                { align: 'center', font: 'bold', literal: true }));
            return Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.byteLength);
        }
        const size = Math.round(h / (phase === 'B' ? 10 : 7));
        cv.text(String(n), w - 14, 10 + size, size, '#ffffff', { align: 'right', font: 'bold', literal: true });
        return Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.byteLength);
    }

    /* ---------------- for the page ---------------- */
    state() {
        const list = this.list || this.candidates(), r = this.run, own = this.own || OWN;
        const cand = r ? r.cand : this.step ? list[this.step - 1] : null;
        const now = Date.now();
        let leftMs = 0, phase = '';
        if (r && r.state === 'shown') {
            leftMs = Math.max(0, r.left - (now - r.leftAt));
            const t = now - r.shownAt;
            phase = t < PHASE_A ? 'A' : t < PHASE_B ? 'B' : 'C';
        }
        const b = this.blocked(), a = this._action();
        const left = [];
        if (this.step) for (let n = 1; n <= list.length; n++) if (!SETTLED[this.res[n - 1]] && !(r && r.n === n)) left.push(n);
        return {
            // avail: probes are taken here (only the gear or the speed may hold them back now)
            avail: !b || b === 'notP' || b === 'moving', blocked: b, step: this.step, total: list.length,
            slot: cand ? hex(cand.slot) : '', scene: cand ? hex(cand.scene || own.scene) : '', ref: !!(cand && cand.ref),
            leftMs, status: this.status, why: this.why, phase, running: !!r,
            off: this.off, dead: this.dead, range: this.range ? hex(this.range[0]) + '-' + hex(this.range[1]) : '',
            // Next's action and its step; "Skip step" there; the steps still to do (none run yet: all); a scene in use
            action: a.action, gotoStep: a.to, canSkip: this._canSkip(), left, need: this.need,
        };
    }
}

HudProbe.MS = MS;
module.exports = HudProbe;
