# Talking to Maps on cluster (Cat Clusters 0.32, «Карта»)

Maps on cluster (waze-on-cluster) is a separate app with its own licence (GPL). Cat Clusters (MIT) works with it
only through the sockets and files it offers: no code, comment, text or picture of it is in this repo. What follows
is the protocol as we use it, in our own words. The code is `shared/woc_ctl.js` (the sockets, the rules, the exact
bytes) and `shared/page_map.js` (the main screen's card «Карта» and the views «Карта» and «Карта › Ещё»); the checks
are `tools/map_check.js` and `tools/page_check.js`.

Cat Clusters does not need Maps on cluster: without it the card says «не установлена» and nothing else changes
(app.json `requires` is as before). Installing it from Cat Clusters is not part of 0.32.

## 1. What is read, and whose it is

| Path | Owner, mode | What we do with it |
|---|---|---|
| `/dev/shm/waze-on-cluster/ctl.sock` | the render (`hmi_5000`), 0660, group `tm_oap_app` | the render's control socket, newline-delimited flat JSON (values are strings or numbers, never objects). **One owner at a time** (§3) |
| `/run/waze-on-cluster/status.json` | the render, 0644 | the same status line as a file. The render writes it when the line changes (and every second while a turn is held), not on a clock: while it shows the map its frame counts change every second, but an idle line (no phone stream) or "not supported" keeps its time for as long as it stands. The folder is the render's runtime folder, which systemd makes when the service starts and takes away when it stops, so the file being there says the render runs; only a `showing` line older than 10 s counts as none (a render that hangs). Read once a second by `shared/waze.js` alone: the «Карта» section reads waze.js's copy, there is no second reader |
| `/dev/shm/waze-on-cluster/patch.sock` | patchd (root), 0660 `root:tm_oap_app` | the patch daemon's socket: any number of clients. Its presence is how we tell that Maps on cluster is installed |
| `/dev/shm/waze-on-cluster/activation-pending` | patchd, 0644 | `{action, reason, boot}`: patchd's note of a change that takes effect only once the head unit has started again. A `boot` other than `/proc/sys/kernel/random/boot_id` is an old marker and does not count; one without `boot` counts. Read with the boot id at most once in 5 s, only while the card or a view needs it |

The bench overrides the paths with `WAZE_CTL`, `WAZE_STATUS`, `WOC_PATCH`, `WOC_PENDING` and `WOC_BOOT_ID`
(`bench/fake-waze.js --patch`).

The render's status (`W`) is the last line of `ctl.sock` while that socket is ours, however old: the render sends its
owner each change, and a render that stops closes the socket. Otherwise it is waze.js's reading of `status.json`.

From the render's status line we keep (waze.js `_mapOf`; strings cut short, numbers and 0/1 checked, anything else
dropped): `cluster`, `hud`, `hud_width_pct` (in effect), `hud_max_pct`, `hud_x`, `hud_y` (in effect),
`hud_width_asked`, `hud_x_asked`, `hud_y_asked` (the settings), `hud_keep_shown`, `hud_turn_card`, `hud_card`,
`hud_why`, `hud_others`, `hide_bmw_guidance`; and, only when the line has `mirror` (a render that can copy CarPlay's
screen into the theme's window), `source` and the `mirror*` fields.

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

**Never sent**: `aa-*` (Android Auto), `capture-*`, `profile`, `profile-own`, `logs`, and nothing that runs
`systemctl`. Android Auto, drivers' own map settings and the logs stay in Maps on cluster's own page.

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

`patch.sock` takes any number of clients: we hold it while «Карта» or «Карта › Ещё» is seen. When the main screen
comes into view and patchd's last status is older than 5 minutes, we connect, wait for its first status (3 s at
most) and close: at most once in 5 minutes, never while the screen is hidden. A line over 64 KiB without a newline
drops either connection.

## 4. What is allowed when

`ps` is patchd's last status, `W` the render's fresh status, `M` the marker of this boot, and "idle" is `ps` with
`busy` null and `restart.state` not `restarting`.

- **A pair**: `ctl.sock` ours, `patch.sock` held, `ps.own_settings === false`. **The render alone**: `ctl.sock` ours.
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

## 6. `hud_extras.json` v1 (from 0.33; nothing in 0.32)

Cat Clusters 0.33 will write `/dev/shm/cat-clusters/hud_extras.json` for Maps on cluster to draw small marks (0.18) and
the camera (0.19). The schema is flat, as the render's parser reads only flat JSON:

```json
{"v":1,"t_mono":123456789,"ttl_ms":1500,"seq":42,"ind":"off","autoh":"","acc":"","acc_set":"","cam":""}
```

- `t_mono`: the writer's `process.hrtime` in ms (CLOCK_MONOTONIC, the render's `steady_clock`). Fresh while
  `now - t_mono <= ttl_ms`; otherwise nothing is drawn.
- `ind`: `off`, `left`, `right` or `hazard`; `autoh` and `acc`: `""`, `"0"` or `"1"`; `acc_set`: `""` or whole km/h;
  `cam`: kept for later, `""`.
- The writer: its folder made 0755, the file written through a temporary file and a rename, at most 512 bytes, at most
  twice a second, removed at the exit. The reader: `O_NOFOLLOW|O_NONBLOCK`, a regular file of at most 1024 bytes with
  `v` 1, only listed values drawn, unknown keys skipped (another app might make the folder first: the worst it can do
  is wrong marks).

## 7. Licences

The protocol above is facts: command and field names, values, the rules each side keeps. They are written here in our
own words. Nothing of `idrive-apps/apps/robertn_waze_cluster` or `idrive-apps/native/waze-on-cluster` (code,
comments, texts, translations, README) is copied into Cat Clusters; every Russian and English text of the «Карта»
section is our own. `tools/map_check.js` checks it with `MAPS_APP_DIR` (the old app's folder; the step is skipped
without it): none of our phrases of three words or more, Russian or English, is one of the old app's Russian texts or
English keys, case and punctuation aside; the one name allowed is «Только карта (авто)», a 3-word name from the
owner's own plan (C.7 lets those stay). The bench's stand-in patchd (`bench/fake-waze.js --patch`) is written from the
protocol above, not from patchd's code. Changes Maps on cluster itself needs are made in its GPL fork.
