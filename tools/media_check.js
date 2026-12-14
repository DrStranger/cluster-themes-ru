'use strict';
/**
 * media_check.js - checks the now playing parser (shared/hud.js _mediaFeed / _mediaPick, the music panels of Track and
 * Vector) on the shapes the head unit sends:
 *
 *   node tools/media_check.js [--verbose]
 *
 * One line per case ("ok", "FAIL"), exit 1 on any failure.
 *   - the 0.21.1 cases (HmiMediaState playerMetadata: TITLE / ARTIST / ALBUM lines, numbers or names, the three-row
 *     text, podcasts, singles named like their album, "no source" placeholders in English and Russian) unchanged;
 *   - CarPlay (an F40, Dec 2026): playerMetadata has only the ARTIST and the ALBUM, the song comes from the CarPlay
 *     player's own item (MediaPlayer CarPlayMedia currentItemMetadata: keys 3 / 5 / 7 as numbers, names or enum
 *     objects, values as { stringValue } or plain, the list bare or in { metadata }), else from the main menu's third
 *     line; only while they name the same artist or album (a stale item of another song is not taken); USB / Bluetooth
 *     TITLE lines and radio texts always win; nothing plays while the unit says "no source";
 *   - the next song of the same album (only the item changes), a cover's bytes in the item (parsed fast, never logged
 *     whole), the "Now playing check" line, and the item read again when the song changes (a unit with no notifier).
 * Node 8 or later; loads shared/ as the car does ("./kit/<x>" from shared/ is kit/runtime/<x>.js).
 */
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared');
const KIT = path.join(ROOT, 'kit', 'runtime');
const VERBOSE = process.argv.indexOf('--verbose') >= 0;
const realResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent, isMain, opts) {
    const m = /^\.\/kit\/(.+)$/.exec(req);
    if (m && parent && parent.filename && path.dirname(parent.filename) === SHARED) return realResolve.call(this, path.join(KIT, m[1]), parent, isMain, opts);
    return realResolve.call(this, req, parent, isMain, opts);
};
const HudApp = require(path.join(SHARED, 'hud.js'));

let failed = 0, passed = 0;
const logs = [];
/** An engine with only what the parser uses: its log, and a car whose MediaPlayer watch has a proxy (reads counted). */
function engine() {
    const h = Object.create(HudApp.prototype);
    h.log = { info: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) };
    h.reads = 0;
    h.car = { subs: [{ iface: 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer', available: true,
        proxy: { getValue: () => { h.reads++; return Promise.resolve(h.item || []); } } }] };
    return h;
}
const feed = (h, kind, v) => h._mediaFeed(kind, v);
function run(v, before) {
    const h = engine();
    (before || []).forEach((e) => feed(h, e[0], e[1]));
    feed(h, 'meta', Object.assign({ sink: 'FRONT' }, v));
    return [h.media.title, h.media.artist, h.mediaShape];
}
function ok(got, want, what) {
    const g = got.slice(0, 2).join(' | '), w = want.join(' | '), pass = g === w;
    if (pass) passed++; else failed++;
    console.log((pass ? 'ok   ' : 'FAIL ') + what + (pass && !VERBOSE ? '' : ': ' + g + (pass ? '' : ' (want ' + w + ')') + '  [' + got[2] + ']'));
}
function check(cond, what, why) {
    if (cond) passed++; else failed++;
    console.log((cond ? 'ok   ' : 'FAIL ') + what + (cond && !VERBOSE ? '' : why ? ': ' + why : ''));
}

