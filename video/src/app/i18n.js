// La langue de l'interface de Kaona Video, l'une des 15 langues officielles de la suite Kaona
// (kaona-os docs/kaona-studio/SUITE.md §4) : anglais (repli), français, espagnol, allemand, italien,
// portugais, néerlandais, polonais, turc, russe, arabe (de droite à gauche), suédois, japonais,
// coréen et chinois simplifié. Mêmes codes, mêmes noms et même clé `kaona:locale` que Kaona Player
// (kaona-player src/app/i18n.js).
//
// Kaona Video est écrit en français : la clé d'une phrase est la phrase française elle-même,
// `L('Accueil')`, ce qui permet de traduire l'interface écran par écran sans tout renommer. Les
// autres langues vivent dans src/app/strings/<code>.js (`'Accueil': 'Home'`), chargées à la
// demande. Une phrase absente d'une langue retombe sur l'anglais, puis sur le français. `{nom}`
// dans une phrase est remplacé par `vars.nom`.
//
// La langue choisie :
//   1. dans Kaona Player, celle de l'app (window.parent.kaonaPlayer.language, et l'événement
//      `kaona:shell-lang` quand Réglages › Langue change) ;
//   2. sinon `kaona:locale` (localStorage, la clé de la suite) quand c'est un code de LANGS ;
//   3. sinon la langue du système (navigator.language) ;
//   4. sinon l'anglais.
// Tant que startLang() n'a pas été appelé (tests de node), tout reste en français.

export const LANGS = ['fr', 'en', 'es', 'de', 'it', 'pt', 'nl', 'pl', 'tr', 'ru', 'ar', 'sv', 'ja', 'ko', 'zh'];
export const LANG_LABELS = {
    fr: 'Français', en: 'English', es: 'Español', de: 'Deutsch',
    it: 'Italiano', pt: 'Português', nl: 'Nederlands', pl: 'Polski',
    tr: 'Türkçe', ru: 'Русский', ar: 'العربية', sv: 'Svenska',
    ja: '日本語', ko: '한국어', zh: '简体中文',
};
/** Les langues écrites de droite à gauche (le `dir` de la page). */
export const RTL_LANGS = ['ar'];
export const isRtl = (code) => RTL_LANGS.includes(code);
/** La clé de la suite (localStorage). */
export const LOCALE_KEY = 'kaona:locale';

const LOADERS = {
    en: () => import('./strings/en.js'),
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
export const TABLES = {};
const inflight = new Map();

export async function ensureLang(code) {
    if (!code || code === 'fr' || TABLES[code] || !LOADERS[code]) return TABLES[code] || null;
    if (!inflight.has(code)) {
        inflight.set(
            code,
            LOADERS[code]()
                .then((m) => (TABLES[code] = m.default || m))
                .finally(() => inflight.delete(code))
        );
    }
    return inflight.get(code);
}

export async function loadAllLangs() {
    await Promise.all(Object.keys(LOADERS).map((c) => ensureLang(c)));
    return TABLES;
}

const codeOf = (tag) => {
    const m = /^([a-z]{2})\b/i.exec(String(tag || ''));
    const code = m ? m[1].toLowerCase() : '';
    return LANGS.includes(code) ? code : null;
};

/** La langue que Kaona Player montre, quand Kaona Video tourne dans son cadre (même origine). */
function playerLang() {
    try {
        if (typeof window === 'undefined' || window.parent === window) return null;
        const p = window.parent.kaonaPlayer;
        return codeOf(p && p.language);
    } catch {
        return null; // une autre origine : pas Kaona Player
    }
}

function storedLang() {
    try {
        return codeOf(localStorage.getItem(LOCALE_KEY));
    } catch {
        return null;
    }
}

/** La langue retenue au démarrage, sans rien charger (voir l'en-tête). */
export function pickLang() {
    return playerLang() || storedLang() || codeOf(typeof navigator !== 'undefined' ? navigator.language : '') || 'en';
}

let lang = 'fr';
const listeners = new Set();

/** La langue montrée : un code de LANGS. */
export const getLang = () => lang;

function applyDom() {
    if (typeof document === 'undefined' || !document.documentElement) return;
    document.documentElement.lang = lang;
    document.documentElement.dir = isRtl(lang) ? 'rtl' : 'ltr';
}

/** Passe à une langue (chargée d'abord) ; les écouteurs l'apprennent si elle change. */
export async function setLang(code) {
    const next = codeOf(code) || 'en';
    // L'anglais aussi : le repli d'une phrase qu'une langue n'a pas encore.
    await Promise.all([ensureLang(next), next === 'fr' ? null : ensureLang('en')]).catch((e) => console.error(e));
    if (next === lang) {
        applyDom();
        return false;
    }
    lang = next;
    applyDom();
    for (const fn of listeners) {
        try {
            fn(lang);
        } catch (e) {
            console.error(e);
        }
    }
    return true;
}

/** Au démarrage (main.js), avant le premier écran ; suit ensuite Kaona Player. */
export async function startLang() {
    await setLang(pickLang());
    if (typeof window !== 'undefined' && window.addEventListener) {
        window.addEventListener('kaona:shell-lang', (e) => {
            const code = codeOf(e && e.detail && e.detail.lang) || playerLang();
            if (code) setLang(code);
        });
    }
    return lang;
}

export function onLangChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);

