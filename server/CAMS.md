# The camera base (server side)

Speed-camera places for the owner's car, collected on the owner's own server from open sources only (never Waze,
Google, SCDB, Radarbot or any other closed database: their terms forbid it), merged into one base per country and
packed for the car (Cat Clusters 0.33 reads the packs; a later release sends the driver's marks back). Russian help for
the owner is in README.md («Камеры»); the car's routes are in API.md.

## Shape

Two processes of the same image (server/Dockerfile), sharing nothing but files:

| process | what | network | sees |
|---|---|---|---|
| `cams` (`server/cams/main.js`) | the builder: fetches, merges, packs | outbound https only | `./data/cams` only, its `in/` read-only (no key, no trip, no password) |
| `receiver` (`server/lib/cams_web.js`, a module of `receiver.js`) | the car's API, the owner's page `/cams` | inbound only (behind Caddy) | all of `./data`; never fetches anything for the cameras |

```
data/cams/
  in/settings.json      R  owner's overrides: { countries: { RS: { mode, mobile, fetch } }, sources: { id: bool }, accept: [{ source, cc, held }], refresh_n }
  in/manual.json        R  own records: { items: [{ id (12 hex), type, lat, lon, end_lat?, end_lon?, maxspeed, bearing, bidir, cc, unofficial, note, at }] }
  in/marks.json         R  the car's marks and the owner's decisions (state pending | accepted | rejected | returned; rec; hide)
  tmp-r/                R  the receiver's tmp
  out/status.json       C  pulse (at, every 5 min, during a job too), job (the one running: key, since, try), jobs per source x country (last_try, last_ok,
                           count, fails, err, held, unfinished), country_held, warnings, seed (the night window's minute)
  out/summary.json      C  counts per country / type / source, freshness, the hidden cameras (for /cams)
  out/marks_view.json   C  per pending mark: the country and the nearest camera of the base
  out/cc_grid.json      C  0.05-degree cells -> the country whose cameras are there ('*' when two): the page's country guess near borders
  out/db/<CC>.json.gz   C  the merged base of a country (model below)
  out/src/<source>/<CC>.json.gz   C  the last good normalised answer of a source for a country
  out/held/<source>/<CC>.json.gz  C  an answer held by the shrink guard
  out/seen.json.gz      C  first_seen of every source id, per country
  out/packs/<set>-<serial>.json.gz, out/packs/current.json   C  the packs (5 newest per set) and their index
  tmp-b/                C  the builder's tmp
```
R: written by the receiver only; C: by the builder only. Files are written tmp -> fsync -> rename -> fsync of the folder
(`server/cams/fsafe.js`). compose mounts `data/cams/in` read-only into the builder's container, so the receiver's files
have one writer for real. Because the builder can write anything else under `./data/cams`, the receiver treats that
tree as less trusted (review S-1/S-2, 16.12.2026 and 17.12.2026): every folder it writes to or clears must be a real
folder (not a link, by lstat), its tmp is cleared of tmp-named plain files only (never recursively), every file it
reads is opened with O_NOFOLLOW | O_NONBLOCK, must be a plain file and is capped in size (`settings.OUT_MAX`: status,
summary and marks_view 1 MiB, cc_grid 2 MiB, current.json 256 KiB: what the real files need with room to spare, since
dense JSON takes up to 22 times its bytes on the heap; the builder warns `cams_write too_big` when a file it writes is
over its cap), the page reads them one after the other, pack file names must match `^<set>-<serial>.json.gz$`, and
every string from out/ is escaped on the page.

## Sources (v1)

| id | countries | what | format | licence | attribution (in the pack and on /cams) | role, merge radius |
|---|---|---|---|---|---|---|
| `osm` | every country with collect on | `highway=speed_camera` nodes, `type=enforcement` relations (maxspeed, average_speed, traffic_signals), the cameras' parent roads; Serbia's toll booths | Overpass JSON | ODbL 1.0 | © OpenStreetMap contributors, ODbL | osm, 30 / 50 m |
| `rs_toll` | RS | unofficial average-speed sections between the toll plazas of four corridors | OSM toll booths + `seed/rs_corridors.json` | ODbL 1.0 (plazas); the corridors are a press fact (03.07.2025) | пункты оплаты — OpenStreetMap (ODbL); участки — по сообщениям прессы, неофициально | curated |
| `pl_canard` | PL | GITD CANARD: points, sections (OPP), red lights | CSV cp1250 `;` decimal comma, found via the dane.gov.pl API (dataset 4364) | CC0 1.0 | GITD CANARD, dane.gov.pl (CC0) | official, 50 m |
| `fr_radars` | FR | data.gouv "Liste des radars fixes" | CSV Latin-1 `;`, found via the data.gouv API | Licence Ouverte 2.0 | Ministère de l'Intérieur, data.gouv.fr (Licence Ouverte 2.0) | official, 100 m |
| `no_nvdb` | NO | NVDB 162 "ATK, punkt", 823 "Streknings-ATK" (LINESTRING and MULTILINESTRING; the pieces of one section, same "Id nummer" or "Navn", chained into one: review D-3) | REST JSON (pages by `neste`), header `X-Client: catrec-cams` | NLOD 2.0 | Statens vegvesen, NVDB (NLOD) | official, 60 m |
| `lu_radar` | LU | fixed radars, 6 sections | GeoJSON | CC0 1.0 | Administration des ponts et chaussées, geoportail.lu (CC0) | official, 75 m |
| `be_bxl` | BE (Brussels) | speedcameras, controletrajet | WFS GeoJSON | CC0 | Bruxelles Mobilité (CC0) | official, 40 m |
| `it_bz` | IT (South Tyrol) | the day's mobile checks, expiring after 24 h; off by default (`default: false`): the owner switches it on in «Источники» | WFS GeoJSON | CC0 1.0 | Provincia autonoma di Bolzano, civis.bz.it (CC0) | official, mobile_zone |
| `fi_vayla` | FI | "Kameravalvonta" signs -> zones of 2 km, confidence 0.5 | OGC API Features | CC BY 4.0 | Väylävirasto (CC BY 4.0) | official, zone |

Addresses and schedules: `server/cams/sources.json`; files with a date in their name (PL, FR) are found through the
portal's API on every fetch, and only on the portal's own hosts.

Merge radius of the official sources, measured on 40 sampled official points per country against the nearest OSM
camera within 300 m (OSM of 2026-12-15): France median 13 m, p75 32 m, p90 83 m (its coordinates often have 3-4
decimals) -> 100 m; Poland median 3 m, p90 13 m (one outlier at 169 m) -> 50 m; Norway median 1 m, p90 31 m, max 55 m
-> 60 m. France runs in zone mode by default, so its radius only decides which OSM camera the official one confirms.
Measured the same way on every point on 17.12.2026 (review D-7): Luxembourg (27 of its 33 points have an OSM camera
within 300 m) median 7 m, p75 38 m, p90 59 m, max 71 m, the far ones OSM nodes named «LuxRadar NN» after the very radar
-> 75 m; Brussels (95 of 140) median 10 m, p75 19 m, then three at 31-32 m and a tail of other cameras at 56-277 m
-> 40 m.

Not in v1 (later): ES (DGT DATEX II stale since 12.2025; Radares Anunciados ODbL unchecked), SE (needs a key), LT / LV /
EE (licence not stated), UA (HTML without a licence), BG ОДМВР and BG TOLL (road and km, needs map matching), HU VÉDA
(addresses), RS PDF МВД (addresses, no coordinates: cross-check only), German cities (Germany is off), MapAtlas Camera
Index (CC BY 4.0 claimed, but crowd reports of a commercial navigation app with unverified upstream provenance and
data of 2024: not taken until its provenance is clear). Geofabrik extracts + osmium: only if Overpass is unreachable for
Serbia 14 days in a row.

## OpenStreetMap

One query per country (`osm.js` `query()`): the area by `ISO3166-1` or `ISO3166-1:alpha2` (Kosovo's area has the
latter), printed with `.a out ids` so that a missing area is told from an empty one; the cameras `out meta`; their
parent roads `out body` (tags and node ids), and `out geom` only for the roads of cameras whose direction is
`forward` / `backward` (the one use of the geometry; the geometry of every parent road was about 40 % of an answer:
review O-1); the enforcement relations `out geom meta`; for Serbia also `barrier=toll_booth` `out center tags`.
Russia, Turkey and Kazakhstan are clipped to their European bbox (`clip` in countries.json).

Mirrors (or `RECV_CAMS_OVERPASS`, https only): overpass-api.de, overpass.private.coffee, maps.mail.ru,
overpass.kumi.systems, ovp.dresel.systems; it starts with the last one that answered. 429, 5xx, a time-out, a cut
connection, not JSON, a remark with a runtime error, no elements, no area, over 24 MiB, or more heap to parse than the
process can spare (`too_dense`, below) -> the next mirror 30 s later; a full round without success -> a pause of 30 s
doubling to 4 min; at most 8 tries, then the job waits for its next term.

Normalisation (each rule is a check in tools/cams_check.js §3):
- type: node -> fixed (`mobile=yes` or `speed_camera=mobile` -> mobile_zone; `enforcement=traffic_signals` on the node
  itself -> red_light: review D-9); relation with `traffic_signals` -> red_light (with its maxspeed); `average_speed` ->
  one average_section per relation: from (or the first device) to (or the last device), the length of its section ways
  (else the straight line), at most 32 points of its line kept; a section under 200 m is dropped (a gantry pair or a
  mistake: its device cameras stay points) and a relation with more than one `from` or `to` (a corridor of toll gantries
  along a motorway, as Serbia's A1) is no section: counted in errors (review D-5); `maxspeed` -> the device; `toll`,
  `check`, `height`, `weight`, `mindistance` and any other kind are dropped.
- direction: number (`direction`, `camera:direction`); compass letters; two opposite values -> both ways on that axis;
  `both` / `all` -> both ways, no bearing; `forward` / `backward` -> the parent way's bearing at the node (+180); the
  relations' from -> device vectors win over the node's own: all within 45 degrees -> that one; two opposite (135+
  apart) -> both ways on the first's axis (the Croatian import gives every camera such a pair: 434 of Croatia's, 160 of
  Slovenia's; review D-1); anything else -> unknown.
- limit: the node's maxspeed, else the relation's, else the parent way's; mph -> km/h; `RS:urban` and the like -> 0 and
  `maxspeed_raw`; `maxspeed:conditional` kept raw.
- road: a motorway / trunk (or `_link`) parent -> `fast`, another parent -> `other`, none -> null.
- duplicates inside OSM: a camera node that is a relation's device is one record; a relation without a device whose
  `to` lies within 30 m of a camera node facing the same way is that camera.
- `user`, `uid` and `changeset` are never kept (not in the base, the caches, the packs or a log).

## The base (out/db/<CC>.json.gz)

```
{ id          'osm:n123' | 'osm:r45' | 'pl:<code>' | 'fr:<id>' | 'no:<nvdb id>' | 'man:<hex>' | 'own:<mark id>' | 'rst:<corridor>-<i>-<f|b>' ...
              (the canonical id of the best source; stable while that source stays the best)
  lat, lon    degrees, 6 decimals (a section: its start)
  type        fixed | red_light | average_section | mobile_zone | zone
  maxspeed    km/h, 0 unknown;  maxspeed_raw when not a number
  bearing     0..359 | null (the way the car drives past it);  bidir
  section     { end_lat, end_lon, len_m, line: [[lat, lon]] (<= 32), unofficial, corridor: 'A1-N:f' | null, ord | null }
  zone_len_m  zones and mobile zones
  road        fast | other | null
  country     ISO 3166-1 alpha-2
  src         [{ source, ref, id, licence, edited, fetched, folded? }]   every source merged into it
  licence     the union
  first_seen, last_seen     'YYYY-MM-DD'
  confidence  0..1
  expires     ms (it_bz mobile zones)
  hidden      { why: 'own_no', mark, at }   never in a pack
  note }
```

Merging (`merge.js`, per country, a 0.001-degree grid): two points are one camera within 30 m; 50 m when either is on a
motorway/trunk or has a limit of 100+; a source's own `matchRadiusM` (up to 100 m) when its coordinates are coarser.
fixed and red_light are one family; sections merge when both ends are within 100 m in the same direction; zones with
zones and mobile zones with mobile zones within 200 m. Directions must agree (within 45 degrees, or either unknown or
both ways); 135+ degrees apart never merge, nor 45..135. A group takes at most one record of each source. Priority
own > official > curated > osm: place, type and id from the best; limit the first non-zero, bearing the first known;
fixed + red_light -> red_light. A point within 50 m of a section's start or end folds into the section (kept in its
`src`) when it is one of the section's own devices (its OSM relation), or faces the section's way (within 45 degrees);
a point of unknown direction only within 15 m, a both-ways one never (review D-6: a camera of a crossing street must
not vanish into a section that starts there). A section under 200 m other than the owner's own is dropped (D-5). Confidence: osm 0.6 (+0.1 edited within 2 years, +0.1 limit, +0.1 direction; at most 0.9),
official 0.9 (0.7 when the file is older than a year), rs_toll 0.4, fi_vayla 0.5, own 1.0; +0.1 for each further
independent source, at most 1.0. A camera gone from every source is gone from the base (own records stay).

## The shrink guard

- Source x country: >= 20 before and the new answer under 70 % of it, or 5..19 before and 0 now -> the new answer is
  held (`out/held/`), the old one stays in use. An answer that does not parse is refused (not held). A day list
  (`lifetimeH`: South Tyrol) is never held: each answer is the whole day's list, often empty (review D-8).
- A country after merging under 80 % of its last published count (>= 20), with the same sources on -> its base and packs
  stay, a warning. Records that expire (a day list's checks) are not counted.
- /cams shows each held answer with «Принять новое»; the decision goes to `in/settings.json` `accept` and the builder
  takes it at its next pass. The builder never lets a held answer through by itself.

## Schedule and network

A pass every 30 s. Serbia once a day at a random minute (stable per day, across restarts too: its seed is in
`status.json`, review O-5) between 03:00 and 05:00 `RECV_TZ`; tier 2 (HR BA ME MK AL XK SI BG RO GR HU) every 3 days;
the rest every 7 days; the official feeds every 7 days, South Tyrol (`it_bz`, off by default) every 6 h once switched
on. A job that failed waits for its next term. The first pass after a start takes what is older than its term or never
fetched (unless tried within the hour). When Serbia's window opens during a long pass, its job goes next. A change of
`in/` rebuilds from the cache without the network, also between the tries (and pages) of a running job.
«Обновить сейчас» (`refresh_n`) fetches tier 1 and 2 at once. `RECV_CAMS=off`: no request at all, status says so.

Crashes and stops (review S-1, O-2 of 17.12.2026): a job's try (`last_try`, `unfinished` + 1, `job`) is written to
`status.json` before its first request, so a job that kills the process (memory, docker's SIGKILL, a reboot) counts
as tried. Cut short once: it runs again an hour after that try; cut short twice in a row: only at its next term, and
/cams says «сборщик прерывался на этом задании N раз подряд»; done (or failed in a normal way): `unfinished` 0. The
pulse (`status.json` every 5 min) goes on during a job (between tries, and a 1-min timer while a request waits), with
the job and its try: /cams shows «Сейчас: OSM, Россия, попытка 3» instead of «Сборщик камер не отвечает» (review O-3).
`close()` (SIGTERM) cuts the request on the wire, so the builder stops well within docker's 15 s.

Memory (review O-1): the bases stay on disk (`out/db`); a rebuild reads one country's base at a time and keeps only
its pack rows, the views and a hash per country. On a synthetic Europe of 56 900 cameras (Russia 9 600) under
`--max-old-space-size=160`: heap after the pass 10 MB (40 MB before), its peak 50 MB (94 MB). An answer is parsed only
when `net.parseCost` (the text twice, 64 B per object or array, 16 B per further value: real answers come out at
2.5-4 times their bytes, dense junk like `[{},{},...]` at up to 29 times) fits 60 % of the heap limit (about 100 MB);
the chunks of an answer are dropped before its parse. A feed's job takes at most 24 MiB over all its pages.

`net.js`: https from core only (http://127.0.0.1 only in the tests), at most 3 redirects and only to https, strictly
one request at a time, >= 10 s after the previous one, >= 60 s between two to the same host, gzip accepted, answers
capped after unpacking (Overpass 24 MiB, the rest 16 MiB), time-outs (connect 20 s, Overpass 330 s, others 90 s),
`User-Agent: catrec-cams/<version>`, nothing about the owner; `abort()` on stop.

Logs (one JSON line each, `server/lib/log.js`): builder `cams_start`, `fetch` (source, cc, status, ms, bytes, count,
endpoint host, code; status `retry`, `ok`, `held`, `error`, `cut`), `held` (source, cc, count, prev), `publish` (set,
serial, count, bytes), `pass`, `cams_cut` (at a start: the job the last run died in), `cams_write` (name, code
`too_big`, bytes), `cams_dir` (EACCES: «на сервере: sudo chown -R 1000:1000 data», retried every minute); receiver `cams_pack` (car, set, status),
`cams_marks` (car, n, result), `cams_action` (name, result). Never a coordinate, a tag or text of a feed, a URL.

## Packs (`shared/cams_pack.js`, ES2017, Node 8)

Sets: one per country with data whose mode is not off (`rs`, `hr`, ...), `balkans` (RS HR BA ME MK AL XK SI BG RO GR
HU without the off ones), `europe` (every country not off). An off country is in no pack; the header still names it.

Format v1, one JSON object, gzip level 9:
```
{ v: 1, set, serial, built, attr, lic: [[source, licence, attribution]], cc: { RS: ['warn', flags] } (bit 0: no mobile zones),
  ccs: ['RS', ...], n, lat, lon (1e-5 degrees, sorted by lat, lon, k; the first absolute, then differences),
  t (0 fixed, 1 red_light, 2 average_section, 3 mobile_zone, 4 zone), lim, brg (-1 unknown), bi, c (index into ccs), q (0..3),
  k (31-bit FNV-1a of the id: the car's «камеры нет» names the camera by it), len (m),
  sec: [[row, endLat1e5, endLon1e5, lenM, flags (bit 0 unofficial), corridorIdx | -1, ord | -1]], corr: ['A1-N:f', ...] }
```
`zone` (t 4): brg ≥ 0 — a stretch of `len` m from (lat, lon) along brg; brg −1 — a circle of radius len/2 around
(lat, lon). `mobile_zone` (t 3): a spot where mobile cameras are often set up; the car warns along its own road within
len/2 of it (and in a circle of radius len/2 when it has no heading); a known brg limits the way of travel (bi: both).
France and Monaco (mode zone) have only zones: never a camera's place.

`decode(obj)` never throws and checks lengths, ranges and the version; `gunzipCapped(buf, max, cb)` streams (Node 8 has
no maxOutputLength). Mode `zone` (France, Monaco): no exact place; each camera -> a stretch of 4000 m (fast road or
110+), 300 m (limit 50 or less), else 2000 m, the camera at a share 0.25..0.75 from a hash of its id; without a
direction a circle of radius L/2 whose centre lies 0.25 L .. 0.45 L from the camera at a hashed azimuth (the camera
inside, never at or near the centre: review D-4); overlapping stretches of one road and direction merge (at most 2L). `mobile: false` (Norway) -> no mobile_zone; hidden -> never; expired mobile zones -> gone (the packs
are rebuilt when the next one expires). Serial: monotonic over the store (continued from current.json); a pack is
rewritten only when its content (all but serial and built) changed, else the same ETag
(`"<serial>-<sha256(gz)[0..8]>"`) and the car gets 304. The newest 5 files per set are kept.

Sizes: synthetic rs 500 -> 7.7 KB, balkans 6 000 -> 84 KB, europe 60 000 -> 0.8 MiB (limits 8 KB, 96 KB, 1.5 MiB;
any set at most 2 MiB); the fixtures' europe (179 rows) 5 KB.

## Serbia's toll sections (`rs_toll`)

`seed/rs_corridors.json` lists, per corridor, the toll plazas in driving order from Belgrade (OSM ids, alternatives
of one plaza grouped): A1-S Belgrade-Preševo 30 plazas, A1-N Belgrade-Subotica 13, A3 Belgrade-Šid 6, A2
Belgrade-Čačak 6. Each pair of neighbours present in the fresh OSM answer -> two sections (`<id>:f`, `<id>:b`),
unofficial, 130 km/h, confidence 0.4, the straight line as the length (shorter than the road, so the car's average
comes out low: the road's geometry from OSM is the next step), `ord` in driving order of each direction. That
gives 29 + 12 + 5 + 5 = 51 sections per direction against the press's 31 points (27 sections): every mainline plaza is
taken, so the car (0.33) can chain sections of one corridor by `ord` to whatever stretch the ticket really covers. A
plaza missing from OSM -> its pairs skipped, a warning on /cams.

## Tests

`node tools/cams_check.js` (offline: a network fuse refuses any host but 127.0.0.1; fake Overpass and feeds; virtual
clocks; about a minute: §14 runs the builder in child processes under `--max-old-space-size=160`, kills it in a
request, feeds it 60 MiB and dense answers and a synthetic Europe; §11 the receiver under a 128 MB heap against dense
files at its caps). Fixtures and their provenance: `tools/fixtures/cams/SOURCES.md`.
