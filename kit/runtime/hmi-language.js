'use strict';
/**
 * hmi-language.js - which language the app draws in (kit/runtime/i18n.js):
 *
 *   followDisplayLanguage(builders, ui, log)  the head unit's display language, HMIContext.currentDisplayLanguage
 *                                             (instance HMI_CID), at start and on each change. Only in a package
 *                                             that carries other catalogs (i18n followsHmi: kit/tools/build.py puts
 *                                             them in the default package with kit/localization/hmi-locales/).
 *   followUiLanguage(settings, ui, log)       an app's own setting "uiLanguage" (auto | ru | en | ...): a fixed
 *                                             language over the head unit's, auto follows it. Only for an app with
 *                                             that setting in app.json.
 *
 * On a change ui.refreshLanguage() writes the HMI's text cells again and redraws the kit's screen (display.js
 * refreshLanguage: ctx.onLayout tells the app). From the upstream MGU App Kit (d54fb2c), the setting added.
 */
const { getLanguage, setHmiLanguage, forceLanguage, languageInfo } = require('./i18n');

const INTERFACE = 'de.bmw.infotainment.hmi.hmicontext.HMIContext';
const SETTING = 'uiLanguage';

// A notification arriving during the initial read is newer than the getter response.
async function watchDisplayLanguage(builders, onLanguage) {
    const proxy = await builders.buildTypedProxy(INTERFACE, 'HMI_CID');
    await proxy.init();
    await proxy.waitUntilAvailable();
    let notified = false;
    await proxy.currentDisplayLanguage.subscribe((value) => {
        notified = true;
        onLanguage(value);
    });
    const value = await proxy.currentDisplayLanguage.getValue();
    if (!notified) onLanguage(value);
}

function refresh(ui, log) {
    let done;
    try { done = ui.refreshLanguage(); } catch (error) { done = Promise.reject(error); }
    Promise.resolve(done).catch((error) => log.warn('refresh display language: ' + error));
}

function followDisplayLanguage(builders, ui, log) {
    if (!builders || typeof builders.buildTypedProxy !== 'function') return Promise.reject(new Error('this SDK has no someipBuilders'));
    return watchDisplayLanguage(builders, (value) => {
        const changed = setHmiLanguage(value);
        const info = languageInfo();
        log.info('HMI display language ' + value + ' -> ' + info.fromHmi + (info.forced ? ' (drawn in ' + info.forced + ': setting ' + SETTING + ')' : ''));
        if (changed) refresh(ui, log);
    });
}

/** false: the app has no such setting (nothing changes). */
function followUiLanguage(settings, ui, log) {
    if (!settings || typeof settings.item !== 'function' || !settings.item(SETTING)) return false;
    const apply = (later) => {
        const value = settings.get(SETTING);
        const changed = forceLanguage(value === 'auto' ? null : value);
        if (later || value !== 'auto') log.info('setting ' + SETTING + ' ' + value + ' -> ' + getLanguage());
        if (changed && later) refresh(ui, log);
    };
    apply(false);       // at start, before anything is written or drawn
    settings.onChange((key) => { if (key === SETTING) apply(true); });
    return true;
}

module.exports = { followDisplayLanguage, followUiLanguage, INTERFACE, SETTING };
