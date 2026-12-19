# Trip reports, records and the Telegram bridge

The receiver turns every finished trip into a short report: distance, time, speeds, the 0-100 and 80-120 runs (the
car's own times since Cat Clusters 0.31, else found in the rows), temperatures, tyres, warnings only when something is
wrong. The owner sees it on the trip page and on
«Рекорды», and gets one Telegram message per trip. This file is for whoever changes that code.

| part | files | runs in |
|---|---|---|
| the receiver's module | `lib/report_web.js` (sweep, queue, actions), `lib/report_calc.js` (runs, tyres, warnings; the runs' search is `../shared/runs.js`, the car's own timer), `lib/report_text.js` (Russian texts), `lib/report_pages.js` (pages), `lib/report_store.js` (files), `lib/report_io.js` (careful file access) | `receiver` (it has the trips; no network) |
| the bridge | `tg/main.js` (loops, binding, commands, sending), `tg/bot.js` (Bot API client) | `tg` (outbound to api.telegram.org only; sees only `data/tg`) |
| tests | `../tools/report_check.js` | Node 20+, offline |

`receiver.js` loads `lib/report_web.js` by itself (`MODULE_FILES`); nothing else in the receiver knows about reports.
The receiver never reads `RECV_TG_TOKEN`: only the bridge does. The two processes talk through files in `data/tg`
only.

## When a trip is done

A trip's view (`trips.js tripView`, from the receiver's in-memory index) is:

- **final**: its last segment by seq says `final: true` (the car writes that at `end`, `sleep`, `provider`, `off`,
  `exit`) and no seq from 0 to the last is missing;
- **partial**: otherwise, once nothing came for `RECV_REPORT_WAIT_H` hours (default 6, 1-72): the car may have lost
  segments (its ring on the flash) or the last one never came.

A report remembers its **basis** `{segs, last_seq, final, missing_n, calc}`. When a later segment changes it, the
report is computed again quietly: there is never a second message. A variant of a seq (same seq, other bytes) does not
change the basis. `calc` is the calculation's version (3 since receiver 0.34.0, the drive modes' time; 2 since 0.31.1,
the car's own runs; reports of 0.31.0 have none): an older report is computed again once, quietly, three a minute; until then its trip page says «Отчёт
скоро пересчитается по новым правилам». Reports without a `calc` (0.31.0) go before any other trip, oldest first: a
report's records are judged against the earlier trips' runs in `index.json`, and 0.31.0 kept there the rows' estimate
without a source also for a trip the car timed, so a newer trip judged against it would take a slower time of the
car's for a record, for good (review S-1 of 17.12.2026). A trip that ends meanwhile waits for those (its message too:
silent after an hour). Reports of `calc` 2 have the same runs as 3 (`RUNS_CALC` in `report_web.js`; 3 adds only
`modes`), so they wait with the other older trips by their trip's end, and a trip that ends after the update goes
first.

The sweep is a timer of the module: first after `cfg.reportFirstMs` (120 000 ms), then every `cfg.reportSweepMs`
(60 000), at most `cfg.reportBatch` (3) trips per pass, one at a time. After the reports of an older `calc`, trips
that ended within the last day go first (their message is waiting), then the older ones, each group oldest first. A
first start over old data catches up three trips a minute. The first pass waits so that the start stays light
(`receiver_check` §14 measures the heap of a child receiver in its first seconds; with the delay set to 0 it still
passes, 21.5 MB peak against 21.2: the calculation streams). A report that failed (a disk error) is tried again after
an hour, or when its basis changes.

The calculation streams: segment after segment (`trips.js eachSegment` over `store.readSegGz`); between segments it
keeps a few numbers, the last 30 s of rows' conditions (for the runs) and two bounded tyre windows. A 3 h trip (180
segments, 108 000 rows) takes about 0.6 s and about 21 MB of heap at its peak, garbage included (`report_check` §9
runs it under a 40 MB limit).

## Runs

