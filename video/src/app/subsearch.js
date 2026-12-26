// Chercher une réplique dans les sous-titres du film et y sauter (menu Sous-titres du lecteur, Lucas, 13 nov.).
// Ici : ce qui se décide sans la page ni le serveur. Le texte d'une piste arrive déjà découpé en répliques
// ({ start, end, text }, parseSubtitleTextToCues) ; on le prépare une fois par film (prepareCues), puis chaque
// frappe cherche dedans (searchCues). Sans accents ni majuscules : « ecole » trouve « l’École », « soeur »
// trouve « sœur ». Les sous-titres en images (PGS des Blu-ray, VobSub) n'ont pas de texte : pas de recherche.
// Tests : scripts/check-lecteur.mjs.

import { L } from './i18n.js';
import { isImageSubtitle } from './offline.js';
import { sameLang } from './profile.js';

const LIGATURES = { œ: 'oe', æ: 'ae', ß: 'ss', ø: 'o', đ: 'd', ł: 'l' };
const ENTITIES = { amp: '&', lt: '<', gt: '>', nbsp: ' ', quot: '"', apos: "'", lrm: '', rlm: '' };

// Un caractère tel qu'on le compare : minuscule, sans accent ; tout ce qui n'est ni lettre ni chiffre vaut un blanc.
function foldChar(ch) {
    const low = ch.toLowerCase();
    if (LIGATURES[low]) return LIGATURES[low];
    const base = low.normalize('NFD').replace(/[̀-ͯ]/g, '');
    return /^[\p{L}\p{N}]+$/u.test(base) ? base : ' ';
}

/** Le texte tel qu'on le compare : « L’École, c’est ÇA ! » → « l ecole  c est ca  ». Même longueur de mots, blancs gardés. */
export function foldText(text) {
    let out = '';
    for (const ch of String(text || '')) out += foldChar(ch);
    return out;
}

/** Les mots cherchés : « L'école  » → ['l', 'ecole']. */
export function queryWords(query) {
    return foldText(query).split(/\s+/).filter(Boolean);
}

