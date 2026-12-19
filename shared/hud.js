'use strict';
/**
 * The drawing engine, shared by every bimmer-lab app that draws through cluster-render
 * (robertnisipeanu/idrive-apps, native/cluster-render): it connects, builds the active layout's layers in
 * the active theme (one effect layer per shader widget, the image widgets packed into sheets, below), and
 * keeps live widgets updated from the kit's car.js.
 * Started by an app's main.js with the kit's ctx (settings, signals, log, spec, dataDir). Cat Clusters runs two in one
 * process, the cluster and the HUD (apps/cat_clusters/main.js): each gets a ctx of its own, with its own view of
 * the settings (settings_view.js), its own data folder (data/panel, data/hud) and its own name in spec.id, over
 * one SOME/IP hub (signal_hub.js). Everything an engine keeps is its own; its fonts and built-in layouts are its
 * target's (hud_data.js); only one of the two polls the engine unit (_startDme).
 * It lives in the repo's shared/ folder; app.json "shared" ships it with each app.
 *
 * Which display: app.json config.target, "hud" (800x480, the windshield HUD; the default) or
 * "panel" (1920x720, the whole instrument cluster, drawn over BMW's own gauges).
 * config.statusName names it on the status row ("HUD", "Cluster").
 * The HUD's size (docs/F_SERIES_HUD.md): the layouts are drawn for 800x480, the design size (TARGET_SIZES), what
 * G-series cars have (slot 0x323). cluster-render's hello says the real size ("hud:480x240": an F-series car with the
 * HUD Mid 1.5, the F40, moved to slot 0x373 about 10 s after the service starts; it closes our connections and the
 * reconnect's hello says so). _sizeFrom drops whatever was made for the old size before any of its pixels go up again,
 * and the layout is built for the new one (hud_fit.js resolve): a hand-made <name>@WxH.json (data folder first, then
 * built in: "size": [W, H] and "k", the shaders' px scale, u_k), else the 800x480 layout fitted (one scale k and a
 * shift that put the X3's visible window into this HUD's, fonts as "<base>@<px>": hud_text.js bakes or derives them;
 * logged once as "not adapted"); a calibration layout without its own version is not drawn. What the driver sees of
 * each size (window, BMW's own items drawn over ours) is visible.js hudGeometry; the 480x240 numbers are estimated
 * until a calibration photo. The Position settings stay in 800x480 px, scaled by k; the first time a size other than
 * the design one is seen a moved HUD goes back to the middle once (<data>/hud_size.json). The panel stays 1920x720.
 * Which layout: with the "byMode" setting on and the car's drive mode known (FES
 * statusFESVehicleDynamicSwitchHMI), the "inComfort" / "inSport" / "inEco" setting; otherwise "hudLayout". 0.36.0: in
 * SPORT INDIVIDUAL the cluster's "inSportInd" when it is not "same" (as SPORT); SPORT+ is SPORT's. A calibration
 * layout (CAL_LAYOUTS) never shows while the car's own speed is 5 km/h or more: it is dropped ("off", BMW's own) and
 * stays dropped, also at the next stop, until a theme or layout is picked again (_calCheck, calDropped).
 * The layout name "off" draws nothing, so BMW's own HUD or cluster shows (and the other engine can have the
 * shared scene: cluster-render before 0.5.1 never shows the HUD and the cluster panel at once). The two engines
 * tell each other what they show (screen.js): when the driver gives the screen to the other one (page.js asks
 * first), this one draws nothing until a theme or layout is picked on its own page again.
 * The colour theme is the layout's own "theme" when it has one (the cluster themes), else the "hudTheme"
 * setting (auto = Night after sunset).
 *
 * Effect shaders: cluster-render's v_uv has (0,0) at the TOP-left (PROTOCOL.md; confirmed on the car,
 * Nov 4 2026, when a box's header strip drew at the bottom). The bench draws the same way.
 *
 * Layer packing (Nov 5 2026): cluster-render older than 0.4.2 drew at most 8 layers per client connection (its
 * CompositorLimits.per_client then; 32 across all clients; 0.4.2 and newer take 64 a connection and 96 across every
 * connection, the bench's limits too, and the engine still aims for 8 a connection), which the car
 * photos showed as a theme's shaders plus the first few text widgets. So the image widgets (text, scale, stripe, badge, gridlabels, icon, swatchimg) are
 * packed into SHEETS, one image layer per sheet, instead of one layer each. Widgets are grouped by
 * (class, z) and placed in file order: a widget goes into the first sheet of its group opened after every
 * earlier layer or widget its rect intersects (so an image widget never clobbers one it overlaps, and
 * file order still decides what is on top) AND whose union box with it stays within the sheet size limit,
 * else a new sheet is opened. A sheet's rect is the union box of its members (iw/ih that size). On create
 * every member is painted into a local buffer and the sheet is sent whole once (a 1920x720 RGBA whole write
 * is 5,529,600 bytes, under the 5,529,664 message limit; the client keeps its own whole copy); after that
 * every member update is a dirty rect of the sheet, translated by the sheet's offset (_blit; gridlabels
 * keeps its small-rects path). Effect widgets are one layer each, as before. An image widget with
 * "own": true gets its own layer as before (the calibration probes use it to count how many layers the car
 * draws).
 * Sheet size vs layer count: a rebuild re-sends every sheet whole, through the car's upload budget (floor
 * 2000 KB/s, ceiling 5500, the HUD gets at most half), so sheets are kept small: the limit starts at a
 * quarter of the target area (345,600 px on the panel, 96,000 on the HUD). If that needs more than
 * LAYER_BUDGET (8) layers in all (effects + own + sheets), the limit is doubled and the layout re-planned,
 * up to unlimited; if even unlimited needs more than 8, a warning says so and the layout is drawn anyway.
 * The rebuild log line names the layout, widget and layer counts, the limit used and the bytes of the
 * whole-sheet writes; the status row names the layer count, not the widget count; and two seconds after a
 * rebuild cluster-render's own status text is asked for and logged.
 *
 * Widget types (<target>/layouts/*.json, panel/ or hud/, or <data>/layouts/ overrides, see layouts.js; <name>@WxH.json
 * for another HUD size, in that size's px; a font name may be "<base>@<px>", e.g. "big@26"):
 *   text      image layer; template tokens below, a font from <target>/fonts, colour role
 *   scale     image layer; the shift bar's rpm numbers (0 .. bar max / 1000), evenly spread
 *   stripe    image layer; the M tricolour stripe
 *   shiftbar  effect layer; shaders.js shiftbar, lit by rpm, zones from the redline
 *   arc       effect layer; shaders.js arc, lit by a signal between min and max
 *   revbar    effect layer; shaders.js revbar, the G20-style slanted rev bar (Redline layout):
 *             "barH" bar height, "top" room for the marks above it, "slant" px, "over" rpm past the
 *             redline's thousand the scale runs to (1000: a 7000 redline gives 0..8)
 *   lights    effect layer; shaders.js lights, shift lights filling from "from" rpm (3000) up to the shift point
 *   badge     image layer; a rounded tag with text: "tone" verdict (the last shift's grade colour) or cold
 *   fill      effect layer; a solid colour (role "color", default "bg") over the whole widget, with an
 *             optional see-through "hole": [x, y, w, h] in target px, cut only while the bool setting
 *             "holeWhen" is on (true: always; the cluster's map window), shrunk by "holeInset" px on every side (6) with
 *             "holeRadius" px corners (28), so BMW's own cluster doesn't peek out at the window's corners.
 *             Opaque fill hides BMW's gauges under it.
 *   box       effect layer; a framed box: "fill" and "line" roles, "border" px, "radius" px, and a
 *             header strip "head" px tall in role "headColor" (its label is a text widget on top)
 *   mdash     effect layer; the M theme's whole backdrop (shaders.js mdash): "card" [x, yBottom, rBottom, rTop] (the
 *             left card, traced off the M8 photo: outer edge x, bottom y, the big round at the bottom outer corner, the
 *             rounding where the top curve meets the outer edge; the right card is its mirror), "cardTop" [a, b, c] (the
 *             card's top edge, y = a x^2 + b x + c), "cardCutR" [cx, cy, r] (the right card's lower outer corner cut on
 *             that circle, in the mirrored left frame), "cardFill" 0..1 (grey level, 0 = black: outline only), "blade" { xm, ym,
 *             kTop, kBot, round } (the left rev blade's outer edge, as mtach; the card ends "bladeGap" px before it),
 *             "line" [x0, y, x1, cap], "tyres" [cx, cy, scale] (the tyre block's car glyph and dividers; the eight
 *             readouts are text widgets with {{tyreP:FL}} .. {{tyreT:RR}} and {{u:pressure}}), "gaugeL" / "gaugeR" { cx, cy, r, (a dial as the M8's: a thin glass bracket whose outer edge is the circle cx, cy, r, lit from the bottom up to the value, drawn over the card; the right one is the left one's mirror)
 *             signal, min, max }, "mark" [x, y, scale], "segbars" [{ x, y, w, h, max, signal } x up to 4] (the
 *             setup level bars, "segSlant" px; the segment at round(signal) is red). Positions in target px.
 *   mtach     effect layer; the M rev bar: "side" left|right, "max" rpm, and in target px for the LEFT bar
 *             "y0" (0 rpm), "y8" (max), "ym" (the bend), "xm" (outer edge x at the bend; the right bar gives
 *             its own, mirrored), "kTop" / "kBot" (x per y px above / below the bend), "round", "wBot" / "wTop" / "wBend"
 *   mview     effect layer; the whole M view theme (shaders.js mview, layout made by design/gen_mview.py): "path" (the
 *             left scale's line, target px, at most 32 points, its corners already rounded; the right scale is its
 *             mirror), "scale" [arc length at 0, at the top mark], "dial" [x, y, r] and "dialAng" [full, empty] (the fuel
 *             dial; the oil one is its mirror), "line" [x0, x1, y, bottom line end x]; speed 0..MVIEW_SPEED, revs
 *             0..MVIEW_RPM; the map window as fill ("hole", "holeWhen"), an oval feathered over "holeOval" px if set;
 *             "panel" [[top x, y], [middle x, y], [bottom x, y], inset]: the dark panel inside the left scale (from
 *             inset px inside the line to that chevron edge; mirrored right) and BMW's red glow by the needle. A layout with "mapLive": true and no widget
 *             toggled on mapUp opens and closes the window by u_hole alone, without a rebuild
 *   vdash     effect layer; the whole Vector theme (shaders.js vdash, layout made by design/gen_vector.py): "tach" [cx, cy,
 *             inner r, outer r, start deg, sweep deg, segments] (revs 0..VDASH_RPM), "segs" (the bracket lines, at most
 *             20: [x0, y0, x1, y1, width, brightness 0..1]), "rings" (at most 4: {cx, cy, r, signal, min, max, color
 *             [r, g, b] 0..1}), "bars" (at most 3, gone while the map shows: {x, y, w, signal, min, max}), "panel" [x, y,
 *             w, h] (the music panel's plate), "vinyl" [cx, cy, r] (red label while something plays), "prog" [x, y, w]
 *             (the track's progress); the map window as fill ("hole", "holeWhen") with its corners cut "holeCut" px
 *   sdash     effect layer; the whole Sport theme (shaders.js sdash), optional "road" [horizonY, scale] (a road in the
 *             middle while no map shows, its dashes running with the speed): "geo" [yTop, yBend, yBottom, xBend] and
 *             "k" [above, below, round] for the left bracket's outer line (the right one is mirrored), "band"
 *             width, "inner" (the inner line's distance from the outer one), "scale" [y of 0, y of the top mark],
 *             "ticks" [speed, rpm], "rpmMax" (speed follows SPEED_SCALE), "fuelSeg" / "oilSeg" [fullX, fullY,
 *             emptyX, emptyY], "strip" [left end x, y, h, slant], "topEnd" x; the middle is black, and the map
 *             window is cut see-through while "holeWhen" is on ("hole", "holeInset", "holeRadius" as fill)
 *   segbar    effect layer; "max" segments, the first round(signal) lit (e.g. "setupLevel:engine"), "slant" px
 *   icon      image layer; a line icon from icons.js ("icon": gauge, shock, wheel, cog, stack, therm, oilcan, fuel)
 *   arc also takes "start" and "sweep" in degrees (clockwise from 12 o'clock; negative = anticlockwise)
 *   grid      calibration: effect layer of lines every "step" px (brighter every "major" steps)
 *   gridlabels  calibration: image layer, "x/y" at every "step" px (only the labels are uploaded)
 *   swatch    calibration: effect layer (calibration.js SWATCH), "steps" (11) grey steps 0..1 over the top
 *             half, four dark test colours over the bottom half
 *   swatchimg calibration: image layer, the identical picture painted into pixels (calibration.js
 *             swatchImage), so a photo of the two strips shows how the effect and image paths differ
 *   atext     effect layer (shaders.js atext): text drawn by the GPU from a glyph atlas, the probe for the path
 *             that needs no pixel writes. The font's glyphs go up once per connection as an R8 asset (one byte a
 *             pixel, not a layer, shared by every atext widget on that font); the widget is "cells" equal cells
 *             across its width ("w" / cells wide each; the glyphs keep their shape when w = cells x the font's
 *             widest advance and h = its cell height, logged at creation), and a new value is one uniform
 *             message of glyph codes. "text" tokens as text, "font", "color" role, "align" left | right | center.
 *             Up to 32 cells; only the characters the font has.
 *   meter     effect layer (shaders.js meter): a segmented bar, "signal" between "min" and "max" (raw units: km/h, C,
 *             bar, rpm), "segments" (20), "gap" px (4), "vertical": true fills upward; "colors" [3 roles] lit below
 *             "at"[0] / up to "at"[1] / past it (fractions of the bar), "trackColor" (track); "peak": ms (true = 3 s)
 *             holds the highest segment lit in "peakColor" (fg). arc takes "peak" too: a dot on the stroke.
 *             "slot": the bar of whatever sensor that readout slot shows (TILE_BAR's range); with "zones": "sensor" its
 *             colours and "at" too (SLOT_ZONES, Track's cells), else the layout's (Dyno).
 *   gmeter    effect layer (shaders.js gmeter): a G-meter: a bezel, rings every 0.25 g (0.5 g past 1.2 g) out to the
 *             setting "gRange" (1.2 g; the layout's "max" only when the setting is missing), the grip envelope (the
 *             furthest g this drive in 48 directions, role "envColor", fg), a trail of the last "gTrail" seconds (2;
 *             0 = none) and the dot: role "dot" (fg) under 0.5 g, amber to 0.8 g, the shift red past it; roles "line"
 *             (dim), "lineAlpha" 0-255 (150; 255 on the HUD, where see-through is faint). The dot moves the way the
 *             car accelerates (into the turn, up when speeding up), as cauliflowermossgrape's G-Force draws it; the
 *             settings "gFlipLat" (the car's left / right the other way round) / "gFlipLong" (brake on top) swap the
 *             drawing, a layout's "flipX" / "flipY" swap again. g is averaged over 150 ms and a sample over 3 g is
 *             dropped (also for the tokens). The envelope and the bests (tokens, the page's G-meter tab) last until
 *             resetG(), the next drive's start (THIS TRIP, _trip), the app's restart or the switch between demo and car data.
 *             0.34.0: Track's G-ball is one (gball, showWhen "gBall" in its music / trip box); a hidden G-meter sends nothing.
 * 0.34 smart HUD (shared/hud_auto.js; docs/CONTROL.md §5a): with Maps on cluster 0.19 on «Только с маршрутом» (its status's
 *   hud_map_when route, the HUD map on) the HUD engine draws nothing at all, whatever the layout, while that status says
 *   anything but no_route or route_wait: the map has the HUD, or comes in 3 s (route_soon), or went with the route still
 *   on (a lost stream: BMW's own HUD then, and «Вернуть карту на HUD»). It hears it from the cluster engine's waze.js at
 *   once (main.js onHud -> _wocCheck), and every second from the claim timer; the layers go in that call (_rebuild 'off'),
 *   in the switch-off guard's 8 too; no_route or route_wait builds the chosen layout again. Every rebuild reads the
 *   status again first (_wocSync): the HUD's switch turned on mid-route draws nothing. Never with an older Maps on
 *   cluster, «Всегда», the HUD's own switch off, or on the cluster's engine. The cameras' own window (camsCanShow) says
 *   'wocHeld' meanwhile; wocMapNow() tells the page whether the map is up, coming or lost. The Auto layout ("showWhen" cold / fullLoad, {{autoLine}}) is a layout like any other.
 *   revarc    effect layer (shaders.js revarc): a segmented rev arc, the Rally theme's: centre "center" [x, y] (layer px, may
 *             sit below the layer), outer radius "r", "band" px (40), "start" / "sweep" degrees clockwise from 12 o'clock,
 *             "segments" (30); colours, flash and scale as the shiftbar.
 *   tiles     effect layer (shaders.js tiles): the Dyno theme's readout tiles in ONE layer: the background (role "color",
 *             bg) and up to 14 rounded tiles "tiles": [{ id, x, y, w, h (target px), slot, bar (false: none), toggle }],
 *             each with a thin "accent" strip on top and a bar along the bottom for its slot's sensor (TILE_BAR; zoned
 *             ones run "colors" [bar1, bar2, hot] split at "at" [0.6, 0.85], the rest all bar1). A tile turns role
 *             "warn" while its oil / coolant / boost reading is over the warning limit (put "warnFlash": false on
 *             its texts). Roles "fill" (panel), "line", "trackColor" (track); "radius" (8), "border" (1.5), "strip"
 *             (3), "barH" (6) px. The labels and values are text widgets on top.
 *   ribbon    effect layer (shaders.js ribbon): the Ribbon theme's rev line, one smooth curve under the hood line, panel px:
 *             y = a u^2 + b u + c with u = (x - cx) / half, "curve" [a, b, c], "span" [x0, x1, cx, half]; lit up to rpm / the bar
 *             max, coloured by the theme's "ribbon" { stops: 5 rgb, at: [4 of 0..1] } with a glow, a dot at every thousand (the
 *             last two red). "dip" px: while "Leave room for the driver camera" is on, the middle drops this far (the ends stay)
 *             so the line passes under the camera. A theme with "bulbs": true draws a string of Christmas bulbs instead.
 *             Its numbers are text widgets toggled by the virtual setting "ribScale" (thousands on the scale, "c" added
 *             while the camera dip is on: "7", "7c").
 *   deco      effect layer (shaders.js deco): the Ribbon theme's whole backdrop: role "bg" over the panel, a rounded frame
 *             "pill" [x, y, w, h] (role "accent") round the gear, and the theme's holiday art ("deco": 1 snow, 2 unused,
 *             3 Fourth of July, 4 New Year, 5 Thanksgiving; colours "decoColors" [3 rgb]) kept out of "keep" [[x0, y0, x1,
 *             y1] x up to 4]. The holiday comes from the "holiday" setting (shared/holidays.js): a layout whose theme has
 *             "holidays": true is drawn in "<theme>_<holiday>" while one is on.
 *   nav       image layer, always its own (never packed): turn-by-turn directions, Redline's (cauliflowermossgrape/
 *             idrive7-apps, MIT; shared/nav.js reads BMW's guidance service, shared/hud_nav.js draws the 200x76 picture:
 *             arrow, distance, street or lanes, "then", roundabouts). The picture is always 200x76; the widget's w / h
 *             place it (a smaller box scales it down, bilinear). Drawn in role "color" (fg), right-aligned ("align":
 *             "left": from its left edge, beside something on its right). Redrawn only when what it
 *             shows changes (the distance counting down sends only the changed rect), see-through while there is no
 *             fresh turn. The setting "navDirections": route (while a route runs), near (under 1 km, or lanes), off (no
 *             layer: the layouts toggle it with "!navDirections=off"); the HUD's own (main.js), so a cluster layout's nav
 *             (Track) has no such toggle and shows while a route runs. Redline's safety rules hold: no turn older than
 *             3 s, a reply asked before a route change is dropped, no arrow while two phones claim a route, a direction
 *             the car's catalog doesn't name is a dot (never a guessed arrow), BMW's event list is asked once a second
 *             only while a route runs and a nav widget is up with the directions on, with a back-off after failures.
 *             nav.js and hud_nav.js are loaded only when a layout has a nav widget (Cluster Themes never does).
 *             Proven by Redline with CarPlay / Apple Maps only; Waze over CarPlay sends the car no turns.
 *             While BMW's event list has no turn, Maps on cluster's own (its status file, waze.js turnNow, nav.js
 *             fromWoc: CarPlay's or Android Auto's guidance as the phone sends it) shows, only under 3 s old (0.28.0);
 *             the cluster engine reads that file, the HUD engine asks it (wocPeer, main.js).
 *             "showWhen" "mapUp" (Track's map window): the layer hidden and nothing asked while the window is shut.
 *             "plate": true: a dark rounded plate (role "bg", 85 %) under what it draws, for a turn over a map.
 *             "brief": true: the arrow and the distance alone (a roundabout's exit kept), never the street, the lanes
 *             or "then", from either source: a small plate in a small window (Track's map window).
 *             Any text or badge with "navHide": true is drawn empty while the nav widget shows a turn (a layout with no
 *             free corner puts the directions over something less needed then); an effect widget with "navHide": true
 *             (a gauge under the nav on the F-series 480x240 HUD) has its layer hidden then, without a rebuild.
 *             Nav "nearOnly": true (a nav laid over other parts, on the 480x240 HUD): it shows a turn only where
 *             "navDirections" near would (under 1 km, or lanes), also when the setting is route, so what it covers is
 *             hidden only near a turn and not for the whole route.
 * Any image widget: "own": true gives it its own image layer instead of a place in a packed sheet (above).
 * Any widget: "conn": 0..3 puts its layer (or its sheet) on that connection to cluster-render. The 8-layer limit
 *   is per connection, so a second socket from the same app gets another 8 (DukeAPenguin saw 28 layers over four
 *   sockets on his car, Nov 5 2026; the calibration grids probe it here: L5..L16 on connections 2..4). 0 (the
 *   default) is the app's own connection; a layout never asks for more than it needs, each extra one is opened
 *   on first use and named <app id>_<n>. Sheets never span connections.
 * Pixel memory: cluster-render has 16 MiB for every app's images together and counts each image twice
 *   (Compositor::add_image; a layer past it is refused with "the service's pixel memory is full"), so every
 *   image layer costs w*h*8 bytes. The rebuild log and the status row say what a layout costs.
 * Text and badge updates send only the one rectangle around the pixels that changed since the last paint
 *   (changes() below, after PenguinDukeYDAuto/idrive7-EVAHUD's eva_canvas.js, MIT): a 3-digit readout
 *   that goes 123 -> 124 sends its last digit, not the widget.
 *   boxes     effect layer; the GT3 dash's frame in ONE layer (shaders.js boxes; the car draws only a few effect
 *             layers): the background (role "color", default "bg") with the optional map "hole" as fill, and up to
 *             12 framed boxes "boxes": [{ id, x, y, w, h (target px), head (header strip px), border (2), radius
 *             (0), headColor "accent" (else the "head" role), toggle }]. Roles "fill" (panel), "line", "head",
 *             "accent" for all of them; the labels are text widgets on top. Sent as array uniforms (vec4 x 12).
 * Any widget: "toggle": "<bool setting>" hides it when that setting is off, "!<setting>" when it is on,
 * "<choice setting>=<value>" shows it only while that choice is picked (also with "!");
 * "mapUp" (toggle or holeWhen) is not a saved setting: on while the Waze map shows inside the theme (waze.js; the
 * "mapInTheme" setting). The first widget with holeWhen "mapUp" and a "hole" names the map's window: its hole inset by
 * "holeInset", where cluster-render hosts the map (PROTOCOL.md "Hosting from layers", 0.8.2 and newer) on that
 * widget's connection, drawn just under that connection's lowest layer over the window; so every layer of it there is
 * see-through in the window while mapUp. With an older service (Waze on Cluster's "start panel") the map is a content
 * z 0 layer at MAP_SLOT instead, so a frame meant to sit over it is content z 1 or more. Which part of the phone's
 * map shows in the window: _mapHostRect (a low window, Track's, shows more of it, scaled, the car whole; 0.28.0).
 * "themes": [...] shows it only in those themes. Text "color2": a second role, the colour at the bottom
 * of the box (a top-to-bottom gradient, the chrome look). Text: "hotWhen": "now" turns it the shift red
 * at the shift point; "coldWhen": "cold" turns it blue while the cold guard lowers the shift point.
 * scale: "over" as revbar; "redFrom": true draws the numbers from the redline on in red.
 * lights: "count" (12), "from" rpm (3000) where the first light comes on, "tail" (0): the last "tail" lights are blue
 *   (the GT3 look); "round": true for dots; with the setting "shiftCue" on "countin" (the default) the lights count in
 *   over the last second before an early, latched 5 Hz flash instead, and "from" is not used (shift_cue.js);
 * "off" the alpha of an unlit light (0.14).
 * Text "warnFlash": false: no flash over the warning limit (a tile that turns red itself).
 * Text "showWhen": "abnormal" (or "abnormal:oil" / "abnormal:coolant" on a plain label): empty while that temperature is
 *   normal and the setting "smartTemps" is on; temperature values take their band's colour, outside blue at 3 C and
 *   under (smart_temps.js).
 * Text "showWhen": "media" / "!media" (something with a title is playing, HmiMediaState, or not) and "mapUp" / "!mapUp"
 *   (the Waze map shows inside the theme), "gBall" / "!gBall" (0.34.0: the setting gBall, sport / always / never, and the
 *   drive mode; 0.36.0 sportplus, the default: SPORT and SPORT+ but not SPORT INDIVIDUAL; shared/g_ball.js): empty otherwise, without a rebuild. "cold" / "!cold" and "fullLoad" / "!fullLoad"
 *   (0.34.0 HUD Auto, any widget: the oil or the gearbox still cold; a full-throttle stab now or under 6 s ago: hud_auto.js
 *   autoState, _autoNow). Text "ellipsis": true: a text wider than
 *   the box is cut to fit, ending in "..."; with "fit" too, only after the smallest fit font is still too wide (a long
 *   Check Control name shows whole in a smaller font first). Text "dropTail": " · " (0.30.0): a text wider than the box
 *   in its own font loses its last part after that separator, then the next, never the first (HUD Daily's arrival:
 *   "ARRIVE 10:13 AM · 11 H 05 · 1050 KM" shows "ARRIVE 10:13 AM · 11 H 05"); before "fit" and "ellipsis".
 * Switch-off guard (vehicle_state.js): no new layer while BMW's vehicle state is off / switching on / off, the layers
 *   dropped at 12 or 5 and under, built again when the car is on.
 * HUD holiday colours (shared/hud_holiday.js, the "holiday" setting on the HUD target): the theme's accents in the holiday's
 *   colours, Christmas lights as a string of bulbs, and {{greeting}} (MERRY CHRISTMAS, ...) only while the car stands.
 *   garland   image layer(s), never written in a layout: the holiday light string (shared/garland.js, Nov 13 2026). While the
 *             "holiday" setting picks a holiday (holidays.js, either app) every layout gets one at rebuild time, as the
 *             demo's DEMO tag: glowing C9 bulbs on a thin wire (colours: hud_holiday.js garland()) hung in swags under the
 *             hood line on the cluster, along the top of the visible window on the HUD (tiny "fairy lights" in the strip
 *             above a shift bar that fills the top), kept off every widget, the camera notch ("cameraNotch") and BMW's own
 *             HUD area; split round what is in the way, smaller bulbs where the top is tight, none without room. Not on
 *             the calibration layouts nor a theme with its own holiday art (Ribbon). Each stretch is its own image layer
 *             ("own"), all on the first connection with room for them; past 28 layers in all they share one. Drawn on the
 *             CPU once; while the car stands (under 3 km/h) a few bulbs dim for a moment (at most 4 redraws a second, only
 *             those bulbs' rects sent), moving nothing changes. The rebuild log line "holiday lights" gives its boxes.
 * Text "colorBy": "verdict" colours it by the last shift's grade. Text "near": ["speed" | "rpm", i] turns it
 * "nearColor" (fg) while scale label i is the one nearest the value (BMW lights up the label by the needle).
 *
 * rpm is smoothed (a 120 ms filter, and the readout moves in 50 rpm steps only when it changes by 40 or
 * more), so idle wobble doesn't show, as on BMW's own tach. Shift scoring uses the raw rpm.
 * Boost: FES displayBoostPressure while it's valid, else (app.json config.dme) the engine unit over
 * read-only UDS, absolute pressure minus outside air pressure, as cauliflowermossgrape's car_vitals does.
 *
 * Text tokens: {{speed}} {{u:speed}} {{oil}} {{coolant}} {{boost}} {{u:boost}} {{rpm}}
 * {{gear}} (P / R / N, D3 / S3 / M3 by the shifter programme, or just 3 when the selector position is unknown), {{gearnum}} (3, or P / R / N)
 * {{spd:<i>}} (speed scale label i of SPEED_SCALE: 0..200 mph, 0..320 km/h) {{range}} {{u:distLc}} (mi, km) {{u:dist}} (MI, KM) {{ambient}} (outside, signed: +75) {{u:speedLc}} (mph, km/h) {{speed2}} {{u:speed2Lc}} {{u:speed2}} (the speed in the other unit) {{mediaTitle}} {{mediaArtist}} {{mediaElapsed}} {{mediaLeft}} (now playing, HmiMediaState; empty without) {{ampmLc}} (am, pm) {{torque}} {{u:torque}} (lb-ft, Nm) {{torquePct}} {{powerPct}} (% of config.engine's peak) {{boostHi}} {{boostMid}}
 * (gauge labels for 1.4 / 0.7 bar in the display unit) {{stage}} (P R N, D / S / M by the shifter programme) {{gearInD}} (gear number while in D) {{mode}} (COMFORT, SPORT, SPORT PLUS, SPORT INDIVIDUAL, ECO PRO, ...)
 * {{modeS}} (0.36.0, the same short for a narrow slot: SPORT+, SPORT IND, COMFORT+, COMFORT IND, ECO PRO+, ECO PRO IND, ADAPTIVE)
 * {{temp:<deg C>}} (that temperature in the display unit, °F rounded to 10, for gauge labels) {{setup:engine|chassis|steering|gearbox}} (what that part is set to in the drive mode now)
 * {{time}} {{ampm}} (the car's local time, ctx.clock: shared/car_clock.js; "--:--" and no AM / PM while it is not known) {{u:temp}} (°F / °C) {{gLat}} {{gLong}} (g, 2 decimals) {{gSide}} ("0.42 L", "0.42 R")
 * {{gFwd}} ("0.31 ACC", "0.31 BRK") {{gBest}} (the most g this drive) {{gMax}} (the G-meter's range, "1.2") {{signal:<car.data() key>}} (raw, 1 decimal).
 * {{gBall:lat}} {{gBall:acc}} {{gBall:brk}} {{gBall:corner}} (0.34.0, Track's G-ball box: this drive's peaks and the last corner, Russian lines;
 * empty without shared/g_ball.js and on the HUD).
 * Redline (shift_score.js): {{rpm10}} (rpm to 10) {{shiftAt}} {{lastShift}} {{lastGears}} (4 > 5)
 * {{verdict}} {{shiftPrompt}} (SHIFT at the shift point) {{coldNote}} (only while the oil is cold).
 * Units follow the "units" setting: us = mph, °F, psi; metric = km/h, °C, bar.
 * {{intake}} (intake air, from the engine unit: app.json config.dme.intake) {{boostPeak}} (the highest boost since the last
 * 0-60 or 0-100 run started) {{avgSpeed}} (average moving speed this drive, from its first minute; THIS TRIP: _trip)
 * {{run}} (the running clock of the units' kind, 0-60mph on us, else 0-100, 1 decimal, else its last time, 2 decimals,
 * else 0.00) {{runBest}} (the quickest 'ok' of every drive mode bucket, else the old timer's best, else -.--)
 * {{runState}} (READY / GO / DONE) {{runLabel}} (0-60 MPH, 0-100 KM/H) {{runCard}} (the HUD's line for a run just timed:
 * "0-100 4.93 · NEW BEST", '' without one): 0.31.0, ctx.runs, the process's one timer (shared/runs.js, main.js makes it;
 * null: 0.00, -.--, empty). "showWhen" "runCard" / "!runCard": a text shown only while the card shows (CARD_MS after a
 * run) / only while it does not; "runTone": true on a text: the literal green of a new best (VERDICT SPOT ON) while its
 * card says NEW BEST. The cluster's card is the warnings box's own note (bmw_alerts.js own, behind BMW's and the demos',
 * before the tyres': _runNote), its amber box's u_line and u_head green for a new best, for any other run the theme's
 * line and a neutral light grey header (RUN_HEAD: the head role is amber in Track, as BMW's warnings are, and green in
 * Retro, as a new best is), its literal colours again after (_alertTone). {{warm}}: WARMING UP while the oil is under 80 C, then
 * ENGINE WARM. {{autoLine}} (0.34.0 HUD Auto, hud_auto.js autoState): the run just timed ({{runCard}}'s words), else the
 * cluster's tyre card as "TYRE FL 2.1/2.5" (psi: "TYRE FL 30/36"), else ENGINE WARM for 5 s once a drive after a cold start.
 * 0.27.0's readouts (sensors.js, a readout slot or the token; '--' without a value, plausible numbers on demo data):
 * {{gearboxOil}} {{rearAxleTemp}} {{chargeAirTemp}} {{exhaustTemp}} {{radiatorOutTemp}} (temperature unit), {{oilPressure}}
 * {{fuelRail}} {{brakePressure}} {{boostTarget}} (pressure unit), {{rearTorque}} (Nm / lb-ft), {{xdriveClutchLoad}} {{awdSplit}}
 * (%), {{revLimit}} (rpm), {{batteryVoltage}} (V), {{oilLevel}} (litres above the minimum), {{ignitionTiming}} {{knockRetard}}
 * (deg), {{lambda}}: read from the car's units only while shown (_startDme, kit/dids.js DidPoller), or the head unit's own.
 * {{speed}} / {{speed2}} paint at each of the car's samples (_speedNow, _speedHold, speedLead), not on the tick.
 * {{badge}}: the model picked on the Badge tab (badges.js), "BMW X3 M40i" with the lettering on, '' for none.
 * Warnings: a text showing oil, coolant or boost (a {{oil}} / {{coolant}} / {{boost}} token, or a readout slot with that
 * sensor) flashes in the shift red while the value is over "warnOil" / "warnCoolant" (C) / "warnBoost" (bar); 0 = off.
 * Shift-light test (testShift(), the page's Alerts tab): for about 4 s the rpm every widget sees climbs from 1500 to just
 * past the shift point and holds there; only while the car stands. Shift scoring keeps the car's own rpm.
 * 0.30.0 (Track): {{warmLine}} the warm-up line in the bottom strip while the engine is cold ("WARM-UP · OIL 54° · GEARBOX
 * 22°", then "WARM" once; smart_temps.js warmLine, a widget's "warmFrom" asks for the gearbox oil and draws the line in
 * the oil number's colour while it warms, smart_temps.js warmRole: blue, from 60 C the warming yellow, with
 * "smartTemps" on); a hot gearbox, rear axle drive or charge air red in its cell (smart_temps.js HOT, SLOT_ZONES's hi);
 * the cold shift point from the engine's own limit where the car gives one (shift_score.js EngineMax,
 * <data>/engine_max.json). {{mapHead}} the map window's head: "ARRIVE 18:42 · 23 MIN · 12 KM" while a route runs and
 * the car says when it arrives (nav.js eta: finalDestinationInfo, the hour checked against _localOffset()), else "MAP";
 * {{eta}} the same for the HUD ('' without a route; Daily 480x240 shows as many of its parts as fit, "dropTail", so the
 * arrival keeps its ARRIVE and its hour is never cut). "mapNight" (Cluster: Map at night, 100 / 80 / 60 %): a
 * layout's map window gets a black fill under its frame, over the hosted map (map_dim, _rebuildInner), whose alpha is
 * 1 - pct / 100 at night by the same sun as the night colours (_mapNight; whatever "nightDim" says) and 0 by day, set by
 * the minute timer without a rebuild (_mapDimTick); none at 100 %. Each tyre's pressure ("tyreTone": the corner) amber
 * or red by how far it is under BMW's own target (TPMS statusTargetTyrePressure, tyres.js), and once a drive a card in
 * the warnings box for a real loss (bmw_alerts.js own, behind BMW's and the demos').
 * Play demo (demo_script.js, the page's button): a scripted one-minute drive on the real HUD / cluster with a DEMO tag,
 * only while the car stands; it stops past 5 km/h of the car's own speed. this.car is its stand-in for the kit's Car.
 * Show BMW warnings (alerts_demo.js, the page's second demo button, the cluster only): about a minute of BMW's warnings
 * as the theme draws them, behind any real one, with the DEMO tag lit; only parked (the real car's lever in P, under
 * 3 km/h) and only while the cluster shows it (_alertsDemoWhy: the theme up and ours on the display, the alert block,
 * the DEMO tag on the cluster). One demo at a time: each stops the other (alertsDemoBlocked, playAlertsDemo,
 * stopAlertsDemo, alertsDemoPlaying...).
 * Speed cameras (0.33.0, shared/cams_show.js, this.cams: main.js sets it on both engines): the cluster's warnings box
 * gets the camera last (alerts.cam: after BMW's, the demos', the run card and the tyres'; also with «Предупреждения BMW
 * внутри темы» off; never in P or with the DEMO tag): its amber box's u_line / u_head a grey (the theme's line when it is
 * grey, else CAM_LINE: Retro's line is amber, Sport's cyan) and RUN_HEAD while under the limit, the literal amber over
 * it, the red box well over; at night the grey ones and the amber x NIGHT_DIM as the theme's own (a camera stays up for
 * minutes: a section, a zone; BMW's short warnings and the red box keep their light); the bar along its bottom (BOX u_bar
 * on both boxes, "camBox": sent only when it changes, 0 for any other note); the limit's sign inside the title's own
 * picture (cam_draw.js signInto: no widget, no layer more; its disc dims at night only where the title's colour does). The tyres' card waits only for a camera ahead
 * (alerts.camAhead()). {{mapHead}} says the camera while one is up (Track's map window). The HUD engine draws it in its
 * directions window (_navUpdate, cam_draw.js pill) only while the cameras' route is 'own' (Maps on cluster's HUD card
 * draws it otherwise): a turn closer than 300 m first, then a camera ahead within 300 m, then a turn, then the camera;
 * camsCanShow() tells cams_show.js whether that window is up. «Показать на приборке» (this.camsDemo: alerts_demo.js with
 * the cameras' steps, the cluster only; playCamsDemo, stopCamsDemo, camsDemoBlocked...): as BMW's show, but its own
 * switch («Камеры: предупреждать», 'camsOff') and «Показывать на» ('notCluster') instead of BMW's; one demo of the three
 * at a time. A change of a cams* setting rebuilds nothing.
 * Night colours (Cluster Themes "nightDim" on Auto): after sunset (sun.js, at _sunPlace(): the middle of the car's time zone,
 * car_clock.js place(); none while no time is known: day) a layout's own theme is built with its whites and greys at 60 %;
 * the minute timer rebuilds at sunset and sunrise.
 *
 * Boost is a PUSH signal, not a diagnostic poll: tracing cauliflowermossgrape's
 * car_vitals showed its boost reading is de.bmw.infotainment.drivingexcitement.FES /
 * statusSwitchDriveDynamicSport2.displayBoostPressure, factor 0.01, offset 0,
 * invalid 255. car_vitals itself treats that field as unreliable on some cars, so
 * whether this X3 fills it is checked on the first drive. Reported here in bar.
 *
 * Never throws out of a timer or event: the kit turns an uncaught exception into an
 * app exit, and on the car a second unexpected exit uninstalls the app.
 */
const fs = require('fs');
const path = require('path');
const sensors = require('./sensors');
const { ClusterRender, DEFAULT_PATH } = require('./cluster_render_client.js');
const Layouts = require('./layouts');
const hudFit = require('./hud_fit');               // a layout for the HUD's real size (the F-series 480x240 HUD)
const { THEMES, M_STRIPE, LIGHTS, VERDICT, color } = require('./hud_themes');
// the run card's header strip for a run that is no new best: light (the ink head text reads on it), never the warnings'
// amber nor the record's green, in every theme
const RUN_HEAD = [226, 228, 232, 255];
const CAM_LINE = [190, 196, 206, 255];      // a camera under the limit: the frame and bar where the theme's line is no grey
const ShiftScore = require('./shift_score');
const visible = require('./visible');
const sun = require('./sun');
const hudText = require('./hud_text');            // per target: this.text = hudText.of(this.target)
const { paintIcon } = require('./icons');
const shaders = require('./shaders');
const calibration = require('./calibration');
const Car = require('./kit/car');
const Waze = require('./waze');
const Screen = require('./screen');
const badges = require('./badges');
const holidays = require('./holidays');
const VehicleState = require('./vehicle_state');    // the switch-off guard: no new layer while the car switches off
const ShiftCue = require('./shift_cue');            // the count-in shift lights (setting "shiftCue")
const smartTemps = require('./smart_temps');        // "showWhen": "abnormal", temperature colours, slot bumping
const hudHoliday = require('./hud_holiday');
const DemoShow = require('./demo_script');
const Garland = require('./garland');               // the holiday light string (widget type "garland")
const BmwAlerts = require('./bmw_alerts');          // BMW's Check Control messages and collision warnings as the theme's notifications
const AlertsDemo = require('./alerts_demo');        // "Show BMW warnings": the cluster's notifications, scripted, while parked
const CAMS_SHOW_MS = 27000;                         // 0.33.0: «Показать на приборке», the cameras' five steps (cams_show.js demoNotes)
const CAM_BAR_MS = 250;                             // 0.33.0: the box's camera bar (u_bar) sent at most this often
let camDraw = null;                                 // 0.33.0: shared/cam_draw.js, loaded with the first camera
function camDrawMod() { if (camDraw === null) { try { camDraw = require('./cam_draw'); } catch (e) { camDraw = false; } } return camDraw || null; }
let gBallMod = null;                                // 0.34.0: shared/g_ball.js (Track's G-ball: corners, the box's words), loaded with the first use
function gBallLib() { if (gBallMod === null) { try { gBallMod = require('./g_ball'); } catch (e) { gBallMod = false; } } return gBallMod || null; }
let hudAuto = null;                                 // 0.34.0 HUD Auto: shared/hud_auto.js (the smart HUD, the Auto layout), loaded at first use
function hudAutoMod() { if (hudAuto === null) { try { hudAuto = require('./hud_auto'); } catch (e) { hudAuto = false; } } return hudAuto || null; }
const tyres = require('./tyres');                   // 0.30.0: the tyres against BMW's target (colours, the morning card)
const DEMO_AMBER = [255, 176, 40];      // the DEMO tag's colour
const CAL_LAYOUTS = { grid: true, wincal: true, mapcal: true };
// 0.36.0: the calibration pictures each display has. They are not in app.json's hudLayout options (no row in the kit's
// list or BMW's: only «О приложении › Разработчик › Калибровка» sets them), yet a good value of hudLayout here; their names
const CAL_OF = { panel: ['grid', 'mapcal'], hud: ['grid', 'wincal'] };
const CAL_NAMES = { grid: 'Calibration grid', mapcal: 'Map calibration', wincal: 'Window calibration' };
const CAL_DROP_KMH = 5;                  // 0.36.0: a calibration layout is dropped at this speed (the car's own) or more
// sharing the HUD with other kit apps (Redline, issue #4): kit/runtime/hud_claim.js, from cauliflowermossgrape's kit
// (MIT). The HUD engine is a "standing" app, like Cluster functions: it gives way while another app holds a fresh
// claim, and says it is on so that app hands the HUD back at the car's switch-off. The claim id is still HUD
// Widgets' (the app the HUD engine was before Cat Clusters); it only names our files in /dev/shm/mgu-hud.
const { HudClaim } = require('./kit/hud_claim');
const CLAIM_ID = 'idrive_hud_widgets';
const CLAIM_MS = 1000;

const BOOST_SCALE = { factor: 0.01, offset: 0, invalid: 255 }; // see header comment
// the widget types drawn as pixels (image layers, packed into sheets unless "own": true); the rest are shaders
const IMAGE_TYPES = { text: true, scale: true, stripe: true, badge: true, gridlabels: true, icon: true, swatchimg: true, nav: true, garland: true };
const STATUS_ASK_MS = 2000;      // after a rebuild: ask cluster-render for its own status text
// an image layer is "stalled" until its first pixels reach cluster-render, which after a rebuild takes a second or two
// through the upload budget: normal. Only one still stalled this long is logged as a problem (and its recovery)
const STALL_WARN_MS = 5000;
const LAYER_BUDGET = 8;          // cluster-render's limit per client connection (CompositorLimits.per_client; confirmed on the car Nov 5 2026)
const NAV_PIC = [200, 76];       // the nav widget's picture, whatever its box (hud_nav.js NW x NH)
const MAX_CONN = 4;              // connections a layout may ask for ("conn"): 4 x 8 layers an engine (the service takes 96 in all)
// The map (Waze on Cluster, 1088x480) where "start panel" put it on the panel, BMW's own map view (the calibration
// theme's window): the themes' windows were drawn around it, so a hosted map shows that same part, 1:1 where it fits.
const MAP_SLOT = [416, 120, 1088, 480];
// A low window (Track's 678x288: 1:1 it cut the car, the phone's arrow at about y 322..375 of the frame, Dec 2026 photo
// of an F40 with Google Maps over CarPlay) shows the frame's lower part at MAP_SMALL_K instead: as wide as the window's
// shape needs, centred across the frame, the car at MAP_CAR_AT of its height. Track: 864x367 at 112,75 (0.28.0).
const MAP_SMALL_K = 0.785;       // window px per frame px (labels 21 % smaller, 27 % more road each way)
const MAP_CAR_Y = 350;           // the phone's own arrow (the car) in the 1088x480 frame: y (x is about the middle, 535)
const MAP_CAR_AT = 0.75;         // ... at this much of the part's height
const PIXEL_BYTES = 16 * 1024 * 1024;   // cluster-render's pixel memory for every app's images together (CompositorLimits.pixel_bytes)
const SHEET_AREA_FRAC = 4;       // the first sheet size limit: 1/4 of the target area (see the header)
const TICK_MS = 50;              // 20 Hz: shift bar and gauges
const TEXT_MS = 200;             // text re-draws at most 5 times a second (what BMW's own readouts do)
const TEXT_CHECK_MS = 100;       // an unchanged text is resolved again this often, not on every 50 ms tick
// The speed readouts (Dec 2026, 0.27.0: BMW's own HUD showed the speed sooner than our cluster): painted as each of the
// car's speed samples arrives (_speedNow), not on the next tick, at most SPEED_TEXT_MS apart whatever the layout's "rate"
// says (the car sends about every 100 ms); SPEED_SLOW_MS for a big number (a change over SPEED_BIG_BYTES) while
// cluster-render's upload cap is under BUDGET_LOW_KB. A whole number turning back needs SPEED_REVERSE_KMH past the half,
// or SPEED_REVERSE_MS held (_speedHold: no flicker between 59 and 60 at a steady 59.5, no lag while speeding up or braking).
const SPEED_TEXT_MS = 90, SPEED_SLOW_MS = 200, BUDGET_LOW_KB = 3000, SPEED_BIG_BYTES = 65536;
const SPEED_REVERSE_KMH = 0.3, SPEED_REVERSE_MS = 1000;
// the lead (speedLead): ms ahead, |a| band in m/s^2, from km/h, at most km/h either way, only while the car's samples are
// this far apart (median) and the last one this fresh. SPEED_LEAD_MS 0: OFF (Dec 14 2026). Switched on at 100 ms the
// number went back while speeding up (a gear change drops the slope under the band: 91 -> 89 with the car still
// faster) and stood 1 km/h over the car's top speed after a sudden lift; to be decided from a car's log ("signals, last
// minute while moving": how often the speed really comes) and with a lead that fades out, never one that snaps off.
const SPEED_LEAD_MS = 0, SPEED_LEAD_MIN_A = 1.5, SPEED_LEAD_MAX_A = 12, SPEED_LEAD_MIN_KMH = 10, SPEED_LEAD_MAX_KMH = 2;
const SPEED_LEAD_SLOW_GAP_MS = 70, SPEED_LEAD_MAX_AGE_MS = 300;
const TARGET_SIZES = { hud: [800, 480], panel: [1920, 720] };
const MODE_KEY = { comfort: 'inComfort', sport: 'inSport', eco: 'inEco' };
// 0.36.0: SPORT INDIVIDUAL's own theme (the cluster's c_inSportInd), "same": SPORT's (_chosenName)
const SPORT_IND_KEY = 'inSportInd';
// the settings that pick what shows: a change of one picks again (a calibration dropped on the move may show again)
const LAYOUT_KEYS = ['hudLayout', 'on', 'byMode', 'inComfort', 'inSport', 'inSportInd', 'inEco', 'inHybrid', 'inElectric'];
// a plug-in hybrid's eDrive mode (issue #31; the idea from FDX100's KurdBimmer Themes): its own theme when the driver
// picked one ("In Hybrid" / "In Electric", Cluster Themes), else the drive mode's
const PHEV_KEY = { hybrid: 'inHybrid', electric: 'inElectric' };
const TYRE_CORNERS = ['FL', 'FR', 'RL', 'RR'];
// the HUD's place (the page's Position tab): settings that move / scale the layers already there, no rebuild
const PLACE_KEYS = ['hudX', 'hudY', 'hudScale'];
// settings that only change what a text shows (the next tick paints it), no rebuild
const LIVE_KEYS = ['warnOil', 'warnCoolant', 'warnBoost', 'badge', 'badgeBMW', 'gFlipLat', 'gFlipLong', 'gRange', 'gTrail', 'engineNm', 'engineKw'];
// g (after cauliflowermossgrape's G-Force, MIT, idea only): a sample over G_BAD is a bad reading, not a corner;
// the rest are averaged over G_AVG_MS so kerbs and potholes don't throw the dot about
const G_BAD = 3;
const G_AVG_MS = 150;
// the G-meter's grip envelope: G_SECTORS directions, a reading also lifts the G_SPREAD sectors either side of it
// (by the cosine), so the outline closes up between nearby readings; the trail holds G_TRAIL points
const G_SECTORS = 48, G_SPREAD = 3, G_TRAIL = 16;
const G_ENV_TEX = 64;                   // the envelope asset's width (R8, 64 x 1; sectors in texels 0..47)
// warnings (page.js Alerts): a readout of oil / coolant / boost over its limit flashes in the shift red
const WARN = { oil: 'warnOil', coolant: 'warnCoolant', boost: 'warnBoost' };
const WARN_FLASH_MS = 300;
// a tile's bar (the Dyno theme's "tiles") per sensor (sensors.js id): the raw reading (hud _raw) between min and
// max, "z" for a zoned bar (blue, dark blue, red past u_at); a sensor not here has no bar. rpm runs to the bar max.
const TILE_BAR = {
    rpm: { raw: 'rpm', min: 0, max: 'rpm', z: 1 }, speed: { raw: 'speed', min: 0, max: 260 },
    boost: { raw: 'boost', min: 0, max: 1.6, z: 1 }, torque: { raw: 'torquePct', min: 0, max: 100, z: 1 },
    power: { raw: 'powerPct', min: 0, max: 100, z: 1 }, torquePct: { raw: 'torquePct', min: 0, max: 100, z: 1 },
    powerPct: { raw: 'powerPct', min: 0, max: 100, z: 1 }, oil: { raw: 'oil', min: 40, max: 150, z: 1 },
    coolant: { raw: 'coolant', min: 40, max: 130, z: 1 }, intake: { raw: 'intake', min: 0, max: 80, z: 1 },
    ambient: { raw: 'ambient', min: -20, max: 45 }, gLat: { raw: 'gLat', min: 0, max: 1.2, z: 1, abs: true },
    gLong: { raw: 'gLong', min: 0, max: 1.2, z: 1, abs: true }, fuel: { raw: 'fuel', min: 0, max: 1 },
    range: { raw: 'range', min: 0, max: 700 }, hvSoc: { raw: 'hvSoc', min: 0, max: 100 },
    // 0.27.0's readouts (sensors.js POLL, _sensor)
    gearboxOil: { raw: 'gearboxOil', min: 40, max: 130, z: 1 }, rearAxleTemp: { raw: 'rearAxleTemp', min: 20, max: 120, z: 1 },
    chargeAirTemp: { raw: 'chargeAirTemp', min: 0, max: 80, z: 1 }, exhaustTemp: { raw: 'exhaustTemp', min: 200, max: 1000, z: 1 },
    radiatorOutTemp: { raw: 'radiatorOutTemp', min: 20, max: 110 }, oilPressure: { raw: 'oilPressure', min: 0, max: 6 },
    oilLevel: { raw: 'oilLevel', min: 0, max: 1.5 }, batteryVoltage: { raw: 'batteryVoltage', min: 11, max: 15 },
    boostTarget: { raw: 'boostTarget', min: 0, max: 1.6 }, ignitionTiming: { raw: 'ignitionTiming', min: 0, max: 40 },
    knockRetard: { raw: 'knockRetard', min: 0, max: 6, z: 1 }, revLimit: { raw: 'revLimit', min: 3000, max: 7000 },
    fuelRail: { raw: 'fuelRail', min: 0, max: 350 }, lambda: { raw: 'lambda', min: 0.7, max: 1.3 },
    brakePressure: { raw: 'brakePressure', min: 0, max: 150 }, rearTorque: { raw: 'rearTorque', min: 0, max: 1500, z: 1 },
    xdriveClutchLoad: { raw: 'xdriveClutchLoad', min: 0, max: 100, z: 1 }, awdSplit: { raw: 'awdSplit', min: 0, max: 50 },
};
// a cell's bar coloured for the sensor its slot shows now (a meter with "zones": "sensor", Track's cells; Dec 14 2026):
// its colours below lo / up to hi / past hi, lo and hi in the sensor's own units (C, bar) on TILE_BAR's min..max, hi the
// warning setting where there is one and it is on. A sensor not here: one plain colour, so a normal reading of another
// sensor (14.3 V, an allowed 6,500 rpm, 5 bar of oil pressure, 13 % of xDrive clutch load) is never red nor "cold" blue.
// Before, the colours and where they changed stayed those of the cell's default sensor.
const SLOT_ZONES = {
    oil: { c: [VERDICT.COLD, 'fg', 'hot'], lo: 80, hi: 130, warn: 'warnOil' },
    coolant: { c: [VERDICT.COLD, 'fg', 'hot'], lo: 60, hi: 115, warn: 'warnCoolant' },
    boost: { c: ['fg', 'head', 'hot'], lo: 0.96, hi: 1.44, warn: 'warnBoost' },
    intake: { c: ['fg', 'fg', 'hot'], lo: 60, hi: 60 },
    // 0.30.0: the warm-up line's and the hot cells' limits (smart_temps.js WARM, HOT): bar and number change together
    chargeAirTemp: { c: ['fg', 'fg', 'hot'], lo: 60, hi: smartTemps.HOT.chargeAirTemp },
    gearboxOil: { c: [VERDICT.COLD, 'fg', 'hot'], lo: smartTemps.WARM.gearboxOil, hi: smartTemps.HOT.gearboxOil },
    rearAxleTemp: { c: [VERDICT.COLD, 'fg', 'hot'], lo: 40, hi: smartTemps.HOT.rearAxleTemp },
};
// 0.27.0's readouts: how each value is written ('temp' whole degrees in the temperature unit, 'bar1' / 'bar0' bar with 1 / 0
// decimals or whole psi, 'boost' as {{boost}}, 'nm' whole Nm or lb-ft by the units, 'int', 'f1', 'f2' decimals), and
// how long a value from the diagnostics stays good (ms; the head unit's own as noted at _sensor)
const SENS_FMT = {
    gearboxOil: 'temp', rearAxleTemp: 'temp', chargeAirTemp: 'temp', exhaustTemp: 'temp', radiatorOutTemp: 'temp',
    oilPressure: 'bar1', fuelRail: 'bar0', brakePressure: 'bar0', boostTarget: 'boost', rearTorque: 'nm', xdriveClutchLoad: 'int',
    awdSplit: 'int', revLimit: 'int', batteryVoltage: 'f1', oilLevel: 'f1', ignitionTiming: 'f1', knockRetard: 'f1', lambda: 'f2',
};
const SENS_IDS = Object.keys(SENS_FMT);
const SENS_RE = new RegExp('\\b(' + SENS_IDS.join('|') + ')\\b', 'g');   // _setNeeds: which of them a layout shows
const BDS_FRESH_MS = 30000;      // BasicDataSet's gearbox oil / split: kept this long after the last value
const BDS_SPLIT_OK = { 2: true, 10: true, SIGNALWERT_IST_GUELTIG: true, SIGNALWERT_IST_GUELTIG__REKALIBRIERUNGSBEDARF: true };
const TILE_MAX = 14;       // half a flash: red, then the normal colour
// widgets that show the shift cue (the reaction time is learned only while one of them is drawn)
const MVIEW_RPM = 8000;            // the M view theme's rev scale: 0..8
const MVIEW_SPEED = { us: 200, metric: 330 };
const VDASH_RPM = 8000;            // the Vector theme's rev counter: 0..8
const MEDIA_IF = 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState';   // the head unit's now playing (front)
const MEDIA_TYPES = { 1: 'ARTIST', 2: 'ALBUM', 3: 'TITLE' };
// CarPlay's player (its own item: the song's title, artist, album): HmiMediaState carries only the artist and the album
// for CarPlay. currentItemMetadata is a list of { key, value }, key a number or a name, value a union ({ stringValue })
const MEDIA_PLAYER_IF = 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer';
const MEDIA_KEYS = { 3: 'TITLE', 5: 'ARTIST', 7: 'ALBUM' };
// what the head unit says when nothing plays (English and Russian menus): no track
const MEDIA_NONE = /^(no (active )?entertainment source|no media( playing| source)?|no source|no device connected|нет (активного |доступного )?(источника|устройства)( развлечений)?|источник не (выбран|подключ[её]н))$/i;
/** A song's text for the baked fonts (0.30.0: "Đorđe Balašević" was "ore Balasevic"): its letters KEPT, with their
 *  marks: printable ASCII, Latin-1 and Latin Extended-A, the Serbian digraphs (\u01c4-\u01cc), Romanian's comma
 *  letters, Cyrillic \u0400-\u045f and \u0490 \u0491 (Serbian, Russian, Ukrainian, Belarusian, Macedonian). A letter a
 *  font has no glyph for is folded where it is drawn (shared/hud_text.js fold: Ł to L, Cyrillic to Serbian Latin on the
 *  Barlow fonts), never left out. NFC joins a letter and its mark where ICU is there; a mark still on its own (no ICU on
 *  the car's Node) goes and its letter stays. Curly quotes and dashes made plain. Any other letter is never dropped
 *  either: its base letter where it has one (NFKD less the marks: ơ to o, ỹ to y, a fullwidth A to A), else kept as it
 *  is (ə, Greek, Arabic, CJK...: fold draws "?"); only emoji, symbols and control characters are left out. */
const MEDIA_KEEP = /^[\x20-\x7e\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u017f\u01c4-\u01cc\u0218-\u021b\u0400-\u045f\u0490\u0491]$/;
// letters of scripts with no case (Hebrew, Arabic, the Indic scripts, Thai, Lao, Georgian, Hangul, kana, CJK): kept
const MEDIA_CASELESS = /^[\u0590-\u08ff\u0900-\u0dff\u0e00-\u0eff\u10a0-\u10ff\u1100-\u11ff\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]$/;
/** One character (a code point) of a song's text as mediaText keeps it: itself, its base letter(s), or '' (see above). */
function mediaChar(ch) {
    if (MEDIA_KEEP.test(ch)) return ch;
    const cp = ch.codePointAt(0);
    const letter = ch.toLowerCase() !== ch.toUpperCase() || MEDIA_CASELESS.test(ch) || (cp >= 0x1d400 && cp <= 0x1d7ff);   // or a styled one
    if (!letter) return '';                                   // an emoji, a symbol (™ too), a control character
    let b = '';
    try { b = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, ''); } catch (e) { b = ''; }
    if (b && b !== ch && Array.from(b).every((c) => MEDIA_KEEP.test(c))) return b;
    return ch;                                                // a letter with no base of ours: drawn as "?"
}
function mediaText(v) {
    let t = String(v === undefined || v === null ? '' : v);
    try { t = t.normalize('NFC'); } catch (e) { /* no ICU: the marks go below, their letters stay */ }
    t = t.replace(/[\u0300-\u036f]/g, '');
    t = t.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d\u00ab\u00bb]/g, '"').replace(/\u00d7/g, 'x')
        .replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/\s+/g, ' ');
    let out = '';
    for (const ch of t) out += mediaChar(ch);
    return out.replace(/\s+/g, ' ').trim();
}
/** A player's current item (MediaPlayer currentItemMetadata) as { title, artist, album, keys }; null without a list. */
function mediaItem(v) {
    const list = Array.isArray(v) ? v : v && Array.isArray(v.metadata) ? v.metadata : null;
    if (!list) return null;
    const out = { title: '', artist: '', album: '', keys: [] };
    const str = (x, d) => {
        if (typeof x === 'string') return x;
        if (!x || typeof x !== 'object' || d > 2 || ArrayBuffer.isView(x)) return '';
        if (typeof x.stringValue === 'string') return x.stringValue;
        for (const k of Object.keys(x)) { const t = str(x[k], d + 1); if (t) return t; }
        return '';
    };
    list.forEach((e) => {
        if (!e || typeof e !== 'object' || e.key === undefined) return;
        let k = e.key;
        if (k && typeof k === 'object') k = k.name !== undefined ? k.name : k.value;
        const name = MEDIA_KEYS[k] || String(k).toUpperCase();
        if (out.keys.length < 12) out.keys.push(String(k));
        const f = name.toLowerCase();
        if ((f === 'title' || f === 'artist' || f === 'album') && !out[f]) out[f] = str(e.value, 0);
    });
    return out;
}
/**
 * The speed shown a little ahead of the car's last sample while it speeds up or brakes hard: a x SPEED_LEAD_MS in km/h to
 * add, a the slope of the samples themselves (car.js speedInfo: no accelerometer bias, no road slope in it), so its error
 * is at most the change of a within SPEED_LEAD_MS and never adds up (each sample starts again). 0 (none) unless: the
 * car's own samples (the caller leaves demo data out), SPEED_LEAD_MIN_KMH or more, not in reverse, the last sample at
 * most SPEED_LEAD_MAX_AGE_MS old, the car sending slowly (median gap SPEED_LEAD_SLOW_GAP_MS or more: a car that sends
 * 40 times a second needs none), |a| from SPEED_LEAD_MIN_A to SPEED_LEAD_MAX_A m/s^2 (more is a bad reading). At most
 * SPEED_LEAD_MAX_KMH either way, never below 0 km/h. info: { v, age, a (km/h per s), gapMs }; ms: how far ahead
 * (SPEED_LEAD_MS when left out: 0, off for now, see there).
 */
function speedLead(info, reverse, ms) {
    const ahead = ms === undefined ? SPEED_LEAD_MS : ms;
    if (!(ahead > 0)) return 0;
    if (!info || reverse || !isNum(info.v) || !isNum(info.a) || !isNum(info.gapMs) || !isNum(info.age)) return 0;
    if (info.v < SPEED_LEAD_MIN_KMH || info.age > SPEED_LEAD_MAX_AGE_MS || info.gapMs < SPEED_LEAD_SLOW_GAP_MS) return 0;
    const ms2 = Math.abs(info.a) / 3.6;
    if (ms2 < SPEED_LEAD_MIN_A || ms2 > SPEED_LEAD_MAX_A) return 0;
    const lead = Math.max(-SPEED_LEAD_MAX_KMH, Math.min(SPEED_LEAD_MAX_KMH, info.a * ahead / 1000));
    return Math.max(-info.v, lead);
}
/** Seconds as m:ss. */
function clockOf(sec) { const t = Math.max(0, Math.floor(sec)); return Math.floor(t / 60) + ':' + ('0' + (t % 60)).slice(-2); }   // its speed scale: 0..200 mph by 20, 0..330 km/h by 30 (linear)
const ROAD_DASH_M = 12;            // the Sport road: metres per dash and gap (shaders.js sdash u_road)
const CUE_TYPES = { lights: true, shiftbar: true, revbar: true, revarc: true, ribbon: true, mtach: true };
// the shift-light test (page.js Alerts): rpm climbs from TEST_FROM to just past the shift point, then holds
const TEST_FROM = 1500, TEST_CLIMB_MS = 2500, TEST_HOLD_MS = 1200;
// night colours (Cluster Themes "nightDim"): after sunset the theme's whites and greys go to this brightness
const NIGHT_DIM = 0.6;
// the car's display units (Vehicle statusNewCurrentUnitsStatusExt, as BMW's own x_call reads them; car_vitals, MIT)
const PRESS_UNITS = { 1: 'BAR', 2: 'KPA', 3: 'PSI' }, TEMP_UNITS = { 1: 'C', 2: 'F' };
const PRESS_TO_BAR = { BAR: 1, KPA: 0.01, PSI: 1 / 14.5038 };
const unitName = (map, v) => map[v] || (Object.values(map).indexOf(v) >= 0 ? v : null);
// MDrive dataDisplayGearbox.displayProgramGearbox: the programme the cluster shows next to the gear (car_vitals, MIT)
const PROGRAMS = { S_MINUS_PROGRAMM: 'S', M_MINUS_PROGRAMM: 'M', 1: 'S', 2: 'M' };
const MODE_NAME = { comfort: 'Comfort', sport: 'Sport', eco: 'Eco Pro' };
const FRESH_MS = 3000;
// A plug-in hybrid's high-voltage battery charge: read-only UDS 22 DDBC from its battery unit (SME, 0x07), 0.1 %.
// The read Redline 2.0 and eDrive use (cauliflowermossgrape/idrive7-apps, MIT; apps/redline/electrical.js).
// Asked every HV_EVERY_MS only while a shown readout uses it; a car that doesn't answer is asked once a minute.
// Not checked on a car by us (no hybrid here, Nov 10 2026).
const HV_SOC = { ecu: 0x07, did: 'DDBC', bytes: 2, at: 0, factor: 0.1, offset: 0, min: 0, max: 100, timeoutMs: 1000 };
// The fuel level as a % from the engine unit: standard OBD-II PID 2F ("fuel tank level input", A x 100 / 255), as
// cauliflowermossgrape's Live Data lists it (apps/live_data/std.js, MIT). A % needs no tank size; the car's own fuel
// signal is litres only. Whether BMW engine units answer it is not known yet (Nov 11 2026): without an answer the
// gauge falls back to litres / the "tankLitres" setting.
const FUEL_OBD = { obd: '2F', bytes: 1, at: 0, factor: 100 / 255, offset: 0, min: 0, max: 100, timeoutMs: 1000 };
const FUEL_EVERY_MS = 10000, FUEL_RETRY_MS = 300000, FUEL_STALE_MS = 60000;
const HV_EVERY_MS = 5000, HV_RETRY_MS = 60000, HV_STALE_MS = 20000;
// the engine-unit poller's pace (_startDme): one round of asks at most this often; the engine's allowed maximum while
// the oil is cold and no readout shows it, this often (for the log)
const POLL_TICK_MS = 400, REV_COLD_MS = 10000;
// BMW's speed scale: even steps to 120 mph (180 km/h), then wider ones to 200 mph (320 km/h)
const SPEED_SCALE = { us: [0, 20, 40, 60, 80, 100, 120, 160, 200], metric: [0, 30, 60, 90, 120, 150, 180, 250, 320] };
/** speed (display unit) -> 0..1 along a scale of evenly spaced labels */
function scaleFrac(v, marks) {
    if (!(v > 0)) return 0;
    for (let i = 1; i < marks.length; i++) if (v <= marks[i]) return (i - 1 + (v - marks[i - 1]) / (marks[i] - marks[i - 1])) / (marks.length - 1);
    return 1;
}           // a boost reading older than this is not used

/**
 * The drive mode from FES statusFESVehicleDynamicSwitchHMI.actualValueModeDrivingExperience: names or wire
 * numbers (cauliflowermossgrape's live_data signals.js, MIT): 1 Sport, 2 Sport+, 3 Sport individual,
 * 4 Comfort, 5 Comfort+, 6 Comfort individual, 7 Eco Pro, 8 Eco Pro+, 9 Eco Pro individual, 10 Adaptive.
 */
/** The mode's variant: 'plus' (Sport+ / Comfort+ / Eco Pro+: wire 2, 5, 8, or PLUS / EXPERT in the name), 'individual'
 *  (wire 3, 6, 9, or INDIVID in the name), else null. */
/**
 * M cars (issue #8): MDrive.controlDisplayMSystems.controlDisplayEngineMode, the engine mode M Setup shows; FES's
 * driving experience stays on Comfort on these cars. KOMFORT 1 is what M calls Efficient, SPORT 2, SPORT_PLUS 3;
 * 0, 4 and 7 carry no mode. The enum comes as its name or its number. Signal and values: ALMSTRA/idv7lol (tested on
 * an F98 X4 M Competition, Nov 14 2026; facts only, no code taken). Returns { mode, variant } or null.
 */
function mEngineModeOf(v) {
    let n = v && typeof v === 'object' ? v.controlDisplayEngineMode : v;
    if (typeof n === 'string') n = /^\d+$/.test(n.trim()) ? Number(n.trim()) : { KOMFORT: 1, SPORT: 2, SPORT_PLUS: 3 }[n.trim().toUpperCase()];
    return n === 1 ? { mode: 'comfort', variant: null } : n === 2 ? { mode: 'sport', variant: null } : n === 3 ? { mode: 'sport', variant: 'plus' } : null;
}

/**
 * FES's drive mode (ActualValueModeDrivingExperience2, the unit's catalog) as a name without the plug-in hybrids'
 * PHEV_ prefix, from the name or the wire number; null for none (0, 61..63) or an unknown value. Plug-in hybrids send
 * 15..23 (issue #31: 15, 16, 17 and 23 seen on a 330e); 11..14 (off-road), 24, 27 and 28 are not drive modes here
 * except BOOST, which counts as Sport.
 */
const DRIVE_MODE_NAMES = {
    1: 'SPORT_DYNAMIC', 2: 'SPORT_EXPERT', 3: 'SPORT_INDIVIDUAL', 4: 'COMFORT', 5: 'COMFORT_PLUS', 6: 'COMFORT_INDIVIDUAL',
    7: 'ECO_PRO_EFFICIENT', 8: 'ECO_PRO_PLUS', 9: 'ECO_PRO_INDIVIDUAL', 10: 'ADAPTIVE',
    15: 'PHEV_SPORT_STANDARD', 16: 'PHEV_SPORT_INDIVIDUAL', 17: 'PHEV_HYBRID_STANDARD', 18: 'PHEV_HYBRID_ECO',
    19: 'PHEV_HYBRID_COMFORT', 20: 'PHEV_ELECTRIC_STANDARD', 21: 'PHEV_ELECTRIC_INDIVIDUAL', 22: 'PHEV_BATTERYCONTROL',
    23: 'PHEV_SPORT_PLUS', 28: 'BOOST',
};
function driveModeName(raw) {
    const v = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : raw;
    const name = typeof v === 'number' ? DRIVE_MODE_NAMES[v] : typeof v === 'string' ? v.trim().toUpperCase() : null;
    return name ? name.replace(/^PHEV_/, '') : null;
}

/** 'hybrid' (Hybrid, Hybrid Eco Pro, Hybrid Comfort, Battery Control: 17..19, 22), 'electric' (20, 21), or null. */
function phevSlotOf(raw) {
    const u = driveModeName(raw);
    return !u ? null : u.indexOf('ELECTRIC') === 0 ? 'electric' : u.indexOf('HYBRID') === 0 || u === 'BATTERYCONTROL' ? 'hybrid' : null;
}

function driveVariantOf(raw) {
    const u = driveModeName(raw);
    // 'adaptive': Adaptive (10) uses the Comfort slot but is named as itself next to the gear (issue #29)
    return !u ? null : /PLUS|EXPERT/.test(u) ? 'plus' : /INDIVID/.test(u) ? 'individual' : u.indexOf('ADAPTIVE') === 0 ? 'adaptive' : null;
}

/** The M theme's setup rows: what each part is set to in a drive mode (they follow the mode buttons). */
const SETUP = {
    eco:       { engine: 'EFFICIENT', chassis: 'COMFORT', steering: 'COMFORT', gearbox: 'EFFICIENT' },
    comfort:   { engine: 'COMFORT', chassis: 'COMFORT', steering: 'COMFORT', gearbox: 'COMFORT' },
    sport:     { engine: 'SPORT', chassis: 'SPORT', steering: 'SPORT', gearbox: 'SPORT' },
    sportplus: { engine: 'SPORT PLUS', chassis: 'SPORT', steering: 'SPORT', gearbox: 'SPORT PLUS' },
    // the car reports only that an Individual setup is on, not what each part is set to (no signal found yet)
    individual: { engine: 'INDIVIDUAL', chassis: 'INDIVIDUAL', steering: 'INDIVIDUAL', gearbox: 'INDIVIDUAL' },
};
const SETUP_LEVEL = { EFFICIENT: 1, COMFORT: 1, SPORT: 2, 'SPORT PLUS': 3, INDIVIDUAL: 0 };

/**
 * 0.36.0: a drive mode's name as the themes show it, the page and the log name it ('' before the car has said):
 * COMFORT, SPORT, ECO PRO, with PLUS or INDIVIDUAL, or ADAPTIVE ({{mode}}); short, for a narrow slot ({{modeS}}): SPORT+,
 * SPORT IND, COMFORT+, COMFORT IND, ECO PRO+, ECO PRO IND, ADAPTIVE.
 */
function modeText(mode, variant, short) {
    if (!mode) return '';
    if (variant === 'adaptive') return 'ADAPTIVE';
    const base = mode === 'sport' ? 'SPORT' : mode === 'eco' ? 'ECO PRO' : 'COMFORT';
    if (variant === 'plus') return base + (short ? '+' : ' PLUS');
    if (variant === 'individual') return base + (short ? ' IND' : ' INDIVIDUAL');
    return base;
}
/** 0.36.0: the name modeText gives a raw FES value (a number or the enum's name), or null for one not known. */
function driveModeLabel(raw) {
    const m = driveModeOf(raw);
    return m ? modeText(m, driveVariantOf(raw)) : null;
}

function driveModeOf(raw) {
    // plug-in hybrids: Sport and Sport Plus are Sport; Hybrid, Electric and Battery Control count as Comfort, except
    // Hybrid Eco Pro (Eco)
    const u = driveModeName(raw);
    if (!u) return null;
    if (u.indexOf('SPORT') === 0 || u === 'BOOST') return 'sport';
    if (u.indexOf('ECO') === 0 || u.indexOf('EFFICIEN') === 0 || u === 'HYBRID_ECO') return 'eco';
    if (u.indexOf('COMFORT') === 0 || u.indexOf('ADAPTIVE') === 0 || u.indexOf('HYBRID') === 0 || u.indexOf('ELECTRIC') === 0
        || u === 'BATTERYCONTROL') return 'comfort';
    return null;
}

/**
 * The panel's and the HUD's scene ids from cluster-render's status text ("target panel: slot 0x203 scene 0x10004f8
 * 1920x720: ..."), as numbers in hex; null when either line is missing (an older service, the bench).
 */
function sceneIdsOf(text) {
    const id = (t) => { const m = String(text).match(new RegExp('target ' + t + ':[^\\n]*?scene (0x[0-9a-fA-F]+)')); return m ? '0x' + parseInt(m[1], 16).toString(16) : null; };
    const panel = id('panel'), hud = id('hud');
    return panel && hud ? { panel, hud } : null;
}

function rgb(c) { return [c[0] / 255, c[1] / 255, c[2] / 255]; }

/**
 * The one rectangle around what differs between two RGBA images of the same size, with its pixels, or null
 * when they are the same (after idrive7-EVAHUD's eva_canvas.js, MIT). The link is what is short, not the CPU:
 * comparing a widget costs about a tenth of painting it.
 */
/** A turn's distance in metres (nav.js: dist '1.2' with unit 'km', 'm', 'mi', 'ft', 'yd'), Infinity when not known (0.33.0). */
function navMetres(m) {
    const v = parseFloat(String(m && m.dist != null ? m.dist : '').replace(',', '.'));
    const k = { m: 1, km: 1000, mi: 1609.344, ft: 0.3048, yd: 0.9144 }[String((m && m.unit) || '').toLowerCase()];
    return isFinite(v) && k ? v * k : Infinity;
}
function changes(was, now, w, h) {
    const row = w * 4;
    const sameRow = (y) => now.compare(was, y * row, (y + 1) * row, y * row, (y + 1) * row) === 0;
    const samePx = (o) => now[o] === was[o] && now[o + 1] === was[o + 1] && now[o + 2] === was[o + 2] && now[o + 3] === was[o + 3];
    let top = 0;
    while (top < h && sameRow(top)) top++;
    if (top === h) return null;
    let bottom = h - 1;
    while (sameRow(bottom)) bottom--;
    let left = w, right = -1;
    for (let y = top; y <= bottom; y++) {
        if (sameRow(y)) continue;
        const o = y * row;
        for (let x = 0; x < left; x++) if (!samePx(o + x * 4)) { left = x; break; }
        for (let x = w - 1; x > right; x--) if (!samePx(o + x * 4)) { right = x; break; }
    }
    const rect = { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
    const px = Buffer.allocUnsafe(rect.w * rect.h * 4);
    for (let y = 0; y < rect.h; y++) now.copy(px, y * rect.w * 4, (top + y) * row + left * 4, (top + y) * row + (right + 1) * 4);
    return { rect, px };
}
function rgba(c) { return [c[0] / 255, c[1] / 255, c[2] / 255, (c[3] === undefined ? 255 : c[3]) / 255]; }
function isNum(v) { return typeof v === 'number' && isFinite(v); }

class HudApp {
    constructor(ctx) {
        this.ctx = ctx;
        this.log = ctx.log;
        this.config = (ctx.spec && ctx.spec.config) || {};
        // HUD_CLUSTER_SOCKET: the Mac bench's fake cluster-render; never set on the car
        this.socketPath = process.env.HUD_CLUSTER_SOCKET || this.config.socketPath || DEFAULT_PATH;
        this.clients = [];               // the connections to cluster-render: [0] the app's own, more for "conn" widgets
        this.started = false;
        this.layerStates = new Map();    // "<conn>:<ref>" -> { state, reason, since, long } from cluster-render
        this.stallTimers = new Map();    // "<conn>:<ref>" -> timer: warns if the layer is still stalled after STALL_WARN_MS
        this.client = this._clientAt(0);
        this.target = TARGET_SIZES[this.config.target] ? this.config.target : 'hud';
        // the size the layouts are drawn for, and the target's real size: the design size until cluster-render's hello
        // says another (an F-series HUD Mid 1.5: hud 480x240), see _sizeFrom
        this.design = TARGET_SIZES[this.target].slice();
        this.size = this.design.slice();
        this.geo = this.target === 'hud' ? visible.hudGeometry(this.size) : null;   // what the driver sees of it (visible.js)
        this.fitPlan = null;             // how a design-size layout goes onto this.size (hud_fit.js plan), null at the design size
        this.layoutK = 1;                // the layout's "k": the px scale of the shaders' own lengths (u_k)
        this.resolved = null;            // { name, source, size, fitK, file } of the layout drawn (_resolveLayout)
        // the target's fonts and built-in layouts (panel/ or hud/, hud_data.js): the cluster's and the HUD's share
        // names (big, small; track, sport...) with different things behind them, and both engines run in one process
        this.text = hudText.of(this.target);
        this.label = this.config.statusName || 'HUD';
        this.layoutTheme = null;         // the active layout's own theme, if it has one
        this.layouts = new Layouts(ctx.dataDir, this.log, this.design, this.target);
        // BMW's own warnings as the theme's notifications (cluster only, bmw_alerts.js): the cluster's names for its
        // Check Control messages are read for a few seconds when a number is new, and kept in the data folder
        const ccNames = path.join(ctx.dataDir || '.', 'cc_names.json');
        this.alerts = this.target === 'panel' ? new BmwAlerts({ log: this.log, clean: mediaText,
            enabled: () => !this.ctx.settings.item('bmwAlerts') || this.setting('bmwAlerts') !== false,
            readNames: (onName) => {
                const sub = this.ctx.signals.watch('de.bmw.infotainment.KombiInterface_2', '1', { ccList: onName, newCCMessage: onName }, this.log);
                return () => { Promise.resolve(sub).then((x) => x && x.shutdown && x.shutdown()).catch(() => {}); };
            },
            store: { load: () => JSON.parse(fs.readFileSync(ccNames, 'utf8')), save: (o) => fs.writeFileSync(ccNames, JSON.stringify(o)) },
        }) : null;
        this.widgets = new Map();        // widget.id -> { w, ref, sheet | null, last, lastPaint }
        this.sheets = [];                // the packed image layers: { ref, klass, z, x, y, w, h, members, buf }
        this.boostFes = null; this.boostFesAt = 0;    // bar, from the sport display signal
        this.boostDme = null; this.boostDmeAt = 0;    // bar, from the engine unit (fallback)
        this.needsBoost = false;         // a shown widget uses boost (the engine unit is only asked then)
        this.intakeDme = null; this.intakeDmeAt = 0;  // C, intake air from the engine unit (config.dme.intake)
        this.needsIntake = false;        // a shown widget uses the intake temperature
        this.hvSoc = null; this.hvSocAt = 0;  // %, a plug-in hybrid's battery charge (HV_SOC)
        this.needsHv = false;            // a shown widget uses it
        this.fuelObd = null; this.fuelObdAt = 0;  // %, the fuel level from the engine unit (FUEL_OBD)
        this.needsFuel = false;          // a shown widget uses the fuel level
        this.dmeOff = false;             // another engine of the app asks the engine unit for this one too (_startDme)
        this.dmePeers = [];              // the other engines this one asks it for; both set by main.js before start()
        this.recHooks = null;            // the trip recorder's { want, put, poll } (shared/recorder.js), set by main.js before start()
        this.demoPeers = [];             // the cluster's: the HUD engine, whose drive demo stops with ours at a real BMW warning (main.js)
        this.boostPeak = null;           // bar, the highest boost since the last 0-60 or 0-100 run started ({{boostPeak}})
        this.runs = ctx.runs || null;    // the process's run timer (shared/runs.js, main.js; null: none)
        try {
            if (this.runs && typeof this.runs.onStart === 'function') this.runs.onStart((k) => { if (k === '0-100' || k === '0-60mph') this.boostPeak = null; });
        } catch (e) { this.log.warn('runs onStart: ' + e); }
        this.tripKm = 0;                 // THIS TRIP, this drive (_trip: as the trip recorder counts one): km driven and
        this.tripMs = 0;                 // ms moving, for {{avgSpeed}}
        this.tripT = 0;                  // monotonic ms of the last _trip
        this.drive = new VehicleState.DriveSpan({ log: this.log });   // where a drive starts and ends (vehicle_state.js)
        this.driveSeq = 0;               // +1 at each drive's start (what keeps "once a drive" latches: warm-up, tyres)
        this.driveMode = null;           // 'comfort' | 'sport' | 'eco', once the car has said
        this.driveRaw = null;            // a drive mode value the car sent that we don't know (shown in the status)
        this.driveVariant = null;        // 'plus' (Sport+ / Comfort+ / Eco Pro+), 'individual', 'adaptive' (Comfort), or null
        this.drivePhev = null;           // a plug-in hybrid's 'hybrid' / 'electric' (phevSlotOf), else null
        this.phevSeen = false;           // the car sent a plug-in hybrid mode: the page shows In Hybrid / In Electric
        this.carUnits = { press: null, temp: null, psiSeen: false };   // the car's display units, for the TPMS values
        this.program = null;             // 'S' / 'M' from the MDrive gearbox display, else null (D)
        this.gradeMode = null;           // the same display for the shift grades: D / S / M, null while unknown
        this.fuelL = null; this.rangeKm = null; this.ambient = null;   // KombiIF tank / range, outside temperature
        this.tyres = { p: {}, t: {}, tgt: {} };                         // TPMS pressure (bar), temperature (C), BMW's target (bar) per corner FL FR RL RR
        // the tyres against BMW's target (tyres.js, the cluster only): their colours, the morning card in the warnings box
        this.tyreWatch = this.target === 'panel' ? new tyres.Watch({ file: path.join(ctx.dataDir || '.', 'tyre_target.json'), log: this.log }) : null;
        if (this.alerts) this.alerts.own = () => (this._demoTagOn() ? null : (this._runNote() || (this.tyreWatch ? this.tyreWatch.note(Date.now()) : null)));
        // 0.33.0: the speed camera last (cams_show.js, set by main.js after this; read at each call): never under a DEMO tag
        this.cams = null;
        if (this.alerts) this.alerts.cam = (peek) => (this._demoTagOn() || !this.cams || typeof this.cams.note !== 'function' ? null : this.cams.note(Date.now(), peek));
        this.warmSt = {};                // the warm-up line's latch (smart_temps.js warmLine)
        this.activeName = null;          // the layout shown now ('off' = nothing)
        this.pixelBytes = 0;             // what the layout's image layers and glyph atlases cost of cluster-render's pixel memory
        this.atlases = new Map();        // "<conn>:<font>" -> { ref, c, ci, cols, rows, cellW, cellH, chars, bytes }: R8 assets, kept across rebuilds
        this.targetState = null;         // { state, holder, reason } of our target
        this.rpmF = null; this.rpmShown = null; this.lastTickT = 0;
        this.themeName = null;
        this.flash = false;
        this.problem = null;             // why nothing shows (a bad layout), for the status line
        this.statusListeners = [];
        this.lastStatus = null;
        this.modeDiag = {};              // issue #8 (M cars): the raw drive-mode candidates by short name, shown while byMode is on
        this.modeDiagLogged = {};        // how many distinct values of each went to the log (20 at most)
        this.lastDiag = '';
        this.diagTimer = null;
        this.mDrive = false;             // issue #8: the drive mode comes from M Drive (an M car)
        this.fesWorks = false;           // FES has shown a mode other than Comfort: its mode is right on this car
        this.driveModeSeen = false;      // 0.34.0: the car said a drive mode (FES or M Drive) since the start; never the demo
        this.modesSeen = [];             // 0.36.0: the modes the car said since the start (modeText names, first seen first; never the demo)
        this.sportIndSeen = false;       // 0.36.0: the car said SPORT INDIVIDUAL since the start
        // 0.36.0: ... or at an earlier start (<data>/modes_seen.json { ind: true }, an engine with c_inSportInd only):
        // the page's SPORT INDIVIDUAL cell stays from the first time on, not only until iDrive restarts
        this.modesFile = ctx.dataDir && ctx.settings && typeof ctx.settings.item === 'function' && ctx.settings.item(SPORT_IND_KEY) ? path.join(ctx.dataDir, 'modes_seen.json') : null;
        this.sportIndKept = false;
        if (this.modesFile) { try { this.sportIndKept = JSON.parse(fs.readFileSync(this.modesFile, 'utf8')).ind === true; } catch (e) { /* none yet */ } }
        this.calDropped = false;         // 0.36.0: a calibration layout dropped while moving (_calCheck), until a theme is picked again
        this.gBallWas = null; this.gBallLogged = 0; this.gCornerLogged = 0;   // 0.34.0: Track's G-ball shown last tick; its log lines
        this.gBallSet = this.setting('gBall');   // 0.34.0: c_gBall as the layout was last built with (onChange: a rebuild only across "never")
        // 0.34 smart HUD and the Auto layout (shared/hud_auto.js): the signal probe for the full-load stabs (main.js),
        // stepping aside for Maps on cluster's HUD map (_wocCheck), Auto's own warm-up latch, its state and when worked out
        this.loadPeer = null;
        this.wocHeld = false;
        this.autoMem = {};
        this.auto = null;
        this.autoAt = -Infinity;
        this.diagAt = {};                // when each busy candidate (Engine, Sport2: boost rides on it) was last looked at

        this.slotsFile = path.join(ctx.dataDir || '.', 'slots.json');
        this.slotPicks = {};             // { layout: { slot id: sensor id } }: the readout slots' picks (page.js Readouts)
        try { this.slotPicks = JSON.parse(fs.readFileSync(this.slotsFile, 'utf8')) || {}; } catch (e) { /* none yet */ }
        this.layoutSlots = [];           // the active layout's "slots"
        this.placed = [];                // every layer made for the layout: { c, ref, x, y, w, h } (where the layout puts it)
        this.mapLayout = false;          // the active layout has a map window (a widget with holeWhen "mapUp")
        // the Waze map inside the theme (Cluster Themes, config.waze; waze.js): "mapUp" is on while it shows
        this.waze = this.config.waze ? new Waze(Object.assign({ dataDir: ctx.dataDir }, this.config.waze), this.log, () => this._guard('waze', () => {
            if (this.mapLayout && this.setting('mapUp') !== this.mapShown) { if (this.mapLive) this._mapLive(); else this._rebuild(); } else this._status();
        })) : null;
        this.mapShown = false;           // "mapUp" when the layout was built (or last opened / closed, mapLive)
        this.mapLive = false;            // the active layout opens and closes its map window without a rebuild
        this.mapRect = null;             // where the active layout hosts the map (_mapHostRect), null: no window
        this.hostKey = '';               // the map host sent (_mapHost), '' none
        this.hostCi = null;              // the connection it went on
        // the screen shared with the other engine (screen.js): stepping aside while the driver gave it to the other one
        this.screen = new Screen(this.target === 'panel' ? 'cluster' : 'hud', ctx.dataDir, this.log,
            () => !!(this.started && this.activeName && this.activeName !== 'off'), () => this._guard('screen', () => this._rebuild()),
            () => this.scenesApart === true);
        // cluster-render 0.5.1+ gives the panel its own scene id, so the cluster and the HUD can show at once; null until
        // its status says (sceneIdsOf), false while they share one (older versions, or a panel fallen back after the guard)
        this.scenesApart = null;
        this.claimBy = null;             // the id of another kit app holding the HUD now (hud_claim), we step aside
        this.testAt = null;              // the shift-light test's start (Date.now()), while it runs
        this.nightOn = false;            // the layout was built with the night colours (nightDim)

        this.vstate = new VehicleState(this.log, () => this._guard('vehicle state', () => this._vehicleState()));
        this.cue = new ShiftCue(ctx.dataDir, this.log);
        this.slotBumps = {};             // { slot id: sensor id }: a hot temperature shown there for now (smart_temps.js)
        this._setupVehicleData();
        this.layouts.onChange(() => this._rebuild());
        ctx.settings.onChange((key) => {
            // a theme or layout picked anywhere (the page asks first, the kit's All settings list doesn't): no longer stepping aside
            if (['hudLayout', 'inComfort', 'inSport', 'inSportInd', 'inEco', 'inHybrid', 'inElectric', 'byMode'].indexOf(key) >= 0 && this.screen.yielded) this.screen.release();
            if (LAYOUT_KEYS.indexOf(key) >= 0) this.calDropped = false;   // 0.36.0: picked again (still dropped while moving: _layoutName)
            if (PLACE_KEYS.indexOf(key) >= 0) { if (!this.placeHold) this._guard('place', () => this._place()); }
            else if (LIVE_KEYS.indexOf(key) >= 0) this.widgets.forEach((x) => { x.last = null; });
            else if (key === 'autoStart') { /* read by main.js at the next start only */ }
            else if (typeof key === 'string' && key.indexOf('cams') === 0) { /* 0.33.0: the cameras' model reads them (cams_show.js): no rebuild */ }
            else if (key === 'gBall') this._gBallSetting();          // 0.34.0: a rebuild only into or out of "never" (at a stop while moving)
            else if (key !== 'demo') this._rebuild(); else this._status();
        });
    }

    /* ---------------- readout slots ---------------- */

    /** The sensor (sensors.js) slot `id` of `layout` shows: the pick, else the layout's default. */
    slotSensor(layout, id, slots, own) {
        // a hot temperature bumped into this slot for now (smart_temps.js); own: the driver's pick regardless
        const bump = !own && layout === this.activeName && this.slotBumps && this.slotBumps[id];
        if (bump && sensors.get(bump)) return sensors.get(bump);
        const pick = (this.slotPicks[layout] || {})[id];
        if (pick && sensors.get(pick)) return sensors.get(pick);
        const def = (slots || []).find((x) => x.id === id);
        return def ? sensors.get(def.default) : null;
    }
    /** The slots of `layout` ([{ id, where, default }]), [] when it has none or can't be read. */
    slotsOf(layout) {
        if (layout === this.activeName) return this.layoutSlots;
        // as _resolveLayout picks it (a fit keeps the slots, so a layout without a version for this size is read as it is)
        try { return ((this.fitPlan && this.layouts.loadSized(layout, this.size)) || this.layouts.load(layout)).slots || []; } catch (e) { return []; }
    }
    /** Show `sensorId` in slot `id` of `layout` (null: back to its default); saved in <data>/slots.json, shown at once. */
    setSlot(layout, id, sensorId) {
        const m = this.slotPicks[layout] || (this.slotPicks[layout] = {});
        if (sensorId) m[id] = sensorId; else delete m[id];
        if (!Object.keys(m).length) delete this.slotPicks[layout];
        try { fs.writeFileSync(this.slotsFile, JSON.stringify(this.slotPicks, null, 1)); } catch (e) { this.log.warn('slots: cannot save ' + this.slotsFile + ' (' + e.message + ')'); }
        this.widgets.forEach((x) => { x.last = null; x.instant = undefined; });   // the slot texts paint again on the next tick (and which show the speed)
        if (layout === this.activeName && this.shownW) this._setNeeds(this.shownW);
    }
    /** needsBoost / needsIntake from the widgets shown: their own text and the sensors their readout slots show
     *  (before Nov 8 2026 only the text counted, so a slot picked to intake never asked the engine unit). */
    _setNeeds(shown) {
        this.shownW = shown;
        const ids = [];
        shown.forEach((w) => [w].concat(Array.isArray(w.tiles) ? w.tiles : []).forEach((b) => {
            const sn = b && b.slot ? this.slotSensor(this.activeName, b.slot, this.layoutSlots) : null;
            if (sn) ids.push(sn.id);
        }));
        const j = JSON.stringify(shown) + ' ' + ids.join(' ');
        this.needsBoost = /boost(?!Target)/.test(j);
        this.needsIntake = /intake/.test(j);
        this.needsHv = /hvSoc/.test(j);
        this.needsFuel = /fuel(?!Rail)/i.test(j);
        // 0.27.0's readouts: asked from the car's units only while one shows (_startDme)
        const need = {};
        (j.match(SENS_RE) || []).forEach((id) => { need[id] = true; });
        this.sensNeeds = need;
    }
    /** Nothing shown (off, a layout that can't be drawn): no boost, intake, fuel, battery or 0.27.0 readout is asked for
     *  (before Dec 14 2026 the readouts' needs stayed from the last layout and the gearbox and xDrive units were still
     *  asked while BMW's own cluster showed, Maps on cluster had it or the car was switching off). */
    _clearNeeds() {
        this.shownW = null;
        this.needsBoost = false; this.needsIntake = false; this.needsHv = false; this.needsFuel = false;
        this.sensNeeds = {};
    }
    /** A sensor's value now, as its slot shows it ('--' without one). */
    sensorValue(sn) { return sn ? this._token(sn.tok) : '--'; }
    sensorUnit(sn) {
        if (!sn) return '';
        return sn.unit ? sn.unit(this._us(sn.unit.kind)) : this._token('ampm');
    }

    /* ---------------- the HUD's place ---------------- */

    /**
     * Move (hudX, hudY px) and scale (hudScale %) every layer of the layout, kept on the target: the move is cut
     * so the layout's box stays inside it. The scale is cluster-render's layer sx / sy about the layout's centre.
     */
    _place() {
        const off = this._offset(), sc = this._scale();
        if (!this.placed.length) return;
        const b = this._placedBox(), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        this.placed.forEach((l) => {
            const o = { x: l.x + off.x, y: l.y + off.y };
            if (sc !== 1 || l.scaled) { o.sx = sc; o.sy = sc; o.px = cx - l.x; o.py = cy - l.y; l.scaled = sc !== 1; }
            l.c.set(l.ref, o);
        });
    }
    _placedBox() {
        const ls = this.placed;
        if (!ls.length) return { x: 0, y: 0, w: 0, h: 0 };
        const x0 = Math.min.apply(null, ls.map((l) => l.x)), y0 = Math.min.apply(null, ls.map((l) => l.y));
        const x1 = Math.max.apply(null, ls.map((l) => l.x + l.w)), y1 = Math.max.apply(null, ls.map((l) => l.y + l.h));
        return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    /**
     * "Leave room for the driver camera" (cluster): a row of shift lights or rev segments that crosses the camera's spot
     * on newer cars (visible.CAMERA) becomes two mirrored wings either side of it, filling from the outer ends in
     * towards the camera. The empty middle as { s, e } px from the widget's left; null when off or not crossing it.
     */
    _wings(w) {
        const C = visible.CAMERA;
        if (!this._cameraOn() || !(w.y < C[3] && w.x < C[0] && w.x + w.w > C[2])) return null;
        return { s: C[0] - w.x, e: C[2] - w.x };
    }
    /** The same for an arc (Rally's revarc, symmetric about 12 o'clock): half the empty middle in radians, 0 = none. */
    _arcWing(w) {
        const C = visible.CAMERA;
        if (!this._cameraOn() || !w.center || w.y + w.center[1] - w.r >= C[3]) return 0;
        const cx = w.x + w.center[0], half = Math.max(cx - C[0], C[2] - cx), inner = w.r - (w.band || 40);
        return half < inner ? Math.asin(half / inner) : 0;
    }
    _cameraOn() { return this.target === 'panel' && !!this.ctx.settings.item('cameraNotch') && this.setting('cameraNotch') === true; }

    _scale() {
        if (!this.ctx.settings.item('hudScale')) return 1;
        const v = this.setting('hudScale');
        return isNum(v) && v >= 50 && v <= 150 ? v / 100 : 1;
    }
    /**
     * The move asked for, cut so the layout (at its scale) stays on the target. The settings are in px of the design
     * size (800x480): on another HUD they are scaled by the fit's k (whatever the layout's source), so a step moves the
     * same share of the picture.
     */
    _offset() {
        if (!this.ctx.settings.item('hudX')) return { x: 0, y: 0 };
        const pk = this._placeK(), sx = this.setting('hudX') || 0, sy = this.setting('hudY') || 0;
        const want = pk === 1 ? { x: sx, y: sy } : { x: Math.round(sx * pk), y: Math.round(sy * pk) };
        if (!this.placed.length) return want;
        const b = this._placedBox(), sc = this._scale();
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2, hw = b.w * sc / 2, hh = b.h * sc / 2;
        const clamp = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));
        return {
            x: Math.round(clamp(want.x, hw - cx, this.size[0] - hw - cx)),
            y: Math.round(clamp(want.y, hh - cy, this.size[1] - hh - cy)),
        };
    }
    /** The Position settings' scale onto the target: the fit's k at another size than the design one, else 1. */
    _placeK() { return this.fitPlan ? this.fitPlan.k : 1; }
    /**
     * Where the HUD sits now, for the page: { x, y, scale, box } (x, y: the move applied, target px; box: the layout's
     * own, unmoved), and the target's size, design size, visible window, BMW's items (bmw, column), whether those are
     * estimated, the layout's source ('design' | 'hand' | 'fit') and k, the settings' scale (placeK) and the settings
     * themselves (setX, setY; design px).
     */
    placeInfo() {
        const off = this._offset(), g = this.geo;
        return {
            x: off.x, y: off.y, scale: this._scale(), box: this._placedBox(),
            size: this.size.slice(), design: this.design.slice(),
            window: g ? Object.assign({}, g.window) : null, bmw: g ? g.bmw.map((b) => ({ id: b.id, name: b.name, box: b.box.slice() })) : [],
            column: g ? g.column.slice() : null, estimated: !!(g && g.estimated),
            source: this.resolved ? this.resolved.source : null, k: this.layoutK, placeK: this._placeK(),
            setX: this.ctx.settings.item('hudX') ? this.setting('hudX') || 0 : 0, setY: this.ctx.settings.item('hudY') ? this.setting('hudY') || 0 : 0,
        };
    }

    /** Whether `kind` ('temp', 'pressure', 'power', else speed and the rest) shows in US units (sensors.imperial). */
    _us(kind) { return sensors.imperial((k) => this.setting(k), kind); }

    /** A setting's value, or its default when the saved value isn't one the schema allows. */
    setting(key) {
        // "mapUp": not saved, the Waze map is showing inside the theme now (the setting on, waze.js says so)
        if (key === 'mapUp') return !!(this.waze && this.waze.up && this.ctx.settings.get('mapInTheme') === true);
        // "alertUp" / "alertRed" / "alertAmber": not saved, a BMW warning shows as the theme's notification now (bmw_alerts.js)
        if (key === 'alertUp' || key === 'alertRed' || key === 'alertAmber') {
            const n = this.alerts && this.alerts.now();
            return !!n && (key === 'alertUp' || (key === 'alertRed') === n.red);
        }
        // "ribScale": not saved, the Ribbon's scale numbers to show: thousands on the bar, "c" while the camera dip is on
        if (key === 'ribScale') return String(this._barMax() / 1000) + (this._cameraOn() ? 'c' : '');
        // 0.36.0: SPORT INDIVIDUAL's theme, checked against SPORT's themes (_sportIndTheme); the HUD engine has no such key
        if (key === SPORT_IND_KEY) return this.ctx.settings.item(key) ? this._sportIndTheme() : undefined;
        const s = this.ctx.settings.item(key);
        const v = this.ctx.settings.get(key);
        if (!s) return v;
        if (key === 'hudLayout' && (CAL_OF[this.target] || []).indexOf(v) >= 0) return v;   // 0.36.0: a calibration (CAL_OF)
        const ok = s.type === 'bool' ? typeof v === 'boolean'
            : s.type === 'choice' ? (s.options || []).some((o) => o[0] === v)
                : s.type === 'number' ? isNum(v) && (!s.steps || s.steps.indexOf(v) >= 0) : true;
        return ok ? v : s.default;
    }

    _setupVehicleData() {
        const extra = {
            // BMW's vehicle state, for the switch-off guard (vehicle_state.js)
            'de.bmw.infrastructure.VehicleCondition': { VehicleCondition: (v) => this.vstate.feed(v) },
            // fuel and range (cauliflowermossgrape's live_data, MIT): litres (255 = none) and km (4095 = none)
            'de.bmw.infotainment.KombiIF': {
                statusRangeTankStatus: (v) => {
                    const f = v && v.fluidLevelFuelTank, r = v && v.range;
                    this.fuelL = isNum(f) && f >= 0 && f < 255 ? f : null;
                    this.rangeKm = isNum(r) && r >= 0 && r < 4095 ? r : null;
                },
            },
            // tyre pressure and temperature per corner, in the car's own display units (_tyreBar / _tyreC).
            // The car never notifies these (BMW's own x_call only ever reads them), so they are polled.
            'de.bmw.infotainment.vehicle.TPMS': {
                $pollMs: 10000,
                statusTyrePressure: (v) => TYRE_CORNERS.forEach((k) => { this.tyres.p[k] = this._tyreBar(v && v['actualValuePressureTyre' + k + 'H']); }),
                statusTyreTemperature: (v) => TYRE_CORNERS.forEach((k) => { this.tyres.t[k] = this._tyreC(v && v['actualValueTemperatureTyre' + k + 'H']); }),
                // BMW's own target per corner (0.30.0, tyres.js), the same scale; outside 1..6 bar none
                statusTargetTyrePressure: (v) => this._tyreTarget(v),
            },
            // the car's display units: the TPMS reports pressure as 0.1 x raw in the car's pressure unit and temperature
            // as the car's degrees + 40 (car_vitals, MIT; a car set to psi / F showed 32 psi as 464 psi until this was read)
            'de.bmw.infotainment.vehicle.Vehicle': {
                statusNewCurrentUnitsStatusExt: (v) => {
                    const press = unitName(PRESS_UNITS, v && v.unitOfMeasurementAirPressure), temp = unitName(TEMP_UNITS, v && v.unitOfMeasurementTemperature);
                    // 0.30.0: the car's speed and clock units too, said once each (the "units" / "clock" settings could
                    // follow them once an F40 has shown its values; not checked on a car yet)
                    const raw = (x) => (x === undefined || x === null ? '?' : String(typeof x === 'object' ? JSON.stringify(x) : x).slice(0, 24));
                    const speedU = raw(v && v.unitOfMeasurementSpeedometerDigital), timeU = raw(v && v.unitOfMeasurementTime);
                    if (press === this.carUnits.press && temp === this.carUnits.temp && speedU === this.carUnits.speedU && timeU === this.carUnits.timeU) return;
                    this.carUnits.press = press; this.carUnits.temp = temp; this.carUnits.speedU = speedU; this.carUnits.timeU = timeU;
                    this.log.info('car units: pressure ' + (press || '?') + ', temperature ' + (temp || '?') + ', speed ' + speedU + ', clock ' + timeU);
                },
            },
            // S / M next to the gear: the gearbox status carries no programme on some cars, the M drive display does
            'de.bmw.infotainment.misc.MDrive': {
                // issue #8: an M car's drive mode (M Setup's engine mode). Used unless FES has ever shown a mode other
                // than Comfort (then this car's FES works and stays in charge)
                controlDisplayMSystems: (v) => {
                    this._diag('MDrive', v);
                    const m = mEngineModeOf(v);
                    if (!m || this.fesWorks) return;
                    if (!this.mDrive) this.log.info('drive mode: from M Drive (M Setup\'s engine mode)');
                    this.mDrive = true;
                    this._driveMode(m.mode, m.variant, 'M Drive ' + JSON.stringify(v && typeof v === 'object' ? v.controlDisplayEngineMode : v));
                },
                dataDisplayGearbox: (v) => {
                    const raw = v && v.displayProgramGearbox;
                    this.program = PROGRAMS[raw] || null;
                    // for the shift grades (as Redline): D / S (the gearbox shifts: AUTO) or M, null while the car hasn't said
                    this.gradeMode = PROGRAMS[raw] || (raw === 0 || /^D/i.test(String(raw)) ? 'D' : null);
                },
            },
            // outside temperature: raw * 0.5 - 40 deg C, 255 = none (car_vitals, MIT)
            'de.bmw.infrastructure.EnvironmentalInformation': {
                ExteriorTemperature: (v) => {
                    const t = v && v.temperatureExterior;
                    this.ambient = isNum(t) && t !== 255 ? t * 0.5 - 40 : null;
                },
            },
            'de.bmw.infotainment.drivingexcitement.FES': {
                statusSwitchDriveDynamicSport2: (v) => {
                    this._diag('Sport2', v, ['displayBoostPressure', 'displayMaximumValueBoostPressure']);
                    const raw = v && v.displayBoostPressure;
                    if (typeof raw !== 'number' || raw === BOOST_SCALE.invalid) return;
                    this.boostFes = raw * BOOST_SCALE.factor + BOOST_SCALE.offset;
                    this.boostFesAt = Date.now();
                },
                // the HMI's sport display: power and torque in % of the car's maximum (car_vitals, MIT); 255 = none
                statusVehicleDynamicEngine: (v) => {
                    this._diag('Engine', v, ['displaySportEnginePower', 'displaySportEngineTorque']);
                    const p = v && v.displaySportEnginePower, t = v && v.displaySportEngineTorque;
                    this.sportPower = isNum(p) && p >= 0 && p <= 150 ? p : null;
                    this.sportTorque = isNum(t) && t >= 0 && t <= 150 ? t : null;
                    this.sportAt = Date.now();
                },
                statusFESVehicleDynamicSwitchHMI: (v) => {
                    this._diag('HMI', v);
                    const raw = v && v.actualValueModeDrivingExperience;
                    const m = driveModeOf(raw), variant = m ? driveVariantOf(raw) : null;
                    if (!m) {
                        // a value we don't know (M cars: Efficient / Sport / Sport+, issue #8): logged and shown on the
                        // Settings tab's status line, so a driver can tell us what the car sends
                        const t = String(JSON.stringify(raw)).slice(0, 60);
                        if (t !== this.driveRaw) { this.driveRaw = t; this.log.info('drive mode not recognised: ' + t); this._status(); }
                        return;
                    }
                    this.driveRaw = null;
                    if (m !== 'comfort') this.fesWorks = true;      // not an M car whose FES is stuck on Comfort
                    if (this.mDrive && !this.fesWorks) return;     // an M car: M Drive has the mode
                    if (/^PHEV_/.test(String(DRIVE_MODE_NAMES[Number(raw)] || raw).trim().toUpperCase())) this.phevSeen = true;
                    this._driveMode(m, variant, raw, phevSlotOf(raw));
                },
            },
        };
        // BMW's warnings through the theme, the cluster app only (bmw_alerts.js; the HUD app's manifest lacks them):
        // the Check Control message the cluster pops up for (listed while it pops up), and what BMW's HUD shows, for its
        // collision and take-over warnings (optional in app.json)
        if (this.alerts) {
            extra['de.bmw.infotainment.KombiIF'].statusMenuCCMessage = (v) => this.alerts.cc(v);
            extra['de.bmw.infotainment.displaydataserver.DisplayDataServer'] = { functionalLibraryData: (v) => this.alerts.assist(v) };
        }
        // the car's own values the head unit has without diagnostics (the 0.27.0 readouts, _sensor): the gearbox oil and
        // the xDrive split (BasicDataSet, optional in app.json: some cars never fill it), the engine's allowed maximum
        // (VehicleInformation DataPowerTrain2CRC, as the engine sends it to the cluster; the installer drops a field the
        // unit lacks)
        extra['de.bmw.infrastructure.analytics.BasicDataSet'] = { basicDataSet: (v) => this._basicData(v) };
        extra['de.bmw.infrastructure.VehicleInformation'] = { DataPowerTrain2CRC: (v) => this._powerTrain2(v) };
        // now playing (the Vector and Track music panels): the head unit's own media state, front screen only. Optional
        // (app.json): not every unit may have it. CarPlay puts only its artist and album there (an F40, Dec 2026): the song
        // comes from the CarPlay player's own item (MediaPlayer CarPlayMedia) or the main menu's lines (_mediaPick). Added
        // last, so the one-at-a-time SOME/IP setup (signals.js) reaches every vehicle signal before them, whatever they do
        extra[MEDIA_IF] = {
            $instance: 'HMI_CID',        // the front screen (the unit names its instances; there is no "1")
            playerMetadata: (v) => this._mediaFeed('meta', v),
            mainMenuMetadata: (v) => this._mediaFeed('menu', v),
            trackProgress: (v) => this._mediaFeed('progress', v),
        };
        extra[MEDIA_PLAYER_IF] = { $instance: 'CarPlayMedia', currentItemMetadata: (v) => this._mediaFeed('player', v) };
        this.car = new Car(this.ctx, ['rpm', 'speed', 'temps', 'accel', 'gear', 'torque'], extra);
        // "Play demo": this.car becomes the show's stand-in (the car's own data unless the show plays)
        this.demo = new DemoShow(this.car, this._demoHooks(), this.log);
        this.car = this.demo.car;
        // "Show BMW warnings" (the cluster only): the REAL car's speed (this.demo.real), never the drive demo's
        this.alertsDemo = this.alerts ? new AlertsDemo(this.alerts, this.demo.real, this.log, {
            why: () => this._alertsDemoWhy(),
            change: () => this._alertsDemoChange(),
        }) : null;
        // 0.33.0, «Показать на приборке» (the cameras' page): the same show with the cameras' five steps (cams_show.js
        // demoNotes, in the page's language at its start) and their own switches; it takes alerts.demo only while it plays
        this.camsDemo = this.alerts ? new AlertsDemo(this.alerts, this.demo.real, this.log, {
            why: () => this._camsDemoWhy(),
            change: () => this._alertsDemoChange(),
        }, {
            name: 'cams demo', showMs: CAMS_SHOW_MS, ownSwitch: true,
            steps: () => (this.cams && typeof this.cams.demoNotes === 'function' ? this.cams.demoNotes() : []),
        }) : null;
        this.car.setRedline(this.setting('redline'));
        this.gBuf = [];                  // [t, lat, long] of the last G_AVG_MS
        this.gSm = null;                 // { lat, long, at }: their average
        this.car.onSample((d, t) => this._gSample(d, t), () => { this.gBuf = []; this.gSm = null; this.resetG(); });
        // the speed readouts paint as a new speed arrives (_speedNow), on the next turn: never inside the SOME/IP callback
        this.car.onSample((d) => {
            if (d.speed === this.speedSeen) return;
            this.speedSeen = d.speed;
            if (!this.speedKick) this.speedKick = setImmediate(() => { this.speedKick = null; this._guard('speed', () => this._speedNow()); });
        });
        this.speedHeld = {};             // _speedHold: per readout unit, the whole number shown and how it last moved
        this.resetG();
        this.score = new ShiftScore(this.car, () => ({
            redline: this.setting('redline'), shiftBefore: this.setting('shiftBefore'), coldGuard: this.setting('coldGuard'),
            mode: this.car.data().demo ? null : this.gradeMode || null,
            // the engine's own limit now and whether it lowers it when cold (0.30.0); none on demo data
            engineMax: this.car.data().demo ? null : this._engMax().now(this._sensor('revLimit'), this.hu && this.hu.revLimit ? this.hu.revLimit.red : null),
        }), this.log);
    }

    /**
     * Connection i to cluster-render, made on first use: 0 is the engine's own; a widget's "conn" asks for 1..3, each
     * with its own 8 layers. Every connection says the engine's name in its hello, ctx.spec.id: in Cat Clusters the
     * app's id for the cluster and '<id>_hud' for the HUD (main.js sets it). cluster-render's loss guard knows apps
     * by that name, so each engine is one app to it, suspected, closed, quarantined and let back in as a whole (never
     * one piece gone and the others left showing frozen readings), and a quarantine of one engine leaves the other
     * drawing. The status lines of our layers carry the same name (_stallsFromStatus). Layers made before a
     * connection is up are replayed by the client when it connects.
     */
    _clientAt(i) {
        while (this.clients.length <= i) {
            const ci = this.clients.length;
            const c = new ClusterRender(this.ctx.spec.id, this.socketPath);
            this.clients.push(c);
            this._wireClientEvents(c, ci);
            if (this.started) { this.log.info('connection ' + (ci + 1) + ' to cluster-render'); c.connect(); }
        }
        return this.clients[i];
    }

    _wireClientEvents(c, ci) {
        const tag = ci ? ' [connection ' + (ci + 1) + ']' : '';
        c.on('ready', () => {
            this.log.info('cluster-render ready' + tag + ' (backend=' + c.backend + (c.hostLayers ? ', hosts from layers' : '') + ')');
            if (ci === 0 && this.waze && this.target === 'panel') this.waze.hosting(c.hostLayers === true);
            if (ci === 0) this._rebuild(); else this._status();
        });
        // the targets' sizes, before 'ready' and before the client sends any pixels again (_sizeFrom)
        c.on('hello', (sizes) => this._guard('hello', () => this._sizeFrom(sizes, ci)));
        // cluster-render's loss guard holds the app back (the cluster went down right after its layers): nothing of
        // it is drawn until the next ignition, and BMW's own cluster shows
        c.on('quarantine', (reason) => {
            this.log.warn('cluster-render quarantined the app until the next ignition' + tag + (reason ? ': ' + reason : ''));
            this._status();
        });
        c.on('disconnected', () => {
            this.log.warn('cluster-render disconnected' + tag + ', client will retry');
            if (ci === this.hostCi && this.waze) this.waze.hostState(null);
            this._status();
        });
        // the Waze map hosted in the theme's window (_mapHost): our host's state, and where the map is
        c.on('hosting', (target, ev) => {
            if (target !== 'map' || ci !== this.hostCi || !this.waze) return;
            this.waze.hostState(ev.state, (ev.reason || '') + (ev.by ? ' (' + ev.by + ')' : ''));
        });
        c.on('host', (target, ev) => {
            if (target !== 'map' || ci !== 0) return;
            this.log.info('cluster-render: the map ' + (ev.into ? 'hosted on ' + ev.into + ' at ' + ev.x + ',' + ev.y + ' ' + ev.w + 'x' + ev.h + (ev.shown === 0 ? ', shown nowhere' : '') : 'on its own slot'));
        });
        c.on('layer', (ref, state, reason) => {
            const key = ci + ':' + ref;
            const old = this.layerStates.get(key);
            const same = old && old.state === state;
            const st = { state, reason, since: same ? old.since : Date.now(), long: same ? old.long : false };
            this.layerStates.set(key, st);
            const name = () => { const w = this._widgetOf(ci, ref); return 'layer ' + ref + tag + (w ? ' (' + w + ')' : ''); };
            if (state === 'error' || (state === 'waiting' && !same)) this.log.warn(name() + ' ' + state + (reason ? ': ' + reason : ''));
            if (state === 'stalled' && !same) {
                // normal for a moment after a rebuild (pixels on their way); a problem only if it lasts
                clearTimeout(this.stallTimers.get(key));
                this.stallTimers.set(key, setTimeout(() => this._guard('stall check', () => {
                    this.stallTimers.delete(key);
                    const now = this.layerStates.get(key);
                    if (now !== st) return;
                    st.long = true;
                    this.log.warn(name() + ' still stalled after ' + STALL_WARN_MS / 1000 + ' s: no pixels reached cluster-render' + (reason ? ' (' + reason + ')' : ''));
                }), STALL_WARN_MS));
            } else if (state !== 'stalled') {
                clearTimeout(this.stallTimers.get(key)); this.stallTimers.delete(key);
                if (old && old.state === 'stalled' && old.long) this.log.info(name() + ' ' + state + ' after ' + ((Date.now() - old.since) / 1000).toFixed(1) + ' s stalled');
            }
            this._statusSoon();
        });
        c.on('target', (name, state, holder, reason) => {
            if (name !== this.target) return;
            this.targetState = { state, holder, reason };
            this.log.info('target ' + name + tag + ' ' + state + (holder ? ' (holder ' + holder + ')' : '') + (reason ? ': ' + reason : ''));
            this._statusSoon();
        });
        c.on('refused', (op, ref, reason) => {
            if (op === 'hud_probe') return;     // a HUD slot probe's refusal (the probe is gone in 0.36): nothing of ours
            const w = this._widgetOf(ci, ref);
            this.log.warn('refused ' + op + ' on ' + ref + tag + (w ? ' (' + w + ')' : '') + ': ' + reason);
            if (!this.refused) this.refused = (w || op) + ': ' + reason;   // the first one, until the next rebuild
            this._statusSoon();
        });
        c.on('budget', (capKb, maxKb, reason) => {
            this.log.info('budget' + tag + ' ' + capKb + '/' + maxKb + ' kb/s (' + reason + ')');
            // the lowest cap of our connections: a big speed number paints slower while it is low (_speedMs)
            const caps = this.budgetCaps || (this.budgetCaps = {});
            caps[ci] = Number(capKb);
            const all = Object.keys(caps).map((k) => caps[k]).filter(isNum);
            this.budgetCap = all.length ? Math.min.apply(null, all) : null;
        });
        c.on('status', (text) => {
            this.log.info('cluster-render status: ' + text);
            this._stallsFromStatus(text);
            const ids = sceneIdsOf(text);
            if (!ids) return;
            const apart = ids.panel !== ids.hud;
            if (apart === this.scenesApart) return;
            this.scenesApart = apart;
            this.log.info(apart ? 'cluster and HUD on their own scenes (panel ' + ids.panel + ', hud ' + ids.hud + '): both apps can show at once'
                : 'cluster and HUD share scene ' + ids.panel + ': one app at a time');
            this.screen.beat();
        });
    }

    /**
     * cluster-render's status lists every layer of every client with its state. After a reconnect it may show our layers
     * without a per-layer event for each (car log Nov 14 2026: "still stalled after 5 s" 3 s after the status had them all
     * shown): when the status shows as many of our layers as we made (all connections say the app's id, so they are
     * counted together), none of them is stalled any more.
     */
    _stallsFromStatus(text) {
        const lines = String(text).split('\n');
        const re = new RegExp('^layer \\d+ \\w+ of ' + String(this.ctx.spec.id).replace(/[^\w-]/g, '') + ' on ' + this.target + ',.*: (shown|hidden)$');   // hidden: a showWhen layer off on purpose
        const shown = lines.filter((l) => re.test(l.trim())).length;
        const mine = this._layerRefs().length;
        if (!mine || shown < mine) return;
        this.layerStates.forEach((st, key) => {
            if (st.state !== 'stalled') return;
            const ci = +key.slice(0, key.indexOf(':'));
            clearTimeout(this.stallTimers.get(key)); this.stallTimers.delete(key);
            if (st.long) this.log.info('layer ' + key.slice(key.indexOf(':') + 1) + (ci ? ' [connection ' + (ci + 1) + ']' : '') + ' shown (cluster-render status)');
            this.layerStates.set(key, { state: 'shown', reason: null, since: Date.now(), long: false });
        });
    }

    /* ---------------- the target's size (cluster-render's hello) ---------------- */

    /**
     * A connection's hello said the targets' sizes ({ hud: [480, 240], ... }; the client's parseTargets). cluster-render
     * moves an F-series car's HUD (HUD Mid 1.5) to slot 0x373 with a 480x240 scene about 10 s after it starts, closes
     * every client that has anything on hud, and the reconnecting client's hello says hud:480x240 (G-series cars keep
     * 800x480). Called before 'ready' and before the client sends any pixels again: every layer, glyph atlas and
     * G-meter asset made for the old size is dropped here, so none of their pixels go up again, and the layout is
     * built for the new size (connection 0's 'ready' rebuilds; another connection's hello rebuilds here when
     * connection 0 is already up). Works either way and for any size; the panel keeps its design size.
     */
    _sizeFrom(sizes, ci) {
        const s = sizes && sizes[this.target];
        if (!Array.isArray(s) || s.length < 2 || !isNum(s[0]) || !isNum(s[1])) return;   // an older service or bench: no sizes
        if (this.target !== 'hud') {
            if ((s[0] !== this.design[0] || s[1] !== this.design[1]) && !this.sizeWarned) {
                this.sizeWarned = true;
                this.log.warn('target ' + this.target + ' is ' + s[0] + 'x' + s[1] + '; the cluster themes are drawn for ' + this.design[0] + 'x' + this.design[1] + ' anyway');
            }
            return;
        }
        this._placeMigrate(s);
        if (s[0] === this.size[0] && s[1] === this.size[1]) return;
        const geo = visible.hudGeometry(s), win = geo.window, key = visible.sizeKey(s);
        this.log.info('target hud is ' + key + ' now (was ' + visible.sizeKey(this.size) + '): layouts for ' + key + ', visible window ' +
            win.x + ',' + win.y + ' ' + win.w + 'x' + win.h + (geo.estimated ? ' (approximate)' : ''));
        // everything made for the old size goes before the client can send it again (its replay went at connect,
        // its pixels go after this): the layers first, so no bind holds an atlas or an envelope back
        this._layerRefs().forEach((r) => r.c.drop(r.ref));
        this.atlases.forEach((a) => a.c.drop(a.ref));
        this.atlases.clear();
        if (this.gEnvTex) {
            this.gEnvTex.forEach((ref, k) => { const c = this.clients[Number(k.slice(0, k.indexOf(':')))]; if (c) c.drop(ref); });
            this.gEnvTex.clear();
        }
        this.widgets.clear();
        this.sheets = [];
        this.placed = [];
        this.pixelBytes = 0;
        this.layerStates.clear();
        this.stallTimers.forEach((t) => clearTimeout(t)); this.stallTimers.clear();
        this.size = s.slice();
        this.geo = geo;
        this.fitPlan = hudFit.plan(this.design, this.size);
        this.resolved = null;
        // connection 0's 'ready' comes right after its hello and rebuilds (a status now would name no layout yet)
        if (ci !== 0 && this.client.ready) this._rebuild();
        else if (ci !== 0) this._status();
    }

    /**
     * The Position settings were chosen for the old size (the F40's x -200, y -120, 80 % worked round the HUD being cut):
     * the first time a HUD size other than the design one is seen, a moved or scaled HUD goes back to the middle at
     * 100 %, once. <data>/hud_size.json remembers the sizes seen ({ seen, last, reset }); an unwritable file is
     * remembered in memory (at most one reset per run).
     */
    _placeMigrate(size) {
        const key = visible.sizeKey(size), file = path.join(this.ctx.dataDir || '.', 'hud_size.json');
        if (!key) return;
        if (!this.sizeMemo) {
            let m = null;
            try { m = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { m = null; }
            this.sizeMemo = {
                seen: m && Array.isArray(m.seen) ? m.seen.filter((x) => typeof x === 'string') : [],
                last: m && typeof m.last === 'string' ? m.last : null,
                reset: m && typeof m.reset === 'string' ? m.reset : null,
            };
        }
        const m = this.sizeMemo;
        let changed = m.last !== key;
        m.last = key;
        if (m.seen.indexOf(key) < 0) {
            const S = this.ctx.settings, dk = visible.sizeKey(this.design);
            if (key !== dk && !this.placeReset && S.item('hudX')) {
                const x = this.setting('hudX') || 0, y = this.setting('hudY') || 0;
                const sc = S.item('hudScale') ? this.setting('hudScale') : 100;
                if (x !== 0 || y !== 0 || (isNum(sc) && sc !== 100)) {
                    this.placeReset = true;
                    this.log.info('HUD position reset to the middle at 100 % (was x ' + x + ', y ' + y + ', ' + sc + ' %): first time on a ' + key +
                        ' HUD, the old place was set for ' + dk);
                    m.reset = new Date().toISOString();
                    // the layers up now are the old size's and go in a moment: not moved first
                    this.placeHold = true;
                    try { S.set('hudX', 0); S.set('hudY', 0); if (S.item('hudScale')) S.set('hudScale', 100); } finally { this.placeHold = false; }
                }
            }
            m.seen.push(key);
            changed = true;
        }
        if (!changed) return;
        try { fs.writeFileSync(file, JSON.stringify(m)); } catch (e) {
            if (!this.sizeMemoWarned) { this.sizeMemoWarned = true; this.log.warn('cannot save ' + file + ' (' + e.message + '); the HUD sizes seen are kept until the app stops'); }
        }
    }

    /**
     * The layout to draw for `name` at the target's size now (hud_fit.js resolve): { layout, source: 'design' | 'hand' |
     * 'fit', fit, file, notes }. At the design size layouts.load; at another the hand-made <name>@WxH.json (the data
     * folder's, else the built-in one), else the design layout fitted; a calibration layout without its own file
     * throws. No side effects but its notes, each logged once per run. Throws when the layout can't be used.
     */
    _resolveLayout(name) {
        const r = hudFit.resolve({ name, layouts: this.layouts, text: this.text, design: this.design, size: this.size, geo: this.geo,
            plan: this.fitPlan, cal: !!CAL_LAYOUTS[name] });
        // a fitted layout's grown text boxes overlap, and overlapping image widgets never share a sheet: spread over more
        // connections ("conn") where one would need more layers than cluster-render draws, one left for the DEMO tag
        // every layout gets. Here, on every widget (any toggle or theme), so the copy is fine as it is wherever it goes:
        // the rebuild, and the Studio's constructor (IPC resolve), whose saved <name>@WxH.json is drawn as hand-made
        if (r.source === 'fit' && r.layout && Array.isArray(r.layout.widgets)) {
            const L = r.layout;
            r.spread = hudFit.spread(L.widgets, (l) => HudApp.planBudget(l, this.size, L.packWaste).counts, LAYER_BUDGET - 1, MAX_CONN);
        }
        if (r.notes && r.notes.length && r.source === 'hand') {
            if (!this.resolveNoted) this.resolveNoted = new Set();
            r.notes.forEach((n) => { if (!this.resolveNoted.has(n)) { this.resolveNoted.add(n); this.log.info(n); } });
        }
        return r;
    }

    start() {
        this.log.info('connecting to cluster-render at ' + this.socketPath);
        this.started = true;
        this.clients.forEach((c) => c.connect());
        this.tickTimer = setInterval(() => this._guard('tick', () => this._tick()), TICK_MS);
        // Auto theme: check for sunrise / sunset once a minute; the status line too
        this.themeTimer = setInterval(() => this._guard('theme check', () => {
            this._mapDimTick();                             // the map at night: a uniform, at once, also while driving
            if (this._themeName() !== this.themeName || this._nightDim() !== this.nightOn || this._hudHoliday() !== (this.hudHoliday || null) ||
                this._holidayNow() !== (this.holidayAt || null)) {
                // a change by the clock (sunset, sunrise, auto theme, holiday) waits for the next stop while driving: a
                // rebuild takes every layer down, and the speed would leave the cluster for a second or two
                if (this._moving()) { if (!this.rebuildAtStop) this.log.info('theme change waits for a stop'); this.rebuildAtStop = true; }
                else this._rebuild();
            }
            this._status();
            if (this.client.ready) this.client.status();      // the scene ids (scenesApart) can change: guard, update
        }), 60000);
        this.statusTimer = setInterval(() => this._guard('status', () => this._status()), 5000);
        if (this.target === 'hud') this.claimTimer = setInterval(() => this._guard('hud claim', () => this._hudClaim()), CLAIM_MS);
        this._status();
        this._startDme();
        if (this.waze) { this.waze.start(); this._wazeWant(); }
        this.screen.start();
    }

    /** Waze's map on the panel only while the setting is on and the theme shown has a map window. */
    _wazeWant() {
        if (!this.waze) return;
        const on = !!(this.started && this.setting('mapInTheme') === true && this.mapLayout);
        this.waze.want(on);
        this._mapHost(on ? this.mapRect : null);
    }

    /**
     * Where the layout's map window hosts the map: the first widget with holeWhen "mapUp" and a hole, the hole inset
     * by holeInset (what shows through), on that widget's connection. The map's part: MAP_SLOT's pixels under the
     * window, 1:1, or scaled down to fit the map where the window is bigger, centred where it was. Null under 64x32.
     * A low window (its height at MAP_SMALL_K fits the frame: Track, M) shows a part of the window's shape instead,
     * MAP_SMALL_K (or as much as fits the frame's width) to the window, centred across the frame, the car at MAP_CAR_AT
     * of its height: 1:1 it cut the car (0.28.0). The others (GT3, M view, Sport, Vector) are as before. The copy of the
     * centre screen ignores the part (Maps on cluster fits its whole crop into the window).
     */
    _mapHostRect(layout) {
        const w = layout.widgets.find((x) => x.holeWhen === 'mapUp' && Array.isArray(x.hole) && x.hole.length === 4 && x.hole.every(isNum));
        if (!w) return null;
        const inset = isNum(w.holeInset) ? w.holeInset : 6;
        const r = { conn: this._connOf(w), x: Math.round(w.hole[0] + inset), y: Math.round(w.hole[1] + inset),
            w: Math.round(w.hole[2] - 2 * inset), h: Math.round(w.hole[3] - 2 * inset) };
        if (r.w < 64 || r.h < 32) return null;
        const clamp = (v, hi) => Math.max(0, Math.min(hi, Math.round(v)));
        if (r.h / MAP_SMALL_K <= MAP_SLOT[3]) {
            const k = Math.max(MAP_SMALL_K, r.w / MAP_SLOT[2]);
            r.src_w = Math.min(MAP_SLOT[2], Math.round(r.w / k));
            r.src_h = Math.min(MAP_SLOT[3], Math.round(r.h / k));
            r.src_x = clamp(MAP_SLOT[2] / 2 - r.src_w / 2, MAP_SLOT[2] - r.src_w);
            r.src_y = clamp(MAP_CAR_Y - MAP_CAR_AT * r.src_h, MAP_SLOT[3] - r.src_h);
            return r;
        }
        const k = Math.max(1, r.w / MAP_SLOT[2], r.h / MAP_SLOT[3]);
        r.src_w = Math.min(MAP_SLOT[2], Math.round(r.w / k));
        r.src_h = Math.min(MAP_SLOT[3], Math.round(r.h / k));
        r.src_x = clamp(r.x + r.w / 2 - MAP_SLOT[0] - r.src_w / 2, MAP_SLOT[2] - r.src_w);
        r.src_y = clamp(r.y + r.h / 2 - MAP_SLOT[1] - r.src_h / 2, MAP_SLOT[3] - r.src_h);
        return r;
    }

    /**
     * Ask cluster-render to host Waze's map in the theme's window (r from _mapHostRect), or end it (null). Sent only when
     * it changes; the client keeps it and sends it again after a reconnect, and only to a service with host_layers.
     */
    _mapHost(r) {
        if (!this.waze || this.target !== 'panel') return;
        const key = r ? [r.conn, r.x, r.y, r.w, r.h, r.src_x, r.src_y, r.src_w, r.src_h].join(',') : '';
        if (key === this.hostKey) return;
        if (this.hostCi !== null && this.clients[this.hostCi]) this.clients[this.hostCi].unhost('map');
        const was = this.hostKey;
        this.hostKey = key;
        this.hostCi = r ? r.conn : null;
        this.waze.hostState(null);
        if (!r) { if (was) this.log.info('waze: map host ended'); return; }
        this._clientAt(r.conn).host('panel', { target: 'map', x: r.x, y: r.y, w: r.w, h: r.h, src_x: r.src_x, src_y: r.src_y, src_w: r.src_w, src_h: r.src_h });
        this.log.info('waze: map host at ' + r.x + ',' + r.y + ' ' + r.w + 'x' + r.h + ', the map\'s ' + r.src_w + 'x' + r.src_h + ' at ' + r.src_x + ',' + r.src_y +
            ', connection ' + (r.conn + 1) + (this.clients[r.conn].ready ? (this.clients[r.conn].hostLayers ? '' : ' (kept: this cluster-render can\'t host)') : ' (sent once connected)'));
    }

    /**
     * Boost, intake, fuel % and hybrid battery from the car's units (config.dme), over the read-only link, and 0.27.0's
     * readouts (sensors.js POLL through kit/dids.js DidPoller: gearbox oil, xDrive, oil pressure, rail, ...).
     * The app's two engines (the cluster and the HUD, one process) share one poller: the diagnostic transport turns a
     * request away while it is busy with another (diag.js send), so two pollers would keep delaying each other. main.js
     * sets dmeOff on the one that doesn't poll and dmePeers on the one that does; that one asks for whatever any of
     * them shows and hands every one the values. When the other engine failed to start, each polls on its own.
     * One request at a time (busy), every POLL_TICK_MS at most one of the readouts' asks, after boost and the older
     * values and waiting DidPoller.TIMEOUT_MS at most, so they never take the link from boost; nothing in demo, nothing
     * a readout doesn't show (but the engine's allowed maximum every REV_COLD_MS while the oil is cold, a theme shows
     * and the head unit doesn't send it, for the log: does a cold B48 cut off lower?).
     * The trip recorder (this.recHooks, shared/recorder.js) asks for its own set through the same asks: want(id) gives its
     * pace in ms (0: not now); a readout row takes it as DidPoller's background want (also): a step goes to the recorder
     * only when no readout a theme shows is due, so a theme's readouts keep the pace they have with the recorder off
     * (its wake() at a trip's start tries quiet units as background steps too). Every value read goes to its put(id, v)
     * too (boost in bar relative, intake C, fuelPct %, baro kPa, the rest in sensors.js units). Nothing else changes:
     * one request at a time, boost first, nothing in demo, the 400 ms tick.
     */
    _startDme() {
        if (this.dmeOff) return;
        const all = [this].concat(this.dmePeers || []);
        const any = (f) => all.some(f);
        const put = (vals) => all.forEach((e) => Object.assign(e, vals));
        // the recorder's pace for an id (0 without hooks, on a throw or a non-number), and a value handed to it (silent)
        const recMs = (id) => {
            const h = this.recHooks;
            if (!h || typeof h.want !== 'function') return 0;
            try { const ms = h.want(id); return isNum(ms) && ms > 0 ? ms : 0; } catch (e) { return 0; }
        };
        const tap = (id, v) => {
            const h = this.recHooks;
            if (h && typeof h.put === 'function') { try { h.put(id, v); } catch (e) { /* the recorder never stops the readouts */ } }
        };
        const dme = this.config.dme;
        const hasBoost = !!(dme && Array.isArray(dme.boost) && dme.boost.length);
        const hasIntake = !!(dme && Array.isArray(dme.intake) && dme.intake.length);
        let rd = null, link = null, busy = false, baro = 101.3, baroAt = 0, intakeAsk = 0, hvAsk = 0, hvMiss = 0, fuelAsk = 0, fuelMiss = 0;
        try {
            // the kit's read-only link: anything but a read (22 / OBD 01) is refused before it leaves the head unit.
            // silentAfter Infinity: never skip a unit that stopped answering; the retry timers below pace that.
            const { ReadOnlyDiag } = require('./kit/readonly-diag');
            const { DidReader, DidPoller } = require('./kit/dids');
            link = new ReadOnlyDiag(this.ctx.signals, this.log, { silentAfter: Infinity });
            Promise.resolve().then(() => link.init()).catch((e) => this.log.info('engine unit link not available: ' + (e && e.message || e)));
            rd = new DidReader(link, { ecu: (dme && dme.ecu) || 18 });
            // the readouts: each sensor's candidates (app.json config.dme.<id> replaces sensors.js's), its own pace
            const poll = this.sensPoll = new DidPoller(new DidReader(link, { ecu: (dme && dme.ecu) || 18 }), this.log,
                { ready: () => link.ready, baro: () => baro, names: sensors.UNIT_NAMES });
            all.forEach((e) => { e.sensPoll = poll; });
            // the recorder wakes the poller at each trip's start (units asleep at the app's start are tried again)
            if (this.recHooks && typeof this.recHooks.poll === 'function') { try { this.recHooks.poll(poll); } catch (e) { /* no recorder */ } }
            Object.keys(sensors.POLL).forEach((id) => {
                const src = sensors.POLL[id], over = dme && Array.isArray(dme[id]) && dme[id].length ? dme[id] : null;
                let row = null;
                const wantRev = () => {           // the engine's allowed maximum: only while the head unit doesn't send it
                    const h = this.hu && this.hu.revLimit;
                    if (h && isNum(h.v)) return false;
                    const oil = this.car.data().oil;
                    // the cold reads for the log only while a theme shows (none while BMW's own shows, the car switches off...)
                    return any((e) => e.sensNeeds && e.sensNeeds.revLimit) || (any((e) => !!e.shownW) && isNum(oil) && oil < 80 && Date.now() - row.at >= REV_COLD_MS);
                };
                const themeWants = id === 'revLimit' ? wantRev : () => any((e) => e.sensNeeds && e.sensNeeds[id]);
                row = poll.add({
                    key: id, list: over || src.list, everyMs: src.every,
                    // what a theme shows first, at its own pace; the recorder's pace as a background want (DidPoller
                    // also): asked only on a step no shown readout is due for, so the themes' readouts keep their pace
                    want: themeWants,
                    also: () => recMs(id),
                    put: (v) => {
                        if (id === 'revLimit') this._revLimitLog(v);
                        const at = Date.now(), staleMs = Math.max(10000, src.every * 4);
                        all.forEach((e) => { (e.sensVals || (e.sensVals = {}))[id] = { v, at, staleMs }; });
                        tap(id, v);
                    },
                });
            });
        } catch (e) { this.log.info('engine unit boost off: ' + (e && e.message || e)); return; }
        const poll = this.sensPoll;
        const baroWanted = () => poll.rows.some((r) => r.cands.some((k) => k.c.baro && !k.gone) && r.at && Date.now() - r.at < 5000);
        // the link's own counts (readonly-diag.js stats), once a minute when it was used: how the shared link copes
        let linkAt = Date.now(), linkWas = null;
        const linkLine = (now) => {
            if (now - linkAt < 60000) return;
            linkAt = now;
            const s = link && link.stats;
            if (!s || !isNum(s.sent)) return;
            const was = linkWas || { sent: 0, replies: 0, missed: 0, silent: 0, blocked: 0, ms: 0, timed: 0 };
            linkWas = Object.assign({}, s);
            if (s.sent === was.sent) return;
            const d = (k) => (isNum(s[k]) ? s[k] : 0) - (isNum(was[k]) ? was[k] : 0), timed = d('timed');
            this.log.info('diag link, last minute: sent ' + d('sent') + ', replies ' + d('replies') + ', avg ' + (timed > 0 ? Math.round(d('ms') / timed) : '-') +
                ' ms, missed ' + d('missed') + ', silent ' + d('silent') + ', blocked ' + d('blocked'));
        };
        this.dmeTimer = setInterval(() => this._guard('engine unit boost', () => {
            const now = Date.now();
            linkLine(now);
            // boost only for an engine whose sport display signal (each has its own Car) has gone quiet, or the recorder's
            // (its want('boost') follows its own sport display value the same way)
            const wantBoost = hasBoost && (any((e) => e.needsBoost && now - e.boostFesAt >= FRESH_MS) || recMs('boost') > 0);
            const wantIntake = hasIntake && (any((e) => e.needsIntake) || recMs('intake') > 0) && now - intakeAsk >= 2000;   // a temperature: every 2 s is plenty
            const wantHv = any((e) => e.needsHv) && now - hvAsk >= (hvMiss >= 3 ? HV_RETRY_MS : HV_EVERY_MS);
            const wantFuel = (any((e) => e.needsFuel) || recMs('fuelPct') > 0) && now - fuelAsk >= (fuelMiss >= 3 ? FUEL_RETRY_MS : FUEL_EVERY_MS);
            if (busy || this.car.data().demo) return;
            const wantPoll = poll.due(now);
            if (!wantBoost && !wantIntake && !wantHv && !wantFuel && !wantPoll) return;
            busy = true;
            (async () => {
                if (wantFuel) {
                    fuelAsk = now;
                    const v = await rd.read(FUEL_OBD);
                    if (isNum(v)) {
                        if (fuelMiss >= 3 || !isNum(this.fuelObd)) this.log.info('fuel level: ' + v.toFixed(0) + ' % from the engine unit (OBD 2F)');
                        put({ fuelObd: v, fuelObdAt: Date.now() }); fuelMiss = 0;
                        tap('fuelPct', v);
                    } else if (++fuelMiss === 3) {
                        this.log.info('fuel level: the engine unit gives no OBD 2F (' + ((rd.raws[rd.key(FUEL_OBD)] || {}).why || '?') + '); litres / tank size, asked again every 5 min');
                    }
                }
                if (wantHv) {
                    hvAsk = now;
                    const v = await rd.read(HV_SOC);
                    if (isNum(v)) {
                        if (hvMiss >= 3 || !isNum(this.hvSoc)) this.log.info('hybrid battery: ' + v.toFixed(1) + ' % from the battery unit (SME 0x07, DDBC)');
                        put({ hvSoc: v, hvSocAt: Date.now() }); hvMiss = 0;
                    } else if (++hvMiss === 3) {
                        this.log.info('hybrid battery: no answer from the battery unit (' + ((rd.raws[rd.key(HV_SOC)] || {}).why || '?') + '); asked once a minute');
                    }
                }
                if (wantIntake) {
                    intakeAsk = now;
                    const t = await rd.value('intake', dme.intake);
                    if (isNum(t)) { put({ intakeDme: t, intakeDmeAt: Date.now() }); tap('intake', t); }
                }
                // the outside air pressure, once a minute, for boost and the readouts made relative (baro: true)
                if ((wantBoost || baroWanted()) && now - baroAt > 60000 && dme && Array.isArray(dme.baro)) {
                    baroAt = now;
                    const b = await rd.value('baro', dme.baro);
                    if (isNum(b)) { baro = b; tap('baro', b); }
                }
                if (wantBoost) {
                    const m = await rd.value('boost', dme.boost);
                    if (isNum(m)) { put({ boostDme: (m - baro) / 100, boostDmeAt: Date.now() }); tap('boost', (m - baro) / 100); }
                }
                // the readouts after boost, one ask (DidPoller: a TIMEOUT_MS wait at most, a step ends at a silence), so a
                // silent gearbox or xDrive unit never holds boost from the engine unit past FRESH_MS
                if (wantPoll) await poll.step(Date.now());
            })().catch((e) => this.log.info('engine unit boost: ' + (e && e.message || e))).then(() => { busy = false; });
        }), POLL_TICK_MS);
    }

    /** The engine's allowed maximum read by diagnostics (DME 5544): its changes with the oil temperature, 20 lines. */
    _revLimitLog(v) {
        this._engMax().feed(v, null, this.car.data().oil, this._limitMoving());   // 0.30.0: the cold shift point (shift_score.js EngineMax)
        if (v === this.revDiagLast || (this.revDiagLogs = (this.revDiagLogs || 0) + 1) > 20) return;
        this.revDiagLast = v;
        const oil = this.car.data().oil;
        this.log.info('rev limit from the engine (diagnostics): ' + v + ' rpm' + (isNum(oil) ? ', oil ' + Math.round(oil) + ' C' : ''));
    }

    /** Whether the engine's limit may teach "proven" now (shift_score.js EngineMax feed): the car's own data, moving
     *  (5 km/h or more) in a forward gear, not in P, N or R (a limiter there is not the cold one). */
    _limitMoving() {
        const d = this.car && this.car.data();
        return !!d && !d.demo && isNum(d.speed) && d.speed >= 5 && d.stage !== 'P' && d.stage !== 'N' && d.stage !== 'R';
    }

    /** The engine's own cold limit, learned and kept in <data>/engine_max.json (shift_score.js EngineMax); logged by the
     *  engine that polls the engine unit only (both learn). */
    _engMax() {
        if (!this.engMaxS) {
            this.engMaxS = new ShiftScore.EngineMax(path.join(this.ctx.dataDir || '.', 'engine_max.json'), { info: (s) => { if (!this.dmeOff) this.log.info(s); } });
        }
        return this.engMaxS;
    }

    stop() {
        if (this.alertsDemo) this._guard('alerts demo stop', () => this.alertsDemo.stop('app stop', 'app'));
        if (this.camsDemo) this._guard('cams demo stop', () => this.camsDemo.stop('app stop', 'app'));
        clearInterval(this.tickTimer);
        clearInterval(this.themeTimer);
        clearInterval(this.statusTimer);
        clearInterval(this.dmeTimer);
        clearInterval(this.claimTimer);
        if (this.speedKick) { clearImmediate(this.speedKick); this.speedKick = null; }
        clearTimeout(this.statusAskT);
        clearTimeout(this.diagTimer); this.diagTimer = null;
        this.vstate.stop();
        this.stallTimers.forEach((t) => clearTimeout(t)); this.stallTimers.clear();
        if (this.waze) this._guard('waze stop', () => this.waze.stop());
        if (this.directions) this._guard('directions stop', () => this.directions.stop());
        this._guard('screen stop', () => this.screen.stop());
        this.clients.forEach((c) => c.close());
        this.atlases.clear();
        if (this.gEnvTex) this.gEnvTex.clear();
    }

    /**
     * The glyph atlas of a font on a connection: an R8 asset of the font's characters in equal cells (cols x
     * rows), made on first use and kept while the connection lives (the client re-sends it by itself after a
     * reconnect). A widget's effect layer samples it; nothing is drawn by the asset itself.
     */
    _atlas(fontName, ci) {
        const key = ci + ':' + fontName;
        if (this.atlases.has(key)) return this.atlases.get(key);
        const font = this.text.loadFont(fontName), glyphs = font.metrics.glyphs;
        const chars = Object.keys(glyphs).filter((ch) => ch.length === 1 && ch >= ' ' && ch <= '~').sort().slice(0, 64);
        if (!chars.length) throw new Error('font "' + fontName + '" has no printable glyphs for an atlas');
        const cellW = Math.max(1, Math.ceil(Math.max.apply(null, chars.map((ch) => glyphs[ch].advance)))) + 2;
        const cellH = font.metrics.cellHeight;
        const cols = Math.max(1, Math.min(16, Math.floor(2048 / cellW))), rows = Math.ceil(chars.length / cols);
        const w = cols * cellW, h = rows * cellH;
        const buf = Buffer.alloc(w * h, 0);
        chars.forEach((ch, i) => {
            const cell = this.text.mask(cellW, cellH, ch, { font: fontName, align: 'center' });
            const cx = (i % cols) * cellW, cy = Math.floor(i / cols) * cellH;
            for (let y = 0; y < cellH; y++) cell.copy(buf, (cy + y) * w + cx, y * cellW, (y + 1) * cellW);
        });
        const c = this._clientAt(ci);
        const ref = c.asset({ target: this.target, format: 'r8', w, h, sampling: 'bilinear' });
        if (!ref) throw new Error('font "' + fontName + '": atlas asset refused (' + w + 'x' + h + ')');
        c.pixels(ref, null, buf);
        const a = { ref, c, ci, cols, rows, cellW, cellH, chars, bytes: w * h * 2 };
        this.atlases.set(key, a);
        this.log.info('glyph atlas "' + fontName + '"' + (ci ? ' on connection ' + (ci + 1) : '') + ': ' + chars.length + ' glyphs in ' +
            cellW + 'x' + cellH + ' cells, ' + w + 'x' + h + ' R8 asset, ' + mib(a.bytes) + ' of pixel memory');
        return a;
    }

    _atlasBytes() {
        let n = 0;
        this.atlases.forEach((a) => { n += a.bytes; });
        return n;
    }

    /**
     * A G-meter's envelope asset (R8, G_ENV_TEX x 1, 128 bytes of pixel memory), kept per connection and widget id across
     * rebuilds like the glyph atlases (the client re-sends it after a reconnect); the update fills it. Null if refused.
     */
    _gEnvAsset(x) {
        if (!this.gEnvTex) this.gEnvTex = new Map();
        const key = x.ci + ':' + x.w.id;
        if (this.gEnvTex.has(key)) return this.gEnvTex.get(key);
        const ref = x.c.asset({ target: this.target, format: 'r8', w: G_ENV_TEX, h: 1 });
        if (!ref) { this.log.warn('widget "' + x.w.id + '": envelope asset refused; the G-meter draws without it'); return null; }
        x.c.pixels(ref, null, Buffer.alloc(G_ENV_TEX, 0));
        this.gEnvTex.set(key, ref);
        return ref;
    }

    /** The glyph codes of a text in an atlas widget's cells, aligned; -1 is an empty cell. */
    _atlasCodes(x, s) {
        const a = x.atlas, n = x.cells, text = String(s).slice(0, n);
        const pad = n - text.length, w = x.w;
        const lead = w.align === 'right' ? pad : w.align === 'center' ? Math.floor(pad / 2) : 0;
        const codes = [];
        for (let i = 0; i < 32; i++) {
            const j = i - lead;
            const ch = j >= 0 && j < text.length ? text[j] : null;
            const k = ch === null ? -1 : a.chars.indexOf(ch);
            codes.push(i < n && ch !== null ? (k < 0 ? a.chars.indexOf(' ') : k) : -1);
        }
        return codes;
    }

    _guard(what, fn) {
        try { fn(); } catch (e) { this.log.error('hud ' + what + ': ' + (e && e.stack || e)); }
    }

    /* ---------------- status line (the center screen's first row) ---------------- */

    /** fn(text) whenever the status line changes. */
    onStatus(fn) { this.statusListeners.push(fn); if (this.lastStatus) fn(this.lastStatus); }

    /** The layout name to show now: per drive mode when that's on and known, else the plain setting. */
    _layoutName() {
        if (this.screen && this.screen.yielded) return 'off';
        if (this.claimBy) return 'off';
        if (this.wocHeld) return 'off';                 // 0.34 smart HUD: Maps on cluster's map has the HUD for a route (_wocCheck)
        if (this.vstate.hold()) return 'off';           // the switch-off guard (_vehKeep keeps what is up at 8)
        const name = this._chosenName();
        if (CAL_LAYOUTS[name] && this._calHeld()) return 'off';   // 0.36.0: a calibration picture only when parked
        return name;
    }
    /** 0.36.0: a calibration layout may not show now: dropped on the move (until picked again), or the car's own speed is
     *  CAL_DROP_KMH or more (car.js moving: the car's samples, never the demo's). */
    _calHeld() { return this.calDropped === true || this._calMoving(); }
    _calMoving() { return !!this.car && typeof this.car.moving === 'function' && this.car.moving(CAL_DROP_KMH) === true; }
    /** 0.36.0, every tick: a calibration layout picked while the car moves is dropped (logged once), the layout made again. */
    _calCheck() {
        if (this.calDropped || !this._calMoving()) return false;
        const name = this._chosenName();
        if (!CAL_LAYOUTS[name]) return false;
        this.calDropped = true;
        this.log.info('calibration ' + name + ' dropped: the car moves; it shows again when picked while parked');
        if (this.activeName !== this._layoutName()) { this._rebuild(); return true; }
        this._status();
        return false;
    }
    /** 0.36.0: c_inSportInd, "same" or one of SPORT's themes. Its own app.json options are only "same" (each option is a
     *  string in every one of the 33 RHMI locale files, and the package's gzip is at its limit there), so it is checked
     *  against c_inSport's (setting() asks here); anything else is "same". */
    _sportIndTheme() {
        const v = this.ctx.settings.get(SPORT_IND_KEY), sport = this.ctx.settings.item('inSport');
        return v && v !== 'same' && sport && (sport.options || []).some((o) => o[0] === v) ? v : 'same';
    }
    /** The layout the driver picked for now, before anything that makes us step aside; for own = { mode, variant, phev }:
     *  for that drive mode instead of the one now (the car's own while the drive demo plays). */
    _chosenName(own) {
        if (this.setting('on') === false) return 'off';     // the page's on / off switch (c_on / h_on), the choice kept
        const mode = own ? own.mode : this.driveMode, phev = own ? own.phev : this.drivePhev, variant = own ? own.variant : this.driveVariant;
        if (this.setting('byMode') === true && phev) {
            const v = this.setting(PHEV_KEY[phev]);
            if (v && v !== 'same') return v;
        }
        // 0.36.0: SPORT INDIVIDUAL's own theme ("same": SPORT's below); the HUD engine has no such setting
        if (this.setting('byMode') === true && mode === 'sport' && variant === 'individual') {
            const v = this.setting(SPORT_IND_KEY);
            if (v && v !== 'same') return v;
        }
        if (this.setting('byMode') === true && mode && MODE_KEY[mode]) {
            const v = this.setting(MODE_KEY[mode]);
            if (v) return v;
        }
        return this.setting('hudLayout');
    }

    /**
     * Another kit app (Redline) holding the HUD: step aside while its claim is fresh, come back when it lets go.
     * Every second; also tells the other apps whether we are on (HudClaim.standing).
     */
    _hudClaim() {
        const others = HudClaim.others(CLAIM_ID);
        const by = others.length ? others[0] : null;
        if (by !== this.claimBy) {
            this.claimBy = by;
            this.log.info(by ? 'HUD claim: ' + by + ' has the HUD, stepping aside' : 'HUD claim: the HUD is free again');
            this._rebuild();
        }
        const want = this._chosenName();
        HudClaim.standing(CLAIM_ID, !!(want && want !== 'off'));
        this._wocCheck();                               // 0.34 smart HUD: the fallback, every second (waze.js onHud is the quick way)
    }
    /** 0.34 smart HUD (hud_auto.js): Maps on cluster's HUD map has the HUD for a route, or comes in 3 s. HUD engine only. */
    _wocHeld() {
        if (this.target !== 'hud' || this.setting('on') === false) return false;
        const A = hudAutoMod();
        if (!A) return false;                           // no module: as 0.33, never
        const wz = this.wocPeer && this.wocPeer.waze;
        try { return A.wocYield(wz ? wz.st : null); } catch (e) { return false; }
    }
    /** waze.js onHud (main.js) and the claim timer: step aside or come back, at once; a rebuild only when the layout to draw changed. */
    _wocCheck() {
        this._wocSync();
        if (this._layoutName() !== this.activeName) this._rebuild();
    }
    /** wocHeld as of now (_wocCheck, and every rebuild: it went false while the HUD's switch was off, and the switch turned
     *  on mid-route must not draw our layout over the map until the next claim tick). */
    _wocSync() {
        const held = this._wocHeld();
        if (held !== this.wocHeld) {
            this.wocHeld = held;
            this.log.info(held ? 'smart HUD: Maps on cluster\'s map has the HUD while a route runs: nothing drawn' : 'smart HUD: no route: the HUD is ours again');
        }
    }
    /** 0.34 smart HUD, while stepped aside (wocHeld): Maps on cluster's HUD map now (hud_auto.js wocMap: 'up', 'coming' or
     *  'lost'), with its hud_why and hud_others for the page's words; null otherwise. Never throws. */
    wocMapNow() {
        if (!this.wocHeld) return null;
        try {
            const A = hudAutoMod(), wz = this.wocPeer && this.wocPeer.waze, st = wz ? wz.st : null;
            const now = A && typeof A.wocMap === 'function' ? A.wocMap(st) : '';
            return now ? { now, why: st.map.hud_why, others: st.map.hud_others || '' } : null;
        } catch (e) { return null; }
    }
    /**
     * 0.34.0 HUD Auto: what the Auto layout shows now (hud_auto.js autoState: { cold, full, line }; null without the
     * module), worked out again only when 250 ms of the steady clock went by (or it went back): this.drive.mono(), the
     * process's hrtime, which a time set by GPS does not move. The full-load stab comes from the signal probe in the same
     * clock (loadPeer, main.js); the tyre card from the cluster's engine (wocPeer.tyreWatch), stamped by the wall clock.
     */
    _autoNow() {
        const A = hudAutoMod();
        if (!A) return null;
        let t = null;
        try { t = this.drive.mono(); } catch (e) { t = null; }
        if (!isNum(t)) return this.auto;
        if (!(t - this.autoAt >= 250 || t < this.autoAt)) return this.auto;
        this.autoAt = t;
        const get = (fn, none) => { try { return fn(); } catch (e) { return none; } };
        const o = {
            oil: get(() => this._raw('oil'), null),
            gbox: get(() => this._raw('gearboxOil'), null),
            seq: this.driveSeq || 0,
            demo: get(() => !!this.car.data().demo, false),
            fullLoadAt: get(() => (this.loadPeer && typeof this.loadPeer.fullLoadAt === 'function' ? this.loadPeer.fullLoadAt() : null), null),
            runText: get(() => { const c = this.runs ? this.runs.card() : null; return c ? this.runs.constructor.hudText(c) : ''; }, ''),
            tyre: get(() => (this.wocPeer && this.wocPeer.tyreWatch ? this.wocPeer.tyreWatch.note(Date.now()) : null), null),
        };
        this.auto = get(() => A.autoState(this.autoMem, t, t, o), null);
        return this.auto;
    }

    /**
     * The switch-off guard (vehicle_state.js) at a rebuild: true = keep the layers that are up and make none (the car's
     * drive readiness starting, 8, or a state we don't know); the rebuild waits for the state to clear. Otherwise the
     * rebuild goes on, and draws nothing while the state holds new layers back (_layoutName 'off').
     */
    _vehKeep() {
        if (this.vstate.hold() && !this.vstate.drop() && this.widgets.size) {
            if (!this.vehPending) this.log.info('vehicle state ' + this.vstate.text() + ': the layers that are up stay, no new ones until the car is on');
            this.vehPending = true;
            return true;
        }
        this.vehHeld = this.vstate.hold();
        if (!this.vehHeld) this.vehPending = false;
        return false;
    }
    /** The vehicle state changed: drop at switch-off, build again once it is back to normal. */
    _vehicleState() {
        if (this.vstate.drop()) this._rebuild();
        else if (!this.vstate.hold() && (this.vehHeld || this.vehPending)) this._rebuild();
        else this._status();
    }

    _layoutLabel(name) {
        const lay = this.ctx.settings.item('hudLayout');
        const o = lay && (lay.options || []).find((x) => x[0] === name);
        return o ? o[1] : CAL_NAMES[name] || name;
    }

    /** The first widget on that layer, for the logs; a sheet is named by its first member plus how many more it holds. */
    _widgetOf(ci, ref) {
        let id = null, n = 0;
        this.widgets.forEach((x) => { if (x.ci === ci && x.ref === ref) { if (!id) id = x.w.id; n++; } });
        return n > 1 ? id + ' +' + (n - 1) : id;
    }

    /** Every layer of the layout now (effects, sheets and own image layers), each once: { c, ci, ref, key }. */
    _layerRefs() {
        const refs = [], seen = {};
        this.widgets.forEach((x) => {
            const key = x.ci + ':' + x.ref;
            if (!seen[key]) { seen[key] = true; refs.push({ c: x.c, ci: x.ci, ref: x.ref, key }); }
        });
        return refs;
    }

    /** How many connections the layout now uses. */
    _connCount() {
        const seen = {};
        this.widgets.forEach((x) => { seen[x.ci] = true; });
        return Object.keys(seen).length;
    }

    /** The connection a widget asks for ("conn", 0..3; 0 the app's own). */
    _connOf(w) {
        const n = isNum(w.conn) ? Math.floor(w.conn) : 0;
        return Math.max(0, Math.min(MAX_CONN - 1, n));
    }

    /** Layers per connection in a plan: [n on connection 1, n on 2, ...]. */
    _connCounts(plan) {
        const counts = [];
        plan.forEach((e) => { counts[e.conn] = (counts[e.conn] || 0) + 1; });
        for (let i = 0; i < counts.length; i++) counts[i] = counts[i] || 0;
        return counts;
    }

    _layerCount(n) { return n === 1 ? '1 layer' : n + ' layers'; }

    _statusSoon() {
        if (this._statusT) return;
        this._statusT = setTimeout(() => { this._statusT = null; this._guard('status', () => this._status()); }, 500);
    }

    /** ", 3 of 5 layers drawn (2 waiting: <reason>)" while some layers aren't shown; "" when all are. Counts layers, not widgets. */
    _drawnNote() {
        const ts = this.targetState;
        if (ts && (ts.state === 'waiting' || ts.state === 'parked') && ts.holder) {
            return ts.holder === 'foreign' ? ', waiting: another app has this display' : ', waiting: BMW is using this display';
        }
        const refused = this.refused ? ', refused ' + this.refused : '';
        const refs = this._layerRefs();
        if (!refs.length) return refused;
        let shown = 0, why = null, whyN = 0;
        refs.forEach((r) => {
            const st = this.layerStates.get(r.key);
            if (st && (st.state === 'shown' || st.state === 'hidden')) shown++;     // hidden: a showWhen layer off on purpose
            else if (st) { whyN++; if (!why) why = st.state + (st.reason ? ': ' + st.reason : ''); }
        });
        if (shown === refs.length || (!why && !shown)) return refused;
        return ', ' + shown + ' of ' + this._layerCount(refs.length) + ' drawn' + (why ? ' (' + whyN + ' ' + why + ')' : '') + refused;
    }

    statusText() {
        const q = this.client.quarantined;
        if (!this.client.ready && q) return this.label + ' off until the next ignition: cluster-render holds it back' + (typeof q === 'string' ? ' (' + q + ')' : '') + "; BMW's own cluster shows";
        if (!this.client.ready) {
            let there = false;
            try { there = fs.existsSync(this.socketPath); } catch (e) { /* treat as missing */ }
            return there ? this.label + ': connecting to cluster-render' : this.label + ' off: cluster-render is not installed or not running';
        }
        if (this.problem) return this.label + ': ' + this.problem;
        const byMode = this.setting('byMode') === true;
        const mode = byMode ? (this.driveRaw ? ' (drive mode not recognised: the car sends ' + this.driveRaw + ')'
            : this.driveMode ? ' (' + MODE_NAME[this.driveMode] + ')' : ' (drive mode not seen yet)') : '';
        const what = this.target === 'panel' ? 'cluster' : 'HUD';
        if (this.activeName === 'off' && this.wocHeld) return this.label + ' off: Maps on cluster\'s map has the HUD while a route runs; it comes back without a route';
        if (this.activeName === 'off' && this.vehHeld) return this.label + ' paused: the car is off or switching on / off (vehicle state ' + this.vstate.text() + '); it comes back when the car is on';
        if (this.activeName === 'off' && this.claimBy) return this.label + ' off: ' + this.claimBy.charAt(0).toUpperCase() + this.claimBy.slice(1) + ' has the HUD; it comes back when that app lets go';
        if (this.activeName === 'off' && this.screen.yielded) return this.label + ' off: ' + this.screen.otherName + ' has the screen, pick one here to take it back';
        if (this.activeName === 'off' && CAL_LAYOUTS[this._chosenName()] && this._calHeld()) return this.label + ' off: a calibration picture shows only while parked; pick it again at a stop' + "; BMW's own " + what + ' shows';
        if (this.activeName === 'off') return this.label + ' off' + mode + ": BMW's own " + what + ' shows';
        // at another size than the design one: the size, and whether the layout is the design one fitted
        const r = this.resolved;
        const name = this._layoutLabel(this.activeName) + (this.fitPlan ? ' · ' + visible.sizeKey(this.size) : '') + (r && r.source === 'fit' ? ' · fitted' : '');
        const d = this.car.data();
        const demo = (d.demoShow ? ', playing the demo' : d.demo ? ', demo data' : '') + (this.alertsDemoPlaying() ? ', showing the BMW warnings demo' : '') + (this.camsDemoPlaying() ? ', showing the cameras demo' : '');
        const drawn = this._drawnNote();
        const conns = this._connCount();
        const layers = ', ' + this._layerCount(this._layerRefs().length) + (conns > 1 ? ' on ' + conns + ' connections' : '')
            + (this.pixelBytes ? ', ' + mib(this.pixelBytes) + ' of 16 MiB pixels' : '');
        if (this.layoutTheme) return this.label + ' on' + mode + ': ' + name + ' theme' + layers + demo + drawn;
        const theme = THEMES[this.themeName] ? THEMES[this.themeName].name : this.themeName;
        const auto = this.setting('hudTheme') === 'auto' ? ' (Auto)' : '';
        return this.label + ' on' + mode + ': ' + name + ' layout, ' + theme + ' theme' + auto + layers + demo + drawn;
    }

    _status() {
        // the Waze map's state rides along while that setting is on (and redraws the page's Map tab when it changes)
        const s = this.statusText() + (this.waze && this.setting('mapInTheme') === true ? '; Waze: ' + this.waze.info().text : '');
        const d = this.modeDiagLines().join('\n');
        if (s === this.lastStatus && d === this.lastDiag) return;
        this.lastStatus = s; this.lastDiag = d;
        this.statusListeners.forEach((fn) => { try { fn(s); } catch (e) { this.log.warn('status listener: ' + e); } });
    }

    /**
     * Issue #8: M cars keep FES's drive mode on Comfort whatever their M Setup says, so the real mode is somewhere
     * else. While "Change with the drive mode" is on, the Settings tab shows the raw contents of the candidates
     * (FES HMI switch, MDrive's engine mode, FES engine display, FES sport display 2) for a driver to photograph in each
     * mode. Fields that change all the time while driving (boost, power, torque) are left out. Never throws.
     */
    /** A drive mode from the car (FES, or M Drive on M cars): the layout for it, or the status line. */
    _driveMode(m, variant, raw, phev) {
        if (m) this.driveModeSeen = true;      // 0.34.0: the car's own (FES or M Drive), also while the demo keeps it aside
        if (m) this._modeSeen(m, variant, raw);
        phev = phev || null;
        if (this.demoKeep) { this.demoKeep.mode = m; this.demoKeep.variant = variant; this.demoKeep.phev = phev; return; }   // the demo show has the mode; kept for after
        if (m === this.driveMode && variant === this.driveVariant && phev === this.drivePhev) return;
        this.log.info('drive mode ' + MODE_NAME[m] + (variant ? ' ' + variant : '') + (phev ? ' (' + phev + ')' : '') + ' (' + raw + ')');
        this.driveMode = m; this.driveVariant = variant; this.drivePhev = phev;
        if (this._layoutName() !== this.activeName) this._rebuild(); else this._status();
    }

    /** 0.36.0: a mode the car said: modesSeen (12 at most), sportIndSeen; a new one logged by the cluster's engine (both
     *  hear it) as "sig modes seen <raw>=<name> (<n> distinct)", whatever byMode says and past _diag's 20. */
    _modeSeen(m, variant, raw) {
        if (m === 'sport' && variant === 'individual') {
            this.sportIndSeen = true;
            if (this.modesFile && !this.sportIndKept) {
                this.sportIndKept = true;        // once: written or not, not tried again in this run
                try { fs.writeFileSync(this.modesFile, JSON.stringify({ ind: true })); } catch (e) { this.log.warn('cannot save ' + this.modesFile + ' (' + e.message + ')'); }
            }
        }
        const name = modeText(m, variant);
        if (!name || this.modesSeen.indexOf(name) >= 0 || this.modesSeen.length >= 12) return;
        this.modesSeen.push(name);
        if (this.target === 'panel') this.log.info('sig modes seen ' + String(raw).slice(0, 40) + '=' + name + ' (' + this.modesSeen.length + ' distinct)');
    }

    _diag(name, v, drop) {
        try {
            // nothing to show while byMode is off; the busy candidates (drop: they notify with every boost or power
            // change) are looked at once a second at most, never on every notification
            if (this.setting('byMode') !== true) return;
            if (drop) {
                const now = Date.now();
                if (now - (this.diagAt[name] || 0) < 1000) return;
                this.diagAt[name] = now;
            }
            let o = v;
            if (v && typeof v === 'object' && drop) { o = {}; Object.keys(v).forEach((k) => { if (drop.indexOf(k) < 0) o[k] = v[k]; }); }
            const t = String(JSON.stringify(o)).replace(/"/g, '').slice(0, 84);
            if (this.modeDiag[name] === t) return;
            this.modeDiag[name] = t;
            const n = this.modeDiagLogged[name] = (this.modeDiagLogged[name] || 0) + 1;
            if (n <= 20) this.log.info('drive mode check ' + name + ': ' + t);
            // at most two page redraws a second, however often a value changes
            if (!this.diagTimer) this.diagTimer = setTimeout(() => { this.diagTimer = null; try { this._status(); } catch (e) { /* next status */ } }, 500);
        } catch (e) { /* a diagnostic never stops the app */ }
    }
    /**
     * The drive mode check's lines for the Settings tab (one per signal), [] while byMode is off. names: the
     * candidates the app listens to (its app.json; main.js gives them to the page), so none shows "--" for ever.
     */
    /** What the car sends as now playing (line types, rows) and where the title came from, for a photo of the page. */
    mediaDiagLine() { return this.mediaShape ? 'Now playing check: ' + this.mediaShape + (this.mediaTexts ? ' · ' + this.mediaTexts : '') : ''; }
    /** BMW's warnings as the theme's notifications: showing, Check Control numbers and names, the last warning (bmw_alerts.js). */
    alertsDiagLine() { return this.alerts ? this.alerts.diag() : ''; }

    modeDiagLines(names) {
        if (this.setting('byMode') !== true) return [];
        return (names || ['HMI', 'MDrive', 'Engine', 'Sport2']).map((n, i) => (i ? '' : 'Drive mode check: ') + n + '  ' + (this.modeDiag[n] || '--'));
    }

/* ---------------- theme, units, values ---------------- */

    _themeName() {
        if (this.layoutTheme) {
            // a theme with holiday editions (Ribbon): "<theme>_<holiday>" while the "holiday" setting picks one
            const base = THEMES[this.layoutTheme];
            if (!base || !base.holidays || !this.ctx.settings.item('holiday')) return this.layoutTheme;
            const d = this._localDate(), h = holidays.pick(this.setting('holiday'), d.y, d.m, d.d);
            return h && THEMES[this.layoutTheme + '_' + h] ? this.layoutTheme + '_' + h : this.layoutTheme;
        }
        const t = this.setting('hudTheme');
        if (t !== 'auto') return t;
        return this._sunNight() ? 'night' : this.setting('dayTheme');
    }

    /** The holiday the HUD is drawn in now (hud_holiday.js; the "holiday" setting, as Cluster Themes'), or null. */
    _hudHoliday() {
        if (this.target !== 'hud' || !this.ctx.settings.item('holiday')) return null;
        const d = this._localDate();
        return holidays.pick(this.setting('holiday'), d.y, d.m, d.d) || null;
    }

    /** The holiday the "holiday" setting picks today (holidays.js), or null: the light string's, on either target. */
    _holidayNow() {
        if (!this.ctx.settings.item('holiday')) return null;
        const d = this._localDate();
        return holidays.pick(this.setting('holiday'), d.y, d.m, d.d) || null;
    }

    /** The holiday whose light string (garland.js) this layout gets, or null: not on a calibration layout, nor on a
     *  theme with holiday editions of its own (Ribbon hangs its own bulbs). */
    _garlandHoliday(name, shown) {
        if (['grid', 'wincal', 'mapcal'].indexOf(name) >= 0 || shown.some((w) => ['grid', 'gridlabels', 'swatch', 'swatchimg'].indexOf(w.type) >= 0)) return null;
        const base = this.layoutTheme && THEMES[this.layoutTheme];
        if (base && base.holidays) return null;
        return this.holidayAt || null;
    }

    /** The light string's twinkle: while the car stands (under 3 km/h) a few bulbs dim for a moment, only their rects
     *  sent, at most 4 times a second; while it moves every bulb is lit and nothing is sent. */
    _garlandTick(x, now) {
        if (!x.tw) return;
        const sp = this.car.data().speed;
        const changed = x.tw.step(now, isNum(sp) && sp < 3);
        if (!changed.length) return;
        const rects = x.tw.rects(changed);
        if (rects.length) this._blit(x, rects, Buffer.concat(rects.map((r) => Garland.paint(x.w, x.tw.lvl, r))));
    }

    /** Night colours now: Cluster Themes' "nightDim" on Auto, a theme of the layout's own, and the sun down. */
    _nightDim() {
        if (!this.ctx.settings.item('nightDim') || this.setting('nightDim') !== 'auto' || !this.layoutTheme) return false;
        return this._sunNight();
    }

    /** The sun down now at _sunPlace(); false while the place is not known (no time from the car yet): the night colours,
     *  the HUD's Auto theme and the map's dark layer stay as by day rather than follow a guess (0.30.0). */
    _sunNight() {
        const p = this._sunPlace();
        return !!p && sun.isNight(Date.now(), p[0], p[1]);
    }

    /**
     * "mapNight" (Cluster: Map at night, 100 / 80 / 60 %): the map window's dark layer's alpha now, 1 - pct / 100 at night
     * (the night colours' sun, whatever "nightDim" says: the map has its own setting), 0 by day or at 100 %.
     */
    _mapNight() {
        const pct = this._mapNightPct();
        if (pct >= 100) return 0;
        return this._sunNight() ? Math.round(100 - pct) / 100 : 0;
    }
    /** "mapNight" as a number: 100 (no dark layer), 80 or 60; 100 for anything else. */
    _mapNightPct() {
        const pct = this.ctx.settings.item('mapNight') ? Number(this.setting('mapNight')) : 100;
        return isNum(pct) && pct > 0 && pct < 100 ? pct : 100;
    }
    /** The minute timer: the dark layer over the map (map_dim) follows sunset and sunrise by its uniform, no rebuild. */
    _mapDimTick() {
        const x = this.widgets.get('map_dim');
        if (!x || !x.c || !x.ref) return;
        const a = this._mapNight();
        if (a === x.dimA) return;
        x.dimA = a;
        x.c.uniform(x.ref, 'u_color', [0, 0, 0, a]);
    }

    /** Start the shift-light test: the rpm the lights, bars and readouts see climbs to the shift point and holds there
     *  (about 4 s). Only while the car stands (or on demo data). Returns false when it can't run now. */
    testShift() {
        if (this._moving()) return false;
        this.testAt = Date.now();
        this.log.info('shift-light test');
        return true;
    }
    shiftTesting() { return this.testAt !== null; }

    /* ---------------- "Play demo" (demo_script.js) ---------------- */

    /** Why the demo can't start now ('moving', 'real': a real BMW warning shows on the cluster, 'off': nothing would show,
     *  'notready': cluster-render not connected), else null. */
    demoBlocked() {
        if (this.demo.playing()) return null;
        if (!this.demo.standing()) return 'moving';
        if (this.alerts && this.alerts.realNow()) return 'real';    // a real BMW warning is up: never beside a DEMO tag
        if (this.screen.yielded || this.claimBy) return 'off';
        if (!this.client.ready) return 'notready';
        return this._demoModes().length || this._chosenName() !== 'off' ? null : 'off';
    }
    /** Start the show (about a minute; at: ms into it, the bench's screenshots); false when it can't run now. */
    playDemo(at) {
        if (this.demoBlocked()) return false;
        if (this.alertsDemoPlaying()) this.alertsDemo.stop('the drive demo', 'drive');     // one demo at a time
        if (this.camsDemoPlaying()) this.camsDemo.stop('the drive demo', 'drive');
        return this.demo.start(at);
    }
    stopDemo() { this.demo.stop('Stop pressed'); }
    demoPlaying() { return this.demo.playing(); }
    /** ms of the show left, 0 when it doesn't play. */
    demoLeft() { return this.demo.left(); }

    /* ---------------- "Show BMW warnings" (alerts_demo.js, the cluster only) ---------------- */

    /**
     * Why it can't start now, in this order, else null: 'nocluster' (no BMW warnings on this engine: the HUD, whose
     * warnings BMW's own HUD draws), 'moving' (the car's own speed 3 km/h or more), 'notP' (the car's own lever not
     * in P, or not known: alerts_demo.js parkedWhy), then the cluster (_alertsDemoWhy): 'off' (the theme switched
     * off), 'held' (Maps on cluster, another app or BMW has the cluster), 'notready' (not drawing: cluster-render not
     * connected, the car switching off), 'alertsOff' ("BMW warnings inside the theme" off), 'noWidgets' (the theme
     * draws no BMW warnings), 'notag' (the DEMO tag can't be on the cluster), 'real' (a real one shows now).
     */
    alertsDemoBlocked() {
        if (!this.alertsDemo) return 'nocluster';
        if (this.alertsDemo.playing()) return null;
        const parked = this.alertsDemo.parkedWhy();
        if (parked) return parked;
        const why = this._alertsDemoWhy();
        if (why === 'off' || why === 'held' || why === 'notready') return why;
        if (!this.alerts.enabled()) return 'alertsOff';
        if (why) return why;
        if (this.alerts.realNow()) return 'real';
        return null;
    }
    /** Start it (about a minute; at: ms into it, the bench's screenshots); the drive demo stops first. False when it can't. */
    playAlertsDemo(at) {
        if (this.alertsDemoBlocked()) return false;
        if (this.alertsDemo.playing()) return true;
        if (this.demo.playing()) this.demo.stop('the BMW warnings demo');      // one demo at a time
        if (this.camsDemoPlaying()) this.camsDemo.stop('the BMW warnings demo', 'drive');
        return this.alertsDemo.start(at);
    }
    stopAlertsDemo() { if (this.alertsDemo) this.alertsDemo.stop('Stop pressed', 'stop'); }
    alertsDemoPlaying() { return !!(this.alertsDemo && this.alertsDemo.playing()); }
    /** ms of it left, 0 when it doesn't play. */
    alertsDemoLeft() { return this.alertsDemo ? this.alertsDemo.left() : 0; }
    /** The step on now (or next): { i, n, id, title }, null when it doesn't play. */
    alertsDemoStep() { return this.alertsDemo ? this.alertsDemo.step() : null; }
    /** Its last stop: { why, key, at, ago }, or null. */
    alertsDemoEnded() { return this.alertsDemo ? this.alertsDemo.ended() : null; }

    /* ---------------- «Показать на приборке» (0.33.0, the cameras' show: alerts_demo.js opts, the cluster only) ---------------- */

    /**
     * Why it can't start now, else null: as alertsDemoBlocked, but 'camsOff' («Камеры: предупреждать» off) and
     * 'notCluster' («Показывать на» only the HUD) where BMW's show says 'alertsOff': it plays with BMW's warnings
     * switched off (its own switch).
     */
    camsDemoBlocked() {
        if (!this.camsDemo) return 'nocluster';
        if (this.camsDemo.playing()) return null;
        const parked = this.camsDemo.parkedWhy();
        if (parked) return parked;
        const why = this._alertsDemoWhy();
        if (why === 'off' || why === 'held' || why === 'notready') return why;
        const cw = this._camsWhy();
        if (cw) return cw;
        if (why) return why;
        if (this.alerts._real()) return 'real';
        return null;
    }
    /** Start it (27 s; at: ms into it); the drive demo and BMW's stop first. False when it can't. */
    playCamsDemo(at) {
        if (this.camsDemoBlocked()) return false;
        if (this.camsDemo.playing()) return true;
        if (this.demo.playing()) this.demo.stop('the cameras demo');            // one demo at a time
        if (this.alertsDemoPlaying()) this.alertsDemo.stop('the cameras demo', 'drive');
        return this.camsDemo.start(at);
    }
    stopCamsDemo() { if (this.camsDemo) this.camsDemo.stop('Stop pressed', 'stop'); }
    camsDemoPlaying() { return !!(this.camsDemo && this.camsDemo.playing()); }
    camsDemoLeft() { return this.camsDemo ? this.camsDemo.left() : 0; }
    camsDemoStep() { return this.camsDemo ? this.camsDemo.step() : null; }
    camsDemoEnded() { return this.camsDemo ? this.camsDemo.ended() : null; }
    /** The cameras' own switches: 'camsOff', 'notCluster', or null (read from the kit's store as cams_show.js does). */
    _camsWhy() {
        const c = this.cams && typeof this.cams.cfg === 'function' ? this.cams.cfg() : null;
        if (!c) return 'camsOff';
        if (!c.on) return 'camsOff';
        if (c.where === 'hud') return 'notCluster';
        return null;
    }
    /** As _alertsDemoWhy for the cameras' show (its tick stops it by these): the cluster, then the cameras' switches. */
    _camsDemoWhy() { return this._alertsDemoWhy() || this._camsWhy(); }
    /**
     * The HUD engine's directions window can carry the camera now (cams_show.js route 'own'): { ok, why, name, id }: why
     * 'cluster' (this is the cluster's engine), 'wocHeld' (0.34 smart HUD: stepped aside for Maps on cluster's HUD map),
     * 'off' (no layout drawn, not connected), 'yielded', 'claim' (another app has the HUD), 'notShown' (our target not
     * shown), 'navOff' («Подсказки поворотов» off), 'noNav' (no directions window shown in this layout, its layer not
     * shown); name: the layout's label, id: its id (the page names it in its own words: «Авто»).
     */
    camsCanShow() {
        if (this.target !== 'hud') return { ok: false, why: 'cluster' };
        if (this.wocHeld) return { ok: false, why: 'wocHeld' };     // 0.34 smart HUD: not 'off': the map has the HUD, or comes, or went
        if (!this.client || !this.client.ready || !this.activeName || this.activeName === 'off' || this.vstate.hold()) return { ok: false, why: 'off' };
        if (this.screen && this.screen.yielded) return { ok: false, why: 'yielded' };
        if (this.claimBy) return { ok: false, why: 'claim' };
        const ts = this.targetState;
        if (ts && ts.state !== 'shown' && ts.state !== 'lingering') return { ok: false, why: 'notShown' };
        let nav = null;
        this.widgets.forEach((x) => { if (!nav && x.w.type === 'nav' && x.c && x.ref) nav = x; });
        if (!nav) return { ok: false, why: 'noNav' };
        if (this._navMode() === 'off') return { ok: false, why: 'navOff' };
        if (nav.w.showWhen && !this._shownNow(nav.w)) return { ok: false, why: 'noNav' };
        const st = this.layerStates.get(nav.ci + ':' + nav.ref);
        if (st && st.state !== 'shown' && !(st.state === 'stalled' && !st.long)) return { ok: false, why: 'noNav' };
        return { ok: true, name: this._layoutLabel(this.activeName), id: this.activeName };
    }
    /** The layout drawn now shows BMW's warnings (a widget with "showWhen" alertUp, alertRed or alertAmber). */
    _alertWidgets() {
        const on = (sw) => (Array.isArray(sw) ? sw.some(on) : sw === 'alertUp' || sw === 'alertRed' || sw === 'alertAmber');
        return (this.shown || []).some((w) => w && on(w.showWhen));
    }
    /**
     * Why the cluster can't show the BMW warnings demo now (checked at its start and at each of its ticks: it stops),
     * else null: 'off' (the theme switched off on the page or set to Off), 'held' (someone else has the cluster: our
     * target parked or waiting behind Maps on cluster, another app or BMW, the screen given to our other engine, another
     * app's claim), 'notready' (cluster-render not connected, the car switching off, our target not shown yet),
     * 'noWidgets' (the theme drawn has no alert block: a calibration picture, an own my_* layout made without one),
     * 'notag' (the DEMO tag can't be on the cluster: no room for it, its layer refused, in error, waiting or stalled,
     * its connection down). A demo warning must never be up where the driver can't see it marked as one.
     */
    _alertsDemoWhy() {
        // while the drive demo plays (it stops first) its drive mode stands in for the car's: judge by the car's own
        const keep = this.demo && this.demo.playing() && this.demoKeep;
        if (this._chosenName(keep ? { mode: keep.mode, variant: keep.variant || null, phev: keep.phev || null } : null) === 'off') return 'off';
        const ts = this.targetState, away = !!ts && ts.state !== 'shown' && ts.state !== 'lingering';
        if ((this.screen && this.screen.yielded) || this.claimBy || (away && ts.holder)) return 'held';
        if (!this.client.ready || this.vstate.hold() || away || !this.activeName || this.activeName === 'off') return 'notready';
        if (!this._alertWidgets()) return 'noWidgets';
        if (this._demoTagWhy()) return 'notag';
        return null;
    }
    /**
     * Why the DEMO tag may not be on the cluster, else null: 'none' (not placed: no room), 'connection' (its connection
     * down), else its layer's state when it isn't shown ('error', 'waiting', 'suspended', 'hidden', 'stalled' past
     * STALL_WARN_MS, any state cluster-render adds later: PROTOCOL.md counts an unknown one as not shown). No state yet
     * (just made) and a short 'stalled' (its first pixels on their way) count as shown.
     */
    _demoTagWhy() {
        const x = this.widgets && this.widgets.get('demo_tag');
        if (!x || !x.c || !x.ref) return 'none';
        if (!x.c.ready) return 'connection';
        const st = this.layerStates.get(x.ci + ':' + x.ref);
        if (!st || st.state === 'shown' || (st.state === 'stalled' && !st.long)) return null;
        return st.state || 'unknown';
    }
    /** It started, stopped or moved on: the DEMO tag (a calibration layout gets it only by a rebuild) and the status. */
    _alertsDemoChange() {
        if (CAL_LAYOUTS[this.activeName] && !this.demo.playing()) this._rebuild(); else this._status();
    }
    /** The DEMO tag lights while either demo plays. */
    _demoTagOn() { return !!(this.demo && this.demo.playing()) || this.alertsDemoPlaying() || this.camsDemoPlaying(); }
    /**
     * BMW's warning or the DEMO tag changed since the last tick: the alert texts (a "showWhen" with alert in it) and the
     * tag repaint at this tick, with the alert box's layer (shown or hidden at every tick). A text otherwise repaints at
     * most every TEXT_MS: a demo's «Тормозите» would stay up to 200 ms after its box and tag had gone (the car moved),
     * and a real warning's box would carry the demo's words for as long.
     */
    _alertsTogether() {
        const n = this.alerts ? this.alerts.now() : null;
        this._alertTone(n);
        const key = (this._demoTagOn() ? 'demo' : '') + (n ? '|' + n.red + '|' + n.head + '|' + n.title + '|' + n.sub + '|' + (n.tone || '') + (n.sign ? '|' + n.sign : '') : '');
        if (key === this.alertKey) return;
        this.alertKey = key;
        this.widgets.forEach((x) => {
            if (x.alertish === undefined) x.alertish = x.w.tone === 'demo' || /alert/.test(String(x.w.showWhen || ''));
            if (x.alertish) x.lastPaint = 0;
        });
    }
    /** The run card for the warnings box (bmw_alerts.js own): Runs.noteRu of the timer's card now, else null. Never throws. */
    _runNote() {
        try {
            const c = this.runs && typeof this.runs.card === 'function' ? this.runs.card() : null;
            return c ? this.runs.constructor.noteRu(c) : null;
        } catch (e) { return null; }
    }
    /**
     * The amber box's colours for the note n (every tick, a uniform only when it changes, a box built anew included): a
     * run card's 'record' the literal green of a new best, its 'run' the theme's line role and RUN_HEAD (the head role
     * would be amber in Track, green in Retro), anything else (no card, the tyres', Check Control) the layout's own
     * literal colours. No new layer, no rebuild.
     */
    _alertTone(n) {
        // 0.33.0: a speed camera under the limit (code n): a grey frame and bar with RUN_HEAD ('cam'); over it the literal
        // amber ('' by day, 'camA' at night: dimmed) or the red box; at night 'cam' dims too (L-1, L-2)
        const cam = n && n.kind === 'cam';
        const tone = n && n.kind === 'run' ? (n.tone === 'record' ? 'record' : 'run') : cam && n.code === 'n' ? (this.nightOn ? 'camN' : 'cam') :
            cam && n.code === 'a' && this.nightOn ? 'camA' : '';
        // its bar (BOX u_bar on the amber and the red box, "camBox"): 0 for any other note; sent only when it changes
        const bar = n && n.kind === 'cam' && typeof n.bar === 'number' && n.bar > 0 ? Math.round(Math.min(1, n.bar) * 50) / 50 : 0;
        const now = Date.now();
        this.widgets.forEach((x) => {
            if (x.camBox === undefined) { const sw = [].concat(x.w.showWhen || []); x.camBox = x.w.type === 'box' && !x.sheet && (sw.indexOf('alertAmber') >= 0 || sw.indexOf('alertRed') >= 0); }
            if (x.camBox && x.c && x.ref && (x.bar || 0) !== bar && (bar === 0 || !(now - (x.barAt || 0) < CAM_BAR_MS && now >= (x.barAt || 0)))) {
                x.bar = bar; x.barAt = now;
                try { x.c.uniform(x.ref, 'u_bar', [bar]); } catch (e) { this.log.warn('alert bar: ' + e); }
            }
            if (x.toneBox === undefined) x.toneBox = x.w.type === 'box' && !x.sheet && [].concat(x.w.showWhen || []).indexOf('alertAmber') >= 0;
            if (!x.toneBox || !x.c || !x.ref || (x.tone || '') === tone) return;
            x.tone = tone;
            const t = this.theme, w = x.w, green = VERDICT['SPOT ON'];
            const night = (c) => [Math.round(c[0] * NIGHT_DIM), Math.round(c[1] * NIGHT_DIM), Math.round(c[2] * NIGHT_DIM), c[3] === undefined ? 255 : c[3]];
            let line, head;
            if (tone === 'cam' || tone === 'camN') {
                const tl = color(this.themeDay || t, 'line');
                const grey = Array.isArray(tl) && Math.max(tl[0], tl[1], tl[2]) - Math.min(tl[0], tl[1], tl[2]) < 40;
                line = grey ? color(t, 'line') : tone === 'camN' ? night(CAM_LINE) : CAM_LINE;      // a grey line role dims with the theme
                head = tone === 'camN' ? night(RUN_HEAD) : RUN_HEAD;
            } else if (tone === 'camA') {
                // the layout's literal amber dimmed as the theme is (a role is dimmed already)
                const lit = (v) => Array.isArray(v);
                line = lit(w.line) ? night(w.line) : color(t, w.line || 'line');
                head = lit(w.headColor) ? night(w.headColor) : color(t, w.headColor || 'head');
            } else {
                line = tone === 'record' ? green : tone === 'run' ? color(t, 'line') : color(t, w.line || 'line');
                head = tone === 'record' ? green : tone === 'run' ? RUN_HEAD : color(t, w.headColor || 'head');
            }
            try { x.c.uniform(x.ref, 'u_line', rgba(line)); x.c.uniform(x.ref, 'u_head', rgba(head)); } catch (e) { this.log.warn('alert tone: ' + e); }
        });
    }

    /** The limit on the box's camera note now (0.33.0, cams_show.js sign), 0: none (another note, no limit). */
    _camSign() {
        const n = this.alerts && this.alerts.now();
        return n && n.kind === 'cam' && typeof n.sign === 'number' && n.sign > 0 ? n.sign : 0;
    }
    /**
     * The box's title with the camera's limit sign (0.33.0): the sign d = h - 4 across at the left (align left, the text
     * 12 px after it) or the two in the middle (center); the text cut to what is left ("ellipsis"). Never throws: no
     * sign when cam_draw.js is missing.
     */
    _camTitle(w, s, role, lim) {
        const T = this.text, font = w.font, d = Math.max(8, w.h - 4), D = camDrawMod();
        const room = Math.max(10, w.w - d - 12);
        let str = s;
        if (this.text.measure(str, font, w.spacing) > room) {
            let t = str;
            while (t.length > 1 && T.measure(t.replace(/\s+$/, '') + '...', font, w.spacing) > room) t = t.slice(0, -1);
            str = t.replace(/\s+$/, '') + '...';
        }
        const tw = T.measure(str, font, w.spacing);
        const x0 = w.align === 'center' ? Math.max(0, Math.round((w.w - (d + 12 + tw)) / 2)) : w.align === 'right' ? Math.max(0, w.w - tw - d - 12) : 0;
        const buf = T.drawText(w.w, w.h, str, { font, color: color(this.theme, role), align: 'left', x: x0 + d + 12, spacing: w.spacing, glow: w.glow ? this.theme.glow : 0 });
        // the disc dims at night only where the title's colour does (a role the night dims; Retro's literal white: not, L-5)
        let dims = false;
        if (this.nightOn && typeof role === 'string') {
            // as dimTheme dims a role: a grey one, or one it always dims
            const c0 = color(this.themeDay || this.theme, role);
            dims = Array.isArray(c0) && c0.length >= 3 && (Math.max(c0[0], c0[1], c0[2]) - Math.min(c0[0], c0[1], c0[2]) < 40 || !!DIM_ALWAYS[role]);
        }
        if (D) { try { D.signInto(buf, w.w, w.h, x0, d, lim, { text: T, night: dims }); } catch (e) { this.log.warn('camera sign: ' + e); } }
        return buf;
    }

    /** With "Change with the drive mode" on: Comfort then Sport, leaving out one whose layout is off (it would show nothing). */
    _demoModes() {
        if (this.setting('byMode') !== true || this.setting('on') === false) return [];
        return ['comfort', 'sport'].filter((m) => { const v = this.setting(MODE_KEY[m]); return v && v !== 'off'; });
    }
    /** The show's hooks (demo_script.js): the drive's own shift grade, G-meter and peak boost are put aside while it plays. */
    _demoHooks() {
        return {
            redline: () => this.setting('redline'),
            shiftPoint: () => this.score.shiftPoint(90).rpm,
            warnOil: () => Number(this.setting('warnOil')) || 0,
            modes: () => this._demoModes(),
            begin: () => {
                const s = this.score;
                this.demoSaved = { own: s.own, peak: s.peak, peakT: s.peakT, limiterHits: s.limiterHits, boostPeak: this.boostPeak,
                    gEnv: this.gEnv.slice(), gBest: Object.assign({}, this.gBest), gTrail: this.gTrail.slice(),
                    gCorners: this.gCorners ? this.gCorners.save() : null };   // 0.34.0: the G-ball's corners too
            },
            end: () => {
                const k = this.demoSaved, s = this.score;
                this.demoSaved = null;
                if (!k) return;
                s.own = k.own; s.peak = k.peak; s.peakT = k.peakT; s.limiterHits = k.limiterHits; this.boostPeak = k.boostPeak;
                this.gEnv = k.gEnv; this.gBest = k.gBest; this.gTrail = k.gTrail; this.gEnvAt = Date.now();
                if (this.gCorners) this.gCorners.load(k.gCorners);
                this.widgets.forEach((x) => { x.last = null; });
            },
            // the drive mode the show is in (null: the car's own again); redrawn when the layout changes, or always with force
            drive: (m, force) => {
                if (m && !this.demoKeep) this.demoKeep = { mode: this.driveMode, variant: this.driveVariant, phev: this.drivePhev };
                if (m) { this.driveMode = m; this.driveVariant = null; this.drivePhev = null; }
                else if (this.demoKeep) { this.driveMode = this.demoKeep.mode; this.driveVariant = this.demoKeep.variant; this.drivePhev = this.demoKeep.phev || null; this.demoKeep = null; }
                // a calibration layout carries the DEMO tag only while the show plays (CAL_LAYOUTS): Play and Stop rebuild it
                if (force || this._layoutName() !== this.activeName || CAL_LAYOUTS[this.activeName]) this._rebuild(); else this._status();
            },
        };
    }

    /** The test's rpm now, or null when no test runs (it ends by itself). */
    _testRpm(now) {
        if (this.testAt === null) return null;
        const t = now - this.testAt;
        if (t > TEST_CLIMB_MS + TEST_HOLD_MS || t < 0) { this.testAt = null; return null; }
        const top = this._shiftPointRaw() + 200;
        return TEST_FROM + (top - TEST_FROM) * Math.min(1, t / TEST_CLIMB_MS);
    }
    _shiftPointRaw() { return this.score.shiftPoint(this.car.data().oil).rpm; }

    /** A readout over its warning limit ("warnOil" C, "warnCoolant" C, "warnBoost" bar; 0 = off): which sensor, else null. */
    _warning(w) {
        const t = String(w.text || '');
        let id = null;
        if (t.indexOf('{{slot:') >= 0 && w.slot) id = (this.slotSensor(this.activeName, w.slot, this.layoutSlots) || {}).id;
        else if (t.indexOf('{{oil}}') >= 0) id = 'oil';
        else if (t.indexOf('{{coolant}}') >= 0) id = 'coolant';
        else if (t.indexOf('{{boost}}') >= 0) id = 'boost';
        return this._overLimit(id);
    }
    /** `id` (oil / coolant / boost) if that reading is over its warning limit now, else null. */
    _overLimit(id) {
        if (!WARN[id]) return null;
        const lim = this.setting(WARN[id]), v = this._raw(id);
        return isNum(lim) && lim > 0 && isNum(v) && v > lim ? id : null;
    }

    _barMax(w) { return Math.ceil(this.setting('redline') / 1000) * 1000 + ((w && w.over) || 0); }

    /** The shift point now ({ rpm, cold }) and whether the rpm is at or past it. */
    _shift() {
        const d = this.car.data();
        const sp = this.score.shiftPoint(d.oil);
        const rpm = isNum(this.rpmF) ? this.rpmF : d.rpm;
        // the count-in (setting "shiftCue"): "now" is the cue's early, latched flash (shift_cue.js), else the rpm at the point
        sp.now = this._countIn() ? this.cue.now.shift : isNum(rpm) && rpm >= sp.rpm;
        sp.oilCold = isNum(d.oil) && d.oil < 80;
        return sp;
    }

    /** The shift lights count in (setting "shiftCue" on "countin", the default), else the fixed rpm band. */
    _countIn() { return !this.ctx.settings.item('shiftCue') || this.setting('shiftCue') !== 'rpm'; }

    /** Every tick: the count-in cue from the rpm (the test's while it runs) and the reaction time (shift_cue.js). */
    _cueTick(now) {
        const d = this.car.data(), test = this._testRpm(now), testing = isNum(test);
        if (d.demo !== this.cueDemo) { this.cueDemo = d.demo; this.cue.reset(); }
        const share = this.score.redline();
        const sp = this.score.shiftPoint(d.oil).rpm, lead = this.cue.lead(share && share.leadMs);
        // learned only on the car's own data, not in the test, and only from flashes the driver could see
        const learn = d.demo || testing || !this._countIn() ? null : { mode: this.gradeMode };
        const seen = () => this.activeName !== 'off' && !!this.client.ready && Array.from(this.widgets.values()).some((x) => CUE_TYPES[x.w.type]);
        this.cue.tick(testing ? test : d.rpm, now, sp, this.setting('redline'), lead, testing ? undefined : d.gear, this.rpmF, seen, learn);
    }

    /** Boost in bar: the sport display's value while fresh, else the engine unit's, else null. */
    _boost() {
        const now = Date.now();
        if (this.demo && this.demo.playing()) return this.car.data().boost;
        if (isNum(this.boostFes) && now - this.boostFesAt < FRESH_MS) return this.boostFes;
        if (isNum(this.boostDme) && now - this.boostDmeAt < FRESH_MS) return this.boostDme;
        return null;
    }

    /**
     * One of 0.27.0's readouts (SENS_FMT; sensors.js POLL): deg C, bar, V, litres, Nm, %, rpm or deg, or null (a dash).
     * From the units' diagnostics while fresh (this.sensVals, filled by the engine that polls, _startDme), else the head
     * unit's own where it has one (this.hu: BasicDataSet's gearbox oil once it has moved, its xDrive split; the engine's
     * allowed maximum first from DataPowerTrain2CRC). Made-up but plausible values on demo data, never on the car's.
     */
    _sensor(id) {
        const d = this.car.data();
        if (d.demo) return this._demoSensor(id, d);
        const now = Date.now(), hu = this.hu || {}, h = hu[id];
        if (id === 'revLimit' && h && isNum(h.v)) return h.v;                 // the engine's own, pushed: no age
        const e = this.sensVals && this.sensVals[id];
        if (e && isNum(e.v) && now - e.at < e.staleMs) return e.v;
        if (h && isNum(h.v) && h.moved !== false && now - h.at < BDS_FRESH_MS) return h.v;
        return null;
    }

    /** Plausible values for the demo drive (the kit's sim and the Play demo script have none of these). */
    _demoSensor(id, d) {
        const rpm = isNum(d.rpm) ? d.rpm : 900, tq = isNum(d.torque) ? Math.max(0, d.torque) : 40, load = Math.min(1, tq / 450);
        const oil = isNum(d.oil) ? d.oil : 90, gl = isNum(d.gLong) ? d.gLong : 0;
        switch (id) {
            case 'gearboxOil': return Math.max(20, oil - 14);
            case 'rearAxleTemp': return Math.max(15, oil - 38);
            case 'chargeAirTemp': return 32 + 14 * load;
            case 'exhaustTemp': return 380 + rpm / 12 + 260 * load;
            case 'radiatorOutTemp': return isNum(d.coolant) ? d.coolant - 9 : 80;
            case 'oilPressure': return 1.4 + Math.min(3.2, rpm / 1700);
            case 'oilLevel': return 1.1;
            case 'batteryVoltage': return 14.3;
            case 'boostTarget': return Math.max(0, 1.5 * load - 0.05);
            case 'ignitionTiming': return 22 - 16 * load;
            case 'knockRetard': return load > 0.8 ? 1.1 : 0;
            case 'revLimit': return oil < 60 ? 5000 : 6500;
            case 'fuelRail': return 60 + 270 * load;
            case 'lambda': return load > 0.85 ? 0.86 : 1.0;
            case 'brakePressure': return gl < -0.1 ? Math.min(140, -gl * 110) : 0;
            case 'rearTorque': return d.speed > 2 ? tq * 1.3 * (gl > 0.2 ? 1.4 : 0.6) : 0;
            case 'xdriveClutchLoad': return Math.round(10 + 30 * load);
            case 'awdSplit': return gl > 0.25 ? 38 : 12;
            default: return null;
        }
    }

    /** A 0.27.0 readout's token text (SENS_FMT), '--' without a value. */
    _sensText(id) {
        const v = this._sensor(id);
        if (!isNum(v)) return '--';
        const usT = this._us('temp'), usP = this._us('pressure');
        switch (SENS_FMT[id]) {
            case 'temp': return String(Math.round(usT ? v * 9 / 5 + 32 : v));
            case 'bar1': return usP ? String(Math.round(Math.max(0, v) * 14.5038)) : Math.max(0, v).toFixed(1);
            case 'bar0': return String(Math.round(Math.max(0, usP ? v * 14.5038 : v)));
            case 'boost': return usP ? (v * 14.5038).toFixed(1) : v.toFixed(2);
            case 'nm': return String(Math.round(this.setting('units') === 'us' ? v * 0.737562 : v));
            case 'f1': return v.toFixed(1);
            case 'f2': return v.toFixed(2);
            default: return String(Math.round(v));
        }
    }

    /**
     * BasicDataSet (the head unit's analytics set): the gearbox oil, raw - 48 (255 none), used only once it has moved by
     * 1 C from the first value (some cars leave it at one number), and the xDrive split, the rear axle's share in 0.01 %
     * while its qualifier says valid (not 0 or 65535). The first values go to the log once.
     */
    _basicData(v) {
        if (!v || typeof v !== 'object') return;
        const hu = this.hu || (this.hu = {}), now = Date.now();
        const oil = v.valueTemperatureTransmissionOil, split = v.valueDistributionLongitudinalTorqueRearAxisFrontAxis;
        const q = v.qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis;
        if (!this.bdsLogged && !this.dmeOff) { this.bdsLogged = true; this.log.info('BasicDataSet: gearbox oil raw ' + JSON.stringify(oil) + ', xDrive split raw ' + JSON.stringify(split) + ' (' + JSON.stringify(q) + ')'); }
        if (isNum(oil) && oil !== 255 && oil - 48 >= -40 && oil - 48 <= 160) {
            const g = hu.gearboxOil || (hu.gearboxOil = { first: oil - 48, moved: false });
            g.v = oil - 48; g.at = now;
            if (!g.moved && Math.abs(g.v - g.first) >= 1) { g.moved = true; if (!this.dmeOff) this.log.info('gearbox oil from BasicDataSet: ' + g.v + ' C (it moves)'); }
        }
        if (isNum(split) && split !== 0 && split !== 65535 && split <= 10000 && (q === undefined || q === null || BDS_SPLIT_OK[q])) {
            hu.awdSplit = { v: split / 100, at: now };
        }
    }

    /**
     * VehicleInformation DataPowerTrain2CRC: the engine's allowed maximum (rPMEngineMaximumAllowed x 50 rpm, 255 none) and
     * whether it has lowered the cut-off (reductionDownControlRPMDrive2: 0 no, 1 a little, 2 a lot). Logged as they change
     * with the oil temperature (20 lines), to see on a drive whether a cold B48 really cuts off lower. The cold shift
     * guard uses it (0.30.0, shift_score.js EngineMax: "proven" learned only while the car moves, the limit followed only
     * while it is lowered under its warm maximum).
     */
    _powerTrain2(v) {
        if (!v || typeof v !== 'object') return;
        const hu = this.hu || (this.hu = {});
        if (!this.dp2Logged && !this.dmeOff) { this.dp2Logged = true; this.log.info('DataPowerTrain2CRC members: ' + Object.keys(v).join(' ').slice(0, 400)); }
        const raw = v.rPMEngineMaximumAllowed, red = v.reductionDownControlRPMDrive2;
        const rpm = isNum(raw) && raw !== 255 && raw * 50 >= 2000 && raw * 50 <= 9000 ? raw * 50 : null;
        hu.revLimit = { v: rpm, at: Date.now(), red };
        this._engMax().feed(rpm, red, this.car && this.car.data().oil, this._limitMoving());   // 0.30.0: the cold shift point (shift_score.js)
        const key = rpm + '|' + JSON.stringify(red);
        if (key !== this.revLogKey && !this.dmeOff && (this.revLogs = (this.revLogs || 0) + 1) <= 20) {
            const oil = this.car && this.car.data().oil;
            this.log.info('rev limit from the engine: ' + (rpm === null ? 'none (' + JSON.stringify(raw) + ')' : rpm + ' rpm') + ', cut-off lowered ' + JSON.stringify(red) +
                (isNum(oil) ? ', oil ' + Math.round(oil) + ' C' : ''));
        }
        this.revLogKey = key;
    }

    /** What the 0.27.0 readouts get from the car's units now (DidPoller summary), for a diagnostics line; '' when none asked. */
    sensorsDiagLine() { return this.sensPoll && this.sensPoll.rows.some((r) => r.at) ? 'Car values: ' + this.sensPoll.summary() : ''; }

    /** A tyre's pressure ('p', bar) or temperature ('t', C) at corner FL FR RL RR; steady made-up values on the demo drive. */
    /** A TPMS pressure raw (0.1 x the car's unit, 65532 and up = none) in bar: by the car's unit when known, else by the
     *  unit whose plausible tyre pressures the value falls in (bar 0.5-6, psi 7-60, kPa 60-600; psi also means F). */
    _tyreBar(raw) {
        if (!isNum(raw) || raw < 0 || raw >= 65532) return null;
        const v = raw / 10, k = PRESS_TO_BAR[this.carUnits.press];
        if (k) return v * k;
        if (v >= 0.5 && v <= 6) return v;
        if (v >= 7 && v < 60) { this.carUnits.psiSeen = true; return v / 14.5038; }
        if (v >= 60 && v <= 600) return v / 100;
        return v;
    }

    /** A TPMS temperature raw (the car's degrees + 40, 65535 = none) in C (the car sends F when set to F). */
    _tyreC(raw) {
        if (!isNum(raw) || raw < 0 || raw >= 65535) return null;
        const v = raw - 40, f = this.carUnits.temp ? this.carUnits.temp === 'F' : this.carUnits.psiSeen;
        return f ? (v - 32) * 5 / 9 : v;
    }

    /** The shifter programme letter next to the gear: S or M from the M drive display, else from the gearbox status, else D. */
    _program(d) {
        const p = this.program || d.program;
        return p === 'S' || p === 'M' ? p : 'D';
    }

    _tyre(kind, corner) {
        const v = this.tyres[kind][corner];
        if (isNum(v)) return v;
        if (!this.car.data().demo) return null;
        const rear = corner === 'RL' || corner === 'RR';
        return kind === 'p' ? (rear ? 2.5 : 2.3) : (rear ? 27 : 24);
    }

    /** TPMS statusTargetTyrePressure: BMW's target per corner in bar (_tyreBar; outside 1..6 none), logged (tyres.js). */
    _tyreTarget(v) {
        try {
            TYRE_CORNERS.forEach((k) => {
                const b = this._tyreBar(v && v['targetPressureTyre' + k + 'H']);
                this.tyres.tgt[k] = isNum(b) && b >= 1 && b <= 6 ? b : null;
            });
            if (this.tyreWatch) this.tyreWatch.logTarget(this.tyres.tgt, this.tyres.t);
        } catch (e) { /* none this time */ }
    }

    /** Once a second (_tick): the target's mode and the morning card (tyres.js), on the car's own values. */
    _tyreTick(now) {
        if (!this.tyreWatch) return;
        const corners = {};
        TYRE_CORNERS.forEach((k) => { corners[k] = { tgt: this.tyres.tgt[k], p: this.tyres.p[k], t: this.tyres.t[k] }; });
        // 0.31.0: a run card showing holds the tyres' too (it would run out under it): theirs comes after, whole
        // 0.33.0: and a speed camera ahead in the box (never one inside a section, a zone or a mobile spot: minutes long)
        const blocked = !!(this.alerts && this.alerts.realNow()) || this._demoTagOn() || !!this._runNote() || !!(this.alerts && this.alerts.camAhead());
        this.tyreWatch.tick(now, { seq: this.driveSeq || 0, tripMs: this.tripMs, demo: !!this.car.data().demo, blocked, psi: this._us('pressure'), corners });
    }

    /** Peak hold for a gauge: the highest value of the last `hold` ms (true: 3 s), as 0..1. */
    _peakHold(x, v, now, hold) {
        const ms = hold === true ? 3000 : hold;
        if (!isNum(x.peakV) || v >= x.peakV || now - x.peakAt > ms) { x.peakV = v; x.peakAt = now; }
        return x.peakV;
    }

    /** One car sample: the g average (G_BAD, G_AVG_MS). */
    _gSample(d, t) {
        if (!isNum(d.gLong) || Math.abs(d.gLong) > G_BAD || (isNum(d.gLat) && Math.abs(d.gLat) > G_BAD)) return;
        this.gBuf.push([t, isNum(d.gLat) ? d.gLat : 0, d.gLong]);
        while (this.gBuf.length && t - this.gBuf[0][0] > G_AVG_MS) this.gBuf.shift();
        const n = this.gBuf.length;
        this.gSm = { lat: this.gBuf.reduce((a, s) => a + s[1], 0) / n, long: this.gBuf.reduce((a, s) => a + s[2], 0) / n, at: Date.now() };
    }

    /** Forget the G-meter's envelope, trail and bests (the page's Reset button, the demo / car switch). */
    resetG() {
        this.gEnv = new Array(G_SECTORS).fill(0);    // car frame: sector n at n * 7.5 degrees, atan2(long, lat)
        this.gBest = { left: 0, right: 0, accel: 0, brake: 0, total: 0 };
        this.gTrail = [];                            // [t, lat, long], newest first
        this.gEnvAt = Date.now();                    // changes when the envelope does (widgets resend it)
        // 0.34.0: Track's G-ball corners (shared/g_ball.js), the cluster's engine only; without the module none
        const GB = gBallLib(); if (this.target === 'panel' && GB) { if (this.gCorners) this.gCorners.reset(); else this.gCorners = new GB.Corners(); }
    }

    /** The G-meter's range in g: the setting, else the layout's "max", else 1.2. */
    _gRange(w) {
        const v = Number(this.setting('gRange'));
        return v > 0 ? v : (w && w.max) || 1.2;
    }

    /** The g every tick (car frame, lat + = left, long + = speeding up): the envelope, bests and trail. */
    _gTick(now) {
        // 0.34.0: the G-ball's corners: the fresh 150 ms mean only, the car's speed, the monotonic clock (shared/g_ball.js)
        if (this.gCorners) {
            const fresh = this.gSm && Date.now() - this.gSm.at < 1000 ? this.gSm.lat : null;   // never the car's held last reading
            const c = this.gCorners.feed(fresh, this._speedKmh(), this.drive.mono());
            if (c && !this.car.data().demo && this.gCornerLogged < 30) {
                this.gCornerLogged++;
                this.log.info('G-ball corner ' + c.peak.toFixed(2) + ' g, ' + (c.ms / 1000).toFixed(1) + ' s, ' + c.side + ' (' + c.n + ' this drive)');
            }
        }
        const lat = this._raw('gLat'), lon = this._raw('gLong');
        if (!isNum(lat) || !isNum(lon)) return;
        const r = Math.sqrt(lat * lat + lon * lon), B = this.gBest;
        if (lat > B.left) B.left = lat;
        if (-lat > B.right) B.right = -lat;
        if (lon > B.accel) B.accel = lon;
        if (-lon > B.brake) B.brake = -lon;
        if (r > B.total) B.total = r;
        if (r > 0.05) {
            const n = Math.round(Math.atan2(lon, lat) / (2 * Math.PI) * G_SECTORS);
            for (let o = -G_SPREAD; o <= G_SPREAD; o++) {
                const i = ((n + o) % G_SECTORS + G_SECTORS) % G_SECTORS;
                const v = Math.round(r * Math.cos(o * 2 * Math.PI / G_SECTORS) * 50) / 50;
                if (v > this.gEnv[i]) { this.gEnv[i] = v; this.gEnvAt = now; }
            }
        }
        const secs = Number(this.setting('gTrail')), step = secs > 0 ? secs * 1000 / (G_TRAIL - 1) : 0;
        if (!step) { this.gTrail = []; return; }
        if (!this.gTrail.length || now - this.gTrail[0][0] >= step) {
            this.gTrail.unshift([now, lat, lon]);
            if (this.gTrail.length > G_TRAIL - 1) this.gTrail.length = G_TRAIL - 1;
        }
    }

    /** Screen signs for the G-meter: [sx, sy], drawn x = sx * lat, drawn y (down) = sy * long. */
    _gSigns(w) {
        const fx = (this.setting('gFlipLat') === true) !== !!(w && w.flipX), fy = (this.setting('gFlipLong') === true) !== !!(w && w.flipY);
        return [fx ? 1 : -1, fy ? 1 : -1];
    }

    /** 0.34.0: Track's G-ball shows now: the setting "gBall" (the cluster's c_gBall) and the drive mode (the demo's while it plays). */
    _gBallOn() {
        const s = this.setting('gBall');
        if (this.gBallHeld) { if (this.widgets.has('gball')) this.gBallHeld = false; else return false; }   // built without the ball: the box as before until the rebuild
        // 0.36.0 "sportplus" (the default): SPORT and SPORT+, not SPORT INDIVIDUAL (whatever wire value SPORT+ comes as)
        return s === 'always' || (this.driveMode === 'sport' && (s === 'sport' || (s === 'sportplus' && this.driveVariant !== 'individual')));
    }
    /** The page's G-ball line (page_views.js gmeter): the setting, whether the car said a mode, the mode, the theme now and in SPORT;
     *  0.36.0: modeTheme, the theme picked for the car's mode now (not the demo's): SPORT INDIVIDUAL's own, a plug-in hybrid's. */
    gBallState() {
        const keep = this.demoKeep, by = this.setting('byMode') === true;
        return { set: this.setting('gBall'), seen: this.driveModeSeen === true, mode: keep ? keep.mode : this.driveMode,
            variant: (keep ? keep.variant : this.driveVariant) || null,      // 0.36.0: the car's (not the demo's), and its name
            name: keep ? modeText(keep.mode, keep.variant) : modeText(this.driveMode, this.driveVariant),
            ind: this.sportIndSeen === true, modes: this.modesSeen.slice(),
            raw: this.driveRaw || null, on: this._gBallOn(), theme: this.activeName,
            sportTheme: by && this.setting('inSport') ? this.setting('inSport') : this.setting('hudLayout'),
            modeTheme: this._chosenName(keep ? { mode: keep.mode, variant: keep.variant || null, phev: keep.phev || null } : null) };
    }
    /** The ball came or went since the last tick: its texts and the music / trip texts repaint at this tick (as _alertsTogether). */
    _gBallTogether() {
        const on = this._gBallOn();
        if (on === this.gBallWas) return;
        const first = this.gBallWas === null;
        this.gBallWas = on;
        this.widgets.forEach((x) => { if (/gBall/.test(String(x.w.showWhen || ''))) { x.lastPaint = 0; x.nextCheck = 0; } });
        if (!first && this.gBallLogged < 20 && this.widgets.has('gball')) {
            this.gBallLogged++;
            this.log.info('G-ball ' + (on ? 'shown' : 'hidden') + ' (setting ' + this.setting('gBall') + ', drive mode ' + (this.driveMode || 'none') +
                (this.driveVariant ? ' ' + this.driveVariant : '') + (this.demoKeep ? ', demo' : '') + ')');
        }
    }
    /** c_gBall changed (0.34.0): sport <-> always is read live (_gBallOn, _gBallTogether at the next tick); only a change
     *  into or out of "never" changes what the toggle "!gBall=never" builds: a rebuild, at the next stop while moving. Out of
     *  "never" on the move the ball is not built yet: gBallHeld keeps the music / trip words until the rebuild builds it. */
    _gBallSetting() {
        const was = this.gBallSet, now = this.setting('gBall');
        this.gBallSet = now;
        if ((was === 'never') === (now === 'never')) { this.widgets.forEach((x) => { x.lastPaint = 0; x.nextCheck = 0; }); return; }
        this.gBallHeld = now !== 'never' && this._moving();
        if (this._moving()) { if (!this.rebuildAtStop) this.log.info('G-ball setting waits for a stop'); this.rebuildAtStop = true; }
        else this._rebuild();
    }

    /** What the page's G-meter tab shows: the g now, the trail and envelope as drawn, the bests, the range. */
    gState() {
        const S = this._gSigns(null), lat = this._raw('gLat'), lon = this._raw('gLong');
        return {
            x: isNum(lat) ? S[0] * lat : null, y: isNum(lon) ? S[1] * lon : null,
            trail: this.gTrail.map((p) => [S[0] * p[1], S[1] * p[2]]), env: this._gEnvDrawn(S),
            best: this.gBest, max: this._gRange(null), live: isNum(lat) && isNum(lon),
        };
    }

    /** The envelope by drawn sector: sector m at m * 7.5 degrees counter-clockwise from + x, + y up. */
    _gEnvDrawn(S) {
        const out = new Array(G_SECTORS);
        for (let m = 0; m < G_SECTORS; m++) {
            const a = m * 2 * Math.PI / G_SECTORS;
            // drawn up vector u = (sx * lat, -sy * long), so the car's direction is (sx cos a, -sy sin a)
            const n = Math.round(Math.atan2(-S[1] * Math.sin(a), S[0] * Math.cos(a)) / (2 * Math.PI) * G_SECTORS);
            out[m] = this.gEnv[((n % G_SECTORS) + G_SECTORS) % G_SECTORS];
        }
        return out;
    }

    _raw(name) {
        if (name === 'boost') return this._boost();
        if (name === 'gLat' || name === 'gLong') {
            // the 150 ms average while samples come in; else the car's last reading, unless it is a bad one
            if (this.gSm && Date.now() - this.gSm.at < 1000) return name === 'gLat' ? this.gSm.lat : this.gSm.long;
            const g = this.car.data()[name];
            return isNum(g) && Math.abs(g) <= G_BAD ? g : null;
        }
        if (name === 'intake') {
            if (isNum(this.intakeDme) && Date.now() - this.intakeDmeAt < 10000) return this.intakeDme;
            return this.car.data().demo ? 31 : null;
        }
        if (name === 'rpm' && isNum(this.rpmF)) return this.rpmF;
        if (name === 'hvSoc') return isNum(this.hvSoc) && Date.now() - this.hvSocAt < HV_STALE_MS ? this.hvSoc : this.car.data().demo ? 64 : null;
        if (name === 'fuel' || name === 'range' || name === 'ambient') {
            // the kit's demo drive has none of these: made-up but steady values while it runs
            const demo = this.car.data().demo;
            if (name === 'fuel') {
                if (isNum(this.fuelObd) && Date.now() - this.fuelObdAt < FUEL_STALE_MS) return this.fuelObd / 100;
                return isNum(this.fuelL) ? Math.min(1, this.fuelL / this._tankLitres()) : demo ? 0.62 : null;
            }
            if (name === 'range') return isNum(this.rangeKm) ? this.rangeKm : demo ? 368 : null;
            return isNum(this.ambient) ? this.ambient : demo ? 24 : null;
        }
        if (name === 'torquePct' || name === 'powerPct') {
            // the car's own sport display % while it sends one, else from the crank torque and app.json
            // engine's peaks: the settings engineNm / engineKw (0.27.0: the F40 question sets the M135i's 450 Nm, 225 kW),
            // else config.engine's (an M40i makes 500 Nm, 285 kW)
            if (Date.now() - (this.sportAt || 0) < FRESH_MS) {
                const v = name === 'powerPct' ? this.sportPower : this.sportTorque;
                if (isNum(v)) return v;
            }
            const e = this.config.engine || {}, d = this.car.data();
            if (!isNum(d.torque)) return null;
            if (name === 'torquePct') return Math.max(0, d.torque) / (this.setting('engineNm') || e.torqueNm || 500) * 100;
            return isNum(d.rpm) ? Math.max(0, d.torque) * d.rpm / 9549 / (this.setting('engineKw') || e.powerKw || 285) * 100 : null;
        }
        if (SENS_FMT[name]) return this._sensor(name);
        if (name === 'mediaPct') { const e = this._mediaElapsed(); return e === null || !this._mediaOn() ? null : e / this.media.total * 100; }   // the song's progress; none while no title shows
        if (name.indexOf('setupLevel:') === 0) { const s = this._setup(); return s ? SETUP_LEVEL[s[name.slice(11)]] || 0 : 0; }
        const d = this.car.data();
        return Object.prototype.hasOwnProperty.call(d, name) ? d[name] : null;
    }

    /** Where the red and orange marks start on a rev scale that ends at `max` rpm, as fractions 0..1: red from the
     *  redline, but always covering at least the last 500 rpm (the M40i's scale ends right at its 7000 redline),
     *  orange over the 700 rpm before the red. */
    _redMarks(max) {
        const redFrom = Math.min(this.setting('redline'), max - 500) / max;
        return [redFrom, redFrom - 700 / max];
    }

    /** The scale label nearest the value now: 'speed' (SPEED_SCALE index) or 'rpm' (thousands); null without data. */
    _nearMark(kind) {
        if (kind === 'rpm') { const r = this._raw('rpm'); return isNum(r) ? Math.round(r / 1000) : null; }
        const v = this._raw('speed');
        if (!isNum(v)) return null;
        const us = this.setting('units') === 'us';
        return Math.round(scaleFrac(us ? v * 0.621371 : v, SPEED_SCALE[us ? 'us' : 'metric']) * 8);
    }

    /** 0.36.0: the drive mode's name ({{mode}}, short: {{modeS}}): modeText. */
    _modeText(mode, variant, short) { return modeText(mode, variant, short); }

    /** The setup rows for the drive mode now, or null before the car has said. */
    _setup() {
        if (!this.driveMode) return null;
        if (this.driveVariant === 'individual') return SETUP.individual;
        return SETUP[this.driveMode === 'sport' && this.driveVariant === 'plus' ? 'sportplus' : this.driveMode];
    }

    /** {{token}} -> display text. */
    _token(tok) {
        const us = this.setting('units') === 'us', usT = this._us('temp'), usP = this._us('pressure');
        const fix = (v, n) => (isNum(v) ? v.toFixed(n) : '--');
        if (tok.indexOf('slot') === 0 && tok.indexOf(':') > 0) {
            const kind = tok.slice(0, tok.indexOf(':')), sn = this.slotSensor(this.activeName, tok.slice(kind.length + 1), this.layoutSlots);
            if (kind === 'slot') return this.sensorValue(sn);
            if (kind === 'slotHead') return sn ? sn.head : '';
            if (kind === 'slotHeadS') return sn ? sn.short || sn.head : '';     // M's slot rows: LAST SHIFT -> SHIFTED
            // the heading with the unit, for a slot with no unit of its own: "FUEL %" (a temperature's ° is on its value);
            // a heading that ends in its unit already keeps one ("LAT G", not "LAT G G")
            if (kind === 'slotHeadU') {
                const u = sn && !sn.suffix ? this.sensorUnit(sn) : '';
                return sn ? sn.head + (u && (' ' + sn.head).slice(-u.length - 1) !== ' ' + u ? ' ' + u : '') : '';
            }
            if (kind === 'slotUnit') return this.sensorUnit(sn);
            if (kind === 'slotSuffix') return sn && sn.suffix ? sn.suffix : '';
        }
        if (tok.indexOf('tyreP:') === 0) { const v = this._tyre('p', tok.slice(6)); return isNum(v) ? (usP ? fix(v * 14.5038, 0) : fix(v, 1)) : '--'; }
        if (tok.indexOf('tyreT:') === 0) { const v = this._tyre('t', tok.slice(6)); return isNum(v) ? String(Math.round(usT ? v * 9 / 5 + 32 : v)) : '--'; }
        if (tok.indexOf('gBall:') === 0) { const GB = gBallLib(); return this.gCorners && GB ? GB.word(tok.slice(6), this.gBest, this.gCorners) : ''; }   // 0.34.0: Track's G-ball box
        switch (tok) {
            case 'u:pressure': return usP ? 'psi' : 'bar';
            case 'intake': { const v = this._raw('intake'); return fix(isNum(v) ? (usT ? v * 9 / 5 + 32 : v) : v, 0); }
            case 'boostPeak': { const v = this.boostPeak; return usP ? fix(isNum(v) ? v * 14.5038 : v, 1) : fix(v, 2); }
            case 'run': { const v = this.runs ? this.runs.shown(us ? '0-60mph' : '0-100') : null; return v && isNum(v.t) ? v.t.toFixed(v.running ? 1 : 2) : '0.00'; }
            case 'runBest': { const v = this.runs ? this.runs.best(us ? '0-60mph' : '0-100') : null; return v && v.t > 0 ? v.t.toFixed(2) : '-.--'; }
            case 'runState': return this.runs ? this.runs.state(us ? '0-60mph' : '0-100') : '';
            case 'runLabel': return us ? '0-60 MPH' : '0-100 KM/H';
            case 'runCard': { const c = this.runs ? this.runs.card() : null; return c ? this.runs.constructor.hudText(c) : ''; }
            case 'warm': { const o = this._raw('oil'); return isNum(o) ? (o < 80 ? 'WARMING UP' : 'ENGINE WARM') : ''; }
            case 'autoLine': { const a = this._autoNow(); return a ? a.line : ''; }
            case 'badge': return badges.text(this.setting('badge'), this.setting('badgeBMW') === true);
            case 'speed': case 'speed2': {          // speed2: the other unit
                const v = this._speedKmh();
                if (!isNum(v)) return '--';
                return String(this._speedHold(tok + (us ? 'u' : 'm'), us !== (tok === 'speed2') ? v * 0.621371 : v, Date.now()));
            }
            case 'u:speed': return us ? 'MPH' : 'KM/H';
            case 'mediaTitle': return this._mediaOn() ? this.media.title : '';
            case 'mediaArtist': return this._mediaOn() ? this.media.artist : '';
            case 'mediaElapsed': { const e = this._mediaElapsed(); return e === null ? '' : clockOf(e); }
            case 'mediaLeft': { const e = this._mediaElapsed(); return e === null ? '' : '-' + clockOf(this.media.total - e); }
            case 'u:speed2Lc': return us ? 'km/h' : 'mph';
            case 'u:speed2': return us ? 'KM/H' : 'MPH';
            case 'oil': case 'coolant': { const v = this._raw(tok); return fix(isNum(v) ? (usT ? v * 9 / 5 + 32 : v) : v, 0); }
            case 'boost': { const v = this._raw('boost'); return usP ? fix(isNum(v) ? v * 14.5038 : v, 1) : fix(v, 2); }
            case 'u:boost': return usP ? 'PSI' : 'BAR';
            case 'u:boostLc': return usP ? 'psi' : 'bar';
            case 'holiday': return this.theme.greeting || '';
            // the theme's notification for a BMW warning (bmw_alerts.js): its header, title and line under it
            case 'alertHead': case 'alertTitle': case 'alertSub': {
                const n = this.alerts && this.alerts.now();
                return n ? n[tok === 'alertHead' ? 'head' : tok === 'alertTitle' ? 'title' : 'sub'] : '';
            }
            case 'greeting': {                  // the HUD's holiday greeting (hud_holiday.js), only while the car stands
                const sp = this.car.data().speed;
                return this.theme.hudGreeting && isNum(sp) && sp < 3 ? this.theme.hudGreeting : '';
            }
            case 'u:temp': return usT ? '°F' : '°C';
            case 'u:speedLc': return us ? 'mph' : 'km/h';
            case 'u:distLc': return us ? 'mi' : 'km';
            case 'u:dist': return us ? 'MI' : 'KM';
            case 'avgSpeed': { const v = this._avgSpeed(); return fix(isNum(v) ? (us ? v * 0.621371 : v) : v, 0); }
            case 'tripKm': { const v = us ? this.tripKm * 0.621371 : this.tripKm; return v < 100 ? v.toFixed(1) : String(Math.round(v)); }   // this drive, as the recorder counts one (_trip)
            case 'tripTime': { const m = Math.floor(this.tripMs / 60000); return Math.floor(m / 60) + ':' + pad2(m % 60); }   // h:mm moving
            case 'range': { const v = this._raw('range'); return fix(isNum(v) ? (us ? v * 0.621371 : v) : v, 0); }
            case 'ambient': {
                const v = this._raw('ambient');
                if (!isNum(v)) return '--';
                const n = Math.round(usT ? v * 9 / 5 + 32 : v);
                return (n > 0 ? '+' : '') + n;
            }
            case 'u:torque': return us ? 'lb-ft' : 'Nm';
            case 'power': {          // kW from the crank torque and rpm; hp in US units or with the Power setting on hp
                const d = this.car.data(), rpm = this._raw('rpm');
                if (!isNum(d.torque) || !isNum(rpm)) return '--';
                const kw = Math.max(0, d.torque) * rpm / 9549;
                return String(Math.round(this._us('power') ? kw * 1.341 : kw));
            }
            case 'hvSoc': { const v = this._raw('hvSoc'); return isNum(v) ? String(Math.round(v)) : '--'; }
            case 'fuelPct': { const v = this._raw('fuel'); return isNum(v) ? String(Math.round(v * 100)) : '--'; }
            case 'ambientN': { const v = this._raw('ambient'); return isNum(v) ? String(Math.round(usT ? v * 9 / 5 + 32 : v)) : '--'; }
            case 'torque': { const v = this._raw('torque'); return fix(isNum(v) ? (us ? v * 0.737562 : v) : v, 0); }
            case 'torquePct': case 'powerPct': { const v = this._raw(tok); return isNum(v) ? String(Math.min(100, Math.round(v))) : '--'; }
            case 'boostHi': return usP ? '20' : '1.4';
            case 'boostMid': return usP ? '10' : '0.7';
            case 'ampmLc': return this._token('ampm').toLowerCase();
            case 'gLat': case 'gLong': { const v = this._raw(tok); return isNum(v) ? Math.abs(v).toFixed(2) : '--'; }
            case 'gSide': case 'gFwd': {
                // the car's left / right (gFlipLat: its sign the other way round); brake on top doesn't change the words
                const v = this._raw(tok === 'gSide' ? 'gLat' : 'gLong');
                if (!isNum(v)) return '--';
                const a = Math.abs(v).toFixed(2);
                if (a === '0.00') return a;
                if (tok === 'gFwd') return a + (v > 0 ? ' ACC' : ' BRK');
                return a + ((v > 0) !== (this.setting('gFlipLat') === true) ? ' L' : ' R');
            }
            case 'gBest': return this.gBest.total > 0 ? this.gBest.total.toFixed(2) : '--';
            case 'gMax': return this._gRange(null).toFixed(1);
            case 'rpm': case 'rpm10': return isNum(this.rpmShown) ? String(this.rpmShown) : (tok === 'rpm' ? '--' : '----');
            case 'shiftAt': return String(this._shift().rpm);
            case 'lastShift': return this.score.last ? String(this.score.last.rpm) : '--';
            case 'lastGears': { const l = this.score.last; return l && l.from !== '?' ? l.from + ' > ' + l.to : ''; }
            case 'verdict': return this.score.last ? this.score.last.verdict : '';
            case 'shiftPrompt': return this._shift().now ? 'SHIFT' : '';
            case 'coldNote': {
                const sp = this._shift();
                if (!sp.oilCold) return '';
                // SHIFT, not LIMIT (Dec 14 2026): the cold-engine guard is a hint for the shift point, it limits nothing
                return sp.cold ? 'COLD · SHIFT ' + sp.rpm : 'OIL COLD · GO EASY';
            }
            case 'warmLine': {                  // 0.30.0: Track's warm-up line (smart_temps.js warmLine; coloured while cold, _update)
                const d = this.car.data();
                const r = smartTemps.warmLine(this.warmSt, Date.now(), this._raw('oil'), this._raw('gearboxOil'),
                    { seq: this.driveSeq || 0, demo: !!d.demo, f: this._us('temp') });
                this.warmCold = r.cold;
                return r.text;
            }
            case 'mapHead': case 'eta': {       // 0.30.0: the arrival (nav.js eta / etaText); MAP / '' without a route
                // 0.33.0: the speed camera while one is up (cams_show.js mapHead: Latin, the head font's characters)
                if (tok === 'mapHead' && this.cams && typeof this.cams.mapHead === 'function') { const h = this.cams.mapHead(); if (h) return h; }
                const e = this.directions && typeof this.directions.eta === 'function' ? this.directions.eta(this._localOffset()) : null;
                if (!e) return tok === 'mapHead' ? 'MAP' : '';
                const t = this._navMods().Nav.etaText(e, this.setting('clock') !== '24h', this.setting('units') === 'us');
                const parts = [t.at ? 'ARRIVE ' + t.at : '', t.left, t.dist].filter((x) => x);
                return parts.join(' · ');
            }
            case 'gearnum': {
                const d = this.car.data();
                if (d.stage === 'P' || d.stage === 'R' || d.stage === 'N') return d.stage;
                return isNum(d.gear) && d.gear > 0 ? String(d.gear) : (d.gear === 0 ? 'N' : '-');
            }
            case 'stage': {          // the selector letter alone: P R N, or D / S / M by the shifter programme
                const d = this.car.data();
                return d.stage === 'D' || (!d.stage && isNum(d.gear) && d.gear > 0) ? this._program(d) : (d.stage || '-');
            }
            case 'gearInD': {        // the gear number while driving, else nothing (the M "2D")
                const d = this.car.data();
                return (d.stage === 'D' || (!d.stage && isNum(d.gear))) && isNum(d.gear) && d.gear > 0 ? String(d.gear) : '';
            }
            case 'mode': return this._modeText(this.driveMode, this.driveVariant, false);
            case 'modeS': return this._modeText(this.driveMode, this.driveVariant, true);     // 0.36.0: a narrow slot's
            case 'gear': {
                const d = this.car.data();
                if (d.stage === 'P' || d.stage === 'R' || d.stage === 'N') return d.stage;
                const g = isNum(d.gear) && d.gear > 0 ? String(d.gear) : '';
                return d.stage === 'D' ? this._program(d) + g : g;
            }
            case 'time': case 'ampm': {
                const now = this._now();
                if (!now) return tok === 'ampm' ? '' : '--:--';      // the car has not said its time yet: never a wrong hour
                const h = now.getHours(), m = now.getMinutes();
                if (tok === 'ampm') return this.setting('clock') === '12h' ? (h < 12 ? 'AM' : 'PM') : '';
                if (this.setting('clock') === '24h') return pad2(h) + ':' + pad2(m);
                return ((h % 12) || 12) + ':' + pad2(m);
            }
            default:
                if (SENS_FMT[tok]) return this._sensText(tok);
                if (tok.indexOf('spd:') === 0) { const v = SPEED_SCALE[us ? 'us' : 'metric'][Number(tok.slice(4))]; return v === undefined ? '' : String(v); }   // speed scale labels
                if (tok.indexOf('temp:') === 0) { const c = Number(tok.slice(5)); return isNum(c) ? String(usT ? Math.round((c * 9 / 5 + 32) / 10) * 10 : Math.round(c)) : '--'; }   // gauge labels: °F to the 10
                if (tok.indexOf('setup:') === 0) { const s = this._setup(); return s ? s[tok.slice(6)] || '' : '--'; }
                if (tok.indexOf('signal:') === 0) { const v = this._raw(tok.slice(7)); return isNum(v) ? (Math.round(v * 10) / 10).toString() : '--'; }
                return '{{' + tok + '}}';
        }
    }

    /** The fuel tank's size in litres: the "tankLitres" setting, else config.tankLitres (the car sends litres only). */
    _tankLitres() {
        const s = this.ctx.settings.item('tankLitres') ? this.setting('tankLitres') : null;
        return isNum(s) && s > 0 ? s : (this.config.tankLitres || 65);
    }

    /**
     * Minutes east of UTC of the local time, or null while it is not known. The head unit's clock runs on UTC and has no
     * zone of its own (issues #6, #8), so the time is the car's: the one the cluster shows (ctx.clock, the process's
     * shared/car_clock.js: the car's value, the last one kept, or the zone set by hand before 0.30.0 until the car agrees).
     * Never throws.
     */
    _localOffset() {
        try {
            const c = this.ctx.clock;
            const v = c && typeof c.offset === 'function' ? c.offset() : null;
            return isNum(v) ? v : null;
        } catch (e) { return null; }
    }

    /** Local time { getHours, getMinutes } by _localOffset(), or null while it is not known (the clock shows --:--). */
    _now() {
        const off = this._localOffset();
        if (!isNum(off)) return null;
        const d = new Date(Date.now() + off * 60000);
        return { getHours: () => d.getUTCHours(), getMinutes: () => d.getUTCMinutes() };
    }

    /** Today's local date { y, m (1..12), d } by the same offset as the clock (_now); UTC's while it is not known (the
     *  holidays only: a day early or late at most). */
    _localDate() {
        const off = this._localOffset();
        const n = new Date(Date.now() + (isNum(off) ? off : 0) * 60000);
        return { y: n.getUTCFullYear(), m: n.getUTCMonth() + 1, d: n.getUTCDate() };
    }

    /**
     * Where sunrise and sunset are worked out (the Auto theme, Night colours, the map at night): [lat, lon] of
     * config.location if a layout author set one, else the middle of the car's time zone (car_clock.js place(): the zone
     * set by hand, else the one the car's offset names); null while no time is known (_sunNight: day).
     */
    _sunPlace() {
        const c = this.config.location;
        if (c && isNum(c.lat) && isNum(c.lon)) return [c.lat, c.lon];
        let p = null;
        try { const k = this.ctx.clock; p = k && typeof k.place === 'function' ? k.place() : null; } catch (e) { p = null; }
        return p && isNum(p.lat) && isNum(p.lon) ? [p.lat, p.lon] : null;
    }

    _resolve(template) { return String(template).replace(/\{\{([a-zA-Z0-9:]+)\}\}/g, (_, t) => this._token(t)); }

    /* ---------------- layers ---------------- */

    _rebuild() {
        this._guard('rebuild', () => this._rebuildInner());
        this._status();
    }

    _rebuildInner() {
        if (!this.client.ready) return; // the 'ready' handler calls us again
        this._wocSync();                 // 0.34 smart HUD: the flag as of now (the claim timer cleared it while the switch was off)
        // 0.34 smart HUD: stepping aside for Maps on cluster's map drops the layers in the switch-off guard's 8 too (never
        // two clients on the HUD), and vehHeld follows the car (else it stays as the last rebuild under 8 left it)
        if (this.wocHeld) { this.vehHeld = this.vstate.hold(); if (!this.vehHeld) this.vehPending = false; } else if (this._vehKeep()) return;
        // every layer is made anew: the demo's box (an effect) would be up at once and its DEMO tag only once its sheet's
        // pixels arrive (a big sheet, often on another connection): the warnings demo stops rather than show unmarked
        // (by the reason when there is one: the theme switched off, the cluster taken, the car switching off, a calibration
        // picture next; else 'rebuild': a theme changed or rebuilt, the page says to start it again)
        if (this.alertsDemoPlaying()) {
            const why = this._alertsDemoWhy() || (CAL_LAYOUTS[this._layoutName()] ? 'noWidgets' : 'rebuild');
            this.alertsDemo.stop(AlertsDemo.STOP[why] || why, why);
        }
        if (this.camsDemoPlaying()) {
            const why = this._camsDemoWhy() || (CAL_LAYOUTS[this._layoutName()] ? 'noWidgets' : 'rebuild');
            this.camsDemo.stop(AlertsDemo.STOP[why] || why, why);
        }
        this.rebuildAtStop = false;
        this._layerRefs().forEach((r) => r.c.drop(r.ref));
        this.placed = [];
        this.widgets.clear();
        this.navShown = false;           // the nav widget shows a turn ("navHide" texts are empty then)
        this.sheets = [];
        this.pixelBytes = 0;
        this.layerStates.clear();
        this.stallTimers.forEach((t) => clearTimeout(t)); this.stallTimers.clear();
        this.refused = null;
        clearTimeout(this.statusAskT); this.statusAskT = null;
        this.car.setRedline(this.setting('redline'));
        const name = this._layoutName();
        this.activeName = name;
        this.holidayAt = this._holidayNow();     // the light string's holiday (garland.js); the minute timer rebuilds when it changes
        this.mapLayout = false;
        this.mapRect = null;
        this.mapShown = this.setting('mapUp');
        this.resolved = null;
        this.layoutK = 1;
        if (name === 'off') {
            this._wazeWant();
            this.problem = null; this.layoutTheme = null;
            this._clearNeeds();                  // nothing of ours shows: nothing asked from the car's units (_startDme)
            this.log.info('off: nothing drawn, BMW\'s own ' + (this.target === 'panel' ? 'cluster' : 'HUD') + ' shows');
            return;
        }
        // the layout for the target's size now (hud_fit.js): the design one, a hand-made <name>@WxH.json, or the design
        // one fitted; a calibration layout without its own version for this size is not drawn
        let layout, res;
        try { res = this._resolveLayout(name); layout = res.layout; } catch (e) {
            this.problem = e.message;
            if (CAL_LAYOUTS[name] && this.fitPlan && /has no version for/.test(e.message)) this.log.warn(e.message + '; showing nothing');
            else this.log.warn('layout "' + name + '" unusable (' + e.message + '); showing nothing');
            this._clearNeeds();
            this._wazeWant();
            return;
        }
        this.problem = null;
        this.resolved = { name, source: res.source, size: this.size.slice(), fitK: res.fit ? res.fit.k : null, file: res.file };
        this.layoutK = isNum(layout.k) && layout.k > 0 ? layout.k : 1;
        if (res.source === 'fit') this._fitWarn(name, layout, res);
        this.mapLayout = layout.widgets.some((w) => w.holeWhen === 'mapUp');
        this.mapRect = this.mapLayout ? this._mapHostRect(layout) : null;
        // "mapLive" holds only while nothing else changes with the map (a widget toggled on mapUp needs the rebuild)
        this.mapLive = layout.mapLive === true && !layout.widgets.some((w) => typeof w.toggle === 'string' && w.toggle.indexOf('mapUp') >= 0);
        this._wazeWant();
        this.layoutSlots = layout.slots || [];
        this.layoutTheme = layout.theme && THEMES[layout.theme] ? layout.theme : null;
        this.themeName = this._themeName();
        this.theme = THEMES[this.themeName] || THEMES.classic;
        this.hudHoliday = this._hudHoliday();      // the HUD's holiday colours (hud_holiday.js), null for none
        if (this.hudHoliday) this.theme = hudHoliday.theme(this.theme, this.hudHoliday);
        this.nightOn = this._nightDim();
        this.themeDay = this.theme;              // before the night's dim (a camera sign's disc dims only with its title)
        if (this.nightOn) this.theme = dimTheme(this.theme, NIGHT_DIM);
        this.log.info('layout "' + layout.name + '"' + this._sourceNote() + ', theme ' + this.theme.name + (this.layoutTheme ? '' : ' (' + this.setting('hudTheme') + ')'));
        // full screen (Nov 14 2026): the layout's strip widgets (design/genlib.py full_screen) cover BMW's strip except a
        // window over its gear letter, and the theme's own strip row ("stripRow" l / r) shows the clock, range and outside
        // temperature. With the gear letter uncovered BMW draws no black box on our X3 (car test of 0.17.6), but M cars and
        // the G22 still get two (issues #11, #1): "Leave BMW's bottom strip clear" (keepStrip, off by default) leaves the
        // strip widgets out, so the theme ends with its backdrop at y 660 and BMW's own strip shows under it, nothing
        // squeezed (the 0.17.x switch scaled the theme and uncovered BMW's dials; its key stripClear is not reused).
        // Copies, since the strip row's connection is set below.
        const keepStrip = this.setting('keepStrip') === true;
        const shown = layout.widgets.filter((w) => !(w.toggle && !this._toggleOn(w.toggle)) && !(w.themes && w.themes.indexOf(this.themeName) < 0)
            && !(keepStrip && w.stripRow))
            .map((w) => (w.stripRow ? Object.assign({}, w) : w));
        this.shown = shown;              // for a scale to find its rev bar (driver camera wings)
        this._setNeeds(shown);
        // a fitted layout's grown text boxes overlap, and overlapping image widgets never share a sheet: spread over more
        // connections when one would need more layers than cluster-render draws (the fitted copy is our own to change)
        // (_resolveLayout spread every widget already; this only acts if the shown ones still need it)
        if (res.source === 'fit') {
            const moved = (res.spread || 0) + hudFit.spread(shown, (l) => HudApp.planBudget(l, this.size, layout.packWaste).counts, LAYER_BUDGET, MAX_CONN);
            if (moved) this.log.info('layout "' + layout.name + '" (fitted): ' + moved + ' widget' + (moved > 1 ? 's' : '') + ' on more connections, its overlapping texts take more layers');
        }
        // "mapNight" under 100 % (0.30.0): a black fill over the whole map window, under its frame and on its connection,
        // so the hosted map (drawn right under the lowest layer of that connection over it, cluster-render's hosting from
        // layers) shows through it; its alpha by night and day (_mapNight, _mapDimTick). Without hosting from layers the
        // order is not promised: it may end up under the map (no harm).
        const holeW = this.target === 'panel' && this.mapLayout && this.setting('mapInTheme') === true && this._mapNightPct() < 100
            ? shown.find((w) => w.holeWhen === 'mapUp' && Array.isArray(w.hole) && w.hole.length === 4) : null;
        if (holeW) {
            shown.unshift({ id: 'map_dim', type: 'fill', class: holeW.class || 'content', z: (isNum(holeW.z) ? holeW.z : 0) - 1, conn: this._connOf(holeW),
                x: holeW.hole[0], y: holeW.hole[1], w: holeW.hole[2], h: holeW.hole[3], color: [0, 0, 0, 0], mapDim: true });
        }
        // plan the layers first (a sheet's size is only known once every member is placed), then make them
        // in that order: within a class and z, cluster-render puts the newer layer on top. Small sheets
        // first; a bigger limit only when the layer budget needs it (see the header).
        const area = this.size[0] * this.size[1];
        const over = (p) => this._connCounts(p).some((k) => k > LAYER_BUDGET);
        // a layout's "packWaste" (the Nov 7 2026 themes): a widget joins a sheet only while the sheet's box stays within
        // that many times its members' own area, so far-apart readouts don't share one mostly empty sheet (pixel
        // memory); relaxed along with the size limit when the layer budget needs it. Without it: the size limit only.
        let waste = isNum(layout.packWaste) ? layout.packWaste : Infinity;
        // the strip row goes on the connection where it costs the fewest pixels without going over the layer budget
        const row = shown.filter((w) => w.stripRow);
        if (row.length) {
            let best = null;
            for (let ci = 0; ci < MAX_CONN; ci++) {
                row.forEach((w) => { w.conn = ci; });
                const p = this._plan(shown, Math.floor(area / SHEET_AREA_FRAC), waste);
                if (over(p)) continue;
                const px = p.reduce((a, e) => a + (e.kind === 'sheet' ? e.w * e.h : 0), 0), conns = this._connCounts(p).length;
                if (!best || px < best.px || (px === best.px && conns < best.conns)) best = { ci, px, conns };
            }
            if (!best) {
                // the layout alone is already over at the first size limit: the least used connection (a new one if one is left)
                const base = this._connCounts(this._plan(shown.filter((w) => !w.stripRow), Math.floor(area / SHEET_AREA_FRAC), waste));
                let ci = base.length < MAX_CONN ? base.length : 0;
                base.forEach((k, i) => { if (k < (ci < base.length ? base[ci] : 0)) ci = i; });
                best = { ci };
            }
            row.forEach((w) => { w.conn = best.ci; });
        }
        // the holiday light string (garland.js): its own image layers on a connection with room for them
        const gk = this._garlandHoliday(name, shown);
        if (gk) {
            // an empty model badge (Badge tab "none") is not in the string's way
            const noBadge = !this._token('badge');
            const gs = Garland.place(this.target, shown.filter((w) => !(noBadge && w.type === 'text' && w.text === '{{badge}}')), { camera: this._cameraOn(), colors: hudHoliday.garland(gk, this.target, this.nightOn),
                cost: (l) => ({ counts: this._connCounts(this._plan(l, Math.floor(area / SHEET_AREA_FRAC), waste)) }), geo: this.geo, k: this.layoutK });
            gs.forEach((g) => shown.push(g));
            this.log.info('holiday lights (' + gk + '): ' + (gs.length ? gs.length + ' stretch' + (gs.length > 1 ? 'es' : '') + ', ' +
                gs.reduce((a, g) => a + g.g.bulbs.length, 0) + ' bulbs (' + gs.map((g) => g.w + 'x' + g.h + ' at ' + g.x + ',' + g.y + ' scale ' + g.g.s).join(', ') + ')' +
                ', connection ' + ((gs[0].conn || 0) + 1) : 'no room'));
        }
        // the demo show's DEMO tag (demo_script.js), after the light string (an empty tag must not take its place), at a free spot that costs the fewest layers and pixels. It is in every
        // layout (drawn empty until the show plays), so pressing Play changes one small image and rebuilds nothing;
        // the calibration layouts only get it while the show plays (there it would cost a layer)
        if (this.demo && (this._demoTagOn() || !CAL_LAYOUTS[name])) {
            const tag = DemoShow.tagWidget(this.target, shown, (l) => { const p = this._plan(l, Math.floor(area / SHEET_AREA_FRAC), waste); return { over: over(p), layers: p.length, px: p.reduce((a, e) => a + (e.kind === 'sheet' ? e.w * e.h : 0), 0) }; }, this.geo);
            if (tag) shown.push(tag);
        }
        const budget = HudApp.planBudget(shown, this.size, waste);
        const maxPx = budget.maxPx, plan = budget.plan;
        let effects = 0, own = 0, sheets = 0, bytes = 0, px = 0;
        plan.forEach((e) => {
            if (e.kind === 'sheet') { sheets++; bytes += e.w * e.h * 4; px += e.w * e.h * 8; this._guard('sheet ' + e.members[0].id, () => this._createSheet(e)); }
            else {
                if (IMAGE_TYPES[e.w.type]) { own++; px += e.w.w * e.w.h * 8; } else effects++;
                this._guard('widget ' + e.w.id, () => this._create(e.w, null));
            }
        });
        if (this._offset().x || this._offset().y || this._scale() !== 1) this._place();
        const atlasBytes = this._atlasBytes();
        px += atlasBytes;
        this.pixelBytes = px;
        const n = this._layerRefs().length, counts = this._connCounts(plan);
        this.log.info('layout "' + layout.name + '"' + this._sourceNote() + ': ' + shown.length + ' widgets, ' + this._layerCount(n) + ' (' + effects + ' effects, ' +
            sheets + ' image sheets' + (own ? ', ' + own + ' own image layers' : '') + ')' +
            (counts.length > 1 ? ' on ' + counts.length + ' connections (' + counts.join(' + ') + ')' : '') + ', sheet limit ' +
            (maxPx === Infinity ? 'unlimited' : maxPx + ' px') + ', whole-sheet writes ' + bytes + ' bytes, pixel memory ' + mib(px) + ' of 16 MiB' +
            (atlasBytes ? ' (' + this.atlases.size + ' glyph atlas' + (this.atlases.size > 1 ? 'es' : '') + ' ' + mib(atlasBytes) + ')' : ''));
        counts.forEach((k, ci) => {
            if (k > LAYER_BUDGET) this.log.warn('layout "' + layout.name + '" needs ' + k + ' layers on connection ' + (ci + 1) + ', cluster-render draws at most ' + LAYER_BUDGET + ' per connection');
        });
        if (px > PIXEL_BYTES) this.log.warn('layout "' + layout.name + '" needs ' + mib(px) + ' of pixel memory; cluster-render has 16 MiB for every app together (each image counts twice)');
        this.statusAskT = setTimeout(() => { this.statusAskT = null; this._guard('status request', () => this.client.status()); }, STATUS_ASK_MS);
    }

    /**
     * The layers a layout needs (the rebuild's plan, and tools/hud_fit_check.js): small sheets first, the sheet size limit
     * (a quarter of the target's area) and the layout's packWaste doubled while a connection needs more than
     * LAYER_BUDGET layers (see the header). Returns { plan, counts (layers per connection), maxPx, waste, imageBytes }:
     * imageBytes what the sheets and own image layers cost of cluster-render's pixel memory (w * h * 8; the nav's
     * picture is always 200x76), the glyph atlases not counted.
     */
    static planBudget(widgets, size, packWaste) {
        const self = { _connOf: HudApp.prototype._connOf };
        const area = size[0] * size[1];
        const planOf = (mp, ws) => HudApp.prototype._plan.call(self, widgets, mp, ws);
        const countsOf = (p) => HudApp.prototype._connCounts.call(self, p);
        const over = (p) => countsOf(p).some((k) => k > LAYER_BUDGET);
        let waste = isNum(packWaste) ? packWaste : Infinity;
        let maxPx = Math.floor(area / SHEET_AREA_FRAC), plan = planOf(maxPx, waste);
        while (over(plan) && (maxPx !== Infinity || waste !== Infinity)) {
            maxPx = maxPx * 2 >= area ? Infinity : maxPx * 2;
            waste = waste * 2 > 64 ? Infinity : waste * 2;
            plan = planOf(maxPx, waste);
        }
        let imageBytes = 0;
        plan.forEach((e) => {
            if (e.kind === 'sheet') imageBytes += e.w * e.h * 8;
            else if (e.w.type === 'nav') imageBytes += NAV_PIC[0] * NAV_PIC[1] * 8;
            else if (IMAGE_TYPES[e.w.type]) imageBytes += e.w.w * e.w.h * 8;
        });
        return { plan, counts: countsOf(plan), maxPx, waste, imageBytes };
    }

    /** ' (hand-made for 480x240)' / ' (fitted from 800x480, k 0.52)' for the log lines; '' at the design size. */
    _sourceNote() {
        const r = this.resolved;
        if (!r || r.source === 'design') return '';
        return r.source === 'hand' ? ' (hand-made for ' + visible.sizeKey(this.size) + ')'
            : ' (fitted from ' + visible.sizeKey(this.design) + ', k ' + (r.fitK || 0).toFixed(2) + ')';
    }

    /** A fitted layout (no hand-made one for this size): one warning per name and size per run. */
    _fitWarn(name, layout, res) {
        const key = visible.sizeKey(this.size), seen = this.fitWarned || (this.fitWarned = new Set());
        if (seen.has(name + '@' + key)) return;
        seen.add(name + '@' + key);
        const fonts = [];
        layout.widgets.forEach((w) => [w.font].concat(Array.isArray(w.fit) ? w.fit : []).forEach((f) => { if (typeof f === 'string' && fonts.indexOf(f) < 0) fonts.push(f); }));
        const ids = {};
        visible.checkItems(layout.widgets, 'hud', this.size).forEach((x) => { if (x.kind === 'bmw' || x.kind === 'near') ids[x.id] = true; });
        const n = Object.keys(ids).length;
        this.log.warn('layout "' + name + '": no hand-made version for ' + key + ', drawn fitted from ' + visible.sizeKey(this.design) + ' (k ' +
            (res.fit ? res.fit.k : 1).toFixed(2) + (fonts.length ? ', fonts ' + fonts.join(' ') : '') + '); not adapted to this HUD: ' + n + ' part' + (n === 1 ? '' : 's') +
            ' under or near BMW\'s own items');
    }

    /**
     * The layers of a layout, in the order to make them: { kind: 'layer', w } for an effect or an "own"
     * image widget, { kind: 'sheet', klass, z, x, y, w, h, members } for a packed image layer. Widgets are
     * taken in file order; an image widget joins the first sheet of its (class, z) group that was opened
     * after every earlier entry of that group its rect intersects (so what overlaps it stays under it, as
     * file order says) and whose union box with it stays within maxPx pixels, else a new sheet is opened
     * at the end.
     */
    _plan(widgets, maxPx, waste) {
        if (!isNum(waste)) waste = Infinity;
        const plan = [];
        const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        const union = (s, w) => {
            const x = Math.min(s.x, w.x), y = Math.min(s.y, w.y);
            return { x, y, w: Math.max(s.x + s.w, w.x + w.w) - x, h: Math.max(s.y + s.h, w.y + w.h) - y };
        };
        widgets.forEach((w) => {
            const klass = w.class || 'content', z = w.z || 0, conn = this._connOf(w);
            if (!IMAGE_TYPES[w.type] || w.own === true || w.type === 'nav') { plan.push({ kind: 'layer', w, klass, z, conn }); return; }
            let after = -1;
            plan.forEach((e, i) => {
                if (e.klass !== klass || e.z !== z || e.conn !== conn) return;
                if (e.kind === 'layer' ? hit(e.w, w) : e.members.some((m) => hit(m, w))) after = i;
            });
            let sheet = null, box = null;
            for (let i = after + 1; i < plan.length && !sheet; i++) {
                const s = plan[i];
                if (s.kind !== 'sheet' || s.klass !== klass || s.z !== z || s.conn !== conn) continue;
                const u = union(s, w);
                const own = s.members.reduce((a, m) => a + m.w * m.h, 0) + w.w * w.h;
                // the strip row: one sheet a side of BMW's gear window, never shared with the rest (a sheet's box must not
                // reach over the window: car test Nov 14 2026, BMW blacks out its gear slot while its strip is covered)
                if (!s.members.every((m) => (m.stripRow || '') === (w.stripRow || ''))) continue;
                if (u.w * u.h <= maxPx && (u.w * u.h <= waste * own || w.stripRow)) { sheet = s; box = u; }
            }
            if (!sheet) { sheet = { kind: 'sheet', klass, z, conn, x: w.x, y: w.y, w: w.w, h: w.h, members: [], ref: 0, c: null, ci: conn, buf: null }; plan.push(sheet); }
            else { sheet.x = box.x; sheet.y = box.y; sheet.w = box.w; sheet.h = box.h; }
            sheet.members.push(w);
        });
        return plan;
    }

    /** One image layer for a sheet: every member painted into a local buffer, then sent whole once. */
    _createSheet(s) {
        const c = this._clientAt(s.conn);
        const ref = c.image({ target: this.target, klass: s.klass, z: s.z, x: s.x, y: s.y, w: s.w, h: s.h, iw: s.w, ih: s.h });
        if (!ref) { this.log.warn('sheet ' + s.klass + '/' + s.z + ' at ' + s.x + ',' + s.y + ' ' + s.w + 'x' + s.h + ': layer refused'); return; }
        s.ref = ref; s.c = c; s.ci = s.conn;
        this.placed.push({ c, ref, x: s.x, y: s.y, w: s.w, h: s.h });
        s.buf = Buffer.alloc(s.w * s.h * 4, 0);
        this.sheets.push(s);
        s.members.forEach((w) => this._guard('widget ' + w.id, () => this._create(w, s)));
        const buf = s.buf;
        s.buf = null;                    // from here on _blit sends dirty rects
        c.pixels(ref, null, buf);
    }

    /**
     * Every pixel painter goes through here: the widget's pixels (rects in the widget's own px, or null for
     * the whole widget) to its own layer, or into its sheet: the local buffer while the sheet is being
     * filled on create, else dirty rects translated by the sheet's offset.
     */
    _blit(x, rects, buf) {
        const w = x.w, s = x.sheet;
        if (!s) { x.c.pixels(x.ref, rects, buf); return; }
        const rs = rects && rects.length ? rects : [{ x: 0, y: 0, w: w.w, h: w.h }];
        const dx = w.x - s.x, dy = w.y - s.y;
        const moved = rs.map((r) => ({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h }));
        if (!s.buf) { s.c.pixels(s.ref, moved, buf); return; }
        let off = 0;
        moved.forEach((r) => {
            for (let y = 0; y < r.h; y++) {
                buf.copy(s.buf, ((r.y + y) * s.w + r.x) * 4, off, off + r.w * 4);
                off += r.w * 4;
            }
        });
    }

    /**
     * A whole repaint of an image widget: the first time (or while its sheet is being filled) the whole widget
     * goes up; after that only the one rectangle around the pixels that changed, or nothing at all.
     */
    _blitDiff(x, buf) {
        const w = x.w, was = x.px;
        x.px = buf;
        if (!was || (x.sheet && x.sheet.buf)) { x.lastBytes = w.w * w.h * 4; this._blit(x, null, buf); return; }
        const c = changes(was, buf, w.w, w.h);
        x.lastBytes = c ? c.rect.w * c.rect.h * 4 : 0;          // what the last paint sent (_speedMs)
        if (c) this._blit(x, [c.rect], c.px);
    }

    /** "key" is on while that bool setting is on; "!key" while it is off. */
    _toggleOn(t) {
        const not = t.charAt(0) === '!';
        const k = not ? t.slice(1) : t, eq = k.indexOf('=');
        const on = eq > 0 ? String(this.setting(k.slice(0, eq))) === k.slice(eq + 1) : this.setting(k) !== false;
        return not ? !on : on;
    }

    /** A widget: on its own layer (sheet null: an effect, or an image widget with "own": true), or a member of a sheet. */
    _create(w, sheet) {
        let ref, c;
        if (sheet) { ref = sheet.ref; c = sheet.c; }
        else {
            c = this._clientAt(this._connOf(w));
            const base = { target: this.target, klass: w.class || 'content', z: w.z || 0, x: w.x, y: w.y, w: w.w, h: w.h };
            // an effect with "navHide" (a gauge under the nav on a small HUD) is hidden while the nav shows a turn
            const navFx = w.navHide === true && !IMAGE_TYPES[w.type] && w.type !== 'atext';
            if ((w.showWhen || navFx) && w.type !== 'text') base.visible = this._shownNow(w) && !(navFx && this.navShown);   // shown or hidden from the start
            if (IMAGE_TYPES[w.type]) ref = c.image(Object.assign({ iw: w.w, ih: w.h }, w.type === 'nav' ? this._navImage(w) : null, base));
            else ref = c.effect(Object.assign({ fs: w.type === 'swatch' ? calibration.SWATCH : shaders[w.type] }, base));
            if (!ref) { this.log.warn('widget "' + w.id + '": layer refused'); return; }
            this.placed.push({ c, ref, x: w.x, y: w.y, w: w.w, h: w.h });
        }
        const x = { w, ref, c, ci: sheet ? sheet.ci : this._connOf(w), sheet: sheet || null, last: null, lastPaint: 0, px: null };
        this.widgets.set(w.id, x);
        const t = this.theme;
        if (w.type === 'atext') {
            const a = this._atlas(w.font, x.ci);
            x.atlas = a;
            x.cells = Math.max(1, Math.min(32, isNum(w.cells) ? Math.floor(w.cells) : Math.floor(w.w / a.cellW)));
            c.bind(ref, 'u_font', a.ref);
            c.uniform(ref, 'u_cells', [x.cells]);
            c.uniform(ref, 'u_grid', [a.cols, a.rows]);
            c.uniform(ref, 'u_color', rgba(color(t, w.color || 'fg')));
            c.uniform(ref, 'u_text', this._atlasCodes(x, ''), { type: 'vec4' });
            if (w.w !== x.cells * a.cellW || w.h !== a.cellH) {
                this.log.info('widget "' + w.id + '": ' + x.cells + ' cells of ' + (w.w / x.cells).toFixed(1) + 'x' + w.h +
                    ' px; the glyphs keep their shape at w ' + x.cells * a.cellW + ', h ' + a.cellH);
            }
        } else if (w.type === 'gridlabels') this._paintGridLabels(x);
        else if (w.type === 'nav') this._navCreate(x);
        else if (w.type === 'garland') { x.tw = new Garland.Twinkle(w); this._blit(x, null, Garland.paint(w, x.tw.lvl, null)); }
        else if (w.type === 'icon') this._blit(x, null, paintIcon(w.icon, w.w, w.h, color(t, w.color || 'fg')));
        else if (w.type === 'sdash') {
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_geo', w.geo);
            c.uniform(ref, 'u_k', w.k);
            c.uniform(ref, 'u_w', [w.band]);
            c.uniform(ref, 'u_inner', [w.inner || w.band + 18]);
            c.uniform(ref, 'u_scale', w.scale || [w.geo[2], w.geo[0]]);
            c.uniform(ref, 'u_ticks', w.ticks);
            const [redFrom, orange] = this._redMarks(w.rpmMax || 8000);
            c.uniform(ref, 'u_redFrom', [redFrom]);
            c.uniform(ref, 'u_orange', [orange]);
            c.uniform(ref, 'u_fuelSeg', w.fuelSeg);
            c.uniform(ref, 'u_oilSeg', w.oilSeg);
            c.uniform(ref, 'u_hole', this._hole(w));
            c.uniform(ref, 'u_holeR', [this._holeRadius(w)]);
            c.uniform(ref, 'u_strip', w.strip);
            c.uniform(ref, 'u_topEnd', [w.topEnd]);
            c.uniform(ref, 'u_road', w.road ? [w.road[0], w.road[1], 0, 1] : [0, 1, 0, 0]);
        } else if (w.type === 'mview') {
            // the left scale's line: the points where its pieces meet (layer px), each piece straight or an arc ("arcs":
            // [centre x, y, radius, sweep radians], radius 0 = straight), and the arc length at each point (the shader
            // mirrors it for the right)
            const path = w.path.slice(0, 16), pts = [], arc = [], cum = [];
            let acc = 0;
            path.forEach((pt, i) => {
                if (i) {
                    const g = (w.arcs || [])[i - 1];
                    acc += g && g[2] ? Math.abs(g[2] * g[3]) : Math.hypot(pt[0] - path[i - 1][0], pt[1] - path[i - 1][1]);
                }
                const g = (w.arcs || [])[i];
                pts.push(pt[0] - w.x, pt[1] - w.y); cum.push(acc);
                arc.push(g && g[2] ? g[0] - w.x : 0, g && g[2] ? g[1] - w.y : 0, g && g[2] ? g[2] : 0, g && g[2] ? g[3] : 0);
            });
            while (pts.length < 32) pts.push(0);
            while (arc.length < 64) arc.push(0);
            while (cum.length < 16) cum.push(0);
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_path', pts, { type: 'vec2' });
            c.uniform(ref, 'u_arc', arc, { type: 'vec4' });
            c.uniform(ref, 'u_cum', cum, { type: 'float' });
            c.uniform(ref, 'u_n', [path.length]);
            c.uniform(ref, 'u_scale', [w.scale[0], w.scale[1], 0, acc]);
            const us = this.setting('units') === 'us';
            c.uniform(ref, 'u_ticks', us ? [10, 2, 8, 2] : [11, 3, 8, 2]);   // a mark every 10 mph / 10 km/h; every 500 rpm
            const [redFrom, orange] = this._redMarks(MVIEW_RPM);
            c.uniform(ref, 'u_redFrom', [redFrom]);
            c.uniform(ref, 'u_orange', [orange]);
            c.uniform(ref, 'u_dial', [w.dial[0] - w.x, w.dial[1] - w.y, w.dial[2], 0]);
            c.uniform(ref, 'u_dialAng', w.dialAng);
            c.uniform(ref, 'u_line', [w.line[0] - w.x, w.line[1] - w.x, w.line[2] - w.y, w.line[3] - w.x]);
            c.uniform(ref, 'u_hole', this._hole(w));
            c.uniform(ref, 'u_holeR', [this._holeRadius(w)]);
            const pn = w.panel;     // [[top x, y], [middle x, y], [bottom x, y], inset]
            c.uniform(ref, 'u_panel', pn ? [pn[0][0] - w.x, pn[0][1] - w.y, pn[1][0] - w.x, pn[1][1] - w.y] : [0, 0, 0, 1]);
            c.uniform(ref, 'u_panelB', pn ? [pn[2][0] - w.x, pn[2][1] - w.y, pn[3], 0] : [0, 2, 0, 0]);
            c.uniform(ref, 'u_oval', [isNum(w.holeOval) ? w.holeOval : 0]);
        } else if (w.type === 'vdash') {
            // the bracket lines (target px): [x0, y0, x1, y1, width, brightness 0..1]
            const seg = [], segW = [];
            (w.segs || []).slice(0, 20).forEach((g) => {
                seg.push(g[0] - w.x, g[1] - w.y, g[2] - w.x, g[3] - w.y);
                segW.push(Math.max(1, Math.floor(g[4] || 2)) + Math.min(0.99, Math.max(0, isNum(g[5]) ? g[5] : 0.99)));
            });
            const nseg = segW.length;
            while (seg.length < 80) seg.push(0);
            while (segW.length < 20) segW.push(0);
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_seg', seg, { type: 'vec4' });
            c.uniform(ref, 'u_segW', segW, { type: 'float' });
            c.uniform(ref, 'u_nseg', [nseg]);
            const T = w.tach;      // [cx, cy, inner r, outer r, start deg, sweep deg, segments]
            c.uniform(ref, 'u_tach', [T[0] - w.x, T[1] - w.y, T[2], T[3]]);
            c.uniform(ref, 'u_redFrom', [this._redMarks(VDASH_RPM)[0]]);
            const rc = [];
            [0, 1, 2, 3].forEach((i) => { const g = (w.rings || [])[i]; rc.push.apply(rc, g && g.color ? g.color : [1, 1, 1]); });
            c.uniform(ref, 'u_ringC', rc, { type: 'vec3' });
            const pn = w.panel, vn = w.vinyl, pr = w.prog;
            c.uniform(ref, 'u_panel', pn ? [pn[0] - w.x, pn[1] - w.y, pn[2], pn[3]] : [0, 0, 0, 0]);
            x.vinyl = vn ? [vn[0] - w.x, vn[1] - w.y, vn[2]] : [0, 0, 0];
            x.prog = pr ? [pr[0] - w.x, pr[1] - w.y, pr[2]] : [0, 0, 0];
            c.uniform(ref, 'u_hole', this._hole(w));
            c.uniform(ref, 'u_holeC', [isNum(w.holeCut) ? w.holeCut : 40]);
        } else if (w.type === 'mdash') {
            const ty = w.tyres || [0, 0, 0], L = w.gaugeL || {}, R = w.gaugeR || {}, b = w.blade || {};
            const bars = Array.isArray(w.segbars) ? w.segbars.slice(0, 4) : [];
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_card', w.card || [0, 0, 0, 0]);
            c.uniform(ref, 'u_cardTop', w.cardTop || [0, 0, -99999]);
            c.uniform(ref, 'u_cardCutR', w.cardCutR || [0, 0, 0]);
            c.uniform(ref, 'u_cardFill', [isNum(w.cardFill) ? w.cardFill : 0]);
            c.uniform(ref, 'u_blade', [isNum(b.xm) ? b.xm - w.x : 99999, (b.ym || 0) - w.y, b.kTop || 0, b.kBot || 0]);
            c.uniform(ref, 'u_bladeB', [b.round || 40, isNum(w.bladeGap) ? w.bladeGap : 14]);
            c.uniform(ref, 'u_line', w.line || [0, -99, 0, 1]);
            c.uniform(ref, 'u_tyre', [ty[0] - w.x, ty[1] - w.y, ty[2] || 0]);
            c.uniform(ref, 'u_mark', w.mark && !this._cameraOn() ? w.mark : [0, 0, 0]);   // no M stripes where the driver camera sits
            c.uniform(ref, 'u_red', rgb(t.hot));
            [0, 1, 2, 3].forEach((i) => {
                const s = bars[i];
                c.uniform(ref, 'u_seg' + i, s ? [s.x - w.x, s.y - w.y, s.w, s.h] : [0, 0, 0, 0]);
            });
            c.uniform(ref, 'u_segMax', [0, 1, 2, 3].map((i) => (bars[i] && bars[i].max) || 1));
            c.uniform(ref, 'u_segSlant', [isNum(w.segSlant) ? w.segSlant : 9]);
            c.uniform(ref, 'u_hole', this._hole(w));
            c.uniform(ref, 'u_holeR', [this._holeRadius(w)]);
            x.gauges = [['u_gaugeL', L], ['u_gaugeR', R]];
            x.bars = bars;
        } else if (w.type === 'mtach') {
            const max = w.max || 8000, [redFrom, orange] = this._redMarks(max);
            const right = w.side === 'right';
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_side', [right ? 1 : -1]);
            c.uniform(ref, 'u_geoA', [w.y0 - w.y, w.y8 - w.y, w.ym - w.y, right ? w.x + w.w - w.xm : w.xm - w.x]);
            c.uniform(ref, 'u_geoB', [w.kTop, w.kBot, w.round || 40]);
            c.uniform(ref, 'u_wid', [w.wBot, w.wTop, w.wBend || 0]);
            c.uniform(ref, 'u_ticks', [max / 1000]);
            c.uniform(ref, 'u_orange', [orange]);
            c.uniform(ref, 'u_redFrom', [redFrom]);
            c.uniform(ref, 'u_red', rgb(t.hot));
        }
        else if (w.type === 'grid') {
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_step', [w.step || 50]);
            c.uniform(ref, 'u_major', [w.major || 2]);
            c.uniform(ref, 'u_minor', rgba([255, 255, 255, 90]));
            c.uniform(ref, 'u_majorC', rgba([0, 255, 140, 255]));
        } else if (w.type === 'stripe') this._paintStripe(x);
        else if (w.type === 'scale') this._paintScale(x);
        else if (w.type === 'shiftbar') {
            const max = this._barMax(), red = this.setting('redline');
            const midAt = t.bar.midAt === 'shift' ? (red - 1500) / max : t.bar.midAt;
            c.uniform(ref, 'u_size', [w.w, w.h]);
            const wg = this._wings(w);         // driver camera wings: half the segments on each side
            c.uniform(ref, 'u_segs', [wg ? Math.round((w.segments || 40) / 2) : w.segments || 40]);
            c.uniform(ref, 'u_skip', wg ? [wg.s, wg.e] : [0, 0]);
            c.uniform(ref, 'u_low', rgb(t.bar.low));
            c.uniform(ref, 'u_mid', rgb(t.bar.mid));
            c.uniform(ref, 'u_high', rgb(t.bar.high));
            c.uniform(ref, 'u_midAt', [midAt]);
            c.uniform(ref, 'u_highAt', [(red - 500) / max]);
            c.uniform(ref, 'u_track', rgba(t.track));
            c.uniform(ref, 'u_flash', [0]);
            this._uk(c, ref);
        } else if (w.type === 'gmeter') {
            // 14 uniform vectors (shaders.js gmeter): u_geo [w, h, range, step] and u_dot [x, y, trail points, envelope
            // on] go from the update below; the dot's amber [255, 176, 40] and its 0.5 / 0.8 g marks are constants in the shader;
            // the envelope is the R8 asset _gEnvAsset() bound to u_env
            const L = color(t, w.line || 'dim');
            c.uniform(ref, 'u_line', rgba([L[0], L[1], L[2], isNum(w.lineAlpha) ? w.lineAlpha : 150]));
            c.uniform(ref, 'u_c1', rgb(color(t, w.dot || 'fg')));
            c.uniform(ref, 'u_c3', rgb(t.hot));
            c.uniform(ref, 'u_envC', rgb(color(t, w.envColor || 'fg')));
            c.uniform(ref, 'u_trail', new Array(32).fill(0), { type: 'vec4' });
            x.gEnv = this._gEnvAsset(x);
            if (x.gEnv) c.bind(ref, 'u_env', x.gEnv);
            this._uk(c, ref);
        } else if (w.type === 'revarc') {
            const max = this._barMax(), red = this.setting('redline');
            const midAt = t.bar.midAt === 'shift' ? (red - 1500) / max : t.bar.midAt;
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_center', w.center);
            c.uniform(ref, 'u_r', [w.r]);
            c.uniform(ref, 'u_w', [w.band || 40]);
            c.uniform(ref, 'u_start', [w.start * Math.PI / 180]);
            c.uniform(ref, 'u_sweep', [w.sweep * Math.PI / 180]);
            const wa = this._arcWing(w);       // driver camera wings: half the segments on each side
            c.uniform(ref, 'u_segs', [wa ? Math.round((w.segments || 30) / 2) : w.segments || 30]);
            c.uniform(ref, 'u_wing', [wa]);
            c.uniform(ref, 'u_low', rgb(t.bar.low));
            c.uniform(ref, 'u_mid', rgb(t.bar.mid));
            c.uniform(ref, 'u_high', rgb(t.bar.high));
            c.uniform(ref, 'u_midAt', [midAt]);
            c.uniform(ref, 'u_highAt', [(red - 500) / max]);
            c.uniform(ref, 'u_track', rgba(t.track));
            c.uniform(ref, 'u_flash', [0]);
            c.uniform(ref, 'u_value', [0]);
        } else if (w.type === 'meter') {
            const cs = w.colors || ['fg', 'fg', 'hot'];
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_segs', [w.segments || 20]);
            c.uniform(ref, 'u_gap', [isNum(w.gap) ? w.gap : 4]);
            c.uniform(ref, 'u_vertical', [w.vertical ? 1 : 0]);
            c.uniform(ref, 'u_c1', rgb(color(t, cs[0])));
            c.uniform(ref, 'u_c2', rgb(color(t, cs[1] || cs[0])));
            c.uniform(ref, 'u_c3', rgb(color(t, cs[2] || cs[1] || cs[0])));
            c.uniform(ref, 'u_at', w.at || [1, 1]);
            c.uniform(ref, 'u_track', rgba(color(t, w.trackColor || 'track')));
            c.uniform(ref, 'u_peak', [-1]);
            c.uniform(ref, 'u_peakC', rgb(color(t, w.peakColor || 'fg')));
        } else if (w.type === 'arc') {
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_peak', [-1]);
            c.uniform(ref, 'u_peakC', rgb(color(t, w.peakColor || 'fg')));
            c.uniform(ref, 'u_color', rgb(color(t, w.color || 'arc')));
            c.uniform(ref, 'u_track', rgba(t.track));
            c.uniform(ref, 'u_width', [w.width || 7]);
            c.uniform(ref, 'u_start', [(w.start === undefined ? 225 : w.start) * Math.PI / 180]);
            c.uniform(ref, 'u_sweep', [(w.sweep === undefined ? 270 : w.sweep) * Math.PI / 180]);
        } else if (w.type === 'segbar') {
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_segs', [w.max]);
            c.uniform(ref, 'u_on', rgba(color(t, w.color || 'hot')));
            c.uniform(ref, 'u_offC', rgba(color(t, 'track')));
            c.uniform(ref, 'u_slant', [w.slant || 0]);
        } else if (w.type === 'revbar') {
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_top', [w.top || 8]);
            c.uniform(ref, 'u_barH', [w.barH]);
            c.uniform(ref, 'u_slant', [w.slant || 12]);
            c.uniform(ref, 'u_max', [this._barMax(w)]);
            c.uniform(ref, 'u_red', [this.setting('redline')]);
            c.uniform(ref, 'u_from', rgb(t.rev.from));
            c.uniform(ref, 'u_to', rgb(t.rev.to));
            c.uniform(ref, 'u_hot', rgb(t.hot));
            c.uniform(ref, 'u_track', rgba(t.track));
            c.uniform(ref, 'u_tick', rgba(t.dim));
            c.uniform(ref, 'u_fg', rgba(t.fg));
            this._uk(c, ref);
        } else if (w.type === 'lights') {
            c.uniform(ref, 'u_size', [w.w, w.h]);
            // driver camera wings: half the lights (and the blue tail) on each side, filling in towards the camera
            const wg = this._wings(w), n = w.count || 12;
            c.uniform(ref, 'u_n', [wg ? Math.ceil(n / 2) : n]);
            c.uniform(ref, 'u_tail', [wg ? Math.ceil((w.tail || 0) / 2) : w.tail || 0]);
            c.uniform(ref, 'u_skip', wg ? [wg.s, wg.e] : [0, 0]);
            // a holiday string of bulbs (hud_holiday.js "lightBulbs" [red, green, gold, blue]): u_round 2 = round lights in
            // those colours in turn, through the same four colour uniforms
            const B = t.lightBulbs;
            c.uniform(ref, 'u_round', [B ? 2 : w.round ? 1 : 0]);
            c.uniform(ref, 'u_green', rgb(B ? B[1] : LIGHTS.green));
            c.uniform(ref, 'u_yellow', rgb(B ? B[2] : LIGHTS.yellow));
            c.uniform(ref, 'u_red', rgb(B ? B[0] : LIGHTS.red));
            c.uniform(ref, 'u_blue', rgb(B ? B[3] : LIGHTS.blue));
            c.uniform(ref, 'u_off', [w.off === undefined ? 0.14 : w.off]);
            this._uk(c, ref);
        } else if (w.type === 'ribbon') {
            const R = t.ribbon || { stops: [t.fg, t.fg, t.fg, t.hot, t.hot], at: [0.5, 0.8, 0.9, 1] };
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_org', [w.x, w.y]);
            c.uniform(ref, 'u_curve', w.curve.concat([this._cameraOn() ? w.dip || 0 : 0]));
            c.uniform(ref, 'u_span', w.span);
            [0, 1, 2, 3, 4].forEach((i) => c.uniform(ref, 'u_c' + i, rgb(R.stops[i])));
            c.uniform(ref, 'u_at', R.at);
            c.uniform(ref, 'u_track', rgba(t.track));
            c.uniform(ref, 'u_dot', rgb(t.dim));
            c.uniform(ref, 'u_red', rgb(t.hot));
            c.uniform(ref, 'u_wire', rgb(t.wire || t.dim));
            c.uniform(ref, 'u_n', [this._barMax() / 1000]);
            c.uniform(ref, 'u_bulbs', [t.bulbs ? 1 : 0]);
            c.uniform(ref, 'u_value', [0]);
            c.uniform(ref, 'u_flash', [0]);
        } else if (w.type === 'deco') {
            const D = t.decoColors || [t.accent, t.fg, t.dim], keep = (w.keep || []).slice(0, 4);
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_mode', [t.deco || 0]);
            c.uniform(ref, 'u_bg', rgba(color(t, w.color || 'bg')));
            c.uniform(ref, 'u_a', rgb(D[0]));
            c.uniform(ref, 'u_b', rgb(D[1]));
            c.uniform(ref, 'u_c', rgb(D[2]));
            c.uniform(ref, 'u_pill', w.pill ? [w.pill[0] - w.x, w.pill[1] - w.y, w.pill[2], w.pill[3]] : [0, 0, 0, 0]);
            c.uniform(ref, 'u_pc', rgb(color(t, 'accent')));
            [0, 1, 2, 3].forEach((i) => {
                const k = keep[i];
                c.uniform(ref, 'u_k' + i, k ? [k[0] - w.x, k[1] - w.y, k[2] - w.x, k[3] - w.y] : [0, 0, 0, 0]);
            });
        } else if (w.type === 'fill') {
            c.uniform(ref, 'u_size', [w.w, w.h]);
            if (w.mapDim) { x.dimA = this._mapNight(); c.uniform(ref, 'u_color', [0, 0, 0, x.dimA]); }   // the map at night (_mapDimTick)
            else c.uniform(ref, 'u_color', rgba(color(t, w.color || 'bg')));
            c.uniform(ref, 'u_hole', this._hole(w));
            c.uniform(ref, 'u_holeR', [this._holeRadius(w)]);
        } else if (w.type === 'box') {
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_fill', rgba(color(t, w.fill || 'panel')));
            c.uniform(ref, 'u_line', rgba(color(t, w.line || 'line')));
            c.uniform(ref, 'u_head', rgba(color(t, w.headColor || 'head')));
            c.uniform(ref, 'u_headH', [w.head || 0]);
            c.uniform(ref, 'u_border', [w.border === undefined ? 2 : w.border]);
            c.uniform(ref, 'u_radius', [w.radius || 0]);
        } else if (w.type === 'swatch') {
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_n', [w.steps || 11]);
        } else if (w.type === 'swatchimg') this._blit(x, null, calibration.swatchImage(w.w, w.h, w.steps || 11));
        else if (w.type === 'boxes') {
            // the box list goes up as two vec4 arrays (x, y, w, h and headH, border, radius, headKind), 12 slots
            const list = (Array.isArray(w.boxes) ? w.boxes : []).filter((b) => b && isNum(b.x) && isNum(b.y) && isNum(b.w) && isNum(b.h)
                && !(b.toggle && !this._toggleOn(b.toggle))).slice(0, 12);
            const rects = [], styles = [];
            for (let i = 0; i < 12; i++) {
                const b = list[i];
                rects.push(b ? b.x - w.x : 0, b ? b.y - w.y : 0, b ? b.w : 0, b ? b.h : 0);
                styles.push(b ? b.head || 0 : 0, b ? (b.border === undefined ? 2 : b.border) : 0, b ? b.radius || 0 : 0, b && b.headColor === 'accent' ? 1 : 0);
            }
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_bg', rgba(color(t, w.color || 'bg')));
            c.uniform(ref, 'u_hole', this._hole(w));
            c.uniform(ref, 'u_holeR', [this._holeRadius(w)]);
            c.uniform(ref, 'u_n', [list.length]);
            c.uniform(ref, 'u_box', rects, { type: 'vec4' });
            c.uniform(ref, 'u_boxStyle', styles, { type: 'vec4' });
            c.uniform(ref, 'u_fill', rgba(color(t, w.fill || 'panel')));
            c.uniform(ref, 'u_line', rgba(color(t, w.line || 'line')));
            c.uniform(ref, 'u_head', rgba(color(t, w.head || 'head')));
            c.uniform(ref, 'u_accent', rgba(color(t, w.accent || 'accent')));
        } else if (w.type === 'tiles') {
            const list = this._tiles(w), rects = [];
            for (let i = 0; i < TILE_MAX; i++) {
                const b = list[i];
                rects.push(b ? b.x - w.x : 0, b ? b.y - w.y : 0, b ? b.w : 0, b ? b.h : 0);
            }
            const zc = w.colors || ['bar1', 'bar2', 'hot'];
            c.uniform(ref, 'u_size', [w.w, w.h]);
            c.uniform(ref, 'u_bg', rgba(color(t, w.color || 'bg')));
            c.uniform(ref, 'u_n', [list.length]);
            c.uniform(ref, 'u_tile', rects, { type: 'vec4' });
            c.uniform(ref, 'u_geo', [isNum(w.radius) ? w.radius : 8, isNum(w.border) ? w.border : 1.5, isNum(w.strip) ? w.strip : 3, w.barH || 6]);
            c.uniform(ref, 'u_fill', rgba(color(t, w.fill || 'panel')));
            c.uniform(ref, 'u_warn', rgba(color(t, w.warn || 'warn')));
            c.uniform(ref, 'u_line', rgba(color(t, w.line || 'line')));
            c.uniform(ref, 'u_track', rgba(color(t, w.trackColor || 'track')));
            c.uniform(ref, 'u_accent', rgb(color(t, w.accent || 'accent')));
            c.uniform(ref, 'u_c1', rgb(color(t, zc[0])));
            c.uniform(ref, 'u_c2', rgb(color(t, zc[1] || zc[0])));
            c.uniform(ref, 'u_c3', rgb(color(t, zc[2] || zc[1] || zc[0])));
            c.uniform(ref, 'u_at', w.at || [0.6, 0.85]);
        }
        this._update(x, Date.now(), true);
    }

    /** The layout's px scale ("k", a fitted layout's k) to a shader that draws lengths of its own in px (shiftbar,
     *  lights, revbar, gmeter: u_k); nothing at 1, the shaders' default. */
    _uk(c, ref) { if (this.layoutK !== 1) c.uniform(ref, 'u_k', [this.layoutK]); }

    /** A tiles widget's tiles in use: [{ x, y, w, h, slot, bar }], the ones with a valid rect, toggles on, TILE_MAX at most. */
    _tiles(w) {
        return (Array.isArray(w.tiles) ? w.tiles : []).filter((b) => b && isNum(b.x) && isNum(b.y) && isNum(b.w) && isNum(b.h)
            && !(b.toggle && !this._toggleOn(b.toggle))).slice(0, TILE_MAX);
    }

    /** A widget's map hole in layer px, inset by "holeInset" (6) a side, while "holeWhen" is on; else no hole. */
    _hole(w) {
        const on = w.holeWhen === true || (w.holeWhen && this.setting(w.holeWhen) === true);   // true: always cut
        const h = w.hole && on ? w.hole : null;
        if (!h) return [0, 0, 0, 0];
        const inset = isNum(w.holeInset) ? w.holeInset : 6;
        return [h[0] + inset - w.x, h[1] + inset - w.y, Math.max(0, h[2] - 2 * inset), Math.max(0, h[3] - 2 * inset)];
    }

    _holeRadius(w) { return isNum(w.holeRadius) ? w.holeRadius : 28; }

    /**
     * Now playing from HmiMediaState: playerMetadata (two lines, each tagged TITLE / ARTIST / ALBUM, and the three-row
     * layout's text; which one holds the track depends on the source) and trackProgress (elapsed, total). Only the front
     * screen's (sink FRONT). The first few values and each new shape are logged, and the settings page shows the last
     * shape (mediaDiagLine), so a photo of the page says what a car really sends.
     */
    _mediaFeed(kind, v) {
        if (!v || typeof v !== 'object') return;
        if (v.sink !== undefined && v.sink !== 0 && v.sink !== 'FRONT') return;
        const m = this.media || (this.media = { title: '', artist: '', elapsed: 0, total: 0, at: 0, moved: 0 });
        const src = this.mediaSrc || (this.mediaSrc = { meta: null, menu: null, player: null });
        // the player's item may carry the cover's bytes: only its parsed texts are kept and logged, never the raw list
        const item = kind === 'player' ? mediaItem(v) : null;
        const n = this.mediaLogged || (this.mediaLogged = {});
        n[kind] = (n[kind] || 0) + 1;
        if (n[kind] <= 4) this.log.info('media ' + kind + ': ' + JSON.stringify(kind === 'player' ? item : v).slice(0, 300));
        if (kind === 'progress') {
            const e = Number(v.elapsed), t = Number(v.total);
            if (v.trackId !== undefined && v.trackId !== m.trackId) { m.trackId = v.trackId; this._mediaReread(); }   // a new song
            if (!isFinite(e) || !isFinite(t) || v.hasProgress === false) { m.total = 0; return; }
            // milliseconds or seconds: a track over ~3 hours in seconds is unlikely, so a big total is ms
            const k = t > 10800 ? 1000 : 1;
            if (e / k !== m.elapsed) m.moved = Date.now();
            m.elapsed = e / k; m.total = t / k; m.at = Date.now();
            return;
        }
        if (kind === 'meta') {
            const key = [v.trackId, v.firstLineText, v.secondLineText].join('|');
            if (key !== this.mediaMetaKey) { this.mediaMetaKey = key; this._mediaReread(); }
        }
        if (kind === 'player') src.player = item;
        else src[kind] = v;
        if (src.meta) this._mediaPick(src);
    }

    /**
     * A new song: read the CarPlay player's item once more, a moment later. A unit whose currentItemMetadata has a
     * getter but no notifier (the installer keeps "r" then) would otherwise keep the first song's title, and the next
     * song of the same album would match it. At most once every 2 s; nothing when the field or its provider is not there.
     */
    _mediaReread() {
        const now = Date.now();
        if (now - (this.mediaRereadAt || 0) < 2000) return;
        this.mediaRereadAt = now;
        const sub = ((this.car && this.car.subs) || []).find((x) => x && x.iface === MEDIA_PLAYER_IF);
        const p = sub && sub.proxy;
        if (!p || typeof p.getValue !== 'function' || !sub.available) return;
        setTimeout(() => {
            try { Promise.resolve(p.getValue('currentItemMetadata', 3000)).then((v) => this._guard('media', () => this._mediaFeed('player', v))).catch(() => {}); } catch (e) { /* no getter */ }
        }, 300);
    }

    /** The title and artist from the last playerMetadata, completed by the CarPlay player's item or the main menu's lines. */
    _mediaPick(src) {
        const m = this.media, v = src.meta;
        const type = (t) => { const k = MEDIA_TYPES[t] || String(t || '').toUpperCase(); return k === 'TRACK' || k === 'SONG' ? 'TITLE' : k; };
        const text = (x) => { const t = mediaText(x); return MEDIA_NONE.test(t) ? '' : t; };   // a "no source" text is no track
        const one = { text: text(v.firstLineText), type: type(v.firstLineType) };
        const two = { text: text(v.secondLineText), type: type(v.secondLineType) };
        const lines = [one, two].filter((l) => l.text);
        // the three-row layout's text, the rows the two lines don't already have: some sources (podcasts) send a show
        // and a date in the two lines and the episode only here. Each line takes away one row of its text, not every
        // row like it: a single is often named like its album ("Song / Band / Song" leaves "Song")
        const rows = String(v.threeRowText || '').split(/[\r\n]+/).map(text).filter(Boolean);
        const left = rows.slice();
        [one.text, two.text].forEach((t) => { const i = t ? left.indexOf(t) : -1; if (i >= 0) left.splice(i, 1); });
        const fresh = left.filter((r, i) => left.indexOf(r) === i);
        const tagged = (k) => (lines.find((l) => l.type === k) || {}).text || '';
        const plain = (l) => l.text && l.type !== 'ARTIST' && l.type !== 'ALBUM';   // a line not tagged artist or album
        // the track: a line tagged TITLE; else an untagged first line; else an untagged second line that the three-row
        // text repeats (it is part of the track's own rows); else a row of its own; else an untagged second line
        const two3 = plain(two) && rows.indexOf(two.text) >= 0;
        let title = tagged('TITLE') || (plain(one) ? one.text : '') || (two3 ? two.text : '') || fresh[0] || (plain(two) ? two.text : '');
        let from = tagged('TITLE') ? 'tagged' : plain(one) ? 'line 1' : two3 ? 'line 2' : fresh[0] ? 'row' : plain(two) ? 'line 2' : '';
        const artist0 = tagged('ARTIST'), album0 = tagged('ALBUM');
        let artist = artist0 && artist0 !== title ? artist0 : ((lines.find((l) => l.text !== title && l.type !== 'ALBUM') || {}).text || '');
        // an artist and an album, and one row that is the album's name: a single named like its album, the row is the track
        if (!title && artist0 && album0 && rows.length === 1 && rows[0] === album0) { title = rows[0]; from = 'row'; }
        // no title in the player's lines (CarPlay: the artist and the album only): the CarPlay player's own item, or the
        // main menu's line that is neither, but only while they name the same artist or album (never another source's
        // song left over in them)
        const same = (a, b) => {   // the same name, or one starting with the other ("Band" and "Band feat. X")
            const x = a.toLowerCase(), y = b.toLowerCase();
            if (!x || !y || x === y) return !!x && x === y;
            const s = x.length < y.length ? x : y, l = s === x ? y : x;
            return l.indexOf(s) === 0 && /[\s,&(\/;-]/.test(l.charAt(s.length));
        };
        const ours = (a, b) => same(a, artist0) || same(b, album0) || same(a, album0) || same(b, artist0);
        const p = src.player, pt = p ? { title: text(p.title), artist: text(p.artist), album: text(p.album) } : null;
        const menu = src.menu ? [src.menu.firstLineText, src.menu.secondLineText, src.menu.thirdLineText].map(text) : [];
        const pState = p ? (pt.title ? (ours(pt.artist, pt.album) ? 'match' : 'other') : 'no title') : '';
        const menuOther = menu.filter((t) => t && !same(t, artist0) && !same(t, album0));
        const menuOurs = menu.some((t) => same(t, artist0) || same(t, album0));
        const mState = src.menu ? (menuOther.length ? (menuOurs ? 'match' : 'other') : 'no title') : '';
        if (!title && (artist0 || album0)) {
            if (pState === 'match') { title = pt.title; artist = artist0 || pt.artist; from = 'CarPlay player'; }
            else if (mState === 'match') { title = menuOther[menuOther.length - 1]; artist = artist0 || ''; from = 'main menu'; }
        }
        // nothing but an artist and an album: the artist on the big line, the album under it (never the album alone)
        if (!title && artist) { title = artist; artist = album0; from = 'artist'; }
        if (!lines.length && !artist) artist = fresh[1] || '';       // rows only: the track, then the artist
        const typeOf = (l, raw) => (l.text ? l.type || String(raw) : '-');
        this.mediaShape = typeOf(one, v.firstLineType) + '/' + typeOf(two, v.secondLineType) +
            (rows.length ? ' + ' + rows.length + ' rows (' + fresh.length + ' new)' : '') +
            (src.menu ? ', menu ' + menu.filter(Boolean).length + ' lines (' + mState + ')' : ', no menu') +
            (p ? ', CarPlay ' + (p.keys.join(' ') || 'empty') + ' (' + pState + ')' : ', no CarPlay item') +
            ', title from ' + (from || 'nothing');
        // the texts too (cut), for a photo of Developer details
        // (the page's fonts have Latin and Russian letters only: any other letter shows as ?)
        const cut = (t) => (t ? (t.length > 18 ? t.slice(0, 17) + '...' : t).replace(/[^\x20-\x7e\u0410-\u044f\u0401\u0451]/g, '?') : '-');
        this.mediaTexts = 'lines ' + cut(one.text) + ' | ' + cut(two.text) + (rows.length ? '; rows ' + rows.map(cut).join(' | ') : '') +
            (src.menu ? '; menu ' + menu.map(cut).join(' | ') : '') + (p ? '; CarPlay ' + cut(pt.title) + ' | ' + cut(pt.artist) + ' | ' + cut(pt.album) : '');
        const seen = this.mediaShapesSeen || (this.mediaShapesSeen = {});   // each shape once, 12 at most
        if (!seen[this.mediaShape] && Object.keys(seen).length < 12) {
            seen[this.mediaShape] = true;
            this.log.info('media shape ' + this.mediaShape + ': ' + JSON.stringify(v).slice(0, 300) +
                (src.menu ? ' menu ' + JSON.stringify(src.menu).slice(0, 200) : '') + (p ? ' item ' + JSON.stringify(p).slice(0, 200) : ''));
        }
        if (title !== m.title || artist !== m.artist) { m.elapsed = 0; m.total = 0; m.moved = 0; }
        m.title = title; m.artist = artist;
    }

    /** Something is playing that has a title (the music panel shows it; "showWhen": "media"). */
    _mediaOn() { return !!(this.media && this.media.title); }

    /** The track's elapsed seconds now: carried on from the last value while it was still moving (playing). */
    _mediaElapsed() {
        const m = this.media;
        if (!m || !m.total) return null;
        const run = Date.now() - m.moved < 2500 ? (Date.now() - m.at) / 1000 : 0;
        return Math.min(m.total, m.elapsed + run);
    }

    /** "showWhen": "media" / "!media", "mapUp" / "!mapUp", "runCard", "gBall" (0.34.0 G-ball), "cold" / "fullLoad" (0.34.0 HUD Auto): empty otherwise. */
    _shownNow(w) {
        const sw = w.showWhen;
        if (Array.isArray(sw)) return sw.every((one) => this._shownNow({ showWhen: one }));   // every one holds
        if (sw === 'alertUp' || sw === 'alertRed' || sw === 'alertAmber') return this.setting(sw) === true;
        if (sw === '!alertUp') return this.setting('alertUp') !== true;
        if (sw === 'media') return this._mediaOn();
        if (sw === '!media') return !this._mediaOn();
        if (sw === 'mapUp') return this.setting('mapUp') === true;
        if (sw === '!mapUp') return this.setting('mapUp') !== true;
        if (sw === 'runCard' || sw === '!runCard') {        // 0.31.0: the run card (shared/runs.js card())
            let on = false;
            try { on = !!(this.runs && this.runs.card()); } catch (e) { on = false; }
            return sw === 'runCard' ? on : !on;
        }
        if (sw === 'gBall' || sw === '!gBall') { let on = false; try { on = this._gBallOn(); } catch (e) { on = false; } return sw === 'gBall' ? on : !on; }   // 0.34.0: Track's G-ball
        if (sw === 'cold' || sw === '!cold' || sw === 'fullLoad' || sw === '!fullLoad') {    // 0.34.0 HUD Auto (hud_auto.js autoState)
            const a = this._autoNow();
            const on = !!(a && (sw === 'cold' || sw === '!cold' ? a.cold : a.full));
            return sw.charAt(0) === '!' ? !on : on;
        }
        return true;
    }

    /**
     * A "mapLive" layout's map window, opened or closed as the Waze map comes or goes: only its own layers' u_hole changes
     * (no widget of it toggles on mapUp), so the theme stays up instead of being built again (seconds on the car).
     */
    _mapLive() {
        this.mapShown = this.setting('mapUp');
        this.widgets.forEach((x) => { if (!x.sheet && x.c && x.w.holeWhen === 'mapUp') x.c.uniform(x.ref, 'u_hole', this._hole(x.w)); });
        this._status();
    }

    _tick() {
        const now = Date.now();
        this._smoothRpm(now);
        this._cueTick(now);
        if (now - (this.bumpAt || 0) >= 1000) { this.bumpAt = now; smartTemps.bumpTick(this); }
        if (now - (this.tyreAt || 0) >= 1000 || now < (this.tyreAt || 0)) { this.tyreAt = now; this._tyreTick(now); }   // 0.30.0: tyres.js
        this._trip(now);
        if (this.rebuildAtStop && !this._moving()) { this.rebuildAtStop = false; this._rebuild(); return; }
        if (this._calCheck()) return;      // 0.36.0: a calibration picture dropped on the move (the layout made again)
        this._gTick(now);
        const b = this._boost();
        if (isNum(b) && (!isNum(this.boostPeak) || b > this.boostPeak)) this.boostPeak = b;
        if (!this.client.ready) return;
        // shift light: blink the whole bar at 8 Hz once the rpm reaches the redline
        const rpm = this._raw('rpm');
        const flashing = isNum(rpm) && rpm >= this.setting('redline') - 150;
        this.flash = flashing ? Math.floor(now / 62.5) % 2 === 0 : false;
        // the count-in's latched flash: the shift bars and arcs flash with it at 5 Hz (shift_cue.js)
        if (!flashing && this._countIn() && this.cue.now.shift) this.flash = this.cue.blink(now);
        // a real BMW warning ends the drive demo as it ends the warnings demo: a real one never shows beside the DEMO tag
        // (its stop may rebuild the layout: this tick draws nothing more, the next one draws the new layers); the HUD's
        // drive demo stops with it (the HUD engine has no BMW warnings of its own to see it by)
        if (this.alerts && this.alerts.realNow()) {
            this.demoPeers.forEach((p) => { try { if (p.demoPlaying()) p.demo.stop('a real BMW warning on the cluster'); } catch (e) { this.log.warn('demo peer stop: ' + e); } });
            if (this.demo.playing()) { this.demo.stop('a real BMW warning'); return; }
        }
        this._alertsTogether();
        this._gBallTogether();             // 0.34.0: the G-ball and the music / trip words in the same tick
        // one closure per tick, not a closure and a label string per widget (20 Hz): the label only when one throws
        this.widgets.forEach((x) => { try { this._update(x, now, false); } catch (e) { this.log.error('hud widget ' + x.w.id + ': ' + (e && e.stack || e)); } });
    }

    /** The car's own data says it is moving (3 km/h or more; a speed marked invalid right after driving still counts,
     *  car.js moving()); the demo drive never counts. */
    _moving() {
        const d = this.car.data();
        return !d.demo && this.car.moving(3);
    }

    /**
     * THIS TRIP: this drive's distance and moving time (the car's own data only; standing still doesn't count). A drive
     * is one as the trip recorder counts it (vehicle_state.js DriveSpan, recorder.js's rules): it starts when the car is
     * on (vehicle state 7, 8 or 10, or a fresh rpm or speed) and ends at a switch-off state, at a sleep of the head unit
     * (S3: the engines live on from one drive to the next) or after 2 min without a sign of the car (10 min with the
     * lever in D, R, N or M: an auto start/stop halt). The numbers go back to 0 as the NEXT drive starts (the last one's
     * stay until then), and so do the G-meter's bests ({{gBest}}, the page's "this drive" records: resetG). The car's
     * own values only (car.live: the demo data never starts or ends a drive). Timed by the monotonic clock: a clock set
     * while driving changes nothing. A restart of the app in the middle of a drive starts it again from 0, as the
     * recorder does. The tick's wall time is not used.
     */
    _trip() {
        const car = this.car, live = car.live || {}, vs = this.vstate;
        const ev = this.drive.tick({ state: vs.known === false ? undefined : vs.state, stateAt: vs.at, rpm: live.rpm, rpmAt: car.rpmSampleAt,
            speed: live.speed, speedAt: car.speedSampleAt, stage: live.stage });
        if (ev === 'start') { this.tripKm = 0; this.tripMs = 0; this.driveSeq++; this.resetG(); }
        if (ev) this.log.info('drive ' + (ev === 'start' ? 'started' : 'ended (' + ev.slice(4) + ')') + ': THIS TRIP ' + this.tripKm.toFixed(1) + ' km, ' + Math.round(this.tripMs / 1000) + ' s moving');
        if (ev && typeof this.onDrive === 'function') { try { this.onDrive(ev); } catch (e) { /* the signal probe (main.js) never stops a drive */ } }
        const t = this.drive.mono(), dt = this.tripT ? Math.max(0, Math.min(1000, t - this.tripT)) : 0;
        this.tripT = t;
        const d = car.data();
        if (d.demo || !isNum(d.speed) || d.speed < 2) return;
        this.tripKm += d.speed * dt / 3600000;
        this.tripMs += dt;
    }

    /** km/h: the average moving speed this drive (THIS TRIP, _trip), from its first minute on (null before it, 54 on the demo). */
    _avgSpeed() {
        if (this.car.data().demo) return 54;
        return this.tripMs >= 60000 ? this.tripKm / (this.tripMs / 3600000) : null;
    }

    /**
     * km/h for the speed readouts: the car's speed (a lead while it speeds up or brakes hard, speedLead, is off for now), null
     * while it is invalid or has stopped coming (car.js speedStale: never a frozen number, DEV_GUIDE 8.1). Demo data as
     * it is. The 0-60 timer, the trip, the gauges' needles and the stop / moving logic keep the car's own samples.
     */
    _speedKmh() {
        const d = this.car.data(), v = d.speed;
        if (!isNum(v) || d.demo) return isNum(v) ? v : null;
        if (typeof this.car.speedStale === 'function' && this.car.speedStale()) return null;
        const info = typeof this.car.speedInfo === 'function' ? this.car.speedInfo() : null;
        return Math.max(0, v + speedLead(info, d.stage === 'R' || d.gear === -1));
    }

    /**
     * The whole number a speed readout shows for v (its own unit), per readout unit `key`: a new whole number at once
     * while the speed keeps moving the same way (or by a whole unit or more), but one turning back only SPEED_REVERSE_KMH
     * past the half or after SPEED_REVERSE_MS: a steady 59.5 shows 59 or 60, not both in turn (each change is an upload).
     */
    _speedHold(key, v, now) {
        const s = this.speedHeld[key], m = Math.round(v);
        if (!s || Math.abs(v - s.n) >= 1) { this.speedHeld[key] = { n: m, dir: s && m !== s.n ? (m > s.n ? 1 : -1) : 0, at: now }; return m; }
        if (m === s.n) return m;
        const dir = m > s.n ? 1 : -1;
        if (!s.dir || dir === s.dir || Math.abs(v - s.n) >= 0.5 + SPEED_REVERSE_KMH || now - s.at >= SPEED_REVERSE_MS) { s.n = m; s.dir = dir; s.at = now; }
        return s.n;
    }

    /** A text that shows the speed: {{speed}}, {{speed2}}, or a readout slot showing it. */
    _speedish(w) {
        const t = String(w.text || '');
        if (/\{\{speed2?\}\}/.test(t)) return true;
        const re = /\{\{slot:([A-Za-z0-9]+)\}\}/g;
        let m;
        while ((m = re.exec(t))) { const sn = this.slotSensor(this.activeName, m[1], this.layoutSlots); if (sn && sn.id === 'speed') return true; }
        return false;
    }

    /**
     * A meter with "zones": "sensor" (Track's cells): its colours and where they change for the sensor its slot shows now
     * (SLOT_ZONES; a sensor not there one plain colour), sent only when that changes: another pick, a hot temperature
     * bumped in (smart_temps.js), a warning limit changed. Dyno's meters keep the layout's colours.
     */
    _slotZones(x, sn, bar, mn, mx) {
        const z = sn && bar ? SLOT_ZONES[sn.id] : null;
        let cs = ['fg', 'fg', 'fg'], at = [1, 1];
        if (z && mx !== mn) {
            const lim = z.warn ? this.setting(z.warn) : null;
            const hi = isNum(lim) && lim > 0 ? lim : z.hi, lo = Math.min(z.lo, hi);
            const f = (v) => Math.round(Math.min(1, Math.max(0, (v - mn) / (mx - mn))) * 1000) / 1000;
            cs = z.c; at = [f(lo), f(hi)];
        }
        const key = (z ? sn.id : '-') + '|' + at.join(',');
        if (key === x.zoneKey) return;
        x.zoneKey = key;
        const t = this.theme;
        x.c.uniform(x.ref, 'u_c1', rgb(color(t, cs[0])));
        x.c.uniform(x.ref, 'u_c2', rgb(color(t, cs[1] || cs[0])));
        x.c.uniform(x.ref, 'u_c3', rgb(color(t, cs[2] || cs[1] || cs[0])));
        x.c.uniform(x.ref, 'u_at', at);
    }

    /** A speed readout's least ms between two paints: SPEED_TEXT_MS, SPEED_SLOW_MS for a big change while the upload cap is low. */
    _speedMs(x) { return isNum(this.budgetCap) && this.budgetCap < BUDGET_LOW_KB && x.lastBytes > SPEED_BIG_BYTES ? SPEED_SLOW_MS : SPEED_TEXT_MS; }

    /** A new speed sample: the speed readouts now (each at most every _speedMs), not at the next tick. */
    _speedNow() {
        if (!this.started || !this.client.ready || this.activeName === 'off') return;
        const now = Date.now();
        this.widgets.forEach((x) => { if (x.speedish && x.w.type === 'text') this._update(x, now, false); });
    }

    /** BMW-like tach: a 120 ms filter, and a readout that moves in 50 rpm steps, only by 40 rpm or more. */
    _smoothRpm(now) {
        const test = this._testRpm(now);
        const raw = isNum(test) ? test : this.car.data().rpm;
        const dt = this.lastTickT ? Math.min(500, now - this.lastTickT) : 0;
        this.lastTickT = now;
        if (!isNum(raw)) { this.rpmF = null; this.rpmShown = null; return; }
        this.rpmF = isNum(this.rpmF) ? this.rpmF + (raw - this.rpmF) * (1 - Math.exp(-dt / 120)) : raw;
        if (!isNum(this.rpmShown) || Math.abs(this.rpmF - this.rpmShown) >= 40) this.rpmShown = Math.max(0, Math.round(this.rpmF / 50) * 50);
    }

    _update(x, now, force) {
        const w = x.w;
        // "showWhen" on a widget with a layer of its own (a box, a fill), or "navHide" on an effect while the nav shows a
        // turn: the layer shown or hidden, without a rebuild
        const navFx = w.navHide === true && !IMAGE_TYPES[w.type] && w.type !== 'atext';
        if ((w.showWhen || navFx) && !x.sheet && w.type !== 'text' && w.type !== 'atext') {
            const on = this._shownNow(w) && !(navFx && this.navShown);
            if (on !== x.vis) { x.vis = on; x.c.set(x.ref, { visible: on }); }
        }
        if (w.type === 'gmeter' && x.vis === false) { x.last = null; return; }   // 0.34.0: a hidden G-meter sends nothing (all of it once shown)
        if (w.type === 'atext') {
            if (!force && now - x.lastPaint < (w.rate || TEXT_MS)) return;
            const s = this._resolve(w.text);
            if (!force && s === x.last) return;
            x.last = s; x.lastPaint = now;
            x.c.uniform(x.ref, 'u_text', this._atlasCodes(x, s), { type: 'vec4' });
        } else if (w.type === 'nav') this._navUpdate(x, now, force);
        else if (w.type === 'garland') this._garlandTick(x, now);
        else if (w.type === 'text') {
            // resolving a text's tokens costs (settings, units, the car's data): an unchanged one is looked at again
            // every TEXT_CHECK_MS; a text coloured by the shift point, a mark or a grade on every tick, and one that
            // can flash a warning at each flash phase too. A speed readout: at each car sample, at its own pace (_speedMs)
            if (x.instant === undefined) {
                x.speedish = this._speedish(w);
                x.instant = x.speedish || !!(w.hotWhen || w.coldWhen || w.near || w.colorBy || /alert/.test(String(w.showWhen || ''))) || /runCard/.test(String(w.showWhen || ''));   // a BMW warning, a run card: at once
                x.warnish = /\{\{(oil|coolant|boost|slot:)/.test(String(w.text || ''));
            }
            if (!force && now - x.lastPaint < (x.speedish ? this._speedMs(x) : (w.rate || TEXT_MS))) return;
            const phase = Math.floor(now / WARN_FLASH_MS);
            if (!force && !x.instant && now < (x.nextCheck || 0) && !(x.warnish && phase !== x.phase)) return;
            x.nextCheck = now + TEXT_CHECK_MS; x.phase = phase;
            let s = (w.navHide && this.navShown) || smartTemps.hidden(this, w) || !this._shownNow(w) ? '' : this._resolve(w.text);   // nav turn showing / "showWhen"
            let role = w.color || 'fg';
            if (w.colorBy === 'verdict' && this.score.last) role = VERDICT[this.score.last.verdict] || role;
            if (w.near && this._nearMark(w.near[0]) === w.near[1]) role = w.nearColor || 'fg';
            // a readout slot goes red / blue at the shift point only while it shows engine speed or the shift point
            const shiftish = !w.slot || ['rpm', 'shiftAt'].indexOf((this.slotSensor(this.activeName, w.slot, this.layoutSlots) || {}).id) >= 0;
            if ((w.hotWhen || w.coldWhen) && shiftish) {
                const sp = this._shift();
                if (w.coldWhen && sp[w.coldWhen]) role = VERDICT.COLD;
                if (w.hotWhen && sp[w.hotWhen]) role = 'hot';
            }
            role = smartTemps.role(this, w, role);       // temperature bands (cold, warming, hot), outside ice
            if (w.warmFrom && this.warmCold && role === (w.color || 'fg')) role = smartTemps.warmRole(this, role);   // 0.30.0: the warm-up line in the oil number's colour
            if (w.tyreTone && this.tyreWatch) {
                role = this.tyreWatch.tone(w.tyreTone, this.tyres.tgt[w.tyreTone], this.tyres.p[w.tyreTone], this.tyres.t[w.tyreTone], role);   // tyres.js
                // a soft tyre is a lasting reading, not a passing warning: its amber dims at night as the theme's warm does
                if (role === tyres.AMBER && this.nightOn) role = tyres.AMBER.map((v, i) => (i < 3 ? Math.round(v * Math.max(NIGHT_DIM, WARM_DIM)) : v));
            }
            if (w.runTone && this.runs) {           // 0.31.0: a new best's literal green while its run card shows
                let c = null;
                try { c = this.runs.card(); } catch (e) { c = null; }
                if (c && c.q === 'ok' && c.best === 'new') role = VERDICT['SPOT ON'];
            }
            // over its warning limit: the value flashes in the shift red
            // ("warnFlash": false: not on a tile that turns red itself, the Dyno theme's)
            if (w.warnFlash !== false && this._warning(w) && Math.floor(now / WARN_FLASH_MS) % 2 === 0) role = 'hot';
            // 0.33.0: the speed camera's limit sign inside the title's own picture (cam_draw.js signInto: no widget more)
            const sign = s && this.alerts && /\{\{alertTitle\}\}/.test(String(w.text || '')) ? this._camSign() : 0;
            const key = s + '|' + role + (sign ? '|' + sign + '|' + (this.nightOn ? 1 : 0) : '');
            if (!force && key === x.last) return;
            x.last = key; x.lastPaint = now;
            if (sign) { this._blitDiff(x, this._camTitle(w, s, role, sign)); return; }
            // "fit": smaller fonts to fall back on when the text is wider than the box (a readout slot showing a
            // longer value than its default, a long Check Control name) or has a character the font lacks (Retro's
            // seven-segment digits have no letters, + or °), on the same baseline
            let font = w.font, offsetY = 0;
            if (w.dropTail) s = dropTail(s, w, (t) => this.text.measure(t, font, w.spacing));
            const has = (n) => { const g = this.text.loadFont(n).metrics.glyphs; return s.split('').every((ch) => ch === ' ' || g[ch]); };
            if (w.fit && (this.text.measure(s, font, w.spacing) > w.w || !has(font))) {
                const f = w.fit.find((n) => has(n) && this.text.measure(s, n, w.spacing) <= w.w) || w.fit[w.fit.length - 1];
                offsetY = this.text.loadFont(w.font).metrics.baseline - this.text.loadFont(f).metrics.baseline;
                font = f;
            }
            // "ellipsis": a text still too long in the font it ends up with (after "fit": the whole name in a smaller
            // font before any of it is cut; a song title) is cut to fit, ending in ...
            if (w.ellipsis && this.text.measure(s, font, w.spacing) > w.w) {
                let t = s;
                while (t.length > 1 && this.text.measure(t.replace(/\s+$/, '') + '...', font, w.spacing) > w.w) t = t.slice(0, -1);
                s = t.replace(/\s+$/, '') + '...';
            }
            const buf = this.text.drawText(w.w, w.h, s, {
                font, offsetY, color: color(this.theme, role), align: w.align, spacing: w.spacing,
                color2: w.color2 && role !== 'hot' ? color(this.theme, w.color2) : null,
                glow: w.glow ? this.theme.glow : 0,
            });
            this._blitDiff(x, buf);
        } else if (w.type === 'badge') {
            if (!force && now - x.lastPaint < TEXT_MS) return;
            const s = (w.navHide && this.navShown) || (w.tone === 'demo' && !this._demoTagOn()) ? '' : this._resolve(w.text);
            let tone = VERDICT.COLD, fresh = false;
            if (w.tone === 'demo') { tone = DEMO_AMBER; fresh = true; }  // the demo show's DEMO tag
            if (w.tone === 'verdict' && this.score.last) {
                tone = VERDICT[this.score.last.verdict] || this.theme.fg;
                fresh = now - this.score.last.at < 2500;
            }
            const key = s + '|' + tone + '|' + fresh;
            if (!force && key === x.last) return;
            x.last = key; x.lastPaint = now;
            this._blitDiff(x, this._paintBadge(w, s, tone, fresh));
        } else if (w.type === 'tiles') {
            // per tile: its bar (the slot's sensor, TILE_BAR) and whether that reading is over its warning limit
            const list = this._tiles(w), vals = [];
            let key = '';
            for (let i = 0; i < TILE_MAX; i++) {
                const b = list[i];
                let v = -1, warn = 0, z = 0;
                if (b) {
                    const sn = b.slot ? this.slotSensor(this.activeName, b.slot, this.layoutSlots) : null;
                    const bar = sn && b.bar !== false ? TILE_BAR[sn.id] : null;
                    if (bar) {
                        let raw = this._raw(bar.raw);
                        if (bar.abs && isNum(raw)) raw = Math.abs(raw);
                        const max = bar.max === 'rpm' ? this._barMax() : bar.max;
                        v = isNum(raw) ? Math.round(Math.min(1, Math.max(0, (raw - bar.min) / (max - bar.min))) * 200) / 200 : 0;
                        z = bar.z ? 1 : 0;
                    }
                    warn = sn && this._overLimit(sn.id) ? 1 : 0;
                }
                vals.push(v, warn, z, 0);
                key += v + ',' + warn + ',' + z + ';';
            }
            if (!force && key === x.last) return;
            x.last = key;
            x.c.uniform(x.ref, 'u_tileV', vals, { type: 'vec4' });
        } else if (w.type === 'gmeter') {
            // the car's lateral g is + turning left, longitudinal + speeding up (G-Force's labels). Drawn as G-Force
            // draws it: the dot moves the way the car accelerates, into the turn and up when speeding up (the shader
            // draws + x right, + y down). The settings "gFlipLat" / "gFlipLong" swap left / right and accel / brake;
            // a layout's "flipX" / "flipY" swap again on top
            // range and envelope go only when they change; the trail with every move of the dot (its first point)
            const S = this._gSigns(w), gx = this._raw('gLat'), gy = this._raw('gLong');
            const q = (v) => Math.round(v * 50) / 50;
            const qx = isNum(gx) ? q(S[0] * gx) : 0, qy = isNum(gy) ? q(S[1] * gy) : 0;
            const max = this._gRange(w), step = max > 1.2 ? 0.5 : 0.25;
            const envKey = this.gEnvAt + '|' + S.join(',') + '|' + max;
            const tr = this.gTrail, trKey = tr.length ? qx + ',' + qy + '|' + tr[0][0] + '|' + tr.length + '|' + S.join(',') : 'none';
            const key = qx + '|' + qy + '|' + max + '|' + envKey + '|' + trKey;
            if (!force && key === x.last) return;
            x.last = key;
            const n = tr.length ? tr.length + 1 : 0;
            x.c.uniform(x.ref, 'u_dot', [qx, qy, n, x.w.envelope === false ? 0 : 1]);
            if (force || x.gMax !== max) { x.gMax = max; x.c.uniform(x.ref, 'u_geo', [x.w.w, x.w.h, max, step]); }
            if ((force || x.gEnvKey !== envKey) && x.gEnv) {
                // one byte a sector: its radius capped at the range, / the range (under 0.2 px off on a 210 px meter)
                x.gEnvKey = envKey;
                const env = this._gEnvDrawn(S), px = Buffer.alloc(G_ENV_TEX, 0);
                for (let m = 0; m < G_SECTORS; m++) px[m] = Math.round(Math.min(1, Math.max(0, (env[m] || 0) / max)) * 255);
                x.c.pixels(x.gEnv, null, px);
            }
            if (force || x.gTrKey !== trKey) {
                // point 0 is the dot itself, so the trail joins it; then the samples, newest first
                x.gTrKey = trKey;
                const pts = [qx, qy];
                tr.forEach((p) => pts.push(q(S[0] * p[1]), q(S[1] * p[2])));
                while (pts.length < 32) pts.push(0);
                x.c.uniform(x.ref, 'u_trail', pts, { type: 'vec4' });
            }
        } else if (w.type === 'ribbon') {
            const rpm = this._raw('rpm');
            const v = isNum(rpm) ? Math.min(1, Math.max(0, rpm / this._barMax())) : 0;
            const q = Math.round(v * 400) / 400;                    // 400 steps along the line: smooth, few messages
            const key = q + (this.flash ? 'f' : '');
            if (!force && key === x.last) return;
            x.last = key;
            x.c.uniform(x.ref, 'u_value', [q]);
            x.c.uniform(x.ref, 'u_flash', [this.flash ? 1 : 0]);
        } else if (w.type === 'shiftbar' || w.type === 'revarc') {
            // the red zone starts at the live shift point: lower while the cold guard holds it down, else redline - 500
            const red = this.setting('redline'), max = this._barMax();
            const hi = Math.min(red - 500, this.score.shiftPoint(this.car.data().oil).rpm);
            if (force || x.hiAt !== hi) {
                x.hiAt = hi;
                x.c.uniform(x.ref, 'u_highAt', [hi / max]);
                if (w.type === 'shiftbar' && this.theme.bar.midAt === 'shift') x.c.uniform(x.ref, 'u_midAt', [(hi - 1000) / max]);
            }
            const rpm = this._raw('rpm');
            const segs = w.segments || (w.type === 'revarc' ? 30 : 40);
            const v = isNum(rpm) ? Math.min(1, Math.max(0, rpm / this._barMax())) : 0;
            const q = Math.round(v * segs * 2) / (segs * 2);        // only resend on half-segment steps
            const key = q + (this.flash ? 'f' : '');
            if (!force && key === x.last) return;
            x.last = key;
            x.c.uniform(x.ref, 'u_value', [q]);
            x.c.uniform(x.ref, 'u_flash', [this.flash ? 1 : 0]);
        } else if (w.type === 'arc' || w.type === 'meter') {
            // a meter with a "slot" (Dyno) shows the bar of whatever sensor that readout slot shows (TILE_BAR)
            let sig = w.signal, mn = w.min, mx = w.max, ab = false;
            if (w.slot) {
                const sn = this.slotSensor(this.activeName, w.slot, this.layoutSlots);
                const bar = sn ? TILE_BAR[sn.id] : null;
                sig = bar ? bar.raw : null; mn = bar ? bar.min : 0; mx = bar ? (bar.max === 'rpm' ? this._barMax() : bar.max) : 1; ab = !!(bar && bar.abs);
                if (w.zones === 'sensor') this._slotZones(x, sn, bar, mn, mx);
            }
            let raw = sig ? this._raw(sig) : null;
            if (ab && isNum(raw)) raw = Math.abs(raw);
            const v = isNum(raw) && mx !== mn ? Math.min(1, Math.max(0, (raw - mn) / (mx - mn))) : 0;
            const q = Math.round(v * 200) / 200;
            const pk = w.peak ? this._peakHold(x, q, now, w.peak) : -1;
            const key = q + '|' + pk;
            if (!force && key === x.last) return;
            x.last = key;
            x.c.uniform(x.ref, 'u_value', [q]);
            if (w.peak) x.c.uniform(x.ref, 'u_peak', [pk > q ? pk : -1]);
        } else if (w.type === 'sdash') {
            const us = this.setting('units') === 'us';
            const sp = this._raw('speed'), rpm = this._raw('rpm'), fuel = this._raw('fuel'), oil = this._raw('oil');
            const q = (v) => Math.round(Math.min(1, Math.max(0, v)) * 500) / 500;
            const vals = [
                q(isNum(sp) ? scaleFrac(us ? sp * 0.621371 : sp, SPEED_SCALE[us ? 'us' : 'metric']) : 0),
                q(isNum(rpm) ? rpm / (w.rpmMax || 8000) : 0),
                q(isNum(fuel) ? fuel : 0),
                q(isNum(oil) ? (oil - 50) / 100 : 0),
            ];
            // the road's dashes: one dash and gap per ROAD_DASH_M metres driven, 1/64 steps (so standing still writes nothing)
            if (w.road) {
                const now = Date.now(), dt = x.roadT ? Math.min(1, (now - x.roadT) / 1000) : 0;
                x.roadT = now;
                x.roadPhase = ((x.roadPhase || 0) + (isNum(sp) ? Math.max(0, sp) / 3.6 : 0) * dt / ROAD_DASH_M) % 1;
                vals.push(Math.round(x.roadPhase * 64) / 64);
            }
            const key = vals.join('|');
            if (!force && key === x.last) return;
            x.last = key;
            if (w.road) x.c.uniform(x.ref, 'u_road', [w.road[0], w.road[1], vals[4], 1]);
            x.c.uniform(x.ref, 'u_speed', [vals[0]]);
            x.c.uniform(x.ref, 'u_rpm', [vals[1]]);
            x.c.uniform(x.ref, 'u_fuel', [vals[2]]);
            x.c.uniform(x.ref, 'u_oil', [vals[3]]);
        } else if (w.type === 'vdash') {
            const T = w.tach, q = (v) => Math.round(Math.min(1, Math.max(0, v)) * 400) / 400;
            const frac = (g) => { const v = g && g.signal ? this._raw(g.signal) : null; return isNum(v) ? q((v - g.min) / (g.max - g.min)) : 0; };
            const rpm = this._raw('rpm');
            const rings = [0, 1, 2, 3].map((i) => (w.rings || [])[i]), bars = [0, 1, 2].map((i) => (w.bars || [])[i]);
            const rv = rings.map(frac), bv = bars.map(frac);
            const on = this._mediaOn() ? 1 : 0, e = this._mediaElapsed();
            const pv = on && e !== null && this.media.total > 0 ? q(e / this.media.total) : 0;
            const key = [isNum(rpm) ? q(rpm / VDASH_RPM) : 0].concat(rv, bv, [on, pv, this.setting('mapUp') ? 1 : 0]).join('|');
            if (!force && key === x.last) return;
            x.last = key;
            x.c.uniform(x.ref, 'u_tachA', [T[4], T[5], T[6], isNum(rpm) ? q(rpm / VDASH_RPM) : 0]);
            const ru = [], bu = [];
            rings.forEach((g, i) => ru.push(g ? g.cx - w.x : 0, g ? g.cy - w.y : 0, g ? g.r : 0, rv[i]));
            // the bars sit under the map window: gone while the map shows
            const mapUp = this.setting('mapUp') === true;
            bars.forEach((b, i) => bu.push(b ? b.x - w.x : 0, b ? b.y - w.y : 0, b && !mapUp ? b.w : 0, bv[i]));
            x.c.uniform(x.ref, 'u_ring', ru, { type: 'vec4' });
            x.c.uniform(x.ref, 'u_bar', bu, { type: 'vec4' });
            x.c.uniform(x.ref, 'u_vinyl', x.vinyl.concat([on]));
            x.c.uniform(x.ref, 'u_prog', x.prog.concat([pv]));
        } else if (w.type === 'mview') {
            const us = this.setting('units') === 'us';
            const sp = this._raw('speed'), rpm = this._raw('rpm'), fuel = this._raw('fuel'), oil = this._raw('oil');
            const q = (v) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
            const vals = [q(isNum(sp) ? (us ? sp * 0.621371 : sp) / MVIEW_SPEED[us ? 'us' : 'metric'] : 0),
                q(isNum(rpm) ? rpm / MVIEW_RPM : 0), q(isNum(fuel) ? fuel : 0), q(isNum(oil) ? (oil - 50) / 100 : 0)];
            const key = vals.join('|');
            if (!force && key === x.last) return;
            x.last = key;
            x.c.uniform(x.ref, 'u_speed', [vals[0]]);
            x.c.uniform(x.ref, 'u_rpm', [vals[1]]);
            x.c.uniform(x.ref, 'u_fuel', [vals[2]]);
            x.c.uniform(x.ref, 'u_oil', [vals[3]]);
        } else if (w.type === 'mdash') {
            const vals = x.gauges.map(([u, G]) => {
                const v = G.signal ? this._raw(G.signal) : null;
                return [u, G, isNum(v) ? Math.round(Math.min(1, Math.max(0, (v - G.min) / (G.max - G.min))) * 200) / 200 : 0];
            });
            // the setup level bars: the segment at round(signal) is lit (1-based; 0 = none)
            const lit = [0, 1, 2, 3].map((i) => {
                const s = x.bars[i], v = s && s.signal ? this._raw(s.signal) : null;
                return s && isNum(v) ? Math.max(0, Math.min(s.max || 1, Math.round(v))) : 0;
            });
            const key = vals.map((v) => v[2]).join('|') + '|' + lit.join('|');
            if (!force && key === x.last) return;
            x.last = key;
            vals.forEach(([u, G, v]) => x.c.uniform(x.ref, u, [G.cx || 0, G.cy || 0, G.r || 0, v]));
            x.c.uniform(x.ref, 'u_segLit', lit);
        } else if (w.type === 'mtach') {
            const rpm = this._raw('rpm'), sp = this._shift();
            const v = isNum(rpm) ? Math.min(1, Math.max(0, rpm / (w.max || 8000))) : 0;
            const key = Math.round(v * 600) + '|' + sp.now;
            if (!force && key === x.last) return;
            x.last = key;
            x.c.uniform(x.ref, 'u_value', [v]);
            x.c.uniform(x.ref, 'u_shiftNow', [sp.now ? 1 : 0]);
        } else if (w.type === 'segbar') {
            const v = this._raw(w.signal);
            const lit = isNum(v) ? Math.max(0, Math.min(w.max, Math.round(v))) : 0;
            if (!force && lit === x.last) return;
            x.last = lit;
            x.c.uniform(x.ref, 'u_lit', [lit]);
        } else if (w.type === 'revbar') {
            const rpm = this._raw('rpm'), sp = this._shift();
            const v = isNum(rpm) ? Math.round(Math.max(0, rpm) / 10) * 10 : 0;
            const peak = Math.round(this.score.peak / 10) * 10;
            const key = v + '|' + sp.rpm + '|' + peak + '|' + sp.now;
            if (!force && key === x.last) return;
            x.last = key;
            x.c.uniform(x.ref, 'u_value', [v]);
            x.c.uniform(x.ref, 'u_shift', [sp.rpm]);
            x.c.uniform(x.ref, 'u_peak', [peak]);
            x.c.uniform(x.ref, 'u_shiftNow', [sp.now ? 1 : 0]);
        } else if (w.type === 'lights') {
            const rpm = this._raw('rpm'), sp = this._shift(), n = this._wings(w) ? Math.ceil((w.count || 12) / 2) : w.count || 12;
            let lit, strobe;
            if (this._countIn()) {
                // the count-in: lit over the cue's span up to its flash point, then all red at 5 Hz while it is latched
                lit = Math.floor(this.cue.fraction(rpm) * n);
                strobe = this.cue.now.shift ? (this.cue.blink(now) ? 1 : 0) : 0;
                if (this.cue.now.shift && !strobe) lit = 0;
            } else {
                // the lights fill from "from" rpm (3000) up to the shift point; a "from" at or past it means the last 500 rpm
                const from = Math.min(isNum(w.from) ? w.from : 3000, sp.rpm - 500);
                lit = isNum(rpm) ? Math.floor(Math.min(1, Math.max(0, (rpm - from) / (sp.rpm - from))) * n) : 0;
                strobe = sp.now ? 1 : 0;
            }
            const key = lit + '|' + strobe;
            if (!force && key === x.last) return;
            x.last = key;
            x.c.uniform(x.ref, 'u_lit', [lit]);
            x.c.uniform(x.ref, 'u_strobe', [strobe]);
        }
    }

    /* ---------------- directions: the "nav" widget (nav.js, hud_nav.js: Redline's, MIT) ---------------- */

    /** The directions' modules, loaded on the first nav widget (an app without one never loads them). */
    _navMods() {
        if (!this.navMods) this.navMods = { Nav: require('./nav'), Pic: require('./hud_nav'), Canvas: require('./kit/canvas').Canvas };
        return this.navMods;
    }
    /**
     * The directions' source (subscriptions, the event list), started with the first nav widget, kept until stop(). The
     * event list is asked only while a nav widget is up: a "showWhen" one (Track's, in the map window) while it shows.
     */
    _navSource() {
        if (!this.directions) {
            const shown = () => { let on = false; this.widgets.forEach((x) => { if (x.w.type === 'nav' && this._shownNow(x.w)) on = true; }); return on; };
            this.directions = this._navMods().Nav.start(this.ctx, this.log, { wanted: () => this._navMode() !== 'off' && shown() });
        }
        return this.directions;
    }
    /**
     * Maps on cluster's own next turn (nav.js fromWoc of waze.js turnNow: its status file, the cluster engine's, which
     * the HUD engine asks through wocPeer), or null: none, too old, no Maps on cluster.
     */
    _wocTurn(now) {
        const wz = this.waze || (this.wocPeer && this.wocPeer.waze) || null;
        const t = wz && typeof wz.turnNow === 'function' ? wz.turnNow() : null;
        return t ? this._navMods().Nav.fromWoc(t, now, t.at) : null;
    }
    /** "navDirections": 'route' (the default), 'near' or 'off'. */
    _navMode() { const m = this.setting('navDirections'); return m === 'off' || m === 'near' ? m : 'route'; }
    /** The nav widget's image: the picture's own size, scaled into the widget's box when that is another size. */
    _navImage(w) {
        const P = this._navMods().Pic;
        return { iw: P.NW, ih: P.NH, sampling: w.w === P.NW && w.h === P.NH ? 'nearest' : 'bilinear' };
    }
    _navCreate(x) {
        const M = this._navMods();
        x.cv = new M.Canvas(M.Pic.NW, M.Pic.NH);
        this._navSource();
    }
    /**
     * At most every TEXT_MS: what to show now; the picture redrawn only when that changed, only the changed rect sent.
     * BMW's turn first (nav.js view), else Maps on cluster's (fromWoc, fresh only: nav.js pick); nothing while a
     * "showWhen" widget is hidden (Track's map window shut), so no old arrow flashes when it opens.
     */
    _navUpdate(x, now, force) {
        if (!force && now - x.lastPaint < TEXT_MS) return;
        x.lastPaint = now;
        // "nearOnly": a nav laid over other parts (the F-series 480x240 HUD) shows a turn only where the 'near' setting
        // would (under 1 km, or lanes), also when the setting is 'route': what it covers ("navHide") goes only then
        const mode = this._navMode(), ask = mode === 'route' && x.w.nearOnly === true ? 'near' : mode;
        const M = this._navMods(), up = !x.w.showWhen || this._shownNow(x.w);
        const v = up ? this._navSource().view(ask) : null;
        const p = up ? M.Nav.pick(v, this._wocTurn(Date.now()), ask) : { show: null, from: '' }, m = p.show;
        if (p.from !== (this.navFrom || '')) {
            // which source the arrow comes from, once per change (nav.js logs BMW's own turns itself)
            if (p.from === 'woc' || this.navFrom === 'woc') this.log.info('directions: ' + (p.from === 'woc' ? 'BMW\'s guidance lists no turn, Maps on cluster\'s own (' + (m.via || '?') + '): ' + M.Nav.describe(m).replace(/ [\d.,]+ (km|m|mi|yd|ft)\b/, '') : p.from === 'bmw' ? 'from BMW\'s guidance again' : 'none'));
            this.navFrom = p.from;
        }
        const opts = { color: color(this.theme, x.w.color || 'fg'), align: x.w.align === 'left' ? 'left' : 'right',
            plate: x.w.plate === true ? color(this.theme, 'bg').slice(0, 3).concat([217]) : null };
        // 0.33.0: the speed camera in our own HUD's window (cams_show.js pill: only while its route is 'own'): a turn closer
        // than 300 m first, then a camera ahead within 300 m, then a turn, then the camera
        const cam = this.target === 'hud' && up && this.cams && typeof this.cams.pill === 'function' ? this.cams.pill() : null;
        const camFirst = !!cam && (!m || (cam.urgent && !(navMetres(m) < 300)));
        this.navShown = !!m || !!cam;
        if (camFirst) {
            const D = camDrawMod();
            const copts = Object.assign({}, opts, { hot: color(this.theme, 'hot') });
            const ck = D ? D.pillKey(cam, copts) : '';
            if (!force && ck === x.last) return;
            x.last = ck;
            if (D) D.pill(x.cv, cam, copts); else x.cv.clear();
        } else {
            // "brief": the arrow and the distance only (BMW's own turn comes with the street, lanes and "then")
            const d = m && x.w.brief === true ? Object.assign({}, m, { road: '', lanes: null, then: null }) : m;
            const key = d ? M.Pic.navKey(d, opts) : '';
            if (!force && key === x.last) return;
            x.last = key;
            M.Pic.drawNav(x.cv, d || null, opts);
        }
        const buf = Buffer.from(x.cv.d), was = x.px;
        x.px = buf;
        if (!was) { x.c.pixels(x.ref, null, buf); return; }
        const c = changes(was, buf, M.Pic.NW, M.Pic.NH);
        if (c) x.c.pixels(x.ref, [c.rect], c.px);
    }

    /** A rounded tag: fill in the tone colour (bright for a fresh grade), text centred on it. Empty text: nothing. */
    _paintBadge(w, s, tone, fresh) {
        const W = w.w, H = w.h, buf = Buffer.alloc(W * H * 4, 0);
        if (!s) return buf;
        const r = Math.min(6, H / 2), fillA = fresh ? 0.45 : 0.2;
        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
                // rounded-rect coverage, 1 px soft edge
                const qx = Math.max(Math.abs(x + 0.5 - W / 2) - (W / 2 - r), 0), qy = Math.max(Math.abs(y + 0.5 - H / 2) - (H / 2 - r), 0);
                const cov = Math.min(1, Math.max(0, r + 0.5 - Math.sqrt(qx * qx + qy * qy)));
                if (cov <= 0) continue;
                const o = (y * W + x) * 4;
                buf[o] = tone[0]; buf[o + 1] = tone[1]; buf[o + 2] = tone[2]; buf[o + 3] = Math.round(255 * fillA * cov);
            }
        }
        const font = this.text.loadFont(w.font);
        const ty = Math.round((H - font.metrics.cellHeight) / 2);
        const m = this.text.mask(W, H, s, { font: w.font, align: 'center', spacing: w.spacing, offsetY: ty });
        const tc = fresh ? this.theme.fg : tone;
        for (let i = 0; i < m.length; i++) {
            if (!m[i]) continue;
            const a = m[i] / 255, o = i * 4, ba = buf[o + 3] / 255;
            const outA = a + ba * (1 - a);
            for (let c = 0; c < 3; c++) buf[o + c] = Math.round((tc[c] * a + buf[o + c] * ba * (1 - a)) / outA);
            buf[o + 3] = Math.round(outA * 255);
        }
        return buf;
    }

    /** "x/y" at every step, uploaded as small rects (not the whole, mostly empty, image). */
    _paintGridLabels(x) {
        const w = x.w, W = w.w, H = w.h, step = w.step || 100, font = w.font;
        const cell = this.text.loadFont(font).metrics.cellHeight;
        const rects = [], parts = [];
        for (let gy = 0; gy < H; gy += step) {
            for (let gx = 0; gx < W; gx += step) {
                const label = (w.x + gx) + '/' + (w.y + gy);
                const lw = Math.min(W - gx - 2, this.text.measure(label, font, 0) + 2);
                const lh = Math.min(H - gy - 2, cell);
                if (lw <= 0 || lh <= 0) continue;
                const buf = this.text.drawText(lw, lh, label, { font, color: [255, 230, 0, 255] });
                rects.push({ x: gx + 2, y: gy + 2, w: lw, h: lh });
                parts.push(buf);
            }
        }
        this._blit(x, rects, Buffer.concat(parts));
    }

    _paintStripe(x) {
        const w = x.w, buf = Buffer.alloc(w.w * w.h * 4, 0);
        for (let px = 0; px < w.w; px++) {
            const c = (this.theme.stripeColors || M_STRIPE)[Math.min(2, Math.floor(px * 3 / w.w))];
            for (let py = 0; py < w.h; py++) c.forEach((v, i) => { buf[(py * w.w + px) * 4 + i] = v; });
        }
        this._blit(x, null, buf);
    }

    _paintScale(x) {
        const w = x.w, n = this._barMax(w) / 1000 + 1, red = this.setting('redline');
        const m = Buffer.alloc(w.w * w.h, 0), hot = Buffer.alloc(w.w * w.h, 0);
        // the rev bar right above this scale (same x and width) in driver camera wings: no numbers (they'd only fit one wing)
        const bar = (this.shown || []).filter((b) => b.type === 'shiftbar' && b.x === w.x && b.w === w.w && b.y < w.y)
            .sort((a, b) => b.y - a.y)[0];
        if (bar && this._wings(bar)) { this._blit(x, null, Buffer.alloc(w.w * w.h * 4, 0)); return; }
        for (let i = 0; i < n; i++) {
            const label = String(i);
            const lw = this.text.measure(label, w.font, 0);
            const cx = i / (n - 1) * w.w;
            const left = Math.round(Math.max(0, Math.min(w.w - lw, cx - lw / 2)));
            const one = this.text.mask(w.w, w.h, label, { font: w.font, x: left });
            const into = w.redFrom && i * 1000 >= red ? hot : m;
            for (let k = 0; k < m.length; k++) if (one[k] > into[k]) into[k] = one[k];
        }
        const buf = this.text.tint(m, w.w, w.h, { color: color(this.theme, w.color || 'dim'), font: w.font });
        if (w.redFrom) {
            const hb = this.text.tint(hot, w.w, w.h, { color: this.theme.hot, font: w.font });
            for (let k = 0; k < hot.length; k++) if (hot[k]) hb.copy(buf, k * 4, k * 4, k * 4 + 4);
        }
        this._blit(x, null, buf);
    }
}

/** A theme with its whites and greys (any colour with little tint) at k brightness, and its header colours and the
 *  bar's low and mid zones with them (an amber header or a green bar at full brightness glares at night); a theme's
 *  warm (smart temps' warming-up yellow) goes down less, WARM_DIM at most (at 0.6 the yellow turns olive); the bar's
 *  red zone and every other colour keep theirs, so warnings stay bright. */
const DIM_ALWAYS = { head: true, accent: true };
const WARM_DIM = 0.75;
function dimTheme(theme, k) {
    const dim = (c) => [Math.round(c[0] * k), Math.round(c[1] * k), Math.round(c[2] * k)].concat(c.length > 3 ? [c[3]] : []);
    const out = {};
    Object.keys(theme).forEach((key) => {
        const c = theme[key];
        const rgb = Array.isArray(c) && c.length >= 3;
        const grey = rgb && Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]) < 40;
        out[key] = rgb && (grey || DIM_ALWAYS[key]) ? dim(c) : c;
    });
    if (Array.isArray(theme.warm)) { const kw = Math.max(k, WARM_DIM); out.warm = theme.warm.map((v, i) => (i < 3 ? Math.round(v * kw) : v)); }
    const b = theme.bar;
    if (b && typeof b === 'object' && Array.isArray(b.low) && Array.isArray(b.mid)) out.bar = Object.assign({}, b, { low: dim(b.low), mid: dim(b.mid) });
    out.name = theme.name;
    return out;
}

/** A text widget's "dropTail" (see the header): s less its last parts after w.dropTail while measure(s) is over w.w. */
function dropTail(s, w, measure) {
    const sep = typeof w.dropTail === 'string' ? w.dropTail : '';
    let t = String(s);
    if (!sep) return t;
    while (t.lastIndexOf(sep) > 0 && measure(t) > w.w) t = t.slice(0, t.lastIndexOf(sep));
    return t;
}

function pad2(n) { return n < 10 ? '0' + n : String(n); }
function mib(bytes) { return (bytes / 1048576).toFixed(1) + ' MiB'; }

HudApp.LAYER_BUDGET = LAYER_BUDGET;
HudApp.IMAGE_TYPES = IMAGE_TYPES;
HudApp.TARGET_SIZES = TARGET_SIZES;
HudApp.speedLead = speedLead;
HudApp.dropTail = dropTail;
HudApp.modeText = modeText;              // 0.36.0: the page's and the signal probe's mode names
HudApp.driveModeLabel = driveModeLabel;
HudApp.CAL_DROP_KMH = CAL_DROP_KMH;
HudApp.SPEED = { SPEED_TEXT_MS, SPEED_SLOW_MS, BUDGET_LOW_KB, SPEED_BIG_BYTES, SPEED_REVERSE_KMH, SPEED_REVERSE_MS, SPEED_LEAD_MS,
    SPEED_LEAD_MIN_A, SPEED_LEAD_MAX_A, SPEED_LEAD_MIN_KMH, SPEED_LEAD_MAX_KMH, SPEED_LEAD_SLOW_GAP_MS, SPEED_LEAD_MAX_AGE_MS };

module.exports = HudApp;
