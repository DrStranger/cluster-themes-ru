'use strict';
/**
 * page_style.js - the look of Cat Clusters' centre-screen page in one place (0.36): the palette, the text sizes, the
 * body's columns, the row heights and the small pieces every view draws with. page.js and the views beside it
 * (page_views.js, page_cams.js, page_map.js, page_recorder.js, page_news.js, page_about.js, page_dev.js, page_server.js) take
 * them from here instead of keeping a copy each, so a change of look is a change of this file.
 *
 *   const S = require('./page_style');
 *   S.card(cv, x, y, w, h, sel);                  // a card: the main screen's, More's tiles, a selected one (sel)
 *   S.row(cv, x, y, w, h);                        // a list row's card (h: S.ROW when not given)
 *   const col = S.chip(cv, x, y, w, h, on);       // a chip's pill; returns the colour of its text
 *   S.seg(p, cv, x, y, items, o);                 // a segmented control (page.js chips()' items and options)
 *   S.danger(p, cv, x, y, w, h, text, run, key, o);   // a button that erases or disconnects (page.js button()'s)
 *   S.panel(cv, x, y, w, h);                      // a list or a question over the view
 *   S.icon(cv, name, x, y, c);                    // More's line icons, about 30 px
 *
 * The pieces that draw text take the page (p: page.js, its tx() counts what it cuts); the others only the canvas.
 * Colours are the kit canvas's (kit/runtime/canvas.js): '#rrggbb', '#rrggbbaa' or [r, g, b, a]. No require: the
 * views load in tools that do not set up the kit's paths. Plain Node 8 (the car's 8.16.2).
 */

/**
 * The palette (every view's colours by name). 0.36: matte, as the website (server/web/src/index.css): a flat black
 * page, flat cards with a hairline (card, border), chips and switches' tracks (field, edge), no glow; the text colours
 * as before. Blue only for what is on and the primary action; a row's value in white (value); the controller's ring in
 * white (focus: the kit draws it, KIT_THEME).
 */
const C = {
    bg: '#0b0c0e', glow: '#0b0c0e', text: '#eef2f8', dim: '#8a96a8', label: '#7d899c', line: '#ffffff14',
    card: '#121417', border: '#1d2024', field: '#16181b', edge: '#2a2e33',
    blue: '#2b7fff', blueHi: '#5aa2ff', blueDeep: '#1c69d4', live: '#7fd3a0', off: '#c3cad6', amber: '#f0a830',
    green: '#3ddc84', red: '#ff5a4e', white: '#ffffff', grey: '#8a96a8', dev: '#9aa6b8', value: '#ffffff', focus: '#ffffff',
};
/** Text sizes (px on the page; the car shows a page px at 1.165). 18: developer lines only. */
const SZ = { phrase: 28, tail: 22, head: 26, name: 28, row: 24, value: 24, note: 22, label: 20, tag: 20, dev: 18 };
/** A sub-view's body: x X..X1 (left of it the page's column: Back, the title, a hint); the page's edges X0..X1. */
const X0 = 16, X = 292, X1 = 1584, BW = X1 - X;
/** A list row's height (page.js toggleRow / pickRow / stepRow), and the tighter one «Камеры» and «Карта» use. */
const ROW = 64, ROW_TIGHT = 56;
/** A chosen card: its blue fill (alpha) and border (px); a segmented control's height (a chip's). */
const SEL_FILL = 0.12, SEL_BORDER = 2, SEG_H = 52;
/**
 * The kit's own chrome (header, bar, the settings sheet) in the page's colours, and the controller's focus ring
 * (kit/runtime/display.js: focus, drawn 3 px) in white, so a focused blue button or chip is not blue on blue.
 */
const KIT_THEME = { sel: C.blue, selText: '#ffffff', accent2: C.blueHi, bg: C.bg, focus: C.focus };

