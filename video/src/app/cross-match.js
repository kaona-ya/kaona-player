// Kaolu Player, recommandations croisées (cross.js), les parties sans page ni serveur : ce que la
// vidéothèque a autour d'un artiste que la musique écoute beaucoup, et le film qu'un album de bande
// originale désigne. scripts/check.mjs les essaie.
//
// Ce qui se sait ici : un artiste crédité dans un film (acteur, lui-même, compositeur), ou nommé dans
// le titre d'un film de musique, d'un documentaire ou d'un clip. Un nom d'artiste qui est aussi un mot
// courant (« Air », « Justice », « Europe ») ne suffit jamais seul dans un titre : il faut le crédit ou
// le genre musical.

// Lettres et chiffres de toute écriture, en minuscules, sans accents, le reste en espaces.
export function foldText(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const LEADING_ARTICLE = /^(the|les|le|la|l|los|las|el|un|une|a|an) /;
// Un titre tel que deux bibliothèques peuvent l'écrire : « The Social Network » et « Social Network ».
export const titleKey = (s) => foldText(s).replace(LEADING_ARTICLE, '');

const NOT_AN_ARTIST = new Set([
    'various artists', 'various', 'va', 'artistes divers', 'divers', 'multi interpretes', 'compilation',
    'unknown', 'unknown artist', 'inconnu', 'artiste inconnu', 'soundtrack', 'original soundtrack', 'ost', 'bande originale', 'cast',
]);
/** Un nom qui vaut une recherche : ni « Various Artists », ni une seule lettre. */
export function worthAsking(name) {
    const f = foldText(name);
    return f.length >= 2 && !NOT_AN_ARTIST.has(f);
}

const SMALL_WORDS = new Set(['the', 'les', 'le', 'la', 'l', 'los', 'las', 'el', 'un', 'une', 'a', 'an', 'and', 'et', 'of', 'de', 'du', 'des', 'y']);
/** Un nom d'au moins deux vrais mots (« Nina Simone », « Daft Punk ») : il ne se confond pas avec un mot courant. */
export const distinctive = (name) => foldText(name).split(' ').filter((w) => w && !SMALL_WORDS.has(w)).length >= 2;

/** Le titre nomme-t-il l'artiste, en mots entiers ? (« Queen » n'est pas dans « Queenie ».) */
export function mentions(title, name) {
    const t = ` ${foldText(title)} `;
    const n = foldText(name);
    if (!n || t.length < 3) return false;
    const bare = n.replace(LEADING_ARTICLE, '');
    return t.includes(` ${n} `) || (bare.length >= 2 && bare !== n && t.includes(` ${bare} `));
}

const MUSIC_GENRES = new Set(['music', 'musique', 'musical', 'musicale', 'musicals', 'musik', 'concert', 'concerts', 'comedie musicale', 'film musical', 'music video', 'clip', 'clips']);
const DOC_GENRES = new Set(['documentary', 'documentaire', 'documentaires', 'documentaries']);
const genreIn = (item, set) => (item.genres || []).some((g) => set.has(foldText(g)));
export const isClip = (item) => item.type === 'MusicVideo';
export const isMusicKind = (item) => isClip(item) || genreIn(item, MUSIC_GENRES);
export const isDocumentary = (item) => genreIn(item, DOC_GENRES);

const SELF = /\b(self|himself|herself|themselves|lui meme|elle meme|eux memes|elles memes|son propre role)\b/;
/** Le crédit de l'artiste dans la distribution d'un titre : { type, self }, ou null. */
export function creditOf(people, name) {
    const n = foldText(name);
    let best = null;
    for (const p of people || []) {
        if (!p || foldText(p.name) !== n) continue;
        const c = { type: String(p.type || ''), self: SELF.test(foldText(p.role)) };
        if (!best || (c.self && !best.self) || (c.type === 'Composer' && best.type !== 'Composer' && !best.self)) best = c;
    }
    return best;
}

/**
 * Ce titre a-t-il à voir avec l'artiste ? { why, score } ou null.
 * `credited` : le serveur l'a rendu parce que l'artiste y est crédité (sa distribution est dans `item.people`).
 * why : 'clip', 'doc' (documentaire), 'music' (film de musique, concert), 'composer', 'actor', 'credit'.
 */
export function judgeAbout(item, artist, { credited = false } = {}) {
    if (!item || !worthAsking(artist)) return null;
    const named = mentions(item.title, artist) || mentions(item.originalTitle, artist);
    const music = isMusicKind(item);
    const doc = isDocumentary(item);
    const kind = isClip(item) ? 'clip' : doc ? 'doc' : music ? 'music' : '';
    if (credited) {
        const c = creditOf(item.people, artist) || { type: '', self: false };
        const role = c.type === 'Composer' ? 'composer' : c.self || c.type === 'Actor' || c.type === 'GuestStar' ? 'actor' : 'credit';
        let score = c.self ? 85 : role === 'composer' ? 70 : role === 'actor' ? 60 : 50;
        if (named) score += 25;
        if (kind) score += 10;
        // Nommé dans le titre, ou lui-même dans un documentaire ou un concert : le sujet du film, pas un rôle.
        return { why: (named || c.self) && kind ? kind : role, score };
    }
    if (!named) return null;
    if (music) return { why: kind, score: isClip(item) ? 85 : 80 };
    // Un documentaire dont le titre porte le nom : seulement un nom qui ne se confond pas (« Europe »).
    if (doc && distinctive(artist)) return { why: 'doc', score: 75 };
    return null;
}

/**
 * Les titres à montrer pour un artiste, les plus sûrs d'abord. `credited` : ceux où le serveur le
 * trouve dans la distribution ; `named` : ceux que sa recherche par titre rend.
 */
export function pickAbout(artist, { credited = [], named = [] } = {}, { max = 8 } = {}) {
    const byId = new Map();
    const take = (item, opts) => {
        if (!item || !item.rawId) return;
        const j = judgeAbout(item, artist, opts);
        if (!j) return;
        const key = `${item.serverId || ''}:${item.rawId}`;
        const had = byId.get(key);
        if (!had || j.score > had.score) byId.set(key, { item, ...j });
    };
    for (const it of credited) take(it, { credited: true });
    for (const it of named) take(it, { credited: false });
    return [...byId.values()]
        .sort((a, b) => b.score - a.score || (b.item.year || 0) - (a.item.year || 0) || String(a.item.title).localeCompare(String(b.item.title)))
        .slice(0, max);
}

/** Les mots d'une carte, d'après ce qui relie le titre à l'artiste. */
export const WHY_LABELS = { clip: 'Clip', doc: 'Documentaire', music: 'Film musical', composer: 'Musique du film', actor: 'À l’écran', credit: 'Au générique' };

/**
 * Le film qu'un album de bande originale désigne, parmi ceux que le serveur rend pour son nom.
 * `wanted` : { film, alt, year } (cross-match.js de Kaona Music, soundtrackOf) ; `items` : { title,
 * originalTitle, year, type }. Le nom entier, à l'article près ; le nom d'avant « : » seulement avec l'année.
 */
export function matchFilm(wanted, items = []) {
    if (!wanted || !wanted.film) return null;
    const full = titleKey(wanted.film);
    const alts = (wanted.alt || []).map(titleKey).filter((k) => k.length >= 2);
    const wy = Number(wanted.year) || 0;
    let best = null;
    let top = 0;
    for (const it of items) {
        if (!it) continue;
        const names = [it.title, it.originalTitle].map(titleKey).filter(Boolean);
        const iy = Number(it.year) || 0;
        const known = wy > 0 && iy > 0;
        const close = known && Math.abs(wy - iy) <= 1;
        let score = 0;
        // Une série dure : l'année de son album n'est pas celle de sa première saison.
        if (full.length >= 2 && names.includes(full)) score = close || it.type === 'Series' ? 100 : known ? 60 : 80;
        else if (alts.some((a) => names.includes(a)) && close) score = 70;
        if (score > top) { best = it; top = score; }
    }
    return top >= 60 ? best : null;
}
