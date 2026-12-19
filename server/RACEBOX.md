# RaceBox files: 25 Hz GNSS with the car's data

The owner records a session with a RaceBox (Mini, Mini S, Micro: 25 Hz GNSS and an IMU), exports it from racebox.pro and
uploads it on «RaceBox» (`/racebox`). The receiver lines it up with the car's trips by the speeds and gives one file
with both: the RaceBox's position, speed, heading and G at 25 Hz and the car's revs, gear, boost, torque, temperatures,
pressures at each of those instants. Formats: CSV for Telemetry Overlay, CSV in RaceBox's layout for OpenLap, VBO for
RaceChrono and Circuit Tools. This file is for whoever changes that code.

The RaceBox never pairs with the head unit: its Bluetooth (BCM4359) carries wireless CarPlay, and nothing here needs
it. The car's side is the trip recorder as it is (10 Hz rows with the head unit's UTC); the RaceBox keeps its own
recording. A live view on the cluster (laps, G, delta) would need a RaceBox link in the car: not done, and not to be
tried before a read-only probe of the head unit's Bluetooth stack (BlueZ over D-Bus or its own) in «Проверки».

| part | file |
|---|---|
| the module (pages, upload, files, the sweep) | `lib/racebox_web.js` (receiver.js `MODULE_FILES`) |
| the reader and the writers | `lib/racebox.js` |
| the sync | `lib/racebox_sync.js` |
| the car's values per sample | `lib/racebox_merge.js` |
| the upload (multipart/form-data, streamed) | `lib/racebox_upload.js` |
| tests | `../tools/racebox_check.js` (Node 20+, offline, synthetic files only) |

## Where the file comes from

racebox.pro → My Sessions → the session → Export:

- **CSV**, preset Custom (or Telemetry Overlay, RaceRender), **Time format: UTC**, speed in any unit. Local time
  without a zone is taken as UTC (a warning on the page); "relative" and "iTOW" times are refused: there is no date in
  them to line up with.
- **VBO**: as it comes.

The phone app uploads sessions to RaceBox's cloud; whether it exports a file itself is not known.

### What is read

CSV: the first line whose cells name a time, a latitude, a longitude and a speed (`Record,Time,Latitude,Longitude,
Altitude,Speed,GForceX,GForceY,GForceZ,Lap,GyroX,GyroY,GyroZ` in the custom preset); the lines before it are the
extended header (`Key,Value`, kept as meta). Names are matched without case, spaces and units: `Speed (m/s)`, `KPH`,
`X`, `GForceX (g)`. The speed's unit comes from the header (`(m/s)`, `KPH`, `mph`); a bare `Speed` (RaceBox writes the
same header whatever unit was chosen) is compared with the speed the positions give, and taken as km/h, mph or m/s
(within 15 %), else as km/h with a warning. The heading is made from the positions when the file has none (the custom
preset has none).

