'use strict';
/**
 * «Проверка для машины» (bench/studio/API.md §9): one display's verdict in plain words from the engine's own report
 * (problem, layers per connection against 8, pixel memory of both engines against 16 MiB), the shader budget of its
 * effect layers (tools/shader_budget.js) and the visibility check (shared/visible.js, at the size the engine draws
 * the HUD at: lib/hudgeo.js), counting only warnings the built-in theme it came from doesn't already have, and none
 * for backgrounds, ambient layers or strip covers. On a HUD of another size than 800x480 (the F40's 480x240) also:
 * a theme drawn fitted from its 800x480 version, the window and BMW's items being estimates, and fonts outside the
 * size's palette (docs/F_SERIES_HUD.md §11). Bench only.
 */
const hudgeo = require('./hudgeo');

const LIMIT = 8, BOTH_LIMIT = 96, CAP_MIB = 16;
const EXCLUDE_TYPES = {};
'fill box boxes tiles sdash mdash mview vdash mtach ribbon deco revarc segbar grid gridlabels swatch swatchimg'.split(' ').forEach((t) => { EXCLUDE_TYPES[t] = true; });
// the widget types drawn as pixels (hud.js IMAGE_TYPES): the rest are effect layers with a shader
const IMAGE_TYPES = { text: true, scale: true, stripe: true, badge: true, gridlabels: true, icon: true, swatchimg: true, nav: true, garland: true };

const mibOf = (b) => Math.round((b || 0) / 1048576 * 10) / 10;
const ru = (n) => String(n).replace('.', ',');       // 11.4 -> 11,4
function plural(n) {
    const a = n % 10, b = n % 100;
    if (a === 1 && b !== 11) return 'замечание';
    if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return 'замечания';
    return 'замечаний';
}

const KIND = { hood: 'hood', belt: 'belt', window: 'window', bmw: 'hud_bmw', near: 'near_bmw' };

/**
 * The visibility warnings of a layout's widgets on target at size ([w, h]; the HUD's design size when not given):
 * [{ id, kind: 'hood'|'belt'|'window'|'hud_bmw'|'near_bmw', d, item, estimated, margin }], one per (id, kind, BMW item),
 * excluded ones left out.
 */
function visibility(visible, widgets, target, size) {
    const list = Array.isArray(widgets) ? widgets.filter((w) => w && typeof w === 'object') : [];
    const byId = new Map();
    list.forEach((w) => byId.set(String(w.id), w));
    const out = [], seen = {};
    const at = target === 'panel' ? hudgeo.DESIGN.panel : (Array.isArray(size) ? size : hudgeo.DESIGN.hud);
    const g = target === 'hud' ? hudgeo.geometry(visible, at) : null;
    hudgeo.items(visible, list, target, at).forEach((it) => {
        let id = String(it.id);
        let w = byId.get(id);
        if (!w) {           // a box of a "boxes" / "tiles" widget: "<id>.<box>"
            const parent = list.find((x) => id.indexOf(String(x.id) + '.') === 0);
            if (parent) { w = parent; id = String(parent.id); }
        }
        if (!w || w.class === 'ambient' || EXCLUDE_TYPES[w.type] || w.stripRow || /^strip_cover/.test(id)) return;
        const kind = KIND[it.kind];
        const item = it.item && typeof it.item === 'object' ? it.item : null;
        const k = id + ' ' + kind + ' ' + (item ? item.id : '');
        if (!kind || seen[k]) return;
        seen[k] = true;
        out.push({ id, kind, d: Number(it.d) || 0, item, estimated: !!(g && g.estimated), margin: g ? g.margin || 0 : 0 });
    });
    return out;
}

