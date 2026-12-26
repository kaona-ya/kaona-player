// « Pour vous » (Kaona Video) : les recommandations que kaona-api fait pour le profil
// (GET /v1/video/recommandations), moins ce que Jellyfin dit déjà vu (qui ne quitte
// jamais l'appli), l'export des films vus au format d'import de Letterboxd, et la
// lecture de l'export de Letterboxd (son .zip) avant son envoi.

import { zipEntries, zipTexts } from './zip.js';
import { L, dateLocale, getLang } from './i18n.js';

const TMDB_IMAGES = 'https://image.tmdb.org/t/p/w342';
// Une adresse entière passe telle quelle (les affiches du catalogue de démonstration, sources/demo.js).
export const posterOf = (path) => (path ? (/^https:\/\//.test(path) ? path : `${TMDB_IMAGES}${path}`) : '');

// Les films que le profil a vus dans Jellyfin, par id TMDB.
export const seenTmdbIds = (items = []) => new Set(items.filter((it) => it.watched && it.tmdbId).map((it) => Number(it.tmdbId)));

// Ce que l'appli montre : les listes de kaona-api, sans les films déjà vus ; chaque film du lecteur réseau
// avec son élément Jellyfin quand la bibliothèque l'a (pour « Lire » et sa fiche).
export function forYouLists(recos = {}, items = []) {
    const seen = seenTmdbIds(items);
    const films = new Map(items.filter((it) => it.type === 'Movie' && it.tmdbId).map((it) => [Number(it.tmdbId), it]));
    const keep = (f) => !seen.has(Number(f.tmdbId));
    const withItem = (f) => ({ ...f, item: films.get(Number(f.tmdbId)) || null });
    return {
        surLeNas: (recos.surLeNas || []).filter(keep).map(withItem),
        aDemander: (recos.aDemander || []).filter(keep),
        aVoir: (recos.aVoir || []).filter(keep).map(withItem),
    };
}

// L'export de Letterboxd (le .zip de Settings, Data, Export your data) : seules ses listes de films
// quittent l'appareil, jamais profile.csv ni le reste. Un export rezippé dans son dossier passe aussi.
export const LETTERBOXD_EXPORT_FILES = ['watched.csv', 'ratings.csv', 'diary.csv', 'watchlist.csv', 'likes/films.csv'];
export async function readLetterboxdExport(buf) {
    const watched = zipEntries(buf).find((e) => /^([^/]+\/)?watched\.csv$/.test(e.name));
    if (!watched) throw new Error('ce .zip n’est pas un export Letterboxd (il n’a pas de watched.csv)');
    const root = watched.name.slice(0, -'watched.csv'.length);
    const texts = await zipTexts(buf, LETTERBOXD_EXPORT_FILES.map((name) => root + name));
    return Object.fromEntries(Object.entries(texts).map(([name, text]) => [name.slice(root.length), text]));
}

// L'état de l'import : « Export du 2 novembre : 307 films vus, 18 à voir ; 310 sur 323 trouvés sur TMDB. »
export function letterboxdImportLabel(imp) {
    if (!imp) return L('Aucun export importé.');
    const day = new Date(imp.importedAt).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long' });
    const head = L(imp.films > 1 ? 'Export du {date} : {n} films vus, {voir} à voir' : 'Export du {date} : {n} film vu, {voir} à voir', { date: day, n: imp.films, voir: imp.watchlist });
    return imp.waiting
        ? `${head}. ${L('Recherche des films sur TMDB : {a} sur {b}…', { a: imp.total - imp.waiting, b: imp.total })}`
        : `${head}${getLang() === 'fr' ? ' ; ' : '. '}${L('{a} sur {b} trouvés sur TMDB.', { a: imp.found, b: imp.total })}`;
}

// Le format d'import de Letterboxd : une ligne par film vu, la plus récente d'abord.
const cell = (v) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function letterboxdCsv(items = []) {
    const films = items
        .filter((it) => it.type === 'Movie' && it.watched)
        .sort((a, b) => String(b.lastPlayedAt || '').localeCompare(String(a.lastPlayedAt || '')));
    const lines = ['Title,Year,tmdbID,imdbID,WatchedDate'];
    for (const it of films) lines.push([it.title, it.year || '', it.tmdbId || '', it.imdbId || '', String(it.lastPlayedAt || '').slice(0, 10)].map(cell).join(','));
    return `${lines.join('\n')}\n`;
}

// Un film vu sur Letterboxd (GET /v1/video/letterboxd) : la marque de son affiche (la note et le cœur),
// et sa date, « 30 oct. » (l'année quand ce n'est pas celle-ci).
const ratingLabel = (r) => (Number(r) > 0 ? Number(r).toLocaleString(dateLocale()) : '');
export function seenMark(e) {
    return e ? { rating: ratingLabel(e.rating), liked: !!e.liked } : null;
}
export function seenDateLabel(day, now = Date.now()) {
    const d = new Date(`${String(day || '').slice(0, 10)}T12:00:00`);
    if (Number.isNaN(d.getTime())) return '';
    const sameYear = d.getFullYear() === new Date(now).getFullYear();
    return d.toLocaleDateString(dateLocale(), sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}
// « Vu sur Letterboxd le 30 oct., noté 4,5 sur 5, aimé » : la bulle de la marque.
export function seenTitle(e, now = Date.now()) {
    if (!e) return '';
    const day = seenDateLabel(e.watchedOn, now);
    const r = ratingLabel(e.rating);
    return [day ? L('Vu sur Letterboxd le {date}', { date: day }) : L('Vu sur Letterboxd'), r ? L('noté {note} sur 5', { note: r }) : '', e.liked ? L('aimé') : ''].filter(Boolean).join(', ');
}

// « lu il y a 3 h », « lu hier » : quand kaona-api a lu le flux Letterboxd pour la dernière fois.
export function readAgoLabel(at, now = Date.now()) {
    if (!at) return 'pas encore lu';
    const h = Math.floor((now - at) / 3600000);
    if (h < 1) return 'lu à l’instant';
    if (h < 24) return `lu il y a ${h} h`;
    const d = Math.floor(h / 24);
    return d === 1 ? 'lu hier' : `lu il y a ${d} jours`;
}
