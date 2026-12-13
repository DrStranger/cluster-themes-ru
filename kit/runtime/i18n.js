'use strict';
// Local display translation only. Never use this on signal names, IDs or stored settings.
//
// The language: a fixed-language package draws its own (locale.json "language"). A default (en) package built with
// the catalogs of kit/localization/hmi-locales carries them in locale.json "hmiStrings" and follows the head unit's
// display language (setHmiLanguage, from hmi-language.js; English when the head unit's language has no catalog).
// forceLanguage(tag) fixes one language over that (an app's "uiLanguage" setting, hmi-language.js
// followUiLanguage); forceLanguage(null) follows again. t(), plural() and getLanguage() read the current one.
const locale = require('./locale.json');
const BASE = locale.language || 'en';
let dict = locale.strings || {};
let language = BASE;
let hmiTag = null;          // the language the head unit's display language maps to (null: none heard yet)
let hmiValue = null;        // the head unit's own name of it, as HMIContext gave it (RUSSISCH)
let forced = null;          // forceLanguage()
let localizedValues, folded, pattern;
const cache = new Map();
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function index() {
    localizedValues = new Set(Object.keys(dict).map((k) => dict[k]));
    folded = Object.create(null);
    Object.keys(dict).forEach((key) => { folded[key.toLowerCase()] = dict[key]; });
    const phrases = Object.keys(dict).filter((s) => s.length >= 4 && s.indexOf('|') < 0).sort((a, b) => b.length - a.length);
    pattern = phrases.length ? new RegExp('(^|[^A-Za-z0-9_./])(' + phrases.map(escape).join('|') + ')(?=$|[^A-Za-z0-9_./])', 'gi') : null;
    cache.clear();
}
index();
/** The words of language tag, or null when this package has no catalog for it. */
function catalog(tag) {
    if (tag === 'en') return (locale.hmiStrings && locale.hmiStrings.en) || (BASE === 'en' && locale.strings) || {};
    if (locale.hmiStrings) return has(locale.hmiStrings, tag) ? locale.hmiStrings[tag] : null;
    if (tag === BASE) return locale.strings || {};
    // the kit's source tree (tests, the bench): the catalogs beside this file
    if (!/^[a-z]{2}(-[A-Z]{2})?$/.test(String(tag))) return null;
    try { return require('./locales/' + tag + '.json'); } catch (e) { return null; }
}
/** Switch to the language that applies now; true when it changed. */
function apply() {
    const want = forced || hmiTag || BASE;
    if (want === language) return false;
    const words = catalog(want);
    if (!words) return false;
    language = want;
    dict = words;
    index();
    return true;
}
function getLanguage() { return language; }
/** The head unit's display language (HMIContext.currentDisplayLanguage, e.g. RUSSISCH); true when the language changed. */
function setHmiLanguage(value) {
    if (!locale.hmiStrings) return false;
    hmiValue = value == null ? null : String(value);
    const mapped = locale.hmiLanguages && has(locale.hmiLanguages, value) ? locale.hmiLanguages[value] : null;
    hmiTag = mapped && has(locale.hmiStrings, mapped) ? mapped : 'en';
    return apply();
}
/** One language whatever the head unit shows ('ru', 'en'); null or 'auto': follow it again. true when the language changed. */
function forceLanguage(tag) {
    forced = tag && tag !== 'auto' && catalog(tag) ? String(tag) : null;
    return apply();
}
/**
 * For a diagnostics line: { language: the one drawn, forced: forceLanguage()'s or null, hmi: the head unit's value
 * (RUSSISCH) or null, fromHmi: the language that maps to (en without a catalog) or null, follows: the package
 * follows the head unit }
 */
function languageInfo() { return { language, forced, hmi: hmiValue, fromHmi: hmiTag, follows: !!locale.hmiStrings }; }
// Plural forms live in the locale catalogs: "fault|faults<TAB>ошибка|ошибки|ошибок".
// The key is the English text for 1 and for many, exactly as English shows it (both the same
// when English does not change, e.g. "items|items"). Without a row the English form is returned
// and the drawn line goes through t() as before, so catalogs without plural rows (zh-CN) render unchanged.
// The rule picks the form index; Node 8 on the car has no Intl.PluralRules.
const PLURAL_RULES = {
    en: (n) => (n === 1 ? 0 : 1),
    ru: (n) => { // one | few | many
        const mod100 = Math.abs(n) % 100, mod10 = mod100 % 10;
        if (mod100 >= 11 && mod100 <= 14) return 2;
        if (mod10 === 1) return 0;
        return mod10 >= 2 && mod10 <= 4 ? 1 : 2;
    },
    'zh-CN': () => 0,
};
function plural(n, one, other, lang) {
    const key = one + '|' + other, lng = lang || language;
    const translated = lng !== 'en' && has(dict, key) && (!lang || lang === language);
    if (!translated) return n === 1 ? one : other;
    const forms = dict[key].split('|'), rule = PLURAL_RULES[lng] || PLURAL_RULES.en;
    return forms[Math.min(rule(n), forms.length - 1)];
}
// "50 L", "-20 px": a number and a unit the catalog translates (kit/tools/localize.py text() does the same for the
// HMI's own lists)
const NUMBER_UNIT = /^(\s*[-+]?\d+(?:[.,]\d+)?\s)(\S+)(\s*)$/;
function t(value) {
    const s = String(value == null ? '' : value);
    if (language === 'en') return s;
    if (!/[A-Za-z]/.test(s)) return s; // numeric telemetry / already translated labels: hot path
    if (s.trim() === 'rpm') return s; // preserve the physical unit; uppercase RPM headings may translate
    if (cache.has(s)) return cache.get(s);
    const key = s.trim();
    if (localizedValues.has(key)) return s;
    let out, unit;
    if (has(dict, key)) {
        out = s.slice(0, s.indexOf(key)) + dict[key] + s.slice(s.indexOf(key) + key.length);
    } else if (folded[key.toLowerCase()] !== undefined) {
        out = s.slice(0, s.indexOf(key)) + folded[key.toLowerCase()] + s.slice(s.indexOf(key) + key.length);
    } else if ((unit = NUMBER_UNIT.exec(s)) && has(dict, unit[2])) {
        out = unit[1] + dict[unit[2]] + unit[3];
    } else {
        // Short words need context: "min 70" is a minimum, "12 min" is minutes.
        out = language === 'zh-CN' ? s.replace(/\bmin(?=\s+-?\d)/g, '最小').replace(/\bmax(?=\s+-?\d)/g, '最大')
            .replace(/\bAVG(?=\s+[+-]?\d)/g, '平均').replace(/\bACC\b/g, '加速') :
            language === 'ru' ? s.replace(/\bmin(?=\s+-?\d)/g, 'мин.').replace(/\bmax(?=\s+-?\d)/g, 'макс.')
                .replace(/\bAVG(?=\s+[+-]?\d)/g, 'СРЕД.').replace(/\bACC\b/g, 'РАЗГОН') : s;
        if (pattern) out = out.replace(pattern, (_, before, word) => before + (has(dict, word) ? dict[word] : folded[word.toLowerCase()]));
    }
    if (cache.size >= 2048) cache.clear();
    cache.set(s, out);
    return out;
}
module.exports = {
    t, plural, PLURAL_RULES, get dict() { return dict; }, getLanguage, setHmiLanguage, forceLanguage, languageInfo,
    followsHmi: !!locale.hmiStrings,
};