// BMW's own HUD items in Russian (visible.js HUD_GEOMETRY ids): what a widget goes under, and what it is too near to
const UNDER = { gear: 'букву передачи', limit: 'знак', bar: 'полосу под знаком', speed: 'скорость' };
const NEAR = { gear: 'букве передачи', limit: 'знаку', bar: 'полосе под знаком', speed: 'скорости' };
const approx = (v) => (v.estimated ? ' (примерно)' : '');
const VIS_TEXT = {
    hood: (v) => '«' + v.id + '» заходит под капот на ' + v.d + ' px: его не будет видно',
    belt: (v) => '«' + v.id + '» закрывает лампу ремня BMW',
    window: (v) => '«' + v.id + '» выходит за окно HUD на ' + v.d + ' px' + approx(v),
    // the X3's one item is its speed with the Sport rev band (800x480: the words as before)
    hud_bmw: (v) => (!v.item || /Sport/.test(v.item.name || '') ? '«' + v.id + '» попадает под скорость BMW (в Sport и под её полосу оборотов)'
        : '«' + v.id + '» попадает под ' + (UNDER[v.item.id] || v.item.name || 'значок') + ' BMW') + approx(v),
    near_bmw: (v) => '«' + v.id + '» ближе ' + (v.margin || 6) + ' px к ' + ((v.item && (NEAR[v.item.id] || v.item.name)) || 'значку') + ' BMW' + approx(v),
};
const sizeRu = (s) => (Array.isArray(s) ? s[0] + '×' + s[1] : String(s));
const kRu = (k) => (typeof k === 'number' && isFinite(k) ? String(Math.round(k * 100) / 100).replace('.', ',') : null);
/** Every font a layout's widgets name (font and fit[]): [{ id, font }]. */
function fontsOf(json) {
    const out = [];
    ((json && Array.isArray(json.widgets)) ? json.widgets : []).forEach((w) => {
        if (!w || typeof w !== 'object') return;
        if (typeof w.font === 'string') out.push({ id: String(w.id), font: w.font });
        if (Array.isArray(w.fit)) w.fit.forEach((f) => { if (typeof f === 'string') out.push({ id: String(w.id), font: f }); });
    });
    return out;
}

/** { id: level } of a layout's effect widgets, for "not in the base". */
function shaderLevels(res, json, target) {
    const out = {};
    ((json && Array.isArray(json.widgets)) ? json.widgets : []).forEach((w) => {
        if (!w || IMAGE_TYPES[w.type] || typeof w.w !== 'number') return;
        out[String(w.id)] = res.shaderLevel(w.type, w.w, w.h, target).level;
    });
    return out;
}

/**
 * The verdict. o: { target, rep (engine report or null), vis (latest 'visible' or null), other (the other engine's
 * report or null), shaders ([{ id, type, level, text }]), json (the layout to check visibility on, or null),
 * base (name), baseJson (the built-in it came from at this size, or null), res (resources), size (the size the HUD
 * is drawn at: the report's, else the bench's), palette (the fonts of that size's hand-made layouts, or null) }.
 */