/** c ('#rrggbb[aa]' or [r, g, b(, a)]) at alpha a (0..1), as the kit's withAlpha gives it: [r, g, b, a * 255]. */
function alpha(c, a) {
    let v;
    if (Array.isArray(c)) v = c;
    else {
        let s = String(c).replace('#', '');
        if (s.length === 3) s = s.split('').map((x) => x + x).join('');
        v = [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
    }
    return [v[0], v[1], v[2], Math.round(a * 255)];
}

/**
 * A card: flat (C.card) with a hairline (C.border); sel: a chosen one, a 12 % blue fill and a 2 px blue border
 * (the website's look: no gradient, no glass).
 */
function card(cv, x, y, w, h, sel) {
    cv.roundRect(x, y, w, h, 16, C.card);
    if (sel) {
        cv.roundRect(x, y, w, h, 16, alpha(C.blue, SEL_FILL));
        cv.strokeRoundRect(x, y, w, h, 16, SEL_BORDER, C.blue);
    } else cv.strokeRoundRect(x, y, w, h, 16, 1, C.border);
}
/** A list row's card (the row's text, switch, value or steps go over it). */
function row(cv, x, y, w, h) { card(cv, x, y, w, h || ROW, false); }
/** A chip's pill (on: the chosen one, blue); returns the colour its text is drawn in (white when on). */
function chip(cv, x, y, w, h, on) {
    if (on) cv.roundRect(x, y, w, h, h / 2, C.blue);
    else {
        cv.roundRect(x, y, w, h, h / 2, C.field);
        cv.strokeRoundRect(x, y, w, h, h / 2, 1, C.edge);
    }
    return on ? '#ffffff' : C.off;
}
/**
 * A segmented control: one choice of a few in one track (items [{ text, on, run, key }]; o { minW, size, pad, gap }
 * as page.js chips()). Each part is a place of its own, 52 high as a chip, as wide as its words and pad; the chosen
 * one a blue pill inside the track with white words, the others grey words with a hairline between two of them.
 * A part with no run is drawn but takes no press. Returns the x after it and the gap (10), as chips() does.
 */
function seg(p, cv, x, y, items, o) {
    o = o || {};
    if (!items || !items.length) return x;
    const size = o.size || 22, pad = o.pad || 36, h = SEG_H, opt = { font: 'bold', literal: true };
    const ws = items.map((it) => Math.max(o.minW || 0, cv.textWidth(String(it.text), size, opt) + pad));
    const total = ws.reduce((a, b) => a + b, 0);
    cv.roundRect(x, y, total, h, h / 2, C.field);
    cv.strokeRoundRect(x, y, total, h, h / 2, 1, C.edge);
    let sx = x;
    items.forEach((it, i) => {
        const w = ws[i];
        if (it.on) cv.roundRect(sx + 4, y + 4, w - 8, h - 8, (h - 8) / 2, C.blue);
        else if (i > 0 && !items[i - 1].on) cv.fillRect(sx, y + 14, 1, h - 28, C.edge);
        p.tx(cv, it.text, sx + w / 2, y + 33 + (size - 22) / 3, size, it.on ? '#ffffff' : C.off, { align: 'center', font: 'bold', maxW: w - 12 });
        if (it.run) cv.target(sx, y, w, h, it.run, it.key, h / 2);
        sx += w;
    });
    return sx + (o.gap || 10);
}
/**
 * A button for what cannot be taken back (erase, disconnect), asked first by its caller: page.js button()'s place,
 * text, run, key and o ({ disabled, size }), drawn with a red outline and red words (the website's destructive); a
 * disabled one grey as any disabled button, and no place to press.
 */
function danger(p, cv, x, y, w, h, text, run, key, o) {
    o = o || {};
    const off = !!o.disabled, r = Math.min(h / 2, 18);
    if (off) {
        cv.roundRect(x, y, w, h, r, '#ffffff0a');
        cv.strokeRoundRect(x, y, w, h, r, 1, '#ffffff12');
    } else {
        cv.roundRect(x, y, w, h, r, alpha(C.red, 0.08));
        cv.strokeRoundRect(x, y, w, h, r, 2, C.red);
    }
    p.tx(cv, text, x + w / 2, y + h / 2 + 8, o.size || SZ.row, off ? '#ffffff40' : C.red, { align: 'center', font: 'bold', maxW: w - 24 });
    if (run && !off) cv.target(x, y, w, h, run, key, r);
}

/** A list or a question over the darkened view (page.js drawPicker, drawConfirm): flat, its edge lighter than a card's. */
function panel(cv, x, y, w, h) {
    cv.roundRect(x, y, w, h, 18, C.card);
    cv.strokeRoundRect(x, y, w, h, 18, 1, C.edge);
}

/** ‹ › ˄ ˅ drawn as two strokes (the atlases' arrows are empty boxes); d: 'left' | 'right' | 'up' | 'down'. */
function arrow(cv, x, y, d, c, s) {
    s = s || 9;
    const lw = Math.max(2.5, s / 3);
    if (d === 'left' || d === 'right') {
        const k = d === 'left' ? -1 : 1;
        cv.line(x - k * s * 0.5, y - s, x + k * s * 0.5, y, lw, c);
        cv.line(x + k * s * 0.5, y, x - k * s * 0.5, y + s, lw, c);
    } else {
        const k = d === 'up' ? -1 : 1;
        cv.line(x - s, y - k * s * 0.5, x, y + k * s * 0.5, lw, c);
        cv.line(x, y + k * s * 0.5, x + s, y - k * s * 0.5, lw, c);
    }
}
/** › (left: ‹), s its half height (8). */
function chevron(cv, x, y, c, s, left) { arrow(cv, x, y, left ? 'left' : 'right', c, s || 8); }
/** The small fixed › of a list's line and of More's «Что нового ›». */
function chevronSmall(cv, x, y, c) { cv.line(x - 4, y - 8, x + 4, y, 3, c); cv.line(x + 4, y, x - 4, y + 8, 3, c); }
/** ✓ drawn as two strokes. */
function check(cv, x, y, c) { cv.line(x - 10, y, x - 3, y + 7, 3.5, c); cv.line(x - 3, y + 7, x + 10, y - 8, 3.5, c); }

/** Line icons for More's tiles, about 30 px, centred on (x, y); an unknown name draws nothing. */
function icon(cv, name, x, y, c) {
    const lw = 2.4;
    if (name === 'screen') {
        cv.strokeRoundRect(x - 15, y - 11, 30, 20, 3, lw, c);
        cv.line(x - 7, y + 14, x + 7, y + 14, lw, c);
    } else if (name === 'modes') {
        cv.arc(x, y + 4, 12, 14.4, -100, 100, c);
        cv.line(x, y + 4, x + 7, y - 6, lw, c);
        cv.circle(x, y + 4, 2.5, c);
    } else if (name === 'map') {
        cv.polyline([[x - 14, y - 9], [x - 5, y - 12], [x + 5, y - 8], [x + 14, y - 11], [x + 14, y + 10], [x + 5, y + 13], [x - 5, y + 9], [x - 14, y + 12], [x - 14, y - 9]], lw, c);
    } else if (name === 'colour') {
        cv.arc(x, y, 10.5, 13, 0, 360, c);
        cv.arc(x, y, 0, 11, 180, 360, c);
    } else if (name === 'lines') {
        [-9, 0, 9].forEach((d) => { cv.circle(x - 11, y + d, 2.4, c); cv.line(x - 5, y + d, x + 14, y + d, lw, c); });
    } else if (name === 'move') {
        cv.line(x - 14, y, x + 14, y, lw, c); cv.line(x, y - 14, x, y + 14, lw, c);
        [[0, -14, -4, -10, 4, -10], [0, 14, -4, 10, 4, 10], [-14, 0, -10, -4, -10, 4], [14, 0, 10, -4, 10, 4]].forEach((t) => {
            cv.line(x + t[0], y + t[1], x + t[2], y + t[3], lw, c); cv.line(x + t[0], y + t[1], x + t[4], y + t[5], lw, c);
        });
    } else if (name === 'alert') {
        cv.polyline([[x, y - 13], [x + 14, y + 11], [x - 14, y + 11], [x, y - 13]], lw, c);
        cv.line(x, y - 4, x, y + 3, lw, c);
        cv.circle(x, y + 7, 1.5, c);
    } else if (name === 'gmeter') {
        cv.arc(x, y, 12, 14.4, 0, 360, c);
        cv.line(x - 9, y, x + 9, y, 1.5, c); cv.line(x, y - 9, x, y + 9, 1.5, c);
        cv.circle(x + 5, y - 4.5, 3.4, c);
    } else if (name === 'car') {
        cv.polyline([[x - 15, y + 6], [x - 15, y - 1], [x - 9, y - 3], [x - 5, y - 10], [x + 6, y - 10], [x + 10, y - 3], [x + 15, y - 1], [x + 15, y + 6], [x - 15, y + 6]], lw, c);
        cv.circle(x - 8, y + 7, 3.4, c); cv.circle(x + 8, y + 7, 3.4, c);
    } else if (name === 'play') {
        cv.arc(x, y, 12.5, 14.9, 0, 360, c);
        cv.quad([[x - 4, y - 7], [x + 7, y], [x + 7, y], [x - 4, y + 7]], c);
    } else if (name === 'tick') {
        cv.strokeRoundRect(x - 13, y - 13, 26, 26, 5, lw, c);
        cv.line(x - 7, y, x - 2, y + 6, lw + 0.6, c); cv.line(x - 2, y + 6, x + 8, y - 6, lw + 0.6, c);
    } else if (name === 'list') {
        [-9, 0, 9].forEach((d) => cv.line(x - 14, y + d, x + 14, y + d, lw, c));
    } else if (name === 'rec') {
        // the recorder: a filled dot inside a ring
        cv.arc(x, y, 12.5, 14.9, 0, 360, c);
        cv.circle(x, y, 7, c);
    } else if (name === 'server') {
        // «Сервер»: two units of a rack, a light on each
        cv.strokeRoundRect(x - 14, y - 13, 28, 11, 3, lw, c);
        cv.strokeRoundRect(x - 14, y + 2, 28, 11, 3, lw, c);
        cv.circle(x - 7, y - 7.5, 2, c); cv.circle(x - 7, y + 7.5, 2, c);
        cv.line(x + 1, y - 7.5, x + 8, y - 7.5, lw, c); cv.line(x + 1, y + 7.5, x + 8, y + 7.5, lw, c);
    } else if (name === 'about') {
        // «О приложении»: an i in a ring
        cv.arc(x, y, 12.5, 14.9, 0, 360, c);
        cv.circle(x, y - 6, 2, c);
        cv.line(x, y - 1, x, y + 8, lw + 0.4, c);
    } else if (name === 'cog') {
        cv.arc(x, y, 7, 9.6, 0, 360, c);
        for (let i = 0; i < 8; i++) {
            const a = i * Math.PI / 4;
            cv.line(x + Math.sin(a) * 9.6, y - Math.cos(a) * 9.6, x + Math.sin(a) * 14, y - Math.cos(a) * 14, 3.2, c);
        }
    }
}

module.exports = {
    C, SZ, X0, X, X1, BW, ROW, ROW_TIGHT, SEL_FILL, SEL_BORDER, SEG_H, KIT_THEME,
    alpha, card, row, chip, seg, danger, panel, arrow, chevron, chevronSmall, check, icon,
};
