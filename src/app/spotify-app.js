// Spotify's songs, played by the phone's Spotify app and driven from Kaona
// (Spotify Connect, Premium). Kaona's own player never plays Spotify's audio:
// when it comes to a Spotify song, it pauses and hands that song, and the
// Spotify songs after it in the queue, to the Spotify app, which plays on in
// the background and on the lock screen (YouTube, the fallback, cannot). The
// mini-player and « en cours » then show and drive Spotify like another
// device (mobile.js, remote control mode) when Kaona does not have the song
// (a playlist that is not the user's); otherwise Kaona's player stays on that
// song and takes its clock from Spotify (transport()): its own « en cours ».
//
// The Spotify app is among the Web API's devices only while it runs. When it
// does not, the song goes to the fallback at once (the user's own copy, SoundCloud,
// YouTube): Kaona does not leave for Spotify by default, and waking it takes
// 20-30 s. `switchApp: true` brings back the iOS SDK's wake
// (ios-bridge.js → WidgetBridge.swift → SpotifyBridge.swift: Spotify opens,
// starts the song and comes back to Kaona; Kaona in front only). The wake is
// made once: Spotify then stays alive while it plays, and the songs that follow
// (several asked at once included) go to it without opening it again.
//
// The App Remote: when the page is given one (src/hosts/spotify-remote.js; 'off' in localStorage
// kaona:spotify-remote turns it off), Spotify's state comes pushed by the Spotify app when it changes and the
// commands go to it while linked, outside the Web API and its round trip; the bar counts on from each pushed
// state, read at its own time (`at`). The list sent at once stays a Web API call, and the Web API takes
// everything back when the link is not there (Spotify not running, Kaona in the background).
// Each touch is measured (spotify-latency.js): to the command accepted, then to Spotify's state showing it.
//
// Remote control mode: a Spotify Connect device chosen in Kaona (a computer, a
// speaker, a server running a Connect receiver) plays Spotify's songs instead
// of the phone (useDevice, kept in TARGET_KEY). Only the Web API's commands go
// there; the phone's Spotify app is then never woken nor brought forward, and
// a device that does not answer leaves the song to the fallback (the choice stays).
// The App Remote drives this phone's own Spotify app: with a device chosen, it is left alone.
//
// iPhone only for now. kaona-api grants the playback scopes (`canPlay`); a
// Spotify link made before them must be made again. 'off' in localStorage
// (kaona:spotify-app) turns it off: the fallback as before.

import { t as tr, dateLocale } from './i18n.js';
import { upcomingAll } from './queue-ahead.js';
import { failureWords } from './offline-next.js';
import { createLatencyProbe } from './spotify-latency.js';
import { createReportedListens } from '../listens/listen-rule.js';
import { spotifyBlocked, spotifyPausedUntil, spotifyRefused } from '../sources/spotify.js';

const API = 'https://api.spotify.com/v1';
const DEVICE_KEY = 'kaona:spotify-device';
const OFF_KEY = 'kaona:spotify-app';
const TARGET_KEY = 'kaona:spotify-target';
// A long list played with the screen locked must not run out after a few dozen songs. Kaona sleeps
// while Spotify plays, so Spotify gets the songs far ahead at once (queue-ahead.js: past the player's 80): up to
// MAX_URIS, SAFE_URIS when Spotify refuses so long a list (any refusal but the token, Premium, the device, the quota).
const MAX_URIS = 300;
const SAFE_URIS = 100;

const POLL_MS = 3000;
// Spotify's quota: a look every 3 s all through a song is about 1 200 requests an hour. In the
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

// A link refused (Spotify asleep): asked again after that long at the earliest.
const LINK_RETRY_MS = 20000;
// What goes to Spotify's queue by the App Remote when the Web API is paused (429): one song at a time.
const REMOTE_QUEUE = 10;
// A pushed state older than that when it is read (the page asleep meanwhile): not counted on further.
const MAX_PUSH_LAG_MS = 2000;
// Kaona's own count of the song is kept while a report agrees with it within that much: the Web API's report
// is late by its own round trip, the App Remote's is read at its own time.
const AGREE_WEB_MS = 1500;
const AGREE_APP_MS = 250;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// How long the search for the user's own copy may hold a Spotify song.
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

