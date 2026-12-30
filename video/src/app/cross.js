// Kaolu Player (une seule appli, Musique et Vidéo) : ce que les deux modes se disent, côté Vidéo.
// Les deux applis sont deux cadres d'une même page ; elles se parlent par la coquille au-dessus d'elles
// (window.parent.kaonaPlayer.cross), et rien de tout cela ne quitte l'appareil.
//
// Vidéo répond :
//   - `aboutArtist({ name })` : les films, documentaires, concerts et clips du serveur autour d'un
//     artiste (crédité dans la distribution, ou nommé dans le titre d'un film de musique) ;
//   - `findFilms({ films })` : pour chaque album de bande originale, le film qu'il désigne s'il est là.
// Vidéo demande à Musique : `taste` (les artistes les plus écoutés), `likedFilms` (les bandes
// originales des titres aimés), `soundtrackFor(film)` (l'album d'un film, pour sa fiche).
//
// Les réponses sont gardées un temps par la coquille (12 h pour le serveur) : l'Accueil ne redemande
// rien à chaque visite. En données mobiles (Musique le sait), le serveur n'est pas interrogé pour ça :
// seulement ce qui est déjà connu. Le tri lui-même est dans cross-match.js.
//
// Kaona Video seule (pas de coquille au-dessus) : rien ici ne fait quoi que ce soit.

import { foldText, worthAsking, pickAbout, matchFilm } from './cross-match.js';

const shellOf = () => {
    try {
        return typeof window !== 'undefined' && window.parent !== window && window.parent.kaonaPlayer ? window.parent.kaonaPlayer : null;
    } catch {
        return null;
    }
};

