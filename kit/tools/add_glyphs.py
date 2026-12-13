#!/usr/bin/env python3
"""Add the letters the Russian texts need to the kit's label and bold atlases (kit/runtime/fonts/).

    DYLD_FALLBACK_LIBRARY_PATH=/opt/homebrew/lib uv run --no-project --with pillow python kit/tools/add_glyphs.py
    ... add_glyphs.py --check        only say what is missing (exit 1 if anything is)
    ... add_glyphs.py --font <ttf>   another copy of Ubuntu Sans (default: tools/fonts-src/UbuntuSans[wdth,wght].ttf)

What goes in: А-Я а-я Ё ё « » № − and every other non-ASCII character of the values in
kit/runtime/locales/ru.json and of shared/page_text.js (the page's own Russian words; the whole file is read, so a
character only its comments use is added too). Run it again whenever those change: it adds only what an atlas
does not have yet.

How: each missing glyph is drawn from Ubuntu Sans at the atlases' own axes (label: width 85, weight 400; bold: width
85, weight 700, as the kit's bake_fonts.py baked Ubuntu[wdth,wght].ttf) and packed in new rows under the atlas of
each size. Nothing already there moves or changes: every glyph entry stays as it was (place, box, advance), the
atlas's existing rows keep their bytes, the size's ascent and descent stay. So English text draws and measures
exactly as before; only atlasH, alpha (the same rows plus new ones) and the new glyph entries change. The file gets a
cacheKey from its pixels: the renderer shares atlases between apps by family, size and key (kit/runtime/record.js
atlasId), and an older app's label@24 must not stand in for this one.

Advances: the atlases were baked with raqm (HarfBuzz, fractional advances); Pillow without it rounds every advance
to whole pixels. The script refuses to run without raqm, and checks first that Ubuntu Sans gives every Latin glyph
already in the atlas the same advance (it does: the two fonts share their Latin metrics), so the new letters sit in
the same rhythm. On a Mac, raqm needs FriBiDi (brew install fribidi) where Pillow finds it: the environment variable
above, with uv's Python (the system Python drops DYLD_ variables).

Characters Ubuntu Sans does not have are left out with a warning (kit/tools/build.py's check_catalog_glyphs then
names any the Russian catalog needs). Font: Ubuntu Sans, Ubuntu Font Licence 1.0 (tools/fonts-src/UFL-UbuntuSans.txt).
"""
import argparse
import base64
import hashlib
import json
import os
import sys
import unicodedata
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
FONTS = os.path.join(ROOT, 'kit', 'runtime', 'fonts')
DEFAULT_FONT = os.path.join(ROOT, 'tools', 'fonts-src', 'UbuntuSans[wdth,wght].ttf')
# family: (width, weight) - the axes kit/tools/bake_fonts.py baked these atlases with
FAMILIES = {'label': (85, 400), 'bold': (85, 700)}
BASE = ('АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ'
        'абвгдеёжзийклмнопрстуфхцчшщъыьэюя'
        '«»№−')
# where the Russian texts are: (path, how to read it)
SOURCES = [
    (os.path.join(ROOT, 'kit', 'runtime', 'locales', 'ru.json'), 'catalog'),
    (os.path.join(ROOT, 'shared', 'page_text.js'), 'text'),
]
GAP = 1   # px between glyphs and rows, as bake_fonts.py packs


def wanted_chars():
    """The non-ASCII characters to have, in code point order, and where they come from."""
    chars, found = set(BASE), []
    for path, kind in SOURCES:
        if not os.path.isfile(path):
            found.append('%s: not there (yet)' % os.path.relpath(path, ROOT))
            continue
        with open(path, encoding='utf-8') as f:
            if kind == 'catalog':
                text = ''.join(json.load(f).values())
            else:
                text = f.read()
        mine = {c for c in text if ord(c) > 126 and unicodedata.category(c) not in ('Cc', 'Cf', 'Cs', 'Co', 'Cn')}
        found.append('%s: %d characters' % (os.path.relpath(path, ROOT), len(mine)))
        chars |= mine
    return sorted(chars, key=ord), found


