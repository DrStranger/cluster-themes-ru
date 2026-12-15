// Cat Clusters Studio: the simple page. Both displays live (the cluster on top, the HUD under it), a theme gallery
// and the drive mode per display, the six situations with their toggles, the demo and shift-light shows, and
// «Проверка для машины». «Изменить» opens the constructor (editor.js). The contract: bench/studio/API.md.

import { getJSON, postJSON, readEvents } from './api.js';
import * as C from './compositor.js';
import { h, fill, $, ask } from './dom.js';
import { createEditor } from './editor.js';
import { TARGET_NAMES, DEMO_REASONS } from './words.js';

const TARGETS = ['panel', 'hud'];
// the HUD's two sizes (the bench's hello, POST /api/bench/hud): a G-series HUD, or the F40's F-series one
const HUD_SIZES = [['800x480', 'G-серия 800×480'], ['480x240', 'F40 480×240']];
/**
 * The windshield's part of the HUD the card shows by default: around the visible window, as the previews crop it
 * (800x480: 90,47 620x386, previews.py:46), rounded and kept on the target.
 */
function hudCrop() {
  const [W, H] = C.bench.targets.hud || [800, 480];
  const win = (C.bench.geo && C.bench.geo.HUD_WINDOW) || { x: 120, y: 100, w: 560, h: 280 };
  const x = Math.max(0, Math.min(W - 1, Math.round(win.x - 0.054 * win.w))), y = Math.max(0, Math.min(H - 1, Math.round(win.y - 0.19 * win.h)));
  return { x, y, w: Math.max(1, Math.min(W - x, Math.round(1.107 * win.w))), h: Math.max(1, Math.min(H - y, Math.round(1.38 * win.h))) };
}
const MODES = [['comfort', 'Comfort'], ['sport', 'Sport'], ['eco', 'Eco']];
const NAV = [['off', 'Нет'], ['turn', 'Поворот'], ['roundabout', 'Кольцо'], ['lanes', 'Полосы'], ['woc', 'От «Карт»']];
const ALERT = [['off', 'Нет'], ['amber', 'Жёлтое'], ['red', 'Красное'], ['both', 'Оба']];

/** Everything the page knows, from the event stream and the API. */
const S = {
  conn: false,
  build: null, appState: null, appStartAt: 0,
  studio: null,
  reports: { panel: null, hud: null },
  checks: { panel: null, hud: null },
  status: { panel: '', hud: '' },
  values: {},
  layouts: null,
  scenarios: [],
  demoMsg: '', demoMsgUntil: 0,
};

/* ---------- small helpers ---------- */
function toast(text, kind) {
  const el = h('div', { class: 'toast ' + (kind || '') }, text);
  $('#toasts').appendChild(el);
  setTimeout(() => { el.classList.add('gone'); setTimeout(() => el.remove(), 400); }, kind === 'bad' ? 7000 : 4000);
}
/** Runs a request; a failure becomes a toast with the server's Russian message. */
async function act(p) {
  try { return await p; } catch (e) { toast(e.message || String(e), 'bad'); return null; }
}
const fonts = {};
/** The target's fonts (/api/fonts); the list carries .palette: the fonts of the HUD's size now (480x240), or null. */
function fontsOf(target) {
  if (!fonts[target]) {
    fonts[target] = getJSON('/api/fonts/' + target).then((j) => {
      const list = j.fonts || [];
      list.palette = Array.isArray(j.paletteNow) ? j.paletteNow : null;
      list.key = j.key || null;
      return list;
    }).catch(() => { delete fonts[target]; return []; });
  }
  return fonts[target];
}
let themesP = null, iconsP = null;
function themes() {
  if (!themesP) themesP = getJSON('/api/themes').catch(() => { themesP = null; return { themes: {}, hudThemes: [] }; });
  return themesP;
}
function icons() {
  if (!iconsP) iconsP = getJSON('/api/icons').then((j) => j.icons || []).catch(() => { iconsP = null; return []; });
  return iconsP;
}
/** A layout's title for the driver: the gallery's, «Выключено» for off, else its name. */
function titleOf(target, name) {
  if (!name) return '—';
  if (name === 'off') return 'Выключено';
  const L = S.layouts && S.layouts[target];
  if (L) {
    const e = L.builtin.concat(L.mine).find((x) => x.name === name);
    if (e) return e.title;
  }
  return name;
}

/* ---------- the displays ---------- */
const displays = {};

