// The film database through a relay on kaona-api's side: the provider's key stays on the server, the app only
// knows the relay's address (a setting, the build's VITE_MOVIE_RELAY_URL, or kaona-api's public configuration).
// The relay answers the same shapes as the signed-in routes it stands in for:
//   GET <relay>/search?q=&type=movie|tv&genre=&decennie=&tri=&tendances=  → { results: [ { tmdbId, mediaType, title, year, overview, posterPath } ] }
//   GET <relay>/film/<tmdbId>   → a film's sheet     GET <relay>/serie/<tmdbId>   → a series' sheet
// A relay that does not exist (404, down, not set up) is not an error for the page: every call answers null.

import { loadAppConfig, httpsUrl } from './app-config.js';

const ENV = (typeof import.meta !== 'undefined' && import.meta.env) || {};

/** The relay's address: the user's setting, else the build's, else kaona-api's configuration ('' when none). */
export async function resolveMovieRelayUrl({ setting = '', apiBase = '', fetchImpl } = {}) {
    const own = httpsUrl(setting) || httpsUrl(ENV.VITE_MOVIE_RELAY_URL);
    if (own) return own;
    return (await loadAppConfig({ apiBase, fetchImpl })).movieRelayUrl || '';
}

// A sheet from the relay has what the page reads of one: nothing on a server of one's own, nothing of the user's.
function sheet(f) {
    if (!f || typeof f !== 'object') return null;
    return { cast: [], close: [], genres: [], directors: [], seasons: [], ...f, nas: { status: 'absent', jellyfinId: '', ...(f.nas || {}) }, mine: { sources: [], viewings: [], ...(f.mine || {}) } };
}

export function createMovieRelay({ url, fetchImpl, timeoutMs = 12000 } = {}) {
    const base = httpsUrl(url);
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    let down = 0; // a failed relay is not asked again for a minute
    async function get(path, params) {
        if (!base || Date.now() < down) return null;
        const qs = params ? new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString() : '';
        const ctl = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : 0;
        try {
            const res = await doFetch(base + path + (qs ? '?' + qs : ''), { headers: { accept: 'application/json' }, signal: ctl ? ctl.signal : undefined });
            if (res.status === 404) { down = Date.now() + 60000; return null; }
            if (res.status === 429) return { results: [], limited: true };
            if (!res.ok) return null;
            return await res.json();
        } catch { down = Date.now() + 60000; return null; } finally { clearTimeout(timer); }
    }
    return {
        configured: !!base,
        search: (params) => get('/search', params),
        film: (id) => get('/film/' + encodeURIComponent(id)).then(sheet),
        serie: (id) => get('/serie/' + encodeURIComponent(id)).then(sheet),
    };
}
