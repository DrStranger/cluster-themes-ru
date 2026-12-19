# Receiver HTTP API v1

Cat Clusters 0.29.0 «Самописец» (trip recorder): what the car (`shared/rec_upload.js`) and the receiver
(`server/receiver.js`) agree on. The segment format itself is `shared/rec_format.js`, the same file on both sides.
Receiver 0.31.0 adds the camera packs (`/api/v1/cams*`, the pack format `shared/cams_pack.js`, server/CAMS.md); the car
reads them from Cat Clusters 0.33 on.

## Common rules

**Base URL.** `https://host[:port][prefix]`, for example `https://rec.example.com`. Always HTTPS, never a raw IP address.
The car runs Node 8.16.2 (OpenSSL 1.0.2): the server must offer TLS 1.2 with ECDHE-AES-GCM ciphers and a certificate
chain that ends at ISRG Root X1 (server/Caddyfile does this).

**Errors** are JSON: `{"ok":false,"error":"<code>","retry":"never|later|backoff"}`, sometimes with `detail`, `line` or
`field`. With `later` and `backoff` there is a `Retry-After` header in seconds. The car obeys `retry`:

| retry | the car |
|---|---|
| `never` | the segment is refused for good: `markBad`, go on with the next one |
| `later` | pause all uploads for Retry-After (default 1800 s); keep the segment |
| `backoff` | keep the segment, back off 5 s doubling to 300 s, at least Retry-After (capped at 3600 s) |

An answer without JSON (an error page of a proxy in front) is judged by its status: 2xx success; 400, 411, 413, 415,
422 never; 401, 403 later; anything else backoff.

**Auth.** `Authorization: Bearer <key>`. The car's key is 32 random bytes in base64url without padding (43 characters);
the server accepts 16-256 characters of `[A-Za-z0-9_-]`. The server never sees the key before it is used: pairing
sends only `key_sha256`, the **lower-case hex SHA-256 of the key's 43 ASCII characters** (the text in the header, not
the 32 raw bytes). The server keeps only that hash.

**Bodies.** An error found before the body is read (a bad key, a bad header, a limit) still reads and drops a body of
at most the cap (1 MiB) before answering, so the car sees the status rather than a reset connection, and the
keep-alive socket stays usable. A `Content-Length` over the cap is answered at once with 413 and `Connection: close`.

**Client address.** The address used by the limits is the peer's, or, with `RECV_TRUST_PROXY=1` and a private peer
(Caddy or nginx on the same host or Docker network), the **rightmost** `X-Forwarded-For` entry: the one our own proxy
added. Entries a client puts in front of it are ignored.

