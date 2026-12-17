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
 *     whole), the "Now playing check" line, and the item read again when the song changes (a unit with no notifier);
 *   - 0.30.0, the region's letters ("Đorđe Balašević" was "ore Balasevic"): (a) the song's text keeps Serbian Latin and
 *     Cyrillic, Latin-1 / Extended-A letters with their marks, also without ICU (String normalize as a no-op: a mark on
 *     its own goes, its letter stays); other letters to their base (ơ to o) or kept as they are (ə, Greek: drawn "?"),
 *     never left out; emoji and symbols go; "no source" still caught; (b) the seven music fonts have the Serbian
 *     letters (the Roboto ones the Cyrillic ones too), drawn unlike their base letters, and tools/bake_fonts.py bakes
 *     them; (c) Track's music cells keep their height (ru_title 48, ru_artist 35) and every text box with a music font
 *     is at least its cell tall; (d) a corpus of the region's names drawn in every music font and in "head": every
 *     letter folded to one the font has (shared/hud_text.js fold), each with ink, none blank, no "?" for a letter the
 *     song text keeps, a letter no rule knows a "?"; (e) measure() is the folded text's advances, a pair of surrogates
 *     one character.
 * Node 8 or later; loads shared/ as the car does ("./kit/<x>" from shared/ is kit/runtime/<x>.js; shared/panel is
 * apps/cat_clusters/panel).
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared');
const KIT = path.join(ROOT, 'kit', 'runtime');
const APP = path.join(ROOT, 'apps', 'cat_clusters');
const VERBOSE = process.argv.indexOf('--verbose') >= 0;
const realResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent, isMain, opts) {
    const m = /^\.\/kit\/(.+)$/.exec(req);
    if (m && parent && parent.filename && path.dirname(parent.filename) === SHARED) return realResolve.call(this, path.join(KIT, m[1]), parent, isMain, opts);
    return realResolve.call(this, req, parent, isMain, opts);
};
const pack = require(path.join(KIT, 'pack.js'));
const packOpen = pack.open;
pack.open = (dir) => packOpen(path.dirname(dir) === SHARED ? path.join(APP, path.basename(dir)) : dir);
const HudApp = require(path.join(SHARED, 'hud.js'));
const hudText = require(path.join(SHARED, 'hud_text.js'));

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

