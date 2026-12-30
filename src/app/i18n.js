// The interface's language, one of the 15 official languages of the Kaona suite
// (kaona-os docs/kaona-studio/SUITE.md): English (the fallback), French, Spanish,
// German, Italian, Portuguese, Dutch, Polish, Turkish, Russian, Arabic (right to
// left), Swedish, Japanese, Korean or Simplified Chinese. Every text of the
// screens is a key; `t(key, vars)` gives it in the current language, else in
// English, else in French. The French/English pairs live in src/app/strings/,
// one file per area (`key: ['Texte', 'Text']`), and the additional languages live
// in src/app/strings/{es,de,…,zh}.js, loaded on demand. A text can be a function
// of `vars` (plurals), and `{name}` in a string is replaced by `vars.name`.
//
// The setting `ui:lang` (Réglages › Langue, synced with the account) is a code
// in LANGS or 'auto'; « Automatique » follows the system's language
// (navigator.language), English when it is not among LANGS. A device that never
// chose follows the system. The setting is also kept in localStorage
// `kaona:locale` (the suite's key), read before the database opens so the first
// screen is already in the right language.

import common from './strings/common.js';
import app from './strings/app.js';
import views from './strings/views.js';
import mobile from './strings/mobile.js';
import services from './strings/services.js';
import desktop from './strings/desktop.js';
import library from './strings/library.js';
// « Partager » and the messages: their own area, with their 9 other languages beside it (strings/share.js).
import share, { SHARE_LANGS } from './strings/share.js';
// The radio, social, journal and playlists texts of 22 Nov.: their 11 languages side by side (strings/social.js).
import social, { SOCIAL_LANGS } from './strings/social.js';
// « Swipe du jour » (24 Nov.): its 11 languages side by side (strings/swipe.js).
import swipe, { SWIPE_LANGS } from './strings/swipe.js';
// « Chaînes YouTube » (25 Nov.): its 15 languages side by side (strings/ytchannels.js).
import ytchannels, { YTCH_LANGS } from './strings/ytchannels.js';
// Kaona Kit 1.0.0 interface sounds & motion labels (15 languages).
import kit, { KIT_LANGS } from './strings/kit.js';
// The Microsoft Store package's line in Réglages (15 languages).
import store, { STORE_LANGS } from './strings/store.js';
import moderation, { MOD_LANGS } from './strings/moderation.js';
// What the account's session opens on this device (15 languages).
import access, { ACCESS_LANGS } from './strings/access.js';
// The interface's look (Réglages › Apparence, 15 languages).
import look, { LOOK_LANGS } from './strings/look.js';
import { ACCOUNT_NAME } from '../config/brand.js';

export const LANGS = ['fr', 'en', 'es', 'de', 'it', 'pt', 'nl', 'pl', 'tr', 'ru', 'ar', 'sv', 'ja', 'ko', 'zh'];
export const LANG_LABELS = {
    fr: 'Français', en: 'English', es: 'Español', de: 'Deutsch',
    it: 'Italiano', pt: 'Português', nl: 'Nederlands', pl: 'Polski',
    tr: 'Türkçe', ru: 'Русский', ar: 'العربية', sv: 'Svenska',
    ja: '日本語', ko: '한국어', zh: '简体中文',
};
/** Languages written right to left (the page's `dir`). */
export const RTL_LANGS = ['ar'];
export const isRtl = (code) => RTL_LANGS.includes(code);
/** The suite's key (localStorage): the setting, a code of LANGS or 'auto'. */
export const LOCALE_KEY = 'kaona:locale';
export const AREAS = { common, app, views, mobile, services, desktop, library, share, social, swipe, ytchannels, kit, store, moderation, access, look };

function table(i) {
    const out = {};
    for (const area of Object.values(AREAS)) for (const [k, pair] of Object.entries(area)) out[k] = pair[i];
    return out;
}
export const fr = table(0);
export const en = table(1);
export const TABLES = { fr, en };

const LOADERS = {
    es: () => import('./strings/es.js'),
    de: () => import('./strings/de.js'),
    it: () => import('./strings/it.js'),
    pt: () => import('./strings/pt.js'),
    nl: () => import('./strings/nl.js'),
    pl: () => import('./strings/pl.js'),
    tr: () => import('./strings/tr.js'),
    ru: () => import('./strings/ru.js'),
    ar: () => import('./strings/ar.js'),
    sv: () => import('./strings/sv.js'),
    ja: () => import('./strings/ja.js'),
    ko: () => import('./strings/ko.js'),
    zh: () => import('./strings/zh.js'),
};
const inflight = new Map();

export async function ensureLang(code) {
    if (!code || TABLES[code] || !LOADERS[code]) return TABLES[code] || fr;
    if (!inflight.has(code)) {
        inflight.set(code, LOADERS[code]().then((m) => {
            TABLES[code] = { ...(m.default || m), ...(SHARE_LANGS[code] || {}), ...(SOCIAL_LANGS[code] || {}), ...(SWIPE_LANGS[code] || {}), ...(YTCH_LANGS[code] || {}), ...(KIT_LANGS[code] || {}), ...(STORE_LANGS[code] || {}), ...(MOD_LANGS[code] || {}), ...(ACCESS_LANGS[code] || {}), ...(LOOK_LANGS[code] || {}) };
            return TABLES[code];
        }).finally(() => inflight.delete(code)));
    }
    return inflight.get(code);
}

export async function loadAllLangs() {
    await Promise.all(Object.keys(LOADERS).map((c) => ensureLang(c)));
    return TABLES;
}

let setting = 'fr';
let lang = 'fr';
const listeners = new Set();
const settingListeners = new Set();