// Dans Kaona Player, son cadre (kaona-player player/frame-boot.js) reconnaît encore quelques éléments de
// Kaona Video à leur texte français : il masque dans Réglages ce que « Général » montre déjà (L’interface,
// Thème, Couleur d’accent, Couleurs vivantes, Intensité de l’Affiche vivante). Ces phrases-là restent en
// français dans Kaona Player (elles y sont masquées) tant que frame-boot.js ne les reconnaît pas autrement.
// Rien de visible ici : « Recherche » et « Découvrir », onglets de la barre, se traduisent.
const PLAYER_KEEPS_FRENCH = new Set([
    'L’interface',
    'Thème',
    'Couleur d’accent',
    'Couleurs vivantes (le fond et les cartes prennent la couleur de l’affiche)',
    'Intensité de l’Affiche vivante ({n} %)',
]);
function inPlayer() {
    try {
        return typeof window !== 'undefined' && window.parent !== window && !!window.parent.kaonaPlayer;
    } catch {
        return false; // une autre origine
    }
}

/** La phrase française `fr` dans la langue montrée (repli : anglais, puis français). */
export function L(fr, vars) {
    if (lang === 'fr' || (PLAYER_KEEPS_FRENCH.has(fr) && inPlayer())) return fill(fr, vars);
    const v = (TABLES[lang] && TABLES[lang][fr]) || (TABLES.en && TABLES.en[fr]) || fr;
    return fill(v, vars);
}

// Le texte affiché ramené à sa phrase française, là où le code relit l'écran pour en faire une donnée
// (l'identité d'une rubrique de l'accueil, home-rows-hide.js) : la même dans toutes les langues.
const reverse = new Map();
export function frOf(text) {
    const t = String(text == null ? '' : text).trim();
    if (lang === 'fr' || !t) return t;
    const dict = TABLES[lang];
    if (!dict) return t;
    let map = reverse.get(lang);
    if (!map) {
        map = new Map();
        for (const [k, v] of Object.entries(dict)) if (!map.has(v)) map.set(v, k);
        reverse.set(lang, map);
    }
    return map.get(t) || t;
}

const DATE_LOCALES = {
    fr: 'fr-FR', en: 'en-GB', es: 'es-ES', de: 'de-DE', it: 'it-IT',
    pt: 'pt-PT', nl: 'nl-NL', pl: 'pl-PL', tr: 'tr-TR', ru: 'ru-RU', ar: 'ar-u-nu-latn',
    sv: 'sv-SE', ja: 'ja-JP', ko: 'ko-KR', zh: 'zh-CN',
};
/** La locale des dates et des nombres (Intl). */
export const dateLocale = () => DATE_LOCALES[lang] || 'fr-FR';
