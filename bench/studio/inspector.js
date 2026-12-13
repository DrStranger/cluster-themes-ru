// The constructor's side panel: what the selected widget is, where it is, and its few editable properties (text with
// the Russian token menu, font, colour role, alignment, icon). Lints here are yellow; only the engine's errors are red.

import { h, fill } from './dom.js';
import { GROUPS, allTokens, parseText } from './tokens.js';
import { EDITABLE, ICON_NAMES, lockNote, typeName, roleName, hideReason } from './words.js';

const CYR = /[А-Яа-яЁё]/;
const ALIGN = [['left', 'Слева'], ['center', 'По центру'], ['right', 'Справа']];
let focusSeq = 0;

/** "rgba()" of [r, g, b, a]. */
const rgba = (c) => 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + ((c[3] === undefined ? 255 : c[3]) / 255).toFixed(3) + ')';

/** The characters a text needs from its font: the literal part plus what each non-free token can produce. */
function neededChars(parts) {
  let s = '';
  parts.forEach((p) => {
    if (p.lit) s += p.lit;
    else if (p.entry && !p.entry.free && p.entry.chars) s += p.entry.chars;
  });
  return s;
}
function missingIn(font, chars) {
  const have = font.glyphs || '';
  const miss = [];
  for (const ch of chars) if (!/\s/.test(ch) && have.indexOf(ch) < 0 && miss.indexOf(ch) < 0) miss.push(ch);
  return miss;
}
/** About how wide the text gets in px: Σ advance over the literal text and each token's sample, plus spacing. */
function widthOf(font, parts, spacing) {
  let s = '';
  parts.forEach((p) => { s += p.lit ? p.lit : (p.entry ? p.entry.sample || '' : '{{' + p.tok + '}}'); });
  const chars = Array.from(s);
  const adv = font.adv || {};
  const fallback = adv[' '] || adv['0'] || Math.round(font.size * 0.55);
  let sum = 0;
  chars.forEach((ch) => { sum += adv[ch] !== undefined ? adv[ch] : fallback; });
  return Math.round(sum + (spacing || 0) * Math.max(0, chars.length - 1));
}
const shortList = (arr) => arr.slice(0, 6).join(', ') + (arr.length > 6 ? '…' : '');

