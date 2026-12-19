# Developing

## Repo layout

```
apps/<id>/        one folder per app: app.json, main.js (entry), NOTICE, README
                  subfolders are packed into <folder>.pack by the build: cat_clusters has one per
                  target, panel/ (the cluster) and hud/ (the HUD), each with fonts, layouts, previews
shared/           the cluster-render drawing engine (cat_clusters runs two of it, one per target); an app
                  lists the files it needs in app.json "shared" and the build copies them in
kit/              cauliflowermossgrape's MGU App Kit (MIT, kit/LICENSE): runtime/ ships inside each app,
                  tools/ builds it. Changes from upstream: kit/tools/build.py copies the app.json "shared"
                  files (marked "bimmer-lab addition"); the head unit's language (upstream d54fb2c, below);
                  the page hooks hideButton('BTN_SETTINGS'), onBack, openSettings; Cyrillic in the label and
                  bold atlases (kit/tools/add_glyphs.py); the ru catalog's lines for Cat Clusters; the settings
                  store's safe writes, settings.json.bak and its restore (0.31.0, runtime/mgu.js Settings,
                  kit/tools/test_settings.js; tools/hu-stub.js's fresh start removes the .bak too)
bench/            Mac test bench (fake cluster-render + the kit's stub head unit), see bench/README.md
server/           the trip recorder's receiver for the owner's own server (Node 24 in Docker, core modules only;
                  server/README.md, server/API.md). It requires ../shared/rec_format.js, the car's segment format;
                  nothing else of it ships to the car (the Store fetches only the app and mgu-repo.json's paths)
tools/            bake_fonts.py re-bakes each target's fonts from tools/fonts-src (needs Pillow),
                  previews.py shoots the centre screen's layout pictures on the bench,
                  shader_budget.js checks every built-in layout's effect shaders,
                  hud_fit_check.js checks the HUD layouts at 800x480 and 480x240 (docs/F_SERIES_HUD.md),
                  page_check.js checks the centre-screen page in English and Russian (below),
                  alerts_check.js BMW's warnings in the cluster themes and the «Показать уведомления BMW» demo,
                  the trip recorder's checks (below), runs_check.js and sig_check.js (the run timer and the
                  signal probe, below), map_check.js («Карта» and Maps on cluster's sockets, below) and
                  es2017_check.js (every file the car runs: ES2017, Node 8)
scripts/          deploy.sh pushes layout files to the car over SSH
docs/             DEVELOPING.md (this), F_SERIES_HUD.md (the 480x240 HUD), CONTROL.md (how «Карта» talks to Maps on
                  cluster: its sockets, the exact bytes, what is never sent)
docs/images/      the screenshots and GIFs in the READMEs, taken from the bench
mgu-repo.json     tells the Store how to build the apps
```

## Build

`python3 kit/tools/build.py <id>` builds one app into `dist/`. It needs an `oap-sdk/` folder. On the car the Store makes the real one from a BMW app. On the Mac the bench writes a stub, which is gitignored and must never ship.

## Test on the Mac

```sh
node bench/server.js cat_clusters      # then open http://localhost:8078 (?view=panel, ?view=hud or ?view=both)
```

Both engines run and draw at once: the cluster on target `panel`, the HUD on target `hud`. The header's view control (or `?view=`) picks which the stage shows. The page has buttons for the drive mode (COMFORT, SPORT, SPORT+, ECO PRO), fed in as the car's FES signal. It builds the app with the kit and runs the build in the kit's stub head unit on Node 8.16.2 (the car's version), against a fake cluster-render. The page shows the cluster, the HUD or both with the app's real pixels and shaders, the center-screen status and settings, and signal sliders. Details in `bench/README.md`.

## The page (centre screen)

Cat Clusters' page is the kit's canvas screen (`kit/runtime/display.js`), drawn by `shared/page.js`: a stack of views
(main > gallery | More > sub-page > gallery | badge | «О приложении» > «Разработчик»), a list (`drawPicker`) or a question
(`drawConfirm`) over any of them. `shared/page_views.js` has More's sub-pages, `shared/page_server.js` «Сервер»,
`shared/page_about.js` «О приложении» (what runs, where the log goes, every setting as a list, the door to the
developer mode), `shared/page_dev.js` the developer mode and its view «Разработчик» (details, signals, calibration),
`shared/page_status.js` the main screen's line and its tasks (and `<data>/panel/checks.json`), `shared/pick_sheet.js`
the kit's scrolling list for long choices. Every place to press is a `cv.target` in drawing order, which is also the
controller's order; the kit calls `ctx.onBack` when the controller is pushed left with nothing there (the page closes
its top layer, or returns false on the main screen and the app closes).

