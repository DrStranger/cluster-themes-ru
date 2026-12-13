// The constructor-lite («Изменить»): a copy my_<name> of the shown theme, edited as its layout JSON. Click selects a
// widget, a drag moves it (a ghost cut from its own layer's pixels shows it at once), arrows nudge it, handles resize
// it. Every change goes to the engine as a draft (POST /api/draft): the car's own code checks it and draws it; the
// file is written only by «Сохранить как мою». API.md §14.
// On a HUD of another size than 800x480 (the F40's 480x240) the document is that size's version of the theme, in its
// px ("size": [480, 240]), and saves as my_<name>@480x240.json; the free zones of that HUD are drawn while editing.

import { postJSON } from './api.js';
import * as C from './compositor.js';
import { h, fill, $, ask } from './dom.js';
import { lockNote, typeName, TARGET_NAMES } from './words.js';
import { createInspector } from './inspector.js';

const NAME_RE = /^my_[a-z0-9_]{1,40}$/;
const UNDO_MAX = 100;
const MIN = 4;                         // the smallest width or height a widget may get
const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const CURSORS = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };
const ACCENT = '#4fa3ff', LOCKED = 'rgba(200,205,215,.55)', FRAME = 'rgba(79,163,255,.55)';

const clone = (x) => JSON.parse(JSON.stringify(x));
const rectOf = (w) => ({ x: w.x, y: w.y, w: w.w, h: w.h });
const rectEq = (a, b) => !!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
const inside = (p, r) => p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h;

