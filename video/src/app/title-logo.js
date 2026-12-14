// Le nom d'un film en logo : lequel montrer (testé dans scripts/check.mjs).
//
// Le logo vient de Jellyfin (`Images/Logo`), qui l'a pris chez TMDB dans la langue de la bibliothèque. Or TMDB
// ne range ses images que par langue (« fr »), pas par pays : un logo « français » est tantôt celui de la
// France, tantôt celui du Québec, où les titres sont traduits (« Âme » pour Soul, Lucas, 13 nov.). L'image
// gardée par Jellyfin ne dit pas d'où elle vient.
//
// Ce qui se sait sans la regarder : quand le titre en France (Name) est le titre original (OriginalTitle) d'un
// film qui n'est pas français, un logo « français » ne peut être que le même mot, ou une traduction du
// Québec. On ne s'y fie donc pas : le logo dans la langue d'origine s'il y en a un (Jellyfin donne la liste
// des logos de TMDB avec leur langue, RemoteImages), sinon le titre écrit.

// Le titre réduit à ses lettres et chiffres, sans accent ni casse : « WALL·E » vaut « Wall-E ».
export function plainTitle(text) {
    return String(text || '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9Ѐ-￿]+/g, '');
}

// Les pays de production tels que Jellyfin les donne (les noms de TMDB, en anglais ; en français par prudence).
const FRENCH_MADE = /^(france|belgium|belgique)$/i;
const COUNTRY_LANGUAGE = [
    [/^(united states( of america)?|usa|états-unis|etats-unis|united kingdom|royaume-uni|canada|australia|australie|new zealand|nouvelle-zélande|ireland|irlande)$/i, 'en'],
    [/^(spain|espagne|mexico|mexique|argentina|argentine|chile|chili|colombia|colombie)$/i, 'es'],
    [/^(italy|italie)$/i, 'it'],
    [/^(germany|allemagne|austria|autriche)$/i, 'de'],
    [/^(japan|japon)$/i, 'ja'],
    [/^(south korea|corée du sud|korea)$/i, 'ko'],
    [/^(brazil|brésil|portugal)$/i, 'pt'],
    [/^(sweden|suède)$/i, 'sv'],
    [/^(denmark|danemark)$/i, 'da'],
    [/^(norway|norvège)$/i, 'no'],
    [/^(china|chine|hong kong|taiwan|taïwan)$/i, 'zh'],
];

const locationsOf = (item) => (Array.isArray(item?.productionLocations) ? item.productionLocations : []).map((l) => String(l || '').trim()).filter(Boolean);

/** La langue d'origine probable d'un titre, d'après son premier pays de production connu ('' : on ne sait pas). */
export function originalLogoLanguage(item) {
    for (const place of locationsOf(item)) {
        const hit = COUNTRY_LANGUAGE.find(([re]) => re.test(place));
        if (hit) return hit[1];
    }
    return '';
}

/**
 * Faut-il douter du logo gardé par Jellyfin pour ce film ou cette série ?
 * Oui quand son titre en France est son titre original et qu'il n'a pas été produit en France (ou en
 * Belgique) : là, le logo « français » est le logo d'origine. Sans titre original connu, on ne doute pas.
 */
export function titleLogoDoubt(item) {
    if (!item || (item.type !== 'Movie' && item.type !== 'Series')) return false;
    const title = plainTitle(item.title);
    const original = plainTitle(item.originalTitle);
    if (!title || !original || title !== original) return false;
    return !locationsOf(item).some((place) => FRENCH_MADE.test(place));
}

/**
 * Parmi les logos que TMDB a pour ce titre (`images` : [{ url, language, rating, votes }], la langue en deux
 * lettres ou vide), ce qu'il faut montrer :
 * - { use: 'stored' } : TMDB n'a aucun logo « fr » : celui que Jellyfin garde ne peut pas être une traduction ;
 * - { use: 'remote', url } : le logo dans la langue d'origine (`lang`), sinon un logo sans langue ;
 * - { use: 'text' } : il y a un logo « fr » et rien de sûr à mettre à sa place : le titre écrit.
 */
export function pickTitleLogo(images, lang = '') {
    const list = (Array.isArray(images) ? images : []).filter((i) => i && /^https:\/\//i.test(String(i.url || '')));
    const langOf = (i) => String(i.language || '').toLowerCase().slice(0, 2);
    if (!list.some((i) => langOf(i) === 'fr')) return { use: 'stored' };
    const best = (pool) => pool.slice().sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0) || (Number(b.votes) || 0) - (Number(a.votes) || 0))[0] || null;
    const wanted = lang && lang !== 'fr' ? best(list.filter((i) => langOf(i) === lang)) : null;
    const neutral = wanted || best(list.filter((i) => !langOf(i) || langOf(i) === 'xx'));
    return neutral ? { use: 'remote', url: String(neutral.url) } : { use: 'text' };
}
