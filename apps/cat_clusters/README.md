# Cat Clusters

<img src="icon.png" width="72" align="left" alt="Cat Clusters icon">

Redraws the whole instrument cluster in a theme of your choice and puts your own readouts on the windshield HUD, from one app. Open **Cat Clusters** from the apps menu on the center screen: its main screen shows both displays, each with its theme's picture, arrows to change it and an On / Off switch, and **More** («Ещё») holds everything else. The page speaks Russian on a Russian iDrive.

Cat Clusters replaces our two apps **Cluster Themes RU** and **HUD Widgets RU**: the same themes, layouts and engine, now one app with one page and one process. Remove the old apps before installing it (see [Moving from the two old apps](#moving-from-the-two-old-apps)).

<p align="center"><img src="../../docs/images/cluster-gt3.gif" width="900" alt="GT3 race dash"></p>

<p align="center"><img src="../../docs/images/hud-redline.gif" width="600" alt="Redline layout on the HUD"></p>

## Moving from the two old apps

- **Remove them first,** in the Store: Cluster Themes RU (`cluster_themes_ru`), HUD Widgets RU (`hud_widgets_ru`), and bimmer-lab's Cluster Themes and HUD Widgets if they are on the car. Left next to Cat Clusters, two cluster themes draw over each other and run cluster-render out of pixel memory, and two HUD apps both draw on the glass (they don't see each other: they use the same HUD hand-over name).
- **Remove the old CarPlay mirror probe** (`cluster-themes-ru-mirror`) too, if it is installed. Cat Clusters brings its own, **Cat Clusters CarPlay mirror** (`cat-clusters-mirror`): the Store installs it together with the app (see [CarPlay mirror probe](#carplay-mirror-probe)).
- **Settings start from the defaults.** Cat Clusters is a new app id with a data folder of its own, so the old apps' settings, readout picks and own layouts don't come across. To keep readout picks or own layouts, copy them by hand: the cluster's `slots.json` and `layouts/` into Cat Clusters' `data/panel/`, the HUD's into `data/hud/`.

## The page

One main screen for both displays, and one door, **More** («Ещё»), for everything else. On a Russian iDrive the page is in Russian, otherwise in English (below, the Russian words as the page shows them, the English in brackets). Theme names (Track, GT3, M view...), the drive modes as on the console (COMFORT, SPORT, ECO PRO), HUD, BMW and CarPlay stay Latin.

<p align="center"><img src="../../docs/images/page-main-ru.png" width="900" alt="The main screen on a Russian iDrive"></p>

**The main screen**, top to bottom:

- **A line saying how things are:** green «Всё работает» (Everything works) with the themes shown; blue while it waits («Подключаюсь к приборам…», «Машина выключена — темы вернутся сами», «HUD занят приложением Redline — вернётся сам»); amber for a fault («Не найден Cluster renderer — поставьте его в Store и перезапустите iDrive») or for the map. While something waits for you it is an amber **task** you can press, and «Ещё» gets an amber dot:
  - «Нужна одна проверка: карта CarPlay, 3 минуты на стоянке» opens the CarPlay mirror check;
  - «Опыт с HUD ждёт вас: только на стоянке, рычаг в P» opens the HUD slot experiment (only with a cluster-render that has it);
  - «Проверьте, где HUD на стекле: его вернули в центр» opens HUD position, after the one-time reset of 0.25.0;
  - «Это BMW M135i (F40)? Подставить бак, шильдик, мотор и отсечку» (on a 480x240 HUD while the tank, the badge, the engine or the cut-off is still at the X3 M40i's defaults): yes sets the tank to 50 L, the badge to M135i (if there is none), the engine's peaks to the M135i's 450 Nm and 225 kW (what torque and power in % count from) and the cut-off from the default 7,000 to 6,500 rpm (a cut-off you picked yourself stays). BMW gives no cut-off figure for the B48, so check it against BMW's own rev counter: earlier lights are the safe side. Answered before 0.27.0 (tank and badge only), it is asked once more while the engine is still the X3's.
  A task goes when it is done, answered, or turned off with «Не напоминать» (Do not remind me).
- **Two cards, «ПРИБОРЫ» (the cluster) and «HUD»:** the theme's picture between two tall arrows ‹ › that change the theme at once, round the 13 cluster themes or the 12 HUD layouts (Off and the calibration pictures are not in the round). Pressing the picture opens a **gallery**, 5 x 3 cards with pictures (the current one ticked; on a 480x240 HUD a layout without a picture of its own says «подогнано», fitted): a press picks it and closes the gallery. The theme's name and what it is ("tyres and temperatures") are under the picture. With the theme following the drive mode, the arrows and the gallery change the current mode's theme. The switch at the top right turns the display off («Выкл.»: BMW's own cluster or HUD, the picture dimmed) and on again; the theme picked stays (`c_on`, `h_on`). Picking a theme with the arrows or the gallery turns the display on.
- **«Карта»** (Map, since 0.32.0; before, «Карта в теме» with its switch): one line of how Maps on cluster's map is («в теме Track и на HUD», «не запущена», «нужно включить карту», «пропала карта телефона: «Вернуть карту на HUD» или переподключите телефон», «перезапустите iDrive, чтобы закончить»...); a press opens the view «Карта», where the «Карта в теме» switch is now (see [Map](#map-карта)).
- **«Ещё»** (More).

The controller goes through the main screen in ten places (eleven with a task): the task, each card's switch, ‹, picture, ›, then «Карта» and More. Every other view starts with «‹ Назад» (Back). Pushing the controller left with nothing to the left of it closes the top layer: a list or a question, the gallery, the view, More; on the main screen it leaves the app, as BMW's screens do. (The HMI's own back arrow in the left column always closes the app.)

<p align="center"><img src="../../docs/images/page-more.png" width="900" alt="More (0.28.0)"><br><sub>Taken with 0.28.0: since 0.29.0 «Самописец» is the 10th tile, after «Демо».</sub></p>

**«Ещё» (More)**, twelve tiles, each with what it is set to now; every setting is in one place only:

- **«Темы по режимам»** (Themes by mode): for the cluster and for the HUD, «Менять тему с режимом езды» (change with the drive mode) and a cell per mode, COMFORT, SPORT, ECO PRO (HYBRID and ELECTRIC on a plug-in hybrid, «Как в обычном режиме» = same as the drive mode), each opening the gallery for that mode with «Штатные BMW» (BMW's own) first; off, one cell «Всегда» (Always). SPORT+ counts as SPORT.
- **«Датчики в темах»** (Readouts in themes): the themes with cells (GT3, M, Track, Drag, Rally, Retro 80s, Dyno and the HUD's), each cell with its place ("справа, вверху"; Track's six: "правый блок, вверху слева" ...), its sensor and the live value; pick a cell, then a sensor by group (engine, temperatures, chassis, fuel, tyres, drive; the tyres as pressure or temperature for the four wheels). A group with more sensors than rows (engine has 13 since 0.27.0, temperatures 9) shows them in pages: the last row, «Ещё датчики» with "1 / 3", turns to the next page and on the last one «В начало списка» goes back; the page with the cell's sensor opens first. Dyno's 13 cells are in two columns and take the sensor from a list. «Вернуть как было» (Put back as it was) asks first. The picks are kept per display.
- **«Вид приборов»** (Cluster look): the badge (its own view: series, model, «Буквы BMW перед моделью», «Без шильдика»), the map in the theme with the themes that have a window for it, «Карта ›» (the view «Карта», since 0.32.0), «Карта ночью» under it while the map is on (since 0.30.0: 100 %, 80 % or 60 %, the map window darker at night), night dimming, Show boost, BMW's warnings inside the theme, BMW's bottom strip, room for the driver camera (hidden with a 480x240 HUD) and the holiday editions.
- **«Вид HUD»** (HUD look): one Colours list («Авто: днём классические, ночью ночные», «Авто: днём цвета M, ночью ночные», «Всегда классические», «Всегда цвета M», «Всегда ночные»), what shows on the HUD (clock, oil, coolant, boost) and the turn directions.
- **«HUD: положение»** (HUD position): the HUD's real picture with BMW's items in grey and the dashed visible part, a cross of arrows (each press moves the HUD at once, «Центр» puts it back) and the size, 80-120 %. The pixel numbers are in the developer details.
- **«Предупреждения и лампы»** (Warnings and lights): flash red over oil, coolant and boost limits; temperatures only when they matter; how the shift lights come on (early by your reaction, or a band by rpm), the redline, how much earlier; the cold-engine guard («Только подсказка: на холодном моторе лампы загораются раньше», see Settings); «Проверить лампы · 4 с» (only standing).
- **«G-метр»**: the scale, the trail, swap left and right, braking on top, this drive's bests with «Сбросить» (since 0.30.0 they also start again with each drive), and the meter live.
- **«Машина и единицы»** (Car and units): the F40 question while it is open, the tank (a list, 30-110 L), «Двигатель» (Engine: the peak torque and power that torque and power in % count from, until the car sends its own %; a pick of «M135i, M235i (B48) · 450 Н·м · 225 кВт» or «X3 M40i (B58) · 500 Н·м · 285 кВт», any other numbers in the settings list), Start with the car, «Язык страницы» (Page language: «Как в iDrive», «Русский», «English»), «Единицы» (Units: «км/ч, °C, бар, кВт» or «mph, °F, psi, л. с.»; the row shows what is in use, so an older mixed choice such as mph with °C shows as such) and «Часы» (24 or 12 hours). Since 0.30.0 there is no time zone to pick: the time is the car's (see Settings, **Time**). Under the clock, only while it matters, one line: «Часы: ждём машину» before the car has said its time, or «Часы машины 13:57 · взять их» while a zone set by hand in an older version differs from the car's (press it to take the car's time for good).
- **«Демо»**: two columns. «ПОЕЗДКА»: «Показать демо» (about a minute on both displays, only standing). «УВЕДОМЛЕНИЯ BMW»: «Показать уведомления BMW» (59 s of BMW's warnings in the cluster theme, only parked with the lever in P; the step shows under it, «3 из 10: Пешеход впереди»), or why it can't start now, or why it stopped. One demo at a time.
- **«Самописец»** (Recorder, 0.29.0): records trips and sends them to your own server; the tile says what it is doing («выкл.», «пишет · 1,2 МБ», «отправлено · сегодня в 14:05»...). See [Trip recorder](#trip-recorder-самописец).
- **«Проверки»** (Checks): one-off experiments and data for the developer (below).
- **«Все настройки списком»** (All settings as a list): the kit's own list of every setting, as BMW's settings screen has them, in Russian on a Russian iDrive.

**«Проверки» (Checks):**

- **«Зеркало карты CarPlay · один раз»:** open the map in CarPlay on the centre screen, press «Запустить» and touch nothing for 3 minutes, then take a photo of the screen: the helper's own lines show under the answer (see [CarPlay mirror probe](#carplay-mirror-probe)). Once a test has finished the button reads «Запустить ещё раз» (a spoilt run, or a new helper).
- **«Место на HUD над скоростью · опыт»** (the HUD slot experiment): with DrStranger/idrive7-cluster's `hud_probe` (cluster-render's hello says it; without it the panel reads «Нужно обновить Cluster renderer»), each step shows the HUD for 15 s in another of the car's HUD slots, or with another scene id, so you can see whether BMW's speed is then under our picture. The app puts a mark over the whole HUD: 4 s four bright quarters (green, cyan, yellow, magenta) with a white frame, 4 s black, then the frame only; since 0.28.0 the step's number is big in each quarter (black on the colours, then in the quarter's colour), so a photo of any part of the picture says which step and which corner it was (one slot showed only a small box of the bottom-left corner). Nine steps: the mark in the HUD's own slot first, then slots 0x371, 0x351, 0x352, 0x372, 0x350 (and any other one the car lists), then the own slot with scene ids 0x010004f1, 0x010004f0 and 0x010004f8. Only in P and standing still: in D or rolling the steps are grey and a running one ends at once; «Стоп» always works, and leaving the view stops it too. The first step asks once whether the cluster and the HUD may restart for a few seconds. If they blink, press Stop: everything comes back by itself; the run stops by itself when the car's display service goes away. Take a photo of the HUD at each step. Before you start: no route in BMW's navigation, «Карты на приборах» closed. A step that ended with nothing on the HUD says «Шаг не показан» and why (since 0.28.0; «машина её не показала» is an answer, the run goes on). A step that did not come to an answer (stopped, the car moved, BMW's message in the way, no link, or «место ещё занято картинкой»: right after our HUD left its slot the slot table still listed a picture there, which ended steps 8 and 10 on an F40 without asking the car) is asked again by «Повторить шаг» or left for later by «Пропустить шаг»; the steps with scene ids may say that the cluster's theme holds the scene (turn it off with the switch on the main screen, then «Повторить шаг») or that «Карты на приборах» do. After the last step «К шагу N» goes back to one left; «Все шаги пройдены — спасибо!» comes once every step came to an answer. With cluster-render's probes off (`hud_probe` 0) the panel says «Опыты выключены в Cluster renderer — до его перезапуска».
- **«Калибровка»** (Calibration): «Сетка на приборах», «Окно карты на приборах», «Сетка на HUD», «Окно HUD» (the grids and window pictures for photos on the car) and «Убрать калибровку», which puts the themes back. Leaving a calibration with the arrows, the gallery or the switch on the main screen puts that display's theme back too («Менять тему с режимом езды» included).
- **«Подробности для разработчика»** (Developer details), since 0.31.0 in two tabs. **«Общее»** (General): each display's status line (layers, pixel memory), cluster-render's hellos, the drive mode and now-playing checks, BMW's warnings, the map, the HUD's place in pixels, the page's language (`UI language: ru (HMI RUSSISCH)`), the signal probe (`Signals: 14 of 23 seen · Light ok · VSM ok`), the run timer (`Runs: …`), the settings restored from their copy at the start (only then) and the version. **«Сигналы»** (Signals): what the car really sends, for the test drive: 23 rows (the drive mode as FES says it, FES drive dynamics, strategy and display, the DSC button, the gear program and gearbox, the gear on BMW's HUD, the indicators from three sources and the stalk, Auto Hold, the parking brake, cruise and ACC, full load, how often speed, g, yaw and torque come, the lanes, the new interfaces), each with how many times it came and its last value, or «нет в машине» (not in this car's config), «ждёт» (nothing yet), «пропущено: зависло в прошлый раз», «зависло»; redrawn every second. Light (the indicators) and Auto Hold are new interfaces, asked 15 s after the start once everything else has settled; if their start does not finish within 30 s, the line «Зависло: блоки мотора, навигация и предупреждения ждут перезапуска» says what waits until the next start, the next starts leave them out, and «Проверить снова» tries them again at the next start (a new version does too). Every value goes to the log as `sig …` lines (a few per field, at most 64 KB a run of the app), with a summary at the end of each drive; no position, of the lanes only their number.

**Without mgu-render** (the HMI gets a picture and the page can't be touched) the page shows the main screen only, without arrows, switches and More, and «Изменить: кнопка «Все настройки» под экраном»: the bar's **All settings** button opens the settings list.

**Settings in BMW's list:** every setting is listed once: first the cluster's (**Приборы:** / **Cluster:**), then the HUD's (**HUD:**), then the shared ones (units, clock, tank, redline, shift lights, warnings, G-meter, holidays, Start with the car, Page language). Since 0.30.0 the time zone is gone (the time is the car's) and these are hidden from the list and the page: the separate Temperature, Pressure and Power units (Units sets all four; a different choice saved before, such as the UK's mph with °C, is kept and still used), and four that mean nothing on an F40 (Cluster: In Hybrid, In Electric, Leave room for the driver camera; Demo data, a bench tool, which goes back to Off once with this update since no row is left to switch it off). An old time zone in `settings.json` is ignored and kept in the file. A cluster or HUD setting redraws only that display. Upgrading from 0.25.0 keeps every value; a display whose plain theme was Off with the drive modes off shows its switch off instead, with the default theme picked.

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
- **Left:** a black card with a grey rim and four readouts where the M8 has its tyre block: boost, coolant, oil and intake air out of the box, each one changeable in More › «Датчики в темах». The fuel dial sits over the card's lower corner, drawn like the M8's: a thin glass bracket inside a hatched chrome bezel, lit from the bottom up to the level, with a thin red line at the level.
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

A race dash for track days and every day: a shift bar across the top, the speed big in the middle with the gear as a capsule beside it, all four tyres (pressure and temperature, from the car's tyre monitor), six readout cells on the right in two columns of three (since 0.27.0; oil, coolant and boost on the left as before, intake air, gearbox oil and the rear axle drive on the right out of the box, each one changeable in More › «Датчики в темах»), each with a solid bar under its number (blue while cold, white, red when hot, for the sensor the cell shows; one plain colour for a sensor without such zones; an empty bar is a faint line, no more dots), fuel, and a NOW PLAYING panel (title, artist, progress; Russian, Ukrainian and Belarusian letters too, and since 0.30.0 Serbian: Đ Š Č Ć Ž, Ђ Ј Љ Њ Ћ Џ) or THIS TRIP when nothing plays: the km, time and average of this drive (since 0.30.0 one drive as the trip recorder counts it: from the car switched on or driven to its switch-off, the head unit's sleep, or 2 minutes without the engine turning or the car rolling, 10 with the lever in D, R, N or M; the numbers stay until the next drive starts). Since 0.30.0: while the engine is cold the bottom strip reads `WARM-UP · OIL 54° · GEARBOX 22°` in the oil's own colour (blue under 60 °C, yellow from 60 °C as the OIL cell with «Температуры — только когда важно» on; the oil alone while the gearbox doesn't answer; seen with the map window open too; in the small header font right of BMW's seat-belt light, which BMW draws over the strip), then `WARM` for 5 s once a drive when the oil is at 80 °C and the gearbox at 50 °C; a gearbox over 120 °C, a rear axle drive over 100 °C and charge air over 60 °C are red in their cells; each tyre's pressure is amber from 0.15 bar under BMW's own target and red from 0.3 (white while the car gives no target, and for a tyre low only because it is cold; at night the amber dims with the theme), and once a drive, between its first and tenth minute, a card «ШИНЫ · Давление ниже нормы · Передняя левая: 2,1 из 2,5 бар» shows for 8 s after any BMW warning. With "Show Waze map inside the theme" on, the map takes the middle and the speed moves next to the gear. Since 0.28.0 the window shows more of the phone's map, scaled to 0.785, with the phone's own arrow (the car) whole at three quarters of the window's height (1:1 it was cut at the bottom edge), and the next turn shows in its top-left corner while the window is open: an arrow and the distance on a dark plate (no street, lanes or "then", whichever source it comes from), from BMW's guidance first, else from Maps on cluster's own turn (see Directions). It shows while a route runs whatever «Подсказки поворотов» says: that is the HUD's setting. Since 0.30.0 the window's header says when you arrive while a route runs in BMW's navigation or CarPlay (`ARRIVE 18:42 · 23 MIN · 12 KM`, from the car's guidance; the hour checked against the car's clock, left out when it doesn't fit), `MAP` without one. BMW's warnings show on Track as its own notifications (BMW warnings as theme notifications). Since 0.31.0 the same box shows a run for 6 s (see Runs).

<p align="center"><img src="../../docs/images/cluster-track.png" width="900" alt="Track theme"></p>

### Drag

A full-width shift bar and a 0 to 100 km/h timer (0 to 60 mph with US units). Since 0.31.0 it shows the app's own run timer (see Runs), the same one the card and the trip recorder use: stand for a second and it reads READY, GO while the clock runs (one decimal), DONE with the time (two decimals); the best is the quickest «ok» run of any drive mode (until you set one, the best the old timer kept). Also the speed, the gear, the peak boost since the start, oil, coolant, fuel, and one readout you pick. The car's speed signal reads a little under BMW's speedometer, so treat it as a good guide rather than a timing gear.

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

A safety dash for hard pulls, in BMW M colours: twelve tiles in a grid (rpm, speed, boost, oil, coolant, intake air, cornering g, braking or accelerating g, the gear, fuel, your shift point and your last shift) and tall Power and Torque tiles on the right, each with a bar that runs light blue, dark blue, then red. A tile's number flashes red while its oil, coolant or boost reading is over your warning limit. A rev bar runs across the top. Every tile but the gear can show another sensor (More › «Датчики в темах»).

<p align="center"><img src="../../docs/images/cluster-dyno.png" width="900" alt="Dyno theme"></p>

### Ribbon

Calm and premium. One ribbon of light runs along under the top edge of the cluster and fills with the revs, cool white warming to amber, then red near the redline, with a dot and a number at every thousand (the last two in red). The speed sits in the middle in big thin numbers with the gear in a small frame above it. Oil, coolant and boost are on the left, and fuel and your average speed this drive on the right.

**Holiday editions:** Christmas (the ribbon becomes a string of coloured bulbs that light up with the revs, with falling snow), Thanksgiving (falling maple leaves), New Year (bubbles and gold confetti) and the Fourth of July (fireworks), each with its own colours and a greeting under the speed. The decorations stay clear of the numbers. Set by **Holiday editions** in More › «Вид приборов».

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

- **Daily:** the gear, the clock and the oil temperature. On the F40's 480x240 HUD, after a quick 0-100 or 80-120 its line (`0-100 4.93 · NEW BEST` in green, `· FIRST`, `· BEST 4.81`, `· LOW RATE`) takes the arrival's place for 6 s (0.31.0).
- **Sport:** a segmented shift bar, a big gear, a boost gauge, oil and coolant.
- **Redline:** a slanted rev bar with 12 shift lights, a big gear, your shift point and your last shift with its grade.
- **Minimal:** built round BMW's own speed and speed-limit sign without covering them: a thin shift bar beside them, the gear right of BMW's speed, and one readout.
- **Shift only:** 12 shift lights and the gear, and SHIFT at the shift point.
- **Boost:** a boost gauge with a dot that holds the peak for 4 seconds, the boost in figures, and the peak since your last 0-100 start (0-60 mph with US units).
- **Warm-up:** oil, coolant and intake air temperature as bars with figures, and WARMING UP until the oil reaches 80°C. The intake temperature is read from the engine unit (read-only), like the boost fallback.
- **Track:** 12 shift lights, the gear with SHIFT beside it, and a G-meter: a dot shows the cornering and braking or accelerating force (into the turn and up when you speed up), white, then amber from 0.5 g, then red from 0.8 g, with a fading trail and an outline of the most g this drive in every direction. Beside it the g now (left or right, accelerating or braking) and the best of the drive.
- **Cruise:** four quiet figures in soft white: range, outside temperature, your average speed this drive (time moving only, after the first minute) and the time.
- **Retro:** an 80s digital look in amber: a segmented rev bar, the gear in seven-segment digits, and boost, oil and water as figures with bar graphs.
- **M view:** goes with the M view cluster theme: the rev bar, a big gear with the drive mode under it, the speed in the other unit next to BMW's own (km/h when the car shows mph), and one readout.
- **Vector:** goes with the Vector cluster theme: shift lights, oil, coolant and boost as rings, and the song that is playing with its time (experimental), or range and outside temperature when nothing plays.
- The clock, oil, coolant and shift point readouts can each show another sensor instead (More › «Датчики в темах», HUD).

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

**Directions:** while a route runs, the next turn shows in a corner of the HUD layout: an arrow, its distance, and the street or the lanes under it, with a "then" arrow when the next turn comes close behind. Roundabouts show their exit. Set in More › «Вид HUD» › «Подсказки поворотов»: **While a route runs** (the default), **Near turns** (under 1 km, or whenever there are lanes) or **Off**. Ported from Redline in [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT). It reads the car's own guidance service and never shows a turn older than 3 seconds. Proven there with CarPlay and Apple Maps; **Waze over CarPlay sends the car no turns**, so it shows none. BMW's own navigation and Android Auto are not checked yet. Since 0.28.0, while BMW's guidance lists no turn, the directions take **Maps on cluster's own next turn** (its status file `/run/waze-on-cluster/status.json`, fields `turn`, `turn_exit_deg`, `turn_dist`, `turn_src`, `turn_age_ms`: the turn as CarPlay or Android Auto hands it to Maps on cluster, Google Maps over CarPlay included), on the HUD and in Track's map window: the arrow and the distance, never a street, under 3 s old, nothing while two phones claim a route; on the HUD the near-turns choice holds for it too. Track's map window is not the HUD: «Подсказки поворотов» does not apply there (the window shows the turn while a route runs, the arrow and the distance alone from either source). Needs Maps on cluster with those fields (DrStranger/idrive7-cluster, Dec 15 2026 or newer); an older one simply gives none. Not yet checked on a car.

### The visible window

The HUD is an 800x480 screen, but only part of it comes through the windshield. When you change the HUD height in iDrive, BMW shows corner brackets around the picture; measured on a photo of them on a 2020 X3 (Nov 2026), the visible window is **x 120, y 100, 560 x 280**, and every layout sits inside it. Move or resize the picture in More › **«HUD: положение»**.

BMW keeps drawing its own HUD content over ours, bottom left: the speed and speed-limit sign in every mode, and in Sport also its segmented rev band above them. Every layout keeps **x 120..350, y 235..380** free for it.

**Window calibration** («Окно HUD»: a 50 px grid over the whole HUD with a frame where the visible window is assumed to be) and **Calibration grid** («Сетка на HUD»: lines every 50 px with labels) are pictures for checking on a photo which part of the HUD shows, in More › «Проверки» › «Калибровка»; take a new one if the HUD height or the seat changes a lot.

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

- **Off:** turn the card's switch off on the main screen and that display draws nothing in any drive mode, so BMW's own comes back; the theme picked stays for when it is on again. The other display carries on. «Штатные BMW» (BMW's own) in a drive mode's gallery (More › «Темы по режимам») gives that mode alone back to BMW.
- **Change with SPORT / COMFORT / ECO PRO:** a display follows the drive mode buttons, with a theme or layout for each mode. Each display has its own switch. Out of the box the cluster follows the drive mode with Track in every mode, and the HUD shows Daily all the time (turned on, it gives Comfort Daily and hands Sport and Eco Pro back to BMW's own HUD). In Sport, BMW's own HUD adds its rev band bottom left, next to its speed; every HUD layout leaves that corner empty, so any layout can be used in Sport too. Until the car reports a mode, the plain theme or layout setting is used.
- **M cars:** Efficient, Sport and Sport+ from M Setup switch the theme and the layout.
- **Plug-in hybrids:** Sport and Sport Plus switch to your Sport theme or layout; Hybrid, Electric and Battery Control count as Comfort, and Hybrid Eco Pro as Eco Pro. The cluster can also give Hybrid and Electric themes of their own (HYBRID and ELECTRIC in More › «Темы по режимам», once the car has sent a plug-in hybrid mode); Battery Control counts as Hybrid there.
- **Cluster and HUD together:** cluster-render gives the cluster and the HUD screen slots of their own, so a theme and a layout show at the same time. If cluster-render ever falls back to one slot for both (after its loss guard took the cluster back), they take turns: picking a theme while the HUD is on asks whether to turn the HUD off, and the other way round.
- **With Redline:** while Redline holds the HUD, the HUD draws nothing and its status line says so. It comes back by itself when Redline lets go, and Redline hands the HUD back when the car is switched off.

## Settings

- **Readouts:** pick which car sensor each readout of a theme or layout shows (speed, rpm, boost, temperatures, tyres, fuel, g, power and more). The picks are kept per display, so the cluster's Track and the HUD's Track keep their own. Plug-in hybrids can also show **Hybrid battery**, the high-voltage battery's charge in % (not yet checked on a hybrid).
  Since 0.27.0 also values the car gives only through diagnostics (read only, asked only while a readout shows them, one question at a time; a unit that doesn't answer leaves a dash): **gearbox oil temperature** (the F40's Aisin gearbox, not ZF's identifiers), **rear axle drive temperature** (the xDrive clutch housing at the rear axle; may not be readable on every car), **torque to the rear axle** and **xDrive clutch load**, the **xDrive split** (where the head unit sends it), the **allowed engine speed** from the engine unit, **oil pressure**, **oil level** above the minimum, **battery voltage**, **boost target**, **charge air** after the intercooler, **exhaust** after the catalyst (modelled), **coolant at the radiator outlet**, **ignition timing**, **knock retard**, **fuel rail pressure**, **lambda** and **brake pressure**. Not yet checked on a car: please send a photo of the cells and the log. The front differential has no temperature sensor, and the car does not give brake temperatures.
- **Show Waze map inside the theme** (cluster): GT3, Sport, M, M view, Vector and Track open a window in the middle and Waze's map shows in it, above BMW's own map view, so nothing shows twice. A low window (Track, M; since 0.28.0) shows the phone's frame scaled to 0.785 with its arrow (the car) whole at three quarters of the height; the bigger windows show the part under them 1:1 as before. Maps on cluster's copy of the centre screen is cropped by Maps on cluster itself and fills the window whole. When the map goes away the theme fills back in. Needs robertnisipeanu's Maps on cluster (its waze-on-cluster part 0.14.5 or newer) with cluster-render 0.8.2 or newer; turning it off gives Waze its usual place back. Since 0.32.0 the switch is in «Карта» (and «Вид приборов» keeps its row).
- **Map at night** («Карта ночью», cluster, since 0.30.0): 100 % (the default: as before), 80 % or 60 %. At night (sunset as the night colours work it out, whatever Night colours says) the theme lays a dark layer over its map window, so the phone's map is that much dimmer; Maps on cluster itself is not changed. Only with the map in the theme. It needs cluster-render's hosting from layers; on its older drawing path the order of layers is not promised and the map may stay as it is.
- **Badge** (cluster): the model name, like "BMW X3 M40i", as text in the theme's font (GT3 top left, Sport, M and Minimal top centre, where BMW puts its own). Off by default.
- **BMW warnings as theme notifications** (cluster): BMW's Check Control messages and collision and assistant warnings, which the theme would otherwise cover, shown by the theme as its own notifications: since 0.27.0 by every built-in cluster theme (Track only before), each in a place of its own clear of the speed, the gear and the rev scale. An own `my_*` layout made in the studio before 0.27.0 from any theme but Track has no alert box: there they still only chime (copy its theme's `alert_*` widgets in, or make the layout again). On by default. Not yet checked on a car (see On the car).
- **Show BMW warnings** («Показать уведомления BMW» in More › «Демо», the cluster only): 59 s of BMW's warnings as your theme draws them, one after another, while the car is parked with the lever in P: the early and the urgent collision warning for a car ahead, a pedestrian, an animal, cross traffic, «Возьмите руль», «Помощь при уклонении», «Возьмите управление», an amber and a red Check Control message (plain names of ours, no BMW number), with a DEMO tag. Silent, and BMW's own HUD shows nothing meanwhile. A real warning always shows first and ends the show; so do the lever leaving P, 3 km/h, the cluster no longer showing it (the theme off, Maps on cluster, another app or BMW taking the cluster, the DEMO tag not shown) and the end. No message names are read, nothing is kept or sent to the car.
- **Warnings:** oil, coolant and boost limits. A readout over its limit flashes red on both displays (oil 130°C and coolant 115°C by default, boost off).
- **Test the shift lights** («Проверить лампы · 4 с» in More › «Предупреждения и лампы»): runs the rpm up to the shift point for about 4 seconds while the car stands.
- **Play demo** («Показать демо» in More › «Демо»): a 60-second show on both displays while the car stands (a pull through the gears with graded shifts, the limiter, braking, corners, boost, the oil warning once), with a DEMO tag. It stops at the end, on Stop, or as soon as the car moves faster than 5 km/h, and nothing from it is kept (no best times, no G-meter bests, no shift learning).
- **Shift lights:** Count in (the default) fills the lights over about the last second before the shift point and flashes early by your reaction time, learned from your own upshifts (or taken from Redline when it runs); Fixed rpm band works as before. Ported from Redline (MIT).
- **Temperatures only when they matter:** oil and coolant turn blue while cold, yellow while warming, red over their limit (the HUD shows them only then); the outside temperature turns blue at 3°C (37°F) and under.
- **Night colours** (cluster): after sunset the theme's whites and greys dim to 60% (Auto, the default), or Off. The HUD has its Night theme for that.
- **Units:** km/h with °C, bar and kW, or mph with °F, psi and hp, on both displays. (The separate Temperature, Pressure and Power settings are hidden since 0.30.0: a choice saved in them before, such as mph with °C and psi in the UK or km/h with hp, is kept and still used; new installs get the whole set from Units.)
- **Clock:** 12-hour or 24-hour.
- **Time** (since 0.30.0, no setting): the head unit's own clock runs on UTC and has no time zone, so the clocks, the night colours, the holidays, the HUD's Auto theme and the trip recorder follow the time the instrument cluster shows (KombiIF `statusShowTimeDate`: iDrive's own time zone and summer time). The last good offset is kept in `data/clock.json` for the next start, with the car's zone; once summer time has come or gone since, it counts as unknown until the car speaks (seconds after a start). With nothing from the car yet and nothing kept, the clocks show `--:--` and the page «Часы: ждём машину», never a wrong hour. A time zone set by hand in an older version is kept until the car's time agrees with it (the log says so), then the car's leads for good; while they differ, «Машина и единицы» offers «Часы машины 13:57 · взять их». Sunset is worked out at the middle of the time zone: the zone set by hand while its time is the one shown, else the one the car's offset names (of two with the same offset the one with summer time, unless the car's own history rules it out: Central Europe for UTC+1 in winter and UTC+2 in summer, Eastern Europe for UTC+2 and UTC+3; Kaliningrad's UTC+2 all year is told apart once the car has kept it over a change). With no time known at all there is no night: the night colours, the HUD's Auto theme and «Карта ночью» stay as by day.
- **Fuel tank size:** the fuel readouts ask the engine unit for the level in %. Where the engine unit doesn't answer, they work it out from the litres the car reports and this size (65 L on an X3, 59 L on a 3 Series, 50 L on an F40 M135i).
- **Engine: peak torque / peak power** (0.27.0): what torque and power in % (Dyno's bars, the % readouts) count from while the car does not send its own %: 500 Nm and 285 kW (an X3 M40i) by default, 450 Nm and 225 kW for an F40 M135i (the F40 question sets them).
- **Redline:** where the red marks start on the rev scales (they always cover at least the last 500 rpm, and the yellow marks sit in the 700 rpm before them).
- **Shift point before redline:** how far below the redline the shift lights peak (300 rpm by default).
- **Cold-engine rev guard:** until the oil reaches 80°C, the shift point starts at 4500 rpm (oil at 30°C and under) and climbs as the oil warms up, to the normal one (redline less "shift point before redline") at 80°C. It is a hint only: the shift bar's red zone, the shift lights and the gear's blue colour come earlier, and the HUD's Redline writes the cold shift point (COLD · SHIFT 4500; Track did too, beside the gear, until 0.30.0 put its warm-up line in the bottom strip instead); the app never limits the engine, it only reads the car. Since 0.30.0 the cold shift point follows the engine's own limit (the allowed engine speed the car sends) once the engine has shown, while driving, that it lowers it when cold (the car says so, or its limit was 250 rpm or more under the warm one with the oil cold; kept in `engine_max.json`), and only while it is lowered now (a cold engine whose limit stays at its warm maximum keeps the guess); otherwise that limit can only lower the guess above, and a car without one keeps the guess. Whether the F40's engine unit lowers its cut-off on a cold engine is not known yet.
- **Show boost**, and on the HUD **Show clock**, **Show oil temperature** and **Show coolant temperature**.
- **Leave room for the driver camera** (cluster, off by default): for newer cars with a driver attention camera in the top middle of the cluster, where other cars show the model badge. The shift lights and rev bars (GT3, Track, Dyno, Rally) become two mirrored wings either side of the camera that fill from the outer ends in towards it and meet at the shift point, Track's rpm numbers are left out, M's logo is hidden, and Ribbon's ribbon dips under the camera instead. Not yet tested on a car with a camera; please report how it lines up on yours.
- **Leave BMW's bottom strip clear** (cluster, off by default): for cars where BMW draws black boxes over the theme even with its gear letter uncovered (M cars, the G22 4 Series). The theme ends just above BMW's bottom strip and BMW's own clock, range and outside temperature show there instead of the theme's. Nothing is squeezed. Track's warm-up line (0.30.0) is in that strip, so it goes with it.
- **Start with the car** (on by default): the theme and the HUD layout come up by themselves when the car starts. Turned off, nothing is drawn until you open the app.
- **Holiday editions** (off by default): a string of glowing holiday lights along the top of every theme and the HUD, and Ribbon's own holiday edition. Auto puts them on by the date: Thanksgiving in its week (Monday to Sunday), Christmas from December 1 to 26, New Year from December 27 to January 2, and the Fourth of July from July 1 to 5, then takes them off again. Or pick one holiday to keep it on. On the HUD the lights twinkle only while you're stopped. The date follows the car's time (Time).
- **G-meter** (More › «G-метр»): the range (0.8, 1.0, 1.2, 1.5 or 2.0 g at the edge; 1.2 by default), the trail (off, 1, 2 or 4 seconds), **Swap left / right** (if the dot goes the wrong way in a turn) and **Brake on top**, the best left, right, accelerating, braking and overall g of the drive with a Reset button (since 0.30.0 a new drive starts them again, as THIS TRIP), and a live copy of the meter. The g comes from the car's own acceleration sensor: parked on level ground it reads 0.00, and a hill adds a little.
- **Demo data** (off by default; since 0.30.0 hidden from the settings list and the page, a bench tool, and a saved On or Auto goes back to Off once with the update): fake driving data for trying it out parked. It switches back to the car's own data as soon as the car moves faster than 5 km/h.
- **Calibration grid** (both) and **Map calibration** (cluster), in More › «Проверки» › «Калибровка»: pictures that draw a labelled grid, for checking on a photo where things land on the real screen; Map calibration leaves BMW's whole map window open with the grid through it. Turning one on keeps the display's theme settings, and «Убрать калибровку» puts them back.

**Shift grades:** every upshift is graded on its peak rpm. EARLY means more than 250 rpm under the shift point, LATE more than 200 over it, COLD REV the same while the cold guard is on, LIMITER within 25 rpm of the redline, and anything in between is SPOT ON. Only shifts aimed at the shift point are graded: one more than 1500 rpm under it (an everyday shift) or one the gearbox made itself in D or S is left out, and the last grade stays on screen. When Redline 2.0.28 or newer is running, the shift point and the grade come from Redline, which learns a shift point for each gear.

**Boost:** read from the car's sport display signal. When the car does not send it, the app asks the engine computer directly (read only), the same way Car Vitals does, once for both displays.

**Switching off:** the app puts nothing new on either display while the car is switching on or off, and takes its layers down at switch-off, so cluster-render never counts it against the cluster or the HUD.

The line at the top of the main screen says how things are; More › «Проверки» › «Подробности для разработчика» has each display's status line: what it is doing, the drive mode it sees, and why anything is not drawn. Both displays write one log, `data/cat_clusters.log`, each line tagged `[cluster]` or `[hud]`.

## Map («Карта»)

Since 0.32.0 Cat Clusters sets Maps on cluster's map itself. Maps on cluster (waze-on-cluster) is an app of its own, under the GPL; Cat Clusters stays MIT and talks to it only through its sockets and files, in our own words and code ([docs/CONTROL.md](../../docs/CONTROL.md): what is read, what is sent byte for byte, what is never sent). It is not required: without it the card says «не установлена: «Карты на приборах» в Store» and nothing else changes. Android Auto, drivers' own map settings and the logs stay in Maps on cluster's own page.

- **The card on the main screen** says how the map is, the first that applies: not installed, not running, not supported on this car, «перезапустите iDrive, чтобы закончить» (a change waits for an iDrive restart), «нужно включить карту» or «нужно обновить карту», built in already, turned off, the phone's map lost, the picture frozen, green where it shows («в теме Track и на HUD», «копия CarPlay в теме Track», «на приборке BMW», with the HUD's why when it is not on the HUD), «нет карты от телефона: включите навигацию в CarPlay».
- **«Карта»**, left: the line again; **«Вернуть карту на HUD»** (amber, only while the phone's map is lost); «Включить карту» / «Обновить карту» when the patch needs it; «Перезапустить iDrive» while a change waits for it; «Показывать на» (Приборке · HUD · Приборке и HUD · Нигде); «Карта в теме» (our own switch); «В окне темы» (the phone's map or a copy of CarPlay's screen, with a Maps on cluster that copies it and the map on the cluster); «Прятать стрелку BMW». Nothing falls below the screen: in a crowded state Maps on cluster's own reasons get shorter first (cut with «…»), then the last two rows wait. Right, while the HUD map is on: why it shows or not, «Размер» (5 % a press, from 30 to the widest the HUD shows; «стандартный (57 %)» is Maps on cluster's own box), «Положение» (10 px a press, «По центру»), «Стрелка манёвра на HUD», «Поверх окон BMW»; while the copy is chosen: its state, «Обрезка», zoom («Сбросить») and shift («По центру»), «Кадров в секунду». «Ещё ›» at the bottom of the left strip.
- **«Карта › Ещё»:** CarPlay's patch in words with Maps on cluster's own reason, CarPlay's Wi-Fi band, «Перезапуск CarPlay: можно, осталось N» or why not, the button «Перезапустить CarPlay» (the same rules and question as «Вернуть карту на HUD», without a lost map: the check of it in the car), «Выключить карту» and «Обновить состояние» (at most once in 10 s).
- **Only on your press.** Nothing is ever sent by itself, on a timer or because something changed; a refusal is shown with Maps on cluster's reason under our words and is never sent again by itself. «Показывать на», the size, the place and «Поверх окон BMW» go to Maps on cluster's render and to its patch daemon together (the render shows them at once, the daemon keeps them for the next start): only when both answer and no driver has own map settings, otherwise the rows are off and the line under the title says why («Открыты «Карты на приборах»: закройте их, чтобы менять здесь», «Свои настройки водителей включены в «Картах на приборах»: меняйте там»). Maps on cluster's render takes one connection at a time: Cat Clusters holds it only while «Карта» is open and seen, so open one app's map page at a time.
- **«Вернуть карту на HUD» / «Перезапустить CarPlay»** (Maps on cluster 0.17): CarPlay is restarted alone, without iDrive, so the phone's map comes back where Maps on cluster lost it (most often because Maps on cluster's render was restarted while the phone was streaming, for example by an update). CarPlay's screen goes dark for 15-20 s and the phone connects again by itself; a call through CarPlay may leave the car's speakers or drop. So: a question first, then only parked (the lever in P when the car tells it; else no gear in and standing still for 5 s, counted from what «Карта» itself saw; under 1 km/h on the car's own speed, read once a second while «Карта» is open), no demo, the map's patch on, nothing else running or waiting, at most once in 2 minutes and 5 times until iDrive restarts (the car's sleep does not count as a restart), and only where Maps on cluster may restart CarPlay at all. Then «Перезапускаю CarPlay…», «CarPlay перезапущен, ждём карту…», «Карта вернулась» or «Карта не вернулась: выключите и включите машину». When the button is off, the line under it says why: «машина едет», «рычаг не в P», «стоим, ещё 3 с», «нет скорости машины», «можно снова через 80 с», or Maps on cluster's refusal (the button stays off under it until Maps on cluster says more). With Maps on cluster 0.16.10 there is no button: «Обновите «Карты на приборах» или переподключите телефон»; where Maps on cluster cannot restart CarPlay until iDrive restarts, none either: «Перезапуск CarPlay: до перезапуска iDrive нельзя».
- **«Включить карту»** asks Maps on cluster for its CarPlay patch (the stream mode the map needs, and the plain map view); the change takes effect when CarPlay or iDrive restarts, and Maps on cluster restarts CarPlay at once where it can. So «Включить карту», «Обновить карту» and «Выключить карту» are the same as a CarPlay restart for the driver: a question first (CarPlay's screen dark for 15-20 s, a call may drop; after boot recovery took the patch off, it says that too), only parked, the button off with its reason otherwise. **«Перезапустить iDrive»** asks first; it is offered only while a change waits for it, parked, at most once in 10 minutes. One press sends one line: a second press before Maps on cluster answers sends nothing.

## Runs (0-100 and 80-120)

Since 0.31.0 every drive's runs are timed by themselves: no button, no theme needed. One timer for the app (both displays and the trip recorder read it), on the car's own speed signal, each sample stamped by the monotonic clock as it arrives, so a jump of the wall clock mid-drive changes no time.

- **0-100** from standing: stand at least a second, and the clock starts where the car passes 1 km/h (worked out between two samples; when the speed comes again after a silence at a standstill or out of the wheel sensors' dead zone, back along the next samples; a 0 right before 2 km/h or more is taken for that dead zone even when the speed comes many times a second). **80-120** rolling, from under 80. One launch gives both. With US units, 0-60 mph too. The finish is 100 (120) on the car's own speed, a little under BMW's speedometer: keep the throttle down until it shows about 105 (125), or the run is aborted on the lift.
- A run stops when the speed falls 3 km/h under its top, after 20 s, after half a second with no sample, or on a missing value; also when the first samples of a launch were lost and the start cannot be found (it would come out quick). Quicker than 3.0 s (0-100) or 1.5 s (80-120) is a signal fault: not kept. A run is «ok» with 8 samples a second or more and no gap over 250 ms, else «неточно» (the speed comes too seldom), and then never a best. On synthetic drives the times come within 0.05 s at 10 samples a second and within 0.03 s at 20 and more (0.05 s when the first moment of a launch hides in the wheel sensors' dead zone); how often the F40 really sends its speed is still to be seen (the log's `sig run` lines say it).
- **Bests by drive mode:** SPORT, COMFORT, ECO PRO, and other (a plug-in hybrid's own modes, or none known); only «ok» runs of 12 s or under (0-100, 0-60 mph) or 10 s (80-120). Kept in `data/runs.json` with the last 20 runs.
- **The card:** after such a run, for 6 s (a newer run replaces it). In the cluster theme it is the warnings box's own note, after any BMW warning and the demos and before the tyre card, only with «Предупреждения BMW внутри темы» on: «РАЗГОН 0-100» (or «80-120», «0-60 MPH»), «4,93 с», and «Рекорд в SPORT · было 5,02 с», «Первый замер в SPORT», «Лучший в SPORT: 4,81 с» or «Неточно: скорость приходит редко». The box is green for a new best; for another run its frame takes the theme's colour and its header a light grey, so it looks like neither a BMW warning (amber) nor a new best (green) in any theme. On the HUD's Daily (480x240) its line takes the arrival's place (HUD layouts).
- **The log and the recorder:** a `sig run …` line for each run (its samples, start and finish, mode, gears), `sig run aborted …` for one stopped past half the way (a city's lights write none), `sig run dropped …` for a signal fault; with the trip recorder on, each 0-100 and 80-120 goes into the segment's meta (`runs`).

## The settings file

The settings live in `data/settings.json`. Since 0.31.0 every change is written to `settings.json.tmp`, flushed to the flash and renamed over it, so a power cut leaves the old file or the new one, never half of one; `settings.json.bak` is the last good copy (made at the start, and after a change at most every 10 minutes). A `settings.json` that is gone or torn comes back from the copy (the torn one kept as `settings.json.torn`), and «Подробности для разработчика» › «Общее» says so (`Settings: restored from settings.json.bak, copy of …`); with no good copy the defaults hold and the file is not overwritten until you change a setting.

## Trip recorder («Самописец»)

Off by default (it records where the car goes). **«Ещё» › «Самописец»** has two columns:

- **«ЗАПИСЬ»** (Recording): the switch «Записывать поездки», the state («Ждёт машину», «Пишет · 12:34»), what the flash holds («На флеше: 3,1 из 32,0 МБ · 4 поездки»), and amber notes when the flash is full or when the app does not start with the car (then it records only while it runs). With the switch on, each drive is written about ten times a second: speed, rpm, G, boost (the sport display's and the engine unit's), torque, gear, drive mode, temperatures, fuel, the odometer, tyres, the engine unit's values (oil pressure, boost target, intake, ...; asked only on the steps the theme's own readouts leave, so what a theme shows keeps its pace) and the car's GPS position, one file a minute (gzip CSV in `data/rec`, at most 32 MiB; when full, the oldest files not yet sent go first). A trip begins when the car is switched on and ends when it is switched off.
- **«ОТПРАВКА»** (Sending): «Сервер» (parked only) opens iDrive's own keyboard for the server's address, typed once in Latin letters, the site's name only. Then on the phone open the server's `/cars` page and press «Открыть сопряжение»; the car shows a 6-digit code; press «Принять» next to the same code. Until then the car says what it waits for (pairing not open yet, the server's error, too many pairings waiting). The line under it says how sending goes (no internet, the hotspot not found, the server's errors, «Отправляю… 2 из 5», «Всё отправлено · сегодня в 14:05»). «Отправить сейчас» sends what is waiting; «Подключить заново» asks for a new code when the server no longer takes the car; another address or «Отключить от сервера» from the «Сервер» row.
- **«Стереть всё»** (Erase all) deletes the trips on the flash after a question; what is on the server stays there.

The server is your own: `server/` in this repo runs on a small VPS with Docker and a domain, gets its certificate from Let's Encrypt, and shows each trip with charts, the GPS track, CSV (also for Excel) and GPX ([server/README.md](../../server/README.md), quick start in Russian). The car sends files only when iDrive has internet (the Store's Wi-Fi, for example the phone's hotspot; the app asks the Store for internet access) and only to that server. The position, the server's key and its address never go into the app's log; after a trip the log itself goes to the server (at most every 6 hours) so the first drives can be read there.

## CarPlay mirror probe

**Cat Clusters CarPlay mirror** (`cat-clusters-mirror`, [tools/carplay-mirror](../../tools/carplay-mirror/README.md)) is a root helper for the coming CarPlay map mirror in the theme's map window. This probe build mirrors nothing: it checks BMW's centre-screen grabber and CarPlay's screen state and shows the results in More › **«Проверки»** (its 3-minute test, and the main screen's task until it has run once). The Store installs it with Cat Clusters (the app requires it) and offers to remove it with the app; it starts after the next head unit restart.

## Requirements

- [cluster-render](https://github.com/DrStranger/idrive7-cluster) 0.8.2 or newer, from the `DrStranger/idrive7-cluster` Store source (channel: releases; our fork of `robertnisipeanu/idrive-apps`, same ids). Add that source first: the Store then installs cluster-render with Cat Clusters if it is missing. Without it, the status rows read "off: cluster-render is not installed or not running".
- The CarPlay mirror probe above, from this repo's own source; the Store installs it with the app.
- Not required: Maps on cluster (waze-on-cluster) for the map in the theme and «Карта»; «Вернуть карту на HUD» and «Перезапустить CarPlay» need its 0.17 or newer (with 0.16.10 the rest of «Карта» works).

## On the car

Cluster Themes RU and HUD Widgets RU were tested on a 2020 X3 M40i: GT3 and Dyno draw complete, the Waze map shows inside GT3 and Sport, a theme and a HUD layout show together, the HUD rpm is smooth at idle, and Redline and Warm-up were checked on the glass in Sport. Cat Clusters 0.26.0 has had its first evening on an F40 M135i (what it asked for is in 0.27.0). Still to be checked:

- both displays drawing from one app (cluster-render's status names `cat_clusters` on the panel and `cat_clusters_hud` on the HUD), and no loss-guard strikes at switch-off;
- the page (0.26.0) on a Russian iDrive: all in Russian, no "?" in place of a letter, the log line `HMI display language RUSSISCH -> ru` (if the car doesn't answer, «Язык страницы» = «Русский» fixes it); the controller round the main screen, the gallery, More, Checks and HUD position;
- the HUD slot experiment (needs DrStranger/idrive7-cluster with `hud_probe`), with a photo of the HUD at each step;
- the engine-unit boost on the HUD while only the cluster asks for it;
- the other themes and layouts on the real screens, including M since its 0.10.0 rework, and the HUD's colours in sunlight;
- whether BMW's warning lights still show over the dash (start the car with a seat belt off and look);
- the fuel % from the engine unit, and the Hybrid battery readout on a plug-in hybrid;
- 0.32.0, «Карта» (with Maps on cluster 0.17): woc's log says `control: owner connected` on opening «Карта» and `owner disconnected` within a second of leaving; at most one `second connection refused (busy)` per switch to Maps on cluster's own page and back; «Показывать на», the HUD size and place kept over «Перезапустить iDrive»; «Карта › Ещё» says «Перезапуск CarPlay: можно» on the F40, and «Перезапустить CarPlay» in P brings CarPlay and the HUD map back in about 20 s (patchd's log: who asked, done, 4 left); a real lost map (most likely after installing Maps on cluster during a CarPlay session) and «Вернуть карту на HUD»; standing in D with the brake held, the button off with «рычаг не в P» (parked, engine on); on the move only from our log after the drive (`map: the CarPlay restart button off (moving)` while «Карта» was open; a passenger may look, the driver does not); whether the F40 tells the lever, and its speed at a standstill; what a call through CarPlay does during the restart (not tried);
- 0.31.0: the runs (the log's `sig run` lines: how often the F40 sends its speed, how it behaves at a standstill and in the wheel sensors' dead zone; the card in Track and on the HUD's Daily, the box's colours on the car's cluster-render), the signal probe's «Сигналы» tab (Light and Auto Hold, the new FES fields, CDS2 `statusIndicate`, Vehicle2 `statusStandstillFunctions`, ACC, how often torque comes, the sign of the g sensors), `settings.json` restored on the car's flash;
- 0.30.0: the time from the car's cluster (the log's `clock: UTC+1 from the car`; how often it comes, and again after the head unit sleeps), the car's units line (`car units: ...`), THIS TRIP over a day of short drives, Serbian letters in a song's title, the warm-up line and `WARM`, the engine's own limit cold and warm (the log's `engine limit: ...`), BMW's target tyre pressure (`statusTargetTyrePressure`) and the tyre card, the arrival in the map window (and its distance) and on the HUD's Daily, and «Карта ночью» on the car's cluster-render;
- the 0.27.0 diagnostic readouts on an F40 M135i (Track's cells 5 and 6 show gearbox oil and the rear axle drive out of the box): which of them answer, and whether the numbers look right;
- a real BMW warning in Track and in another theme (a Check Control message is easy when parked: a door or the boot left open; a collision warning can't be staged): that it reaches the app at all (the developer details' line «BMW warnings: …» says «showing cc …»; not yet confirmed on a car since this path came in 0.22.0), that the theme's box shows it in Russian, that it covers nothing you need and that BMW's own pop-up is not left showing beside it;
- the trip recorder (0.29.0): that the Store installs 0.29.0 at all (64 MiB and the internet flag); whether the car gives the app its GPS (the log's `rec: first Positioning.currentLocation` / `GPSData` lines, or «GPS от машины не приходит» on the page); the iDrive keyboard for the address; pairing and the upload through the phone's hotspot; the engine unit's values and the vehicle state in the trip's CSV;
- directions, Play demo, Show BMW warnings (on Track and on a theme you use; parked in P it starts, out of P or rolling it says why not), the count-in shift lights and the switch-off guard.

If something looks wrong on your car, More › «Проверки» › «Подробности для разработчика» says what the app is doing and why anything is not drawn. Please open an issue with a photo of it and the log.

See [Use at your own risk](../../README.md#use-at-your-own-risk) before installing.

Version history is in the repo's [CHANGELOG.md](../../CHANGELOG.md).