// ---- the 0.21.1 cases, unchanged
ok(run({ firstLineText: 'Song', firstLineType: 'TITLE', secondLineText: 'Band', secondLineType: 'ARTIST' }), ['Song', 'Band'], 'TITLE / ARTIST');
ok(run({ firstLineText: 'Band', firstLineType: 'ARTIST', secondLineText: 'The Album', secondLineType: 'ALBUM', threeRowText: 'Song\nBand\nThe Album' }), ['Song', 'Band'], 'ARTIST / ALBUM + rows');
ok(run({ firstLineText: 'The Album', firstLineType: 'ALBUM', secondLineText: 'Band', secondLineType: 'ARTIST', threeRowText: 'Song' }), ['Song', 'Band'], 'ALBUM / ARTIST + a row');
ok(run({ firstLineText: 'Band', firstLineType: 1, secondLineText: 'The Album', secondLineType: 2, threeRowText: 'Song' }), ['Song', 'Band'], 'numbers 1 / 2 + a row');
ok(run({ firstLineText: 'Song', firstLineType: 3, secondLineText: 'Band', secondLineType: 1 }), ['Song', 'Band'], 'numbers 3 / 1');
ok(run({ firstLineText: 'My Show', firstLineType: 'ARTIST', secondLineText: '12 Dec 2026', secondLineType: 0, threeRowText: 'Episode 42' }), ['Episode 42', 'My Show'], 'a podcast');
ok(run({ firstLineText: 'Band', firstLineType: 'ARTIST', secondLineText: 'The Album', secondLineType: 'ALBUM' }), ['Band', 'The Album'], 'an artist and an album only, nothing else: the artist big, the album under it');
ok(run({ firstLineText: 'Song', firstLineType: 0, secondLineText: 'Band', secondLineType: 0 }), ['Song', 'Band'], 'untyped lines');
ok(run({ firstLineText: 'Кино', firstLineType: 'ARTIST', secondLineText: 'Группа крови', secondLineType: 'ALBUM', threeRowText: 'Звезда по имени Солнце\nКино' }), ['Звезда по имени Солнце', 'Кино'], 'Cyrillic + rows');
ok(run({ threeRowText: 'Song\nBand' }), ['Song', 'Band'], 'rows only');
ok(run({ firstLineText: 'Band', firstLineType: 1, secondLineText: 'Song', secondLineType: 2, threeRowText: 'Song\nBand\nSong' }), ['Song', 'Band'], 'a single named like its album, 3 rows');
ok(run({ firstLineText: 'Band', firstLineType: 1, secondLineText: 'Song', secondLineType: 2, threeRowText: 'Song' }), ['Song', 'Band'], 'a single named like its album, 1 row');
ok(run({ firstLineText: 'Song', firstLineType: 2, secondLineText: 'Band', secondLineType: 1, threeRowText: 'Song' }), ['Song', 'Band'], 'a single, ALBUM / ARTIST, 1 row');
ok(run({ firstLineText: 'Michael Jackson', firstLineType: 1, secondLineText: 'Thriller', secondLineType: 2, threeRowText: 'Thriller\nMichael Jackson\nThriller' }), ['Thriller', 'Michael Jackson'], 'Thriller');
ok(run({ firstLineText: 'Band', firstLineType: 1, secondLineText: 'The Album', secondLineType: 2, threeRowText: 'Band\nThe Album' }), ['Band', 'The Album'], 'rows that only repeat the lines');
ok(run({ firstLineText: 'Band', firstLineType: 'ARTIST', secondLineText: 'Song', secondLineType: 'SONG', threeRowText: 'The Album' }), ['Song', 'Band'], 'SONG for a title');
ok(run({ firstLineText: 'Song', firstLineType: 'TRACK', secondLineText: 'Band', secondLineType: 'ARTIST' }), ['Song', 'Band'], 'TRACK for a title');
ok(run({ firstLineText: 'Band', firstLineType: 'ARTIST', secondLineText: 'Song', secondLineType: 0, threeRowText: 'Song\nBand\nThe Album' }), ['Song', 'Band'], 'ARTIST + an untagged second line');
ok(run({ firstLineText: 'No active entertainment source', firstLineType: 0 }), ['', ''], 'the "no source" placeholder');
ok(run({ firstLineText: 'Band', firstLineType: 1, secondLineText: 'The Album', secondLineType: 2, threeRowText: 'No active entertainment source' }), ['Band', 'The Album'], 'a placeholder row');
ok(run({ firstLineText: 'Нет активного источника развлечений', firstLineType: 0 }), ['', ''], 'the Russian placeholder');