// The system's language when the host knows it better than navigator.language
// (Android: the web view keeps the app's language until it reloads).
let systemTag = null;

function systemLang() {
    const nav = systemTag || (typeof navigator !== 'undefined' ? navigator.language || '' : '');
    const m = /^([a-z]{2})\b/i.exec(nav);
    const code = m ? m[1].toLowerCase() : '';
    return LANGS.includes(code) ? code : 'en';
}

// A code of LANGS stays; 'auto', or anything unknown, follows the system (English when it is not among LANGS).
export const resolveLang = (value) => (LANGS.includes(value) ? value : systemLang());
const validSetting = (v) => v === 'auto' || LANGS.includes(v);

function storedLocale() {
    try { const v = localStorage.getItem(LOCALE_KEY); return validSetting(v) ? v : null; } catch { return null; }
}
function storeLocale(v) {
    try { localStorage.setItem(LOCALE_KEY, v); } catch { /* private mode, tests */ }
}

/** The language shown now: a code in LANGS. */
export const getLang = () => lang;
/** The suite's account, as it is called in the page's language. */
export const accountName = () => ACCOUNT_NAME[lang === 'fr' ? 'fr' : 'en'];
/** What Réglages says: a code in LANGS or 'auto'. */
export const getLangSetting = () => setting;

function notify() {
    for (const fn of listeners) { try { fn(lang); } catch (e) { console.error(e); } }
}

/** Applies a setting value; listeners hear of it when the language changes. */
export function setLangSetting(value) {
    const before = setting;
    setting = validSetting(value) ? value : 'auto';
    if (setting !== before) {
        storeLocale(setting);
        for (const fn of settingListeners) { try { fn(setting); } catch (e) { console.error(e); } }
    }
    const next = resolveLang(setting);
    if (typeof document !== 'undefined') {
        document.documentElement.lang = next;
        document.documentElement.dir = isRtl(next) ? 'rtl' : 'ltr';
    }
    const changed = next !== lang;
    lang = next;
    if (!TABLES[next] && LOADERS[next]) {
        ensureLang(next).then(() => { if (lang === next) notify(); }).catch((e) => console.error(e));
    }
    if (!changed) return false;
    notify();
    return true;
}

/** The system's language as the host tells it (a BCP 47 tag); « Automatique » follows it. */
export function setSystemLang(tag) {
    if (!tag || tag === systemTag) return;
    systemTag = tag;
    if (setting === 'auto') setLangSetting('auto');
}

/**
 * Reads `ui:lang` from the settings (at start, after a sync). A device with no
 * setting takes `kaona:locale` if it has one, else follows the system.
 */
export async function loadLang(db) {
    const saved = await db.settings.get('ui:lang', null);
    const raw = validSetting(saved) ? saved : (storedLocale() || 'auto');
    await ensureLang(resolveLang(raw));
    storeLocale(raw);
    return setLangSetting(raw);
}

/** Before the database: the language `kaona:locale` remembers, so the first screen is in it. */
export async function preloadLang() {
    const raw = storedLocale();
    if (!raw) return false;
    await ensureLang(resolveLang(raw)).catch(() => {});
    return setLangSetting(raw);
}

export function onLangChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

/** Réglages › Langue changed (a code or 'auto'), even when the language shown does not. */
export function onLangSettingChange(fn) {
    settingListeners.add(fn);
    return () => settingListeners.delete(fn);
}

const missing = new Set();
// « {n?titre|titres} »: the first when the number `n` is one (French counts 0 and 1,5 there too), else the second,
// which may hold {n} itself. A number already written for reading (« 1 234 » and « 1,5 » in French, « 1,000 » in English) is understood.
const PLURAL = /\{(\w+)\?([^{}|]*)\|((?:[^{}]|\{\w+\})*)\}/g;
function isOne(value) {
    const n = Number(String(value).replace(/\s/g, '').replace(/,/g, lang === 'fr' ? '.' : ''));
    return lang === 'fr' ? n < 2 : n === 1;
}

export function t(key, vars) {
    const dict = TABLES[lang] || en;
    let v = dict[key];
    if (v == null) v = en[key];
    if (v == null) v = fr[key];
    if (v == null) {
        if (!missing.has(key)) { missing.add(key); console.warn('[i18n] missing', key); }
        return key;
    }
    if (typeof v === 'function') return v(vars || {});
    return vars ? v.replace(PLURAL, (m, k, one, many) => (k in vars ? (isOne(vars[k]) ? one : many) : m)).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : v;
}

const DATE_LOCALES = {
    fr: 'fr-FR', en: 'en-GB', es: 'es-ES', de: 'de-DE', it: 'it-IT',
    pt: 'pt-PT', nl: 'nl-NL', pl: 'pl-PL', tr: 'tr-TR', ru: 'ru-RU', ar: 'ar-u-nu-latn',
    sv: 'sv-SE', ja: 'ja-JP', ko: 'ko-KR', zh: 'zh-CN',
};

/** A big number in few signs, as the language writes it: « 812,3 k », « 40 M ». */
export const compactCount = (n) => new Intl.NumberFormat(dateLocale(), { notation: 'compact', maximumFractionDigits: 1 }).format(Number(n) || 0);

/** The locale for dates and numbers (toLocaleDateString, Intl). */
export function dateLocale() {
    if (lang === 'fr') return 'fr-FR';
    const nav = typeof navigator !== 'undefined' ? navigator.language || '' : '';
    if (new RegExp('^' + lang + '\\b', 'i').test(nav)) return nav;
    return DATE_LOCALES[lang] || 'fr-FR';
}
