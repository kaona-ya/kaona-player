// Les rubriques masquées de l'accueil : qui est quelle rubrique, et ce que retient l'appareil
// (testé dans scripts/check-series-title.mjs ; la page elle-même est dans home-rows-hide.js).

// Minuscules, sans accent ni ponctuation, mots séparés par des tirets.
function slug(s) {
    return String(s || '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

// Les rubriques reconnues à leur classe (leur titre peut changer, ou elles viennent d'un autre fichier).
const BY_CLASS = [
    ['kvswipe', 'a-decouvrir', 'À découvrir'],
    ['home-favs', 'favoris', 'Mes favoris'],
    ['home-requests', 'demandes', 'Mes demandes'],
];
// Les titres qui changent d'une visite à l'autre : une seule rubrique pour toutes leurs variantes.
const BY_TITLE = [[/^parce-que-(vous-ecoutez|tu-ecoutes)/, 'parce-que-vous-ecoutez', 'Parce que tu écoutes…']];
// Les titres qui ont changé de formulation : l'identité reste celle de l'ancien titre, déjà retenue par des appareils.
const RENAMED = [
    [/^pour-toi$/, 'pour-vous'],
    [/^tes-bibliotheques-jellyfin$/, 'vos-bibliotheques-jellyfin'],
    [/^tes-films-sur-/, 'vos-films-sur-'],
];
// Leur libellé retenu, remis à la formulation d'aujourd'hui.
const RELABELED = [
    [/^Pour vous$/, 'Pour toi'],
    [/^Vos (?=bibliothèques Jellyfin$|films sur )/, 'Tes '],
    [/^Parce que vous écoutez…$/, 'Parce que tu écoutes…'],
];

/**
 * L'identité stable d'une rubrique : `data-home-row` (et `data-home-row-label`) quand la rubrique le donne,
 * sinon sa classe connue, sinon son titre. { id, label } ; id '' si elle n'a rien de quoi la reconnaître.
 */
export function rowIdentity({ dataId = '', dataLabel = '', classes = [], title = '' } = {}) {
    const t = String(title || '').trim();
    if (dataId) return { id: String(dataId), label: String(dataLabel || t || dataId) };
    const cls = new Set(Array.from(classes || []));
    for (const [c, id, label] of BY_CLASS) if (cls.has(c)) return { id, label };
    const s = slug(t);
    for (const [re, id, label] of BY_TITLE) if (re.test(s)) return { id, label };
    return s ? { id: `titre:${RENAMED.reduce((x, [re, old]) => x.replace(re, old), s)}`, label: t } : { id: '', label: '' };
}

/** La clé de l'appareil pour ce profil. */
export function hiddenRowsKey(profile) {
    return `kaona:video:hiddenRows:${String(profile || 'local')}`;
}

/** La liste retenue ([{ id, label }]), propre même si ce qui est enregistré est abîmé. */
export function parseHiddenRows(raw) {
    let list;
    try {
        list = JSON.parse(raw || '[]');
    } catch {
        return [];
    }
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const x of list) {
        const id = x && typeof x.id === 'string' ? x.id : '';
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const label = typeof x.label === 'string' && x.label ? x.label : id;
        out.push({ id, label: RELABELED.reduce((t, [re, now]) => t.replace(re, now), label) });
    }
    return out;
}

/** La liste avec cette rubrique masquée (le libellé gardé pour « Rétablir », même quand elle n'est pas à l'écran). */
export function withHidden(list, { id, label }) {
    if (!id) return list;
    return [...list.filter((x) => x.id !== id), { id, label: label || id }];
}

/** La liste sans ces rubriques (toutes si `ids` est null). */
export function withShown(list, ids = null) {
    if (ids === null) return [];
    const drop = new Set(Array.isArray(ids) ? ids : [ids]);
    return list.filter((x) => !drop.has(x.id));
}

export function readHiddenRows(profile, storage = globalThis.localStorage) {
    try {
        return parseHiddenRows(storage?.getItem?.(hiddenRowsKey(profile)));
    } catch {
        return [];
    }
}

export function writeHiddenRows(profile, list, storage = globalThis.localStorage) {
    try {
        if (list.length) storage?.setItem?.(hiddenRowsKey(profile), JSON.stringify(list));
        else storage?.removeItem?.(hiddenRowsKey(profile));
    } catch {
        /* stockage plein ou interdit : la rubrique reste masquée jusqu'au prochain affichage */
    }
}
