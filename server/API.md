# Receiver HTTP API v1

Cat Clusters 0.29.0 «Самописец» (trip recorder): what the car (`shared/rec_upload.js`) and the receiver
(`server/receiver.js`) agree on. The segment format itself is `shared/rec_format.js`, the same file on both sides.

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

**Failure limiter.** Per address and kind (`bearer` for the API, `basic` for the web page): 20 *different* wrong
credentials within 10 min block that kind for 15 min: `429 too_many_failures` (backoff, Retry-After = the seconds
left), right credentials included. The same stale key asked again and again counts once; a request without
credentials is not a failure. The car's stale key never locks the owner's phone out of the page (they share the
hotspot's address), and the other way round.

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
| per car | 4 uploads in flight; 20 requests/s, burst 200 (`rate_limited`) |
| all cars | 32 uploads in flight |
| pairing | 30 pending, one per address (IPv6: per /64), 10 new codes per address per 10 min, a code lives 10 min, the window 10 min |
| variants | 3 per seq |
| Node | headers 20 s, a request 120 s, keep-alive 65 s |

## What the server keeps

```
RECV_DATA/keys.json                                    cars, sha256 of each key, pending pairings (0600)
RECV_DATA/cars/<car>/trips/<trip>/seg/SSSSSS.csv.gz    the segment exactly as uploaded, never changed
RECV_DATA/cars/<car>/trips/<trip>/seg/SSSSSS.json      its summary: meta, sha, per-column n/min/max/last, distance,
                                                       1 s min/max series, GPS points (1/s, real samples only), G-G
RECV_DATA/cars/<car>/trips/<trip>/seg/SSSSSS~xxxxxxxx.*  another version of the same seq
RECV_DATA/cars/<car>/trips/<trip>/trip.json            derived, rebuilt from seg/*.json when missing
RECV_DATA/cars/<car>/logs/<utc>_<name>.gz              app logs, newest 20
RECV_DATA/tmp/                                         writes in progress, emptied at start
```

Every file is written tmp (`wx`, 0600) → fsync → rename → fsync of the folder; folders are 0700. The trip pages read
only the summaries, and the CSV and GPX are streamed segment by segment, so a 3 h trip needs no more memory than a short
one. Derived views use each seq's first version; variants are kept and counted.

**utc back-fill:** a segment written before the car's clock was set (meta `clock` `unset`) takes `off_ms` from the
nearest segment (by seq) of the same trip and boot whose clock was set; with none, the trip's time is unknown.

## The web page (Basic auth, `RECV_UI_USER` / `RECV_UI_PASS`)

`/` trips, `/t/<car>/<trip>` a trip, `/t/<car>/<trip>.csv` (`?excel=1`: `;`, decimal commas, BOM, CRLF, and
`fresh` as `0x<hex>`: bare, Excel would read a mask like `00000000000000e5` as a number and lose its bits),
`/t/<car>/<trip>.gpx`, `/cars` pairing and keys, `/cars/<car>/logs/<file>`. Its POSTs (`/cars/open`, `close`,
`approve`, `reject`, `revoke`) must come from the page itself: `Sec-Fetch-Site: same-origin`, or an `Origin` naming
this host, else 403. The merged CSV's header is `utc_ms,time,mono_ms,fresh,` then every format-1 column in order, then
later columns sorted by name; `fresh` is re-numbered for that header.
