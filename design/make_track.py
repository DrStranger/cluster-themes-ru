#!/usr/bin/env python3
"""Cat Clusters' own Track (the cluster, target panel): the "Daily+" idea.

Takes the original theme from git (upstream/main:apps/cluster_themes/hud/layouts/track.json, bimmer-lab/apps, the
remote "upstream" of this repository) and writes Cat Clusters' built-in Track. The source of the shipped
apps/cat_clusters/panel/layouts/track.json: edit this script and run it again, never the JSON by hand
(tools/gball_check.js B9 checks that the two agree, byte for byte).

    python3 design/make_track.py            # write apps/cat_clusters/panel/layouts/track.json
    python3 design/make_track.py --check    # make it in memory: exit 1 when the shipped file differs
    python3 design/make_track.py --out F    # write F instead
    python3 design/make_track.py --bench    # also put it in the bench as a stand-in for the built-in one:
                                            # bench/.data/cat_clusters/panel/layouts/ (the cluster engine reads it
                                            # again by itself; the HUD has its own hud/ folder, untouched)
    python3 design/make_track.py --stock --out F   # for the original Cluster Themes from the Store: its own fonts
                                            # (Russian names do not show), no trip block

The panel is 1920x720 (coordinates in the cluster's pixels):
    at the top the shift lights 540..1380 x 22..52 and the shift bar with the rev scale;
    on the left the tyres 2x2 (265x118: name and temperature in the head, pressure in the body), under them a box
        550x242: music (title, artist, progress, time) or, when nothing plays, this trip (km, time, average);
    in the centre the speed, big (the gear font), and the drive mode in its head; with Maps on cluster's map open the
        map window is here (its head: the arrival on the route, ARRIVE 18:42 · 23 MIN · 12 KM, MAP without a route),
        and the speed moves to the lower box; at the bottom the gear capsule (D4 / S3) and the fuel;
    in the bottom strip, while the engine is cold, the warm-up line: WARM-UP · OIL 54° · GEARBOX 22° (it shows with
        the map open too; right of BMW's belt light, x 587..626, in the small head font, under the gear capsule);
    on the right six cells in a 2 x 3 grid (since 0.27.0; three before): oil, coolant, boost, intake, gearbox oil,
        rear axle by default, changed on the page «Ещё › Датчики в темах»; a solid zone meter under each number.
The meters are solid (gap 0, a whole number of pixels a step): with a gap, and no lights on a cold engine, a row of
grey dots showed instead of the meter (a report from the car, 0.27.0), and a fractional step leaves seams.
Amber heads only for the main boxes (speed, music), the others grey; at night the grey ones dim by themselves.
Music in the ru_title / ru_artist fonts (Roboto Condensed with Cyrillic), the trip block in the tokens {{tripKm}}
{{tripTime}}: both only in our own build (dash/). There too (0.30.0): the warm-up line {{warmLine}}, the map's head
{{mapHead}}, the tyre pressure coloured against BMW's target ('tyreTone'); --stock has none of them (the cold engine
hint and MAP as before).
0.34.0, own build: the G-ball (gball, gb_*, shared/g_ball.js) instead of the music or the trip, by showWhen gBall,
without a rebuild; the tyre heads 148 px, so the tyre temperature joins the tyres' sheet (two layers fewer on conn 1).
0.36.0: the G-ball's default is SPORT and SPORT+, not SPORT INDIVIDUAL (c_gBall "sportplus", hud.js _gBallOn); this
script moved into the repository (from layouts/ next to it).
"""
import copy
import json
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DASH = os.path.dirname(HERE)                # the repository (design/ is in it)
SRC_REF = 'upstream/main:apps/cluster_themes/hud/layouts/track.json'   # bimmer-lab's original, not our copy
# the cluster and the HUD have their own data folders (panel/ and hud/), each with its own track.json: this is the cluster's
BUILTIN = os.path.join(DASH, 'apps', 'cat_clusters', 'panel', 'layouts', 'track.json')
BENCH = os.path.join(DASH, 'bench', '.data', 'cat_clusters', 'panel', 'layouts', 'track.json')

STOCK = '--stock' in sys.argv
CHECK = '--check' in sys.argv
OUT = sys.argv[sys.argv.index('--out') + 1] if '--out' in sys.argv and sys.argv.index('--out') + 1 < len(sys.argv) else None
if OUT is None and not STOCK:
    OUT = BUILTIN
