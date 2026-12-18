# Cat Clusters Studio v1: the contract

This is the contract two implementers follow in parallel. It covers what each side may expect of the other: HTTP, the
event stream, the messages between `bench/server.js` and `bench/run-app.js`, data shapes, file names and the security
rules. Line refs point at the code as of commit 72633f9 (Cat Clusters 0.24.0).

**The HUD's size (Cat Clusters 0.25.0, `docs/F_SERIES_HUD.md` §11).** The bench's hello says the HUD's size as
cluster-render does: 800x480 (a G-series HUD, the size the layouts without `@` are made for: the *design* size) or
480x240 (the F-series HUD of an F40). `BENCH_HUD` sets it (§1), `POST /api/bench/hud` switches it live (§5.5). At 480x240
the themes are their `<name>@480x240` versions in target px: hand-made files, else the engine's fit of the 800x480 one
(the engine resolves it; the studio asks with IPC `resolve`). The constructor edits that version and saves
`my_<name>@480x240.json` next to any `my_<name>.json`. The window and BMW's items at 480x240 are estimates (about
±15 px): every screen says «примерно». Sections marked **(0.25.0)** below hold the additions; 800x480 behaves as before.

- **(A) Backend** owns `bench/server.js`, `bench/run-app.js`, `bench/studio/routes.js`, `bench/studio/lib/*.js`,
  `bench/scenarios/*.json`, `bench/Cat Clusters Studio.command`, `/Users/cat/Projects/Own/bmw/.claude/launch.json`
  and `bench/README.md`.
- **(B) Frontend** owns `bench/studio/index.html` and every other `bench/studio/*.js` and `bench/studio/*.css` the
  browser loads. It does not own `bench/studio/routes.js` or `bench/studio/lib/`.

Scope is Studio v1 only: the skeptic's `critique.first_phase` plus `critique.fixes`. Out of scope, so nobody builds it:
groups, a layer list, `conn` menus, adding widgets from a palette, a widget catalog in `shared/`, publishing into `apps/`,
previews shot from the page, shifting the clock, sliders for fine tuning, grouped app settings. Those stay on
`/engineer` or come later.

## 0. Ground rules

1. **Car code does not change.** Nothing under `shared/`, `kit/`, `apps/` or `tools/` is edited. The bench only
   `require`s those files: `shared/visible.js`, `shared/hud_themes.js`, `shared/icons.js`, `shared/shaders.js`,
   `shared/calibration.js`, `shared/hud_fit.js` (its `PALETTE`, when the file exists) and `tools/shader_budget.js` from
   the server, and the built app from run-app. `bench/studio/lib/hudgeo.js` gives the HUD's geometry and visibility items
   at any size from `visible.hudGeometry` / `visible.checkItems`; a `visible.js` without them gets a copy of
   `docs/F_SERIES_HUD.md` §2 (the same numbers and strings, checked equal on every built-in layout).
2. **Node.** `server.js` and `bench/studio/lib/*` may use modern Node (v20 is installed). `run-app.js` must stay
   **Node 8.16.2 compatible**, because it runs on `.cache/node8` when that exists. So it may not use `?.`, `??`, object
   spread `{...x}`, `catch {}` without a binding, `Array.prototype.flat`, `Object.fromEntries`,
   `Promise.prototype.finally`, `fs.mkdirSync(..., {recursive})`, `String.prototype.trimStart`, the global `URL`, or
   class fields.
3. **Browser.** Vanilla JS with no build step, ES modules (`<script type="module">`). No CDNs, no external fonts or
   images, no inline `<script>` and no inline event handlers (the CSP in §3 forbids them).
4. **Language.** Every word the driver sees in the studio is Russian. Engine status lines and engine log notes stay in
   English, as the engine writes them, and are shown small and grey. Identifiers in JSON are English.
5. **The app is cat_clusters.** With `BENCH_APP`/argv naming another app, the studio is off: `GET /` serves the engineer
   page and `/api/*` answers `404 {error:"no_studio"}`.

## 1. Start-up (A)

`node bench/server.js` (no argument: `cat_clusters`), or a double-click on `bench/Cat Clusters Studio.command`.

1. **Env defaults.** These are set at the very top of `server.js`, before `HOST_LAYERS` and `HOSTED_FILE` are computed
   (server.js:118, :121). Each one applies only if the variable is unset:
   - `WAZE_STATUS=<repo>/bench/.data/waze/status.json` and `WAZE_CTL=<repo>/bench/.data/waze/ctl.sock`. If the server
     set them itself, it also **starts the fake** (item 2). On another `BENCH_PORT` the folder is
     `bench/.data/waze-<port>`, so a second bench has a fake of its own. With `BENCH_NO_WAZE=1` neither is set (no fake,
     and the app isn't pointed at one).
   - `BENCH_HOST_LAYERS=1` (`BENCH_HOST_LAYERS=0` turns it off).
   - **(0.25.0)** `BENCH_HUD=800x480` (unset or empty). `BENCH_HUD=480x240`: the F40's HUD. Any other value: the server
     prints `BENCH_HUD must be 800x480 or 480x240` and exits 2. It sets `TARGETS.hud`, which the live switch (§5.5)
     changes until the server stops. The log says `target hud: 480x240 (the F-series HUD of an F40, slot 0x373; ...)`.

   They are set on `process.env`, so the forked app inherits them through the existing `Object.assign({}, process.env, …)`
   (server.js:512).
2. **fake-waze.** Spawned as `spawn(process.execPath, [bench/fake-waze.js, bench/.data/waze, '--state', 'idle'])`, with
   stdout and stderr piped into `log('info', 'waze: …')`. It is killed on shutdown and on any exit of the server (a crash
   included: `process.on('exit')`); its pid is kept in `<folder>/fake.pid`, and a fake of that folder left by a bench
   that was killed outright is stopped before a new one starts. If it exits on its own, the server
   logs a warning and does not restart it. `BENCH_NO_WAZE=1` skips it. The server tracks the fake's state by reading
   `status.json` (`state`: `idle` or `showing`) and sends `SIGUSR1` only when the state has to change (fake-waze.js:69
   flips it).
3. **Async build.** `execFile('python3', [kit/tools/build.py, APP_ID], {cwd: ROOT, maxBuffer: 16 MiB}, cb)` replaces
   `execFileSync` (server.js:499). Only one build runs at a time. A restart asked for during a build sets `again`, and
   when the build ends it builds again. The SSE event `build` (§6.2) reports `building`, `ok` or `failed`. HTTP keeps
   answering while the build runs.
4. **Default situation.** Before the first fork, the server applies the scenario that has `"default": true`
   (`pictures`) to its state (§4). So the first `signals` sent to the app is manual, with those values.
5. **Browser.** After `web.listen`, unless `BENCH_NO_OPEN=1`, and only on `process.platform === 'darwin'`:
   `execFile('open', ['http://localhost:' + PORT + '/'])`.
6. **Already running.** On `EADDRINUSE` the server logs «Студия уже запущена», opens the browser (same rule as item 5)
   and exits 0, so a second double-click just brings the page up. The render socket must not be left behind.
7. **`bench/Cat Clusters Studio.command`.** Executable (`chmod +x`), with this content:
   ```sh
   #!/bin/zsh -l
   cd "$(dirname "$0")/.." || exit 1
   if ! command -v node >/dev/null; then echo "Не найден Node.js (node). Установите его и запустите снова."; read -r; exit 1; fi
   exec node bench/server.js
   ```
8. **`/Users/cat/Projects/Own/bmw/.claude/launch.json`.** One configuration replaces `cat-bench`:
   `{"name":"cat-clusters-studio","runtimeExecutable":"node","runtimeArgs":["/Users/cat/Projects/Own/bmw/dash/bench/server.js"],"port":8078,"env":{"BENCH_NO_OPEN":"1"}}`.
   It has no `WAZE_*`, `BENCH_HOST_LAYERS` or `BENCH_LAYER_CAP`: the first two are defaults now, and the studio's check
   judges the limit of 8 layers per connection itself.

## 2. Pages and static files (A serves, B writes)

| Request | Response |
|---|---|
| `GET /` | `bench/studio/index.html`. With `only=1` anywhere in the query, the **engineer page** instead, so `tools/previews.py` (`/?only=1&…`) and the README's headless Chrome commands keep working. |
| `GET /engineer` | `bench/page.html`, **byte-for-byte unchanged on disk**. When serving it, the server inserts the fetch shim below right after the first `<head>`. |
| `GET /studio/<file>` | A file under `bench/studio/`. The name must match `/^[a-z0-9_\-]+\.(js|css|html|svg|png)$/` (one level, no folders) and must resolve inside `bench/studio/`. Content types: `text/javascript; charset=utf-8`, `text/css; charset=utf-8`, `text/html; charset=utf-8`, `image/svg+xml`, `image/png`. Anything else gets 404. `API.md` is not served. |
| `GET /px`, `GET /events` | Unchanged (server.js:582-602). |

All HTML, JS and CSS from these routes go out with `cache-control: no-store`.

The fetch shim for `/engineer` exists because `page.html` POSTs with a text/plain body (page.html:416, 526, 546, 569,
570) and every POST now has to be `application/json` (§3):

```html
<script>(function(){var f=window.fetch;window.fetch=function(u,o){if(o&&o.method&&o.method!=='GET'){o=Object.assign({},o);o.headers=Object.assign({'content-type':'application/json'},o.headers||{});if(o.body===undefined||o.body===null)o.body='{}';}return f.call(window,u,o);};})();</script>
```

The studio's own pages (`/` and `/studio/*.html`) also get these headers:
`Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`,
`X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. The engineer page gets no script rules, because it
has inline scripts: only `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'` (no other site
may frame it: its buttons drive the bench, and a framed page's fetches would pass the Origin check). Studio files are
read whole before the `200` goes out: a file gone or unreadable is a `404`. A POST whose body is cut off on the way runs
nothing (it is not an empty `{}`).

## 3. Security (A enforces, B complies)

These checks run in this order on **every** request, in one place (for example `lib/security.js`), before any route:

1. **Host.** The `Host` header's name must be `localhost` or `127.0.0.1`, or the answer is `403` (as now,
   server.js:575-576). The server still listens on `127.0.0.1` only.
2. **Unsafe methods** (`POST`, `PUT`, `DELETE`, `PATCH`) on any path, including the legacy `/signals`, `/drive` and the
   rest:
   - `Origin` is either absent (curl, `tools/previews.py`) or exactly `http://localhost:<PORT>` or
     `http://127.0.0.1:<PORT>`. Otherwise: `403 {"error":"forbidden_origin","message":"Запрос с чужой страницы отклонён"}`.
   - If `Sec-Fetch-Site` is present, it must be `same-origin` or `none`. Otherwise the same 403.
   - `Content-Type`, lower-cased with parameters stripped, must be `application/json`. Otherwise:
     `415 {"error":"bad_content_type","message":"Нужен Content-Type: application/json"}`. This applies to bodyless
     POSTs too. `curl` users add `-H 'content-type: application/json'` (README).
   - The body is at most **2 MiB**. Past that the connection is destroyed and the answer is
     `413 {"error":"too_large"}`. A body that does not parse as JSON gets `400 {"error":"bad_json"}` on `/api/*`.
     Legacy routes keep their old leniency (empty or unparsable → `{}`).
3. **Names and paths** for anything that reads or writes files:
   - `target` is exactly `panel` or `hud`.
   - A layout name being read is `/^[a-z0-9_]{1,48}$/`. A name being **written** is `/^my_[a-z0-9_]{1,40}$/`.
   - Writes only ever go to `bench/.data/cat_clusters/<target>/layouts/<name>.json` and
     `bench/.data/cat_clusters/history/<target>/<name>/<stamp>.json`; **(0.25.0)** a layout for a HUD of another size goes
     to `.../layouts/<name>@<WxH>.json` and `.../history/hud/<name>@<WxH>/<stamp>.json` (the server adds the suffix,
     §5.3; `<WxH>` is the size now, never from the client). The path is built with `path.join(base, name + '.json')`
     and then checked: `path.dirname(file) === base`, and `base` must equal the engine's own `layouts.dir` as reported by
     run-app (`engineUp`, §7). If the destination exists and `fs.lstatSync(...).isSymbolicLink()`, refuse.
     Write atomically: write a temp file in `bench/.data/cat_clusters/history/` (outside the watched folder), then
     `fs.renameSync` it into place. A layout file is at most 1 MiB.
   - Nothing is ever written under `apps/`, `shared/`, `kit/` or `tools/`.