def load_font(path, axes, size):
    from PIL import ImageFont
    font = ImageFont.truetype(path, size, layout_engine=ImageFont.Layout.RAQM)
    font.set_variation_by_axes(list(axes))
    return font


def has_glyph(font, ch):
    """Whether the font draws ch itself (not its .notdef box): a missing glyph draws exactly like U+10FFFD."""
    def look(c):
        bbox, adv, im = draw_glyph(font, c)
        return bbox, round(adv, 3), im.tobytes() if im is not None else b''
    if not hasattr(font, '_notdef'):
        font._notdef = look('\U0010fffd')
    return look(ch) != font._notdef


def draw_glyph(font, ch):
    """As bake_fonts.py bake(): the ink box from the baseline, the advance, the coverage image (None: no ink)."""
    from PIL import Image, ImageDraw
    bbox = font.getbbox(ch, anchor='ls')
    adv = font.getlength(ch)
    w, h = max(0, bbox[2] - bbox[0]), max(0, bbox[3] - bbox[1])
    im = None
    if w and h:
        im = Image.new('L', (w, h), 0)
        ImageDraw.Draw(im).text((-bbox[0], -bbox[1]), ch, font=font, fill=255, anchor='ls')
    return bbox, adv, im


def latin_check(font, size_entry, family):
    """Every glyph the atlas has must get the same advance from this font: else the font, its axes or the layout
    engine differ from the bake's, and new letters would not sit in step with the old ones."""
    worst = (0, None)
    for key, g in size_entry['glyphs'].items():
        ch = chr(int(key))
        if ord(ch) > 126:
            continue
        d = abs(round(font.getlength(ch), 2) - g[6])
        if d > worst[0]:
            worst = (d, ch)
    if worst[0] > 0.011:
        raise SystemExit('%s %d: advances differ from the atlas (%r by %.2f px): wrong font, axes or no raqm'
                         % (family, size_entry['size'], worst[1], worst[0]))


def add_to_size(font, s, chars, family, skipped):
    """Append the glyphs of chars that size entry s lacks; returns the characters added."""
    glyphs = s['glyphs']
    missing = [c for c in chars if str(ord(c)) not in glyphs]
    if not missing:
        return []
    W, H0 = s['atlasW'], s['atlasH']
    old = zlib.decompress(base64.b64decode(s['alpha']))
    if len(old) != W * H0:
        raise SystemExit('%s %d: atlas is %d bytes, not %d x %d' % (family, s['size'], len(old), W, H0))
    drawn = []
    for ch in missing:
        if not has_glyph(font, ch):
            skipped.add(ch)
            continue
        drawn.append((ch,) + draw_glyph(font, ch))
    # shelf-pack under the existing rows (the old atlas already ends with its one-pixel gap)
    x, y, rowh = 0, H0, 0
    place = {}
    for ch, bbox, adv, im in drawn:
        if im is None:
            place[ch] = (0, 0, 0, 0)
            continue
        if im.width > W:
            raise SystemExit('%s %d: %r is wider than the atlas' % (family, s['size'], ch))
        if x + im.width > W:
            x, y, rowh = 0, y + rowh + GAP, 0
        place[ch] = (x, y, im.width, im.height)
        x += im.width + GAP
        rowh = max(rowh, im.height)
    H = y + rowh + GAP if rowh else H0
    atlas = bytearray(W * H)
    atlas[:len(old)] = old
    for ch, bbox, adv, im in drawn:
        px, py, pw, ph = place[ch]
        if im is None:
            continue
        data = im.tobytes()
        for row in range(ph):
            atlas[(py + row) * W + px:(py + row) * W + px + pw] = data[row * pw:(row + 1) * pw]
    for ch, bbox, adv, im in drawn:
        px, py, pw, ph = place[ch]
        glyphs[str(ord(ch))] = [px, py, pw, ph, bbox[0], bbox[1], round(adv, 2)]
    s['atlasH'] = H
    s['alpha'] = base64.b64encode(zlib.compress(bytes(atlas), 9)).decode()
    return [c for c, _, _, _ in drawn]