function makeDisplay(target) {
  const d = { target, full: false, flash: null };
  d.canvas = h('canvas', { class: 'view' });
  d.ctx = d.canvas.getContext('2d');
  d.msg = h('div', { class: 'stage-msg', hidden: true });
  d.tag = h('div', { class: 'stage-tag', hidden: true });
  d.stage = h('div', { class: 'stage' }, d.canvas, d.msg, d.tag);
  d.themeLabel = h('span', { class: 'theme-label' });
  d.sizeTag = h('span', { class: 'badge warn size-tag', hidden: true });
  d.editBtn = h('button', { class: 'edit-btn', onclick: () => startEdit(target) }, 'Изменить');
  d.modes = h('div', { class: 'seg modes' }, MODES.map(([m, label]) => h('button', { 'data-v': m, onclick: () => setDrive(m) }, label)));
  d.caption = h('div', { class: 'caption' });
  d.resume = h('div', { class: 'resume', hidden: true });
  d.fullBox = h('input', { type: 'checkbox', onchange: () => { d.full = d.fullBox.checked; C.bench.dirty = true; } });
  const fullSwitch = target === 'hud' ? h('label', { class: 'chk' }, d.fullBox, 'весь кадр') : null;
  d.gallery = h('div', { class: 'gallery ' + target });
  d.status = h('div', { class: 'status-line' });
  d.checkHead = h('button', { class: 'check-head', onclick: () => { d.checkOpen = !d.checkOpen; renderCheck(target); } });
  d.checkList = h('ul', { class: 'check-items', hidden: true });
  d.check = h('div', { class: 'check' }, d.checkHead, d.checkList);
  d.card = h('section', { class: 'card', 'data-target': target },
    h('div', { class: 'card-head' },
      h('h2', null, TARGET_NAMES[target]), d.sizeTag, d.themeLabel, d.editBtn, h('span', { class: 'grow' }), fullSwitch, d.modes),
    d.caption, d.resume, d.stage, d.check, d.gallery, d.status);
  d.crop = () => {
    const [W, H] = C.bench.targets[target] || [800, 480];
    return target === 'hud' && !d.full ? hudCrop() : { x: 0, y: 0, w: W, h: H };
  };
  /** The point under a pointer event, in target px; k: target px per CSS px. */
  d.toTarget = (ev) => {
    const r = d.canvas.getBoundingClientRect(), cr = d.crop();
    const k = cr.w / Math.max(1, r.width);
    return { x: cr.x + (ev.clientX - r.left) * k, y: cr.y + (ev.clientY - r.top) * cr.h / Math.max(1, r.height), k };
  };
  d.scaleK = () => d.crop().w / Math.max(1, d.canvas.getBoundingClientRect().width || d.crop().w);
  d.held = null;                 // the last complete picture, shown while a rebuild's new layers wait for their pixels
  d.draw = (t) => {
    const [W, H] = C.bench.targets[target] || [800, 480];
    const cr = d.crop();
    if (d.canvas.width !== cr.w || d.canvas.height !== cr.h) {
      d.canvas.width = cr.w; d.canvas.height = cr.h; d.held = null;
      d.stage.style.setProperty('--aspect', (cr.w / cr.h).toFixed(4));    // the card takes the crop's aspect
    }
    const ctx = d.ctx;
    // after a rebuild every layer is new and its pixels come a moment later: keep the last whole picture up to 3 s
    // instead of flashing a half-empty one
    const waiting = C.layersOf(target).some((l) => l.kind === 'image' && !C.bench.pxAt.has(l.key));
    if (!waiting) d.waitSince = 0; else if (!d.waitSince) d.waitSince = t;
    if (waiting && d.held && t - d.waitSince < 3000) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cr.w, cr.h);
      ctx.drawImage(d.held, 0, 0);
      ctx.setTransform(1, 0, 0, 1, -cr.x, -cr.y);
    } else {
      ctx.setTransform(1, 0, 0, 1, -cr.x, -cr.y);
      const night = !!(S.studio && S.studio.toggles && S.studio.toggles.night === true);
      C.drawView(ctx, target, W, H, t, { backdrop: true, car: true, night });
      if (!waiting) {
        if (!d.held) d.held = document.createElement('canvas');
        if (d.held.width !== cr.w || d.held.height !== cr.h) { d.held.width = cr.w; d.held.height = cr.h; }
        const g = d.held.getContext('2d');
        g.clearRect(0, 0, cr.w, cr.h);
        g.drawImage(d.canvas, 0, 0);
      }
    }
    if (waiting && t - d.waitSince < 3100) C.bench.dirty = true;    // look again next frame
    if (editor.target === target) editor.drawOverlay(ctx, d, t);
    else drawFlash(ctx, d, t);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };
  displays[target] = d;
  return d;
}

