# F-Series HUD: the HUD laid out from the hello size (Cat Clusters 0.25.0)

The implementation contract for "Cat Clusters lays out its HUD from the hello size; the F40's 480x240 HUD gets
hand-made layouts". Four agents implement it in parallel on disjoint files (§1) without talking to each other; an
integrator finishes (§13). Line refs are as of 705781a. **Every 480x240 number below is estimated (about ±15 px)
until a calibration photo**: the code marks it `estimated: true`, and every screen that draws it says "approximate"
(Studio: «примерно»).

## 0. Why

- The F40 M135i has the F-series "HUD Mid 1.5". cluster-render (idrive-apps/native/cluster-render README "The HUD",
  src/server.cpp:606-621 and :1315) moves target `hud` to slot 0x373 with a 480x240 scene about 10 s after start,
  closes every client that has anything on `hud` (or has said hello and has nothing yet), and the reconnecting
  client's hello lists `hud:480x240` (format: `name:WxH` joined by commas). G-series cars keep 800x480 on 0x323.
- Today `TARGET_SIZES` is fixed (hud.js:319) and `c.targets` is stored but never read (cluster_render_client.js:320):
  the 800x480 layout is drawn 1:1 into the 480x240 scene and cut. The Position clamp (hud.js:741-752), the Position
  tab (page.js:507-540) and Studio (studio/compositor.js:168-182) all use the X3's window.
- Upstream #85 (an F40 M135i owner): the 0x37x scene is anchored bottom-left; the visible part is about x 22..446 and,
  from the bottom, y 41..186; BMW's speed and speed-limit sign stay ON TOP of our scene; BMW's own turn arrow is
  removed while our scene shows. So on this car our `nav` widget is the only guidance on the HUD.
- The user's car has hudX -200 (shown as x -193, the clamp's limit), hudY -120, hudScale 80 %, chosen to work round
  the bug. They are reset once (§4.6).

## 1. Ownership and working rules

