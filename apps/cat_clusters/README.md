# Cat Clusters

<img src="icon.png" width="72" align="left" alt="Cat Clusters icon">

Redraws the whole instrument cluster in a theme of your choice and puts your own readouts on the windshield HUD, from one app. Open **Cat Clusters** from the apps menu on the center screen: its page has a **Cluster** and a **HUD** section, each with its themes or layouts and their pictures, the readouts, warnings and settings.

Cat Clusters replaces our two apps **Cluster Themes RU** and **HUD Widgets RU**: the same themes, layouts and engine, now one app with one page and one process. Remove the old apps before installing it (see [Moving from the two old apps](#moving-from-the-two-old-apps)).

<p align="center"><img src="../../docs/images/cluster-gt3.gif" width="900" alt="GT3 race dash"></p>

<p align="center"><img src="../../docs/images/hud-redline.gif" width="600" alt="Redline layout on the HUD"></p>

## Moving from the two old apps

- **Remove them first,** in the Store: Cluster Themes RU (`cluster_themes_ru`), HUD Widgets RU (`hud_widgets_ru`), and bimmer-lab's Cluster Themes and HUD Widgets if they are on the car. Left next to Cat Clusters, two cluster themes draw over each other and run cluster-render out of pixel memory, and two HUD apps both draw on the glass (they don't see each other: they use the same HUD hand-over name).
- **Remove the old CarPlay mirror probe** (`cluster-themes-ru-mirror`) too, if it is installed. Cat Clusters brings its own, **Cat Clusters CarPlay mirror** (`cat-clusters-mirror`): the Store installs it together with the app (see [CarPlay mirror probe](#carplay-mirror-probe)).
- **Settings start from the defaults.** Cat Clusters is a new app id with a data folder of its own, so the old apps' settings, readout picks and own layouts don't come across. To keep readout picks or own layouts, copy them by hand: the cluster's `slots.json` and `layouts/` into Cat Clusters' `data/panel/`, the HUD's into `data/hud/`.

## The page

The page has two sections, **Cluster** and **HUD**. Switch between them with the tabs at the top of the page (touch, or the controller: the tabs come first when you turn it), or with the bar button **Show HUD** / **Show cluster** where the page can't be touched. Each section keeps its own tabs and goes back to the one you left:

- **Cluster:** Themes, Readouts, Badge, Map, Alerts, G-meter, Settings.
- **HUD:** Layouts, Readouts, Position, Colours, Alerts, G-meter, Settings.

The header shows whether each display is drawing (CLUSTER ON or OFF, HUD ON or OFF) and DEMO while a demo plays. If one of the two fails to start, the page shows the other one without the switch, and the other display keeps drawing.

Some settings belong to one display, some to both:

- **Each display's own:** the theme or layout, following the drive mode and one per mode, Show boost, and on the cluster the badge, the Waze map, BMW's warnings, night colours, the driver camera room and BMW's bottom strip; on the HUD its theme, position, size, directions and which readouts show. Changing one redraws only that display.
- **Shared by both:** units (and temperature, pressure and power on their own), clock, time zone, fuel tank size, redline, shift point, cold-engine guard, shift lights, temperatures only when they matter, warnings, G-meter, holiday editions, demo data and Start with the car. Changing one redraws both.

In the kit's **All settings** list and on BMW's own settings screen, every setting is listed once: first the cluster's (marked **Cluster:**), then the HUD's (**HUD:**), then the shared ones.

<p align="center"><img src="../../docs/images/page-cluster-themes.png" width="900" alt="The Cluster section of the page"></p>

<p align="center"><img src="../../docs/images/page-hud-layouts.png" width="900" alt="The HUD section of the page"></p>

## Cluster themes

Every theme fills the cluster and shows its own clock, range and outside temperature along the bottom, in the theme's style. Only BMW's gear letter at the bottom right stays uncovered: when a theme covers it, BMW draws a black box over the theme (issue #5). Every theme shows the drive mode (Comfort, Sport and so on) next to the gear. On M cars and some others, like the G22 4 Series, BMW still draws two boxes; turn on Leave BMW's bottom strip clear and the theme ends just above BMW's strip, which then shows BMW's own clock, range and outside temperature.

### GT3

A race dash.

- **Top:** 18 round shift lights (green, yellow, red, then blue) and a segmented rev bar. The lights come on from 3000 rpm and fill up to your shift point.
- **Left:** speed, rpm, and your last shift with its grade.
- **Middle:** the gear, with water and oil temperatures.
- **Right:** boost, your shift point, and fuel.
- **At the shift point** the lights, the rev bar, the rpm and the gear all go red.

<p align="center"><img src="../../docs/images/cluster-gt3.png" width="900" alt="GT3 theme"></p>
<p align="center"><img src="../../docs/images/cluster-gt3-map.png" width="900" alt="GT3 theme with the Waze map inside"></p>

### M

A current M8's cluster, traced off a photo of it and drawn on black.

- **Middle:** two bowed glass rev blades either side of the gear and speed, reading 0 to 7000 rpm like the M40i's own cluster. A red marker rides each blade at the rpm, the blade glows below it, and orange and red marks sit before and past your redline. The gear shows with its shifter programme: P, D3, S3 or M3, and the drive mode sits under the speed.
- **Left:** a black card with a grey rim and four readouts where the M8 has its tyre block: boost, coolant, oil and intake air out of the box, each one changeable on the Readouts tab. The fuel dial sits over the card's lower corner, drawn like the M8's: a thin glass bracket inside a hatched chrome bezel, lit from the bottom up to the level, with a thin red line at the level.
- **Right:** what the engine, chassis, steering and gearbox are set to, as four rows with a step bar, and the oil temperature dial, the same glass bracket. The rows follow the drive mode buttons: Eco Pro, Comfort, Sport, Sport Plus and Sport Individual. The car only reports that an Individual setup is on, not what each part is set to, so those rows read INDIVIDUAL.
- **Bottom:** the clock, range and outside temperature, with BMW's own gear letter.
- **With the Waze map:** the blades keep their shape and numbers and move out to the sides, the map fills the middle between them, and the gear, speed and drive mode sit in a row under it.

<p align="center"><img src="../../docs/images/cluster-m.png" width="900" alt="M theme"></p>

### Sport

The look of BMW's newer Live Cockpit Sport view.

- **Left:** speed as a blue bracket on BMW's 0 to 200 mph scale (0 to 320 km/h), with a fuel bar up its lower leg.
- **Right:** revs as a red bracket on the M40i's 0 to 7000 rpm scale, with yellow and red marks around your redline, with an oil temperature bar up its lower leg.
- **Middle:** the speed in big figures with the gear and drive mode under it, over a road like BMW's own Sport view whose lane dashes run towards you as you drive. With "Show Waze map inside the theme" on, the map takes the middle and the speed and gear move into the brackets.
- **Bottom:** boost and coolant in the blue and red bar. Under it, the clock, range and outside temperature, with BMW's own gear letter.

<p align="center"><img src="../../docs/images/cluster-sport.png" width="900" alt="Sport theme"></p>

### M view

The look of the M view in the newer M cars' Live Cockpit (M3, M4, M5), for any car. Asked for in issue #15.

- **Left:** speed along a white line with rounded corners, 0 to 200 mph (0 to 330 km/h). The band inside the line lights up from 0 to the needle.
- **Right:** revs the same way, 0 to 8000 rpm, with yellow and red marks from your redline.
- **Panels:** dark grey panels inside both scales, and a red glow by the needle, as on BMW's own M view.
- **Middle:** the speed and the gear, each over its own line, with the speed in the other unit under it (km/h under mph, or the other way round) and the drive mode under the gear. With "Show Waze map inside the theme" on, the map shows in an oval window between the two scales that fades into the black, and the window opens and closes without the theme being built again.
- **Corners:** fuel on the far left and oil temperature on the far right, as small dials.
- **Bottom:** the clock, range and outside temperature, with BMW's own gear letter.

<p align="center"><img src="../../docs/images/cluster-mview.png" width="900" alt="M view theme"></p>

### Vector

A race-sim style dash with angled frames and a music panel.

- **Left:** a round rev counter in segments, 0 to 8000 rpm, red from your redline, with the speed and the gear inside it.
- **Middle:** boost, torque and power as bars. With "Show Waze map inside the theme" on, the map shows here instead.
- **Right:** coolant, oil, fuel and boost as rings, and the music panel: the song that is playing with its title, artist and time, read from the car's own now playing. When nothing is playing, the panel shows average speed, peak boost and lateral G instead. The music panel is experimental: please tell us in an issue whether it works with your sources (radio, Bluetooth, USB, CarPlay).
- **Bottom:** the clock, range and outside temperature, with BMW's own gear letter.

<p align="center"><img src="../../docs/images/cluster-vector.png" width="900" alt="Vector theme"></p>

### Minimal

Just the speed, big, with the gear and drive mode beside it, a thin fuel line under it (the reserve end is red), and oil and coolant in small print.

<p align="center"><img src="../../docs/images/cluster-minimal.png" width="900" alt="Minimal theme"></p>

### Track

A race dash for track days and every day: a shift bar across the top, the speed big in the middle with the gear as a capsule beside it, all four tyres (pressure and temperature, from the car's tyre monitor), oil, coolant and boost (changeable), fuel, and a NOW PLAYING panel (title, artist, progress; Russian, Ukrainian and Belarusian letters too) or THIS TRIP when nothing plays. With "Show Waze map inside the theme" on, the map takes the middle and the speed moves next to the gear. BMW's warnings show on Track as its own notifications (BMW warnings as theme notifications).

<p align="center"><img src="../../docs/images/cluster-track.png" width="900" alt="Track theme"></p>

### Drag

A full-width shift bar and a 0 to 60 mph timer (0 to 100 km/h in metric). Stop for half a second and it reads READY; the clock starts the moment the car moves and stops at 60. Your best time is kept. Also the speed, the gear, the peak boost of the run, oil, coolant, fuel, and one readout you pick. The timer runs off the car's speed signal, which reads a little under BMW's speedometer, so treat it as a good guide rather than a timing gear.

<p align="center"><img src="../../docs/images/cluster-drag.png" width="900" alt="Drag theme"></p>

### Rally

A segmented rev arc sweeps across the top of the screen, white, then rally yellow from the shift zone, red and flashing at the redline. A huge gear sits in the middle with the speed under it. On the left a G-meter: a dot shows the cornering and braking or accelerating force (it moves into the turn and up when you speed up), white, then amber from 0.5 g, then red from 0.8 g, with a fading trail behind it and an outline of the most g you reached this drive in every direction. Under it the g now (left or right, accelerating or braking), and the best of the drive. Boost with a peak-hold bar and three readouts on the right (oil, coolant and fuel out of the box).

<p align="center"><img src="../../docs/images/cluster-rally.png" width="900" alt="Rally theme"></p>

### Retro 80s

An 80s digital dash: amber seven-segment digits with their unlit 8s showing faintly behind, for the gear and the speed. A segmented rev bar runs across the top, bar graphs show oil, water and fuel on the left, and boost and two readouts sit on the right. The clock, range and outside temperature along the bottom are seven-segment digits too.

<p align="center"><img src="../../docs/images/cluster-retro80s.png" width="900" alt="Retro 80s theme"></p>

### Cruise

Calm and quiet for the highway: the speed in soft white, the gear beside it, and one row of figures (fuel, oil, coolant, rpm and your average speed this drive). No rev bar, and nothing red until the fuel runs low. The average speed counts only time moving and shows after the first minute of the drive.

<p align="center"><img src="../../docs/images/cluster-cruise.png" width="900" alt="Cruise theme"></p>

### Dyno

A safety dash for hard pulls, in BMW M colours: twelve tiles in a grid (rpm, speed, boost, oil, coolant, intake air, cornering g, braking or accelerating g, the gear, fuel, your shift point and your last shift) and tall Power and Torque tiles on the right, each with a bar that runs light blue, dark blue, then red. A tile's number flashes red while its oil, coolant or boost reading is over your warning limit. A rev bar runs across the top. Every tile but the gear can show another sensor (Readouts tab).

<p align="center"><img src="../../docs/images/cluster-dyno.png" width="900" alt="Dyno theme"></p>

### Ribbon

Calm and premium. One ribbon of light runs along under the top edge of the cluster and fills with the revs, cool white warming to amber, then red near the redline, with a dot and a number at every thousand (the last two in red). The speed sits in the middle in big thin numbers with the gear in a small frame above it. Oil, coolant and boost are on the left, and fuel and your average speed this drive on the right.

**Holiday editions:** Christmas (the ribbon becomes a string of coloured bulbs that light up with the revs, with falling snow), Thanksgiving (falling maple leaves), New Year (bubbles and gold confetti) and the Fourth of July (fireworks), each with its own colours and a greeting under the speed. The decorations stay clear of the numbers. Set by **Holiday editions** in Settings.

<p align="center"><img src="../../docs/images/cluster-ribbon.png" width="900" alt="Ribbon theme"></p>
<p align="center"><img src="../../docs/images/cluster-ribbon-christmas.png" width="900" alt="Ribbon theme, Christmas edition"></p>

Minimal, Drag, Rally, Retro 80s, Cruise, Dyno and Ribbon have no map window yet; with "Show Waze map inside the theme" on, Waze stays in its usual place while they show.

## HUD layouts

BMW's HUD already shows the speed, so these layouts leave it out.

<table align="center">
  <tr>
    <th align="center">Daily</th>
    <th align="center">Sport</th>
    <th align="center">Redline</th>
  </tr>
  <tr>
    <td><img src="../../docs/images/hud-daily.png" width="300" alt="Daily layout"></td>
    <td><img src="../../docs/images/hud-sport.png" width="300" alt="Sport layout"></td>
    <td><img src="../../docs/images/hud-redline.png" width="300" alt="Redline layout at the shift point"></td>
  </tr>
</table>

<table align="center">
  <tr>
    <th align="center">Minimal</th>
    <th align="center">Shift only</th>
  </tr>
  <tr>
    <td><img src="../../docs/images/hud-minimal.png" width="300" alt="Minimal layout"></td>
    <td><img src="../../docs/images/hud-shiftonly.png" width="300" alt="Shift only layout"></td>
  </tr>
  <tr>
    <th align="center">Boost</th>
    <th align="center">Warm-up</th>
  </tr>
  <tr>
    <td><img src="../../docs/images/hud-boost.png" width="300" alt="Boost layout"></td>
    <td><img src="../../docs/images/hud-warmup.png" width="300" alt="Warm-up layout"></td>
  </tr>
  <tr>
    <th align="center">Track</th>
    <th align="center">Cruise</th>
  </tr>
  <tr>
    <td><img src="../../docs/images/hud-track.png" width="300" alt="Track layout"></td>
    <td><img src="../../docs/images/hud-cruise.png" width="300" alt="Cruise layout"></td>
  </tr>
  <tr>
    <th align="center">Retro</th>
    <th align="center">M view</th>
  </tr>
  <tr>
    <td><img src="../../docs/images/hud-retro.png" width="300" alt="Retro layout"></td>
    <td><img src="../../docs/images/hud-mview.png" width="300" alt="M view layout"></td>
  </tr>
  <tr>
    <th align="center">Vector</th>
    <th align="center"></th>
  </tr>
  <tr>
    <td><img src="../../docs/images/hud-vector.png" width="300" alt="Vector layout"></td>
    <td></td>
  </tr>
</table>

- **Daily:** the gear, the clock and the oil temperature.
- **Sport:** a segmented shift bar, a big gear, a boost gauge, oil and coolant.
- **Redline:** a slanted rev bar with 12 shift lights, a big gear, your shift point and your last shift with its grade.
- **Minimal:** built round BMW's own speed and speed-limit sign without covering them: a thin shift bar beside them, the gear right of BMW's speed, and one readout.
- **Shift only:** 12 shift lights and the gear, and SHIFT at the shift point.
- **Boost:** a boost gauge with a dot that holds the peak for 4 seconds, the boost in figures, and the peak since your last 0 to 60 run.
- **Warm-up:** oil, coolant and intake air temperature as bars with figures, and WARMING UP until the oil reaches 80°C. The intake temperature is read from the engine unit (read-only), like the boost fallback.
- **Track:** 12 shift lights, the gear with SHIFT beside it, and a G-meter: a dot shows the cornering and braking or accelerating force (into the turn and up when you speed up), white, then amber from 0.5 g, then red from 0.8 g, with a fading trail and an outline of the most g this drive in every direction. Beside it the g now (left or right, accelerating or braking) and the best of the drive.
- **Cruise:** four quiet figures in soft white: range, outside temperature, your average speed this drive (time moving only, after the first minute) and the time.
- **Retro:** an 80s digital look in amber: a segmented rev bar, the gear in seven-segment digits, and boost, oil and water as figures with bar graphs.
- **M view:** goes with the M view cluster theme: the rev bar, a big gear with the drive mode under it, the speed in the other unit next to BMW's own (km/h when the car shows mph), and one readout.
- **Vector:** goes with the Vector cluster theme: shift lights, oil, coolant and boost as rings, and the song that is playing with its time (experimental), or range and outside temperature when nothing plays.
- The clock, oil, coolant and shift point readouts can each show another sensor instead (Readouts tab of the HUD section).

**HUD themes:** Classic, M and Night, plus Auto, which switches to Night at sunset. You choose which theme Auto uses in daytime. Cruise and Retro always keep their own colours (soft white and teal, amber and green).

<table align="center">
  <tr>
    <th align="center">Classic</th>
    <th align="center">M</th>
    <th align="center">Night</th>
  </tr>
  <tr>
    <td><img src="../../docs/images/hud-theme-classic.png" width="300" alt="Classic theme"></td>
    <td><img src="../../docs/images/hud-theme-m.png" width="300" alt="M theme"></td>
    <td><img src="../../docs/images/hud-theme-night.png" width="300" alt="Night theme"></td>
  </tr>
</table>

**Directions:** while a route runs, the next turn shows in a corner of the HUD layout: an arrow, its distance, and the street or the lanes under it, with a "then" arrow when the next turn comes close behind. Roundabouts show their exit. Set on the HUD's Alerts tab: **While a route runs** (the default), **Near turns** (under 1 km, or whenever there are lanes) or **Off**. Ported from Redline in [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT). It reads the car's own guidance service and never shows a turn older than 3 seconds. Proven there with CarPlay and Apple Maps; **Waze over CarPlay sends the car no turns**, so it shows none. BMW's own navigation and Android Auto are not checked yet.

### The visible window

The HUD is an 800x480 screen, but only part of it comes through the windshield. When you change the HUD height in iDrive, BMW shows corner brackets around the picture; measured on a photo of them on a 2020 X3 (Nov 2026), the visible window is **x 120, y 100, 560 x 280**, and every layout sits inside it. Move or resize the picture on the HUD's **Position** tab.

BMW keeps drawing its own HUD content over ours, bottom left: the speed and speed-limit sign in every mode, and in Sport also its segmented rev band above them. Every layout keeps **x 120..350, y 235..380** free for it.

**Window calibration** (a 50 px grid over the whole HUD with a frame where the visible window is assumed to be) and **Calibration grid** (lines every 50 px with labels) are layouts for checking on a photo which part of the HUD shows; take a new one if the HUD height or the seat changes a lot.

**F-series HUD (the F40's HUD Mid 1.5, 480x240).** cluster-render's hello says the HUD's size, and on these cars it is
a 480x240 picture. Its visible part is estimated at **x 22, y 54, 424 x 145** (from upstream issue #85 and a photo,
about ±15 px, not measured yet), and BMW draws its own items over ours on the left: the gear letter (x 50..92, y
40..78), the speed-limit sign (x 30..96, y 76..138), the bar under it (x 37..110, y 135..172) and the speed with room
for three digits and km/h (x 100..222, y 140..201). Each layout has a hand-made 480x240 version
(`hud/layouts/<name>@480x240.json`) that keeps 6 px from the window's edges and from BMW's items: a row across the top
(x 102..440, y 60..129), the pocket above BMW's speed for the gear (x 102..228) and the right block (x 228..440, y
60..193) for gauges, readouts and the directions. They use a set of smaller fonts whose digits are at least 11 px
tall (`label@15` .. `hero@56`, baked by `tools/bake_fonts.py hud@480x240`). BMW's own turn arrow is removed while our
HUD shows, so every layout keeps the directions. Where they have no free corner (Sport, Track, Redline, M view,
Retro, Vector, Warm-up) they show only near a turn (under 1 km, or lanes, also with "While a route runs"), over the
right block, and the gauge and readouts under them hide only then. Window calibration's 480x240 version has a 10 px
grid, a cyan frame at the estimated window, amber frames at BMW's items and a ladder of text sizes (13, 14, 15 and
20 px; 14 is about the street name of a 150x57 nav) to read the smallest legible one; how to shoot it is
in the repo's [README](../../README.md#f-series-hud-f40-and-similar). The Position settings stay in 800x480 pixels
(scaled by 0.52 on this HUD), and the first 480x240 HUD the app sees puts a moved HUD back to the middle once.

## Off and drive modes

- **Off:** pick Off as the cluster's theme (BMW's own cluster) or the HUD's layout (BMW's own HUD, the first card on the Layouts tab) and that display draws nothing in any drive mode, so BMW's own comes back. The other display carries on.
- **Change with SPORT / COMFORT / ECO PRO:** a display follows the drive mode buttons, with a theme or layout for each mode. Each display has its own switch. Out of the box the cluster follows the drive mode with Track in every mode, and the HUD shows Daily all the time (turned on, it gives Comfort Daily and hands Sport and Eco Pro back to BMW's own HUD). In Sport, BMW's own HUD adds its rev band bottom left, next to its speed; every HUD layout leaves that corner empty, so any layout can be used in Sport too. Until the car reports a mode, the plain theme or layout setting is used.
- **M cars:** Efficient, Sport and Sport+ from M Setup switch the theme and the layout.
- **Plug-in hybrids:** Sport and Sport Plus switch to your Sport theme or layout; Hybrid, Electric and Battery Control count as Comfort, and Hybrid Eco Pro as Eco Pro. The cluster can also give Hybrid and Electric themes of their own (In Hybrid, In Electric on the Themes tab, once the car has sent a plug-in hybrid mode); Battery Control counts as Hybrid there.
- **Cluster and HUD together:** cluster-render gives the cluster and the HUD screen slots of their own, so a theme and a layout show at the same time. If cluster-render ever falls back to one slot for both (after its loss guard took the cluster back), they take turns: picking a theme while the HUD is on asks whether to turn the HUD off, and the other way round.
- **With Redline:** while Redline holds the HUD, the HUD draws nothing and its status line says so. It comes back by itself when Redline lets go, and Redline hands the HUD back when the car is switched off.

## Settings

- **Readouts:** pick which car sensor each readout of a theme or layout shows (speed, rpm, boost, temperatures, tyres, fuel, g, power and more). The picks are kept per display, so the cluster's Track and the HUD's Track keep their own. Plug-in hybrids can also show **Hybrid battery**, the high-voltage battery's charge in % (not yet checked on a hybrid).
- **Show Waze map inside the theme** (cluster): GT3, Sport, M, M view, Vector and Track open a window in the middle and Waze's map shows in it, above BMW's own map view, so nothing shows twice. When the map goes away the theme fills back in. Needs robertnisipeanu's Maps on cluster (its waze-on-cluster part 0.14.5 or newer) with cluster-render 0.8.2 or newer; turning it off gives Waze its usual place back.
- **Badge** (cluster): the model name, like "BMW X3 M40i", as text in the theme's font (GT3 top left, Sport, M and Minimal top centre, where BMW puts its own). Off by default.
- **BMW warnings as theme notifications** (cluster): BMW's Check Control messages and collision and assistant warnings, which the theme would otherwise cover, shown by Track as its own notifications. On by default.
- **Warnings:** oil, coolant and boost limits. A readout over its limit flashes red on both displays (oil 130°C and coolant 115°C by default, boost off).
- **Test the shift lights:** runs the rpm up to the shift point for about 4 seconds while the car stands, on the display whose section is open.
- **Play demo:** the button at the top of the page plays a 60-second show on both displays while the car stands (a pull through the gears with graded shifts, the limiter, braking, corners, boost, the oil warning once), with a DEMO tag. It stops at the end, on Stop, or as soon as the car moves faster than 5 km/h, and nothing from it is kept (no best times, no G-meter bests, no shift learning).
- **Shift lights:** Count in (the default) fills the lights over about the last second before the shift point and flashes early by your reaction time, learned from your own upshifts (or taken from Redline when it runs); Fixed rpm band works as before. Ported from Redline (MIT).
- **Temperatures only when they matter:** oil and coolant turn blue while cold, yellow while warming, red over their limit (the HUD shows them only then); the outside temperature turns blue at 3°C (37°F) and under.
- **Night colours** (cluster): after sunset the theme's whites and greys dim to 60% (Auto, the default), or Off. The HUD has its Night theme for that.
- **Units:** mph, °F, psi or km/h, °C, bar. **Temperature**, **Pressure** and **Power** can be set on their own (°C or °F, bar or psi, hp or kW), for example mph with °C and bar, or km/h with hp; Match speed (the default) follows Units. They apply to both displays.
- **Clock:** 12-hour or 24-hour.
- **Time zone (clock):** the head unit's clock runs on UTC, so pick your zone once (Moscow by default). Named zones (US Eastern, Central, Mountain, Pacific, Alaska, Hawaii, Arizona, Canada Atlantic, Mexico, UK / Ireland / Portugal, Central Europe, Eastern Europe, and the Russian zones from Kaliningrad to Kamchatka) change for daylight saving by themselves where they have it; for anywhere else, pick your offset from UTC. Night colours and the HUD's Auto theme use the same zone to work out sunset.
- **Fuel tank size:** the fuel readouts ask the engine unit for the level in %. Where the engine unit doesn't answer, they work it out from the litres the car reports and this size (65 L on an X3, 59 L on a 3 Series).
- **Redline:** where the red marks start on the rev scales (they always cover at least the last 500 rpm, and the yellow marks sit in the 700 rpm before them).
- **Shift point before redline:** how far below the redline the shift lights peak (300 rpm by default).
- **Cold-engine rev guard:** until the oil reaches 80°C, the shift point starts at 4500 rpm and climbs as the oil warms up.
- **Show boost**, and on the HUD **Show clock**, **Show oil temperature** and **Show coolant temperature**.
- **Leave room for the driver camera** (cluster, off by default): for newer cars with a driver attention camera in the top middle of the cluster, where other cars show the model badge. The shift lights and rev bars (GT3, Track, Dyno, Rally) become two mirrored wings either side of the camera that fill from the outer ends in towards it and meet at the shift point, Track's rpm numbers are left out, M's logo is hidden, and Ribbon's ribbon dips under the camera instead. Not yet tested on a car with a camera; please report how it lines up on yours.
- **Leave BMW's bottom strip clear** (cluster, off by default): for cars where BMW draws black boxes over the theme even with its gear letter uncovered (M cars, the G22 4 Series). The theme ends just above BMW's bottom strip and BMW's own clock, range and outside temperature show there instead of the theme's. Nothing is squeezed.
- **Start with the car** (on by default): the theme and the HUD layout come up by themselves when the car starts. Turned off, nothing is drawn until you open the app.
- **Holiday editions** (off by default): a string of glowing holiday lights along the top of every theme and the HUD, and Ribbon's own holiday edition. Auto puts them on by the date: Thanksgiving in its week (Monday to Sunday), Christmas from December 1 to 26, New Year from December 27 to January 2, and the Fourth of July from July 1 to 5, then takes them off again. Or pick one holiday to keep it on. On the HUD the lights twinkle only while you're stopped. The date follows the Time zone (clock) setting.
- **G-meter** (its own tab in each section): the range (0.8, 1.0, 1.2, 1.5 or 2.0 g at the edge; 1.2 by default), the trail (off, 1, 2 or 4 seconds), **Swap left / right** (if the dot goes the wrong way in a turn) and **Brake on top**, the best left, right, accelerating, braking and overall g of the drive with a Reset button, and a live copy of the meter. The g comes from the car's own acceleration sensor: parked on level ground it reads 0.00, and a hill adds a little.
- **Demo data** (off by default): fake driving data for trying it out parked. It switches back to the car's own data as soon as the car moves faster than 5 km/h.
- **Calibration grid** (both) and **Map calibration** (cluster): layouts that draw a labelled grid, for checking on a photo where things land on the real screen; Map calibration leaves BMW's whole map window open with the grid through it.

**Shift grades:** every upshift is graded on its peak rpm. EARLY means more than 250 rpm under the shift point, LATE more than 200 over it, COLD REV the same while the cold guard is on, LIMITER within 25 rpm of the redline, and anything in between is SPOT ON. Only shifts aimed at the shift point are graded: one more than 1500 rpm under it (an everyday shift) or one the gearbox made itself in D or S is left out, and the last grade stays on screen. When Redline 2.0.28 or newer is running, the shift point and the grade come from Redline, which learns a shift point for each gear.

**Boost:** read from the car's sport display signal. When the car does not send it, the app asks the engine computer directly (read only), the same way Car Vitals does, once for both displays.

**Switching off:** the app puts nothing new on either display while the car is switching on or off, and takes its layers down at switch-off, so cluster-render never counts it against the cluster or the HUD.

The last line of each section's Settings tab says what that display is doing, the drive mode it sees, and why anything is not drawn. Both displays write one log, `data/cat_clusters.log`, each line tagged `[cluster]` or `[hud]`.

## CarPlay mirror probe

**Cat Clusters CarPlay mirror** (`cat-clusters-mirror`, [tools/carplay-mirror](../../tools/carplay-mirror/README.md)) is a root helper for the coming CarPlay map mirror in the theme's map window. This probe build mirrors nothing: it checks BMW's centre-screen grabber and CarPlay's screen state and shows the results on the cluster's **Map** tab. The Store installs it with Cat Clusters (the app requires it) and offers to remove it with the app; it starts after the next head unit restart.

## Requirements

- [cluster-render](https://github.com/DrStranger/idrive7-cluster) 0.8.2 or newer, from the `DrStranger/idrive7-cluster` Store source (channel: releases; our fork of `robertnisipeanu/idrive-apps`, same ids). Add that source first: the Store then installs cluster-render with Cat Clusters if it is missing. Without it, the status rows read "off: cluster-render is not installed or not running".
- The CarPlay mirror probe above, from this repo's own source; the Store installs it with the app.

## On the car

Cluster Themes RU and HUD Widgets RU were tested on a 2020 X3 M40i: GT3 and Dyno draw complete, the Waze map shows inside GT3 and Sport, a theme and a HUD layout show together, the HUD rpm is smooth at idle, and Redline and Warm-up were checked on the glass in Sport. Cat Clusters itself is not yet tested on a car. Still to be checked:

- both displays drawing from one app (cluster-render's status names `cat_clusters` on the panel and `cat_clusters_hud` on the HUD), the Cluster / HUD switch, and no loss-guard strikes at switch-off;
- the engine-unit boost on the HUD while only the cluster asks for it;
- the other themes and layouts on the real screens, including M since its 0.10.0 rework, and the HUD's colours in sunlight;
- whether BMW's warning lights still show over the dash (start the car with a seat belt off and look);
- the clock with a named time zone, the fuel % from the engine unit, and the Hybrid battery readout on a plug-in hybrid;
- directions, Play demo, the count-in shift lights and the switch-off guard.

If something looks wrong on your car, the last line of the Settings tab says what the app is doing and why anything is not drawn. Please open an issue with it and the log.

See [Use at your own risk](../../README.md#use-at-your-own-risk) before installing.

Version history is in the repo's [CHANGELOG.md](../../CHANGELOG.md).