/** Where a report widget is on screen: the HUD's place moves and scales the whole layout (hud.js _place). */
function placed(rep, r) {
  const p = rep.place;
  if (!p || rep.editHud) return r;
  const sc = p.scale || 1, b = p.box || { x: 0, y: 0, w: 0, h: 0 };
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  return { x: p.x + cx + (r.x - cx) * sc, y: p.y + cy + (r.y - cy) * sc, w: r.w * sc, h: r.h * sc };
}
function flash(target, id) {
  const d = displays[target];
  d.flash = { id, until: performance.now() + 1800 };
  d.stage.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  C.bench.dirty = true;
}
function drawFlash(ctx, d, t) {
  const f = d.flash;
  if (!f) return;
  if (t > f.until) { d.flash = null; return; }
  const rep = S.reports[d.target];
  const rw = rep && (rep.widgets || []).find((w) => w.id === f.id);
  if (!rw) return;
  const r = placed(rep, rw), k = d.scaleK();
  const on = Math.floor((f.until - t) / 300) % 2 === 0;
  ctx.lineWidth = 3 * k;
  ctx.strokeStyle = on ? '#ffd23f' : 'rgba(255,210,63,.35)';
  ctx.strokeRect(r.x - 2 * k, r.y - 2 * k, r.w + 4 * k, r.h + 4 * k);
}

function frame(t) {
  const busy = C.animated() || editor.busy(t) || TARGETS.some((x) => displays[x].flash);
  if (C.bench.dirty || busy) {
    C.bench.dirty = false;
    TARGETS.forEach((x) => displays[x].draw(t));
  }
  requestAnimationFrame(frame);
}

/* ---------- rendering the page from S ---------- */
/** The header's HUD size control: the size the bench's hello says now. */
function renderHudSize() {
  const box = $('#hudSize');
  if (!box) return;
  const now = C.hudSize().key;
  box.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('on', b.dataset.v === now);
    b.disabled = !S.conn || !!editor.target || S.hudBusy;
  });
  box.title = editor.target ? 'Сначала закончите правку' : 'Какой HUD у машины, как его сообщает cluster-render: G-серия (X3 и другие) 800×480 или F-серия F40 480×240. Окно и значки BMW для F40 примерные (±15 px), пока нет замера на машине.';
}
async function setHudSize(size) {
  if (size === C.hudSize().key || S.hudBusy) return;
  S.hudBusy = true; renderHudSize();
  const r = await act(postJSON('/api/bench/hud', { size }));
  S.hudBusy = false; renderHudSize();
  if (r && r.changed) toast('HUD ' + size.replace('x', '×') + ': приложение переподключается к cluster-render и рисует HUD заново');
}

function renderHeader() {
  renderHudSize();
  const pill = $('#buildPill');
  const b = S.build;
  let text = 'Подключаемся…', cls = '';
  if (!S.conn) { text = 'Нет связи со стендом'; cls = 'bad'; }
  else if (b && b.state === 'building') { text = 'Собирается…' + (b.since ? ' ' + Math.max(0, Math.round((Date.now() - b.since) / 1000)) + ' с' : ''); cls = 'busy'; }
  else if (b && b.state === 'failed') { text = 'Ошибка сборки'; cls = 'bad click'; }
  else if (S.appState === 'stopped') { text = 'Приложение остановлено'; cls = 'bad'; }
  else if (S.appState === 'running') { text = 'Работает'; cls = 'ok'; }
  pill.textContent = text;
  pill.className = 'pill ' + cls;
  pill.title = b && b.state === 'failed' ? 'Нажмите, чтобы увидеть ошибку' : (b && b.ms ? 'Сборка заняла ' + (b.ms / 1000).toFixed(1) + ' с' : '');
}
$('#buildPill').addEventListener('click', () => {
  const b = S.build;
  if (!b || b.state !== 'failed') return;
  ask('Ошибка сборки', h('pre', { class: 'errtext' }, b.error || 'Подробностей нет'), [{ key: 'ok', label: 'Понятно', kind: 'primary' }]);
});

