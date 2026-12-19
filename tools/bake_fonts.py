#!/usr/bin/env python3
"""Bake Cat Clusters' bitmap font atlases from the TTFs in tools/fonts-src/ (Barlow, Michroma, Orbitron, DSEG7,
Outfit, Roboto Condensed).

    UV_CACHE_DIR=... uv run --no-project --with pillow python tools/bake_fonts.py [panel] [hud] [hud@480x240]
                                                                       (no argument: all three)
    ... tools/bake_fonts.py --only ru_title,ru_artist,np_title@18    only these fonts (of the targets given, else of all)

Runs on the Mac only (needs Pillow). The car never rasterizes fonts: it blits
these pre-drawn glyphs (shared/hud_text.js). Each target has its own set (FONTS below: panel for the
cluster engine, hud for the HUD engine; the two share names such as big and small at different sizes);
output per font, in apps/cat_clusters/<target>/fonts/<name>.json: the metrics plus the atlas as
one alpha byte per pixel (coverage), base64 in "alpha". JSON because the kit's
build packs each of the app's data folders into its own <folder>.pack (panel.pack, hud.pack), which holds
JSON only, and because then the car needs no PNG decoder. The faces are SIL OFL 1.1 (Roboto Condensed
too); the licences ship in the app's NOTICE.

Metrics: every glyph cell is the same height, from the highest ink to the lowest
ink across the font's glyph set, so a widget's y is the top of its tallest
character. `ox` shifts a cell from the pen position (ink overhang), `advance`
moves the pen. Digits get one shared advance (tabular), so a changing number
doesn't shift sideways.

hud@480x240 (docs/F_SERIES_HUD.md 7): the fonts of the F-series HUD's hand-made 480x240 layouts, named
"<base>@<px>" (big@26, hero@44...). The list is shared/hud_fit.js PALETTE['480x240'] (read with node); every name
whose px is not its base's own size is baked from the base's spec in HUD_FONTS (same face, characters, stroke,
weight, substitutions and tuck) into apps/cat_clusters/hud/fonts/<base>@<px>.json. The ones the palette doesn't
list are derived on the car from their base (shared/hud_text.js, softer). Re-bake when the palette changes (after the
calibration photo, if the smallest legible size does).

The song fonts (0.30.0): the letters of the region's names. SERBIAN (Đ đ Š š Č č Ć ć Ž ž) is in every music font,
SERBIAN_CYR (Ђ Ј Љ Њ Ћ Џ and their small letters) in the Roboto ones that have Cyrillic. A spec's 9th field "region"
lists more letters (REGION: Latin-1 and Latin Extended-A, Ș ș Ț ț) that go in only where the face really has the
glyph (it does not draw as the face's .notdef) and its ink stays inside the cell the other characters make, so no
layout moves; the ones left out are printed: on the car shared/hud_text.js folds them to a letter the font has (Ł to
L), never to nothing. Re-bake only the fonts that changed (--only): another Pillow build can move a pixel of the rest.
"""
import base64, json, os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, 'fonts-src')
APPS = os.path.join(HERE, '..', 'apps')

UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
DIGITS = '0123456789'
LOWER = 'abcdefghijklmnopqrstuvwxyz'
PRINTABLE = ''.join(chr(i) for i in range(32, 127))
CYRILLIC = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюяІіЇїЄєҐґЎў'
# the theme's own notification texts (shared/bmw_alerts.js): number sign, middle dot, guillemets, dash (Roboto
# Condensed has no arrow)
RU_MARKS = '№·«»—'
# a song's own letters in the region (0.30.0, "Đorđe Balašević" was "ore Balasevic"): Serbian Latin and Cyrillic, and
# where they fit (see the top) the rest of Latin-1 and Latin Extended-A and the Romanian comma letters
SERBIAN = 'ĐđŠšČčĆćŽž'
SERBIAN_CYR = 'ЂЈЉЊЋЏђјљњћџ'
REGION = (''.join(chr(i) for i in range(0xC0, 0x100) if chr(i) not in '×÷') + ''.join(chr(i) for i in range(0x100, 0x180))
          + 'ȘșȚț')