4. **No user-controlled paths.** Clients send only names that the server checks. No endpoint takes a path, a glob or a
   URL.

Error responses always look like `{ "error": "<code>", "message": "<Russian text>", ... }`. The codes used:
`bad_json`, `bad_request` (400); `forbidden_origin` (403); `not_found`, `no_studio` (404); `app_not_running`,
`editing`, `exists`, `not_editing` (409); `too_large` (413); `bad_content_type` (415); `invalid` (422, with
`errors: [string]`); `timeout` (504).

## 4. Server state (A)

The server keeps this state, replays it to a restarted app, and broadcasts it as the SSE `studio` event (§6.2):

```js
studio = {
  scenario: 'pictures' | null,      // last scenario applied; null after a legacy POST /signals replaced the values
  toggles: {
    night: false,                   // true | false; the sun.isNight override (null = real clock, engineer only)
    music: true,                    // derived: values.mediaTitle is a non-empty string
    nav: 'off',                     // 'off'|'turn'|'roundabout'|'lanes'|'then'|'uturn'|'woc'|'woc_roundabout' (the fakeNav scenario; woc*: 0.28.0, the turn only in the fake Maps on cluster's status)
    map: false,                     // the Waze map asked for (fake-waze showing + c_mapInTheme on)
    alert: 'off'                    // 'off'|'amber'|'red'|'both'
  },
  drive: 'comfort' | 'sport' | 'eco' | null,
  editing: { panel: null | { name, base, title, id, size }, hud: null | { name, base, title, id, size } },   // id: §5.3; size: '480x240' | null (0.25.0)
  forced:  { panel: null | 'my_x', hud: null | 'my_x' },   // a my_* shown outside editing (look)
  hold: false,                      // run-app holds the manual speed at 0 (demo / shift test)
  demo: { playing: false },         // true while either engine plays the show
  alertsDemo: { playing: false }    // 0.27.0: true while the cluster plays the BMW warnings demo (shared/alerts_demo.js)
}
signals = { t: 'signals', mode: 'manual', values: { ...merged manual values, wave objects included } }
lastGood = { panel: layoutJSON | null, hud: layoutJSON | null }   // the last draft run-app accepted
```

**Patch semantics** (every studio write to signals): `values = Object.assign(values, patch)`, then each key whose patch
value is `null` is deleted. Keys not in the patch are never touched. If `signals.mode !== 'manual'`, the server sets it
to `manual` and sends the full `{t:'signals', mode:'manual', values}`. Otherwise it sends `{t:'patch', values: patch}`.

**Allowed signal keys**, which are all run-app feeds (run-app.js:104-153): `rpm speed gear gLat gLong oil coolant boost
torque fuelL range ambient tyreP tyreT program condition mEngine mediaTitle mediaArtist mediaElapsed mediaTotal ccNumbers
ccName ccRed wbk wbkSymbol`. Any other key in a studio patch gets `400 bad_request`. A value is a number, a string, an
array of numbers (`ccNumbers`), `null`, or a **wave object**:

```js
{ wave: 'sine' | 'saw' | 'steps', min: Number, max: Number, period: Number /* ms, >= 200 */,
  phase: Number /* 0..1, default 0 */, values: [Number] /* steps only */ }
```

run-app evaluates waves every 50 ms with `f = frac((Date.now() - since) / period + phase)`, where `since` is the moment
it received the wave:
- `sine`: `mid + amp·sin(2πf)`, with `mid = (min + max) / 2` and `amp = (max - min) / 2`;
- `saw`: `min + (max - min)·f`;
- `steps`: `values[floor(f · values.length)]`.

**Toggle expansions.** The server turns each toggle into the patches and messages below.

- `music: true` →
  `{mediaTitle:'Летний вечер', mediaArtist:'Тестовая группа', mediaTotal:214, mediaElapsed:{wave:'saw',min:0,max:214,period:214000}}`.
- `music: false` → `{mediaTitle:'', mediaArtist:'', mediaElapsed:null, mediaTotal:null}`. An empty title turns the
  engine's media off (hud.js `_mediaOn`, :2707).
- `music: {title, artist, elapsed, total, moving}` (scenario files only) → those values. `elapsed` is a saw wave from
  `elapsed` to `total` when `moving !== false`, otherwise a fixed number.
- `alert: 'off'` → `{ccNumbers:[], ccName:null, ccRed:null, wbk:0, wbkSymbol:null}`.
- `alert: 'amber'` → `{ccNumbers:[40], ccName:'Давление в шинах', ccRed:false, wbk:0}`.
- `alert: 'red'` → `{ccNumbers:[], wbk:2, wbkSymbol:'COLLISION_WARNING_VEHICLE'}`. While `red` is on, the server
  **re-arms** it every 15 s: it patches `wbk:0`, then `wbk:2` again 300 ms later. bmw_alerts.js:34 hides a warning that
  has been on for 20 s, and its 3 s hold (:33) covers the gap. Setting `red` again while it is already `red` re-arms at
  once.
- `alert: 'both'` → `{ccNumbers:[40], ccName:'Давление в шинах', ccRed:false, wbk:2, wbkSymbol:'COLLISION_WARNING_VEHICLE'}`.
  There is no re-arm. The red collision shows for 20 s, then the amber Check Control, just as in the car. Setting
  `both` again re-arms once.
- `nav: x` → the server sets `fakeNav = {t:'nav', scenario:x}` and sends it (server.js:624-631).
- `map: true` → if the setting `c_mapInTheme` is not `true`, send `{t:'set', key:'c_mapInTheme', value:true}`. Then
  switch fake-waze to `showing`. `map: false` → fake-waze to `idle`; the setting is left alone.
- `night: v` → the server keeps it and sends `{t:'night', value: v}`.
- `drive: m` → `{t:'drive', value: {comfort:4, sport:1, eco:7}[m]}`; `null` stops sending (the engine keeps its last
  mode).

**Legacy routes keep working and update the state.** `POST /signals` replaces `signals` as before and sets
`scenario: null`. `/drive` sets `drive` (4 → comfort, 1 → sport, 7 → eco, anything else → null). `/nav` sets
`toggles.nav`. Each of them broadcasts `studio`.

**Replay to a new app process.** On fork, the server sends `drive`, `nav` and `signals`, as server.js:516-539 does now.
On each `engineUp` from run-app (§7), it sends to that target, in this order: `night`; the forced name (`look`) or the
draft (`draft` with `lastGood`); then `editHud` if the HUD is being edited; and for the panel, `set c_mapInTheme true`
while the «Карта Waze» toggle is on (pressed while the app was down, the setting never got there).

A rebuild that throws (hud.js `_guard` logs it only after the report went out) is noted by run-app's wrapper: the report
carries it as `problem`, and a draft that throws is refused and rolled back like any other.

## 5. HTTP API (A implements, B calls)

Every `/api/*` POST takes and returns JSON. "IPC" means the server sends a run-app message carrying a `rid` and waits up
to 5 s for the reply (`504 timeout` otherwise). If no app child is running, the answer is
`409 {error:'app_not_running', message:'Приложение не запущено (идёт сборка или ошибка)'}`.

### 5.1 Read

**`GET /api/state`** returns a snapshot. The page may call it once on load. Everything in it also comes over SSE.

```js
{ app: 'cat_clusters', port: 8078, build: <last build event>, appState: 'running'|'stopped',
  studio: <studio>, engines: [<engineUp>...], reports: { panel: <engineReport>|null, hud: ... },
  checks: { panel: <check>|null, hud: ... }, status: { panel: '…', hud: '…' },
  hud: { size: [480, 240], key: '480x240', estimated: true },        // (0.25.0) the HUD's size in the bench's hello now
  targets: { hud: [480, 240], map: [1088, 480], panel: [1920, 720] }, geometry: <as in the hello, §6.1> }
```

**`GET /api/scenarios`** returns the scenarios sorted by `order`:
`{ scenarios: [{ id, title, hint, order, default }] }`.

**`GET /api/layouts`** lists what each gallery shows:

```js
{ panel: {
    size: [1920, 720],
    builtin: [ { name: 'track', title: 'Track', preview: '/api/preview/panel/track.png', overridden: false }, ...,
               { name: 'off', title: 'Выключено', preview: null, overridden: false } ],
    mine:    [ { name: 'my_track', title: 'Моя Track', base: 'track', preview: '/api/preview/panel/track.png', mtime: 1765630000000 } ],
    current: { active, chosen, forced, lookKey, byMode, driveMode, modes: { comfort, sport, eco }, hudLayout } | null
  },
  hud: { ...same, size: [800, 480], key: '800x480', design: [800, 480] } }
```

**(0.25.0)** `size` and `key` are the size each display is drawn at now (the HUD's: the bench's hello), `design` the size
its layouts without `@` are made for. Each built-in also has `source`: `design` at the design size; at another size
`hand` when a `<name>@<WxH>.json` exists (the data folder's or the built-in one) and `fit` otherwise (the engine draws the
800x480 one fitted). `preview` is `/api/preview/hud/<name>@<WxH>.png` when that picture exists, else the design one.
`overridden` at another size: a data `<name>@<WxH>.json`, or a data `<name>.json` while no `@` version exists anywhere
(the engine fits that one). `mine` groups `my_x.json` and `my_x@<WxH>.json` under one name:
`{ name, title, base, preview, mtime, sizes: ['800x480', '480x240'], sized, source }`, listed when it has a file for the
size now (`sized: true`, `source: 'hand'`) or a design file (`sized: false`, `source: 'fit'` at another size, `design` at
800x480); title and base come from the file for the size now, else the design one.

- `builtin` is the option list of `<prefix>inSport` from `apps/cat_clusters/app.json`, which excludes the calibration
  layouts, without `off`. `off` is then appended with the title «Выключено». Titles are the option labels.
- `preview` is set when `apps/cat_clusters/<target>/previews/<name>.json` exists.
- `overridden` is true when a non-`my_` file with that name sits in the data `layouts/` folder (left there by
  `make_track.py --bench`, for example).
- `mine` lists the `my_*.json` files in `bench/.data/cat_clusters/<target>/layouts/`, newest first. The title comes from
  `_studio.title`, falling back to `name`. A mine entry's `preview` is the base layout's picture when `_studio.base` has
  one, else `null`.
- `current` is taken from the latest engine report (§8).

**`GET /api/layout/:target/:name`** returns `{ target, name, kind: 'builtin'|'mine'|'override', layout, size, source,
fitK, file }`: the theme as the display draws it at its size now (**0.25.0**: `size`, `source`, `fitK`, `file`).
- For a `my_` name: the data file.
- For a built-in name: the data override when one exists (`kind: 'override'`, which is what the engine shows), else
  `apps/cat_clusters/<target>/layouts/<name>.json`.
- At another HUD size: the data `<name>@<WxH>.json` (`mine` / `override`), else the built-in one (`builtin`), all with
  `source: 'hand'`; else `source: 'fit'`: IPC `resolve` (§7.2) answers the engine's fit, in target px, with `size` set and
  `fitK` (`409 app_not_running` without an app); `kind` is then the design file's.
- `404 not_found` otherwise.

