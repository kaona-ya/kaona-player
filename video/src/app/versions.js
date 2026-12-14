// Un même film en plusieurs fichiers (en 4K dans une bibliothèque, en 1080p dans une autre) : une seule
// affiche, la meilleure version jouée par défaut, les autres au choix sur sa fiche.

const RES = [
    [/4k|2160|uhd/i, 3],
    [/1080/, 2],
    [/720/, 1],
];

/** Plus c'est haut, meilleur c'est : définition, puis Dolby Vision, HDR, et enfin la taille du fichier. */
export function versionScore(it = {}) {
    const r = String(it.resolution || '');
    const res = (RES.find(([re]) => re.test(r)) || [null, 0])[1];
    const gb = Math.min(49, (Number(it.size) || 0) / 1e9);
    return res * 1000 + (it.isDolbyVision ? 100 : 0) + (it.hdrType ? 50 : 0) + gb;
}

const norm = (s) =>
    String(s || '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

/** La clé d'un film : son identifiant TMDB, sinon son titre et son année. Rien pour une série. */
export function versionKey(it = {}) {
    if (it.type !== 'Movie' || it.sourceKind !== 'jellyfin') return null;
    if (it.tmdbId) return `tmdb:${it.tmdbId}`;
    const t = norm(it.title);
    return t ? `t:${t}:${it.year || ''}` : null;
}

/** Le libellé court d'une version : « 4K Dolby Vision », « 1080p HDR10 »… */
export function versionLabel(it = {}) {
    const parts = [String(it.resolution || '').trim() || 'Version'];
    if (it.isDolbyVision) parts.push(it.dvProfile ? `Dolby Vision ${it.dvProfile}` : 'Dolby Vision');
    else if (it.hdrType) parts.push(String(it.hdrType));
    return parts.join(' ');
}

/**
 * Une entrée par film : la meilleure version, avec `versions` (toutes, la meilleure d'abord) quand il y
 * en a plusieurs. L'ordre de la liste est celui de la première apparition de chaque film.
 */
export function mergeVersions(list = []) {
    const groups = new Map();
    const out = [];
    for (const it of list) {
        const key = versionKey(it);
        if (!key) {
            out.push(it);
            continue;
        }
        let g = groups.get(key);
        if (!g) {
            g = { slot: out.length, items: [] };
            groups.set(key, g);
            out.push(null);
        }
        g.items.push(it);
    }
    for (const g of groups.values()) {
        const sorted = [...g.items].sort((a, b) => versionScore(b) - versionScore(a));
        out[g.slot] = sorted.length > 1 ? { ...sorted[0], versions: sorted } : sorted[0];
    }
    return out;
}
