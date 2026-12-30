// Ce qui passe à la radio, gardé (Lucas, 22 nov.) :
//   - le ♥ du lecteur (et de la tuile, du clic droit) sur une radio en direct like le titre qu'elle passe : retrouvé
//     sur ses sources comme « Écouter avec » (sa copie à lui, sinon Spotify et ses serveurs, sinon le titre connu
//     par son nom) ; le « + » l'ajoute à la playlist « Entendu à la radio », faite la première fois ;
//   - le journal des radios : chaque titre entendu au moins 30 s (titre, artiste, radio, heure), sur cet appareil
//     puis sur son Kaolu Account (kaona-api radio-log.js) ; le journal du profil l'affiche (profile-view.js, « Radios »).
// La radio elle-même reste un titre de passage (host-common.js) : ni écoute, ni scrobble, ni like à son nom.

import { t } from './i18n.js';

export const HEARD_PLAYLIST_ID = 'k_radio_heard';
export const LOCAL_LOG_KEY = 'radios:log';
export const HEARD_MIN_MS = 30000;
const LOCAL_MAX = 300;

const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** The key of a song a radio plays (« artist|title », folded). */
// A show's name (NTS, Netil…: no artist) is not a song: nothing to like, nothing noted.
export const songKey = (song) => (song && song.title && song.artist ? fold(song.artist) + '|' + fold(song.title) : '');

/**
 * What is heard, step by step (pure): `step({ station, stationName, song, playing, now })` returns the journal's
 * line once a song has been heard `minMs` in a row on the same station, else null. A pause, another station, another
 * song: the count starts again.
 */