function verdict(o) {
    const target = o.target, rep = o.rep;
    const out = { t: 'check', target, seq: rep ? rep.seq : 0, verdict: 'wait', title: 'Ждём отрисовку…', items: [],
        layers: { perConn: [], limit: LIMIT, mine: 0, both: 0, bothLimit: BOTH_LIMIT },
        pixels: { mine: 0, other: 0, both: 0, cap: CAP_MIB }, base: o.base || null };
    if (!rep) return out;
    const vis = o.vis && o.vis.seq === rep.seq ? o.vis : null;
    const ready = vis ? vis.ready : rep.ready, refused = vis ? vis.refused : rep.refused;
    const active = vis && vis.active ? vis.active : rep.active;
    const other = o.other;
    out.layers = { perConn: (rep.counts || []).slice(), limit: LIMIT, mine: rep.layers || 0, both: (rep.layers || 0) + ((other && other.layers) || 0), bothLimit: BOTH_LIMIT };
    const mine = rep.pixelBytes || 0, theirs = (other && other.pixelBytes) || 0;
    out.pixels = { mine: mibOf(mine), other: mibOf(theirs), both: mibOf(mine + theirs), cap: CAP_MIB };
    if (!ready) {
        out.items.push({ level: 'info', kind: 'wait', text: 'Ждём связь с cluster-render' });
        out.title = 'Ждём связь с cluster-render';
        return out;
    }
    if (active === 'off') {
        const t = target === 'panel' ? 'Тема выключена: видна штатная приборка BMW' : 'HUD выключен: виден штатный HUD BMW';
        out.items.push({ level: 'info', kind: 'off', text: t });
        out.verdict = 'off'; out.title = t;
        return out;
    }
    const items = out.items;
    if (rep.problem) items.push({ level: 'bad', kind: 'problem', text: 'Тема не загружается: ' + rep.problem });
    if (refused) items.push({ level: 'bad', kind: 'refused', text: 'cluster-render отказал: ' + refused });
    const size = Array.isArray(rep.size) ? rep.size : (Array.isArray(o.size) ? o.size : null);
    const geo = target === 'hud' && size ? hudgeo.geometry(o.res.fresh('visible'), size) : null;
    // a theme without a hand-made version for this HUD: the engine drew its 800x480 version made smaller
    if (target === 'hud' && rep.source === 'fit') {
        const k = kRu(rep.fitK);
        items.push({ level: 'warn', kind: 'fit', text: 'Тема не переделана под HUD ' + sizeRu(size || '?') + ': показана уменьшенная версия ' +
            sizeRu(Array.isArray(rep.design) ? rep.design : hudgeo.DESIGN.hud) + (k ? ' (k ' + k + ')' : '') });
    }
    const counts = rep.counts || [];
    let over = false;
    counts.forEach((n, ci) => {
        if (n > LIMIT) { over = true; items.push({ level: 'bad', kind: 'layers', text: 'На соединении ' + (ci + 1) + ' нужно ' + n + ' слоёв, а машина рисует не больше ' + LIMIT }); }
    });
    if (!over && counts.length) items.push({ level: 'info', kind: 'layers', text: 'Слои по соединениям: ' + counts.join(' + ') + ' (не больше ' + LIMIT + ' на каждом)' });
    const panelMib = target === 'panel' ? out.pixels.mine : out.pixels.other, hudMib = target === 'panel' ? out.pixels.other : out.pixels.mine;
    if (mine + theirs > CAP_MIB * 1048576) items.push({ level: 'bad', kind: 'pixels', text: 'Память картинок: ' + ru(out.pixels.both) + ' из ' + CAP_MIB + ' МиБ (приборка и HUD вместе)' });
    else items.push({ level: 'info', kind: 'pixels', text: 'Память картинок: ' + ru(out.pixels.both) + ' из ' + CAP_MIB + ' МиБ (приборка ' + ru(panelMib) + ' + HUD ' + ru(hudMib) + ')' });
    const baseLevels = o.baseJson ? shaderLevels(o.res, o.baseJson, target) : {};
    (o.shaders || []).forEach((s) => {
        if (s.level === 'crash') items.push({ level: 'bad', kind: 'shader', text: 'Эффект «' + s.id + '» слишком тяжёлый: такие перезапускали приборку', widget: s.id });
        else if (s.level === 'warn' && baseLevels[s.id] !== 'warn') items.push({ level: 'warn', kind: 'shader', text: 'Эффект «' + s.id + '» на грани: на машине не проверялся', widget: s.id });
    });
    if (o.json) {
        const visible = o.res.fresh('visible');
        const at = target === 'hud' ? size || undefined : undefined;
        const base = {};
        const keyOf = (v) => v.id + ' ' + v.kind + ' ' + (v.item ? v.item.id : '');
        if (o.baseJson) visibility(visible, o.baseJson.widgets, target, at).forEach((v) => { base[keyOf(v)] = true; });
        visibility(visible, o.json.widgets, target, at).forEach((v) => {
            if (!base[keyOf(v)]) items.push({ level: 'warn', kind: v.kind, text: VIS_TEXT[v.kind](v), widget: v.id });
        });
        // the hand-made layouts of this size use the palette's fonts only (the legibility guess until a photo); a font the
        // base already has there (its fit picks fonts by the same minimum) is not new
        if (Array.isArray(o.palette) && size) {
            const seen = {};
            fontsOf(o.baseJson).forEach((f) => { seen[f.id + ' ' + f.font] = true; });
            fontsOf(o.json).forEach((f) => {
                if (o.palette.indexOf(f.font) >= 0 || seen[f.id + ' ' + f.font]) return;
                seen[f.id + ' ' + f.font] = true;
                items.push({ level: 'warn', kind: 'font', text: 'Шрифт «' + f.font + '» у «' + f.id + '» не из набора для HUD ' + sizeRu(size) + ': может не читаться', widget: f.id });
            });
        }
    }
    if (geo && geo.estimated) {
        items.push({ level: 'info', kind: 'estimated', text: 'Окно и значки BMW для HUD ' + sizeRu(size) + ' примерные (±15 px), пока нет замера на машине' });
    }
    const bad = items.find((i) => i.level === 'bad');
    const warns = items.filter((i) => i.level === 'warn').length;
    if (bad) { out.verdict = 'bad'; out.title = 'Не влезает: ' + bad.text; }
    else { out.verdict = 'ok'; out.title = 'Влезает' + (warns ? ' · ' + warns + ' ' + plural(warns) : ''); }
    return out;
}

module.exports = { verdict, visibility, plural, IMAGE_TYPES, EXCLUDE_TYPES, VIS_TEXT };