TITLE_FONT, TITLE_H = ('v_title', 42) if STOCK else ('ru_title', 48)
ARTIST_FONT, ARTIST_H = ('v_artist', 31) if STOCK else ('ru_artist', 35)

# warning colours never dim at night (hud.js dimTheme dims the head role): the amber is a literal, as in every theme
ALERT_NOTE = ("The alert_* widgets (BMW's warnings) come from design/make_track.py: "
              "keep this file and the script in step. Warning colours never dim at night: red is the hot role, "
              "amber the literal 255,176,0 (the head role would dim); the texts follow the theme. "
              "The nav widget (0.28.0) is the turn in the map window's top-left corner, only while the window is open: "
              "the arrow and the distance alone (brief), whatever the HUD's Directions setting says (a HUD setting the "
              "cluster engine does not see).")
HEAD = 36                                   # a box's head height
# the frame quieter than the stock light grey: in our own build the track theme's 'line' role ([96, 100, 108] in
# shared/hud_themes.js), dimmed at night with the greys; in --stock (bimmer-lab's engine, its line = [205, 208, 214]) a
# literal, not dimmed at night
FRAME_LINE = [96, 100, 108, 255]
ALERT = (130, 414, 550, 242)                # BMW's notifications: in place of the music / trip box (never over the speed, map or not)
BLUE = [61, 139, 255, 255]                  # cold (as VERDICT.COLD)
TYRES = [('FL', 'FRONT LEFT', 130, 150), ('FR', 'FRONT RIGHT', 415, 150),
         ('RL', 'REAR LEFT', 130, 282), ('RR', 'REAR RIGHT', 415, 282)]
TYRE_W, TYRE_H = 265, 118
# 0.34.0: the head ends 1 px left of the temperature (x + 165): the two never overlap, so the temperature joins the
# tyres' sheet on connection 1 instead of a sheet of its own per row (two layers fewer: room for the G-ball)
TYRE_HEAD_W = 160 if STOCK else 148
MUSIC = {'x': 130, 'y': 414, 'w': 550, 'h': 242}
# 0.34.0, own build: the G-ball takes the music / trip box (shared/g_ball.js; hud.js "gBall": the setting c_gBall and the
# drive mode); --stock knows no gBall
SHOW_MEDIA = 'media' if STOCK else ['media', '!gBall']
SHOW_TRIP = '!media' if STOCK else ['!media', '!gBall']
MAP_HOLE = [700, 180, 690, 300]             # the map window: the centre box under its head

# on the right six cells 2 x 3 in the same column x 1410..1790, y 150..656 (0.27.0). Numbers 1-3 are the left column
# top to bottom, where the three cells were before 0.27.0: the driver's picks in <data>/panel/slots.json stay on their
# rows; 4-6 the right column, the defaults. The frames are a second boxes layer (frame_r, as Dyno's): the main frame has
# 12 boxes at most. Never the tiles shader: in 0.14.1 it took KOMBI down (CHANGELOG 0.14.2).
CELL_W = 183
CELL_XS = [1410, 1410 + CELL_W + 14]        # 1410, 1607
CELL_ROWS = [(150, 160), (324, 159), (497, 159)]   # bottoms 310, 483, 656: above BMW's strip and the gear letter's gap
CELL_WHERE = [['top left', 'middle left', 'bottom left'], ['top right', 'middle right', 'bottom right']]
CELL_DEFAULT = ['oil', 'coolant', 'boost', 'intake', 'gearboxOil', 'rearAxleTemp']
# the meter's zones for the default sensor: colours and bounds (parts of the meter) set when the layer is built; the
# engine takes the meter's range from hud.js TILE_BAR by the sensor in the cell now. Blue is cold, red is hot. With
# 'zones': 'sensor' the engine changes the colours and bounds to the sensor in the cell by itself (hud.js SLOT_ZONES; a
# sensor without zones gets a meter of one colour); these only until the meter's first update.
CELL_ZONE = {
    'oil': ([BLUE, 'fg', 'hot'], [0.364, 0.818]),          # 40..150: cold under 80 °C, hot from 130 °C
    'coolant': ([BLUE, 'fg', 'hot'], [0.222, 0.833]),      # 40..130: under 60, from 115
    'boost': (['fg', 'head', 'hot'], [0.6, 0.9]),          # 0..1.6 bar
    'intake': (['fg', 'fg', 'hot'], [0.75, 0.75]),         # 0..80: hot from 60 °C
    # 0.30.0: the gearbox cold under 50 °C (smart_temps.js WARM), in --stock under 60 as before
    'gearboxOil': ([BLUE, 'fg', 'hot'], [0.222 if STOCK else 0.111, 0.889]),   # 40..130: under 50 (60), from 120
    'rearAxleTemp': ([BLUE, 'fg', 'hot'], [0.2, 0.8]),     # 20..120: under 40, from 100
}
CELL_BAR_W, CELL_BAR_SEGS = 150, 75         # 2 px a segment: a solid bar without seams


