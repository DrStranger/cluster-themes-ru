'use strict';
/**
 * «Проверка для машины» (bench/studio/API.md §9): one display's verdict in plain words from the engine's own report
 * (problem, layers per connection against 8, pixel memory of both engines against 16 MiB), the shader budget of its
 * effect layers (tools/shader_budget.js) and the visibility check (shared/visible.js), counting only warnings the
 * built-in theme it came from doesn't already have, and none for backgrounds, ambient layers or strip covers.
 * Bench only.
 */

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

/** The visibility warnings of a layout's widgets: [{ id, kind, d }], one per (id, kind), excluded ones left out. */
function visibility(visible, widgets, target) {
    const list = Array.isArray(widgets) ? widgets.filter((w) => w && typeof w === 'object') : [];
    const byId = new Map();
    list.forEach((w) => byId.set(String(w.id), w));
    const out = [], seen = {};
    let lines = [];
    try { lines = visible.check(list, target); } catch (e) { return out; }
    lines.forEach((line) => {
        const i = line.indexOf(': ');
        if (i < 0) return;
        let id = line.slice(0, i);
        const what = line.slice(i + 2);
        let w = byId.get(id);
        if (!w) {           // a box of a "boxes" / "tiles" widget: "<id>.<box>"
            const parent = list.find((x) => id.indexOf(String(x.id) + '.') === 0);
            if (parent) { w = parent; id = String(parent.id); }
        }
        if (!w || w.class === 'ambient' || EXCLUDE_TYPES[w.type] || w.stripRow || /^strip_cover/.test(id)) return;
        const kind = /under the hood/.test(what) ? 'hood' : /seat-belt/.test(what) ? 'belt'
            : /outside the visible HUD window/.test(what) ? 'window' : /BMW's own speed/.test(what) ? 'hud_bmw' : null;
        if (!kind || seen[id + ' ' + kind]) return;
        seen[id + ' ' + kind] = true;
        const m = /(\d+) px/.exec(what) || /(\d+)/.exec(what);
        out.push({ id, kind, d: m ? Number(m[1]) : 0 });
    });
    return out;
}

const VIS_TEXT = {
    hood: (v) => '«' + v.id + '» заходит под капот на ' + v.d + ' px: его не будет видно',
    belt: (v) => '«' + v.id + '» закрывает лампу ремня BMW',
    window: (v) => '«' + v.id + '» выходит за окно HUD на ' + v.d + ' px',
    hud_bmw: (v) => '«' + v.id + '» попадает под скорость BMW (в Sport и под её полосу оборотов)',
};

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
 * base (name), baseJson (the built-in it came from, or null), res (resources) }.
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
        const base = {};
        if (o.baseJson) visibility(visible, o.baseJson.widgets, target).forEach((v) => { base[v.id + ' ' + v.kind] = true; });
        visibility(visible, o.json.widgets, target).forEach((v) => {
            if (!base[v.id + ' ' + v.kind]) items.push({ level: 'warn', kind: v.kind, text: VIS_TEXT[v.kind](v), widget: v.id });
        });
    }
    const bad = items.find((i) => i.level === 'bad');
    const warns = items.filter((i) => i.level === 'warn').length;
    if (bad) { out.verdict = 'bad'; out.title = 'Не влезает: ' + bad.text; }
    else { out.verdict = 'ok'; out.title = 'Влезает' + (warns ? ' · ' + warns + ' ' + plural(warns) : ''); }
    return out;
}

module.exports = { verdict, visibility, plural, IMAGE_TYPES, EXCLUDE_TYPES };
