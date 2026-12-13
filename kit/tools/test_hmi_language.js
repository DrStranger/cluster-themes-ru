'use strict';
/**
 * test_hmi_language.js - the default (en) package follows the head unit's display language (kit/runtime/hmi-language.js,
 * i18n.js) and carries the Russian it needs: on Cat Clusters, built as the Store builds it (mgu-repo.json).
 *
 *   node kit/tools/test_hmi_language.js [dist/cat_clusters]      a package built already (python3 kit/tools/build.py cat_clusters)
 *   node kit/tools/test_hmi_language.js --build                  build it first as the Store does: in a scratch copy holding
 *                                                                only what the Store downloads for it (mgu-repo.json: the app's
 *                                                                folder, apps.build.shared, the script, the sdk folder)
 *
 * Checks: the package's catalogs, HMIContext in its manifest and the HMI's ru_RU strings; every character of the
 * Russian catalog in the label and bold atlases at every size; startup, a change and the English fallback of the head
 * unit's language (HMIContext stubbed, as upstream's test does), with the HMI's text cells written again; the app's
 * uiLanguage setting over it (forceLanguage); numbers with units; Russian text staying in its font (fonts.js).
 * From the upstream MGU App Kit's test (d54fb2c), on this kit's app.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const APP = 'cat_clusters';
const args = process.argv.slice(2);
/** A copy of file or folder from to to (Node 8's fs too). */
function copy(from, to) {
    const st = fs.statSync(from);
    if (st.isDirectory()) {
        if (!fs.existsSync(to)) fs.mkdirSync(to);
        fs.readdirSync(from).forEach((f) => copy(path.join(from, f), path.join(to, f)));
    } else fs.writeFileSync(to, fs.readFileSync(from));
}
function mkdirs(dir) { if (!fs.existsSync(dir)) { mkdirs(path.dirname(dir)); fs.mkdirSync(dir); } }
function remove(p) {
    if (!fs.existsSync(p)) return;
    if (fs.lstatSync(p).isDirectory()) { fs.readdirSync(p).forEach((f) => remove(path.join(p, f))); fs.rmdirSync(p); } else fs.unlinkSync(p);
}
let built = '';
if (args.indexOf('--build') >= 0) {
    // as the Store does (mgu-store docs/PUBLISHING.md "shared", native/mgu-updater partPaths): with apps.build.shared it
    // downloads only the app's folder, those paths and the script, puts the sdk folder in, and runs the build there. A
    // path the build needs and the list lacks (kit/localization once) makes a package that passes in a full checkout.
    const repo = JSON.parse(fs.readFileSync(path.join(ROOT, 'mgu-repo.json'), 'utf8'));
    const build = repo.apps.build;
    const appDir = repo.apps.path.replace('*', APP);
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'mgu-store-build-'));
    process.on('exit', () => { try { remove(tmp); } catch (e) { /* left */ } });
    [appDir].concat(build.shared || [], [build.python || build.node, build.sdk, 'mgu-repo.json']).filter(Boolean).forEach((rel) => {
        if (!fs.existsSync(path.join(ROOT, rel))) { console.error('mgu-repo.json names %s, not in the repository', rel); process.exit(1); }
        mkdirs(path.dirname(path.join(tmp, rel)));
        copy(path.join(ROOT, rel), path.join(tmp, rel));
    });
    remove(path.join(tmp, 'dist'));
    console.log('Store-like copy: %s', [appDir].concat(build.shared || [], [build.python || build.node, build.sdk]).join(', '));
    const argv = [path.join(tmp, build.python)].concat(build.args.map((a) => a.replace('{id}', APP)));
    const res = spawnSync('python3', argv, { cwd: tmp, stdio: 'inherit' });
    if (res.status !== 0) { console.error('build failed (in the Store-like copy %s)', tmp); process.exit(1); }
    built = path.join(tmp, 'dist', APP);
}
// (its real path: require.cache keys are real paths, and the Mac's temporary folder is a link, /var -> /private/var)
const stage = fs.realpathSync(path.resolve(args.filter((a) => a[0] !== '-')[0] || built || path.join(ROOT, 'dist', APP)));
const kit = path.join(stage, 'source', 'javascript', 'kit');
const json = (...p) => JSON.parse(fs.readFileSync(path.join(...p), 'utf8'));
const spec = json(ROOT, 'apps', APP, 'app.json');