export function createSpotifyApp({ library, kaona, getPlayer, wake, release, toast = () => {}, log = () => {}, fetchImpl, enabled = true, switchApp = false, allowed = () => true, appRemote = null, countsListens = () => false, onListen = () => {}, releaseListen = () => null }) {
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    let ready = false;      // linked with the playback scopes
    let clientId = '';
    let session = null;     // { device, at } after a hand-off
    let busy = '';          // the track being handed over
    let skip = '';          // a Spotify track Kaona plays itself (« Cet appareil »)
    let remote = null;      // Spotify as a device, for mobile.js
    let quiet = false;      // Kaona's own <audio> paused: the player's pause must not reach Spotify
    const followed = new Set(); // songs Kaona moves to after Spotify (follow()): their 'play' is Spotify's already
    let timer = null;
    let refreshTimer = null;
    // The Spotify app was woken (wakeUp) and has played since: it stays alive in the background while it plays, so
    // it is woken once and not again for each song. Spotify paused, gone (nothing plays) or stopped clears it.
    let awake = false;
    let waking = null;      // the wake going on: songs asked meanwhile wait for it instead of waking Spotify again
    let lastPlaying = 0;
    let absent = false;     // the last wake: the Spotify app is not on this phone (the SDK's answer)
    const watchers = new Set();

    const off = () => { try { return localStorage.getItem(OFF_KEY) === 'off'; } catch { return false; } };
    const probe = createLatencyProbe({ log });
    // The administrator account and the accounts where Spotify is strict (spotify-admin.js); an account not known
    // yet plays Spotify's songs from the fallback.
    const on = () => enabled && allowed() && ready && !off();

    // ----- the App Remote (src/hosts/spotify-remote.js, SpotifyBridge.swift) ------------
    // While linked, Spotify's state comes pushed by the Spotify app and the commands go to it, outside the
    // Web API and its quota; the long list sent at once stays a Web API call (the App Remote plays one URI).
    // Not linked (Spotify does not run, Kaona went to the background, the link refused): the Web API as before.
    // This phone's own Spotify app only: a Connect device chosen (remote control mode) is driven by the Web API.
    const linked = () => !!(appRemote && appRemote.connected && !target());
    let linking = null;
    let linkTriedAt = 0;
    async function link() {
        if (!appRemote || target() || linked() || !visible() || !clientId) return linked();
        if (linking) return linking;
        // Refused a moment ago (Spotify asleep, the link not accepted): not asked again at every look.
        if (Date.now() - linkTriedAt < LINK_RETRY_MS) return false;
        linkTriedAt = Date.now();
        linking = (async () => {
            try {
                // kaona-api's token (scope app-remote-control): no switch to Spotify for it.
                const tok = await kaona.spotifyToken();
                await appRemote.connect({ clientId, token: tok.accessToken });
                linkTriedAt = 0;
                // The state comes pushed from now on: the next look only in case one is lost.
                if (session && timer) schedule(nextDelay());
                log('spotify : relié par l’App Remote');
                return true;
            } catch (e) {
                log('spotify : App Remote indisponible (' + ((e && e.message) || e) + '), Web API');
                return false;
            } finally { linking = null; }
        })();
        return linking;
    }
    // The App Remote's state, as the Web API's GET /me/player says it (apply). Its cover is not an address:
    // Kaona's own cover of the song when it sent it, else the one the app passed (a small data: image) or none.
    // Its position is the one at `at` (when the app read it), counted on to now while it plays.
    function fromRemote(s) {
        const uri = String(s.uri || '');
        const t = library.getTrackSync(sent.ids.get(uri)) || {};
        const cover = t.coverArt || t.cover || s.cover || '';
        const now = Date.now();
        const at = Number(s.at) || 0;
        const since = !s.paused && at > 0 ? Math.min(Math.max(0, now - at), MAX_PUSH_LAG_MS) : 0;
        return {
            fromApp: true,
            otherAudio: typeof s.otherAudio === 'boolean' ? s.otherAudio : null,
            readAt: now,
            heard: { positionMs: Math.max(0, Number(s.positionMs) || 0), at: at || now },
            device: { name: (session && session.device && session.device.name) || (phone() || {}).name || '' },
            is_playing: !s.paused,
            progress_ms: Math.max(0, Number(s.positionMs) || 0) + since,
            shuffle_state: !!s.shuffle,
            repeat_state: s.repeat === 'track' || s.repeat === 'context' ? s.repeat : 'off',
            item: uri ? {
                uri, name: s.name || '', duration_ms: Number(s.durationMs) || 0,
                artists: s.artist ? [{ name: s.artist }] : [],
                album: { name: s.album || '', images: cover ? [{ url: cover }] : [] },
            } : null,
        };
    }
    // What Spotify reports, in the app's log, one line at each change and for each way it is read: playing or paused,
    // whether it is the song shown, on what kind of device (the Web API), whether another app than Kaona sounds on
    // this phone (the App Remote's state, SpotifyBridge.swift: a report can say « lecture » while nothing is heard).
    // No title, no address.
    const traced = new Map();
    function trace(how, pl) {
        const it = pl && pl.item;
        const shown = remote && remote.state && remote.state.track ? remote.state.track.ref : '';
        const parts = [!pl ? 'aucun lecteur' : pl.is_playing ? 'lecture' : 'pause'];
        if (pl) {
            parts.push(!it ? 'aucun titre' : it.uri === shown ? 'titre affiché'
                : it.linked_from && it.linked_from.uri === shown ? 'titre affiché sous une autre adresse'
                : sent.uris.includes(it.uri) ? 'autre titre de la liste' : 'autre titre');
        }
        if (pl && pl.device && pl.device.type) parts.push(`sur ${pl.device.type}`);
        if (pl && typeof pl.otherAudio === 'boolean') parts.push(pl.otherAudio ? 'son d’une autre app' : 'aucun son d’une autre app');
        const line = parts.join(', ') + (session && session.starting ? ' (réveil)' : '');
        if (traced.get(how) === line) return;
        traced.set(how, line);
        log(`spotify : ${how} dit : ${line}`);
    }
    // A command by the App Remote; false when it is not linked or the app refused (the Web API then).
    async function viaRemote(op, args = {}) {
        if (!linked()) return false;
        try { await appRemote.call(op, args); return true; } catch (e) {
            log(`spotify : App Remote ${op} refusé (${(e && e.message) || e}), Web API`);
            unanswered(e);
            return false;
        }
    }
    // No answer at all: the link is taken as lost (else each next touch would wait out the time limit before the
    // Web API), and not asked again for LINK_RETRY_MS.
    function unanswered(e) {
        if (!(e && e.timeout) || !linked()) return;
        log('spotify : App Remote sans réponse, lien coupé, Web API');
        linkTriedAt = Date.now();
        appRemote.disconnect();
    }
    if (appRemote) {
        appRemote.onState((s) => {
            if (!session || !s || target()) return;
            const pl = fromRemote(s);
            trace('App Remote', pl);
            if (!session.starting) apply(pl);
        });
        if (typeof appRemote.onWake === 'function') appRemote.onWake((installed) => { if (!installed) absent = true; });
        // Lost (Kaona in the background, Spotify gone): linked again at once when asked, not after LINK_RETRY_MS.
        appRemote.onLink((up) => { if (!up) { linkTriedAt = 0; log('spotify : App Remote délié'); } });
    }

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

    // Spotify's pause (429, Retry-After) of its player's requests, or of all of them (sources/spotify.js,
    // kept in localStorage): until then nothing is asked here either (no look every 3 s through it).
    const pausedError = () => {
        const time = new Date(spotifyPausedUntil('player') || Date.now()).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });
        return Object.assign(new Error(tr('spotify.paused', { time })), { status: 429, reason: 'QUOTA', quota: true });
    };

    async function api(method, path, { query, body } = {}) {
        if (spotifyBlocked('player')) throw pausedError();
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
        // Spotify's own servers out for a moment (a 502 on a song that plays): once more after a second before
        // it is said.
        if (res.status === 502 || res.status === 503 || res.status === 504) { await sleep(1000); res = await send(tok); }
        if (res.status === 429) { await spotifyRefused(res, path); throw pausedError(); }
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

    // The Connect device chosen in Kaona (remote control mode), or null: this phone.
    const target = () => { try { const d = JSON.parse(localStorage.getItem(TARGET_KEY) || 'null'); return d && d.id ? d : null; } catch { return null; } };
    const setTarget = (d) => { try { if (d) localStorage.setItem(TARGET_KEY, JSON.stringify({ id: d.id, name: d.name, type: d.type || '' })); else localStorage.removeItem(TARGET_KEY); } catch { /* private mode */ } };
    // Where a song goes: the chosen device, else the phone.
    const playTo = () => target() || phone();
    // The chosen device does not answer (switched off, asleep): this song goes to the fallback and the choice
    // stays (the user picks another device, or this phone, in « Écouter sur »). Never a wake: Spotify stays behind.
    function targetGone(d) {
        return Object.assign(new Error(tr('spotifyApp.deviceGone', { name: (d && d.name) || 'Spotify' })), { targetGone: true });
    }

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
    // The phone is then the device that plays that song. Spotify may play another one there instead: this phone,
    // known from an earlier wake, seen playing at two looks in a row is enough (the list then sets the song);
    // a smartphone not known, after a while only. A computer is never taken for the phone: when it plays that song,
    // the list goes to the phone known, or waits.
    async function wakeUp(uri) {
        // Remote control mode: the phone's Spotify app is never opened.
        if (target()) throw targetGone(target());
        // Linked by the App Remote: the Spotify app runs, nothing to wake.
        if (!switchApp || awake || linked()) return listed();
        if (!waking) waking = wakeApp(uri).then((w) => { awake = true; return w; }).finally(() => { waking = null; });
        return waking;
    }
    async function wakeApp(uri) {
        if (!visible()) throw new Error(tr('spotifyApp.appClosed'));
        if (!clientId) throw new Error(tr('spotifyApp.noClientId'));
        log('spotify : réveil de l’app Spotify');
        absent = false;
        wake({ clientId, uri });
        const start = Date.now();
        const mine = saved();
        let seen = 0; // looks in a row that would do for the phone known
        while (Date.now() - start < 30000) {
            // Not installed: said at once, nothing to wait for.
            for (let k = 0; k < 10 && !absent; k++) await sleep(100);
            if (absent) throw new Error(tr('spotifyApp.notInstalled'));
            if (!visible()) continue; // in Spotify for now
            if (spotifyBlocked('player')) throw pausedError(); // Spotify's pause: not asked every second for 30 s
            const pl = await api('GET', '/me/player').catch((e) => { log('spotify : lecteur pas lu pendant le réveil (' + ((e && e.message) || e) + ')'); return null; });
            if (session) trace('Web API', pl);
            const d = pl && pl.device;
            // No player yet (204: Spotify still opening): ask again next second.
            if (!pl) continue;
            const playsIt = (pl.item && pl.item.uri === uri) || (pl.context && pl.context.uri === uri);
            const computer = !!d && d.type === 'Computer';
            const onMine = !!(d && mine && mine.id && !d.is_restricted && pl.is_playing && (computer ? playsIt : d.type === 'Smartphone' && d.id === mine.id));
            seen = onMine ? seen + 1 : 0;
            const late = Date.now() - start > 10000 && !!d && d.type === 'Smartphone';
            if (d && d.id && ((playsIt && !computer) || seen >= 2 || late)) {
                const device = computer ? { ...mine, type: 'Smartphone' } : d;
                save(device);
                log(`spotify : appareil « ${device.name} » (${device.type}), titre ${computer ? 'en lecture sur un ordinateur, téléphone déjà connu' : playsIt ? 'reconnu' : seen >= 2 ? 'pas reconnu, téléphone déjà connu' : 'pas reconnu après 10 s'}`);
                return { device, progressMs: pl.item && pl.item.uri === uri ? pl.progress_ms || 0 : 0, at: Date.now() };
            }
        }
        throw new Error(tr('spotifyApp.noAnswer'));
    }

    // The song and the Spotify songs after it, in Kaona's order: the user's
    // queue, then the context. The first other song ends the list.
    // The user's own copy of a song (Jellyfin, Subsonic, a file), known now:
    // it plays before Spotify (library.js, computeAlternative).
    function ownCopy(t) {
        const alt = t && typeof library.activeAlternative === 'function' ? library.activeAlternative(t) : null;
        return alt && alt.source !== 'youtube' && alt.service !== 'spotify' ? alt : null;
    }

    // With the screen locked, a list cut at the first song of another source (or one the user has) leaves
    // Spotify, the app that sounds then, with nothing after it, and Next plays the same song again. Kaona sleeps while Spotify plays (it cannot hand back with the screen locked): Spotify gets every song
    // of the list it has, the user's own copies too, and only the songs it does not have (SoundCloud…) are left out.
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

    // The end of what was sent (else nothing plays after its last song). The list stops at the first song
    // that is not Spotify's (a SoundCloud like, the user's own copy) and at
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
            // One song after the other, each once the app said yes (several at once are refused).
            if (!(await viaRemote('enqueue', { uri: m.uri }))) {
                try { await api('POST', '/me/player/queue', { query: { uri: m.uri, device_id: device.id } }); } catch { break; }
            }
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
        if (stopSpotify) pauseThere(d);
        end(stopSpotify);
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
            if (await viaRemote('resume')) probe.ack('App Remote');
            else { await api('PUT', '/me/player/play', { query: { device_id: session.device.id } }); probe.ack('Web API'); }
            begin(session.device);
            return;
        }
        const chosen = target();
        // The Web API paused (429) but Spotify linked: the song by the App Remote, and a few after it in
        // Spotify's queue (it plays one URI; its queue cannot be emptied, so only a few). This phone only.
        if (!chosen && spotifyBlocked('player') && (await link())) return handOffRemote(trackId, uris);
        let device = playTo();
        // Shown at once: the mini-player is Spotify's while Spotify starts.
        show(trackId, uris[0]);
        // Where the woken app is in the song, and when that was read: the list goes on from there plus the time
        // gone since (else the start of the song is heard twice, sent back a second or two).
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
            if (chosen) throw targetGone(chosen);
            // The phone was listed, but Spotify had gone to sleep.
            took(await wakeUp(uris[0]));
            await play(device);
        }
        probe.ack('Web API');
        log(`spotify : ${uris.length} titre(s) envoyés à « ${device.name} »`);
        begin(device);
    }

    // A song of the list sent, in the session: Spotify goes there (command jump), shown at once.
    async function jump(trackId, uri) {
        if (remote && remote.state.track.ref === uri) return;
        const going = command('jump', { ref: uri }); // reads the song shown now before show() replaces it
        show(trackId, uri);
        await going;
    }

    // What Kaona knows of the song, until Spotify says it.
    let expect = null; // { uri, until }
    function show(trackId, uri) {
        const t = library.getTrackSync(trackId) || {};
        expect = { uri, until: Date.now() + 4000 };
        remote = {
            id: 'spotify', kind: 'spotify', name: 'Spotify', device: (playTo() || {}).name || '',
            at: Date.now(), ageMs: 0,
            state: { playing: true, positionMs: 0, durationMs: (t.duration || 0) * 1000, track: { ref: uri, title: t.title || '', artist: t.artist || '', cover: t.coverArt || t.cover || '' } },
        };
        if (!session) session = { device: playTo() || { id: '', name: '' }, at: Date.now(), starting: true };
        decorate();
        emit();
    }

    // The App Remote alone (the Web API paused): the first song, then REMOTE_QUEUE after it, in order.
    async function handOffRemote(trackId, uris) {
        show(trackId, uris[0]);
        try { await appRemote.call('play', { uri: uris[0] }); } catch (e) {
            if (session && session.starting) end();
            throw e;
        }
        probe.ack('App Remote');
        const queued = [];
        for (const uri of uris.slice(1, 1 + REMOTE_QUEUE)) {
            try { await appRemote.call('enqueue', { uri }); queued.push(uri); } catch { break; }
        }
        sent.uris = [uris[0], ...queued];
        sent.queuedFrom = 1;
        log(`spotify : « ${uris[0]} » et ${queued.length} titre(s) en file par l’App Remote (Web API en pause)`);
        begin((session && session.device && session.device.id ? session.device : phone()) || { id: '', name: '' });
    }

    function begin(device) {
        session = { device, at: Date.now() };
        // The player's repeat and shuffle now: only a change from here goes to Spotify (onPlayerState).
        const pl = getPlayer();
        const now = pl && typeof pl.queue === 'function' ? pl.state() : null;
        modes = now ? { repeat: now.repeat || 'off', shuffle: !!now.shuffle } : null;
        // Spotify plays now: the App Remote can link (it needs Spotify running).
        link().catch(() => {});
        lastPlaying = Date.now();
        if (remote) { remote.state.playing = true; remote.at = Date.now(); emit(); }
        setTimeout(poll, 700);
        if (!timer) schedule(POLL_MS);
    }

    let actedAt = 0; // the last command (command())
    function nextDelay() {
        // Linked: Spotify's state comes pushed when it changes; a look now and then only in case one was lost.
        if (linked()) return SLOW_MS;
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

    // Spotify paused, the session over: by the App Remote when linked (the Web API may be paused), then the
    // link let go; else the Web API.
    function pauseThere(d) {
        const byApi = () => api('PUT', '/me/player/pause', { query: { device_id: d.id } });
        const going = linked() ? appRemote.call('pause').catch(byApi) : byApi();
        going.catch(() => {}).finally(() => { if (!session && linked()) appRemote.disconnect(); });
    }

    function end(pausing = false) {
        session = null;
        asking = null;
        listens.reset();
        modes = null;
        missed = '';
        traced.clear();
        releaseHeld();
        // Nothing to drive any more: the link goes, Spotify may let its stream go (the SDK's advice);
        // after the pause when one is asked (pauseThere).
        if (!pausing && linked()) appRemote.disconnect();
        if (timer) { clearTimeout(timer); timer = null; }
        remote = null;
        emit();
    }

    async function poll() {
        if (!session || session.starting || !visible()) return;
        // Not linked yet (refused when the song was sent: Spotify must already play): tried again now and then,
        // without waiting for it; this look goes by the Web API meanwhile.
        if (appRemote && !linked()) link().catch(() => {});
        // Linked by the App Remote: Spotify's state is pushed (onState); a look asks the app itself, not the
        // Web API (nothing counted against the quota). Its failure falls back on the Web API below.
        if (linked()) {
            try {
                const s = await appRemote.call('state');
                if (session && s && typeof s === 'object') { const pl = fromRemote(s); trace('App Remote', pl); apply(pl); return; }
            } catch (e) { unanswered(e); /* the Web API below */ }
        }
        let pl;
        const asked = Date.now();
        try { pl = await api('GET', '/me/player', { query: { additional_types: 'track' } }); } catch (e) {
            // No network: Spotify's song counted to its end, nobody says what comes next. Kaona goes on (fallback.js:
            // to a song on the device).
            const p = getPlayer();
            const ms = remote && remote.state.playing ? remote.state.durationMs || 0 : 0;
            if (session && library.offlineNow && ms > 0 && positionNow() >= ms && p && transport()) {
                pauseThere(session.device);
                end(true);
                p.next();
                return;
            }
            // A failed look must not keep the session alive for ever: ended once idle for IDLE_MS, or at once
            // when Spotify's pause (429) lasts longer than that. A short pause keeps it (nothing is fetched
            // meanwhile: api() refuses before asking) so « en cours » does not go back to Kaona's old song.
            const longPause = e && e.status === 429 && spotifyPausedUntil('player') - Date.now() > IDLE_MS;
            if (session && (longPause || Date.now() - lastPlaying > IDLE_MS)) end();
            return;
        }
        if (session) trace('Web API', pl);
        apply(pl, Date.now() - asked);
    }

    // Spotify's player as the Web API says it (GET /me/player, or the App Remote's state made alike:
    // fromRemote), into what mobile.js shows.
    function apply(pl, tookMs = 0) {
        if (!session) return;
        const it = pl && pl.item;
        // The touch waiting to be seen done (spotify-latency.js), from the report as it came.
        probe.see({ uri: it ? it.uri : '', playing: !!(pl && pl.is_playing), positionMs: (pl && pl.progress_ms) || 0, at: (pl && pl.readAt) || 0 });
        // Spotify has not caught up with the song sent yet: keep what is shown.
        if (expect && Date.now() < expect.until && (!it || it.uri !== expect.uri)) return;
        expect = null;
        // An answer the page slept through says where Spotify was then, not now.
        if (tookMs <= MAX_PUSH_LAG_MS) heard(pl);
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
        // Paused, the iPhone's Spotify app goes to sleep and Spotify says nothing plays (204): the session
        // stays, paused, on its song (play wakes Spotify there again), until half an hour idle.
        if (!it) {
            if (!remote || Date.now() - lastPlaying > IDLE_MS) { end(); return; }
            awake = false;
            if (remote.state.playing) { remote.state.positionMs = positionNow(); remote.state.playing = false; remote.at = Date.now(); emit(); }
            return;
        }
        if (pl.is_playing) lastPlaying = Date.now();
        else { awake = false; if (Date.now() - lastPlaying > IDLE_MS) { end(); return; } }
        // Just moved in the song: Spotify may still say where it was for a second; the place asked for is
        // kept until Spotify says it too.
        let progress = pl.progress_ms || 0;
        if (seekHold && Date.now() < seekHold.until && it.uri === seekHold.uri) {
            const want = seekHold.ms + (pl.is_playing ? Date.now() - seekHold.at : 0);
            if (Math.abs(progress - want) > (pl.fromApp ? 1000 : 2500)) progress = want;
            else seekHold = null;
        }
        // Smooth: the place counted here stays while the report agrees with it (AGREE_*), so the bar does not
        // step back and forth at each report; further off, the report wins and the count starts again from it.
        if (!seekHold && was && was.track.ref === it.uri && was.playing && pl.is_playing) {
            const guess = positionNow();
            if (Math.abs(guess - progress) < (pl.fromApp ? AGREE_APP_MS : AGREE_WEB_MS)) progress = guess;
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
        follow();
        emit();
        // At the last song sent only: Spotify's queue plays right after the song now, so earlier it would come
        // before the rest of the list (the long list sent at once is what goes on with the screen locked).
        if (it.uri === lastUri && pl.is_playing && session) extendSent(session.device).catch(() => {});
    }

    // ----- the listens of the songs the phone's Spotify app plays ----------------------
    // Counted only for an account countsListens() says yes to (app.js: the administrator, said by kaona-api), asked at
    // each report; no for any other, and nothing is then kept. From Spotify's own reports, never from what is shown
    // ahead of them. A Connect device chosen is not this phone; a song Kaona has no id for (a playlist that is not the
    // user's, Spotify's autoplay) is not counted.
    const listens = createReportedListens({
        onListen: (l) => { if (countsListens() === true) onListen(l); },
        release: releaseListen,
        contextOf: (id) => {
            const p = getPlayer();
            const st = (p && p.state()) || {};
            return st.track === id && st.from === 'queue' ? 'queue' : (st.ctx && st.ctx.key) || '';
        },
        // The screen locked, nothing is reported: the songs of the list sent, from one report's to the other's.
        between: (from, to) => {
            const a = from.run;
            const b = to.run;
            if (!a || !b || a.list !== b.list || b.index <= a.index) return null;
            return a.list.uris.slice(a.index + 1, b.index).map((uri) => {
                const songId = a.list.ids.get(uri) || '';
                const id = listenId(songId);
                return { id, songId, durationMs: Number((library.getTrackSync(id) || {}).durationMs) || 0 };
            });
        },
    });
    const onThisPhone = (pl) => !!(pl && pl.device && pl.device.id && session && session.device && pl.device.id === session.device.id);
    // Where Spotify is in the list sent, when it plays it in its order on this phone; else null.
    function runOf(pl) {
        const index = sent.uris.indexOf(pl.item.uri);
        return index < 0 || !(pl.fromApp || onThisPhone(pl)) || pl.shuffle_state || pl.repeat_state === 'track' ? null : { list: sent, index };
    }
    // A song sent as its Spotify copy is a listen of that copy: the server that has the other one played nothing.
    function listenId(id) {
        if (!id || spotifyTrackId(library.getTrackSync(id))) return id || '';
        return (typeof library.spotifyTwin === 'function' && library.spotifyTwin(id)) || '';
    }
    // The App Remote does not name the device that plays: after a silence, the Web API is asked for it, once. The
    // reports that come meanwhile wait for the answer; without one, or another device, only the song now is followed.
    let asking = null;
    async function askDevice(pl, run) {
        const mine = {};
        asking = mine;
        const asked = Date.now();
        const now = await api('GET', '/me/player', { query: { additional_types: 'track' } }).catch(() => null);
        if (asking !== mine) return; // the session ended meanwhile
        asking = null;
        const sure = Date.now() - asked <= MAX_PUSH_LAG_MS && onThisPhone(now) && !!now.item && now.item.uri === pl.item.uri;
        tell(pl, sure ? run : null);
    }
    function heard(pl) {
        if (countsListens() !== true || target()) { asking = null; listens.reset(); return; }
        const it = pl && pl.item;
        if (!it || asking) return; // Spotify asleep: its next report says where it is
        const run = runOf(pl);
        if (pl.fromApp && run && listens.silentUntil(pl.heard.at)) askDevice(pl, run).catch(() => {});
        else tell(pl, run);
    }
    function tell(pl, run) {
        if (countsListens() !== true || target()) { listens.reset(); return; }
        const it = pl.item;
        const songId = sent.ids.get(it.uri) || '';
        const read = pl.heard || { positionMs: pl.progress_ms || 0, at: Date.now() };
        listens.report({ id: listenId(songId), songId, positionMs: read.positionMs, at: read.at, durationMs: it.duration_ms || 0, playing: !!pl.is_playing, run });
    }

    let seekHold = null; // { uri, ms, at, until }: the place just asked for
    let seenAt = 0;      // Spotify's last report read (poll)
    // Where Spotify is in the song now (its last report and the time since, while it plays).
    function positionNow() {
        if (!remote) return 0;
        const st = remote.state;
        return Math.min(st.durationMs || Infinity, (st.positionMs || 0) + (st.playing ? Date.now() - remote.at : 0));
    }

    // Kaona's heart and « À suivre » on Spotify's song: Kaona's own controls.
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

    function emit() {
        for (const w of watchers) { try { w(remote); } catch (e) { console.warn('[spotify-app]', e); } }
        tellPlayer();
    }
    // The player's screens (its full screen, the widgets, the lock screen) are drawn when the player notifies, and it
    // hears nothing of Spotify's reports: it notifies again when the song, playing or loading changed on Spotify's clock
    // since they were last told. Nothing goes to Spotify: a pause stays a pause.
    let told = '';
    function tellPlayer() {
        const T = transport();
        const now = T ? `${followedId()}|${T.paused()}|${T.loading()}` : '';
        if (now === told) return;
        told = now;
        const notify = () => { const p = getPlayer(); if (p && typeof p.notify === 'function') p.notify(); };
        // Spotify's clock gone: said once what ends the session is over (another song often starts there).
        if (T) notify();
        else setTimeout(() => { if (!told) notify(); }, 0);
    }

    // ----- Kaona's own « en cours » on Spotify's song ----------------------------------
    // While Spotify plays a song of the list Kaona sent, Kaona's player stays on that same song, paused, and
    // takes its clock from Spotify (host.transport(), host-common.js): the player's screens, the bar, the
    // lyrics, the heart and « À suivre » are those of any other song, and play, pause and the bar drive Spotify.

    // Kaona's id for the song Spotify plays, or '' (a playlist Kaona does not have, playContext).
    const followedId = () => (remote && remote.state && remote.state.track ? sent.ids.get(remote.state.track.ref) || '' : '');
    const playerNow = () => { const p = getPlayer(); return p && typeof p.queue === 'function' ? (p.queue() || {}).now || '' : ''; };
    // The player's pause on its own <audio> only (not through the transport, which would pause Spotify).
    function pauseHere() {
        const p = getPlayer();
        if (!p) return;
        quiet = true;
        try { p.pause(); } finally { quiet = false; }
        // Its screens were just told « en pause », its own <audio>'s: the next emit() says Spotify's state again.
        told = '';
    }
    // Spotify moved on by itself (the next song of the list, a song chosen in Spotify): Kaona's player goes to
    // the same song without playing anything. The songs it passes, and that one, get no source while Spotify
    // plays (loadSource()): an <audio> that starts, even for a moment, can take the phone's sound from Spotify.
    let missed = ''; // a song follow() could not reach: not tried again at each report
    function follow() {
        if (!session || session.starting || busy) return;
        const id = followedId();
        const p = getPlayer();
        if (!id || !p || typeof p.next !== 'function' || playerNow() === id || missed === remote.state.track.ref) return;
        followed.clear();
        const ahead = upcomingAll(p, { max: 60 });
        const steps = ahead.indexOf(id) + 1;
        if (steps > 0) {
            for (const x of ahead.slice(0, steps)) followed.add(x);
            for (let k = 0; k < steps; k++) p.next();
        } else {
            followed.add(id);
            p.playNext([id]);
            p.next();
        }
        pauseHere();
        if (playerNow() !== id) missed = remote.state.track.ref;
        const was = new Set(followed);
        setTimeout(() => { for (const x of was) followed.delete(x); }, 2000);
    }

    // The player's host.loadSource(): a song follow() moves to waits for its source until Spotify's session ends
    // (releaseHeld()); it is then set, never played. Any other song: false, the player sets its source as always.
    let pending = null; // { audio, src, resolve, at }
    let loads = 0;
    function loadSource(audio, t, src) {
        loads++;
        // Another song loaded since: the player drops the one that waited (its own count), nothing is set.
        if (pending) { const w = pending; pending = null; w.resolve(false); }
        if (!t || !session || !followed.has(t.id)) return false;
        return new Promise((resolve) => { pending = { audio, src, resolve, at: loads }; });
    }
    function releaseHeld() {
        const w = pending;
        pending = null;
        if (!w) return;
        if (w.at !== loads) { w.resolve(false); return; }
        try { w.audio.src = w.src; w.audio.load(); } catch { /* the next play sets it */ }
        w.resolve(true);
    }

    // The player's repeat, shuffle and « À suivre » changed while Spotify plays: repeat goes to Spotify; a list
    // in another order (shuffle, a song moved, « lire ensuite ») is sent again from the song playing, where it is.
    let modes = null; // { repeat, shuffle } last seen in the player
    let resyncTimer = null;
    function onPlayerState(st) {
        if (!st || !transport()) return;
        const now = { repeat: st.repeat || 'off', shuffle: !!st.shuffle };
        const was = modes;
        modes = now;
        if (!was) return;
        if (now.repeat !== was.repeat) command('repeat', { mode: now.repeat }).catch(commandError);
        clearTimeout(resyncTimer);
        resyncTimer = setTimeout(resync, 800);
    }
    function resync() {
        resyncTimer = null;
        if (!transport()) return;
        const id = followedId();
        const uris = queueUris(id);
        const i = sent.uris.indexOf(remote.state.track.ref);
        const rest = i >= 0 ? sent.uris.slice(i) : [];
        const n = Math.min(50, uris.length);
        if (uris.length <= rest.length && uris.slice(0, n).every((u, k) => rest[k] === u)) return;
        if (rest.length && uris.length > rest.length && rest.every((u, k) => uris[k] === u)) return; // only longer
        remember(id, uris);
        const d = session.device;
        expect = { uri: uris[0], until: Date.now() + 4000 };
        actedAt = Date.now();
        log(`spotify : file changée dans Kaona, ${uris.length} titre(s) renvoyés`);
        api('PUT', '/me/player/play', { query: { device_id: d.id }, body: { uris, offset: { position: 0 }, position_ms: Math.round(positionNow()) } })
            .catch(commandError)
            .finally(() => { decorate(); emit(); setTimeout(poll, 500); });
    }

    const commandError = (e) => toast(tr('mobile.devices.spotifyError', { msg: failureWords(e) }), 4000);
    // While Spotify starts (its wake can take a while): the song shown loading, at its start, the buttons idle.
    const starting = () => !!(session && session.starting);
    // The clock the player reads (music-player.js host.transport()): Spotify's place in the song, its play and pause.
    const clock = Object.freeze({
        time: () => (starting() ? 0 : positionNow() / 1000),
        trackTime: () => (starting() ? 0 : positionNow() / 1000),
        duration: () => (remote ? (remote.state.durationMs || 0) / 1000 : 0),
        paused: () => !(remote && remote.state.playing),
        loading: () => starting(),
        play: () => { if (!starting()) command('play').catch(commandError); },
        pause: () => { if (!starting()) command('pause').catch(commandError); },
        seek: (s) => { if (!starting()) command('seek', { seconds: Number(s) || 0 }).catch(commandError); },
    });
    function transport() {
        if (quiet || !session) return null;
        const id = followedId();
        return id && playerNow() === id ? clock : null;
    }
    // Spotify plays this song for Kaona (or is about to): the player's listen rule leaves it alone (host-common.js);
    // `listens` above counts it where it counts. Also the rest of a song counted there, taken back here (takeHere()).
    let counted = '';
    const plays = (id) => !!id && (busy === id || counted === id || followed.has(id) || (!!session && followedId() === id));

    // ----- the player's events (app.js) ---------------------------------------------
    // True when Spotify takes the track: an error is then not the fallback's.
    function onEvent(type, data) {
        if (type === 'state') { onPlayerState(data); return false; }
        if (!data || !data.trackId) return false;
        const id = data.trackId;
        const t = library.getTrackSync(id);
        const sid = spotifyTrackId(t);
        // Kaona moving after Spotify (follow()): Spotify plays it already.
        if ((type === 'play' || type === 'error') && followed.has(id)) { followed.delete(id); return true; }
        if (type === 'play' && id !== skip) skip = '';
        if (type === 'play' && id !== counted) counted = '';
        // Kaona plays something else itself: Spotify stops.
        if (type === 'play' && session && (!sid || id === skip)) {
            const d = session.device;
            pauseThere(d);
            end(true);
            return false;
        }
        if (!on() || !sid || id === skip || (type !== 'play' && type !== 'error')) return false;
        // No network: Spotify cannot be asked, the fallback goes on with the songs on the device.
        if (library.offlineNow) return false;
        // The user has it himself (Jellyfin first): Kaona plays that copy, and Spotify, if it played, stops.
        if (ownCopy(t)) {
            if (type === 'play' && session) { const d = session.device; pauseThere(d); end(true); }
            return false;
        }
        if (busy === id) return true;
        busy = id;
        // From the touch: the search for the user's own copy and the wake count too.
        probe.start('song', { uri: `spotify:track:${sid}` });
        const p = getPlayer();
        const st = p && p.state();
        const pos = st && st.track === id && st.time > 2 ? st.time * 1000 : 0;
        // Not known yet whether he has it: asked once (the library keeps the
        // answer), Kaona paused meanwhile; found, the song starts again here
        // from that copy.
        const lookup = typeof library.localCopy === 'function'
            ? Promise.race([library.localCopy(id).catch(() => null), sleep(OWN_COPY_MS).then(() => null)])
            : null;
        // Kaona's own next or previous (its screen, its bar) to a song of the list Spotify has: Spotify goes
        // there (one request, as « À suivre »), the list stays the one sent.
        const uri = `spotify:track:${sid}`;
        const inList = () => !!(session && !session.starting && remote && sent.ids.get(uri) === id);
        const toSpotify = () => (inList() ? jump(id, uri) : handOff(id, pos));
        let going;
        if (lookup) {
            if (p && type === 'play') pauseHere();
            going = lookup.then((copy) => {
                if (!copy) return toSpotify();
                log(`spotify : « ${t.title} » joue depuis ta copie (${copy.source})`);
                const q = getPlayer();
                if (q && q.state().track === id) { q.playNext([id]); q.next(); }
                return null;
            });
        } else {
            // Started first (it shows Spotify at once, before its first wait),
            // then the pause: Connect then publishes Spotify « en lecture ».
            const jumped = inList();
            going = toSpotify();
            if (p && type === 'play') pauseHere();
            // Shown at once on the new song: its <audio> paused, the player's clock is Spotify's already.
            if (jumped) busy = '';
            if (session) emit();
        }
        going
            .catch((e) => {
                log('spotify : ' + (e.message || e));
                // Spotify closed on the phone: said once, then the songs just play here.
                if (!e.notOpen || !saidClosed) toast(tr('spotifyApp.playingHere', { msg: failureWords(e) }), 4500);
                if (e.notOpen) saidClosed = true;
                skip = id;
                if (session && session.starting) end();
                if (release) release('error', { trackId: id, track: t, reason: 'spotify', wanted: true, message: tr('spotifyApp.error', { msg: failureWords(e) }) });
            })
            // The player's clock is Spotify's from now on (transport()): its screens are painted again.
            .finally(() => { busy = ''; if (session) emit(); });
        return true;
    }

    /// A playlist that is not the user's (Spotify gives Kaona none of its songs):
    /// Spotify plays it, from its first song; Kaona's own player pauses.
    async function playContext(uri) {
        if (!on()) throw new Error(tr('spotifyApp.linkFirst'));
        const p = getPlayer();
        if (p && p.state().playing) pauseHere();
        // Its songs are not Kaona's: nothing of the list sent before is followed any more.
        sent = { uris: [], ids: new Map() };
        // The Web API paused, Spotify linked: the playlist by the App Remote (one URI: it can).
        if (spotifyBlocked('player') && (await link())) {
            await appRemote.call('play', { uri });
            const d = phone() || { id: '', name: '' };
            log(`spotify : playlist ${uri} par l’App Remote`);
            expect = null;
            begin(d);
            return { id: d.id, name: d.name };
        }
        const play = (d) => api('PUT', '/me/player/play', { query: { device_id: d.id }, body: { context_uri: uri } });
        const chosen = target();
        let device = playTo();
        if (device) {
            try { await play(device); } catch (e) {
                if (e.status !== 404) throw e;
                if (chosen) throw targetGone(chosen);
                device = null;
            }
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
        if (cmd === 'pause') awake = false;
        if (cmd === 'play' || cmd === 'pause') log(`spotify : ${cmd} demandé dans Kaona`);
        if (['play', 'pause', 'seek', 'next', 'prev'].includes(cmd)) {
            probe.start(cmd, { want: cmd === 'seek' ? Math.max(0, Math.round((Number(args.seconds) || 0) * 1000)) : null, fromUri: remote ? remote.state.track.ref : '' });
        }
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
        // Linked: the Spotify app takes the command itself, the Web API is not asked (nor its quota counted).
        if (linked()) {
            const ms = Math.max(0, Math.round((Number(args.seconds) || 0) * 1000));
            const op = { play: ['resume'], pause: ['pause'], next: ['next'], prev: ['prev'], seek: ['seek', { ms }],
                shuffle: ['shuffle', { value: !!args.value }],
                repeat: ['repeat', { mode: args.mode === 'one' ? 'track' : args.mode === 'all' ? 'context' : 'off' }] }[cmd];
            let done = false;
            if (op) done = await viaRemote(op[0], op[1]);
            else if (cmd === 'jump' && args.ref) {
                const i = sent.uris.indexOf(args.ref);
                const cur = remote ? sent.uris.indexOf(remote.state.track.ref) : -1;
                if (i >= sent.queuedFrom && cur >= 0 && i > cur) {
                    done = true;
                    for (let k = cur; k < i && done; k++) done = await viaRemote('next');
                } else if (cur >= 0 && i === cur + 1) {
                    // The very next song of the list: Spotify's own « suivant », the list stays as it is.
                    done = await viaRemote('next');
                } else if (spotifyBlocked('player')) {
                    // The Web API paused: that one song (the list sent cannot be sent again from there).
                    done = await viaRemote('play', { uri: args.ref });
                }
            }
            if (done) {
                probe.ack('App Remote');
                if (cmd === 'play') lastPlaying = Date.now();
                return;
            }
        }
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
                } else if (cur >= 0 && i === cur + 1) {
                    // The very next song of the list: Spotify's own « suivant », the list stays as it is.
                    await api('POST', '/me/player/next', { query: q });
                } else {
                    const uris = i >= 0 ? sent.uris.slice(i, Math.max(i + 1, Math.min(sent.uris.length, sent.queuedFrom))) : [args.ref];
                    await api('PUT', '/me/player/play', { query: q, body: { uris, offset: { position: 0 } } });
                }
            }
            probe.ack('Web API');
        } catch (e) {
            // Spotify went to sleep while paused: wake it on its song, then the same list from
            // there, where it was (the wake alone starts that one song from its beginning).
            // Woken only when the session is on this phone: never for a Connect device (remote control mode).
            const mine = phone();
            const onPhone = !target() && (!mine || session.device.id === mine.id);
            if (cmd === 'play' && e.status === 404 && remote && !onPhone) throw targetGone(target() || session.device);
            // A song of the list while the chosen device is gone (its own « suivant »): said by its name.
            if (cmd === 'jump' && e.status === 404 && target()) throw targetGone(target());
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
        const heardSong = listens.current();
        end();
        const p = getPlayer();
        if (!p) return;
        const ids = (() => { const q = p.queue(); return [p.state().track, ...(q.user || []), ...(q.next || [])]; })();
        const id = (r && ids.find((x) => `spotify:track:${sidOf(x)}` === r.state.track.ref)) || p.state().track;
        skip = id;
        counted = heardSong && heardSong.counted && heardSong.songId === id ? id : '';
        if (typeof library.markFailed === 'function') library.markFailed(id);
        p.playNext([id]);
        p.next();
        if (r && r.state.positionMs > 2000) setTimeout(() => { try { p.seek(r.state.positionMs / 1000); } catch { /* not yet */ } }, 800);
    }

    // ----- remote control mode: Spotify Connect devices ----------------------------
    /// Spotify's Connect devices awake now, for « Écouter sur »: [{ id, name, type, active, restricted, chosen, phone }].
    /// Empty unless Spotify plays for this account (on(): the administrator, or an account where Spotify is strict). Asked when the sheet
    /// opens, never on a timer (Spotify's quota).
    async function devices() {
        if (!on()) return [];
        const r = await api('GET', '/me/player/devices');
        const mine = saved();
        const t = target();
        return ((r && r.devices) || []).filter((d) => d && d.id).map((d) => ({
            id: d.id, name: d.name || '', type: d.type || '',
            active: !!d.is_active, restricted: !!d.is_restricted,
            chosen: !!(t && t.id === d.id),
            phone: !!(mine && mine.id === d.id),
        }));
    }

    /// Where Spotify's songs play: a Connect device's id, or null for this phone. A song that Spotify plays now
    /// moves there (Spotify's transfer); a Spotify song Kaona plays itself goes there from where it is.
    async function useDevice(id) {
        if (!on()) throw new Error(tr('spotifyApp.linkFirst'));
        if (!id) {
            const was = target();
            setTarget(null);
            // Back to this phone while another device plays: there only if its Spotify app is awake (no wake).
            if (session && was && session.device.id === was.id) {
                const mine = phone();
                const list = (await devices().catch(() => [])).filter((d) => !d.restricted);
                const d = list.find((x) => mine && x.id === mine.id) || list.find((x) => x.type === 'Smartphone');
                if (!d) throw Object.assign(new Error(tr('spotifyApp.notOpen')), { notOpen: true });
                await api('PUT', '/me/player', { body: { device_ids: [d.id], play: !!(remote && remote.state.playing) } });
                session.device = { id: d.id, name: d.name };
                if (remote) { remote.device = d.name; emit(); }
                setTimeout(poll, 700);
                // This phone again: the App Remote may link.
                link().catch(() => {});
            }
            return null;
        }
        const list = await devices();
        const d = list.find((x) => x.id === id);
        if (!d) throw new Error(tr('spotifyApp.deviceGone', { name: 'Spotify' }));
        if (d.restricted) throw new Error(tr('spotifyApp.deviceRestricted', { name: d.name }));
        setTarget(d);
        // The App Remote drives this phone's Spotify app only: let go while another device plays.
        if (appRemote && appRemote.connected) appRemote.disconnect();
        const device = { id: d.id, name: d.name };
        if (session) {
            // Spotify plays (or is paused) elsewhere: it goes on there.
            actedAt = Date.now();
            await api('PUT', '/me/player', { body: { device_ids: [d.id], play: !!(remote && remote.state.playing) } });
            session.device = device;
            if (remote) { remote.device = d.name; remote.at = Date.now(); emit(); }
            setTimeout(poll, 700);
            return device;
        }
        // Kaona plays a Spotify song itself (« Cet appareil », the fallback): that song goes there.
        const p = getPlayer();
        const st = p && p.state();
        const id0 = st && st.track;
        if (id0 && sidOf(id0) && st.playing) {
            skip = '';
            const pos = st.time > 2 ? st.time * 1000 : 0;
            busy = id0;
            try {
                await handOff(id0, pos);
                p.pause();
            } catch (e) {
                // Not there: Kaona goes on playing it here.
                if (session && session.starting) end();
                throw e;
            } finally { busy = ''; }
        }
        return device;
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
                // Back in front: linked again first (iOS cut the link in the background), then one look.
                if (session) link().catch(() => false).then(() => poll());
            });
        }
        refreshTimer = setInterval(() => refresh(!ready), 30 * 60 * 1000);
    }

    function stop() {
        if (timer) { clearTimeout(timer); timer = null; }
        if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
    }

    return { start, stop, refresh: () => refresh(), onEvent, command, takeHere, watch, playContext, transport, loadSource, plays, devices, useDevice,
        get ready() { return on(); }, get session() { return session; },
        /// The Connect device chosen (remote control mode), or null: this phone.
        get target() { return target(); },
        // Spotify plays a song Kaona knows (the list it sent): Kaona's own « en cours » shows it (mobile.js).
        get following() { return !!(session && followedId()); },
        // Spotify's song shown in Kaona's own screens (its attribution, attribution.js), or ''.
        get followedRef() { return session && followedId() ? remote.state.track.ref : ''; },
        // The measures of the last touches (spotify-latency.js): each one, and the median of each kind.
        latency: { list: () => probe.list(), summary: () => probe.summary() },
        // The Spotify app plays for Kaona: Connect says « lecture » (app.js).
        get playing() { return !!(session && remote && remote.state.playing); } };
}