def T(id, x, y, w, h, text, font, color='fg', align='left', **kw):
    """A text widget over the frame (z 5, as Track's stock texts)."""
    d = {'id': id, 'type': 'text', 'z': 5, 'x': x, 'y': y, 'w': w, 'h': h, 'text': text, 'font': font,
         'color': color, 'align': align}
    d.update(kw)
    return d


def tyre_widgets(t, label, x, y):
    # 0.30.0, own build: the pressure amber / red by how far it is under BMW's target (hud.js 'tyreTone', shared/tyres.js)
    tone = {} if STOCK else {'tyreTone': t}
    return [
        T('t%s_head' % t, x + 16, y + 4, TYRE_HEAD_W, 27, label, 'head', 'ink', conn=1),
        T('t%s_t' % t, x + 165, y + 4, 84, 27, '{{tyreT:%s}}°' % t, 'head', 'ink', 'right', conn=1),
        T('t%s_p' % t, x + 16, y + 42, TYRE_W - 32, 70, '{{tyreP:%s}}' % t, 'value', 'fg', 'center', conn=1, **tone),
    ]


def music_widgets():
    x, y, w = MUSIC['x'], MUSIC['y'], MUSIC['w']
    ix, iw = x + 20, w - 40
    out = [
        T('np_head', x + 16, y + 4, 300, 27, 'NOW PLAYING', 'head', 'ink', showWhen=SHOW_MEDIA, conn=1),
        T('np_title', ix, y + 54, iw, TITLE_H, '{{mediaTitle}}', TITLE_FONT, ellipsis=True, showWhen=SHOW_MEDIA, conn=1),
        T('np_artist', ix, y + 108, iw, ARTIST_H, '{{mediaArtist}}', ARTIST_FONT, 'dim', ellipsis=True,
          showWhen=SHOW_MEDIA, conn=1),
        # 510 px / 102 = 5 px a segment (it was 60: 8.5 px, seams)
        {'id': 'np_bar', 'type': 'meter', 'z': 4, 'x': ix, 'y': y + 176, 'w': iw, 'h': 6, 'signal': 'mediaPct',
         'min': 0, 'max': 100, 'segments': 102, 'gap': 0, 'colors': ['head', 'head', 'head'], 'at': [0, 1], 'conn': 1,
         **({} if STOCK else {'showWhen': '!gBall'})},
        T('np_at', ix, y + 190, 120, 27, '{{mediaElapsed}}', 'head', 'dim', showWhen=SHOW_MEDIA, conn=1),
        T('np_left', ix + iw - 120, y + 190, 120, 27, '{{mediaLeft}}', 'head', 'dim', 'right', showWhen=SHOW_MEDIA, conn=1),
    ]
    if STOCK:   # the original engine has no {{tripKm}} / {{tripTime}}
        out.append(T('np_none', ix, y + 106, iw, 24, 'NOTHING PLAYING', 'v_label', 'dim', 'center',
                     showWhen='!media', conn=1))
        return out
    # nothing plays: this trip. Texts that never show together on conn 3, so the sheets of conn 1 are not split
    cols = [('DIST {{u:dist}}', '{{tripKm}}'), ('TIME', '{{tripTime}}'), ('AVG {{u:speed}}', '{{avgSpeed}}')]
    out.append(T('trip_head', x + 16, y + 4, 300, 27, 'THIS TRIP', 'head', 'ink', showWhen=SHOW_TRIP, conn=3))
    for i, (label, val) in enumerate(cols):
        cx = ix + i * 172
        out.append(T('trip_l%d' % i, cx, y + 58, 166, 27, label, 'head', 'dim', showWhen=SHOW_TRIP, conn=3))
        out.append(T('trip_v%d' % i, cx, y + 92, 166, 70, val, 'value', 'fg', fit=['small'],
                     showWhen=SHOW_TRIP, conn=3))
    return out


