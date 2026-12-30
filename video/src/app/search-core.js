// La recherche (Lucas, 25 nov.) : ce qui est déjà sur Kaona d'abord, et tout de suite ; ce qui n'y est pas
// encore (TMDB, par Seerr) arrive dessous, dans sa propre section, sans rien pousser ni remplacer. Une frappe
// rend caduques les réponses des frappes d'avant : seule la dernière se dessine. Sans DOM : testé par
// scripts/check-search.mjs.

/**
 * Un jeton « la dernière gagne » : next() en donne un nouveau à chaque recherche (il rend caducs les
 * précédents), isCurrent(t) dit si une réponse arrivée pour t est encore à dessiner.
 */
export function createLatest() {
    let seq = 0;
    return {
        next: () => ++seq,
        isCurrent: (token) => token === seq,
        current: () => seq,
    };
}

/**
 * Les titres de TMDB à montrer sous « Déjà sur Kaona » : ceux que Kaona n'a pas (Seerr dit 5 pour un titre
 * disponible) et dont aucun titre déjà montré n'a le même numéro TMDB (Seerr peut ne pas l'avoir vu arriver).
 * Rangés en Séries puis Films, comme avant.
 * results : [{ tmdbId|id, mediaType, status }] ; local : [{ tmdbId, type }].
 */
export function externalGroups(results, local = []) {
    const have = new Set();
    for (const it of local || []) {
        const id = Number(it && it.tmdbId);
        if (id) have.add(`${it.type === 'Series' ? 'tv' : 'movie'}:${id}`);
    }
    const missing = (results || []).filter((r) => {
        if (!r || r.status === 5) return false;
        const id = Number(r.tmdbId || r.id);
        return !(id && have.has(`${r.mediaType === 'tv' ? 'tv' : 'movie'}:${id}`));
    });
    return [
        ['Séries', missing.filter((r) => r.mediaType === 'tv')],
        ['Films', missing.filter((r) => r.mediaType !== 'tv')],
    ].filter(([, list]) => list.length);
}

/**
 * Un titre se demande quand le serveur ne l'a pas : jamais vu (aucun statut), là en partie (4), ou effacé depuis (7).
 */
export const askable = (status) => !status || status === 4 || status === 7;

/**
 * L'ordre des sections de la recherche : toujours « Déjà sur Kaona » en premier (même vide, pour que la
 * page ne saute pas quand la suite arrive), puis « Pas encore sur Kaona » si Seerr est joignable.
 */
export function searchSectionOrder({ external = false } = {}) {
    return external ? ['local', 'external'] : ['local'];
}
