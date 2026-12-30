// « Mon journal » (étape 10) : tous les films vus du profil, d'après kaona-api (GET /v1/video/journal :
// son journal Letterboxd, ce qu'il marque dans Kaona, ses films du lecteur réseau vus jusqu'au bout). Ici, ce
// que la grille en fait : tris, filtres, et les mots des notes et des sources.

import { L, getLang } from './i18n.js';

export const SORTS = [
    ['vu', 'Vu récemment'],
    ['vu-ancien', 'Vu il y a longtemps'],
    ['note-haute', 'Mieux notés'],
    ['note-basse', 'Moins bien notés'],
    ['sortie-recente', 'Sortis récemment'],
    ['sortie-ancienne', 'Plus anciens'],
    ['popularite', 'Plus populaires'],
    ['titre', 'Titre (A → Z)'],
];

const byTitle = (a, b) => String(a.title).localeCompare(String(b.title), 'fr', { sensitivity: 'base' });
// Les films sans la valeur triée vont à la fin, quel que soit le sens.
const last = (v) => v == null || v === '' || v === 0;
function by(get, dir) {
    return (a, b) => {
        const x = get(a);
        const y = get(b);
        if (last(x) !== last(y)) return last(x) ? 1 : -1;
        if (x === y) return byTitle(a, b);
        return (x < y ? -1 : 1) * dir;
    };
}
export function sortJournal(films = [], key = 'vu') {
    const cmp = {
        vu: by((f) => f.watchedOn, -1),
        'vu-ancien': by((f) => f.watchedOn, 1),
        'note-haute': by((f) => f.rating, -1),
        'note-basse': by((f) => f.rating, 1),
        'sortie-recente': by((f) => f.year, -1),
        'sortie-ancienne': by((f) => f.year, 1),
        popularite: by((f) => f.popularity, -1),
        titre: byTitle,
    }[key] || by((f) => f.watchedOn, -1);
    return [...films].sort(cmp);
}

export const decadeOf = (year) => (Number(year) > 0 ? Math.floor(Number(year) / 10) * 10 : null);
const plain = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// filters = { query, genre, decade, director, nas: 'oui' | 'non' | '' , note: 'notes' | 'aimes' | '' }
export function filterJournal(films = [], filters = {}) {
    const words = plain(filters.query).split(/\s+/).filter(Boolean);
    return films.filter((f) => {
        if (filters.genre && !(f.genres || []).includes(filters.genre)) return false;
        if (filters.decade && decadeOf(f.year) !== Number(filters.decade)) return false;
        if (filters.director && !(f.directors || []).includes(filters.director)) return false;
        if (filters.nas === 'oui' && f.status !== 'disponible') return false;
        if (filters.nas === 'non' && f.status === 'disponible') return false;
        if (filters.note === 'notes' && !(f.rating > 0)) return false;
        if (filters.note === 'aimes' && !f.liked) return false;
        if (words.length) {
            const hay = plain([f.title, f.originalTitle, ...(f.directors || []), f.year].join(' '));
            if (!words.every((w) => hay.includes(w))) return false;
        }
        return true;
    });
}

// Ce que proposent les listes de filtres : les genres et réalisateurs du journal (les plus présents
// d'abord), ses décennies (les plus récentes d'abord).
export function journalFacets(films = []) {
    const count = (values) => {
        const m = new Map();
        for (const v of values) if (v) m.set(v, (m.get(v) || 0) + 1);
        return [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), 'fr'));
    };
    return {
        genres: count(films.flatMap((f) => f.genres || [])),
        directors: count(films.flatMap((f) => f.directors || [])).filter(([, n]) => n >= 2),
        decades: [...new Set(films.map((f) => decadeOf(f.year)).filter(Boolean))].sort((a, b) => b - a),
    };
}

// « ★★★★½ » ; rien sans note.
export function starsLabel(r) {
    const n = Number(r);
    if (!(n > 0)) return '';
    return '★'.repeat(Math.floor(n)) + (n % 1 ? '½' : '');
}
// « 3,5 » : une note en chiffres.
export const ratingText = (r) => (Number(r) > 0 ? String(Number(r)).replace('.', ',') : '');

// D'où le film vient dans le journal : « Letterboxd · vu sur le lecteur réseau ».
const SOURCE_WORDS = { letterboxd: 'Letterboxd', kaona: 'marqué dans Kaolu', jellyfin: 'vu sur Kaolu' };
export const sourcesLabel = (sources = []) => sources.map((s) => SOURCE_WORDS[s] || s).join(' · ');

// L'en-tête : « 312 films · 250 notés (moyenne 3,6) · 14 aimés ».
export function journalSummary(films = []) {
    const rated = films.filter((f) => f.rating > 0);
    const mean = rated.length ? rated.reduce((s, f) => s + f.rating, 0) / rated.length : 0;
    const liked = films.filter((f) => f.liked).length;
    return [
        L(films.length > 1 ? '{n} films' : '{n} film', { n: films.length }),
        rated.length ? L(rated.length > 1 ? '{n} notés (moyenne {m})' : '{n} noté (moyenne {m})', { n: rated.length, m: mean.toFixed(1).replace('.', getLang() === 'en' ? '.' : ',') }) : '',
        liked ? L(liked > 1 ? '{n} aimés' : '{n} aimé', { n: liked }) : '',
    ].filter(Boolean).join(' · ');
}

// « 2 h 49 » : la durée d'un film en minutes.
export function runtimeLabel(min) {
    const m = Number(min);
    if (!(m > 0)) return '';
    return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`;
}