export function createInspector(el, ed) {
  let shownId = null;       // the widget the panel was built for
  let refs = null;          // the parts refresh() updates
  let menu = null;          // the open token menu

  const slots = () => (ed.E.doc && ed.E.doc.slots) || ((ed.report() || {}).slots) || [];
  const fonts = () => ed.data().fonts || [];
  /** The fonts of the HUD's size now (480x240: the palette its hand-made themes use), or null at 800x480 and on the cluster. */
  const palette = () => (ed.E.target === 'hud' && Array.isArray(fonts().palette) ? fonts().palette : null);
  const paletteKey = () => String(fonts().key || '').replace('x', '×');
  /**
   * A font by name as the engine finds it (hud_text.js): a listed one; else "<base>@<px>" (px 6..200) of a listed base,
   * which the engine derives from that base (as resources.js lists a palette name: the base's metrics times px / size,
   * `derived: true`; px equal to the base's size is the base itself). null: the engine has no such font.
   */
  function fontOf(name) {
    if (!name) return null;
    const list = fonts(), have = list.find((x) => x.name === name);
    if (have) return have;
    const m = /^([a-z0-9_]+)@(\d{1,3})$/.exec(String(name));
    const base = m && list.find((x) => x.name === m[1]);
    const px = m ? Number(m[2]) : 0;
    if (!base || !(base.size > 0) || px < 6 || px > 200) return null;
    if (px === base.size) return Object.assign({}, base, { name, alias: base.name });
    const r = px / base.size, adv = {};
    Object.keys(base.adv || {}).forEach((ch) => { adv[ch] = Math.round(base.adv[ch] * r); });
    return { name, size: px, cellHeight: Math.round(base.cellHeight * r), boxH: Math.ceil(base.cellHeight * r) + 1, baseline: Math.round(base.baseline * r),
      source: base.source, glyphs: base.glyphs, adv, cyrillic: base.cyrillic, derived: true, base: base.name };
  }
  function roles() {
    const T = (ed.data().themes || {}).themes || {};
    const key = ed.E.doc && ed.E.doc.theme ? ed.E.doc.theme : (ed.report() || {}).theme;
    const th = T[key] || T.classic;
    return { key, name: th ? th.name : key, roles: th ? th.roles || {} : {} };
  }

  /** Rebuilds the panel for the selection (a new one, or the document replaced by undo / redo). */
  function show() {
    closeMenu();
    const E = ed.E;
    shownId = E.sel;
    if (!E.target) { fill(el); refs = null; return; }
    const w = ed.widget(E.sel);
    if (!w) { buildEmpty(); return; }
    buildFor(w);
  }

  function buildEmpty() {
    refs = { empty: true, hidden: h('div', { class: 'hidden-list' }) };
    fill(el,
      h('h2', null, 'Элемент не выбран'),
      h('p', { class: 'muted' }, 'Нажмите на надпись или шкалу на картинке, чтобы выбрать её. Тяните мышью; стрелки двигают на 1 px, с Shift — на 10. Белые квадратики по краям меняют размер.'),
      h('p', { class: 'muted' }, 'Отменить: Cmd+Z. Дублировать: Cmd+D. Удалить: Delete. Снять выбор: Esc.'),
      refs.hidden);
    refreshHidden();
  }
  function refreshHidden() {
    const list = ed.hiddenList();
    fill(refs.hidden, list.length ? [h('h3', null, 'Скрыты сейчас (' + list.length + ')'),
      h('ul', null, list.map((w) => h('li', null, h('button', { class: 'linkish', onclick: () => ed.select(w.id) }, w.id),
        h('span', { class: 'muted' }, ' — ' + typeName(w.type) + ': ' + hideReason(w)))))] : null);
  }

  function buildFor(w) {
    const locked = !!lockNote(w);
    const props = EDITABLE[w.type] || [];
    refs = { w, pos: {}, hiddenNote: h('p', { class: 'note-hidden', hidden: true }), lints: h('div', { class: 'lints' }) };
    // position and size
    const num = (key, label) => {
      const inp = h('input', { type: 'number', step: '1', min: '0', disabled: locked });
      let tok = null;
      inp.addEventListener('focus', () => { tok = 'pos:' + (++focusSeq); });
      inp.addEventListener('input', () => {
        const v = Math.round(Number(inp.value));
        if (!isFinite(v)) return;
        const id = w.id;
        ed.edit(() => { const x = ed.widget(id); if (!x) return; const r = { x: x.x, y: x.y, w: x.w, h: x.h }; r[key] = v; Object.assign(x, ed.clampRect(r)); }, tok, 400);
      });
      inp.addEventListener('blur', () => refreshPos(true));
      refs.pos[key] = inp;
      return h('label', { class: 'num' }, h('span', null, label), inp);
    };
    const parts = [
      h('h2', null, typeName(w.type), h('span', { class: 'muted' }, ' · ' + w.id)),
      refs.hiddenNote,
      locked ? h('div', { class: 'lock-note' }, h('b', null, 'Закреплён. '), lockNote(w)) : null,
      h('div', { class: 'pos' }, num('x', 'X'), num('y', 'Y'), num('w', 'Ширина'), num('h', 'Высота')),
    ];
    if (!locked) {
      if (props.indexOf('text') >= 0) parts.push(buildText(w));
      if (props.indexOf('font') >= 0) parts.push(buildFont(w));
      if (props.indexOf('color') >= 0) parts.push(buildColor(w));
      if (props.indexOf('align') >= 0) parts.push(buildAlign(w));
      if (props.indexOf('icon') >= 0) parts.push(buildIcon(w));
      if (!props.length) parts.push(h('p', { class: 'muted' }, 'У этого элемента в этой версии меняются только место и размер.'));
    }
    parts.push(refs.lints);
    parts.push(h('div', { class: 'insp-buttons' },
      h('button', { disabled: locked, onclick: () => ed.duplicate() }, 'Дублировать'),
      h('button', { class: 'danger-soft', disabled: locked, onclick: () => ed.remove() }, 'Удалить'),
      h('button', { onclick: () => ed.select(null) }, 'Снять выбор')));
    fill(el, parts);
    refresh();
  }

  /* text + the token menu */
  function buildText(w) {
    const inp = h('input', { type: 'text', class: 'text-in', spellcheck: 'false', value: w.text || '' });
    let tok = null;
    inp.addEventListener('focus', () => { tok = 'text:' + (++focusSeq); });
    inp.addEventListener('input', () => {
      const id = w.id, v = inp.value;
      ed.edit(() => { const x = ed.widget(id); if (x) x.text = v; }, tok, 400);
    });
    const btn = h('button', { class: 'tok-btn', onclick: (ev) => { ev.preventDefault(); toggleMenu(inp, btn); } }, 'Вставить значение ▾');
    refs.text = inp;
    refs.preview = h('div', { class: 'preview' });
    return h('div', { class: 'prop' }, h('div', { class: 'prop-label' }, 'Текст'), h('div', { class: 'text-row' }, inp, btn), refs.preview);
  }
  function insertToken(inp, name) {
    const s = inp.value, a = inp.selectionStart === null ? s.length : inp.selectionStart, b = inp.selectionEnd === null ? a : inp.selectionEnd;
    const v = s.slice(0, a) + '{{' + name + '}}' + s.slice(b);
    inp.value = v;
    const id = refs.w.id;
    ed.edit(() => { const x = ed.widget(id); if (x) x.text = v; }, null, 0);
    inp.focus();
    const at = a + name.length + 4;
    inp.setSelectionRange(at, at);
  }
  function toggleMenu(inp, btn) {
    if (menu) { closeMenu(); return; }
    const toks = allTokens(slots());
    const groups = GROUPS.map(([g, title]) => {
      const list = toks.filter((t) => t.g === g);
      if (!list.length) return null;
      return h('details', { class: 'tok-group', open: false },
        h('summary', null, g === 'scale' ? 'Для шкал' : title),
        h('div', { class: 'tok-list' }, list.map((t) => h('button', { class: 'tok', title: '{{' + t.tok + '}}',
          onclick: (ev) => { ev.preventDefault(); closeMenu(); insertToken(inp, t.tok); } },
        h('span', null, t.ru), t.sample ? h('span', { class: 'muted' }, t.sample) : null))));
    });
    menu = h('div', { class: 'tok-menu' }, h('div', { class: 'tok-head' }, 'Что показать в тексте'), groups);
    btn.parentNode.parentNode.appendChild(menu);
    setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
  }
  function outside(ev) { if (menu && !menu.contains(ev.target) && !ev.target.classList.contains('tok-btn')) closeMenu(); }
  function closeMenu() {
    if (!menu) return;
    menu.remove(); menu = null;
    document.removeEventListener('pointerdown', outside, true);
  }

  /* font */
  function buildFont(w) {
    const sel = h('select', { class: 'font-sel' });
    sel.addEventListener('change', () => {
      const f = fontOf(sel.value);
      const id = w.id;
      // a new font sets the height to its cell (only then)
      ed.edit(() => {
        const x = ed.widget(id);
        if (!x) return;
        x.font = sel.value;
        if (f && (x.type === 'text' || x.type === 'atext' || x.type === 'badge')) Object.assign(x, ed.clampRect({ x: x.x, y: x.y, w: x.w, h: f.boxH || f.cellHeight }));
      }, null, 0);
    });
    refs.font = sel;
    refs.fontNote = h('div', { class: 'field-note' });
    return h('div', { class: 'prop' }, h('div', { class: 'prop-label' }, 'Шрифт'), sel, refs.fontNote);
  }
  function fillFonts(w, parts) {
    const sel = refs.font;
    const need = parts ? neededChars(parts) : '';
    const pal = palette();
    const list = fonts().map((f) => ({ f, miss: missingIn(f, need) }));
    const opt = (x) => h('option', { value: x.f.name }, x.f.name + ' · ' + x.f.size + ' px' + (x.miss.length ? ' — нет букв: ' + shortList(x.miss) : '') +
      (pal && pal.indexOf(x.f.name) < 0 ? ' — не из набора ' + paletteKey() : ''));
    const kids = [];
    if (w.font && !fonts().some((f) => f.name === w.font)) {
      const d = fontOf(w.font);
      kids.push(h('option', { value: w.font }, d ? w.font + ' · ' + d.size + ' px — пересчитывается из «' + d.base + '»' : w.font + ' (нет на этом дисплее)'));
    }
    let rest = list;
    if (pal) {
      // a HUD of another size: its palette first, in its order (smallest first), then everything else
      const mine = list.filter((x) => pal.indexOf(x.f.name) >= 0).sort((a, b) => pal.indexOf(a.f.name) - pal.indexOf(b.f.name));
      const ok = mine.filter((x) => !x.miss.length), short = mine.filter((x) => x.miss.length);
      if (ok.length) kids.push(h('optgroup', { label: 'Набор для HUD ' + paletteKey() }, ok.map(opt)));
      if (short.length) kids.push(h('optgroup', { label: 'Набор для HUD ' + paletteKey() + ': нет нужных букв' }, short.map(opt)));
      rest = list.filter((x) => pal.indexOf(x.f.name) < 0);
    }
    const good = rest.filter((x) => !x.miss.length).sort((a, b) => a.f.name.localeCompare(b.f.name));
    const bad = rest.filter((x) => x.miss.length).sort((a, b) => a.miss.length - b.miss.length || a.f.name.localeCompare(b.f.name));
    if (good.length) kids.push(h('optgroup', { label: pal ? 'Не из набора ' + paletteKey() : 'Подходят' }, good.map(opt)));
    if (bad.length) kids.push(h('optgroup', { label: pal ? 'Не из набора ' + paletteKey() + ': нет нужных букв' : 'Нет нужных букв' }, bad.map(opt)));
    const key = JSON.stringify([w.font, need, fonts().length, pal]);
    if (sel.dataset.key !== key) { fill(sel, kids); sel.dataset.key = key; }
    sel.value = w.font || '';
  }

  /* colour */
  function buildColor(w) {
    refs.colors = h('div', { class: 'swatches' });
    refs.colorNote = h('div', { class: 'field-note' });
    return h('div', { class: 'prop' }, h('div', { class: 'prop-label' }, 'Цвет'), refs.colors, refs.colorNote);
  }
  function fillColors(w) {
    const R = roles();
    const keys = Object.keys(R.roles);
    const cur = w.color;
    const sw = keys.map((k) => h('button', { class: 'sw' + (cur === k ? ' on' : ''), title: roleName(k),
      onclick: () => { const id = w.id; ed.edit(() => { const x = ed.widget(id); if (x) x.color = k; }, null, 0); } },
    h('i', { style: { background: rgba(R.roles[k]) } }), h('span', null, roleName(k))));
    if (Array.isArray(cur)) sw.unshift(h('button', { class: 'sw on', title: 'Цвет задан числами в файле темы' }, h('i', { style: { background: rgba(cur) } }), h('span', null, 'свой цвет')));
    else if (cur && keys.indexOf(cur) < 0) sw.unshift(h('button', { class: 'sw on' }, h('i', { class: 'unknown' }), h('span', null, roleName(cur) + ' (нет в цветах темы)')));
    const key = JSON.stringify([R.key, cur, keys]);
    if (refs.colors.dataset.key !== key) { fill(refs.colors, sw); refs.colors.dataset.key = key; }
    refs.colorNote.textContent = 'Цвета темы «' + (R.name || R.key || '—') + '»' + (Array.isArray(cur) ? '. «Свой цвет» останется, пока не выберете цвет темы' : '');
  }

  /* alignment */
  function buildAlign(w) {
    refs.align = h('div', { class: 'seg' }, ALIGN.map(([v, label]) => h('button', { 'data-v': v,
      onclick: () => { const id = w.id; ed.edit(() => { const x = ed.widget(id); if (x) x.align = v; }, null, 0); } }, label)));
    return h('div', { class: 'prop' }, h('div', { class: 'prop-label' }, 'Выравнивание'), refs.align);
  }

  /* icon */
  function buildIcon(w) {
    const sel = h('select', null, (ed.data().icons || []).map((k) => h('option', { value: k }, (ICON_NAMES[k] || k) + ' (' + k + ')')));
    sel.addEventListener('change', () => { const id = w.id, v = sel.value; ed.edit(() => { const x = ed.widget(id); if (x) x.icon = v; }, null, 0); });
    refs.icon = sel;
    return h('div', { class: 'prop' }, h('div', { class: 'prop-label' }, 'Значок'), sel);
  }

  /** Brings the dynamic parts up to date without rebuilding (a field being typed in keeps its focus). */
  function refresh() {
    const E = ed.E;
    if (!E.target) { if (refs) { fill(el); refs = null; } shownId = null; return; }
    if (E.sel !== shownId || !refs || (refs.w && refs.w !== ed.widget(E.sel)) || (refs.empty && E.sel)) { show(); return; }
    if (refs.empty) { refreshHidden(); return; }
    const w = refs.w;
    refreshPos(false);
    const hidden = !ed.shownNow(w);
    refs.hiddenNote.hidden = !hidden;
    refs.hiddenNote.textContent = hidden ? 'Скрыт сейчас: ' + hideReason(w) + '. Рамка пунктиром; двигать можно.' : '';
    if (lockNote(w)) { fill(refs.lints); return; }
    const parts = w.text !== undefined ? parseText(w.text, slots()) : null;
    if (refs.text && document.activeElement !== refs.text && refs.text.value !== (w.text || '')) refs.text.value = w.text || '';
    if (refs.preview) renderPreview(parts);
    if (refs.font) fillFonts(w, parts);
    if (refs.colors) fillColors(w);
    if (refs.align) refs.align.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === (w.align || 'left')));
    if (refs.icon) refs.icon.value = w.icon || '';
    renderLints(w, parts);
  }
  function refreshPos(force) {
    if (!refs || !refs.pos) return;
    const w = refs.w;
    Object.keys(refs.pos).forEach((k) => {
      const inp = refs.pos[k];
      if (force || document.activeElement !== inp) inp.value = w[k];
    });
  }
  function renderPreview(parts) {
    const kids = [h('span', { class: 'muted' }, 'Будет видно: ')];
    let unknown = [];
    parts.forEach((p) => {
      if (p.lit) kids.push(h('span', { class: 'lit' }, p.lit));
      else if (p.entry) kids.push(h('span', { class: 'chip' }, '[' + p.entry.ru + ']'));
      else { kids.push(h('span', { class: 'chip bad' }, '{{' + p.tok + '}}')); unknown.push(p.tok); }
    });
    if (!parts.length) kids.push(h('span', { class: 'muted' }, '(пусто)'));
    fill(refs.preview, kids, unknown.length ? h('div', { class: 'bad-note' }, 'Неизвестное значение: движок покажет его как есть: ' + unknown.map((t) => '{{' + t + '}}').join(', ')) : null);
  }
  function renderLints(w, parts) {
    const out = [];
    const f = w.font ? fontOf(w.font) : null;
    if (w.font && !f) out.push(['warn', 'Шрифта «' + w.font + '» нет на этом дисплее: движок не примет тему']);
    const pal = palette();
    if (pal && w.font && pal.indexOf(w.font) < 0) out.push(['warn', 'Шрифт «' + w.font + '» не из набора для HUD ' + paletteKey() + ': на этом HUD он может не читаться. Возьмите шрифт из набора']);
    if (f && f.derived) out.push(['info', 'Шрифт «' + f.name + '» движок пересчитывает из «' + f.base + '»: вид примерный, пока его не запекли']);
    if (f && parts) {
      const lit = parts.filter((p) => p.lit).map((p) => p.lit).join('');
      const miss = missingIn(f, neededChars(parts));
      const cyr = CYR.test(lit) && !f.cyrillic;
      if (cyr) out.push(['warn', 'Русские буквы есть только в шрифтах ru_title и ru_artist (на приборке); на HUD их нет. Вместо них будет пробел']);
      const other = miss.filter((ch) => !(cyr && CYR.test(ch)));
      if (other.length) out.push(['warn', 'В шрифте нет букв: ' + shortList(other) + ' — движок нарисует вместо них пробел']);
      if (parts.some((p) => p.entry && p.entry.free) && !f.cyrillic) out.push(['info', 'Значение вроде названия трека может прийти по-русски: в этом шрифте русских букв нет']);
      const need = widthOf(f, parts, w.spacing);
      if (need > w.w) {
        const fit = (Array.isArray(w.fit) ? w.fit : []).map((n) => fontOf(n)).filter(Boolean);
        const ok = fit.find((g) => widthOf(g, parts, w.spacing) <= w.w);
        if (ok) out.push(['info', 'Самое длинное значение не влезет этим шрифтом: движок возьмёт запасной «' + ok.name + '»']);
        else out.push(['warn', 'Текст может не влезть: нужно ~' + need + ' px, есть ' + w.w]);
      }
      if (w.h < f.cellHeight) out.push(['warn', 'Буквы обрежутся снизу: высота ' + w.h + ' меньше высоты шрифта ' + f.cellHeight]);
      else if (f.boxH && w.h < f.boxH) out.push(['info', 'Когда шрифт «' + f.name + '» запекут, он может стать на 1–2 px выше: лучше высота ' + f.boxH]);
    }
    fill(refs.lints, out.map(([lvl, text]) => h('div', { class: 'lint ' + lvl }, text)));
  }

  return { show, refresh };
}