// ---- CarPlay: playerMetadata ARTIST / ALBUM only, completed by the CarPlay player's item or the main menu
const CP = { firstLineText: 'Band', firstLineType: 1, secondLineText: 'The Album', secondLineType: 2, uiType: 1 };
const item = (t, a, al, plain) => [3, 5, 7].map((k, i) => ({ key: k, value: plain ? [t, a, al][i] : { stringValue: [t, a, al][i] } }));
ok(run(CP), ['Band', 'The Album'], 'CarPlay, nothing else known: as before (the artist big, the album under it)');
ok(run(CP, [['player', item('Song', 'Band', 'The Album')]]), ['Song', 'Band'], 'CarPlay: the item before the lines (number keys, stringValue)');
ok(run(Object.assign({}, CP, { firstLineType: 'ARTIST', secondLineType: 'ALBUM' }), [['player', item('Song', 'Band', 'The Album')]]), ['Song', 'Band'], 'CarPlay: line types as names');
ok(run(CP, [['player', [{ key: 'TITLE', value: 'Song' }, { key: 'ARTIST', value: 'Band' }]]]), ['Song', 'Band'], 'CarPlay: name keys, plain strings');
ok(run(CP, [['player', { metadata: item('Song', 'Band', 'The Album') }]]), ['Song', 'Band'], 'CarPlay: the list in { metadata }');
ok(run(CP, [['player', item('Song', 'Band feat. X', '')]]), ['Song', 'Band'], 'CarPlay: the artist spelled longer ("Band feat. X")');
ok(run(CP, [['player', [{ key: { name: 'TITLE', value: 3 }, value: { stringValue: 'Song' } }, { key: 7, value: { stringValue: 'The Album' } }]]]), ['Song', 'Band'], 'CarPlay: enum object keys, the album matches');
ok(run(CP, [['player', item('Old Song', 'Other Band', 'Other Album')]]), ['Band', 'The Album'], 'a stale CarPlay item of another artist: not taken');
ok(run(CP, [['player', item('Song', 'Other Band', 'Other')]].concat([['player', item('Song', 'Bandit', 'X')]])), ['Band', 'The Album'], '"Bandit" is not "Band"');
ok(run(CP, [['menu', { sink: 'FRONT', firstLineText: 'Band', secondLineText: 'The Album', thirdLineText: 'Song' }]]), ['Song', 'Band'], 'the main menu\'s third line');
ok(run(CP, [['menu', { sink: 'FRONT', firstLineText: 'Other', secondLineText: 'Old', thirdLineText: 'Old Song' }]]), ['Band', 'The Album'], 'a stale main menu: not taken');
ok(run(CP, [['menu', { sink: 'FOND_LEFT', firstLineText: 'Band', secondLineText: 'The Album', thirdLineText: 'Song' }]]), ['Band', 'The Album'], 'a rear-seat menu: not taken');
ok(run(CP, [['menu', { sink: 'FRONT', firstLineText: 'Band', secondLineText: 'The Album', thirdLineText: 'Song M' }], ['player', item('Song P', 'Band', 'The Album')]]), ['Song P', 'Band'], 'the player\'s item wins over the menu');
ok(run(CP, [['player', item('Звезда', 'Band', 'The Album')]]), ['Звезда', 'Band'], 'CarPlay: a Russian title');
// USB / Bluetooth / radio as before, whatever CarPlay's item says
ok(run({ firstLineText: 'USB Song', firstLineType: 3, secondLineText: 'USB Band', secondLineType: 1 }, [['player', item('Song', 'USB Band', 'X')]]), ['USB Song', 'USB Band'], 'USB TITLE / ARTIST and a CarPlay item: USB\'s');
ok(run({ firstLineText: 'BT Song', firstLineType: 'TITLE', secondLineText: 'BT Band', secondLineType: 'ARTIST' }, [['menu', { sink: 'FRONT', firstLineText: 'BT Band', secondLineText: 'x', thirdLineText: 'Other' }]]), ['BT Song', 'BT Band'], 'Bluetooth TITLE / ARTIST and a menu: Bluetooth\'s');
ok(run({ firstLineText: 'Europa Plus', firstLineType: 0, secondLineText: 'Hit FM text', secondLineType: 0 }, [['player', item('Song', 'Band', 'The Album')]]), ['Europa Plus', 'Hit FM text'], 'radio, untagged, and a stale CarPlay item: the radio\'s');
ok(run({ firstLineText: 'No active entertainment source', firstLineType: 0 }, [['player', item('Song', 'Band', 'The Album')]]), ['', ''], 'nothing plays and a stale CarPlay item: nothing');