**Words:** the page draws every text `literal: true` through `shared/page_text.js` `L('English key', ...args)`: the key
as it is in English, the `RU` value when `i18n.getLanguage()` is `ru` (the kit's `t()` would turn the theme "Redline"
into a Russian word). New text: add the key to `RU` in the same commit; `node tools/page_check.js` fails on a key `RU`
lacks, on any character the atlas of its font lacks, on Latin words outside the names in a Russian page, on Cyrillic in
an English one, on text under 20 px (18 on the developer details), on anything cut to fit, on more than 30 places or
one under 56 px (chips and Back 52), and on a view whose first place is not Back. Settings' labels and choices (BMW's
list, the kit's All settings) go through the kit's catalog: `kit/runtime/locales/ru.tsv`, then
`python3 kit/tools/sync_locales.py ru` writes ru.json.

**Language:** the Store builds the English package (`args ["{id}"]`), which carries the catalogs of
`kit/localization/hmi-locales/` (ru: `RUSSISCH` -> `ru`, `ru_RU` HMI bundles) and follows the head unit's display
language (`kit/runtime/hmi-language.js`, SOME/IP `HMIContext`; the log says `HMI display language RUSSISCH -> ru`);
the setting `uiLanguage` (As in iDrive / Русский / English) fixes one over it. A language change redraws the page
(`ctx.onLayout`). The build checks that every catalog character is in the packaged atlases, and not as an empty box
(`check_catalog_glyphs`). The Store downloads only the app's folder, `mgu-repo.json`'s `apps.build.shared` and the
script, so `kit/localization` is in that list; an English build without `kit/localization/hmi-locales` stops (the Store
then builds again from the whole repository) rather than make a package that stays English. A new folder the build
reads goes in that list too; `node kit/tools/test_hmi_language.js --build` builds in a copy holding only those paths.

**Letters:** the kit's `label` and `bold` atlases (`kit/runtime/fonts/`) have Cyrillic and the page's other characters
(« » № − ›; the arrows ← ↑ → ↓ in them are empty boxes from the original bake: don't use them, draw shapes). After
adding text with a new character to `shared/page_text.js` or the catalog, run

```sh
DYLD_FALLBACK_LIBRARY_PATH=/opt/homebrew/lib uv run --no-project --with pillow python kit/tools/add_glyphs.py
python3 kit/tools/add_glyphs.py --check        # what is missing, exit 1 if anything
```

It draws only the missing glyphs from `tools/fonts-src/UbuntuSans[wdth,wght].ttf` (Ubuntu Font Licence 1.0) at the
atlases' own axes and packs them under each size; the existing glyphs stay byte for byte (it needs Pillow with raqm:
`brew install fribidi`).

**Checks and the emulator:**

```sh
node tools/page_check.js                       # every view, en and ru, 800x480 and 480x240 HUD, both drawing paths
node tools/page_check.js --png /tmp/page       # and a picture of each
node tools/alerts_check.js                     # BMW's warnings: the real path, the demo, the block in every cluster theme
node kit/tools/test_hmi_language.js --build   # built as the Store builds it (only mgu-repo.json's paths), then checked
node kit/tools/test_kit_hooks.js
EMU_HMI_LANGUAGE=RUSSISCH HUD_CLUSTER_SOCKET=<a fake cluster-render socket> node kit/tools/emu.js cat_clusters
```

