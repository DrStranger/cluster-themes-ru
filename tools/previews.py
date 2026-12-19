"""
previews.py - the pictures the settings page shows of each layout (shared/page.js, shared/previews.js).

The centre screen can't draw our layouts live (they are cluster-render layers, many of them GLSL), so each
one is shot on the bench with fixed demo values and shipped as a picture inside the app, per target (panel:
the cluster engine, hud: the HUD engine):
apps/cat_clusters/<target>/previews/<layout>.json = { big, small[, full]: {w, h, z} } (full: the HUD's whole
800x480), z = base64 of the zlib-deflated RGBA rows (opaque). The build packs <target>/ into <target>.pack;
previews.js inflates them.

    # the bench must be running (node bench/server.js cat_clusters, BENCH_PORT=...); both engines draw on it
    uv run -q --with pillow python -I tools/previews.py panel 8078
    uv run -q --with pillow python -I tools/previews.py hud 8078
    uv run -q --with pillow python -I tools/previews.py hud@480x240 8078
    # only the layouts named (ids, comma-separated): only their pictures are shot and written, the rest stay as they are
    python3 -I tools/previews.py hud 8078 auto
    python3 -I tools/previews.py hud@480x240 8078 auto

hud@480x240 (docs/F_SERIES_HUD.md 13): the F-series HUD of an F40 (480x240): the same HUD engine and h_ settings, with
the bench's HUD at 480x240 (BENCH_HUD=480x240, or the tool switches it with POST /api/bench/hud and back afterwards).
Each theme's picture is what the engine draws at that size (its hand-made <name>@480x240.json, else the 800x480 one
fitted), saved as hud/previews/<name>@480x240.json: big and small cut round the visible window (approximate: 12,44
444x165, the window plus 10 px), full the whole 480x240 at 2x (the Position tab). page.js shows them on a 480x240 HUD.
The hud target checks the bench's HUD is 800x480 the same way.

The target picks the engine's settings (c_ for the cluster, h_ for the HUD: c_hudLayout, h_hudLayout, ...) and the
bench page's view (?view=<target>). The bench's settings are put back afterwards. A layout that shows next to nothing
with the common values gets its own (STATE): the HUD's Auto (0.34.0) shows its oil row at 45 C, else its card would be
an empty picture. Every picture is shot in km/h, °C and bar (0.36.0: UNITS, put back afterwards; till then they were in
whatever the bench was set to, mostly mph and °F), and its file says so ("units": "metric"). The raw shots are kept in
../design/previews-src/cat_clusters/<target>/ (PREVIEWS_RAW=<folder> puts them elsewhere).
"""
import base64
import json
import os
import subprocess
import sys
import time
import urllib.request
import zlib

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = 'cat_clusters'
# each engine's settings carry its prefix in the app's one store (shared/settings_view.js)
PREFIX = {'panel': 'c_', 'hud': 'h_', 'hud@480x240': 'h_'}
# the engine (its data folder and the bench page's view) and the HUD size the bench must say in its hello
ENGINE = {'panel': 'panel', 'hud': 'hud', 'hud@480x240': 'hud'}
HUD_SIZE = {'hud': '800x480', 'hud@480x240': '480x240'}
# a picture's name in the engine's previews/ folder: <layout> at the design size, <layout>@WxH at another
SUFFIX = {'hud@480x240': '@480x240'}
CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
SKIP = {'off', 'grid', 'mapcal', 'wincal'}           # calibration layouts get no picture
# the units every picture shows (the app's shared settings, no engine prefix): km/h, °C and bar, as the car is set
UNITS = {'units': 'metric', 'tempUnits': 'speed', 'pressureUnits': 'speed', 'powerUnits': 'speed'}
# the values every picture shows: 3rd gear at 4200 rpm, 98 km/h, warm engine, a little boost, braking into a left turn
SIGNALS = {'rpm': 4200, 'speed': 98, 'gear': 3, 'oil': 95, 'coolant': 90, 'boost': 1.1, 'torque': 290,
           'fuelL': 38, 'range': 310, 'ambient': 18, 'tyreP': 2.4, 'tyreT': 30, 'gLat': 0.42, 'gLong': -0.3,
           # a made-up song for the Vector layouts' music panel (the bench feeds it as the head unit's now playing)
           'mediaTitle': 'Demo Song', 'mediaArtist': 'Artist Name', 'mediaElapsed': 83, 'mediaTotal': 250}
