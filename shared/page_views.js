'use strict';
/**
 * page_views.js - the sub-pages behind More (ui_spec 3.5, P1-P9) and the Badge view: the bodies of the old page's
 * tabs, moved and made bigger. Each view: { title(p, v), hint(p, v), draw(p, cv, v, bottom), open(p, v), leave(p, v) }
 * where p is the Page (page.js: its settings, its pieces tx / note / label / toggleRow / pickRow / stepRow / chips /
 * button / picture, pick / sheet / ask / open / back) and v the view's own entry on the page's stack ({ v: id, ... }:
 * what it keeps while open, e.g. the display picked with the chips at its top). The left column (Back, the title,
 * the hint) is the page's; a body draws in x 292..1584 from y 56. tiles(p): More's first nine tiles.
 *
 * Settings each display has of its own (themes by mode, the readout cells) get the chips "Cluster | HUD" at the top;
 * the shared ones show once. Every text goes through page_text.js (L() with English keys).
 * Plain Node 8 (the car's 8.16.2).
 */
const PT = require('./page_text');
const sensors = require('./sensors');
const badges = require('./badges');
const visible = require('./visible');
const previews = require('./previews');
const S = require('./page_style');

const L = PT.L;
const X = S.X, X1 = S.X1, BW = S.BW;            // the body
const C = S.C;
const WARN_KEYS = ['warnOil', 'warnCoolant', 'warnBoost'];
const A = (c, a) => c + ('0' + Math.round(a * 255).toString(16)).slice(-2);

/* ---------------- shared bits ---------------- */
/** The display a per-display view shows: the one its chips picked, else the cluster (or whichever runs). */
function engOf(p, v, need) {
    const ok = (id) => p.E[id] && p.E[id].hud && (!need || p.item(p.E[id], need));
    if (!v.eng || !ok(v.eng)) v.eng = ['cluster', 'hud'].find(ok) || null;
    return v.eng ? p.E[v.eng] : null;
}
/** "Cluster | HUD" chips (only with both running); returns the x after them. */
function engChips(p, cv, x, y, v, need) {
    const ids = ['cluster', 'hud'].filter((id) => p.E[id] && p.E[id].hud && (!need || p.item(p.E[id], need)));
    if (ids.length < 2) return x;
    return S.seg(p, cv, x, y, ids.map((id) => ({ text: id === 'cluster' ? L('Cluster') : L('HUD'), on: v.eng === id, run: () => { v.eng = id; v.lay = null; v.slot = null; p.kick(); }, key: 'eng:' + id })));
}
function us(p, kind) { return sensors.imperial((k) => p.sget(k), kind); }
/** A warning limit in the display's units: "130 °C", "266 °F", "1,2 бар", "off". */
function warnText(p, k, v) {
    if (!(v > 0)) return L('off');
    if (k === 'warnBoost') return us(p, 'pressure') ? Math.round(v * 14.5038) + ' psi' : PT.num(v, 1) + ' ' + L('bar');
    return us(p, 'temp') ? Math.round(v * 9 / 5 + 32) + ' °F' : v + ' °C';
}
function rpm(v) { return L('{0} rpm', PT.int(v)); }
/** The steps of a number setting around its value. */
function stepper(p, k) {
    const s = p.sitem(k), st = (s && s.steps) || [], v = p.sget(k), i = st.indexOf(v);
    return {
        down: i > 0 ? () => p.sset(k, st[i - 1]) : i < 0 && st.length ? () => p.sset(k, st[0]) : null,
        up: i >= 0 && i < st.length - 1 ? () => p.sset(k, st[i + 1]) : null,
    };
}
/** The themes whose layout has something (cache per display): the map window, the badge, readout cells. */
function layoutsWith(p, e, what) {
    const h = e.hud;
    if (!h || !h.layouts) return [];
    const cache = p._withCache || (p._withCache = {});
    const key = e.id + ':' + what + ':' + (h.size ? h.size.join('x') : '');
    if (cache[key]) return cache[key];
    const out = p.looks(e).filter((v) => {
        try {
            if (what === 'slots') return h.slotsOf(v).length > 0;
            const l = h.layouts.load(v);
            if (what === 'map') return l.widgets.some((w) => w.holeWhen === 'mapUp');
            if (what === 'badge') return l.widgets.some((w) => /\{\{badge\}\}/.test(String(w.text || '')));
        } catch (err) { return false; }
        return false;
    });
    cache[key] = out;
    return out;
}
function names(p, e, list) { return list.map((v) => p.themeName(e, v)).join(', '); }

/* ---------------- P1 Themes by mode ---------------- */
const modes = {
    title: () => L('Themes by mode'),
    hint: () => L('A theme of its own for each drive mode.'),
    draw(p, cv, v) {
        const e = engOf(p, v, 'byMode');
        if (!e) return;
        engChips(p, cv, X, 56, v, 'byMode');
        const by = p.get(e, 'byMode') === true;
        p.toggleRow(cv, X, 124, 820, L('Change the theme with the drive mode'), by, () => p.setByMode(e, !by), 'set:byMode');
        const y = 208;
        const cell = (x, w, title, key, lit) => {
            const val = p.get(e, key), bold = { font: 'bold', literal: true };
            p.glass(cv, x, y, w, 210, lit);
            // 0.36.0: a cell too narrow for its title and «сейчас» side by side (six cells: SPORT INDIVIDUAL and a plug-in
            // hybrid's two) has «сейчас» under its picture
            const beside = !lit || cv.textWidth(title, 20, bold) <= w - 110;
            p.tx(cv, title, x + 16, y + 32, 22, '#ffffff', { font: 'bold', maxW: w - (lit && beside ? 110 : 32) });
            const pw = Math.min(280, w - 24), ph = pw * 0.375;
            if (lit && beside) p.tx(cv, L('now'), x + w - 16, y + 32, 20, C.blueHi, { align: 'right', font: 'bold', maxW: 90 });
            else if (lit) p.tx(cv, L('now'), x + w / 2, y + 46 + ph + 24, 20, C.blueHi, { align: 'center', font: 'bold', maxW: w - 24 });
            // 0.36.0: SPORT INDIVIDUAL's «Как в SPORT» shows SPORT's theme (HYBRID / ELECTRIC's "same" stays a plain card)
            p.picture(cv, e, val === 'same' ? (key === 'inSportInd' ? p.get(e, 'inSport') || 'same' : 'same') : val, 'small', x + (w - pw) / 2, y + 46, pw, ph);
            const name = val === 'same' ? p.sameLabel(key) : p.themeName(e, val);   // 0.36.0: SPORT INDIVIDUAL's «Как в SPORT»
            // 0.36.0: a name too wide even at 20 px in two lines (a narrow cell's «Как в обычном режиме»)
            const two = cv.textWidth(name, 20, bold) > w - 24 ? p.wrap(cv, name, 20, w - 24, 'bold') : null;
            if (two && two.length === 2) two.forEach((t, i) => p.tx(cv, t, x + w / 2, y + 166 + i * 26, 20, C.text, { align: 'center', font: 'bold', maxW: w - 24 }));
            else p.tx(cv, name, x + w / 2, y + 192, 24, C.text, { align: 'center', font: 'bold', maxW: w - 24 });
            cv.target(x, y, w, 210, () => p.open({ v: 'gallery', eng: e.id, key, from: 'modes' }), 'mode:' + key, 16);
        };
        if (by) {
            const list = p.modes(e), n = list.length, gap = n > 3 ? 12 : 16, w = n > 3 ? (BW - gap * (n - 1)) / n : 400;
            const now = p.nowKey(e);
            list.forEach((m, i) => cell(X + i * (w + gap), w, m[1], m[0], m[0] === now));
        } else cell(X, 400, L('Always'), 'hudLayout', false);
        // 0.36.0: SPORT INDIVIDUAL takes SPORT's theme until it has its own (in SPORT INDIVIDUAL the arrows give it one);
        // its cell waits for the car to say the mode once (kept on the flash from then on): said here, not only in the notes
        const ind = by && p.item(e, 'inSportInd') && !p.sportIndCell(e);
        p.note(cv, X, y + 250, L('The arrows on the main screen change the theme of the current mode. SPORT+ counts as SPORT; SPORT INDIVIDUAL shows SPORT\'s theme until it has its own.') +
            (ind ? ' ' + L('The SPORT INDIVIDUAL cell appears once the car reports that mode.') : ''), BW, { lines: 2 });
    },
};