**Failure limiter.** Per address (kind `bearer`): 20 *different* wrong keys within 10 min block the API for that
address for 15 min: `429 too_many_failures` (backoff, Retry-After = the seconds left), right keys included. The same
stale key asked again and again counts once; a request without a key is not a failure. The web page's login counts
its own failures apart (below, «Login»), so the car's stale key never locks the owner's phone out of the page (they
share the hotspot's address), and the other way round. `/api/*` never reads a cookie.

## POST /api/v1/segments

One closed segment, the file exactly as stored on the car (`NNNNNNNN_<trip>_SSSSSS.csv.gz`).

| header | value |
|---|---|
| `Authorization` | `Bearer <key>` |
| `Content-Type` | `application/gzip` (`application/x-gzip` also taken) |
| `Content-Length` | 1..1048576 (`RECV_MAX_BODY`); no chunked bodies |
| `X-Car-Id` | `^[a-z0-9][a-z0-9-]{0,31}$`, the key's own car |
| `X-Trip-Id` | `^[A-Za-z0-9][A-Za-z0-9-]{5,63}$` |
| `X-Seq` | `^(0|[1-9]\d{0,5})$` |
| `X-Sha256` | 64 hex characters: the SHA-256 of the body |
| `X-Rec-Format` | `1` |
| `User-Agent` | `cat-clusters/<app version> node/<node version>` (logged nowhere, informative) |

What the server does, in order: the key; the headers; the car's limits; the disk; the body, read with its cap and
hashed on the way; the sha; gunzip with a 16 MiB cap; `rec_format.parseSegment`; the meta's `car`, `trip` and `seq`
must equal the headers; the data file is written atomically, then its summary, then the trip's `trip.json`; the answer.

| status | body | retry | the car |
|---|---|---|---|
| 201 | `{"ok":true,"stored":"new","rows":600,"warnings":[...]}` | | markSent |
| 200 | `{"ok":true,"stored":"duplicate"}`: the same seq with the same sha (or the same as a kept variant) | | markSent |
| 201 | `{"ok":true,"stored":"variant","rows":..,"warnings":[...]}`: the same seq, other bytes, kept as `SSSSSS~<sha8>` | | markSent |
| 400 | `bad_header` (`detail`: the header, or `content-length` for 0) | never | markBad |
| 401 | `no_token` / `bad_token` | later, 1800 | pause, state `refused` |
| 403 | `wrong_car` (X-Car-Id is not the key's car) | later, 1800 | pause |
| 403 | `pending` (the key waits for «Принять») | later, 60 | pause |
| 409 | `too_many_variants` (3 other versions of this seq are kept already) | never | markBad |
| 411 | `length_required` | never | markBad |
| 413 | `too_large` (`maxBody`), `Connection: close` | never | markBad |
| 415 | `bad_content_type` | never | markBad |
| 422 | `bad_checksum` | never | markBad |
| 422 | `not_gzip` | never | markBad |
| 422 | `bad_csv` (`detail`: rec_format's error code, `meta_mismatch`, or `too_big` over 16 MiB unpacked; `line`, `field`) | never | markBad |
| 422 | `format_unsupported` (X-Rec-Format or the meta's `v` is newer than this server) | later, 86400 | keep |
| 429 | `rate_limited` (the car's limits) | backoff, Retry-After | wait |
| 429 | `too_many_failures` (the failure limiter) | backoff, Retry-After | wait |
| 507 | `storage_full` (`RECV_MAX_BYTES` reached or less than `RECV_MIN_FREE` on the disk) | later, 3600 | keep, state `full` |
| 500 | `internal` | backoff, 30 | keep |
| 503 | `shutting_down` (the receiver is stopping) | backoff, 5 | keep |
| network, TLS, timeout | | backoff 5 to 300 s | keep |

`warnings` are rec_format's: `[{code, col?, n, row?}]`, codes only (`cell`, `meta`, `rows`, `cols`, `crlf`,
`mono_order`), never a cell's text. A malformed cell is kept empty; the segment is still taken.

Since app 0.31.0 the meta may carry `runs`, the car's own finished 0-100 and 80-120 since the segment before (at most
8, each `{k, t, m0, m1, n, hz, gap, q, mode, g0, g1}`, checked by `rec_format.cleanRun` against `rec_format.RUN`; `m0`
may lie in an earlier segment of the same boot). The stored `.csv.gz` keeps them as sent; read back
(`rec_format.parseSegment`), a bad run, or `runs` that is not a list, is left out with a `meta` warning
(`col: "runs"`), and the upload is still 201. Format 1 stays 1, and a receiver older than 0.31 drops the field. The
segment's summary `.json` does not list them; the trip report takes them since receiver 0.31.1 (server/REPORTS.md
«Runs»).

## POST /api/v1/pair (no auth)

Pairing works **only while the owner has opened it**: «Открыть сопряжение на 10 минут» on `/cars`. The window closes
after 10 min or at the first «Принять».

Body, `Content-Type: application/json`, at most 4 KiB:

```json
{"car":"car-3f9a2c","key_sha256":"<64 lower-case hex>","app":"0.29.0"}
```

`car` matches `X-Car-Id`'s pattern, `app` is `^[0-9.]{1,16}$`. Anything else is `400 bad_pair` and nothing is stored.

| status | body | retry | the car |
|---|---|---|---|
| 201 | `{"ok":true,"code":"482193","ttl_s":600}` | | shows the code as «482 193», state `pairing`; asking again with the same key gives the same code and the time left |
| 200 | `{"ok":true,"approved":true}`: this key is already approved for this car | | paired |
| 400 | `bad_pair` | never | (a bug) |
| 403 | `pairing_closed`: the owner has not opened pairing | later, 10 | ask again in 10 s while the car's page is open |
| 403 | `pairing_off`: `RECV_PAIR=off` | later, 3600 | |
| 403 | `wrong_car`: the key is approved for another car id | later, 1800 | |
| 411 / 413 / 415 | `length_required` / `too_large` / `bad_content_type` | never | |
| 429 | `too_many_pending`: 30 pairings already wait | backoff, 60 | |
| 429 | `rate_limited`: 10 new codes from this address in 10 min | backoff, 60 | |

Only a request that would make a new code counts against the address: asking while pairing is closed, or for the code
the key already has, is never limited, so a car that keeps asking gets its code as soon as the owner opens pairing.
One pairing waits per address (an IPv4 address, an IPv6 /64): a new key from the same address replaces the one it had,
so whoever polls `/pair` holds one place at most and the owner's car, from another address, still gets its code.

Then the car asks `GET /api/v1/ping` every 10 s while its page is open, else every 60 s: 403 `pending` while it waits,
200 once the owner pressed «Принять», 401 when the code ran out (10 min) or was rejected: pair again, only while the
page is open.

**A car id the server knows already** (the car's data/ was wiped: same id from /etc/machine-id, new key) gets the new
key added to it, so its trips stay together. Its old keys stay until the owner presses «Отключить ключ».

## GET /api/v1/ping (Bearer)

- 200 `{"ok":true,"time":<server ms>,"car":"car-3f9a2c","format":1,"maxBody":1048576}`
- 403 `pending` (later, 60) while the key waits for approval
- 401 `no_token` / `bad_token` (later, 1800)
- 429 `too_many_failures`

## POST /api/v1/logs (Bearer)

The car's app log, gzip, for the first drives (P1). Headers: `Authorization`, `Content-Type: application/gzip`,
`Content-Length` ≤ 1 MiB, `X-Car-Id` (the key's car), `X-Sha256` of the body, `X-Log-Name` matching
`^[A-Za-z0-9._-]{1,64}$`.

- 201 `{"ok":true,"stored":"20261215T083012345Z_cat_clusters.log.gz"}`; kept as
  `cars/<car>/logs/<utc>_<name>.gz`, the newest 20 per car; listed on `/cars` for download.
- 400 `bad_header` (`detail`: the header), 401, 403 `wrong_car` / `pending`, 411, 413, 415, 422 `bad_checksum` /
  `not_gzip`, 429, 507: as for segments.

## GET /api/v1/cams/index (Bearer)

The camera packs the server has (server/CAMS.md). Counts against the car's limits like an upload.

- 200 `{"ok":true,"format":1,"on":true,"sets":[{"set":"balkans","serial":57,"etag":"\"57-1a2b3c4d\"","count":5120,"bytes":29657,"built":"2026-12-16T02:41:12.000Z"},...],"cc":{"RS":["warn",0],"FR":["zone",0],"NO":["warn",1],"DE":["off",0],...}}`.
  `cc`: every country's mode (`warn`, `zone`, `off`) and flags (bit 0: mobile zones may not be warned about there), as
  the owner set them on `/cams`. With `RECV_CAMS=off`: `"on":false` and no sets.
- 401 `no_token` / `bad_token` (later, 1800), 403 `pending` (later, 60), 429 `too_many_failures` / `rate_limited`
  (backoff), 405 `method_not_allowed` (Allow: GET).

## GET /api/v1/cams?set=<set>&f=1 (Bearer)

One pack: `set` is a country in lower case (`rs`, `hr`, ...), `balkans` or `europe`; `f` the pack format the car reads
(1; missing means 1). Send `If-None-Match` with the ETag you have.

- 200: the body is the pack's gzip as stored (`Content-Type: application/gzip`), with `ETag: "<serial>-<sha8>"`,
  `X-Sha256` (hex SHA-256 of the body: check it before you keep the pack), `X-Cams-Serial`, `X-Cams-Count`,
  `Content-Length`. Unpack with a cap (`shared/cams_pack.js` `gunzipCapped`; 16 MiB, the format's 400 000 rows:
  `europe` of 12.2026 is about 0.5 MiB gzipped and 1.6 MiB unpacked) and read it with `decode()`. A country that is
  `off` is never in a pack; a `zone` country (France) has zones, never exact places. South Tyrol's checks of the day
  (`it_bz`, off by default) come only as `mobile_zone` rows of a `warn` country while the owner has them on, never as
  zones; `lic` names `it_bz` only in a pack that has them.
- 304 with the same `ETag`: `If-None-Match` names the current ETag (`W/"..."` and lists are accepted).
- 400 `bad_set` (never): `set` is not `^[a-z]{2}$`, `balkans` or `europe`; 400 `bad_request` (never): `f` is not a
  number.
- 404 `none_yet` (later, 3600): no such pack yet (the builder has not built it, the country has no data or is off),
  or `RECV_CAMS=off`.
- 422 `format_unsupported` (later, 86400): `f` is newer than the server's packs.
- 401 / 403 `pending` / 429 / 405 (Allow: GET) as above.

## POST /api/v1/cams/marks (Bearer)

The driver's marks: «здесь камера», «камеры нет», «мобильный пост». They wait on `/cams` until the owner accepts or
rejects them; nothing is ever sent to OpenStreetMap. `Content-Type: application/json`, `Content-Length` ≤ 16 KiB (not
chunked), at most 50 marks:

```
{"marks":[{"id":"m-20261216-0001","t":1765880520000,"lat":44.814935,"lon":20.45028,"hdg":86,"kmh":52.3,
           "kind":"camera","k":123456789,"trip":"20261216-034500-ab12"}]}
```
`id` `^[a-z0-9-]{8,40}$`, unique for the car (sending the same id again is not an error); `t` UTC ms; `lat`, `lon`
degrees (kept to 6 decimals); `hdg` 0..359 or null; `kmh` 0..400; `kind` `camera` | `not_here` | `mobile`; `k`
(optional) the camera key `k` of the pack row the warning was about (for `not_here`); `trip` (optional) the trip id.

- 201 `{"ok":true,"stored":1,"dup":0}`.
- 400 `bad_marks` (never), `detail` names the field: `marks` (not JSON, no array, 0 or more than 50), `id`, `t`, `lat`,
  `lon`, `hdg`, `kmh`, `kind`, `k`, `trip`.
- 411 `length_required` (never), 413 `too_large` (never, `Connection: close`), 415 `bad_content_type` (never).
- 507 `marks_full` (later, 86400): 2 000 marks already wait for the owner's decision.
- 404 `none_yet` (later, 3600) with `RECV_CAMS=off`.
- 401 / 403 `pending` / 429 `too_many_failures` / `rate_limited` / 405 (Allow: POST) as above.

## GET /healthz (no auth)

`{"ok":true}`, or 503 `{"ok":false}` when the data folder cannot be written or the disk has less than
`RECV_MIN_FREE`. Nothing else is told. Refreshed every 30 s, so it is cheap. Docker's HEALTHCHECK uses it, and **the
car uses it as its keep-alive** (an iPhone hotspot drops a client after 90 s without traffic): every 60 s or less
while it has a lease, a server and an open trip, whatever its upload state. It is never limited or counted.

## Other answers

| status | body | retry |
|---|---|---|
| 404 | `not_found`: an unknown `/api/` path (a wrong prefix must never make the car drop segments) | later, 3600 |
| 405 | `method_not_allowed`, with `Allow` | later, 3600 |
| 400 | `bad_request`: a URL that cannot be parsed | never |

## Limits

| what | default |
|---|---|
| body | 1 MiB (`RECV_MAX_BODY`); unpacked 16 MiB; 36000 rows, 128 columns, lines ≤ 8 KiB (rec_format) |
| per car | 4 uploads in flight; 20 requests/s, burst 200 (`rate_limited`); the camera routes count too |
| camera marks | 16 KiB and 50 marks a request; 2 000 waiting for the owner (`marks_full`) |
| all cars | 32 uploads in flight |
| pairing | 30 pending, one per address (IPv6: per /64), 10 new codes per address per 10 min, a code lives 10 min, the window 10 min |
| variants | 3 per seq |
| Node | headers 20 s, a request 120 s, keep-alive 65 s |

## What the server keeps

```
RECV_DATA/keys.json                                    cars, sha256 of each key, pending pairings (0600)
RECV_DATA/auth/owner.json                              the page's login and the password's scrypt hash, its generation (0600)
RECV_DATA/auth/sessions.json                           the page's sessions: sha256 of each id, times, a device label (0600)
RECV_DATA/auth/lock                                    only while owner.json is written (passwd.js, a rehash): one writer at a time
RECV_DATA/cars/<car>/trips/<trip>/seg/SSSSSS.csv.gz    the segment exactly as uploaded, never changed
RECV_DATA/cars/<car>/trips/<trip>/seg/SSSSSS.json      its summary: meta, sha, per-column n/min/max/last, distance,
                                                       1 s min/max series, GPS points (1/s, real samples only), G-G
RECV_DATA/cars/<car>/trips/<trip>/seg/SSSSSS~xxxxxxxx.*  another version of the same seq
RECV_DATA/cars/<car>/trips/<trip>/trip.json            derived, rebuilt from seg/*.json when missing
RECV_DATA/cars/<car>/logs/<utc>_<name>.gz              app logs, newest 20
RECV_DATA/tmp/                                         writes in progress, emptied at start
RECV_DATA/cams/in/, cams/tmp-r/                        the receiver's: the owner's camera settings, own records, the car's marks
RECV_DATA/cams/out/                                    the camera builder's (cams container): caches, the base, the packs, status
RECV_DATA/reports/<car>/                               the receiver's: a report per trip, index, records, tyres, the last state
RECV_DATA/reports/tmp/                                 tmp of what the receiver writes in reports/ and tg/
RECV_DATA/tg/in/, tg/queue/                            the receiver's: the binding code's hash, /status and /last texts, messages to send
RECV_DATA/tg/out/                                      the Telegram bridge's (tg container): status, the bound chat, what was sent
```

Every file is written tmp (`wx`, 0600) → fsync → rename → fsync of the folder; folders are 0700. The trip pages read
only the summaries, and the CSV and GPX are streamed segment by segment, so a 3 h trip needs no more memory than a short
one. Derived views use each seq's first version; variants are kept and counted.

- `cams/` — the camera base. `cams/in/` is written by the receiver: `settings.json` (the owner's modes, sources,
  decisions), `manual.json` (own records), `marks.json` (the car's marks with the car id, time, place, heading, speed,
  and the owner's decisions; decided marks older than 180 days are dropped, at most 2 000 waiting). `cams/out/` is
  written by the builder (`cams` container): per-source caches, the merged base per country, the packs (5 newest per
  set), status and summaries for `/cams`. No key, no trip, no password is in `cams/`.
- `reports/` — the receiver's alone (server/REPORTS.md): per car `index.json`, `<trip>.json` (distance, times, speeds,
  the runs with their conditions, temperatures, tyre pressures, warnings; no coordinates), `records.json`,
  `tyres.json` (the last 20 trips), `state.json` (odometer, range, fuel, tyres at the last switch-off). A report is
  made again from the segments whenever they change.
- `tg/` — the Telegram bridge's exchange with the receiver: `in/control.json` (the SHA-256 of the binding code, never
  the code), `in/answers.json` (the texts of /status and /last), `queue/` (messages waiting, deleted once sent or
  refused), `out/` (written by the bridge: its status, the bound chat's id, the last 200 sends without their text).
  The bot's token is in no file.

**utc back-fill:** a segment written before the car's clock was set (meta `clock` `unset`) takes `off_ms` from the
nearest segment (by seq) of the same trip and boot whose clock was set; with none, the trip's time is unknown.

## The web page (login page and session cookie, since 0.34.0)

`/` trips, `/t/<car>/<trip>` a trip, `/t/<car>/<trip>.csv` (`?excel=1`: `;`, decimal commas, BOM, CRLF, and
`fresh` as `0x<hex>`: bare, Excel would read a mask like `00000000000000e5` as a number and lose its bits),
`/t/<car>/<trip>.gpx`, `/cars` pairing and keys, `/cars/<car>/logs/<file>`, `/cams` the camera base, `/records`
the records, `/tg` Telegram. Its POSTs (`/cars/open`, `close`, `approve`, `reject`, `revoke`; `/cams/modes`,
`sources`, `refresh`, `accept_held`, `manual_add`, `manual_del`, `mark_accept`, `mark_reject`, `unhide`; `/tg/code`,
`unbind`, `test`) must come from the page itself: `Sec-Fetch-Site: same-origin`, or an `Origin` naming this host,
else 403; a module's form is `application/x-www-form-urlencoded` of at most 4096 bytes. Every one also carries the
session's CSRF token (below), else 403 and nothing is done. The merged CSV's header is `utc_ms,time,mono_ms,fresh,` then every format-1 column in order, then
later columns sorted by name; `fresh` is re-numbered for that header.

### Login

The password is set on the server (README «Пароль»: `node server/lib/passwd.js`, or `RECV_UI_USER` / `RECV_UI_PASS`
read once, on the first start without `RECV_DATA/auth/owner.json`). A Basic `Authorization` header is never read.
While `RECV_DATA/auth` or a file in it cannot be read (a folder root owns after a restore), the form says «Нет доступа
к файлам пароля», every login is 401 and no session is honoured or ended; the receiver tries again by itself (every
2 s at most), so a `chown` needs no restart and the sessions are kept.

| Path | What |
|---|---|
| `GET /healthz`, `/api/*`, `GET /robots.txt` | public as before (`robots.txt`: `Disallow: /`) |
| `GET /login?next=` | the form (the site's look when built: `dist/login.html`, no script; else a plain one), and a cookie `__Host-cc_pre` (1 h) with the form's token; with a live session 303 to `next`. `?m=out`, `expired`, `changed` add a line |
| `POST /login` | `application/x-www-form-urlencoded`, at most 4096 bytes: `user`, `pass`, `_csrf` (the `__Host-cc_pre` cookie's value), `next`; same origin only. Right: 303 to `next` with `__Host-cc_sid`, the pre cookie cleared. Wrong: 401 and the form again; 429 with `Retry-After` when blocked or more than 10 a minute; 403 for a stale form or another site; 503 `Retry-After: 2` when the checks queue is full |
| `POST /logout` | `_csrf` in the form (or `x-csrf-token`), same origin: that session ends, 303 to `/login?m=out` with `Clear-Site-Data: "cache"`; `GET` is 405 |
| `GET /ui/assets/*`, `/ui/<icon>.svg` (`.png`, `.ico`) | the built page's files and icons, public (the login page needs them; no data) |

`next` is a path on this site only (no `//`, no `/login`, at most 512 characters), else `/`.

**The session.** `__Host-cc_sid`: 32 random bytes in base64url; `Path=/`, `HttpOnly`, `Secure`, `SameSite=Strict`,
`Max-Age` the shorter of 30 days and what is left of 90. The server keeps only its SHA-256 (`auth/sessions.json`). A
visit after 24 h gets a new id on whatever answer it gets (the old one works 120 s more, and each answer to it sets
the new id again, so one lost answer does not end the session); a visit renews the 30 days;
after 90 days a new login. A new password (or `passwd.js --logout-all`) ends every session; at most 20 are kept.

**Without a session:**

| request | answer |
|---|---|
| `GET` of a page or a download | 303 to `/login?next=<the path>` (`&m=expired` or `m=changed` when the cookie's session ended that way; that cookie cleared) |
| `GET /ui/api/*` | 401 `{"error":"login"}` (the new page then goes to `/login?next=`) |
| a link from another site (`Sec-Fetch-Site: cross-site`, no cookie sent by `SameSite=Strict`) | 200, a one-hop page that opens the same address from this site, so a live session's cookie goes along |
| `POST` of a form | 401, the page «Нужен вход» with a link to log in and come back |
| `POST /racebox/upload` | 401 at once, `Connection: close`, the file never read |

**CSRF.** Every POST behind the login carries the session's token: the `x-csrf-token` header (the new page; it reads
the token from `/ui/api/app` and, on a 403, reads it again and retries once) or the form's `_csrf` field (the old
pages: the server puts it in every `<form method="post">` it sends; a RaceBox upload as the first part, read before
the file's first byte). Missing or wrong: 403, nothing done, the file never read. The token lives as long as its
session.

**Login limiter** (its own, apart from the car's): 10 *different* wrong logins from one address (IPv6: its /64) within
15 min block that address for 15 min, the right password included; at most 10 `POST /login` a minute per address and
20 per IPv6 /48; a login already found wrong in the last 15 min is refused without checking. `passwd.js --unlock`
clears the blocks. More than 200 failed logins in an hour are logged (`login_storm`) and told in Telegram; there is no
global lock. A new login is told in Telegram too (the device and the time, never the address). The log names the
events (`login_ok`, `login_failed`, `blocked`, `logout`, `csrf_refused`) with the address, never the password, a
cookie, a session id, a token or `next`.

### The new look (same login)

The page in `server/web` (React, Tailwind, shadcn/ui), built into `server/web/dist` and served by `lib/ui_web.js` on
the old pages' paths: `/`, `/t/<car>/<trip>`, `/cars`, `/records`, `/tg`, `/cams`, `/racebox`, `/racebox/<car>/<id>`
answer its `index.html` with its own CSP (scripts, fonts and `fetch` from this site only, no inline script, never
framed); `/ui/assets/<file>` are its hashed files, cached for a year; `/ui/<screen>` redirects to `/<screen>`. The old
pages answer instead with `?old=1` (a cookie `cc_view=old` keeps the wish until `?old=0`) and whenever there is no
build: `dist/` is `RECV_WEB_DIR`, else `server/web/dist` under `NODE_ENV=production` (the image); without it `/ui/`
answers 503 saying how to build it. The downloads (`.csv`, `.gpx`, `.vbo`, logs) and every POST are the old pages'.

It reads JSON, GET only:

| Path | What |
|---|---|
| `/ui/api/app` | version, `RECV_TZ`, which modules there are, pairings waiting, the session's CSRF token (`csrf`) and the login name (`user`) |
| `/ui/api/trips?p=N` | the trips page by page, newest first; disk use; the month; km per day for 14 days |
| `/ui/api/trip?car=&trip=[&more=1]` | one trip: its figures, the charts' 600 columns, G-G, the report (with `modes`: the drive modes' shares, or null), the RaceBox files that cover it, the track (`pts` in metres from its own corner for the drawing without a map, `ll` the same points' latitude and longitude for the map, `osm` the first point for «на карте»); `more=1`: the other sensors' charts |
| `/ui/api/thumbs?car=&trips=a,b` | the list's pictures, up to 50 trips: 48 speeds and the track's shape in 0..100 (no coordinates) |
| `/ui/api/cars?m=`, `/ui/api/tg?m=` | pairing and keys; Telegram; `m`: the message code a button's redirect carries |
| `/ui/api/records` | the records |
| `/ui/api/cams?m=` | «Камеры»: the old page's words (state, «Внимание», the file lines, the footer), every country and source, the marks with what their form offers, the owner's records, the hidden cameras, the packs |
| `/ui/api/racebox?m=`, `/ui/api/racebox/file?car=&id=&m=` | «RaceBox»: the files; one file: its figures, the match in words, the charts' columns, its track in metres |
| `/ui/tiles/<z>/<x>/<y>.png` | the map's tiles (OpenStreetMap, `RECV_TILES_URL`) through the receiver and its cache in `data/tiles` (`RECV_TILES_MAX_MB`): the provider asked with `catrec-tiles/<version> (+RECV_TILES_CONTACT or the site)` and the site's Referer, its cache headers honoured (7 days when none, an hour at least), an expired tile with `If-None-Match`; a 403/418/429 stops the asking for an hour. 404 for a tile that does not exist or `RECV_TILES=off`, 502/503 when the provider fails and nothing is cached (the page then draws the track alone) |

Its buttons post the very forms above (same checks, the CSRF token as `x-csrf-token`); the page reads the `m` code
from where the answer redirects. Without a session every `/ui/api/*` answers 401 `{"error":"login"}`, and
`/ui/tiles/*` 303 to the login like a page.