**`GET /api/preview/:target/:name.png?size=small|big|full`** (**0.25.0**: `:name` matches
`/^[a-z0-9_]{1,48}(@\d{2,4}x\d{2,4})?$/`, so `track@480x240` reads `previews/track@480x240.json`) returns a **PNG** (`image/png`, `cache-control: no-cache`,
`ETag` set from the file's mtime and the size). `size` defaults to `small`; `full` exists only for the HUD. The server
reads `apps/cat_clusters/<target>/previews/<name>.json` (`{big, small[, full]: {w, h, z}}`, previews.py:7) and decodes it:
`zlib.inflateSync(Buffer.from(z, 'base64'))` gives `w·h·4` RGBA bytes. It then encodes a PNG: signature; IHDR
(`w`, `h`, bit depth 8, colour type 6, compression 0, filter 0, interlace 0); one IDAT that is `zlib.deflateSync` of the
rows, each row prefixed with filter byte 0; IEND. The CRC32 comes from a 256-entry table (do not depend on
`zlib.crc32`). Results are memoized by `(target, name, size, mtime)`. 404 when there is no picture. The browser just
uses `<img src>`.

**`GET /api/fonts/:target`** reads `apps/cat_clusters/<target>/fonts/*.json` and returns them sorted by name, without
the atlas:

```js
{ target: 'panel', fonts: [ { name: 'head', size: 24, cellHeight: 27, baseline: 23, source: 'Barlow-…ttf',
    glyphs: '0123456789ABC…', adv: { '0': 14, 'A': 15, ... }, cyrillic: false } ] }
```

- `glyphs` is every key of the font's `glyphs`, joined.
- `adv[ch]` is `glyphs[ch].advance`.
- `cyrillic` is `/[А-Яа-яЁё]/` tested against `glyphs`.

The facts this gives today: HUD fonts have no Cyrillic at all. On the cluster, only `ru_title` and `ru_artist` have it.

**(0.25.0)** The answer is `{ target, size, key, fonts, palette, paletteNow }`. Baked sized files (`big@26.json`) are
listed like the rest. `palette` is `shared/hud_fit.js` `PALETTE` (`{ '480x240': [...] }`, null without the file);
`paletteNow` the list for the HUD's size now (null at 800x480). Each palette name is in `fonts` with `palette: true`: a
baked one as it is; one whose px is its base's size as the base under that name (`alias: 'label'`); any other as the
engine derives it until it is baked (`derived: true, base`): the base's `cellHeight`, `baseline` and `adv` times
`px / size`, rounded, plus `boxH = ceil(cellHeight * px / size) + 1`, the text box height that fits it baked too.

**`GET /api/themes`** comes from `require('../../shared/hud_themes')`. Clear the require cache on each app restart.

```js
{ themes: { classic: { name: 'Classic', roles: { fg: [243,246,250,255], dim: [...], track: [...], arc: [...], hot: [...] } },
            gt3: { name: 'GT3', roles: { fg, dim, track, arc, hot, bg, panel, line, head, ink, accent, well } }, ... },
  hudThemes: ['classic', 'm', 'night'] }
```

`roles` holds every key of `THEMES[k]` whose value is an array of 4 numbers.

**`GET /api/icons`** returns `{ icons: Object.keys(require('../../shared/icons').ICONS) }`, which today is gauge, shock,
wheel, cog, stack, therm, fuel, tyre and oilcan.

### 5.2 Situations

**`POST /api/scenario {id}`** applies `bench/scenarios/<id>.json` (§12): first the `signals` patch, then the toggles it
names, then `drive`. It sets `studio.scenario = id`. Response: `{ ok: true, studio }`. An unknown id gets
`404 not_found`.

**`POST /api/toggles {night?, music?, nav?, map?, alert?}`** applies any subset, as in §4. `studio.scenario` stays.
Response: `{ ok: true, studio }`. A bad value gets `400 bad_request`.

**`POST /api/signals {patch: {...}}`** merges the patch. Response: `{ ok: true }`.

**`POST /api/drive {mode: 'comfort'|'sport'|'eco'|null}`** sets the car's drive mode for both engines (it is one car).
Response: `{ ok: true, studio }`.

**`POST /api/demo {play: true|false, at?: ms}`** sends IPC `{t:'demo', rid, play, at, hold: true}`. Response:
`{ ok, results: { panel: 'started'|'moving'|'off'|'notready'|'stopped', hud: ... } }`. The Russian labels for the
reasons: `moving` «машина едет», `off` «тема выключена», `notready` «нет связи с cluster-render».

**`POST /api/alerts-demo {play: true|false, at?: s, step?: 0-9 | id}`** (0.27.0) sends IPC `{t:'alertsDemo', rid, play, at,
step, hold: true}`: the page's «Показать уведомления BMW» (shared/alerts_demo.js) on the cluster engine, the drive demo
stopped first, the car parked for it (speed 0, the lever at P: the demo starts only in P). `step` (an index or
`carEarly`, `car`, `person`, `animal`, `cross`, `wheel`, `evade`, `takeover`, `ccAmber`, `ccRed`) lands 1 s into that
step, else `at` seconds into the show. Response `{ ok, result: 'started' | 'stopped' | 'nocluster' | 'moving' | 'notP' |
'off' | 'held' | 'notready' | 'alertsOff' | 'noWidgets' | 'notag' | 'real', at: ms (where it really started, 0-58000),
step: { i, n, id, title } | null }`; a step that doesn't exist: `400 bad_request`. The reasons in Russian: words.js
`DEMO_REASONS`.

**`POST /api/shift-test {}`** sends IPC `{t:'shiftTest', rid, hold: true}`. Response:
`{ ok, results: { panel: true|false, hud: true|false } }`.

**`POST /api/restart {}`** does the same as the legacy `/restart`. Response: `{ ok: true }`.

### 5.3 Themes and the constructor

**`POST /api/look {target, name}`**, a gallery click, sends IPC `look` (§7). If the target is being edited:
`409 editing` «Сначала закончите правку». For a `my_` name whose file is missing: `404` (**0.25.0**: at another HUD size
a `my_x@<WxH>.json` or a design `my_x.json` counts; at 800x480 only the design file). Response:
`{ ok, how: 'setting', key: 'c_inComfort' }` or `{ ok, how: 'force', name: 'my_track' }`. The server sets
`studio.forced[target]` to the name for `force` and to `null` for `setting`.

**`POST /api/edit {target, from}`** starts editing. `from` is the currently shown built-in or `my_` name. `off` and
unknown names get `400`.

- From a built-in, the server makes a **copy**:
  - the layout is what `GET /api/layout` returns for `from`, deep-copied;
  - `name` is `my_<from>` if no such file exists, else `my_<from>_2`, `_3` and so on;
  - `layout.name` is the title «Моя <Title>» (with « 2» and so on to match the name suffix);
  - `layout._studio` is `{ base: from, title, created: ISO }`;
  - `layout._about` becomes «Своя тема из Cat Clusters Studio, основа <from>».
- From a `my_` name, the server edits that file's JSON in place. Its `_studio.base` stays.
- Either way the server sets `studio.editing[target] = {name, base, title, id}`, sends IPC `draft` (the layout) and, for
  the HUD, `editHud {on:true}`. `id` is a new number for every edit.
- Starting a new edit on a target ends any edit already running on it.
- Nothing is written to disk.
- **(0.25.0) At another HUD size** the edit is of the theme's version for that size, in target px: the layout is what
  `GET /api/layout` answers (hand-made file, else the engine's fit) with `"size": [W, H]` set, `_studio.size: 'WxH'` and
  `_about` ending « (HUD 480×240)»; a copy's name is `my_<from>` unless `my_<from>@<WxH>.json` exists (`_2`, `_3`...), so a
  `my_track.json` and a new `my_track@480x240.json` are one theme. A `my_` theme with no file for the size starts from its
  fit under the same name. The response adds `size` and `source` (`design` | `hand` | `fit`).

Response: `{ ok, target, id, name, title, base, layout, draft: <draftResult> }`. The browser keeps `id` and sends it as
`edit` with every draft, save and «Готово». A `studio` event whose `editing[target].id` is another number means another
window took the edit over: this window lets go (and offers its unsent changes as a file).

**`POST /api/edit {target, resume: true}`** is «Продолжить» on the banner of an edit already running (another window, or
this one before a reload). The server gives the edit a new `id` and answers with the **last accepted draft**
(`lastGood`, unsaved changes included) under the same name, title and base, with `unsaved: true` when it differs from
the saved file (never saved: from its base; the browser then counts it as not saved, and «Готово» asks), and
`draft: {ok: true, errors: [], warnings: [], ms: 0, seq: <report seq>}`; the display doesn't change. With no accepted
draft yet it starts over from the saved file, or else from a fresh copy of the base. No edit running: `409 not_editing`.
While an edit runs elsewhere, «Изменить» is disabled: it would throw the other window's work away.

**Ids and races.** Ids come from the clock (`Date.now()` at server start, then +1), so they keep growing across restarts:
a larger id in `studio` is a later edit (another window's), a smaller one an old event still on its way. The browser
checks this after every wait (a draft's answer, the end of «Изменить»/«Продолжить») and lets go when the edit is gone or
newer. The server checks the id again after each of its own waits: a draft answered after a takeover gets
`409 not_editing` and the display goes back to the new owner's draft; a draft counts for `lastGood` only under the
running id; «Готово» whose `draftEnd` crossed a «Продолжить» ends nothing (`{ok, showing: null, takenOver: true}`) and
the new owner's draft is drawn again; a save that crossed one writes its file but leaves the edit and the display alone.
A save sent after the window lost its edit carries `edit: null` (a stranger's save).

**`POST /api/draft {target, name, layout}`** is one change.

- `409 not_editing` if `name !== studio.editing[target].name`, or `edit` is given and is not the running edit's `id`.
- Server-side shape check before the IPC, each failure answered `200 {ok:false, errors:[…]}`:
  - `layout` is a JSON object under 1 MiB with at most 400 widgets;
  - no widget id is `demo_tag` or matches `/^garland_/` (error «id "<id>" занят движком»);
  - **(0.25.0)** on the HUD, `layout.size` equals the size now when that is not 800x480, and is absent or `[800, 480]` when
    it is; else «Тема для HUD 800×480, а сейчас HUD 480×240».
- Then IPC `draft`. The response is the `draftResult` (§7): `{ ok, errors, warnings, ms, seq }`.
- On `ok` the server stores `lastGood[target]` and recomputes the check.
- The browser keeps **one draft in flight per target** and coalesces changes made meanwhile into the next one.

**`POST /api/edit/end {target, edit?}`** sends IPC `draftEnd`. With an `edit` that is not the running edit's `id` (another
window took it over): `409 not_editing`, and nothing ends. If the draft name exists as a file, the engine keeps showing
that saved file (forced). Otherwise it returns to the theme the settings pick. For the HUD it also sends
`editHud {on:false}`. The server clears `editing[target]` and `lastGood[target]`. Response:
`{ ok, showing: 'my_track' | <setting's choice> }`.

**`POST /api/save {target, edit?, name, layout, overwrite?: bool}`** is «Сохранить как мою».
A save whose `edit` is not the running edit's `id` is a stranger's: it belongs to no edit (steps 2 and 5 treat it so).

1. `name` must match `/^my_[a-z0-9_]{1,40}$/`. **(0.25.0)** The HUD's size rule of `/api/draft` holds (`422 invalid`
   otherwise). The file is `<name>@<WxH>.json` when `layout.size` is set and is not `[800, 480]` (it is then the size
   now), else `<name>.json`; history goes under `history/hud/<name>@<WxH>/`; the response's `file` names the real file.
2. If the file exists, `name !== editing[target].name` and `overwrite !== true`:
   `409 exists` «Тема с таким именем уже есть».
3. Only what the engine drew goes to a file: during the edit, a layout that differs from `lastGood` (apart from `name` and
   `_studio`, which the save dialog sets) is first sent as a draft; refused: `422 invalid` with its `errors`.
4. IPC `save` (run-app validates with the engine and answers with the engine's `layouts.dir`). On errors:
   `422 invalid` with `errors`.
5. The server sets `layout._studio.saved = ISO`, writes `JSON.stringify(layout, null, 2) + '\n'` atomically (§3), then
   writes the same bytes to `bench/.data/cat_clusters/history/<target>/<name>/<YYYYMMDD-HHMMSS-mmm>.json` (local time).
   When it overwrites a file that has no history folder yet (a hand-made one), it first copies the old file to
   `…/<stamp>-before.json`.
6. If `name` differs from the editing name, editing moves to `name` (same `id`) and the server re-sends `draft` under the new name.

Response: `{ ok, name, file: 'bench/.data/cat_clusters/panel/layouts/my_track.json', history: 'bench/.data/cat_clusters/history/panel/my_track/20261213-142233-123.json' }`
(paths relative to the repo).

«Скачать JSON» is browser-only: a `Blob` of `JSON.stringify(layout, null, 2) + '\n'` named `<name>.json`. There is no
endpoint.

### 5.4 Legacy routes (unchanged behaviour, now behind §3)

`POST /signals /drive /shift-test /nav /demo /restart /cap /setting`, as in server.js:603-662. `/shift-test` and `/demo`
still reach every engine (run-app.js:178-184) without `hold`.

### 5.4b A fixed BMW warning (0.27.0)

**`POST /api/bench/alert {alert: '<name>' | '' | null}`** (server.js `fakeAlertControl`, before the studio's routes):
one fixed notification in the cluster theme, as `BENCH_FAKE_ALERT` sets it at the start, for a theme's screenshots
without the demo (no DEMO tag). Names: shared/alerts_demo.js `FIXED` (`collision`, `prewarning`, `pedestrian`, `animal`,
`cross`, `wheel`, `evade`, `takeover`, `cc_amber`, `cc_red`), `cross_right` (the longest title) or a step id; `''`,
`'off'` or `null` clears it. Response `{ ok, alert, note: { kind, red, head, title, sub } | null }`; an unknown name:
`400 bad_request` with the list. Kept in `state.fakeAlert` and sent to a new app process (IPC `fakeAlert`). run-app.js
wraps the cluster engine's `alerts.now()`: the car's own warning, then the demo's, then this one, and none while
«Предупреждения BMW внутри темы» is off.

### 5.5 The HUD's size (0.25.0)

**`POST /api/bench/hud {size: '800x480'|'480x240'}`** (server.js `switchHud`, before the studio's routes, so it works for
any app; the security of §3 as every POST). A bad size: `400 bad_request` «Размер HUD: 800x480 или 480x240». While the
HUD is being edited: `409 editing` «Сначала закончите правку». The same size: `{ok: true, size, changed: false, closed: 0}`.
Else, as cluster-render does when it moves `hud` to another slot (`close_clients_on`, server.cpp:606-621):
1. `TARGETS.hud` becomes the size; the log says `bench: target hud is 480x240 now (was 800x480); ...`.
2. The studio drops the HUD's report and visible state, and a forced `my_` theme with no file the new size can draw lets
   go (`studio.forced.hud = null`, IPC `force` with `name: null`).
3. Every renderer client with a layer or an asset on `hud`, or that has said hello and has nothing yet, is closed, each
   logged `renderer: client <conn> (<app>): closed: target hud is 480x240 now; it connects again with that in its hello`.
   The cluster's connections have nothing on `hud` and are left alone. The closed ones reconnect; their hello says
   `hud:480x240` and the engine lays the HUD out again (`docs/F_SERIES_HUD.md` §4.2).
4. The SSE event `hud` (§6.2) goes to every page, then `{ok: true, size, changed: true, closed: n}`.

The value lives until the server stops; `BENCH_HUD` gives the one at start. The studio's header has a two-way control
«HUD: G-серия 800×480 | F40 480×240» (disabled while editing); `/engineer` has a select «HUD» beside «view».

## 6. The event stream `GET /events`

There is one stream for both pages. Read it with `fetch` and a stream reader, as page.html:441-468 does; never use
`EventSource` (README:48). Each message is `data: <json>\n\n`. Unknown `t` values must be ignored (the engineer page
already does).

### 6.1 Existing events the studio reuses

| `t` | Fields | Studio use |
|---|---|---|
| `hello` | `targets {hud:[800,480], map, panel:[1920,720]}` (**0.25.0**: the HUD's size now), `views ['panel','hud']`, `geometry {HOOD, BELT, HUD_WINDOW, HUD_BMW, CAMERA}` plus (**0.25.0**) `HUD_BMW_BOXES [{id, name, box}]`, `HUD_FREE [{id, box}]`, `HUD_ESTIMATED`, `HUD_SIZE`, `HUD_MARGIN` (`HUD_WINDOW` is the window at the size now, `HUD_BMW` the union of BMW's items), `hud {size, key, estimated}`, `cap`, `pixelCap`, `layerTotal`, `app` | Sizes and car-view geometry. It is re-sent on every app start: reset per-app state then. |
| `scene` | `layers[]` (server.js:171-179: `key conn ref app kind target class z x y w h visible opacity sx sy px py rotate exclusive iw ih fs time uniforms binds format state reason warnings`; a HUD layer's `warnings` are at the HUD's size now), `pixels`, `cuts[]`, `bmw {popup, warning, map}` (`map`, 0.28.0: the hosted rect and its `src_*` while the fake Waze shows its map, else null: the stand-in phone map) | Compositing. |
| `px` | `key iw ih x y w h` | Fetch `GET /px?key&x&y&w&h` into the layer's canvas (page.html:488-500). |
| `settings` | `schema`, `values` (the whole store: `c_*`, `h_*`, shared) | `c_cameraNotch` for the car view; `c_byMode`, `h_byMode`. |
| `status` | `s` (combined) **plus new `byTarget: { panel: '…', hud: '…' }`** | The status line under each display. |
| `app` | `state: 'running'|'stopped'` | — |
| `values` | `mode`, `values` (the cluster's view) **plus new `demo: { panel: msLeft, hud: msLeft }`, `shiftTest: { panel: bool, hud: bool }`, `hold: bool`**; 0.27.0: `alertsDemo` (ms left, 0), `alertsStep` (`{ i, n, id, title }` or null), `fakeAlert` (its name or null) | Demo countdown, button states. |
| `log` | `level`, `text` | Hidden in the studio (shown on /engineer). |

### 6.2 New events

On connect, the server sends the latest of each new event after the existing burst (server.js:594-600), in this order:
`build`, `engines`, `engineReport` ×2, `visible` ×2, `check` ×2, `studio`. **(0.25.0)** `hud` comes right after `hello`.

- **(0.25.0)** `{t:'hud', size: [480, 240], key: '480x240', estimated: true, targets, geometry}`: the HUD's size, on
  connect and after `POST /api/bench/hud`. `geometry` is the hello's at that size. A page takes the new size and
  geometry, and when the size changed forgets the HUD's report and check (new ones follow the reconnect), its fonts and
  its theme list.

- `{t:'build', state:'building'|'ok'|'failed', since: ms, ms?: Number, error?: String}`. `error` is the last 4000 chars
  of stderr. Labels: «Собирается…», «Работает», «Ошибка сборки» (click shows `error`).
- `{t:'engines', list:[{target, app, label, size, layoutsDir}]}` aggregates the `engineUp` messages. `layoutsDir` is
  relative to the repo.
- `{t:'engineReport', ...}` is the engine report (§8) plus the server's
  `shaders: [{id, type, level: 'ok'|'warn'|'crash', text}]`.
- `{t:'visible', target, seq, hiddenNow:[id], place:{x,y,scale,box}, refused: String|null, ready: Boolean, active: String}`
  is sent when any of these change.
- `{t:'check', ...}` is the verdict (§9).
- `{t:'draftResult', target, rid, ok, errors, warnings, ms, seq}` is broadcast as well as returned over HTTP.
- `{t:'studio', ...}` is the §4 `studio` object.

## 7. IPC between server.js and run-app.js (A, both sides)

### 7.1 Existing messages, kept

Server → run-app: `signals {mode, values}`, `set {key, value}`, `drive {value}`, `shiftTest`, `nav {scenario}` and
`demo {play, at}`.

run-app → server: `settings`, `status` and `values` (extended as in §6.1). For `status`, run-app keeps the `statuses`
map (run-app.js:47) keyed by **target** and sends `{t:'status', s, byTarget}`.

`signals` and `patch` both understand wave objects. run-app keeps waves in a `waves` map, separate from `manual`. A plain
value for a key drops that key's wave, and `null` deletes the key.

### 7.2 New, server → run-app

| Message | run-app does |
|---|---|
| `{t:'patch', values}` | Merge into `manual`, with the null and wave rules above. If `settings.get('demo') !== 'off'`, press `demo` to `off` (as run-app.js:175). |
| `{t:'night', value: true|false|null}` | Set `nightForce = value`, then `h._rebuild()` on every engine at once (not deferred to a stop). |
| `{t:'look', rid, target, name}` | See 7.4. Reply `{t:'reply', rid, ok, how, key?, name?, error?}`. |
| `{t:'draft', rid, target, name, layout}` | See 7.5. Reply `{t:'draftResult', rid, target, ok, errors, warnings, ms, seq}`. |
| `{t:'draftEnd', rid, target}` | Drop `drafts[target]`. If `<layouts.dir>/<name>.json` exists (**0.25.0**: or, at another size, `<name>@<WxH>.json`), keep `force[target] = name`, else `force[target] = null`. Then `_rebuild()`. Reply `{t:'reply', rid, ok, showing: eng._chosenName()}`. |
| `{t:'save', rid, target, name, layout}` | Validate exactly as `draft`, without applying. If ok, set `quietUntil[target] = Date.now() + 1500` (see 7.6). Reply `{t:'reply', rid, ok, errors, dir: eng.layouts.dir}`. |
| `{t:'resolve', rid, target, name}` (0.25.0) | `eng._resolveLayout(name)` (hud.js: the design file, a hand-made `@WxH`, or the fit), nothing drawn. Reply `{t:'reply', rid, ok, layout, source, size, fitK, file, error?}`: a deep copy without `_fit`. An engine without `_resolveLayout`: `layouts.load(name)`, `source: 'design'`. |
| `{t:'force', target, name: 'my_x' \| null}` (0.25.0) | `force[target] = name`, no rebuild (the HUD size switch: its clients reconnect and rebuild anyway). |
| `{t:'editHud', on: Boolean}` | `editHud = on`, then `hudEngine._place()` (no rebuild). |
| `{t:'demo', rid?, play, at, hold?}` | With `hold`: set `hold = true` and feed speed 0 **synchronously** (`hu.feed(... statusCarSpeed2 {speedVehicleCentreOfGravity: 0})`, which is synchronous: hu-stub.js:256), then `playDemo(at)` on every engine. Release `hold` once no engine `demoPlaying()` (checked every 250 ms, 65 s max), or on `play:false` (`stopDemo()` on each). Reply `{t:'reply', rid, ok, results}`, where a result is `'started'` or `h.demoBlocked()`. |
| `{t:'shiftTest', rid?, hold?}` | With `hold`: as above, then `testShift()` on each engine. Release `hold` once no engine `shiftTesting()` (8 s max). Reply `{t:'reply', rid, ok, results}`. |
| `{t:'alertsDemo', rid?, play, at?, step?, hold?}` (0.27.0) | On the engine with `playAlertsDemo` and `alerts` (the cluster): `step` (index or id) through `AlertsDemo.stepAt`, else `at` s, clamped by `AlertsDemo.clampAt` (0-58 s); with `hold` as `demo` and the lever at P too (gear 0 in the manual feed, `statusGearboxDrive` P at once); every engine's drive demo stops, a running warnings demo starts again at the new place; `playAlertsDemo(ms)`. Release `hold` as `demo` (`alertsDemoPlaying()` counts as busy). Reply `{t:'reply', rid, ok, result: 'started' \| 'stopped' \| alertsDemoBlocked(), at (the clamped ms), step}`. |
| `{t:'fakeAlert', rid?, name}` (0.27.0) | The fixed BMW warning (`BENCH_FAKE_ALERT`): `name` from `AlertsDemo.fixed`, `''` / `off` clears it. Reply `{t:'reply', rid, ok, alert, note}`. |

While `hold` is true, the 50 ms feed sends speed 0 whatever `manual.speed` or its wave says (run-app.js:109).

### 7.3 New, run-app → server

| Message | When |
|---|---|
| `{t:'engineUp', target, app, label, size, design, prefix, layoutsDir, again}` | At the end of the Wrapped constructor, once per engine. `app = this.ctx.spec.id`, `label = this.label`, `size = this.size`, `prefix = this.ctx.settings.prefix`, `layoutsDir = this.layouts.dir` (absolute). **(0.25.0)** `design = this.design` (the size its layouts without `@` are for; `size` on an older engine); sent again with `again: true`, before the report, when a rebuild's `size` differs from the last one sent (a new hello). The server replays nothing for `again`. |
| `{t:'engineReport', ...}` | After every `_rebuildInner` (§8). |
| `{t:'visible', target, seq, hiddenNow, place, refused, ready, active}` | Checked every 250 ms; sent only when the JSON changed. |
| `{t:'draftResult', rid, ...}`, `{t:'reply', rid, ...}` | Replies. The server resolves its pending map by `rid` on either type. |

### 7.4 run-app hooks (Node 8)

All of these are installed before `hu.start()`.

- **The `./sun` hook** sits in the same `Module._load` wrapper as `./hud` (run-app.js:48-70). On the first load of
  `'./sun'` (hud.js:273), patch the module object **in place**:
  `var real = m.isNight; m.isNight = function (now, lat, lon) { return nightForce === null ? real(now, lat, lon) : nightForce; };`.
  This leaves `Date.now` and `new Date` alone, and touches only `_themeName` (hud.js:1478-1489) and `_nightDim`
  (:1526-1529).
- **The Wrapped class** (run-app.js:53) also gets these:
  - `_chosenName()`: `return force[this.target] || super._chosenName();` (hud.js:1266).
  - `_offset()`: `editHud && this.target === 'hud' ? {x:0, y:0} : super._offset()`. And `_scale()`:
    `editHud && this.target === 'hud' ? 1 : super._scale()` (hud.js:735-753).
  - `_rebuildInner()`: set `t0 = Date.now()` and `this.__notes = []`, set `this.__capture = true`, call
    `super._rebuildInner()` inside try, and in the `finally` block set `__capture = false` and send the report with
    `ms = Date.now() - t0`. The `try … finally` statement is plain ES5 and fine on Node 8; only `Promise.prototype.finally`
    is off-limits. The report send is itself wrapped in try/catch and never throws.
  - In the constructor, after `super(ctx)`:
    - wrap `this.log.warn` and `this.log.error` to also push `{level, text}` into `this.__notes` while `__capture` is on;
    - install the draft loader:
      `var realLoad = this.layouts.load.bind(this.layouts); this.layouts.load = function (name) { var d = drafts[self.target]; return d && name === d.name ? JSON.parse(JSON.stringify(d.layout)) : realLoad(name); };`;
      **(0.25.0)** `load` serves only a draft without `size` (or with the design size); `loadSized(name, size)` serves a
      draft whose `layout.size` equals `size`, and `sizedFile(name, size)` answers `{where: 'data', file: '<name>@<WxH>.json'}`
      for it (hud_fit.resolve asks where a sized layout is before it loads one);
    - wrap each `this.layouts.changeListeners` entry so that it does nothing while `Date.now() < quietUntil[target]`
      (layouts.js:129-140);
    - send `engineUp`.
- **`lookKey(eng)`**, the same as page.js:182-186 and :232-235:
  `pk = {hybrid:'inHybrid', electric:'inElectric'}[eng.drivePhev]; k = pk && S.item(pk) && S.get(pk) !== 'same' ? pk : {comfort:'inComfort', sport:'inSport', eco:'inEco'}[eng.driveMode]; return eng.setting('byMode') === true && k ? k : 'hudLayout';`,
  where `S = eng.ctx.settings`.
- **`look`**:
  - `my_` name: the file must exist in `eng.layouts.dir` (**0.25.0**: at another size `<name>@<WxH>.json` counts too).
    Set `force[target] = name`, then `eng._rebuild()`.
  - Built-in name: set `force[target] = null`. Then `key = lookKey(eng)`; `full = S._toStore(key)` (settings_view.js:52);
    the name must be in `S.item(key).options`; `press(full, name)` (run-app.js:84). Then
    `setImmediate(function () { if (eng._layoutName() !== eng.activeName) eng._rebuild(); })`, because pressing an
    unchanged value fires no change.

### 7.5 Validating and applying a draft

Errors (red) block the draft. The engine keeps showing the last good draft. They are, in order:

1. `eng.layouts._validate(JSON.parse(JSON.stringify(layout)), name, size)` (layouts.js:98-126). It throws the first error;
   push `e.message`. **(0.25.0)** `size = layout.size || eng.design`; a `layout.size` that is not `eng.size` is the only
   error: `layout "<name>": this layout is for 480x240, the HUD is 800x480 now`.
2. For every widget that has `font` (and every name in its `fit` array): `eng.text.loadFont(f)` must not throw
   (hud_text.js:55, exported at :142). The error reads `layout "<name>": widget "<id>": no font "<f>" on this display`.
3. `type === 'icon'`: `w.icon` must be a key of `ICONS`, where ICONS comes from
   `require(path.join(stage, 'source', 'javascript', 'icons.js'))`, the module the engine itself loaded.
4. No id `demo_tag` or `/^garland_/`.

`warnings` (yellow) are `visible.check(layout.widgets, target, eng.size)` strings plus the `notes` the rebuild captured. If there
are no errors: `drafts[target] = {name, layout}`, `force[target] = name`, `eng._rebuild()`, then the reply carries `ms`
and `seq` from the report that rebuild sent.

### 7.6 Saving and the folder watch

The server writes the file **after** run-app's `save` reply. The engine's `fs.watch` then fires 300 ms later
(layouts.js:134-140). `quietUntil` makes it skip that second, identical rebuild. While a draft is active, the loader
keeps serving the in-memory copy, which equals the file.

## 8. The engine report (run-app → server → page)

This is built inside the Wrapped `_rebuildInner` from the engine's own state. Nothing in it re-implements engine logic.

```js
{ t: 'engineReport',
  target: 'panel' | 'hud',                 // this.target (hud.js:538)
  app: 'cat_clusters' | 'cat_clusters_hud',// this.ctx.spec.id: the hello name of all its connections
  seq: 17,                                 // per engine, +1 per report
  at: 1765630000000, ms: 42,               // when, and how long super._rebuildInner took
  ready: true,                             // !!this.client.ready (false: _rebuildInner returned early, hud.js:2035)
  active: 'track',                         // this.activeName ('off' = nothing drawn)
  chosen: 'track',                         // this._chosenName() (force included)
  forced: null | 'my_track',               // force[target]
  draft: false,                            // drafts[target] && drafts[target].name === active
  label: 'Track',                          // this._layoutLabel(active) (hud.js:1316)
  problem: null | 'layout "x": ...',       // this.problem (hud.js:2063)
  refused: null | '...',                   // this.refused (async; later changes come in 'visible')
  theme: 'track',                          // this.themeName; for the HUD 'classic' | 'm' | 'night'
  layoutTheme: 'track' | null,             // this.layoutTheme
  night: false,                            // this.nightOn || this.themeName === 'night'
  driveMode: 'comfort' | 'sport' | 'eco' | null,   // this.driveMode
  byMode: true,                            // this.setting('byMode') === true
  lookKey: 'inComfort',                    // lookKey(this), §7.4
  hudLayout: 'track', modes: { comfort: 'track', sport: 'track', eco: 'track' },  // this.setting(...)
  slots: [ { id: '1', where: 'right, top', default: 'oil' } ],   // this.layoutSlots
  shown: ['speed', ...],                   // this.shown ids (hud.js:2094), demo_tag and garland_* left out; [] when off or problem
  added: ['demo_tag'],                     // engine-made widgets in this.widgets (demo_tag, garland_*)
  hiddenNow: ['np_title', ...],            // see below
  widgets: [ { id, type, ci, ref, sheet: 0 | -1, x, y, w, h } ],   // this.widgets (hud.js:2287), x..h from x.w
  sheets:  [ { i: 0, ci, ref, klass, z, x, y, w, h, ids: [...] } ],  // this.sheets (hud.js:2225), ids = members
  effects: [ { id, type, w, h } ],         // widgets with sheet -1 whose type is not an image type (below)
  counts: [7, 6],                          // layers per connection: this._layerRefs() (hud.js:1330) grouped by ci
  layers: 13,                              // this._layerRefs().length
  pixelBytes: 9123456,                     // this.pixelBytes (hud.js:2161): images x2 + glyph atlases
  place: { x: 0, y: 0, scale: 1, box: { x, y, w, h } },   // this.placeInfo() (hud.js:754); 0.25.0 adds size, design, window, bmw, column, estimated, source, k, placeK, setX, setY
  editHud: false,
  notes: [ { level: 'warn', text: 'layout "x" needs 9 layers on connection 1, ...' } ],
  // (0.25.0)
  size: [480, 240], design: [800, 480],    // this.size (from the hello), this.design
  source: 'design' | 'hand' | 'fit' | null,// this.resolved.source when it is the active layout's (null: nothing drawn)
  fitK: 0.5179 | null,                     // this.resolved.fitK
  layoutK: 0.6,                            // this.layoutK (the layout's "k", the shaders' px scale)
  geometry: { window: { x, y, w, h }, estimated: true } | null }   // this.geo (the HUD only)
```

An engine from before 0.25.0 reports its fixed size as both `size` and `design`, `source: 'design'` and no geometry.

- **Image types**, copied from hud.js:304 and kept in run-app with a comment: `text scale stripe badge gridlabels icon
  swatchimg nav garland`. A widget whose `sheet` is -1 and whose type is one of these has its own image layer.
- **`hiddenNow`** is the ids of `this.widgets` entries where
  `!eng._shownNow(w) || (w.navHide && eng.navShown) || (w.type === 'text' && smartTemps.hidden(eng, w))`. This is the
  same test hud.js:2823 draws by. `smartTemps` is `require(path.join(stage, 'source', 'javascript', 'smart_temps.js'))`,
  the same instance the engine uses.
- **The server adds `shaders`.** For each entry of `effects`, it computes
  `shaderBudget.layer(type === 'swatch' ? calibration.SWATCH : shaders[type], w, h, target)` (tools/shader_budget.js:183),
  using `shared/shaders.js` and `shared/calibration.js` with the require cache cleared on each app restart. It memoizes
  by `type:w:h:target` and keeps `{id, type, level, text}`.
- **Matching a widget to its bench layer** (B needs this for the drag ghost; the server does not do it). Every
  connection of one engine sends the same hello name, and refs start at 1 on each connection, so `(app, ref)` alone is
  ambiguous. To find the scene layer for a report entry with `(ci, ref, x, y, w, h)`, which is a sheet, an own image
  layer, or an effect:
  `scene.find(l => l.app === report.app && l.target === report.target && l.ref === ref && l.w === w && l.h === h && l.x === x + px && l.y === y + py)`,
  where `px, py` is `report.place.x, .y` (both 0 on the panel and while the HUD is being edited). The layer key is
  `l.key` (`conn:ref`). Its pixels are `images.get(l.key)` (page.html:117).

## 9. «Проверка для машины» (server computes, B renders)

The server recomputes a target's check when either engine sends a report, on every `visible` change, and on every
accepted draft. The pixel total depends on both engines, so it recomputes both targets.

```js
{ t: 'check', target, seq,
  verdict: 'ok' | 'bad' | 'off' | 'wait',
  title: 'Влезает' | 'Влезает · 2 замечания' | 'Не влезает: на соединении 2 нужно 10 слоёв из 8' | 'Тема выключена: видна штатная приборка BMW' | 'Ждём отрисовку…',
  items: [ { level: 'bad' | 'warn' | 'info', kind, text, widget?: id } ],
  layers: { perConn: [7, 6], limit: 8, mine: 13, both: 21, bothLimit: 96 },
  pixels: { mine: 9.1, other: 2.3, both: 11.4, cap: 16 },   // MiB, 1 decimal
  base: 'track' | null }
```

**The rules**, each giving one item with these Russian texts:

| kind | level | when | text |
|---|---|---|---|
| `wait` | info | `!ready` | «Ждём связь с cluster-render» → verdict `wait` |
| `off` | info | `active === 'off'` | panel «Тема выключена: видна штатная приборка BMW», hud «HUD выключен: виден штатный HUD BMW» → verdict `off` |
| `problem` | bad | `problem` | «Тема не загружается: <problem>» |
| `refused` | bad | `refused` | «cluster-render отказал: <refused>» |
| `layers` | bad | `counts[ci] > 8` | «На соединении <ci+1> нужно <n> слоёв, а машина рисует не больше 8» |
| `layers` | info | otherwise | «Слои по соединениям: 7 + 6 (не больше 8 на каждом)» |
| `pixels` | bad | both > 16 MiB | «Память картинок: <both> из 16 МиБ (приборка и HUD вместе)» |
| `pixels` | info | otherwise | «Память картинок: <both> из 16 МиБ (приборка <a> + HUD <b>)» |
| `shader` | bad | `level === 'crash'` | «Эффект «<id>» слишком тяжёлый: такие перезапускали приборку» |
| `shader` | warn | `level === 'warn'` and not in base | «Эффект «<id>» на грани: на машине не проверялся» |
| `hood` | warn | new vs base | «<id>» заходит под капот на <d> px: его не будет видно» |
| `belt` | warn | new vs base | «<id>» закрывает лампу ремня BMW» |
| `window` | warn | new vs base | «<id>» выходит за окно HUD на <d> px» |
| `hud_bmw` | warn | new vs base | «<id>» попадает под скорость BMW (в Sport и под её полосу оборотов)» (800x480); at 480x240 «<id>» попадает под <букву передачи / знак / полосу под знаком / скорость> BMW» |
| `near_bmw` (0.25.0) | warn | new vs base | «<id>» ближе 6 px к <букве передачи / знаку / полосе под знаком / скорости> BMW» (only where the geometry has a margin) |
| `fit` (0.25.0) | warn | `report.source === 'fit'` | «Тема не переделана под HUD 480×240: показана уменьшенная версия 800×480 (k 0,52)» |
| `font` (0.25.0) | warn | a sized layout (its `size` the size now, not 800x480) names a font outside `hud_fit.PALETTE[size]`, not already in the base | «Шрифт «<f>» у «<id>» не из набора для HUD 480×240: может не читаться» |
| `estimated` (0.25.0) | info | the HUD's geometry at the report's size is estimated | «Окно и значки BMW для HUD 480×240 примерные (±15 px), пока нет замера на машине» |

**(0.25.0)** The window, BMW and near texts end « (примерно)» while the geometry is estimated.

**The verdict.** `bad` if any item is bad, and then `title` is «Не влезает: » plus the first bad item's text. Otherwise
`ok`, with `title` «Влезает», plus « · N замечание/замечания/замечаний» when there are warnings (Russian plural: 1, 2–4,
5+, 11–14 → «замечаний»).

**Visibility.** The server runs **(0.25.0)** `visible.checkItems(json.widgets, target, report.size)` (through
`lib/hudgeo.js`; before 0.25.0 `visible.check(json.widgets, target)`, visible.js:56) on the JSON the engine shows:
- `lastGood[target]` while editing;
- the `my_` file when `active` starts with `my_` (**0.25.0**: at another size its `@<WxH>` file; with none, the engine
  drew it fitted, and the report's widget rects with the design file's `class` and `stripRow` are checked);
- **nothing for built-ins and overrides**. A built-in is its own base, so it has no new warnings.

Each item is `{id, kind, d, item}`: kind `window` → window, `bmw` → hud_bmw, `near` → near_bmw, `hood`, `belt`; `item` is
BMW's item (`{id, name, box}`). For `boxes` and `tiles`, sub-ids `w.b` map to `w`.

The **baseline** is the same check on `apps/cat_clusters/<target>/layouts/<_studio.base>.json` (**0.25.0**: at another
size the base's `<base>@<WxH>.json`, else the base's fit as the engine answered it to `resolve`). A warning is new when
`(id, kind, BMW item)` is not in the baseline. **Excluded** entirely:
- widgets with `class: 'ambient'`;
- these types: `fill box boxes tiles sdash mdash mview vdash mtach ribbon deco revarc segbar grid gridlabels swatch swatchimg`;
- any widget with `stripRow`, and ids matching `/^strip_cover/`.

## 10. Previews in the gallery (B)

Cards use `<img src="/api/preview/<target>/<name>.png?size=small">`. Small pictures are 280×105 on the panel and
300×187 on the HUD (previews.py:42-47). A card without a picture shows its title on a dark tile. `my_` cards carry a
«моя» badge; built-ins carry nothing. The `off` card is titled «Выключено».

## 11. The token menu (B: `bench/studio/tokens.js`, transcribed from this table)

The tokens are `{{name}}` (regex hud.js:2025 `/\{\{([a-zA-Z0-9:]+)\}\}/`). They come from hud.js `_token`
(:1842-1980) and its header (:225-248). Each entry has:
- `sample`: a wide realistic value, metric units. It feeds the width lint.
- `chars`: every character the token can produce. It feeds the glyph filter.
- `free: true`: any text at all. Only the literal part of the text is glyph-checked, and a note says what may be
  missing.

`D` stands for `0123456789`.

```js
export const GROUPS = [['drive','Скорость и поездка'],['engine','Двигатель и коробка'],['temps','Температуры'],['shift','Переключения'],
  ['g','Перегрузки (G-метр)'],['time','Время'],['media','Музыка'],['run','Разгон 0–100'],['alerts','Предупреждения BMW'],
  ['tyres','Шины'],['slots','Слоты темы'],['scale','Подписи шкал'],['other','Прочее']];
const D = '0123456789';
export const TOKENS = [
 // drive
 {tok:'speed', ru:'Скорость', g:'drive', sample:'188', chars:D+'-'},
 {tok:'u:speed', ru:'Единица скорости (KM/H)', g:'drive', sample:'KM/H', chars:'KMHP/'},
 {tok:'u:speedLc', ru:'Единица скорости строчными (km/h)', g:'drive', sample:'km/h', chars:'kmhp/'},
 {tok:'speed2', ru:'Скорость в другой единице', g:'drive', sample:'117', chars:D+'-'},
 {tok:'u:speed2', ru:'Другая единица скорости (MPH)', g:'drive', sample:'KM/H', chars:'KMHP/'},
 {tok:'u:speed2Lc', ru:'Другая единица строчными (mph)', g:'drive', sample:'km/h', chars:'kmhp/'},
 {tok:'avgSpeed', ru:'Средняя скорость за поездку', g:'drive', sample:'54', chars:D+'-'},
 {tok:'tripKm', ru:'Пробег за поездку', g:'drive', sample:'12.4', chars:D+'.'},
 {tok:'tripTime', ru:'Время в пути (ч:мм)', g:'drive', sample:'1:05', chars:D+':'},
 {tok:'range', ru:'Запас хода', g:'drive', sample:'450', chars:D+'-'},
 {tok:'u:dist', ru:'Единица расстояния (KM)', g:'drive', sample:'KM', chars:'KMI'},
 {tok:'u:distLc', ru:'Единица расстояния строчными (km)', g:'drive', sample:'km', chars:'kmi'},
 {tok:'fuelPct', ru:'Топливо, %', g:'drive', sample:'62', chars:D+'-'},
 {tok:'hvSoc', ru:'Заряд батареи гибрида, %', g:'drive', sample:'80', chars:D+'-'},
 // engine
 {tok:'rpm', ru:'Обороты', g:'engine', sample:'6800', chars:D+'-'},
 {tok:'rpm10', ru:'Обороты (4 знака)', g:'engine', sample:'6800', chars:D+'-'},
 {tok:'gear', ru:'Передача (D3, S3, M3; P R N)', g:'engine', sample:'D3', chars:D+'PRNDSM'},
 {tok:'gearnum', ru:'Номер передачи (3; P R N)', g:'engine', sample:'3', chars:D+'PRN-'},
 {tok:'stage', ru:'Селектор (P R N D S M)', g:'engine', sample:'D', chars:'PRNDSM-'},
 {tok:'gearInD', ru:'Передача в D (иначе пусто)', g:'engine', sample:'3', chars:D},
 {tok:'mode', ru:'Режим езды (COMFORT, SPORT…)', g:'engine', sample:'SPORT INDIVIDUAL', chars:'ACDEFILMNOPRSTUV '},
 {tok:'torque', ru:'Крутящий момент', g:'engine', sample:'500', chars:D+'-'},
 {tok:'u:torque', ru:'Единица момента (Nm)', g:'engine', sample:'lb-ft', chars:'Nmlbft-'},
 {tok:'torquePct', ru:'Момент, % от пика', g:'engine', sample:'100', chars:D+'-'},
 {tok:'power', ru:'Мощность', g:'engine', sample:'285', chars:D+'-'},
 {tok:'powerPct', ru:'Мощность, % от пика', g:'engine', sample:'100', chars:D+'-'},
 {tok:'boost', ru:'Наддув', g:'engine', sample:'1.10', chars:D+'.-'},
 {tok:'u:boost', ru:'Единица наддува (BAR)', g:'engine', sample:'BAR', chars:'BARPSI'},
 {tok:'u:boostLc', ru:'Единица наддува строчными (bar)', g:'engine', sample:'bar', chars:'barpsi'},
 {tok:'boostPeak', ru:'Пик наддува', g:'engine', sample:'1.40', chars:D+'.-'},
 {tok:'boostHi', ru:'Отметка шкалы наддува 1.4', g:'engine', sample:'1.4', chars:D+'.'},
 {tok:'boostMid', ru:'Отметка шкалы наддува 0.7', g:'engine', sample:'0.7', chars:D+'.'},
 {tok:'intake', ru:'Воздух на впуске', g:'engine', sample:'35', chars:D+'-'},
 {tok:'u:pressure', ru:'Единица давления (bar)', g:'engine', sample:'bar', chars:'barpsi'},
 // temps
 {tok:'oil', ru:'Масло', g:'temps', sample:'105', chars:D+'-'},
 {tok:'coolant', ru:'Охлаждающая жидкость', g:'temps', sample:'90', chars:D+'-'},
 {tok:'ambient', ru:'Снаружи, со знаком (+22)', g:'temps', sample:'+22', chars:D+'+-'},
 {tok:'ambientN', ru:'Снаружи, число', g:'temps', sample:'22', chars:D+'-'},
 {tok:'u:temp', ru:'Единица температуры (°C)', g:'temps', sample:'°C', chars:'°CF'},
 {tok:'warm', ru:'Прогрев (WARMING UP / ENGINE WARM)', g:'temps', sample:'WARMING UP', chars:'AEGIMNPRUW '},
 {tok:'coldNote', ru:'Подсказка при холодном масле', g:'temps', sample:'OIL COLD · GO EASY', chars:D+'ACDEGILMOSTY· '},
 // shift
 {tok:'shiftAt', ru:'Точка переключения, об/мин', g:'shift', sample:'6700', chars:D},
 {tok:'shiftPrompt', ru:'SHIFT в точке переключения', g:'shift', sample:'SHIFT', chars:'SHIFT'},
 {tok:'lastShift', ru:'Обороты прошлого переключения', g:'shift', sample:'6650', chars:D+'-'},
 {tok:'lastGears', ru:'Прошлое переключение (4 > 5)', g:'shift', sample:'4 > 5', chars:D+' >?'},
 {tok:'verdict', ru:'Оценка переключения (SPOT ON, EARLY…)', g:'shift', sample:'COLD REV', chars:'ACDEILMNOPRSTVY '},
 // g
 {tok:'gLat', ru:'Боковое ускорение, g', g:'g', sample:'0.42', chars:D+'.-'},
 {tok:'gLong', ru:'Продольное ускорение, g', g:'g', sample:'0.30', chars:D+'.-'},
 {tok:'gSide', ru:'Боковое со стороной (0.42 L)', g:'g', sample:'0.42 L', chars:D+'. LR-'},
 {tok:'gFwd', ru:'Продольное с направлением (0.31 BRK)', g:'g', sample:'0.31 BRK', chars:D+'. ACBRK-'},
 {tok:'gBest', ru:'Максимум g за поездку', g:'g', sample:'1.05', chars:D+'.-'},
 {tok:'gMax', ru:'Шкала G-метра', g:'g', sample:'1.2', chars:D+'.'},
 // time
 {tok:'time', ru:'Часы', g:'time', sample:'23:59', chars:D+':'},
 {tok:'ampm', ru:'AM / PM (12-часовой формат)', g:'time', sample:'PM', chars:'AMP'},
 {tok:'ampmLc', ru:'am / pm строчными', g:'time', sample:'pm', chars:'amp'},
 // media
 {tok:'mediaTitle', ru:'Название трека', g:'media', sample:'Летний вечер', free:true},
 {tok:'mediaArtist', ru:'Исполнитель', g:'media', sample:'Тестовая группа', free:true},
 {tok:'mediaElapsed', ru:'Прошло (1:23)', g:'media', sample:'1:23', chars:D+':'},
 {tok:'mediaLeft', ru:'Осталось (-2:47)', g:'media', sample:'-2:47', chars:D+':-'},
 // run
 {tok:'run', ru:'Секундомер разгона', g:'run', sample:'12.34', chars:D+'.'},
 {tok:'runBest', ru:'Лучшее время разгона', g:'run', sample:'4.56', chars:D+'.-'},
 {tok:'runState', ru:'Состояние (READY, GO, DONE)', g:'run', sample:'READY', chars:'ADEGNORY'},
 {tok:'runLabel', ru:'Подпись (0-100 KM/H)', g:'run', sample:'0-100 KM/H', chars:D+'-MPHK/ '},
 // alerts (bmw_alerts.js writes Russian)
 {tok:'alertHead', ru:'Предупреждение: заголовок', g:'alerts', sample:'ОПАСНОСТЬ СТОЛКНОВЕНИЯ', free:true},
 {tok:'alertTitle', ru:'Предупреждение: текст', g:'alerts', sample:'Машина впереди', free:true},
 {tok:'alertSub', ru:'Предупреждение: строка под ним', g:'alerts', sample:'Тормозите', free:true},
 // other
 {tok:'badge', ru:'Шильдик модели', g:'other', sample:'BMW X3 M40i', free:true},
 {tok:'holiday', ru:'Праздничная надпись темы', g:'other', sample:'MERRY CHRISTMAS', free:true},
 {tok:'greeting', ru:'Приветствие на HUD (на стоянке)', g:'other', sample:'MERRY CHRISTMAS', free:true},
];
// families: generated per corner / slot / mark
export const TYRES = [['FL','передняя левая'],['FR','передняя правая'],['RL','задняя левая'],['RR','задняя правая']];
//  {tok:'tyreP:FL', ru:'Давление шины: передняя левая', g:'tyres', sample:'2.4', chars:D+'.-'}
//  {tok:'tyreT:FL', ru:'Температура шины: передняя левая', g:'tyres', sample:'30', chars:D+'-'}
// for each slot { id } of the layout's "slots" (also report.slots):
//  {tok:'slot:'+id, ru:'Слот '+id+': значение', g:'slots', sample:'888', chars:D+'.-:°'}   // no '+': only ambient has one, and no font of the HUD does
//  {tok:'slotHead:'+id, ru:'Слот '+id+': заголовок', g:'slots', free:true}
//  {tok:'slotHeadS:'+id, ru:'Слот '+id+': короткий заголовок', g:'slots', free:true}
//  {tok:'slotHeadU:'+id, ru:'Слот '+id+': заголовок с единицей', g:'slots', free:true}
//  {tok:'slotUnit:'+id, ru:'Слот '+id+': единица', g:'slots', free:true}
//  {tok:'slotSuffix:'+id, ru:'Слот '+id+': знак после числа', g:'slots', free:true}
// scale labels (shown only in a collapsed «Для шкал» section):
//  {tok:'spd:'+i, ru:'Метка шкалы скорости №'+i, g:'scale', sample:'320', chars:D}
//  {tok:'temp:'+c, ru:'Температура '+c+' °C для шкалы', g:'scale', sample:'130', chars:D+'-'}
//  {tok:'setup:engine'|'setup:chassis'|'setup:steering'|'setup:gearbox', ru:'Настройка режима: двигатель/подвеска/руль/коробка', g:'scale', free:true}
```

**How the menu shows tokens.** The text field holds the raw `{{tok}}`. Under it a live line shows the text with each
token replaced by «[<ru>]». An unknown token is marked red («движок покажет его как есть: {{…}}»).

## 12. Scenarios (A writes the files, B shows the buttons)

The format of `bench/scenarios/<id>.json`, where `<id>` matches `/^[a-z0-9_]+$/`:

```js
{ "id": "...", "title": "<Russian button text>", "hint": "<Russian one-liner>", "order": 1, "default": false,
  "signals": { /* patch: keys from §4 except media* and cc*/wbk* (those come only from music/alert) */ },
  "drive": "comfort" | "sport" | "eco" | null,   // optional; absent = keep
  "night": true | false,                         // optional; absent = keep
  "music": true | false | { "title", "artist", "elapsed", "total", "moving" },  // optional
  "nav": "off" | "turn" | "roundabout" | "lanes" | "then" | "uturn" | "woc" | "woc_roundabout",          // optional
  "map": true | false,                           // optional
  "alert": "off" | "amber" | "red" | "both",     // optional
  "woc": { "<status field>": "<string>" | <number>, ... },  // optional (0.32): laid over the fake Maps on cluster's
                                                 // status (bench/fake-waze.js reads <dir>/extra.json); absent: none
  "cam": "<preset>" }                            // optional (0.33): a speed camera, one of bench/run-app.js CAM_PRESETS
                                                 // (a-z _, e.g. "point_a"); absent: none
```

The server reads the folder at start and on each `GET /api/scenarios`. A file that fails the schema is skipped, with a
log error. Exactly one file has `default: true`.

These are the ten files exactly (the seventh, `map_lost`, came with 0.32's «Карта»; the eighth, `cams`, came with 0.33's speed
cameras; the ninth, `gball`, with 0.34's G-ball; the tenth, `hud_route`, with 0.34's smart HUD):

```json
{"id":"pictures","title":"Как на картинках","hint":"Те же цифры, что на картинках тем: 3-я передача, 98 км/ч, 4200 об/мин","order":1,"default":true,
 "signals":{"rpm":4200,"speed":98,"gear":3,"oil":95,"coolant":90,"boost":1.1,"torque":290,"fuelL":38,"range":310,"ambient":18,"tyreP":2.4,"tyreT":30,"gLat":0.42,"gLong":-0.3,"program":""},
 "drive":"comfort","night":false,"music":{"title":"Demo Song","artist":"Artist Name","elapsed":83,"total":250,"moving":false},"nav":"off","map":false,"alert":"off"}
```
```json
{"id":"parking","title":"Стоянка","hint":"Машина стоит: P, холостой ход, мотор ещё холодный","order":2,
 "signals":{"rpm":750,"speed":0,"gear":0,"oil":60,"coolant":70,"boost":0,"torque":25,"fuelL":38,"range":310,"ambient":18,"tyreP":2.3,"tyreT":18,"gLat":0,"gLong":0,"program":""},
 "drive":"comfort","music":false,"nav":"off","map":false,"alert":"off"}
```
```json
{"id":"city","title":"Город","hint":"50 км/ч, музыка и поворот навигации через 450 м","order":3,
 "signals":{"rpm":1900,"speed":50,"gear":3,"oil":98,"coolant":90,"boost":0.2,"torque":120,"fuelL":30,"range":260,"ambient":18,"tyreP":2.4,"tyreT":28,
   "gLat":{"wave":"sine","min":-0.15,"max":0.15,"period":8000},"gLong":{"wave":"sine","min":-0.1,"max":0.1,"period":8000,"phase":0.25},"program":""},
 "drive":"comfort","music":true,"nav":"turn","alert":"off"}
```
```json
{"id":"highway_night","title":"Трасса ночью","hint":"130 км/ч после заката: ночные цвета, музыка, полосы","order":4,
 "signals":{"speed":{"wave":"sine","min":125,"max":135,"period":10000},"rpm":{"wave":"sine","min":2300,"max":2500,"period":10000},"gear":8,"oil":100,"coolant":90,"boost":0.4,"torque":180,"fuelL":45,"range":520,"ambient":12,"tyreP":2.5,"tyreT":32,
   "gLat":{"wave":"sine","min":-0.08,"max":0.08,"period":12000},"gLong":0,"program":""},
 "drive":"comfort","night":true,"music":true,"nav":"lanes","alert":"off"}
```
```json
{"id":"track","title":"Трек","hint":"Sport: обороты до отсечки, шифт-лампы, G-метр","order":5,
 "signals":{"speed":{"wave":"sine","min":110,"max":150,"period":6000},"rpm":{"wave":"saw","min":4500,"max":6900,"period":3000},"gear":{"wave":"steps","values":[3,4],"min":3,"max":4,"period":6000},
   "oil":108,"coolant":96,"boost":1.4,"torque":480,"fuelL":40,"range":300,"ambient":22,"tyreP":2.6,"tyreT":45,
   "gLat":{"wave":"sine","min":-0.8,"max":0.8,"period":6000},"gLong":{"wave":"sine","min":-0.9,"max":0.35,"period":6000,"phase":0.25},"program":"S"},
 "drive":"sport","nav":"off","alert":"off"}
```
```json
{"id":"warning","title":"Предупреждение","hint":"Жёлтое сообщение Check Control и красное «Машина впереди»","order":6,
 "signals":{"speed":60,"rpm":2000,"gear":4,"oil":98,"coolant":90,"boost":0.3,"torque":150,"gLat":0,"gLong":-0.2,"program":""},
 "alert":"both"}
```
```json
{"id":"map_lost","title":"Карта пропала","hint":"Стоянка в P, на HUD пропала карта телефона: в «Карте» кнопка «Вернуть карту на HUD»","order":7,
 "signals":{"rpm":750,"speed":0,"gear":0,"oil":90,"coolant":90,"boost":0,"torque":25,"fuelL":38,"range":310,"ambient":18,"tyreP":2.3,"tyreT":20,"gLat":0,"gLong":0,"program":""},
 "drive":"comfort","nav":"off","map":false,"alert":"off",
 "woc":{"cluster":1,"hud":1,"hud_state":"idle","hud_why":"stream_lost","hud_reason":"Stream lost: the stream arrives with nothing decoded since 00:00:00","reason":"Stream lost"}}
```
```json
{"id":"cams","title":"Камера","hint":"Камера скорости впереди: 60, едем 64 — янтарь (BENCH_FAKE_CAM point_a)","order":8,
 "signals":{"speed":64,"rpm":2100,"gear":5,"oil":96,"coolant":90,"boost":0.2,"torque":120,"gLat":0,"gLong":0,"program":""},
 "cam":"point_a"}
```
```json
{"id":"gball","title":"Шар перегрузок","hint":"SPORT: шар вместо музыки, поворот каждые 3,5 с; «Comfort» вернёт музыку","order":9,
 "signals":{"speed":{"wave":"sine","min":60,"max":90,"period":8000},"rpm":{"wave":"sine","min":3000,"max":5000,"period":8000},"gear":3,"oil":100,"coolant":92,"boost":0.8,"torque":300,"fuelL":40,"range":320,"ambient":15,"tyreP":2.5,"tyreT":35,
   "gLat":{"wave":"sine","min":-0.85,"max":0.85,"period":7000},"gLong":{"wave":"sine","min":-0.7,"max":0.4,"period":7000,"phase":0.25},"program":"S"},
 "drive":"sport","music":true,"nav":"off","map":false,"alert":"off"}
```
```json
{"id":"hud_route","title":"Без маршрута","hint":"«Карта на HUD: только с маршрутом», маршрута нет: на HUD раскладка Cat Clusters; мотор холодный — «Авто» покажет масло","order":10,
 "signals":{"rpm":800,"speed":0,"gear":0,"oil":45,"coolant":60,"boost":0,"torque":30,"fuelL":38,"range":310,"ambient":12,"tyreP":2.3,"tyreT":12,"gLat":0,"gLong":0,"program":""},
 "drive":"comfort","music":false,"nav":"off","map":false,"alert":"off",
 "woc":{"cluster":0,"hud":1,"hud_map_when":"route","hud_state":"off","hud_why":"no_route","hud_card":"no_map","hud_cam":"absent"}}
```

**What the UI says** (B).
- Toggles over the situations: «Ночь» (on/off), «Музыка» (on/off), «Навигация» (segmented: «Нет», «Поворот»,
  «Кольцо», «Полосы»), «Карта Waze» (on/off), «Предупреждение» (segmented: «Нет», «Жёлтое», «Красное», «Оба»).
- The active scenario button is highlighted. The toggles reflect `studio.toggles` and never reset the scenario.
- Hints to show:
  - for 'red': «Красное держится, пока включено; в машине BMW снимает его через 20 с»;
  - for the first minute after an app start: «Первую минуту после запуска Check Control пишет «Message 40» вместо
    названия (так и в машине)» (bmw_alerts.js:36).

## 13. The page (B)

**Layout.**
- **Header:** «Cat Clusters Studio», the build/app state, the buttons «Перезапустить» (`POST /api/restart`) and
  «Инженерный режим» (a link to `/engineer`).
- **Main column:** the cluster card on top (1920×720 scaled to width), then the HUD card. The HUD is **zoomed to the
  windshield by default**: it draws the crop `x 90, y 47, w 620, h 386` (the previews crop, previews.py:46) of the full
  800×480 composite. A switch «весь кадр» shows all of it. **(0.25.0)** The crop comes from the window:
  `x = win.x - 0.054 win.w, y = win.y - 0.19 win.h, w = 1.107 win.w, h = 1.38 win.h`, rounded and kept on the target
  (800x480: the numbers above; 480x240: 0,26 469x200); the card takes the crop's aspect. The road is drawn at W×H
  (horizon at 0.45 H, the centre line at W/2); outside the window is masked; the window is labelled «видимое окно»
  (+ « (примерно)» while estimated) and each BMW item dashed: «D/M BMW», «знак BMW», «полоса BMW», «скорость BMW»
  (800x480: «скорость BMW / полоса Sport»). The header has «HUD: G-серия 800×480 | F40 480×240» (§5.5); the HUD card
  shows «480×240 · примерно» beside its title, and gallery cards drawn fitted a «уменьшена» badge.
- **Each card's header:** the title («Приборка» / «HUD»), «Тема: <label>» (from `report.label`; «моя» if it starts with
  `my_`), the button «Изменить» (disabled while `active === 'off'`), and the drive-mode row «Comfort», «Sport», «Eco»
  (`POST /api/drive`; one state shared by both cards).
- **Under the row:** a caption from the report. With `byMode`: «Comfort → Track · Sport → Track · Eco → Track»;
  without it: «Смена по режимам выключена». When forced: «Показывается ваша тема «…» (поверх режимов)».
- **Each card:** the theme gallery (§10), the status line (`status.byTarget[target]`, small grey) and the
  «Проверка для машины» row (§9: a coloured dot and `title`; click expands `items`; clicking an item with `widget`
  flashes its frame).
- **Side column:** the six situation buttons (big, 2 per row), the toggles, «Демо-показ 60 с» (it becomes
  «Остановить показ» while `values.demo` > 0, with the seconds left) and «Шифт-лампа».

**Defaults.** Backdrop **on** and car view **on**. Layer outlines and the log are hidden (there are no toggles for them
in the studio). At night (`studio.toggles.night`), the HUD road backdrop is drawn darker.

**Copy from `bench/page.html`** into studio modules. Turn the globals `ctx/view/VW/VH` into parameters:
`drawView(ctx, target, W, H, t)`.

| page.html | what | notes |
|---|---|---|
| 8-11 | the palette CSS variables | Restyle freely. |
| 105 | `CLASS_ORDER` | |
| 120-214 | WebGL effect layers: `glCanvas`, `VS`, `compile`, `textures`/`textureOf`, `noteUniform`, `drawEffect` | Unchanged; one GL context shared by both targets. Notes go to `console.warn`. |
| 226-237 | `hoodY`, `labelBox` | Labels in Russian. |
| 239-279 | `drawCarView` (hood mask, belt light, camera notch, HUD window, BMW HUD zone) | Labels: «капот (выше линии не видно)», «лампа ремня», «камера водителя (новые машины)», «видимое окно», «скорость BMW / полоса Sport». |
| 311-317 | `drawRoad` | Plus a night variant. |
| 319-351 | `drawStockCluster`, including BMW's Check Control pop-up and the collision triangle (337-350) | |
| 364-373 | the `frame()` loop | Keep the rule at 365: redraw every frame while an effect has `time`. |
| 375-412 | **`drawView`**: the class/z sort (379-380), exclusive (381-382), opacity and scale/rotate around the pivot (383-395), cut-outs with the backdrop through them (396-402), car view (410) | Drop the outlines (403-409) and the `dbg` line (411). |
| 441-468 | the event stream reader (fetch and reader, `\n\n` framing) | Reconnect after 2 s when the stream ends. |
| 470-500 | `onMessage` for `hello`, `scene` (prune `images` on 485-486) and `px` (`/px` fetch into a per-layer canvas, `stamp` bump) | |

## 14. Constructor-lite «Изменить» (B, with A's endpoints)

**Flow.**
1. «Изменить» calls `POST /api/edit {target, from: report.active}`.
2. The editor opens over that display. The other display stays live, small, in a corner.
3. Changes go out as `POST /api/draft`.
4. «Сохранить как мою» opens a dialog with «Название» (prefilled with the title) and «Имя файла» (prefilled with the
   editing name, checked live against `/^my_[a-z0-9_]{1,40}$/`), then calls `POST /api/save`. On 409 `exists` it asks
   «Заменить?» and retries with `overwrite: true`.
5. «Готово» calls `POST /api/edit/end`, after «Выйти без сохранения?» if there are unsaved changes.
6. «Скачать JSON» downloads the current document.

The toolbar shows «Отменить» and «Вернуть», the state toggles (the same «Ночь», «Музыка», «Предупреждение» and
«Карта Waze» as §12) and the line «Перерисовано за <ms> мс» from the last `draftResult`.

**(0.25.0) At another HUD size** the document is that size's version (`"size": [480, 240]`, target px), clamped to the
target; the toolbar says «версия 480×240», the save dialog names `my_<name>@480x240.json`, and the HUD's free zones
(`HUD_FREE`) are drawn faint green, «свободно (примерно)». The font list puts the palette first («Набор для HUD 480×240»,
in its order) and marks the rest «не из набора 480×240»; a derived font says so; a new font sets `h` to its `boxH`. A
widget's font that is not in the list but is `<base>@<px>` (px 6..200) of a listed base (`label@14` in the calibration
layouts, `mid@15` in a fitted copy) is what the engine derives: the inspector makes the same entry for it (the base's
metrics times px / size, as above) and says «пересчитывается из «<base>»», never «движок не примет тему», which stays for
a name the engine has no font for.

**The document.** The editor holds the layout JSON. Frames come **from that JSON**. A frame is drawn for a widget only
if `report.shown` has its id and `report.hiddenNow` does not; hidden ones are listed as «скрыт сейчас» in the
inspector. Coordinates are target px. On the HUD they equal screen px, because `editHud` makes `_offset` and `_scale`
identity while editing, and the zoom crop is a pure view transform. All values stay integers, kept within
`0 ≤ x`, `x + w ≤ W`, `0 ≤ y`, `y + h ≤ H`, with `w, h ≥ 4`.

**Editable types and their props in v1.**

| type | move / resize / delete / duplicate | inspector props |
|---|---|---|
| `text` | yes | `text` (with the token menu), `font`, `color` (role), `align` (left / center / right) |
| `badge` | yes | `text`, `font` |
| `atext` | yes | `text`, `font`, `color`, `align` |
| `icon` | yes | `icon` (from `/api/icons`), `color` |
| `scale` | yes | `font`, `color` |
| `meter`, `arc`, `gmeter`, `lights`, `shiftbar`, `revbar`, `stripe`, `box`, `nav` | yes | position and size only |

Every other key of a widget (`toggle`, `showWhen`, `themes`, `slot`, `conn`, `own`, `class`, `z`, `fit`, `hotWhen`, …) is
kept as it is. Duplicates copy them.

**Locked widgets.** They can be selected, show a lock and a note, and have no handles, no delete and no duplicate.

| condition | note |
|---|---|
| type in `sdash mdash mview vdash mtach ribbon deco revarc` | «Это рисунок темы: он нарисован шейдером по точкам, в этой версии его не двигают» |
| type `boxes`, `tiles` | «Рамки темы нарисованы одним слоем: двигать их можно будет позже» |
| type `fill` | «Фон темы: не двигается» |
| type `grid gridlabels swatch swatchimg segbar dial` | «Служебный элемент калибровки» |
| has `stripRow` | «Нижняя строка темы над строкой BMW: не двигается, чтобы BMW не закрыла её чёрной плашкой» |
| has `hole` or `holeWhen` | «Окно карты: не двигается» |

**Selecting.** Hit-test **editable** widgets first, then locked ones. Within each group the topmost wins: class order
`alert > overlay > content > ambient`, then higher `z`, then later in the file. Esc deselects.

**Moving.**
- On pointerdown, cut a **ghost** from the widget's own layer: find the scene layer (§8 match rule), take
  `images.get(key)` and crop it with `drawImage(canvas, w.x - sheet.x, w.y - sheet.y, w.w, w.h, …)`. For an effect
  widget, call `drawEffect` on its scene layer and draw the result at the new spot. Hatch the old spot.
- On pointerup, record one undo step and send the draft.
- Arrow keys move 1 px, with Shift 10 px. Each key burst is one undo step, and the draft goes out 400 ms after the last
  key.
- Optional, not required for v1: keep drawing the ghost until a report with the draft's `seq` has arrived and every one
  of its sheets has had a `px` (3 s at most), to avoid a flash.

**Resizing.** 8 handles. Shift keeps the aspect ratio. When a text's `font` changes, set `h = font.cellHeight` (only
then).

**Text and font.**
- The font list is the target's fonts (`/api/fonts/:target`) sorted with the usable ones first. A font is usable when
  it has every literal character of the text, plus the `chars` of each non-free token.
- An unusable font shows «нет букв: Ж, М…».
- When the literal text contains Cyrillic and the font lacks it, add the note «Русские буквы есть только в шрифтах
  ru_title и ru_artist (на приборке); на HUD их нет» (the engine draws a missing letter as a space, hud_text.js:66-72).
- The width lint: `Σ adv(char) + spacing·(n-1)` over the literal text plus each token's `sample`. If that exceeds `w`:
  «Текст может не влезть: нужно ~N px, есть W» (the engine cuts what does not fit, hud_text.js:100).
- If `h < cellHeight`: «Буквы обрежутся снизу: высота H меньше высоты шрифта C».
- These lints are **yellow**. Only `draftResult.errors` are red.

**Colour.** Swatches of the roles of `THEMES[layout.theme]` when the layout has a `theme`, else of `THEMES[report.theme]`
(the HUD's classic, m or night). They come from `/api/themes`. Selecting one writes the role name. A literal
`[r,g,b,a]` already in the JSON shows as «свой цвет» and stays until a role is picked. The Russian role names:

```js
{ fg:'Основной', dim:'Приглушённый', track:'Неактивная часть', arc:'Дуга', hot:'Красный (переключение)', bg:'Фон', panel:'Панель',
  line:'Рамка', head:'Шапка', ink:'Текст на шапке', accent:'Акцент', well:'Подложка', wellLine:'Рамка подложки', faint:'Бледный',
  sblue:'Синий (шкала)', spink:'Розовый (шкала)', sred:'Красный (подпись)', redTrack:'Тёмно-красный', chrome:'Хром', grey:'Серый',
  grey2:'Тёмно-серый', warm:'Тёплый', go:'Зелёный (старт)', green:'Зелёный', ghost:'Призрачный', bar1:'Полоса 1', bar2:'Полоса 2',
  warn:'Предупреждение', gear:'Передача' }   // unknown role: show its key
```

**Delete, duplicate, undo.**
- Delete removes the widget.
- Duplicate (Cmd/Ctrl+D) copies it with id `<id>_copy`, `<id>_copy2`, …, offset by +10/+10 and clamped. Ids match
  `/^[a-z0-9_]+$/` and are unique.
- Undo and redo work on whole-document snapshots, at most 100. Cmd/Ctrl+Z undoes, Shift+Cmd/Ctrl+Z redoes. Typing in
  one field counts as one step per focus. Undo and redo send a draft too.

**Errors.** `draftResult.ok === false` shows `errors` in red under the toolbar. The bench keeps the last good render,
and the editor keeps the user's document so they can fix it or undo. `warnings` show yellow and collapsed.

## 15. Acceptance

**(A)**
1. `node bench/server.js` opens the browser at `/`, and the log shows `waze: … listening`.
2. `curl -s localhost:8078/api/state` answers while «Собирается…» is shown.
3. A POST without `content-type: application/json`, or with `Origin: http://evil.test`, is refused (415 / 403).
4. `/engineer` works as before: sliders, view, cap, settings.
5. `tools/previews.py panel 8078` still works.
6. `POST /api/scenario {"id":"highway_night"}` turns the HUD night theme on without touching the clock.
7. `POST /api/demo {"play":true}` during «Трек» starts the show on both engines.
8. Editing Track gives `my_track`. A draft moving a text returns `ok` with `ms`. Saving writes
   `bench/.data/cat_clusters/panel/layouts/my_track.json` and one history file. `apps/cat_clusters/panel/layouts/track.json`
   is unchanged.
9. run-app starts on `.cache/node8` with no syntax errors.

**(B)**
1. Within 30 s of opening `/`, both displays show live numbers with the backdrop and car view.
2. «Трасса ночью» plus «Предупреждение: Оба» takes ≤3 clicks.
3. In Track, the user moves the rev block, changes a label, sees the real render with a green «Влезает» and saves as
   `my_track`.
4. No request goes to any host other than the page's own. The page has no inline scripts.

**(0.25.0, the HUD's size)**
1. `BENCH_HUD=600x300 node bench/server.js` exits 2 with `BENCH_HUD must be 800x480 or 480x240`. The renderer's hello says
   `targets: 'hud:800x480,map:1088x480,panel:1920x720'` (or `hud:480x240,...`).
2. `POST /api/bench/hud {"size":"480x240"}` answers `{ok, size, changed: true, closed: 1}`, logs the close of the HUD's
   connection only, the engine logs `target hud is 480x240 now ...`, and every page gets `hud`; while editing it answers
   `409 editing`; a bad size `400`; a foreign Origin `403`.
3. At 480x240 every hand-made theme's check says «Влезает». Every built-in theme has a hand-made version, so only a
   `my_*` theme without a `@480x240` file is drawn fitted; its check says «Влезает · N замечаний»: `fit` plus every part
   its fit puts under or near BMW's items or outside the window that its base's hand-made `@480x240` version (the
   baseline) keeps clear (a fitted `my_redline` unchanged from Redline: about 10). `estimated` is listed as info. At
   800x480 the checks, texts and layer warnings are as before.
4. «Изменить» on Sport at 480x240 gives `my_sport` with `"size": [480, 240]`; a draft without `size` is refused with
   «Тема для HUD 800×480, а сейчас HUD 480×240»; saving writes `bench/.data/cat_clusters/hud/layouts/my_sport@480x240.json`
   and `history/hud/my_sport@480x240/<stamp>.json`; `/api/layouts` lists `my_sport` once with its `sizes`. An app restart
   during the edit draws the draft again once the engine has its 480x240 hello.
