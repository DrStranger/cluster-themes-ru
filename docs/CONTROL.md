# Talking to Maps on cluster (Cat Clusters 0.32 «Карта», 0.33 «Камеры», 0.34 «Карта на HUD», 0.36 the logs, the update)

Maps on cluster (waze-on-cluster) is a separate app with its own licence (GPL). Cat Clusters (MIT) works with it
only through the sockets and files it offers: no code, comment, text or picture of it is in this repo. What follows
is the protocol as we use it, in our own words. The code is `shared/woc_ctl.js` (the sockets, the rules, the exact
bytes) and `shared/page_map.js` (the main screen's card «Карта» and the views «Карта», «Карта › Ещё» and, from 0.36,
«Карта › Подробнее»); from 0.36 also `shared/store_link.js` (the Store's updater, §6c); the checks are
`tools/map_check.js` and `tools/page_check.js`.

Cat Clusters does not need Maps on cluster: without it the card says «не установлена» and nothing else changes
(app.json `requires` is as before: a requirement would make every install of Cat Clusters install Maps on cluster, and
with it the CarPlay patch). Cat Clusters 0.36 can update an installed Maps on cluster through the Store's updater, on
the owner's press, parked, after a question (§6c); it installs nothing that is not there.

## 1. What is read, and whose it is

| Path | Owner, mode | What we do with it |
|---|---|---|
| `/dev/shm/waze-on-cluster/ctl.sock` | the render (`hmi_5000`), 0660, group `tm_oap_app` | the render's control socket, newline-delimited flat JSON (values are strings or numbers, never objects). **One owner at a time** (§3) |
| `/run/waze-on-cluster/status.json` | the render, 0644 | the same status line as a file. The render writes it when the line changes (and every second while a turn is held), not on a clock: while it shows the map its frame counts change every second, but an idle line (no phone stream) or "not supported" keeps its time for as long as it stands. The folder is the render's runtime folder, which systemd makes when the service starts and takes away when it stops, so the file being there says the render runs; only a `showing` line older than 10 s counts as none (a render that hangs). Read once a second by `shared/waze.js` alone: the «Карта» section reads waze.js's copy, there is no second reader |
| `/dev/shm/waze-on-cluster/patch.sock` | patchd (root), 0660 `root:tm_oap_app` | the patch daemon's socket: any number of clients. Its presence is how we tell that Maps on cluster is installed |
| `/dev/shm/waze-on-cluster/activation-pending` | patchd, 0644 | `{action, reason, boot}`: patchd's note of a change that takes effect only once the head unit has started again. A `boot` other than `/proc/sys/kernel/random/boot_id` is an old marker and does not count; one without `boot` counts. Read with the boot id at most once in 5 s, only while the card or a view needs it |
| `/dev/shm/waze-on-cluster/logs.sock` | the logs service, a socket systemd holds (0660, group `tm_oap_app`) | 0.36, §6b: a connection starts the service that saves Maps on cluster's logs. Connected only by a press of «Сохранить журналы карты» |
| `/dev/shm/mgu-updater/updater.sock` | the Store's updater (root), 0660 `root:tm_oap_app` | 0.36, §6c: the updater's socket, open to every app for a few requests. Held only while «Карта › Ещё» or «Карта › Подробнее» is seen |

The bench overrides the paths with `WAZE_CTL`, `WAZE_STATUS`, `WOC_PATCH`, `WOC_PENDING`, `WOC_BOOT_ID`, `WOC_LOGS` and
`MGU_UPDATER_SOCK` (`bench/fake-waze.js --patch`; the last two: `bench/server.js`'s own stand-ins).

The render's status (`W`) is the last line of `ctl.sock` while that socket is ours, however old: the render sends its
owner each change, and a render that stops closes the socket. Otherwise it is waze.js's reading of `status.json`.

From the render's status line we keep (waze.js `_mapOf`; strings cut short, numbers and 0/1 checked, anything else
dropped): `cluster`, `hud`, `hud_width_pct` (in effect), `hud_max_pct`, `hud_x`, `hud_y` (in effect),
`hud_width_asked`, `hud_x_asked`, `hud_y_asked` (the settings), `hud_keep_shown`, `hud_turn_card`, `hud_card`,
`hud_why`, `hud_others`, `hide_bmw_guidance`; `turn_card` and `turn_card_blocked` (0.36: where the turn card sits over
the map on BMW's own cluster view, `off`, `bottom` or `top`, and why the car gives it no turns, `''` none; `''` without
the field); `hud_cam` (Maps on cluster 0.18 and newer: its word on the speed camera
under its HUD arrow, §6; null without the field), `hud_map_when` (0.19 and newer: `always`, or `route` for the HUD map only
while a navigation guides, §5a; `''` without the field); and, only when the line has `mirror` (a render that can copy
CarPlay's screen into the theme's window), `source` and the `mirror*` fields. With `hud_map_when` `route` and the HUD map
on, `hud_why` has three more codes, none of them a fault: `no_route` (no route: nothing of the render's on the HUD),
`route_wait` (the render does not know yet whether a route runs, a minute at most after it starts: nothing on the HUD
either) and `route_soon` (a route runs: the map comes in 3 s).

## 2. What Cat Clusters sends

Every command is one line of JSON ending in `\n`, with its fields in exactly this order (the checks compare bytes).
Nothing is ever sent by itself, on a timer, in a loop or because something changed: each line follows one press of
the owner's, and where a question comes first (§5), only its «Да».

To the render (`ctl.sock`), the values as strings except `guide`'s `hide`, as the render's protocol has them:

| Press | Lines |
|---|---|
| Показывать на: Приборке / HUD / Приборке и HUD / Нигде | `{"cmd":"cluster","on":"1"}` `{"cmd":"hud","on":"0"}` (and the other three pairs of 0 and 1) |
| HUD size | `{"cmd":"hud","hud_width_pct":"60"}` (0: the standard box) |
| HUD place | `{"cmd":"hud","hud_x":"10","hud_y":"-20"}` |
| Over BMW's windows | `{"cmd":"hud","hud_keep_shown":"1"}` |
| The turn arrow on the HUD | `{"cmd":"turn_card","hud":"1"}` |
| Hide BMW's turn arrow | `{"cmd":"guide","hide":1}` |
| Карта на HUD: Всегда / Только с маршрутом (0.34; Maps on cluster 0.19) | `{"cmd":"hud_map","when":"always"}` / `{"cmd":"hud_map","when":"route"}` |
| Карточка поворота: Вверху карты / Внизу карты / Нет (0.36; on BMW's own cluster view) | `{"cmd":"turn_card","mode":"top"}` / `"bottom"` / `"off"` |
| The theme's window: the phone's map / a copy of CarPlay | `{"cmd":"mirror","mode":"off"}` / `{"cmd":"mirror","mode":"carplay"}` |
| Crop | `{"cmd":"mirror","crop":"map"}` / `"map_cards"` / `"full"` |
| Larger, smaller, no zoom | `{"cmd":"mirror","zoom":"+1"}` / `"-1"` / `"0"` |
| Shift | `{"cmd":"mirror","shift":"up"}` / `"down"` / `"left"` / `"right"` / `"reset"` |
| Frames a second | `{"cmd":"mirror","fps":"5"}` / `"10"` / `"15"` |

To patchd (`patch.sock`), numbers as numbers (patchd refuses `"1"` for 1), never a `profile`:

| Press | Line |
|---|---|
| the pair of «Показывать на» | `{"cmd":"cluster","on":1}` `{"cmd":"hud","on":0}` |
| the pair of the size | `{"cmd":"hud-size","hud_width_pct":60}` |
| the pair of the place | `{"cmd":"hud-pos","hud_x":10,"hud_y":-20}` |
| the pair of «Поверх окон BMW» | `{"cmd":"hud-keep-shown","on":1}` |
| Включить карту / Обновить карту | `{"cmd":"apply","panel":"high","mode":"avb"}`; with `,"view":"map"` at the end when patchd's status says the view is `wide` or `classic`. `mode` must be `avb`: without it patchd falls back to `fifo` and the map stops coming |
| Выключить карту | `{"cmd":"revert"}` |
| Перезапустить iDrive | `{"cmd":"reboot"}` |
| Вернуть карту на HUD / Перезапустить CarPlay | `{"cmd":"carplay-restart","confirm":1,"lever":"P","speed_kmh":0,"call":null,"by":"cat-clusters"}` (`"lever":null` when the car does not tell the lever) |
| Обновить состояние | `{"cmd":"status"}`, at most once in 10 s |

To the logs service (`logs.sock`, 0.36, §6b): `{"cmd":"save"}` on «Сохранить журналы карты», and nothing else.

To the Store's updater (`updater.sock`, 0.36, §6c): `{"op":"hello","id":"cat_clusters","version":"<the app's>","language":"en"}`
at each connection, and on «Да» of «Обновить «Карты на приборах»» `{"op":"install","id":"waze-on-cluster","rid":<n>}`;
nothing else.

**Never sent**: `aa-*` (Android Auto), `capture-*`, `profile`, `profile-own`, patchd's `logs`, the snapshot and the copy
test, nothing that runs `systemctl`, and to the updater no request of any other kind (no reading of the sources, no
install of a tool that is not there, no removal, no head-unit restart, nothing that needs the Store's secret). Android
Auto and drivers' own map settings stay in Maps on cluster's own page.

What we listen to on `patch.sock`: `status`, the `*-reply` of what we sent, `refused`, `carplay-restart-reply` and
`reboot-reply`. Everything else (its log lines, capture, profile and Android Auto events) is skipped.

## 3. The pair rule, and one owner of `ctl.sock`

**Pairs.** The render applies `cluster`, `hud`, the HUD map's size, place and «over BMW's windows» at once but does
not keep them; patchd keeps them (`map.state.conf`), and the render reads that file only when it starts. So each of
these five is sent as a pair in one press: first every line to the render, then every line to patchd, without
waiting in between (patchd writes them together 500 ms after the last and answers each). The render keeps `guide`,
`turn_card` and `mirror` itself: those go to the render alone.

A pair goes only when both sockets are ours and patchd's last status says `own_settings: false` (no driver has map
settings of his own). Otherwise not a byte goes to either socket and the rows say why. When patchd answers a pair with
`ok: false`, the page says so (our words, its reason under them) and puts the render back to the `settings` patchd
sent (`cluster`, `hud`, `hud_width_pct`, `hud_offset_x` / `hud_offset_y` as `hud_x` / `hud_y`, `hud_keep_shown`),
sending only the values that differ from what the render shows. With `refused: "profile"` we count `own_settings` as
true until patchd's next status.

**One owner.** `ctl.sock` takes one connection; a second one gets exactly one line,
`{"ev":"status","state":"error","target":null,"page":null,"reason":"busy"}`, and is closed. Connecting or leaving
changes nothing on the map. Maps on cluster's own page holds the socket while it is open; without its page it makes
short connections when the driver profile changes. Cat Clusters holds it **only while «Карта» is the top view and the
screen is seen**: it connects when the view opens or the screen comes back, and on leaving (Back, «Ещё ›» over it, the
screen hidden, the app's exit) it ends the connection and destroys it a second later. At any other time it has no
connection to it at all. Told "busy", the view says «Открыты «Карты на приборах»…», the rows that need the render are
off, and it tries again after 1 s (the old page lets go a moment after it hides), then every 5 s, one connection at a
time, only while the view is seen. While we hold it, the old app's short profile connection would get "busy"; the
owner uses shared settings (`own_settings: false`), for which a profile change sends the render nothing, so nothing
is lost.

`patch.sock` takes any number of clients: we hold it while «Карта», «Карта › Ещё» or «Карта › Подробнее» is seen. When the main screen
comes into view and patchd's last status is older than 5 minutes, we connect, wait for its first status (3 s at
most) and close: at most once in 5 minutes, never while the screen is hidden. A line over 64 KiB without a newline
drops either connection.

## 4. What is allowed when

`ps` is patchd's last status, `W` the render's fresh status, `M` the marker of this boot, and "idle" is `ps` with
`busy` null and `restart.state` not `restarting`.

- **A pair**: `ctl.sock` ours, `patch.sock` held, `ps.own_settings === false`. **The render alone**: `ctl.sock` ours.
  «Карта на HUD» (0.34) is the render's alone, as the HUD's turn arrow: the row is there only while the render's status
  has `hud_map_when` (Maps on cluster 0.19 and newer), and a press sends its line only when the status says the other
  value (the asked value is shown until a status has it, 3 s at most). Nothing goes to patchd for it, ever.
- **Включить карту**: idle, no `ps.pending` and no `M`, `ps.conflict` not starting with `built in` or `not supported`,
  and the patch is not in place (`original`, `unknown`, `error`), or out of date (`patched` with a `mode` other than
  `avb`, a non-null `safe`, or `mapurl` `outdated`; the button then says «Обновить карту»), or `removed: "user"`, or
  `recovered`. A `wide` or `classic` view gets `"view":"map"`. The card says «нужно включить карту» / «нужно обновить
  карту» by these rules on patchd's last status, held or from the main screen's look.
- **Выключить карту**: idle and `ps.removable === true`.
- Both restart CarPlay at once where patchd can (its apply and revert kill and start CarPlay, as `carplay-restart`
  does): so, beyond the contract's C.5, both only **parked** (below) and after a question that says CarPlay's screen
  goes dark for 15-20 s and a call may drop («Включить карту?», «Обновить карту?», «Включить карту снова?» after boot
  recovery, «Выключить карту на приборах?»). Not parked: the button is there but off, with the reason under it.
- **Перезапустить iDrive**: idle, a change waiting (`ps.pending` apply or revert, `ps.carplay` deferred, or `M`), past
  `ps.restart.possibleAt`, parked, asked first. Otherwise the row says why («можно снова через N мин»).
- `apply`, `revert` and `reboot` go once per press: after one is sent, the same is not sent again until patchd's next
  status or its refusal (10 s at most).
- **Вернуть карту на HUD** is shown while `W` says the phone's map is lost (`hud` 1 with `hud_why` `stream_lost`, or
  `cluster` 1 with a `reason` starting `Stream lost`; the second is «Вернуть карту»). It and «Перезапустить CarPlay»
  («Карта › Ещё», the same without the lost map) can be pressed when `ps.carplay_restart` is there with `possible`
  true, its `state` not `restarting`, past its `possibleAt`, `left` above 0, idle, nothing pending, the patch in
  place, parked and no demo. «Да» checks all of it again; what changed is said and nothing is sent. After patchd
  refused one, the button stays off under that refusal until patchd's next status (a refusal that passes by itself,
  `busy`, `lock` or `record`, a minute at most; `limit` until its `possibleAt`). With `possible` false there is no
  button: «Перезапуск CarPlay: до перезапуска iDrive нельзя» with patchd's reason, and the card names no button.
- Each change of that button (on, or off and why) is one line in the log, `map: the CarPlay restart button off
  (moving)`, while a «Карта» view is seen: how it behaved on the move is read from the log after the drive.
- **Карточка поворота** (0.36) is the render's alone, as the HUD's turn arrow: the row is there only while the render's
  status has `turn_card` and the map is on the cluster outside a theme (`hosted` 0); a press sends its line only when the
  status says another value. A render without `turn_card` (before 0.20) gets the row dim, «после обновления», no press. With `turn_card_blocked` set the row says the card stays empty (the car's cluster shows no
  navigation view).
- **Сохранить журналы карты** (0.36, §6b): parked, not while a save runs, one press a line and the next at least 10 s
  later; not offered while Maps on cluster is not installed. The service closing its socket mid-save ends «saving» on our
  side («нет ответа»).
- **Обновить «Карты на приборах»** (0.36, §6c): parked, after a question, only for an installed Maps on cluster the
  Store has newer, and only while the updater installs nothing else.

**Parked** (stricter than the demos' rule): no demo; the car's own speed (Vehicle2 `statusCarSpeed2`, read every
second through the signal hub while a «Карта» view is seen: a standing car notifies nothing) no older than 2 s and
under 1 km/h; the lever `P` when the car tells it, else no gear in and under 1 km/h for at least 5 s, counted from
samples seen: whatever was seen before the views were left, or before a gap of over 2 s in the samples, counts for
nothing. Each reason has its words: «идёт демо», «нет скорости машины», «машина едет», «рычаг не в P», «стоим, ещё
N с». The request then says `lever: "P"` or `null`, `speed_kmh: 0` and `call: null` (Cat Clusters cannot see a call).

## 5. `carplay-restart` (Maps on cluster 0.17)

The command makes patchd restart CarPlay on its own, with the same kill and start as its `apply` (no `systemctl
restart` or `stop`), to get back a phone's map that the render dropped; that happens most when the render itself was
restarted while the phone streamed (an update of Maps on cluster, say). patchd cannot check the lever, the speed or a
call, so it believes the client: it says no only when the request itself claims the lever is not in P, the car moves,
or a call is on. Its fork's `patch/PATCH.md` ("Activation") has the command's own description.

- Request fields: `confirm` exactly 1; `lever` `"P"` or null; `speed_kmh` exactly 0; `call` 0, 1 or null; `by` a short
  name for its log.
- Answers: to the asker `{"ev":"carplay-restart-reply","ok":true,"state":"restarting"}` or `ok: false` with `code`,
  `reason` and, for `limit`, `possibleAt`; then to every client `{"ok":true,"state":"done","ms":…}` or
  `{"ok":false,"state":"failed","code":"error"|"stock","reason":…}`.
- Codes: `confirm`, `lever`, `moving`, `call`, `busy`, `unsupported`, `pending`, `boot-limit`, `limit`, `blocked`,
  `not-patched`, `not-armed`, `lock`, `record`; and `error`, `stock` for a failure. The page says each in its words
  (`page_text.js` `restartCode`) with patchd's reason under them.
- Limits: one per 2 minutes (the head unit's sleep counted), 5 per head-unit start (a sleep does not end it: more
  only after iDrive restarts). A refused or failed one is never asked again by itself.
- Status: every patchd status has `carplay_restart: {possible, blocked?, state, code?, reason?, at?, possibleAt?,
  left}`; `possible` false means this head unit cannot restart CarPlay alone (no restart entry loaded this boot, or
  systemd without patchd's drop-in), null not known yet. During a restart the status says `busy: "carplay-restart"`,
  and `state` keeps describing the patch itself. Maps on cluster 0.16.10 has no such field: the page then says
  «Обновите «Карты на приборах» или переподключите телефон» instead of the button.
- What the page does: the question (CarPlay's screen goes dark for 15-20 s, a call through CarPlay may leave the car
  or drop, parked only); the line; no first answer in 5 s: «нет ответа», not asked again, the button off until patchd
  says something (a minute at most; a first answer that comes later is still taken: patchd's checks and its lock can
  take that long); «Перезапускаю CarPlay…», «CarPlay
  перезапущен, ждём карту…»; then the HUD map shown again (`hud_why` "" or `shared`) within 60 s gives «Карта
  вернулась» for 3 s, else «Карта не вернулась…». When the views were left meanwhile and the end's own line missed,
  patchd's status at the next look says how it ended. An end («нет ответа», a refusal, «не вернулась») stays 10 min
  at most. The log has `map: carplay-restart asked (lever P|unknown, 0 km/h)` and a line for each answer, never a
  position.

## 5a. HUD map only with a route (Maps on cluster 0.19)

Maps on cluster 0.19 keeps a setting of its own, `hud_map_when`: `always` (the default, the HUD map whenever the HUD is
on, as up to 0.18) or `route` (the HUD map only while a navigation guides). Cat Clusters sets it from «Карта» › «Карта
на HUD» with the one line of §2 and reads it back from the status (§1).

**What the render promises with `route`** (its side, in our words): without a route nothing of its own is on the HUD,
neither the map nor its card (the turn arrow and the camera's plate under it live only on its HUD map); the status says
`no_route`, or `route_wait` while it cannot tell yet. When a route starts the status says `route_soon` for at least 3 s
before the map comes, and the status file is written at once when this changes. When the route ends the map stays
30 s, and then goes before the status says `no_route`. A camera never brings the map: only the route does.

**What Cat Clusters does** (`shared/hud_auto.js`, `hud.js` `_wocHeld` / `_wocCheck`): `smart` is the render's fresh status
with `hud_map_when` `route` and `hud` 1; `free` is `smart` with `hud_why` `no_route` or `route_wait`. While `smart` and not
`free`, the HUD engine draws nothing at all, whatever layout is picked; otherwise it draws as before. It hears the status
from the cluster engine's `waze.js` at once (`onHud`, the file read once a second) and every second from its claim timer;
the layers go in the call that hears it, and every rebuild reads the status first (the HUD's own switch turned on mid-route
draws nothing). So at a route's start the layout goes within about 1.1 s of the status, and the map comes at 3 s: the glass
shows only BMW's own speed and sign in between (about 2-3 s, and the HUD's target may be let go for a moment then). At a
route's end the map goes first, then the status says `no_route`, then the layout is built again (1-3 s). A map lost while
the route runs (`stream_lost`, `frozen`, a slot taken …) is not free: the HUD stays BMW's own and «Вернуть карту на HUD»
brings the map back (the main screen says the map's reason then, not «HUD: карта»). The HUD engine's own switch off or the
layout «Нет» leaves the HUD to BMW, as before. «Авто» is a HUD layout like any other (picked by «Поставить «Авто»» or
anywhere else). The speed camera follows the same rule: under the render's arrow while its map is up, in our layout's
directions window without a route, and on the cluster only while our engine has stepped aside and the map is not up yet, or
is lost; never a second client on the HUD. Without a route `hud_cam` normally says `absent` or `stale`: Cat Clusters writes
a camera into `hud_extras.json` only while the render draws it (§6), so that is no fault.

With Maps on cluster 0.18 or older there is no `hud_map_when`: no row, no stepping aside, everything as in 0.33.

## 6. `hud_extras.json` v1 (from Cat Clusters 0.33 and woc 0.18)

Cat Clusters 0.33 writes `/dev/shm/cat-clusters/hud_extras.json` for Maps on cluster 0.18 to draw the speed camera in a
plate under its HUD arrow (the marks `ind`, `autoh`, `acc`, `acc_set` stay empty until a later release). The schema is
flat (the render's parser reads only flat JSON: a nested `{"cam":{…}}` would drop the whole line), the keys always in
this order, the exact bytes:

```json
{"v":1,"t_mono":5123456,"ttl_ms":1500,"seq":17,"ind":"","autoh":"","acc":"","acc_set":"","cam":"point","cam_type":"fixed","cam_lim":60,"cam_m":350,"cam_avg":0,"cam_over":12,"cam_tone":"a"}
```

| Key | Values |
|---|---|
| `v` | 1 |
| `t_mono` | the writer's `process.hrtime` in whole ms (CLOCK_MONOTONIC, the render's `steady_clock`) |
| `ttl_ms` | 1500: fresh while `now - t_mono <= ttl_ms`; otherwise nothing is drawn |
| `seq` | +1 at every write, modulo 2^31 |
| `ind`, `autoh`, `acc`, `acc_set` | `""` (later) |
| `cam` | `""` (none), `point`, `avg_ahead`, `avg` (inside a section), `zone_ahead`, `zone` (inside a zone) |
| `cam_type` | `fixed`, `red_light`, `average_section`, `mobile_zone`, `zone` |
| `cam_lim` | 0 (not known) or 5..250 km/h |
| `cam_m` | 0: no distance (a zone's circle, a mobile spot, a toll ticket); else 10..99999, already in the display's steps (10 m under 500, 50 m to 1000, 100 m to 9.9 km, then km): ahead, to the camera, the section's or the zone's start; inside, what is left |
| `cam_avg` | 0..400: a section's own average (only `avg`), else 0 |
| `cam_over` | 0..250: how much faster than the limit, only while amber or red, else 0 |
| `cam_tone` | `n` (at or under the limit), `a` (over it), `r` (over it by more than the owner's «Красный при превышении на») |

With `cam` `""` every `cam_*` is written empty or 0 and the tone `n`. At most 512 bytes (about 200).

- **The writer** (Cat Clusters, `shared/hud_extras.js`): its folder made 0755 and checked before each write (a folder,
  not a link, of the app's own user; its mode put back to 0755, the app's umask may be 077); another user's folder or no
  folder: nothing written, and the camera goes to our own HUD layout at once; a failed write moves it there at once when
  the last good file holds no camera (a camera's first write), else once that file is older than its `ttl_ms`
  (`down()`), so a write that fails in the middle of a camera and works on the next 250 ms tick moves nothing. Without our layout the page says «папка занята другим приложением» or «не могу записать файл для
  «Карт на приборах»» in amber; with it, «в раскладке …». The file goes through `.<pid>.tmp` in
  that folder, chmod 0644, a rename. At most once in 500 ms; while a camera shows, written again every 1000 ms (a new
  `t_mono`); the camera gone: one write with `cam` `""`, then nothing. Removed at the exit and with «Камеры:
  предупреждать» off. Written only while Maps on cluster draws the camera (its route below); otherwise `cam` `""`.
- **The reader** (woc 0.18): `O_NOFOLLOW|O_NONBLOCK`, a regular file of at most 1024 bytes, `v` 1, read at most every
  250 ms (and once more when the copy in hand would go stale first), freshness worked out at each look; only listed
  values drawn, out of range ones as none or 0, unknown keys skipped (another app might make the folder first: the worst
  it can do is a wrong plate of listed values).
- **`hud_cam`** in Maps on cluster's status (every line, after `hud_card`): the first that applies of `no_room` (its
  HUD map shown, but the tall card with the plate does not fit that HUD: by its geometry, whatever the file says),
  `no_map` (a camera in the file, no HUD map), `stale` / `absent` / `bad` (the reader's state), `on` (the plate drawn),
  `none` (the file fresh, `cam` `""`). No field: woc older than 0.18. `hud_card` stays about the arrow only.
- **Who draws** (Cat Clusters `shared/cams_show.js`): Maps on cluster (its status fresh, its map on the HUD with
  `hud_why` `""` or `shared`, `hud_cam` there and not `no_room`, and the file written), else our own HUD layout in its
  directions window, else nowhere (the page says why). A file that cannot be written is tried again with each write of a
  camera; Maps on cluster takes the camera back once it is written. Never a new HUD client for a camera. Where both
  change, up to 1.5 s with no plate or with two (the status comes once a second). With «Карта на HUD: Только с
  маршрутом» (§5a) the render draws it only while its map is up: at `no_route` and `route_wait` our layout does (its
  directions window), at `route_soon` (the seconds before the map), while the map is lost on a route, and with `hud_cam`
  `no_room` nobody does on the HUD (our engine has stepped aside: `wocHeld`; the page says it grey for the seconds before
  the map, amber for a lost map and for no room); the camera is on the cluster all the same. The seconds before the map
  are `route_soon`, `no_picture`, and `no_renderer` while `hud_state` is `starting` (just after the map comes on, the
  render's new HUD feed is not linked yet); `no_renderer` in `error` (the render away for long) is a lost map.

## 6a. The next turn (status fields; read by Cat Clusters 0.28, used for the cameras from 0.36)

Maps on cluster puts the route's next turn into every status line (`status.json`), never a road name: from 0.16.9
`turn` (the kind: `none`, `straight`, `slight_left`, `left`, `sharp_left`, the same to the right, `uturn` and
`uturn_right`, `keep_left` or `_right`, `exit_left` or `_right`, `roundabout`, `arrive`, `arrive_left` or `_right`,
`other`), `turn_exit_deg` (at a roundabout: the exit's angle in degrees, 0 straight on, growing clockwise), `turn_dist` (the
distance as the phone shows it, `""` none), `turn_src` (`carplay`, `aa`, `bmw`, `""`), `turn_age_ms` (ms since the
turn was set or confirmed when the line was written, -1 none). From 0.20 (turn format 2) these follow, in this order:
`turn_v` (2), `turn_kind` (the kind; a roundabout also where traffic keeps left, which `turn` calls `other`), `turn_m`
(metres to the turn as received, -1 none), `turn_m_exact` (1: the phone's own metres, 0: worked out from the shown
value), `turn_m_age_ms` (ms since that value came, -1), `turn_angle` (the exit road's angle, degrees clockwise from
straight on, -179..180, null none), `turn_side` (the side traffic keeps to there: `right`, `left`, `""`),
`route_state` (`guiding`, `rerouting`, `""`), `turn2` (the turn after it, the same names, `none`) and `turn2_gap_m`
(metres between the two, -1). A field only ever gets added; an older Maps on cluster sends none of the new ones.

**What Cat Clusters does** (`shared/waze.js` keeps the fields with the file's write time; `shared/nav.js` `routeOf`
makes one turn of them): the kind from `turn_kind` when `turn_v` is 2 or more, else from `turn`; the metres and the
display step from the shown text (`wocMetres`: "1,5 km", yards, miles, fractions); its age `turn_age_ms` plus the
file's own; the exit (`turn_angle`, else `turn_exit_deg`), the angle, side, state and next turn from format 2 only.
The text's metres go to 4 decimals (the recorder's `turn_m` cell gives them back to the bit). 0.36 does not take
`turn_m` yet (`WOC_OWN_M` off: with it the route sim's city turn gave 75 false warnings of 493, where the gate allows
73); flipping that one constant makes it read `turn_m` first, the text as the fallback.
- **The cameras' route gate** (`shared/cams_match.js` `setRoute`, given before each fix by `shared/cams.js`): a left,
  right or sharp turn, or a roundabout whose exit is more than 30 deg off straight on where traffic keeps right, at most
  3 s old, not while `route_state` is `rerouting`: a camera more than 60 m (or the tolerance) past the turn on the road
  the car leaves is not shown, one shown there goes (`route-drop` in the drive's log line) and stays out until that turn
  is behind. Slight turns, U-turns, exits, forks, arrivals and `other` change nothing.
- **The trip recorder** (`shared/rec_signals.js` `turnTick`): the 13 turn columns (`turn` .. `turn2_gap_m`, the turn
  as the gate took it) and the 3 sent ones (`turn_m_sent`, `turn_m_sent_exact`, `turn_m_sent_age_ms`: `turn_m`, its
  exactness and its age as Maps on cluster sent them, whether the gate takes them or not), sampled each time waze.js
  has read the file anew (about once a second), empty where the status says nothing.

## 6b. The logs (Cat Clusters 0.36)

Maps on cluster 0.19 has a small service of its own that packs its logs into an archive and lets a phone joined to
the car's Wi-Fi hotspot download it over http. Its socket (`logs.sock`, §1) takes flat JSON lines; a connection is what starts the
service, and it stays up while a client is connected, while a save runs, and for 15 minutes after the last save.

- **What we send**: `{"cmd":"save"}`, once per press of «Сохранить журналы карты» («Карта › Ещё»), parked (§4), and not
  again within 10 s or while the service says a save runs.
- **What it says** (at the connection and at each change): `{"ev":"state","url","saving","error","saved","archives"}`:
  `url` the page's address with its one-time token (`http://<the hotspot's address>:<port>/<token>/`, null while the
  hotspot has no address), `saving` true while it packs, `error` `no-space`, `too-large` or `failed` (else null), `saved`
  the last archive's name, `archives` the archives kept, newest first (`name`, `size`, `mtime`).
- **What the page does**: the button and, under it, «Сохраняю журналы…», then «Сохранено. На телефоне в точке доступа машины
  откройте:» with the address as it came (an address of the shape above, else none), «Адреса нет: включите точку доступа
  Wi-Fi машины…» without one, or the error in our words. The address is drawn on the screen only: the log says
  `map: logs saved (N KB)` and never the address or its token. The connection is ours from the press until «Карта ›
  Ещё» is left; then it is closed (the service keeps the page 15 min after the save, and the address shows that long).
  No connection at all without a press, and no answer in 5 s (or no socket: an older Maps on cluster) is said so.
- The archives are the service's own (scrubbed there); Cat Clusters never reads, copies or uploads them.

## 6c. The update of Maps on cluster through the Store (Cat Clusters 0.36)

The Store's updater (mgu-updater, its own program) keeps a socket every app may use for a few requests (§1). Cat
Clusters uses one of them, an install request for the tool `waze-on-cluster`, and only to update it. The code is
`shared/store_link.js`; «Карта › Ещё» draws it (`page_map.js`).

- **The connection**: held while «Карта › Ещё» or «Карта › Подробнее» is seen, closed on leaving; lost while seen, tried
  again 5 s later. At each connection a `hello` (§2) says who we are; its `language` `en` keeps the other languages'
  texts out of the updater's lines.
- **What the updater says**: its whole state as one JSON line (`"type":"state"`), at the connection and at each change.
  From it we keep `busy` (what it installs now: `id`, `phase` download / build / verify / install / check, `progress`,
  `total`), `rebooting`, and of `components` the row whose `id` is `waze-on-cluster`: `installed` (null: not installed),
  `version` (the source's), `status` (`update` when the source has a newer version), `blocked`, `queued`, `pendingReboot`,
  `problem`, `error`. Lines up to 1 MiB are read; a longer one drops the connection.
- **The request**: `{"op":"install","id":"waze-on-cluster","rid":<n>}` after «Да» of the question «Обновить «Карты на
  приборах»?» (the map on the cluster and the HUD drops for a moment while the render restarts; «Вернуть карту на HUD» if
  the phone's map does not come back, «Вернуть карту» when the HUD shows no map; parked only). Only when: the row says installed and `status` `update`, not
  `blocked`, the updater installs nothing (`busy` null, the row not `queued`), not `rebooting`, no request of ours
  waiting, queued or running, and parked (§4), checked at the press and again at «Да». One press, one line; nothing by
  itself, ever: no request on a timer, after a change, or again after a refusal or no answer.
- **The answer** carries our `rid`: `{"type":"error","op":"install","error":"<its words>","rid":n}` (a refusal: said in
  our words by its kind, its words in «Подробнее»), or its state (queued or running: we follow the row; the row's
  `error` with nothing queued: not updated). No answer in 10 s: said so, not asked again. Then the row's `busy` says the
  download's percentage and the install, and `installed` reaching the version asked says done («Обновлено до X»; with
  `pendingReboot`, «заработает после перезапуска iDrive»). The tool's own install restarts the render: while the phone
  streams that loses the phone's map (§5), and «Карта › Ещё» shows the restore button right under the update's line,
  named as in «Карта»: «Вернуть карту на HUD» for the HUD's map, «Вернуть карту» for the cluster's alone (§4).
- The log: `store: update of Maps on cluster asked (A -> B)`, `taken`, `refused (code): …`, `updated to B`, never a
  position.

## 7. Licences

The protocol above is facts: command and field names, values, the rules each side keeps. They are written here in our
own words. Nothing of `idrive-apps/apps/robertn_waze_cluster` or `idrive-apps/native/waze-on-cluster` (code,
comments, texts, translations, README) is copied into Cat Clusters; every Russian and English text of the «Карта»
section is our own. `tools/map_check.js` checks it with `MAPS_APP_DIR` (the old app's folder; the step is skipped
without it): none of our phrases of three words or more, Russian or English, is one of the old app's Russian texts or
English keys, case and punctuation aside; the one name allowed is «Только карта (авто)», a 3-word name from the
owner's own plan (C.7 lets those stay). From 0.36 the same step also reads Maps on cluster's README, the old app's
README and their Store texts (`IA_DIR`, the idrive-apps folder; else two folders above `MAPS_APP_DIR`): no run of 7
words of our English and none of 4 of our Russian is in them. The bench's stand-ins (patchd: `bench/fake-waze.js
--patch`; the logs service and the Store's updater: `bench/server.js`) are written from the protocol above, not from
their code. The Store's updater is a GPL program too: §6c is its protocol as we use it, in our words. Changes Maps on
cluster itself needs are made in its GPL fork.
