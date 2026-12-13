'use strict';
/**
 * pick_sheet.js - one setting's long list of values (the clock's time zone, the tank) as a sheet of the kit's
 * (kit/runtime/sheet.js list() and pill(), the rows and buttons of the kit's own settings): over the page, scrolled
 * with a finger or the controller, the value in use ticked and in view. A pick sets it and closes the sheet; Back or
 * the controller pushed left closes it as it was. Where the kit runs the screen only (ctx.sheet() says false else).
 *
 *   ctx.sheet(pickSheet({ key: 'timeZone', title: 'Time zone', rows: [{ value, label }], value: current,
 *       pick: (v) => settings.set('timeZone', v), back: 'Back' }))
 *
 * Texts come already in the page's language (page_text.js); drawn as they are.
 * Plain Node 8 (the car's 8.16.2).
 */
const { list, pill, TOP } = require('./kit/sheet');

const W = 1600;

function pickSheet(o) {
    const rows = o.rows || [];
    const at = Math.max(0, rows.findIndex((r) => r.value === o.value));
    const key = 'pick:' + (o.key || o.title || '');
    const sh = {
        title: o.title || '',
        focus: at,                  // the row the controller is on; -1: Back
        controller: false,
        onClose: o.onClose || null,
        draw(r, t) {
            r.clear(t.bg);
            r.text(String(o.title || ''), 44, TOP + 40, 32, t.text, { font: 'bold', literal: true });
            const targets = [];
            const bw = 180, bx = W - 40 - bw, by = TOP + 8;
            pill(r, t, bx, by, bw, 46, o.back || 'Back', this.controller && this.focus === -1);
            targets.push({ x: bx - 10, y: by - 6, w: bw + 20, h: 58, act: () => 'close' });
            const shown = rows.map((x) => ({ label: x.label, kind: 'radio', on: x.value === o.value }));
            const rects = list(r, t, key, shown, Math.max(0, this.focus), TOP + 74, this.controller);
            rects.forEach((q) => targets.push(Object.assign(q, { act: () => { this.focus = q.i; return this.choose(); } })));
            return targets;
        },
        /** the controller is on Back: pushed up from here it goes to the header */
        top() { return this.focus === -1; },
        scroll(dy) { const st = list.scroll[key]; if (st) { st.y += dy; st.drag = true; } },
        release() { const st = list.scroll[key]; if (st) st.drag = false; },
        move(d) {
            this.controller = true;
            this.focus = Math.max(-1, Math.min(rows.length - 1, this.focus + d));
        },
        press() {
            this.controller = true;
            if (this.focus === -1) return 'close';
            return this.choose();
        },
        choose() {
            const row = rows[this.focus];
            if (row && o.pick) o.pick(row.value);
            return 'close';
        },
        back() { return 'close'; },
    };
    return sh;
}

module.exports = { pickSheet };