function renderDisplay(target) {
  const d = displays[target], rep = S.reports[target], st = S.studio;
  const editingHere = editor.target === target;
  const editingElsewhere = editor.target && !editingHere;
  // the theme line
  if (rep) {
    const mine = /^my_/.test(rep.active);
    // a my_ theme (or a draft) is named by its JSON title ("Моя Track"); a built-in by its option label
    const label = rep.active === 'off' ? 'Выключено' : mine ? (rep.title || titleOf(target, rep.active) || rep.label) : (rep.label || titleOf(target, rep.active));
    fill(d.themeLabel, 'Тема: ', h('b', null, label),
      mine ? h('span', { class: 'badge' }, 'моя') : null, rep.draft ? h('span', { class: 'badge edit' }, 'черновик') : null);
  } else fill(d.themeLabel, 'Тема: …');
  d.editBtn.hidden = editingHere;
  // an edit running in another window: «Продолжить» in its banner takes it over, «Изменить» would throw it away
  const edRunning = !!(st && st.editing && st.editing[target]);
  d.editBtn.disabled = !rep || rep.active === 'off' || !!editor.target || !S.conn || (edRunning && !editingHere);
  d.editBtn.title = rep && rep.active === 'off' ? 'Тема выключена: сначала выберите тему в галерее' : 'Сделать свою копию этой темы и поправить её';
  // the drive mode row: one state for both (it is one car)
  const drive = st && st.drive;
  d.modes.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === drive));
  // the caption: which theme each mode shows
  fill(d.caption, captionOf(target, rep));
  // an edit left running (another tab, or before a reload)
  const ed = st && st.editing && st.editing[target];
  d.resume.hidden = !(ed && !editingHere);
  if (ed && !editingHere) {
    fill(d.resume, h('span', null, 'Идёт правка темы «' + (ed.title || ed.name) + '».'),
      h('button', { class: 'primary', onclick: () => resumeEdit(target), disabled: !!editor.target }, 'Продолжить'),
      h('button', { onclick: () => act(postJSON('/api/edit/end', { target })).then(refreshLayouts) }, 'Закончить'));
  }
  // the message over the stage
  let msg = '';
  if (!S.conn) msg = 'Нет связи со стендом. Запустите его снова: двойной щелчок по «Cat Clusters Studio.command».';
  else if (S.build && S.build.state === 'building') msg = 'Собирается… Это несколько секунд.';
  else if (S.build && S.build.state === 'failed') msg = 'Ошибка сборки: приложение не запустилось. Нажмите «Ошибка сборки» вверху.';
  else if (S.appState === 'stopped') msg = 'Приложение остановлено. Нажмите «Перезапустить».';
  else if (!rep) msg = 'Ждём картинку…';
  d.msg.hidden = !msg;
  d.msg.textContent = msg;
  const tag = rep && rep.active === 'off' ? (target === 'panel' ? 'Тема выключена: видна штатная приборка BMW' : 'HUD выключен: виден штатный HUD BMW')
    : rep && rep.ready === false ? 'Ждём связь с cluster-render' : '';
  d.tag.hidden = !tag || !!msg;
  d.tag.textContent = tag;
  d.status.textContent = S.status[target] || '';
  // a HUD of another size than 800x480: its size, and that its window and BMW's items are estimates
  if (target === 'hud') {
    const hs = C.hudSize();
    d.sizeTag.hidden = hs.design;
    d.sizeTag.textContent = hs.key.replace('x', '×') + (hs.estimated ? ' · примерно' : '');
    d.sizeTag.title = hs.estimated ? 'HUD F-серии (F40): окно и значки BMW примерные (±15 px), пока нет замера на машине' : '';
  }
  d.card.classList.toggle('editing', editingHere);
  d.card.classList.toggle('mini', !!editingElsewhere);
  // while the other display is edited, this one stays live, small, at the top of the side column
  const home = editingElsewhere ? $('#side') : $('#displays');
  if (d.card.parentNode !== home) {
    if (editingElsewhere) home.insertBefore(d.card, home.firstChild);
    else home.insertBefore(d.card, target === 'panel' ? home.firstChild : null);
  }
  renderGallery(target);
  renderCheck(target);
}

function captionOf(target, rep) {
  if (!rep) return '';
  if (rep.draft || editor.target === target) return 'Сейчас показывается черновик правки';
  if (rep.forced) return 'Показывается ваша тема «' + titleOf(target, rep.forced) + '» (поверх режимов)';
  if (!rep.byMode) return ['Смена по режимам выключена · всегда «' + titleOf(target, rep.hudLayout) + '»'];
  const modes = rep.modes || {};
  const parts = [];
  MODES.forEach(([m, label], i) => {
    if (i) parts.push(' · ');
    const txt = label + ' → ' + titleOf(target, modes[m]);
    parts.push(rep.driveMode === m ? h('b', null, txt) : txt);
  });
  if (!rep.driveMode) parts.push(h('span', { class: 'muted' }, ' (режим ещё не выбран: показывается «' + titleOf(target, rep.hudLayout) + '»)'));
  return parts;
}