def gball_widgets():
    """0.34.0, own build: the G-ball in the music / trip box (shown by "gBall", without a rebuild; none at all with the
    setting on never: toggle). The meter on connection 2 (z 2, under the box's texts), the words on connection 1 (their own
    sheet over the music's; the two never show together)."""
    x, y = MUSIC['x'], MUSIC['y']
    on = {'showWhen': 'gBall', 'toggle': '!gBall=never', 'conn': 1}
    tx, tw = x + 242, 292                     # 372..664: right of the meter
    return [
        {'id': 'gball', 'type': 'gmeter', 'class': 'content', 'z': 2, 'conn': 2, 'x': x + 20, 'y': y + 39, 'w': 200, 'h': 200,
         'showWhen': ['gBall', '!alertUp'], 'toggle': '!gBall=never'},
        T('gb_head', x + 16, y + 3, 300, 32, 'ПЕРЕГРУЗКИ', 'ru_artist', 'ink', **on),
        T('gb_lat', tx, y + 42, tw, 35, '{{gBall:lat}}', 'ru_artist', 'dim', rate=500, **on),
        T('gb_acc', tx, y + 78, tw, 35, '{{gBall:acc}}', 'ru_artist', 'dim', rate=500, **on),
        T('gb_brk', tx, y + 114, tw, 35, '{{gBall:brk}}', 'ru_artist', 'dim', rate=500, **on),
        T('gb_corner_l', tx, y + 154, tw, 35, 'Последний поворот', 'ru_artist', 'dim', **on),
        T('gb_corner', tx, y + 189, tw, 48, '{{gBall:corner}}', 'ru_title', 'fg', **on),
    ]


def right_cells():
    """The six cells on the right: frames (a second boxes layer), slots, the head and the number of each (conn 2, one
    sheet, as the three cells before 0.27.0) and a solid zone meter under the number (conn 3 for the left column, conn 2
    for the right one: 6+8+7+8 layers)."""
    boxes, slots, texts, meters = [], [], [], []
    n = 0
    for c in range(2):
        for r in range(3):
            n += 1
            x, (y, h) = CELL_XS[c], CELL_ROWS[r]
            sid, default = str(n), CELL_DEFAULT[n - 1]
            boxes.append({'id': 'r%d' % n, 'x': x, 'y': y, 'w': CELL_W, 'h': h, 'head': HEAD, 'radius': 4,
                          'headColor': 'accent'})
            slots.append({'id': sid, 'where': 'right box, ' + CELL_WHERE[c][r], 'default': default})
            # the head: «REAR TORQUE LB-FT» is wider than 155 px in the head font: then v_label (narrower, the same letters)
            texts.append(T('r%d_head' % n, x + 14, y + 4, CELL_W - 28, 27, '{{slotHeadU:%s}}' % sid, 'head', 'ink',
                           fit=['v_label'], conn=2))
            # the number in y_val (76 px: «105°» 138 px of 167); wider ones (the clock 12:45, 1000°) in small
            texts.append(T('r%d_val' % n, x + 8, y + 56, CELL_W - 16, 60, '{{slot:%s}}{{slotSuffix:%s}}' % (sid, sid),
                           'y_val', 'fg', 'right', slot=sid, fit=['small'], conn=2))
            cols, at = CELL_ZONE.get(default, (['fg', 'fg', 'fg'], [1, 1]))
            # layouts.js needs a signal, but a meter with a slot does not read it; 'slot', not the sensor's name: hud.js
            # _setNeeds looks for «boost» / «intake» in the widgets' texts, and the engine unit would be polled even
            # with another sensor in the cell
            m = {'id': 'r%d_bar' % n, 'type': 'meter', 'z': 4, 'conn': 3 if n <= 3 else 2, 'x': x + 16,
                 'y': y + h - 18, 'w': CELL_BAR_W, 'h': 6, 'gap': 0, 'segments': CELL_BAR_SEGS, 'slot': sid,
                 'signal': 'slot', 'min': 0, 'max': 1, 'colors': cols, 'at': at, 'zones': 'sensor'}
            if default == 'boost':
                m['peak'] = 3000
            meters.append(m)
    frame_r = {'id': 'frame_r', 'type': 'boxes', 'class': 'content', 'z': 1, 'x': 1406, 'y': 146, 'w': 388, 'h': 512,
               'color': 'bg', 'line': FRAME_LINE if STOCK else 'line', 'fill': [0, 0, 0, 0], 'boxes': boxes}
    return frame_r, slots, texts, meters