/* ---------------- P2 Readouts in themes ---------------- */
const readouts = {
    title: () => L('Readouts in themes'),
    hint: () => L('What the theme\'s cells show: pick a cell, then a sensor.'),
    draw(p, cv, v, bottom) {
        const e = engOf(p, v);
        if (!e) return;
        const h = e.hud, lays = layoutsWith(p, e, 'slots');
        let cx = engChips(p, cv, X, 56, v);
        if (cx > X) cx += 14;
        const shown = h.activeName && h.activeName !== 'off' ? h.activeName : p.chosen(e);
        if (v.lay && lays.indexOf(v.lay) < 0) v.lay = null;
        const lay = v.lay || (lays.indexOf(shown) >= 0 ? shown : null);
        cx = p.chips(cv, cx, 56, lays.map((n) => ({ text: p.themeName(e, n), on: n === lay, run: () => { v.lay = n; v.slot = null; p.kick(); }, key: 'slots:' + n })));
        if (!lay) {
            p.note(cv, X, 156, L('This theme has no cells for sensors. They are in: {0}.', names(p, e, lays)), BW);
            return;
        }
        const slots = h.slotsOf(lay);
        if (!slots.some((s) => s.id === v.slot)) v.slot = slots.length ? slots[0].id : null;
        // put back as it was: in the chips' row when it fits, else under the sensors
        const rt = L('Put back as it was'), rw = cv.textWidth(rt, 22, { font: 'bold', literal: true }) + 40;
        const reset = () => p.ask({
            title: L('Put the sensors of {0} back as they were?', p.themeName(e, lay)), lines: [],
            yes: L('Put back'), no: L('Cancel'), run: () => { slots.forEach((s) => h.setSlot(lay, s.id, null)); p.kick(); },
        });
        const resetInRow = cx + 6 + rw <= X1;
        let resetAt = resetInRow ? [X1 - rw, 56] : null;
        // the cells, left
        // more than 8 cells (Dyno's 13): two columns, and a cell's sensor from a list of all (the page keeps 30 places at most)
        const two = slots.length > 8, lw = two ? 900 : 568, per = two ? Math.ceil(slots.length / 2) : slots.length;
        const allSensors = () => sensors.LIST.filter((s) => s.id !== 'hvSoc' || h.phevSeen);
        const listFor = (sl, i) => {
            const now = h.slotSensor(lay, sl.id, slots);
            p.sheet({
                key: 'slot', title: L('CELL {0}: PICK A SENSOR', i + 1), value: now ? now.id : null,
                options: allSensors().map((sn) => [sn.id, PT.catName(sn.cat) + ' · ' + PT.sensorName(sn)]),
                set: (id) => { h.setSlot(lay, sl.id, id); p.kick(); },
            });
        };
        const sw = two ? (lw - 8) / 2 : lw, rh = two ? 52 : 56, pitch = rh + (two ? 6 : 4);
        slots.forEach((sl, i) => {
            const x = X + (two && i >= per ? sw + 8 : 0), y = 124 + (i % per) * pitch;
            const sel = sl.id === v.slot, sn = h.slotSensor(lay, sl.id, slots);
            p.glass(cv, x, y, sw, rh, sel);
            cv.circle(x + 24, y + rh / 2, 15, sel ? C.blue : A(C.blue, 0.7));
            p.tx(cv, String(i + 1), x + 24, y + rh / 2 + 7, 20, '#ffffff', { align: 'center', font: 'bold' });
            const val = sensorText(h, sn), vw = two ? 72 : 120;
            p.tx(cv, sn ? PT.sensorName(sn) : '--', x + 48, y + (two ? 23 : 25), two ? 20 : 24, '#ffffff', { font: two ? 'label' : 'bold', maxW: sw - 48 - vw - 8 });
            p.tx(cv, PT.where(sl.where || ''), x + 48, y + rh - 8, 20, C.dim, { maxW: sw - 48 - vw - 8 });
            p.tx(cv, val, x + sw - 12, y + rh / 2 + 8, two ? 20 : 24, C.live, { align: 'right', font: 'bold', maxW: vw });
            cv.target(x, y, sw, rh, () => { v.slot = sl.id; if (sn) v.cat = sn.cat; if (two) listFor(sl, i); p.kick(); }, 'slot:' + sl.id, 14);
        });
        // not in the chips' row: under the cells when there is room, else at the panel's foot
        const under = 124 + per * pitch + 8;
        if (!resetAt && under + 52 <= bottom - 12) resetAt = [X, under];
        // the sensors for the cell picked, right
        const px = X + lw + 16, pw = X1 - px, py = 124, ph = bottom - 12 - py;
        S.card(cv, px, py, pw, ph, false);
        const n = slots.findIndex((s) => s.id === v.slot) + 1, cur = h.slotSensor(lay, v.slot, slots);
        if (!two) p.label(cv, px + 20, py + 34, L('CELL {0}: PICK A SENSOR', n), pw - 40);
        if (two) {
            // the narrow panel beside two columns of cells: the cell's sensor, and how to change it
            let ty = py + 34;
            p.wrap(cv, L('CELL {0}: PICK A SENSOR', n), 20, pw - 100, 'bold').forEach((s) => { p.label(cv, px + 20, ty, s, pw - 40); ty += 28; });
            p.tx(cv, cur ? PT.sensorName(cur) : '--', px + 20, ty + 22, 24, '#ffffff', { font: 'bold', maxW: pw - 40 });
            p.tx(cv, sensorText(h, cur), px + 20, ty + 56, 24, C.live, { font: 'bold', maxW: pw - 40 });
            p.note(cv, px + 20, ty + 100, L('Press a cell to pick its sensor from the list.'), pw - 40);
            if (!resetAt) resetAt = [px + pw - 16 - rw, py + ph - 60];
            p.button(cv, resetAt[0], resetAt[1], rw, 52, rt, reset, 'slots:reset', { size: 22 });
            return;
        }
        if (!v.cat || sensors.CATS.indexOf(v.cat) < 0) v.cat = cur ? cur.cat : sensors.CATS[0];
        // the groups: one row, or two when they don't fit
        const items = sensors.CATS.map((c) => ({ text: PT.catName(c), on: c === v.cat, run: () => { v.cat = c; p.kick(); }, key: 'cat:' + c }));
        const widths = items.map((it) => cv.textWidth(it.text, 20, { font: 'bold', literal: true }) + 28);
        const fits = widths.reduce((a, b) => a + b + 8, 0) - 8 <= pw - 32;
        let ly;
        if (fits) { p.chips(cv, px + 16, py + 42, items, { gap: 8, size: 20, pad: 28 }); ly = py + 104; }
        else { p.chips(cv, px + 16, py + 42, items.slice(0, 3), { gap: 8, size: 20, pad: 28 }); p.chips(cv, px + 16, py + 98, items.slice(3), { gap: 8, size: 20, pad: 28 }); ly = py + 160; }
        if (!resetAt) resetAt = [px + pw - 16 - rw, py + ph - 60];
        const listEnd = resetAt[1] > py && resetAt[0] > px ? resetAt[1] - 4 : py + ph - 4;
        const list = sensors.LIST.filter((s) => s.cat === v.cat && (s.id !== 'hvSoc' || h.phevSeen || (cur && cur.id === 'hvSoc')));
        const pick = (sn) => () => { h.setSlot(lay, v.slot, sn.id); p.kick(); };
        if (v.cat === 'Tyres') {
            // pressure or temperature (two chips), then the four wheels as on the car: 6 places, not 8 (a theme with 7
            // cells stays within 30)
            if (v.tyre !== 'P' && v.tyre !== 'T') v.tyre = cur && /^tyreT/.test(cur.id) ? 'T' : 'P';
            p.chips(cv, px + 16, ly - 4, [['P', L('Tyre pressure')], ['T', L('Tyre temperature')]].map((k) => ({
                text: k[1], on: v.tyre === k[0], run: () => { v.tyre = k[0]; p.kick(); }, key: 'tyre:' + k[0],
            })), { gap: 8, size: 20, pad: 28 });
            const cw = (pw - 40) / 2;
            const pos = [['FL', L('front left')], ['FR', L('front right')], ['RL', L('rear left')], ['RR', L('rear right')]];
            pos.forEach((ps, i) => {
                const sn = sensors.get('tyre' + v.tyre + ps[0]);
                if (!sn) return;
                const x = px + 16 + (i % 2) * (cw + 8), y = ly + 64 + Math.floor(i / 2) * 64, sel = cur && cur.id === sn.id;
                if (sel) cv.roundRect(x, y, cw, 56, 10, A(C.blue, 0.35)); else p.glass(cv, x, y, cw, 56, false);
                p.tx(cv, ps[1].charAt(0).toUpperCase() + ps[1].slice(1), x + 14, y + 36, 22, sel ? '#ffffff' : C.text, { font: sel ? 'bold' : 'label', maxW: cw - 110 });
                p.tx(cv, sensorText(h, sn), x + cw - 12, y + 36, 22, sel ? '#ffffff' : C.dim, { align: 'right', maxW: 90 });
                cv.target(x, y, cw, 56, pick(sn), 'sensor:' + sn.id, 10);
            });
        } else {
            // a group longer than the rows that fit (Engine has 13 since 0.27.0) goes in pages: the rows less one, and
            // a last row for the next page (from the last, back to the first); the page with the cell's sensor opens
            // first. Keeps the view within 30 places (Track's 6 cells: 6 rows; GT3's 7: 4).
            const fit = Math.max(2, Math.floor((listEnd + 2 - ly - 52) / 52) + 1);
            const per = list.length > fit ? fit - 1 : list.length, pages = Math.max(1, Math.ceil(list.length / per));
            const pkey = v.slot + '|' + v.cat;
            if (v.spageKey !== pkey) {
                v.spageKey = pkey;
                const at = cur ? list.findIndex((sn) => sn.id === cur.id) : -1;
                v.spage = at >= 0 ? Math.floor(at / per) : 0;
            }
            if (!(v.spage >= 0 && v.spage < pages)) v.spage = 0;
            const shown = list.slice(v.spage * per, v.spage * per + per), rows = shown.length + (pages > 1 ? 1 : 0);
            const pitch2 = Math.max(52, Math.min(56, Math.floor((listEnd - ly) / Math.max(1, rows))));
            shown.forEach((sn, i) => {
                const y = ly + i * pitch2, sel = cur && cur.id === sn.id;
                if (y + 52 > listEnd + 2) return;
                if (sel) cv.roundRect(px + 10, y, pw - 20, 52, 10, A(C.blue, 0.35));
                else if (i) cv.fillRect(px + 20, y - 1, pw - 40, 1, C.line);
                p.tx(cv, PT.sensorName(sn), px + 24, y + 34, 24, sel ? '#ffffff' : C.text, { font: sel ? 'bold' : 'label', maxW: pw - 190 });
                p.tx(cv, sensorText(h, sn), px + pw - 24, y + 34, 22, sel ? '#ffffff' : C.dim, { align: 'right', maxW: 130 });
                cv.target(px + 10, y, pw - 20, 52, pick(sn), 'sensor:' + sn.id, 10);
            });
            if (pages > 1) {
                const y = ly + shown.length * pitch2, last = v.spage === pages - 1;
                cv.fillRect(px + 20, y - 1, pw - 40, 1, C.line);
                p.tx(cv, last ? L('Back to the start') : L('More sensors'), px + 24, y + 34, 24, C.blueHi, { font: 'bold', maxW: pw - 190 });
                p.tx(cv, (v.spage + 1) + ' / ' + pages, px + pw - 48, y + 34, 22, C.dim, { align: 'right', maxW: 110 });
                chevron(cv, px + pw - 30, y + 26, C.blueHi);
                cv.target(px + 10, y, pw - 20, 52, () => { v.spage = last ? 0 : v.spage + 1; p.kick(); }, 'sensors:more', 10);
            }
        }
        p.button(cv, resetAt[0], resetAt[1], rw, 52, rt, reset, 'slots:reset', { size: 22 });
    },
};
/** A sensor's live value with its unit ("3 250", "92 °C"). */
function sensorText(h, sn) {
    if (!sn) return '--';
    const u = h.sensorUnit ? h.sensorUnit(sn) : '', v = h.sensorValue ? h.sensorValue(sn) : '--';
    let unit = '';
    if (u) unit = sn.suffix && u.charAt(0) === '°' ? u : ' ' + u.toLowerCase().replace(/^°/, '°');
    unit = unit.replace(/ bar$/, ' ' + L('bar')).replace(/ km\/h$/, ' ' + L('km/h')).replace(/ km$/, ' ' + L('km')).replace(/ kw$/, ' ' + L('kW'))
        .replace(/ hp$/, ' ' + L('hp')).replace(/ nm$/, ' ' + L('Nm')).replace(/ mi$/, ' ' + L('mi'));
    const num = /^-?\d+(\.\d+)?$/.test(String(v)) && String(v).indexOf('.') >= 0 ? PT.num(Number(v), String(v).split('.')[1].length) : /^-?\d{4,}$/.test(String(v)) ? PT.int(v) : String(v);
    // the 0.27.0 sensors' units, as the page writes them: litres, volts, rpm ("1,2 л", "14,2 В", "6 500 об/мин")
    if (unit === ' l') return L('{0} L', num);
    if (unit === ' v') return L('{0} V', num);
    if (unit === ' rpm') return L('{0} rpm', num);
    return num + unit;
}

