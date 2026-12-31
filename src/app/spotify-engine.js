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

export function createSpotifyEngine({ library, kaona, platform, toast = () => {}, onFail = () => {}, pollMs = POLL_MS, tickMs = 250, retryMs = [5000, 10000, 20000, 40000, 60000], comingMs = 8000, transferMs = 400, enabled = true, allowed = () => true, relayPlayer = createRelayPlayer, widevine = hasWidevine, startMs = 12000, nudgeMs = 2500, settleMs = 900, log = () => {} }) {
    let player = null;      // Kaona's player
    let audio = null;       // its silent clock
    let mode = null;        // 'sdk' | 'connect' | null
    let ready = false;
    let device = null;      // { id, name }
    let sdk = null;         // Spotify.Player
    let cur = null;         // { trackId, id, uri, startedAt } the song Spotify plays for Kaona
    let sp = { playing: false, positionMs: 0, at: 0, id: '' }; // what Spotify says
    let hold = false;       // Kaona wants to play, the clock waits for Spotify
    let holdAt = 0;         // since when (each start and each resume has its own time)
    let holdFrom = 0;       // from which position, ms
    let nudged = false;     // Spotify was looked at once already, for this wait
    let wanted = null;      // the bar moved during the wait: sent once Spotify plays, ms
    let answerMs = 0;       // how long Spotify took to answer the request (the journal)
    let toldAt = 0;         // the last state the SDK gave of the current song
    const holdClock = (fromMs) => { hold = true; holdAt = Date.now(); holdFrom = fromMs; nudged = false; wanted = null; answerMs = 0; clockPause(); };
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

    // The status could not be read (the network, the server): asked again by itself, a little later each time.
    // Until then Spotify's songs would go to the other sources for the whole session.
    let retryTimer = 0;
    let retries = 0;
    let comingUntil = 0; // Spotify is on its way: a song asked for now may wait for it (library.js spotifySoon)
    const waiters = new Set();
    function stopRetry() { clearTimeout(retryTimer); retryTimer = 0; }
    function retryLater() {
        stopRetry();
        const ms = retryMs[Math.min(retries++, retryMs.length - 1)];
        retryTimer = setTimeout(() => { retryTimer = 0; start().catch(() => {}); }, ms);
        if (retryTimer && retryTimer.unref) retryTimer.unref();
    }
    const coming = {
        pending: () => enabled && allowed() && !ready && Date.now() < comingUntil,
        wait: () => new Promise((resolve) => {
            const done = () => { clearTimeout(timer); waiters.delete(done); resolve(); };
            const timer = setTimeout(done, Math.max(0, comingUntil - Date.now()));
            waiters.add(done);
        }),
    };
    if (enabled && typeof library.setSpotifyComing === 'function') library.setSpotifyComing(coming);
    const noMoreWaiting = () => { comingUntil = 0; for (const f of [...waiters]) f(); };

    async function start() {
        // Off: the library's Spotify switch is spotify-app.js's, left as it is.
        if (!enabled || starting) return;
        // Not the administrator account (or no longer): no SDK, no Connect; Spotify's songs go to the fallback.
        if (!allowed()) {
            stopRetry();
            leave();
            setMode(null);
            return;
        }
        // Already playing through the SDK (web) or the relay (Windows): nothing to redo.
        if (mode === 'sdk' && sdk && device) return;
        starting = true;
        stopRetry();
        try {
            const c = client();
            if (!c) leave(); // Spotify removed: its player goes with it
            if (!c || !kaona.isSignedIn() || typeof kaona.spotifyStatus !== 'function') { setMode(null); return; }
            if (!ready && !retries) comingUntil = Date.now() + comingMs;
            const st = await kaona.spotifyStatus().catch(() => null);
            if (!st) { retryLater(); if (mode !== 'connect') setMode(null); return; }
            retries = 0;
            if (!st.linked || !st.canPlay) { if (!st.linked) needPremium(false); noMoreWaiting(); setMode(null); return; }
            // Windows' WebView2 has Widevine too: Spotify plays inside Kaona there.
            const relay = platform.kind === 'tauri' && platform.os === 'windows';
            if ((platform.kind === 'web' || relay) && st.canStream && await widevine()) {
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
        if (ready) noMoreWaiting();
        // Every song starts by the Web API (/me/player/play): Spotify's pause on Kaona's app makes them
        // unplayable meanwhile (library.js spotifyOk), the other sources play them.
        library.setSpotifyPlayable(ready ? () => ready && allowed() : null, { webApi: true });
        if (ready && typeof library.forgetSpotifyFailures === 'function') library.forgetSpotifyFailures();
        changed();
    }

    async function startSdk(c) {
        const relay = platform.kind === 'tauri';
        // The app plays through the relay page: without one in this build there is no player of its own.
        if (relay && relayPlayer === createRelayPlayer && !spotifyRelayUrl()) { setMode(null); return; }
        const name = `${BRAND} (${relay ? 'Windows' : 'web'})`;
        const volume = audio ? audio.volume : 0.8;
        if (sdk && typeof sdk.disconnect === 'function') { try { sdk.disconnect(); } catch { /* gone */ } }
        if (relay) sdk = relayPlayer({ name, volume, getToken: () => c.token() });
        else {
            const Spotify = await loadSdk();
            sdk = new Spotify.Player({ name, getOAuthToken: (cb) => { c.token().then(cb).catch(() => {}); }, volume });
        }
        sdk.addListener('ready', ({ device_id: id }) => { device = { id, name }; needPremium(false); setMode('sdk'); });
        sdk.addListener('not_ready', () => { console.warn('[spotify] SDK not ready'); device = null; changed(); });
        for (const ev of ['initialization_error', 'playback_error']) sdk.addListener(ev, (e) => console.warn(`[spotify] SDK ${ev}`, String((e && e.message) || '').slice(0, 200)));
        sdk.addListener('player_state_changed', (s) => {
            if (!s) return;
            const t = s.track_window && s.track_window.current_track;
            // `loading`: the song is being fetched, there is no sound yet even when it is not paused.
            heard({ playing: !s.paused, loading: !!s.loading, positionMs: s.position, at: Date.now(), id: t ? asked(t) : '' });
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

    // Spotify's player says « paused » for an instant between two states (a song starting, a seek): taken only if it
    // lasts, or Kaona paused and asked for the song again, and the sound broke up.
    let settling = 0;
    function heard(next) {
        clearTimeout(settling);
        const mine = !!cur && next.id === cur.id;
        if (mine && !hold && !next.playing && sp.id === cur.id && sp.playing) {
            settling = setTimeout(() => { sp = fromSpotify({ ...next, at: Date.now() }); }, settleMs);
            if (settling && settling.unref) settling.unref();
            return;
        }
        if (mine) toldAt = Date.now();
        sp = fromSpotify(next);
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

    // « Restriction violated »: Spotify's player refuses the command in its present state (it is not the account's
    // active device yet, or it takes no song on its own). The device is made the active one, then the song asked for
    // again; last, the song from its album. What worked once is asked for first the next times.
    const WAYS = ['direct', 'transfer', 'album'];
    let way = 'direct';
    const restricted = (e) => !!e && e.status === 403 && /restriction/i.test(e.said || '');
    async function startSong(c, d, s, positionMs, current) {
        const run = {
            direct: () => c.play({ deviceId: d.id, uris: [s.uri], positionMs }),
            transfer: async () => {
                await c.transfer(d.id, false);
                await new Promise((r) => setTimeout(r, transferMs));
                if (current()) await run.direct();
            },
            album: async () => {
                const contextUri = await c.albumUriOf(s.id);
                if (!contextUri) throw Object.assign(new Error(tr('spotifyEngine.noStart')), { status: 403, said: 'no album' });
                if (current()) await c.play({ deviceId: d.id, contextUri, offset: s.uri, positionMs });
            },
        };
        let first = null;
        for (const w of [way, ...WAYS.filter((x) => x !== way)]) {
            if (!current()) return;
            try {
                await run[w]();
                if (first) console.warn('[spotify] play', `started (${w})`, s.uri);
                // The device is active once transferred to: the next song starts on it directly.
                if (current()) way = w === 'transfer' ? 'direct' : w;
                return;
            } catch (e) {
                if (!first) first = Object.assign(e, { way: w });
                if (!restricted(first)) throw first;
                // A song Spotify no longer plays is refused the same way: nothing to insist on.
                if (w === first.way && await c.playableNow(s.id).catch(() => null) === false) throw Object.assign(first, { way: w + ', not playable at Spotify' });
                if (w !== first.way) console.warn('[spotify] play', `${w}: ${e.status || ''} ${e.said || (e && e.message) || e}`, s.uri);
                if (e.quota) throw e;
            }
        }
        throw first;
    }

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
            const asking = Date.now();
            holdClock((st.time || 0) * 1000);
            nudged = true; // not before the answer
            await startSong(c, d, s, (st.time || 0) * 1000, () => gen === playGen);
            if (gen !== playGen) return;
            needPremium(false);
            answerMs = Date.now() - asking;
            if (hold) { holdAt = Date.now(); nudged = false; }
            // Not playing yet for us: the clock waits until Spotify says so (poll, SDK state), unless its
            // player said it before the answer came.
            if (!(sp.id === s.id && toldAt >= asking)) sp = { playing: false, positionMs: (st.time || 0) * 1000, at: Date.now(), id: s.id };
        } catch (e) {
            console.warn('[spotify] play', `${e.status || ''} ${[e.said, e.reason].filter(Boolean).join(' ') || (e && e.message) || e}`.trim(), s.uri, `(${mode || 'off'}${e.way ? ', ' + e.way : ''})`);
            if (gen !== playGen) return;
            const was = cur;
            cur = null;
            hold = false;
            if (e.status === 404) device = null;
            const premium = e.reason === 'PREMIUM_REQUIRED';
            if (premium) needPremium(true);
            // Spotify's pause (a 429): said once by the fallback, which plays the song from elsewhere.
            if (!e.quota) toast(premium ? tr('spotifyEngine.premium') : e.whole ? failureWords(e) : tr('spotifyEngine.error', { msg: failureWords(e) }), 5000);
            if (was || st.track) onFail({ trackId: st.track, message: failureWords(e), whole: !!e.whole });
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
            holdClock(sp.positionMs);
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

    function seekTo(ms) {
        sp = { ...sp, positionMs: ms, at: Date.now() };
        userSeek = { at: Date.now(), ms };
        client().seek(ms, device.id).catch((e) => { userSeek = null; toast(tr('spotifyEngine.error', { msg: e.message || e }), 4000); });
    }

    /// Spotify plays: the clock goes, and a bar moved during the wait is sent.
    function release() {
        hold = false;
        log(`[spotify] son après ${Date.now() - holdAt + answerMs} ms (réponse ${answerMs} ms${nudged ? ', relancé' : ''}) ${cur.uri}`);
        clockPlay();
        const ms = wanted;
        wanted = null;
        if (ms !== null && device && Math.abs(ms - spPosition()) > 1500) seekTo(ms);
    }

    /// Nothing heard from Spotify's own player for a moment: it is asked what it plays, and woken up if it stands still.
    async function nudge() {
        const gen = playGen;
        const c = client();
        const waiting = () => gen === playGen && hold && !!cur && !!device && !!c;
        try {
            if (waiting() && sp.id === cur.id && !toldNow()) {
                const p = await c.playback();
                if (!waiting() || toldNow() || !p || !p.item || asked(p.item) !== cur.id) return;
                sp = fromSpotify({ playing: !!p.is_playing, positionMs: p.progress_ms || 0, at: Date.now(), id: cur.id });
            }
            if (waiting() && sp.id === cur.id && !sp.playing && !sp.loading) await c.resume(device.id);
        } catch { /* the wait goes on, then the fallback */ }
    }
    const toldNow = () => !!cur && toldAt >= cur.startedAt;

    function tick() {
        if (!cur || !audio || !player) return;
        const ours = sp.id === cur.id;
        const waited = Date.now() - holdAt;
        // While Spotify loads there is no sound: the bar waits too (not for ever, should it never say it is done).
        if (hold && ours && sp.playing && !(sp.loading && waited < startMs * 2 / 3)) release();
        // The player of Kaona may start its clock on its own once the song is there: not before the sound.
        else if (hold && !audio.paused) clockPause();
        if (hold && !nudged && mode === 'sdk' && waited > nudgeMs) { nudged = true; nudge(); }
        if (hold && waited > startMs) {
            // Spotify never started: say it, and let the fallback find it elsewhere.
            hold = false;
            const t = cur.trackId;
            console.warn('[spotify] play', `no sound after ${waited} ms (${mode || 'off'}, ${ours && sp.loading ? 'loading' : ours ? 'paused' : 'nothing heard'})`, cur.uri);
            cur = null;
            // From its album, another version of the song may have started instead: stopped before the fallback plays.
            if (way === 'album' && sp.playing && device && client()) { sp.playing = false; client().pause(device.id).catch(() => {}); }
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
            // Spotify has not started yet: there is nothing to move, it is done once it plays.
            if (hold) { wanted = Math.abs(ms - holdFrom) > 1500 ? ms : null; return; }
            // Started from its album, Spotify went on to the next song by itself: the one of Kaona is started again there.
            if (way === 'album' && sp.id && sp.id !== cur.id && !hold && player) { cur = null; follow().catch(() => {}); return; }
            seekTo(ms);
        });
        // A level that keeps moving (a slider, the sleep timer) goes on the way too: to Spotify's player here, a
        // message costs nothing; by the Web API, once it has stopped.
        let volTimer = 0;
        audio.addEventListener('volumechange', () => {
            const here = !!sdk && mode === 'sdk';
            if (here && volTimer) return;
            clearTimeout(volTimer);
            volTimer = setTimeout(() => {
                volTimer = 0;
                const v = audio.muted ? 0 : audio.volume;
                if (sdk && mode === 'sdk') sdk.setVolume(v).catch(() => {});
                else if (cur && device) client().volume(v * 100, device.id).catch(() => {});
            }, here ? 100 : 400);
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

    function stop() { clearTimeout(settling); stopRetry(); noMoreWaiting(); clearInterval(tickTimer); clearInterval(pollTimer); }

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
