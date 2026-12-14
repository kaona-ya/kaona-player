// Le carrousel « À la une » de l'accueil Vidéo : films et séries à parts égales (Lucas, 25 nov. : il ne voyait que des
// séries). La réserve du bandeau commence par « À suivre », « Reprendre » et les ajouts récents, presque tous des
// épisodes ou des séries (une série remonte à chaque épisode ajouté) ; huit titres pris à la suite y tombaient donc
// sur des séries. Ici, deux files (films, séries) gardent leur ordre de priorité et le carrousel les alterne.
// Pur calcul (pas de DOM), testé par scripts/check-hero.mjs.

/** 'series' pour une série ou un épisode, 'film' pour le reste (film, vidéo). */
export function heroKind(it) {
    if (!it) return 'film';
    const t = String(it.type || '');
    return t === 'Series' || t === 'Episode' || t === 'Season' || it.seriesId ? 'series' : 'film';
}

/**
 * n titres tirés du catalogue, moitié films moitié séries (le manque d'un côté est comblé par l'autre).
 * rand : une fonction comme Math.random (remplaçable pour les essais).
 */
export function balancedSample(catalog, n = 8, rand = Math.random) {
    const shuffle = (a) => {
        const b = a.slice();
        for (let i = b.length - 1; i > 0; i--) {
            const j = Math.floor(rand() * (i + 1));
            [b[i], b[j]] = [b[j], b[i]];
        }
        return b;
    };
    const list = Array.isArray(catalog) ? catalog.filter(Boolean) : [];
    const films = shuffle(list.filter((i) => heroKind(i) === 'film'));
    const series = shuffle(list.filter((i) => heroKind(i) === 'series'));
    const half = Math.ceil(n / 2);
    const f = films.slice(0, Math.max(half, n - series.length));
    const s = series.slice(0, n - Math.min(f.length, n));
    return interleave(f, s).slice(0, n);
}

/** a0, b0, a1, b1… puis le reste de la plus longue. */
function interleave(a, b) {
    const out = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if (i < a.length) out.push(a[i]);
        if (i < b.length) out.push(b[i]);
    }
    return out;
}

/**
 * Les titres du carrousel (size au plus), films et séries en alternance. turn fait tourner chaque file (un autre
 * titre à chaque visite) et choisit qui ouvre (film un tour, série le suivant). Si un côté manque, l'autre complète.
 * pool : la réserve déjà dédoublonnée, dans l'ordre de priorité.
 */
export function heroRing(pool, turn = 0, size = 8) {
    const list = Array.isArray(pool) ? pool.filter(Boolean) : [];
    if (!list.length || size <= 0) return [];
    const t = Math.max(0, Math.floor(Number(turn) || 0));
    const rot = (a) => (a.length ? a.map((_, k) => a[(t + k) % a.length]) : a);
    const films = rot(list.filter((i) => heroKind(i) === 'film'));
    const series = rot(list.filter((i) => heroKind(i) === 'series'));
    const half = Math.ceil(size / 2);
    // Chacun sa moitié ; ce qui manque d'un côté est pris de l'autre.
    const nf = Math.min(films.length, Math.max(half, size - series.length));
    const ns = Math.min(series.length, size - nf);
    const f = films.slice(0, nf);
    const s = series.slice(0, ns);
    return (t % 2 ? interleave(s, f) : interleave(f, s)).slice(0, size);
}