/* ---------------- P3 Cluster look, and the Badge view ---------------- */
const clusterLook = {
    title: () => L('Cluster look'),
    hint: () => L('What shows on the cluster around the theme.'),
    draw(p, cv) {
        const e = p.E.cluster;
        if (!e || !e.hud) return;
        const cw = (BW - 24) / 2, rx = X + cw + 24;
        let y = 56;
        const model = p.get(e, 'badge'), shown = badges.text(model, p.get(e, 'badgeBMW') === true);
        y = p.pickRow(cv, X, y, cw, L('Badge'), shown || L('none'), () => p.open({ v: 'badge' }), 'open:badge');
        // 0.36: the map's rows («Карта в теме», «Карта ночью», «Карта ›») live in «Карта» alone (page_map.js), the main
        // screen's card opens it; here only where its window is
        y = p.note(cv, X, y + 10, L('The map window is in themes: {0}.', names(p, e, layoutsWith(p, e, 'map'))), cw);
        p.note(cv, X, y + 6, L('The map itself: the Map card on the main screen.'), cw);
        // right: what else the theme draws
        let ry = 56;
        const tog = (key, text, val, set) => { ry = p.toggleRow(cv, rx, ry, cw, text, val, set, 'set:' + key); };
        const dim = p.get(e, 'nightDim') !== 'off';
        if (p.item(e, 'nightDim')) tog('nightDim', L('Darker at night'), dim, () => p.set(e, 'nightDim', dim ? 'off' : 'auto'));
        const bool = (k, text) => { if (p.item(e, k)) { const on = p.get(e, k) === true; tog(k, text, on, () => p.set(e, k, !on)); } };
        bool('showBoost', L('Show boost'));
        bool('bmwAlerts', L('BMW warnings inside the theme'));
        if (p.item(e, 'bmwAlerts')) ry = p.note(cv, rx + 4, ry + 16, L('The car\'s messages are drawn in the theme\'s style.'), cw - 8) - 4;
        bool('keepStrip', L('Keep BMW\'s bottom strip clear'));
        const hh = p.E.hud && p.E.hud.hud, f = hh && hh.size && hh.size[0] === 480 && hh.size[1] === 240;
        if (!f) bool('cameraNotch', L('Room for the driver camera'));
        const hol = p.sget('holiday');
        ry = p.pickRow(cv, rx, ry, cw, L('Holiday look'), holidayLabel(hol), () => p.pick({
            title: L('Holiday look'), options: HOLIDAY().map((o) => [o[0], o[1]]), value: hol, set: (x) => p.sset('holiday', x),
        }), 'set:holiday');
    },
};
const HOLIDAY = () => [['auto', L('Auto, by the date')], ['off', L('Off')], ['xmas', L('Christmas')], ['thanks', L('Thanksgiving')], ['newyear', L('New Year')], ['july4', L('Fourth of July')]];
function holidayLabel(v) { const o = HOLIDAY().find((x) => x[0] === v); return o ? o[1] : String(v); }

const badge = {
    title: () => L('Badge'),
    hint: () => '',
    draw(p, cv, v) {
        const e = p.E.cluster;
        if (!e || !e.hud) return;
        const model = p.get(e, 'badge'), lw = 820;
        const series = v.series || badges.seriesOf(model) || '1';
        p.label(cv, X, 76, L('SERIES'), lw);
        p.chips(cv, X, 88, badges.SERIES.map((s) => ({ text: s[0], on: s[0] === series, run: () => { v.series = s[0]; p.kick(); }, key: 'series:' + s[0] })), { gap: 6, minW: 56 });
        p.label(cv, X, 170, L('MODEL'), lw);
        const list = (badges.SERIES.find((s) => s[0] === series) || [null, []])[1];
        const cw = (lw - 24) / 3;
        list.forEach((m, i) => {
            const x = X + (i % 3) * (cw + 12), y = 182 + Math.floor(i / 3) * 62, sel = m === model;
            p.glass(cv, x, y, cw, 56, sel);
            p.tx(cv, m, x + 18, y + 36, 24, sel ? '#ffffff' : C.text, { font: sel ? 'bold' : 'label', maxW: cw - 60 });
            if (sel) checkMark(cv, x + cw - 28, y + 28, '#ffffff');
            cv.target(x, y, cw, 56, () => p.set(e, 'badge', m), 'badge:' + m, 14);
        });
        // right: what shows, the lettering, none, where
        const rx = X + lw + 24, rw = X1 - rx, shown = badges.text(model, p.get(e, 'badgeBMW') === true);
        p.label(cv, rx, 76, L('SHOWN ON THE CLUSTER'), rw);
        // the cluster's own black, flat, with a card's hairline
        cv.roundRect(rx, 88, rw, 110, 16, '#000000');
        cv.strokeRoundRect(rx, 88, rw, 110, 16, 1, C.border);
        p.tx(cv, shown || L('No badge'), rx + rw / 2, 156, shown ? 34 : 24, shown ? '#ffffff' : C.dim, { align: 'center', font: 'bold', maxW: rw - 24 });
        let y = 210;
        const lett = p.get(e, 'badgeBMW') === true;
        y = p.toggleRow(cv, rx, y, rw, L('BMW lettering before the model'), lett, () => p.set(e, 'badgeBMW', !lett), 'set:badgeBMW');
        p.glass(cv, rx, y, rw, 64, model === 'none');
        p.tx(cv, L('No badge'), rx + 20, y + 40, 24, C.text, { maxW: rw - 60 });
        if (model === 'none') checkMark(cv, rx + rw - 28, y + 32, '#ffffff');
        cv.target(rx, y, rw, 64, () => p.set(e, 'badge', 'none'), 'badge:none', 14);
        y += 100;
        y = p.note(cv, rx, y, L('Written in the theme\'s font.'), rw);
        // where each theme writes it (its layout's {{badge}} text)
        const groups = {};
        layoutsWith(p, e, 'badge').forEach((n) => {
            const place = badgePlace(e, n);
            if (place) (groups[place] = groups[place] || []).push(p.themeName(e, n));
        });
        Object.keys(groups).forEach((pl) => { y = p.note(cv, rx, y + 4, L('{0}: {1}', groups[pl].join(', '), PLACE()[pl]), rw); });
    },
};
const PLACE = () => ({ tl: L('top left'), tc: L('top centre'), tr: L('top right'), bl: L('bottom left'), bc: L('bottom centre'), br: L('bottom right') });
function badgePlace(e, name) {
    try {
        const l = e.hud.layouts.load(name), w = l.widgets.find((x) => /\{\{badge\}\}/.test(String(x.text || '')));
        if (!w) return null;
        const cx = w.align === 'center' ? w.x + (w.w || 0) / 2 : w.x, cy = w.y + (w.h || 0) / 2;
        return (cy < 360 ? 't' : 'b') + (cx < 640 ? 'l' : cx > 1280 ? 'r' : 'c');
    } catch (err) { return null; }
}
const checkMark = S.check, chevron = S.chevronSmall;      // ✓ and the small › (page_style.js)