def zone_meters():
    """The fuel's solid meter: 212 px / 106 = 2 px a segment (it was 30 with a gap of 2: dashes)."""
    return [{'id': 'fuel_bar', 'type': 'meter', 'z': 4, 'conn': 3, 'x': 1162, 'y': 640, 'w': 212, 'h': 6, 'gap': 0,
             'signal': 'fuel', 'min': 0, 'max': 1, 'segments': 106, 'colors': ['hot', 'fg', 'fg'], 'at': [0.15, 1]}]


def about():
    """The layout's _about: what it is, where it comes from, what to keep in step."""
    own = ("Track \"Daily+\" for Cat Clusters, made by design/make_track.py from bimmer-lab's Track (edit the script "
           "and run it again, never this file): the speed big in the centre with the drive mode in its head, the gear "
           "capsule and the fuel under it, shift lights and the shift bar with its scale across the top, the four tyres "
           "(the pressure, the temperature in the head) on the left with music or this trip under them, six readout "
           "slots on the right (2 x 3, frame_r) with solid zone meters, Maps on cluster's map window in the centre "
           "(mapLive: opened and closed without a rebuild). Full screen: the theme's own clock, range and outside "
           "temperature along the bottom, BMW's gear letter left uncovered. Widget reference: shared/hud.js header. ")
    if STOCK:
        return own + ALERT_NOTE
    return (own + ALERT_NOTE + ' The G-ball (gball, gb_*) takes the music / trip box by showWhen gBall, without a rebuild: '
            'in SPORT and SPORT+ by default (c_gBall "sportplus", 0.36.0: not in SPORT INDIVIDUAL), or in any SPORT, '
            'always or never as the page sets it.')


