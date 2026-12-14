// Le nom de la série d'un épisode (testé dans scripts/check-series-title.mjs).
//
// « Épisodes à suivre » peut montrer « TITRE DE LA SERIE » sur la carte d'une série. Ce n'est pas un texte de
// l'appli : c'est le nom que Jellyfin donne à la série (fiche mal nommée ; même renommée dans Jellyfin, ses
// épisodes gardent leur propre copie du nom, `SeriesName`, et une actualisation des métadonnées peut remettre
// l'ancien). Ici : un nom de modèle
// ou vide ne s'affiche jamais ; on prend celui de la fiche de la série (catalogue déjà chargé, sinon
// demandée une fois à Jellyfin), son titre original, et en dernier celui de TMDB (kaona-api).

// Les noms qu'un modèle de fiche (NFO, gabarit d'un groupe) laisse à la place du vrai titre.
const PLACEHOLDERS = [
    /^titre( de la serie| de l emission| du film| original)?$/,
    /^nom de la serie$/,
    /^(series|show|tv show|serie) (title|name)$/,
    /^(title|name|untitled|sans titre|inconnu|unknown|unknown series|serie inconnue|tba|tbd)$/,
];

// Minuscules, sans accent ni ponctuation, espaces simples.
function plain(s) {
    return String(s || '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

/** Un nom vide ou laissé par un modèle (« Titre de la série », « Series Title »…). */
export function isPlaceholderTitle(s) {
    const p = plain(s);
    return !p || PLACEHOLDERS.some((re) => re.test(p));
}

/** Le premier nom utilisable de la liste, '' s'il n'y en a aucun. */
export function firstRealTitle(...names) {
    for (const n of names) if (!isPlaceholderTitle(n)) return String(n).trim();
    return '';
}

/**
 * Le titre d'une carte : pour un épisode, le nom de sa série (jamais un nom de modèle) ; pour le reste, son
 * titre, ou son titre original si le titre est un modèle. '' quand rien n'est utilisable (la carte attend
 * que le vrai nom arrive plutôt que d'afficher « Titre de la série »).
 */
export function cardTitle(item) {
    if (!item) return '';
    if (item.type === 'Episode' && (item.seriesId || item.seriesName)) return firstRealTitle(item.seriesName);
    return firstRealTitle(item.title, item.originalTitle);
}

/** Le nom de la série d'après sa fiche (`{ title, originalTitle }`) et, au besoin, celle de TMDB. */
export function seriesTitleFrom(series, tmdb = null) {
    return firstRealTitle(series?.title, series?.originalTitle, tmdb?.title, tmdb?.name, tmdb?.originalTitle, tmdb?.originalName);
}

/** Pose le vrai nom de la série sur l'épisode (et dans « Foundation · S01E01 »). Dit s'il a changé. */
export function applySeriesTitle(item, name) {
    if (!item || !name || item.seriesName === name) return false;
    item.seriesName = name;
    if (typeof item.subtitle === 'string' && item.subtitle.includes(' · ')) {
        item.subtitle = `${name} · ${item.subtitle.split(' · ').slice(1).join(' · ')}`;
    }
    return true;
}

/** Les épisodes dont le nom de série est à remplacer. */
export function episodesToFix(items) {
    return (Array.isArray(items) ? items : []).filter((it) => it && it.type === 'Episode' && it.seriesId && isPlaceholderTitle(it.seriesName));
}

/**
 * Répare les noms de série des listes de l'accueil.
 * - `catalog()` : les films et séries déjà chargés (la fiche de la série y est souvent, sans requête) ;
 * - `clientOf(serverId)` : le client Jellyfin (getItemDetails) ;
 * - `tmdbSerie(tmdbId)` : la fiche TMDB de kaona-api, ou null hors connexion ;
 * - `onLate()` : appelé quand un nom est arrivé après coup (pour redessiner).
 * `fix(items)` corrige tout de suite ce qui est connu (avant toute comparaison ou copie de l'accueil, pour
 * que la liste corrigée reste la même d'un rafraîchissement à l'autre), puis cherche le reste.
 */
export function createSeriesNames({ catalog = () => [], clientOf = () => null, tmdbSerie = null, onLate = () => {} } = {}) {
    const known = new Map(); // serverId:seriesId → nom trouvé
    const pending = new Map(); // serverId:seriesId → Promise<nom | ''>
    const keyOf = (it) => `${it.serverId || ''}:${it.seriesId}`;

    function fromCatalog(it) {
        const list = catalog() || [];
        const s = list.find((x) => x && x.type === 'Series' && x.rawId === it.seriesId && (!it.serverId || !x.serverId || x.serverId === it.serverId));
        return s ? seriesTitleFrom(s) : '';
    }

    function lookup(it) {
        const key = keyOf(it);
        if (!pending.has(key)) {
            pending.set(
                key,
                (async () => {
                    const client = clientOf(it.serverId);
                    const series = client && typeof client.getItemDetails === 'function' ? await client.getItemDetails(it.seriesId).catch(() => null) : null;
                    let name = seriesTitleFrom(series);
                    if (!name && series?.tmdbId && typeof tmdbSerie === 'function') {
                        name = seriesTitleFrom(null, await Promise.resolve(tmdbSerie(series.tmdbId)).catch(() => null));
                    }
                    // Rien trouvé (serveur injoignable) : redemandé au prochain rafraîchissement.
                    if (name) known.set(key, name);
                    else pending.delete(key);
                    return name;
                })()
            );
        }
        return pending.get(key);
    }

    function fixSync(items) {
        let changed = false;
        const rest = [];
        for (const it of episodesToFix(items)) {
            const key = keyOf(it);
            if (!known.has(key)) {
                const name = fromCatalog(it);
                if (name) known.set(key, name);
            }
            if (known.has(key)) changed = applySeriesTitle(it, known.get(key)) || changed;
            else rest.push(it);
        }
        return { changed, rest };
    }

    function fix(items) {
        const { changed, rest } = fixSync(items);
        if (rest.length) {
            Promise.all(rest.map((it) => lookup(it).then((name) => applySeriesTitle(it, name))))
                .then((done) => {
                    if (done.some(Boolean)) onLate();
                })
                .catch(() => {});
        }
        return changed;
    }

    return { fix, fixSync, known };
}