**The car's own** (Cat Clusters 0.31 and later): the app times every 0-100 and 80-120 itself (`shared/runs.js`, on
each speed sample as it arrives) and lists them in the meta of the segment that closes next, `meta.runs` (at most 8,
each checked by `rec_format.cleanRun`). The report takes them as they are: `t`, `q` (`ok` / `low`), the rate, the gears
at start and finish; `source: 'car'`. The rest of a run's conditions (outside, oil, `drive_mode`, `program`, the
largest `g_long`, the utc of its start, the seq) come from the rows at its `m0`..`m1` by `mono_ms`, also when they are
in the segment before (the last 30 s of rows are kept); a run whose rows never came is taken all the same (`drive_mode`
then the car's bucket). A 0.31 segment with an empty list has no run: the car's timer is the word (it aborted or
dropped what the rows might show).

**The server's own search**, for segments without the list (the app 0.30 and older: the meta line has no `runs`,
`trips.js parseSeg`) and for a segment whose list was refused (`rec_format`'s `meta`/`runs` warning: not a list, a bad
run, more than 8; what is good in it is taken too): the very same timer, `shared/runs.js`, fed with the rows (the same
file and `rec_format.RUN` as the car, so the rules are the car's: the pair and the extrapolation at the start, the
wheel sensors' dead zone, the abort when the extrapolation is held at its bound, the cancels, the quality, the
implausible ones). `source: 'rows'`. How the rows feed it:

- a row whose `fresh` bit for the speed is set is a sample at the row's `mono_ms` (an empty cell with the bit: the
  car's "no value"); files without the mask take a change of value as a sample;
- the first row of a stretch gives its held value too: the speed comes on change only, so standing still the last 0
  may be minutes old (or in a segment that was lost);
- the timer's own waits (a finish fixed 300 ms after its sample without the next one, the 500 ms gap) run on a clock
  the rows move;
- rows further apart than 500 ms (the recorder paused), time going back, another boot or a missing segment end the
  stretch: its silence runs out (a finish waiting is fixed, a run open is aborted), and a new timer starts.

A run of the search is kept when the row of its finish is in a segment without the car's list, and when the car has no
run of the same kind in the same boot finishing within 1 s of it (`TH.dedupMs`: the car's list may come with the
segment after the rows that show it). Two boots never match (the mono clock starts again).

Measured on synthetic launches (`report_check` §1, §13): the error is 2-8 ms at 10 Hz with ±30 ms jitter, at 43 Hz,
with the speed on change only, without the mask and with a 3 km/h dead zone (the target: 50 ms at 10 Hz, 20 ms at
43 Hz); the same samples given to `shared/runs.js` directly give the very same runs. Since 0.31.1 a creep under 1 km/h
after standing counts as the launch (the car's rule; 0.31.0's own search refused it), and a launch whose first samples
are lost (the speed reads 0 up to 15 km/h) is no run (0.31.0 went back up to 1 s along the slope).

| rule | value |
|---|---|
| 80-120 | from the last crossing of 80 from below: back under 80 ends the run quietly, so holding 80 adds nothing (review D-2 of 17.12.2026) |
| quality `ok` | the car's (`RUN.OK_HZ`, `RUN.OK_GAP_MS`); `low` is «неточно», never a record |
| kept | 300 runs per trip (the 100 best `ok` of each kind and the latest); `index.json` keeps the 10 best `ok` of each kind and the latest 5 per trip |
| best, records | `ok` before `low`, **the car's own before the rows' search**, then the faster (`cmpRuns`): a trip's best (the message), a report's `records` and the tens of «Рекорды» |
| implausible | the car's `RUN.MIN_S` (0-100 < 3.0 s, 80-120 < 1.5 s): dropped; the search's are counted (`dropped`) |

## Tyres