# a layout's own values over SIGNALS, where the common ones show nothing of it: Auto (0.34.0) draws its cold-oil row (the
# oil can, the bar, the figure) only under 80 C; one light row, so its picture stays small (the package's size)
STATE = {'auto': {'oil': 45, 'coolant': 60}}
# picture sizes in device px (the page is drawn at logical px and scaled about 1.165 on the car's screen)
SIZES = {
    'panel': {'src': (1920, 720), 'crop': (0, 0, 1920, 720), 'big': (888, 333), 'small': (280, 105)},
    # the HUD: the part seen through the windshield (shared/visible.js HUD_WINDOW 120,100 560x280) with room around it,
    # cut at the pictures' 1.6 : 1
    'hud': {'src': (800, 480), 'crop': (90, 47, 710, 433), 'big': (560, 349), 'small': (300, 187), 'full': (840, 504)},
    # the F40's 480x240 HUD: its estimated window (22,54 424x145) plus 10 px, at the crop's own 2.69 : 1
    'hud@480x240': {'src': (480, 240), 'crop': (12, 44, 456, 209), 'big': (560, 208), 'small': (300, 112), 'full': (960, 480)},
}


def post(port, path, body):
    req = urllib.request.Request('http://127.0.0.1:%d%s' % (port, path), data=json.dumps(body).encode(),
                                 headers={'Content-Type': 'application/json'}, method='POST')
    urllib.request.urlopen(req, timeout=5).read()


def get(port, path):
    return json.loads(urllib.request.urlopen('http://127.0.0.1:%d%s' % (port, path), timeout=5).read())


def hud_size(port, want):
    """Make the bench's HUD say `want` ('800x480' / '480x240') in its hello: POST /api/bench/hud when it says another,
    then wait for the HUD engine's report at that size. Returns the size it said before (to put back), or None."""
    st = get(port, '/api/state')
    now = (st.get('hud') or {}).get('key') or '800x480'
    if now == want:
        return None
    post(port, '/api/bench/hud', {'size': want})
    for _ in range(60):
        time.sleep(0.5)
        rep = (get(port, '/api/state').get('reports') or {}).get('hud') or {}
        if 'x'.join(str(v) for v in (rep.get('size') or [])) == want:
            return now
    raise SystemExit('the bench\'s HUD did not come back at ' + want)