/* ---------------- P4 HUD look ---------------- */
const COLOURS = () => [
    [0, L('Auto: classic by day, night colours at night'), 'auto', 'classic'],
    [1, L('Auto: M colours by day, night colours at night'), 'auto', 'm'],
    [2, L('Always classic'), 'classic', null],
    [3, L('Always M colours'), 'm', null],
    [4, L('Always night colours'), 'night', null],
];
function colourNow(p, e) {
    const t = p.get(e, 'hudTheme');
    if (t === 'auto') return p.get(e, 'dayTheme') === 'm' ? 1 : 0;
    return t === 'm' ? 3 : t === 'night' ? 4 : 2;
}
const DIRECTIONS = () => [['route', L('While a route runs')], ['near', L('Only before a turn')], ['off', L('Off')]];
const hudLook = {
    title: () => L('HUD look'),
    hint: () => L('Colours and what the HUD shows.'),
    draw(p, cv) {
        const e = p.E.hud;
        if (!e || !e.hud) return;
        let y = 56;
        const cur = colourNow(p, e), opts = COLOURS();
        y = p.pickRow(cv, X, y, 980, L('Colours'), opts[cur][1], () => p.pick({
            title: L('Colours'), options: opts.map((o) => [o[0], o[1]]), value: cur,
            set: (i) => { const o = opts[i]; p.set(e, 'hudTheme', o[2]); if (o[3]) p.set(e, 'dayTheme', o[3]); },
        }), 'set:colours');
        y = p.note(cv, X, y + 22, L('The HUD is a projector: bright solid colours read best.'), BW) + 10;
        p.label(cv, X, y + 8, L('SHOW ON THE HUD'), BW);
        y += 22;
        const hw = (BW - 16) / 2;
        [['showClock', L('Clock')], ['showOil', L('Oil temperature')], ['showCoolant', L('Coolant temperature')], ['showBoost', L('Boost')]].forEach((t, i) => {
            if (!p.item(e, t[0])) return;
            const on = p.get(e, t[0]) === true;
            p.toggleRow(cv, X + (i % 2) * (hw + 16), y + Math.floor(i / 2) * 72, hw, t[1], on, () => p.set(e, t[0], !on), 'set:' + t[0]);
        });
        y += 152;
        if (p.item(e, 'navDirections')) {
            const d = p.get(e, 'navDirections'), list = DIRECTIONS(), o = list.find((x) => x[0] === d);
            y = p.pickRow(cv, X, y, 980, L('Turn directions'), o ? o[1] : String(d), () => p.pick({
                title: L('Turn directions'), options: list, value: d, set: (x) => p.set(e, 'navDirections', x),
            }), 'set:navDirections');
            // 0.28.0: BMW's event list first (proven with Apple Maps over CarPlay), else Maps on cluster's own turn
            p.note(cv, X, y + 22, L('BMW\'s guidance first, else Maps on cluster\'s own turn (Google Maps). Waze sends no turns.'), BW);
        }
    },
};

/* ---------------- P5 HUD position (the F40 rework's geometry, unchanged: docs/F_SERIES_HUD.md 9) ---------------- */
const position = {
    title: () => L('HUD position'),
    hint: (p) => {
        const h = p.E.hud && p.E.hud.hud, pi = h && h.placeInfo ? h.placeInfo() : null;
        const size = (pi && pi.size) || [800, 480], design = (pi && pi.design) || [800, 480];
        const other = size[0] !== design[0] || size[1] !== design[1];
        return [L('Dashed: the part of the HUD you can see (roughly).')].concat(other ? [L('Grey: BMW\'s icons, always on top.')] : [], [L('Each press moves the HUD at once.')]).join(' ');
    },
    /**
     * The whole HUD on black, the part seen through the windshield dashed, the layout where it sits now; the move pad and
     * the size. The frame is the HUD's real size from cluster-render's hello (an F-series HUD: 480x240, its window and
     * BMW's own items over ours estimated until a photo), fitted into the same box as the 800x480 one.
     */
    draw(p, cv, v, bottom) {
        const e = p.E.hud, hud = e && e.hud;
        if (!hud) return;
        const CX = X, CR = X1;
        const shown = hud.activeName || 'off', pi = hud.placeInfo();
        const size = pi.size || [800, 480], design = pi.design || [800, 480], W = size[0], H = size[1];
        const other = W !== design[0] || H !== design[1], key = W + 'x' + H;
        const k0 = Math.min(0.9, (bottom - 96) / 480), k = Math.min(800 * k0 / W, 480 * k0 / H);
        const bw = W * k, bh = H * k, bx = CX, by = 84;
        S.card(cv, bx - 10, by - 10, bw + 20, bh + 20, false);
        cv.roundRect(bx, by, bw, bh, 10, '#000000');
        // the layout's box centre (target px), its scale and the move applied: a target point P shows at c + s (P - c) + t
        const b = pi.box, cx = b.w ? b.x + b.w / 2 : W / 2, cy = b.h ? b.y + b.h / 2 : H / 2, s = pi.scale;
        const sized = shown !== 'off' && other && previews.get(shown + '@' + key, 'full', hud.target);
        const pic = sized || (shown !== 'off' && (!other || pi.source === 'fit') && previews.get(shown, 'full', hud.target));
        const plan = other && !sized && pi.source === 'fit' && hud.fitPlan;
        if (pic) {
            // the picture is the whole HUD (the design one for a fitted layout, mapped through the fit: P = o + k u),
            // the layout unmoved: move it, and scale it about the layout's centre
            const fk = plan ? plan.k : 1, ox = plan ? plan.ox : 0, oy = plan ? plan.oy : 0, pw = plan ? design[0] : W, ph = plan ? design[1] : H;
            cv.clip(bx, by, bw, bh);
            cv.image(pic.id, bx + (cx + s * (ox - cx) + pi.x) * k, by + (cy + s * (oy - cy) + pi.y) * k, pw * fk * k * s, ph * fk * k * s);
            cv.noclip();
        } else if (shown !== 'off' && other && hud.placed && hud.placed.length) {
            // a hand-made layout before its picture exists: the outlines of its layers where they sit
            cv.clip(bx, by, bw, bh);
            hud.placed.forEach((l) => {
                const x = cx + s * (l.x - cx) + pi.x, y = cy + s * (l.y - cy) + pi.y;
                cv.strokeRoundRect(bx + x * k, by + y * k, Math.max(2, l.w * s * k), Math.max(2, l.h * s * k), 3, 1, A(C.text, 0.55));
            });
            cv.noclip();
        } else p.tx(cv, shown === 'off' ? PT.themeName('hud', 'off') : p.themeName(e, shown), bx + bw / 2, by + bh / 2 + 8, 22, C.dim, { align: 'center', maxW: bw - 20 });
        // BMW's own items drawn over ours (the F-series HUD's gear letter, speed-limit sign and speed): dim grey boxes
        if (other) {
            (pi.bmw || []).forEach((it) => {
                const q = it.box;
                cv.fillRect(bx + q[0] * k, by + q[1] * k, (q[2] - q[0]) * k, (q[3] - q[1]) * k, '#8a8f9840');
                cv.strokeRoundRect(bx + q[0] * k, by + q[1] * k, (q[2] - q[0]) * k, (q[3] - q[1]) * k, 3, 1, '#8a8f98a0');
            });
            const col = pi.column;
            if (col && (pi.bmw || []).length) p.tx(cv, 'BMW', bx + (col[0] + col[2]) / 2 * k, by + col[3] * k + 22, 20, C.dim, { align: 'center', font: 'bold' });
        }
        const win = pi.window || visible.HUD_WINDOW;
        dashed(cv, bx + win.x * k, by + win.y * k, win.w * k, win.h * k, A(C.blueHi, 0.9));
        cv.strokeRoundRect(bx, by, bw, bh, 10, 1, '#ffffff14');
        // the pad (where it is beside the 800x480 frame, whatever the HUD's size)
        const rx = bx + 800 * k0 + 60, pad = 84, gap = 10, mx = rx + pad + gap, my = by + 40;
        p.label(cv, rx, my - 14, L('MOVE'), CR - rx);
        const clamp = (k2, val) => { const st = (p.item(e, k2) || {}).steps || [val]; return st.reduce((a, c) => (Math.abs(c - val) < Math.abs(a - val) ? c : a), st[0]); };
        const step = (dx, dy) => () => {
            if (dx) p.set(e, 'hudX', clamp('hudX', (p.get(e, 'hudX') || 0) + dx));
            if (dy) p.set(e, 'hudY', clamp('hudY', (p.get(e, 'hudY') || 0) + dy));
        };
        padBtn(p, cv, mx, my, pad, 'up', step(0, -10), 'move:up');
        padBtn(p, cv, rx, my + pad + gap, pad, 'left', step(-10, 0), 'move:left');
        padBtn(p, cv, mx, my + pad + gap, pad, 'centre', () => { p.set(e, 'hudX', 0); p.set(e, 'hudY', 0); }, 'move:centre');
        padBtn(p, cv, mx + pad + gap, my + pad + gap, pad, 'right', step(10, 0), 'move:right');
        padBtn(p, cv, mx, my + 2 * (pad + gap), pad, 'down', step(0, 10), 'move:down');
        const sy = my + 3 * (pad + gap) + 16, w = CR - rx;
        if (p.item(e, 'hudScale')) {
            const st = p.item(e, 'hudScale').steps || [], sc = p.get(e, 'hudScale'), i = st.indexOf(sc);
            p.stepRow(cv, rx, sy, w, L('Size'), sc + ' %', i > 0 ? () => p.set(e, 'hudScale', st[i - 1]) : null,
                i >= 0 && i < st.length - 1 ? () => p.set(e, 'hudScale', st[i + 1]) : null, 'hudScale');
        }
        // the move in steps of 10 px of the setting ("3 right, 2 up"); the pixels are in the developer details
        const sx = Math.round((pi.setX || 0) / 10), syy = Math.round((pi.setY || 0) / 10), parts = [];
        if (sx) parts.push(L(sx > 0 ? '{0} right' : '{0} left', Math.abs(sx)));
        if (syy) parts.push(L(syy > 0 ? '{0} down' : '{0} up', Math.abs(syy)));
        p.tx(cv, parts.length ? L('Moved: {0}', parts.join(', ')) : L('Centred'), rx, sy + 98, 24, C.text, { maxW: w });
    },
};
function dashed(cv, x, y, w, h, c) {
    const d = 10, g = 7;
    for (let t = 0; t < w; t += d + g) { const l = Math.min(d, w - t); cv.fillRect(x + t, y, l, 2, c); cv.fillRect(x + t, y + h - 2, l, 2, c); }
    for (let t = 0; t < h; t += d + g) { const l = Math.min(d, h - t); cv.fillRect(x, y + t, 2, l, c); cv.fillRect(x + w - 2, y + t, 2, l, c); }
}
function padBtn(p, cv, x, y, s, what, run, key) {
    S.card(cv, x, y, s, s, false);
    const cx = x + s / 2, cy = y + s / 2, a = 13, c = '#ffffff';
    if (what === 'up') cv.quad([[cx, cy - a], [cx + a, cy + a * 0.7], [cx, cy + a * 0.7], [cx - a, cy + a * 0.7]], c);
    else if (what === 'down') cv.quad([[cx, cy + a], [cx - a, cy - a * 0.7], [cx, cy - a * 0.7], [cx + a, cy - a * 0.7]], c);
    else if (what === 'left') cv.quad([[cx - a, cy], [cx + a * 0.7, cy - a], [cx + a * 0.7, cy], [cx + a * 0.7, cy + a]], c);
    else if (what === 'right') cv.quad([[cx + a, cy], [cx - a * 0.7, cy + a], [cx - a * 0.7, cy], [cx - a * 0.7, cy - a]], c);
    else p.tx(cv, L('Centre'), cx, cy + 7, 20, C.blueHi, { align: 'center', font: 'bold', maxW: s - 6, min: 20 });
    cv.target(x, y, s, s, run, key, 16);
}