# The HUD (target hud), fitted to the part of the 800x480 HUD the driver can see (485x278 from the Nov 5 2026 grid
# photo; 560x280 since Nov 9, the sizes stayed): hero 140 -> 96, big 42 -> 34, mid 30 -> 24; label and small stay, BMW's own "mph" is that size.
HUD_FONTS = [
    # name, file, px size, characters
    ('hero', 'BarlowSemiCondensed-SemiBold.ttf', 96, DIGITS + 'PRND-'),
    ('big', 'BarlowSemiCondensed-Medium.ttf', 34, DIGITS + ':.-° PRNDSM'),
    ('mid', 'BarlowSemiCondensed-Medium.ttf', 24, DIGITS + ':.-° ' + UPPER),
    ('label', 'Barlow-Medium.ttf', 15, UPPER + DIGITS + '/.:-°%>· +'),   # +: the short drive mode (SPORT+), M view's at 480x240 (label@15)
    ('small', 'Barlow-Medium.ttf', 13, UPPER + DIGITS + '/.:-°%>· +'),   # +: the short drive mode (SPORT+), M view's at 800x480
    # Retro: seven-segment digits (DSEG7 Classic, SIL OFL; the unlit 8s behind are the same font in "track")
    ('d7_hero', 'DSEG7Classic-Bold.ttf', 76, DIGITS + 'PRN-', 0, None, {'R': 'r', 'N': 'n'}),   # r and n: seven segments can't draw R or N
    ('d7_mid', 'DSEG7Classic-Bold.ttf', 26, DIGITS + '-.:'),
    # Vector: now playing (printable ASCII and the Serbian letters, the region's where they fit; a letter without a
    # glyph is folded on the car, shared/hud_text.js fold: Cyrillic to Serbian Latin)
    ('np_title', 'BarlowSemiCondensed-SemiBold.ttf', 22, PRINTABLE + SERBIAN, 0, None, None, '', REGION),
    ('np_small', 'Barlow-Medium.ttf', 16, PRINTABLE + SERBIAN, 0, None, None, '', REGION),
]
# The cluster (target panel), 1920x720 LCD. GT3: the race-dash look, Barlow Condensed.
CLUSTER_FONTS = [
    ('gear', 'BarlowCondensed-Bold.ttf', 330, DIGITS + 'PRND-'),
    ('big', 'BarlowCondensed-Bold.ttf', 124, DIGITS + '.:-'),   # 124: "20.3 PSI" fits a 280 px box beside the hood; ':' for a clock in a readout slot
    ('value', 'BarlowCondensed-Bold.ttf', 92, DIGITS + '.:- PRND°', 0, None, None, '°'),   # °: a readout slot showing a temperature (tucked: the cell keeps its height)
    ('small', 'BarlowCondensed-Bold.ttf', 50, DIGITS + '.:-° '),
    ('unit', 'BarlowCondensed-SemiBold.ttf', 34, UPPER + DIGITS + '/°%>·.: -'),
    ('head', 'BarlowCondensed-SemiBold.ttf', 24, UPPER + DIGITS + '/°%>·.: -+'),   # +: the short drive mode (SPORT+), GT3's with the map
    ('scale', 'BarlowCondensed-SemiBold.ttf', 30, DIGITS),
    ('badge', 'BarlowCondensed-SemiBold.ttf', 30, UPPER + LOWER + DIGITS + ' -'),   # the model badge (shared/badges.js)
    # M: the wide squared numbers (Orbitron, SIL OFL) and Barlow for the small print
    ('m_num', 'Orbitron[wght].ttf', 36, DIGITS, 0, 'Black', {'0': 'O'}),
    ('m_gear', 'Orbitron[wght].ttf', 125, 'PRNDSM-' + DIGITS, 3, 'Black', {'0': 'O'}),
    ('m_speed', 'Orbitron[wght].ttf', 78, DIGITS + '-', 3, 'Black', {'0': 'O'}),
    ('m_gl', 'Orbitron[wght].ttf', 25, DIGITS + '/.-', 0, 'Black', {'0': 'O'}),
    ('m_mid', 'Orbitron[wght].ttf', 34, DIGITS + ':+-.', 0, 'Bold', {'0': 'O'}),
    ('m_tyre', 'Orbitron[wght].ttf', 25, DIGITS + '.-:', 0, 'Bold', {'0': 'O'}),   # ':' for M's map-view clock (fit)
    ('m_label', 'Orbitron[wght].ttf', 20, UPPER + DIGITS + ' -/%°', 0, 'Bold'),   # digits, / % °: the M readout slots' names and units
    ('m_tiny', 'Barlow-Medium.ttf', 26, LOWER + DIGITS + 'CF./ -°'),
    ('m_badge', 'Barlow-Medium.ttf', 26, UPPER + LOWER + DIGITS + ' -'),
    # Sport: BMW Live Cockpit style, the wide numbers in Michroma like BMW's own
    ('s_scale', 'Michroma-Regular.ttf', 27, DIGITS, 1),
    ('s_speed', 'Michroma-Regular.ttf', 74, DIGITS + '-', 3),
    ('s_hero', 'Michroma-Regular.ttf', 132, DIGITS + '-', 3),   # the big speed in the middle while no map shows (Nov 13 2026)
    ('s_gear', 'Michroma-Regular.ttf', 70, DIGITS + 'PRNDSM-', 3),
    ('s_val', 'Michroma-Regular.ttf', 26, DIGITS + ':+-.', 1),
    ('s_unit', 'Barlow-Medium.ttf', 24, LOWER + UPPER + DIGITS + '°/-. '),
    ('s_label', 'BarlowSemiCondensed-SemiBold.ttf', 30, UPPER + DIGITS + ' .+'),   # +: the short drive mode (SPORT+), Sport's with the map
    ('s_gl', 'Michroma-Regular.ttf', 21, DIGITS + '/', 1),
    # Vector: the music panel's song title and artist (printable ASCII, the Serbian letters, the region's where they
    # fit; the rest folded on the car, shared/hud_text.js), the ring gauges' numbers and labels, the track time
    ('v_title', 'BarlowSemiCondensed-SemiBold.ttf', 38, PRINTABLE + SERBIAN, 0, None, None, '', REGION),
    ('v_artist', 'Barlow-Medium.ttf', 26, PRINTABLE + SERBIAN, 0, None, None, '', REGION),
    ('v_val', 'Michroma-Regular.ttf', 22, DIGITS + '.-+', 1),
    ('v_label', 'BarlowSemiCondensed-SemiBold.ttf', 19, UPPER + LOWER + DIGITS + ' °%/.-'),
    ('v_time', 'Michroma-Regular.ttf', 16, DIGITS + ':-', 1),
    # Minimal: one huge speed, the gear, small print
    ('n_speed', 'BarlowSemiCondensed-Medium.ttf', 260, DIGITS + '-'),
    ('n_gear', 'BarlowSemiCondensed-SemiBold.ttf', 110, DIGITS + 'PRNDSM-'),
    ('n_unit', 'Barlow-Medium.ttf', 34, LOWER + UPPER + '/'),
    # Cruise and Minimal labels (r_label: the Roadster theme's, kept when Roadster was removed in 0.17.8)
    ('r_label', 'BarlowSemiCondensed-SemiBold.ttf', 24, UPPER + LOWER + DIGITS + '/°%.: -+'),   # +: the short drive mode (SPORT+), Minimal's and Cruise's
    # Drag: the 0-60 clock
    ('timer', 'BarlowCondensed-Bold.ttf', 220, DIGITS + '.-'),
    # Rally: the huge gear and the readouts in the arc
    ('y_gear', 'BarlowCondensed-Bold.ttf', 300, DIGITS + 'PRNDSM-'),
    ('y_val', 'BarlowCondensed-Bold.ttf', 76, DIGITS + '.:-+°', 0, None, None, '°'),
    # Retro 80s: seven-segment digits (DSEG7 Classic, SIL OFL; the unlit 8s behind are the same font in "track")
    ('d7_big', 'DSEG7Classic-Bold.ttf', 170, DIGITS + '-'),
    ('d7_val', 'DSEG7Classic-Bold.ttf', 60, DIGITS + '-.:'),
    ('d7_sm', 'DSEG7Classic-Bold.ttf', 42, DIGITS + '-.:'),
    ('d7_gear', 'DSEG7Classic-Bold.ttf', 190, DIGITS + 'PRN-', 0, None, {'R': 'r', 'N': 'n'}),   # r and n: seven segments can't draw R or N
    # Cruise: calm, light numbers
    ('c_speed', 'BarlowSemiCondensed-Medium.ttf', 150, DIGITS + '-'),
    ('c_val', 'BarlowSemiCondensed-Medium.ttf', 62, DIGITS + '.:-+°'),
    # Ribbon: Outfit (SIL OFL), thin and calm: the huge speed, the side readouts, small spaced labels
    ('b_speed', 'Outfit[wght].ttf', 250, DIGITS + '-', 0, 'ExtraLight'),
    ('b_val', 'Outfit[wght].ttf', 44, DIGITS + '.:-+°% ' + LOWER + UPPER + '/', 0, 'Light'),   # /: Ribbon's average in km/h
    ('b_label', 'Outfit[wght].ttf', 20, UPPER + DIGITS + "' .-", 0, 'SemiBold'),
    ('b_unit', 'Outfit[wght].ttf', 26, UPPER + LOWER + '/+ ', 0, 'Medium'),   # + and space: Ribbon's short drive mode in its smaller font (COMFORT IND)
    ('b_gear', 'Outfit[wght].ttf', 32, DIGITS + 'PRNDSM-', 0, 'SemiBold'),
    ('b_scale', 'Outfit[wght].ttf', 20, DIGITS, 0, 'Medium'),
    # Now playing with Cyrillic (own Track, layouts/make_track.py): Barlow has no Cyrillic, so the whole music block
    # is Roboto Condensed (SIL OFL), printable ASCII + Russian/Ukrainian/Belarusian letters + Serbian Latin and
    # Cyrillic, and the region's letters where they fit (hud.js mediaText keeps them)
    ('ru_title', 'RobotoCondensed[wght].ttf', 38, PRINTABLE + CYRILLIC + RU_MARKS + SERBIAN + SERBIAN_CYR, 0, 'SemiBold', None, '', REGION),
    ('ru_artist', 'RobotoCondensed[wght].ttf', 26, PRINTABLE + CYRILLIC + RU_MARKS + SERBIAN + SERBIAN_CYR, 0, 'Medium', None, '', REGION),
]
# per target, the engine's data folder in the app: panel (the 1920x720 cluster) and hud (the 800x480 HUD)
FONTS = {'panel': CLUSTER_FONTS, 'hud': HUD_FONTS}
# sized fonts for another HUD size: (the engine's data folder, the palette's size key in shared/hud_fit.js PALETTE)
SIZED = {'hud@480x240': ('hud', '480x240')}
APP = 'cat_clusters'
PAD = 2
ATLAS_W = 1024


