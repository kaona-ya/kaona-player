// Les jaquettes (testé dans scripts/check.mjs).
//
// 1. La langue du titre écrit sur l'affiche (Lucas, 20 nov.) : celles du lecteur réseau telles quelles (par défaut), ou
//    celles de TMDB en français ou en anglais. Jellyfin donne la liste des affiches de TMDB avec leur langue
//    (RemoteImages, comme pour les logos) ; l'image elle-même reste chez TMDB.
// 2. Un titre sans affiche sur le lecteur réseau (Jellyfin ne l'a pas reconnu : « How I Met You Mother », une faute dans le
//    nom du dossier, 20 nov.) : celle du titre de TMDB qui lui ressemble, trouvé par la recherche de kaona-api.

import { plainTitle } from './title-logo.js';

/** Une image de TMDB à la taille d'une jaquette (« original » pèse plusieurs Mo). */
export function tmdbPosterSize(url, size = 'w500') {
    return String(url || '').replace(/(image\.tmdb\.org\/t\/p\/)(original|w\d+)\//, `$1${size}/`);
}

/**
 * Parmi les affiches que TMDB a pour ce titre (`images` : [{ url, language, rating, votes }]), la mieux notée
 * dans la langue `lang` ('fr', 'en'), à la taille d'une jaquette ; '' s'il n'y en a aucune.
 */
export function pickPoster(images, lang) {
    const want = String(lang || '').toLowerCase().slice(0, 2);
    if (!want) return '';
    const pool = (Array.isArray(images) ? images : []).filter((i) => i && /^https:\/\//i.test(String(i.url || '')) && String(i.language || '').toLowerCase().slice(0, 2) === want);
    pool.sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0) || (Number(b.votes) || 0) - (Number(a.votes) || 0));
    return pool[0] ? tmdbPosterSize(pool[0].url) : '';
}

// Le nombre de lettres à changer pour passer d'un mot à l'autre (Levenshtein), arrêté au-delà de `max`.
function distance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
        const cur = [i];
        let low = i;
        for (let j = 1; j <= b.length; j++) {
            cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            if (cur[j] < low) low = cur[j];
        }
        if (low > max) return max + 1;
        prev = cur;
    }
    return prev[b.length];
}

/** Deux titres qui désignent la même œuvre : égaux sans accent ni ponctuation, ou à une faute de frappe près. */
export function sameTitle(a, b) {
    const x = plainTitle(a);
    const y = plainTitle(b);
    if (!x || !y) return false;
    if (x === y) return true;
    // Une ou deux lettres de différence, seulement sur un titre assez long pour que ce soit une faute.
    const max = Math.min(x.length, y.length) >= 12 ? 2 : Math.min(x.length, y.length) >= 6 ? 1 : 0;
    return max > 0 && distance(x, y, max) <= max;
}

/**
 * Le résultat de la recherche de TMDB (kaona-api : [{ mediaType, title, originalTitle?, year?, posterPath }])
 * qui est ce titre du lecteur réseau (`{ title, originalTitle, year, type }`) : même genre (série ou film), titre semblable,
 * année proche quand les deux la donnent. null s'il n'y en a pas.
 */
export function matchSearchResult(results, item) {
    const kind = item?.type === 'Series' ? 'tv' : 'movie';
    const names = [item?.title, item?.originalTitle].filter(Boolean);
    for (const r of Array.isArray(results) ? results : []) {
        if (!r || !r.posterPath || (r.mediaType === 'tv' ? 'tv' : 'movie') !== kind) continue;
        const theirs = [r.title, r.originalTitle, r.originalName, r.name].filter(Boolean);
        if (!names.some((n) => theirs.some((t) => sameTitle(n, t)))) continue;
        const y1 = Number(item?.year) || 0;
        const y2 = Number(r.year || String(r.releaseDate || r.firstAirDate || '').slice(0, 4)) || 0;
        if (y1 && y2 && Math.abs(y1 - y2) > 1) continue;
        return r;
    }
    return null;
}

/** Les recherches à essayer pour un titre : le titre, puis sans son dernier mot (une faute y fait tout rater). */
export function searchQueries(title) {
    const t = String(title || '').trim();
    if (!t) return [];
    const words = t.split(/\s+/);
    return words.length >= 3 ? [t, words.slice(0, -1).join(' ')] : [t];
}