def shot(port, size, target, out):
    # headless Chrome sometimes hangs on a cluster page (Nov 7 2026: twice in one run), and once shot GT3 before
    # anything had drawn (a black 1 KB picture); three tries, 60 s each, and a picture with almost nothing lit is a miss
    for attempt in range(3):
        if os.path.exists(out):
            os.remove(out)           # a stale file would look like success
        try:
            subprocess.run([CHROME, '--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
                            '--virtual-time-budget=20000', '--hide-scrollbars', '--window-size=%d,%d' % size,
                            '--screenshot=' + out, 'http://localhost:%d/?only=1&backdrop=0&clean=1&car=0&view=%s' % (port, target)],
                           check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60)
            lit = sum(Image.open(out).convert('L').point(lambda v: 255 if v > 40 else 0).histogram()[255:])
            if lit >= 400:
                return
            print('  (picture came out blank, try %d of 3)' % (attempt + 1), flush=True)
        except subprocess.TimeoutExpired:
            subprocess.run(['pkill', '-f', '--screenshot=' + out], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            print('  (Chrome hung, try %d of 3)' % (attempt + 1), flush=True)
    raise SystemExit('no good picture in three tries: ' + out)


def pack(img, size):
    im = img.resize(size, Image.LANCZOS).convert('RGBA')
    return {'w': size[0], 'h': size[1], 'z': base64.b64encode(zlib.compress(im.tobytes(), 9)).decode()}


def main():
    if len(sys.argv) not in (3, 4) or sys.argv[1] not in PREFIX:
        raise SystemExit('usage: previews.py <%s> <bench port> [layout,layout,...]' % '|'.join(sorted(PREFIX)))
    target, port = sys.argv[1], int(sys.argv[2])
    p, engine, suffix = PREFIX[target], ENGINE[target], SUFFIX.get(target, '')
    spec = json.load(open(os.path.join(ROOT, 'apps', APP, 'app.json')))
    sz = SIZES[target]
    layouts = [o[0] for o in next(s for s in spec['settings'] if s['key'] == p + 'hudLayout')['options'] if o[0] not in SKIP]
    if len(sys.argv) == 4:           # only these (the others' pictures are not shot and not rewritten)
        only = [x for x in sys.argv[3].split(',') if x]
        unknown = [x for x in only if x not in layouts]
        if not only or unknown:
            raise SystemExit('not a layout of %s: %s' % (target, ', '.join(unknown) or '(none named)'))
        layouts = [x for x in layouts if x in only]
    data = os.path.join(ROOT, 'bench', '.data', APP, 'settings.json')
    saved = json.load(open(data)) if os.path.exists(data) else {}
    defaults = {s['key']: s.get('default') for s in spec['settings']}
    raw = os.path.join(os.environ.get('PREVIEWS_RAW') or os.path.join(ROOT, '..', 'design', 'previews-src', APP), target)
    os.makedirs(raw, exist_ok=True)
    out = {}
    # a short lap of g first (brake, both turns, accelerate), so a G-meter shows a grip outline, not one wedge
    lap = [(0, -0.9), (0.5, -0.6), (0.85, -0.15), (0.6, 0.2), (0, 0.35), (-0.6, 0.2), (-0.8, -0.1), (-0.45, -0.55), (0, -0.9)]
    for (a, b), (c, d) in zip(lap, lap[1:]):
        for i in range(6):
            t = i / 6
            post(port, '/signals', {'mode': 'manual', 'values': dict(SIGNALS, gLat=a + (c - a) * t, gLong=b + (d - b) * t)})
            time.sleep(0.12)
    post(port, '/signals', {'mode': 'manual', 'values': SIGNALS})
    post(port, '/nav', {'scenario': 'off'})             # no fake route: the pictures show the themes without directions
    post(port, '/setting', {'key': p + 'byMode', 'value': False})
    for k, v in UNITS.items():
        post(port, '/setting', {'key': k, 'value': v})
    if 'c_nightDim' in defaults and target == 'panel':   # the pictures show the day colours, whatever the time
        post(port, '/setting', {'key': 'c_nightDim', 'value': 'off'})
    if 'h_hudTheme' in defaults and engine == 'hud':     # the HUD's day colours too (Auto shot after sunset came out Night)
        post(port, '/setting', {'key': 'h_hudTheme', 'value': defaults.get('h_dayTheme') or 'classic'})
    was = hud_size(port, HUD_SIZE[target]) if target in HUD_SIZE else None
    try:
        for name in layouts:
            post(port, '/signals', {'mode': 'manual', 'values': dict(SIGNALS, **STATE.get(name, {}))})
            post(port, '/setting', {'key': p + 'hudLayout', 'value': name})
            time.sleep(4)
            png = os.path.join(raw, name + '.png')
            shot(port, sz['src'], engine, png)
            whole = Image.open(png).convert('RGB')
            img = whole.crop(sz['crop'])
            out[name + suffix] = {'units': UNITS['units'], 'big': pack(img, sz['big']), 'small': pack(img, sz['small'])}
            if 'full' in sz:         # the whole HUD, the layout unmoved (the page's Position tab)
                out[name + suffix]['full'] = pack(whole, sz['full'])
            print('  %s: %s' % (name + suffix, ', '.join('%s %d KB' % (k, len(v['z']) // 1024) for k, v in out[name + suffix].items() if k != 'units')))
    finally:
        if was:
            hud_size(port, was)
        for k in (p + 'hudLayout', p + 'byMode', 'c_nightDim' if target == 'panel' else 'h_hudTheme') + tuple(UNITS):
            if k not in defaults:
                continue
            post(port, '/setting', {'key': k, 'value': saved.get(k, defaults.get(k))})
        post(port, '/signals', {'mode': 'demo', 'values': {}})
    dst = os.path.join(ROOT, 'apps', APP, engine, 'previews')
    os.makedirs(dst, exist_ok=True)
    for name, v in out.items():
        with open(os.path.join(dst, name + '.json'), 'w') as f:
            json.dump(v, f, separators=(',', ':'))
    print('%d previews -> %s' % (len(out), os.path.relpath(dst, ROOT)))


if __name__ == '__main__':
    main()