// ---- the next song of the same album: only the item changes
{
    const h = engine();
    feed(h, 'player', item('Song 1', 'Band', 'The Album'));
    feed(h, 'meta', Object.assign({ sink: 'FRONT' }, CP));
    const a = [h.media.title, h.media.artist];
    feed(h, 'player', item('Song 2', 'Band', 'The Album'));
    ok([h.media.title, h.media.artist, h.mediaShape], ['Song 2', 'Band'], 'the next song of the same album (was ' + a.join(' | ') + ')');
    const line = h.mediaDiagLine();
    check(/^Now playing check: ARTIST\/ALBUM, no menu, CarPlay 3 5 7 \(match\), title from CarPlay player · lines Band \| The Album; CarPlay Song 2 \| Band \| The Album$/.test(line),
        'the "Now playing check" line says where the title came from and the texts', line);
}
// ---- the item read again when the song changes (a unit whose field has a getter only), at most every 2 s
{
    const h = engine();
    const now0 = Date.now;
    let t = 1000000;
    Date.now = () => t;
    const timers = [];
    const st = global.setTimeout;
    global.setTimeout = (fn, ms) => { timers.push(fn); return 0; };
    try {
        feed(h, 'meta', Object.assign({ sink: 'FRONT', trackId: 1 }, CP));
        feed(h, 'meta', Object.assign({ sink: 'FRONT', trackId: 1 }, CP));
        t += 500; feed(h, 'progress', { sink: 'FRONT', trackId: 2, elapsed: 0, total: 200000 });
        const first = timers.length;
        t += 2500; feed(h, 'progress', { sink: 'FRONT', trackId: 3, elapsed: 0, total: 200000 });
        check(first === 1 && timers.length === 2, 'the CarPlay item is read again at a new song (meta or progress trackId), at most every 2 s', first + ', ' + timers.length + ' reads asked');
        h.item = item('Song 3', 'Band', 'The Album');
        timers.forEach((fn) => fn());
    } finally { Date.now = now0; global.setTimeout = st; }
    setImmediate(() => setImmediate(() => {
        ok([h.media.title, h.media.artist, h.mediaShape], ['Song 3', 'Band'], 'the read item\'s title shows');
        // a cover's bytes in the item: parsed fast, the raw list never logged
        const g = engine();
        const big = item('Song', 'Band', 'The Album').concat([{ key: 18, value: { byteBufferValue: Buffer.alloc(400000, 7) } }]);
        const t0 = process.hrtime();
        for (let i = 0; i < 20; i++) feed(g, 'player', big);
        feed(g, 'meta', Object.assign({ sink: 'FRONT' }, CP));
        const dt = process.hrtime(t0), ms = (dt[0] * 1e3 + dt[1] / 1e6) / 21;
        const longest = Math.max.apply(null, logs.map((l) => String(l).length));
        ok([g.media.title, g.media.artist, 'per feed ' + ms.toFixed(3) + ' ms, longest log ' + longest], ['Song', 'Band'], 'an item with 400 KB of cover bytes');
        check(ms < 5 && longest < 1200, 'the cover: under 5 ms a value, no log line over 1200 characters', ms.toFixed(3) + ' ms, ' + longest);
        check(logs.filter((l) => /^media shape /.test(l)).length > 0, 'each new shape goes to the log');
        console.log('\n' + passed + ' ok, ' + failed + ' failed');
        process.exit(failed ? 1 : 0);
    }));
}