/** The kit's modules afresh (each part starts in English, as at the app's start). */
function fresh() {
    Object.keys(require.cache).filter((f) => f.indexOf(kit + path.sep) === 0).forEach((f) => { delete require.cache[f]; });
    return {
        i18n: require(path.join(kit, 'i18n')),
        languages: require(path.join(kit, 'hmi-language')),
        HmiText: require(path.join(kit, 'hmi-text')).HmiText,
        fonts: require(path.join(kit, 'fonts')),
    };
}

/** HMIContext as the SDK's typed proxy gives it; set(value) changes it. */
function hmiContext() {
    const ctx = { value: undefined, notify: null };
    ctx.builders = {
        async buildTypedProxy(iface, instance) {
            assert.strictEqual(iface, 'de.bmw.infotainment.hmi.hmicontext.HMIContext');
            assert.strictEqual(instance, 'HMI_CID');
            return {
                async init() {},
                async waitUntilAvailable() {},
                currentDisplayLanguage: {
                    async subscribe(fn) { ctx.notify = fn; },
                    async getValue() { return ctx.value; },
                },
            };
        },
    };
    return ctx;
}

/** A Settings stand-in (kit/runtime/mgu.js Settings: item, get, set, onChange). */
function settingsWith(values, schema) {
    const listeners = [];
    return {
        item: (k) => schema.find((s) => s.key === k),
        get: (k) => values[k],
        set(k, v) { values[k] = v; listeners.forEach((fn) => fn(k, v)); },
        onChange(fn) { listeners.push(fn); },
    };
}

function checkPackage() {
    const locale = json(kit, 'locale.json');
    assert.strictEqual(locale.language, 'en', 'the Store builds the default package (en)');
    assert.deepStrictEqual(Object.keys(locale.hmiStrings).sort(), ['en', 'ru'], 'the package carries English and Russian');
    assert.deepStrictEqual(locale.hmiStrings.en, {});
    assert.strictEqual(locale.hmiLanguages.RUSSISCH, 'ru', 'RUSSISCH maps to ru');
    assert.ok(Object.keys(locale.hmiStrings.ru).length > 1000, 'the Russian catalog is in locale.json');
    const manifest = json(stage, 'source', 'manifest.json');
    assert.deepStrictEqual(manifest.proxies['de.bmw.infotainment.hmi.hmicontext.HMIContext'],
        { instances: ['HMI_CID'], attributes: { currentDisplayLanguage: 'rs' } }, 'HMIContext in the SOME/IP manifest');
    assert.ok(json(stage, 'meta.json').optional['de.bmw.infotainment.hmi.hmicontext.HMIContext'], 'HMIContext is optional (a unit without it installs the app)');
    // the HMI's own strings: ru_RU translated, the others English; the package's copy the same
    const en = json(stage, 'rhmiData', 'strings', 'en_GB.json'), ru = json(stage, 'rhmiData', 'strings', 'ru_RU.json');
    assert.deepStrictEqual(json(stage, 'source', 'rhmiData', 'variantGroups', 'Common', 'texts', 'ru_RU.json'), ru);
    assert.deepStrictEqual(json(stage, 'rhmiData', 'strings', 'de_DE.json'), en);
    assert.strictEqual(en.SID_CAT_CLUSTERS_BTN_SETTINGS, 'All settings');
    assert.strictEqual(ru.SID_CAT_CLUSTERS_BTN_SETTINGS, 'Все настройки');
    assert.strictEqual(ru.SID_CAT_CLUSTERS_SETTINGS_TITLE, 'Настройки');
    // every setting's label and every choice has its Russian line (names - themes, layouts, badges - stay as they are)
    const words = locale.hmiStrings.ru;
    const names = new Set(['M', 'mph, °F, psi', '°C', '°F', 'psi']);
    ['c_hudLayout', 'h_hudLayout', 'c_badge'].forEach((k) => spec.settings.find((s) => s.key === k).options
        .forEach((o) => { if (['off', 'grid', 'mapcal', 'wincal', 'none'].indexOf(o[0]) < 0) names.add(o[1]); }));
    const missing = [];
    spec.settings.forEach((s) => {
        [s.label].concat((s.options || []).map((o) => o[1]), Object.keys(s.labels || {}).map((k) => s.labels[k])).forEach((text) => {
            if (Object.prototype.hasOwnProperty.call(words, text) || names.has(text) || /^UTC/.test(text) || !/[A-Za-z]/.test(text)) return;
            missing.push(text);
        });
    });
    assert.deepStrictEqual(missing, [], 'app.json texts without a Russian line');
    const off = spec.settings.find((s) => s.key === 'c_hudLayout').options.find((o) => o[0] === 'off')[1];
    assert.strictEqual(words[off], 'Выкл. (штатные приборы BMW)');
    assert.strictEqual(words.Units, 'Единицы');
    assert.strictEqual(words.Layout, 'Раскладка');
    assert.strictEqual(words.Redline, 'Redline', 'a layout\'s name stays its name');
    console.log('package: en with ru inside, HMIContext optional, ru_RU strings translated (%d of %d differ)',
        Object.keys(en).filter((k) => en[k] !== ru[k]).length, Object.keys(en).length);
}