def drawn(font, c, stroke=0):
    """The pixels c draws in font (to tell a real glyph from the face's .notdef box)."""
    img = Image.new('L', (400, 400), 0)
    ImageDraw.Draw(img).text((100, 300), c, font=font, fill=255, anchor='ls', stroke_width=stroke, stroke_fill=255)
    return img.tobytes()


def bake(out, name, file, size, chars, stroke=0, weight=None, subs=None, tuck='', region=''):
    """stroke: px of extra weight round every glyph (Michroma has one weight). weight: a named instance of a
    variable font (Orbitron: Regular .. Black), for the M theme's squared BMW-style gear, speed and numbers.
    subs: {char: glyph drawn for it} (Orbitron's zero is slashed; the M8's is plain, so its O stands in).
    tuck: characters added to a font after layouts were built on its cell height (° on value / y_val, Nov 7 2026):
    they don't count towards the cell, and one that rises above it is drawn lower so its top meets the cell's.
    region: more characters, each added only when the face has a glyph for it (not its .notdef) whose ink stays inside
    the cell the others make (0.30.0, the song fonts: see the top); the ones left out are printed."""
    font = ImageFont.truetype(os.path.join(SRC, file), size)
    if weight: font.set_variation_by_name(weight)
    subs = subs or {}
    glyph = lambda c: subs.get(c, c)
    ink = [c for c in chars if c != ' ']
    boxes = {c: font.getbbox(glyph(c), anchor='ls', stroke_width=stroke) for c in ink}
    top = min(b[1] for c, b in boxes.items() if c not in tuck)
    bottom = max(b[3] for c, b in boxes.items() if c not in tuck)
    if region:
        notdef = drawn(font, chr(0xE000), stroke)
        more, left = '', ''
        for c in region:
            if c in chars or c in more:
                continue
            b = font.getbbox(c, anchor='ls', stroke_width=stroke)
            if drawn(font, c, stroke) != notdef and b[1] >= top and b[3] <= bottom:
                more += c
                boxes[c] = b
            else:
                left += c
        chars = chars + more
        if left:
            print('%-11s left out (no glyph, or past the cell): %s' % (name, left))
    drop = {c: max(0, top - boxes[c][1]) for c in tuck if c in boxes}
    height = bottom - top + 2 * PAD
    tab = (max(font.getlength(glyph(d)) for d in DIGITS if d in chars) + 2 * stroke) if any(d in chars for d in DIGITS) else 0

    cells = []
    for c in chars:
        adv = font.getlength(glyph(c)) + (2 * stroke if c != ' ' else 0)
        if c == ' ':
            cells.append((c, None, 0, round(adv if adv else size * 0.25)))
            continue
        l, _, r, _ = boxes[c]
        w = r - l + 2 * PAD
        img = Image.new('L', (w, height), 0)
        ImageDraw.Draw(img).text((PAD - l, PAD - top + drop.get(c, 0)), glyph(c), font=font, fill=255, anchor='ls', stroke_width=stroke, stroke_fill=255)
        shift = (tab - adv) / 2 if c in DIGITS else 0
        cells.append((c, img, round(l - PAD + shift), round(tab if c in DIGITS else adv)))

    # simple row packing
    x = y = 0
    placed = {}
    for c, img, ox, adv in cells:
        if img is None:
            continue
        if x + img.width > ATLAS_W:
            x, y = 0, y + height
        placed[c] = (x, y)
        x += img.width
    atlas_h = y + height
    atlas = Image.new('L', (ATLAS_W, atlas_h), 0)
    glyphs = {}
    for c, img, ox, adv in cells:
        if img is None:
            glyphs[c] = {'x': 0, 'y': 0, 'w': 0, 'h': 0, 'ox': 0, 'advance': adv}
            continue
        gx, gy = placed[c]
        atlas.paste(img, (gx, gy))
        glyphs[c] = {'x': gx, 'y': gy, 'w': img.width, 'h': img.height, 'ox': ox, 'advance': adv}
    meta = {'source': file, 'size': size, 'cellHeight': height, 'baseline': PAD - top, 'glyphs': glyphs,
            'width': ATLAS_W, 'height': atlas_h, 'alpha': base64.b64encode(atlas.tobytes()).decode('ascii')}
    with open(os.path.join(out, name + '.json'), 'w') as f:
        json.dump(meta, f, separators=(',', ':'), ensure_ascii=False)
    print('%-11s %3dpx  cell height %3d  atlas %dx%d  %d glyphs' % (name, size, height, ATLAS_W, atlas_h, len(glyphs)))