| Agent | Owns (creates or edits only these) |
|---|---|
| ENGINE | shared/cluster_render_client.js, shared/hud.js, shared/visible.js, shared/layouts.js, shared/hud_fit.js (new), shared/hud_text.js, shared/garland.js, shared/demo_script.js, shared/shaders.js, shared/page.js, shared/settings_view.js, apps/cat_clusters/app.json, apps/cat_clusters/main.js, tools/hud_fit_check.js (new), kit/runtime/locales/* |
| LAYOUTS-A | apps/cat_clusters/hud/layouts/{track,sport,redline,shiftonly,boost,mview}@480x240.json |
| LAYOUTS-B | apps/cat_clusters/hud/layouts/{daily,minimal,cruise,retro,vector,warmup,grid,wincal}@480x240.json |
| BENCH | bench/** (server.js, run-app.js, page.html, studio/** incl. API.md, README.md) |
| INTEGRATOR (later) | tools/bake_fonts.py, hud/fonts/*, tools/previews.py, hud/previews/*, README.md, CHANGELOG.md, docs/*, apps/cat_clusters/README.md, cross-file fixes |

- Car code (shared/, apps/, kit/runtime, and tools/hud_fit_check.js) parses as ES2017 and runs on Node 8.16.2: no `?.`,
  `??`, object spread, `catch {}` without a binding, `.finally`, `.flat/.flatMap`, `Object.fromEntries`, recursive
  mkdir. Check: `node /private/tmp/claude-501/s/394252266322/scratchpad/t/es2017check.js <files>`. Bench and Studio
  run on Node 20 (run-app.js stays Node 8, API.md §0).
- No git operations, no memory.md. Scratch files only under /private/tmp/claude-501/s/394252266322/scratchpad/wf4/.
  A bench you start uses your own BENCH_PORT and BENCH_NO_OPEN=1; stop it and remove what you created under
  bench/.data (including `bench/.data/cat_clusters/hud/hud_size.json`; restore settings.json if changed).
- Need a change in a file you don't own: write it under "requests" in your final report.
- Code that uses another agent's new API feature-detects it until integration (e.g. `visible.hudGeometry ? ... : old`).
- Language: code, comments, docs and logs in English; Studio texts in Russian; HUD layout texts stay English upper
  case (the HUD fonts have no Cyrillic). The car page (since 0.26.0) draws its words through `page_text.L()` (an
  English key, Russian from its `RU` when the page speaks Russian), `literal: true`, never through the kit's `t()`;
  if ENGINE adds a string that goes through the kit's `t()`, it adds the Russian line to ru.tsv and ru.json.

## 2. Geometry (shared/visible.js, ENGINE)

Size keys are `'WxH'` (lower-case x). New exports, the old ones (`HUD_WINDOW`, `HUD_BMW`, `check(widgets, target)`)
keep their values and behaviour:

```js
HUD_GEOMETRY = {
  '800x480': { size: [800, 480], window: { x: 120, y: 100, w: 560, h: 280 }, estimated: false, margin: 0, minCapPx: 0,
    bmw: [{ id: 'speed', name: 'speed / Sport rev band', box: [120, 235, 350, 380] }], column: [120, 235, 350, 380], free: [],
    source: "X3 G01: BMW's height-adjust frame, Nov 9 2026" },
  '480x240': { size: [480, 240], window: { x: 22, y: 54, w: 424, h: 145 }, estimated: true, margin: 6, minCapPx: 11,
    bmw: [ { id: 'gear',  name: 'gear letter (D / M)',         box: [50, 40, 92, 78] },
           { id: 'limit', name: 'speed-limit sign',            box: [30, 76, 96, 138] },
           { id: 'bar',   name: 'bar under the sign',          box: [37, 135, 110, 172] },
           { id: 'speed', name: 'speed (3 digits and km/h)',   box: [100, 140, 222, 201] } ],
    column: [22, 40, 222, 201],
    free: [ { id: 'top', box: [102, 60, 440, 129] }, { id: 'right', box: [228, 60, 440, 193] } ],
    source: 'F40 M135i, upstream #85 and a user photo, Dec 2026; about ±15 px' } };
sizeKey(size) -> '480x240'          parseSize('480x240') -> [480, 240] | null (W, H integers 16..4096)
hudGeometry(size) -> a deep copy of the exact entry plus key; any other size: the 800x480 entry scaled per axis
  (x by W/800, y by H/480, rounded), estimated: true, margin 6, minCapPx 11, free: [], source 'proportional estimate'
check(widgets, target, size)        size optional (default: the target's design size); returns strings as today
checkItems(widgets, target, size) -> [{ id, kind: 'hood'|'belt'|'window'|'bmw'|'near', d, item, text }]
```

- Boxes are `[x0, y0, x1, y1]`, y from the top. `column` is the union of BMW's items, for drawing only (the top-band
  zone lies inside it). `free` lists the zones of §10.3. Pop-ups (slots 0x371/0x372) are not geometry: cluster-render
  yields our HUD to them. A Sport rev band on the F40 is unmeasured: when a photo shows one it becomes a `bmw` entry.
- HUD check per widget (and per `boxes`/`tiles` sub-rect, ids `w.b`, as today), with `g = hudGeometry(size)`:
  `window`: `<id>: <d> px outside the visible HUD window <x>,<y> <w>x<h>`; `bmw` (rect intersects a box):
  `<id>: under BMW's own <name> x<x0>-<x1> y<y0>-<y1>`; `near` (only when `g.margin > 0`, rect intersects the box
  grown by margin but not the box): `<id>: <d> px from BMW's own <name> (keep <margin>)`. While `g.estimated`, each
  string ends ` (approximate)`. For 800x480 the strings are byte-identical to today's. `d` is the integer px.
  Intersection is strict (`a.x0 < b.x1 && a.x1 > b.x0 && ...`): touching is clear.

## 3. Hello sizes (shared/cluster_render_client.js, ENGINE)

MPL file: mark each change `/* Cat Clusters change: ... */` as the existing "Cluster Themes RU change" lines.
- `parseTargets(s) -> { name: [w, h] }`: split on `,`, trim, match `/^([a-z0-9_]+):(\d{1,4})x(\d{1,4})$/i`, w and h
  1..4096. Names without a size, bad items, `''` and non-strings give no entry (`'hud,map,panel'` -> `{}`).
  Exported: `module.exports = { ClusterRender, DEFAULT_PATH, parseTargets }`.
- In `_event` hello: keep `this.targets = ev.targets`, add `this.sizes = parseTargets(ev.targets)`, and right after
  `this.ready = true; this.backoff = 0;` (before the host and cut-out re-sends, `_replay(true)` and `_pump()`) call
  `this.emit('hello', this.sizes)`. A listener may `drop()` layers then: they leave `this.layers`, so `_pump()` never
  uploads their 800x480 pixels. `'ready'` still comes last.

## 4. Engine (shared/hud.js, ENGINE)

**4.1 State.** `TARGET_SIZES` stays the design size. Constructor: `this.design = TARGET_SIZES[this.target].slice()`,
`this.size = this.design.slice()` (until a hello says otherwise), `this.geo = visible.hudGeometry(this.size)` (hud
only), `this.fitPlan = null`, `this.layoutK = 1`, `this.resolved = null`. `new Layouts(dataDir, log, this.design, target)`.
Add `'hud_fit.js'` to app.json `"shared"`.

**4.2 Size change.** `_wireClientEvents`: `c.on('hello', (s) => this._guard('hello', () => this._sizeFrom(s, ci)))`.
`_sizeFrom(sizes, ci)`: `s = sizes && sizes[this.target]`; nothing when `s` is missing (an older service or bench).
Panel target with another size: warn once `target panel is WxH; the cluster themes are drawn for 1920x720 anyway`,
keep the design size. HUD: first `_placeMigrate(s)` (§4.6) for every hello size, the design size included; then
nothing more when `s` equals `this.size`; else (1) log `target hud is 480x240 now (was 800x480): layouts for 480x240, visible window 22,54
424x145 (approximate)` (no "approximate" when not estimated); (2) drop every layer of every connection
(`_layerRefs()`), then the atlases (`this.atlases`) and G-meter assets (`this.gEnvTex`) with `c.drop(ref)`, clear
them, `this.widgets`, `this.sheets`, `this.placed`; (3) `this.size = s.slice()`, `this.geo = visible.hudGeometry(s)`,
`this.fitPlan = hudFit.plan(this.design, this.size)` (null when equal); (4) if `ci !== 0 && this.client.ready` call `this._rebuild()` (connection 0's `'ready'` rebuilds otherwise). Works both ways
and for any WxH.

**4.3 Resolution.** `_resolveLayout(name)` = `hudFit.resolve({ name, layouts: this.layouts, text: this.text, design:
this.design, size: this.size, geo: this.geo, plan: this.fitPlan, cal: !!CAL_LAYOUTS[name] })` (§6); no side effects
but once-per-run log lines. `_rebuildInner` uses it instead of `layouts.load(name)` and keeps
`this.resolved = { name, source, size: this.size.slice(), fitK: fit ? fit.k : null, file }`,
`this.layoutK = isNum(layout.k) && layout.k > 0 ? layout.k : 1`. `slotsOf(name)` for a name not active resolves the
same way. Order at a non-design size: data `<name>@WxH.json`, built-in `<name>@WxH.json`, else the 800x480 layout
fitted. An 800x480 data override does not reach a 480x240 HUD when an @ file exists: log once `layout "<name>": the
data folder's <name>.json is for 800x480; the 480x240 HUD uses <file> (a <name>@480x240.json in the data folder
overrides it)`.

**4.4 Rebuild.** `area` already uses `this.size`. The rebuild line names the source: `layout "Track" (hand-made for
480x240): ...` / `(fitted from 800x480, k 0.52): ...`; nothing extra at the design size. A fitted layout also logs one
warn per name and size per run: `layout "<name>": no hand-made version for 480x240, drawn fitted from 800x480
(k 0.52, fonts big@18 hero@50 ...); not adapted to this HUD: <n> parts under or near BMW's own items`. Calibration
layouts without an @ file: problem `calibration layout "grid" has no version for 480x240`, nothing drawn. Status row:
after the label, ` · 480x240` when the size is not the design size, and ` · fitted` for a fitted layout. Factor the
budget loop (hud.js:2144-2149) into `static planBudget(widgets, size, packWaste) -> { plan, counts, maxPx, waste,
imageBytes }` (`imageBytes`: sheets and own image layers w*h*8, nav 200*76*8, atlases not included), used by
`_rebuildInner` and the test; export statics `HudApp.LAYER_BUDGET` (8) and `HudApp.IMAGE_TYPES`. Update the header
comment: the hello size, `@WxH` layouts, `"size"`, `"k"`, font names `<base>@<px>`, the fit.

