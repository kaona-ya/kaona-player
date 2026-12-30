// Spotify songs are played by Spotify itself, through its official SDK or
// Spotify Connect, for the administrator account and the accounts where Spotify
// is strict (spotify-admin.js; an account not known yet: the fallback). Only Spotify's official means, never the audio
// itself: the Web Playback SDK in the web version when
// the browser has Widevine, and in the Windows app in a page of its own
// (spotify-relay.js: Spotify's script kept away from the app), otherwise
// Spotify Connect, which drives a Spotify
// app (on the computer, the phone…). Premium is required either way.
//
// The player of Kaona gets a silent clock of the song's length (as for
// YouTube, youtube-dock.js) and stays the master: play, pause, seek, next and
// volume go to Spotify; Spotify's position puts the clock right. A song Spotify
// will not play (no device awake, no Premium) goes to the fallback, which plays
// it from another source.
//
// API (for the iPhone session, mobile.js):
//   attach(player), setAudio(clock), start()          wiring (app.js)
//   ready, mode ('sdk' | 'connect' | null), device   state
//   devices() → [{ id, name, type, is_active }]       Spotify's devices
//   useDevice(id)                                     where Spotify plays (Connect)
//   playContext(uri)                                  a playlist that is not the user's, in Spotify
//   onChange(cb) → unsubscribe                        mode, device or readiness changed
//
// Off on the iPhone (`enabled: false`): spotify-app.js hands the songs to the
// Spotify app there, so only one of them ever drives Spotify.
//
// « Here » (library.setSpotifyHere): Spotify plays on this device, inside
// Kaona (SDK, relay) or on the Connect device chosen on this device
// (useDevice, kept in this device's storage). Only then does a song that
// failed (a file, a name of Découvrir) play from Spotify instead: never on
// another device of the account that happens to be active (a Linux
// WebKitGTK has no DRM, and its fallback would start another device).

import { createRelayPlayer, spotifyRelayUrl } from './spotify-relay.js';
import { t as tr } from './i18n.js';
import { failureWords } from './offline-next.js';
import { BRAND } from '../config/brand.js';

const SDK_URL = 'https://sdk.scdn.co/spotify-player.js';
const PICKED_KEY = 'kaona:spotify-device'; // the Connect device chosen on this device (never synced)
const POLL_MS = 2500;

async function hasWidevine() {
    try {
        if (!navigator.requestMediaKeySystemAccess) return false;
        await navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{ initDataTypes: ['cenc'], audioCapabilities: [{ contentType: 'audio/mp4;codecs="mp4a.40.2"', robustness: 'SW_SECURE_CRYPTO' }] }]);
        return true;
    } catch { return false; }
}

function loadSdk() {
    if (window.Spotify && window.Spotify.Player) return Promise.resolve(window.Spotify);
    return new Promise((resolve, reject) => {
        window.onSpotifyWebPlaybackSDKReady = () => resolve(window.Spotify);
        const s = document.createElement('script');
        s.src = SDK_URL;
        s.async = true;
        s.onerror = () => reject(new Error(tr('spotifyEngine.sdkLoad')));
        document.head.append(s);
    });
}

