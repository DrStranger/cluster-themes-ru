# Cat Clusters

Fork of [bimmer-lab/apps](https://github.com/bimmer-lab/apps) (MIT) for the MGU Store: one app, **Cat Clusters**
(`apps/cat_clusters`, id `cat_clusters`), that draws a theme on the instrument cluster and a layout on the windshield
HUD. It replaces our two apps Cluster Themes RU and HUD Widgets RU: the same engine runs once per display in one
process, and one page on the center screen has a Cluster / HUD switch.

- **Track** ("Daily+"): the speed big in the middle, the gear as a capsule (D4 / S3, blue with a
  "COLD · LIMIT" note while the cold-engine guard holds the shift point down), shift lights, a shift bar whose
  red zone starts at the live shift point, zone bars under oil / coolant / boost / fuel, compact tyre boxes,
  a NOW PLAYING panel (title, artist, progress) or THIS TRIP (km, time, average) when nothing plays, and the
  Maps on cluster map in the middle ("Show Waze map inside the theme"; the speed moves next to the gear);
  amber only on the speed and the music, grey headers elsewhere; at night headers and bars dim too;
- BMW's Check Control messages and collision warnings as Track's own notifications, in Russian;
- song titles keep Russian, Ukrainian and Belarusian letters (`shared/hud.js` `mediaText`, fonts `ru_title` / `ru_artist`
  baked from Roboto Condensed, SIL OFL 1.1, `tools/bake_fonts.py`);
- defaults: Track on the cluster in every drive mode, Daily on the HUD, km/h, °C, bar, 24-hour clock, Moscow time
  (Russian time zones added), temperatures coloured by band (cold blue, hot red), demo data off (never a made-up
  speed), holiday lights off.

Add `DrStranger/idrive7-apps` as a source in the Store (channel: branch), and `DrStranger/idrive7-cluster` (channel:
releases) for cluster-render: our fork of robertnisipeanu/idrive-apps, the same ids. Cat Clusters installs as an app of its own, with **Cat Clusters CarPlay mirror** (`tools/carplay-mirror`,
id `cat-clusters-mirror`), which it requires: the Store installs that first, from the same source. It is a root helper
for the coming CarPlay map mirror (probe build: it checks the centre-screen grabber and CarPlay's screen state and shows
the results on the cluster's Map tab; it mirrors nothing yet) and starts after the next head unit restart.

Before installing, remove in the Store: **Cluster Themes RU** (`cluster_themes_ru`), **HUD Widgets RU**
(`hud_widgets_ru`), the old mirror probe `cluster-themes-ru-mirror`, and bimmer-lab's Cluster Themes and HUD Widgets
if they are on the car. Left beside Cat Clusters, two theme apps draw over each other on the cluster and two HUD apps
both draw on the glass. Settings start from the defaults above: the old apps' settings, readout picks and own layouts
don't come across (they can be copied by hand, see [apps/cat_clusters/README.md](apps/cat_clusters/README.md)).

The original README follows, its app sections changed to this fork's one app.

---

<h1 align="center">bimmer-lab apps</h1>

<p align="center">Apps for BMW iDrive 7 head units (MGU), installed through the community MGU Store.</p>

<p align="center"><img src="docs/images/cluster-gt3.gif" width="900" alt="GT3 race dash on the instrument cluster"></p>

## Cat Clusters

<img src="apps/cat_clusters/icon.png" width="72" align="left" alt="Cat Clusters icon">

**On the cluster:** redraws the whole instrument cluster in a theme of your choice: a GT3 race dash, an M-style cluster, an M view like the newer M cars, Vector with a music panel, a Sport view, Minimal, Track, Drag with a 0 to 60 timer, Rally with a G-meter, Retro 80s, Cruise, Dyno, a tile dash in BMW M colours, or Ribbon, with holiday editions.

**On the HUD:** puts your own readouts on the windshield HUD: gear, shift lights, boost, oil, coolant and intake temperatures, a G-meter, trip figures and turn-by-turn directions. Twelve layouts, in Classic, M and Night colours (Cruise and Retro bring their own).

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

The app has one page on the center screen, opened from the apps menu, with a **Cluster** and a **HUD** section (the tabs at the top, or the bar's Show HUD / Show cluster button). Pick a theme or layout there, give each drive mode its own, choose what every readout shows, and set your time zone and units once for both.

<p align="center"><img src="docs/images/page-cluster-themes.png" width="900" alt="The Cluster section of the page"></p>
<p align="center"><img src="docs/images/page-hud-layouts.png" width="900" alt="The HUD section of the page"></p>

## Install

1. In the Store, add the `DrStranger/idrive7-cluster` source (channel: releases; our fork of `robertnisipeanu/idrive-apps`, same ids): the app draws through its **cluster-render** (0.8.2 or newer), and the Store installs it with the app if it is missing.
2. In the Store, go to **Settings, Add source**, enter **`DrStranger/idrive7-apps`**, and install **Cat Clusters**. It brings its CarPlay mirror probe with it.
3. Open the app from the apps menu on the center screen to pick a theme and a layout. After that, it starts with the car by itself; you only open it again to change something. To have it wait until you open it, turn off **Start with the car** on a Settings tab.
4. The head unit's clock runs on UTC, so set **Settings, Time zone (clock)** to your zone once (for example US Eastern). Named zones change for daylight saving by themselves.

The Store builds the app on the car from this repo. No BMW code is in it. The two apps it replaces were tested on a 2020 X3 M40i; [its page](apps/cat_clusters/README.md#on-the-car) says what has been checked on the car and what is still open. Version history is in [CHANGELOG.md](CHANGELOG.md).

## Use at your own risk

These are unofficial apps made by hobbyists. They are not made, approved or supported by BMW, and the people who wrote them are not responsible for anything that happens to your car or to you while using them.

- Installing apps that don't come from BMW on your head unit is done at your own risk and may affect your warranty.
- The apps only read data from the car. They never write to or change any control unit.
- A cluster theme or HUD layout draws over BMW's own displays. Readouts are for information only: don't rely on them for safety, and always follow BMW's own warnings. If anything looks wrong, pick Off and BMW's display comes back.
- Don't set up or change the apps while driving. Keep your eyes on the road.
- The apps are provided as is, without any warranty, under the MIT licence. You use them entirely at your own risk.

## Credits

- [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps): the MGU App Kit (MIT) these apps are built on, and the Redline app the shift scoring comes from (Redline's HUD by [@biscotit](https://github.com/biscotit)).
- [robertnisipeanu/idrive-apps](https://github.com/robertnisipeanu/idrive-apps): cluster-render, which draws on the HUD and the cluster (we install it from our fork, [DrStranger/idrive7-cluster](https://github.com/DrStranger/idrive7-cluster)).
- Barlow, Michroma, Orbitron, DSEG7, Outfit and Roboto Condensed typefaces (SIL Open Font License).

## Licence

MIT. Third-party parts are listed in the app's `NOTICE` (`apps/cat_clusters/NOTICE`). To work on the apps, see [docs/DEVELOPING.md](docs/DEVELOPING.md).
