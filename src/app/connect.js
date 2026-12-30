// Kaona Connect: this device on the account's list of players, and the
// orders other devices send it (kaona-api /v1/connect). While signed in, the
// device tells what it plays (at each change, and every 15 s so the position
// stays right) and waits for orders by long polling: play, pause, next,
// previous, seek, volume, or a queue to play (portable references, resolved
// here as for « Reprendre »). The Devices page uses the same module to watch
// the other devices and send them orders. One order is not about playback:
// 'jellyfinQuickConnect', a device of the account that lacks its Jellyfin
// server asking for it (library.js autoConnectAccountJellyfin); the device
// that has that server, signed in as the user it names, approves its Quick
// Connect code once its user said « Autoriser » (setting
// connect:approveJellyfin, this device only).
//
// While Spotify is strict (spotify-strict.js), the song Spotify plays is not told: the other devices see this one
// playing, without what, and cannot take it over. The Spotify songs that follow another one are left out.

import { strictOn as spotifyOnly } from './spotify-strict.js';
import { t } from './i18n.js';
import { accountCover } from './share-card.js';
import { cleanQuickConnectArgs } from '../kaona-client/index.js';
import { strictOn, strictTrack } from './spotify-strict.js';
import { BRAND } from '../config/brand.js';

const HEARTBEAT_MS = 15000;
const MAX_REFS = 120;
const MAX_UP_NEXT = 20; // what comes next, shown by the web now-playing page

/// connect:approveJellyfin as stored: 'ask' (the default: a question each
/// time), 'auto' (no question, except for a Jellyfin administrator), 'off'.
/// An older true/false reads as 'ask'/'off'.
export const approveJellyfinMode = (v) => (v === false || v === 'off' ? 'off' : v === 'auto' ? 'auto' : 'ask');

/// How long the question stays open on the approving device (main.js): no
/// answer by then is a no. Shorter than the requester's wait for the
/// approval (library.js autoConnectNow, 3 min), so a late « Autoriser »
/// still reaches a device that collects it.
export const JELLYFIN_ASK_MS = 90 * 1000;

/// A Quick Connect code as the requesting device shows it while it waits
/// (app.js): its digits by threes, « 482 911 ».
export const formatQuickConnectCode = (code) => String(code || '').replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
/// What the approving device's question shows of that code: its last 3
/// digits, to be checked against the requester's screen (a code someone else
/// made up ends otherwise, but for one chance in a thousand).
export const quickConnectCodeEnd = (code) => String(code || '').slice(-3);

// `ask({ who, server, user, plain, end })`: the question put to this device's
// user before a Jellyfin code is approved; true for « Autoriser ». `end`: the
// code's last 3 digits, which the question asks the user to compare with the
// code shown on the requesting device. `plain`: the code was read at an
// address that is not https (the order names the server's Id alone), which
// the question says. Without `ask` nothing is approved unless the setting
// says 'auto'.
// The servers of Lucas's own (their playlists are his files, in FLAC).
const PERSONAL = new Set(['jellyfin', 'subsonic', 'sub']);