VBO: `[header]`, `[comments]` (`UTC Date Started : dd/mm/yyyy hh:mm` gives the date; without it the first line's
`File created on` does, with a warning), `[column names]`, `[data]`. Latitude and longitude are minutes, longitude
positive **west** (Racelogic's rule; RaceBox follows it); time `hhmmss.ss` UTC, the next day once it goes back by more
than 12 h.

A time more than 30 min ahead of the row before is a glitch and dropped, unless 50 rows in a row agree with it (a real
pause); rows among the first 50 that such a gap follows are dropped too (a first row years early would stretch the
file's span over every trip).

RaceBox's axes, checked on real files: GForceX / LongAcc + forward (accelerating), GForceY / LatAcc + left (negative in
a right turn), GForceZ / VertAcc + up (1 g at rest), GyroZ + counter-clockwise; G in g, gyro in deg/s.

Limits: 40 MiB a file (Caddy lets `/racebox/upload` through up to 50 MB, every other body 2 MB; the nginx example in
README has the same `location`), 4 h of samples (more is cut, with a warning), lines of 4 KiB, 200 lines of extended
header, 300 files a car. Measured (`racebox_check` §5): a 4 h session at 25 Hz (37 MB CSV) with a 4 h trip, by a receiver
under a 96 MB heap: upload and match 2.8 s, the merged CSV 2.0 s (47 MB), the process at most ~200 MB (its container
has 256 MB). Parse, match and the making of a merged file run one at a time (`serial`); a merged file is written to
`racebox/tmp` first and sent from there outside the queue, so a slow or stalled download holds nothing but its file
(and its socket goes after 2 min without reading). The upload itself must arrive within the receiver's
`requestTimeout` (120 s, for every request): 40 MiB needs ~3 Mbit/s; from a phone on a slow uplink, use Wi-Fi.

## The sync

The RaceBox stamps samples with GNSS time; the car stamps rows with the head unit's wall clock (`utc_ms = mono_ms +
off_ms`), which may be seconds or minutes off, and its speed arrives ~100 ms late. So the offset is measured by the
speeds, per trip and boot, on the monotonic clock (which never steps):

    true utc of a car row = mono + off + a + b * 1e-6 * (mono - mref)

1. Coarse: both speeds on a 1 s grid, Pearson's r for every lag within ±10 min of the car's clock.
2. Laps on a track look alike, so a lag one lap off scores almost as well: every coarse peak within 0.03 of the best
   is a candidate (at most 5, the closest to the car's clock first).
3. Fine, per candidate: in up to 60 windows of 120 s with the most speed change, the speeds' rate of change on a
   20 ms grid, r for lags within ±1.5 s, the peak refined by a parabola; the windows' lags fitted to a line (a, b) when
   there are 3 or more over 10 min or more (|b| ≤ 300 ppm), else their weighted mean.
4. Judged on the whole overlap at 100 ms: r of the speeds, the car's speed scale (its speedometer reads a few % high),
   the residual after that scale, the moving time. The best judged r wins; within 0.0005 of it, the candidate closest
   to the car's clock.

| q | rule | the merged file |
|---|---|---|
| `ok` «совпало» | r ≥ 0.98, residual ≤ 3 km/h, moving ≥ 60 s, and the next candidate judged 0.002 worse (or no other: the coarse peak 0.05 above the next one 5 s away) | the car's columns |
| `low` «неточно» | r ≥ 0.95, residual ≤ 6 km/h, moving ≥ 60 s; `laps`: laps alike, the lag may be a whole lap off | the car's columns |
| `clock` «по часам машины» | the car stood (moving < 20 s): nothing to compare | the car's columns by its clock |
| `bad` «не совпало» | else: another trip or another car, or under 60 s of moving in common (`short`: r over a few seconds proves nothing, e.g. the drive to the track ending as the file starts) | none |

Measured on synthetic drives (`racebox_check` §2): clock errors from −2.5 s to +187 s, drifts 0 to 120 ppm, a speed
2 % high, quantised to 0.1 km/h, rows jittered ±30 ms: the offset within 2 ms; laps that differ by ±4 km/h with the
clock a whole lap off: the right lap. Through the receiver (§3) the car's revs at each sample's true time come out
within 3 rpm (1.6 ms mean). The speed's own latency is part of the offset: the other channels are lined up as if they
were as late as the speed.

Trips tried: those of the car within 15 min of the file's time (by the car's clock). The match is made at upload and
again by a sweep (every minute, one file a pass) when one of those trips came, changed (more segments) or went, and
when `racebox_sync.js`'s `V` changes; «Сверить заново» does it at once. A file whose match fails (a broken `src.gz`, a
disk error) waits an hour before the sweep tries it again; the other files go on meanwhile.

## The merged files

One line per RaceBox sample. The car's value at a sample: the fast columns (speed, revs, G, boost, torque) linear
between the two rows around it, the others the row before; none further than 150 ms after the last row of a stretch,
across rows more than 1 s apart (the recorder paused, a segment lost) or between two trips. The car's columns are its
numeric ones that have values in the matched trips, in format order: never its position (lat/lon/GNSS) and no text
columns.

| file | for | layout |
|---|---|---|
| `/racebox/<car>/<id>.csv` | Telemetry Overlay (Custom CSV) | `utc (ms)`, `date` (ISO), `lat (deg)`, `lon (deg)`, `alt (m)`, `speed (m/s)`, `heading (deg)`, `accel x/y/z (m/s²)`, `gyro x/y/z (deg/s)`, `satellites`, `lap`, then `engine (rpm)`, `gear`, `car speed (km/h)`, `car boost FES (kPa)`, ... (`car <label> (<unit>)`); unknown is empty |
| `.csv?f=openlap` | OpenLap (it reads only RaceBox's layout) | RaceBox's 13 columns, then `Rpm` and `Gear` (OpenLap reads those two), then `car_<key>`; a missing RaceBox value and an unknown Rpm / Gear are 0 (OpenLap needs numbers) |
| `.vbo` | RaceChrono, Circuit Tools | RaceBox's channels (sats, time, lat, long, velocity, heading, height, LongAcc, LatAcc, VertAcc, x/y/z-rotation-gyroscope), then the car's (`car_speed_kmh`, `rpm`, `gear`, `oil_temp_c`, ...) with `[channel units]`; VBO has no empty cell: the car's unknown is 0, a sample without a fix keeps the last position (never 0/0). The first line and «UTC Date Started» carry the session's start (UTC) |
| `.csv?src=1` / `.vbo?src=1` | the file as uploaded | byte for byte |

OpenLap's own VBO reader takes coordinates as DDMM and longitude east-positive (against Racelogic's rule): use its
CSV, not the VBO. RaceChrono recomputes G from GNSS when it imports VBO.

## Files

    racebox/<car>/<id>/src.gz         the uploaded bytes, gzip              (id: rb<start yyyymmddThhmmss UTC>-<sha256 6 hex>)
    racebox/<car>/<id>/info.json      { v, id, car, name, kind, sha256, bytes, uploaded, n, hz, t0, t1, fields, warnings }
    racebox/<car>/<id>/summary.json   { v, series (1 s min/max: speed, G), track (≤ 4000 points), stats }
    racebox/<car>/<id>/match.json     { v, at, trips: [{ trip, basis, start, end, q, boots: { <boot>: model } }], tried, car_series }
    racebox/tmp/                      uploads on their way (emptied at start)

Folders 0700, files 0600; JSON through `files.js writeAtomic`. Not counted in `RECV_MAX_BYTES` (the trips' cap); an
upload is refused when the disk has less than `RECV_MIN_FREE` + 40 MiB free. A pruned trip leaves its RaceBox files:
their match drops it at the next sweep. The same bytes twice for a car is «уже загружен»; the same session for
another car is that car's own file.

## Upload

`POST /racebox/upload`, `multipart/form-data`: `file`, and `car` when the receiver knows several cars (else the only
one; without `car`, the only car with a trip at the file's time). The receiver checks the login session (none: 401
at once with `Connection: close`, the body never read) and the same-origin headers, then hands the request to the
module (`uploads` in receiver.js's module contract): the session's CSRF token comes as the `x-csrf-token` header (the
new page) or as a `_csrf` part before the file (the old page's form), and the module asks for it before the file's
first byte (`beforeFile`). The body is streamed through sha256 and gzip into `racebox/tmp`, never held whole. Answers:
303 to the file's page (`?m=ok`, `dup`) or to `/racebox?m=…` (`bad`, `no_time`, `which_car`, `no_car`, `many`, `full`,
`error`, `nodir`), 400 (a broken body), 401 (no session), 403 (another site, or no or a wrong token: nothing written,
the connection closed), 413 (over 40 MiB, the connection closed), 415 (not multipart). `POST /racebox/delete` and
`/racebox/rematch` are form-encoded (`car`, `id`) like every other button.

## Privacy

Positions stay on the server's disk (as the trips' do) and go only into the owner's downloads and pages. The log gets
ids, counts, codes and the sync's quality, never a position (`Log.allow` refuses `lat`, `lon` and the like; §4 checks
the log of every request in the test for coordinates). The tests use synthetic sessions in the open ocean.