export function createSpotifyEngine({ library, kaona, platform, toast = () => {}, onFail = () => {}, pollMs = POLL_MS, tickMs = 250, enabled = true, allowed = () => true }) {
    let player = null;      // Kaona's player
    let audio = null;       // its silent clock
    let mode = null;        // 'sdk' | 'connect' | null
    let ready = false;
    let device = null;      // { id, name }
    let sdk = null;         // Spotify.Player
    let cur = null;         // { trackId, id, uri, startedAt } the song Spotify plays for Kaona
    let sp = { playing: false, positionMs: 0, at: 0, id: '' }; // what Spotify says
    let hold = false;       // Kaona wants to play, the clock waits for Spotify
    let ignoreSeek = null;
    // A seek of the user sent to Spotify: for a few seconds, a position far from it is Spotify's old one
    // (a poll or an event under way), not taken, or the clock went back there (Lucas, 17 Nov.).
    let userSeek = null; // { at, ms }
    const seekWindow = () => !!(userSeek && Date.now() - userSeek.at < 6000);
    const fromSpotify = (next) => {
        if (userSeek && Date.now() - userSeek.at < 6000) {
            if (Math.abs(next.positionMs - userSeek.ms) > 2000) return { ...next, positionMs: sp.positionMs + (sp.playing ? Date.now() - sp.at : 0) };
            userSeek = null;
        }
        return next;
    };
    let pollTimer = 0;
    let tickTimer = 0;
    let starting = false;
    const store = (() => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } })();
    let picked = (() => { try { return (store && store.getItem(PICKED_KEY)) || ''; } catch { return ''; } })();
    const here = () => allowed() && (mode === 'sdk' || (mode === 'connect' && !!device && !!picked && device.id === picked));
    if (enabled && typeof library.setSpotifyHere === 'function') library.setSpotifyHere(here);
    // Spotify said this account is not Premium: every song it refuses then says so, not only the first.
    const needPremium = (v) => { if (typeof library.setSpotifyNeedsPremium === 'function') library.setSpotifyNeedsPremium(v); };
    const listeners = new Set();
    const changed = () => { for (const f of listeners) { try { f(); } catch { /* ignore */ } } };
    const client = () => { const s = library.spotifyServer; return s ? library.clientOf(s.id) : null; };
    // Spotify may play a song under its id for the market (relinking): the one Kaona asked for is in linked_from.
    const asked = (item) => (item.linked_from && item.linked_from.id) || item.id || '';

    // ----- Which way Spotify plays -------------------------------------------

    async function start() {
        // Off: the library's Spotify switch is spotify-app.js's, left as it is.
        if (!enabled || starting) return;
        // Not the administrator account (or no longer): no SDK, no Connect; Spotify's songs go to the fallback.
        if (!allowed()) {
            leave();
            setMode(null);
            return;
        }
        // Already playing through the SDK (web) or the relay (Windows): nothing to redo.
        if (mode === 'sdk' && sdk && device) return;
        starting = true;
        try {
            const c = client();
            if (!c) leave(); // Spotify removed: its player goes with it
            if (!c || !kaona.isSignedIn() || typeof kaona.spotifyStatus !== 'function') { setMode(null); return; }
            const st = await kaona.spotifyStatus().catch(() => null);
            if (!st || !st.linked || !st.canPlay) { if (st && !st.linked) needPremium(false); setMode(null); return; }
            // Windows' WebView2 has Widevine too: Spotify plays inside Kaona there.
            const relay = platform.kind === 'tauri' && platform.os === 'windows';
            if ((platform.kind === 'web' || relay) && st.canStream && await hasWidevine()) {
                try { await startSdk(c); return; } catch (e) { console.warn('[spotify] SDK', e.message || e); }
            }
            setMode('connect');
            // The device that plays now, else one like this one (the app on this computer, this phone).
            await pickDevice(c).catch(() => {});
        } finally { starting = false; }
    }

    /// Spotify's player in the page stopped and let go (the source removed, the account no longer allowed).
    function leave() {
        if (sdk && typeof sdk.disconnect === 'function') { try { sdk.disconnect(); } catch { /* gone */ } }
        sdk = null;
        device = null;
        cur = null;
        hold = false;
    }

    function setMode(m) {
        mode = m;
        ready = !!m;
        // Every song starts by the Web API (/me/player/play): Spotify's pause on Kaona's app makes them
        // unplayable meanwhile (library.js spotifyOk), the other sources play them.
        library.setSpotifyPlayable(ready ? () => ready && allowed() : null, { webApi: true });
        if (ready && typeof library.forgetSpotifyFailures === 'function') library.forgetSpotifyFailures();
        changed();
    }

    async function startSdk(c) {
        const relay = platform.kind === 'tauri';
        // The app plays through the relay page: without one in this build there is no player of its own.
        if (relay && !spotifyRelayUrl()) { setMode(null); return; }
        const name = `${BRAND} (${relay ? 'Windows' : 'web'})`;
        const volume = audio ? audio.volume : 0.8;
        if (sdk && typeof sdk.disconnect === 'function') { try { sdk.disconnect(); } catch { /* gone */ } }
        if (relay) sdk = createRelayPlayer({ name, volume, getToken: () => c.token() });
        else {
            const Spotify = await loadSdk();
            sdk = new Spotify.Player({ name, getOAuthToken: (cb) => { c.token().then(cb).catch(() => {}); }, volume });
        }
        sdk.addListener('ready', ({ device_id: id }) => { device = { id, name }; needPremium(false); setMode('sdk'); });
        sdk.addListener('not_ready', () => { device = null; changed(); });
        sdk.addListener('player_state_changed', (s) => {
            if (!s) return;
            const t = s.track_window && s.track_window.current_track;
            sp = fromSpotify({ playing: !s.paused, positionMs: s.position, at: Date.now(), id: t ? asked(t) : '' });
        });
        sdk.addListener('authentication_error', () => toast(tr('spotifyEngine.authError'), 6000));
        sdk.addListener('account_error', () => { needPremium(true); toast(tr('spotifyEngine.premium'), 6000); setMode(null); });
        sdk.addListener('autoplay_failed', () => toast(tr('spotifyEngine.autoplay'), 4000));
        // Safari and phones want the first sound from a touch.
        const wake = () => { try { sdk.activateElement(); } catch { /* old SDK */ } document.removeEventListener('pointerdown', wake, true); };
        document.addEventListener('pointerdown', wake, true);
        const ok = await sdk.connect();
        if (!ok) throw new Error(tr('spotifyEngine.sdkRefused'));
    }

    let launchedAt = 0;
    async function pickDevice(c, { force = false } = {}) {
        if (mode === 'sdk') return device;
        if (device && !force) return device;
        let list = await c.devices();
        const wanted = platform.mobile ? 'Smartphone' : 'Computer';
        // No Spotify on this computer (Lucas, 18 Nov.: « aucun appareil Spotify actif, ça a lu depuis YouTube »):
        // the Spotify app is opened (spotify: link), and asked for again for ten seconds, before another device
        // (a Spotify on another machine plays there, not here) or the fallback. Once in five minutes.
        if (!list.some((x) => x.is_active || x.type === wanted) && !platform.mobile && typeof platform.openSpotifyApp === 'function' && Date.now() - launchedAt > 5 * 60 * 1000) {
            launchedAt = Date.now();
            toast(tr('spotifyEngine.launching'), 4000);
            let opened = true;
            try { await platform.openSpotifyApp(); } catch { opened = false; }
            for (let i = 0; opened && i < 10 && !list.some((x) => x.type === wanted); i++) {
                await new Promise((r) => setTimeout(r, 1000));
                list = await c.devices().catch(() => list);
            }
        }
        const d = list.find((x) => x.is_active) || list.find((x) => x.type === wanted) || list[0] || null;
        device = d ? { id: d.id, name: d.name } : null;
        if (enabled && typeof library.setSpotifyHere === 'function') library.setSpotifyHere(here);
        changed();
        return device;
    }

    // ----- Following Kaona's player --------------------------------------------

    const clockPause = () => { try { audio.pause(); } catch { /* ignore */ } };
    const clockPlay = () => { const p = audio && audio.play(); if (p && p.catch) p.catch(() => {}); };
    function clockSeek(t) { ignoreSeek = { at: Date.now(), to: t }; try { audio.currentTime = t; } catch { /* not ready */ } }
    const spPosition = () => sp.positionMs + (sp.playing ? Date.now() - sp.at : 0);

    // Each call has its number: a quick second click (another friend's song) makes the first one's
    // late answers moot, so an older request never wins nor reports a failure (20 Nov.).
    let playGen = 0;
    async function playHere(st, s) {
        // No network: Spotify cannot be asked, the fallback goes on with the songs on the device.
        if (library.offlineNow) return;
        const c = client();
        const gen = ++playGen;
        try {
            const d = await pickDevice(c);
            if (gen !== playGen) return;
            if (!d) throw Object.assign(new Error(tr('spotifyEngine.noDevice')), { status: 404 });
            cur = { trackId: st.track, id: s.id, uri: s.uri, startedAt: Date.now() };
            hold = true;
            clockPause();
            await c.play({ deviceId: d.id, uris: [s.uri], positionMs: (st.time || 0) * 1000 });
            if (gen !== playGen) return;
            needPremium(false);
            // Not playing yet for us: the clock waits until Spotify says so (poll, SDK state).
            sp = { playing: false, positionMs: (st.time || 0) * 1000, at: Date.now(), id: s.id };
        } catch (e) {
            if (gen !== playGen) return;
            const was = cur;
            cur = null;
            hold = false;
            if (e.status === 404) device = null;
            const premium = e.reason === 'PREMIUM_REQUIRED';
            if (premium) needPremium(true);
            // Spotify's pause (a 429): said once by the fallback, which plays the song from elsewhere.
            if (!e.quota) toast(premium ? tr('spotifyEngine.premium') : tr('spotifyEngine.error', { msg: failureWords(e) }), 5000);
            if (was || st.track) onFail({ trackId: st.track, message: failureWords(e) });
        }
    }

    async function follow() {
        if (!player || !ready) return;
        const st = player.state();
        const s = st.trackData && st.trackData.spotify;
        const c = client();
        if (!s || !st.track) {
            // Another song plays in Kaona: Spotify stops (it would go on with its radio).
            if (cur && c && device) { cur = null; hold = false; c.pause(device.id).catch(() => {}); }
            return;
        }
        if (!cur || cur.trackId !== st.track) {
            if (st.playing || hold) await playHere(st, s);
            else cur = { trackId: st.track, id: s.id, uri: s.uri, startedAt: 0, cued: true };
            return;
        }
        if (cur.cued && st.playing) { await playHere(st, s); return; }
        if (!st.playing && !hold && sp.playing && device) { sp.playing = false; c.pause(device.id).catch(() => {}); }
        if (st.playing && !sp.playing && !hold && device) {
            hold = true;
            clockPause();
            c.resume(device.id).catch(() => playHere(st, s));
        }
    }

    // Spotify's position puts the clock right; the clock waits while Spotify starts. Every pollMs while a
    // song starts or was just moved in (15 s), then one time in CALM_EVERY: the clock runs on its own
    // between (26 Nov., Spotify's pause on Kaona's app: 24 requests a minute per song played by Connect).
    const CALM_EVERY = 4;
    let calm = 0;
    const settled = () => !hold && !seekWindow() && !!cur && !!cur.startedAt && Date.now() - cur.startedAt > 15000;
    async function poll() {
        if (!cur || mode !== 'connect') return;
        if (settled() && (++calm % CALM_EVERY) !== 0) return;
        const c = client();
        try {
            const p = await c.playback();
            if (!p || !p.item) return;
            sp = fromSpotify({ playing: !!p.is_playing, positionMs: p.progress_ms || 0, at: Date.now(), id: asked(p.item) });
            if (p.device && (!device || device.id !== p.device.id)) { device = { id: p.device.id, name: p.device.name }; changed(); }
        } catch { /* next time */ }
    }

    function tick() {
        if (!cur || !audio || !player) return;
        const ours = sp.id === cur.id;
        if (hold && ours && sp.playing) { hold = false; clockPlay(); }
        if (hold && Date.now() - cur.startedAt > 12000) {
            // Spotify never started: say it, and let the fallback find it elsewhere.
            hold = false;
            const t = cur.trackId;
            cur = null;
            onFail({ trackId: t, message: tr('spotifyEngine.noStart') });
            return;
        }
        // A seek under way (audio.seeking: the user's, its « seeking » event not handled yet) or just sent to
        // Spotify: the clock is left alone (Lucas, 18 Nov.: « je ne peux pas avancer dans la lecture » while
        // playing; paused, nothing pulled it back).
        if (audio.seeking || seekWindow()) return;
        if (ours && sp.playing && !audio.paused) {
            const want = spPosition() / 1000;
            if (Math.abs(audio.currentTime - want) > 1.5) clockSeek(want);
        }
        // Paused in the Spotify app: Kaona pauses too.
        if (ours && !sp.playing && !hold && !audio.paused && Date.now() - sp.at < pollMs * 2 * CALM_EVERY) { try { player.pause(); } catch { /* ignore */ } }
    }

    function setAudio(a) {
        if (!a || a === audio) return;
        audio = a;
        audio.addEventListener('seeking', () => {
            if (!cur || !device) return;
            const ig = ignoreSeek;
            if (ig && Date.now() - ig.at < 1500 && Math.abs(audio.currentTime - ig.to) < 0.5) { ignoreSeek = null; return; }
            const ms = audio.currentTime * 1000;
            sp = { ...sp, positionMs: ms, at: Date.now() };
            userSeek = { at: Date.now(), ms };
            client().seek(ms, device.id).catch((e) => { userSeek = null; toast(tr('spotifyEngine.error', { msg: e.message || e }), 4000); });
        });
        let volTimer = 0;
        audio.addEventListener('volumechange', () => {
            clearTimeout(volTimer);
            volTimer = setTimeout(() => {
                const v = audio.muted ? 0 : audio.volume;
                if (sdk && mode === 'sdk') sdk.setVolume(v).catch(() => {});
                else if (cur && device) client().volume(v * 100, device.id).catch(() => {});
            }, 400);
        });
    }

    function attach(p) {
        player = p;
        p.on(() => { follow().catch(() => {}); });
        clearInterval(tickTimer);
        tickTimer = setInterval(tick, tickMs);
        clearInterval(pollTimer);
        pollTimer = setInterval(() => { poll().catch(() => {}); }, pollMs);
    }

    // ----- What the screens use ------------------------------------------------

    async function devices() { const c = allowed() ? client() : null; return c ? c.devices() : []; }
    async function useDevice(id) {
        const c = client();
        const list = await c.devices();
        const d = list.find((x) => x.id === id);
        if (!d) throw new Error(tr('spotifyEngine.deviceGone'));
        device = { id: d.id, name: d.name };
        // Chosen here: the songs that fail may play from Spotify on it.
        picked = d.id;
        try { if (store) store.setItem(PICKED_KEY, d.id); } catch { /* private mode */ }
        if (typeof library.setSpotifyHere === 'function') library.setSpotifyHere(here); // the alternatives worked out again
        if (cur && sp.playing) await c.transfer(d.id, true).catch(() => {});
        changed();
        return device;
    }
    /// A playlist that is not the user's (Spotify gives Kaona no song of it): it
    /// plays in Spotify, from its first song; Kaona's own player stops.
    async function playContext(uri) {
        const c = allowed() ? client() : null;
        if (!c) throw new Error(tr('spotifyEngine.notLinked'));
        const d = await pickDevice(c);
        if (!d) throw new Error(tr('spotifyEngine.noDevice'));
        if (player) { try { player.pause(); } catch { /* ignore */ } }
        cur = null;
        await c.play({ deviceId: d.id, contextUri: uri });
        return d;
    }

    function stop() { clearInterval(tickTimer); clearInterval(pollTimer); }

    return {
        stop, attach, setAudio, start, devices, useDevice, playContext,
        /** What Spotify is doing here, for a look from outside (DevTools, Kaolu Player's tests). */
        status: () => ({ mode, ready, device: device && device.name, here: here() }),
        onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
        get ready() { return ready; },
        get mode() { return mode; },
        get device() { return device; },
        /// Spotify plays on this device (above): a failed song may become Spotify's.
        get here() { return here(); },
        /// Kaona plays, the clock waits for Spotify to start (Connect shows « lecture »).
        get starting() { return !!(cur && hold); },
    };
}
