// The album journal (Lucas, 13 Nov. : « noter un album
// (½ à 5 ★), écrire deux lignes, garder le journal de tes premières écoutes ;
// à la fin d'un album écouté en entier, Kaona propose de le noter »). One
// entry per album, keyed by its artist and title folded, so the album from
// Jellyfin on the phone and from files on the computer is one entry:
//   { key, artist, album, year, cover, rating (½ to 5 in halves, or null),
//     note (280 characters at most), firstListen ('YYYY-MM-DD'),
//     createdAt, updatedAt, deleted }
//
// Kept on the device (setting `journal:albums`) and on the Kaolu Account
// (kaona-api GET/PUT /v1/me/journal): the newest change wins, entry by
// entry; a removed entry stays as a tombstone so the other devices drop it
// too. Signed out, or before the server knows the route, the device's copy
// is the journal: what changed waits (`pending`) and goes up at the next
// sync. A cover travels only when it is a public catalogue's picture (never
// a file of the device, never a server address with its token).
//
// Also the watcher of « un album écouté en entier »: every song of an album
// counted by the listen rule while the album played (its context), and the
// player gone past the last one.

import { fold } from './match.js';

export const NOTE_MAX = 280;
const STORE_KEY = 'journal:albums';
export const PROMPT_KEY = 'journal:prompt';
const VARIOUS = /^(various( artists?)?|varios( artistas)?|vari[ée]s|artistes? (vari[ée]s|divers)|v\.? ?a\.?|compilation)$/i;
// « (Deluxe Edition) », « [Remastered 2011] », « - Expanded »: the same album.
const EDITION = /\b(deluxe|edition|[ée]dition|remaster(ed)?|remasteris[ée]e?|expanded|anniversary|bonus|special|super|collector'?s?|reissue|legacy|explicit|version)\b/i;

export function albumTitleKey(title) {
    let s = String(title || '');
    s = s.replace(/[([{]([^()[\]{}]*)[)\]}]/g, (all, inner) => (EDITION.test(inner) ? ' ' : all));
    s = s.replace(/\s[-–—]\s([^-–—]*)$/, (all, tail) => (EDITION.test(tail) ? '' : all));
    return fold(s);
}

/// An album's key in the journal: its artist and its title, folded.
export function albumKey(a) {
    if (!a) return '';
    const title = albumTitleKey(a.title != null ? a.title : a.album);
    if (!title) return '';
    const who = String(a.artist || '').trim();
    return `${fold(VARIOUS.test(who) ? 'Various Artists' : who)}|${title}`;
}

/// Not an album to rate: SoundCloud's likes and playlists stand as albums in the library.
export const isJournalAlbum = (a) => !!(a && a.title && a.service !== 'soundcloud' && !String(a.id || '').startsWith('soundcloud:'));

export function cleanRating(v) {
    if (v == null || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    const r = Math.round(n * 2) / 2;
    return r >= 0.5 && r <= 5 ? r : null;
}

const pad = (n) => String(n).padStart(2, '0');
/// The day of a time on this device's clock: 'YYYY-MM-DD'.
export const dayOf = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export function cleanDay(s) {
    const v = String(s || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return '';
    const [y, m, d] = v.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d && y >= 1900 ? v : '';
}

// Control characters and the two Unicode line separators (built from their codes: a separator in the source ends a line).
const HIDDEN = new RegExp('[\\x00-\\x09\\x0b-\\x1f\\x7f' + String.fromCharCode(0x2028, 0x2029) + ']', 'g');
export function cleanNote(s) {
    const v = String(s || '').replace(/\r\n?/g, '\n').replace(HIDDEN, '').replace(/\n{3,}/g, '\n\n').trim();
    const chars = Array.from(v);
    return chars.length > NOTE_MAX ? chars.slice(0, NOTE_MAX).join('').trim() : v;
}

// Public catalogues only: a picture another device (and the account) may show.
const PUBLIC_HOSTS = /(^|\.)(coverartarchive\.org|archive\.org|lastfm\.freetls\.fastly\.net|i\.scdn\.co|sndcdn\.com|dzcdn\.net|mzstatic\.com)$/i;
export function publicCover(url) {
    let u;
    try { u = new URL(String(url || '')); } catch { return ''; }
    if (u.protocol !== 'https:' || u.username || u.password || !PUBLIC_HOSTS.test(u.hostname) || u.href.length > 1000) return '';
    return u.href;
}

/// An entry as it is kept and sent, or null.
export function cleanEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const key = String(raw.key || '').slice(0, 300);
    const updatedAt = Math.round(Number(raw.updatedAt));
    if (!key.includes('|') || !Number.isFinite(updatedAt) || updatedAt <= 0) return null;
    const out = { key, artist: String(raw.artist || '').trim().slice(0, 300), album: String(raw.album || '').trim().slice(0, 300), updatedAt };
    if (raw.deleted) return { ...out, deleted: true };
    const year = Math.round(Number(raw.year));
    if (Number.isFinite(year) && year >= 1000 && year <= 3000) out.year = year;
    const cover = publicCover(raw.cover);
    if (cover) out.cover = cover;
    out.rating = cleanRating(raw.rating);
    out.note = cleanNote(raw.note);
    out.firstListen = cleanDay(raw.firstListen);
    const createdAt = Math.round(Number(raw.createdAt));
    out.createdAt = Number.isFinite(createdAt) && createdAt > 0 ? createdAt : updatedAt;
    return out;
}

/// What the account sends, laid over the device's: the newest of each entry
/// wins; a device's change newer than the account's stays pending.
export function mergeEntries(entries, pending, remote) {
    const out = { ...entries };
    const wait = new Set(pending);
    for (const raw of remote || []) {
        const e = cleanEntry(raw);
        if (!e) continue;
        const mine = out[e.key];
        if (!mine || e.updatedAt > mine.updatedAt) { out[e.key] = e; wait.delete(e.key); } else if (e.updatedAt === mine.updatedAt) wait.delete(e.key);
        else wait.add(e.key);
    }
    return { entries: out, pending: [...wait] };
}

/// The journal's entries for the page: the removed ones out, the latest first listen first.
export function journalOrder(entries, sort = 'date') {
    const list = Object.values(entries || {}).filter((e) => e && !e.deleted);
    const date = (e) => e.firstListen || dayOf(e.createdAt || e.updatedAt);
    return list.sort((a, b) => (sort === 'rating' ? ((b.rating || 0) - (a.rating || 0)) : 0)
        || date(b).localeCompare(date(a)) || (b.updatedAt - a.updatedAt));
}

/// An album heard whole: every song of it that could count (30 s or more,
/// playable) counted at least once. Fewer than 3 such songs: a single, no album to rate.
export function albumCompletion({ tracks, heard }) {
    const required = (tracks || []).filter((t) => t && t.id && t.access !== 'blocked' && !t.unavailable && !(t.durationMs > 0 && t.durationMs < 30000));
    const missing = required.filter((t) => !heard.has(t.id));
    return { complete: required.length >= 3 && !missing.length, required: required.length, missing: missing.length };
}

// ----- The journal -----------------------------------------------------------

export function createAlbumJournal({ db, kaona = null, now = () => Date.now(), log = () => {} }) {
    let state = { entries: {}, pending: [], since: 0 };
    const listeners = new Set();
    let syncing = null;
    let again = false;
    let pushTimer = null;
    const status = { routeMissing: false, error: null, syncedAt: 0 };

    const ready = (async () => {
        const v = await db.settings.get(STORE_KEY, null).catch(() => null);
        if (v && typeof v === 'object' && v.entries) {
            const entries = {};
            for (const raw of Object.values(v.entries)) { const e = cleanEntry(raw); if (e) entries[e.key] = e; }
            state = { entries, pending: (Array.isArray(v.pending) ? v.pending : []).filter((k) => entries[k]), since: Number(v.since) || 0 };
        }
    })();

    const persist = () => db.settings.set(STORE_KEY, state).catch((e) => log('[journal] ' + (e.message || e)));
    const emit = () => { for (const fn of listeners) { try { fn(); } catch (e) { console.error(e); } } };
    const signedIn = () => !!(kaona && kaona.isSignedIn() && typeof kaona.albumJournal === 'function');

    function pushSoon() {
        if (!signedIn()) return;
        clearTimeout(pushTimer);
        pushTimer = setTimeout(() => { sync().catch(() => {}); }, 1500);
        if (pushTimer && typeof pushTimer.unref === 'function') pushTimer.unref();
    }

    async function syncOnce() {
        const r = (await kaona.albumJournal({ since: state.since })) || {};
        status.routeMissing = false;
        let merged = mergeEntries(state.entries, state.pending, r.entries);
        state = { ...state, ...merged, since: Number(r.at) || state.since };
        if (state.pending.length) {
            const batch = state.pending.slice(0, 200).map((k) => state.entries[k]).filter(Boolean);
            const w = (await kaona.putAlbumJournal(batch)) || {};
            merged = mergeEntries(state.entries, state.pending, w.entries);
            // Sent and kept: off the list (an older version kept there is answered with the newer one).
            const sent = new Set(batch.map((e) => e.key));
            const back = new Map((w.entries || []).map((e) => [e && e.key, e]));
            state = { ...state, ...merged, pending: merged.pending.filter((k) => !(sent.has(k) && back.has(k) && back.get(k).updatedAt >= state.entries[k].updatedAt)) };
        }
        status.error = null;
        status.syncedAt = now();
        await persist();
        emit();
    }

    async function sync() {
        await ready;
        if (!signedIn()) return status;
        if (syncing) { again = true; return syncing; }
        syncing = syncOnce().catch((e) => {
            // 404: this kaona-api does not keep the journal yet; the device's copy waits.
            if (e && e.status === 404) status.routeMissing = true;
            else status.error = e;
            emit();
        }).finally(() => {
            syncing = null;
            if (again) { again = false; sync().catch(() => {}); }
        }).then(() => status);
        return syncing;
    }

    async function save(album, { rating = null, note = '', firstListen = '' } = {}) {
        await ready;
        const key = albumKey(album);
        if (!key) throw new Error('album sans titre');
        const prev = state.entries[key];
        const entry = cleanEntry({
            key, artist: album.artist || (prev && prev.artist) || '', album: album.title || album.album || (prev && prev.album) || '',
            year: album.year || (prev && prev.year), cover: publicCover(album.cover) || (prev && prev.cover) || '',
            rating, note, firstListen: cleanDay(firstListen) || (prev && prev.firstListen) || dayOf(now()),
            createdAt: prev && !prev.deleted ? prev.createdAt : now(),
            // Always after the version it replaces, whatever the clock says.
            updatedAt: Math.max(now(), ((prev && prev.updatedAt) || 0) + 1),
        });
        state = { ...state, entries: { ...state.entries, [key]: entry }, pending: [...new Set([...state.pending, key])] };
        await persist();
        emit();
        pushSoon();
        return entry;
    }

    async function remove(key) {
        await ready;
        const prev = state.entries[key];
        if (!prev || prev.deleted) return;
        const entry = { key, artist: prev.artist, album: prev.album, updatedAt: Math.max(now(), prev.updatedAt + 1), deleted: true };
        state = { ...state, entries: { ...state.entries, [key]: entry }, pending: [...new Set([...state.pending, key])] };
        await persist();
        emit();
        pushSoon();
    }

    /// The day this device first counted a song of the album ('' when never).
    async function firstListenOf(albumId, trackIds = []) {
        const ids = new Set(trackIds);
        const ctx = new Set(['album:' + albumId, 'mix:album:' + albumId]);
        let first = Infinity;
        for (const r of await db.playLog.all().catch(() => [])) {
            if (r.counted === false || r.counted === 0) continue;
            if ((ids.has(r.trackId) || ctx.has(r.ctxKey)) && r.startedAt < first) first = r.startedAt;
        }
        return Number.isFinite(first) ? dayOf(first) : '';
    }

    return {
        ready,
        list: (sort) => journalOrder(state.entries, sort),
        get: (key) => { const e = state.entries[key]; return e && !e.deleted ? e : null; },
        forAlbum: (album) => { const e = state.entries[albumKey(album)]; return e && !e.deleted ? e : null; },
        save, remove, sync, firstListenOf,
        get pending() { return state.pending.length; },
        get status() { return { ...status, signedIn: signedIn(), pending: state.pending.length }; },
        onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    };
}

// ----- « Écouté en entier » --------------------------------------------------

/// Calls `onComplete(albumId)` once an album was heard whole in its own
/// context (album:<id>, or its shuffle mix:album:<id>), when the player has
/// left the song that completed it: the next one, the queue's end (the
/// player goes back to the first song, paused), anything else. A pause in
/// the middle of that song waits. A run of an album ends after `windowMs`
/// without one of its songs.
export function createAlbumWatcher({ albumTracks, onComplete, now = () => Date.now(), windowMs = 6 * 3600 * 1000 }) {
    const runs = new Map(); // albumId -> { heard, last, tracks }
    let ready = null;       // { albumId, trackId }
    let lastState = null;

    const albumIdOf = (ctxKey) => { const m = /^(?:mix:)?album:(.+)$/.exec(String(ctxKey || '')); return m ? m[1] : null; };

    async function onListen(listen) {
        const id = albumIdOf(listen && listen.ctxKey);
        if (!id || !listen.trackId) return;
        const at = now();
        let run = runs.get(id);
        if (!run || at - run.last > windowMs) { run = { heard: new Set(), last: at, tracks: null }; runs.set(id, run); }
        run.heard.add(listen.trackId);
        run.last = at;
        if (!run.tracks) run.tracks = await Promise.resolve(albumTracks(id)).catch(() => null);
        if (!run.tracks || runs.get(id) !== run) return;
        if (!albumCompletion({ tracks: run.tracks, heard: run.heard }).complete) return;
        runs.delete(id); // played again: a new run
        ready = { albumId: id, trackId: listen.trackId };
        check(lastState);
    }

    function check(st) {
        if (!ready) return;
        if (st && st.track === ready.trackId) {
            if (st.playing) return;
            const d = Number(st.duration) || 0;
            if (d && Number(st.time) < d - 2) return; // paused in its middle
        }
        if (!st) return;
        const done = ready;
        ready = null;
        try { onComplete(done.albumId); } catch (e) { console.error(e); }
    }

    return {
        onListen,
        onState(st) { lastState = st || null; check(lastState); },
        get waiting() { return ready; },
    };
}