Per wheel and trip: the median of the fresh pressure samples while driving over 20 km/h (3 at least), `start` (the
median of the first 3 min), `end` (of the wheel's last 3 min), the last value.

Each wheel is compared with **the other wheel of its axle**, not with the median of the other three: the front and rear
pressures differ on purpose (the door sticker: 2.5 front, 2.7 rear gave «ПЛ и ПП ниже» in every message), and an axle
warms evenly (a warmer front axle gave a false «теряет давление» for the rear).

| warning | rule |
|---|---|
| `tyre_slow` «ЗЛ ниже, чем ЗП, три поездки подряд — проверьте давление» | the wheel is 0.15 bar or more under its partner in each of the last 3 trips with tyre data, and in the last no better than in the first of them (0.02 bar of reading noise allowed). 0.15, not 0.10: a 0.1 bar left/right difference is one TPMS step and a gauge's error |
| `tyre_drop` «ПП теряет давление в поездке» | the wheel lost 0.20 bar or more against its partner between `start` and `end` of one trip |

The history is `reports/<car>/tyres.json` (the last 20 trips with tyre data). Two trips, a recovered wheel or another
wheel: no warning.

## Warnings

Only when something is wrong; no data, no warning (never «0 °C»). The constants are `TH` in `report_calc.js`.

| code | rule | why |
|---|---|---|
| `oil_hot` | engine oil max >= 135 °C | above what even hard road driving gives; a track session or a fault |
| `coolant_hot` | coolant max >= 115 °C | the map-controlled thermostat keeps it near 90-110 |
| `gearbox_hot` | gearbox oil max >= 120 °C | above normal use; hot gearbox oil ages fast |
| `cold_revs` | >= 3 s in total with rpm >= 4500 while the oil is known and < 60 °C | cold oil does not protect at high revs |
| `tyre_slow`, `tyre_drop` | see Tyres | |

## Records

`reports/<car>/records.json` is rebuilt from `index.json` at every report: the ten best 0-100 and 80-120 (`ok` only,
the car's own first: `cmpRuns`) with their conditions, source and trips, the latest 20 runs, the highest speed, the largest lateral `g` (by magnitude), the
hardest braking (`g_long` min), the longest trip (km). A trip deleted by `RECV_ON_FULL=prune` keeps its lines, marked
«поездка удалена» without a link. A report's `records` lists the kinds whose best `ok` run beats every earlier trip's
in that order (so the first car's own time is a record over older estimates of the search). The pages mark the car's
own times «машина».

## Files

```
data/reports/                          the receiver's alone (no other container mounts it)
  <car>/index.json                     { v, trips: { <trip>: { basis, at, queued, tg_skip, sort, start, end, runs, ... } } }
  <car>/<trip>.json                    the report (below)
  <car>/records.json, tyres.json, state.json
  tmp/                                 tmp of EVERY file the receiver writes here and in data/tg
data/tg/                               mounted read-write into the tg container
  in/control.json                      R  { bind: { code_sha256, exp, n }, unbind_n, test_n }
  in/answers.json                      R  { v, at, status, last, help }
  queue/<id>.json                      R creates, T deletes   { id, kind: 'trip' | 'test', text, silent, created }
  out/status.json                      T  { v, on, why (null | 'connecting' | 'no_token' | 'bad_token'), bot, at, last_ok, last_err, chat (bool), sent_n, failed_n, burned_n }
  out/chat.json                        T  { chat_id | null, bound_at, bind_n }
  out/sent.json                        T  { v, sent: [{ id, at, ok, code? }] } the last 200
  out/state.json                       T  { offset, applied: { bind_n, unbind_n, test_n }, fails_n, fails_for }
  tmp-n/                               T's tmp
```

Every write is atomic (`files.js writeAtomic`: tmp 'wx' 0600, fsync, rename, fsync the folder). One writer per file:
the receiver never writes `tg/out`, the bridge never writes `tg/in` (`report_check` §10 runs each with the other's
folder at 0500).

**The bridge is not trusted with the receiver's files** (`report_io.js`). The tg container runs as the same uid with
`data/tg` writable, so it could put a link, a FIFO or a huge file where the receiver works. So: the receiver's tmp is
`reports/tmp`, never a folder in `data/tg` (a tmp folder swapped for a link to `..` would make a start-up clean-up wipe
`keys.json`); every folder written into is checked to be a real folder first (`unsafe_dir`); files of `tg/out` are
opened `O_NOFOLLOW | O_NONBLOCK`, must be plain files of at most 1 MiB, and broken JSON is null; tmp clean-up removes
only plain files named like our tmp files, never recursively; a queue file is removed with unlink (a link goes, never
its target). The bridge reads `tg/in` and the queue the same way.

The report (`reports/<car>/<trip>.json`):

```
{ v: 1, car, trip, basis, complete: 'final' | 'partial', computed_at,
  start, end, time_known, tz_min, duration_ms, drive_ms (> 3 km/h), dist_km (by the speed; else GPS), dist_src, avg_kmh, max_kmh,
  runs: [{ kind, t_s, at, seq, gear_start, gear_end, ambient_c, oil_c, drive_mode, program, max_g_long, rate_hz, quality,
          source: 'car' | 'rows' }],
  runs_n, dropped, runs_bad (segments whose meta.runs was refused), best: { '0-100': run | null, '80-120': run | null },
  records: ['0-100', ...],
  temps: { oil_max, coolant_max, gearbox_max, intake_max, ambient_min, ambient_max },
  tyres: { start, end, med, delta (against the axle partner), temps_end },
  state_end: { at, tz_min, odo_km, range_km, fuel_l, fuel_pct, tyres },
  cold_ms, modes: [{ mode, ms }], warnings: [{ code, value?, wheel?, text }], lost, missing,
  queued: null | { at, id }, tg_skip: null | 'bridge_off' | 'no_chat' | 'short' | 'old' | 'no_dir' | 'error' }
```

`modes` (since 0.34.0, calculation 3): the time spent in each `drive_mode`, longest first, at most 32 codes; `[]`
when the trip has no such column. Each step between two rows counts for the earlier row's mode; a hole in `seq`,
another boot, time going back or a pause over 5 s (`TH.modeGapMs`) counts for none. The car's numbers 1..28 become
their names (`MODE_CODES`, the same catalogue as the car's), 0 and 61..63 mean no mode. The trip page shows the shares
in Russian («Режимы езды: Спорт индивидуальный 62%, Комфорт 38%»: whole percents summing to 100, «<1%» for a sliver,
names that read the same merged); a report without `modes` shows no line. A run's `drive_mode` shows in Russian on the
trip page and «Рекорды» too.

## The message and the queue

Plain text (no `parse_mode`), at most 1000 characters, never a coordinate, a place or an address:

```
Ср 16.12 18:42 · 23,4 км · 0:41 · Ø 42 км/ч · макс 142
0–100 4,9 с (машина, рекорд) · 80–120 2,8 с (машина)
Масло 108° · антифриз 96° · КПП 84°
⚠ Масло до 137 °C
https://<RECV_DOMAIN>/t/<car>/<trip>
```

The weekday and time are the trip's start in the car's own zone (`tz_min` of its segments, from the car's clock since
0.30.0: right also on a trip to Greece), else in `RECV_TZ`; a `tz_min` of 0 is used only when `RECV_TZ` is UTC (0 is
also what an unset zone looked like). «машина» marks a time the car took itself (the server's search has no word);
«Поездка (время неизвестно)» when the clock was unset; «Часть сегментов не
дошла» for a partial report; the car's id first when there is more than one car; no link without `RECV_DOMAIN`. The
pages keep `RECV_TZ` like the rest of the site.

A trip is queued (`tg/queue/trip-<car>-<trip>.json`) once, when: the bridge says `on: true` (an old pulse does not
matter: the message waits), a chat is bound, the trip is at least 0.5 km or 60 s of driving, and it ended (or, without
a clock, came) within 24 h. `silent: true` when it ended more than an hour ago (the car was offline). At most 50 files
in the queue: the receiver deletes the oldest.

Since 0.34.0 the receiver also queues a note of each new login to the site and of a login storm (receiver.js
`noteMaker`, README «Пароль»), under the same conditions (the bridge on, a chat bound): «Вход на сайт: iPhone · Safari,
19.12 в 03:15. …», the device label and the time, never an address. Their ids are `test-login-<ms>-<hex>` and
`test-storm-<ms>-<hex>` (the queue takes `trip-` and `test-` only), so «Telegram» lists them as «проверка».

**Once per trip**: the file name is the trip's; before queueing, the receiver looks for that file in the queue and for
its id in the bridge's `sent.json` (the bridge writes `sent.json` before it deletes a file), so a crash between the
queue file and `index.json` never makes a second message; `index.json`'s `queued` mark stops it even when the bridge's
files are gone.

`tg/in/answers.json` is written after every report: `status` («На 16.12 19:23, конец поездки: пробег 12 345 км ·
запас 420 км · бак 38 л · шины, бар: ПЛ 2,4 · ПП 2,4 · ЗЛ 2,3 · ЗП 2,4»), `last` (the latest trip's message), `help`.
No trip yet: «Пока нет поездок».

## The bridge (`tg/main.js`)

- No `RECV_TG_TOKEN` (or a malformed one): `status.json {on: false, why: 'no_token' | 'bad_token'}`, not one request;
  it stays up (a restart loop would be worse) and rewrites `status.json` every 5 min.
- A token: `{on: true, why: 'connecting'}` from the start until `getMe` answers (then `why: null`), so a bridge that
  cannot reach Telegram yet (a boot before DNS, an outage) still gets the messages queued: they wait. /tg says «Мост
  запущен, но связи с Telegram пока нет». Off (`on: false`) only for no token or a refused one (review O-4).
- A report whose message was skipped as `bridge_off` gets it after all once the bridge is on and a chat is bound, while
  the trip is younger than a day (each sweep looks; quietly while there is no chat).
- With a token: `getMe` (the bot's name for the page), then `getUpdates` long polling (`timeout` 50 s, messages only,
  the offset in `state.json`, saved before the batch is handled) and, every 5 s, the queue in name order.
- Its pulse: `status.json` `at` every 5 min; `/tg` says «Мост Telegram не отвечает с …» once it is 15 min old.
- `/start <code>` from any chat (also «1234 5678» as the page shows it): the sha256 of the code against
  `control.json`'s, not expired, not used (`applied.bind_n`), fewer than 5 wrong tries for this `bind.n`. Right: the
  chat goes to `chat.json`, «Готово. Сюда будут приходить отчёты о поездках. Команды: /status, /last.». Wrong: a short
  answer, at most 4 times; the 5th burns the code (`status.burned_n`), then silence until a new code.
- From the bound chat: `/status`, `/last`, `/help` from `answers.json`, anything else: help. Any other chat: no answer
  at all.
- `unbind_n` grew: `chat.json {chat_id: null}`; queued messages wait (and expire after 24 h).
- Sending: `sendMessage` with `link_preview_options: {is_disabled: true}` (else Telegram itself would fetch the trip
  page's address), `disable_notification` from `silent`.

| answer | what the bridge does |
|---|---|
| 200 ok | `sent.json` `ok: true`, then the queue file is deleted |
| 429 | waits `parameters.retry_after` (at most an hour), then the same message again |
| 5xx, network, timeout | pauses 5 s, doubling to 10 min; the file stays |
| 400 | refused: the file deleted, `sent.json` `ok: false, code: 400`, `failed_n` |
| 403 (blocked by the user) | as 400, and `status.last_err = 'blocked'` |
| 401 | `on: false, why: 'bad_token'`; every request stops for an hour, then `getMe` again |
| 409 on `getUpdates` | `deleteWebhook` once, then 60 s pauses |
| a message over 24 h old in the queue | refused `expired`, not sent |

The token lives in the bridge's memory only: it is in the request path (`/bot<token>/<method>`) and nowhere else; a
network error gives its code, never its message; there is no URL, text or chat id in any log line.

## Logs

One JSON line per event (`lib/log.js`), the modules' own field names added with `Log.allow` (none refused, none of
`Log.NEVER`). Receiver: `report` (car, trip, result, complete, ms, segs, rows, runs, runs_car, warn_n),
`report_runs` (a warning: car, trip, seq of the first segment whose meta.runs was refused, n of them, why
`meta_runs`), `report_queue` (car, trip, result, why, silent, removed_n), `report_sweep`, `report_dir` (with «на сервере: sudo chown -R 1000:1000 data»),
`tg_action` (kind, n). Bridge: `tg_start`, `tg_on`, `tg_api` (method, status, code, ms), `tg_bind` (result, n),
`tg_unbind`, `tg_cmd` (kind), `tg_send` (kind, result, status), `tg_dir`, `tg_file`.

## Tests

`node tools/report_check.js [--verbose] [--only=1,2]` from the repo root, offline: the real receiver with the module
on 127.0.0.1, segments made by `shared/rec_format.js`, a fake Bot API on 127.0.0.1, a network fuse that fails any other
host or DNS lookup; a virtual clock for the receiver and for the bridge. Sections: 1 runs, 2 reports through the
receiver, 3 warnings, 4 tyres, 5 records and pages, 6 queue and answers, 7 the bridge, 8 canaries (token, chat id,
code), 9 memory, 10 one writer, 11 files from the bridge's side, 12 log fields and the fuse, 13 the car's own runs
(meta.runs taken, the search's fallback, no doubles across segment borders and boots, bad lists, the order, the
words, a report of 0.31.0 computed again; after the update the reports of 0.31.0 before any newer trip, oldest
first).