def palette(key):
    """shared/hud_fit.js PALETTE[key], the font names "<base>@<px>" a HUD size's hand-made layouts use."""
    import subprocess
    root = os.path.normpath(os.path.join(HERE, '..'))
    js = "JSON.stringify(require('./shared/hud_fit').PALETTE[%s] || null)" % json.dumps(key)
    names = json.loads(subprocess.run(['node', '-p', js], cwd=root, check=True, capture_output=True, text=True).stdout)
    if not names:
        raise SystemExit('shared/hud_fit.js has no PALETTE[%r]' % key)
    return names


def sized_specs(target):
    """The bake() arguments of every palette font whose px is not its base's own size (those are the base itself)."""
    folder, key = SIZED[target]
    base = {s[0]: s for s in FONTS[folder]}
    specs = []
    for name in palette(key):
        b, _, px = name.partition('@')
        if b not in base or not px.isdigit():
            raise SystemExit('palette font %r: no base %r in the %s fonts' % (name, b, folder))
        if int(px) == base[b][2]:
            continue
        s = list(base[b])
        s[0], s[2] = name, int(px)
        specs.append(tuple(s))
    return folder, specs


if __name__ == '__main__':
    import sys
    args = sys.argv[1:]
    only = None
    if '--only' in args:
        i = args.index('--only')
        if i + 1 >= len(args):
            raise SystemExit('--only needs the font names, comma separated')
        only = set(n for n in args[i + 1].split(',') if n)
        args = args[:i] + args[i + 2:]
    targets = sorted(FONTS) + sorted(SIZED)
    wanted = args or targets
    bad = [t for t in wanted if t not in targets]
    if bad:
        raise SystemExit('unknown target %s: one of %s' % (', '.join(bad), ', '.join(targets)))
    done = set()
    for target in wanted:
        folder, specs = sized_specs(target) if target in SIZED else (target, FONTS[target])
        if only is not None:
            specs = [s for s in specs if s[0] in only]
            if not specs:
                continue
        out = os.path.join(APPS, APP, folder, 'fonts')
        os.makedirs(out, exist_ok=True)
        print(target)
        for spec in specs:
            bake(out, *spec)
            done.add(spec[0])
    if only is not None and only - done:
        raise SystemExit('--only: no such font in the targets: %s' % ', '.join(sorted(only - done)))
