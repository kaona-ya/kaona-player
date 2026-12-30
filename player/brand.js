// The brand, written here and nowhere else in the code: the names a person reads are made from it. The words of the
// 15 languages (strings/) and the files Tauri, Xcode and Android read bear it as text: scripts/check-brand.mjs
// compares them with this file. The page takes it through src/config/brand.js;
// video/src/app/brand.js is the same file, for the Video package.
//
// What the installed copies hang on is not here and does not follow the brand: the identifiers, the storage keys, the
// update channel, the names sent to the servers (CLAUDE.md, « Identifiants stables »).

export const BRAND = 'Kaolu';
export const SUITE_NAME = `${BRAND} Suite`;
// The sign-in (« Se connecter avec Kaolu ID », "Sign in with Kaolu ID"), and the account it opens.
export const ID_NAME = `${BRAND} ID`;
export const ACCOUNT_NAME = Object.freeze({ fr: `Compte ${BRAND}`, en: `${BRAND} Account` });

/** The apps of the suite. */
export const APP_NAME = Object.freeze({
    player: `${BRAND} Player`, voice: `${BRAND} Voice`, lab: `${BRAND} Lab`, cam: `${BRAND} Cam`,
    files: `${BRAND} Files`, clip: `${BRAND} Clip`, wheel: `${BRAND} Wheel`,
});
/** This app. */
export const PLAYER_NAME = APP_NAME.player;

/** What the brand was called before, the latest first: a device or a link may still say it. */
export const FORMER_BRANDS = Object.freeze(['Kao', 'Kaona']);

/** The schemes of the app's links: its own, then the older ones, which links already sent still use. */
export const LINK_SCHEMES = Object.freeze(['kaoluplayer', 'kaoplayer', 'kaonaplayer', 'kaona']);

const LEADING_BRAND = new RegExp(`^(?:${[BRAND, ...FORMER_BRANDS].join('|')})\\s+`, 'i');
/** A device's name without the brand in front (« Kaona mobile · iOS » → « mobile · iOS »). */
export const withoutBrand = (name) => String(name || '').replace(LEADING_BRAND, '');

// The words that followed a former brand in a device's name, and the app each one is today.
const FORMER_WORDS = Object.freeze({
    player: /Player|bureau|mobile/, voice: /Speak|Speech|Flow/, lab: /Lab|Frame|Darkroom/, cam: /Lens/,
    files: /Files|PDF/, clip: /Clip|Capture/, wheel: /Wheel/,
});
const FORMER = `^(?:${FORMER_BRANDS.join('|')}) `;
// The two apps of before, each on its own, keep their names: a session to sign out must say which app it is.
const OWN_NAME = /^Kaona (?:Vid[eé]o|Music)(?![\p{L}\p{N}])/u;
const END = '(?![\\p{L}\\p{N}])';
const FORMER_NAMES = [
    [new RegExp(`${FORMER}web${END}`, 'u'), `${PLAYER_NAME} (web)`],
    [new RegExp(`${FORMER}Studio${END}`, 'u'), SUITE_NAME],
    ...Object.entries(FORMER_WORDS).map(([app, words]) => [new RegExp(`${FORMER}(?:${words.source})${END}`, 'u'), APP_NAME[app]]),
    [new RegExp(FORMER, 'u'), `${BRAND} `],
];
/** A device's name as shown: the server keeps the name the device gave, maybe under a former brand (« Kaona bureau · Windows » reads « Kaolu Player · Windows »). */
export function todaysName(name) {
    const s = String(name || '');
    if (OWN_NAME.test(s)) return s;
    const found = FORMER_NAMES.find(([re]) => re.test(s));
    return found ? s.replace(found[0], () => found[1]) : s;
}

/** The interface sounds' texts, a file of the kit every app shares as it is: « Kaona {app} » in it reads « Kaolu {app} ». */
export function brandSoundTexts(sounds) {
    const kit = sounds && sounds.textes;
    if (typeof kit !== 'function' || kit.branded) return;
    sounds.textes = Object.assign((lang) => {
        const texts = kit(lang);
        return { ...texts, own: String(texts.own || '').replace('Kaona {app}', `${BRAND} {app}`) };
    }, kit, { branded: true });
}
