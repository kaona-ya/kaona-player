// Spotify's songs, played by the phone's Spotify app and driven from Kaona
// (Spotify Connect, Premium). Kaona's own player never plays Spotify's audio:
// when it comes to a Spotify song, it pauses and hands that song, and the
// Spotify songs after it in the queue, to the Spotify app, which plays on in
// the background and on the lock screen (YouTube, the fallback, cannot). The
// mini-player and « en cours » then show and drive Spotify like another
// device (mobile.js, remote control mode).
//
// The Spotify app is among the Web API's devices only while it runs. When it
// does not, the song goes to the fallback at once (his own copy, SoundCloud,
// YouTube): Lucas does not want Kaona to leave for Spotify (29 oct.), and
// waking it took 20-30 s. `switchApp: true` brings back the iOS SDK's wake
// (ios-bridge.js → WidgetBridge.swift → SpotifyBridge.swift: Spotify opens,
// starts the song and comes back to Kaona; Kaona in front only).
//
// iPhone only for now. kaona-api grants the playback scopes (`canPlay`); a
// Spotify link made before them must be made again. 'off' in localStorage
// (kaona:spotify-app) turns it off: the fallback as before.

import { t as tr, dateLocale } from './i18n.js';
import { upcomingAll } from './queue-ahead.js';
import { spotifyBlocked, spotifyPausedUntil, pauseSpotify, retryAfterMs } from '../sources/spotify.js';

const API = 'https://api.spotify.com/v1';
const DEVICE_KEY = 'kaona:spotify-device';
const OFF_KEY = 'kaona:spotify-app';
// Lucas, 26 Nov. (« Titres likés », screen locked): about fifty Next, then back to the first song. Kaona sleeps
// while Spotify plays, so Spotify gets the songs far ahead at once (queue-ahead.js: past the player's 80): up to
// MAX_URIS, SAFE_URIS when Spotify refuses so long a list (any refusal but the token, Premium, the device, the quota).
const MAX_URIS = 300;
const SAFE_URIS = 100;

const POLL_MS = 3000;
// 12 Dec. (Spotify's quota): a look every 3 s all through a song was about 1 200 requests an hour. In the
// middle of a song nothing is expected (the bar counts on by itself), so a look every 15 s; every 3 s again
// near its end (the next song, the end of the list sent), just after a song was sent, a command or a move.
const SLOW_MS = 15000;
const NEAR_END_MS = 20000;
const FRESH_MS = 10000;

/// When Spotify is looked at next, from what is shown: { playing, positionMs, durationMs } now, and
/// `recent` (a song sent, a command or a move a few seconds ago, Spotify not caught up yet).
export function pollDelay({ playing = false, positionMs = 0, durationMs = 0, recent = false } = {}) {
    if (recent) return POLL_MS;
    if (playing && durationMs > 0 && durationMs - positionMs <= NEAR_END_MS) return POLL_MS;
    return SLOW_MS;
}
// The time a list sent takes to reach Spotify and play (handOff: where it goes on in the song).
const SEND_LAG_MS = 300;
// Paused that long in Spotify: the session ends, the mini-player is Kaona's again.
const IDLE_MS = 30 * 60 * 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// How long the search for Lucas's own copy may hold a Spotify song.
const OWN_COPY_MS = 2500;
const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

/// The Spotify id of a Kaona track (a Spotify source's song, or its snapshot
/// in a synced playlist), or ''.
export function spotifyTrackId(t) {
    if (!t || t.service !== 'spotify') return '';
    const m = /open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([A-Za-z0-9]{22})/.exec(String(t.permalinkUrl || ''));
    if (m) return m[1];
    const sub = String(t.subId || '');
    return /^[A-Za-z0-9]{22}$/.test(sub) ? sub : '';
}