export function createEditor(app) {
  const E = {
    target: null, name: null, title: null, base: null,
    editId: null,              // the server's id of this window's edit: another id in 'studio' means another window took it
    doc: null,                 // the layout JSON being edited
    sel: null, hover: null,    // widget ids
    undo: [], redo: [], lastKind: null, lastKindAt: 0,
    dirty: false,              // changed since the last save
    drag: null,
    ghosts: new Map(),         // id -> { from, canvas, layerKey, effect, touched }
    timer: null, inflight: false, queued: false,
    errors: [], warnings: [], ms: null, state: 'idle',   // state: idle | waiting | sending | ok | bad
    sentIds: new Set(),        // the widget ids the engine's report already reflects
    pending: null,             // { seq, ids }: an accepted draft whose report hasn't come yet
    repAt: 0,
    ending: false,             // our own «Готово» is on its way
    data: { fonts: [], themes: { themes: {}, hudThemes: [] }, icons: [] },
  };
  let bar = null, inspector = null, hatch = null;

  /* ---------- the document ---------- */
  const report = () => (E.target ? app.S.reports[E.target] : null);
  /** The HUD size a document is for ('480x240'), when it says one other than the design's; else null. */
  const docKey = (doc) => (doc && Array.isArray(doc.size) && doc.size.length === 2 && !(doc.size[0] === 800 && doc.size[1] === 480) ? doc.size[0] + 'x' + doc.size[1] : null);
  const size = () => C.bench.targets[E.target] || (E.target === 'panel' ? [1920, 720] : [800, 480]);
  const widget = (id) => (E.doc && id ? E.doc.widgets.find((w) => w.id === id) : null) || null;
  const isLocked = (w) => !!lockNote(w);
  /** Whether the engine draws this widget now: report.shown has it and hiddenNow doesn't (new ones: yes). */
  function shownNow(w) {
    const rep = report();
    if (!rep || !E.sentIds.has(w.id)) return true;
    return (rep.shown || []).indexOf(w.id) >= 0 && (rep.hiddenNow || []).indexOf(w.id) < 0;
  }
  function hiddenList() {
    if (!E.doc) return [];
    return E.doc.widgets.filter((w) => !shownNow(w));
  }
  /** Integers, on the target, at least MIN px. */
  function clampRect(r) {
    const [W, H] = size();
    const w = Math.max(MIN, Math.min(W, Math.round(r.w))), hh = Math.max(MIN, Math.min(H, Math.round(r.h)));
    return { x: Math.max(0, Math.min(W - w, Math.round(r.x))), y: Math.max(0, Math.min(H - hh, Math.round(r.y))), w, h: hh };
  }
  function setRect(w, r) { Object.assign(w, clampRect(r)); }

  function pushUndo() {
    E.undo.push(JSON.stringify(E.doc));
    if (E.undo.length > UNDO_MAX) E.undo.shift();
    E.redo = [];
  }
  /**
   * One change to the document. kind groups changes into one undo step: the same kind in a row (typing in one field
   * during one focus, an arrow burst) is one step.
   */
  function edit(fn, kind, delay) {
    if (!E.doc) return;
    const now = Date.now();
    // an arrow burst lasts while its draft hasn't gone out yet (400 ms after the last key) or is on its way
    const same = kind && kind === E.lastKind && (kind.indexOf('arrow') !== 0 || now - E.lastKindAt < 700 || !!E.timer || E.inflight);
    if (!same) pushUndo();
    E.lastKind = kind || null; E.lastKindAt = now;
    fn(E.doc);
    E.dirty = true;
    C.bench.dirty = true;
    draftSoon(delay === undefined ? 0 : delay);
    renderBar();
    inspector.refresh();
  }
  function restore(json) {
    E.doc = JSON.parse(json);
    if (E.sel && !widget(E.sel)) E.sel = null;
    E.ghosts.clear();
    E.lastKind = null;
    E.dirty = true;
    C.bench.dirty = true;
    draftSoon(0);
    inspector.show();
    renderBar();
  }
  function undo() { if (!E.undo.length) return; E.redo.push(JSON.stringify(E.doc)); restore(E.undo.pop()); }
  function redo() { if (!E.redo.length) return; E.undo.push(JSON.stringify(E.doc)); restore(E.redo.pop()); }

  function select(id) {
    if (E.sel === id) return;
    E.sel = id;
    C.bench.dirty = true;
    inspector.show();
    renderBar();
  }
  function remove() {
    const w = widget(E.sel);
    if (!w || isLocked(w)) return;
    const id = w.id;
    edit((d) => { d.widgets = d.widgets.filter((x) => x.id !== id); }, null);
    E.ghosts.delete(id);
    select(null);
  }
  function duplicate() {
    const w = widget(E.sel);
    if (!w || isLocked(w)) return;
    const base = String(w.id).toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const ids = new Set(E.doc.widgets.map((x) => x.id));
    let id = base + '_copy', n = 2;
    while (ids.has(id)) id = base + '_copy' + n++;
    const copy = clone(w);
    copy.id = id;
    Object.assign(copy, clampRect({ x: w.x + 10, y: w.y + 10, w: w.w, h: w.h }));
    // the copy shows at once, cut from the original's pixels, until the engine draws it
    const g = makeGhost(w.id);
    edit((d) => { d.widgets.splice(d.widgets.indexOf(widget(w.id)) + 1, 0, copy); }, null);
    if (g) E.ghosts.set(id, Object.assign({}, g, { from: null }));
    select(id);
  }

  /* ---------- drafts ---------- */
  function draftSoon(ms) {
    clearTimeout(E.timer);
    E.state = 'waiting';
    E.timer = setTimeout(sendDraft, ms);
  }
  async function sendDraft() {
    clearTimeout(E.timer); E.timer = null;
    if (!E.target) return;
    if (E.inflight) { E.queued = true; return; }      // one draft in flight per target; later changes coalesce
    E.inflight = true; E.queued = false; E.state = 'sending';
    renderBar();
    const target = E.target, layout = clone(E.doc);
    const ids = new Set(layout.widgets.map((w) => w.id));
    let r = null;
    try {
      r = await postJSON('/api/draft', { target, edit: E.editId, name: E.name, layout });
    } catch (e) {
      if (e.code === 'not_editing' && E.target === target) { E.inflight = false; lost(); return; }
      r = { ok: false, errors: [e.message] };
    }
    E.inflight = false;
    if (E.target !== target) return;
    if (!stillOurs()) return;          // taken over while this draft was on its way (its 'studio' came meanwhile)
    takeResult(r, ids);
    if (E.queued) sendDraft();
    renderBar();
  }
  function takeResult(r, ids) {
    if (r && typeof r.ms === 'number') E.ms = r.ms;
    if (r && r.ok) {
      E.errors = []; E.warnings = r.warnings || []; E.state = 'ok';
      E.pending = { seq: r.seq, ids };
      const rep = report();
      if (rep && typeof r.seq === 'number' && rep.seq >= r.seq) { E.sentIds = ids; E.pending = null; E.repAt = performance.now(); }
    } else {
      E.errors = (r && r.errors && r.errors.length ? r.errors : ['Движок не принял правку']);
      E.warnings = (r && r.warnings) || [];
      E.state = 'bad';
      E.ghosts.clear();            // the engine keeps the last good picture; the frames show the document
    }
    C.bench.dirty = true;
  }

  /* ---------- start, save, end ---------- */
  /** Starts editing a copy of `from` (or a my_ theme itself); with resume, takes over the edit that runs now. */
  async function start(target, from, resume) {
    if (E.target || E.starting) return;
    E.starting = true;
    let r = null, fonts = [], themes = null, icons = [];
    try {
      r = await app.act(postJSON('/api/edit', resume ? { target, resume: true } : { target, from }));
      if (r && r.layout) [fonts, themes, icons] = await Promise.all([app.fontsOf(target), app.themes(), app.icons()]);
    } finally { E.starting = false; }
    if (!r || !r.layout) return;
    E.data = { fonts, themes, icons };
    Object.assign(E, { target, editId: r.id === undefined ? null : r.id, name: r.name, title: r.title, base: r.base, doc: r.layout, sel: null, hover: null,
      undo: [], redo: [], lastKind: null, dirty: !!r.unsaved, drag: null, errors: [], warnings: [], ms: null, state: 'idle', pending: null });
    E.ghosts.clear();
    E.sentIds = new Set(r.layout.widgets.map((w) => w.id));
    if (r.draft) takeResult(r.draft, E.sentIds);
    inspector.show();
    app.renderAll();
    window.scrollTo(0, 0);           // the edited display is alone in the main column now, at the top
    stillOurs();                     // ended or taken over while the fonts and themes were loading
  }
  /**
   * Whether this window still has the edit, by the latest 'studio' (ids grow: a larger one is a later edit, another
   * window's; a smaller one is an old event still on its way). Lets go (lost()) when it hasn't.
   */
  function stillOurs() {
    if (!E.target) return false;
    const s = app.S.studio;
    if (!s || !s.editing) return true;
    const ed = s.editing[E.target];
    if (ed && (ed.id === undefined || E.editId === null || ed.id <= E.editId)) return true;
    if (!ed && E.starting) return true;
    lost();
    return false;
  }
  function close() {
    clearTimeout(E.timer);
    E.target = null; E.editId = null; E.doc = null; E.sel = null; E.drag = null; E.ghosts.clear();
    C.bench.dirty = true;
    app.renderAll();
  }
  /** The server says we no longer edit (another window ended it, or the bench restarted). */
  async function lost() {
    const doc = E.doc, name = E.name, dirty = E.dirty;
    close();
    if (!dirty) { app.toast('Правка закончена в этом окне'); return; }
    const k = await ask('Правка закончилась', 'Эту правку закончили или продолжили в другом окне (или стенд перезапустили). Изменения из этого окна, которые не успели дойти до дисплея, не сохранены. Скачать их файлом?',
      [{ key: 'dl', label: 'Скачать JSON', kind: 'primary' }, { key: 'no', label: 'Не нужно' }]);
    if (k === 'dl') download(doc, name);
  }
  function download(doc, name) {
    const blob = new Blob([JSON.stringify(doc, null, 2) + '\n'], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: (name || 'layout') + '.json' });
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  /** «Сохранить как мою»: asks a title and a file name, then POST /api/save. Resolves true when saved. */
  async function save() {
    if (!E.target) return false;
    // what is being edited now: the edit can end while the dialog is open (another window, a restart), and the
    // document is saved all the same
    const target = E.target, doc = E.doc, base = E.base, editId = E.editId;
    const title0 = (doc._studio && doc._studio.title) || doc.name || E.title || '';
    const got = await saveDialog(title0, E.name, target, target === 'hud' ? docKey(doc) : null);
    if (!got) return false;
    const layout = clone(doc);
    layout.name = got.title;
    layout._studio = Object.assign({}, layout._studio || {}, { title: got.title });
    if (!layout._studio.base && base) layout._studio.base = base;
    // the edit's id only while this window still has it (null, not left out: no id counts as the running edit's)
    const mine = () => E.target === target && E.editId === editId;
    const body = { target, edit: mine() ? editId : null, name: got.name, layout };
    const failed = (e) => (mine() ? saveFailed(e) : strayFailed(e, doc, got.name));
    let r = null;
    try {
      r = await postJSON('/api/save', body);
    } catch (e) {
      if (e.code === 'exists') {
        const k = await ask('Заменить?', 'Тема «' + got.name + '» уже есть. Заменить её этой?', [{ key: 'yes', label: 'Заменить', kind: 'danger' }, { key: 'no', label: 'Отмена' }]);
        if (k !== 'yes') return false;
        if (!mine()) body.edit = null;
        try { r = await postJSON('/api/save', Object.assign(body, { overwrite: true })); } catch (e2) { return failed(e2); }
      } else return failed(e);
    }
    if (!r || !r.ok) return false;
    app.toast('Сохранено: ' + (r.file || got.name));
    app.refreshLayouts();
    if (E.target !== target || E.editId !== editId) return false;    // saved, but this window no longer edits it
    E.doc.name = got.title;
    E.doc._studio = layout._studio;
    E.name = r.name || got.name;
    E.title = got.title;
    E.dirty = false;
    renderBar();
    return true;
  }
  /** A save that failed after this window lost the edit: say why, and offer the document as a file. */
  async function strayFailed(e, doc, name) {
    const why = e.code === 'invalid' && e.body && e.body.errors && e.body.errors.length ? e.body.errors.slice(0, 3).join('; ') : (e.message || String(e));
    const k = await ask('Не сохранилось', 'Тему не удалось сохранить: ' + why + '. Правки в этом окне уже нет. Скачать документ файлом?',
      [{ key: 'dl', label: 'Скачать JSON', kind: 'primary' }, { key: 'no', label: 'Не нужно' }]);
    if (k === 'dl') download(doc, name);
    return false;
  }
  function saveFailed(e) {
    if (e.code === 'invalid') { E.errors = (e.body && e.body.errors) || [e.message]; E.state = 'bad'; renderBar(); }
    else app.toast(e.message || String(e), 'bad');
    return false;
  }
  /** key: the HUD size the document is for ('480x240'; its file gets "@<key>"), or null. */
  function saveDialog(title0, name0, target, key) {
    return new Promise((resolve) => {
      const title = h('input', { type: 'text', value: title0, maxlength: '60' });
      const name = h('input', { type: 'text', value: name0, maxlength: '43', spellcheck: 'false', autocapitalize: 'off' });
      const note = h('div', { class: 'field-note' });
      const ok = h('button', { class: 'primary' }, 'Сохранить');
      const check = () => {
        const good = NAME_RE.test(name.value);
        note.textContent = good ? 'Файл: ' + name.value + (key ? '@' + key : '') + '.json в папке тем ' + (target === 'panel' ? 'приборки' : 'HUD') + ' на стенде' +
          (key ? ' (версия для HUD ' + key.replace('x', '×') + '; тема 800×480 с тем же именем остаётся как есть)' : '')
          : 'Имя файла: начинается с my_, дальше только латинские строчные буквы, цифры и _ (до 40)';
        note.classList.toggle('bad', !good);
        ok.disabled = !good || !title.value.trim();
      };
      name.addEventListener('input', check); title.addEventListener('input', check);
      const dlg = h('dialog', { class: 'dlg' });
      const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
      ok.addEventListener('click', () => done({ title: title.value.trim(), name: name.value }));
      fill(dlg, h('h3', null, 'Сохранить как мою тему'),
        h('div', { class: 'dlg-body' },
          h('label', { class: 'field' }, h('span', null, 'Название'), title),
          h('label', { class: 'field' }, h('span', null, 'Имя файла'), name), note,
          h('p', { class: 'muted' }, 'Встроенная тема не меняется: сохраняется ваша копия. В машину она попадёт, когда вы попросите «залей мою тему».')),
        h('div', { class: 'dlg-buttons' }, ok, h('button', { onclick: () => done(null) }, 'Отмена')));
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
      document.body.appendChild(dlg);
      check();
      dlg.showModal();
      title.focus();
    });
  }
  async function done() {
    if (!E.target) return;
    const target0 = E.target, editId0 = E.editId;
    const still = () => E.target === target0 && E.editId === editId0;
    if (E.dirty) {
      const L = app.S.layouts && app.S.layouts[E.target];
      const saved = L && L.mine.some((e) => e.name === E.name);
      const k = await ask('Выйти без сохранения?', saved
        ? 'Изменения после последнего сохранения пропадут. На дисплее останется сохранённая тема «' + app.titleOf(E.target, E.name) + '».'
        : 'Изменения не сохранены. Если выйти, они пропадут, а на дисплее вернётся прежняя тема.',
        [{ key: 'save', label: 'Сохранить…', kind: 'primary' }, { key: 'leave', label: 'Выйти без сохранения', kind: 'danger' }, { key: 'stay', label: 'Остаться' }]);
      if (!still()) return;                       // the edit ended meanwhile (lost() said so)
      if (k === 'save') { if (!(await save())) return; }
      else if (k !== 'leave') return;
      if (!still()) return;
    }
    const target = E.target;
    let r = null;
    E.ending = true;
    try { r = await postJSON('/api/edit/end', { target, edit: E.editId }); } catch (e) { if (e.code !== 'not_editing') { E.ending = false; app.toast(e.message, 'bad'); return; } }
    E.ending = false;
    close();
    app.refreshLayouts();
    if (r && r.showing) app.toast(TARGET_NAMES[target] + ': показывается «' + app.titleOf(target, r.showing) + '»');
  }

  /* ---------- ghosts: the moved widget at once, cut from its own pixels ---------- */
  function makeGhost(id) {
    const rep = report();
    const rw = rep && (rep.widgets || []).find((x) => x.id === id);
    if (!rw) return null;
    const cut = C.cutWidget(rep, rw, performance.now());
    return { from: rectOf(rw), canvas: cut ? cut.canvas : null, layerKey: cut ? cut.layer.key : null,
      effect: !!cut && cut.layer.kind === 'effect', touched: performance.now() };
  }
  function ensureGhost(id) {
    const g = E.ghosts.get(id);
    if (g) { g.touched = performance.now(); return; }
    const n = makeGhost(id);
    if (n) E.ghosts.set(id, n);
  }
  function hatchPattern(ctx) {
    if (hatch) return hatch;
    const c = document.createElement('canvas'); c.width = 10; c.height = 10;
    const g = c.getContext('2d');
    g.fillStyle = 'rgba(10,12,16,.72)'; g.fillRect(0, 0, 10, 10);
    g.strokeStyle = 'rgba(255,255,255,.28)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(-2, 12); g.lineTo(12, -2); g.stroke();
    hatch = ctx.createPattern(c, 'repeat');
    return hatch;
  }
  function drawGhosts(ctx, t) {
    const rep = report(), now = performance.now();
    E.ghosts.forEach((g, id) => {
      const w = widget(id);
      if (!w) { E.ghosts.delete(id); return; }
      const rw = rep && (rep.widgets || []).find((x) => x.id === id);
      // done once the engine draws it where the document says and its pixels had time to come
      if ((rw && rectEq(rw, w) && now - E.repAt > 700 && !E.drag) || now - g.touched > 6000) { E.ghosts.delete(id); return; }
      if (g.from && rw && rectEq(rw, g.from) && !rectEq(g.from, w)) {
        ctx.fillStyle = hatchPattern(ctx);
        ctx.fillRect(g.from.x, g.from.y, g.from.w, g.from.h);
      }
      let src = g.canvas;
      if (g.effect) {
        const l = C.bench.scene.find((x) => x.key === g.layerKey);
        const c = l && C.drawEffect(l, t);
        if (c) src = c;
      }
      if (src) { ctx.globalAlpha = 0.92; ctx.drawImage(src, w.x, w.y, w.w, w.h); ctx.globalAlpha = 1; }
    });
  }

  /* ---------- drawing the frames ---------- */
  /** A HUD of another size: its free zones (docs/F_SERIES_HUD.md §10.3, estimated), faint, under the frames. */
  function drawFree(ctx, k) {
    const geo = C.bench.geo;
    if (E.target !== 'hud' || !geo || !Array.isArray(geo.HUD_FREE) || !geo.HUD_FREE.length || C.hudSize().design) return;
    ctx.save();
    ctx.setLineDash([3 * k, 5 * k]);
    ctx.lineWidth = k;
    ctx.strokeStyle = 'rgba(62,207,142,.55)';
    ctx.font = Math.round(11 * k) + 'px -apple-system, BlinkMacSystemFont, sans-serif';
    geo.HUD_FREE.forEach((z) => {
      const [x0, y0, x1, y1] = z.box;
      ctx.strokeRect(x0 + 0.5 * k, y0 + 0.5 * k, x1 - x0 - k, y1 - y0 - k);
    });
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(62,207,142,.8)';
    const z = geo.HUD_FREE[geo.HUD_FREE.length - 1];
    ctx.fillText('свободно (примерно)', z.box[0] + 3 * k, z.box[3] - 4 * k);
    ctx.restore();
  }
  function drawOverlay(ctx, d, t) {
    if (!E.doc) return;
    const k = d.scaleK();
    drawFree(ctx, k);
    drawGhosts(ctx, t);
    const sel = widget(E.sel);
    E.doc.widgets.forEach((w) => {
      if (w.id === E.sel || !shownNow(w)) return;
      const locked = isLocked(w);
      ctx.lineWidth = (w.id === E.hover ? 2 : 1) * k;
      ctx.setLineDash(locked ? [4 * k, 4 * k] : []);
      ctx.strokeStyle = w.id === E.hover ? ACCENT : (locked ? LOCKED : FRAME);
      if (locked && w.id !== E.hover && (w.w * w.h > 200000)) return;   // big theme drawings: no frame unless pointed at
      ctx.strokeRect(w.x + 0.5 * k, w.y + 0.5 * k, w.w - k, w.h - k);
    });
    ctx.setLineDash([]);
    if (sel) {
      const locked = isLocked(sel), hidden = !shownNow(sel);
      ctx.lineWidth = 2 * k;
      ctx.strokeStyle = locked ? '#c8cdd7' : ACCENT;
      if (hidden) ctx.setLineDash([6 * k, 4 * k]);
      ctx.strokeRect(sel.x, sel.y, sel.w, sel.h);
      ctx.setLineDash([]);
      // its name above it
      const label = sel.id + (locked ? ' · закреплён' : '') + (hidden ? ' · скрыт сейчас' : '');
      ctx.font = Math.round(13 * k) + 'px -apple-system, BlinkMacSystemFont, sans-serif';
      const tw = ctx.measureText(label).width + 10 * k, th = 18 * k;
      const ly = sel.y - th - 3 * k < 0 ? sel.y + sel.h + 3 * k : sel.y - th - 3 * k;
      ctx.fillStyle = locked ? 'rgba(60,64,72,.92)' : 'rgba(20,90,200,.92)';
      ctx.fillRect(sel.x, ly, tw, th);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, sel.x + 5 * k, ly + 13 * k);
      if (!locked) handlesOf(sel, k).forEach((hd) => {
        ctx.fillStyle = '#fff'; ctx.fillRect(hd.x, hd.y, hd.s, hd.s);
        ctx.strokeStyle = ACCENT; ctx.lineWidth = 1.5 * k; ctx.strokeRect(hd.x, hd.y, hd.s, hd.s);
      });
    }
  }
  function handlesOf(w, k) {
    const s = 9 * k, half = s / 2;
    const xs = { w: w.x, c: w.x + w.w / 2, e: w.x + w.w }, ys = { n: w.y, c: w.y + w.h / 2, s: w.y + w.h };
    return HANDLES.map((dir) => {
      const x = dir.indexOf('w') >= 0 ? xs.w : dir.indexOf('e') >= 0 ? xs.e : xs.c;
      const y = dir.indexOf('n') >= 0 ? ys.n : dir.indexOf('s') >= 0 ? ys.s : ys.c;
      return { dir, x: x - half, y: y - half, s };
    });
  }

  /* ---------- pointer ---------- */
  /** The widgets under p, in the order a click picks: editable before locked, then the topmost. */
  function hits(p) {
    const order = C.CLASS_ORDER;
    return E.doc.widgets.map((w, i) => ({ w, i }))
      .filter(({ w }) => (shownNow(w) || w.id === E.sel) && inside(p, w))
      .sort((a, b) => (isLocked(a.w) - isLocked(b.w))
        || ((order[b.w.class || 'content'] || 0) - (order[a.w.class || 'content'] || 0))
        || ((b.w.z || 0) - (a.w.z || 0)) || (b.i - a.i))
      .map((x) => x.w);
  }
  function handleAt(p, k) {
    const sel = widget(E.sel);
    if (!sel || isLocked(sel)) return null;
    const pad = 4 * k;
    const hd = handlesOf(sel, k).find((x) => p.x >= x.x - pad && p.x <= x.x + x.s + pad && p.y >= x.y - pad && p.y <= x.y + x.s + pad);
    return hd ? hd.dir : null;
  }
  function onDown(d, ev) {
    if (d.target !== E.target || ev.button !== 0) return;
    ev.preventDefault();
    // the keys (arrows, Delete, Cmd+D) go to the picture now, not to a field of the inspector
    if (document.activeElement && document.activeElement !== d.canvas) document.activeElement.blur();
    d.canvas.focus({ preventScroll: true });
    const p = d.toTarget(ev);
    const dir = handleAt(p, p.k);
    let w = dir ? widget(E.sel) : hits(p)[0];
    if (!w) { select(null); return; }
    if (w.id !== E.sel) select(w.id);
    if (isLocked(w)) return;
    d.canvas.setPointerCapture(ev.pointerId);
    E.drag = { d, id: w.id, mode: dir ? 'resize' : 'move', dir, start: p, orig: rectOf(w), snap: JSON.stringify(E.doc), moved: false };
  }
  function onMove(d, ev) {
    if (d.target !== E.target) return;
    const p = d.toTarget(ev);
    const g = E.drag;
    if (!g) {
      const dir = handleAt(p, p.k);
      const top = dir ? null : hits(p)[0];
      d.canvas.style.cursor = dir ? CURSORS[dir] : top ? (isLocked(top) ? 'pointer' : 'move') : 'default';
      const hov = top ? top.id : null;
      if (hov !== E.hover) { E.hover = hov; C.bench.dirty = true; }
      return;
    }
    const w = widget(g.id);
    if (!w) return;
    const dx = Math.round(p.x - g.start.x), dy = Math.round(p.y - g.start.y);
    if (!g.moved && Math.abs(dx) + Math.abs(dy) < 2) return;
    if (!g.moved) { g.moved = true; ensureGhost(g.id); }
    const o = g.orig;
    if (g.mode === 'move') setRect(w, { x: o.x + dx, y: o.y + dy, w: o.w, h: o.h });
    else setRect(w, resized(o, g.dir, dx, dy, ev.shiftKey));
    const gh = E.ghosts.get(g.id);
    if (gh) gh.touched = performance.now();
    C.bench.dirty = true;
    inspector.refresh();
  }
  function resized(o, dir, dx, dy, keep) {
    const [W, H] = size();
    let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
    if (dir.indexOf('w') >= 0) x0 = Math.min(x1 - MIN, Math.max(0, o.x + dx));
    if (dir.indexOf('e') >= 0) x1 = Math.max(x0 + MIN, Math.min(W, x1 + dx));
    if (dir.indexOf('n') >= 0) y0 = Math.min(y1 - MIN, Math.max(0, o.y + dy));
    if (dir.indexOf('s') >= 0) y1 = Math.max(y0 + MIN, Math.min(H, y1 + dy));
    if (keep && o.h > 0) {
      // Shift keeps the aspect ratio: the bigger change leads, the opposite corner (or edge middle) stays put
      const ratio = o.w / o.h;
      let nw = x1 - x0, nh = y1 - y0;
      if (dir.length === 1 ? (dir === 'n' || dir === 's') : Math.abs(nh - o.h) * ratio > Math.abs(nw - o.w)) nw = nh * ratio; else nh = nw / ratio;
      if (dir.indexOf('w') >= 0) x0 = x1 - nw; else if (dir.indexOf('e') >= 0) x1 = x0 + nw; else { x0 = o.x + (o.w - nw) / 2; x1 = x0 + nw; }
      if (dir.indexOf('n') >= 0) y0 = y1 - nh; else if (dir.indexOf('s') >= 0) y1 = y0 + nh; else { y0 = o.y + (o.h - nh) / 2; y1 = y0 + nh; }
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  function onUp(d, ev) {
    const g = E.drag;
    if (!g || d.target !== E.target) return;
    E.drag = null;
    try { d.canvas.releasePointerCapture(ev.pointerId); } catch (e) { /* gone */ }
    if (!g.moved) return;
    // one undo step for the whole drag, and the draft at once
    E.undo.push(g.snap);
    if (E.undo.length > UNDO_MAX) E.undo.shift();
    E.redo = []; E.lastKind = null;
    E.dirty = true;
    sendDraft();
    inspector.refresh();
    renderBar();
  }

  /* ---------- keys ---------- */
  function onKey(ev) {
    if (!E.target || document.querySelector('dialog[open]')) return;
    const tag = (ev.target && ev.target.tagName) || '';
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (ev.target && ev.target.isContentEditable);
    const mod = ev.metaKey || ev.ctrlKey;
    if (typing) return;           // a field keeps its own keys (its own undo too)
    if (mod && (ev.key === 'z' || ev.key === 'Z')) { ev.preventDefault(); if (ev.shiftKey) redo(); else undo(); return; }
    if (mod && (ev.key === 'y' || ev.key === 'Y')) { ev.preventDefault(); redo(); return; }
    if (mod && (ev.key === 'd' || ev.key === 'D')) { ev.preventDefault(); duplicate(); return; }
    if (ev.key === 'Escape') { select(null); return; }
    const w = widget(E.sel);
    if (!w) return;
    if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); remove(); return; }
    const step = ev.shiftKey ? 10 : 1;
    const mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
    if (!mv || isLocked(w)) return;
    ev.preventDefault();
    ensureGhost(w.id);
    edit(() => setRect(w, { x: w.x + mv[0], y: w.y + mv[1], w: w.w, h: w.h }), 'arrow:' + w.id, 400);
  }

  /* ---------- the toolbar ---------- */
  function buildBar() {
    bar = $('#editBar');
    const b = (label, fn, cls, title) => h('button', { class: cls || '', onclick: fn, title: title || null }, label);
    bar.refs = {
      title: h('span', { class: 'eb-title' }),
      undo: b('↶ Отменить', undo, '', 'Cmd/Ctrl+Z'),
      redo: b('↷ Вернуть', redo, '', 'Shift+Cmd/Ctrl+Z'),
      dup: b('Дублировать', duplicate, '', 'Cmd/Ctrl+D'),
      del: b('Удалить', remove, 'danger-soft', 'Delete'),
      dl: b('Скачать JSON', () => download(E.doc, E.name)),
      save: b('Сохранить как мою', save, 'primary'),
      done: b('Готово', done),
      toggles: h('div', { class: 'eb-toggles' }),
      state: h('span', { class: 'eb-state' }),
      errors: h('div', { class: 'eb-errors', hidden: true }),
      warns: h('details', { class: 'eb-warns', hidden: true }),
    };
    const r = bar.refs;
    fill(bar,
      h('div', { class: 'eb-row' }, r.title, h('span', { class: 'grow' }), r.undo, r.redo, h('span', { class: 'sep' }), r.dup, r.del,
        h('span', { class: 'sep' }), r.dl, r.save, r.done),
      h('div', { class: 'eb-row' }, r.toggles, h('span', { class: 'grow' }), r.state),
      r.errors, r.warns);
    app.makeToggles(r.toggles, ['night', 'music', 'map', 'alert']);
  }
  function renderBar() {
    document.body.classList.toggle('editing', !!E.target);
    if (!bar) return;
    bar.hidden = !E.target;
    if (!E.target) return;
    const r = bar.refs, sel = widget(E.sel), locked = sel && isLocked(sel);
    const key = E.target === 'hud' ? docKey(E.doc) : null;
    fill(r.title, 'Правка: ', h('b', null, (E.doc && E.doc.name) || E.title),
      h('span', { class: 'muted' }, ' · ' + E.name + (key ? '@' + key : '') + ' · ' + TARGET_NAMES[E.target]),
      key ? h('span', { class: 'badge', title: 'Окно и значки BMW на этом HUD примерные (±15 px)' }, 'версия ' + key.replace('x', '×')) : null,
      E.dirty ? h('span', { class: 'badge warn' }, 'не сохранено') : null);
    r.undo.disabled = !E.undo.length; r.redo.disabled = !E.redo.length;
    r.dup.disabled = !sel || locked; r.del.disabled = !sel || locked;
    const st = E.state === 'sending' || E.state === 'waiting' ? 'Перерисовываем…'
      : E.state === 'bad' ? 'Движок не принял правку — на экране последний годный вариант'
        : E.ms !== null ? 'Перерисовано за ' + E.ms + ' мс' : '';
    r.state.textContent = st;
    r.state.className = 'eb-state ' + E.state;
    r.errors.hidden = !E.errors.length;
    fill(r.errors, E.errors.map((x) => h('div', null, x)));
    r.warns.hidden = !E.warnings.length;
    fill(r.warns, h('summary', null, 'Замечания движка: ' + E.warnings.length), h('ul', null, E.warnings.map((x) => h('li', null, x))));
  }

  /* ---------- the public side ---------- */
  const api = {
    get target() { return E.target; },
    start,
    select: (id) => { if (E.target) select(id); },
    attach() {
      buildBar();
      inspector = createInspector($('#inspector'), {
        E, widget, report, size, isLocked, shownNow, hiddenList, edit, select, remove, duplicate, clampRect,
        data: () => E.data,
      });
      Object.keys(app.displays).forEach((t) => {
        const d = app.displays[t];
        d.canvas.tabIndex = -1;       // focusable, not in the Tab order: it takes the keys after a click
        d.canvas.addEventListener('pointerdown', (ev) => onDown(d, ev));
        d.canvas.addEventListener('pointermove', (ev) => onMove(d, ev));
        d.canvas.addEventListener('pointerup', (ev) => onUp(d, ev));
        d.canvas.addEventListener('pointercancel', (ev) => onUp(d, ev));
        d.canvas.addEventListener('pointerleave', () => { if (E.hover && !E.drag) { E.hover = null; C.bench.dirty = true; } });
      });
      document.addEventListener('keydown', onKey);
      window.addEventListener('beforeunload', (ev) => { if (E.target && E.dirty) { ev.preventDefault(); ev.returnValue = ''; } });
    },
    drawOverlay,
    busy: () => !!E.drag || E.ghosts.size > 0,
    debug: () => E,                 // for the browser console: window.studio.editor.debug()
    hitsAt: (x, y) => (E.doc ? hits({ x, y }).map((w) => w.id) : []),
    render() {
      renderBar();
      if (inspector) inspector.refresh();
    },
    onReport(m) {
      if (m.target !== E.target) return;
      E.repAt = performance.now();
      if (E.resend) { E.resend = false; draftSoon(0); }
      if (E.pending && typeof E.pending.seq === 'number' && m.seq >= E.pending.seq) { E.sentIds = E.pending.ids; E.pending = null; }
      inspector.refresh();
    },
    onVisible(m) { if (m.target === E.target) inspector.refresh(); },
    /** The app restarted: the server replays the last accepted draft; send the document as it is now once it's up. */
    onHello() { if (E.target) E.resend = true; },
    onDraftResult() { /* our own drafts are answered over HTTP; the broadcast copy is for other windows */ },
    onStudio(s) {
      if (!E.target || E.inflight || E.ending) return;
      const ed = s.editing && s.editing[E.target];
      if (!stillOurs()) return;
      if (ed && ed.id === E.editId && ed.name !== E.name) { E.name = ed.name; renderBar(); }
    },
  };
  // a type's name for others (the inspector)
  api.typeName = typeName;
  return api;
}