`page_check.js` runs the real page and engines (not started) against a cluster-render stand-in and virtual clocks and
writes nothing in the repo. Its worlds park the car in P (`lever` in `makeWorld`) and connect the connections a layout
asks for as a started engine would. A new cluster layout needs BMW's alert block (the `alert_*` widgets: two `box`
layers with `showWhen` `alertRed` / `alertAmber`, three texts with `{{alertHead}}`, `{{alertTitle}}`, `{{alertSub}}`,
`"ellipsis": true` on the title and the line under it); `alerts_check.js` section 9 checks it in every built-in theme,
with the map down and up: fonts and heights, inside its box, clear of the speed, the gear and the rev scales, the
DEMO tag clear, 8 layers a connection. In the emulator (http://localhost:8077: the mouse is touch, `[` `]` turn, Enter presses,
the arrows push) the stub head unit answers `HMIContext` with `EMU_HMI_LANGUAGE`; the engines need a cluster-render
at `HUD_CLUSTER_SOCKET` (the bench's, or a stand-in), else the main screen's line and «О приложении» say Cluster
renderer is not found. Note that `emu.js` and the bench both build into `dist/`: don't run them on the same checkout
at once.

## The trip recorder («Самописец», 0.29.0)

On the car: `shared/recorder.js` (TripRecorder: trips, segments, the view; made in `apps/cat_clusters/main.js` in the
engines' pass, on the same SignalHub), `shared/rec_signals.js` (the SOME/IP fields and their decoders; the engine
unit's values come through `hud.js` `recHooks`), `shared/rec_format.js` (the segment format, shared with the
receiver), `shared/rec_store.js` (`data/rec` on the flash), `shared/rec_upload.js` + `shared/rec_roots.js` (HTTPS to
the owner's server), `shared/page_recorder.js` (the page) and `kit/runtime/speller.js` (the iDrive keyboard). It is
off by default (the setting `recOn`); off, it runs no timer and watches nothing new. The car runs Node 8.16.2:
ES2017 syntax and Node 8's library only, and every callback guarded (an uncaught exception wipes the app's data on
the car, a second one uninstalls it).

```sh
node tools/rec_check.js          # format, decoders, holds, trips and segments, the store, hooks, the view, privacy
node tools/upload_check.js       # the uploader against a local HTTPS receiver (test CA made with openssl at run time)
node tools/receiver_check.js     # the receiver (Node 20+), a 3-hour trip under a memory bound, docker compose config
node tools/rec_e2e_check.js      # a 3-minute drive from the car's signals to the receiver's CSV and GPX, and the page
node tools/es2017_check.js       # every file the car runs: compiles, ES2017 syntax only, no call newer than Node 8
```

The car-side checks (rec_check, upload_check, rec_e2e_check, test_pki; since 0.31.0 also runs_check, sig_check and
kit/tools/test_settings) are themselves ES2017 and Node 8, meant to run under `node:8.16.2` too: without openssl
there, make the certificates elsewhere with `node tools/lib/test_pki.js --out DIR` and set `TEST_PKI_DIR=DIR`;
rec_e2e_check then runs the receiver in a child process of `RECV_NODE` (a Node 20+ binary). The receiver itself is
`node server/receiver.js` with the settings of `server/.env.example`; `server/.env` and `server/data/` are gitignored.

## «Карта»: Maps on cluster's map (0.32.0)

Maps on cluster (waze-on-cluster) is GPL and an app of its own: nothing of `idrive-apps/apps/robertn_waze_cluster` or
`idrive-apps/native/waze-on-cluster` (code, comments, texts, translations, README) comes into this repo. Only the
facts of its protocol do, in our own words: [CONTROL.md](CONTROL.md) is the protocol as we use it (the paths and
their owners, every line we send, byte for byte, what we never send, the pair rule, the one owner of `ctl.sock`,
`carplay-restart`, the `hud_extras.json` schema planned for 0.33). A change Maps on cluster itself needs is made in
its fork.

- `shared/woc_ctl.js` (WocCtl): the sockets (`ctl.sock` only while the view «Карта» is on top and the screen is seen;
  `patch.sock` while «Карта» or «Карта › Ещё» is; a peek from the main screen at most once in 5 min), the activation
  marker with the boot id, the rules for each button (`can(kind)`: the contract's table, plain functions map_check
  calls too), the car's speed for «parked» (Vehicle2 through the hub, every second while a view is seen) and the
  exact bytes. Made once in `apps/cat_clusters/main.js` after the engines (a module that fails to load leaves
  `woc` null; the card then says it has no link), handed to the page as `opts.woc`, closed at the exit.
- `shared/page_map.js`: the main screen's card and the views `map` and `mapMore`; `shared/page.js` loads it with care
  (the 0.31 «Карта в теме» row stays when it does not load) and tells it the screen is seen (`ctx.ui.onVisible`) and
  that a view is shown again (the `resume` hook). The words are in `shared/page_text.js` (`hudWhy`, `restartCode`,
  `mapWhy`, `mirrorWhy`).
- `shared/waze.js` stays the one reader of `status.json`; its `_mapOf` keeps the map's own fields for both. The render
  writes that file only when its line changes, so a steady line counts while the file is there (the render's runtime
  folder goes with its service) and only a `showing` line goes stale after 10 s; while `ctl.sock` is ours, its last
  line is the render's status (woc_ctl.js `W()`).

```sh
node tools/map_check.js                      # sockets, timers, bytes, the rules state by state, the restart's steps
MAPS_APP_DIR=<idrive-apps>/apps/robertn_waze_cluster node tools/map_check.js   # plus the licence step (no shared phrase, RU or EN)
node bench/fake-waze.js <dir> --patch --state patched   # a stand-in render and patchd for the bench (bench/README.md)
```

## The run timer and the signal probe (0.31.0)

Both are made once for the process in `apps/cat_clusters/main.js` `startEngines`, in the engines' synchronous pass, so
their fields join the one subscription per interface (`shared/signal_hub.js`); a module that fails to load or start is
left out and never stops the engines.

- `shared/runs.js` (Runs): 0-100 and 80-120 on the car's own speed samples, stamped by `process.hrtime` as they
  arrive. The rules it shares with the receiver are `shared/rec_format.js` `RUN` (frozen); the car's own constants are
  at its top. Both engines get it as `ctx.runs` (the Drag theme's tokens, `{{runCard}}`, the warnings box's own note
  through `bmw_alerts.js` `own`, the HUD's `"showWhen": "runCard"` / `"!runCard"` and `"runTone"`); main.js gives it
  `conditions` (the cluster engine's drive mode, program, gear, outside and oil temperature) and hands every finished
  run to the trip recorder (`recorder.addRun` -> the segment's `meta.runs`). Its bests are `data/runs.json`. The
  receiver runs the same file (`server/lib/report_calc.js`: the trip report times older apps' rows with it, the image
  copies it): keep its requires to Node's core modules and `./rec_format.js` (`receiver_check` §15 loads the image's
  files alone).
- `shared/sig_probe.js` (SigProbe) with `shared/lazy_watch.js` (LazyWatch): a field is watched only when
  `hub.loadConfig(iface)` has it. The new `_optional` interfaces (Light, VehicleStabilizationManagement) are watched
  15 s after `start()` and after every watch the hub began has settled, with the breaker `data/.sig-newwatch` (the app
  version) written before they are queued and removed once they settle: an init that never ends is left out on the
  next starts until the page's «Проверить снова» or another version; a breaker that cannot be written keeps them out
  of that start too. The engines hand it their drives (`hud.js`
  `_trip` -> `onDrive`); the page's developer details show `rows()` in the «Сигналы» tab. Its log lines start with
  `sig ` (the list and the limits in its header: a few lines per field, 64 KB of event lines a process, 800 bytes a
  minute).

```sh
node tools/runs_check.js         # the timer on synthetic drives (rates, bursts, silences, the dead zone, lost first
                                 # samples, sleeps, the wall clock moved)
node tools/sig_check.js          # every sig line and limit, the lazy group and its breaker; I3 / I6: main.js itself
                                 # with both engines, the timer and the probe on a 23-minute test drive
node kit/tools/test_settings.js  # the kit's settings store: torn, empty and missing files, a full disk, the write order
```

## Layouts

The layouts are `apps/cat_clusters/<target>/layouts/<name>.json` (`schemaVersion: 2`): `panel/` for the cluster, `hud/` for the HUD. The two folders may hold layouts of the same name (track, sport, ...); each engine reads only its own. Widget types, tokens and options are documented in the header of `shared/hud.js`. `shared/layouts.js` checks every layout and refuses a bad one with the reason, which also shows on the app's status row.

- **HUD (800x480):** `text`, `scale`, `stripe`, `shiftbar`, `arc`, `revbar`, `lights`, `badge`. Colours are theme roles (`fg`, `dim`, `arc`), so a layout works in every theme.
- **HUD sizes (0.25.0, `docs/F_SERIES_HUD.md`):** the HUD layouts are drawn for 800x480 (G-series cars); cluster-render's hello says the HUD's real size, and an F-series car with the HUD Mid 1.5 (the F40) has 480x240. For that size each layout has a hand-made `hud/layouts/<name>@480x240.json` in its own pixels, with `"size": [480, 240]` and `"k"` (the shaders' own px lengths times k, 0.6) and fonts from the 480x240 set (`hud_fit.js` `PALETTE['480x240']`: `label@15`, `mid@20`, `mid@24`, `big@26`, `big@30`, `hero@44`, `hero@56`, `d7_mid@20`, `d7_hero@48`, `np_title@18`, `np_small@16`; a font name `<base>@<px>` is that font at px, baked or derived by `hud_text.js`). A layout without one is fitted from 800x480 by `shared/hud_fit.js` (one scale, fonts never under 11 px digits) and logged as "not adapted". The rules a 480x240 layout keeps (inside the estimated window less 6 px, 6 px from BMW's gear letter, sign, bar and speed, no image widgets over each other, palette fonts, 8 layers a connection) are checked by `node tools/hud_fit_check.js`; the geometry is `shared/visible.js` `hudGeometry`. `"navHide": true` empties a text under the nav while it shows a turn, and hides an effect layer (a gauge) there; a nav with `"nearOnly": true` (the 480x240 layouts where it lies over other parts) shows a turn only near one (under 1 km, or lanes), so that is the only time they hide.
- **`atext` (both):** text drawn by the GPU: an effect layer that reads a glyph atlas of the font, uploaded once per connection as an R8 asset (one byte a pixel, not a layer, shared by every `atext` on that font). A value change is one uniform message of glyph codes, no pixels. Equal cells across the widget (`cells`, up to 32; the glyphs keep their shape at `w` = cells x the font's widest advance + 2 and `h` = its cell height, which the log states), `align` left, right or center, only the characters the font has. The calibration grids carry one as a probe (0.7.3 / 0.5.3), and the car drew it on both the cluster and the HUD (Nov 6 2026), so the plan is to move every readout onto this path (see `research/findings.md`, "Cost levers").
- **Cluster (1920x720):** the same types, plus `fill` (a solid colour with a see-through `hole` cut while a setting is on) and `box` (a framed readout with a header strip). A cluster layout names its own `"theme"`.
- **Sport theme:** `sdash` draws the whole theme (brackets, fills, the map cut-out or a black middle, fuel and oil bars, bottom strip) in one shader. Text `near: ["speed" | "rpm", i]` lights up the scale label nearest the value.
- **GT3 theme:** `boxes` draws the background, the map cut-out and every framed box in one shader (array uniforms, up to 12 boxes); the labels are text widgets on top.
- **M theme pieces:** `mdash` (the whole backdrop: cards, the tyre block's car glyph, side gauges and the four setup bars in one shader, nothing uploaded), `mtach` (the bowed glass rev blade with its red marker), `icon` (line icons drawn in `shared/icons.js`), and text `color2` (a chrome fade).
- **Layout generators:** the GT3, Sport and M layouts are edited as JSON (the scripts they were first drawn with are not in the repository). Track is written by `design/make_track.py`, in this repository (`python3 design/make_track.py` writes `apps/cat_clusters/panel/layouts/track.json`, `--check` says whether the file is what it makes; `--stock --out F` the version for bimmer-lab's engine, without this repo's tokens; it reads upstream's Track with `git show upstream/main:...`); edit the script, not the JSON. `tools/gball_check.js` B9/B9b and `tools/nav_check.js` check that the script says what track.json does.
- **Calibration:** `grid` (lines every `step` px, brighter every `major` steps) and `gridlabels` (x/y labels every `step` px). Each app ships a `grid.json` layout.
- **Off:** the layout name `off` draws nothing and releases the screen. With `byMode` on, the `inComfort` / `inSport` / `inEco` settings pick the layout from the car's drive mode (FES `statusFESVehicleDynamicSwitchHMI`). Each engine has its own set, stored with a prefix in the app's one settings file: `c_byMode`, `c_inSport`, ... for the cluster, `h_byMode`, `h_inSport`, ... for the HUD (`shared/settings_view.js`).
- **Effect shaders:** cluster-render's `v_uv` has (0,0) at the top-left. The bench draws the same way.
- **Layer packing:** cluster-render before 0.4.2 allowed 8 layers per client connection (32 across all clients, `CompositorLimits` in its source; confirmed on the car: Nov 5 2026 one connection drew 8, Nov 6 2026 the grid's L1..L16 probe drew all sixteen over three connections on both the cluster and the HUD). Since 0.4.2 it allows 64 per connection and 96 across all clients, shared by both engines and every other app; the engine still keeps to the old budget, so it packs every image widget (text, scale, icon, ...) into a few image "sheets" (one layer each, grouped by class and z, split where widgets overlap or a sheet would grow past a quarter of the target) and keeps effects one layer each; it aims for 8 layers per layout and warns in the log when a layout needs more. Put effect widgets first in a layout's file order and text after, so the text lands in as few sheets as possible. `"own": true` keeps an image widget on its own layer (the calibration probes). The limit is per connection, so `"conn": 1..3` on a widget puts its layer (or its sheet) on a second, third or fourth connection to cluster-render, each with its own 8 layers in the engine's budget; DukeAPenguin's idrive7-EVAHUD saw 28 layers shown over four sockets on his car, and the calibration grids probe it here. The service also has 16 MiB of pixel memory for every app's images together and counts each image twice, so an image layer costs w*h*8 bytes and the layout is refused past that ("the service's pixel memory is full"). The status row shows the layer count, the connections and the pixel memory; the rebuild log line says how many sheets, how many bytes the whole-sheet writes cost and the pixel memory. Text and badge widgets send only the rectangle around the pixels that changed since their last paint.
- **Any widget:** `toggle: "setting"` shows it only while that setting is on, and `"!setting"` only while it's off. `"setting=value"` shows it only while a choice setting has that value. `themes: [...]` limits it to certain themes.

**Visibility check.** Not every pixel of a target reaches the driver's eye: on the cluster the hood hides the top corners (down to y 273 at the left edge and y 240 at the right, nothing at the center), BMW paints a solid black gear box over us at x 1406-1597 y 342-419 and its seat-belt light at x 587-626 y 663-700; on the HUD only x 120, y 100, 485x278 of the 800x480 target shows through the windshield (it moves with eye position; on the F40's 480x240 HUD an estimated x 22, y 54, 424x145 with BMW's gear letter, speed-limit sign, bar and speed drawn over it, `hudGeometry`, until a calibration photo). These numbers were measured from car photos on Nov 5 2026 (`design/photos/calibration-2026-11-05.json`, pictures next to it) and live in `shared/visible.js`. `layouts.js` runs its `check()` after validating a layout and logs one warning per widget that is under the hood, under the box or light, or outside the HUD window; it never refuses a layout for this. The bench draws the same geometry as its "car view" and flags the layers (see `bench/README.md`).

To try an edited layout on the car without reinstalling:

```sh
./scripts/deploy.sh root@<car-ip-or-hostname> gt3.json                    # the cluster (TARGET=panel, the default)
TARGET=hud ./scripts/deploy.sh root@<car-ip-or-hostname> my-layout.json   # the HUD
```

The file lands in the engine's `data/<target>/layouts/` on the car, overrides that engine's built-in layout of the same name, and the running engine reloads it by itself.

## Fonts

Barlow and the other faces in `tools/fonts-src/`, pre-baked into alpha atlases by `tools/bake_fonts.py` (the car never rasterizes fonts). Each target has its own set, written to `apps/cat_clusters/<target>/fonts/`. Re-bake after changing sizes or characters:

```sh
uv run --no-project --with pillow python tools/bake_fonts.py [panel] [hud] [hud@480x240]    # no argument: all three
```

`--only ru_title,np_title@18` re-bakes only the fonts named (of the targets given, else of all): another Pillow build can move a pixel of the rest, so re-bake only what changed. The song fonts (0.30.0) carry the region's letters: Serbian Latin in every one, Serbian Cyrillic in the Roboto ones, and the rest of Latin-1, Latin Extended-A and Ș ș Ț ț only where the face really has the glyph and its ink fits the cell; `shared/hud_text.js` folds a letter a font lacks to one it has (`fold()`: Ł to L, Đ to D, Љ to Lj, then the other case, then `?`), never to nothing or a space.

`hud@480x240` bakes the F-series HUD's font set (`shared/hud_fit.js` `PALETTE['480x240']`, read with node) from the HUD fonts' specs into `hud/fonts/<base>@<px>.json`; a name whose px is its base's own size is the base itself. Its pictures: `tools/previews.py hud@480x240 <bench port>` (the bench's HUD at 480x240) writes `hud/previews/<name>@480x240.json`, which the page shows on a 480x240 HUD.

## Adding an app

1. Make `apps/<id>/` with an `app.json` (id, title, version, signals, screens, settings) and a `main.js` that calls `mgu.run`. An app that draws through cluster-render lists the engine files in `"shared"` and sets `config.target` (`hud` or `panel`).
2. Build it once by hand to check it.
3. The Store picks it up from `apps/*` on its next refresh.

## Crash safety

The kit turns an uncaught exception into an app exit, and on the car a second unexpected exit uninstalls the app. Both engines run in one process, so such an exit takes the cluster and the HUD down together. Every timer, event and widget in the engine runs inside a guard that logs the error and carries on.
