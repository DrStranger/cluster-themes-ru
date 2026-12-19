# Changes

Newest first. Dates are when the build was pushed.

## Dec 19 2026

- **Cat Clusters 0.36.0: no G-ball in SPORT INDIVIDUAL, speed cameras only after pairing and along the route,
  «Карта» as the one place for the map, «О приложении» in place of «Проверки», a matte page.** «Что нового» 0.36 says
  it in five lines for the driver. To do once: parked, update Maps on cluster (in the Store, or from «Карта › Ещё» once
  this version runs), then update Cat Clusters and restart iDrive; «Ещё» › «Сервер» should say «привязан».
  - **Drive modes** (`shared/hud.js`, `apps/cat_clusters/app.json`). Track's G-ball (`c_gBall`) has a new choice and
    default, «SPORT и SPORT+» (`sportplus`: the car in SPORT and not in its INDIVIDUAL variant); «любой SPORT» keeps
    0.34's rule, «всегда» and «никогда» stay. The setting has `"reset": 1`, so a saved «всегда» or «никогда» becomes
    «SPORT и SPORT+» once with this update (the notes say so; picked again, it stays). The rule leans on the variant
    alone: the owner's car has sent COMFORT, ECO PRO and SPORT INDIVIDUAL, never a plain SPORT or SPORT+, so whether
    SPORT+ comes as its own value on the F40 is still open; either way it shows the ball. SPORT INDIVIDUAL can have a
    cluster theme of its own (`c_inSportInd`, hidden, «Как в SPORT»): its cell in «Темы по режимам» comes after SPORT
    once the car has said the mode or once it has a theme; SPORT and SPORT+ keep SPORT's, the HUD has no such cell.
    «G-метр» › «Шар перегрузок» says for the car's mode now whether the ball shows, and names the theme when it is not
    Track. A short mode name, `{{modeS}}` (SPORT+, SPORT IND, COMFORT IND, ECO PRO IND...), for narrow boxes. The log:
    `sig modes seen …` when a mode is new, and the G-ball's line names the variant. «Сигналы» shows the drive mode's
    raw value with its name. A calibration picture still on a display goes at 5 km/h until it is picked again parked.
    Track's generator is in the repo now (`design/make_track.py`, `--check`).
  - **Speed cameras only after pairing** (`shared/cams.js`, `shared/page_cams.js`), the owner's rule, for every user:
    without your own server there are no cameras. No server or no key: no base read, the position not asked for,
    nothing shown, no warnings, no fault card (`data.src` 'nokey'). Paired: the set on the flash, else the built-in base
    until the server's first set. A server set that has not accepted the car yet: the built-in base leaves memory, the
    flash copy stays. The server refusing the key (401 or 403 with its own code: refused, wrong car, revoked; not
    'pending'): the base leaves memory, `data/cams/pack.json.gz` and `pack.json` are deleted, and `data/cams/refused`
    keeps the cameras off over restarts until a new pairing or the server's 200. Network errors, 5xx, 429 and a 401/403
    without the server's code drop nothing. The card and «Камеры» say each state («включатся после привязки к серверу»,
    «ждут подтверждения на сервере», «сервер не принял машину», «вкл. · встроенная база: Сербия и соседи») and point to
    «Ещё» › «Сервер»; the position's rate shows only in the developer mode; the five-step show moved to «Демо»
    («КАМЕРЫ»); rows 64 px.
  - **The route gate** (`shared/cams_match.js` `setRoute`, `shared/cams.js` `route`, `shared/nav.js` `routeOf`): while
    Google or Apple Maps over CarPlay, or BMW's navigation, guides and Maps on cluster passes its next turn on, a camera
    on the road the car is about to leave is no longer shown. For a left, right or sharp turn, and a roundabout whose
    exit is more than 30 deg off straight on (traffic keeping right), a camera more than 60 m (or the turn's tolerance:
    15 m, one display step and 1.5 s of driving) past the turn on the road straight on is not taken; one already shown
    there goes after 2 fixes (`route-drop`: no mute, not counted lost) and is not taken again while that turn is ahead.
    The corner and the new road once the car has turned stay open. The turn point is an odometer anchor from the shown
    distance and its age (3 s at most), frozen near the turn; done or missed by the heading, a missed turn ungates for
    45 s. Slight turns, U-turns, exits, forks, arrivals, `other`, left-hand-traffic roundabouts and a route being
    recomputed change nothing; without a route, or with `none`, every camera is as in 0.35, event for event (8 000
    synthetic drives, 52 of 52 rows on real streets). Measured on real city streets: false warnings with a direction
    1505 -> 1387, without one 1391 -> 1303 of the harness's runs, the camera past a turn 120 -> 80, a town grid
    106 -> 28; late, dropped and missed real cameras as before. In the route sim: a city turn 291 -> 73 of 493, a grid
    193 -> 18, a roundabout 407 -> 31; a driver who ignores the route gets 16 of 500 warnings late (under 5 s), none
    missed. CPU +6 % per drive (1.06 x) with 3 000 cameras around. The drive's log line (`cams trip`) gets
    `, N route-drop` after `N parallel` (before a ticket or fault) when there were any.
  - **Maps on cluster 0.20's turn format 2** (`turn_v`, `turn_kind`, `turn_m`, `turn_m_exact`, `turn_m_age_ms`,
    `turn_angle`, `turn_side`, `route_state`, `turn2`, `turn2_gap_m`) is read when there (waze.js keeps it, nav.js
    `routeOf`); its kind, exit angle, side and state count. Its own metres are not taken yet (`WOC_OWN_M` off: in the
    route sim the city turn gave 75 false of 493 with them, over the gate's 73), but the recorder keeps them as sent for
    the server's replay to measure on real drives; docs/CONTROL.md §6a.
  - **The recorder** (`shared/rec_format.js`, format 1 grows by 18 columns to 80; `shared/rec_signals.js`,
    `shared/recorder.js` `setTurnSource`): the turn as the gate took it, `turn`, `turn_dist` (the shown text as a cell:
    `1.5km`, `0.5mi`), `turn_m`, `turn_m_exact`, `turn_step_m` (these two with 4 decimals, so 0.3 mi comes back as the
    gate's 482.8032 m), `turn_age_ms`, `turn_exit_deg`, `turn_angle`, `turn_side`, `route_state`, `turn_src`, `turn2`,
    `turn2_gap_m`, and Maps on cluster 0.20's own metres as sent, `turn_m_sent`, `turn_m_sent_exact`,
    `turn_m_sent_age_ms` (empty with 0.19), once a second while Maps on cluster writes (group gps: never in a RaceBox
    file); from CDS2 `yaw_dps` and `indicator` (raw, decoded after a probe drive). Recorded only, nothing reads them
    yet. Receiver 0.32.0 takes the new columns as columns added later; 0.33.3's replay reads the turn columns by name.
  - **«Сервер»**, a tile of its own (`shared/page_server.js`; in More where «Проверки» was): the address (typed
    once, shown only when parked), the state («не задан», «ждёт подтверждения · код …», «привязан», «не принял машину»,
    also when the cameras' refusal was kept on the flash over a restart), what the server gives, «Подключить заново»
    (asks first; the primary button after a refusal) and «Отключить» (red outline, asks first); More's tile says the
    same state, amber when the server did not accept the car. The server's rows left «Самописец»
    (`shared/page_recorder.js`): its tile says the recording's state only, «ОТПРАВКА» has «Сервер ›».
  - **«О приложении» and a hidden developer mode** (`shared/page_about.js`, `shared/page_dev.js`; in More where
    «Все настройки списком» was, now a row inside). «О приложении»: the version, the cluster, the HUD and
    Cluster renderer in plain words, a fault in amber with its reason in a few words (mapped on the page, never the raw
    message), where the app's log goes, «Все настройки списком», the licences; the main screen's faults, «Камеры»
    that did not start and «Демо» without the cluster point here.
    The developer mode: five presses of the version row within 4 s ask; `checks.json` "dev" of this version, so each
    update starts with it off. Its view «Разработчик»: «Общее», «Сигналы», «Калибровка» (only parked, looked at again
    at the press) and «Записать в журнал» (every line once as `dev dump: …`, never the key, the server or a position).
    The «подогнано» tag, the cameras' position rate and the map's frames, Wi-Fi and «Обновить состояние» show only in
    it. Gone: «Проверки» with the CarPlay mirror test, the HUD slot experiment and the Bluetooth tab, the main screen's
    tasks T1-T3 and «Ещё»'s amber dot (deleted: `shared/page_checks.js`, `shared/hud_probe.js`,
    `shared/mirror_probe.js`, `tools/bt_probe_check.js`, the bench's `BENCH_HUD_PROBE`). New on the main screen, in
    amber after the faults: «Часть данных машины зависла — вернётся после перезапуска iDrive» (the car's lights or
    vehicle state hung at the start; skipped is not hung).
  - **«Карта» as the one place for the map** (A+: our side of the protocol only; `shared/page_map.js`,
    `shared/woc_ctl.js`, new `shared/store_link.js`). «Карта в теме» and «Карта ночью» moved in from «Вид приборов»
    (the main screen's fallback card has no switch). «Карточка поворота»: Maps on cluster's turn card on BMW's own
    cluster view (`{"cmd":"turn_card","mode"}`: off, bottom, top). «Карта › Ещё»: the version line, **«Обновить «Карты
    на приборах» до …»** (the Store's updater socket, `{"op":"install","id":"waze-on-cluster","rid":n}`, only for an
    installed Maps on cluster: parked, after a question, one press one request, never by itself; progress, done,
    «Вернуть карту на HUD» when the map went; the Store's refusals in our words) and **«Сохранить журналы карты»**
    (`{"cmd":"save"}` to its logs service, parked, 10 s apart, the address on the screen only); «Карта › Подробнее»
    lists the reasons as they came. No `requires` on Maps on cluster. docs/CONTROL.md §1, §2, §4, new §6b (logs) and
    §6c (the update), §7; NOTICE item 2 and `shared/cluster_render_client.js`: modified; bench/server.js has stand-ins
    for updater.sock and logs.sock. Rows 64 px; the values in one colour.
  - **Themes and the HUD.** GT3 and Sport open and close the map window without a rebuild (`mapLive`, as Track, M view
    and Vector do): GT3 8 + 7 + 6 layers, 9.8 MiB; Sport 7 + 7 + 5, 7.3 MiB; M stays built again (both its versions
    would need 16.7 MiB). The drive mode fits every box: `{{modeS}}` where the full name did not fit (Ribbon, Minimal,
    Cruise, GT3 and Sport with the map, the HUD's M view at both sizes); the fonts that draw it got "+" (and Ribbon's
    value font a "/", so metric reads «km/h»), nothing else in their atlases moved. The gallery pictures shot again in
    km/h, °C and bar (12 of 13 cluster ones were in mph and °F; `tools/previews.py` pins the units). The layouts'
    notes no longer name generator scripts that are not in the repo; the unused fonts m_val and m_unit are gone.
  - **The look** (`shared/page_style.js`, new: one palette, the text sizes, the body column, rows of 64 and the pieces
    card, row, chip, seg, danger, panel, icon, in place of seven copies): the website's matte colours, flat cards with
    a hairline, a chosen card with a 12 % blue fill and a 2 px blue border, a flat page and a flat blue «Ещё», values
    in white in every row, lists and questions as flat panels, a segmented control (the cluster / HUD switch of
    «Темы по режимам» and «Датчики в темах»), a destructive style (red outline), icons for «Сервер» and «О
    приложении». `kit/runtime/display.js` (a Cat Clusters
    change in the kit) rings the controller's place in the theme's focus colour when it has one: white, 3 px, on the
    page; the kit's other apps draw as before.
  - **The helper Cat Clusters CarPlay mirror 0.4.0** (`tools/carplay-mirror`) is dormant: no grabber, SOME/IP child,
    Bluetooth probe or socket; it removes what 0.3.0 left and waits (probe.js and LICENSE only). Cat Clusters 0.36
    requires 0.4.0, so the Store replaces 0.3.0, which probed at every start; 0.37 drops it.
  - **«Что нового»** keeps three versions (0.36, 0.35, 0.34); no note asks for a photo of a developer's view any more
    (0.35 and 0.34 have nothing to do; 0.35's check is answered: BMW's own Bluetooth stack, no live RaceBox).
  - **The last look before the push** (the owner's view, the car's runtime, the package). SPORT INDIVIDUAL's cell stays
    once the car has said the mode (`data/panel/modes_seen.json`, the cluster's engine only); until then «Темы по
    режимам» says «Ячейка SPORT INDIVIDUAL появится, когда машина сообщит этот режим», and «Что нового» says so too. In
    SPORT INDIVIDUAL «сейчас» is on its own cell and the main screen's arrows give it a theme of its own, «· для режима
    SPORT INDIVIDUAL» on the card (they changed SPORT's before, and so SPORT+'s Track and its ball). «Сервер» says
    «Привязан» also without internet, what sending waits for under it. «Карта › Ещё» offers no «Сохранить журналы
    карты» (nor the note on Android Auto) while Maps on cluster is not installed; a logs service that closes its socket
    mid-save ends «saving» («нет ответа от «Карт на приборах»») instead of holding the button off until the app
    restarts. «Карточка поворота» with a Maps on cluster before 0.20: a dim row «после обновления». «Камеры» with no
    server: «Сервер не задан», the right column «Почему камер нет» (the hint was there twice). A first ask for the
    car's position later than a minute after the start (a pairing accepted mid-drive, the cameras turned on) waits for
    the car parked, as «Проверить снова» (`shared/position.js`). The calibration pictures are no option of
    `c_hudLayout` / `h_hudLayout` any more, so no list offers them without the developer mode (the engine still takes
    each display's two); a `"hidden"` setting gets no drop-down in BMW's list (`kit/tools/build.py`, `kit/runtime/mgu.js`
    binds none); the Store shows a Russian title and description on a Russian iDrive (app.json `texts.ru`, 959 of
    1000 characters); the signal probe's notes in the package name «About > Developer > Signals».
  - Checks, twice on the Mac and on Node 8.16.2 with the same counts, 0 failed: page_check 485 (484 and 1 skipped on
    Node 8: build.py's RHMI list needs python3), map_check 265, cams_car_check 299 (305 on Node 8 with the test keys), rec_check 381 (380: no git in the image), nav_check 222,
    hud_fit_check 172, alerts_check 189, sensor_poll_check 185, upload_check 239, sig_check 150 (140), cams_show_check
    109, hud_auto_check 79, speed_check 66, media_check 61, rec_e2e_check 59 (the receiver needs Node 20), gball_check
    55 (54: no python3 for `design/make_track.py --check`), page_style_check 51, runs_check 44, mirror_helper_check 6,
    es2017_check 350, test_kit_hooks, shader_budget and `cams_base.js check` clean; `add_glyphs.py --check` nothing
    missing. page_check runs without a pinned clock: «проверена вчера» is pinned to midday inside the check (green at
    23:50, 00:20 and 01:40 too). New or grown: `tools/page_style_check.js`, `tools/mirror_helper_check.js` (H6:
    app.json requires the helper at its version), cams_car_check §19 (the route gate, R1-R12 and the route sim's
    families) and §20 (pairing), nav_check §10 (and Track's generator read from `design/`), rec_check §36,
    cams_show_check 12, gball_check D1-D9, map_check steps 9-11 and the licence corpus with Maps on cluster's README
    and Store texts, hud_fit_check sections 5-9, sig_check S15; page_check «О приложении», the door, «Калибровка»
    parked, «Сервер», the no-key states, SPORT INDIVIDUAL, the map's new rows, the look (no gradient card in any view,
    list or question), «Сервер»'s tile in amber, no words left pointing to «Проверки», the notes for the driver (N9d)
    and the docs' pictures (page_check --png, 1600 x 569); hud_fit_check reads track.json's note too. The last look's:
    page_check SI6 (the arrows in SPORT INDIVIDUAL), SI7 (the cell kept on the flash, its note), «Сервер» paired
    offline, «Камеры» with no server, the map's rows without Maps on cluster and on an older render, PK1-PK5 (the
    calibrations in no list, `texts.ru`, the package's notes, no RHMI row of a hidden setting, this count); map_check
    10 (the logs service gone mid-save); cams_car_check 18 RT-2 (a late first position watch waits for parked). The route gate's
    eval and route sim as for 0.36's spec (e0, e2 and e1a unchanged rows, e1 totals miss 203, late 419 / 473, drop 701
    / 766, false 1387 / 1303, flicker 0). Package (a Store-like copy): .mgu 5028 KiB, .tgz 4987 KiB.

- **Receiver 0.34.0: a login page instead of the browser's pop-up, and the drive modes on the trip pages.** Server
  side only (`server/`, `tools/`).
  - **Login:** the site asks for the login and password on a page of its own, in the site's look (no script), instead
    of the browser's pop-up. The same login and password as before: the first start moves them from `.env` into
    `data/auth/owner.json` (a scrypt hash only) and logs `auth_migrated` once; from then on that file wins. Keep
    `RECV_UI_PASS` in `.env` until 0.34 is confirmed: receiver 0.33 does not start without it, so a rollback needs
    the line back, and 0.33 knows only that password (README «Пароль»). A password manager saves and fills
    them. A login lasts 30 days from the last visit, 90 days at most. «Выйти» on every page (the new look's menu, the
    old pages' header). A Basic `Authorization` header is no longer read.
  - **Telegram:** a note on each new login, with the device and the time («Вход на сайт: iPhone · Safari, 19.12 в
    03:15»), never the address; one more when over 200 wrong logins come in an hour. Only when the bridge is on and a
    chat is bound.
  - **The password on the server:** `docker compose exec receiver node server/lib/passwd.js` asks for a new one twice,
    without echo, and ends every session. `--logout-all` ends every session and keeps the password, `--unlock` clears
    the login blocks, `--status` shows the login, when the password was set and how many sessions are open. On a
    fresh install it takes `RECV_UI_USER` as the login (`--user` sets another). Neither the password nor its hash is
    ever printed.
    The command and the receiver write `owner.json` one at a time (`data/auth/lock`), so the receiver's upgrade of an
    older hash at a login can never bring back a password the command has just replaced. Run with `-u root` (no
    rights in the container) the command says to run it without, instead of sending the owner to `chown`.
  - **`data/auth` that cannot be read** (a folder root owns after a restore): the login page says «Нет доступа к
    файлам пароля» instead of «Пароль ещё не задан», no session is honoured or ended, the car keeps uploading, and a
    `chown` is picked up within seconds without a restart, the sessions kept (an unreadable `sessions.json` is never
    taken for an empty list and written over). The login page carries no HTML comment.
  - **Safety:** the session cookie `__Host-cc_sid` (HttpOnly, Secure, SameSite=Strict; the server keeps only its
    SHA-256, in `data/auth/sessions.json`, so a deploy logs nobody out); a CSRF token on every POST besides the
    same-origin check (the old pages' forms get it from the server, the new look sends it as `x-csrf-token`, a RaceBox
    upload without it is refused before the file's first byte); the login's own limiter (10 different wrong logins
    from one address in 15 min block that address for 15 min; the car's key is counted apart, so neither locks the
    other out); `/robots.txt` `Disallow: /`. Without a session a page answers 303 to `/login`, `/ui/api/*` 401
    `{"error":"login"}`, a link from another site a one-hop page (API.md «Login»); the map's tiles are behind the
    login too. The session id changes once a day; every request that still carries the old one within 120 s gets the
    new one again, so a lost answer does not log the owner out. A login that was being checked when the password
    changed is checked again against the new one. The log never holds the password, a cookie, a session id or a
    token. With an AAAA record Docker needs IPv6, or every IPv6 visitor is one address to the limiter (README
    «Пароль»; `login_ip_private` in the log).
  - `RECV_UI_PASS` is optional now: when set it still needs 12+ characters, else the receiver does not start; with
    neither it nor `data/auth/owner.json` the receiver starts, the car keeps uploading, and the login page says to set
    the password.
  - **Drive modes:** a trip's report says how long each drive mode was on («Режимы езды: Спорт индивидуальный 62%,
    Комфорт 38%»), on the old and the new trip page; the runs on the trip page and «Рекорды» name their mode in
    Russian. Reports are calculation 3: the server computes every older report again once, quietly, three a minute
    (no second Telegram message); until then its page says «Отчёт скоро пересчитается по новым правилам». A trip that
    ends meanwhile goes first: calculation 2 has the same runs, so its records need no older report first.
  - Checks: `tools/receiver_check.js` §18 (the login, sessions with their rotation and lives on a virtual clock, a
    restart, CSRF on all 19 POST routes, logout, the CLI under a running receiver, the Telegram note, a privacy
    canary), `ui_check`, `racebox_check`, `rec_e2e_check` through the login; `report_check` §14 (the modes). Builder,
    receiver and tg at 0.34.0.
- **Receiver 0.33.4: the country of a camera file's row by the real borders, and a split when two backends' gateways
  cut a query.** Nothing to press. Server side only (`server/`, `tools/`), plus the borders file
  `server/cams/borders.json`.
  - **The country rule** (`server/cams/country.js` rule 2, CAMS.md «File sources»): a row that comes without a country
    (SCDB has none) takes the country of an OpenStreetMap or official camera within 100 m (the same camera), else the
    one whose border holds it. The borders are Natural Earth's admin-0 countries at 1:10m (public domain,
    server/NOTICE item 11), made by the new `tools/cams_borders.js`: clipped to the bboxes of the 56, Cyprus the whole
    island, Crimea with Ukraine, and Gibraltar (up to the frontier north of the airport), Monaco (Fontvieille to
    Larvotto) and Pas de la Casa (Andorra) drawn more exactly from public maps, where Natural Earth is a kilometre or
    more off (each clipped to its bbox), and without the lines that hold no border (the clip's bridges along a box
    edge, the line between two parts of one country). A borders.json missing, cut or without a country stops the run
    (`borders`, named on /cams), never every row dropped. Within 1.5 km
    of a line the cameras within 500 m decide (Natural Earth's line lies some hundred metres off). Islands, dams and
    bridges Natural Earth's coast leaves out (Ålesund, Capri, St Petersburg's flood barrier, the Øresund bridge) are
    kept: off the coast a row takes the nearest land within 10 km; land outside the 56 inside a bbox (western
    Anatolia, northern Iran) is dropped. The old rule (the nearest camera within 15 km) gave a small country's bbox
    its neighbours' rows until those had cameras of their own, then moved them away, and the guards held the drop
    although the new counts were the right ones. Small neighbours of big countries may show fewer SCDB cameras now.
  - **A new rule is taken once:** at its next pass the builder reads each file source's set again and takes every
    country's rows without the guards; the holds the old rule left are cleared (their «Принять новое» goes), one log
    line `country_rule`. Only the set the old rule took, unchanged while read, and only with 0.7 or more of the
    cameras in use: a new set (also one copied during the read) or a far shorter one (a cut copy) goes through the
    guards; a held country only when most of its cameras are still in the set (a hold over one country's cut file
    stays: «Задержанное осталось: …»); a set that fails (also a cache that cannot be written: `write`, named on /cams)
    is not read again every pass.
    /cams says «Правило стран обновлено: …» for 3 days, with the countries it moved and «Задержанное по старому
    правилу снято.» when it cleared holds, or why the set went through the guards (README). The SCDB line under
    «Источники» loses its «страна не определена» part. Later passes: the guards as before.
  - **Overpass:** a query a gateway cut (HTTP 504 or Cloudflare's 524 without Overpass's own «too busy» page, or
    nginx's «Gateway Time-out» page; Russia's 16 tiles failed three jobs in a row with `http_504`) is split in four as
    a time-out, but only after a wait of 15 s or more and a second backend's gateway doing the same
    (overpass.private.coffee and overpass.kumi.systems are one backend; with one configured, its word). A hung
    backend's 504 at once never splits; nor does another page that says «timed out» (Cloudflare's 522): only
    Overpass's own runtime error splits at once.
  - Checks: `tools/cams_check.js` §15 C1-C15 (points near borders, enclaves, the sea and the other land, the European
    parts, the redrawn microstates, borders.json and its generator, the lines left, a broken borders.json), B20 (a new
    rule taken once), B21 (when not: a new or cut set, a failing one, borders.json unread) and B22 (a hold over one
    country's cut file, a cache not written, a copy during the read), §7 the gateway split
    counted by backend and only Overpass's own page splitting at once. Builder, receiver and tg at 0.33.4.

- **Receiver 0.33.3: a section's heading at its start, and the trips replayed through the car's camera matcher on
  the server.** Nothing changes on the pages. Server side only (`server/`, `tools/`), plus the car's built-in base
  rebuilt (`apps/cat_clusters/cams/base.json`).
  - **Sections:** the car takes an average-speed section by its start, comparing its heading with the section's
    direction; that direction was start -> end, so a section whose road bends soon after the start was never taken
    (and a car crossing its start on the cross street was). A section with a line of its own now carries the
    direction of its first 300 m in the pack (start -> end kept for 2-point lines, Serbia's toll corridors and lines
    that do not run from its start to its end; the base keeps start -> end for merging). Pack format unchanged; 27 of
    the built-in base's 30 sections that are no toll corridor's turn, by 31 degrees at most.
  - **Replay** (`server/replay/`, README «Прогон поездок», CAMS.md «Replay»): run by hand in a one-off container of the
    receiver's image (repo and data read-only, no network), it drives the recorded trips through the car's own
    position rule and matcher and prints aggregates only: true, false, late and missed warnings against a pass test
    on the track, how captures ended, the heading against the course, fixes in tunnels, and from Cat Clusters 0.36 on
    the recorded turns (read by their column names, so this receiver reads them before its own copy of the format
    knows them) and the route gate's variant (`--variants base,c1`; exit 2 `no_route_gate` until the car's gate is
    in the repo). GPS tracks and bought camera rows never leave the server.
  - Checks: `tools/cams_check.js` §16 (the heading through the car's matcher: taken at its start, not when crossing;
    the old direction does neither), new `tools/replay_check.js`; `tools/cams_data_check.js` pins the rebuilt base.

- **Receiver 0.33.2: a map under every track.** A trip's track, a RaceBox file's and the «Камеры» marks (the car's,
  the owner's records, the hidden cameras) lie on a dark OpenStreetMap map that pans and zooms (fingers or mouse; the
  wheel zooms once the map is clicked), fitted to the track on open, with its start, its end and the speed's tones as
  before. The browser takes the tiles only from the receiver (`/ui/tiles/`): the receiver asks tile.openstreetmap.org
  in its place under the OSM Foundation's tile usage policy (a User-Agent `catrec-tiles/<version>` with a contact,
  `RECV_TILES_CONTACT`, else the site's address; the site's Referer; the provider's cache headers honoured, 7 days
  when none and never more often than hourly; an expired tile asked with `If-None-Match`; nothing fetched ahead; two
  requests at a time; a 403/418/429 stops the asking for an hour) and keeps them in `data/tiles`, at most
  `RECV_TILES_MAX_MB` (200), the least recently used going first. «© участники OpenStreetMap» shows on every map. The
  log counts tiles but never names one. When no tile comes (the provider down, `RECV_TILES=off`) the page draws the
  track alone, as in 0.33.0. Server side only (`server/`, `tools/`).

- **Receiver 0.33.1: a country in tiles taken whole or not at all, and the 12 h retry for the countries that never
  came.** Fixes from the review of 0.32.0's Overpass changes; server side only (`server/`, `tools/`).
  - A tile answered without a camera by a mirror that gave none of the job's cameras is asked once more of another
    mirror (one that gave cameras first), and so is every tile of a large country (or one that had cameras) when no
    tile had one. Before, a never-fetched Sweden could be taken with one tile of four when its job moved to a mirror
    with Austria's broken answer (the area and nothing else), and a never-fetched Italy failed for 12 h when its saved
    mirror was such a one.
  - overpass.private.coffee and overpass.kumi.systems are one backend: one no longer confirms the other's empty answer.
  - The 12 h retry counts its own failures (`again` in status.json): the countries whose `fails` came from 0.31's
    20 s time-out get their two retries too, instead of waiting a week.
  - The tiles of a job share one parse budget before the parse: an answer past what the earlier tiles left is refused
    unparsed (two dense answers no longer sit on the heap together under the 384 MB heap).
  - Checks for the mirror rules CAMS.md names (down for an hour, every mirror down, too big or too dense from two
    mirrors, the «database down» page on any status, Serbia and South Tyrol outside the 12 h rule). README: a set
    copied while Russia goes in tiles may wait an hour or two.

- **Receiver 0.33.0: the site in a new look, «Приборка».** bmw.catinthe.space shows the new page on its usual
  addresses, on a phone, a tablet and a laptop: matte black, white figures, one blue, amber for warnings. Trips (each
  with its track's shape and a speed line, the month in figures, km per day), a trip (its figures, the track in tones
  of speed, G-G, the report, the charts, the RaceBox sessions that cover it), «Рекорды», «Камеры» (every country,
  source, mark from the car and record of the owner's, with the same forms), «RaceBox» (upload, the match in words,
  charts, track, the downloads), «Машины», «Telegram». The old pages stay one click away («Прежний вид», `?old=1`, kept
  in a cookie until `?old=0`) and are what shows whenever the page is not built; the downloads and every button are
  the old pages' own. The image builds the page (`server/web`: React, Tailwind, shadcn/ui, the PT fonts bundled) in a
  stage of its own: `docker compose up -d --build` needs about 400 MB for a minute next to the running containers; only
  its built files (about 1 MB) go into the image, and the receiver's memory does not change. Its data comes from
  `/ui/api/*` (GET, behind the same login): tracks in metres from their own corner, never a coordinate but the «на
  карте» link. Fixed: `?m=constructor` on the old «Камеры» and «RaceBox» printed a function's text. Server side only
  (`server/`, `tools/`).

## Dec 18 2026

- **Cat Clusters 0.35.0: a read-only Bluetooth check, to decide whether a RaceBox could ever be shown live.** The
  RaceBox records by itself and its file is lined up with the car's trips on the server; showing it live on the
  cluster would need the head unit to read it over BLE, next to wireless CarPlay on the same Broadcom chip. Before any
  such step the app now finds out what the head unit runs, without touching it.
  - **More › Checks › Developer details › Bluetooth** (a third tab, one screen for a photo): the verdict (the stack:
    BlueZ, a kernel HCI without BlueZ, or BMW's own around `/usr/lib/wicome/libpal_bt.so`; whether a BLE central is
    possible through BlueZ; whether Bluetooth sits on the same chip as the Wi-Fi), what BlueZ says (powered,
    discovering, roles; devices known, paired and connected, counted, with their profiles: iAP2, HFP, A2DP...), the
    controller (`hci0`, its bus, rfkill, links; maker and HCI version when debugfs is mounted), who maps
    `libpal_bt.so`, who holds the UART, `/dev/rfkill` or a Bluetooth socket, the serial ports' traffic, the Wi-Fi chip
    and CarPlay's P2P links, the BlueZ files and the wicome libraries. «Проверить снова» asks again; opening the tab
    does too when the result is over 2 minutes old or from an earlier start. Its one-line verdict («BT: …») is also
    under the helper's lines on «Проверки», and every line goes to the log once per result (`bt probe: …`).
  - **The helper Cat Clusters CarPlay mirror 0.3.0** (Cat Clusters requires it, the Store updates it with the app; it
    starts after the next head unit restart) does the probe as root, once 2.5 minutes after the head unit starts and on
    request (`{"op":"bt"}` on its socket), and keeps the last one in `/var/opt/cat-clusters-mirror/bt-last.json`.
    **Read only:** it reads `/proc` and `/sys` only (never a `/dev` node), lists three folders, and asks the system
    D-Bus through its own small client (`tools/carplay-mirror/dbus_lite.js`) that can send only the bus daemon's own
    questions (Hello, ListNames, ListActivatableNames, GetNameOwner, GetConnectionUnixProcessID) and
    ObjectManager.GetManagedObjects, each with NO_AUTO_START; BlueZ is asked only when it already runs, by its unique
    name, so nothing is ever started. No pairing, scanning, connecting, rfkill or hci tool; nothing written. No
    address, device name, device path or key is kept, on the page, in the log or in the helper's files.
  - «Что нового» 0.35: the tab and the photo to take (parked, with CarPlay connected); the notes keep 0.35, 0.34,
    0.33 and 0.32.
  - Checks: new `tools/bt_probe_check.js` (a fake head unit and a fake system bus: BlueZ on a UART beside Broadcom
    Wi-Fi, a vendor stack with `org.bluez` only activatable, no bus, a silent or refusing bus, garbage; the members that
    change something refused before encoding; nothing read outside `/proc` and `/sys`; nothing private in the result,
    the journal line, the app's lines or log; `probe.js` 0.3.0 as a process), on the Mac and under node:8.16.2;
    page_check's «Bluetooth» tab in every state; es2017_check reads the helper's files too.

- **Receiver 0.32.0: the owner's bought camera files, read within minutes, the countries Overpass never gave, and a
  truthful «Камеры» after a restart.** The camera builder takes camera files the owner licensed (SCDB ASC) from
  `data/cams/in/paid/scdb/` on his own server, merges them with OpenStreetMap and the official lists, and publishes
  them to his paired car only; the files never enter the repository, the image or the tests (synthetic rows only). The
  rows of all bought files share a budget of 150 000 (60 000 a country); compose gives `cams` 640 MiB and a 384 MB
  heap. When the europe pack would pass the car's 2 MiB, the builder keeps the previous one and «Внимание» says which
  set, how big, and what the car still gets. Files copied while the builder collects countries (a pass of hours) are
  read within minutes: the folder is listed between the jobs and the tries of a pass and every 30 s while a request
  waits, and a set is taken once its listing has not changed for 30 s; no restart needed. Under «Источники» the line
  says «SCDB: файлы найдены (N), сборщик прочитает их в ближайшие минуты» until then (never «файлов нет» while files
  are there, also right after a start), and «SCDB: выключен (снята галочка «Вкл.»), файл от …» when the source is
  unticked (was «в базе 0»). The europe pack's lines in «Внимание» (refused over the car's cap, near it) are right
  from a restart on. README «Купленная база (SCDB)» says how to install, update, switch off and remove the files;
  CAMS.md «File sources». Server side only (`server/`, `tools/`).
  - **OpenStreetMap countries:** 14 countries never came since the start of the server: the two mirrors that worked
    timed out at 20 s, because the connect time-out ran until Overpass's first byte, which it sends only when the query
    is done (a minute and more); the others answered with their «database down» page or a 504. The time-out now covers
    DNS, TCP and TLS only. Big countries go in bbox tiles (4 for DE FR IT GB ES PL UA SE, 16
    for RU; a tile that times out is split again, at most 64), their answers joined before the parse. Overpass's HTML
    error pages and remarks are told apart (a mirror whose database is down is skipped for an hour). An answer with no
    camera where cameras are expected (a large country, a tile that had some) goes to the next mirror; OpenStreetMap's
    0 where the cache had cameras is held, never taken by itself, and Austria's 0 of 18.12.2026 counts as never
    fetched. A failed job runs again 12 h after its try, twice, then at its term. Files copied once a country in tiles
    has its first tile are read after that job (its tiles' answers wait on the heap; a parse beside them could exhaust
    it).
  - **South Tyrol:** its checks of the day (`it_bz`, off by default) reach the car only as mobile zones of a country
    on «Предупреждать» while the owner has the source on: never as zones, never once it is off; a pack without them
    does not name `it_bz` (the car turned Italy off for such a pack on «Только зона»; it keeps Italy's zones now).
    They never merge with another source's record.
  - **Speed:** the fold of points into sections looks only at the sections whose ends are near (a grid), and the SCDB
    parser measures each MID once against each end of its start: a builder pass over an invented set at the budget
    with a third of its rows in sections took minutes, now seconds; the output is the same byte for byte.

- **Cat Clusters 0.34.0: a G-ball in Track, the HUD map only with a route and the Auto layout, «Что нового».** Three
  things the owner sees: in SPORT Track's music / trip box becomes a G-ball; the HUD can leave the phone's map to Maps
  on cluster only while a route runs (with Maps on cluster 0.19) and show the new Auto layout otherwise; after each
  update the page says in plain words what changed and what to do.
  - **G-ball in Track:** press SPORT and Track's music / trip box turns into a G-meter with a 2 s trail, this drive's
    grip envelope, the peak sideways, accelerating and braking g, and the peak of the last corner (over 0.3 g for more
    than 1.5 s). No redraw: the speed never blinks. More › G-meter › G-ball: in SPORT (default), always or never (in
    SPORT and always switch live; never, or back from it, rebuilds the theme, at the next stop while driving; out of
    never on the move the box keeps the music / trip until that stop); if the car does not report its drive mode, pick
    always. The box's figures are this drive's peaks («Пик вбок», «Пик разгона», «Пик торможения»), as on the G-meter
    page. A BMW warning, a run or tyre card or a speed camera in the box covers the ball while it shows; the ball
    comes back by itself. Track's tyre headers are a little narrower inside (nothing visible) so the ball costs no
    extra layer. `shared/g_ball.js` loads at its first use; if it cannot load, Track still builds and goes on, the
    ball's words empty.
  - **Smart HUD and the Auto layout:** with Maps on cluster 0.19, «Карта» › «Карта на HUD»: «Всегда» (as before, the
    default) or «Только с маршрутом». With the second, Maps on cluster's map is on the HUD only while a navigation
    guides and is announced 3 s ahead (`hud_why` `route_soon`); Cat Clusters' HUD engine steps aside at once whatever
    layout is chosen (`waze.js` `onHud` → `hud.js` `_wocCheck`; every rebuild reads the status again, so the HUD
    switched on mid-route draws nothing either), so the HUD never has both, and takes the HUD back when the status
    says `no_route`. «Без маршрута — …» says what shows instead; «Поставить «Авто»» picks the new layout. A map lost
    during a route stays BMW's HUD with 0.32's «Вернуть карту на HUD»; the main screen then says «Всё работает, кроме
    карты: …» with the map's reason (amber, also under the HUD card), not «HUD: карта». The speed camera on the HUD
    follows the same rule: under Maps on cluster's arrow while its map is up, in our layout's directions window
    without a route, and only on the cluster for the few seconds before the map (and while a lost map is away);
    «Камеры» says so in grey for the seconds before the map, not as a fault, and in amber while a lost map is away
    («карта пропала»). With Maps on cluster 0.18 or older nothing changes. New HUD layout **Auto**
    (`shared/hud_auto.js`): the oil scale and an oil can while the engine is cold; shift lights, gear and SHIFT for
    six seconds after a full-throttle stab (0.31's probe detector, `sig_probe` `fullLoadAt()`); one event line in the
    HUD's label font (it has / and ·): the run result, a tyre low on pressure (`TYRE FL 2.1/2.5`), `ENGINE WARM` once
    a drive; turn hints and the speed camera near a turn as in Warm-up. While a route starts the glass can show BMW's
    own HUD for a moment before the map (`route_soon` 3 s ahead; the gap is about 2-3 s). The cameras' page now says
    «в раскладке …» like the rest of the page (was «в макете …»). `docs/CONTROL.md` §5a.
  - **«Что нового»** (`shared/page_news.js`): after an update the main screen's top line reads «Обновлено до 0.34 ·
    Что нового» (blue; after a fault, before the tasks, never over a demo, the cameras' «Показать на приборке» too)
    until the notes are opened or for five visits at least 10 min apart; More › «Что нового» (top right, the
    controller's last place there) shows them any time: this version and the three before it (0.34; 0.33, the speed
    cameras, whose notes are in the app for the first time, with turning them off before the German, Swiss,
    Liechtenstein and Turkish border; 0.32; 0.31), what changed, where it is, what to do, in plain Russian with
    English twins; every menu name in them is the page's own. A new install or a wiped data folder shows no line.
    `data/panel/news.json`, written through a temporary file, fsync and a rename.
  - **Bench:** the situations «Шар перегрузок» (`bench/scenarios/gball.json`) and «Без маршрута»
    (`bench/scenarios/hud_route.json`); `bench/fake-waze.js` says `hud_map_when` in every status and takes the
    `hud_map` command; `--route` starts it on «Только с маршрутом», SIGUSR2 starts and ends a route.
  - **Checks:** new `tools/gball_check.js` (43) and `tools/hud_auto_check.js` (79), on Node 20 and in Node 8.16.2;
    `page_check` 416 → 471, `map_check` 213 → 225, `hud_fit_check` 109 → 127, `cams_show_check` 102 → 108,
    `es2017_check` 318 → 333; `nav_check` 199 (197 in Node 8, which does not see the Track generator next to the
    repo), `cams_car_check` 254 / 260 as before; every suite on Node 20 and in Node 8.16.2.
  - **Not yet checked on a car:** whether the F40 sends its drive mode (else «в SPORT» shows no ball: pick «всегда»),
    the ball's left / right and its scale; the full-throttle detector; the 2-3 s at a route's start with «Только с
    маршрутом»; how the KOMBI takes one more effect on the cluster.

- **Cat Clusters 0.33.0: speed cameras on the cluster and the HUD, all of Europe from your server.** The warnings come
  only from a database of camera places: without a server, a built-in base of Serbia and its eight neighbours
  (OpenStreetMap); with your own server paired (Receiver 0.31.0 or newer, `RECV_CAMS` on), its `europe` pack, about 38
  countries. Never a radar detector, never reports of mobile police, never a sound, and the mode the server gives each
  country is always obeyed. On by default («Камеры: предупреждать»); with it off nothing watches the position and
  nothing is downloaded: the trip recorder and its uploader are 0.32.0's.
  - **The card «Камеры»** on the main screen, between «Карта» and «Ещё» (the controller now goes through eleven
    places, twelve with a task): the first that applies of «не запустились», «выключены», «нет базы камер», «загружаю
    базу…», «нет позиции от машины», «вкл. · на HUD негде показать», «ждём позицию от машины», green «вкл. · только
    Сербия и соседи» (the built-in base), amber «вкл. · база не обновлялась с 10.12» (the server's base not checked for
    7 days), green «вкл. · база от 18.12». A press opens «Камеры».
  - **«Камеры»**, two columns. Left: the state in words, «Предупреждать о камерах», «Показывать на» (Приборке и HUD ·
    Приборке · HUD), «Предупреждать за» («По скорости: 15 с, не ближе 300 м»: 542 m at 130 km/h, 1 000 m only from
    240 km/h; or 300, 500, 1000 м), «Красный при превышении на» (0, 3, 5 or 10 км/ч; 5 by default), «КАКИЕ» with the
    chips «Обычные и зоны · Светофоры · Участки · Мобильные» (the first also every enforcement zone: off, France and
    Monaco go silent), and «Показать на приборке» (parked in P: five steps in 27 s in
    the cluster theme's box, grey, amber, red, a section and a red-light camera; one show at a time with the drive's
    demo and BMW's warnings). Right: «Позиция от машины: есть» («из навигации, 3 раза в секунду», «из GPS, раз в
    секунду», «через подписку самописца», and «стоим — координаты приходили в пути» while the car stands after they
    came: it may send none standing), «ждём» («подключаюсь к машине…», «машина ещё не прислала координаты; появятся в
    пути»), «пропала» («нет координат 12 с: туннель или помехи»),
    «нет» («машина не присылает координаты — предупреждений не будет», «машина не даёт координаты приложениям…»,
    «подписка зависла — перезапустите iDrive: кнопку громкости держать около 30 с») or «не спрашиваю» (the cameras
    off); after a watch that hung in an earlier start, «подписка зависла в прошлый раз; проверять — стоя» and the button
    «Проверить снова», which tries again in this start, only parked (the lever in P; on the move it is off with
    «Поставьте рычаг в P и остановитесь», and its native step waits for the car parked); once it went through over the
    trip recorder's own hang, later starts watch again (`<data>/.cams-posok`). Then the base: «База: с вашего сервера от 18.12, 03:41» or
    «База: встроенная, OpenStreetMap на 16.12.2026» (with «, старая» in amber: the server's not checked for 7 days, the
    built-in one 60 days after OSM's date), «43 159 камер в 38 странах» and how the update goes («проверена сегодня в
    03:50», «сервер не задан: «Ещё › Самописец › Сервер»», «на сервере базы ещё нет, проверю через час», «база с
    сервера больше 2 МБ — не беру», «новой базе не хватит памяти — работаю на прежней», «прошлая загрузка базы
    оборвалась — жду новую с сервера», the trip recorder's words for the link); «Страны» («вкл. 42 (с камерами 38) ·
    выкл. 14»); «Обновить базу сейчас» (only with a paired server, at most once a minute); where the HUD shows them
    («На HUD: рисуют «Карты на приборах»», «На HUD: в макете Daily», «На HUD: обновите «Карты на приборах» до 0.18»,
    «На HUD: включите «Подсказки поворотов» в «Ещё › Вид HUD»», «На HUD: негде — HUD выключен, карты на нём нет»...);
    «Данные: участники OpenStreetMap, лицензия ODbL; открытые данные стран».
  - **«Камеры: страны»**, the modes in force (your server's live index over the pack's header): «ПРЕДУПРЕЖДАЮ (N)» with
    «*» for a country your server turned on against its default and «(?)» where the law is unclear, « · N» after a
    country with under 100 cameras in the base and a line under them («почти пусто, смотрите на знаки»), an amber line
    for a country on at your server though it is banned there (Germany, Switzerland, Liechtenstein, Turkey; France or
    Monaco with exact places; Norway with mobile cameras); «ТОЛЬКО ЗОНЫ» (France, Monaco); «БЕЗ МОБИЛЬНЫХ» (Norway,
    and Italy while your server has South Tyrol's posts of the day on); «НЕТ ДАННЫХ»; «ВЫКЛЮЧЕНО (N)», a line for each
    reason (Italy off with its own line while your server has it on «Только зона» with South Tyrol's posts of the day:
    they would come as zones); «КАК ВКЛЮЧИТЬ» Bosnia and Herzegovina, North Macedonia, Slovakia and Cyprus at your
    server («Нет Словакии и Кипра в списке — обновите сервер (его README, «Обновление»)»); the border; the
    pack's sources as they come (letters the page's font lacks folded: «©» as «(c)», «è» as «e»), and «Только места из
    базы: ни радара, ни мобильных постов полиции, ни звука. Это не юридическая консультация — смотрите на знаки.»
  - **The cluster:** the warnings box of all 13 themes shows the camera, last: a real BMW warning, a demo, the run card
    and the tyre card come first (the tyre card waits only for a camera ahead, never for a section or a zone). It shows
    with «Предупреждения BMW внутри темы» off too (the cameras have their own switch), never in P or under DEMO. The
    header says what it is: «КАМЕРА СКОРОСТИ», «КАМЕРА НА СВЕТОФОРЕ», «СРЕДНЯЯ СКОРОСТЬ», «ЗОНА КОНТРОЛЯ», «МОБИЛЬНЫЕ
    КАМЕРЫ». The title has the limit's red-ringed sign drawn into it and the distance in steps (10 m under 500 m, 50 m
    to 1 km, 100 m to 9.9 km), which for one camera only goes down (back up only when that holds a second: one noisy
    fix never raises it; a new capture is a new camera), at most 4 times a second; inside a section «Ø 123»,
    its own average, and «Осталось 4,2 км»; inside a zone «ещё 1,2 км» or «в зоне контроля»; at a mobile spot «здесь
    их часто ставят». Under it «Скорость 72 км/ч · +12», «Лимит неизвестен · скорость 72» or «Начало участка · 12,5
    км», with « · неофициально» or « · оценка» (no fix for 3 s: the distance by the car's own speed meanwhile). The
    colour by the car's true speed (Vehicle2), with 1 km/h of hysteresis: a grey frame, bar and header at or under the
    limit in every theme (Retro 80s's amber and Sport's cyan line not used for it), amber from 1 km/h over, red when
    over by more than «Красный при превышении на»; «+N» says it in figures too; at night the grey and the amber dim
    with the theme (a section lasts minutes), the red box keeps its light. The sign's digits are sized by their ink
    («130» 14 px tall in the smallest sign, was 12), its disc dimmed at night only where the title's text is. A bar at the
    bottom of the box shows what is left (`u_bar` in the box shader, 0 for every other note: those draw byte for byte
    as before). In France and Monaco (mode `zone`) the word «камера» is never written and nothing counts down to a
    point: only to the start of the zone and what is left of it. Track's map head says it in capitals while the map is
    up: `CAMERA 60 · 350 M`, `AVG 123 / 130 · 4.2 KM`, `ZONE 50 · 1.2 KM`, `MOBILE 50`, `AVG 123 / 130 · TICKET`.
  - **The HUD:** under Maps on cluster 0.18's turn arrow while its map is on the HUD (its HUD card is now 176x128, the
    plate under the arrow; its status carries `hud_cam`), through `/dev/shm/cat-clusters/hud_extras.json` (flat JSON,
    version 1, `docs/CONTROL.md` §6: at most twice a second, again every second while a camera shows, 0644 in a 0755
    folder of the app's own, removed at the exit and with the cameras off); else in the directions window of our own
    HUD layout (a red ring with the limit, the distance, AVG / ZONE / MOBILE; under the limit white where the HUD
    theme's colour is amber-ish, the Night theme; a turn closer than 300 m comes first, then a camera ahead within
    300 m, then a turn, then the camera). No new HUD client is ever made for a camera. With
    Maps on cluster 0.17 only our own layout draws it and the page asks for 0.18; Maps on cluster 0.18 with Cat
    Clusters 0.32 draws nothing new. When the file cannot be written (a folder of another user at once; a write error
    at once when Maps on cluster holds no camera of ours, else once its copy is older than its 1.5 s, so a failed write
    in the middle of a camera that the next try fixes moves nothing), our own layout draws the camera («На HUD: в макете …»); without one «Камеры» says why in amber («На HUD: папка
    занята другим приложением» or «На HUD: не могу записать файл для «Карт на приборах»»). The next good write gives
    the camera back to Maps on cluster.
  - **The data:** the built-in base `apps/cat_clusters/cams/base.json` (44 KB in `cams.pack`): OpenStreetMap of
    16.12.2026, 3 372 cameras in 9 countries (Croatia 1 056, Serbia 567, Hungary 562, Greece 424, Romania 367, Slovenia
    277, Bulgaria 82, Albania 24, Montenegro 13; none in Kosovo in OSM yet) and 132 average-speed sections, built by
    the server's own code from its saved answers (`tools/cams_base.js`, the same bytes every time; `import` drops
    OpenStreetMap's user data and any tag holding an e-mail address), under ODbL 1.0 (NOTICE item 11; the code stays
    MIT). With your server paired, the car asks its index once a day (or on «Обновить
    базу сейчас») and downloads the `europe` pack (else `balkans`) only when it changed: today about 38 countries, about
    43 000 cameras, half a megabyte gzip. It replaces the built-in base whole. Kept on the flash as it came
    (`data/cams/pack.json.gz`, SHA-256 checked), read from the gzip stream in 16 KiB pieces straight into its final
    columns (24 bytes a camera: all of Europe takes 1-2.4 MB; no piece holds the drawing for long), swapped in while no
    camera is being followed. Before each load a memory check (the process's size plus the load's peak must stay 16 MiB
    under the car's 192 MiB, else «новой базе не хватит памяти — работаю на прежней») and a guard file
    (`data/cams/.loading`, with the SHA-256 of the bytes): a load that killed the app is not tried again at the next
    start, from the flash or downloaded anew (a second crash would uninstall the app), only other bytes from the server
    are; with no guard on the flash (full or read-only) no server pack is loaded at all: «не могу сохранить базу: нет
    места», the base in use stays.
  - **Countries and the law** (`shared/cams_countries.js`, our own words): it warns in 40 countries, in 23 of the EU
    (Austria, Belgium, Bulgaria, Croatia, Czechia, Denmark, Estonia, Finland, Greece, Hungary, Ireland, Italy, Latvia,
    Lithuania, Luxembourg, Malta, the Netherlands, Poland, Portugal, Romania, Slovenia, Spain, Sweden), in Serbia,
    Montenegro, Albania and Kosovo, the United Kingdom, Iceland, Andorra, San Marino, the Vatican, Ukraine, Moldova,
    Belarus, Russia's European part, Georgia, Armenia and Azerbaijan, and in Norway fixed cameras only (warning of
    mobile ones is banned there). France and Monaco: zones only (the exact place may not
    be shown). Off by default: Germany (the driver may not use it: 75 euros and a point), Switzerland (banned outright,
    even on a phone), Liechtenstein (taken as Switzerland), Turkey (banned by law); Bosnia and Herzegovina, North
    Macedonia, Slovakia and Cyprus (the law unclear: switch them on at your server, «Камеры» › «Страны»: «Режим» —
    «Предупреждать», Slovakia and Cyprus also «Собирать», «Сохранить»); Kazakhstan and five small territories (not
    studied). Near a border a neighbour's camera may be warned of up to 1 km before it, a French zone 3-4 km out:
    driving into Germany, Switzerland, Liechtenstein or Turkey, turn the cameras off before the border (the page and
    «Что нового» say so). Serbia's unofficial average-speed sections on the toll
    roads are a ticket: the average from the plaza you entered to the plaza you leave, as the police count it, shown
    only while it is over the limit, with no distance left. On a bend the sideways offset is measured from the car's arc
    (the navigation's heading over the last 300 m, only while it turns steadily: a junction's turn, a roundabout's exit
    or a curve's end bend no road ahead), so a camera on a long curve is caught near the usual distance. Zones are
    searched as far as they reach (a circle of 2 km, a stretch of 8 km joined in its middle), a stretch is followed by
    the odometer through bends, a zone entered after its approach was lost still shows; a camera with no direction is
    caught at any rate of fixes; a mobile spot is not shown again past a bend; a kind switched off or a country your
    server turns off ends what shows at once; a toll plaza counts only when the car slowed within 50 m of it. Once
    a drive, after a minute over 20 km/h with the cameras on and no position or no base, the box shows «КАМЕРЫ НЕ
    РАБОТАЮТ» for 8 s («нет позиции» or «нет базы», «Подробно: «Камеры» в Cat Clusters»): silence must not read as «no
    cameras».
  - **Position and the link are shared services now** (`shared/position.js`; `TripRecorder.uplink()` makes the
    recorder's store and uploader with the same arguments as before, for the recorder and the cameras alike), and the
    trip recorder is unchanged byte for byte with the cameras off: segments, meta, view, uploads, log lines. The cameras
    watch Positioning and GPSData lazily (15 s after the start, once the engines' watches have settled) with a guard of
    their own (`<data>/.cams-poswatch`: a watch that hung is not asked again at later starts of any version until
    «Проверить снова»), with the recorder off too; while the recorder watches already, they sit on its watch. The
    uploader takes the cameras' request (one GET a step, after pairing, every other step with the segments) only while
    «Камеры: предупреждать» is on: with it off the uploader is 0.32.0's.
  - **Never:** a radar, reports of mobile police (Italy's mobile spots are not taken while the pack carries South
    Tyrol's posts of the day, whatever the server's version), a sound (the app has no way to the car's speakers), an
    overlay on CarPlay's centre screen. The log (`[cams]`) has no position, heading, camera key, country, ETag, key or
    server address: one `cams trip:` line a drive with how many warnings of each kind and colour.
  - **Settings** (shared, also in «Все настройки списком»): «Камеры: предупреждать», «Камеры: показывать на»,
    «Камеры: обычные и зоны», «Камеры: на светофорах», «Камеры: участки средней скорости», «Камеры: места мобильных камер»,
    «Камеры: предупреждать за», «Камеры: красный при превышении на»; all on, «Приборке и HUD», «По скорости», 5 км/ч.
  - **Developer details**, «Общее»: `Cams: on (both) · position ok 3.0/s nav · base server europe #57 43159, built
    2026-12-18 · sync ok 2026-12-18 03:50 · HUD woc (hud_cam on) · now avg a · this drive 12 (8 n, 3 a, 1 r) · rss 143
    MB, load +3.9 MB` (never a coordinate, a camera's key or a limit; `rss` and `load` say how much memory there is).
  - **The server's part** came first, as Receiver 0.31.2 (below): every country on «Камеры», «Сохранить» keeping only
    the owner's changes in «Страны» and «Источники», South Tyrol's posts of the day off by default, the unpack cap and
    the zones in API.md and CAMS.md. Here only `server/README.md`'s words: «места мобильных камер», not «посты»; do not
    switch on Germany, Switzerland, Liechtenstein or Turkey; Slovakia and Cyprus listed from 0.31.2; Italy not on
    «Только зона» with South Tyrol on.
  - **Bench:** `BENCH_FAKE_CAM=<preset>` (15 presets: a camera grey, amber, red, a section, a zone, a ticket...),
    `POST /api/bench/cam`, the situation «Камера» (`bench/scenarios/cams.json`), `bench/fake-waze.js --hud-cam
    <state>` for woc 0.18's `hud_cam`.
  - **Checks:** new `tools/cams_car_check.js` (254; 260 in Node 8.16.2, where the memory and time limits of a load are
    asserted: the scanner against `decode()`, the matcher on synthetic tracks around 10° N 10° E, bends, junction
    turns, roundabouts, tickets, zones, the built-in base, the load's guard), `tools/cams_show_check.js` (99), `tools/cams_data_check.js` (41: the country table
    against the server's), `tools/cams_base.js check`; `page_check` 405 → 416, `alerts_check` 185 → 189, `rec_check`
    344 → 356, `upload_check` 207 → 239, `rec_e2e_check` 57 → 59, `es2017_check` 282 → 318; every suite on Node 20 and
    in Node 8.16.2. Outside the repo, the files `shared/hud_extras.js` writes read by Maps on cluster 0.18's own reader:
    every field as written, a nested or broken file refused.
  - **Not yet checked on a car:** whether Positioning reaches the app on the F40, how often, how late, and the
    navigation's heading (for the bends); how much of the process's memory is taken and a load's peak (the `Cams:`
    line's `rss` and `load`); Serbia's ticket at real toll plazas; whether the small sign reads in Retro 80s and
    Ribbon; Maps on cluster 0.18's plate on the HUD (its place, 258,62, and its 16 px second line).

- **Receiver 0.31.2: every country on «Камеры», only the owner's changes saved, South Tyrol's daily mobile checks off by
  default.** «Страны» on `/cams` lists all 56 countries and territories, with data or not, so Slovakia and Cyprus are
  switched on there too (before, a country without data was hidden and only a hand-edited `data/cams/in/settings.json`
  could switch it on). «Сохранить» in «Страны» and in «Источники» keeps only what differs from the defaults: a country
  or source put back to its default is removed, and a default changed by a later server update still reaches everything
  the owner left alone. South Tyrol's mobile checks of the day (`it_bz`) are off by default, unchecked in «Источники»:
  they are mobile police, and the pack carries them with no end time; OSM's places where mobile cameras are often set up
  stay. README «Камеры» says which countries are off by default (Germany, Switzerland, Turkey: banned there;
  Liechtenstein: law unclear, taken as banned; Kazakhstan and 5 territories: not studied; Bosnia, North Macedonia,
  Slovakia, Cyprus: law unclear), how to switch on the last four, and that the car takes the base from Cat Clusters 0.33
  on. For the car: API.md gives the unpack cap (16 MiB, the format's 400 000 rows), CAMS.md and `shared/cams_pack.js`
  (comments only) say what a zone and a mobile zone cover, CAMS.md that South Tyrol is off by default, and both docs
  name Cat Clusters 0.33 as the app that reads the packs. Server side only (`server/`, `tools/`; `shared/cams_pack.js`
  comments).

## Dec 17 2026

- **Cat Clusters 0.32.0: «Карта», Maps on cluster's map set from Cat Clusters, and a lost HUD map brought back.**
  - **The card «Карта»** on the main screen, in the place of «Карта в теме» (the controller still goes through ten
    places): one line of how the map is, the first that applies: «не установлена: «Карты на приборах» в Store», «не
    запущена», «эта машина не поддерживается», «перезапустите iDrive, чтобы закончить», «нужно включить карту» or «нужно
    обновить карту», «карта уже встроена в приборку», «выключена», «пропала карта телефона: «Вернуть карту на HUD» или
    переподключите телефон», «картинка застыла: переподключите телефон», green «в теме Track и на HUD» («копия CarPlay в
    теме Track», «на приборке BMW», «… · на HUD: <why>»), «нет карты от телефона: включите навигацию в CarPlay». A press
    opens «Карта». The «Карта в теме» switch moved into it; «Ещё › Вид приборов» has a «Карта ›» row too. «нужно
    включить карту» / «нужно обновить карту» come from patchd's last status whether «Карта» holds its socket or the main
    screen only had its short look; where patchd cannot restart CarPlay this boot, the lost map's line names no button
    («пропала карта телефона: переподключите телефон»).
  - **«Карта»**, two columns as «Вид приборов». Left, the actions first: the line; «Вернуть карту на HUD» (amber, only
    while the phone's map is lost on the HUD; «Вернуть карту» when the cluster's map lost it); «Включить карту» or
    «Обновить карту» when the patch needs it (off, with why, while the car is not parked); «Перезапустить iDrive» while
    a change waits for it (or why not yet: «можно снова через N мин»); then «Показывать на» (Приборке · HUD · Приборке и
    HUD · Нигде); «Карта в теме»; «В окне темы» (Карта телефона · Копия CarPlay, with a render that copies CarPlay's
    screen and the map on the cluster); «Прятать стрелку BMW»; «Ещё ›». Nothing goes below the screen: in a crowded
    state Maps on cluster's own reasons get shorter first (one line, then none; a cut one ends in «…»), then «Прятать
    стрелку BMW» and «В окне темы» wait, then our words take one line. Right, while the HUD map is on: «HUD: <why>»,
    «Размер» (steps of 5 % from 30 to the widest the HUD shows, «стандартный (57 %)», «Сбросить»), «Положение» (10 px a
    press, «По центру»), «Стрелка манёвра на HUD», «Поверх окон BMW» («HUD: сейчас у BMW» and the like say «HUD» once);
    while the copy is chosen: its state, «Обрезка», «Крупнее» / «Мельче» / «Сбросить», the shift with «По центру»,
    «Кадров в секунду» 5 · 10 · 15 (chips «HUD · Копия» when both). Under the title it says why the rows are off:
    «Открыты «Карты на приборах»: закройте их, чтобы менять здесь», «Свои настройки водителей включены в «Картах на
    приборах»: меняйте там» or «нет связи с «Картами на приборах»».
  - **«Карта › Ещё»:** «CarPlay: карта включена» (or «не включена», «устарела», with patchd's own reason), «Wi-Fi CarPlay:
    5 ГГц» (at 2,4 a word on why 5 is better), «Перезапуск CarPlay: можно, осталось N» or «до перезапуска iDrive нельзя»
    (with patchd's why; no button then) or «нужна новая версия «Карт на приборах»», the button «Перезапустить CarPlay»
    (the check of the CarPlay restart in the car, with or without a lost map), «Выключить карту» (when there is a patch
    to take off), «Обновить состояние» (at most once in 10 s) and a note: Android Auto, drivers' own settings and the
    logs stay in «Карты на приборах».
  - **What talks to what** (`shared/woc_ctl.js`, `shared/page_map.js`, `docs/CONTROL.md`): Cat Clusters stays MIT and
    takes nothing of Maps on cluster (GPL) but the facts of its protocol, in our own words. Its render's `ctl.sock` has
    one owner: Cat Clusters holds it only while «Карта» is on top and the screen is seen, and lets go within a second of
    leaving; while Maps on cluster's own page holds it, the answer is "busy" and Cat Clusters tries again after 1 s, then
    every 5 s, writing nothing. patchd's `patch.sock` is held while «Карта» or «Карта › Ещё» is seen; when the main
    screen comes into view and patchd's last status is over 5 minutes old, a short look (connect, its first status,
    close). While `ctl.sock` is ours its last line is the render's status however old (the render sends its owner only
    changes): before, «Карта» dropped it 10 s after the last change and said «не запущена». `status.json` is read once a
    second by waze.js alone; the render writes it only when its line changes, so a steady line (idle with no phone
    stream, not supported) now counts while the file is there (its folder goes when the render's service stops), and
    only a «showing» line over 10 s old counts as none: an idle render no longer reads as «не запущены «Карты на
    приборах»» after 10 s, on the card and in the status line. `activation-pending` with the boot id at most once in
    5 s. With the screen hidden: no connection, no timer. `requires` is unchanged: without Maps on cluster the card says
    «не установлена» and the status line «не установлены «Карты на приборах»», and nothing else changes.
  - **The safety rules of the CarPlay patch** (what patchd may get from Cat Clusters): `apply` (always `"mode":"avb"`,
    without it the map stops; `"view":"map"` over a saved wide or classic view), `revert`, `reboot`, the five map saves
    (no `profile`), `carplay-restart`, and `status` only on «Обновить состояние». Never Android Auto, capture, profile,
    logs or anything that runs `systemctl`; never by itself, on a timer or on a change of state: one press, one line. A
    map setting is a pair, the render's line then patchd's (the render applies it, patchd keeps it for the render's next
    start), and not a byte to either unless both sockets are ours and no driver has own settings; patchd's `ok: false`
    puts the render back to the settings patchd keeps (only what differs). A refusal is shown as it came (our words,
    patchd's reason small under them) and never sent again by itself; an answer goes after 30 s, when the views are
    left, or when patchd's next status makes it moot. «Включить карту» only while patchd runs nothing, nothing waits
    for an iDrive restart and no conflict it cannot pass stands (built in, not supported), with the patch off, out of
    date, taken off by you, or taken off by boot recovery. patchd turns the patch on or off by restarting CarPlay at
    once where it can, so «Включить карту», «Обновить карту» and «Выключить карту» are parked only and ask first, with
    the CarPlay restart's warning (screen dark 15-20 s, a call may drop); stricter than the plan, which had no such
    rule for them. «Перезапустить iDrive» asks first; only while a change waits for it, past patchd's own 10 minutes,
    parked. `apply`, `revert` and `reboot` go once a press: the same is not sent again before patchd's next status or
    its refusal.
  - **«Вернуть карту на HUD» / «Перезапустить CarPlay»** (Maps on cluster 0.17's `carplay-restart`): patchd restarts
    CarPlay by itself, with the same kill and start as its apply (never a `systemctl restart` or `stop`, the head unit
    stays up), and the phone's map that the render dropped comes back. Only while patchd may restart CarPlay on this car
    (`possible`), its 2 minutes since the last one have passed and some of its 5 a head-unit start are left, nothing
    runs or waits, the patch is on, no demo plays, and the car is parked: its own speed (Vehicle2, read every second
    while a «Карта» view is open: a car standing still sends none by itself) no older than 2 s and under 1 km/h, the
    lever in P when the car tells it, else no gear in and standing still at least 5 s, counted only from what the open
    view saw (a stop seen before the views were left, or before a gap in the samples, counts for nothing). A question
    first («Перезапустить CarPlay?»: the CarPlay screen dark for 15-20 s, a call through CarPlay may leave the car's
    speakers or drop, parked only), and every rule again on «Перезапустить». The request says `lever` "P" (or null when
    the car does not tell it), `speed_kmh` 0 and `call` null: Cat Clusters cannot see a call, and patchd believes what
    it is told. Then «Перезапускаю CarPlay…», «CarPlay перезапущен, ждём карту…», «Карта вернулась» (the HUD map shown
    again within 60 s) or «Карта не вернулась: выключите и включите машину»; no answer in 5 s: «нет ответа от «Карт на
    приборах»», not asked again (the button off until patchd says something, a minute at most; a first answer that comes
    later is still taken; when «Карта» was left during the restart, patchd's status at the next look says how it ended;
    an end shows 10 min at most). Each refusal in a few words: «можно снова через N с», «больше нельзя до перезапуска
    iDrive» (patchd's 5 a start: the car's sleep does not end a start), «здесь CarPlay отдельно не перезапустить: нужен
    перезапуск iDrive», «сначала перезапустите iDrive», «поставьте рычаг в P» and the rest, and the button stays off
    under it until patchd says more. Why the button is off, each in its words: «машина едет», «рычаг не в P», «стоим,
    ещё N с», «нет скорости машины», «идёт демо». The log: `map: carplay-restart asked (lever P|unknown, 0 km/h)`, a
    line for each answer, and a line each time the button turns on or off (`map: the CarPlay restart button off
    (moving)`) while «Карта» is open; never a position.
  - **Maps on cluster 0.17 or 0.16.10:** the button needs **0.17** (patchd's status field `carplay_restart`). With 0.16.10
    the rest works; where the button would be, «Обновите «Карты на приборах» или переподключите телефон», and «Карта ›
    Ещё» says «нужна новая версия «Карт на приборах»».
  - **Words:** 0.29.1's «карта телефона потеряна — переподключите телефон», word for word the old app's, is now «пропала
    карта телефона: переподключите телефон» (and its English twin, on the developer line, our own too), and the HUD
    slot probe's «нет связи с Cluster renderer» is «Cluster renderer не на связи» (its English as well). Every line of
    «Карта», Russian and English, is our own: map_check compares both with the old app's Russian texts and English keys,
    case and punctuation aside, when given its folder (`MAPS_APP_DIR`; the step is skipped without it): no phrase of
    three words or more in common but «Только карта (авто)», a name from the owner's own plan.
  - **Bench:** `bench/fake-waze.js --patch` stands in for patchd 0.17 (logs every line it gets, answers as 0.17 does,
    written from the protocol in `docs/CONTROL.md`, not from patchd's code); the Studio's scenario `map_lost` (`hud_why`
    `stream_lost`).
  - **Checks:** new `tools/map_check.js` (213: both sockets and their timers on a virtual clock, the bytes of every
    command, the rules for each state of patchd, «стоим» on the car's samples, the restart's steps and words, a late
    answer, an end read after the view was away; its licence step is skipped without the old app's folder,
    `MAPS_APP_DIR`), `tools/page_check.js` 399 → 405 (both views in en and ru at both HUD sizes, 47 states, crowded ones
    held to the page's bottom), `tools/es2017_check.js` 273 → 282; all suites on Node 20 and in Node 8.16.2. Outside the
    repo, woc_ctl.js against the real patchd of Maps on cluster 0.17 (run with its own test's stand-ins, on Node 20 and
    8.16.2) and a render stand-in built from the fork's protocol notes: every line to either, byte for byte as planned,
    and every answer of patchd's read as it comes.
  - **Known:** Maps on cluster's refusal «после перезапуска карты не будет: перезапустите iDrive» (`not-armed`) comes
    with no iDrive button, as nothing waits for an iDrive restart that patchd's reboot would take.
  - **Still to check in the car:** woc's log saying `control: owner connected` on opening «Карта» and `owner disconnected`
    within a second of leaving; at most one `second connection refused (busy)` per switch to the old app and back; the
    map settings kept over «Перезапустить iDrive»; «Карта › Ещё» saying «Перезапуск CarPlay: можно» on the F40 and
    «Перезапустить CarPlay» in P bringing CarPlay and the HUD map back in about 20 s (patchd's log: who asked, done,
    4 left); a real lost map (an install of Maps on cluster 0.17 during a CarPlay session) and «Вернуть карту на HUD»;
    parked in D with the brake held, the button off with «рычаг не в P»; on the move, only from our log after the drive
    (`map: the CarPlay restart button off (moving)` lines while «Карта» was open: nobody reads the screen while
    driving); whether the F40 tells the lever and how its speed reads at a standstill; what a call through CarPlay does
    during the restart.

- **Receiver 0.31.1: the trip report takes the car's own 0-100 and 80-120.** The runs Cat Clusters 0.31 lists in each
  segment (`meta.runs`) are taken as the car timed them, come first for the records and are marked «машина» in the
  message and on the pages (`0–100 4,9 с (машина, рекорд)`). Older apps' trips and a broken list are searched with the
  car's own timer (`shared/runs.js`, now in the image), never counting a run twice. Reports of 0.31.0 are made again
  once, quietly, oldest first and before any newer trip, so no trip is judged against their old estimates. Server side
  only (`server/`, `tools/`).

- **Cat Clusters 0.31.0: 0-100 and 80-120 timed on every drive, a signal probe for the test drive, the settings kept
  safe.**
  - **Runs timed by themselves** (`shared/runs.js`): no button and no theme needed. One timer for the whole app (both
    displays read it), on the car's own speed samples, each stamped by the monotonic clock as it arrives: the wall
    clock can jump mid-drive (GPS, iDrive) without touching a time. **0-100** from standing: stand at least 1 s, the
    clock starts where the car passes 1 km/h (worked out between two samples; when the speed comes again after a
    silence or out of the wheel sensors' dead zone, back along the next samples; a 0 right before 2 km/h or more counts
    as that dead zone even when the speed comes many times a second). **80-120** rolling, from under 80.
    One launch gives both. A run stops when the speed falls 3 km/h under its top, after 20 s, after half a second with
    no sample (a sleep of the head unit is one), on a missing value, or when a launch's first samples were lost and its
    start cannot be found; quicker than 3.0 s (0-100) or 1.5 s (80-120) is
    a signal fault and is not kept. A run is «ok» at 8 samples a second and more with no gap over 250 ms, else
    «неточно». With the units on US, 0-60 mph too (the card and Drag; never in the recorder).
  - **Best times by drive mode** (SPORT, COMFORT, ECO PRO, other): only «ok» runs no slower than 12 s (0-100, 0-60 mph)
    or 10 s (80-120). One file for both displays, `data/runs.json` (with the last 20 runs), written with a temporary
    file, fsync and a rename. The old Drag bests (`data/panel/runs.json`, `data/hud/runs.json`) show as the best until
    you set one of your own; they are left in place, so 0.30 still finds them.
  - **A card for 6 s after a run** (a newer run replaces it). In every cluster theme it is the warnings box's own note:
    «РАЗГОН 0-100» (or «80-120», «0-60 MPH»), «4,93 с», and «Рекорд в SPORT · было 5,02 с», «Первый замер в SPORT»,
    «Лучший в SPORT: 4,81 с» or «Неточно: скорость приходит редко». The box turns green for a new best; for another run
    its frame takes the theme's colour and its header a light grey (never a warning's amber nor the record's green), its
    amber again after. Only with «Предупреждения BMW внутри темы» on (one box, one switch), after any BMW warning and
    the demos; the tyre card waits for it and then shows its full 8 s. On the HUD's Daily (480x240) the line
    `0-100 4.93 · NEW BEST` (green), `· FIRST`, `· BEST 4.81` or `· LOW RATE` takes the arrival's place for 6 s. Only
    quick runs get a card (12 s and under for 0-100, 10 s for 80-120); every finished run still goes to the log and the
    recorder.
  - **Drag** reads the same timer: READY after standing 1 s, GO with the clock running (one decimal), DONE with the
    time (two); the best is the quickest of every drive mode; the peak boost starts again at each 0-100 (0-60 mph).
    Before, each display timed its own from its 50 ms tick, armed after half a second.
  - **The trip recorder** puts each finished 0-100 and 80-120 into the next segment's meta (`runs`, at most 8 a
    segment); the receiver keeps them in the stored segment and an older receiver ignores the field. The log has a
    `sig run …` line for each run, `sig run aborted …` for one stopped past half the way (a city's lights never write
    one) and `sig run dropped …` for a signal fault.
  - **Signal probe for the test drive** (`shared/sig_probe.js`): what the car really sends for the drive modes, the
    indicators, Auto Hold and the parking brake, cruise and ACC, full load and kickdown, the g sensors, and how often
    speed, g and torque come, as `sig …` lines in the log (limits per field, at most 64 KB a run of the app and 800
    bytes a minute) and a summary at the end of each drive. Seven new fields in app.json (FES drive dynamics, strategy,
    display and DSC button, CDS2 yaw rate and indicators, Vehicle2 standstill functions; a field the car's config lacks
    is not watched and the build leaves it out). Two new interfaces, `de.bmw.body.Light` (the indicators) and
    `de.bmw.chassis.VehicleStabilizationManagement` (Auto Hold), are `_optional` and watched lazily: 15 s after the
    start and after every other watch has settled. If their start does not finish within 30 s, the app says so and
    leaves them out on the next starts (`data/.sig-newwatch`) until «Проверить снова» or a new version; when that file
    cannot be written (data/ full or read-only), they are left out of that start too. No position in
    the log: of nav's lanes only their number.
  - **«Подробности для разработчика» in two tabs:** «Общее» (as before, plus the Signals, Runs and Settings lines) and
    «Сигналы»: 23 rows with how many times each came (from a million on as `1.2M`) and its last value, or
    «нет в машине», «ждёт», «пропущено: зависло в прошлый раз», «зависло»; «Проверить снова» when Light or Auto Hold
    hung, now or on an earlier start. Redrawn every second while open.
  - **Settings kept safe** (the kit's settings store): every write goes through `settings.json.tmp`, fsync and a
    rename, so a power cut leaves the old file or the new one, never half. `settings.json.bak` is the last good copy
    (at the start, and after a change at most every 10 minutes). A `settings.json` that is gone or torn comes back from
    the copy (the torn one kept as `settings.json.torn`), and «Общее» says so; with no good copy the defaults hold and
    the file is not overwritten until you change a setting. The bench's fresh start removes the copy too.
  - app.json `config.engine`, what the torque and power % count from when the settings have no value, is the F40
    M135i's 450 Nm and 225 kW (was the X3 M40i's 500 / 285); the settings' own defaults stay (the F40 question sets
    them).
  - **Checks:** new `tools/runs_check.js` (44: the timer on synthetic drives at 5-50 Hz, bursts, silences, the dead
    zone sent on change and periodically, a launch's first samples lost, sleeps, the wall clock moved, bests,
    runs.json, the card's words), `tools/sig_check.js` (147: every `sig` line, the limits, full load, rates, the g
    check, the lazy group and its breaker, a breaker that cannot be written, app.json and the build) and
    `kit/tools/test_settings.js` (22: the store over torn, empty and missing files, a full disk, the order tmp, write,
    fsync, close, rename); `tools/page_check.js` 367 → 399, `tools/alerts_check.js` 175 → 185, `tools/rec_check.js`
    332 → 344, `tools/receiver_check.js` 292 → 294, `tools/hud_fit_check.js` 102 → 109, `tools/speed_check.js` 61 → 66,
    `tools/es2017_check.js` 257 → 273, `tools/rec_e2e_check.js` 54 → 57. The integration's own: a 0-100 through the
    real hub, timer, recorder and receiver (its meta as the car's log line says it); the kit's store restoring a torn
    file on the page; both real engines and the probe on one drive (one summary); the run card and the tyre card in
    one drive; a 23-minute test drive through main.js with both engines, the timer and the probe. On Node 20 and in
    Node 8.16.2. Not yet checked on a car: how often the F40 sends its speed and how it behaves at a standstill, the
    wheel sensors' dead zone, Light and Auto Hold (VSM), the new FES fields, CDS2 `statusIndicate`, Vehicle2
    `statusStandstillFunctions`, ACC, how often torque comes, the sign of the g sensors, the box's colours on the car's
    cluster-render, `settings.json` restored on the car's flash.

- **Receiver 0.31.0: cameras from open sources, a report of every trip, Telegram.** Server side only (`server/`,
  `shared/cams_pack.js`, `tools/`); the car app does not change, and reads the camera packs from Cat Clusters 0.35 on.
  - **Cameras** (`server/cams/`, `server/CAMS.md`): a new container, `cams`, from the same image, outbound https only,
    seeing only `data/cams`. It collects speed cameras, red-light cameras and average-speed sections from
    OpenStreetMap through Overpass (five mirrors in turn, one request at a time, pauses between them, the last good
    answer kept per source and country) and from official open lists: Poland (GITD CANARD, CC0), France (data.gouv,
    Licence Ouverte 2.0), Norway (NVDB, NLOD), Luxembourg, Brussels, South Tyrol's mobile checks of the day (CC0) and
    Finland's camera signs as zones (CC BY 4.0). Serbia also gets unofficial average-speed sections between the toll
    plazas of its four motorway corridors (OSM plazas; the corridors after the press of July 2025). Never Waze, Google,
    SCDB or other closed bases. Serbia every night between 03:00 and 05:00 `RECV_TZ`, its neighbours every 3 days,
    the rest of Europe and the official lists weekly. Sources are merged by place, family and direction (two cameras
    facing each other stay two), with a confidence per record; a source or a country that suddenly shrinks is held
    until the owner accepts it. Each country has a mode, by default from the legality survey: warn (Serbia and most
    neighbours), zone only (France, Monaco: no exact place in the car), off (Germany, Switzerland, Turkey, Bosnia and
    North Macedonia while their law is unclear, ...: no data of theirs in the car at all); Norway without mobile zones.
  - **Packs for the car** (`shared/cams_pack.js`, ES2017, runs on Node 8): column JSON in gzip per country, `balkans`
    and `europe`, with a serial and an ETag (`GET /api/v1/cams/index`, `GET /api/v1/cams?set=...`, 304 when nothing
    changed), the attribution of every source in the pack. `POST /api/v1/cams/marks` keeps the driver's «здесь
    камера» / «камеры нет» / «мобильный пост» for the owner to accept or reject (from Cat Clusters 0.36 on).
  - **Page «Камеры»** (`/cams`): the builder's state, the countries with their mode, mobile zones and collecting, the
    sources with their licences, held shrinks, the car's marks, own records (Belgrade's cameras, the press's
    «суперрадары»), hidden cameras, the packs.
  - **Trip reports** (`server/lib/report_*.js`, `server/REPORTS.md`): once a trip's last segment is in (or after
    `RECV_REPORT_WAIT_H` hours, 6 by default), the receiver finds the 0-100 and 80-120 runs by itself (with gear,
    outside and oil temperature, drive mode; «неточно» below 8 Hz), the temperatures, the tyres (a wheel lower than
    its axle partner three trips in a row, a wheel losing pressure in a trip) and warns only when something is wrong
    (oil, coolant or gearbox hot, high revs on cold oil). A block «Отчёт» on the trip page and a page «Рекорды».
  - **Telegram** (`server/tg/`): a new container, `tg`, outbound to api.telegram.org only, seeing only `data/tg`, the
    only one that reads `RECV_TG_TOKEN`. Bound on the page «Telegram» with an 8-digit code (`/start <code>`); one
    plain message per trip (no coordinates, no link preview), silent when the car was offline over an hour; `/status`
    and `/last`; only the bound chat gets answers. Empty token: off, not one request.
  - **Deployment:** four containers (`receiver`, `cams`, `tg`, `caddy`); the helpers get no `.env`, only their own
    settings and folder (`cams` gets `data/cams/in` read-only), and the receiver's `RECV_TG_TOKEN` is set empty, so
    the bot's token is only in `tg`. Before `docker compose up -d --build`: `mkdir -p data/cams/in data/tg && sudo
    chown -R 1000:1000 data` (README «Обновление»). A VPS needs 1 GB of memory now, or 512 MB with a 1 GB swap file
    (README «Быстрый старт»). New settings: `RECV_CAMS`, `RECV_CAMS_OVERPASS`, `RECV_REPORT_WAIT_H`, `RECV_TG_TOKEN`.
    `server/NOTICE` names every data source and its licence.
  - **After the reviews of 17.12.2026:** a camera with maxspeed relations from both sides (all of Croatia's import,
    much of Slovenia) is both ways, not one; a camera on a node tagged `enforcement=traffic_signals` is a red-light
    camera; average-speed «sections» of a few metres and gantry corridors are not sections; Norway's sections in
    several parts (Lærdalstunnelen, Bømlafjord) and in pieces (Eiksund) are taken whole; a camera of a crossing street
    no longer vanishes into a section starting there; Luxembourg's and Brussels' official points meet their OSM twins
    (75 m, 40 m); France's zone circles never centre on the camera; South Tyrol's day list is never held as a
    «shrink»; 80–120 counts from the last crossing of 80 (holding 80 first no longer adds seconds). The builder
    survives what used to kill it (answers over 24 MiB or too dense for its heap are refused), never retries a job
    that killed it more than once an hour, keeps its bases on disk (heap 10 MB after a pass instead of 40), keeps its
    pulse during long jobs and takes the owner's changes between tries, runs Serbia when its window opens even mid-pass
    and keeps the window's minute across restarts. The receiver caps what it reads from the builder at 1-2 MiB. The
    Telegram bridge is «on, connecting» while Telegram is out of reach, and messages wait instead of being skipped.
  - **Checks:** `tools/cams_check.js` (countries and modes, the pack format and its sizes, OSM rules, every adapter on
    real trimmed samples of 16.12.2026, merging, the shrink guard, mirrors and schedule against fake servers, the API,
    the page, one writer per file, privacy, crashes and memory in child processes under the container's heap),
    `tools/report_check.js` (runs to 2 ms on synthetic 10 Hz data, reports
    through the real receiver, tyres, warnings, the queue, the bridge against a fake Bot API, the token in no log or
    file, a 3 h trip under a 40 MB heap), `tools/receiver_check.js` §15 (the four services of both compose files, the
    six COPY lines, what the build context and the image hold). All offline. Not yet run on the VPS.

## Dec 16 2026

- **Cat Clusters 0.30.0: the car's own time, fewer settings, one drive in THIS TRIP, Serbian letters, a warm-up line,
  the arrival time, the map dimmed at night, the tyres by colour.**
  - **The time comes from the car** (`shared/car_clock.js`): the clock in every theme and HUD layout, the night colours,
    the holidays, the recorder's `tz_min` and the page's times follow the time the instrument cluster shows (KombiIF
    `statusShowTimeDate`), which has iDrive's own time zone and summer time. The head unit's own clock is UTC and has no
    zone (issues #6, #8), so the «Часовой пояс» setting is gone. A zone set by hand before keeps working until the car's
    time agrees with it, then the car's leads for good; while they differ, «Машина и единицы» shows «Часы машины 13:57 ·
    взять их». The last good offset is kept with the car's zone (`data/clock.json`); once summer time has come or gone
    since, it counts as unknown until the car speaks. With neither the car's time nor a kept one the clocks show
    `--:--` and the page «Часы: ждём машину»: never a wrong hour. Sunset is worked out at the middle of the car's time
    zone (of two with the same offset the one with summer time, unless the car's own history rules it out), so summer's
    UTC+2 is still Central Europe and Eastern Europe is its own; after «взять их» the sun follows the car's zone, not the
    one set by hand; with no time known at all there is no night (the night colours and «Карта ночью» stay as by
    day). `config.utcOffsetMinutes` is gone from app.json; the bench feeds the Mac's local time. Seen on the F40 in the Dec 13-14 logs: UTC+1, the same as CarPlay's arrival time.
  - **Fewer settings:** gone is the time zone (above). Hidden from BMW's settings list and the page, kept for other
    cars: Temperature, Pressure and Power units (one «Единицы» row now names the whole set, «км/ч, °C, бар, кВт» or
    «mph, °F, psi, л. с.»; a different choice saved before, such as the UK's mph with °C and psi or km/h with hp, is
    kept and still used, and the row shows it), Cluster In Hybrid and In Electric (an F40 has no plug-in hybrid modes;
    More › «Темы по режимам» still shows them once a car sends one), Leave room for the driver camera (an F40 has no
    driver camera) and Demo data (a bench tool: its row on «Демо» is gone, so a saved On or Auto goes back to Off once
    with this update). An old time zone in `settings.json` is ignored and stays in the file, so 0.29.1 still finds it.
    «Машина и единицы» keeps «Единицы» and «Часы» on the right; its tile reads «км/ч · бак 50 л», no zone.
  - **THIS TRIP is one drive** (`shared/vehicle_state.js` DriveSpan): the app lives through the head unit's sleeps, so
    THIS TRIP added up the day's drives. A drive is now what the trip recorder calls one: it starts when the car is on
    and ready (vehicle state 7, 8 or 10) or the engine turns or the car rolls, and ends when the car is switched off,
    when the head unit sleeps, or after 2 minutes without any of that (10 minutes with the lever in D, R, N or M: an
    auto stop). Its numbers stay until the next drive starts. BMW's own trip computer is not used: the app doesn't
    receive it, the F40 hasn't shown it and it counts whole km. The G-meter's «Рекорды этой поездки» start again with
    each drive too (Сбросить stays). Restarting the app mid-drive still starts a new one, as the recorder does.
  - **Serbian letters in songs** (`shared/hud.js` `mediaText`, `shared/hud_text.js`, `tools/bake_fonts.py`): «Đorđe
    Balašević» showed as «ore Balasevic». The music fonts now have Đ đ Š š Č č Ć ć Ž ž (and Ђ Ј Љ Њ Ћ Џ in Track's),
    with the rest of Latin-1, Latin Extended-A and Ș ș Ț ț where the typeface has them. A letter a font lacks turns into
    its base letter (Ł as L, Đ as D in Vector's Barlow), never into nothing or a gap; a letter from further away
    shows as its base letter (ơ as o, ỹ as y) or «?» (ə, Greek), only emoji and symbols are left out. Seven fonts
    re-baked (`--only`);
    Vector's music rows are 1-3 px taller (cluster and HUD). Russian on Vector, which showed nothing, now shows in Latin
    letters.
  - **Warm-up line** (Track): while the engine is cold, the bottom strip reads `WARM-UP · OIL 54° · GEARBOX 22°` in the
    oil's own colour (blue under 60 °C, yellow from 60 °C as the OIL cell; the oil alone while the gearbox doesn't
    answer), also with the map window open, in the small header font right of BMW's seat-belt light (which BMW draws
    over the strip: under it `WARM` read `ARM`); once the oil is at 80 °C and the
    gearbox at 50 °C, `WARM` for 5 s, once a drive. It takes the place of the «COLD · SHIFT» note by the gear. Leave
    BMW's bottom strip clear hides it with the strip. The gearbox oil cell is blue under 50 °C (was 60). A hot gearbox
    (over 120 °C), rear axle drive (over 100 °C) or charge air (over 60 °C) is red in its cell always, «Температуры —
    только когда важно» or not. The cold shift point follows the engine's own limit (`rPMEngineMaximumAllowed`) once the
    engine has shown, while driving, that it lowers it when cold (kept in `engine_max.json` in `data/panel/` and
    `data/hud/`), and only while that limit is lowered now; otherwise it can only lower the old guess (a cold engine
    whose limit stays at its warm maximum keeps the guess), and without one the guess stays (`shared/shift_score.js`,
    `shared/smart_temps.js`).
  - **Arrival time** (`shared/nav.js`): while a route runs in BMW's navigation or CarPlay, the header of Track's map
    window reads `ARRIVE 18:42 · 23 MIN · 12 KM` (`MAP` without a route), from the car's own
    `Guidance.finalDestinationInfo` (seen in the Dec 13-14 logs). The hour is checked against the car's clock; when it
    doesn't fit, ARRIVE is left out. HUD Daily (480x240) shows as much of the same text as fits over the directions,
    whole parts from the end (`ARRIVE 18:42 · 23 MIN`; the hour is never cut, and ARRIVE tells it from the clock above;
    a text widget's new `"dropTail"`). Only the value's member names go to the log, never where you are going.
  - **«Карта ночью»** (More › «Вид приборов», under «Карта в теме»; 100 %, 80 % or 60 %, 100 by default): at night
    (sunset as for the night colours, whatever «Ночью темнее» says) the app lays a dark layer over the map window in
    Track, GT3, M, M view, Sport and Vector. Maps on cluster itself is not changed. It needs cluster-render's hosting
    from layers: the older drawing path doesn't promise the order of layers, so there it may not dim (nothing else
    changes).
  - **Tyres by colour** (Track, `shared/tyres.js`): each wheel's pressure turns amber from 0.15 bar under BMW's own
    target (TPMS `statusTargetTyrePressure`) and red from 0.3; a tyre that is low only because it is cold stays white;
    at night the amber dims with the theme (a lasting reading, not a passing warning).
    Once a drive, after its first minute and before its tenth, a card for 8 s: «ШИНЫ», «Давление ниже нормы», «Передняя
    левая: 2,1 из 2,5 бар» (the worst wheel), after any BMW warning and the demos. No target from the car: as before,
    white and no card.
  - **Checks:** `tools/page_check.js` 345 → 367 (the settings gone and hidden, old values in settings.json, a mixed
    units choice kept, demo data back to off once, «Единицы», the clock line and its button, «Карта ночью»),
    `tools/rec_check.js` 291 → 332 (the car's time: offsets, refusals, the hand-set zone, clock.json and a kept offset
    after the clocks change, the sun's place and its zone; DriveSpan against the recorder on the same drives),
    `tools/speed_check.js` 47 → 61 (THIS TRIP, `--:--`, the HUD's arrival as drawn), `tools/media_check.js` 46 → 61,
    `tools/sensor_poll_check.js` 122 → 185, `tools/nav_check.js` 132 → 199 (no text under BMW's seat-belt light, no
    night without a time), `tools/alerts_check.js` 158 → 175, `tools/hud_fit_check.js` 97 → 102,
    `tools/es2017_check.js` 249 → 257, `tools/rec_e2e_check.js` 53 → 54; the integration's own: the real drive and the
    warm-up line over a night's sleep, the arrival and the map's night by the car's clock, the tyre card on two real
    drives. On Node 20 and in Node 8.16.2. Not yet checked on a car: how often the cluster sends its time (and after a
    sleep), the target tyre pressure and the engine's own limit on an F40, the distance in `finalDestinationInfo`, the
    map's dark layer on the car's cluster-render, the car's units line in the log.

- **Cat Clusters 0.29.1: the phone's map lost, said as such.** When Maps on cluster restarts in the middle of the
  phone's stream (an update installed while CarPlay is connected), it misses the one keyframe the phone sends when the
  stream starts and decodes nothing until the phone reconnects; its status then says "Stream lost". The page said «ждёт
  карту с телефона», as if the map would come by itself:
  - **Map in the theme** (`shared/waze.js`): a status whose `reason` starts with "Stream lost" is the new state
    `streamLost`, shown as a problem: «карта телефона потеряна — переподключите телефон» on the main screen and the
    map's tile («Всё работает, кроме карты: …»); "Phone's map lost — reconnect the phone" in the developer details.
    Every other state and reason is said as before.
  - **Developer details** (`shared/page_checks.js`): the Waze line adds the HUD map as Maps on cluster's status gives
    it, `· HUD map: <hud_state> <hud_why> (<hud_reason>)`. `hud_why` and `hud_reason` come from Maps on cluster
    0.16.10, which names there why its map is not on the HUD (`stream_lost`, `off`, `slot_stock`, ...); with 0.16.9
    only the state shows. Cat Clusters only passes it on: the owner's words for it are in «Карты на приборах» › «Ещё».
  - Maps on cluster 0.16.10 also frames its copy of the centre screen for Google's 3D view (the free map's part 88 px
    lower, the car and its street label inside). Track's window and the part's shape stay, so nothing changes here.
  - **Checks:** `tools/nav_check.js` (the status file's reason and HUD fields: streamLost for "Stream lost" only, never
    for frozen, error or showing; strings only, cut short; none from an older file); `tools/page_check.js` (every code
    waze.js gives has its own word; the night's status on the main screen in Russian and English and in the developer
    details; a 0.16.9 status, one without the HUD fields, none). Not yet checked on a car.

## Dec 15 2026

- **Cat Clusters 0.29.0: «Самописец», a trip recorder (off by default), and the receiver for your own server.** The
  car's sensors and position for every drive, kept on the flash and sent to a server the owner runs:
  - **What it records** (`shared/recorder.js`, `shared/rec_signals.js`): about ten rows a second while a trip is open,
    62 columns (`shared/rec_format.js`): speed, rpm, G, boost from the sport display and from the engine unit in two
    columns, torque, gear, lever, gearbox program, drive mode, the vehicle state, temperatures, fuel, range, the
    odometer, gearbox oil, the xDrive split, the tyres, the engine unit's values (oil pressure, boost target, intake,
    charge air, exhaust, battery, ...) and the car's position from Positioning and GPSData. Each cell holds the last
    valid value; a `fresh` mask says which arrived since the row before. The rows come from a 100 ms beat planned by
    the monotonic clock, so a loop kept busy by the displays (Node 8 re-arms a `setInterval` from its late firing)
    still gives ten a second. The engine unit is asked only through the one poller the displays already use (one
    request at a time, boost first), only while the engine runs, and only on the steps a theme's readouts leave: what
    a theme shows keeps the pace it has with the recorder off, at a trip's start too (a theme that keeps the link busy
    leaves the recorder's engine-unit columns empty). The two
    GPS interfaces are new optional ones in app.json, watched only while the recorder is on and only after the
    displays' own subscriptions have settled, so a GPS that never answers cannot hold up their subscriptions; it would
    still hold the native steps queued after it (the engine-unit requests, nav, the warnings watch) until the app
    restarts, so the developer details say so after 30 s and the next start leaves the GPS out (`data/rec/.newwatch`;
    switching recording off and on, or a new version, tries it again).
  - **Trips and files:** a trip opens with the vehicle state or a fresh rpm or speed, and ends at a switch-off state,
    after 120 s with the car off (10 min while the lever stays in D, R, N or M: an auto start/stop halt keeps one trip),
    a few seconds after the dashboard's interfaces go at a switch-off, at a sleep, when the recorder is turned off or
    the app exits (written at once). Turned on again, nothing held from before is trusted: the values with a getter
    are read again, and those the car only notifies on change (gear, lever, gearbox program, allowed revs, outside
    temperature, vehicle state) come back as last notified when that was since the last sleep and their interface is
    there (kept even while recording is off); after a sleep the getters are read again too.
    One gzip CSV a minute in `data/rec`, written atomically; a 32 MiB ring (the oldest unsent minutes go first and are
    counted; after a moment of a full flash the ring shrinks, and grows back 10 minutes later), app.json `maxDiskUsage`
    64 MiB. Times are UTC once the head unit's clock is set; a sleep is told from a clock set by `/proc/uptime`. The
    car id comes from the head unit's machine id when the app can read it, so it then stays the same after a wipe.
  - **Upload** (`shared/rec_upload.js`): app.json `"internet": true` becomes `mguInternet` in the package (build.py),
    so the Store lets the app out through mgu-uplink. HTTPS only, checked against ISRG Root X1 (`shared/rec_roots.js`,
    Let's Encrypt; the name checked so that Let's Encrypt's certificates without a subject pass Node 8 too), only once
    the clock is set; one file per request, deleted after the server took it; 8 MiB a
    minute at most; after an error 5 s doubling to 5 min, a server's Retry-After lengthening that wait, never
    shortening it; a small `/healthz` request at least every minute during a trip so a phone's hotspot keeps the car;
    after a trip, at most every 6 hours, the app's log (with the key taken out). The page shows the state in Russian
    (no internet, hotspot not found, not routed, waiting for the clock, the server's errors...).
  - **Pairing:** the server's address is typed once, parked, in iDrive's own keyboard (`kit/runtime/speller.js`,
    `ctx.spell`, our own code from the protocol; a keyboard that opens only after the 10 s wait is closed again). The car makes a key and shows a 6-digit code; the owner opens
    pairing on the server's `/cars` page and presses «Принять» next to the same code. «Подключить заново» gets a new
    code after the server refused the car.
  - **The page:** «Ещё › Самописец», a new tile after «Демо» (the 10th; the grid is now full at 12): left ЗАПИСЬ (the
    switch «Записывать поездки», the state, what is on the flash, warnings), right ОТПРАВКА (the server, the upload's
    state, the pairing code or why there is none yet, «Отправить сейчас» / «Подключить заново»), «Стереть всё». The
    developer details get one line about it.
  - **The receiver** (`server/`, Node 24 in Docker, no npm packages): `compose.yaml` with Caddy and Let's Encrypt, or
    `compose.proxy.yaml` behind a proxy you already have. A Russian page with no scripts: the trips, each with its
    numbers, charts and the GPS track, CSV (also for Excel) and GPX downloads; pairing and keys on `/cars` (one waiting
    pairing per address). Keys are kept hashed; the log keeps only listed fields; HSTS on every answer; the image holds
    only what runs; with `RECV_ON_FULL=prune`, a trip folder it cannot delete gives a 500 and never leaves the car
    locked out (429) after it. `server/README.md` has a quick start in Russian.
  - **Privacy:** off by default, and nothing leaves the car until a server is set. No position, place name, key or
    server address goes into the app's log (which also goes to BMW's DLT), the page or the upload's log lines.
  - **Not yet checked on a car:** whether the Store installs it with 64 MiB and the internet flag (else 0.28.0 stays);
    whether the F40 gives the app Positioning and GPSData at all, and their members; the vehicle state's values; the
    engine unit's identifiers and scalings; the sport display's boost on a car set to psi; the iDrive keyboard; whether
    the app can read mgu-uplink's lease; whether the app can read `/etc/machine-id` (else a wipe gives a new car id);
    the car's Node 8.16.2 (OpenSSL 1.0.2) against Caddy (run the one-line check in server/README.md on the server
    first); whether the monotonic clock stops in a sleep; the CPU cost. The car-side code has not run on the car yet;
    rec_check, upload_check and es2017_check also pass under node:8.16.2 (OpenSSL 1.0.2s) in Docker, and its TLS
    was tried there against Let's Encrypt's own test sites (the chain to ISRG Root X1 through Root YR, a leaf with
    no subject); the log's shape, rate, `diag link` and `rec cpu` lines are there for the first drive.
  - **Elsewhere:** `shared/hud.js` lets the recorder ask the engine-unit poller (`recHooks`) and logs the diagnostic
    link once a minute; `kit/runtime/dids.js` takes a background want per row (`also`: asked only on a step no shown
    row is due for) and can try units that never answered again, as background steps (`wake`);
    `kit/runtime/car.js` exports `gearOf` and `stageOf`.
  - **Checks:** `tools/rec_check.js` (the format, decoders, trips, the store, the view), `tools/upload_check.js` (the
    upload against a local HTTPS receiver with test certificates, `tools/lib/test_pki.js`), `tools/receiver_check.js`
    (the server, a 3-hour trip under a memory bound), `tools/rec_e2e_check.js` (new: a 3-minute drive from frozen
    SOME/IP structs through the real recorder, store and upload to the real receiver, and the server's CSV and GPX
    against the car's rows), `tools/es2017_check.js` (new: every file the car runs, ES2017 syntax and no library call
    newer than Node 8, with a tokenizer of its own); `tools/page_check.js`, `tools/sensor_poll_check.js` and
    `kit/tools/test_kit_hooks.js` cover the page, the poller and the keyboard.

- **Cat Clusters 0.28.0: the turn sign in Track's map window, the phone's map with its car whole, the HUD experiment
  fixed.** What the F40's drive with Google Maps over CarPlay showed (no turn sign anywhere but inside the copy of the
  centre screen, the phone's map in Track cut at the car, steps 8 and 10 of the HUD experiment refused for nothing):
  - **A turn sign in Track's map window.** While the map window is open, its top-left corner shows the next turn
    (`nav` widget at 712,192, 200x76, `"showWhen": "mapUp"`: the layer only hides and shows, the window still opens
    without a rebuild): the arrow and the distance on a dark plate (`"plate": true`; a white arrow alone did not read
    over the light blue map), never a street, lanes or "then" (`"brief": true`: BMW's own turn brings them, they are
    left out). It shows while a route runs whatever «Подсказки поворотов» says: that is the HUD's setting, the cluster's
    engine does not see it. Nothing while the window is shut, and BMW's event list is not asked
    then. On the window's connection, class overlay, so over the hosted map; one more layer there (7 + 8 + 7 + 8),
    119 KiB of pixel memory. The layout is made by `layouts/make_track.py` (outside this repository) as before.
  - **A second source for the directions** (`shared/nav.js` `fromWoc` / `pick`, `shared/waze.js` `turnNow`): BMW's
    guidance service first, as before (proven with Apple Maps over CarPlay; whether it lists Google Maps' turns on the
    F40 is not known); while it lists none, Maps on cluster's own next turn from its status file (the fields `turn`,
    `turn_exit_deg`, `turn_dist`, `turn_src`, `turn_age_ms` of its Dec 15 render: the turn CarPlay or Android Auto
    hands it, or BMW's route box), only under 3 s old counting the file's own age, never while two phones claim a
    route, the near-turns choice applied on the HUD, a kind it doesn't know as the "follow the route" dot. Its kinds map to the
    HUD's own arrows (keep left / right as a fork, exits off a motorway, roundabouts by their exit angle, driven
    anticlockwise as Maps on cluster draws them, arrivals as the flag); no street names come or go to the log. The
    HUD's nav widget gets it too (the HUD engine reads the cluster engine's file, `wocPeer`). One log line when the
    source changes. An older Maps on cluster without the fields gives none. The page's note under «Подсказки
    поворотов» says so («Сначала от навигации BMW, иначе от «Карт на приборах» (Google Карты). Waze поворотов не
    передаёт.»). Not yet checked on a car.
  - **The phone's map in a low window, scaled** (`shared/hud.js` `_mapHostRect`): Track's 678x288 window showed the
    phone's 1088x480 frame 1:1 (its part 290,66 678x288), and the phone's own arrow (the car, about 535,350) sat on the
    bottom edge, cut. A window whose height at 0.785 fits the frame (Track, M) now shows a part of its own shape at
    0.785, centred across the frame, the car at 75 % of its height: Track 864x367 at 112,75 (the car at 49 % / 75 %),
    M 989x367 at 50,75. GT3, M view, Sport and Vector are exactly as before (their windows already show the car). The
    copy of the centre screen is cropped by Maps on cluster and fills the window whole either way.
  - **The HUD experiment:** a step that ended "slot 0x… shows 0x… (stock)" before anything showed (right after our HUD
    left its slot the slot table still lists a picture there; on the F40 cluster-render took our own scene for BMW's
    and ended steps 8 and 10 without asking the car) is still to do: «Шаг не показан: место ещё занято картинкой» and
    «Повторить шаг» (cluster-render gets its own fix: it waits for our own scene to leave, and says "slot 0x… still
    shows 0x… (hud's own, leaving)" if it has not left within the step's time, read the same way). Every step that ended with nothing on the HUD says «Шаг не
    показан» and why (the car's own "not shown" is still an answer and the run goes on). The test picture has the
    step's number big in each quarter, the quarters green, cyan, yellow and magenta (then the numbers in those colours
    over the clear HUD), so a photo of any part of it, such as the small box of its bottom-left corner one slot showed,
    says which step and which corner it was.
  - **Checks:** `tools/nav_check.js` (new: the mapper for every kind, the distances and ages, the source choice, the
    status file, the nav widget on an engine with the window open and shut, `_mapHostRect` for every theme with a map
    window, Track's nav place, layers and `make_track.py`); `tools/page_check.js` (the new words, a step not shown, the
    place still held, the probe picture); `tools/hud_fit_check.js` (its stub engine has `_wocTurn`).
  - **Bench:** the fake Maps on cluster writes the turn fields (`bench/fake-waze.js`, from `<its folder>/turn.json`),
    `POST /nav {"scenario": "woc" | "woc_roundabout"}` (the studio's «От «Карт»»): CarPlay guiding with BMW's list
    empty and the turn only in Maps on cluster's file; both pages draw a stand-in phone map where cluster-render hosts
    the map (the frame's part stretched over the window, under every layer), so a theme's window shows what the car
    would.

## Dec 14 2026

- **Cat Clusters 0.27.0: BMW's warnings in every cluster theme, six readouts in Track, the F40's own values, the
  CarPlay song, the speed on time.** What the first evening with 0.26.0 on an F40 M135i asked for, and a safety gap
  closed (with any theme but Track the cluster hid BMW's warnings):
  - **Track: six cells on the right.** The right column is a 2 x 3 grid now, in the same place (x 1410..1790, y
    150..656), with its frames in a second boxes layer (`frame_r`, as Dyno's: the main frame holds 12 boxes at most;
    not the `tiles` shader, which brought KOMBI down in 0.14.1). Cells 1-3 are the old three rows, now the left column
    (oil, coolant, boost out of the box), so a pick made before stays where it was; 4-6 are new: intake air, gearbox
    oil and the rear axle drive. Values in `y_val` (a wider one, like a clock, falls back to `small`), a long heading
    in `v_label` (REAR TORQUE LB-FT). 29 layers on 4 connections (6 + 8 + 7 + 8), 16 effect layers (Dyno runs 18),
    pixel memory unchanged at 8.2 MiB; nothing under the hood line, the strip or the gear-letter gap. Once, at the
    first start: a new cell that would show the same sensor as a cell picked before (cell 3 picked to intake: cell 4's
    default) shows what that pick had replaced instead (boost). The layout is made by `layouts/make_track.py`.
  - **No more dots by the temperatures.** The bars under the readouts were 34 small segments with 3 px gaps: with
    nothing lit (a cold engine under the bar's 40 °C, boost at 0, a sensor without a bar) they read as a row of grey
    dots. They are solid now (no gap and a whole number of pixels per step, so no seams either): blue while cold,
    white, red when hot, an empty one a faint line. The fuel bar and the music progress bar the same. A cell's bar
    takes the zones of the sensor the cell shows now (`"zones": "sensor"`, `hud.js` `SLOT_ZONES`: oil, coolant and
    boost up to their warning settings, intake and charge air, gearbox oil, rear axle drive); any other sensor gets one
    plain colour, so a normal 14.3 V, an allowed 6,500 rpm or 13 % of xDrive clutch load is neither red nor "cold"
    blue (they kept the default sensor's colours). Dyno's bars are as before.
  - **The car's own values, read only** (`shared/sensors.js` POLL, `kit/runtime/dids.js` DidPoller, `hud.js`
    `_startDme`): 18 new sensors for any readout cell: gearbox oil temperature (the F40's gearbox is an Aisin, whose
    unit does not know the ZF 8HP identifiers 6000 / DA12 other apps use: EGS 22 403D, 4451, 4092 scaled by the unit's
    variant from 22 F150, then the engine unit's 4650; or the head unit's BasicDataSet once it moves), the rear axle
    drive (the xDrive clutch housing, LMV 0x19 22 4018, from BMW's fault records: may not be readable), torque to the
    rear axle and the xDrive clutch load (LMV), the xDrive split (BasicDataSet, where the car fills it), the engine's
    allowed speed (the head unit's DataPowerTrain2CRC, else DME 22 5544), oil pressure, oil level above the minimum,
    battery voltage, boost target, charge air after the intercooler, exhaust after the catalyst (modelled), coolant at
    the radiator outlet, ignition timing, knock retard, fuel rail pressure, lambda (DME) and brake pressure (DSC). Asked
    only while a readout shows them (nothing while the theme is off: the page's switch, Maps on cluster holding the
    cluster, the car switching off), one request at a time over the cluster engine's link, after boost and one ask per
    0.4 s turn that waits 1 s at most (a silent unit never holds boost from the engine unit), each at its own pace
    (gearbox, rear axle and radiator temperatures and the allowed engine speed every 5 s; charge air, exhaust, battery voltage and xDrive clutch load
    every 2 s; oil and rail pressure, boost target and lambda every second; timing, knock, brake pressure and the torque
    to the rear axle twice a second; oil level once a minute), nothing in demo; a candidate the unit refuses three times
    is dropped, a silent unit is asked once a minute and given up after five, the first answer of each goes to the log
    with its bytes. Identifiers and scalings come from BMW's own unit descriptions, read for facts only
    (`tools/sensor_poll_check.js`), and are not yet checked on a car: a unit that doesn't answer leaves a dash. The
    xDrive split reads REAR SHARE % (and a heading never repeats its unit: LAT G, not LAT G G). The front
    differential has no sensor and the car gives no brake temperatures. `kit/runtime/ecus.js`: 0x19 is LMV xDrive,
    0x38 is CHC chassis (was "VTG xDrive").
  - **The page:** «Датчики в темах» shows Track's six cells ("правый блок, вверху слева" ...) and every new sensor with
    a Russian name; a group with more sensors than rows (engine 13, temperatures 9) goes in pages, the last row «Ещё
    датчики · 1 / 3» and «В начало списка» on the last page, the page with the cell's sensor first; still 30 places a
    view at most.
  - **The F40 question** (T4, «Это BMW M135i (F40)? Подставить бак, шильдик, мотор и отсечку»): yes sets the 50 L
    tank, the M135i badge, the engine's peaks to the M135i's 450 Nm and 225 kW (ADAC) and the cut-off from the default
    7,000 to 6,500 rpm (one you picked stays; BMW gives no B48 figure, so the question asks to check it against the
    stock rev counter). Answered before 0.27.0 it is asked once more while the engine is still the X3's.
  - **Engine peaks as settings:** `engineNm` / `engineKw` (500 Nm / 285 kW, an X3 M40i, by default; app.json
    `config.engine` stays the fallback), what torque and power in % count from while the car sends no % of its own.
    On the page: «Машина и единицы» › «Двигатель», M135i / M235i (B48) or X3 M40i (B58).
  - **The cold "rev limiter" is a hint.** The cold-engine guard (on by default) moves the shift point down to 4,500
    rpm with the oil at 30 °C and under and back up to the normal one by 80 °C, and Track's shift bar, lights and gear
    follow it; the app never limits the engine. The page says so now («Только подсказка: на холодном моторе лампы
    загораются раньше»), and the note by the gear reads COLD · SHIFT 4500 (was COLD · LIMIT). The engine's own allowed
    maximum (DataPowerTrain2CRC, else DME 22 5544 every 10 s while the oil is cold and a theme shows) and its cut-off
    reduction flag go to the log as the oil warms, to see whether a cold B48 really cuts off lower; the guard does not
    use them yet.
  - **CarPlay: the song and the artist.** On the F40 CarPlay puts only the artist and the album into the head unit's
    now playing, so Track showed those. The song now comes from the CarPlay player's own item (MediaPlayer
    CarPlayMedia `currentItemMetadata`, read again when the song changes), else the main menu's third line, only while
    they name the same artist or album; USB, Bluetooth and radio are as before (`tools/media_check.js`). Not yet
    confirmed on the car: the line «Now playing check» in «Ещё › Проверки › Подробности для разработчика» tells where
    the song came from.
  - **The speed on time.** BMW's own HUD showed the speed sooner than the theme: the theme painted it on its own tick
    (Track every 300 ms). Now the speed paints as each of the car's samples arrives (about every 100 ms, at most every
    90 ms, 200 ms for a big number while cluster-render's upload cap is low), a whole km/h turning back needs 0.3 km/h
    past the half or a second (no flicker at a steady 59.5), and "--" if the speed stops coming while the engine runs.
    The number is the car's own sample: a lead ahead of it while speeding up or braking (`speedLead`) is built in but
    off: at 100 ms it took the number back on a gear change (91, then 89) and showed 1 km/h over the car's top speed
    after a sudden lift; the log's once-a-minute line "signals, last minute while moving" will tell whether it is needed
    (`tools/speed_check.js`: ramps, gear changes, a sudden lift, hard braking).
  - **BMW's warnings in every cluster theme.** The theme's layer lies over BMW's own pop-ups, so with any theme but
    Track a collision warning, «Возьмите руль» or a Check Control message only chimed. Every built-in cluster theme
    now draws them over itself as Track does (the alert box, amber or red, with its head, title and the line under it),
    placed per theme clear of the speed, the gear and the rev scale and inside what the driver sees, with the map down
    and up, within 8 layers a connection with the DEMO tag; Russian on the cluster as before (`shared/bmw_alerts.js`).
    A long Check Control name shows whole in a theme's smaller "fit" font before it is cut with "..." (`hud.js`: fit
    first, then ellipsis; no theme has such a font yet). An own `my_*` layout made in the studio before 0.27.0 from any
    theme but Track has no alert box: there BMW's warnings still only chime (copy the `alert_*` widgets of its theme,
    or make it again). Not yet checked on a car: the real warnings' path (`functionalLibraryData`,
    `statusMenuCCMessage` and the names from `ccList`; unconfirmed since it came in 0.22.0) and the blocks' places on
    the real screen; Dyno and Track are the heaviest at 29 layers each, 35 with the HUD's 6 (cluster-render 0.4.2 and
    newer take 96). Dyno with «Leave BMW's bottom strip clear» has no room left for the holiday lights.
  - **«Показать уведомления BMW»** (Ещё › Демо, a second button beside the drive demo: «ПОЕЗДКА» | «УВЕДОМЛЕНИЯ BMW»):
    59 s of BMW's warnings in the cluster theme, one after another, while parked: ВНИМАНИЕ, then ОПАСНОСТЬ СТОЛКНОВЕНИЯ
    for a car ahead, a pedestrian ahead, an animal on the right, cross traffic from the left, «Возьмите руль», «Помощь
    при уклонении», «Возьмите управление», an amber Check Control message («Давление в шинах») and a red one («Давление
    масла двигателя», «· ещё 1»). Each step is the signal the car sends, turned into the notification by the real
    path's own code (`shared/alerts_demo.js`), so it looks as a real one would, but for the line under a Check Control
    message: a real one known by name says its number («№N»), the demo's names are plain words of ours with «Подробности
    в iDrive: Мой автомобиль» instead of a made-up BMW number; no cyclist (BMW sends no symbol for one). Only parked, by
    the car's own data: the lever in P and under 3 km/h (a car that never says where its lever is counts as parked on
    its own valid speed under 3 km/h with no gear in; no speed at all never counts); it stops at once when the lever leaves P or
    the car reaches 3 km/h,
    at a real warning (which always shows first, at once), when the cluster can't show it (the theme switched off, Maps
    on cluster, another app or BMW holding the cluster, the cluster not drawing or the car switching off, a theme
    without the block, the DEMO tag's layer refused or its connection down: a demo warning is never up without its
    DEMO tag), when «Предупреждения BMW внутри темы» is switched off, and at its end (timed by a steady clock: setting
    the head unit's time changes nothing); never resumed after a restart; one demo at a time (each button stops the
    other). Another theme picked mid-show (or the theme rebuilt) stops it, «Показ остановлен: тема сменилась —
    запустите снова»: the layers are made anew and its box would be up before its DEMO tag. The box, its words and the
    DEMO tag change at the same tick of the engine (a text could lag up to 200 ms).
    It changes nothing of the real path: no message names read, nothing saved, nothing sent to the car, no chime, and
    BMW's own HUD stays quiet. The page says why it can't start (moving, the lever not in P, the theme off, the cluster
    taken, the setting off, a theme without the block, no DEMO tag, a real message showing) or why it stopped, and shows
    the step («3 из 10: Пешеход впереди»); the main screen's line «Показ уведомлений · осталось N с — нажмите, чтобы
    остановить» stops it. The HUD app has none: BMW's own HUD draws its warnings. Not yet checked on a car: the show on
    the F40's themes, the refusal out of P and over 3 km/h (whether the F40 sends its lever position at all: without it
    the show goes by the speed alone), the line «BMW warnings: … demo i/n» in the developer details.
  - The drive demo («Показать демо») stops when a real BMW warning comes and doesn't start while one shows («Сейчас на
    приборах настоящее сообщение BMW»): a real warning never shows beside the DEMO tag.
  - Bench: `BENCH_FAKE_ALERT=collision` (prewarning, pedestrian, animal, cross, cross_right, wheel, evade, takeover,
    cc_amber, cc_red) or `POST /api/bench/alert` keeps one fixed warning in the cluster theme for screenshots, without
    the demo; `POST /api/alerts-demo {"play": true, "step": "person"}` (or `"at"` in seconds, answered clamped to 0-58)
    jumps the demo to a step, the car parked for it (speed 0, the lever at P); the studio's «Уведомления BMW 59 с».
  - Checks: `tools/page_check.js` (Track's six cells and the one-time move, the pages of a long group, the F40
    question with the engine and the cut-off, «Двигатель», «Ещё › Демо» in its states and one demo at a time),
    `tools/alerts_check.js` (new: the warnings' real path, the demo's steps and timing, a real warning first, the lever
    and the speed, the clock set, each thing that keeps the cluster from showing it, the box, words and tag at one
    tick, no side effects, fit before ellipsis, the block in every cluster theme with the map down and up: fonts,
    heights, inside its box, "ellipsis", clear of speed, gear and the rev scales, the DEMO tag clear),
    `tools/sensor_poll_check.js`,
    `tools/media_check.js`, `tools/speed_check.js`; hud_fit_check, shader_budget, the HMI language build and the kit
    hooks as before.

## Dec 13 2026

- **Cat Clusters 0.26.0: a simple page in Russian.** The centre-screen page was two sections of seven tabs each, with
  small text in English and diagnostics on every tab. Now it is one main screen for both displays and one door,
  «Ещё» (More), for everything else, in Russian on a Russian iDrive:
  - **The main screen:** a line saying how things are (green «Всё работает», blue while it waits for the car or
    cluster-render, amber for a fault or a task); a card for the cluster («ПРИБОРЫ») and one for the HUD, each with
    its theme's picture between two tall arrows that change the theme at once, round the 13 themes or 12 layouts
    (no Off, no calibrations), the picture opening a 5 x 3 gallery, and an On / Off switch (new settings `c_on` and
    `h_on`: off shows BMW's own and keeps the theme picked); «Карта в теме» with what the map does now; «Ещё». Ten
    places for the controller (eleven with a task), text 20 px and up (24-32 here), targets 56 px high.
  - **«Ещё»:** eleven tiles, each setting once (no Cluster / HUD doubles): Темы по режимам (a cell per drive mode,
    COMFORT / SPORT / ECO PRO, HYBRID / ELECTRIC on a plug-in hybrid), Датчики в темах, Вид приборов (badge, map,
    night, boost, BMW's warnings, strip, camera, holidays), Вид HUD (one Colours list for the two old keys, what
    shows, directions), HUD: положение (the 0.25.0 picture; the pixel line moved to the details), Предупреждения и
    лампы, G-метр, Машина и единицы (tank and time zone as the kit's scrolling list, Russian zones first in
    Russian), Демо, Проверки, Все настройки списком (the kit's own list). Every view has «‹ Назад» first; pushing
    the controller left closes the top layer (a list or question, the gallery, the view, More) and on the main
    screen leaves the app, as BMW's screens do.
  - **Tasks:** while something waits for the driver, the line is amber and opens it: the CarPlay mirror check (T1),
    the HUD experiment (T2), "check where the HUD is" after the 480x240 reset put it back (T3), and "Is this a BMW
    M135i (F40)?" on a 480x240 HUD with the factory tank (T4: yes sets the tank to 50 L and the badge M135i if there
    is none; the redline is left alone). Each goes once done, or with «Не напоминать».
  - **Проверки:** the CarPlay mirror test (moved from the Map tab, the same logic; «Запустить ещё раз» once one has
    finished, and the helper's «status unreadable» line when its file cannot be read), the **HUD slot experiment** (new:
    with DrStranger/idrive7-cluster's `hud_probe` the HUD is shown for 15 s in another of the car's HUD slots, or with
    another scene id, to find a place above BMW's speed; the app draws a full-HUD mark, 4 s green with a white frame,
    4 s black, then the frame only, with the step's number; 9 steps: the mark in the HUD's own slot, slots 0x371,
    0x351, 0x352, 0x372, 0x350 and any other the slot table lists, then the own slot with scene ids 0x010004f1,
    0x010004f0 and 0x010004f8, the last left out where the cluster fell back from it; only in P and standing still for
    2 s, a step ends at once when either changes or the view closes, Stop always works, the driver is asked once that
    the cluster and HUD may restart for a few seconds; "too soon" refusals are asked again for up to 90 s, saying what
    they wait for (BMW's route or message in the way: close it, the step starts by itself); a step stopped, cut short
    by driving off or a pop-up, or refused because the cluster's theme or Maps on cluster holds its scene (the line
    says which to turn off) is asked again by «Повторить шаг» or left by «Пропустить шаг», and after the last step
    «К шагу N» goes back to it; «Все шаги пройдены» and T2 gone only once every step came to an answer; the run stops
    at the first `display_gone`; without `hud_probe` in the hello «Нужно обновить Cluster renderer», with
    `hud_probe` 0 «Опыты выключены в Cluster renderer — до его перезапуска», «Подключаюсь к Cluster renderer…» while
    the HUD's connection is not up), Калибровка (the grids and window pictures, out of the theme lists; turning one on
    keeps the theme keys and «Убрать калибровку» puts them back; leaving it with the arrows, the gallery or the switch
    puts them back too, «Менять тему с режимом езды» included, so nothing chosen later is undone) and Подробности для
    разработчика (status lines, hellos, the HUD's pixels, the language, the version, 18 px, Latin).
  - **Russian as in iDrive:** the Store's English package follows the head unit's display language (SOME/IP
    `HMIContext`, from the upstream kit's d54fb2c) and switches on the fly; the log says `HMI display language
    RUSSISCH -> ru`. A new setting «Язык страницы» (`uiLanguage`: As in iDrive, Русский, English) fixes it should the
    car not answer. The kit's label and bold atlases got Cyrillic, «», №, − and › (`kit/tools/add_glyphs.py`, from Ubuntu
    Sans, UFL 1.0; the Latin glyphs stay byte for byte), bold Russian stays bold (`fonts.js`), the page has its own
    words (`shared/page_text.js`: exact English keys, Russian plurals, «1,2» and «7 000», every cell place of every
    layout, theme descriptions; theme names stay Latin), and the kit's catalog has an exact line for every setting
    and choice (BMW's settings list and «Все настройки списком»: «Приборы: тема», Units «Единицы», Layout
    «Раскладка», no more «Redline» → «Обороты»). The build fails when a catalog needs a glyph the atlases lack, or one
    they hold as an empty box (their arrows, ✕ and │ are the font's .notdef). The Store's build gets
    `kit/localization` (mgu-repo.json `build.shared`), where the head unit's languages are described; without it the
    build stops, and the Store builds again from the whole repository.
  - **Where the kit doesn't run the screen** (no mgu-render, a picture to the HMI): the main screen only, without the
    arrows, switches and More, and «Изменить: кнопка «Все настройки» под экраном». The bar button Show HUD / Show
    cluster is gone (both displays are on one screen).
  - **Settings:** every key and value stays as it was; the new `c_on`, `h_on` (on) and `uiLanguage` (As in iDrive) are
    in BMW's list too. Once, `byMode` off with the theme Off becomes the switch off and the theme back to its default
    (Track / Daily), noted in `data/panel/checks.json` with the tasks' state.
  - **Kit** (behind hooks, nothing changes for other apps): `ctx.hideButton('BTN_SETTINGS')` hides the Settings tab,
    `ctx.onBack(fn)`, `ctx.openSettings()`, `i18n.forceLanguage()` / `languageInfo()`, `ui.refreshLanguage()`; the
    emulator's stub head unit answers `HMIContext` from `EMU_HMI_LANGUAGE`.
  - **Checks:** `node tools/page_check.js` (every view in English and Russian, G and F40 HUDs, both drawing paths, the
    main states: no text under 20 px, no missing glyph, no Latin outside the names, nothing cut, targets, Back, the
    arrows and switches, the probe panel's gate, the migration), `kit/tools/test_hmi_language.js`,
    `kit/tools/test_kit_hooks.js`.
  Not yet tested on a car: photos of the main screen, the gallery, More, Checks and HUD position on the Russian iDrive,
  and the log line above, are the next step.
- **Cat Clusters 0.25.0: the HUD fits the F40's 480x240 HUD.** F-series cars with BMW's HUD Mid 1.5 (the F40 M135i)
  have a 480x240 HUD: cluster-render moves it to slot 0x373 about 10 s after it starts and says `hud:480x240` in its
  hello. The app drew the 800x480 layout 1:1 into it, so most of it was cut off. Now:
  - **The size comes from the hello** (`shared/cluster_render_client.js` reads `name:WxH`); when the HUD's size changes,
    everything made for the old one is dropped before any of its pixels go up again and the HUD is laid out for the
    new one. G-series cars (800x480) draw exactly as in 0.24.0; the cluster stays 1920x720.
  - **Hand-made 480x240 layouts** for all twelve HUD layouts and both calibration layouts (`hud/layouts/<name>@480x240.json`),
    kept out of the column where BMW draws its gear letter, speed-limit sign and speed over ours, with the directions in
    every layout (BMW removes its own arrow while ours shows). Where they have no free corner (Sport, Track, Redline,
    M view, Retro, Vector, Warm-up) they show only near a turn (under 1 km, or lanes: the nav widget's new `"nearOnly"`),
    and what they cover there (a gauge, readouts) is hidden only then, not for the whole route; most draw them full
    size, 200x76. A readout slot's heading has room for any reading's name and unit (cut with "..." if not). They use
    eight new fonts baked for this size (`big@26`, `hero@44`... `tools/bake_fonts.py hud@480x240`), every digit at least
    11 px tall, and pictures of their own on the page (`tools/previews.py hud@480x240`).
  - **Any other layout** (your own `my_*` without a 480x240 version) is drawn shrunk from 800x480 into the visible
    part, its fonts never under the legible minimum, texts the bigger fonts made overlap moved apart, the directions
    never smaller than 150x57 and put where they cover least (what they cover hides near a turn), over more connections
    when it needs more layers; the log says it is "not adapted" and how many parts land under BMW's items. A
    `<name>@480x240.json` in `data/hud/layouts/` overrides the built-in one.
  - **Position:** the tab shows the real 480x240 picture with BMW's items in grey and what a step moves on it; the
    settings stay in 800x480 pixels. The first time the app sees a 480x240 HUD it puts a moved or resized HUD back to
    the middle at 100 %, once (`data/hud/hud_size.json`): the F40 owners' x -200 / y -120 / 80 % worked round the
    cut-off picture and would now push the layout off the glass.
  - **Bench and studio:** `BENCH_HUD=480x240` or the studio's «HUD: G-серия 800×480 | F40 480×240» switch, which closes
    the HUD's connections as cluster-render does (the cluster is left alone); the window and BMW's items drawn dashed,
    the check («ближе 6 px к знаку BMW», «Тема не переделана под HUD 480×240»), «Изменить» of the 480x240 version
    saving `my_<name>@480x240.json` (of a shrunk `my_*` too: the copy keeps the connections its layers need), the
    inspector knowing the fonts the engine derives (`label@14`). `node tools/hud_fit_check.js` checks every layout at
    both sizes.
  - **Shaders:** the shift bar, lights, rev bar and G-meter scale their pixel lengths by a new uniform `u_k` (0.6 on the
    480x240 layouts). Their source changed for every car, also at 800x480, where `u_k` is never sent and they draw as
    before; all of them compile as GLSL ES 1.00 (WebGL 1 in Chrome).
  - **All 480x240 numbers are approximate** (about ±15 px) until a photo of the 480x240 Window calibration from a car:
    the README's "F-Series HUD" section says how to take it.
  Not yet tested on a car (on an F40 or on the X3).
- **Bench: Cat Clusters Studio v1** (bench only, nothing for the car): `node bench/server.js` or a double-click on `bench/Cat Clusters Studio.command` builds the app, starts the fake Waze and opens a simple Russian page: the cluster above the HUD with the road and the view from the seat, a gallery of themes (a click picks one the car's way), Comfort / Sport / Eco, six situations (Как на картинках, Стоянка, Город, Трасса ночью, Трек, Предупреждение) and toggles (night, music, directions, Waze map, warnings), the 60 s demo and the shift-light test on both displays, and «Проверка для машины» from the engine's own numbers (layers per connection, pixel memory, shaders, parts under the hood or outside the HUD window). «Изменить» makes a copy `my_<theme>` and opens a constructor: select, drag, arrows, resize, texts with value tokens, fonts and colours, duplicate, delete, undo; every change is drawn by the real engine, and «Сохранить как мою» writes only what it drew, into the bench's data folder. Two windows can't overwrite each other's edit («Продолжить» takes it over with its unsaved changes). The old bench page is at `/engineer`. Every POST must be JSON from the page itself; files are written only as `my_*.json`. The contract is `bench/studio/API.md`.
- **Cat Clusters 0.24.0** (this fork): Cluster Themes RU and HUD Widgets RU are now one app, **Cat Clusters**, id `cat_clusters` (folder apps/cat_clusters, log tag OACC). It replaces both:
  - **Remove the old apps before installing it:** Cluster Themes RU (`cluster_themes_ru`), HUD Widgets RU (`hud_widgets_ru`), the old CarPlay mirror probe (`cluster-themes-ru-mirror`), and bimmer-lab's Cluster Themes and HUD Widgets if they are on the car. Next to Cat Clusters, two theme apps would draw over each other on the cluster and two HUD apps would both draw on the glass. The source no longer lists the old ones; the Store still offers to remove them.
  - **Settings start from the defaults:** a new id has a data folder of its own, so the old apps' settings, readout picks and own layouts don't come across. To keep picks or layouts, copy the cluster's `slots.json` and `layouts/` into Cat Clusters' `data/panel/` and the HUD's into `data/hud/` by hand.
  - **The CarPlay mirror probe comes with it:** Cat Clusters requires the tool, renamed **Cat Clusters CarPlay mirror** 0.2.0 (id `cat-clusters-mirror`, status and requests under `/run/cat-clusters-mirror`), so the Store installs it first, from the same source, and offers to remove it with the app. It starts after the next head unit restart and still mirrors nothing. If it fails to install, the app's install stops with the reason. Cluster-render 0.8.2 is required as before; the Store installs it too when the `robertnisipeanu/idrive-apps` source is added.
  - **One page with a Cluster / HUD switch:** the tabs at the top of the page, or the bar's Show HUD / Show cluster button where the page can't be touched. Each section keeps its own tabs (the cluster's Themes, Readouts, Badge, Map, Alerts, G-meter, Settings; the HUD's Layouts, Readouts, Position, Colours, Alerts, G-meter, Settings) and goes back to the one you left. Play demo plays on both displays. With one display failed to start, the page shows the other without the switch.
  - **Settings:** each display's own (theme or layout, drive modes, Show boost, and the cluster's badge, map, warnings, night colours, camera and strip, the HUD's theme, position, size, directions and readouts) are listed as "Cluster: ..." and "HUD: ..." in All settings and on BMW's settings screen, and a change redraws only that display. The shared ones (units, clock, time zone, fuel tank, redline, shift point and lights, warnings, G-meter, holidays, demo data, Start with the car) are set once for both. The HUD now follows the Temperature, Pressure and Power units too.
  - **Under the hood:** the engine runs twice in one process, once per display, each with its own data folder (`data/panel`, `data/hud`), its own fonts, layouts and pictures (panel.pack and hud.pack) and its own name to cluster-render (`cat_clusters` and `cat_clusters_hud`), so cluster-render's loss guard still sees two apps and a HUD fault never takes the cluster theme into quarantine. One SOME/IP subscription per interface serves both, and one engine-unit poller (the cluster's) asks for boost, intake, fuel and hybrid battery for both. One log, `data/cat_clusters.log`, each line tagged `[cluster]` or `[hud]`. A display whose engine fails to start leaves the other drawing.
  - Not yet tested on a car.
- **HUD Widgets RU 0.16.0** (this fork, not released on its own: it went into Cat Clusters 0.24.0): bimmer-lab's HUD Widgets as our own app, id `hud_widgets_ru` (folder apps/hud_widgets_ru; installs beside bimmer-lab's HUD Widgets: remove that one first, two HUD apps would draw over each other). Defaults for Russia: one layout in every drive mode (bimmer-lab's gave Sport and Eco Pro to BMW's own HUD, which made a chosen layout seem not to work), km/h and °C, 24-hour clock, Moscow time with the Russian time zones, temperatures coloured by band, no holiday or demo; requires cluster-render 0.8.2. It shares the theme's engine, so it has its fixes (invalid speed "--", night-time rebuilds wait for a stop, one cluster-render app name, lighter tick). Log tag OAHR. Not yet tested on a car.

## Dec 12 2026

- **Cluster Themes RU 0.23.0 and the CarPlay mirror probe 0.1.0** (this fork): the first step to a CarPlay map mirror in the theme's map window (the centre screen's Google Maps / Waze / Yandex view copied as it is; the phone's own cluster map from Maps on cluster under it whenever the centre screen shows something else). A new optional Store tool, "CarPlay mirror probe" (`tools/carplay-mirror`, id cluster-themes-ru-mirror, root, starts after the next head unit restart), checks on the car what the mirror needs: BMW's centre-screen grabber (a JPEG, a raw frame, does it scale; on the Map tab's Run test a 60 s and a 30 s raw stream: frames per second, CPU, temperature) and CarPlay's screen state over SOME/IP (PROJECTED / NATIVE, route guidance). It mirrors nothing yet. The theme's Map tab shows its results for a photo. Not yet tested on a car.
- **Cluster Themes RU 0.22.0** (this fork): BMW's warnings as the theme's own notifications, over the theme. The theme covers everything BMW draws on the cluster but the telltales, so BMW's Check Control pop-ups and collision warnings were hidden while their chime still sounded. Now Track shows them itself, in Russian, on a panel in its own style over the now-playing / trip box (the speed stays in view, with the map open too); the other themes don't have the panel yet: Check Control messages (KombiIF statusMenuCCMessage, amber or red; the text is the cluster's own name for the message, read for a few seconds when one is new and kept, else "Сообщение BMW №N"), collision warnings (the warn-brake coordinator in DisplayDataServer functionalLibraryData: "Машина впереди", "Пешеход слева" and so on, red) and assistant take-over warnings (red wheel, evasive steering). The theme itself stays as it is. Red messages come before amber ones; a warning stuck on for 20 s is hidden. The cluster's names are never read in the first minute after the car wakes, at most once a number, and not with the setting off. A setting turns it all off; the Settings tab shows what the car sends ("BMW warnings: ...", first among the checks). A collision warning in the theme depends on the car sending it to apps: BMW's own warning on the HUD and its chime stay the first warning. Not yet tested on a car.
- **Cluster Themes RU 0.21.1** (this fork): now playing shows the track, not the album. Some sources (CarPlay among them) send the artist and the album in the two lines and the track only in the three-row text, and the album was taken for the title. The track now comes from a line tagged TITLE, else an untagged first line, else a row of the three-row text the two lines don't have (each line takes away one row like it, so a single named like its album still shows the track); with only an artist and an album, the artist goes on the big line and the album under it. "No active entertainment source" and the like (English and Russian) count as nothing playing, so the trip block shows. The Settings tab shows what the car sends ("Now playing check": line types, rows, where the title came from), for a photo; each new shape is logged. Not yet tested on a car.
- **Cluster Themes RU 0.21.0** (this fork), faster and steadier on the road:
  - A speed, rpm, oil or coolant reading the car marks as invalid shows "--" instead of the last number (Track covers BMW's own speedometer). Once a minute, when there is something to say, the log notes invalid markers and the longest gap between speed samples while moving.
  - A theme change by the clock (sunset, sunrise, auto theme, holiday) waits for the next stop while driving: a rebuild takes every layer down, and the speed would leave the cluster for a second or two.
  - All four connections to cluster-render say the app's id, so its loss guard treats the theme as one app: suspected, quarantined and let back in as a whole, never one piece gone and the rest showing frozen readings. A quarantine shows on the status line.
  - At night Track's box frames and the warming-up oil yellow dim too (they stayed full bright).
  - The settings page on the center screen draws 10 times a second as asked, not about 60 (on the GPU renderer); a press still draws at once.
  - Track packs into 22 layers instead of 23 and 7.4 MiB of pixel memory instead of 9.0; a rebuild sends 0.8 MB less.
  - Unchanged texts are looked at every 100 ms instead of every 50 ms tick, settings are looked up through a map: the cluster's tick costs about 20-30% less on the bench.
  - The Store downloads only what the build reads (`shared` in mgu-repo.json): about 2.6 MB instead of the whole repository, and a change only to docs or tools is no update.
  Not yet tested on a car.
- **Cluster Themes RU 0.20.0** (this fork): its own app id, `cluster_themes_ru` (was `cluster_themes`, the same as bimmer-lab's Cluster Themes), so the Store lists it as an app of its own instead of blocking it or installing it as `cluster_themes2`. Remove an installed Cluster Themes RU 0.19.x and bimmer-lab's Cluster Themes: two theme apps draw over each other on the cluster (with its "Start with the car" off, bimmer-lab's still draws once it is opened). Settings start from the defaults. The log tag is `OACR`. Not yet tested on a car.

## Nov 28 2026

- **Cluster Themes 0.19.11, HUD Widgets 0.15.10:** a **Power** setting in Cluster Themes (issue #37): hp or kW, whatever the speed unit. It starts on Match speed (hp with mph, kW with km/h), so nothing changes until you pick one. The Map tab and the README now use the new name of robertnisipeanu's app, Maps on cluster (it was Waze on Cluster). Not yet tested on a car.

## Nov 24 2026

- **Cluster Themes 0.19.10, HUD Widgets 0.15.9:** "Show Waze map inside the theme" works again. Waze on Cluster 0.10.10 and newer stopped taking the way the theme used to move its map, so no theme showed the map and the Map tab stayed on "Moving the map into the theme". The theme now asks cluster-render to show the map in its window, a way robertnisipeanu added after we asked (robertnisipeanu/idrive-apps#250). It needs Maps on cluster (its waze-on-cluster part 0.14.5 or newer) and cluster-render 0.8.2 or newer. GT3, Sport, M, M view and Vector show the same part of the map as before. The holiday lights show again when a badge is set (on some themes they found no room). M view's top line now runs into its corner in one smooth sweep instead of bending suddenly. Not yet tested on a car.

## Nov 22 2026

- **Cluster Themes 0.19.9, HUD Widgets 0.15.8:** M view's scale lines are now perfectly round curves (before, they bent in small corners you could see on the car). The holiday lights were redone on every theme: they never cross a theme's own lines, hang the same on both sides, and leave out the short pieces that looked broken. On M view they hang between the two dials under the M stripes, and on Vector they no longer run into the rev counter or the music panel. Not yet tested on a car.

## Nov 21 2026

- **Cluster Themes 0.19.8:** Cruise's clock, range and outside temperature along the bottom are now as big as the fuel and oil figures, about twice their old height, so they read at a glance (issue #33). Not yet tested on a car.
- **Cluster Themes 0.19.7, HUD Widgets 0.15.7:** plug-in hybrids get **In Hybrid** and **In Electric** next to Comfort, Sport and Eco Pro on the Themes tab (issue #31). Hybrid, Hybrid Eco Pro and Battery Control use the Hybrid theme, Electric uses the Electric one. Both start on "Same as the drive mode", so nothing changes until you pick one. They show once the car has sent a plug-in hybrid mode. The idea comes from FDX100's KurdBimmer Themes. Not yet tested on a car.
- **Cluster Themes 0.19.6, HUD Widgets 0.15.6:** a **Start with the car** switch on the Settings tab, on by default. Turn it off and the app waits until you open it before it draws anything, as it did before 0.19.4. On smaller screens the Settings tab's rows sit a little closer together so all of them fit.
- **Cluster Themes 0.19.5, HUD Widgets 0.15.5:** in Adaptive, the themes and layouts now say ADAPTIVE next to the gear instead of COMFORT (issue #29). Adaptive still uses your Comfort theme or layout.
- **Cluster Themes 0.19.4, HUD Widgets 0.15.4: both apps start with the car** (issue #16). The car now starts them by itself when it starts, so the theme and the HUD layout come up without you opening the app first. You only need to open them to change something. Not yet tested on a car: if the theme doesn't come up by itself, or the app's page won't open after that, please say so in #16.
- **Cluster Themes 0.19.3, HUD Widgets 0.15.3:** a safety net for installing. When the Store builds the app on your car, anything your car's software doesn't have (a signal, or one way of reading it) is now left out of that build, instead of the Store refusing the whole app as it did with 0.19.0. The app then runs without that one readout and says so in its log. Nothing changes on cars that have everything. This comes from the MGU App Kit, which alexpereap pointed to in #26. Not yet tested on a car.

## Nov 20 2026

- **Cluster Themes 0.19.2, HUD Widgets 0.15.2:**
  - **Plug-in hybrids switch with the drive mode** (issue #31): Sport and Sport Plus pick your Sport theme or layout, Hybrid, Electric and Battery Control count as Comfort, and Hybrid Eco Pro as Eco Pro. Before, a plug-in hybrid's modes weren't recognised and nothing switched. Thanks to the reporter of #31 for finding the values on a 330e. Other cars switch as before.
  - **Temperature and pressure units of their own** (issues #24, #32): two new settings under Units in Cluster Themes, Temperature (°C or °F) and Pressure (bar or psi), for mph with °C and psi as in the UK. Both start on Match speed, so nothing changes until you pick one. HUD Widgets keeps its one Units setting.
  - **Leave BMW's bottom strip clear** (Cluster Themes, off by default): for cars where BMW still draws two black boxes over the theme, like M cars and the G22 4 Series (issues #11, #1). The theme then ends just above BMW's bottom strip, and BMW shows its own clock, range and outside temperature there. Nothing is squeezed or shrunk.
  - The Settings tab's rows get a little shorter on smaller screens so all of them fit.
  - Not yet tested on a car.
- **Cluster Themes 0.19.1, HUD Widgets 0.15.1:** fixes the Store refusing to install 0.19.0 and 0.15.0 on some cars ("instance "1" is not on this unit"). The music panel now asks the car for the front screen's now playing by the name the car uses. Nothing else changes. Not yet tested on a car.

## Nov 15 2026

- **Cluster Themes 0.19.0, HUD Widgets 0.15.0:**
  - **New theme: Vector,** a race-sim style dash with angled frames: a round segmented rev counter with the speed and gear inside, ring gauges for coolant, oil, fuel and boost, and boost, torque and power bars in the middle. With "Show Waze map inside the theme" on, the map shows in the middle instead of the bars.
  - **Music panel (experimental):** Vector shows the song that is playing, with the title, artist and time, read from the car's own now playing. When nothing is playing, or your car doesn't send it, the panel shows average speed, peak boost and lateral G instead. So far this has only been tried on the bench, so please tell us in an issue whether it works with radio, Bluetooth, USB and CarPlay on your car.
  - **M view:** closer to BMW's own M view. Dark panels inside both scales, the map window is now an oval that fades into the black, the speed in the other unit sits under the line (km/h under mph, or the other way round), and the red glow by the needle shows even when parked.
  - **HUD Widgets: two new layouts.** M view: the rev bar, a big gear with the drive mode, and the speed in the other unit next to BMW's own. Vector: shift lights, oil, coolant and boost rings, and the song playing (or range and outside temperature when nothing plays).
  - Not yet tested on a car.
- **HUD Widgets 0.14.9:** on Redline, two readouts showing the same long name (like TORQUE LB-FT in both) no longer run together into one line.
- **Cluster Themes 0.18.1, HUD Widgets 0.14.8:**
  - **Every theme redrawn for full screen.** Now that leaving BMW's gear letter uncovered keeps its black box away (0.17.8), the themes no longer leave room for it: the right side of each theme lines up with the left again, and everything reaches down to the theme's own clock, range and outside temperature row.
  - **GT3:** the right column mirrors the left, the boxes are a little taller, and the Waze map window is wider.
  - **Sport:** the brackets are taller, and the boost and coolant bar sits right above the bottom row.
  - **Dyno:** Power and Torque are each two rows tall, in line with the grid.
  - **Drag, Track, Rally, Retro 80s and Ribbon:** the right side mirrors the left, so the theme sits centred.
  - **Retro 80s:** the clock, range and outside temperature are in seven-segment digits.
  - **M, M view, Cruise and Minimal:** the range is centred in the bottom row.
  - HUD Widgets: no change you will see.
  - Not yet tested on a car.
- **Cluster Themes 0.18.0, HUD Widgets 0.14.7:**
  - **New theme: M view,** after the M view of the M3 / M5 Live Cockpit in Sport (issue #15). Speed on the left (0 to 200 mph or 0 to 330 km/h) and revs on the right (0 to 8000), each scale lit up to its needle, with the speed and gear in big figures, the drive mode under the gear, and fuel and oil temperature dials at the far edges. Pick it on the Themes tab.
  - **M view and the Waze map:** the middle of the theme is a window for the map. It opens when the map shows and closes when it goes, without the theme redrawing.
  - Thanks to Asksket, who drew the first version of this theme on their own branch; its shape and look are used here.
  - The theme previews on the Themes tab now leave the same small gap over BMW's gear letter that the cluster does.
  - HUD Widgets: no change you will see.
  - Not yet tested on a car.

## Nov 14 2026

- **Cluster Themes 0.17.8, HUD Widgets 0.14.6:**
  - **Roadster is gone.** If it was your theme, the cluster switches to GT3; pick another on the Themes tab.
  - **M:** SPORT PLUS in the setup rows no longer gets cut off (it read SPORT PLL).
  - **Full screen** covers a little more of BMW's drive mode, so no letter of it shows next to the gear letter.
  - HUD Widgets: no change you will see.
  - Not yet tested on a car.
- **Cluster Themes 0.17.7, HUD Widgets 0.14.5:**
  - **Full screen leaves only BMW's gear letter uncovered.** On a test car, 0.17.6 kept BMW's black box away by leaving the drive mode and gear letter open; now the theme also covers the drive mode and leaves just the gear letter. The theme's own drive mode still shows next to its gear.
  - **Leave BMW's bottom strip clear is gone.** With BMW's gear letter uncovered, BMW no longer draws its black box (issue #5), so the switch has nothing left to fix. If you had it on, your theme goes full screen.
  - HUD Widgets: no change you will see.
  - Not yet tested on a car.
- **Cluster Themes 0.17.6, HUD Widgets 0.14.4:**
  - **Full screen leaves BMW's drive mode and gear letter uncovered.** On a test car, BMW drew its black box whenever a theme covered the gear letter in its bottom strip, and it went away once the strip was clear. Full screen now covers the strip on both sides of the drive mode and gear letter but leaves that spot open, to see if full screen can work without the box. If the box still shows on your car, turn on Leave BMW's bottom strip clear (issue #5); it goes away at the next gear change.
  - **M:** the fuel and oil dials are cleaner. A sharp red line marks the level inside the glass, the unlit glass shows faintly above it, the glass and the bezel end on the same line, and the °F and oil can sit clear of the bezel.
  - **Sport:** the theme reaches further down, so the gap above BMW's strip is gone. The boost and coolant bar sits just above it.
  - HUD Widgets only gets the shared engine change.
  - Not yet tested on a car.
- **Cluster Themes 0.17.5, HUD Widgets 0.14.3:** **full screen is back as the default, and Leave BMW's bottom strip clear is back as a switch.** Every theme fills the whole cluster again and shows its own clock, range and outside temperature along the bottom, in the theme's style. Turn on Leave BMW's bottom strip clear on the Settings tab and the theme ends just above BMW's own strip (the 0.17 look), without the squeeze that uncovered BMW's gauges before 0.17.4. If BMW draws a black box over the theme on your car, try the switch: owners found that leaving the strip clear stops it (issue #5). Both apps also stop logging a false "still stalled" warning after cluster-render restarts (a car log showed the layers were on screen the whole time); that is the only change in HUD Widgets. Not yet tested on a car.
- **Cluster Themes 0.17.4, HUD Widgets 0.14.2:** M cars now switch with the drive mode (issue #8). The apps read the mode M Setup shows, so Efficient uses your In Comfort pick and Sport and Sport+ use In Sport. Thanks to the reporter of issue #8 for pointing to the signal, found by the idv7lol project and tested there on an X4 M Competition. On other cars nothing changes. The drive mode check on the Settings tab now shows that signal. **Leave BMW's bottom strip clear is gone:** since 0.17.0 every theme already ends above BMW's strip, and the setting only squeezed the theme further up, which uncovered the bottoms of BMW's own gauges. If you had it on, the theme goes back to its normal size. Not yet tested on a car.
- **Cluster Themes 0.17.3, HUD Widgets 0.14.1:** fixes from a code review.
  - **Readout names and values no longer get cut off.** Some picks on the Readouts tab could lose letters or digits: a clock or 4-digit value in M's readouts, LAST SHIFT in M, TORQUE LB-FT in GT3, Rally and the HUD's Sport and Redline, LB-FT next to a value in GT3 and the HUD's Daily. Every box now fits every readout. On M, Last shift is called SHIFTED, the readouts sit a little further left so LB-FT clears the rev blade, and with the Waze map on a clock or 4-digit value uses smaller digits. On the HUD's Sport layout the values sit a little further right.
  - **Drive mode check (issue #8):** all four lines now fit on every screen; before, only the first one showed on some screens. The Settings rows get slightly shorter to make room when needed. HUD Widgets lists only the two signals it reads, and the check does no work while Change with the drive mode is off.
  - **Play demo on the calibration screens** (Calibration grid and Map calibration, the HUD's grid and Window calibration) shows the DEMO tag again.
  - Not yet tested on a car.

## Nov 13 2026

- **Cluster Themes 0.17.2:** a drive mode check for M cars (issue #8). With Change with the drive mode on, the Settings tab lists what the car sends on four signals, so an M owner can photograph it in Efficient, Sport and Sport+ and the M modes can be added. Nothing else changes.
- **Cluster Themes 0.17.1:** Badge: added the 545e (issue #10).
- **Cluster Themes 0.17.0, HUD Widgets 0.14.0:**
  - **Cleaner cluster themes:** every theme now ends just above BMW's own bottom strip, so the car's range, clock, street, drive mode and outside temperature always show and no theme repeats them. Every theme shows the drive mode next to the gear. Readouts that used to show the clock, range or outside temperature now show fuel (GT3, Roadster, Rally), torque and power (Roadster), or your shift point and last shift (Dyno). Ribbon shows your average speed in their place, Cruise shows oil, coolant and rpm, and Drag, Track and Minimal gained fuel, oil or coolant.
  - **M:** the tyre block is gone. In its place are four readouts, boost, coolant, oil and intake air out of the box, each one changeable on the Readouts tab. The four setup rows sit together where the M8 has them, and the badge moved off the M stripes. With the Waze map on, the blades keep their shape and numbers and move out to the sides, the map fills the middle, and the gear, speed and drive mode sit in a row under it.
  - **Sport:** a big speed in the middle with the gear and drive mode under it, over a road like BMW's own Sport view whose lane dashes run towards you at your speed. The fuel and oil bars moved up the brackets, and the boost and coolant bar sits higher, clear of BMW's strip.
  - **M and Sport no longer leave a gap for BMW's black gear box.** It may be a leftover of a coding change; if your car still draws it, it can cover part of the right side.
  - **Holiday lights:** a string of glowing lights along the top of every cluster theme and the HUD while a holiday edition is on (Christmas, Thanksgiving, New Year, Fourth of July). They twinkle gently only while you're stopped. The Cluster Themes setting is now called **Holiday editions** and covers every theme, not just Ribbon.
  - **Play demo starts faster:** it no longer reloads the layout to start or stop.
  - **Time zone names:** BMW's own settings list now shows the zone names (Not set (UTC), US Eastern, UTC+5:30 and so on) instead of number codes.
  - Not yet tested on a car.
- **Cluster Themes 0.16.0, HUD Widgets 0.13.0:**
  - **Directions on the HUD:** while a route runs, the next turn, its distance and the street or lanes show in a corner of every HUD layout, with "then" for a turn close behind and roundabout exits. Ported from Redline (cauliflowermossgrape/idrive7-apps, MIT). Works with CarPlay and Apple Maps; Waze over CarPlay sends the car no turns. Setting: While a route runs / Near turns / Off.
  - **Play demo:** a button on both apps' pages plays a 60-second show on the HUD or cluster while the car stands, with a DEMO tag. It stops as soon as the car moves, and nothing from it is kept. **Demo data On** now also switches back to the car's own data as soon as the car moves faster than 5 km/h.
  - **Shift lights count in:** they fill over about the last second before the shift point however fast the revs climb, and flash early by your reaction time, learned from your upshifts. The old fixed rpm band is still a choice. From Redline.
  - **Temperatures only when they matter** (off by default): oil and coolant only while cold, warming up or hot, coloured blue, yellow or red. The outside temperature turns blue at 3°C (37°F) and under.
  - **Holiday colours on the HUD:** Christmas (red, green and gold, the shift lights as a string of bulbs, MERRY CHRISTMAS while stopped), Thanksgiving, New Year and the Fourth of July, by the date. Nothing moves on the glass.
  - **Switch-off guard:** nothing new is put on the HUD or cluster while the car switches on or off, and the layers come down at switch-off, so cluster-render never counts a strike against the display. From Redline.
  - **Lighter G-meter:** the same picture with less than half the GPU uniforms, kept well inside what the cluster's graphics handle safely.
  - **Halloween is gone** from Ribbon's holiday editions. If you had picked it, Ribbon shows in its normal colours.
- **Cluster Themes 0.15.0, HUD Widgets 0.12.9:** a new Ribbon theme, calm and premium. One ribbon of light runs along under the top edge of the cluster and fills with the revs, cool white warming to amber and red, with a dot and a number at every thousand. The speed sits in the middle in big thin numbers, the gear in a small frame above it, and oil, coolant and boost on the left with range, fuel and outside temperature on the right. Ribbon has holiday editions: Christmas (the ribbon becomes a string of coloured bulbs that light up with the revs, with falling snow), Halloween, Thanksgiving, New Year and the Fourth of July, each with its own colours, a little artwork and a greeting. A new setting, **Holiday editions**, picks one or leaves it on Auto (the default), which puts on the right one by the date and goes back to plain Ribbon after. With Leave room for the driver camera on, the ribbon dips under the camera instead of being cut. The numbers use the Outfit font (SIL OFL, credit in NOTICE). HUD Widgets only gets the shared engine update. Not yet tested on a car.
- **Cluster Themes 0.14.9, HUD Widgets 0.12.8:** quieter logs. A layer that takes a moment to appear after a theme or layout loads (its pixels are still on their way to cluster-render) is normal and is no longer logged as a warning. The apps now warn only when a layer is still missing after 5 seconds, naming the part of the layout, and note when it shows up.
- **Cluster Themes 0.14.8:** a new setting, off by default: **Leave room for the driver camera**, for newer cars with a camera in the top middle of the cluster. The shift lights and rev bars of GT3, Track, Dyno and Rally become two mirrored wings either side of the camera that fill from the outer ends in towards it, Track's rpm numbers are left out and M's logo is hidden. Not yet tested on a car with a camera; please report how it lines up on yours.

## Nov 12 2026

- **Cluster Themes 0.14.7, HUD Widgets 0.12.7:** shift grades updated to match Redline 2.0.40. LIMITER now means within 25 rpm of the redline (it was 60, which caught good shifts near the shift point). Only shifts aimed at the shift point are graded: an everyday shift more than 1500 rpm under it, or one the gearbox made itself in D or S, is left out and the last grade stays on screen. When Redline 2.0.28 or newer is running, the shift lights and grades use Redline's own shift point for the gear you're in (it learns one per gear) and its grade, read from the file Redline shares for other apps (thanks @biscotit, issue #4). Without Redline, nothing changes.

## Nov 11 2026

- **Cluster Themes 0.14.6, HUD Widgets 0.12.6:** the Time zone (clock) setting now also lists named zones (US Eastern, Central, Mountain, Pacific, Alaska, Hawaii, Arizona, Canada Atlantic, Mexico, UK / Ireland / Portugal, Central Europe, Eastern Europe). A named zone switches to and from daylight saving by itself, so you set it once. The plain UTC offsets are still there for everywhere else. Night colours (Auto) now works out sunset for the zone you pick instead of one fixed US city. The apps' reads from the car's control units (boost, intake, fuel %, hybrid battery) now go through the kit's read-only link, which refuses anything that isn't a read before it leaves the head unit. New Cluster Themes setting, off by default: **Leave BMW's bottom strip clear** draws the theme only above BMW's own bottom strip (range, clock, belt light, P), squeezed to fit. One M car owner found that leaving the strip clear stopped BMW drawing black boxes over the theme (issue #5). Not yet tested on a car with this setting; please report how it works on yours. HUD Widgets now makes way for Redline: while Redline holds the HUD, HUD Widgets draws nothing, and it comes back by itself when Redline lets go (it uses the kit's HUD claim, the same one Cluster functions uses).
- **Cluster Themes 0.14.5, HUD Widgets 0.12.5:** a cluster theme and a HUD layout can show at the same time. cluster-render 0.5.1 and newer give the cluster its own screen, so the two apps no longer ask you to turn one off. On older cluster-render, where only one can show, they still take turns as before. Both apps also get new icons (sources in tools/icons/).
- **Cluster Themes 0.14.4, HUD Widgets 0.12.4:** two new settings. Time zone (clock): the head unit's clock runs on UTC, so the clock could show 5 to 7 hours off; pick your offset from UTC (for example UTC-5 for New York in winter) and the clock shows your time. Automatic keeps the old behaviour. Fuel: the gauge now asks the engine unit for the fuel level in % (standard OBD), which is right on any car; where the engine unit doesn't answer, it works it out from the litres the car reports and a new Fuel tank size setting (65 L on an X3, 59 L on a 3 Series). On cars with drive modes the apps don't know yet (M cars' Efficient, Sport and Sport+), the Settings page now shows the value the car sends, so it can be added.

## Nov 10 2026

- **Cluster Themes 0.14.3, HUD Widgets 0.12.3:** a new readout for plug-in hybrids (330e, X5 45e and others): Hybrid battery, the high-voltage battery's charge in %. Pick it for any readout box in Settings > Readouts. It is read from the car's battery unit only while a box shows it, and shows -- on a car without one. Not yet checked on a hybrid; please report how it reads on yours.
- **Cluster Themes 0.14.2, HUD Widgets 0.12.2:** Dyno rebuilt so it no longer blacks out the cluster. 0.14.1 split the tiles into smaller layers, but the car still restarted the cluster, so the trouble was the tile drawing itself. The tile frames now use the same drawing as the GT3 theme, which runs fine on the car, and each bar is its own small layer. A tile no longer turns red over its warning limit; its number flashes red instead.
- **Cluster Themes 0.14.1:** a first try at fixing the Dyno theme blacking out the cluster. Dyno drew every tile with one large shader over the whole cluster, and on the car that made the cluster's display drop and restart every few seconds, sometimes leaving it black. Each tile is now its own small layer over a plain black background, and Dyno draws steadily. If your cluster is stuck black, lock the car for a couple of minutes and it comes back.
- **Cluster Themes 0.14.1, HUD Widgets 0.12.1:** the layout check writes each warning once instead of on every reload, so the apps' logs keep their history.

## Nov 9 2026

- **Cluster Themes 0.14.0, HUD Widgets 0.12.0:** a better G-meter for Rally and Track. The dot turns amber from 0.5 g and red from 0.8 g and leaves a fading trail, an outline shows the most g reached this drive in every direction, and the meter has a bezel with ticks and finer rings. Under it (Rally) or beside it (Track): the g now, as left or right and accelerating or braking, and the best of the drive. A new G-meter tab on the center screen sets the range (0.8 to 2.0 g, 1.2 by default) and the trail length, holds the two swap switches ("swap accel / brake" is now "Brake on top"), shows the bests of the drive with a Reset button, and has a live copy of the meter.
- **HUD Widgets 0.11.0:** every layout spread out to the HUD's real edges. BMW's own height-adjust frame shows the picture reaching about 80 px further right than the layouts used, so they now run from x 120 to 680 instead of stopping at 600. Every layout also leaves the bottom-left corner empty, where BMW draws its speed and speed-limit sign and, in Sport, its own rev band, so no layout gets covered in any drive mode. Cruise's figures are bigger. The Window calibration frame shows the new edges.

## Nov 8 2026

- **Cluster Themes 0.13.0:** a new Dyno theme in BMW M colours: twelve readout tiles (rpm, speed, boost, oil, coolant, intake, cornering and braking g, gear, fuel, range, outside temperature) and tall Power and Torque tiles, each with a bar, and a rev bar across the top. A tile turns red while its oil, coolant or boost reading is over the warning limit. Every tile but the gear can show another sensor (the Readouts tab now lists long slot lists in two columns). The G-meter now moves the way the car accelerates (into the turn, up when speeding up), and two new settings swap left and right or accelerating and braking. G readings are smoothed over 0.15 s and a reading over 3 g is ignored. A readout set to intake air or boost now asks the engine unit for it (before, only Warm-up and readouts that named it did).
- **HUD Widgets 0.10.0:** the same G-meter changes and settings for the Track layout, and the same intake and boost fix for the readouts.

## Nov 7 2026

- **Cluster Themes 0.12.0:** three more themes. Rally (a segmented rev arc sweeping across the top, a huge gear, a G-meter, boost with a peak-hold bar), Retro 80s (amber seven-segment digits over their unlit 8s, a segmented rev bar and bar graphs for oil, water and fuel) and Cruise (calm and quiet: the speed and a row of range, fuel, outside temperature, average speed and the time). Track's readouts show the ° after a temperature again (0.11.0 dropped it), and a readout whose font can't draw a character switches to one that can. Credits for the Orbitron and DSEG7 fonts are in NOTICE.
- **HUD Widgets 0.9.0:** three more layouts. Track (shift lights, the gear and a G-meter), Cruise (range, outside temperature, average speed and the time) and Retro (amber seven-segment figures with bar graphs).
- **Cluster Themes 0.11.0:** four new themes. Minimal (just the speed, the gear and a fuel line), Roadster (two classic round dials with chrome rings), Track (a big gear, the four tyres, oil, coolant and boost) and Drag (a full-width shift bar and a 0 to 60 timer that keeps your best time). The Themes tab shows every theme in two rows. A readout can now show the intake air temperature, read from the engine unit.
- **HUD Widgets 0.8.0:** four new layouts. Minimal (built round BMW's own speed and speed-limit sign), Shift only, Boost (a gauge that holds the peak) and Warm-up (oil, coolant and intake air as bars until the engine is warm). The Layouts tab shows the cards in two rows.
- **Cluster Themes 0.10.0:** M gets a map version too: a window between the rev blades, with the gear and speed side by side under it. The map window in GT3 and Sport is narrower, so it ends before BMW's black gear box instead of running into it, and Sport's speed and gear move beside the map while its fuel and oil gauges step off it. M uses much less of cluster-render's picture memory (9.1 MiB instead of 13.2): on the car its speed unit, clock and oil numbers could go missing when the memory ran out. Picking a theme while HUD Widgets is on now asks whether to turn the HUD off.
- **HUD Widgets 0.7.0:** an Off card first among the layouts turns the HUD off in every drive mode. Picking a layout while a cluster theme is on asks whether to turn the theme off. The layout pictures show the day colours.
- **Cluster Themes 0.9.0:** a page of its own on the center screen instead of BMW's settings list: the themes with pictures, the readout boxes (pick any car sensor for each GT3 box), a model badge, the Waze map, alerts and settings. "Show Waze map inside the theme" replaces "Leave room for the map": Waze on Cluster draws its map inside GT3 or Sport, above BMW's own map view, so BMW's speed and gauges no longer show twice. Warnings flash a readout red over an oil, coolant or boost limit, a button tests the shift lights, and the colours dim after sunset.
- **HUD Widgets 0.6.0:** the same kind of page: layouts with pictures, the readouts, the HUD's position and size on the glass, colours, alerts and settings. Brighter, solid colours that read better on the glass, warnings, and the shift-light test.
- **Cluster Themes 0.8.4:** the M theme fills the panel: taller blades and cards that reach from the top of the screen to the bottom, bigger side groups, and black cards with a grey rim so BMW's black gear box no longer shows as a hole. New Map calibration theme for measuring the map cut-out on a photo.

## Nov 6 2026

- **Cluster Themes 0.8.2:** installs from the Store again. 0.8.1 (and 0.8.0) asked to read the car's M Drive gearbox display, which the car only sends as updates, so the head unit's app manager refused to install the app. It now only listens for those updates; the S or M next to the gear works as before.
- **Cluster Themes 0.8.1:** the M theme traced 1:1 off the M8 photo instead of restyled from it: the cards' curved top edge and big rounded corners, the blades' exact curve, width and ticks, the fuel and oil dials as the M8's thin glass brackets cut from the photo's own circles (a hatched chrome bezel, glass lit from the bottom up to the level, a red streak at the level and at the reserve or hot end), every number and label in a squared bold face like BMW's (Orbitron, open licence; S no longer reads as 8), and every readout at the photo's position and size. The only departures are forced by the X3: the setup rows are split round BMW's black box (two above it, two below), the badge is the M stripes alone, and the rev scale ends at 7.
- **Cluster Themes 0.8.0:** the M theme reworked from the car photos: near-black cards stretched to the panel's full height, round fuel and oil dials in the lower corners, taller rev blades, the gear with its shifter programme (D, S or M), the setup rows for all five drive modes (Individual shows as INDIVIDUAL: the car does not report what each part is set to), and the tyre block reading the car's own units (it showed 32 psi as 464 psi). The layer budget per theme is 24 after the car drew all sixteen probe layers of the calibration grid.
- **Cluster Themes 0.7.5:** the Sport and M rev scales end at 7000 rpm, like the M40i's own cluster (they read to 8 before). The red marks always cover at least the last 500 rpm, with the yellow ones in the 700 rpm before them.
- **Cluster Themes 0.7.4:** the M theme rebuilt against the M8 photo. Bowed glass rev blades with a red marker at the rpm, charcoal cards, white gear and speed, and the tyre pressure and temperature block (from the car's tyre monitor) in place of the G-meter.

## Nov 5 2026

- **Cluster Themes 0.7.3, HUD Widgets 0.5.3:** the calibration grids carry a line of text drawn by a shader from a glyph atlas, a test for a lighter way to draw readouts.
- **Cluster Themes 0.7.2, HUD Widgets 0.5.2:** the drawing engine can use several connections to cluster-render (8 layers each), counts the pixel memory a layout costs, and sends only the pixels of text that changed.
- **Cluster Themes 0.7.1, HUD Widgets 0.5.1:** the shift lights come on from 3000 rpm, so they are not dark when revving parked.
- **Cluster Themes 0.7.0:** the Dials theme is removed after the car test.
- **Cluster Themes 0.6.0, HUD Widgets 0.5.0:** fixes from the second car test. Every theme fits in the car's limit of 8 layers, backdrops are pure black (dark tints show on the panel), and nothing sits under the hood line or BMW's black gear box. The HUD layouts are fitted to the visible window measured from the grid photo.
- **Cluster Themes 0.5.1:** the M and Sport themes match BMW's own clusters.
- **Cluster Themes 0.5.0:** a Dials theme (removed again in 0.7.0), Sport restyled, 200 mph speed scale.

## Nov 4 2026

- **Cluster Themes 0.4.0:** Sport theme, after BMW's Live Cockpit view.
- **Cluster Themes 0.3.0:** M theme.
- **Cluster Themes 0.2.0, HUD Widgets 0.4.0:** fixes from the first car test. Shapes drew upside down, boost did not show (now read from the engine computer as a backup), and the rpm wobbled at idle. Both apps get an Off option and drive mode switching; the calibration grids are added.
- **Cluster Themes 0.1.0:** first release, with the GT3 race dash.
- **HUD Widgets 0.3.0:** Daily, Sport and Redline layouts.
