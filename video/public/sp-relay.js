// The relay of Kaona's Windows app to Spotify's official player (the Web
// Playback SDK), served at https://lucasmoreau.fr/kaona-player/sp-relay.html.
//
// The app could run the SDK itself, but the SDK is a script of Spotify's,
// and a script in the app's page can call everything the app can (its
// database, its files). Framed from another address, it cannot: this page
// runs the SDK and speaks to the app by messages only (src/app/spotify-relay.js).
//
//   app → here   { kaona: 'sp', type: 'init', name, volume }
//                { kaona: 'sp', type: 'token', token }      the answer to 'need-token'
//                { kaona: 'sp', type: 'volume', value } | { type: 'wake' }
//   here → app   { kaona: 'sp', type: 'loaded' }            ready for 'init'
//                { kaona: 'sp', type: 'need-token' }
//                { kaona: 'sp', type: 'event', name, data } the SDK's events
//                { kaona: 'sp', type: 'connected', ok }
//
// Messages come from the apps only, and go back to the one that framed it.

(() => {
    // The Windows app, and its dev build (Vite on localhost:1420).
    const APPS = ['http://tauri.localhost', 'https://tauri.localhost', 'http://localhost:1420'];
    if (window.parent === window) return;
    let app = null;          // the origin of the app that framed this page
    let player = null;
    const tokenWaiters = [];
    const send = (msg) => { if (app) window.parent.postMessage({ kaona: 'sp', ...msg }, app); };

    function loadSdk() {
        if (window.Spotify && window.Spotify.Player) return Promise.resolve(window.Spotify);
        return new Promise((resolve, reject) => {
            window.onSpotifyWebPlaybackSDKReady = () => resolve(window.Spotify);
            const s = document.createElement('script');
            s.src = 'https://sdk.scdn.co/spotify-player.js';
            s.async = true;
            s.onerror = () => reject(new Error('le lecteur Spotify ne se charge pas'));
            document.head.append(s);
        });
    }

    async function init({ name, volume }) {
        if (player) return;
        const Spotify = await loadSdk();
        player = new Spotify.Player({
            name: String(name || 'Kaona'),
            volume: Number.isFinite(volume) ? volume : 0.8,
            getOAuthToken: (cb) => { tokenWaiters.push(cb); send({ type: 'need-token' }); },
        });
        for (const ev of ['ready', 'not_ready', 'player_state_changed', 'authentication_error', 'account_error', 'autoplay_failed', 'initialization_error', 'playback_error']) {
            player.addListener(ev, (data) => {
                // The state is plain data; an error keeps its message only.
                const plain = data && data.message !== undefined && Object.keys(data).length <= 1 ? { message: data.message } : data;
                send({ type: 'event', name: ev, data: plain ? JSON.parse(JSON.stringify(plain)) : null });
            });
        }
        send({ type: 'connected', ok: await player.connect() });
    }

    window.addEventListener('message', (e) => {
        if (!APPS.includes(e.origin) || e.source !== window.parent) return;
        const m = e.data;
        if (!m || m.kaona !== 'sp') return;
        app = e.origin;
        if (m.type === 'init') init(m).catch((err) => send({ type: 'event', name: 'initialization_error', data: { message: err.message || String(err) } }));
        else if (m.type === 'token') { const cbs = tokenWaiters.splice(0); for (const cb of cbs) cb(String(m.token || '')); }
        else if (m.type === 'volume' && player) player.setVolume(Math.max(0, Math.min(1, Number(m.value) || 0))).catch(() => {});
        else if (m.type === 'wake' && player) { try { player.activateElement(); } catch { /* older SDK */ } }
    });
    // The app waits for this before 'init' (it does not know when the page is up).
    for (const o of APPS) { try { window.parent.postMessage({ kaona: 'sp', type: 'loaded' }, o); } catch { /* not that one */ } }
})();