/* ---------------- P6 Warnings and lights ---------------- */
const CUE = () => [['countin', L('early, by how fast the revs climb')], ['rpm', L('as a bar by rpm')]];
const alerts = {
    title: () => L('Warnings and lights'),
    hint: () => L('When the theme gives a signal.'),
    draw(p, cv) {
        const cw = (BW - 24) / 2, rx = X + cw + 24;
        // left: the limits
        p.label(cv, X, 78, L('FLASH RED ABOVE'), cw);
        let y = 92;
        [['warnOil', L('Oil')], ['warnCoolant', L('Coolant')], ['warnBoost', L('Boost')]].forEach((t) => {
            if (!p.sitem(t[0])) return;
            const st = stepper(p, t[0]);
            y = p.stepRow(cv, X, y, cw, t[1], warnText(p, t[0], p.sget(t[0])), st.down, st.up, t[0]);
        });
        if (p.sitem('smartTemps')) {
            const on = p.sget('smartTemps') === true;
            y = p.toggleRow(cv, X, y + 8, cw, L('Temperatures only when they matter'), on, () => p.sset('smartTemps', !on), 'set:smartTemps');
            p.note(cv, X, y + 22, L('Normal temperatures hide; cold and hot ones always show.'), cw);
        }
        // right: the shift lights
        p.label(cv, rx, 78, L('SHIFT LIGHTS'), cw);
        let ry = 92;
        if (p.sitem('shiftCue')) {
            const cue = p.sget('shiftCue'), list = CUE(), o = list.find((x) => x[0] === cue);
            ry = p.pickRow(cv, rx, ry, cw, L('How they light'), o ? o[1] : String(cue), () => p.pick({ title: L('How they light'), options: list, value: cue, set: (x) => p.sset('shiftCue', x) }), 'set:shiftCue');
        }
        if (p.sitem('redline')) {
            const r = p.sget('redline');
            ry = p.pickRow(cv, rx, ry, cw, L('Cut-off'), rpm(r), () => p.pick({ title: L('Cut-off'), options: (p.sitem('redline').steps || []).map((x) => [x, rpm(x)]), value: r, set: (x) => p.sset('redline', x) }), 'set:redline');
        }
        if (p.sitem('shiftBefore')) {
            const sb = p.sget('shiftBefore'), txt = (x) => (x ? rpm(x) : L('at the cut-off'));
            ry = p.pickRow(cv, rx, ry, cw, L('Light up earlier by'), txt(sb), () => p.pick({ title: L('Light up earlier by'), options: (p.sitem('shiftBefore').steps || []).map((x) => [x, txt(x)]), value: sb, set: (x) => p.sset('shiftBefore', x) }), 'set:shiftBefore');
        }
        if (p.sitem('coldGuard')) {
            const on = p.sget('coldGuard') === true;
            ry = p.toggleRow(cv, rx, ry, cw, L('Protect a cold engine'), on, () => p.sset('coldGuard', !on), 'set:coldGuard');
            ry = p.note(cv, rx, ry + 18, L('Only a hint: on a cold engine the lights come on earlier.'), cw) - 4;
        }
        // the lights' test: every display that draws them
        const live = p.live.filter((e) => e.hud.testShift);
        const testing = live.some((e) => e.hud.shiftTesting && e.hud.shiftTesting());
        const moving = live.some((e) => e.hud._moving && e.hud._moving());
        const bt = testing ? L('Testing…') : moving ? L('Stop first') : L('Test the lights · 4 s');
        p.button(cv, rx, ry + 4, 320, 64, bt, () => {
            let any = false;
            live.forEach((e) => { if (e.hud.testShift()) any = true; });
            if (any) { p.kick(); setTimeout(() => p.kick(), 4200); }
        }, 'test:shift', { primary: true, disabled: testing || moving });
        const hh = p.E.hud && p.E.hud.hud;
        if (hh && hh.size && hh.size[0] === 480 && hh.size[1] === 240) p.note(cv, rx, ry + 100, L('Check the cut-off against the stock rev counter.'), cw);
    },
};