function renderGallery(target) {
  const d = displays[target], L = S.layouts && S.layouts[target], rep = S.reports[target];
  if (!L) { fill(d.gallery, h('div', { class: 'muted' }, 'Загружаем темы…')); return; }
  const active = rep ? rep.active : null;
  const locked = editor.target === target;
  const key = JSON.stringify([L, active, locked]);
  if (d.galleryKey === key) return;
  d.galleryKey = key;
  // a HUD of another size: its pictures are of that size (or the 800x480 ones, letterboxed); a theme without a
  // version of its own for the size is drawn fitted from its 800x480 one
  const sized = target === 'hud' && L.key && L.key !== '800x480';
  d.gallery.classList.toggle('sized', !!sized);
  const sizeRu = sized ? L.key.replace('x', '×') : '';
  const card = (e, mine) => {
    const on = e.name === active;
    const pic = e.preview ? h('img', { src: e.preview + '?size=small', alt: '', loading: 'lazy', draggable: 'false' })
      : h('div', { class: 'nopic' }, e.name === 'off' ? 'BMW' : e.title);
    const fit = sized && e.source === 'fit';
    return h('button', { class: 'theme' + (on ? ' on' : '') + (mine ? ' mine' : '') + (e.name === 'off' ? ' off' : ''), disabled: locked,
      title: (on ? 'Показывается сейчас' : 'Показать «' + e.title + '»') + (fit ? '. Нет версии для HUD ' + sizeRu + ': показывается уменьшенная тема 800×480' : ''),
      onclick: () => look(target, e.name) },
    pic, h('span', { class: 'theme-name' }, e.title, mine ? h('span', { class: 'badge' }, 'моя') : null,
      fit ? h('span', { class: 'badge warn' }, 'уменьшена') : null));
  };
  fill(d.gallery, L.mine.map((e) => card(e, true)), L.builtin.map((e) => card(e, false)));
}

function renderCheck(target) {
  const d = displays[target], c = S.checks[target];
  const key = JSON.stringify([c, d.checkOpen, editor.target === target]);
  if (d.checkKey === key) return;
  d.checkKey = key;
  const verdict = c ? c.verdict : 'wait';
  d.check.className = 'check v-' + verdict;
  fill(d.checkHead, h('span', { class: 'dot' }), h('span', { class: 'check-label' }, 'Проверка для машины: '),
    h('b', null, c ? c.title : 'ждём отчёт движка…'), h('span', { class: 'chev' }, d.checkOpen ? '▴' : '▾'));
  d.checkList.hidden = !d.checkOpen || !c;
  if (!c) return;
  fill(d.checkList, (c.items || []).map((it) => h('li', { class: 'lvl-' + it.level + (it.widget ? ' has-widget' : ''),
    title: it.widget ? 'Показать на картинке' : null,
    onclick: it.widget ? () => (editor.target === target ? editor.select(it.widget) : flash(target, it.widget)) : null }, it.text)));
}

/** When the app started, as near as the page knows: a start it saw, else the end of the last build. */
function appStarted() {
  const b = S.build && S.build.state === 'ok' && S.build.since ? S.build.since : 0;
  return Math.max(b, S.appStartAt || 0) || Date.now();
}