// ---- 0.30.0: the region's letters (Serbian first: "Đorđe Balašević" was "ore Balasevic")
const SERBIAN = 'ĐđŠšČčĆćŽž', SERBIAN_CYR = 'ЂЈЉЊЋЏђјљњћџ';
const title = (t) => run({ firstLineText: t, firstLineType: 'TITLE', secondLineText: 'x', secondLineType: 'ARTIST' })[0];
{
    // (a) the song's text, with ICU (Node 20 and the car's 8.16.2 in docker have it) and without
    const keep = [['Đorđe Balašević', 'Đorđe Balašević'], ['Ђорђе Балашевић', 'Ђорђе Балашевић'], ['Јоксимовић', 'Јоксимовић'], ['Beyoncé', 'Beyoncé'],
        ['Riblja Čorba', 'Riblja Čorba'], ['Џез и љубав', 'Џез и љубав'], ['Łódź', 'Łódź'], ['Motörhead', 'Motörhead'], ['Ștefan Bănică', 'Ștefan Bănică'],
        ['Ǉubav', 'Ǉubav'], ['Fire 🔥 – Live…', 'Fire - Live...'], ['«Кино» × Ψ', '"Кино" x Ψ'], ['Love ♥ ★ © ™\u200d\ufe0f', 'Love']];
    const withIcu = keep.map((c) => [c[0], title(c[0]), c[1]]);
    const bad = withIcu.filter((x) => x[1] !== x[2]);
    check(!bad.length, '(a) the song\'s text keeps the region\'s letters and their marks; emoji and symbols go', bad.map((x) => x[0] + ' -> ' + x[1]).join(', ') || withIcu.map((x) => x[1]).join(' | '));
    check(title('Bals\u030cevic') === 'Balševic', '(a) a letter and a separate mark (s + caron) become one letter (NFC)', title('Bals\u030cevic'));
    // a letter outside the region's: its base letter where it has one, else kept (the font's fold draws "?"), never left
    // out (the review's C-7: "Sơn Tùng M-TP" was "Sn Tùng M-TP", a Greek title nothing at all)
    const other = [['Sơn Tùng M-TP', 'Son Tùng M-TP'], ['Mỹ Tâm', 'My Tâm'], ['Rəşid Behbudov', 'Rəşid Behbudov'], ['Σαββατοκύριακο', 'Σαββατοκύριακο'],
        ['\uff21\uff22\uff23 Band', 'ABC Band'], ['\ud835\udc00\ud835\udc01 Band', 'AB Band'], ['שלום', 'שלום'], ['東京', '東京']].map((c) => [c[0], title(c[0]), c[1]]).filter((x) => x[1] !== x[2]);
    check(!other.length, '(a) other letters: ơ ỹ to o y, a fullwidth or bold ABC to ABC; ə, Greek, Hebrew, CJK kept (drawn as "?"), none left out; emoji and symbols go',
        other.map((x) => x[0] + ' -> ' + x[1]).join(', '));
    const P0 = hudText.of('panel'), drawn = P0.fold(title('Mỹ Tâm Rəşid Σα'), 'v_title');
    check(drawn.length === 'My Tâm Rəşid Σα'.length && /^My T.m R\?.id \?\?$/.test(drawn), '(a) ... as v_title draws them: every letter there, unknown ones "?"', drawn);
    const norm = String.prototype.normalize;
    String.prototype.normalize = function () { return String(this); };
    let noIcu;
    try { noIcu = keep.map((c) => [c[0], title(c[0]), c[1]]).concat([['Bals\u030cevic', title('Bals\u030cevic'), 'Balsevic'], ['Beyonce\u0301', title('Beyonce\u0301'), 'Beyonce']]); } finally { String.prototype.normalize = norm; }
    const bad2 = noIcu.filter((x) => x[1] !== x[2]);
    check(!bad2.length, '(a) without ICU (normalize a no-op, as on a Node without it): the same letters; a mark on its own goes, its letter stays', bad2.map((x) => JSON.stringify(x[0]) + ' -> ' + x[1]).join(', '));
    ok(run({ firstLineText: 'Нет источника', firstLineType: 0 }), ['', ''], '(a) "Нет источника" is still no track');
}
{
    // (b) the seven music fonts: the Serbian letters baked, unlike their base letters; the tool bakes them
    const P = hudText.of('panel'), H = hudText.of('hud');
    const FONTS = [[P, 'ru_title', true], [P, 'ru_artist', true], [P, 'v_title'], [P, 'v_artist'], [H, 'np_title'], [H, 'np_title@18'], [H, 'np_small']];
    const lack = [];
    FONTS.forEach((f) => {
        const g = f[0].loadFont(f[1]).metrics.glyphs;
        (SERBIAN + (f[2] ? SERBIAN_CYR : '')).split('').forEach((ch) => { if (!g[ch]) lack.push(f[1] + ' ' + ch); });
    });
    check(!lack.length, '(b) every music font has Đ đ Š š Č č Ć ć Ž ž, ru_title / ru_artist also Ђ Ј Љ Њ Ћ Џ ђ ј љ њ ћ џ (real glyphs, baked)', lack.join(', '));
    const same = [];
    FONTS.forEach((f) => [['Š', 'S'], ['đ', 'd'], ['Ć', 'C']].forEach((p) => {
        if (f[0].mask(60, 60, p[0], { font: f[1] }).equals(f[0].mask(60, 60, p[1], { font: f[1] }))) same.push(f[1] + ' ' + p[0]);
    }));
    check(!same.length, '(b) Š, đ, Ć are drawn with their marks (not as S, d, C)', same.join(', '));
    let src = '';
    try { src = fs.readFileSync(path.join(ROOT, 'tools', 'bake_fonts.py'), 'utf8'); } catch (e) { src = ''; }
    const constOf = (name) => { const m = new RegExp('^' + name + " = '([^']*)'", 'm').exec(src); return m ? m[1] : null; };
    const specs = ['np_title', 'np_small', 'v_title', 'v_artist', 'ru_title', 'ru_artist'].filter((n) => !new RegExp("\\('" + n + "', '[^']+', \\d+, [^\\n]*SERBIAN[^\\n]*REGION\\)").test(src));
    check(constOf('SERBIAN') === SERBIAN && constOf('SERBIAN_CYR') === SERBIAN_CYR && !specs.length && /\('ru_title',[^\n]*SERBIAN_CYR/.test(src) && /\('ru_artist',[^\n]*SERBIAN_CYR/.test(src),
        '(b) tools/bake_fonts.py: SERBIAN and SERBIAN_CYR as above, in every music font\'s spec with REGION (a re-bake keeps them)', JSON.stringify([constOf('SERBIAN'), constOf('SERBIAN_CYR'), specs]));
}
{
    // (c) Track's cells did not move; every text box with a music font is at least its cell tall
    const P = hudText.of('panel'), H = hudText.of('hud');
    const cell = (tr, f) => tr.loadFont(f).metrics.cellHeight;
    check(cell(P, 'ru_title') === 48 && cell(P, 'ru_artist') === 35, '(c) ru_title 48 and ru_artist 35 px cells, as before (Track does not move)', cell(P, 'ru_title') + ' / ' + cell(P, 'ru_artist'));
    const MUSIC = /^(ru_title|ru_artist|v_title|v_artist|np_title|np_small)(@\d+)?$/;
    const short = [];
    let n = 0;
    [['panel', P], ['hud', H]].forEach((t) => {
        const dir = path.join(APP, t[0], 'layouts');
        fs.readdirSync(dir).filter((f) => f.endsWith('.json')).forEach((f) => {
            let lay;
            try { lay = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { short.push(f + ' unreadable'); return; }
            (lay.widgets || []).forEach((w) => {
                // a song's text (a {{media...}} token), or a Vector music font (only songs use them); BMW's warning
                // headers in ru_artist are capitals in a box made for them (not a song)
                if (w.type !== 'text' || !MUSIC.test(String(w.font)) || !(/\{\{media/.test(String(w.text)) || /^(v_|np_)/.test(String(w.font)))) return;
                n++;
                const c = cell(t[1], w.font);
                if (!(w.h >= c)) short.push(t[0] + '/' + f + ' ' + w.id + ' h ' + w.h + ' < ' + c + ' (' + w.font + ')');
            });
        });
    });
    check(n >= 10 && !short.length, '(c) every song text box (' + n + ') is at least its music font\'s cell tall (Vector\'s grew with Š: v_title 45, v_artist 34, np_title 28, np_title@18 22, np_small 21)', short.join(', '));
}
{
    // (d) a corpus of the region's names in every music font and in "head" (a font with capitals only)
    const P = hudText.of('panel'), H = hudText.of('hud');
    const CORPUS = ['Đorđe Balašević', 'Ђорђе Балашевић', 'Željko Joksimović', 'Џез и љубав', 'Ћирилица Ђурђевдан', 'Riblja Čorba', 'Ceca Ražnatović',
        'Звезда по имени Солнце', 'Щедрик Ґалаґан Їжак Єва', 'Лявон Вольскі ў', 'Тоше Проески Ѓорѓи Ќерка Ѕвезда', 'Łódź Żywiec Wałęsa',
        'Příliš žluťoučký kůň', 'Őrült Lőrinc Űrhajó', 'Ștefan Bănică Țară', 'Mötley Crüe Straße', 'Şebnem Ferah Ğ ı İ', 'Ǆep Ǉubav Ǌiva ǅ ǈ ǋ ǆ ǉ ǌ',
        'Æsir Øresund Þór Œuvre ĳs Ŋ ŉ ſ Ħ ŧ ĸ ŀ'];
    const FONTS = [[P, 'ru_title'], [P, 'ru_artist'], [P, 'v_title'], [P, 'v_artist'], [H, 'np_title'], [H, 'np_title@18'], [H, 'np_small'], [P, 'head']];
    const bad = [];
    FONTS.forEach((f) => {
        const tr = f[0], font = tr.loadFont(f[1]), g = font.metrics.glyphs;
        CORPUS.forEach((name) => {
            const t = title(name);
            for (const ch of t) {
                if (ch === ' ') continue;
                const out = tr.fold(ch, f[1]);
                if (!out.length || /\s/.test(out)) { bad.push(f[1] + ' ' + ch + ' blank'); continue; }
                if (f[1] !== 'head' && out.indexOf('?') >= 0 && ch !== '?') { bad.push(f[1] + ' ' + ch + ' -> ?'); continue; }
                for (const c of out) if (!g[c]) bad.push(f[1] + ' ' + ch + ' -> ' + c + ' not in the font');
                const m = tr.mask(80, 80, ch, { font: f[1] });
                if (tr.measure(ch, f[1]) <= 0 || !m.some((a) => a > 0)) bad.push(f[1] + ' ' + ch + ' no ink');
            }
        });
    });
    check(!bad.length, '(d) ' + CORPUS.length + ' names of the region in the seven music fonts and "head": every letter folded to ones the font has, each with ink, none blank, no "?"',
        bad.slice(0, 12).join(', ') + (bad.length > 12 ? ' (' + bad.length + ')' : ''));
    const v = P.fold('Ђорђе Балашевић', 'v_title'), hd = P.fold('Đorđe Balašević · Ђорђе Балашевић', 'head'), np = H.fold('Щедрик Ж', 'np_title@18');
    check(v === 'Đorđe Balašević' && hd === 'DORDE BALASEVIC · DORDE BALASEVIC' && np === 'Ščedrik Ž',
        '(d) Serbian Cyrillic on Vector (Barlow, no Cyrillic) as Serbian Latin; on "head" as capitals; Щ as Šč', [v, hd, np].join(' | '));
    const q = ['v_title', 'ru_title'].map((f) => P.fold('a\u2603b\u03a9', f)).concat([H.fold('\u2603', 'np_small'), P.fold('\u03a9', 'head')]);
    const ink = P.mask(120, 60, 'a\u2603b', { font: 'v_title' }), w0 = P.measure('a', 'v_title');
    let mid = 0;
    for (let y = 0; y < 60; y++) for (let x = w0 + 2; x < w0 + P.measure('?', 'v_title') - 2; x++) mid = Math.max(mid, ink[y * 120 + x]);
    check(q.join('|') === 'a?b?|a?b?|?|-' && mid > 0, '(d) a character no rule knows is a "?" (a "-" where the font has no "?"), drawn: never a blank', q.join('|') + ', ink ' + mid);
}
{
    // (e) measure() is the folded text's advances; a pair of surrogates is one character
    const P = hudText.of('panel'), g = P.loadFont('v_title').metrics.glyphs;
    const adv = (s) => { let w = 0; for (const ch of s) w += g[ch].advance; return w; };
    const cases = ['Đorđe', 'Ђорђе', 'a\ud83d\ude00b', 'Ǉubav'];
    const bad = cases.filter((c) => P.measure(c, 'v_title') !== adv(P.fold(c, 'v_title')));
    check(!bad.length && P.fold('a\ud83d\ude00b', 'v_title') === 'a?b' && P.measure('a\ud83d\ude00b', 'v_title', 3) === adv('a?b') + 6,
        '(e) measure() is the folded text\'s advances (with the spacing between); an emoji\'s surrogate pair is one "?"', bad.join(', ') + ' ' + P.fold('a\ud83d\ude00b', 'v_title'));
}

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
