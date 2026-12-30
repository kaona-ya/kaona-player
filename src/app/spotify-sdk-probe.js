// An administrator's test: can Spotify's official Web Playback SDK start in this app's web view?
// It loads Spotify's own script, creates a Spotify.Player, connects it and says what came first:
// `ready` (a device exists) or the SDK's error. It never plays anything and never touches the audio.
// The answer is only shown; nothing is kept and no other feature depends on it.


const SDK_URL = 'https://sdk.scdn.co/spotify-player.js';
const ERRORS = ['initialization_error', 'authentication_error', 'account_error', 'playback_error'];

/// What the account may see this test: kaona-api's isAdmin === true, nothing else.
export function sdkProbeAllowed(kaona) {
    return !!kaona && typeof kaona.isAdmin === 'function' && kaona.isAdmin() === true;
}

function loadSdk(win, doc) {
    if (win.Spotify && win.Spotify.Player) return Promise.resolve(win.Spotify);
    return new Promise((resolve, reject) => {
        win.onSpotifyWebPlaybackSDKReady = () => resolve(win.Spotify);
        const s = doc.createElement('script');
        s.src = SDK_URL;
        s.async = true;
        s.onerror = () => reject(new Error('script_not_loaded'));
        doc.head.append(s);
    });
}

/// Tries the SDK once. Resolves { ok: true, state: 'ready' } or { ok: false, state, message }.
export async function probeSpotifySdk({ kaona, win = globalThis.window, doc = globalThis.document, timeoutMs = 20000 } = {}) {
    if (!sdkProbeAllowed(kaona)) return { ok: false, state: 'not_allowed', message: 'not allowed' };
    let player = null;
    let timer = null;
    const done = (r) => { clearTimeout(timer); try { if (player && player.disconnect) player.disconnect(); } catch { /* gone */ } return r; };
    try {
        const tok = await kaona.spotifyToken();
        if (!tok || !tok.accessToken) return { ok: false, state: 'no_token', message: 'no token' };
        const Spotify = await Promise.race([
            loadSdk(win, doc),
            new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), timeoutMs); }),
        ]);
        player = new Spotify.Player({ name: 'Kaona (test)', getOAuthToken: (cb) => cb(tok.accessToken), volume: 0 });
        const first = new Promise((resolve) => {
            player.addListener('ready', () => resolve({ ok: true, state: 'ready' }));
            for (const e of ERRORS) player.addListener(e, (m) => resolve({ ok: false, state: e, message: (m && m.message) || '' }));
        });
        const limit = new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false, state: 'timeout', message: 'no ready event' }), timeoutMs); });
        const connected = player.connect().then((c) => (c ? null : { ok: false, state: 'connect_refused', message: 'connect() false' }), (e) => ({ ok: false, state: 'connect_error', message: String((e && e.message) || e) }));
        // connect() false can come before an error event that explains it: the event gets a moment.
        const r = await Promise.race([first, limit, connected.then((x) => x && Promise.race([first, new Promise((res) => setTimeout(() => res(x), 1500))]))]);
        return done(r || await Promise.race([first, limit]));
    } catch (e) {
        return done({ ok: false, state: 'error', message: String((e && e.message) || e) });
    }
}