/* the side column: situations, toggles, shows */
const toggleViews = [];    // every rendered set of toggles (the side column and the editor's toolbar)
/** Builds the toggle controls into el; which: the subset to show. */
function makeToggles(el, which) {
  const v = { el, which, parts: {} };
  const sw = (key, label) => {
    const b = h('button', { class: 'switch', onclick: () => setToggle(key, !(S.studio && S.studio.toggles[key] === true)) }, h('span', { class: 'knob' }), label);
    v.parts[key] = b;
    return b;
  };
  const seg = (key, label, opts) => {
    const box = h('div', { class: 'seg' }, opts.map(([val, t]) => h('button', { 'data-v': val, onclick: () => setToggle(key, val) }, t)));
    v.parts[key] = box;
    return h('div', { class: 'tg-row' }, h('span', { class: 'tg-label' }, label), box);
  };
  const rows = [];
  if (which.indexOf('night') >= 0) rows.push(sw('night', 'Ночь'));
  if (which.indexOf('music') >= 0) rows.push(sw('music', 'Музыка'));
  if (which.indexOf('map') >= 0) rows.push(sw('map', 'Карта Waze'));
  const switches = h('div', { class: 'switches' }, rows);
  fill(el, switches,
    which.indexOf('nav') >= 0 ? seg('nav', 'Навигация', NAV) : null,
    which.indexOf('alert') >= 0 ? seg('alert', 'Предупреждение', ALERT) : null,
    h('div', { class: 'tg-hints' }));
  toggleViews.push(v);
  return v;
}
function renderToggles() {
  const t = (S.studio && S.studio.toggles) || {};
  toggleViews.forEach((v) => {
    Object.keys(v.parts).forEach((k) => {
      const p = v.parts[k];
      if (p.classList.contains('switch')) { p.classList.toggle('on', t[k] === true); p.setAttribute('aria-pressed', t[k] === true ? 'true' : 'false'); }
      else p.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === t[k]));
    });
    const hints = [];
    if (t.alert === 'red') hints.push('Красное держится, пока включено; в машине BMW снимает его через 20 с');
    if ((t.alert === 'amber' || t.alert === 'both') && Date.now() - appStarted() < 60000) {
      hints.push('Первую минуту после запуска Check Control пишет «Message 40» вместо названия (так и в машине)');
    }
    if (t.night === null) hints.push('Ночь сейчас по настоящим часам (так выставил инженерный режим)');
    fill(v.el.querySelector('.tg-hints'), hints.map((x) => h('p', { class: 'hint' }, x)));
  });
}

let sitButtons = {};
function renderSituations() {
  const box = $('#situations');
  sitButtons = {};
  fill(box, S.scenarios.map((s) => {
    const b = h('button', { class: 'sit', title: s.hint, onclick: () => applyScenario(s.id) }, h('b', null, s.title), h('span', null, s.hint));
    sitButtons[s.id] = b;
    return b;
  }));
  renderSituationState();
}
function renderSituationState() {
  const cur = S.studio && S.studio.scenario;
  Object.keys(sitButtons).forEach((id) => sitButtons[id].classList.toggle('on', id === cur));
  $('#sitNote').textContent = S.studio && S.studio.scenario === null ? 'Сигналы заданы в инженерном режиме' : '';
}

function renderShows() {
  const v = S.values || {};
  const demo = v.demo || {};
  const left = Math.max(demo.panel || 0, demo.hud || 0);
  const playing = left > 0 || !!(S.studio && S.studio.demo && S.studio.demo.playing);
  const b = $('#demoBtn');
  b.textContent = playing ? 'Остановить показ' + (left > 0 ? ' · ' + Math.ceil(left / 1000) + ' с' : '') : 'Демо-показ 60 с';
  b.classList.toggle('on', playing);
  const ab = $('#alertsBtn');
  if (ab) {
    const aLeft = v.alertsDemo || 0, aOn = aLeft > 0 || !!(S.studio && S.studio.alertsDemo && S.studio.alertsDemo.playing);
    const step = v.alertsStep;
    ab.textContent = aOn ? 'Остановить уведомления' + (aLeft > 0 ? ' · ' + Math.ceil(aLeft / 1000) + ' с' : '') + (step ? ' · ' + (step.i + 1) + '/' + step.n : '') : 'Уведомления BMW 59 с';
    ab.classList.toggle('on', aOn);
  }
  const st = v.shiftTest || {};
  $('#shiftBtn').classList.toggle('on', !!(st.panel || st.hud));
  const note = $('#showNote');
  note.textContent = Date.now() < S.demoMsgUntil ? S.demoMsg : (v.hold ? 'На время показа скорость стоит на нуле' : 'Скорость на время показа станет 0, потом вернётся');
}

function renderAll() {
  renderHeader();
  TARGETS.forEach(renderDisplay);
  renderToggles();
  renderSituationState();
  renderShows();
  editor.render();
}