export function createHeardTracker({ minMs = HEARD_MIN_MS } = {}) {
    let cur = null; // { id, key, since, logged, ... }
    return {
        step({ station = '', stationName = '', song = null, playing = false, now = Date.now() } = {}) {
            const key = songKey(song);
            if (!station || !key || !playing) { cur = null; return null; }
            const id = station + '|' + key;
            if (!cur || cur.id !== id) cur = { id, since: now, logged: false };
            if (cur.logged || now - cur.since < minMs) return null;
            cur.logged = true;
            return { at: cur.since, station, stationName: stationName || station, title: String(song.title), artist: String(song.artist || ''), album: String(song.album || ''), cover: /^https:\/\//i.test(String(song.cover || '')) ? String(song.cover) : '' };
        },
        reset() { cur = null; },
    };
}

/** The server's lines and this device's, once each, newest first. */
export function mergeLogs(...lists) {
    const seen = new Set();
    const out = [];
    for (const e of lists.flat()) {
        if (!e || !e.title || !Number.isFinite(e.at)) continue;
        const k = e.station + '|' + Math.floor(e.at / 60000) + '|' + e.title;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(e);
    }
    return out.sort((a, b) => b.at - a.at);
}

let current = null;
/** The app's one (made by app.js), for the radio page and the profile. */
export const radioKeep = () => current;

export function createRadioKeep({ library, liveRadios, getPlayer, kaona = null, db, toast = () => {}, now = () => Date.now() }) {
    const tracker = createHeardTracker();
    let local = [];
    const ready = (async () => { try { const v = await db.settings.get(LOCAL_LOG_KEY, []); local = Array.isArray(v) ? v : []; } catch { local = []; } })();
    const listeners = new Set();
    const told = () => { for (const f of [...listeners]) { try { f(); } catch { /* gone */ } } };

    // ----- The song a radio plays, as a song of his -------------------------------------------------------
    const songOf = (radioId) => (liveRadios && typeof liveRadios.nowOf === 'function' ? liveRadios.nowOf(radioId) : null);
    const found = new Map(); // songKey -> id found (his copy, Spotify's, or the song known by name)
    const finding = new Map(); // songKey -> Promise<id>
    function syncId(song) {
        const key = songKey(song);
        if (!key) return '';
        if (found.has(key)) return found.get(key);
        if (!library || typeof library.namedTrack !== 'function') return '';
        const g = library.namedTrack({ title: song.title, artist: song.artist || '', album: song.album || '', cover: song.cover || '' });
        if (!g) return '';
        let own = null;
        try { own = typeof library.findAlternativesSync === 'function' ? (library.findAlternativesSync(g)[0] || {}).track : null; } catch { own = null; }
        return own && own.id && own.source !== 'youtube' ? own.id : g.id;
    }
    function resolve(song) {
        const key = songKey(song);
        if (!key) return Promise.resolve('');
        if (found.has(key)) return Promise.resolve(found.get(key));
        if (finding.has(key)) return finding.get(key);
        const p = (async () => {
            const g = library.namedTrack({ title: song.title, artist: song.artist || '', album: song.album || '', cover: song.cover || '' });
            if (!g) return '';
            let best = null;
            try {
                const list = typeof library.findAlternatives === 'function'
                    ? await Promise.race([library.findAlternatives(g, { remote: true, spotify: true }), new Promise((r) => setTimeout(() => r([]), 9000))])
                    : [];
                best = ((list || []).find((x) => x && x.track && x.track.id && x.track.source !== 'youtube') || {}).track || null;
            } catch { best = null; }
            const id = best ? best.id : (typeof library.armNamed === 'function' ? library.armNamed(g.id) : g.id);
            found.set(key, id);
            if (found.size > 300) found.delete(found.keys().next().value);
            return id;
        })().finally(() => finding.delete(key));
        finding.set(key, p);
        return p;
    }
    const repaint = () => { const p = getPlayer(); try { if (p && typeof p.paintBar === 'function') p.paintBar(true); } catch { /* no bar */ } told(); };

    /** Whether the song a radio plays now is liked (the player asks at each painting). */
    function isLiked(radioId) {
        const song = songOf(radioId);
        const id = song ? syncId(song) : '';
        return !!(id && library.isLiked(id));
    }
    /** The heart on a radio: the song it plays, liked or unliked. The player wants its answer at once. */
    function like(radioId, song = songOf(radioId)) {
        if (!songKey(song)) { toast(t('radioKeep.noSong')); return false; }
        const want = !(syncId(song) && library.isLiked(syncId(song)));
        resolve(song).then((id) => {
            if (!id) { toast(t('radioKeep.notFound')); return; }
            if (!!library.isLiked(id) !== want) library.toggleLike(id);
            toast(t(want ? 'radioKeep.liked' : 'radioKeep.unliked', { title: song.title }));
            repaint();
        }).catch(() => toast(t('radioKeep.notFound')));
        return want;
    }
    /** « + »: the song a radio plays, into « Entendu à la radio » (made the first time). */
    async function addHeard(radioId, song = songOf(radioId)) {
        if (!songKey(song)) { toast(t('radioKeep.noSong')); return; }
        try {
            const id = await resolve(song);
            if (!id) { toast(t('radioKeep.notFound')); return; }
            if (!library.playlistById(HEARD_PLAYLIST_ID)) await library.createPlaylistWithId(HEARD_PLAYLIST_ID, t('radioKeep.heardTitle'));
            const r = await library.addToPlaylist(HEARD_PLAYLIST_ID, [id]);
            toast(t(r && r.added ? 'radioKeep.added' : 'radioKeep.already', { title: song.title, list: t('radioKeep.heardTitle') }));
            told();
        } catch (e) { toast((e && e.message) || String(e)); }
    }
    /** A line of the journal, as a song of his (the profile's buttons: ♥, + Playlist, + File). */
    const trackOfLine = (e) => {
        const id = syncId(e);
        return id && typeof library.getTrackSync === 'function' ? library.getTrackSync(id) || { id } : id ? { id } : null;
    };

    // ----- The journal ------------------------------------------------------------------------------------
    let sending = false;
    async function saveLocal() { try { await db.settings.set(LOCAL_LOG_KEY, local.slice(0, LOCAL_MAX)); } catch { /* next time */ } }
    async function send() {
        if (sending || !kaona || typeof kaona.putRadioLog !== 'function' || !(kaona.me && kaona.me())) return;
        const todo = local.filter((e) => !e.sent).slice(0, 50);
        if (!todo.length) return;
        sending = true;
        try {
            await kaona.putRadioLog(todo.map(({ sent, ...e }) => e));
            for (const e of todo) e.sent = true;
            await saveLocal();
        } catch { /* kept, sent next time */ } finally { sending = false; }
    }
    async function note(entry) {
        await ready;
        local = mergeLogs([{ ...entry, sent: false }], local).slice(0, LOCAL_MAX);
        await saveLocal();
        told();
        send();
    }
    function tick() {
        const radioId = liveRadios && typeof liveRadios.playing === 'function' ? liveRadios.playing() : '';
        const st = radioId ? liveRadios.byId(radioId) : null;
        let playing = false;
        try { const p = getPlayer(); playing = !!(p && p.state && p.state().playing); } catch { playing = false; }
        const line = tracker.step({ station: st ? st.id : '', stationName: st ? st.name : '', song: radioId ? songOf(radioId) : null, playing, now: now() });
        if (line) note(line);
    }
    if (typeof window !== 'undefined') {
        const timer = setInterval(tick, 5000);
        if (timer && typeof timer.unref === 'function') timer.unref();
        const again = setInterval(send, 5 * 60000);
        if (again && typeof again.unref === 'function') again.unref();
    }
    if (liveRadios && typeof liveRadios.onChange === 'function') liveRadios.onChange((what) => { if (what === 'now') tick(); });

    /** The journal: his Kaolu Account's lines (every device) with this device's not sent yet, newest first. */
    async function entries({ before = 0, limit = 200 } = {}) {
        await ready;
        let remote = [];
        if (kaona && typeof kaona.radioLog === 'function' && kaona.me && kaona.me()) {
            try { remote = ((await kaona.radioLog({ before, limit })) || {}).entries || []; } catch { remote = []; }
        }
        const mine = local.filter((e) => !before || e.at < before).map(({ sent, ...e }) => e);
        return mergeLogs(remote, mine).slice(0, limit);
    }

    const api = { ready, isLiked, like, addHeard, resolve, syncId, trackOfLine, entries, songOf, tick, send, onChange: (f) => { listeners.add(f); return () => listeners.delete(f); } };
    current = api;
    return api;
}