function checkGlyphs() {
    const words = json(kit, 'locale.json').hmiStrings.ru;
    const chars = new Set();
    Object.keys(words).forEach((k) => { for (const c of words[k]) if (c !== '\t' && c !== '\n') chars.add(c); });
    spec.settings.forEach((s) => { for (const c of s.label) chars.add(c); });
    ['label', 'bold'].forEach((family) => {
        json(kit, 'fonts', family + '.json').sizes.forEach((size) => {
            const lack = Array.from(chars).filter((c) => !size.glyphs[c.codePointAt(0)]);
            assert.deepStrictEqual(lack, [], family + ' ' + size.size + ' lacks glyphs');
        });
    });
    // build.py's own check refuses a catalog the atlases cannot draw
    const res = spawnSync('python3', ['-c', [
        'import sys; sys.path.insert(0, sys.argv[1]); import build',
        'build.check_catalog_glyphs(sys.argv[2], {"ru": {"x": "Все настройки"}})',
        'try:\n    build.check_catalog_glyphs(sys.argv[2], {"ko": {"Test": "\\ud55c"}})\nexcept ValueError as e:\n    assert "U+D55C" in str(e), e\n    print("refused")',
        // an arrow: the label and bold atlases have it as an empty box (the font's .notdef)
        'try:\n    build.check_catalog_glyphs(sys.argv[2], {"ru": {"x": "Store \\u2192 Cat"}})\nexcept ValueError as e:\n    assert "U+2192" in str(e), e\n    print("refused")',
    ].join('\n'), path.join(ROOT, 'kit', 'tools'), path.join(kit, 'fonts')], { encoding: 'utf8' });
    assert.strictEqual(res.status, 0, res.stderr);
    assert.strictEqual(res.stdout.trim(), 'refused\nrefused', 'check_catalog_glyphs refuses Hangul and an empty-box arrow');
    console.log('glyphs: all %d characters of the Russian catalog in label and bold at every size', chars.size);
}

async function checkFollow() {
    const { i18n, languages, HmiText } = fresh();
    assert.strictEqual(i18n.followsHmi, true);
    const drawn = [], strings = {};
    const component = {
        getStringBundle: () => ({ async setStrings(values) { Object.assign(strings, values); } }),
        async setValue(row, cell, value, type) { drawn.push(type === 'StringId' ? strings[value] : value); },
    };
    const hmiText = new HmiText();
    let redraw = Promise.resolve();
    const ui = {
        refreshLanguage() {
            redraw = hmiText.set(component, 'BTN_SETTINGS', 0, 'Text', 'All settings');
            return redraw;
        },
    };
    const warnings = [], infos = [];
    const log = { info(m) { infos.push(m); }, warn(m) { warnings.push(m); } };
    const hmi = hmiContext();
    await languages.followDisplayLanguage(hmi.builders, ui, log);
    assert.strictEqual(i18n.getLanguage(), 'en', 'no value: English');
    assert.strictEqual(i18n.t('All settings'), 'All settings');
    assert.deepStrictEqual(drawn, []);

    hmi.value = 'RUSSISCH';
    await languages.followDisplayLanguage(hmi.builders, ui, log);
    await redraw;
    assert.strictEqual(i18n.getLanguage(), 'ru');
    assert.strictEqual(i18n.t('All settings'), 'Все настройки');
    assert.strictEqual(i18n.t('Cluster: Theme'), 'Приборы: тема');
    assert.strictEqual(i18n.t('Track'), 'Track', 'a theme\'s name stays its name');
    assert.deepStrictEqual(drawn, ['Все настройки'], 'the HMI cell written again, in Russian (StringId)');
    assert.ok(infos.indexOf('HMI display language RUSSISCH -> ru') >= 0, 'the log line the car photo looks for');

    hmi.notify('KOREANISCH');
    await redraw;
    assert.strictEqual(i18n.getLanguage(), 'en', 'a language without a catalog: English');
    assert.deepStrictEqual(drawn, ['Все настройки', 'All settings']);

    hmi.notify('RUSSISCH');
    await redraw;
    hmi.notify(undefined);
    await redraw;
    assert.strictEqual(i18n.getLanguage(), 'en');
    assert.deepStrictEqual(drawn, ['Все настройки', 'All settings', 'Все настройки', 'All settings']);
    assert.deepStrictEqual(warnings, []);
    console.log('head unit language: startup, a change, English fallback and the HMI cells written again passed');
}