/* ---------------- P7 G-meter ---------------- */
const gmeter = {
    title: () => L('G-meter'),
    hint: () => '',
    draw(p, cv, v, bottom) {
        const src = (p.E.cluster && p.E.cluster.hud) || (p.E.hud && p.E.hud.hud);
        const g = src && src.gState ? src.gState() : null, lw = 820, hw = (lw - 12) / 2;
        let y = 56;
        // 0.34.0: Track's G-ball (the cluster's own c_gBall): 0.36.0 SPORT and SPORT+ / any SPORT / always / never, and a note on what happens now
        const ce = p.E.cluster && p.E.cluster.hud && p.item(p.E.cluster, 'gBall') ? p.E.cluster : null;
        if (ce) {
            const cur = p.get(ce, 'gBall');
            p.glass(cv, X, y, lw, 68, false);
            p.tx(cv, L('G-ball'), X + 20, y + 42, 24, C.text, { maxW: 210 });
            // 0.36.0: four chips in the 580 px right of the name (pad 28: «SPORT и SPORT+ · любой SPORT · всегда · никогда» 564 px)
            p.chips(cv, X + 240, y + 8, [['sportplus', L('SPORT and SPORT+')], ['sport', L('any SPORT')], ['always', L('always')], ['never', L('never')]].map((o) => (
                { text: o[1], on: o[0] === cur, run: () => p.set(ce, 'gBall', o[0]), key: 'opt:gBall:' + o[0] })), { gap: 8, pad: 28 });
            y = p.note(cv, X, 150, gBallNote(p, ce), lw, { lines: 2 }) - 14;
        }
        // the scale and the trail: a list each, side by side (room for the G-ball's row)
        const pickOf = (key, text, fmt) => {
            const s = p.sitem(key);
            if (!s) return;
            const cur = p.sget(key), at = key === 'gRange' ? X : X + hw + 12;
            p.pickRow(cv, at, y, hw, text, fmt(cur), () => p.pick({ title: text, options: (s.options || []).map((o) => [o[0], fmt(o[0])]), value: cur,
                set: (x) => p.sset(key, x) }), 'set:' + key);
        };
        pickOf('gRange', L('Scale'), (x) => PT.num(x, 1) + ' g');
        pickOf('gTrail', L('Trail'), (x) => (x ? L('{0} s', x) : L('off')));
        y += 72;
        const lat = p.sget('gFlipLat') === true, lon = p.sget('gFlipLong') === true;
        p.toggleRow(cv, X, y, hw, L('Swap left and right'), lat, () => p.sset('gFlipLat', !lat), 'set:gFlipLat');
        y = p.toggleRow(cv, X + hw + 12, y, hw, L('Braking on top'), lon, () => p.sset('gFlipLong', !lon), 'set:gFlipLong');
        // the bests this drive (the car's left / right: gFlipLat turns its sign round)
        // (Reset in the card's top right: the five figures get the whole width, "Торможение" needs it)
        p.glass(cv, X, y, lw, 150, false);
        p.label(cv, X + 20, y + 36, L('BEST OF THIS DRIVE, g'), lw - 240);
        const b = g ? g.best : null;
        const cols = [[L('Left'), b && (lat ? b.right : b.left)], [L('Right'), b && (lat ? b.left : b.right)], [L('Accel'), b && b.accel], [L('Braking'), b && b.brake], [L('Peak'), b && b.total]];
        const pitch = (lw - 40) / cols.length;
        cols.forEach((c, i) => {
            const x = X + 20 + i * pitch;
            p.tx(cv, c[1] > 0 ? PT.num(c[1], 2) : '--', x, y + 98, 28, i === 4 ? '#ffffff' : C.text, { font: 'bold', maxW: pitch - 12 });
            p.tx(cv, c[0], x, y + 130, 20, C.dim, { maxW: pitch - 12 });
        });
        p.button(cv, X + lw - 16 - 180, y + 10, 180, 56, L('Reset'), () => { p.live.forEach((e) => { if (e.hud.resetG) e.hud.resetG(); }); p.kick(); }, 'g:reset');
        // right: the meter as the layout draws it, live
        const rx = X + lw + 30, rw = X1 - rx, r = Math.min(rw / 2 - 30, (bottom - 150) / 2), cx = rx + rw / 2, cy = 96 + r;
        p.label(cv, rx, 78, L('NOW'), rw);
        if (g) gPreview(p, cv, cx, cy, r, g);
        const now = g && g.live ? PT.num(Math.sqrt(g.x * g.x + g.y * g.y), 2) + ' g' : L('no data');
        p.tx(cv, now, cx, cy + r + 40, 24, g && g.live ? C.text : C.dim, { align: 'center', font: 'bold', maxW: rw });
    },
};
/**
 * 0.34.0: the G-ball's note (the cluster's engine, hud.js gBallState()): the first that holds of never, always out of
 * Track, always, the theme not Track (0.36.0: with the car in a SPORT, the theme for that mode by its name, so SPORT
 * INDIVIDUAL's own theme counts; else SPORT's), a mode the car sends that we don't know, no mode from the car yet;
 * 0.36.0: SPORT INDIVIDUAL under «SPORT и SPORT+» (no ball, and how to have it), a SPORT with the ball (its name: SPORT
 * PLUS, SPORT INDIVIDUAL under «любой SPORT»), else the mode now by its name (the car's, not the demo's) and where the ball shows.
 */
function gBallNote(p, ce) {
    const st = ce.hud.gBallState ? ce.hud.gBallState() : null;
    if (!st) return '';
    if (st.set === 'never') return L('Track as before: music or the trip.');
    if (st.set === 'always' && st.theme !== 'track') return L('The ball is only in the Track theme. Now: {0}.', p.themeName(ce, st.theme || 'off'));
    if (st.set === 'always') return L('The ball is in Track always, instead of music and the trip.');
    const name = st.name || (st.mode === 'eco' ? 'ECO PRO' : st.mode === 'sport' ? 'SPORT' : 'COMFORT');
    const sportNow = st.mode === 'sport', theme = sportNow ? st.modeTheme : st.sportTheme;     // a mode in gBallState only once the car said it
    if (theme !== 'track') return L('In {0} your theme is {1}: the ball is only in Track.', sportNow ? name : 'SPORT', p.themeName(ce, theme || 'off'));
    if (!st.seen && st.raw) return L('The car sends a drive mode we do not know. If there is no ball in SPORT, pick "always".');
    if (!st.seen) return L('The car has not said its drive mode yet. If there is no ball in SPORT, pick "always".');
    if (st.mode === 'sport' && st.set === 'sportplus' && st.variant === 'individual') return L('{0} now: no ball, Track shows music or the trip. For the ball here too, pick "any SPORT".', name);
    if (st.mode === 'sport') return L('{0} now: the ball is in Track instead of music and the trip.', name);
    if (st.set === 'sportplus') return L('{0} now. The ball shows in Track in SPORT and SPORT+; if not, pick "always".', name);
    return L('{0} now. The ball shows in Track in SPORT; if not, pick "always".', name);
}
/** The page's copy of the G-meter shader (shaders.js gmeter): bezel, rings, envelope, trail, dot. */
function gPreview(p, cv, cx, cy, r, g) {
    const max = g.max, step = max > 1.2 ? 0.5 : 0.25, k = (r - 6) / max;
    const ring = (rr, w, c) => cv.arc(cx, cy, Math.max(0, rr - w / 2), rr + w / 2, 0, 360, c);
    ring(r - 1, 2.5, '#c3cad6');
    for (let x = step; x < max - 0.01; x += step) ring(x * k, 1, Math.abs(x / 0.5 - Math.round(x / 0.5)) < 0.01 ? '#ffffff55' : '#ffffff26');
    cv.line(cx - r + 8, cy, cx + r - 8, cy, 1, '#ffffff30');
    cv.line(cx, cy - r + 8, cx, cy + r - 8, 1, '#ffffff30');
    p.tx(cv, PT.num(max, 1) + ' g', cx + r * 0.72 + 4, cy - r * 0.72 - 2, 20, C.dim, {});
    const flipL = p.sget('gFlipLong') === true;
    // the words inside the bezel (at its widest a word must not reach the ring), on a dark plate over the inner rings
    const plate = (s, by) => { const w = cv.textWidth(s, 20, { font: 'bold', literal: true, spacing: 1.5 }) + 14; cv.roundRect(cx - w / 2, by - 19, w, 25, 6, '#080c13'); };
    plate(flipL ? L('ACCEL') : L('BRAKING'), cy + r - 32);
    plate(flipL ? L('BRAKING') : L('ACCEL'), cy - r + 44);
    p.tx(cv, flipL ? L('BRAKING') : L('ACCEL'), cx, cy - r + 44, 20, C.label, { align: 'center', font: 'bold', spacing: 1.5, maxW: r * 1.2 });
    p.tx(cv, flipL ? L('ACCEL') : L('BRAKING'), cx, cy + r - 32, 20, C.label, { align: 'center', font: 'bold', spacing: 1.5, maxW: r * 1.2 });
    p.tx(cv, L('L'), cx - r + 20, cy - 8, 20, C.label, { align: 'center', font: 'bold' });
    p.tx(cv, L('R'), cx + r - 20, cy - 8, 20, C.label, { align: 'center', font: 'bold' });
    const P = (x, y) => { const m = Math.sqrt(x * x + y * y), s = m > max ? max / m : 1; return [cx + x * s * k, cy + y * s * k]; };
    const n = g.env.length;
    for (let m = 0; m < n; m++) {
        const a = g.env[m], b = g.env[(m + 1) % n];
        if (!(a > 0.04 || b > 0.04)) continue;
        const t0 = m * 2 * Math.PI / n, t1 = (m + 1) * 2 * Math.PI / n;
        const p0 = P(Math.cos(t0) * a, -Math.sin(t0) * a), p1 = P(Math.cos(t1) * b, -Math.sin(t1) * b);
        cv.line(p0[0], p0[1], p1[0], p1[1], 2, '#eef2f8cc');
    }
    if (!g.live) return;
    const heat = (x) => (x >= 0.8 ? '#ff4b3e' : x >= 0.5 ? '#ffb028' : '#ffffff');
    const tot = Math.sqrt(g.x * g.x + g.y * g.y), pts = [[g.x, g.y]].concat(g.trail);
    for (let i = 0; i + 1 < pts.length; i++) {
        const a = P(pts[i][0], pts[i][1]), b = P(pts[i + 1][0], pts[i + 1][1]), f = i / 15;
        cv.line(a[0], a[1], b[0], b[1], 4 - 3 * f, A(heat(tot), 0.85 - 0.75 * f));
    }
    const d = P(g.x, g.y), c = heat(tot);
    cv.circle(d[0], d[1], 18, A(c, 0.25));
    cv.circle(d[0], d[1], 10, c);
}

