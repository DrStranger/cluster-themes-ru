# Cat Clusters

Fork of [bimmer-lab/apps](https://github.com/bimmer-lab/apps) (MIT) for the MGU Store: one app, **Cat Clusters**
(`apps/cat_clusters`, id `cat_clusters`), that draws a theme on the instrument cluster and a layout on the windshield
HUD. It replaces our two apps Cluster Themes RU and HUD Widgets RU: the same engine runs once per display in one
process, and one simple page on the center screen shows both displays (in Russian on a Russian iDrive, since 0.26.0).

- **Track** ("Daily+"): the speed big in the middle, the gear as a capsule (D4 / S3, blue while the cold-engine
  guard holds the shift point down: a hint, the engine is not limited), shift lights, a shift bar whose red zone starts
  at the live shift point, six readout cells on the right (2 x 3 since 0.27.0: oil, coolant, boost, intake, gearbox
  oil, rear axle drive out of the box, each changeable) with solid bars zoned for the sensor shown (a hot gearbox, rear
  axle drive or charge air red), fuel, compact tyre boxes (since 0.30.0 a pressure under BMW's own target amber, far
  under red, and once a drive a «ШИНЫ» card for a real loss), while the engine is cold a warm-up line in the bottom
  strip (`WARM-UP · OIL 54° · GEARBOX 22°`, then `WARM` once; since 0.30.0),
  a NOW PLAYING panel (title, artist, progress) or THIS TRIP (km, time, average of this drive: from the car switched
  on or driven to its switch-off, the head unit's sleep or 2 minutes standing, as the trip recorder counts one) when
  nothing plays, and the Maps on cluster map in the middle ("Show Waze map inside the theme"; the speed moves next to
  the gear; since 0.28.0 the phone's map scaled so its car shows whole, and the next turn in the window's top-left
  corner, from BMW's guidance or else Maps on cluster's own turn; since 0.30.0 the arrival in its header while a route
  runs, `ARRIVE 18:42 · 23 MIN · 12 KM`, and «Карта ночью» dims it at night);
  amber only on the speed and the music, grey headers elsewhere; at night headers and bars dim too;
- «Карта» (since 0.32.0): Maps on cluster's map set from Cat Clusters, which talks to that app (GPL, installed on its
  own) only through its sockets and files and takes none of its code (`docs/CONTROL.md`): where the map shows (cluster,
  HUD, both, nowhere), the HUD map's size and place, the copy of CarPlay in the theme's window, the CarPlay map patch on
  or off, and «Вернуть карту на HUD» when the phone's map is lost (CarPlay restarted alone; needs Maps on cluster 0.17),
  each only on your press; whatever restarts CarPlay or iDrive (turning the patch on or off included) only parked and
  after a question. Not yet checked on a car;
- BMW's Check Control messages and collision warnings as the theme's own notifications in every built-in cluster theme
  (since 0.27.0; Track only before; an own `my_*` layout made before 0.27.0 has none), in Russian; «Ещё › Демо ›
  Показать уведомления BMW» shows each kind in a minute, parked with the lever in P. Not yet checked on a car;
- «Самописец», a trip recorder (since 0.29.0, off by default): the car's sensors and GPS about ten times a second
  for every drive, sent to **your own server** when iDrive has internet; the server is in `server/` (Docker), with a
  Russian page of trips, charts, the track, CSV and GPX ([below](#trip-recorder-самописец)). Not yet checked on a car;
- «Камеры», speed cameras (since 0.33.0, on by default): fixed and red-light cameras, average-speed sections, zones and
  places where mobile cameras are often set up, from a database of places only (no radar, no police reports, no
  sound), in the cluster theme's warnings box, in Track's map head and on the HUD; since 0.36.0 only from your own
  server, once it has accepted the car (no server, no cameras), and with a route not on the road you turn off
  ([below](#speed-cameras-камеры)). Not yet checked on a car;
- song titles keep Russian, Ukrainian and Belarusian letters, and since 0.30.0 Serbian ones (Đ Š Č Ć Ž, Ђ Ј Љ Њ Ћ Џ)
  and the rest of the region's Latin letters (`shared/hud.js` `mediaText`, fonts `ru_title` / `ru_artist` baked from
  Roboto Condensed, SIL OFL 1.1, `tools/bake_fonts.py`); a letter a font lacks shows as its base letter, never as
  nothing, and a letter from further away as its base letter (ơ as o) or «?»: only emoji and symbols are left out;
- defaults: Track on the cluster in every drive mode, Daily on the HUD, km/h, °C, bar, 24-hour clock, temperatures
  coloured by band (cold blue, hot red), demo data off (never a made-up speed), holiday lights off. The time is the
  car's: since 0.30.0 the clocks follow the time the instrument cluster shows, in iDrive's own time zone, with no zone
  to set.

Add `DrStranger/idrive7-apps` as a source in the Store (channel: branch), and `DrStranger/idrive7-cluster` (channel:
releases) for cluster-render: our fork of robertnisipeanu/idrive-apps, the same ids. Cat Clusters installs as an app of its own, with **Cat Clusters CarPlay mirror** (`tools/carplay-mirror`,
id `cat-clusters-mirror`), which it requires: the Store installs that first, from the same source. It was a root helper
for checks on the head unit; since its 0.4.0 it is dormant (it runs nothing, only tidies what its earlier builds left),
and Cat Clusters 0.37 will no longer require it.

Before installing, remove in the Store: **Cluster Themes RU** (`cluster_themes_ru`), **HUD Widgets RU**
(`hud_widgets_ru`), the old mirror probe `cluster-themes-ru-mirror`, and bimmer-lab's Cluster Themes and HUD Widgets
if they are on the car. Left beside Cat Clusters, two theme apps draw over each other on the cluster and two HUD apps
both draw on the glass. Settings start from the defaults above: the old apps' settings, readout picks and own layouts
don't come across (they can be copied by hand, see [apps/cat_clusters/README.md](apps/cat_clusters/README.md)).

## F-Series HUD (F40 and similar)

The layouts were made for the G-series HUD (an 800x480 picture, the 2020 X3 they were tested on). F-series cars with
BMW's **HUD Mid 1.5**, such as the **F40 M135i**, have a smaller one: about 10 s after it starts, cluster-render moves
the HUD to another slot with a **480x240** picture and reconnects the apps, and its hello says `hud:480x240`. Since
0.25.0 Cat Clusters reads that size and lays the HUD out for it (before, the 800x480 layout was drawn 1:1 into the
smaller picture and cut off; `docs/F_SERIES_HUD.md` is the technical side).

- **What you see on an F40:** BMW keeps drawing its own items **over** ours on the left: the gear letter (D / M), the
  speed-limit sign with the bar under it, and the speed. Every layout keeps out of that column. BMW's own turn arrow
  goes away while our HUD shows, so **keep the directions on** («Ещё» › «Вид HUD» › «Подсказки поворотов»): our
  arrow is then the only one on the glass. BMW's pop-ups (calls, lists) still push our HUD aside as before.
- **Directions on the small HUD:** Daily, Minimal, Cruise, Shift only and Boost keep a free corner for them and show
  the next turn for the whole route, as before; since 0.30.0 Daily also shows the arrival over them while a route runs
  (`ARRIVE 18:42 · 23 MIN`: as much of the cluster's `ARRIVE 18:42 · 23 MIN · 12 KM` as fits, whole parts from the
  end, the hour never cut; BMW's guidance or CarPlay; off with the directions). In Sport, Track, Redline, M view, Retro, Vector and Warm-up there is no
  free corner, so the directions take the right block (over the gauge or the readouts there) only **near a turn**:
  under 1 km, or with lanes, as the "near turns" choice does, even when Directions says "while a route runs". Far from
  a turn you see the whole layout; near one, the turn. They are full size (200x76) except in Boost, Redline and M view
  (150x57, a smaller street name: the 14 row of the Window calibration shows that size).
- **Hand-made for 480x240:** all twelve layouts (Daily, Sport, Redline, Minimal, Shift only, Boost, Warm-up, Track,
  Cruise, Retro, M view, Vector) and both calibration layouts have their own `<name>@480x240.json` with the same
  idea in the space the F40 leaves: a row across the top, the gear in the pocket above BMW's speed, the gauges and
  the directions on the right. Fewer parts than at 800x480 where there is no room (no greeting on some, readouts that
  show only when out of range). A layout of your own without a 480x240 version is drawn shrunk from its 800x480 one
  and the log says it is "not adapted".
- **Your own version:** put `<name>@480x240.json` (480x240 pixels, `"size": [480, 240]`) into the HUD's data folder
  on the car, `data/hud/layouts/` (`TARGET=hud ./scripts/deploy.sh root@<car> track@480x240.json`); it wins over the
  built-in one. An 800x480 `<name>.json` there is used only on an 800x480 HUD. The bench draws both sizes
  (`BENCH_HUD=480x240`, or the studio's «HUD: G-серия 800×480 | F40 480×240» switch) and its «Изменить» saves
  `my_<name>@480x240.json`.
- **Position:** «Ещё» › «HUD: положение» shows the real 480x240 picture with BMW's items in grey. The x / y settings
  stay in 800x480 pixels and move the small picture by about half as much. The first time the app sees a 480x240 HUD
  it puts a moved or resized HUD back to the middle at 100 %, once (a place set to work round the old cut-off picture
  would now push the layout off the glass); `data/hud/hud_size.json` remembers that it did.
- **The numbers are approximate** (about ±15 px): the visible part of the 480x240 picture (x 22..446, y 54..199), BMW's
  items and the smallest readable text (11 px digits) come from one owner's report and a photo, not from a measurement.
  To measure your car, pick **«Окно HUD»** (HUD window) in «Ещё» › «О приложении» › «Разработчик» › «Калибровка» (the developer mode: five presses of the version row; parked; its 480x240 version): a 10 px grid with
  labels, a cyan frame where the layouts think the visible window is, amber frames where they think BMW's items are,
  and a ladder of text sizes. In P with the ignition on, Position at 0 / 0 / 100 %, HUD brightness up, against a plain
  background, take photos from the driver's eye height: one with iDrive's HUD height adjustment open (BMW's frame shows
  the real edges) and one without, in Comfort and in Sport, and one in D with the speed-limit sign showing. Please send
  them in an issue: the numbers then go into `shared/visible.js` and the layouts are checked again.

The original README follows, its app sections changed to this fork's one app.

---

<h1 align="center">bimmer-lab apps</h1>

<p align="center">Apps for BMW iDrive 7 head units (MGU), installed through the community MGU Store.</p>

<p align="center"><img src="docs/images/cluster-gt3.gif" width="900" alt="GT3 race dash on the instrument cluster"></p>

## Cat Clusters

<img src="apps/cat_clusters/icon.png" width="72" align="left" alt="Cat Clusters icon">

**On the cluster:** redraws the whole instrument cluster in a theme of your choice: a GT3 race dash, an M-style cluster, an M view like the newer M cars, Vector with a music panel, a Sport view, Minimal, Track, Drag with a 0-100 timer, Rally with a G-meter, Retro 80s, Cruise, Dyno, a tile dash in BMW M colours, or Ribbon, with holiday editions.

**On the HUD:** puts your own readouts on the windshield HUD: gear, shift lights, boost, oil, coolant and intake temperatures, a G-meter, trip figures and turn-by-turn directions. Twelve layouts, in Classic, M and Night colours (Cruise and Retro bring their own).

**Runs:** every drive's 0-100 and 80-120 km/h are timed by themselves, on the car's own speed signal; a quick one shows its time for 6 s in the cluster theme's warnings box (with BMW's warnings in the theme on) and on the HUD's Daily (480x240), with your best in that drive mode.

**Speed cameras:** the card «Камеры» warns of fixed and red-light cameras, average-speed sections and enforcement zones ahead, in the cluster theme's warnings box and on the HUD, coloured by how far over the limit you are; since 0.36.0 only from your own server once it has accepted the car (all of Europe), only where the law allows it, and with a route not on the road you are leaving. [More](#speed-cameras-камеры)

**Map:** the card «Карта» says how Maps on cluster's map is, and its view sets where it shows, the HUD map, the copy of CarPlay and the turn card on BMW's own view, turns the CarPlay map patch on or off, brings back a phone's map the HUD lost by restarting CarPlay alone (Maps on cluster 0.17, parked, after a question), and since 0.36.0 updates Maps on cluster through the Store and saves its logs (parked, after a question). [More](apps/cat_clusters/README.md#map-карта)

Pick a theme and a layout on the center screen, or let each follow the SPORT / COMFORT / ECO PRO buttons. [Read more](apps/cat_clusters/README.md)

<p align="center"><img src="docs/images/cluster-gt3-shift.png" width="900" alt="GT3 theme at the shift point"></p>
<p align="center"><img src="docs/images/cluster-m.png" width="900" alt="M theme"></p>
<p align="center"><img src="docs/images/cluster-sport.png" width="900" alt="Sport theme"></p>
<p align="center"><img src="docs/images/cluster-dyno.png" width="900" alt="Dyno theme"></p>

<p align="center"><img src="docs/images/hud-redline.gif" width="600" alt="Redline layout on the HUD"></p>

<table align="center">
  <tr>
    <th align="center">Daily</th>
    <th align="center">Sport</th>
    <th align="center">Redline</th>
  </tr>
  <tr>
    <td><img src="docs/images/hud-daily.png" width="300" alt="Daily layout"></td>
    <td><img src="docs/images/hud-sport.png" width="300" alt="Sport layout"></td>
    <td><img src="docs/images/hud-redline.png" width="300" alt="Redline layout at the shift point"></td>
  </tr>
</table>

## Setting up

The app has one page on the center screen, opened from the apps menu. Its main screen shows both displays: a card for the cluster and one for the HUD, each with its theme's picture, arrows that change the theme at once, the picture opening a gallery of all of them, and an On / Off switch; under them the card «Карта» (Maps on cluster's map: how it is, and its view), the card «Камеры» (speed cameras, since 0.33.0), and **More** («Ещё») for everything else: themes per drive mode, what every readout shows, how the cluster and the HUD look, where the HUD sits, warnings and shift lights, the G-meter, the car and units (set once for both), the demo, the trip recorder, your server («Сервер») and «О приложении» (versions, faults in plain words, where the log goes, the whole settings list). A line at the top says how things are, and turns amber with a task while something waits for you. The page speaks Russian when iDrive does, English otherwise (More › Car and units › Page language fixes either). [The page in detail](apps/cat_clusters/README.md#the-page)

<p align="center"><img src="docs/images/page-main.png" width="900" alt="The page's main screen"></p>
<p align="center"><img src="docs/images/page-main-ru.png" width="900" alt="The main screen on a Russian iDrive"></p>
<p align="center"><img src="docs/images/page-more.png" width="900" alt="More: everything else, each setting once (0.36.0)"></p>

## Trip recorder («Самописец»)

Off until you switch it on in **More › «Самописец»**. Then every drive is written on the head unit (one file a
minute, at most 32 MiB; the oldest unsent go first when it is full) and, once a server is set, sent to it whenever
iDrive has internet (the Store's Wi-Fi, for example the phone's hotspot). The server is yours: `server/` in this repo
runs on any small VPS with Docker and a domain ([server/README.md](server/README.md), quick start in Russian). Set it
up once, parked: «Сервер» → type the site's name in iDrive's keyboard → open pairing on the server's `/cars` page →
«Принять» next to the code the car shows. Nothing else leaves the car, except the server's name asked from public DNS
(1.1.1.1 / 9.9.9.9) when the hotspot's DNS does not answer (app.json `config.recorder.publicDns` false turns that
off); the position and the server's key never go into the app's log. [More in the app's page](apps/cat_clusters/README.md#trip-recorder-самописец)

## Speed cameras («Камеры»)

On by default since 0.33.0 (**«Камеры»** on the main screen, «Камеры: предупреждать» to turn it off); since 0.36.0 only on a car paired with your own server (**«Ещё» › «Сервер»** reads «привязан»): without a server there are no cameras, and a server that refuses the car's key has its base deleted from the car. Ahead of a fixed
or red-light camera, an average-speed section, an enforcement zone or a place where mobile cameras are often set up,
the cluster theme's warnings box shows what it is, the limit's sign and the distance, coloured by the car's true speed:
a grey frame and header within the limit (in every theme), amber over it, red over it by more than «Красный при
превышении на» (5 km/h by default); inside a section, your own average. The HUD shows it under the turn arrow of Maps on cluster 0.18 while its map is on the HUD,
otherwise in the directions window of the app's own HUD layout. Only from a database of camera places: never a radar
detector, never reports of mobile police, never a sound. Not yet checked on a car.

- **Where the places come from.** Your own server, paired (the trip recorder's, `server/`, Receiver 0.31.0 or newer):
  the car takes its `europe` pack once a day: today about 43 000 cameras in 38 countries, from OpenStreetMap and the countries' open
  data, built on the server ([server/README.md](server/README.md), «Камеры»). You do not need to record trips for it.
  Until the server's first set arrives a paired car uses the built-in base: OpenStreetMap of 16.12.2026 for Serbia,
  Croatia, Slovenia, Hungary, Romania, Bulgaria, Greece, Albania and Montenegro, 3 372 cameras.
- **With a route** (Google or Apple Maps over CarPlay, or BMW's navigation, with Maps on cluster passing the turn on):
  at a left, right or sharp turn, or a roundabout exit well off straight on, a camera more than 60 m past the turn on
  the road straight on is not shown; slight turns, exits, forks and no route change nothing.
- **Where it warns and where it never does.** Warns in 40 countries: 23 of the EU, the Balkans, the United Kingdom,
  Norway (fixed cameras only: warning of mobile ones is banned there) and the rest of the server's list. France and
  Monaco: zones only, never the exact place (the law). Off: Germany (the driver may not use it: 75 euros and a
  point), Switzerland (banned outright, even on a phone), Liechtenstein (taken as the same), Turkey (banned); Bosnia
  and Herzegovina, North Macedonia, Slovakia and Cyprus (the law is unclear); Kazakhstan and five small territories
  (not studied). The country modes come from your server and the car always obeys them; «Камеры» › «Страны» lists
  each country and why. Near a border a warning of the next country's camera may begin up to 1 km before it, near
  France an enforcement zone 3-4 km out: driving into Germany, Switzerland, Liechtenstein or Turkey, turn the cameras
  off before the border (using them there is the driver's offence, whatever country the camera is in).
- **Switching on an unclear country** (Bosnia and Herzegovina, North Macedonia, Slovakia, Cyprus): on your server's
  page «Камеры» › «Страны», «Режим» «Предупреждать» (for Slovakia and Cyprus «Собирать» too; they are listed from
  Receiver 0.31.2), «Сохранить»; the car takes the new base at its daily check or with «Обновить базу сейчас».
- **What leaves the car.** Only the two requests to your server for its index and the pack (with the recorder's key);
  the car's position stays in the car and never goes into the log.
  [More in the app's page](apps/cat_clusters/README.md#speed-cameras-камеры)

## Install

1. In the Store, add the `DrStranger/idrive7-cluster` source (channel: releases; our fork of `robertnisipeanu/idrive-apps`, same ids): the app draws through its **cluster-render** (0.8.2 or newer), and the Store installs it with the app if it is missing.
2. In the Store, go to **Settings, Add source**, enter **`DrStranger/idrive7-apps`**, and install **Cat Clusters**. It brings its CarPlay mirror helper with it (dormant since 0.4.0).
3. Open the app from the apps menu on the center screen to pick a theme and a layout. After that, it starts with the car by itself; you only open it again to change something. To have it wait until you open it, turn off **Start with the car** in More › Car and units.
4. Nothing to set for the time: the head unit's own clock runs on UTC, so since 0.30.0 the clocks follow the time the car's instrument cluster shows (iDrive's time zone and summer time). Until the car has said it, they show `--:--`. A zone set by hand in an older version is kept until the car's time agrees with it; while they differ, **More › Car and units** offers the car's time («Часы машины 13:57 · взять их»).

The Store builds the app on the car from this repo. No BMW code is in it. The two apps it replaces were tested on a 2020 X3 M40i; [its page](apps/cat_clusters/README.md#on-the-car) says what has been checked on the car and what is still open. Version history is in [CHANGELOG.md](CHANGELOG.md).

## Use at your own risk

These are unofficial apps made by hobbyists. They are not made, approved or supported by BMW, and the people who wrote them are not responsible for anything that happens to your car or to you while using them.

- Installing apps that don't come from BMW on your head unit is done at your own risk and may affect your warranty.
- The apps only read data from the car. They never write to or change any control unit. Since 0.32.0 Cat Clusters can ask Maps on cluster, a separate app, to turn its CarPlay map patch on or off, to restart CarPlay alone or to restart iDrive: only when you press for it, and each of these (turning the patch on or off restarts CarPlay too) only parked and after a question (`docs/CONTROL.md`).
- A cluster theme or HUD layout draws over BMW's own displays. Readouts are for information only: don't rely on them for safety, and always follow BMW's own warnings. If anything looks wrong, turn that display's switch off on the main screen and BMW's display comes back.
- The speed camera warnings come from a database of places that is never complete or up to date: follow the road signs and the law of the country you drive in. Where such warnings are banned they are off by default; switching a country on at your server is your own decision. Not legal advice.
- Don't set up or change the apps while driving. Keep your eyes on the road.
- The apps are provided as is, without any warranty, under the MIT licence. You use them entirely at your own risk.

## Credits

- [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps): the MGU App Kit (MIT) these apps are built on, and the Redline app the shift scoring comes from (Redline's HUD by [@biscotit](https://github.com/biscotit)).
- [robertnisipeanu/idrive-apps](https://github.com/robertnisipeanu/idrive-apps): cluster-render, which draws on the HUD and the cluster (we install it from our fork, [DrStranger/idrive7-cluster](https://github.com/DrStranger/idrive7-cluster)).
- [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors: the built-in camera base (`apps/cat_clusters/cams/base.json`), under the Open Data Commons Open Database License (ODbL) 1.0.
- Barlow, Michroma, Orbitron, DSEG7, Outfit and Roboto Condensed typefaces (SIL Open Font License); the page's Russian letters from Ubuntu Sans (Ubuntu Font Licence 1.0, `tools/fonts-src/UFL-UbuntuSans.txt`).

## Licence

MIT. Third-party parts are listed in the app's `NOTICE` (`apps/cat_clusters/NOTICE`). The built-in camera base is a database derived from OpenStreetMap and is available under the ODbL 1.0 (NOTICE item 11); the code stays MIT. To work on the apps, see [docs/DEVELOPING.md](docs/DEVELOPING.md).
