// The iPhone's native engine (KaonaAudio.swift) and the page, kept together.
// iOS suspends the page in the background when no sound plays in it, so the
// engine is handed the next songs ahead (address, title, artist, cover) and
// goes on through them by itself, screen locked; when it says it moved on
// (`nativetrack`), the player here is moved to that song without loading it
// again (native-audio.js, adopt).
//
// Each song carries its loudness factor (audio-bus.js, `gainOf`): the page's
// volume holds the current song's; the engine, going on alone, sets the
// next one's level from it, so a quiet song after a loud one stays even.
//
// Only the songs the engine can play from an address go ahead: a song still
// to be looked for (a fallback, a silent clock) ends the list, and the page
// takes over there when it is awake. A SoundCloud song (a placeholder, its
// short-lived address asked for when it starts) has its address asked for
// ahead (`streams`, createStreamAhead): the engine then crossfades into it
// (Lucas, 17 nov.: « ça galère à faire du crossfade »), and the player, when
// it reaches the song, is given that same address (main.js) and adopts what
// the engine plays already instead of starting it again.

import { upcomingAll } from './queue-ahead.js';
import { playsOffline } from './offline-next.js';

const AHEAD = 12;
// How far the page looks for the song the engine says it plays (catchUp, onNativeTrack): past the player's
// 80 (queue-ahead.js), the engine having gone on alone for a long while, screen locked (Lucas, 26 Nov.).
const FOLLOW_MAX = 1000;

// A server's stream or a file of the device; not a blob: (a silent clock) nor a placeholder.
const playable = (src) => /^(https?:|asset:)/i.test(String(src || ''));
const PLACEHOLDER = 'kaona-stream:';

/// SoundCloud's addresses asked for ahead, kept a while (they expire, and each
/// one is counted: one song ahead at a time, never asked twice while fresh).
/// `take(placeholder)` gives the player the address the engine has, once.
export const AHEAD_FRESH_MS = 10 * 60 * 1000;
/// `inUse(url)`: the engine plays that address already (gone on to it while the page slept): given
/// to the player whatever its age, the song is followed, not started again.
/// Lucas, 18 Nov.: SoundCloud's quota reached. Only the song next is asked for (push), a song that
/// failed (blocked, a preview, an error) is not asked again for ten minutes, and nothing is asked while
/// `blocked()` (the quota reached: SoundCloud is left alone until then).
export function createStreamAhead({ resolve, now = () => Date.now(), inUse = () => false, blocked = () => false }) {
    const ready = new Set();
    const got = new Map();      // placeholder -> { r, at }
    const asking = new Map();   // placeholder -> Promise
    const failed = new Map();   // placeholder -> when it failed
    const fresh = (e) => !!e && now() - e.at < AHEAD_FRESH_MS;
    function peek(ph, anyAge = false) {
        const e = got.get(ph);
        if (!e) return null;
        if (anyAge || fresh(e) || inUse(e.r.url)) return e.r;
        got.delete(ph);
        return null;
    }
    function ask(ph) {
        if (peek(ph) || asking.has(ph)) return;
        if (failed.has(ph) && now() - failed.get(ph) < AHEAD_FRESH_MS) return;
        try { if (blocked()) return; } catch { /* asked as before */ }
        let first;
        try { first = resolve(ph); } catch (e) { first = Promise.reject(e); }
        const job = Promise.resolve(first).then((r) => {
            // A stream that needs the API's token, or a 30 s preview: the engine is not given it.
            if (r && r.url && !r.headers && !r.preview) { failed.delete(ph); got.set(ph, { r, at: now() }); for (const fn of ready) fn(ph); }
            else failed.set(ph, now());
        }).catch(() => { failed.set(ph, now()); /* the player asks again when it gets there, and says why */ })
            .finally(() => asking.delete(ph));
        asking.set(ph, job);
    }
    /// The player's own ask (stream-element.js): the address the engine was given, if fresh.
    async function take(ph, fallback) {
        const e = got.get(ph);
        const r = e && (fresh(e) || inUse(e.r.url)) ? e.r : null;
        got.delete(ph);
        if (r) return r;
        return fallback(ph);
    }
    return { peek, ask, take, onReady: (fn) => { ready.add(fn); return () => ready.delete(fn); } };
}