async function checkSetting() {
    const { i18n, languages } = fresh();
    const hmi = hmiContext();
    let refreshed = 0;
    const ui = { refreshLanguage() { refreshed++; return Promise.resolve(); } };
    const log = { info() {}, warn(m) { throw new Error(m); } };
    const item = spec.settings.find((s) => s.key === 'uiLanguage') ||
        { key: 'uiLanguage', type: 'choice', default: 'auto', options: [['auto', 'As in iDrive'], ['ru', 'Русский'], ['en', 'English']] };
    const settings = settingsWith({ uiLanguage: 'ru' }, [item]);
    // the setting at start, before the head unit answers: Russian at once
    assert.strictEqual(languages.followUiLanguage(settings, ui, log), true);
    assert.strictEqual(i18n.getLanguage(), 'ru');
    assert.strictEqual(refreshed, 0, 'nothing drawn yet at start: no refresh');
    hmi.value = 'ENGLISCH_UK';
    await languages.followDisplayLanguage(hmi.builders, ui, log);
    assert.strictEqual(i18n.getLanguage(), 'ru', 'the setting wins over the head unit');
    settings.set('uiLanguage', 'auto');
    assert.strictEqual(i18n.getLanguage(), 'en', 'auto: as the head unit');
    assert.strictEqual(refreshed, 1);
    hmi.notify('RUSSISCH');
    assert.strictEqual(i18n.getLanguage(), 'ru');
    settings.set('uiLanguage', 'en');
    assert.strictEqual(i18n.getLanguage(), 'en');
    assert.strictEqual(i18n.t('All settings'), 'All settings');
    assert.deepStrictEqual(i18n.languageInfo(), { language: 'en', forced: 'en', hmi: 'RUSSISCH', fromHmi: 'ru', follows: true });
    settings.set('uiLanguage', 'de');
    assert.strictEqual(i18n.getLanguage(), 'ru', 'a language the package has no catalog for: as the head unit');
    settings.set('demo', 'on');
    assert.strictEqual(refreshed, 4, 'one refresh per language change, none for other settings');
    // an app without the setting: nothing
    assert.strictEqual(languages.followUiLanguage(settingsWith({}, []), ui, log), false);
    console.log('setting uiLanguage: fixed Russian / English over the head unit, auto follows it: passed');
}

function checkText() {
    const { i18n, fonts } = fresh();
    i18n.forceLanguage('ru');
    assert.strictEqual(i18n.t('50 L'), '50 л');
    assert.strictEqual(i18n.t('-20 px'), '-20 пикс.');
    assert.strictEqual(i18n.t('6500 rpm'), '6500 об/мин');
    assert.strictEqual(i18n.t('rpm'), 'rpm', 'the bare unit stays (upstream rule)');
    assert.strictEqual(i18n.t('80 %'), '80 %');
    assert.strictEqual(i18n.t('0.8 bar'), '0,8 бар');
    assert.strictEqual(i18n.t('Moscow (UTC+3)'), 'Москва (UTC+3)');
    assert.strictEqual(i18n.plural(3, 'fault', 'faults'), 'ошибки');
    // Russian stays in the family asked for when it has the letters (label, bold), else goes to the label atlas
    assert.strictEqual(fonts.get('bold', 24, 'Все настройки').family, 'bold');
    assert.strictEqual(fonts.get('label', 32, 'Все настройки').family, 'label');
    assert.strictEqual(fonts.get('num', 40, 'Скорость').family, 'label');
    assert.strictEqual(fonts.get('bold', 24, 'All settings').family, 'bold');
    const f = fonts.get('bold', 24, 'Ё');
    for (const c of 'Привет, Ёжик! «№ 5» −3') assert.ok(f.glyphs[c.codePointAt(0)], c);
    i18n.forceLanguage(null);
    assert.strictEqual(i18n.getLanguage(), 'en');
    assert.strictEqual(i18n.t('50 L'), '50 L');
    console.log('text: units, plurals, time zones; Russian keeps its font: passed');
}

(async () => {
    checkPackage();
    checkGlyphs();
    await checkFollow();
    await checkSetting();
    checkText();
})().then(() => console.log('HMI language: all passed'))
    .catch((error) => { console.error(error); process.exitCode = 1; });