/* ---------------- P8 Car and units ---------------- */
const car = {
    title: () => L('Car and units'),
    hint: () => '',
    draw(p, cv) {
        const cw = (BW - 24) / 2, rx = X + cw + 24;
        p.label(cv, X, 78, L('CAR'), cw);
        let y = 92;
        if (p.status.f40()) y = p.pickRow(cv, X, y, cw, L('Car: BMW M135i (F40), set it up'), '', () => p.status.askF40(), 'f40');
        if (p.sitem('tankLitres')) {
            const t = p.sget('tankLitres');
            y = p.pickRow(cv, X, y, cw, L('Tank'), L('{0} L', t), () => p.sheet({
                key: 'tankLitres', title: L('Tank'), value: t, options: (p.sitem('tankLitres').steps || []).map((x) => [x, L('{0} L', x)]), set: (x) => p.sset('tankLitres', x),
            }), 'set:tankLitres');
        }
        if (p.sitem('engineNm') && p.sitem('engineKw')) {
            // the engine's peaks: what torque and power in % count from (until the car sends its own %)
            const nm = p.sget('engineNm'), kw = p.sget('engineKw'), now = ENGINES.find((x) => x[1] === nm && x[2] === kw);
            const val = (a, b) => L('{0} Nm · {1} kW', a, b);
            y = p.pickRow(cv, X, y, cw, L('Engine'), val(nm, kw), () => p.pick({
                title: L('Engine'), value: now ? now[0] : null,
                options: ENGINES.map((x) => [x[0], x[3] + ' · ' + val(x[1], x[2])]),
                set: (k) => { const e = ENGINES.find((x) => x[0] === k); if (e) { p.sset('engineNm', e[1]); p.sset('engineKw', e[2]); } },
            }), 'set:engine');
            y = p.note(cv, X + 4, y + 20, L('For torque and power in %, while the car does not send its own.'), cw - 8) - 6;
        }
        if (p.sitem('autoStart')) {
            const on = p.sget('autoStart') !== false;
            y = p.toggleRow(cv, X, y, cw, L('Start with the car'), on, () => p.sset('autoStart', !on), 'set:autoStart');
        }
        if (p.ctx.settings.item && p.ctx.settings.item('uiLanguage')) {
            const ul = p.kget('uiLanguage'), list = [['auto', L('As in iDrive')], ['ru', 'Русский'], ['en', 'English']], o = list.find((x) => x[0] === ul);
            y = p.pickRow(cv, X, y, cw, L('Page language'), o ? o[1] : String(ul), () => p.pick({ title: L('Page language'), options: list, value: ul, set: (x) => p.kset('uiLanguage', x) }), 'set:uiLanguage');
        }
        // right: units and the clock (0.30.0: one units row for speed, temperature, pressure and power; the time itself
        // is the car's, shared/car_clock.js: no time zone to pick)
        p.label(cv, rx, 78, L('UNITS AND TIME'), cw);
        let ry = 92;
        const choice = (key, text, list, value) => {
            if (!p.sitem(key)) return;
            const v = p.sget(key), o = list.find((x) => x[0] === v);
            ry = p.pickRow(cv, rx, ry, cw, text, value || (o ? o[1] : String(v)), () => p.pick({ title: text, options: list, value: v, set: (x) => p.sset(key, x) }), 'set:' + key);
        };
        // one row for all the units (0.30.0): the options name the whole set; the value is what shows now (a Temperature,
        // Pressure or Power choice saved before 0.30.0, hidden since, still counts: shared/sensors.js imperial)
        const now = [us(p, 'speed') ? L('mph') : L('km/h'), us(p, 'temp') ? '°F' : '°C', us(p, 'pressure') ? 'psi' : L('bar'), us(p, 'power') ? L('hp') : L('kW')].join(', ');
        choice('units', L('Units'), [['metric', L('km/h, °C, bar, kW')], ['us', L('mph, °F, psi, hp')]], now);
        choice('clock', L('Clock'), [['24h', L('24-hour')], ['12h', L('12-hour')]]);
        // one line, only in two states: the car has not said its time yet, or the zone set by hand before 0.30.0 differs
        // from the car's (a press takes the car's for good)
        const c = clockState(p);
        if (c.mismatch && c.now) {
            const n = c.now, t = p.sget('clock') === '12h' ? ((n.h % 12) || 12) + ':' + (n.m < 10 ? '0' : '') + n.m : (n.h < 10 ? '0' : '') + n.h + ':' + (n.m < 10 ? '0' : '') + n.m;
            ry = p.pickRow(cv, rx, ry, cw, L('Car clock {0} · take it', t), '', () => { try { p.clock.adopt(); } catch (e) { p.ctx.log.warn('page: clock adopt: ' + e); } p.kick(); }, 'clock:adopt');
            // the minute it shows moves on
            if (!p._clockTimer) p._clockTimer = setTimeout(() => { p._clockTimer = null; p.kick(); }, 60000 - Date.now() % 60000 + 50);
        } else if (c.offset === null) ry = p.note(cv, rx + 4, ry + 24, L('Clock: waiting for the car'), cw - 8, { lines: 1 }) + 4;
    },
};
/** The car's clock as the page shows it (p.clock: car_clock.js, null when it did not start): { offset, mismatch, now }. */
function clockState(p) {
    const c = p.clock;
    if (!c || typeof c.offset !== 'function') return { offset: null, mismatch: null, now: null };
    try { return { offset: c.offset(), mismatch: c.mismatch(), now: c.carNow() }; } catch (e) { return { offset: null, mismatch: null, now: null }; }
}

// the engines the "Engine" row offers: [id, Nm, kW, models] (the models' names stay Latin; the kit's settings list
// takes any other numbers). The B48 of the M135i / M235i (ADAC: 450 Nm, 225 kW), the B58 app.json's default is.
const ENGINES = [
    ['b48', 450, 225, 'M135i, M235i (B48)'],
    ['b58', 500, 285, 'X3 M40i (B58)'],
];

/* ---------------- P9 Demo ---------------- */
/** The demo on every display that can play it now: { all, on, ready, why, left }. */
function demoState(p) {
    const all = p.live.filter((e) => e.hud.playDemo);
    const on = all.filter((e) => e.hud.demoPlaying());
    const reasons = all.map((e) => e.hud.demoBlocked());
    // a real BMW warning on the cluster: no drive demo anywhere (the HUD's would run on beside it)
    const ready = on.length || reasons.indexOf('real') >= 0 ? [] : all.filter((e, i) => reasons[i] === null);
    const why = on.length || ready.length ? null : reasons.indexOf('moving') >= 0 ? 'moving' : reasons.indexOf('real') >= 0 ? 'real'
        : reasons.every((r) => r === 'off') ? 'off' : 'notready';
    const left = on.length ? Math.max.apply(null, on.map((e) => e.hud.demoLeft())) : 0;
    return { all, on, ready, why, left };
}
/**
 * The BMW warnings demo (alerts_demo.js, the cluster only): { h (the cluster's engine or null), on, why (hud.js
 * alertsDemoBlocked, 'nocluster' without a cluster engine), left ms, step { i, n, id }, ended { why, key, at, ago } }.
 */