export function createSpotifyApp({ library, kaona, getPlayer, wake, release, toast = () => {}, log = () => {}, fetchImpl, enabled = true, switchApp = false, allowed = () => true }) {
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    let ready = false;      // linked with the playback scopes
    let clientId = '';
    let session = null;     // { device, at } after a hand-off
    let busy = '';          // the track being handed over
    let skip = '';          // a Spotify track Kaona plays itself (« Cet appareil »)
    let remote = null;      // Spotify as a device, for mobile.js
    let timer = null;
    let refreshTimer = null;
    let lastPlaying = 0;
    const watchers = new Set();

    const off = () => { try { return localStorage.getItem(OFF_KEY) === 'off'; } catch { return false; } };
    // The administrator account only (spotify-admin.js): any other plays Spotify's songs from the fallback.
    const on = () => enabled && allowed() && ready && !off();

    async function refresh(force = false) {
        if (!enabled) return;
        if (!allowed()) {
            ready = false;
            if (typeof library.setSpotifyPlayable === 'function') library.setSpotifyPlayable(null);
            return;
        }
        try {
            const t = await kaona.spotifyToken({ force });
            ready = !!(t && t.canPlay);
            clientId = (t && t.clientId) || '';
        } catch {
            ready = false;
        }
        // Ready: a Spotify song plays at once in Kaona (a silent clock,
        // library.js) instead of being looked for on YouTube first; its 'play'
        // comes right away and the song goes to Spotify.
        if (typeof library.setSpotifyPlayable === 'function') library.setSpotifyPlayable(on() ? () => on() : null);
    }

    // Spotify's pause (429, Retry-After) is the one of every Spotify call of the device (sources/spotify.js,
    // kept in localStorage): until then nothing is asked here either (11 Dec.: polled every 3 s through it).
    const pausedError = () => {
        const time = new Date(spotifyPausedUntil() || Date.now()).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });
        return Object.assign(new Error(tr('spotify.paused', { time })), { status: 429, reason: 'QUOTA', quota: true });
    };

    async function api(method, path, { query, body } = {}) {
        if (spotifyBlocked()) throw pausedError();
        let tok = await kaona.spotifyToken();
        const send = (tk) => {
            const u = new URL(String(tk.apiBase || API).replace(/\/+$/, '') + path);
            for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
            return doFetch(u.href, {
                method,
                headers: { Accept: 'application/json', Authorization: `Bearer ${tk.accessToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
                body: body ? JSON.stringify(body) : (method === 'PUT' || method === 'POST' ? '' : undefined),
            });
        };
        let res = await send(tok);
        if (res.status === 401) { tok = await kaona.spotifyToken({ force: true }); res = await send(tok); }
        // Spotify's own servers out for a moment (Lucas, 24 Nov.: « Spotify Bad Gateway » on a song that plays):
        // once more after a second before it is said.
        if (res.status === 502 || res.status === 503 || res.status === 504) { await sleep(1000); res = await send(tok); }
        if (res.status === 429) { pauseSpotify(retryAfterMs(res.headers)); throw pausedError(); }
        const text = res.status === 204 ? '' : await res.text().catch(() => '');
        if (!res.ok) {
            let e = null;
            try { e = JSON.parse(text).error; } catch { /* not JSON */ }
            const reason = (e && e.reason) || '';
            const msg = reason === 'PREMIUM_REQUIRED' ? tr('spotifyApp.premiumRequired')
                : res.status === 404 ? tr('spotifyApp.appGone')
                : (e && e.message) || `HTTP ${res.status}`;
            throw Object.assign(new Error(msg), { status: res.status, reason });
        }
        try { return text ? JSON.parse(text) : null; } catch { return null; }
    }

    // ----- this phone among Spotify's devices -------------------------------------
    const saved = () => { try { return JSON.parse(localStorage.getItem(DEVICE_KEY) || 'null'); } catch { return null; } };
    const save = (d) => { try { localStorage.setItem(DEVICE_KEY, JSON.stringify({ id: d.id, name: d.name })); } catch { /* private mode */ } };

    // The phone known from an earlier wake: played on at once (a 404 if
    // Spotify sleeps, and then the wake).
    const phone = () => saved();

    // No switch: the phone's Spotify app if it runs (listed among the
    // devices, asleep in the background included), else the fallback.
    let saidClosed = false;
    async function listed() {
        const r = await api('GET', '/me/player/devices').catch(() => null);
        const devices = (r && r.devices) || [];
        const mine = saved();
        const d = devices.find((x) => mine && x.id === mine.id) || devices.find((x) => x.type === 'Smartphone' && !x.is_restricted);
        if (!d) throw Object.assign(new Error(tr('spotifyApp.notOpen')), { notOpen: true });
        save(d);
        return { device: d, progressMs: 0 };
    }

    // Spotify does not run: the SDK opens it on the song, it comes back here.
    // The phone is then the device that plays that song (or, after a while,
    // the active smartphone).
    async function wakeUp(uri) {
        if (!switchApp) return listed();
        if (!visible()) throw new Error(tr('spotifyApp.appClosed'));
        if (!clientId) throw new Error(tr('spotifyApp.noClientId'));
        log('spotify : réveil de l’app Spotify');
        wake({ clientId, uri });
        const start = Date.now();
        while (Date.now() - start < 30000) {
            await sleep(1000);
            if (!visible()) continue; // in Spotify for now
            if (spotifyBlocked()) throw pausedError(); // Spotify's pause: not asked every second for 30 s
            const pl = await api('GET', '/me/player').catch(() => null);
            const d = pl && pl.device;
            // No player yet (204: Spotify still opening): ask again next second.
            if (!pl) continue;
            const playsIt = (pl.item && pl.item.uri === uri) || (pl.context && pl.context.uri === uri);
            if (d && d.id && (playsIt || (Date.now() - start > 10000 && d.type === 'Smartphone'))) {
                save(d);
                log(`spotify : appareil « ${d.name} » (${d.type})`);
                return { device: d, progressMs: pl.item && pl.item.uri === uri ? pl.progress_ms || 0 : 0, at: Date.now() };
            }
        }
        throw new Error(tr('spotifyApp.noAnswer'));
    }

    // The song and the Spotify songs after it, in Kaona's order: the user's
    // queue, then the context. The first other song ends the list.
    // Lucas's own copy of a song (Jellyfin, Subsonic, a file), known now:
    // it plays before Spotify (library.js, computeAlternative).
    function ownCopy(t) {
        const alt = t && typeof library.activeAlternative === 'function' ? library.activeAlternative(t) : null;
        return alt && alt.source !== 'youtube' && alt.service !== 'spotify' ? alt : null;
    }

    // Lucas, 23 Nov. (« Titres likés », screen locked): only one song went, the next one being of another source
    // or one he has himself; Spotify, the app that sounds then, had nothing after it and Next played the same song
    // again. Kaona sleeps while Spotify plays (it cannot hand back with the screen locked): Spotify gets every song
    // of the list it has, his own copies too, and only the songs it does not have (SoundCloud…) are left out.
    // A song's Spotify id: its own, else its liked Spotify copy's (library.js spotifyTwin).
    function sidOf(id) {
        const own = spotifyTrackId(library.getTrackSync(id));
        if (own) return own;
        const twin = typeof library.spotifyTwin === 'function' ? library.spotifyTwin(id) : null;
        return twin ? spotifyTrackId(library.getTrackSync(twin)) : '';
    }
    function queueUris(trackId) {
        const p = getPlayer();
        const ids = [trackId, ...upcomingAll(p, { max: MAX_URIS * 3 })];
        const out = [];
        for (const id of ids) {
            const sid = sidOf(id);
            if (!sid) continue;
            const uri = `spotify:track:${sid}`;
            if (!out.includes(uri)) out.push(uri);
            if (out.length >= MAX_URIS) break;
        }
        return out;
    }

    // What was sent to Spotify: its songs and Kaona's ids for them (« À suivre », the heart, a wake
    // after a pause that goes on with the same list).
    let sent = { uris: [], ids: new Map() };
    function remember(trackId, uris) {
        const p = getPlayer();
        const ids = new Map();
        for (const x of [trackId, ...upcomingAll(p, { max: MAX_URIS * 3 })]) {
            const id = x && typeof x === 'object' ? x.id : x;
            const sid = sidOf(id);
            if (sid && !ids.has(`spotify:track:${sid}`)) ids.set(`spotify:track:${sid}`, id);
        }
        sent = { uris: uris.slice(), ids, queuedFrom: Infinity };
        extendedAt = '';
    }

    // The end of what was sent (Lucas, 22 Nov., « Titres likés » on the iPhone: after the 15th song nothing
    // played). The list stops at the first song that is not Spotify's (a SoundCloud like, his own copy) and at
    // a hundred; Spotify then stopped there and Kaona, paused on the first song, never went on.
    // - At the last song sent, the Spotify songs after it in Kaona's queue go to Spotify's own queue (they play
    //   after the one playing, so not earlier: they would come before the rest of the list).
    // - That last song over, Kaona plays the song after it itself (Spotify's autoplay paused): a song of another
    //   source plays here, a Spotify one is sent again from there (onEvent).
    // Only while the page is shown (poll): with the screen locked, Spotify stops at the end of its list.
    const idOf = (x) => (x && typeof x === 'object' ? x.id : x);
    // Kaona's songs after the last one sent: [ids] from the next one, or null when Kaona's queue lost it.
    function afterSent() {
        const p = getPlayer();
        if (!p || !sent.uris.length) return null;
        const lastId = sent.ids.get(sent.uris[sent.uris.length - 1]);
        if (!lastId) return null;
        const upcoming = upcomingAll(p, { max: MAX_URIS * 4 });
        const at = upcoming.indexOf(lastId);
        if (at >= 0) return upcoming.slice(at + 1);
        return idOf(p.state().track) === lastId ? upcoming : null;
    }
    let extendedAt = '';
    async function extendSent(device) {
        const lastUri = sent.uris[sent.uris.length - 1];
        if (!lastUri || extendedAt === lastUri || !device || !device.id) return;
        const more = [];
        for (const id of afterSent() || []) {
            const sid = sidOf(id);
            const uri = sid ? `spotify:track:${sid}` : '';
            if (!uri) continue; // not on Spotify: left out, as in queueUris
            if (sent.uris.includes(uri) || more.some((m) => m.uri === uri)) break;
            more.push({ uri, id });
            if (more.length >= 20) break;
        }
        // Nothing to add yet (the songs after not known): looked at again at the next report.
        if (!more.length) return;
        extendedAt = lastUri;
        let n = 0;
        for (const m of more) {
            try { await api('POST', '/me/player/queue', { query: { uri: m.uri, device_id: device.id } }); } catch { break; }
            // Where Spotify's own queue begins: a list sent again (a jump, a wake) stops there (they would play twice).
            if (sent.queuedFrom === Infinity) sent.queuedFrom = sent.uris.length;
            sent.uris.push(m.uri);
            sent.ids.set(m.uri, m.id);
            n++;
        }
        if (n) { log(`spotify : ${n} titre(s) de plus dans la file de Spotify`); decorate(); emit(); }
    }
    // When the list sent ends, from a report of Spotify's (`st` at `at`): the rest of its song, then the songs after
    // it, as long as the library knows them (Infinity when one is unknown).
    function listEndsAt(st, at) {
        const i = sent.uris.indexOf(st.track.ref);
        if (i < 0) return Infinity;
        let ms = Math.max(0, (st.durationMs || 0) - (st.positionMs || 0));
        for (const uri of sent.uris.slice(i + 1)) {
            const t = library.getTrackSync(sent.ids.get(uri));
            const d = t ? (Number(t.duration) || 0) * 1000 || Number(t.durationMs) || 0 : 0;
            if (!d) return Infinity;
            ms += d;
        }
        return at + ms;
    }
    // Spotify is past the last song sent: Kaona plays the next one. False when there is none.
    function handBack(stopSpotify) {
        const p = getPlayer();
        const nextId = (afterSent() || [])[0];
        if (!p || !nextId || !session) return false;
        const d = session.device;
        log('spotify : fin de la liste envoyée, Kaona reprend la suite');
        end();
        if (stopSpotify) api('PUT', '/me/player/pause', { query: { device_id: d.id } }).catch(() => {});
        const ctxIds = typeof p.contextIds === 'function' ? p.contextIds() : [];
        const k = ctxIds.indexOf(nextId);
        const st = p.state() || {};
        const c = st.ctx || {};
        if (k >= 0 && typeof p.playTracks === 'function') p.playTracks(ctxIds, k, c.key, c.name);
        else { p.playNext([nextId]); p.next(); }
        return true;
    }

    async function handOff(trackId, positionMs) {
        const uris = queueUris(trackId);
        if (!uris.length) throw new Error(tr('spotifyApp.noTrackId'));
        remember(trackId, uris);
        // The same song already in Spotify (paused there): on from where it is.
        if (session && remote && remote.state.track && remote.state.track.ref === uris[0]) {
            await api('PUT', '/me/player/play', { query: { device_id: session.device.id } });
            begin(session.device);
            return;
        }
        let device = phone();
        // Shown at once: the mini-player is Spotify's while Spotify starts.
        show(trackId, uris[0]);
        // Where the woken app is in the song, and when that was read: the list goes on from there plus the time
        // gone since (Lucas, 26 Nov.: « j'entends deux fois le début », the song sent back a second or two).
        let readAt = 0;
        const position = () => Math.max(0, Math.round((positionMs || 0) + (readAt ? Date.now() - readAt + SEND_LAG_MS : 0)));
        const took = (w) => { device = w.device; if (w.progressMs) { positionMs = w.progressMs; readAt = w.at || Date.now(); } };
        if (!device) took(await wakeUp(uris[0]));
        const send = (d, list) => api('PUT', '/me/player/play', { query: { device_id: d.id }, body: { uris: list, offset: { position: 0 }, position_ms: position() } });
        const play = async (d) => {
            try { await send(d, uris); } catch (e) {
                // So long a list refused: the first SAFE_URIS (the rest goes to Spotify's queue later, extendSent).
                if (!(uris.length > SAFE_URIS && e.status && ![401, 403, 404, 429].includes(e.status))) throw e;
                uris.length = SAFE_URIS;
                sent.uris.length = Math.min(sent.uris.length, SAFE_URIS);
                await send(d, uris);
            }
        };
        try {
            await play(device);
        } catch (e) {
            if (e.status !== 404) throw e;
            // The phone was listed, but Spotify had gone to sleep.
            took(await wakeUp(uris[0]));
            await play(device);
        }
        log(`spotify : ${uris.length} titre(s) envoyés à « ${device.name} »`);
        begin(device);
    }

    // What Kaona knows of the song, until Spotify says it.
    let expect = null; // { uri, until }
    function show(trackId, uri) {
        const t = library.getTrackSync(trackId) || {};
        expect = { uri, until: Date.now() + 4000 };
        remote = {
            id: 'spotify', kind: 'spotify', name: 'Spotify', device: (phone() || {}).name || '',
            at: Date.now(), ageMs: 0,
            state: { playing: true, positionMs: 0, durationMs: (t.duration || 0) * 1000, track: { ref: uri, title: t.title || '', artist: t.artist || '', cover: t.coverArt || t.cover || '' } },
        };
        if (!session) session = { device: phone() || { id: '', name: '' }, at: Date.now(), starting: true };
        decorate();
        emit();
    }

    function begin(device) {
        session = { device, at: Date.now() };
        lastPlaying = Date.now();
        if (remote) { remote.state.playing = true; remote.at = Date.now(); emit(); }
        setTimeout(poll, 700);
        if (!timer) schedule(POLL_MS);
    }

    let actedAt = 0; // the last command (command())
    function nextDelay() {
        if (!remote || !remote.state) return POLL_MS;
        const now = Date.now();
        const recent = (expect && now < expect.until) || (seekHold && now < seekHold.until)
            || now - ((session && session.at) || 0) < FRESH_MS || now - actedAt < FRESH_MS;
        const st = remote.state;
        return pollDelay({ playing: !!st.playing, positionMs: positionNow(), durationMs: st.durationMs || 0, recent: !!recent });
    }
    // One look, then the next one when due (pollDelay), for as long as the session lasts.
    function schedule(ms) {
        clearTimeout(timer);
        timer = setTimeout(async () => {
            timer = null;
            try { await poll(); } finally { if (session && !timer) schedule(nextDelay()); }
        }, ms);
    }

    function end() {
        session = null;
        if (timer) { clearTimeout(timer); timer = null; }
        remote = null;
        emit();
    }

    async function poll() {
        if (!session || session.starting || !visible()) return;
        let pl;
        try { pl = await api('GET', '/me/player', { query: { additional_types: 'track' } }); } catch (e) {
            // A failed look must not keep the session alive for ever: ended once idle for IDLE_MS, or at once
            // when Spotify's pause (429) lasts longer than that. A short pause keeps it (nothing is fetched
            // meanwhile: api() refuses before asking) so « en cours » does not go back to Kaona's old song.
            const longPause = e && e.status === 429 && spotifyPausedUntil() - Date.now() > IDLE_MS;
            if (session && (longPause || Date.now() - lastPlaying > IDLE_MS)) end();
            return;
        }
        if (!session) return;
        const it = pl && pl.item;
        // Spotify has not caught up with the song sent yet: keep what is shown.
        if (expect && Date.now() < expect.until && (!it || it.uri !== expect.uri)) return;
        expect = null;
        // The last song sent was playing to its end: is Spotify past it (stopped on it, nothing, or its
        // autoplay on a song Kaona did not send)?
        const lastUri = sent.uris[sent.uris.length - 1] || '';
        const was = remote && remote.state && remote.state.track ? remote.state : null;
        const wasEnding = !!was && was.track.ref === lastUri && was.playing && was.durationMs > 0 && positionNow() >= was.durationMs - 2 * POLL_MS;
        // Back after a while (the screen was locked, Kaona behind another app: nothing was asked meanwhile): the
        // list sent is surely over when its songs' lengths have passed since the last report.
        const listOver = !!was && was.playing && Date.now() - seenAt > SLOW_MS + 15000 && Date.now() > listEndsAt(was, remote.at) + 5000;
        seenAt = Date.now();
        if (wasEnding || listOver) {
            const autoplay = !!it && !sent.uris.includes(it.uri);
            // Spotify at the end of a list: paused at the start of its last song, or of its first (back to the top).
            const stopped = !it || (!pl.is_playing && (pl.progress_ms || 0) < 3000 && (it.uri === lastUri || it.uri === sent.uris[0]));
            if ((autoplay || stopped) && handBack(autoplay)) return;
        }
        // Lucas, 18 Nov.: paused a few seconds, « en cours » went back to Kaona's old song. Paused,
        // the iPhone's Spotify app goes to sleep and Spotify says nothing plays (204): the session
        // stays, paused, on its song (play wakes Spotify there again), until half an hour idle.
        if (!it) {
            if (!remote || Date.now() - lastPlaying > IDLE_MS) { end(); return; }
            if (remote.state.playing) { remote.state.positionMs = positionNow(); remote.state.playing = false; remote.at = Date.now(); emit(); }
            return;
        }
        if (pl.is_playing) lastPlaying = Date.now();
        else if (Date.now() - lastPlaying > IDLE_MS) { end(); return; }
        // Just moved in the song (Lucas, 18 Nov.: « ça lag si j'avance »): Spotify may still say where it
        // was for a second; the place asked for is kept until Spotify says it too.
        let progress = pl.progress_ms || 0;
        if (seekHold && Date.now() < seekHold.until && it.uri === seekHold.uri) {
            const want = seekHold.ms + (pl.is_playing ? Date.now() - seekHold.at : 0);
            if (Math.abs(progress - want) > 2500) progress = want;
            else seekHold = null;
        }
        // Smooth (Lucas, 22 Nov.: « pas fluide »): Spotify's report is late by the request's own time, so the bar
        // stepped back and forth every three seconds. The place counted here stays while they agree within 1.5 s.
        if (!seekHold && was && was.track.ref === it.uri && was.playing && pl.is_playing) {
            const guess = positionNow();
            if (Math.abs(guess - progress) < 1500) progress = guess;
        }
        const images = (it.album && it.album.images) || [];
        remote = {
            id: 'spotify', kind: 'spotify', name: 'Spotify',
            device: (pl.device && pl.device.name) || '',
            at: Date.now(), ageMs: 0,
            state: {
                playing: !!pl.is_playing,
                positionMs: progress,
                durationMs: it.duration_ms || 0,
                shuffle: !!pl.shuffle_state,
                repeat: pl.repeat_state === 'track' ? 'one' : pl.repeat_state === 'context' ? 'all' : 'off',
                track: { ref: it.uri, title: it.name || '', artist: (it.artists || []).map((a) => a.name).join(', '), album: (it.album && it.album.name) || '', cover: (images[0] && images[0].url) || '' },
            },
        };
        decorate();
        emit();
        // At the last song sent only: Spotify's queue plays right after the song now, so earlier it would come
        // before the rest of the list (the long list sent at once is what goes on with the screen locked).
        if (it.uri === lastUri && pl.is_playing && session) extendSent(session.device).catch(() => {});
    }

    let seekHold = null; // { uri, ms, at, until }: the place just asked for
    let seenAt = 0;      // Spotify's last report read (poll)
    // Where Spotify is in the song now (its last report and the time since, while it plays).
    function positionNow() {
        if (!remote) return 0;
        const st = remote.state;
        return Math.min(st.durationMs || Infinity, (st.positionMs || 0) + (st.playing ? Date.now() - remote.at : 0));
    }

    // Kaona's heart and « À suivre » on Spotify's song (Lucas, 18 Nov.: « les contrôles du Kaona Player »).
    function decorate() {
        if (!remote) return;
        const st = remote.state;
        const id = sent.ids.get(st.track.ref);
        if (id && typeof library.isLiked === 'function') st.liked = !!library.isLiked(id);
        else delete st.liked;
        const i = sent.uris.indexOf(st.track.ref);
        st.upNext = (i >= 0 ? sent.uris.slice(i + 1) : []).slice(0, 50).map((uri) => {
            const t = library.getTrackSync(sent.ids.get(uri)) || {};
            return { ref: uri, title: t.title || '', artist: t.artist || '', cover: t.coverArt || t.cover || '' };
        });
    }

    function emit() { for (const w of watchers) { try { w(remote); } catch (e) { console.warn('[spotify-app]', e); } } }

    // ----- the player's events (app.js) ---------------------------------------------
    // True when Spotify takes the track: an error is then not the fallback's.
    function onEvent(type, data) {
        if (!data || !data.trackId) return false;
        const id = data.trackId;
        const t = library.getTrackSync(id);
        const sid = spotifyTrackId(t);
        if (type === 'play' && id !== skip) skip = '';
        // Kaona plays something else itself: Spotify stops.
        if (type === 'play' && session && (!sid || id === skip)) {
            const d = session.device;
            end();
            api('PUT', '/me/player/pause', { query: { device_id: d.id } }).catch(() => {});
            return false;
        }
        if (!on() || !sid || id === skip || (type !== 'play' && type !== 'error')) return false;
        // Lucas has it himself (Jellyfin first): Kaona plays that copy.
        if (ownCopy(t)) return false;
        if (busy === id) return true;
        busy = id;
        const p = getPlayer();
        const st = p && p.state();
        const pos = st && st.track === id && st.time > 2 ? st.time * 1000 : 0;
        // Not known yet whether he has it: asked once (the library keeps the
        // answer), Kaona paused meanwhile; found, the song starts again here
        // from that copy.
        const lookup = typeof library.localCopy === 'function'
            ? Promise.race([library.localCopy(id).catch(() => null), sleep(OWN_COPY_MS).then(() => null)])
            : null;
        let going;
        if (lookup) {
            if (p && type === 'play') p.pause();
            going = lookup.then((copy) => {
                if (!copy) return handOff(id, pos);
                log(`spotify : « ${t.title} » joue depuis ta copie (${copy.source})`);
                const q = getPlayer();
                if (q && q.state().track === id) { q.playNext([id]); q.next(); }
                return null;
            });
        } else {
            // Started first (it shows Spotify at once, before its first wait),
            // then the pause: Connect then publishes Spotify « en lecture ».
            going = handOff(id, pos);
            if (p && type === 'play') p.pause();
        }
        going
            .catch((e) => {
                log('spotify : ' + (e.message || e));
                // Spotify closed on the phone: said once, then the songs just play here.
                if (!e.notOpen || !saidClosed) toast(tr('spotifyApp.playingHere', { msg: e.message || e }), 4500);
                if (e.notOpen) saidClosed = true;
                skip = id;
                if (session && session.starting) end();
                if (release) release('error', { trackId: id, track: t, reason: 'spotify', message: tr('spotifyApp.error', { msg: e.message || e }) });
            })
            .finally(() => { busy = ''; });
        return true;
    }

    /// A playlist that is not the user's (Spotify gives Kaona none of its songs):
    /// Spotify plays it, from its first song; Kaona's own player pauses.
    async function playContext(uri) {
        if (!on()) throw new Error(tr('spotifyApp.linkFirst'));
        const p = getPlayer();
        if (p && p.state().playing) p.pause();
        const play = (d) => api('PUT', '/me/player/play', { query: { device_id: d.id }, body: { context_uri: uri } });
        let device = phone();
        if (device) {
            try { await play(device); } catch (e) { if (e.status !== 404) throw e; device = null; }
        }
        if (!device) {
            device = (await wakeUp(uri)).device;
            // Spotify does not switch when it was already playing something else.
            await play(device).catch(() => {});
        }
        log(`spotify : playlist ${uri} envoyée à « ${device.name} »`);
        expect = null;
        begin(device);
        return { id: device.id, name: device.name };
    }

    // ----- what mobile.js asks ------------------------------------------------------
    async function command(cmd, args = {}) {
        if (!session) return;
        actedAt = Date.now();
        const q = { device_id: session.device.id };
        if (remote && (cmd === 'play' || cmd === 'pause')) { remote.state.playing = cmd === 'play'; remote.at = Date.now(); emit(); }
        if (cmd === 'like') {
            const id = remote && sent.ids.get(remote.state.track.ref);
            if (id && typeof library.toggleLike === 'function') { library.toggleLike(id); decorate(); emit(); }
            return;
        }
        if (remote && cmd === 'shuffle') { remote.state.shuffle = !!args.value; emit(); }
        // The bar goes there at once, not after Spotify's next report (three seconds).
        if (remote && cmd === 'seek') {
            const ms = Math.max(0, Math.round((Number(args.seconds) || 0) * 1000));
            remote.state.positionMs = ms;
            remote.at = Date.now();
            seekHold = { uri: remote.state.track.ref, ms, at: Date.now(), until: Date.now() + 4000 };
            emit();
        }
        if (remote && cmd === 'repeat') { remote.state.repeat = args.mode || 'off'; emit(); }
        try {
            if (cmd === 'play') await api('PUT', '/me/player/play', { query: q });
            else if (cmd === 'pause') await api('PUT', '/me/player/pause', { query: q });
            else if (cmd === 'next') await api('POST', '/me/player/next', { query: q });
            else if (cmd === 'prev') await api('POST', '/me/player/previous', { query: q });
            else if (cmd === 'seek') await api('PUT', '/me/player/seek', { query: { ...q, position_ms: Math.round((Number(args.seconds) || 0) * 1000) } });
            else if (cmd === 'shuffle') await api('PUT', '/me/player/shuffle', { query: { ...q, state: args.value ? 'true' : 'false' } });
            else if (cmd === 'repeat') await api('PUT', '/me/player/repeat', { query: { ...q, state: args.mode === 'one' ? 'track' : args.mode === 'all' ? 'context' : 'off' } });
            else if (cmd === 'jump' && args.ref) {
                const i = sent.uris.indexOf(args.ref);
                const cur = remote ? sent.uris.indexOf(remote.state.track.ref) : -1;
                // A song of Spotify's own queue (queued after the list, extendSent): there by « suivant », in order.
                if (i >= sent.queuedFrom && cur >= 0 && i > cur) {
                    for (let k = cur; k < i; k++) await api('POST', '/me/player/next', { query: q });
                } else {
                    const uris = i >= 0 ? sent.uris.slice(i, Math.max(i + 1, Math.min(sent.uris.length, sent.queuedFrom))) : [args.ref];
                    await api('PUT', '/me/player/play', { query: q, body: { uris, offset: { position: 0 } } });
                }
            }
        } catch (e) {
            // Spotify went to sleep while paused: wake it on its song, then the same list from
            // there, where it was (the wake alone starts that one song from its beginning).
            if (cmd === 'play' && e.status === 404 && remote) {
                const ref = remote.state.track.ref;
                const at = positionNow();
                const w = await wakeUp(ref);
                const i = sent.uris.indexOf(ref);
                const uris = i >= 0 ? sent.uris.slice(i, Math.max(i + 1, Math.min(sent.uris.length, sent.queuedFrom))) : [ref];
                await api('PUT', '/me/player/play', { query: { device_id: w.device.id }, body: { uris, offset: { position: 0 }, position_ms: Math.max(0, Math.round(at)) } }).catch(() => {});
                expect = { uri: ref, until: Date.now() + 4000 };
                begin(w.device);
                return;
            }
            throw e;
        } finally {
            setTimeout(poll, 500);
        }
        if (cmd === 'play') lastPlaying = Date.now();
    }

    // « Cet appareil »: Spotify pauses, Kaona plays its song itself (through
    // the fallback, so not with the screen locked).
    async function takeHere() {
        const r = remote;
        await command('pause').catch(() => {});
        end();
        const p = getPlayer();
        if (!p) return;
        const ids = (() => { const q = p.queue(); return [p.state().track, ...(q.user || []), ...(q.next || [])]; })();
        const id = (r && ids.find((x) => `spotify:track:${sidOf(x)}` === r.state.track.ref)) || p.state().track;
        skip = id;
        if (typeof library.markFailed === 'function') library.markFailed(id);
        p.playNext([id]);
        p.next();
        if (r && r.state.positionMs > 2000) setTimeout(() => { try { p.seek(r.state.positionMs / 1000); } catch { /* not yet */ } }, 800);
    }

    function watch(fn) { watchers.add(fn); fn(remote); return () => watchers.delete(fn); }

    function start() {
        if (!enabled) return;
        refresh();
        // Back from Spotify, Safari (a new link) or the background.
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', () => {
                if (!visible()) return;
                if (!ready) refresh(true);
                if (session) poll();
            });
        }
        refreshTimer = setInterval(() => refresh(!ready), 30 * 60 * 1000);
    }

    function stop() {
        if (timer) { clearTimeout(timer); timer = null; }
        if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
    }

    return { start, stop, refresh: () => refresh(), onEvent, command, takeHere, watch, playContext, get ready() { return on(); }, get session() { return session; },
        // The Spotify app plays for Kaona: Connect says « lecture » (app.js).
        get playing() { return !!(session && remote && remote.state.playing); } };
}