/// A playlist's name as both its copies share it: no accents, emoji, signs or
/// case, and without « FLAC », « Hi-Res », « lossless » or « (local) ». « + » stays:
/// « rock++ » is not « rock ». Only an equal name counts: « jazz (archive) » is not « jazz ».
export function playlistKey(name) {
    return String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/\b(flac|hi-?res|lossless|local|jellyfin)\b/g, ' ')
        .replace(/[^\p{L}\p{N}+]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

export function createConnect({ getPlayer, library, kaona, deviceName, kind = 'web', toast = () => {}, db = null, ask = null, notify = null }) {
    let running = false;
    let seq = null;
    let lastKey = '';
    let lastRefs = ''; // the song and those that follow, as last published
    let pushTimer = null;
    let beat = null;
    const names = new Map(); // device id -> name, for « envoyé par … »
    // The clock paused while YouTube or Spotify starts: still « lecture » for the other devices.
    let starting = () => false;
    const playingNow = (st) => !!st.playing || !!(st.track && starting());
    // A track sent here with its position (playRefs): until the player is
    // there, the other devices see that position, not 0:00.
    let arriving = null; // { id, ms, at }

    const usable = () => kaona.isSignedIn() && typeof kaona.connectPresence === 'function' && !!library.deviceId;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    // A song of the player that Spotify alone knows of (its own copy may not say its service: the library's does).
    const strictSong = (id, data = null) => strictOn() && (strictTrack(data) || (typeof library.getTrackSync === 'function' && strictTrack(library.getTrackSync(id))));

    function myState() {
        const p = getPlayer();
        if (!p) return { playing: false };
        const st = p.state();
        const t = st.trackData;
        if (st.track && strictSong(st.track, t)) return { playing: playingNow(st), volume: Number.isFinite(st.volume) ? st.volume : null, shuffle: !!st.shuffle, repeat: st.repeat === 'all' || st.repeat === 'one' ? st.repeat : 'off' };
        // A song still loading counts as playing, unless the player was paused
        // meanwhile (« Envoyer » right after « Écouter ici »: the others saw
        // this device playing for up to 15 s and refused to hand the sound back).
        if (arriving && (arriving.id !== st.track || !playingNow(st) || Date.now() - arriving.at > 15000)) arriving = null;
        const out = {
            playing: playingNow(st) || !!arriving,
            positionMs: arriving ? Math.round(arriving.ms + Date.now() - arriving.at) : Math.round((p.time ? p.time() : st.time || 0) * 1000),
            durationMs: Math.round((st.duration || 0) * 1000),
            volume: Number.isFinite(st.volume) ? st.volume : null,
            shuffle: !!st.shuffle,
            repeat: st.repeat === 'all' || st.repeat === 'one' ? st.repeat : 'off',
        };
        if (st.track && t) {
            out.track = { ref: library.portableRef(st.track) || '', title: t.title || '', artist: t.artist || '', album: t.album || '', cover: /^https:/.test(t.cover || '') ? accountCover(t.cover) : '' };
            if (st.ctx && st.ctx.title) out.ctxTitle = st.ctx.title;
            if (typeof library.isLiked === 'function') out.liked = !!library.isLiked(st.track);
            out.upNext = upNext(p);
            // The queue's references when it changed (another song, a lane chosen, a song
            // queued): the account keeps them, « Écouter ici » plays them.
            if (refsKey(p, st) !== lastRefs) out.refs = queueRefs(p);
        }
        return out;
    }

    // What « Écouter ici » would take: the song and those that follow, as far
    // as queueRefs goes (a lane chosen behind a long queue by hand changes it too).
    const refsKey = (p, st) => { const q = p.queue(); return [st.track, ...(q.queue || []), ...(q.next || [])].slice(0, MAX_REFS).join('|'); };
    function queueRefs(p) {
        const st = p.state();
        const q = p.queue();
        const ids = [st.track, ...(q.queue || []), ...(q.next || [])];
        const refs = [];
        for (const id of ids) { if (strictSong(id)) continue; const r = library.portableRef(id); if (r && !refs.includes(r)) refs.push(r); if (refs.length >= MAX_REFS) break; }
        return refs;
    }

    // The songs after this one, as another device shows them: titles, and the
    // cover by the track's rule (https only, never an address with a server's credentials: share-card.js
    // accountCover; the web now-playing page).
    function upNext(p) {
        if (typeof library.getTrackSync !== 'function') return [];
        const q = p.queue();
        const out = [];
        for (const id of [...(q.queue || []), ...(q.next || [])]) {
            const t = library.getTrackSync(id);
            if (strictTrack(t)) continue;
            const ref = library.portableRef(id);
            if (t && ref) out.push({ ref, title: t.title || '', artist: t.artist || '', cover: /^https:/.test(t.cover || '') ? accountCover(t.cover) : '' });
            if (out.length >= MAX_UP_NEXT) break;
        }
        return out;
    }

    // When this device was last used (its window focused, a click, a key): the
    // site aims a playlist at the device in use (focusedAgoMs, kaona-api).
    let usedAt = 0;
    function used() {
        const was = usedAt;
        usedAt = Date.now();
        // Said at once when it comes back to it after a while; else with the heartbeat.
        if (Date.now() - was > 10000) publishSoon(500);
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        if (typeof document !== 'undefined' && typeof document.hasFocus === 'function' && document.hasFocus()) usedAt = Date.now();
        window.addEventListener('focus', used);
        window.addEventListener('pointerdown', used, { capture: true, passive: true });
        window.addEventListener('keydown', used, { capture: true, passive: true });
    }

    async function publish() {
        if (!usable()) return;
        const p = getPlayer();
        const refs = p ? refsKey(p, p.state()) : '';
        const state = myState();
        try {
            const body = { name: deviceName, kind, state };
            if (usedAt) body.focusedAgoMs = Math.max(0, Date.now() - usedAt);
            await kaona.connectPresence(library.deviceId, body);
            if (state.refs) lastRefs = refs;
        } catch (e) { console.warn('[connect]', e.message || e); }
    }
    function publishSoon(ms = 300) {
        clearTimeout(pushTimer);
        pushTimer = setTimeout(publish, ms);
    }
    // At once, instead of the 300 ms the clock's changes wait for.
    function publishNow() {
        clearTimeout(pushTimer);
        return publish();
    }

    // The player changes all the time (the clock): only what another device
    // would see goes up at once (what follows too); the heartbeat keeps the position right.
    function onPlayer(st) {
        const p = getPlayer();
        const key = `${st.track}|${playingNow(st) ? 1 : 0}|${Math.round((st.volume || 0) * 100)}|${st.shuffle ? 1 : 0}|${st.repeat || ''}|${p ? refsKey(p, st) : ''}`;
        if (key !== lastKey) { lastKey = key; publishSoon(); }
    }

    // A playlist of a service asked from elsewhere (the web now-playing page):
    // { service: 'spotify', id: its id there, name, shuffle }. A Spotify playlist
    // often has its twin on a personal server, in FLAC, and that twin plays
    // first: a playlist of a personal server whose name is the same once accents, emoji, case and « FLAC » are set aside (the FLAC one
    // before the other). Else the service's own, by its id, else by its name.
    // While Spotify is strict, a Spotify playlist plays from Spotify or not at all: no twin, no other source's.
    // The servers' lists may still be loading at start (eight seconds at most).
    async function playPlaylist({ service = '', id = '', name = '', shuffle = false }, who) {
        const p = getPlayer();
        const find = () => {
            let all = typeof library.serverPlaylists === 'function' ? library.serverPlaylists() : [];
            const kindOf = (pl) => { const s = library.serverById && library.serverById(pl.serverId); return s ? s.kind : ''; };
            const byId = id ? all.find((pl) => String(pl.subId) === String(id) && (!service || !kindOf(pl) || kindOf(pl) === service)) : null;
            if (spotifyOnly() && (service === 'spotify' || (byId && kindOf(byId) === 'spotify'))) all = all.filter((pl) => kindOf(pl) === 'spotify');
            const wanted = playlistKey(name || (byId && byId.title) || '');
            if (wanted) {
                const own = all.filter((pl) => PERSONAL.has(kindOf(pl)) && playlistKey(pl.title) === wanted);
                if (own.length) return own.find((pl) => /\bflac\b/i.test(pl.title || '')) || own[0];
            }
            if (byId) return byId;
            const low = String(name || '').trim().toLowerCase();
            return low ? all.find((pl) => String(pl.title || '').trim().toLowerCase() === low) || null : null;
        };
        let pl = find();
        for (let i = 0; i < 32 && !pl; i++) { await new Promise((r) => setTimeout(r, 250)); pl = find(); }
        if (!pl) { toast(t('connect.playlistMissing', { name: name || id }), 5000); return; }
        const ids = (await library.serverPlaylistTracks(pl.id)).filter((x) => !x.unavailable).map((x) => x.id);
        if (!ids.length) { toast(t('connect.playlistEmpty', { name: pl.title }), 5000); return; }
        p.playTracks(ids, 0, 'playlist:' + pl.id, pl.title, shuffle ? { shuffle: true, random: true } : undefined);
        toast(t('connect.playlistFrom', { name: pl.title, who }));
    }

    // positionAt: when positionMs was true of a device still playing; the
    // time since (pausing it, loading here) is added when the track can seek.
    async function playRefs({ refs, index = 0, positionMs = 0, positionAt = 0, ctxTitle = '' }) {
        const p = getPlayer();
        const pairs = refs.map((ref, i) => ({ id: library.idFromRef(ref), i })).filter((x) => x.id);
        if (!pairs.length) { toast(t('connect.notHere')); return; }
        // Known to the library before the player asks (as « Reprendre » does).
        for (let i = 0; i < pairs.length; i += 6) await Promise.all(pairs.slice(i, i + 6).map((x) => library.playerTrack(x.id).catch(() => null)));
        const start = Math.max(0, pairs.findIndex((x) => x.i >= index));
        p.playTracks(pairs.map((x) => x.id), start, 'connect', ctxTitle || `${BRAND} Connect`);
        if (positionMs > 2000 && pairs[start].i === index && p._audio) {
            const wantedId = pairs[start].id;
            arriving = { id: wantedId, ms: positionMs + (positionAt ? Date.now() - positionAt : 0), at: Date.now() };
            const target = () => (positionMs + (positionAt ? Date.now() - positionAt : 0)) / 1000;
            const once = () => {
                p._audio.removeEventListener('loadedmetadata', once);
                const cur = p.state && p.state().track;
                if (!cur || cur === wantedId) {
                    try { p.seek(target()); } catch { /* not seekable */ }
                }
                arriving = null;
            };
            p._audio.addEventListener('loadedmetadata', once);
        }
    }

    // Another device of the account asks for a Jellyfin server: its Quick
    // Connect code is approved here, with this device's own session, when
    // this device has that server (an Id it knows, else its address) signed
    // in as the user the order names, and its user says « Autoriser ».
    // Nothing goes back but Jellyfin's approval; a server not here is
    // ignored. The order is checked again here (the relay is not taken at its
    // word), its sender must be a device of the account online now, and one
    // order per sender is handled at a time: any other order from that
    // sender meanwhile is dropped, never put under the open question (the
    // account does not prove who sent an order: a code swapped in there
    // would be approved by an « Autoriser » meant for another). The question
    // shows the code's last 3 digits, which the requesting device shows
    // too: its user approves only the code they can see there. A code
    // approved already (by another device that asked too) or gone ends
    // quietly; any other failure is said.
    const approveMode = async () => approveJellyfinMode(db ? await db.settings.get('connect:approveJellyfin', 'ask').catch(() => 'ask') : 'ask');
    const asking = new Map(); // sender -> { args } of its order being handled
    const notified = new Set(); // the codes already told by the system's notification
    function onJellyfinQuickConnect(c) {
        const from = String(c.from || '');
        if (!from || from === library.deviceId) return null;
        const a = cleanQuickConnectArgs(c.args);
        if (!a) return null;
        const open = asking.get(from);
        if (open) {
            console.info('[connect] Quick Connect ignoré : une demande de cet appareil est déjà en cours');
            return open.handling;
        }
        const order = { args: a, handling: null };
        // Not waited for by the inbox: a question may stay open a while, and
        // play, pause and the others must not wait for it.
        order.handling = approveJellyfin(from, order).catch((e) => console.warn('[connect] Quick Connect :', e.message || e)).finally(() => { if (asking.get(from) === order) asking.delete(from); });
        asking.set(from, order);
        return order.handling;
    }
    async function approveJellyfin(from, order) {
        const a = order.args;
        if (typeof library.jellyfinFor !== 'function') return;
        const devices = (await kaona.connectDevices({})).devices || [];
        const sender = devices.find((d) => d.id === from);
        if (!sender) { console.info('[connect] Quick Connect ignoré : appareil absent de la liste'); return; }
        names.set(sender.id, sender.name);
        const row = await library.jellyfinFor({ key: a.key, url: a.url, user: a.user });
        if (!row) return;
        const mode = await approveMode();
        if (mode === 'off') { console.info('[connect] Quick Connect non approuvé (réglage) :', row.name); return; }
        const who = a.name || String(sender.name || '').trim() || t('connect.anotherDevice');
        // No address: the code was read at one that is not https (it may come
        // from another host on that network). Then always asked, and said.
        const plain = !a.url;
        // Without a question only when asked for, and never for an administrator
        // of the server (unknown: asked too).
        let yes = !plain && mode === 'auto' && typeof library.jellyfinIsAdmin === 'function' && (await library.jellyfinIsAdmin(row.id)) === false;
        // The question is about to open: the system's notification too
        // (main.js: only when Kaona is not in front), once per code.
        if (!yes && typeof notify === 'function' && !notified.has(a.code)) {
            notified.add(a.code);
            if (notified.size > 50) notified.delete(notified.values().next().value);
            try { notify({ who, server: row.name, user: row.username || '', plain, end: quickConnectCodeEnd(a.code) }); } catch { /* only a notice */ }
        }
        if (!yes) yes = typeof ask === 'function' && (await Promise.resolve(ask({ who, server: row.name, user: row.username || '', plain, end: quickConnectCodeEnd(a.code) })).catch(() => false)) === true;
        if (!yes) { console.info('[connect] Quick Connect refusé :', who, '→', row.name); return; }
        try {
            // The code the question showed: the order's own, never a later one.
            await library.authorizeQuickConnect(row.id, a.code);
        } catch (e) {
            // A 500 that does not say why (Jellyfin in production: « Error
            // processing request. »): most likely approved already by another
            // device that said yes first. Written down, no failure said.
            if (e && e.maybe) { console.warn('[connect] Quick Connect peut-être déjà approuvé (Jellyfin HTTP 500) :', who, '→', row.name); return; }
            // Approved already (another device of the account said yes first:
            // Jellyfin answers 400, or 500 « already authorized »), or no
            // longer there (collected, expired: 404).
            if (e && (e.already || e.status === 400 || e.status === 404)) { console.info('[connect] Quick Connect déjà approuvé ou terminé :', who, '→', row.name); return; }
            // Anything else (this device's own session refused, the server
            // away): said, the « Autoriser » did not let it in.
            console.warn('[connect] Quick Connect non approuvé :', who, '→', row.name, e && (e.message || e));
            toast(t('connect.jellyfinApproveFailed', { who, server: row.name, msg: (e && e.message) || String(e) }), 5000);
            return;
        }
        toast(t('connect.jellyfinApproved', { who, server: row.name }), 4500);
    }

    async function run(c) {
        if (c.cmd === 'jellyfinQuickConnect') { onJellyfinQuickConnect(c); return; }
        if (c.from && !names.has(c.from)) {
            try { for (const d of (await kaona.connectDevices({})).devices) names.set(d.id, d.name); } catch { /* the name is only for the message */ }
        }
        const who = names.get(c.from) || t('connect.anotherDevice');
        const p = getPlayer();
        if (!p) return;
        try {
            switch (c.cmd) {
                case 'play': await p.play(); break;
                case 'pause': p.pause(); break;
                case 'toggle': await p.toggle(); break;
                case 'next': p.next(); break;
                case 'prev': p.prev(); break;
                case 'seek': p.seek(Number(c.args && c.args.seconds) || 0); break;
                case 'volume': p.setVolume(Math.max(0, Math.min(1, Number(c.args && c.args.value)))); break;
                case 'shuffle': if (!!p.state().shuffle !== !!(c.args && c.args.value) && p.toggleShuffle) { if (typeof globalThis.__kaonaShuffleBy === 'function') globalThis.__kaonaShuffleBy(`${BRAND} Connect, ${who}`); p.toggleShuffle(); } break;
                // off → all → one → off: turned until it says the mode asked.
                case 'repeat': for (let i = 0; i < 3 && p.cycleRepeat && (p.state().repeat || 'off') !== (c.args && c.args.mode); i++) p.cycleRepeat(); break;
                case 'like': {
                    const id = p.state().track;
                    if (id && typeof library.toggleLike === 'function' && !!library.isLiked(id) !== !!(c.args && c.args.value)) library.toggleLike(id);
                    break;
                }
                // The sender paused as it sent: on from where it stopped.
                case 'playRefs': await playRefs(c.args || {}); toast(t('connect.sentBy', { who })); break;
                case 'playPlaylist': await playPlaylist(c.args || {}, who); break;
                default: return;
            }
        } catch (e) {
            // A browser tab never touched may refuse to start the sound.
            toast(/NotAllowed|interact/i.test(String(e && (e.name || e.message))) ? t('connect.allowSound') : t('connect.error', { msg: e.message || e }), 5000);
        }
        publishSoon(200);
    }

    // Each order once, whichever asking brought it (the long wait, or the look on coming back).
    async function take(r) {
        for (const c of (r && r.commands) || []) {
            if (seq !== null && Number.isFinite(c.seq) && c.seq <= seq) continue;
            if (Number.isFinite(c.seq)) seq = Math.max(seq || 0, c.seq);
            await run(c);
        }
        if (r && Number.isFinite(r.seq)) seq = Math.max(seq || 0, r.seq);
    }

    let wake = null; // ends the wait after a failure at once (the app back on screen)
    async function inboxLoop() {
        let failures = 0;
        while (running && usable()) {
            try {
                if (seq === null) seq = (await kaona.connectInbox(library.deviceId, {})).seq;
                await take(await kaona.connectInbox(library.deviceId, { after: seq, wait: true }));
                failures = 0;
            } catch (e) {
                failures++;
                await new Promise((r) => { const tm = setTimeout(r, Math.min(60000, 2000 * 2 ** Math.min(failures, 5))); wake = () => { clearTimeout(tm); r(); }; });
                wake = null;
            }
        }
        running = false;
    }

    // Lucas, 17 Nov.: the Quick Connect question came to the iPhone minutes late. The phone's page sleeps in
    // the background; back on screen its long wait may be a dead connection, or a pause after failures. So,
    // on coming back: one look at once, and the paused loop goes on.
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', () => {
            if (document.hidden || !running || !usable() || seq === null) return;
            if (wake) wake();
            kaona.connectInbox(library.deviceId, { after: seq }).then(take, () => {});
        });
    }

    let unsubscribe = null;
    let unlikes = null;
    /// Starts when signed in (at start, and after a sign-in); idempotent.
    function start() {
        if (running || !usable()) return;
        running = true;
        const p = getPlayer();
        if (p && !unsubscribe) unsubscribe = p.on(onPlayer);
        // A heart given here or there: the others see it at once.
        if (!unlikes && typeof library.onChange === 'function') unlikes = library.onChange((what) => { if (what === 'likes') publishSoon(); });
        clearInterval(beat);
        beat = setInterval(() => { if (usable()) publish(); }, HEARTBEAT_MS);
        if (beat.unref) beat.unref();
        publish();
        inboxLoop();
        follow();
    }

    // ----- Following the others (the strip, the Devices page) -----------------
    // One long-polling loop while signed in and on screen (paused while the
    // app is in the background: the strip is not seen then).

    const watchers = new Set();
    const background = new Set(); // watchers that follow even hidden (Discord relay)
    let others = [];
    let othersAt = 0;
    let following = false;
    const hidden = () => typeof document !== 'undefined' && document.hidden;
    const visible = () => new Promise((resolve) => {
        if (!hidden()) return resolve();
        const on = () => { if (!hidden()) { document.removeEventListener('visibilitychange', on); resolve(); } };
        document.addEventListener('visibilitychange', on);
    });

    async function follow() {
        if (following) return;
        following = true;
        let version = null;
        let failures = 0;
        while (usable()) {
            if (hidden() && !background.size) { await visible(); version = null; }
            try {
                const r = await kaona.connectDevices(version === null ? {} : { after: version, wait: true });
                version = r.version;
                failures = 0;
                for (const d of r.devices) names.set(d.id, d.name);
                others = r.devices.filter((d) => d.id !== library.deviceId);
                othersAt = Date.now();
                for (const w of watchers) { try { w(others, othersAt); } catch (e) { console.warn('[connect]', e); } }
            } catch (e) {
                failures++;
                await sleep(Math.min(30000, 1500 * 2 ** Math.min(failures, 4)));
            }
        }
        following = false;
    }

    /// Calls `onList(devices, at)` with the other devices, now and at each
    /// change; returns the function that stops it.
    /// With `{ background: true }`, the loop keeps following while the app is hidden.
    function watch(onList, { background: bg = false } = {}) {
        watchers.add(onList);
        if (bg) background.add(onList);
        if (othersAt) onList(others, othersAt);
        follow();
        return () => { watchers.delete(onList); background.delete(onList); };
    }

    const send = (to, cmd, args) => kaona.connectCommand({ from: library.deviceId, to, cmd, args });
    /// The same order to every other device of the account online (a
    /// Jellyfin's Quick Connect code: the one that has that server approves
    /// it). Answers how many it reached. The order itself refused by the
    /// account (400: a kaona-api that does not know it, arguments it does
    /// not take) is the same for every device: no more sends, and that error
    /// when none went.
    async function sendOthers(cmd, args) {
        let list = others;
        try { list = (await kaona.connectDevices({})).devices.filter((d) => d.id !== library.deviceId); } catch { /* the last list */ }
        let sent = 0;
        for (const d of list) {
            try { await send(d.id, cmd, args); sent++; } catch (e) {
                if (e && e.status === 400) { if (!sent) throw e; break; }
                console.warn('[connect]', d.name, e.message || e);
            }
        }
        return sent;
    }

    // What a device reports once paused (the track it is on then, which may
    // be newer than the list's: « next » pressed just before), or null after `ms`.
    async function pausedState(id, ms) {
        const end = Date.now() + ms;
        while (Date.now() < end) {
            const x = others.find((o) => o.id === id);
            if (x && x.state && !x.state.playing && x.state.track && Number.isFinite(x.state.positionMs)) return x.state;
            await sleep(100);
        }
        return null;
    }

    // Stops another device and says where it was: its queue, the track in
    // it, the position. The sound goes on elsewhere from where
    // it stopped there. Estimate first (what it said, plus its age when the
    // list came, plus the time since), then the exact point: once paused,
    // the device reports its track and position (it publishes right after a command).
    async function stopThere(d) {
        let s = d.state || {};
        if (!s.track) throw new Error(t('connect.nothingThere'));
        const now = Date.now();
        const since = s.playing ? (d.ageMs || 0) + Math.max(0, now - (othersAt || now)) : 0;
        let positionMs = Math.min(s.durationMs || Infinity, (s.positionMs || 0) + since);
        await send(d.id, 'pause').catch(() => {});
        if (s.playing) {
            const paused = await pausedState(d.id, 2500);
            if (paused) {
                // The queue as the account kept it when the track changed meanwhile.
                const refs = paused.refs && paused.refs.length ? paused.refs : s.refs;
                s = { ...paused, refs, ctxTitle: paused.ctxTitle || s.ctxTitle };
                positionMs = paused.positionMs;
            }
        }
        const refs = s.refs && s.refs.includes(s.track.ref) ? s.refs : [s.track.ref];
        return { refs, index: Math.max(0, refs.indexOf(s.track.ref)), positionMs, ctxTitle: s.ctxTitle || d.name };
    }

    /// « Écouter ici »: the other device's queue plays here, where it was; it pauses there.
    async function takeOver(d) {
        const s = d.state || {};
        if (!s.track) throw new Error(t('connect.nothingThere'));
        // Its songs must be here (a file of that device never is): otherwise it
        // would be paused there for nothing, and silence here.
        const refs = s.refs && s.refs.length ? s.refs : [s.track.ref];
        if (!refs.some((r) => library.idFromRef(r))) throw new Error(t('connect.notHereLower'));
        await playRefs(await stopThere(d));
    }

    // The device that plays now, elsewhere (the latest to say so).
    const playingElsewhere = () => others.filter((x) => x.state && x.state.playing && x.state.track).sort((a, b) => (a.ageMs || 0) - (b.ageMs || 0))[0] || null;

    /// « Envoyer »: the sound goes there, and only there. What plays here
    /// goes, paused here first. When this device only shows another one
    /// playing (the computer's bar, the phone's mini player), that one's
    /// sound goes and it stops: never this device's older, paused track.
    async function handOver(d) {
        const p = getPlayer();
        const st = p ? p.state() : null;
        const elsewhere = playingElsewhere();
        if (!(st && st.playing) && elsewhere) {
            if (elsewhere.id === d.id) throw new Error(t('connect.alreadyOn', { name: d.name }));
            await send(d.id, 'playRefs', await stopThere(elsewhere));
            return;
        }
        if (!st || !st.track) throw new Error(t('connect.nothingHere'));
        if (strictSong(st.track, st.trackData)) throw new Error(t('connect.spotifyStays'));
        const refs = queueRefs(p);
        if (!refs.length) throw new Error(t('connect.cantTravel'));
        const positionMs = Math.round((p.time ? p.time() : 0) * 1000);
        p.pause();
        // Said at once: the others would see this device playing for 300 ms
        // more, and one handing its sound back here would be told « ça joue
        // déjà » (seen in the tests under load, 3 Nov.).
        await publishNow();
        try {
            await send(d.id, 'playRefs', { refs, index: 0, positionMs, ctxTitle: (st.ctx && st.ctx.title) || '' });
        } catch (e) {
            if (st.playing) p.play().catch(() => {});
            throw e;
        }
    }

    return { start, publish, watch, send, sendOthers, takeOver, handOver, setStarting: (fn) => { starting = fn || (() => false); }, get others() { return others; }, get deviceId() { return library.deviceId; }, get running() { return running; } };
}