/** Une réplique en une ligne lisible : entités du WebVTT, balises et positions ASS retirées, retours à la ligne en espaces. */
export function cleanCueText(text) {
    return String(text || '')
        .replace(/<[^>]*>/g, '')
        .replace(/\{\\[^}]*\}/g, '')
        .replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, name) => {
            if (name[0] === '#') {
                const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
                return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : all;
            }
            const known = ENTITIES[name.toLowerCase()];
            return known == null ? all : known;
        })
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Les répliques d'une piste prêtes pour la recherche : dans l'ordre du film, nettoyées, sans doublon (une
 * conversion ASS → WebVTT répète parfois la même ligne au même instant), avec leur forme comparée et, pour
 * chaque caractère de celle-ci, sa place dans le texte lisible (les passages trouvés s'y surlignent).
 */
export function prepareCues(cues) {
    const out = [];
    const seen = new Set();
    const list = (Array.isArray(cues) ? cues : [])
        .map((c) => ({ start: Number(c && c.start) || 0, end: Number(c && c.end) || 0, text: cleanCueText(c && c.text) }))
        .filter((c) => c.text && c.end > c.start)
        .sort((a, b) => a.start - b.start);
    for (const c of list) {
        const key = `${Math.round(c.start * 10)}|${c.text}`;
        if (seen.has(key)) continue;
        seen.add(key);
        let folded = '';
        const at = [];
        let i = 0;
        for (const ch of c.text) {
            const f = foldChar(ch);
            for (let k = 0; k < f.length; k++) at.push(i);
            folded += f;
            i += ch.length;
        }
        out.push({ ...c, folded, at });
    }
    return out;
}

// Les débuts de mot de `folded` où commence `word` : « gare » trouve « gare » et « garer », pas « bagarre ».
// Une lettre seule (le « l » de « l'école ») ne vaut que pour elle-même, pas pour tous les mots en « l ».
function wordStarts(folded, word) {
    const found = [];
    let from = 0;
    for (;;) {
        const i = folded.indexOf(word, from);
        if (i < 0) break;
        const end = i + word.length;
        if ((i === 0 || folded[i - 1] === ' ') && (word.length > 1 || end >= folded.length || folded[end] === ' ')) found.push(i);
        from = i + 1;
    }
    return found;
}

// Le texte découpé en morceaux, ceux trouvés marqués : [{ t: 'Ma ', hit: false }, { t: 'sœur', hit: true }, …].
function highlight(cue, words) {
    const marks = new Array(cue.text.length).fill(false);
    for (const w of words) {
        for (const i of wordStarts(cue.folded, w)) {
            const from = cue.at[i];
            const last = cue.at[i + w.length - 1];
            // Le dernier caractère comparé peut venir d'une lettre double (œ) ou d'une paire UTF-16 : jusqu'au suivant.
            let to = last + 1;
            for (let k = i + w.length; k < cue.at.length; k++) {
                if (cue.at[k] !== last) {
                    to = cue.at[k];
                    break;
                }
                if (k === cue.at.length - 1) to = cue.text.length;
            }
            if (i + w.length >= cue.at.length) to = cue.text.length;
            for (let p = from; p < to; p++) marks[p] = true;
        }
    }
    const parts = [];
    for (let p = 0; p < cue.text.length; p++) {
        const hit = marks[p];
        if (parts.length && parts[parts.length - 1].hit === hit) parts[parts.length - 1].t += cue.text[p];
        else parts.push({ t: cue.text[p], hit });
    }
    return parts;
}

/**
 * Les répliques qui contiennent tous les mots cherchés (chacun au début d'un mot), dans l'ordre du film.
 * Une phrase coupée sur deux répliques qui se suivent (moins de 3 s d'écart) est trouvée aussi : c'est la
 * première des deux qui est rendue. Rend { total, hits } : `hits` s'arrête à `limit`, `total` compte tout.
 * Chaque résultat : { index, start, end, text, parts, before, after } (`before` et `after` : la réplique
 * d'avant et celle d'après quand elles sont proches, pour reconnaître la scène).
 */
export function searchCues(prepared, query, { limit = 60, contextGap = 8 } = {}) {
    const words = queryWords(query);
    const list = Array.isArray(prepared) ? prepared : [];
    if (!words.length || words.join('').length < 2) return { total: 0, hits: [], words };
    const has = (folded, w) => wordStarts(folded, w).length > 0;
    const hits = [];
    let total = 0;
    let skip = -1;
    for (let i = 0; i < list.length; i++) {
        const c = list[i];
        let ok = words.every((w) => has(c.folded, w));
        let pair = false;
        if (!ok && words.length > 1 && i > skip && i + 1 < list.length && list[i + 1].start - c.end < 3 && words.some((w) => has(c.folded, w))) {
            const next = list[i + 1];
            // Pas si la suivante les contient tous à elle seule : c'est elle le résultat.
            if (!words.every((w) => has(next.folded, w)) && words.every((w) => has(c.folded, w) || has(next.folded, w))) {
                ok = true;
                pair = true;
            }
        }
        if (!ok) continue;
        if (pair) skip = i + 1;
        total += 1;
        if (hits.length >= limit) continue;
        const prev = list[i - 1];
        const next = list[i + 1];
        hits.push({
            index: i,
            start: c.start,
            end: c.end,
            text: c.text,
            parts: highlight(c, words),
            before: prev && c.start - prev.end <= contextGap ? prev.text : '',
            after: next && next.start - c.end <= contextGap ? next.text : '',
            afterParts: pair ? highlight(next, words) : null,
        });
    }
    return { total, hits, words };
}

/** Où sauter pour entendre la réplique : un peu avant son début (1,5 s), jamais avant le début du film. */
export function seekForCue(cue, lead = 1.5) {
    return Math.max(0, (Number(cue && cue.start) || 0) - lead);
}

/** Les pistes d'un film, celles qu'on peut chercher (du texte) et les autres (des images). */
export function searchableTracks(tracks) {
    const list = Array.isArray(tracks) ? tracks : [];
    return { text: list.filter((t) => !isImageSubtitle(t)), image: list.filter((t) => isImageSubtitle(t)) };
}

/**
 * La piste où chercher d'abord : celle qui est à l'écran si c'est du texte ; sinon une piste complète (pas
 * les sous-titres forcés, qui ne portent que quelques lignes) dans une des langues voulues, puis la première
 * piste complète, puis la première tout court. `shown` : la piste affichée (ou null).
 */
export function defaultSearchTrack(tracks, shown = null, langs = []) {
    const { text } = searchableTracks(tracks);
    if (!text.length) return null;
    if (shown && text.includes(shown)) return shown;
    const full = text.filter((t) => !t.isForced);
    for (const lang of [shown && shown.lang, ...langs].filter(Boolean)) {
        const hit = full.find((t) => sameLang(t.lang, lang));
        if (hit) return hit;
    }
    return full[0] || text[0];
}

/** Ce qui distingue une piste d'une autre du même film : la clé de son texte déjà lu. */
export function subtitleTextKey(track) {
    const t = track || {};
    return [t.offlinePath || '', t.index ?? '', t.mpvSid ?? '', t.lang || '', t.title || ''].join('|');
}

/**
 * D'où vient le texte d'une piste : déjà en mémoire (`cues` : un fichier chargé à la main, la démo), gardé
 * à côté d'un film hors ligne (`offline`), ou à demander au serveur en WebVTT (`server`, par l'index
 * Jellyfin de la piste). Un film hors ligne ne demande jamais rien au serveur ; une piste en images n'a pas
 * de texte : `none`.
 */
export function subtitleTextSource(track, { demo = false, offline = false } = {}) {
    if (!track || isImageSubtitle(track)) return { kind: 'none' };
    if (Array.isArray(track.cues)) return { kind: 'cues', cues: track.cues };
    if (track.offlinePath) return { kind: 'offline', path: track.offlinePath };
    if (demo) return { kind: 'demo', key: track.ai || /ia|whisper/i.test(track.title || '') ? 'ai' : track.lang === 'eng' ? 'eng' : 'fre' };
    if (offline || track.index == null) return { kind: 'none' };
    return { kind: 'server', index: track.index };
}

/** « 1 842 répliques », « 1 réplique ». */
export function cueCountLabel(n) {
    const count = Math.max(0, Math.round(Number(n) || 0));
    const nombre = String(count).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return L(count > 1 ? '{n} répliques' : '{n} réplique', { n: nombre });
}
