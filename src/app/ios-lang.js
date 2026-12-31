// Kaolu's language in iOS's Réglages › Kaolu Player › Langue, both ways
// (Android's KaonaLocale.kt). The Info.plist lists the 15
// languages (CFBundleLocalizations), so iOS offers the choice; the app's
// language there is UserDefaults' AppleLanguages (WidgetBridge.swift).
//
// Kaona → iOS: a new language here is written there ({ type: 'lang', set }).
// iOS → Kaona: at start the native side says the app's language
// (window.__kaonaAppLang); one other than the last one written is a choice
// made in Réglages (iOS relaunches the app): Kaona takes it. It also says
// the system's language, which « Automatique » follows (setSystemLang):
// navigator.language is the app's, pinned once AppleLanguages is written.
// With « Automatique », the app's language is removed (set: 'auto').
// Each word also says the language shown here (shown): the widgets draw in it.

import { getLang, getLangSetting, setLangSetting, setSystemLang, onLangChange, onLangSettingChange, LANGS } from './i18n.js';

const LAST_KEY = 'kaona:ios-app-lang';
const toIos = (code) => (code === 'zh' ? 'zh-Hans' : code);
const fromIos = (tag) => { const m = /^([a-z]{2})/i.exec(String(tag || '')); return m ? m[1].toLowerCase() : ''; };
const readLast = () => { try { return localStorage.getItem(LAST_KEY) || ''; } catch { return ''; } };
const writeLast = (code) => { try { localStorage.setItem(LAST_KEY, code); } catch { /* private mode */ } };

export function setupIosLang({ platform, db }) {
    if (!platform || platform.os !== 'ios' || typeof platform.updateWidget !== 'function') return;
    const send = (msg) => platform.updateWidget(msg).catch(() => {});
    const push = (code) => { writeLast(code); send({ type: 'lang', set: getLangSetting() === 'auto' ? 'auto' : toIos(code), shown: toIos(getLang()) }); };
    window.__kaonaAppLang = async (tag, system) => {
        if (system) setSystemLang(system);
        const code = fromIos(tag);
        const last = readLast();
        // Chosen in iOS's Réglages since Kaona last wrote it: Kaona follows.
        if (last && code && code !== last && LANGS.includes(code)) {
            writeLast(code);
            if (db) await db.settings.set('ui:lang', code).catch(() => {});
            setLangSetting(code);
            return;
        }
        // First start, or the same: iOS's Réglages show Kaona's language.
        if (getLang() !== code) push(getLang()); else writeLast(code);
    };
    // Chosen in iOS's Réglages: already written there, only the widgets have to hear it
    // (ask: false, no answer: it would be the language of the launch).
    onLangChange((code) => { if (code !== readLast()) push(code); else send({ type: 'lang', shown: toIos(code), ask: false }); });
    // Auto ↔ a language that is the same one: only the setting changes.
    onLangSettingChange(() => push(getLang()));
    send({ type: 'lang', shown: toIos(getLang()) });
    // The webview's own page does not bounce as a whole (WidgetBridge.swift « polish »).
    send({ type: 'polish' });
}