export function createNativeQueue({ library, getPlayer, send, gainOf = () => 1, boostOf = () => 1, streams = null }) {
    let lastSig = '';
    let lastMeta = '';
    let lastBlank = '';
    let timer = 0;

    // What the player itself knows of a song the library does not (yet): a
    // SoundCloud suggestion, a radio's song.
    function known(id) {
        const p = getPlayer();
        try { return (p && typeof p.getTrack === 'function' && p.getTrack(id)) || null; } catch { return null; }
    }

    // `ahead`: a song still to come, whose SoundCloud address may be asked for now.
    // `followed`: the engine went on to it, its address is the one it was given whatever its age.
    function songOf(id, ahead = false, followed = false) {
        const t = library.playerTrackSync(id);
        if (!t) return null;
        let src = String(t.streamUrl || (typeof t.audio === 'string' ? t.audio : '') || '');
        if (streams && src.startsWith(PLACEHOLDER)) {
            const r = streams.peek(src, followed);
            // The song now: the address its player was given.
            const p = !ahead ? getPlayer() : null;
            const now = p && p._audio && p.state().track === id ? String(p._audio.src || '') : '';
            if (r) src = r.url;
            else if (playable(now)) src = now;
            else { if (ahead) streams.ask(src); return null; }
        }
        if (!playable(src)) return null;
        const k = t.title ? t : known(id) || t;
        return { src, trackId: id, title: k.title || t.title || '', artist: k.artist || t.artist || '', album: k.album || t.album || '', cover: absolute(t.cover || k.cover || ''), gain: gainOf(id), boost: boostOf(id), duration: lengthOf(t, k), ...albumOf(t, k) };
    }

    // Where the song sits in its album: the engine crossfades only between
    // albums (« jamais dans un album », crossfade.js isConsecutiveAlbumTransition).
    function albumOf(...xs) {
        const pick = (f) => { for (const x of xs) { const v = x && x[f]; if (v !== undefined && v !== null && v !== '') return v; } return null; };
        const n = (v) => { const k = parseInt(v, 10); return Number.isFinite(k) && k > 0 ? k : 0; };
        return { albumKey: String(pick('albumKey') || ''), albumArtist: String(pick('albumArtist') || ''), trackNo: n(pick('trackNo') ?? pick('trackNumber')), discNo: n(pick('discNo') ?? pick('discNumber')) };
    }

    // Seconds, for a stream whose length AVPlayer does not know (crossfade).
    function lengthOf(...xs) {
        for (const x of xs) {
            const ms = x && (x.durationMs || (x.duration > 0 ? x.duration * 1000 : 0));
            if (ms > 0) return Math.round(ms) / 1000;
        }
        return 0;
    }

    function absolute(u) {
        if (!u) return '';
        if (/^https?:/i.test(u)) return u;
        try { return new URL(u, location.href).href; } catch { return ''; }
    }

    // The player's order: the user's queue first, then the context.
    function upcomingIds(p) {
        const q = p.queue();
        return [...(q.user || q.queue || []), ...(q.next || q.upNext || [])].map((x) => (x && typeof x === 'object' ? x.id : x)).filter(Boolean);
    }

    // What the lock screen shows: the song now, whatever its source (a
    // SoundCloud song's address comes late, so this goes again once the
    // engine has it: its loadedmetadata, playing).
    function meta(p, st) {
        const t = [st.trackData, library.playerTrackSync(st.track), known(st.track)].find((x) => x && x.title) || {};
        // Nothing known of it yet: the lock screen keeps what it shows (the
        // engine's own words for the song), never blanked; asked again at
        // its loadedmetadata, playing.
        if (!t.title) {
            if (lastBlank !== st.track && typeof window !== 'undefined' && window.kaona && typeof window.kaona.log === 'function') window.kaona.log(`écran verrouillé : rien de connu pour ${st.track}, affichage gardé`);
            lastBlank = st.track;
            return;
        }
        // Its address too: the engine gives it to that song only, never to
        // the one before it while the new one is still being looked for.
        const src = String(p._audio.src || '');
        const m = { ...(playable(src) ? { src } : {}), trackId: st.track, title: t.title || '', artist: t.artist || '', album: t.album || '', cover: absolute(t.cover || ''), gain: gainOf(st.track), boost: boostOf(st.track), duration: lengthOf(t) };
        const sig = JSON.stringify([src, m]);
        if (sig === lastMeta) return;
        lastMeta = sig;
        send('meta', m);
    }

    // Lucas, 23 Nov.: Next on the locked screen went back to songs heard already. The page, asleep,
    // stayed on an older song while the engine went on, and sent the songs after its own. Before the
    // list goes, the player is moved to the song the engine last said it plays (said after the
    // page's own last load: not a song the page just left).
    // Lucas, 26 Nov.: about fifty Next on the locked screen, then back to the first song. The engine's song
    // not found among the page's next ones: 'lost', and nothing is sent (push), else the engine would take
    // the page's old list (its own memory of the songs heard stops at 50, KaonaAudio.swift history).
    let lostSaid = '';
    function catchUp(p) {
        const a = p._audio;
        const n = a._lastNative;
        if (!n || !n.src || n.src === a._src || !((a._nativeAt || 0) > (a._loadAt || 0))) return false;
        const ids = upcomingAll(p, { max: FOLLOW_MAX });
        const srcs = [];
        let found = false;
        for (const id of ids) {
            const src = (n.trackId && id === n.trackId) ? n.src : (songOf(id, false, true) || {}).src || '';
            srcs.push(src);
            if (src === n.src) { found = true; break; }
        }
        if (!found) {
            if (lostSaid !== n.src && typeof window !== 'undefined' && window.kaona && typeof window.kaona.log === 'function') window.kaona.log('audio natif : titre du moteur introuvable dans la suite de la page, liste de la page non envoyée');
            lostSaid = n.src;
            return 'lost';
        }
        a.adopt(srcs.filter(Boolean));
        for (let i = 0; i < srcs.length; i++) p.next();
        if (typeof window !== 'undefined' && window.kaona && typeof window.kaona.log === 'function') window.kaona.log(`audio natif : page en retard, recalée ${srcs.length} titre(s) plus loin`);
        return true;
    }

    function push() {
        const p = getPlayer();
        if (!p || !p._audio || !p._audio.__native) return;
        // The player moved: it calls again (schedule). Lost: the engine keeps its own list.
        if (catchUp(p)) return;
        const st = p.state();
        if (!st.track) return;
        meta(p, st);
        const cur = songOf(st.track);
        const items = [];
        for (const id of upcomingIds(p)) {
            // No network: only what is on the device goes ahead, the engine would stop on the rest.
            if (library.offlineNow && !playsOffline(library, id)) continue;
            // Only the song next may have its SoundCloud address asked for now: the crossfade needs no more.
            const s = songOf(id, items.length === 0);
            if (!s) break;
            items.push(s);
            if (items.length >= AHEAD) break;
        }
        // Shuffled, songs of an album side by side are not its order: they may crossfade.
        const shuffle = !!st.shuffle;
        // Their loudness factors too: « Normaliser le volume » turned on or off
        // (or a gain learnt late) sends the list again, else the engine, going
        // on alone, would set the next songs' level from the old factors.
        const sig = JSON.stringify([cur && cur.src, cur && cur.title, cur && cur.gain, items.map((i) => [i.src, i.gain]), shuffle]);
        if (sig === lastSig) return;
        lastSig = sig;
        send('queue', { current: cur, items, shuffle });
    }

    function schedule() {
        clearTimeout(timer);
        timer = setTimeout(push, 250);
    }

    // The engine moved on by itself: the player follows, without loading again.
    function onNativeTrack(ev) {
        const s = ev.detail || {};
        const p = getPlayer();
        if (!p || !s.src) return;
        const st = p.state();
        if (st.track === s.trackId) return;
        const ids = upcomingAll(p, { max: FOLLOW_MAX });
        const k = ids.indexOf(s.trackId);
        if (k < 0) { push(); return; }
        const srcs = ids.slice(0, k + 1).map((id) => (songOf(id, false, true) || {}).src).filter(Boolean);
        p._audio.adopt(srcs);
        for (let i = 0; i <= k; i++) p.next();
        if (typeof window !== 'undefined' && window.kaona && typeof window.kaona.log === 'function') window.kaona.log(`audio natif : suivi du moteur, ${k + 1} titre(s) plus loin`);
    }

    function attach(p) {
        if (!p || !p._audio || !p._audio.__native) return;
        p._audio.addEventListener('nativetrack', onNativeTrack);
        // Next on the locked screen with the engine's list run out (KaonaAudio.swift systemNext): the player first
        // goes to the song the engine plays, then on (Lucas, 26 Nov.: back to the first song after some fifty Next).
        if (typeof window !== 'undefined') window.__kaonaNativeNext = () => { try { catchUp(p); } catch { /* as it is */ } p.next(); };
        // A new source: the engine starts it with nothing of it, so the words go again.
        for (const type of ['loadstart', 'emptied']) p._audio.addEventListener(type, () => { lastMeta = ''; });
        for (const type of ['loadedmetadata', 'playing']) p._audio.addEventListener(type, () => { const st = p.state(); if (st.track) meta(p, st); });
        p.on(schedule);
        // A SoundCloud song's address arrived: the list goes further.
        if (streams && typeof streams.onReady === 'function') streams.onReady(schedule);
        // A name of the list found (discover-play.js, ahead): the list goes further.
        if (typeof library.onChange === 'function') library.onChange((what) => { if (what === 'fallback' || what === 'offline-mode') schedule(); });
        schedule();
    }

    return { attach, push };
}