def build():
    """Track as a JSON text (what the file holds), and the widget and box counts."""
    src = json.loads(subprocess.check_output(['git', '-C', DASH, 'show', SRC_REF]).decode('utf-8'))
    out = copy.deepcopy(src)
    out['_about'] = about()
    out['mapLive'] = True                    # the map opens and closes without a rebuild (not one toggle mapUp)

    W = {w['id']: w for w in out['widgets']}
    frame = W['frame']
    assert frame['type'] == 'boxes', "Track's first widget is no longer the frame"
    frame.update({'line': FRAME_LINE if STOCK else 'line', 'hole': MAP_HOLE, 'holeWhen': 'mapUp', 'holeInset': 6, 'holeRadius': 10,
                  'fill': [0, 0, 0, 0]})     # see-through boxes: black or the map under them
    # the three cells on the right (r1..r3) leave the main frame: the six new ones in a layer of their own, frame_r (right_cells)
    keep = {b['id']: b for b in frame['boxes'] if b['id'] not in ('tFL', 'tFR', 'tRL', 'tRR', 'r1', 'r2', 'r3')}
    for bid in ('speed_box', 'fuel_box'):
        keep[bid]['headColor'] = 'accent'    # grey heads; amber only for gear_box (the speed) and the music
    tyre_boxes = [{'id': 't' + t, 'x': x, 'y': y, 'w': TYRE_W, 'h': TYRE_H, 'head': HEAD, 'radius': 4,
                   'headColor': 'accent'} for t, _, x, y in TYRES]
    frame['boxes'] = tyre_boxes + [dict(MUSIC, id='np', head=HEAD, radius=4)] + list(keep.values())
    assert len(frame['boxes']) <= 12
    frame_r, slots, cell_texts, cell_meters = right_cells()
    assert len(frame_r['boxes']) <= 12
    out['slots'] = slots

    # the shift bar a little lower and thinner: the lights are above it
    W['revs'].update({'y': 60, 'h': 34})
    W['revs_scale']['y'] = 100
    W['rpm_label']['y'] = 100
    # z 2, with the scale (only the frame, z 1, is under it): at z 5 the label pulled gear_mode and speed_hero into one
    # half-empty sheet; so Track has 22 layers instead of 23 and 1.6 MiB less pixel memory
    W['rpm_label']['z'] = 2

    # the centre: the speed instead of the gear; with the map open the window is here
    W['gear_head'].update({'text': 'SPEED', 'showWhen': '!mapUp'})   # with the map open the head «MAP» (conn 3)
    hero = W['gear']
    hero.clear()
    hero.update(T('speed_hero', 749, 211, 500, 244, '{{speed}}', 'gear', 'fg', 'right', rate=300, showWhen='!mapUp'))
    # the lower left box: the gear capsule (in --stock the cold engine hint too; in our own build since 0.30.0 the warm-up
    # line in the bottom strip instead, and the widget speed_unit gone)
    W['speed_head']['text'] = 'GEAR'
    cap = W['speed']
    cap.clear()
    cap.update(T('gear_cap', 716, 556, 180, 83, '{{gear}}', 'n_gear', 'fg', hotWhen='now', coldWhen='cold'))
    note = W['speed_unit']
    note.clear()
    if STOCK:
        note.update(T('cold_note', 880, 613, 238, 27, '{{coldNote}}', 'head', 'dim', 'right', coldWhen='cold',
                      showWhen='!mapUp'))
    else:
        note['id'] = 'speed_unit'            # dropped below

    widgets = []
    for w in out['widgets']:
        if w['id'][:4] in ('tFL_', 'tFR_', 'tRL_', 'tRR_'):
            continue                          # the old tyres, replaced
        if w['id'] == 'speed_unit' and not STOCK:
            continue                          # 0.30.0: the cold engine hint went, the warm-up line took its place
        if w['id'] in ('r1_head', 'r1_val', 'r2_head', 'r2_val', 'r3_head', 'r3_val'):
            continue                          # the three cells on the right, replaced by six (right_cells)
        widgets.append(w)
        if w['id'] == 'frame':
            widgets.append(frame_r)
        if w['id'] == 'fuel_unit':
            widgets.extend(cell_texts)        # where the old r1..r3 were: the same sheet on conn 2
        if w['id'] == 'speed_hero':
            widgets.append(T('speed_hero_u', 1257, 418, 120, 37, '{{u:speed}}', 'unit', 'dim', showWhen='!mapUp'))
        if w['id'] == 'strip_ampm' and not STOCK:
            # 0.30.0: the warm-up line in the bottom strip (the strip's sheet, under the map window: it shows with the map
            # open). warmFrom: hud.js _setNeeds sees gearboxOil and polls the gearbox while the line is on the screen.
            # Right of BMW's belt light (x 587..626, shared/visible.js BELT, BMW draws it over us): from 634 to strip_range
            # (977), in the head font; the longest line (°F, minus signs) is ~307 px of 336, centred under the gear capsule
            widgets.append(T('warm_line', 634, 678, 336, 27, '{{warmLine}}', 'head', 'fg', 'center', z=3, stripRow='l',
                             warmFrom=['oil', 'gearboxOil']))
        if w['id'] == 'rpm_label':
            widgets.append({'id': 'shift_lights', 'type': 'lights', 'class': 'content', 'z': 4, 'conn': 3,
                            'x': 540, 'y': 22, 'w': 840, 'h': 30, 'count': 17, 'tail': 0, 'round': True,
                            'off': 0.12, 'from': 3000})
    at = next(i for i, w in enumerate(widgets) if w['id'] == 'gear_head')
    widgets[at:at] = [w for t, label, x, y in TYRES for w in tyre_widgets(t, label, x, y)] + music_widgets()
    widgets += cell_meters + zone_meters()
    if not STOCK:
        at = next(i for i, w in enumerate(widgets) if w['id'] == 'gear_head')
        widgets[at:at] = gball_widgets()   # after the music and the trip, before the centre: file order puts it over them
    # with the map open the speed is in the lower box, next to the capsule
    head = W['gear_head']
    # 0.30.0, own build: the arrival on the route in the window's head (ARRIVE 18:42 · 23 MIN · 12 KM), MAP without a route
    map_text, map_w = ('MAP', head['w']) if STOCK else ('{{mapHead}}', 340)
    widgets += [T('map_head', head['x'], head['y'], map_w, head['h'], map_text, 'head', 'ink', showWhen='mapUp', conn=3),
                T('speed_map', 870, 546, 186, 93, '{{speed}}', 'big', 'fg', 'right', showWhen='mapUp', conn=3, z=6),
                T('speed_map_u', 1060, 605, 66, 37, '{{u:speed}}', 'unit', 'dim', showWhen='mapUp', conn=3, z=6)]   # z 6: a sheet of its own, the trip's sheet stays small
    # BMW's notifications in the theme's style (shared/bmw_alerts.js, own build only): Check Control, the collision
    # warning, the assistants. The box takes the music / trip box at the bottom left (with the map open the speed moves
    # to the bottom centre, the box does not cover it), class overlay over the whole theme: an amber head (Check Control)
    # or a red one (a red CC, collision, an assistant), a big title in Russian and a line under it. The theme stays.
    if not STOCK:
        ax, ay, aw, ah = ALERT
        box = {'type': 'box', 'class': 'overlay', 'z': 7, 'conn': 2, 'x': ax, 'y': ay, 'w': aw, 'h': ah, 'head': HEAD,
               'radius': 6, 'border': 3, 'fill': [8, 8, 10, 255]}
        over = {'class': 'overlay', 'z': 8, 'conn': 2, 'showWhen': 'alertUp'}
        widgets += [dict(box, id='alert_amber', headColor=[255, 176, 0, 255], line=[255, 176, 0, 255], showWhen='alertAmber'),
                    dict(box, id='alert_red', headColor='hot', line='hot', showWhen='alertRed'),
                    T('alert_head', ax + 16, ay + 3, aw - 32, 32, '{{alertHead}}', 'ru_artist', 'ink', **over),
                    T('alert_title', ax + 16, ay + 70, aw - 32, 58, '{{alertTitle}}', 'ru_title', 'fg', ellipsis=True, **over),
                    T('alert_sub', ax + 16, ay + 150, aw - 32, 40, '{{alertSub}}', 'ru_artist', 'dim', ellipsis=True, **over)]
    # 0.28.0: the turn sign in the map window's top left (inside the window 706,186 678x288, 6 px from its edge, clear of
    # the car whatever the crop): the arrow and the metres. From BMW (shared/nav.js), and when that is empty Maps on
    # cluster's own turn from its status.json (3 s old at most). Only while the window is open (showWhen mapUp: the layer
    # hides without a rebuild, mapLive kept), on a dark plate (a white arrow does not read on the blue map), conn 0: the
    # frame's with the window, the map under it. brief: only the arrow and the metres, no street, lanes or "then", also
    # from BMW (the plate does not grow over the window). No toggle: «Подсказки поворотов» is a HUD setting the cluster
    # engine does not see.
    if not STOCK:
        hx, hy = MAP_HOLE[0] + 6, MAP_HOLE[1] + 6
        widgets.append({'id': 'nav', 'type': 'nav', 'class': 'overlay', 'z': 20, 'x': hx + 6, 'y': hy + 6, 'w': 200, 'h': 76,
                        'showWhen': 'mapUp', 'align': 'left', 'plate': True, 'brief': True})
    out['widgets'] = widgets

    ids = [w['id'] for w in widgets]
    assert len(ids) == len(set(ids)), 'widget ids repeat'
    assert not any(isinstance(w.get('toggle'), str) and 'mapUp' in w['toggle'] for w in widgets), 'mapLive would break'
    return json.dumps(out, ensure_ascii=False, indent=2) + '\n', len(widgets), len(frame['boxes'])


def main():
    text, nw, nb = build()
    if CHECK:
        try:
            with open(BUILTIN, encoding='utf-8') as f:
                have = f.read()
        except OSError as e:
            print('not readable:', BUILTIN, e)
            sys.exit(1)
        if have != text:
            print('differs:', BUILTIN, 'is not what design/make_track.py makes (run it, or bring the script in step)')
            sys.exit(1)
        print('same:', BUILTIN, '-', nw, 'widgets,', nb, 'boxes')
        return
    if OUT is None:
        sys.exit('--stock writes only where --out says (the built-in Track is the own build)')
    os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write(text)
    print('wrote', OUT, '-', nw, 'widgets,', nb, 'boxes')
    if '--bench' in sys.argv and not STOCK:
        os.makedirs(os.path.dirname(BENCH), exist_ok=True)
        shutil.copyfile(OUT, BENCH)
        print('put in the bench', BENCH)


if __name__ == '__main__':
    main()