/* ---------- actions ---------- */
async function setDrive(mode) {
  const r = await act(postJSON('/api/drive', { mode }));
  if (r && r.studio) { S.studio = r.studio; renderAll(); }
}
async function setToggle(key, value) {
  const r = await act(postJSON('/api/toggles', { [key]: value }));
  if (r && r.studio) { S.studio = r.studio; renderAll(); }
}
async function applyScenario(id) {
  const r = await act(postJSON('/api/scenario', { id }));
  if (r && r.studio) { S.studio = r.studio; renderAll(); }
}
async function look(target, name) {
  const r = await act(postJSON('/api/look', { target, name }));
  if (!r) return;
  if (r.how === 'setting' && name === 'off') toast(TARGET_NAMES[target] + ': выключено для ' + keyWords(r.key) + ' — видно штатное BMW');
  else if (r.how === 'setting') toast(TARGET_NAMES[target] + ': тема «' + titleOf(target, name) + '» выбрана для ' + keyWords(r.key));
  else toast(TARGET_NAMES[target] + ': показывается ваша тема «' + titleOf(target, name) + '»');
}
function keyWords(key) {
  const m = /in(Comfort|Sport|Eco|Hybrid|Electric)$/.exec(key || '');
  if (m) return 'режима ' + { Comfort: 'Comfort', Sport: 'Sport', Eco: 'Eco', Hybrid: 'гибрида', Electric: 'электро' }[m[1]];
  return 'всех режимов';
}
async function demo() {
  const v = S.values || {}, demoLeft = v.demo ? Math.max(v.demo.panel || 0, v.demo.hud || 0) : 0;
  const playing = demoLeft > 0 || !!(S.studio && S.studio.demo && S.studio.demo.playing);
  const r = await act(postJSON('/api/demo', { play: !playing }));
  if (!r || playing) return;
  const res = r.results || {};
  const bad = TARGETS.filter((t) => res[t] && res[t] !== 'started').map((t) => TARGET_NAMES[t] + ': ' + (DEMO_REASONS[res[t]] || res[t]));
  S.demoMsg = bad.length ? 'Не запустился — ' + bad.join('; ') : 'Показ идёт на обоих дисплеях';
  S.demoMsgUntil = Date.now() + 6000;
  renderShows();
}
async function alertsDemo() {
  const v = S.values || {};
  const playing = (v.alertsDemo || 0) > 0 || !!(S.studio && S.studio.alertsDemo && S.studio.alertsDemo.playing);
  const r = await act(postJSON('/api/alerts-demo', { play: !playing }));
  if (!r || playing) return;
  S.demoMsg = r.result === 'started' ? 'Уведомления BMW идут на приборке' : 'Не запустились — ' + (DEMO_REASONS[r.result] || r.result || r.error);
  S.demoMsgUntil = Date.now() + 6000;
  renderShows();
}
async function shiftTest() {
  const r = await act(postJSON('/api/shift-test', {}));
  if (!r) return;
  const res = r.results || {};
  const bad = TARGETS.filter((t) => res[t] === false).map((t) => TARGET_NAMES[t]);
  S.demoMsg = bad.length ? 'Нет шифт-лампы: ' + bad.join(', ') + ' (в этой теме её нет или тема выключена)' : 'Шифт-лампа мигает на обоих дисплеях';
  S.demoMsgUntil = Date.now() + 6000;
  renderShows();
}

async function refreshLayouts() {
  try { S.layouts = await getJSON('/api/layouts'); } catch (e) { /* keep the old list */ }
  TARGETS.forEach(renderGallery);
  TARGETS.forEach((t) => fill(displays[t].caption, captionOf(t, S.reports[t])));
  TARGETS.forEach((t) => renderDisplay(t));
}
async function refreshScenarios() {
  try { S.scenarios = (await getJSON('/api/scenarios')).scenarios || []; } catch (e) { return; }
  renderSituations();
}

async function startEdit(target) {
  const rep = S.reports[target];
  if (!rep || rep.active === 'off') return;
  await editor.start(target, rep.active);
}
async function resumeEdit(target) {
  // the server hands over the edit as the display shows it (unsaved changes included); the other window lets go
  await editor.start(target, null, true);
}

