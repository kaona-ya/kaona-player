// Kaona Video profile (a Kaolu Account = a Jellyfin account of the network drive, kaona-api
// /v1/me/profile-prefs): its preferences, applied when a playback starts and
// nobody chose a track by hand.

import { L, dateLocale, getLang } from './i18n.js';

// Jellyfin writes languages in ISO 639-2 (B or T); a file may also carry the
// two-letter code. Each group maps to its first code.
const SYNONYMS = [
    ['fre', 'fra', 'fr'], ['eng', 'en'], ['ger', 'deu', 'de'], ['spa', 'es'], ['ita', 'it'],
    ['jpn', 'ja'], ['kor', 'ko'], ['chi', 'zho', 'zh'], ['por', 'pt'], ['rus', 'ru'],
    ['dut', 'nld', 'nl'], ['ara', 'ar'], ['hin', 'hi'], ['pol', 'pl'], ['swe', 'sv'],
    ['dan', 'da'], ['nor', 'nob', 'nno', 'no'], ['fin', 'fi'], ['tur', 'tr'], ['heb', 'he'],
    ['gre', 'ell', 'el'], ['cze', 'ces', 'cs'], ['hun', 'hu'], ['rum', 'ron', 'ro'],
    ['tha', 'th'], ['vie', 'vi'], ['ind', 'id'], ['ukr', 'uk'],
];
const CANON = new Map(SYNONYMS.flatMap((group) => group.map((code) => [code, group[0]])));

export const langKey = (code) => {
    const c = String(code || '').trim().toLowerCase();
    return CANON.get(c) || c;
};
export const sameLang = (a, b) => !!a && !!b && langKey(a) === langKey(b);

// The two-letter code of a language for short labels (FR, EN, JA); '?' when unknown.
export const langShort = (code) => {
    const key = langKey(code);
    if (!key || key === 'und') return '?';
    const group = SYNONYMS.find((g) => g[0] === key);
    return ((group && group.find((c) => c.length === 2)) || key).toUpperCase();
};

// Their names in French (for the player) and in English (as files often title their tracks).
const NAMES = [
    ['fre', 'Français', 'french'], ['eng', 'Anglais', 'english'], ['jpn', 'Japonais', 'japanese'], ['spa', 'Espagnol', 'spanish'],
    ['ger', 'Allemand', 'german'], ['ita', 'Italien', 'italian'], ['kor', 'Coréen', 'korean'], ['por', 'Portugais', 'portuguese'],
    ['chi', 'Chinois', 'chinese'], ['rus', 'Russe', 'russian'], ['dut', 'Néerlandais', 'dutch'], ['ara', 'Arabe', 'arabic'],
    ['hin', 'Hindi', 'hindi'], ['pol', 'Polonais', 'polish'], ['swe', 'Suédois', 'swedish'], ['dan', 'Danois', 'danish'],
    ['nor', 'Norvégien', 'norwegian'], ['fin', 'Finnois', 'finnish'], ['tur', 'Turc', 'turkish'], ['heb', 'Hébreu', 'hebrew'],
];

// A language's French name (« Français »); its short code when it has none here. Icon packs match on it.
export const langNameFr = (code) => {
    const n = NAMES.find((x) => x[0] === langKey(code));
    if (n) return n[1];
    const short = langShort(code);
    return short === '?' ? 'Langue inconnue' : short;
};

// The system's name for a language, in the interface's language; '' when it has none.
export const systemLangName = (tag) => {
    try {
        const name = new Intl.DisplayNames([dateLocale()], { type: 'language', languageDisplay: 'standard', fallback: 'none' }).of(tag);
        return name || '';
    } catch {
        return ''; // not a language tag, or a browser without Intl.DisplayNames
    }
};
export const capital = (text) => text.charAt(0).toLocaleUpperCase(dateLocale()) + text.slice(1);

// A language's name in the interface's language, as a label (« Français », « French », « Французский »).
export const langName = (code) => {
    const fr = langNameFr(code);
    if (getLang() === 'fr') return fr;
    const said = L(fr);
    if (said !== fr || langShort(code) === '?') return said;
    return capital(systemLangName(langShort(code).toLowerCase())) || fr;
};

// The same name inside a sentence, with the capital its language wants: « anglais », « английский », « Englisch ».
export const langInText = (code) => {
    if (getLang() === 'fr' || langShort(code) === '?') return langName(code).toLowerCase();
    return systemLangName(langShort(code).toLowerCase()) || langName(code);
};

// The language a title names and nothing else (« English », « Français », « fre »), else ''.
export const langOfName = (text) => {
    const t = String(text || '').trim().toLowerCase();
    const n = NAMES.find((x) => x[1].toLowerCase() === t || x[2] === t);
    return n ? n[0] : CANON.get(t) || '';
};

// A track as the player lists it: its language, then its own title when that says
// more (« VFF », « Commentaire du réalisateur ») than the language, or Jellyfin's long
// « French - Dolby Digital - 5.1 - Default ».
export function trackName({ lang = '', title = '', forced = false } = {}) {
    const own = String(title || '').trim();
    const known = langKey(lang) && langKey(lang) !== 'und' ? lang : langOfName(own) || lang;
    const extra = own && !own.includes(' - ') && !langOfName(own) ? own : '';
    return [langName(known), extra, forced ? L('forcés') : ''].filter(Boolean).join(' · ');
}

export const DEFAULT_PROFILE_PREFS = {
    audioLang: '',
    subtitleLang: '',
    forcedOnly: false,
    blackBars: 'original',
    dolbyVision: true,
    hdr10Plus: true,
    hdrPriority: 'dv',
};