function alertsState(p) {
    const h = p.E.cluster && p.E.cluster.hud && p.E.cluster.hud.playAlertsDemo ? p.E.cluster.hud : null;
    if (!h) return { h: null, on: false, why: 'nocluster', left: 0, step: null, ended: null };
    const on = h.alertsDemoPlaying();
    return { h, on, why: on ? null : h.alertsDemoBlocked(), left: on ? h.alertsDemoLeft() : 0, step: on ? h.alertsDemoStep() : null, ended: h.alertsDemoEnded() };
}
/** Every demo stops (the drive's on each display, BMW's warnings and the cameras' show on the cluster): one at a time. */
function stopDemos(p) {
    p.live.forEach((e) => {
        if (e.hud.demoPlaying && e.hud.demoPlaying()) e.hud.stopDemo();
        if (e.hud.alertsDemoPlaying && e.hud.alertsDemoPlaying()) e.hud.stopAlertsDemo();
        if (e.hud.camsDemoPlaying && e.hud.camsDemoPlaying()) e.hud.stopCamsDemo();
    });
}
/** page_cams.js (loaded with care, as page.js does: a broken file never stops «Демо»; then no column «КАМЕРЫ»). */
function camsPage() { try { return require('./page_cams'); } catch (e) { return null; } }
const ENDED_MS = 60000;         // "Stopped: ..." stays this long after the show stopped by itself
/** Why the BMW warnings demo can't start, in the page's words. */
function alertsWhy(p, why) {
    if (why === 'nocluster') return p.E.cluster && !p.E.cluster.hud ? L('Cluster did not start: details in More › About') : L('BMW warnings show on the cluster only');
    if (why === 'moving') return L('Stop the car to play the demo');
    if (why === 'notP') return L('Put the lever in P and stop');
    if (why === 'off') return L('Turn on a theme on the cluster first');
    if (why === 'held') return L('The cluster is taken: Maps on cluster, another app or BMW');
    if (why === 'notready') return L('The cluster is not drawing yet');
    if (why === 'alertsOff') return L('Turn on "BMW warnings inside the theme": More › Cluster look');
    if (why === 'noWidgets') { const c = p.E.cluster; return L('The {0} theme draws no BMW warnings: pick another theme', p.themeName(c, c.hud.activeName)); }
    if (why === 'notag') return L('The cluster can\'t show the DEMO tag now');
    if (why === 'real') return L('A real BMW message is on the cluster now');
    return '';
}
/** Why the BMW warnings demo stopped by itself (alerts_demo.js ended().key), in the page's words; '' for a stop pressed or its end. */
function alertsStopped(e) {
    const k = e.key || (/real/.test(e.why) ? 'real' : e.why === 'the car moved' ? 'moving' : e.why === 'the cluster theme is off' ? 'off' : '');
    if (k === 'real') return L('Stopped: a real BMW message came');
    if (k === 'moving') return L('Stopped: the car moved');
    if (k === 'notP') return L('Stopped: the lever left P');
    if (k === 'off') return L('Stopped: the cluster theme went off');
    if (k === 'held') return L('Stopped: another app or BMW took the cluster');
    if (k === 'notready') return L('Stopped: the cluster stopped drawing');
    if (k === 'noWidgets') return L('Stopped: this theme draws no BMW warnings');
    if (k === 'notag') return L('Stopped: the DEMO tag went off the cluster');
    if (k === 'rebuild') return L('Stopped: the theme changed, start it again');
    if (k === 'alertsOff') return L('Stopped: BMW warnings inside the theme went off');
    return '';
}
// two columns: the drive at X, BMW's warnings at XR (950); the cameras' show under the drive (0.36, page_cams.js demoBlock)
const CW = 610, XR = X + 658, CAMS_Y = 360;
const demo = {
    title: () => L('Demo'),
    hint: () => '',
    draw(p, cv) {
        const d = demoState(p), playing = d.on.length > 0, a = alertsState(p);
        // the drive (left)
        p.label(cv, X, 84, L('DRIVE'), CW);
        p.button(cv, X, 100, 360, 80, playing ? L('Stop the demo') : L('Play the demo'), () => {
            const now = d.all.filter((e) => e.hud.demoPlaying());
            if (now.length) now.forEach((e) => e.hud.stopDemo());
            else {
                stopDemos(p);
                if (!d.all.some((e) => e.hud.demoBlocked() === 'real')) d.all.forEach((e) => { if (e.hud.demoBlocked() === null) e.hud.playDemo(); });
            }
            p.kick();
        }, 'demo:play', { primary: !playing, disabled: !playing && !!d.why, icon: playing ? 'stop' : 'play', size: 26 });
        const where = (list) => (list.length > 1 ? 'both' : list.length ? list[0].id : '');
        let line = '';
        if (playing) {
            const s = Math.ceil(d.left / 1000), w = where(d.on);
            line = w === 'both' ? L('Running on the cluster and HUD · {0} s left', s) : w === 'hud' ? L('Running on the HUD · {0} s left', s) : L('Running on the cluster · {0} s left', s);
        } else if (d.why === 'moving') line = L('Stop the car to play the demo');
        else if (d.why === 'real') line = L('A real BMW message is on the cluster now');
        else if (d.why === 'off') line = L('Turn on a theme on the cluster or HUD first');
        else if (d.why) line = p.E.cluster && p.E.cluster.hud ? L('The cluster is not drawing yet') : L('The HUD is not drawing yet');
        if (line) p.note(cv, X, 218, line, CW, { size: 24, color: playing ? C.blueHi : C.text, lines: 2 });
        p.note(cv, X, 286, L('About a minute: revs, shifts and warnings. Only when stopped.'), CW);
        // BMW's warnings on the cluster (right)
        p.label(cv, XR, 84, L('BMW WARNINGS'), CW);
        const can = a.on || !a.why;
        p.button(cv, XR, 100, 480, 80, a.on ? L('Stop the show') : L('Show BMW warnings'), () => {
            if (a.h.alertsDemoPlaying()) a.h.stopAlertsDemo();
            else { stopDemos(p); a.h.playAlertsDemo(); }
            p.kick();
        }, 'demo:alerts', { primary: !a.on, disabled: !can || !a.h, icon: a.on ? 'stop' : 'play', size: 26 });
        if (a.on) {
            p.note(cv, XR, 218, L('Running on the cluster · {0} s left', Math.ceil(a.left / 1000)), CW, { size: 24, color: C.blueHi, lines: 1 });
            if (a.step) p.note(cv, XR, 250, L('{0} of {1}: {2}', a.step.i + 1, a.step.n, PT.alertStep(a.step.id)), CW, { lines: 1 });
        } else {
            const why = alertsWhy(p, a.why), e = a.ended;
            // ago: by the show's steady clock (the head unit's time may be set meanwhile)
            const stopped = e && (typeof e.ago === 'number' ? e.ago : Date.now() - e.at) < ENDED_MS ? alertsStopped(e) : '';
            if (why) p.note(cv, XR, 218, why, CW, { size: 24, color: C.text, lines: 2 });
            else if (stopped) p.note(cv, XR, 218, stopped, CW, { size: 24, color: C.amber, lines: 2 });
        }
        p.note(cv, XR, 286, L('About a minute: a collision, a pedestrian, an animal, the wheel and BMW messages, as the theme draws them. On the cluster only, parked with the lever in P.'), CW);
        // the cameras' show on the cluster (under the drive; 0.36, moved here from «Камеры»)
        const pc = camsPage();
        let cams = false;
        if (pc && typeof pc.demoBlock === 'function') { try { cams = !!pc.demoBlock(p, cv, X, CAMS_Y, CW); } catch (e) { cams = false; } }
        // (the "demo" setting, made-up data for the bench, is hidden since 0.30.0: off by default, no row here)
        if ((playing || a.on || cams) && !p._demoTimer) p._demoTimer = setTimeout(() => { p._demoTimer = null; p.kick(); }, 1000);
    },
};

/* ---------------- More's tiles 1-9 ---------------- */
function tiles(p) {
    const c = p.E.cluster && p.E.cluster.hud ? p.E.cluster : null, h = p.E.hud && p.E.hud.hud ? p.E.hud : null;
    const out = [];
    const by = (e) => (p.get(e, 'byMode') === true ? L('by mode') : L('one for all'));
    out.push({ id: 'modes', icon: 'modes', title: L('Themes by mode'),
        value: c && h ? L('cluster: {0} · HUD: {1}', by(c), by(h)) : by(c || h), run: () => p.open({ v: 'modes' }) });
    const re = c || h, lay = re ? (re.hud.activeName && re.hud.activeName !== 'off' ? re.hud.activeName : p.chosen(re)) : null;
    const n = re && lay && lay !== 'off' ? re.hud.slotsOf(lay).length : 0;
    out.push({ id: 'readouts', icon: 'lines', title: L('Readouts in themes'),
        value: n ? L('{0}: {1}', p.themeName(re, lay), PT.N(n, '{0} cell', '{0} cells')) : L('no cells in this theme'), run: () => p.open({ v: 'readouts' }) });
    if (c) {
        const model = p.get(c, 'badge'), parts = [model && model !== 'none' ? L('badge {0}', model) : L('no badge')];
        if (p.get(c, 'mapInTheme') === true) parts.push(L('map in the theme'));
        out.push({ id: 'clusterLook', icon: 'screen', title: L('Cluster look'), value: parts.join(' · '), run: () => p.open({ v: 'clusterLook' }) });
    }
    if (h) {
        const col = colourNow(p, h), cname = [L('auto'), L('auto'), L('classic'), L('M colours'), L('night')][col];
        const shows = [['showClock', L('clock')], ['showOil', L('oil')], ['showCoolant', L('coolant')], ['showBoost', L('boost')]].filter((t) => p.get(h, t[0]) === true).map((t) => t[1]);
        out.push({ id: 'hudLook', icon: 'colour', title: L('HUD look'), value: L('colours: {0}', cname) + (shows.length ? ' · ' + shows.join(', ') : ''), run: () => p.open({ v: 'hudLook' }) });
        const pi = h.hud.placeInfo ? h.hud.placeInfo() : { setX: 0, setY: 0, scale: 1 };
        const moved = (pi.setX || 0) !== 0 || (pi.setY || 0) !== 0, sc = p.get(h, 'hudScale');
        out.push({ id: 'position', icon: 'move', title: L('HUD position'), value: (moved ? L('moved') : L('centred')) + ' · ' + (sc || 100) + ' %', run: () => p.open({ v: 'position' }) });
    }
    const w = [];
    if (p.sget('warnOil') > 0) w.push(L('oil {0}', warnText(p, 'warnOil', p.sget('warnOil'))));
    if (p.sget('warnCoolant') > 0) w.push(L('coolant {0}', warnText(p, 'warnCoolant', p.sget('warnCoolant'))));
    if (p.sget('warnBoost') > 0) w.push(L('boost {0}', warnText(p, 'warnBoost', p.sget('warnBoost'))));
    w.push(L('cut-off {0}', PT.int(p.sget('redline'))));
    out.push({ id: 'alerts', icon: 'alert', title: L('Warnings and lights'), value: w.join(' · '), run: () => p.open({ v: 'alerts' }) });
    const tr = p.sget('gTrail'), gb = c && p.item(c, 'gBall') ? p.get(c, 'gBall') : null;
    // 0.34.0: with the cluster's engine the G-ball's choice first (the trail is in the view)
    const range = L('range {0} g', PT.num(p.sget('gRange'), 1));
    const ball = gb === 'always' ? L('ball always') : gb === 'never' ? L('no ball') : gb === 'sport' ? L('ball in any SPORT') : L('ball in SPORT and SPORT+');   // 0.36.0
    const gval = gb ? [ball, range].join(' · ') : range + ' · ' + (tr ? L('trail {0} s', tr) : L('no trail'));
    out.push({ id: 'gmeter', icon: 'gmeter', title: L('G-meter'), value: gval, run: () => p.open({ v: 'gmeter' }) });
    out.push({ id: 'car', icon: 'car', title: L('Car and units'), value: [p.sget('units') === 'us' ? L('mph') : L('km/h'), L('tank {0} L', p.sget('tankLitres'))].join(' · '), run: () => p.open({ v: 'car' }) });
    out.push({ id: 'demo', icon: 'play', title: L('Demo'), value: L('a drive, BMW warnings and cameras, while parked'), run: () => p.open({ v: 'demo' }) });
    return out;
}

const VIEWS = { modes, readouts, clusterLook, badge, hudLook, position, alerts, gmeter, car, demo };
module.exports = { VIEWS, tiles, WARN_KEYS, warnText, demoState, alertsState };