/* ---------- events ---------- */
function onMessage(m) {
  switch (m.t) {
    case 'hello':
      C.onHello(m);
      S.reports = { panel: null, hud: null };
      editor.onHello();
      themesP = null; iconsP = null;
      Object.keys(fonts).forEach((k) => delete fonts[k]);
      refreshLayouts(); refreshScenarios();
      break;
    case 'hud': {
      // the HUD's size (on connect, and after the header's switch): its report is old once the size changed
      const was = C.hudSize().key;
      C.onHud(m);
      if (C.hudSize().key !== was) {
        S.reports.hud = null; S.checks.hud = null;
        delete fonts.hud;
        refreshLayouts();
      }
      break;
    }
    case 'scene': C.onScene(m); return;
    case 'px': C.onPx(m); return;
    case 'settings': C.bench.settings = m.values || {}; C.bench.dirty = true; return;
    case 'status':
      if (m.byTarget) { S.status.panel = m.byTarget.panel || ''; S.status.hud = m.byTarget.hud || ''; }
      else { S.status.panel = m.s || ''; S.status.hud = ''; }
      TARGETS.forEach((t) => { displays[t].status.textContent = S.status[t]; });
      return;
    case 'app':
      // a start seen live (not the replay on connect) dates the app; otherwise the build's end does (appStarted)
      if (m.state === 'running' && S.appState === 'stopped') S.appStartAt = Date.now();
      if (m.state === 'stopped') { S.reports = { panel: null, hud: null }; S.checks = { panel: null, hud: null }; }
      S.appState = m.state;
      break;
    case 'values': S.values = m; renderShows(); return;
    case 'build': S.build = m; break;
    case 'engines': return;
    case 'engineReport': {
      const prevMine = S.reports[m.target];
      S.reports[m.target] = m;
      editor.onReport(m);
      // the gallery's "current" and my_ list follow the engine: refresh when it shows a theme we haven't listed
      const L = S.layouts && S.layouts[m.target];
      if (L && /^my_/.test(m.active) && !L.mine.some((e) => e.name === m.active) && !m.draft) refreshLayouts();
      if (!prevMine || prevMine.active !== m.active) C.bench.dirty = true;
      break;
    }
    case 'visible': {
      const r = S.reports[m.target];
      if (r) Object.assign(r, { hiddenNow: m.hiddenNow, place: m.place, refused: m.refused, ready: m.ready, active: m.active });
      editor.onVisible(m);
      C.bench.dirty = true;
      break;
    }
    case 'check': S.checks[m.target] = m; renderCheck(m.target); return;
    case 'draftResult': editor.onDraftResult(m); return;
    case 'studio': {
      const s = Object.assign({}, m); delete s.t;
      S.studio = s;
      editor.onStudio(s);
      break;
    }
    default: return;    // unknown events are ignored (API.md §6)
  }
  renderAll();
}

/* ---------- start ---------- */
const app = { S, displays, toast, act, ask, fontsOf, themes, icons, titleOf, makeToggles, renderAll, refreshLayouts, flash };
const editor = createEditor(app);
window.studio = { S, bench: C.bench, editor };   // for looking around in the browser console

function build() {
  const main = $('#displays');
  TARGETS.forEach((t) => main.appendChild(makeDisplay(t).card));
  makeToggles($('#toggles'), ['night', 'music', 'nav', 'map', 'alert']);
  $('#restartBtn').addEventListener('click', async () => {
    const r = await act(postJSON('/api/restart', {}));
    if (r) toast('Приложение перезапускается…');
  });
  $('#demoBtn').addEventListener('click', demo);
  if ($('#alertsBtn')) $('#alertsBtn').addEventListener('click', alertsDemo);
  const hs = $('#hudSize');
  if (hs) fill(hs, h('span', { class: 'hs-label' }, 'HUD:'), HUD_SIZES.map(([v, label]) => h('button', { 'data-v': v, onclick: () => setHudSize(v) }, label)));
  $('#shiftBtn').addEventListener('click', shiftTest);
  editor.attach();
  renderAll();
  requestAnimationFrame(frame);
  // a once-a-second tick: the demo countdown, the "first minute" hint, the build timer
  setInterval(() => { renderShows(); renderToggles(); renderHeader(); }, 1000);
}

build();
readEvents(onMessage, (up) => {
  S.conn = up;
  if (!up) { S.appState = null; }
  renderAll();
});
getJSON('/api/state').then((st) => {
  if (!st) return;
  if (st.geometry && !C.bench.geo) C.onHud({ geometry: st.geometry, targets: st.targets });
  if (st.build && !S.build) S.build = st.build;
  if (st.studio && !S.studio) S.studio = st.studio;
  if (st.appState && !S.appState) S.appState = st.appState;
  TARGETS.forEach((t) => {
    if (st.reports && st.reports[t] && !S.reports[t]) S.reports[t] = st.reports[t];
    if (st.checks && st.checks[t] && !S.checks[t]) S.checks[t] = st.checks[t];
    if (st.status && st.status[t] && !S.status[t]) S.status[t] = st.status[t];
  });
  renderAll();
}).catch(() => {});
refreshScenarios();
refreshLayouts();