**4.5 Position.** Settings stay in 800x480 px. `placeK = this.fitPlan ? this.fitPlan.k : 1` (0.5179 for 480x240,
whatever the layout's source). `_offset()`: `want = { x: Math.round(hudX * placeK), y: Math.round(hudY * placeK) }`,
then clamped as today with `this.size`, so the scaled layout box stays inside the target scene. `hudScale` keeps its
meaning (sx/sy about the layout box's centre, 80..120 %). `placeInfo()` keeps `x, y` (target px applied, the Studio
matches layers by them), `scale`, `box`, and adds `size, design, window, bmw, column, estimated, source, k`
(layoutK), `placeK`, `setX, setY` (the settings).

**4.6 One-time reset.** `<data>/hud_size.json` = `{ "seen": ["800x480", "480x240"], "last": "480x240", "reset":
"<ISO>"|null }`. `_placeMigrate(size)` on every hello size: a key not in `seen` and not the design key, with hudX/hudY/hudScale not 0/0/100: set them through `ctx.settings.set` to 0/0/100 and log `HUD
position reset to the middle at 100 % (was x -200, y -120, 80 %): first time on a 480x240 HUD, the old place was set
for 800x480`. Then add the key to `seen` and write. An F40 whose first hello is 800x480 records it, and resets at
the first 480x240. Unwritable file: warn once, remember in memory (at most one reset per run).

**4.7 Holiday string and DEMO tag.** `Garland.place(target, shown, opts)` gets `opts.geo` (`this.geo`) and `opts.k`
(`this.layoutK`); `DemoShow.tagWidget(target, shown, cost, geo)` gets `this.geo`. Both use the window, `geo.bmw`
boxes (padded as today) and `W*H/2` for "full" instead of HUD_WINDOW, HUD_BMW and 800*480. Garland: `SIZE.hud` and
`SIZE.micro` lengths times k (pad and wire at least 1), `x0 = win.x + 4`, `x1 = win.x + win.w - 4`,
`bottom = win.y + win.h - 2`, top line `win.y + margin`: k 1 at 800x480 gives today's numbers exactly. DEMO tag:
spots on the window grid that `visible.check([r], 'hud', geo.size)` passes, preferred point the window's
bottom-right corner (today's [680, 380]). Without `geo` both behave as today.

## 5. Layouts (shared/layouts.js, ENGINE)

- `_validate(p, name, size)`: `size` defaults to `this.size` (design); widgets checked against it. New layout keys:
  `"size"` (optional; `[W, H]` positive integers; when present it must equal the size validated against) and `"k"`
  (optional number 0.25..2). `load(name)` refuses a file whose `size` is not the design size.
- `sizedFile(name, size) -> { where: 'data'|'builtin', file: '<name>@WxH.json' } | null` (exists, not parsed).
- `loadSized(name, size) -> layout | null`: same name check as `load`; data `layouts/<name>@WxH.json` first, then the
  built-in; JSON parse errors and `_validate(raw, name, size)` throw like `load`; the file must have `size` equal to
  `size`; warnings `visible.check(raw.widgets, this.target, size)` once per line per run; null when neither exists.
- Built-in @ files are never theme names: the name regex keeps refusing `@`; app.json options stay the 800x480 names.

## 6. Fit (shared/hud_fit.js, new, ENGINE; requires visible.js only)

```js
plan(design, size) -> null (same size) | { k, ox, oy, from, to, design, size, estimated }
  // from/to: hudGeometry(design).window and hudGeometry(size).window; k = min(to.w / from.w, to.h / from.h)
  // ox = to.x + (to.w - from.w * k) / 2 - from.x * k;  oy likewise.  480x240: k 0.5179, ox 26.9, oy 2.2
mapRect(plan, r) -> { x, y, w, h }   // per edge: x0 = round(ox + k*x), x1 = round(ox + k*(x+w)), w = max(1, x1 - x0)
fitLayout(layout, plan, fonts) -> { layout, raised: [{ id, from, to }], unknown: [{ id, type }], notes: [string] }
  // fonts: { size(name) -> base px, minPx(name) -> px for geo.minCapPx }  (from hud_text, §7)
resolve({ name, layouts, text, design, size, geo, plan, cal }) -> { layout, source: 'design'|'hand'|'fit', fit, file, notes }
fontName(base, px) -> 'base@px'      parseFont(name) -> { base, px: Number|null }
overlaps(widgets) -> [[idA, idB]]    // image widgets (HudApp.IMAGE_TYPES list kept here too) that intersect, minus the exempt pairs of §10.2
PALETTE = { '480x240': [...] }       // §7
```

`resolve`: no plan -> `layouts.load(name)`, source design. Else `layouts.loadSized(name, size)` -> hand. Else `cal`
-> throw `calibration layout "<name>" has no version for WxH`. Else fit `layouts.load(name)`. `fitLayout` never
mutates its input (JSON deep copy) and:
- maps every widget rect and every target-px sub-rect: `boxes[]`, `tiles[]`, `hole` (and scales `holeInset` 6,
  `holeRadius` 28), `pill`, `keep[]`; scales px keys by k (defaults where absent, as hud.js draws them): text, badge
  `spacing`; arc `width` (7, at least 2); meter `gap` (4); revbar `top` (8), `barH`, `slant` (12); box `border` (2),
  `radius`, `head`; boxes' per-box `head`, `border`, `radius`; segbar `slant`; revarc `center` (layer px), `r`,
  `band` (40); tiles `radius` (8), `border` (1.5), `strip` (3), `barH` (6). Calibration types `grid`, `gridlabels`
  never get here. `sdash, mdash, mtach, mview, vdash, ribbon, deco, dial`: rect only, listed in `unknown`.
- fonts (`font` and every `fit[]` entry): `px = max(round(size(base) * k), minPx(base))`, name `base@px`. When the
  font grows past k (`px / size(base) > k`) the text box grows by `g = (px / size(base)) / k`: `w' = round(w * g)`,
  `h' = max(h, cellHeight)`, anchored by `align` (left keeps x, right keeps the right edge, center the centre), top
  kept, then shifted back inside the target; listed in `raised`.
- sets `layout.size = [W, H]`, `layout.k = k * (layout.k || 1)`, `layout._fit = { from: '800x480', k, ox, oy }`.

## 7. Fonts (shared/hud_text.js ENGINE; baking INTEGRATOR)

Name grammar `<base>@<px>` (px integer 6..200). `loadFont(name)`: a name without `@` as today. With `@`: (1) a baked
`fonts/<base>@<px>.json` wins; (2) px equal to the base's `metrics.size` returns the base font itself; (3) else it is
derived from the base, cached in `loadedFonts`: `r = px / size`; every glyph resampled (box filter, area average,
for r < 1; bilinear for r > 1), cell height `h = round(cellHeight * r)` for every glyph, `w = max(1, ceil(g.w * r))`,
`ox = round(g.ox * r)`, `advance = round(g.advance * r)` (digits stay tabular), `baseline = round(baseline * r)`,
`metrics.size = px` (the glow radius follows); glyphs repacked into a new atlas; same glyph set. New exports in
`make()`: `capHeight(name)` (ink rows, alpha >= 128, of `0`, else `H`, else the first inked glyph; cached),
`minPx(name, capPx) = ceil(capPx * size(base) / capHeight(base))`, `isBaked(name)`, `parseName(name)`. Fonts the
HUD has today (bake_fonts.py HUD_FONTS):

| base | face | px | cell | ink of 0 | glyphs |
|---|---|---|---|---|---|
| hero | Barlow SemiCondensed SemiBold | 96 | 73 | 69 | 0-9 P R N D - |
| big | Barlow SemiCondensed Medium | 34 | 33 | 24 | 0-9 : . - ° space P R N D S M |
| mid | Barlow SemiCondensed Medium | 24 | 27 | 18 | 0-9 : . - ° space A-Z |
| label / small | Barlow Medium | 15 / 13 | 20 / 17 | 11 / 9 | A-Z 0-9 / . : - ° % > · space |
| d7_hero / d7_mid | DSEG7 Classic Bold | 76 / 26 | 81 / 31 | 76 / 26 | 0-9 P R N - (R, N as r, n) / 0-9 - . : |
| np_title / np_small | Barlow SemiCond SemiBold / Barlow Medium | 22 / 16 | 27 / 20 | 16 / 11 | printable ASCII |

**The 480x240 palette** (`hud_fit.PALETTE['480x240']`; the hand-made themes use these and nothing else). Cell and
widths are what bake_fonts.py makes; a derived font can be 1 px taller, so a text box is at least "min box h" tall.
Widths: label@15 OIL 22, BOOST 45, COOLANT 64, WATER 49, RANGE KM 69, AVG KM/H 66, OUTSIDE 59, LAST SHIFT 79,
NOW PLAYING 94, WARMING UP 87; mid@20 SHIFT 46, 0.42 L 49, 0.31 BRK 72, 12:45 46, WARMING UP 102, COMFORT 76;
mid@24 SHIFT 55, 12:45 55; big@26 310 39, 12:45 60, D3 27, 1.15 45; big@30 D3 31, 12:45 69; d7_mid@20 1.15 48.

| name | ink of 0 | cell | min box h | digit advance | use |
|---|---|---|---|---|---|
| label@15 (= label) | 11 | 20 | 20 | 9 | the smallest text: headings, units, small readouts |
| mid@20 | 14 | 22 | 23 | 10 | secondary values, SHIFT, g readouts |
| mid@24 (= mid) | 18 | 27 | 27 | 12 | a clock or a single readout |
| big@26 | 19 | 26 | 26 | 13 | primary figures, {{gear}} (D3) |
| big@30 | 22 | 30 | 30 | 15 | the gear as D3, a hero figure |
| hero@44 | 31 | 35 | 35 | 23 | {{gearnum}} in sport themes |
| hero@56 | 39 | 43 | 43 | 29 | {{gearnum}} as the main thing (Shift only) |
| d7_mid@20 / d7_hero@48 | 20 / 48 | 24 / 52 | 24 / 52 | 16 / 39 | Retro figures / Retro gear |
| np_title@18 / np_small@16 (= np_small) | 12 / 11 | 21 / 20 | 22 / 20 | 9 / 9 | Vector's now playing |

Exactly: `PALETTE['480x240'] = ['label@15', 'mid@20', 'mid@24', 'big@26', 'big@30', 'hero@44', 'hero@56',
'd7_mid@20', 'd7_hero@48', 'np_title@18', 'np_small@16']`. Every palette font has at least 11 px of ink on its digits
(`minCapPx`, the legibility guess until the photo).
INTEGRATOR: bake_fonts.py gets a target `hud@480x240` that reads the palette with
`node -p "JSON.stringify(require('./shared/hud_fit').PALETTE['480x240'])"` and bakes every name whose px differs
from its base's size (8 fonts) with the base's file, characters, stroke, weight, subs and tuck, into
`apps/cat_clusters/hud/fonts/<base>@<px>.json`. Re-bake after the calibration photo if the minimum changes.

## 8. Shaders (shared/shaders.js, ENGINE)

`uniform float u_k;` in SHIFTBAR, LIGHTS, REVBAR and GMETER, used as `float k = u_k > 0.0 ? u_k : 1.0;`. Lengths, gaps,
offsets and radii in px are multiplied by k: shiftbar gap 3 and corner radius 2; lights gap 6 and corner cap 4;
revbar mark band 2, mark and needle half-widths 2 / 2.5, the 500 rpm gap 1, tick offset 4, tick lengths 10 / 5;
gmeter bezel insets 2 / 1, scale inset 5, tick reaches 9 / 15, crosshair gap 6. Anti-aliasing widths (the 0.5 / 1 px
soft edges) stay; stroke half-widths become `max(0.6, w * k)`. hud.js sends `c.uniform(ref, 'u_k', [this.layoutK])`
for these four types. Uniform vectors (declared) then: shiftbar 12, lights 13, revbar 17, gmeter 16, all within the
HUD rule of 20; `node tools/shader_budget.js` passes. SDASH's own `vec3 u_k` (panel only) is unrelated and untouched.

## 9. The car page (shared/page.js, ENGINE)

- Position tab: the frame is the real target (`p.size`) fitted into today's box (`kk = min(800*k0 / W, 480*k0 / H)`);
  the dashed window is `p.window`; BMW's items (`p.bmw`) are filled dim grey with a thin outline and the label "BMW";
  while `p.estimated` the note reads "Dashed: the part you can see (approximate on this HUD)." The picture: the
  sized preview `previews.get(name + '@' + key, 'full', target)` (the whole WxH) drawn at target px; else the design
  picture mapped through the fit (target point `P = (ox + k*u, oy + k*v)`, then `c + s*(P - c) + t` with `c` the box
  centre, `s` the scale, `t = (p.x, p.y)`; at k 1, o 0 this is today's formula) when the layout is fitted; else (a
  hand-made one before its picture exists) the outlines of the layout's layers (`this.hud.placed`). Under the pad: `x <setX>  y <setY>` and `(<p.x>, <p.y> px on the 480 x 240 HUD)`.
  (0.26.0: the tab is the view «HUD: положение» of More, `shared/page_views.js` `position`, with the same geometry;
  the pad reads «Сдвиг: 3 вправо, 2 вверх» in 10 px steps of the setting, and the pixel line moved to «Подробности
  для разработчика».)
- Galleries (`picture()`): at a non-design size use `previews.get(name + '@' + key, size, target)` first, else the
  design picture; draw any picture letterboxed in its own aspect. A theme without an @ file shows a small "fitted"
  tag on its card (`this.hud.layouts.sizedFile(name, this.hud.size)` is null).
- The page's strings go through `page_text.L()`, `literal: true` (0.26.0; before, page.js was English only).

## 10. Hand-made 480x240 layouts (LAYOUTS-A, LAYOUTS-B)

**10.1 File.** `apps/cat_clusters/hud/layouts/<name>@480x240.json`, written as `JSON.stringify(x, null, 2) + '\n'`:
`schemaVersion` 2; `name`: the base file's `name` ("Track"); `"size": [480, 240]`; `"k": 0.6` (the shader pixel
scale; 0.5..0.8 if a look needs it); `theme` as the base; `slots` with the base's ids (a subset is fine, never a new
or renamed id: the driver's picks are kept per theme name and slot id); `_about`: what it is, "hand-made for the
F-series HUD (480x240, F40 HUD Mid 1.5) from <name>.json", that window and BMW's items are approximate, and the zones
it keeps to; `widgets`: widget ids as in the base for the same role; toggles (`showBoost`, `showOil`, `showClock`,
`showCoolant`, `!navDirections=off`), `showWhen`, `hotWhen`, `coldWhen`, `glow`, `fit`, `class`, `z` as the base
uses them. Widget types and tokens: the header of shared/hud.js. No `demo_tag` or `garland_*` ids, no `exclusive`.

**10.2 Hard rules** (tools/hud_fit_check.js fails on them):
1. Valid for 480x240 (layouts.js `_validate`); every rect and sub-rect inside the window less 6 px: x >= 28,
   y >= 60, x + w <= 440, y + h <= 193.
2. At least 6 px from every BMW item: the rect must not intersect a §2 box grown by 6 on every side.
3. No two image widgets (text scale stripe badge gridlabels icon swatchimg nav) intersect, except: a nav over texts or
   badges with `"navHide": true`; pairs with complementary `showWhen` (`media`/`!media`, `mapUp`/`!mapUp`,
   `alertUp`/`!alertUp`) or toggles (`k` vs `!k`, `k=a` vs `k=b`), or `themes` lists with nothing in common. Effects
   may sit under texts and under the nav.
4. Every `font` and `fit[]` name is in the palette; text boxes at least "min box h" tall (§7).
5. At most 8 layers on every connection (`HudApp.planBudget` with the DEMO tag added), image memory at most 2 MiB.
6. No `{{speed}}` readout: BMW's speed is always on top anyway. Only a theme about speed may show one; none of these
   is (M view's `{{speed2}}` is the other unit, it may stay).

Until tools/hud_fit_check.js exists, check with a scratch script in wf4/: the §12 shim loads shared/hud.js, and
`HudApp.prototype._plan.call({ _connOf: HudApp.prototype._connOf }, widgets, maxPx, waste)` packs as the engine does.

**10.3 Zones** (§2 `free`; rules 1-2 already folded in, all estimated):
- TOP BAND x 102..440, y 60..129; for x >= 116 it may go down to y 134. Holds a full-width row (lights, shift bar,
  rev bar, scale) and, left of x 228, the "pocket" x 102..228 for the gear and a word beside it.
- RIGHT BLOCK x 228..440, y 60..193 (212 x 133). Below the top row it holds the gauge, the readouts and the nav.
- Nothing left of x 102 or under BMW's bar: that is BMW's column (gear letter, sign, bar, speed).
- NAV: keep the `nav` widget in every theme (`toggle "!navDirections=off"`, class overlay, z 20): BMW's own arrow is
  gone while ours shows. Full size 200x76 at 236,116 (crisp) or 150x57 at 286,134 / 288,134 / 232,134; texts under it
  get `"navHide": true`. `greeting` may be dropped when there is no free spot for it.

**10.4 Briefs.** Essence from the 800x480 file, then a suggested placement (x,y,w,h; checked against 10.2 with no
`demo_tag`): agents may move things but keep the essence and the rules. Arc widths about 0.55 of the 800x480 ones.
Revbar on 480x240: h 30, `top` 4, `barH` 16, `slant` 7.

LAYOUTS-A:
- **track**: 12 round shift lights, big gear with SHIFT beside it, a G-meter with side g, fore/aft g, best g.
  lights 102,60,338,14 (round, count 12); gear hero@44 116,80,56,36; shift mid@20 176,86,52,23; gmeter
  326,80,112,112 (lineAlpha 255); g_max label@15 384,80,54,20; g_side / g_fwd label@15 232,84 / 232,108 (88x20,
  right); g_best_h / g_best label@15 232,140 / 232,162 (navHide); nav 150x57 at 232,134 (over the G-meter's lower
  left, as on 800x480).
- **sport**: shift bar and its scale across the top, oil and coolant slots, gear big, boost arc. shiftbar
  102,60,338,12 (40-46 segments); rpm_scale label@15 102,74,338,20; gear hero@44 116,98,56,36; oil_label/oil
  232,100,90,20 / 232,120,90,23 mid@20 (fit label@15); coolant_label/coolant 232,146 / 232,168; boost_arc
  340,97,96,96 (width 4); boost mid@20 342,128,92,23; boost_unit label@15 342,152,92,20; nav 150x57 at 232,134 with
  navHide on the slot and boost texts; m_stripe (themes m) may go at 176,128,40,3 or be dropped.
- **redline**: G20 rev bar with shift lights, big gear, SHIFT, shift point with the cold guard, graded upshifts.
  lights 102,60,338,10; revbar 102,72,338,30; rpm_scale label@15 102,104,338,20; gear hero@44 232,130,52,36;
  shift_prompt mid@20 232,168,56,23; right of it x 292..438 (navHide on all): shift_at_label label@15 292,126,70,20,
  shift_at big@26 292,146,70,26 (fit mid@20), verdict badge label@15 292,172,70,21, last_label 368,126,70,20,
  last_rpm mid@20 368,146,70,23, last_gears label@15 368,170,70,20; nav 150x57 at 288,134. May drop: the rpm
  readout, oil/coolant (abnormal-only) slots 1-2, cold_note, greeting; keep slot 3 (shift point).
- **shiftonly**: 12 lights across the top, the gear big (red at the shift point), SHIFT. lights 102,60,338,20 (round);
  gear hero@56 140,82,72,45; shift mid@24 216,88,60,27; nav 200x76 at 236,116.
- **boost**: boost arc 0..1.6 bar with a peak dot, the boost in figures inside, PEAK under it, the gear, BOOST title.
  boost_arc 316,64,124,124 (width 7, peak 4000); boost big@26 328,104,100,28; boost_unit label@15 328,134,100,20;
  peak label@15 328,160,100,20; title label@15 108,62,60,20; gear big@30 ({{gear}}) 108,86,60,32; nav 150x57 at
  172,64 (over the arc's left edge).
- **mview**: rev band and scale across the top, the gear big with the drive mode, speed in the other unit, one slot.
  revbar 102,60,338,32; rpm_scale label@15 102,94,338,20; mode label@15 116,114,100,20; gear hero@44
  232,120,52,36; speed2 big@26 320,120,76,28 and speed2_u label@15 400,126,38,20 (navHide); oil_label/oil
  320,148,118,20 / 320,170,118,23 (navHide, showWhen abnormal); nav 150x57 at 286,134.

LAYOUTS-B:
- **daily**: calm: the gear, the clock (slot 1), oil (slot 2, abnormal only); no own speed. gear big@30 108,64,70,32
  (glow); m_stripe 108,100,44,3 (themes m); oil_label label@15 184,66,100,20; oil mid@24 184,86,100,27; clock
  mid@24 300,64,96,29 (right, fit label@15); ampm label@15 400,70,38,20; nav 200x76 at 236,116.
- **minimal**: built round BMW's speed: a thin shift bar beside it, the gear, one slot. nav 200x76 at 236,62; gear
  big@30 232,144,70,32; slot_head label@15 330,142,108,20; slot mid@20 330,162,108,23; revs shiftbar
  232,186,206,6 (30 segments).
- **cruise**: four calm trip figures in soft white (range, outside, average speed, time), nothing else; theme cruise.
  2x2: heads label@15 and values big@26 (fit mid@20) at 232,64 / 232,84 and 340,64 / 340,84 (98 wide), then
  232,126 / 232,146 and 340,126 / 340,146 (navHide on the second row); nav 200x76 at 236,116. (Moving the first two
  figures into the pocket, x 116..222, and the nav off them is also fine.)
- **retro**: 80s amber: a segmented rev bar, the gear in seven-segment digits, boost / oil / water figures with
  bar meters; theme retro. revs 102,60,338,10 (28 segments); gear d7_hero@48 116,74,64,52; gear_head label@15
  184,74,40,20; rows at y 72, 110, 148 in x 232..438: head label@15 (232,y+2,120,20), value d7_mid@20
  (368,y,70,24, right), meter (232,y+24,206,8, gap 2); nav 150x57 at 288,134 (navHide on the third row's texts).
- **vector**: shift bar, the gear big, oil / coolant / boost rings, now playing (title, artist, time) or range and
  outside while nothing plays. revs 102,60,338,10; gear hero@44 116,76,56,36; rings arc 50x50 at 232,74 / 300,74 /
  368,74 (width 4) with values label@15 inside (46x20 at y 90) and heads label@15 under them at y 126 (navHide);
  np_title np_title@18 232,148,206,22; np_artist np_small@16 232,172,150,20; np_at np_small@16 386,172,52,20 (all
  navHide, showWhen media; np_left may be dropped); range/ambient (showWhen !media) in the same rows; nav 150x57 at 288,134.
- **warmup**: oil, coolant, intake as meters with figures; WARMING UP / ENGINE WARM. rows at y 62, 86, 110: label
  label@15 116,y,68,20; meter 188,y+6,188,10; value mid@20 380,y-1,58,23 (the third row's value navHide); warm
  mid@20 232,134,206,23 (navHide); nav 200x76 at 236,116.
- **grid@480x240** (calibration; exempt from rules 1, 2, 4 and 6: inside the target, at most 8 layers per connection,
  memory at most 4 MiB, fonts must resolve): the probes of grid.json in 480x240: grid 0,0,480,240 (step 20, major 5),
  gridlabels every 100, swatch_fx 228,120,210,24 and swatch_img 228,144,210,24, L1..L16 own 26x22 text probes in
  two rows of 8 at x 230 + 26 i, y 62 and 88, on connections 0..3 as grid.json spreads them, and the atext probe in
  the top band (font mid@20) at about 102,100,120,23.
- **wincal@480x240** (calibration, same exemptions): grid 0,0,480,240 (step 10, major 5); labels inside the window
  ("50/60" .. "400/160": two staggered gridlabels widgets, step 100, font small or label@15, so neighbours never
  touch); a cyan `box` (fill [0,0,0,0], line [60,215,255,255], border 2) at the estimated window 22,54,424,145; amber
  boxes (line [255,176,40,255]) at the four BMW items (on connection 1 if the budget needs it); a font ladder in the right block, one row each: `13 OIL 95° 1.2`
  in small, `14 ...` in label@14 (derived), `15 ...` in label@15, `20 ...` in mid@20. `_about` says how to shoot it:
  P, ignition on, Position 0/0/100 %, HUD brightness up, plain background, phone at the driver's eye height,
  one photo with iDrive's HUD height adjustment open (BMW's frame shows the real edges) and one without, in Comfort
  and in Sport, and one in D with the speed-limit sign showing.

## 11. Bench and Studio (BENCH)

- **Env.** `BENCH_HUD=800x480|480x240` (default 800x480; anything else: exit 2 with `BENCH_HUD must be 800x480 or
  480x240`). `TARGETS.hud` follows it and the live switch. The renderer's hello says sizes as the service does:
  `targets: 'hud:480x240,map:1088x480,panel:1920x720'`. `layerWarnings` uses `visible.check(..., 'hud', TARGETS.hud)`.
- **SSE hello** (and `GET /api/state`): `targets` with the current size; `geometry` keeps `HOOD, BELT, CAMERA`,
  `HUD_WINDOW` = window, `HUD_BMW` = `column`, and adds `HUD_BMW_BOXES` (the `bmw` list), `HUD_FREE`,
  `HUD_ESTIMATED`, `HUD_SIZE`, `HUD_MARGIN`. `GET /api/state` adds `hud: { size, key, estimated }`.
- **Live switch.** `POST /api/bench/hud {size: '480x240'|'800x480'}` (security as every POST, API.md §3). 400
  `bad_request` «Размер HUD: 800x480 или 480x240»; 409 `editing` «Сначала закончите правку» while the HUD is being
  edited. Same size: `{ok: true, size, changed: false, closed: 0}`. Else set `TARGETS.hud`, close every renderer
  socket that has a layer or asset on `hud` or has said hello and has nothing (as `close_clients_on`), log `renderer:
  client <conn> (<app>): closed: target hud is 480x240 now; it connects again with that in its hello`, send SSE
  `{t:'hud', size, key, estimated, targets, geometry}` (also in the burst on connect), then `{ok: true, size, changed: true, closed: n}`. The
  value lives until the server stops. Studio header: a two-way control «HUD: G-серия 800×480 | F40 480×240»;
  `/engineer` (page.html): a select beside the view control. Both also draw the road at W x H.
- **run-app (Node 8).** Hook `this.layouts.loadSized` like `load`: a draft whose `layout.size` equals the asked size
  is served for its name. IPC `{t:'resolve', rid, target, name}` -> `{t:'reply', rid, ok, layout, source, size, fitK,
  error?}` from `eng._resolveLayout(name)` (a deep copy; `_fit` dropped). Draft validation: `size = layout.size ||
  eng.design`; a `layout.size` that is not `eng.size` is the error `this layout is for WxH, the HUD is W'xH' now`;
  `_validate(copy, name, size)`; warnings `visible.check(widgets, target, eng.size)`. `engineUp` adds `design` and is
  sent again when a report's size differs from the last one sent. `engineReport` adds `size, design, source,
  fitK, layoutK, geometry: { window, estimated }`; `place` is the new `placeInfo()`.
- **Drawing.** compositor: road at W x H (horizon 0.45 H, centre line at W/2); outside the window masked; window
  labelled «видимое окно» plus « (примерно)» while estimated; each BMW box dashed with «D/M BMW», «знак BMW»,
  «полоса BMW», «скорость BMW» (800x480 keeps «скорость BMW / полоса Sport»). main.js `HUD_CROP` from the window:
  `x = win.x - 0.054 win.w, y = win.y - 0.19 win.h, w = 1.107 win.w, h = 1.38 win.h`, rounded and clamped to the
  target (800x480 gives today's 90,47 620x386); the HUD card takes the crop's aspect.
- **Constructor at a non-design size** (it edits the @WxH version in target coordinates):
  - `GET /api/layout/hud/:name` answers for the current size: `{ target, name, kind, layout, size, source }`; hand
    from the data @ file (kind `mine`/`override`) or the built-in @ file (`builtin`); else `source: 'fit'` from IPC
    `resolve` (409 `app_not_running` without an app).
  - `POST /api/edit {target: 'hud', from}`: the copy is that layout with `size` set and `_studio: { base, title,
    created, size: '480x240' }`; its name is `my_<from>` unless `my_<from>@480x240.json` exists (`_2`, `_3`...).
  - `POST /api/draft`: `layout.size` must equal the current size when that is not 800x480, and be absent or
    [800, 480] when it is; else `200 {ok: false, errors: ['Тема для HUD WxH, а сейчас HUD W\'xH\'']}`.
  - `POST /api/save`: the name regex `/^my_[a-z0-9_]{1,40}$/` stays; the server adds the suffix:
    `<name>@<key>.json` when `layout.size` is set (it must equal `TARGETS.hud`), else `<name>.json`; history under
    `history/hud/<name>@<key>/`; the response's `file` names the real file. `POST /api/look` and `mine` checks accept
    a `my_` name that has a file for the current size or a design file.
  - `GET /api/layouts` hud: `size` is the current one; each built-in gets `source` (`hand` / `fit` / `design`);
    `preview` is `/api/preview/hud/<name>@480x240.png` when that picture exists, else the design one; `mine`
    groups `my_x.json` and `my_x@WxH.json` by name with `sizes: ['800x480', ...]` and `sized: bool`, and lists an
    entry when it has a file for the current size or a design file. Read-name regex for previews:
    `/^[a-z0-9_]{1,48}(@\d{2,4}x\d{2,4})?$/`.
  - `GET /api/fonts/hud` adds `palette` (`hud_fit.PALETTE`) and, for palette names not baked yet, entries made by
    scaling the base's metrics (`derived: true`); the inspector lists the palette first at 480x240 and marks the rest
    «не из набора 480×240».
- **Check (§9 of API.md).** Visibility from `visible.checkItems(list, target, report.size)`: kinds window, `hud_bmw`
  (`bmw`) «<id>» попадает под <знак / букву передачи / полосу под знаком / скорость> BMW», new `near_bmw` warn
  «<id>» ближе 6 px к <...> BMW», texts end « (примерно)» while estimated. New items: `fit` warn «Тема не переделана
  под HUD 480×240: показана уменьшенная версия 800×480 (k 0,52)» when `report.source === 'fit'`; `estimated` info
  «Окно и значки BMW для HUD 480×240 примерные (±15 px), пока нет замера на машине»; `font` warn for a draft font
  outside the palette at 480x240. The baseline of a sized draft is its base's @ file.
- API.md: §1 (BENCH_HUD), §5 (routes above), §6 (`hud` event, hello fields), §7 (`resolve`, hooks, engineUp),
  §8 (report fields), §9 (kinds); bench/README.md: BENCH_HUD in the variables table and the live switch.

## 12. Tests (tools/hud_fit_check.js, ENGINE; ES2017, no dependencies)

`node tools/hud_fit_check.js [--verbose]`: one line per check, exit 1 on any failure. It loads shared/ from the repo
with a resolver shim: `./kit/<x>` asked from a file in shared/ resolves to `kit/runtime/<x>.js`, and
`kit/runtime/pack.js`'s `open(dir)` for `shared/hud` or `shared/panel` reads `apps/cat_clusters/hud|panel`.
Layouts get a temporary data folder (removed at the end).
1. **Design path unchanged**, every built-in hud layout (no @): `resolve` at [800, 480] returns source `design` and a
   layout deep-equal to the file; `plan([800,480],[800,480])` is null; `check(w, 'hud')`, `check(w, 'hud', [800,480])`
   and today's strings are identical; `hudGeometry([800,480]).window` equals `HUD_WINDOW`, its first box `HUD_BMW`.
2. **Every @480x240 file**: the 14 expected names exist; the rules of §10.2 (themes) or the calibration rules;
   `name` equals the base's; slot ids a subset of the base's and every `{{slot:N}}` / `{{slotHeadU:N}}` declared;
   `visible.check(widgets, 'hud', [480,240])` empty for themes; every font resolves through hud_text.
3. **Fit fallback**, every built-in theme at [480,240] and [353,203]: `fitLayout` validates against the size, every
   rect inside the target, every font resolves, at most 8 layers a connection; BMW overlaps counted, not failed.
4. **Units**: `parseTargets` on `'map:1088x480,panel:1920x720,hud:480x240'`, `'hud,map,panel'`, `''`, `undefined`,
   `'hud:0x240'`; a derived font keeps the glyph set, `cellHeight = round(cell * r)`, equal digit advances; a baked
   file wins; `capHeight('label') === 11`; `minPx('small', 11) === 16`; `hudGeometry([353,203]).estimated`.
Also run: `node tools/shader_budget.js`, and es2017check on every changed car file.

## 13. Integrator

- Fonts: bake the palette (§7) with the new `hud@480x240` target.
- Previews: tools/previews.py target `hud@480x240` (the bench started with BENCH_HUD=480x240, `h_` settings), crop
  12,44 444x165 (the window plus 10 px), `big` 560x208, `small` 300x112, `full` the whole 480x240 at 960x480, into
  `apps/cat_clusters/hud/previews/<name>@480x240.json`; calibration layouts skipped as today.
- app.json version 0.25.0 (ENGINE sets it); CHANGELOG "Cat Clusters 0.25.0": the hello size, hand-made 480x240
  layouts, the fit fallback, the one-time position reset, the Position tab and Studio, the bench switch, all
  approximate until a photo. README section "F-Series HUD (F40 and similar)": what the F40 shows (BMW's speed,
  sign and gear letter stay on top; BMW's arrow goes while ours shows, so keep Directions on), which layouts are
  hand-made, how to override (`data/hud/layouts/<name>@480x240.json`), the reset, how to shoot the calibration
  (wincal@480x240) and that numbers are approximate. apps/cat_clusters/README.md "The visible window" gets the
  480x240 numbers. Run tools/hud_fit_check.js, shader_budget.js, es2017check and the bench both ways.

## 14. Acceptance

- X3 (800x480): every layout, log line, layer, Position and preview exactly as in 0.24.0.
- Bench `BENCH_HUD=480x240`: log `target hud is 480x240 now ...`; every hand-made theme draws inside 480x240 with no
  visibility warning for any of its widgets (a packed sheet's rect may cross BMW's items: its pixels there are
  see-through, so scene warnings on sheets are information only); a fitted `my_*` draws inside with the "not adapted" warning; the Studio check says «Влезает» for
  all 12 built-in themes; `POST /api/bench/hud` both ways rebuilds only the HUD, sends no 800x480 pixels after the
  new hello, and the cluster engine is never touched.
- Position on 480x240: every step keeps the layout inside the scene; the reset happens once (`hud_size.json`).
- Car (F40): a photo of wincal@480x240 gives the real window, BMW boxes and the smallest legible font; the numbers
  go into `HUD_GEOMETRY['480x240']` with `estimated: false`, and the layouts are checked again.

## 15. Integration notes (Dec 13 2026)

What the integration changed or added against §0-§14, and what it found.

- **Engine additions** (ENGINE, kept): `hudFit.spread(widgets, countsOf, budget, maxConn)`: a fitted layout's grown text
  boxes overlap, and overlapping image widgets never share a sheet, so the fitted redline / vector needed 10 / 12 layers
  on one connection; for source `fit` the engine (and the check) moves the last widgets to the next connection until each
  is within 8. hud.js sends the `u_k` uniform only when `layoutK !== 1`, but the source of the four shaders that take it
  (shiftbar, lights, revbar, gmeter: the `fs` in their layer message) changed for every car, 800x480 included: a
  `uniform float u_k` and the px lengths times `k`, which is 1 when `u_k` is unset, so they draw as before. Headless
  Chrome's WebGL 1 (ANGLE, GLSL ES 1.00) compiles and links all 21 shaders of shaders.js and 705781a's four (Dec 13);
  glslangValidator was not installed, so `node tools/shader_budget.js` did not compile them itself: run it with glslang
  (`brew install glslang`) before a release. The Position tab draws BMW's boxes
  only at a size other than the design one. The rebuild line's "pixel memory" still counts the nav by its widget size;
  `planBudget.imageBytes` counts 200x76.
- **`"navHide"` on an effect** (integrator, hud.js `_create` / `_update`): the layer is hidden while the nav shows a turn
  (its `visible` flag, no rebuild), as a text with `navHide` is drawn empty. On the 480x240 HUD the nav's only free spot
  in some themes lies over a gauge, and the gauge drawn through the street name made it hard to read. No 800x480 layout
  uses it. Rule 3 of §10.2 is unchanged (effects may sit under the nav).
- **Nav `"nearOnly": true`** (fixer, after review): "while the nav shows a turn" was the whole route in the default
  `navDirections` route (nav.js `view` shows every next turn of an active route; only `near` filters by NEAR_M), so
  Track lost its G-meter, Sport its boost and its oil / coolant warnings, Redline its shift point for the whole drive.
  A nav with `nearOnly` is asked with `near` while the setting says `route` (hud.js `_navUpdate`): it shows a turn only
  under 1 km or with lanes, and what it covers (`navHide` texts and effects) is hidden only then. Set on the 480x240
  navs that lie over other parts: Sport, Track, Retro, Vector, Warm-up (now full size, 200x76 at 236,116, so the street
  reads; their navHide lists grew to what that covers: Track `g_fwd`, Retro the oil row, Warm-up the intake row; Track's
  `g_max` lost navHide, it is not under the nav), Redline and M view (still 150x57: the gear sits where a 200x76 would
  go). Daily, Minimal, Cruise, Shift only and Boost keep a free corner and the route-long directions. The 14 row of
  wincal@480x240's ladder (label@14, about the cap height of a 150x57 nav's street) is marked `NAV 150` and its
  `_about` says so.
- **Readout slot headings** (fixer): `{{slotHeadU:N}}` takes the picked sensor's name and unit (SPEED KM/H 93 px,
  TORQUE LB-FT 110 at label@15); text is drawn from the box's right edge and cut on the left. Wider boxes (Daily
  `oil_label` 152,74 98x20 with the gear's box 42 wide, Minimal `slot_head` 272,154 98x20 with the gear's 38, Redline
  `shift_at_label` 288,126 90x20 with the last-shift column 382..438, Sport 104 wide) and `"ellipsis": true` on every
  480x240 slot heading.
- **The fit fallback** (fixer): `fitLayout` also moves apart texts its raised fonts made overlap (`separate`: stacked
  ones down, then back up into the window; side by side ones give back their grown width, never under the mapped
  one), grows a nav under 150x57 to that size where it covers least inside `geo.free` (`placeNav`, the gear weighted so
  it stays clear) and sets `nearOnly` and `navHide` on what it then covers. `_resolveLayout` spreads a fitted layout
  over connections (all widgets, one layer left for the DEMO tag), so IPC `resolve` and the Studio's «Изменить» of a
  fitted `my_*` get a copy with its `conn`s; before, the saved `my_<name>@480x240.json` (drawn as hand-made, never
  spread) needed 10 layers on one connection.
- **Layout fixes after looking at the bench** (integrator): Track's G-meter 334,88 104x104 (its "1.2 G" label touched the
  ring); Retro's rows at y 72 / 105 / 138 with 7 px meters and the nav 150x56 at 288,137 (the nav's distance sat on the oil
  meter); wincal@480x240's BMW frames are four `box` widgets on connection 1 instead of one `boxes` widget (33 declared
  uniform vectors, over the HUD's 20; `tools/shader_budget.js` warned).
- **hud.js**: no status line on connection 0's hello (its `'ready'` follows at once and rebuilds; the status between
  them read "null · 480x240 layout").
- **Fonts**: `tools/bake_fonts.py hud@480x240` baked the 8 palette fonts whose px differs from the base (cells and digit
  advances as in the §7 table; same glyph sets as their bases). hud.pack grows from 0.77 MB to about 1.8 MB, mostly the
  36 new pictures (`full` at 960x480 is two thirds of them); the fonts add about 40 KB packed.
- **Previews**: `tools/previews.py hud@480x240 <port>` (crop 12,44 444x165, big 560x208, small 300x112, full 960x480)
  switches the bench's HUD to 480x240 itself when needed (POST /api/bench/hud) and back afterwards; the `hud` target
  likewise makes sure it shoots 800x480. Both turn the fake directions off first. `PREVIEWS_RAW` moves the raw shots.
  The 800x480 pictures were not re-shot (0.24.0's stay).
- **Known, harmless**: when cluster-render (or the bench's switch) closes the HUD's connection, the client replays the
  old size's layers at reconnect, before the hello (create messages with the old rects, no pixels); the engine drops
  them in its `'hello'` listener. The bench logs `layer N (...) runs off the 480x240 hud target` for each of them on a
  switch. Moving the replay after the hello would need the client to track which refs a connection has, since a
  rebuild or a uniform can come between connect and hello; not done.
- **Checked** (bench at `BENCH_HUD=480x240`, port 18221): the log says `target hud is 480x240 now ...`, every built-in
  theme draws hand-made with every HUD layer inside 0..480 x 0..240 and inside the window, the studio says «Влезает» for
  all 12, the only scene warnings are packed sheets whose union rect crosses BMW's boxes (see-through there); a `my_*`
  without a 480x240 file draws fitted with the "not adapted" warning; the live switch 480 -> 800 -> 480 closes only the
  HUD's connection and lays the HUD out again each time; the Position reset happened once (x -200, y -120, 80 % ->
  0, 0, 100 %) and not on later switches; at 800x480 every theme draws as in 0.24.0's pictures (only units, clock and
  the G-meter's outline differ), and the engine's wire, log lines and placeInfo for every built-in layout of both
  targets are identical to 705781a except the fragment shader source of the shiftbar, lights, revbar and gmeter layers
  (see the first point: same output at k 1).

## 16. The speed camera on the F40's HUD (Cat Clusters 0.33, Maps on cluster 0.18)

- **Maps on cluster's plate**: woc 0.18 draws the camera in a tall card under its arrow: at 480x240 the card sits at
  258,62, 176x128 (the arrow 0..71, a gap of 4, the plate 76..127; its bottom 190 is inside the right free zone, ≤ 193).
  The card is always the tall one while it is there, so its layer keeps its shape when a camera comes or goes. On a HUD
  where the tall card does not fit, woc says `hud_cam` `no_room` and Cat Clusters draws the camera itself (below).
  The data: `/dev/shm/cat-clusters/hud_extras.json` (docs/CONTROL.md §6).
- **Our own layouts** (no Maps on cluster on the HUD): the plate goes into the layout's directions window, the same
  200x76 picture as the turn (`shared/cam_draw.js` pill, hud.js `_navUpdate`, only on the `hud` target): the ring with
  the limit (bold 26 px, 22 for three digits) in the 68 px field, the distance as a turn's (bold 34 + 20), a second line
  (label 18: AVG, ZONE, MOBILE, +N). In the 150x57 windows (Boost, M view, Redline) the picture is scaled to 0.75. A turn
  closer than 300 m comes first, then a camera ahead within 300 m, then any turn, then the camera; what the window
  covers (`navHide`) is hidden while either shows. No layout changed: `hud_fit_check` is as before.