def verify(before, after, chars, skipped, family):
    """The old part is untouched; every wanted character the font has is in every size."""
    for key in ('family', 'source'):
        assert before.get(key) == after.get(key), (family, key)
    assert len(before['sizes']) == len(after['sizes'])
    for b, a in zip(before['sizes'], after['sizes']):
        for key in ('size', 'ascent', 'descent', 'atlasW'):
            assert b[key] == a[key], (family, b['size'], key)
        for code, g in b['glyphs'].items():
            assert a['glyphs'].get(code) == g, (family, b['size'], code)
        assert list(a['glyphs'])[:len(b['glyphs'])] == list(b['glyphs']), (family, b['size'], 'glyph order')
        old = zlib.decompress(base64.b64decode(b['alpha']))
        new = zlib.decompress(base64.b64decode(a['alpha']))
        assert new[:len(old)] == old, (family, b['size'], 'old rows changed')
        assert len(new) == a['atlasW'] * a['atlasH'], (family, b['size'], 'atlas size')
        for ch in chars:
            assert ch in skipped or str(ord(ch)) in a['glyphs'], (family, b['size'], ch)
        for code, g in a['glyphs'].items():
            assert g[1] + g[3] <= a['atlasH'] and g[0] + g[2] <= a['atlasW'], (family, b['size'], code, 'outside')


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--check', action='store_true', help='only list what is missing; exit 1 if anything is')
    ap.add_argument('--font', default=DEFAULT_FONT)
    args = ap.parse_args()
    chars, found = wanted_chars()
    for line in found:
        print('  ' + line)
    print('  %d characters wanted' % len(chars))
    if args.check:
        missing = {}
        for family in FAMILIES:
            with open(os.path.join(FONTS, family + '.json'), encoding='utf-8') as f:
                data = json.load(f)
            for s in data['sizes']:
                lack = [c for c in chars if str(ord(c)) not in s['glyphs']]
                if lack:
                    missing['%s %d' % (family, s['size'])] = ''.join(lack)
        for where, lack in missing.items():
            print('missing in %s: %s' % (where, lack))
        print('nothing missing' if not missing else 'run without --check to add them')
        return 1 if missing else 0
    from PIL import features
    if not features.check('raqm'):
        raise SystemExit('Pillow has no raqm here (advances would be whole pixels): see the header of this script')
    if not os.path.isfile(args.font):
        raise SystemExit('no font at ' + args.font)
    skipped = set()
    for family, axes in FAMILIES.items():
        path = os.path.join(FONTS, family + '.json')
        with open(path, encoding='utf-8') as f:
            raw = f.read()
        data = json.loads(raw)
        if json.dumps(data, separators=(',', ':')) != raw:
            raise SystemExit(path + ': not in the form this script writes; refusing to rewrite it')
        before = json.loads(raw)
        added = {}
        for s in data['sizes']:
            font = load_font(args.font, axes, s['size'])
            latin_check(font, s, family)
            got = add_to_size(font, s, chars, family, skipped)
            if got:
                added[s['size']] = got
        if not added:
            print('%s: nothing to add' % family)
            continue
        verify(before, data, chars, skipped, family)
        digest = hashlib.sha1()
        for s in data['sizes']:
            digest.update(('%d:%d:' % (s['size'], s['atlasH'])).encode() + s['alpha'].encode())
        out = {'family': data['family'], 'source': data['source'], 'cacheKey': 'g' + digest.hexdigest()[:10]}
        out['sizes'] = data['sizes']
        with open(path, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(out, f, separators=(',', ':'))
        for size, got in added.items():
            print('%s %d: +%d glyphs (%s), atlas %d px high' % (
                family, size, len(got), ''.join(got), next(s['atlasH'] for s in data['sizes'] if s['size'] == size)))
    if skipped:
        print('warning: the font has no glyph for %s (left out)' % ' '.join('%r (U+%04X)' % (c, ord(c)) for c in sorted(skipped)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
