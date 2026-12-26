// The films of a first installation's demonstration: six well-known films, their sheets and posters read from TMDB
// through the relay (movie-relay.js, its address from the configuration). The films themselves are not provided:
// a sheet shows what a film is, its trailer opens on its official page in the browser, never in the app's player
// (the open films of demo.js show the player's controls). Nothing is shown when the relay is not set up or does
// not answer: the row is simply left out.

import { httpsUrl } from './app-config.js';

/** Matrix, Amélie, Intouchables, Soul, Into the Wild, Interstellar (TMDB ids). */
export const DEMO_FILM_IDS = [603, 194, 77338, 508442, 5915, 157336];

const KEY = 'video:demoFilms';

/**
 * Whether the row is shown, decided once: on a first installation (no server, no video of the device) it is on,
 * otherwise off for good; « Masquer » turns it off and it stays off.
 */
export async function demoFilmsOn({ db, firstRun }) {
    const v = await Promise.resolve(db.settings.get(KEY, null)).catch(() => null);
    if (v && typeof v.on === 'boolean') return v.on;
    const on = !!firstRun;
    await Promise.resolve(db.settings.set(KEY, { on })).catch(() => {});
    return on;
}

export async function hideDemoFilms(db) {
    await db.settings.set(KEY, { on: false });
}

/** The cards of the row, in the list's order: only the sheets the relay gave ([] without a relay). */
export async function loadDemoFilms({ relay, ids = DEMO_FILM_IDS } = {}) {
    if (!relay || !relay.configured) return [];
    const sheets = await Promise.all(ids.map((id) => Promise.resolve(relay.film(id)).catch(() => null)));
    const out = [];
    sheets.forEach((f, i) => {
        if (!f || typeof f !== 'object') return;
        const title = String(f.title || '').trim().slice(0, 160);
        if (!title) return;
        out.push({
            tmdbId: Number(f.tmdbId) || ids[i],
            title,
            year: Number(f.year) || null,
            posterPath: /^\/[A-Za-z0-9_.-]+$/.test(String(f.posterPath || '')) ? f.posterPath : '',
            mediaType: 'movie',
        });
    });
    return out;
}

/** The page a sheet's trailer opens in the browser (https only; '' when there is none). */
export const trailerPage = (trailer) => httpsUrl(trailer && trailer.url);
