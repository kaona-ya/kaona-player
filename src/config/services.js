// The addresses of the services the app talks to, in one place. Every one comes from the build's environment
// (VITE_* variables, read by Vite from the shell or from a local .env.local file that git ignores); none has a value
// here. A variable left out turns its feature off: the functions below answer '' and the callers hide the button or
// say the service is not set up. Tests give their own values with setServices().

const ENV = (typeof import.meta !== 'undefined' && import.meta.env) || {};

// An https address (http only for a machine's own loopback, to try a relay locally), without a trailing slash.
function clean(value) {
    const s = String(value || '').trim().replace(/\/+$/, '');
    if (!s) return '';
    try {
        const u = new URL(s);
        if (u.protocol === 'https:') return s;
        if (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return s;
    } catch { /* not an address */ }
    return '';
}

const fromEnv = () => ({
    // kaona-api: the account, the sync, the shared links, Jam, the updates.
    api: clean(ENV.VITE_KAONA_API),
    // Where a bug report is sent.
    bugReport: clean(ENV.VITE_BUG_REPORT_URL),
    // The page that hosts the Spotify Web Playback SDK, and the origin that serves the YouTube relay page.
    spotifyRelay: clean(ENV.VITE_SPOTIFY_RELAY),
    youtubeRelayOrigin: clean(ENV.VITE_YOUTUBE_RELAY_ORIGIN),
    // MyDiscover's page.
    mydiscover: clean(ENV.VITE_MYDISCOVER_URL),
    // The folder of the legal pages: <base>/terms, <base>/privacy, <base>/support.
    legalBase: clean(ENV.VITE_LEGAL_BASE_URL),
    // The picture Discord shows when a song has no cover of its own.
    icon: clean(ENV.VITE_KAONA_ICON_URL),
    // Told to MusicBrainz and the lyrics service in the User-Agent, so that they can reach the app's authors.
    contact: clean(ENV.VITE_CONTACT_URL),
    // The demonstration catalogues (music, video) and the relay of the film database, when the build names them;
    // otherwise the app asks kaona-api's public configuration (demo-sources.js).
    demoMusic: clean(ENV.VITE_DEMO_MUSIC_URL),
    demoVideo: clean(ENV.VITE_DEMO_VIDEO_URL),
    movieRelay: clean(ENV.VITE_MOVIE_RELAY_URL),
    // Former addresses of the Uppwind catalogue, read as the current one (comma separated hosts).
    uppwindOldHosts: String(ENV.VITE_UPPWIND_OLD_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean),
});

let current = fromEnv();

/** The configured addresses (a service not set up is ''). */
export const services = () => current;

/** A test's own addresses, over the ones in force (each cleaned as the environment's are); without an argument: back to the environment. */
export function setServices(partial) {
    if (!partial) { current = fromEnv(); return; }
    const next = { ...current };
    for (const [k, v] of Object.entries(partial)) next[k] = Array.isArray(v) ? v.map((h) => String(h).trim().toLowerCase()).filter(Boolean) : clean(v);
    current = next;
}

/** The address of a path of a service, or '' when that service is not set up. */
export function serviceUrl(name, path = '') {
    const base = current[name];
    return typeof base === 'string' && base ? base + path : '';
}

/** The legal pages of the configured site ('' each when there is none). */
export function legalUrls() {
    const b = current.legalBase;
    return { terms: b ? b + '/terms' : '', privacy: b ? b + '/privacy' : '', support: b ? b + '/support' : '' };
}

/** Whether the songs that follow are given to Spotify's player with the one to play (spotify-engine.js `upcoming`): on
 *  in the app, unless the build says 0; off in the browser. */
export const spotifyAhead = (platform, env = ENV) => !!platform && platform.kind === 'tauri' && env.VITE_SPOTIFY_AHEAD !== '0';

/** The User-Agent of the services that ask for a way to reach the app's authors. */
export const userAgent = () => 'Kaona/0.1.0' + (current.contact ? ` (${current.contact})` : '');