const TASTE_AGE_MS = 30 * 60 * 1000;
const HOME_EVERY_MS = 30 * 60 * 1000;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export function createCross({ clients = () => [], shell = shellOf, onHome = () => {}, startDelayMs = 2500, gapMs = 150, maxArtists = 10, maxShelves = 2, retryMs = 8000, maxRetries = 5 } = {}) {
    let provided = false;
    let busy = false;
    let lastRun = 0;
    let timer = null;
    let retries = 0;
    let home = { shelves: [], films: [] };
    let homeSig = '[]';

    const desk = () => {
        const kp = shell();
        return kp && kp.cross && typeof kp.cross.ask === 'function' ? kp : null;
    };
    const routeOf = (it) => `#/item/${it.serverId}/${it.rawId}`;
    const card = (it, more = {}) => ({ serverId: it.serverId, rawId: it.rawId, title: it.title, year: it.year || 0, type: it.type || 'Movie', poster: it.posterUrl || '', route: routeOf(it), ...more });
    const able = (method) => [...clients()].filter((c) => c && typeof c[method] === 'function');

    // Un serveur qui ne répond pas ne dit pas « rien » : sans une seule réponse, pas de réponse du tout
    // (undefined : la coquille ne la garde pas, et redemandera).
    async function fromServers(method, run) {
        const list = able(method);
        if (!list.length) return undefined;
        const got = await Promise.all(list.map((c) => run(c).then((value) => ({ value }), () => null)));
        const ok = got.filter(Boolean);
        return ok.length ? ok.map((g) => g.value) : undefined;
    }

    async function aboutArtist(arg) {
        const name = String((arg && arg.name) || '').trim();
        if (!worthAsking(name)) return [];
        const sameName = (other) => foldText(other) === foldText(name);
        const answers = await fromServers('findAbout', (c) => c.findAbout(name, { sameName }));
        if (!answers) return undefined;
        const credited = answers.flatMap((a) => a.credited || []);
        const named = answers.flatMap((a) => a.named || []);
        return pickAbout(name, { credited, named }).map(({ item, why }) => card(item, { why }));
    }

    async function findFilms(arg) {
        const films = (arg && Array.isArray(arg.films) ? arg.films : []).slice(0, 12);
        const out = [];
        let answered = false;
        for (const wanted of films) {
            const words = String((wanted && wanted.film) || '').trim();
            if (foldText(words).length < 2) { out.push(null); continue; }
            // Le nom d'avant « : » aussi (« Guardians of the Galaxy » pour « … : Awesome Mix ») : la
            // recherche du serveur par le nom entier ne le rendrait pas.
            const asked = [words, ...((wanted.alt || []).slice(0, 1))];
            const answers = await fromServers('findByTitle', async (c) => (await Promise.all(asked.map((w) => c.findByTitle(w)))).flat());
            if (answers) answered = true;
            const hit = answers ? matchFilm(wanted, answers.flat()) : null;
            out.push(hit ? card(hit) : null);
            await pause(gapMs);
        }
        return films.length && !answered ? undefined : out;
    }

    function provide() {
        if (provided) return true;
        const kp = desk();
        if (!kp) return false;
        provided = true;
        kp.cross.provide('video', { aboutArtist, findFilms });
        return true;
    }

    // Ce que l'Accueil montre : au plus deux étagères « Parce que vous écoutez … » (les deux artistes
    // les plus écoutés qui ont quelque chose : l'Accueil reste celui des films), et les films des
    // titres aimés. Demandé après l'affichage de l'Accueil, jamais avant.
    async function refresh() {
        const kp = desk();
        if (!kp || busy) return;
        busy = true;
        lastRun = Date.now();
        try {
            const taste = await kp.cross.ask('music', 'taste', null, { maxAgeMs: TASTE_AGE_MS, persist: false });
            // Musique n'a pas encore répondu (elle démarre, sa bibliothèque arrive) : l'Accueil reste tel
            // quel, et la question est reposée un peu plus tard, quelques fois.
            if (!taste) {
                lastRun = 0;
                if (retries++ < maxRetries && !timer) {
                    timer = setTimeout(() => {
                        timer = null;
                        refresh();
                    }, retryMs);
                }
                return;
            }
            retries = 0;
            const artists = Array.isArray(taste.artists) ? taste.artists : [];
            // En données mobiles : ce que la coquille sait déjà, sans rien demander au serveur.
            const how = taste.metered ? { cachedOnly: true } : {};
            const shelves = [];
            for (const a of artists.slice(0, maxArtists)) {
                if (shelves.length >= maxShelves) break;
                if (!a || !worthAsking(a.name)) continue;
                const list = await kp.cross.ask('video', 'aboutArtist', { name: a.name }, how);
                if (Array.isArray(list) && list.length) shelves.push({ artist: a.name, items: list });
                await pause(gapMs);
            }
            const liked = await kp.cross.ask('music', 'likedFilms', null, { maxAgeMs: TASTE_AGE_MS, persist: false });
            let films = [];
            if (Array.isArray(liked) && liked.length) {
                const wanted = liked.map((l) => ({ film: l.film, alt: l.alt || [], year: l.year || 0 }));
                const found = await kp.cross.ask('video', 'findFilms', { films: wanted }, how);
                films = (Array.isArray(found) ? found : [])
                    .map((f, i) => (f && liked[i] ? { ...f, songs: liked[i].songs || [], album: liked[i].album || '' } : null))
                    .filter(Boolean);
                // Un film une fois, même si deux albums le désignent.
                const seen = new Set();
                films = films.filter((f) => !seen.has(f.route) && seen.add(f.route));
            }
            const sig = JSON.stringify([shelves, films]);
            if (sig !== homeSig) {
                homeSig = sig;
                home = { shelves, films };
                try {
                    onHome(home);
                } catch {
                    /* l'Accueil n'est plus là */
                }
            }
        } catch {
            /* la coquille ou l'autre cadre est parti : l'Accueil reste tel quel */
        } finally {
            busy = false;
        }
    }

    return {
        get active() {
            return !!desk();
        },
        start() {
            if (provide() || typeof document === 'undefined' || !document.documentElement || document.documentElement.dataset.inPlayer !== '1') return;
            let tries = 0;
            const again = setInterval(() => {
                if (provide() || ++tries > 40) clearInterval(again);
            }, 500);
        },
        // L'Accueil vient de s'afficher : ses étagères sont cherchées un peu après, puis de loin en loin.
        homeShown() {
            if (!desk() || timer || busy || Date.now() - lastRun < HOME_EVERY_MS) return;
            timer = setTimeout(() => {
                timer = null;
                refresh();
            }, startDelayMs);
        },
        home: () => home,
        refresh,
        aboutArtist,
        findFilms,
        // La bande originale d'un film dans la bibliothèque de Musique : { album, route, liked } ou null.
        async soundtrackFor(item) {
            const kp = desk();
            if (!kp || !item || !item.title) return null;
            const film = { title: item.title, originalTitle: item.originalTitle || '', year: item.year || 0, composers: item.composers || [] };
            // Pas gardée d'un lancement à l'autre : l'adresse de la pochette porte la clé du serveur de musique.
            return kp.cross.ask('music', 'soundtrackFor', film, { maxAgeMs: 10 * 60 * 1000, persist: false }).catch(() => null);
        },
        openInMusic(route) {
            const kp = desk();
            return !!kp && typeof kp.openIn === 'function' && kp.openIn('music', route);
        },
    };
}
