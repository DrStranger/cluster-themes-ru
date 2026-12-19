# The camera base (server side)

Speed-camera places for the owner's car, collected on the owner's own server from open sources, plus camera files the
owner has the rights to (a paid base under a private licence, such as the SCDB ASC download), which he copies to the
server himself (never Waze, Google or a base scraped from an app), merged into one base per country and packed for
the car (Cat Clusters 0.33 reads the packs; a later release sends the driver's marks back). Russian help for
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
  in/paid/<source>/*    O  camera files the owner licensed (written by hand: scp), read by the builder only ("File sources")
  tmp-r/                R  the receiver's tmp
  out/status.json       C  pulse (at, every 5 min, during a job too), job (the one running: key, since, try), jobs per source x country (last_try, last_ok,
                           count, fails, again, err, held, unfinished, tiles), country_held, warnings, seed (the night window's minute),
                           files (the file sources), big (europe near the car's cap), pack_over (the sets publish refused),
                           country_rule (the last change of the file sources' country rule: v, at, moved, dropped, guarded);
                           big and pack_over are read back at a start, until the next publish (tail F5 of 18.12.2026)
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
R: written by the receiver only; C: by the builder only; O: by the owner by hand (the receiver never reads or writes it). Files are written tmp -> fsync -> rename -> fsync of the folder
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
| `scdb` | every country (by the country rule below) | the owner's SCDB ASC files in `in/paid/scdb/`: fixed, red-light (with or without a limit), sections; confidence 0.7 | ASC text files (below) | the owner's private SCDB.info licence | SCDB.info (private licence) | paid, 50 m |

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

Not in v1 (later): POIbase (KML): a second file format, `files/poibase.js` once its file is seen; ES (DGT DATEX II stale since 12.2025; Radares Anunciados ODbL unchecked), SE (needs a key), LT / LV /
EE (licence not stated), UA (HTML without a licence), BG ОДМВР and BG TOLL (road and km, needs map matching), HU VÉDA
(addresses), RS PDF МВД (addresses, no coordinates: cross-check only), German cities (Germany is off), MapAtlas Camera
Index (CC BY 4.0 claimed, but crowd reports of a commercial navigation app with unverified upstream provenance and
data of 2024: not taken until its provenance is clear). Geofabrik extracts + osmium: only if Overpass is unreachable for
Serbia 14 days in a row.

## File sources (in/paid/)

Camera files the owner has the rights to: he downloads them under his own licence and copies them to
`data/cams/in/paid/<dir>/` by hand (README «Купленная база»: `scp -p` into `in/paid/.<dir>-new`, then one command
that gives the new set its rights, `chown 1000` and `chmod 700/600`, before one `mv` puts it in place: a command cut
short, say by sudo asking for a password, leaves the live set as it was, and running it again is safe). `data/` is in
`.gitignore` and `Dockerfile.dockerignore`: the files enter neither git
nor the image. The builder sees them through the read-only `in/` mount and never writes there; the receiver never
reads them (the page shows what the builder reports).

- **Code.** `files.js` is the driver, the same for every file format; a format is `files/<id>.js`:
  ```
  { id, dir,                                   // = the sources.json id ("kind": "file"), in/paid/<dir>/
    accept(name) -> bool,                      // its file names; other files are skipped and counted, never named
    caps: { fileMax, totalMax, rowsMax, filesMax },
    parse(files: [{ name, buf, mtimeMs }], ctx: { now, inUnion(lat, lon), rowsMax }) ->
      { points: [{ id, ref, lat, lon, type, maxspeed, maxspeed_raw?, bearing?, bidir?, country? }] or columns { n, get(i) },
        sections: [{ id, start, ref, lat, lon, end_lat, end_lon, line?, maxspeed, maxspeed_raw?, country? }],
        stats: { files, lines, bad, bad_files, not_asc, range, dup, orphan, outside, ... }, feedDate, err? } }
  ```
  The driver gives each record its id (`<source>:<id>`), `conf` 0.7, `fetched` (the newest file's date) and its
  country; a format that brings a country keeps it when that country's bbox holds the point; a direction, when a format
  has one, passes through. A second format (POIbase) is a module, a sources.json entry and its invented fixture.
- **Reading.** The folder is listed (a real folder, plain files, `O_NOFOLLOW`; dot-folders such as `in/paid/.scdb-new`
  are never read) at the start of every pass and, while a pass collects countries (hours, for Europe), between its
  jobs, before each try of an Overpass job and every 30 s while a request waits (that one only lists: nothing is
  parsed or built during a request, nor between a feed's pages or the tiles of a country once its first tile is in:
  the answers so far wait on the heap, up to the parse budget, and a set read beside them could exhaust it; such a set
  is read after that job, for Russia's 16 tiles up to an hour or two). A set is parsed
  when its listing (names, sizes, mtimes) is the same as one at least 30 s older with no other between (a copy in
  progress is never half-read) and new: files copied during a long pass are read within minutes, not after it (tail F1
  of 18.12.2026: before, only once a pass). Again, at the start of a pass only (once a pass, as before): once a day,
  or when the labels of the country rule changed by a tenth (the first OpenStreetMap answers after an install). Caps:
  a file over `fileMax` is skipped (`too_big`), the others used; over `totalMax`, `rowsMax` or `filesMax` the run
  stops, nothing is taken, the old caches stay in use and /cams says «файлы не прочитаны». SCDB: 8 MiB a file,
  32 MiB, 400 000 lines (the pack's row cap), 200 files. The parsed points are typed columns, the records are built one
  country at a time: a 200 000-line set peaks at a few MB of heap while it is parsed.
- **The budget** (`files.js` `BUDGET`, review P-car-1 of 18.12.2026): the line caps bound the parse, not the builder.
  Merging, the bases and the packs hold every row a file source keeps after the country rule, so the rows kept by all
  file sources in use together (SCDB, POIbase later) are capped: 150 000 in all, 60 000 in one country (raised on
  18.12.2026 from 80 000 and 25 000, the owner's decision: POIbase joins under the same budget). Over it the run stops
  before a record is built (`too_big`, `stats.over`): nothing taken, the old caches stay, /cams names the count and the
  cap. The container is sized for it: compose gives `cams` 640 MiB and `--max-old-space-size=384`. Measured on
  synthetic sets with a synthetic full OpenStreetMap (node:22, the same limits): at the budget (spread over ten
  countries, 60 000 in two, the B8 grid) a pass peaks at about 300-385 MiB, under 60 % of the limit; one row more,
  twice the budget or twice a country's cap: refused at about 100-145 MiB, the builder alive. §15 B8 runs a full
  builder pass at the budget under `--max-old-space-size=384`, and one row more is refused. The budget bounds rows, not
  the europe pack's bytes (the car's cap is 2 MiB, `shared/cams.js` `PACK_MAX`, the publish cap too): at the budget
  synthetic points alone made it about 1.4 MB (three countries) to 1.9 MB (thirty, beside a synthetic full
  OpenStreetMap); a section takes two to three times a point's bytes, so a set with more sections goes over (a third of
  150 000: 2.2 MB). Past 1.5 MiB /cams warns «близко к пределу машины»; over 2 MiB publish keeps the old europe pack
  (the car gets none of the new cameras) and /cams says «Пакет europe не обновлён: новый — N КБ, … больше предела
  машины» (status.json `pack_over`; §15 B14 at the budget). Then switch off far countries in «Страны».
- **Errors that never empty a set** (review P-car-2): a folder the builder may not enter or list, or a file of the
  format it may not read (README step 3 skipped: `chown 1000`, `chmod 700/600`): `dir_err: 'unreadable'`; a folder that
  is a link: `'unsafe_dir'`. Then the last listing stays (an unreadable set is not an empty one: no SCDB dropped, no
  «было N, пришло 0» to accept), nothing is parsed, and /cams says what to do. A file unreadable at the read itself:
  `err: 'unreadable'`; not one file of the set like the format: `err: 'not_asc'`; both: nothing taken, the old caches
  stay. A missing folder is no files (`none`).
- **A crash on a set**: `files.<id>.running` (the listing's signature) is in status.json before the parse and cleared
  after the rebuild with it (the step of a pass, or of a job between its tries). A builder killed in between (docker's
  OOM kill) finds it at its next start: `err: 'crashed'`, the source unused (its caches may be half the new set's), no
  crash loop. That set is tried again when its listing changes or once more after each manual start of the builder
  (`docker compose restart cams`), never by the daily run. A kill in a step between the tries of a job also counts as
  that job's cut try (it runs again an hour later).
- **Taking.** Per country through `take()`, as a feed's answer (`out/src/<source>/<CC>.json.gz`, the shrink guard and
  «Принять новое» included); a country whose rows are all gone gets 0. `last_ok` and «Последний приход» are the newest
  file's date (`scp -p` keeps it). Never fetched (no job), never in a country's freshness. Used while the source is on,
  its folder has files and the newest file is at most `maxDays` old (SCDB 365: a yearly licence); off, removed or
  expired: its caches stay on disk unused, nothing is held (the country guard does not fire: the list of sources
  changed). After `warnDays` (30) /cams asks for a fresh file.
- **The SCDB ASC layout** (`files/scdb.js`), in our words: one text file per kind, `SCDB_<Kind>[_<limit>].asc`, read
  as latin-1; one camera per line, `<lon>, <lat>, "[<id>]"`, longitude first; some ids end in `-` (`"[<id>-]"`), a flag
  whose meaning is unknown and is not the direction: kept raw in `ref`, used for nothing. No direction, no country, no
  street. A line that does not match `^(-?\d{1,3}\.\d{1,12}),\s*(-?\d{1,2}\.\d{1,12}),\s*"\[(\d{1,15})(-?)\]"$` is
  counted (`bad`), never fatal; a file with more bad lines than good ones is skipped whole (`not_asc`); a point outside
  every country's bbox is dropped while parsing (`outside`); the same id in two lists: the first by file name stays
  (`dup`).

  | file | record |
  |---|---|
  | `SCDB_Speed_<n>.asc` | fixed, limit n |
  | `SCDB_Speed_variable.asc` | fixed, limit 0, `maxspeed_raw: 'variable'` |
  | `SCDB_Redlight.asc` | red_light, limit 0 |
  | `SCDB_Redlight_<n>.asc` | red_light, limit n (merged with a fixed camera: red_light) |
  | `SCDB_Section_<n>.asc`, `SCDB_Section_variable.asc` | a section's start, with its limit |
  | `SCDB_Section_End.asc`, `SCDB_Section_MID.asc` | a section's end(s) and points along it: id `1e9 + start * 1000 + k`, k from 1; one without its start: `orphan` |
  | `SCDB_Tunnel.asc` | no row: a point tied by id to a camera or a section start, not at its place; that camera's `ref` gets ` T` (`tunnel`; no such id: `tunnel_alone`) |
- **Sections** (every file source): one record per start-end pair (`<source>:<start>-<k>`), the length along its line
  (start, its MIDs in order along the way, end; at most 32 points kept); with several ends a MID goes to the pair whose
  straight line passes nearest (the first end on a tie; each MID is measured once against each end of its start). A suspect one is packed as one fixed point at its start (`<source>:<start>`, the
  limit, the direction of its first 300 m when its line has a point that far, else unknown; several ends of one start:
  one point): `short` under 200 m (the merge would drop it, and the camera with it), `long` over 50 km (the car ends a
  section by the straight distance to its end), `bent` the line 1.5 times its straight distance or more, or its first
  300 m more than 45 degrees off the straight way (the car takes a section's start only within 45 degrees of its
  bearing), `border` the end in another country. A start without an end: a point.
- **The country of a point** (`country.js`, rule 2), for files that bring none. The candidates: the countries whose
  bbox (or boxes) holds the point (none: dropped, `outside`). Then a label of a candidate within 100 m: its country
  (`exact`: the same camera). Labels: the records of the other sources' caches in `out/src` (OpenStreetMap by the
  country's area, an official feed by its country; not rs_toll's plazas; never `out/db` or `cc_grid.json`, which hold
  file rows themselves). Else the candidate whose border holds it (`border`), but within 1.5 km of that one's line
  with no label of it within 500 m and one of another candidate there: that one (`labels`: Natural Earth's line lies
  some hundred metres off, OpenStreetMap's area does not). Else, on the other land (land
  of the boxes none of the 56 holds there: western Anatolia in Greece's bbox, northern Iran in Azerbaijan's, Asian
  Kazakhstan in Russia's box), a candidate's line within 500 m (`coast`), farther: dropped (`outside`). Else, in the
  sea, the candidate whose border is the nearest land within 10 km with no other land nearer (`coast` within 2 km, a
  harbour, a pier; `sea` beyond: island towns, dams and bridges Natural Earth's coast leaves out, such as Ålesund,
  Capri, St Petersburg's flood barrier, the Øresund bridge); farther, or another land nearer (Turkey's coast by Samos):
  dropped (`outside`). Two borders holding one point (only where a box clips one): the one it lies deeper in. The
  borders: `server/cams/borders.json` (744 903 bytes, 88 131 points of the 56 and 5 188 of the other land, about 2.1 MB
  of heap once indexed at the first file run; one band of 0.05 degrees of latitude per lookup; missing, cut or without
  a country: no run, `files.<id>.err` `borders`, /cams names the file), made by
  `tools/cams_borders.js` from Natural Earth's admin-0 countries at 1:10m (version 5.1.1, public domain, server/NOTICE
  item 11): every point it has, rounded to 1e-4 degrees, so neighbours share their border without gap or overlap; each
  country clipped to its bbox or boxes (the European parts of Russia, Turkey and Kazakhstan; France without its overseas
  departments); the lines that hold no border cancelled (edges of one part that overlap on a line, as in the even-odd
  rule: the clip's bridges along a box edge, over the Sea of Marmara or the Black Sea, the line between two records of
  one country, the outline a redrawn microstate cut away), so every line the distances above measure to has the country
  on one side only; Cyprus the whole island (Northern Cyprus, the buffer zone, the British bases: OpenStreetMap's Cyprus is
  the island too), Åland with Finland (its eastern islands only: Finland's bbox ends east of Mariehamn), Crimea with
  Ukraine (as OpenStreetMap's area of Ukraine, whose cameras are the labels). Three microstates Natural Earth draws a
  kilometre or more off are redrawn from public maps, to about 100 m: Gibraltar up to the frontier north of the airport
  with its water (Natural Earth's line crosses the runway), Monaco from Fontvieille to Larvotto with its water (Natural
  Earth's lies 3 km west, over Cap-d'Ail and La Turbie), Andorra with Pas de la Casa; each polygon clipped to the
  microstate's bbox first (Spain's land west of Gibraltar's bbox, France's east of Monaco's stay theirs). Natural Earth's lines lie some
  hundred metres off the real border elsewhere (enclaves under its scale, such as Büsingen, Campione or Baarle, are
  not in it; San Marino's Dogana and Faetano and St Peter's in Rome come out Italian): the label within 100 m decides
  first.
  Rule 1 (until this change): the nearest label within 15 km, else the one candidate, else the one without labels,
  else the smallest bbox; dropped when 60 km from any of its 200 labels or more. It gave a small country's bbox the
  neighbours' cameras until those had labels of their own (Slovakia's bbox holds south-east Moravia, the Netherlands'
  a strip of Germany, Kazakhstan's the Russian Volga) and moved them away when OpenStreetMap of the big countries came:
  shrinks the guards held although the new counts were the right ones. A border does not move with the labels (only
  within 1.5 km of its line, by a label within 500 m).
  A new rule (`RULE` in country.js) is taken once without the guards: the builder reads each file source's set again at
  its next pass (status.json `files.<id>.rule` differs), takes every country's rows without the shrink guard (the holds
  the old rule left are dropped: their «Принять новое» goes) and skips the country guard of the countries it moved in
  that pass's rebuild; the country holds live in memory, and the first pass after a start judges the other countries
  again. Only the very set the old rule took (`files.<id>.done`), unchanged while it was read (the folder listed again
  after the read, and each file read with the size the listing gave: a copy that lands in between), and only when it
  keeps at least 0.7 of the cameras the source's caches hold, each once (a rule moves rows between countries and drops
  few; the old rule's holds left a row in two caches): a new set (copied with the update, or during the read, or after
  a start with the source off) or a far shorter one (a cut copy) is taken with the guards (`country_rule.guarded`:
  `new_set`, `short`). A held country loses its guards only when 0.7 of the cameras of its cache are still in the set,
  in whatever country (the rule moved them): a hold over rows the files lost (one country's file cut, under 0.3 of the
  set) stays, and so does that country's guard (`country_rule.kept`). A run that fails while the rule waits (too big,
  unreadable, a cache not written: `write`, the disk full or out/src not writable) is not read again at every pass: a
  day on, or new files (`write` also once after a restart; the countries taken before the failure are taken again).
  One log line `country_rule` (source, version, n countries moved, removed holds; `reason` new_set / short when
  guarded, `kept` the holds that stay); /cams says «Правило стран обновлено: …» for 3 days, with the countries it
  moved, the most rows first, «Задержанное по старому правилу снято.» when it removed holds, «Задержанное осталось: …»
  with the holds that stay, and why a set was taken with the guards (status.json `country_rule`). Later passes: the
  guards as before.
  A wrong country changes only the page's counts and which country's mode applies; a dropped row is a lost warning.
- **Merging**: role `paid`, rank 3.5: below the owner's own records, the official feeds, rs_toll and OpenStreetMap,
  above `other` (18.12.2026), radius 50 m (`matchRadiusM`). A merged camera keeps the id, place, bearing and limit of
  its OpenStreetMap / official / own member: the owner's hides and the car's «камеры нет» marks name cameras by id, and
  that member's place is on its carriageway. SCDB adds its source, +0.1 confidence, its limit where none is known and
  red_light from `Redlight_<n>` only (a plain `Redlight` row, no limit, turns no camera of the others, and nothing
  turns the owner's own record). An SCDB point without a direction joins the nearest camera it matches; between two
  cameras facing opposite ways (135 degrees or more, two carriageways) only when the nearest is at least 10 m nearer,
  else it joins neither (`covered`: kept in the nearer one's `src`, adding nothing). An SCDB-only camera keeps its own
  place and has no direction (`brg -1`: the car takes it on the driver's near side only: right; left in left-hand
  traffic: GB IE MT CY IM JE GG). A paid section along a toll corridor folds into the ticket's section, before any
  point folds into a section; a section led by SCDB takes another source's camera at its start only, never at its end
  ("Merging").
- **The page**: «Источники» has the source's row (its licence «… — частная лицензия, только для этой машины», the
  file's date, its records, merged, new) and one line under the table: «SCDB: файл от ДД.ММ.ГГГГ, в базе N (совпали N,
  новых N). Не взяты: вне 56 стран — N; участков стало точками — N; на платных участках Сербии — N; плохих строк —
  N. Частная лицензия, только для этой машины.» («вне 56 стран»: outside every bbox, on the other land 500 m and more
  from the candidates' lines, or in the sea with other land nearer or 10 km from any; zero parts left out; no files:
  «SCDB: файлов нет»; files the latest listing
  found that are not read yet, also right after a start: «SCDB: файлы найдены (N), сборщик прочитает их в ближайшие
  минуты.», and after the line of the set in use «Новые файлы найдены (N), …»; switched off in «Источники»: «SCDB: выключен (снята галочка «Вкл.»),
  файл от ДД.ММ.ГГГГ. Камер SCDB в пакетах нет.», never «в базе 0»; ticked again: «включён, сборщик возьмёт его файлы
  в ближайшие минуты» until the builder has). «Внимание»: the file older than `warnDays`, expired, not read (too
  big, over the budget with its count, no read rights with README step 3, none like ASC), the builder died on the set
  (`docker compose restart cams` for one more try), a file not like ASC (its name, when the format accepts it), a
  folder that is a link. The footer names the paid base only while it is in use. Counts and a date only: never a row,
  a place or a file name the format does not accept (status.json `files.<id>`, summary.json `merge`).
- **The pack**: `lic` gets `['scdb', 'private', 'SCDB.info (private licence)']`; `attr` names the file sources right
  after OpenStreetMap (the car folds the line to 4 lines and cuts the end). Format v1 unchanged.
- **Logs**: `files` (source, status, n files, bytes, rows, ms; `code` on an error: `borders` when the server's
  borders.json is missing, cut or without a country, read again once after a restart; `write` when a cache could not
  be written, `why` the system's code such as ENOSPC, also read again once after a restart), `country_rule` (once per
  new rule: source, version, n, removed; reason when taken with the guards, kept when holds stay). Never a coordinate
  or a file name.

## OpenStreetMap

One query per country (`osm.js` `query()`): the area by `ISO3166-1` or `ISO3166-1:alpha2` (Kosovo's area has the
latter), printed with `.a out ids` so that a missing area is told from an empty one; the cameras `out meta`; their
parent roads `out body` (tags and node ids), and `out geom` only for the roads of cameras whose direction is
`forward` / `backward` (the one use of the geometry; the geometry of every parent road was about 40 % of an answer:
review O-1); the enforcement relations `out geom meta`; for Serbia also `barrier=toll_booth` `out center tags`.
Russia, Turkey and Kazakhstan are clipped to their European bbox (`clip` in countries.json). Each request asks
`[timeout:180][maxsize:268435456]` (Overpass's own defaults are 180 s and 512 MiB; the builder asked 300 s before
18.12.2026): a smaller claim is let in sooner on a busy mirror.

Tiles (18.12.2026, `g3` probe: the relations of Germany's area took minutes on a mirror, its south-west quarter 61 s):
a country can go as bbox tiles, each its own request with the area AND the tile's bbox for the cameras, the relations
and the toll booths. `''` is the whole bbox; each digit halves it both ways (0 south-west, 1 south-east, 2 north-west,
3 north-east), at most 3 times (64 tiles). The tiles of a job: those of its last run (`status.json` `jobs.<key>.tiles`,
used only when they cover the bbox once), else countries.json `split` (1: 4 tiles for DE FR IT GB ES PL UA SE; 2: 16
for RU), else one query. A tile that Overpass says timed out or ran out of memory (its remark, or its own runtime error
on a page with another status; a page that merely says «timed out», such as Cloudflare's 522 «Connection timed out» or
an «upstream timed out», is no word on the query), that the gateways of two mirrors cut
after waiting 15 s or more (HTTP 504 or Cloudflare's 524 without Overpass's own «too busy» page, or nginx's «Gateway
Time-out» page: Russia's 16 tiles failed three jobs in a row with `http_504`, 18.12.2026; one mirror's hung backend
answers 504 to anything, at once, and the tiles a split makes are kept; counted by backend, overpass.private.coffee
and overpass.kumi.systems being one: with one backend configured, its word), or that came back too big or too dense from
two mirrors (with one mirror configured: its word), is asked again as its four quarters, and the new tiles are kept at
once (the split try counts among the job's 8). The
answers are joined before the parse as one query's: each element once by type and id (a camera or a relation on a tile's edge, a road in
two tiles; a road with its geometry wins), in Overpass's order; the kept answers lose `user`, `uid`, `changeset`,
`version` and `bounds` first. All tiles of a job share its 8 failed tries and one parse budget: each request gets what
the answers kept so far left of it, and an answer past that, from two mirrors, ends the job (`too_dense`, refused before
its parse, no split: its quarters would not take less together; review OPS-3 of 19.12.2026).

Mirrors (or `RECV_CAMS_OVERPASS`, https only): overpass-api.de, overpass.private.coffee, maps.mail.ru,
overpass.kumi.systems, ovp.dresel.systems; a job starts with the last one that answered, and after a failed try its next
request (another tile too) goes to the next mirror. 429, 5xx, a time-out, a cut connection, not JSON (Overpass's HTML
error page is told apart: `db_down` its database is not running, `rate_limited`, `busy`, `timed_out`, `out_of_memory`),
a remark about an error, a time-out or memory (`timed_out`, `out_of_memory`, else `remark`: what Overpass printed
before it is never a whole answer), no elements, no area, over 24 MiB, or more heap to parse than the process can spare
(`too_dense`, below) -> the next mirror 30 s later; a mirror whose database is down, that refuses the connection or
cannot be reached (`db_down`, also on a page with a status other than 200, `connect_timeout`, `ECONNREFUSED`,
`ENOTFOUND`, `EAI_AGAIN`, `EHOSTUNREACH`, `ENETUNREACH`) is skipped for an hour (all of them: tried anyway); a full round
of the mirrors left without success -> a pause of 30 s doubling to 4 min; at most 8 failed tries per job, then the job
fails (the cache stays). overpass.private.coffee and overpass.kumi.systems are one backend (on 18.12.2026 both gave the
same error page with the same database path, down at the same time; `overpass.js` `SAME`): below, one never confirms
the other's empty answer (review T2 of 19.12.2026).

An answer without a camera (no `speed_camera` node, no enforcement relation) where cameras are expected is `empty`, the
next mirror: a tile where the last good answer had cameras, or the whole of a large country (bbox of 10 square degrees
or more). Austria on 18.12.2026: the server took a mirror's valid answer with the area and nothing else as Austria's 0,
while overpass-api.de and ovp.dresel.systems had 1433 cameras and 1085 relations in it. A second backend with the same
empty answer makes it real. Then the job's second look (review T1, OPS-2 of 19.12.2026: a never-fetched Sweden was taken
with one tile of four when its job moved to a mirror with Austria's broken answer; a never-fetched Italy failed for 12 h
when its saved mirror was such a one): a tile whose answer had no camera, from a backend that gave none of the job's
cameras, is asked once more of another backend (one that gave cameras first) when another tile had cameras, or, in a
large country or one that had cameras, when no tile had one; that answer stands, none either makes it real, and with no
other backend to ask the job fails (`empty`). An empty answer where the cache had cameras is never taken by itself: held
(below).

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
{ id          'osm:n123' | 'osm:r45' | 'pl:<code>' | 'fr:<id>' | 'no:<nvdb id>' | 'man:<hex>' | 'own:<mark id>' | 'rst:<corridor>-<i>-<f|b>' |
              'scdb:<id>' | 'scdb:<start>-<k>' ...
              (the canonical id of the best source; stable while that source stays the best)
  lat, lon    degrees, 6 decimals (a section: its start)
  type        fixed | red_light | average_section | mobile_zone | zone
  maxspeed    km/h, 0 unknown;  maxspeed_raw when not a number
  bearing     0..359 | null (the way the car drives past it);  bidir
  section     { end_lat, end_lon, len_m, line: [[lat, lon]] (<= 32), unofficial, corridor: 'A1-N:f' | null, ord | null }
  zone_len_m  zones and mobile zones
  road        fast | other | null
  country     ISO 3166-1 alpha-2
  src         [{ source, ref, id, licence, edited, fetched, folded?, toll?, covered? }]   every source merged into it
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
zones and mobile zones with mobile zones within 200 m. A check of the day (a record that expires: South Tyrol's
`it_bz`) merges with nothing: mobile police at work today is not a camera's place, and as a record of its own it never
renames or ends another source's mobile place, and the packs can leave it out whole. Directions must agree (within 45 degrees, or either unknown or
both ways); 135+ degrees apart never merge, nor 45..135. A group takes at most one record of each source, but in the
builder points of one source within 10 m with compatible directions are one camera (a source that lists one camera
twice; two known opposite ones stay two: the owner, 18.12.2026; `merge(..., { twins: true })`: `tools/cams_base.js`
leaves it off, so the car's built-in base stays the one 0.33.0 shipped until a car release builds it again). Priority own > official > curated > osm > paid > other: place, type
and id from the best (so ids stay when a paid file comes or goes); limit the first non-zero, bearing the first known;
fixed + red_light -> red_light (a paid red_light only with a limit, and never on the owner's own record; the same in
the set's last pass). A paid point without a direction joins the nearest group it matches; when a group
facing the other way (135+ degrees) matches it too and the nearest is not at least 10 m nearer, it joins neither
(`covered`, in the nearest one's `src`). A section under 200 m other than the owner's own is dropped (D-5). A
section of paid (or other) sources only whose both ends lie within 2 km of a toll corridor (rs_toll: the sections of
one corridor and way) and whose direction is within 45 degrees of the corridor's section nearest its start folds into
that section (`src`, `folded`, `toll`): the car would otherwise run it and the ticket at once. Then a point within 50 m
of a section's start or end folds into the section (kept in its `src`) when it is one of the section's own devices (its
OSM relation), or faces the section's way (within 45 degrees); a point of unknown direction only within 15 m, a
both-ways one never (review D-6: a camera of a crossing street must not vanish into a section that starts there). In
that order a camera at a paid section's end never ends up in a ticket's `src` (review 18.12.2026). A section led by a
paid row takes another source's camera at its start only: at its end that camera stays in the pack, since the car
enters a section at its start only and would not warn of it when it joins the road inside; at the start it folds, else
the car meets the camera first and never takes the section (a hide on it then hides the section: the 50 m rule
below). The first section in their order that takes a point keeps it; the sections' starts and ends lie on the
same grid, so a point meets only the sections near it (review B150-5: at the budget every point against every
section of a country took minutes). An accepted «камеры нет»
hides the record, and a point of paid sources only within 50 m of a hidden one (directions compatible) too: a paid
file never brings back a camera the owner said is not there. Confidence: osm 0.6 (+0.1 edited within 2 years, +0.1 limit, +0.1 direction; at most 0.9),
official 0.9 (0.7 when the file is older than a year), rs_toll 0.4, fi_vayla 0.5, file sources 0.7, own 1.0; +0.1 for each further
independent source, at most 1.0. A camera gone from every source is gone from the base (own records stay).

## The shrink guard

- Source x country: >= 20 before and the new answer under 70 % of it, or 5..19 before and 0 now, or OpenStreetMap
  with 0 where it had any (two mirrors said so: "OpenStreetMap" above) -> the new answer is held (`out/held/`), the old one
  stays in use. An answer that does not parse is refused (not held). A day list
  (`lifetimeH`: South Tyrol) is never held: each answer is the whole day's list, often empty (review D-8).
- A country after merging under 80 % of its last published count (>= 20), with the same sources on -> its base and packs
  stay, a warning. Records that expire (a day list's checks) are not counted.
- /cams shows each held answer with «Принять новое»; the decision goes to `in/settings.json` `accept` and the builder
  takes it at its next pass. The builder never lets a held answer through by itself.

## Schedule and network

A pass every 30 s. Serbia once a day at a random minute (stable per day, across restarts too: its seed is in
`status.json`, review O-5) between 03:00 and 05:00 `RECV_TZ`; tier 2 (HR BA ME MK AL XK SI BG RO GR HU) every 3 days;
the rest every 7 days; the official feeds every 7 days, South Tyrol (`it_bz`, off by default) every 6 h once switched
on. A job that failed runs again 12 h after its try, two times in a row (not Serbia: its night window; not a source
fetched more often anyway), then waits for its next term; `jobs.<key>.again` counts these failed runs from 0.32.1 on
(`fails` of an older status.json carried 0.31's failures of the 20-s connect time-out, and the countries that never came
would have waited a week: review OPS-1 of 19.12.2026). The first pass after a start takes what is older than its
term or never fetched (unless tried within the hour); an OpenStreetMap job of a large country taken with 0 cameras counts
as never fetched (Austria, 18.12.2026). When Serbia's window opens during a long pass, its job goes next. A change of
`in/` rebuilds from the cache without the network, also between the tries (and pages) of a running job.
«Обновить сейчас» (`refresh_n`) fetches tier 1 and 2 at once. `RECV_CAMS=off`: no request at all, status says so.

Crashes and stops (review S-1, O-2 of 17.12.2026): a job's try (`last_try`, `unfinished` + 1, `job`) is written to
`status.json` before its first request, so a job that kills the process (memory, docker's SIGKILL, a reboot) counts
as tried. Cut short once: it runs again an hour after that try; cut short twice in a row: only at its next term, and
/cams says «сборщик прерывался на этом задании N раз подряд»; done (or failed in a normal way): `unfinished` 0. The
pulse (`status.json` every 5 min) goes on during a job (between tries, and a 30-s timer while a request waits), with
the job and its try: /cams shows «Сейчас: OSM, Россия, попытка 3» instead of «Сборщик камер не отвечает» (review O-3).
`close()` (SIGTERM) cuts the request on the wire, so the builder stops well within docker's 15 s.

Memory (review O-1): the bases stay on disk (`out/db`); a rebuild reads one country's base at a time and keeps only
its pack rows, the views and a hash per country. On a synthetic Europe of 56 900 cameras (Russia 9 600) under
`--max-old-space-size=160`: heap after the pass 10 MB (40 MB before), its peak 50 MB (94 MB). An answer is parsed only
when `net.parseCost` (the text twice, 64 B per object or array, 16 B per further value: real answers come out at
2.5-4 times their bytes, dense junk like `[{},{},...]` at up to 29 times) fits 60 % of the heap limit (about 240 MB
under the container's 384 MB; 100 MB under the 160 MB of the measure above);
the chunks of an answer are dropped before its parse. A feed's job takes at most 24 MiB over all its pages.

`net.js`: https from core only (http://127.0.0.1 only in the tests), at most 3 redirects and only to https, strictly
one request at a time, >= 10 s after the previous one, >= 60 s between two to the same host, gzip accepted, answers
capped after unpacking (Overpass 24 MiB, the rest 16 MiB), time-outs (connect 20 s: DNS, TCP and TLS only, never the wait
for the answer's headers, which Overpass sends only when its query is done: 52 s and 24 s in the probe of 18.12.2026,
when the builder gave up at 20 s with `connect_timeout`; Overpass 330 s, others 90 s for the whole answer),
`User-Agent: catrec-cams/<version>`, nothing about the owner; `abort()` on stop.

Logs (one JSON line each, `server/lib/log.js`): builder `cams_start`, `fetch` (source, cc, status, ms, bytes, count,
endpoint host, code; status `retry`, `ok`, `held`, `error`, `cut`, `split` with the count of tiles, `again` with the count of tiles asked once more), `held` (source, cc, count, prev), `publish` (set,
serial, count, bytes), `pass`, `cams_cut` (at a start: the job the last run died in), `cams_write` (name, code
`too_big`, bytes), `cams_dir` (EACCES: «на сервере: sudo chown -R 1000:1000 data», retried every minute); receiver `cams_pack` (car, set, status),
`cams_marks` (car, n, result), `cams_action` (name, result); `files` (a file source's run: source, status, n, bytes,
rows, ms), `country_rule` (a new country rule taken: source, version, n, removed, reason) and `pack_check` (set, n left,
removed). Never a coordinate, a tag or text of a feed, a URL.

## Packs (`shared/cams_pack.js`, ES2017, Node 8)

Sets: one per country with data whose mode is not off (`rs`, `hr`, ...), `balkans` (RS HR BA ME MK AL XK SI BG RO GR
HU without the off ones), `europe` (every country not off). An off country is in no pack; the header still names it.

No camera twice (the owner, 18.12.2026): the last pass over each set's rows (`publish.dedupe`) makes one of two point
rows (fixed, red_light) within 15 m with compatible directions (merge's rule: within 45 degrees, or either unknown or
both ways), or within 30 m in two countries (each country's base is merged on its own, so one camera that two sources
put in two countries would come twice). The row of the best rank (own, official, curated, osm, paid), then confidence,
then id stays and takes the other's limit or direction when it has none (red_light when either is). The builder's
self-check (`publish.nearPairs`) then counts the pairs left: logged in `publish` (`removed`, `n`; `pack_check` when not
0) and on /cams under «Пакеты» («сведено N, осталось 0»). A country's own pack has no pair across a border. /cams warns
when `europe` grows past 1.5 MiB of gzip or 200 000 rows (the car's cap is 2 MiB: publish keeps the old pack over it,
and /cams then says that the set was not updated: status.json `pack_over`, the set's bytes and rows).
Attribution: OpenStreetMap first, then the file sources, then the rest.

A section's heading at its start (Receiver 0.33, `publish.packBearing`): the car uses a section's `brg` only to take
its start (the angle between its heading and `brg` there: at most 45 degrees), so a section whose road bends soon after
the start (300 m north, then 2 km east: start -> end about 81 degrees) was never taken, and a car crossing its start
on the cross street was. A section with a line of 3 or more points whose first point lies within 30 m of its start and
whose last within 30 m of its end, and no toll corridor (`rs_toll`), carries in the pack the bearing from the start to
the point 300 m along its line (its last point when the line is shorter). Every other row, a 2-point line, a corridor's
section and a line the other way round keep start -> end; the base record keeps start -> end too (merge matches
sections by it). The pack format is unchanged. The built-in base (`tools/cams_base.js build`): 27 of its 30 sections
that are no corridor's change their `brg`, none by more than 45 degrees (31 at most).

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
France and Monaco (mode zone) have only zones: never a camera's place. South Tyrol's checks of the day (`it_bz`, mobile
police) go only as mobile zones of their own, in a country on `warn` with mobile zones, while the owner has the source
on: never as zones (Italy on «Только зона»: not at all), never once the source is off (a base on disk built before
counts nothing: `publish.keep`), and a pack without them does not name `it_bz` in `lic` or `attr` (the car reads a pack
that names it as one with the posts in it and keeps Italy's mobile rows off).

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

## Replay (`server/replay/`, Receiver 0.33)

The trips already on the server through the car's own matcher (S2a; with the car's recorded turns from Cat Clusters
0.36 on, the route gate too: S2), so that tolerances and floors come from real drives and not from a simulation. It
runs on the server, never in the live receiver (its 256 MiB): a one-off container of the receiver's image, the repo
checkout and the data mounted read-only, no network, uid 1000 (README «Прогон поездок»). The owner's GPS tracks and
the bought camera rows never leave the server; what comes out is aggregates only.

```
node server/replay/main.js --data /data [--set europe] [--variants base[,c1]] [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--car <id>]
```

- `main.js`: the arguments (bad ones: exit 2), the pack (`cams/out/packs/current.json`: `--set`, else europe, else
  balkans, else the first; read with `shared/cams_store.js` and the car's cap of 250 000 rows, a pack the car would
  refuse is exit 1), the trips (`cars/<car>/trips/<trip>/seg/<seq>.csv.gz` by `shared/rec_format.js`, the first
  version of each seq, one segment in memory at a time; a trip's day for `--since` / `--until` from its id, else its
  first segment's clock). `c1` needs `setRoute` in `shared/cams_match.js` and `routeOf` in `shared/nav.js` of the
  checkout it runs from (Cat Clusters 0.36 in the repo; the app's version in the car plays no part), else exit 2 with
  `no_route_gate`; trips recorded before 0.36 carry no route, and on them c1 equals base. Writes nothing; stdout one JSON line, stderr counts or an error code only.
- `replay.js`, as the car does it (`shared/cams.js` with `shared/position.js`): the fixes come from the car's own
  `position.js`, fed the rows' fresh values (Positioning's lat / lon / heading -> nav; GPSData's coordinates with the
  quality of `gps_fix` / `gps_dr` -> gnss; Vehicle2's speed for its headings); one matcher per variant, `speed()` on
  every speed sample, `fix()` on every chosen fix, `tick()` every 200 ms while `busy()`, the pack's modes, every kind
  on, the lead 'auto'; a new boot or trip is a new car. An error inside a fix or an event (where `position.js` would
  swallow it) stops the run: exit 1, `internal`.
- `route.js`, the recorder's turn columns (`turn` ... `turn2_gap_m`, `yaw_dps`, `indicator`) found by their names in
  the segment's own header (never by `rec_format.js`'s list: it reads them before and after the receiver's copy of
  that file knows them). Only on rows whose `turn` fresh bit is set: an empty `turn` cell is no data, `none` is no
  manoeuvre, else the route object the car's matcher took (`kind`, `str`, `m`, `exact`, `step`, `age`, `exitDeg`,
  `angle`, `side`, `state`, `src`, `next`); `c1` gets it before each fix with its age grown by mono_ms since the sample.
  Nothing is gated on `yaw_dps` or `indicator`; they are read for later rules only. `turn_m` and `turn_m_exact` are
  the metres the matcher took (that keeps c1 the car's own gate): while the car's `nav.js` leaves woc's own metres out
  (`WOC_OWN_M` off in Cat Clusters 0.36), they are the shown text's, `turns.exact` stays 0 and `t_err` has
  `<src>|parsed` keys only. The T error of woc's exact metres needs a recorder column of its own (a later step).

The truth, without labels: a point or a section's start is passed where two fixes at most 10 s and 300 m apart cross
it (its along on their course turns from + to -) within 20 m sideways, the heading within 45 degrees of its `brg`
(either way when both ways, any when it has none); zones, mobile spots, a toll ticket's sections and rows of a country
not warned of are never passed. A capture is true when its row is passed within 120 s after the acquire, else false;
late: true with a lead (along / speed at the acquire) under 5 s; a miss: a pass with no capture of that row in the 120 s
before. What that proxy gets wrong: a camera 20 to 30 m to the side that the car takes and passes is false (it may be
the parallel road's, or the far side of a wide road); a camera without a direction on the other side of the road is
a miss (the car warns of those on its own side only); a pass hidden in a tunnel longer than 10 s is not seen, so its
capture is false. Compare variants on the same trips, not the numbers with the simulation's.

The output (`v` 1; aggregates only: no id, time, coordinate, camera or row; numbers with 2 decimals at most):
```
{ v, matcher (12 hex of sha256(shared/cams_match.js)), set, pack: { serial, rows }, trips, segments, bad_segments,
  hours (recorded), km (by the speed), fixes: { nav, gnss } (chosen),
  heading: { pairs, p50, p90, p99 }        nav's heading against the course between nav fixes 15 m and more apart at
                                           10 km/h and more (turns included: they are the p99)
  tunnels: { spans, seconds, nav_hz, nav_gap_max_s, gnss_hz, map_status: { <code>: n } }
                                           spans of 5 s and more at 20 km/h and more without a 2d / 3d GPS fix
                                           (once GPSData spoke in that boot)
  variants: { base: V, c1: V },
  turns: { samples, by: { <kind>|<src>: n }, exact, steps: { <src>: { <step m>: n } }, states: { <state>: n },
           t_err: { <src>|exact|parsed: { n, p10, p50, p90 } } } }    t_err: the matcher's turn point T (rtInfo, c1)
                                           against the track's half-turn point, per turn it called done
V = { captures, true, false, late, miss, lead_p10_s, ended: { passed, lost, parallel, lost-nofix, route-drop, switch },
      route_drop_true, by_turn: { <kind>|<src> at the acquire (none| without a fresh route): { captures, false, late,
      route_drop, route_drop_true } } }
```
A table never holds more than 64 keys (the rest under `other`). A 3 h drive against a 200 000-row pack: under a second,
about 135 MB of memory.

## Tests

`node tools/cams_check.js` (offline: a network fuse refuses any host but 127.0.0.1; fake Overpass and feeds; virtual
clocks; about a minute: §5 the fold on the grid of the sections' ends against every section (G); §14 runs the builder in child processes under `--max-old-space-size=384` (compose), kills it in a
request, feeds it 60 MiB and dense answers and a synthetic Europe; §11 the receiver under a 128 MB heap against dense
files at its caps; §15 the file sources on invented ASC rows only: parser, kinds, sections, the country rule (points
near borders, enclaves, a coast, the European parts; borders.json and its generator, a broken one; a new rule taken
once, and when not: a new or cut set, a failing one), the
merge, the last pass over a set, the builder end to end with the page, a 200 000-line set's heap, one start with
200 ends, the pack with SCDB rows under node:8.16.2-alpine; §16 a section's heading at its start, through the car's
matcher). Fixtures and their provenance: `tools/fixtures/cams/SOURCES.md`.

`node tools/replay_check.js` (offline, about 3 s): the replay on synthetic drives around 10.0 N 10.0 E written as the
car's segments and a synthetic pack: the turn columns by name, the fixes = `position.js` on the raw stream, base = the
same fixes and speeds through `cams_match.js` with the 200 ms tick, the truth (true, false, late, miss, ended; a
country off or of zones only, both ways against the bearing, a spot passed again within 60 s), hours and km against
the drive's time and length, the heading's noise, tunnels (one the drive ends in), the turn samples and by_turn (a
route 3 s old: none|), c1 (exit 2 without the car's gate; with a stand-in gate the route before every fix, aged;
t_err), the parity once the car's gate is in the repo (live `shared/cams.js` with a stand-in woc -> the recorder's
`rec_signals.js` turn columns -> replayed c1: every event the same, a route-drop among them; a route handed 2.5 s old
gates nothing live, nor in the replay), the command line, and privacy (only the schema's keys, no id, time or
coordinate, the data folder byte for byte as before).