// What "Mon profil" offers: the ISO 639-2 code Jellyfin uses, and its name.
export const PROFILE_LANGUAGES = [
    ['fre', 'Français'],
    ['eng', 'Anglais'],
    ['jpn', 'Japonais'],
    ['spa', 'Espagnol'],
    ['ger', 'Allemand'],
    ['ita', 'Italien'],
    ['kor', 'Coréen'],
    ['por', 'Portugais'],
    ['chi', 'Chinois'],
];

export const BLACK_BARS_MODES = [
    ['original', 'Format original'],
    ['auto', 'Automatique (suit les changements de format)'],
    ['crop', 'Sans barres (recadré au format le plus large)'],
];

// The HDR metadata kept when a file has both and both are wanted.
export const HDR_PRIORITIES = [
    ['dv', 'Dolby Vision'],
    ['hdr10plus', 'HDR10+'],
];

export function normalizeProfilePrefs(p) {
    const src = p && typeof p === 'object' ? p : {};
    return {
        audioLang: String(src.audioLang || ''),
        subtitleLang: String(src.subtitleLang || ''),
        forcedOnly: !!src.forcedOnly,
        blackBars: BLACK_BARS_MODES.some(([id]) => id === src.blackBars) ? src.blackBars : 'original',
        dolbyVision: src.dolbyVision !== false,
        hdr10Plus: src.hdr10Plus !== false,
        hdrPriority: HDR_PRIORITIES.some(([id]) => id === src.hdrPriority) ? src.hdrPriority : 'dv',
    };
}

/**
 * The HDR metadata the player keeps from a file, as mpv's format filter takes
 * it: { dolbyVision, hdr10Plus }, false to strip it. From the profile's
 * choices and what Jellyfin says of the file (inspectMediaStreams:
 * isDolbyVision, dvStrippable, hasHdr10Plus). A Dolby Vision the picture
 * cannot stand without (profile 5, or not known) always stays; when a file
 * has both and both are wanted, the priority keeps one. Metadata a file does
 * not have is never stripped: no filter for it.
 */
export function hdrMetadataToKeep(prefs = null, file = {}) {
    const p = normalizeProfilePrefs(prefs);
    const hasDv = !!file.isDolbyVision;
    const hasPlus = !!file.hasHdr10Plus;
    let dolbyVision = !hasDv || p.dolbyVision || !file.dvStrippable;
    let hdr10Plus = !hasPlus || p.hdr10Plus;
    if (hasDv && hasPlus && dolbyVision && hdr10Plus) {
        if (p.hdrPriority === 'hdr10plus' && file.dvStrippable) dolbyVision = false;
        else hdr10Plus = false;
    }
    return { dolbyVision, hdr10Plus };
}

const asksSomething = (p) => !!p && (!!p.audioLang || !!p.subtitleLang || !!p.forcedOnly);

/**
 * Picks an item's audio and subtitle tracks from the profile's preferences.
 * Returns null when the profile asks for nothing (the file's own defaults
 * stay), else { aid, sid } as playJellyfinItem takes them: mpv ids, 'auto',
 * 'no', or `ext:<index>` for an external subtitle.
 *
 * Subtitles: forcedOnly → the forced ones (lines in another language), in the
 * chosen language or else the audio's; a language → full subtitles in it,
 * except when the audio is already in it (its forced subtitles then, if any).
 */
export function pickTracksForProfile(audioTracks = [], subtitleTracks = [], prefs = null) {
    if (!asksSomething(prefs)) return null;
    const audios = Array.isArray(audioTracks) ? audioTracks : [];
    const subs = Array.isArray(subtitleTracks) ? subtitleTracks : [];

    // Audio: the preferred language (its default track first), else the file's default.
    const inLang = prefs.audioLang ? audios.filter((a) => sameLang(a.lang, prefs.audioLang)) : [];
    const audio = inLang.find((a) => a.isDefault) || inLang[0] || audios.find((a) => a.isDefault) || audios[0] || null;
    const aid = audio && audio.mpvAid != null ? String(audio.mpvAid) : 'auto';
    const heard = audio ? audio.lang : '';

    const sidOf = (s) => {
        if (s.isExternal) return s.externalUrl ? `ext:${subs.indexOf(s)}` : null;
        return s.mpvSid != null ? String(s.mpvSid) : null;
    };
    // Official subtitles before Whisper's, the file's default, embedded before external.
    const score = (s) => (s.isAiWhisper ? 0 : 4) + (s.isDefault ? 2 : 0) + (s.isExternal ? 0 : 1);
    const best = (list) => list.filter((s) => sidOf(s) !== null).sort((a, b) => score(b) - score(a))[0] || null;
    const forcedIn = (lang) => best(subs.filter((s) => s.isForced && sameLang(s.lang, lang)));

    let sub = null;
    if (prefs.forcedOnly) {
        sub = forcedIn(prefs.subtitleLang || heard);
    } else if (prefs.subtitleLang) {
        // subAsked: these subtitles were chosen in the previous episode, even in the language that is heard.
        sub = sameLang(heard, prefs.subtitleLang) && !prefs.subAsked
            ? forcedIn(prefs.subtitleLang)
            : best(subs.filter((s) => !s.isForced && sameLang(s.lang, prefs.subtitleLang))) || forcedIn(prefs.subtitleLang);
    }
    return { aid, sid: sub ? sidOf(sub) : 'no' };
}
