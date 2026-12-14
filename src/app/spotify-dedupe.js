// A Spotify playlist's exact duplicates taken out, the first of each kept where it was
// (taken out only after the user confirms, dedupe-view.js).
// Spotify takes a song out by its address only: every row of it goes at once (DELETE /items has no position,
// 2026 Web API). So each song held twice or more is taken out, then put back once at the place of its first row
// (POST /items with `position`). The playlist's order is kept; the song's « date d'ajout » at Spotify becomes the
// day it was put back (Lucas chose this, 4 Dec.).
//
// Pure: the Spotify calls are given (`read()`, `remove(ids)`, `add(ids, position)`), and so is the journal that
// keeps the songs taken out and not yet put back (`journal.save(entry)`, `journal.clear()`), so a stop between the two
// (the quota's pause, the app closed) never loses a song: `resumeSpotifyDedupe` puts them back first.
// Tested against a fake Spotify in scripts/check-spotify-dedupe.mjs.

// Songs taken out per round (the first is one song, checked): Spotify's DELETE takes 100 at most; fewer keep what
// a stop leaves pending small.
export const BATCH = 25;

/**
 * The rows of a playlist (`rows`: each row's Spotify song id, null for a row without one) → the songs held more
 * than once (`songs`, in the order of their first row) and the rows that go (`extra`: the count of later rows).
 */
export function planSpotifyDedupe(rows) {
    const first = new Map();
    const counts = new Map();
    for (const [i, id] of (rows || []).entries()) {
        if (!id) continue;
        if (!first.has(id)) first.set(id, i);
        counts.set(id, (counts.get(id) || 0) + 1);
    }
    const songs = [...counts.entries()].filter(([, n]) => n > 1).map(([id]) => id).sort((a, b) => first.get(a) - first.get(b));
    const extra = songs.reduce((s, id) => s + counts.get(id) - 1, 0);
    return { songs, extra };
}

/**
 * For one round: `rows` before, `batch` the songs it takes out. → the rows after it (each song of the batch at its
 * first row only), and the puts back in order: [{ ids, position }], consecutive songs in one call. Done in that
 * order, each position is the song's place in the rows after (every row before it is there already).
 */
export function roundOf(rows, batch) {
    const out = new Set(batch);
    const seen = new Set();
    const after = [];
    for (const id of rows) {
        if (id && out.has(id)) { if (seen.has(id)) continue; seen.add(id); }
        after.push(id);
    }
    const adds = [];
    for (const [i, id] of after.entries()) {
        if (!id || !out.has(id)) continue;
        const last = adds[adds.length - 1];
        if (last && last.position + last.ids.length === i) last.ids.push(id);
        else adds.push({ ids: [id], position: i });
    }
    return { after, adds };
}

/**
 * The songs a stopped run left out of the playlist, put back at their places. `rows`, the playlist as just read:
 * only the songs it does not hold go back (a DELETE that failed after the journal was saved, a put back done
 * before the app closed), at a place no further than its end. Without `rows` (inside a run), all of them.
 * → how many songs.
 */
export async function resumeSpotifyDedupe({ playlistId, add, journal, rows = null }) {
    const left = journal && journal.load ? journal.load() : null;
    if (!left || left.playlistId !== playlistId) return 0;
    if (!Array.isArray(left.adds) || !left.adds.length) { journal.clear(); return 0; }
    const there = rows ? new Set(rows.filter(Boolean)) : null;
    let length = rows ? rows.length : Infinity;
    let n = 0;
    while (left.adds.length) {
        const a = left.adds[0];
        const ids = there ? a.ids.filter((id) => !there.has(id)) : a.ids;
        if (ids.length) {
            await add(ids, Math.min(a.position, length));
            n += ids.length;
            if (there) { length += ids.length; for (const id of ids) there.add(id); }
        }
        left.adds.shift();
        if (left.adds.length) journal.save(left); else journal.clear();
    }
    return n;
}

const sameRows = (a, b) => a.length === b.length && a.every((x, i) => (x || null) === (b[i] || null));

/**
 * The run. `read()` reads the playlist's rows at Spotify (each row's song id, null for a row without one). What a
 * stopped run left out goes back first; then each round takes songs out and puts each back once, the journal
 * saved before the songs go and after each put back. The first round is one song, and the rows are read again
 * after it: when Spotify did not do what this file expects of it (every row of a song out, the put back at its
 * place), the run stops there (`mismatch`). The rows are read again at the end: `removed` and `complete` are
 * Spotify's, not this file's model. `onProgress({ done, total })` in songs.
 * → { songs: how many songs were done, removed: rows gone for good, complete, mismatch, back }.
 */
export async function runSpotifyDedupe({ playlistId, read, remove, add, journal, onProgress = () => {}, batch = BATCH, first = 1, stop = () => false }) {
    let rows = await read();
    const back = await resumeSpotifyDedupe({ playlistId, add, journal, rows });
    if (back) rows = await read();
    const { songs } = planSpotifyDedupe(rows);
    let current = rows.slice();
    let done = 0;
    let checked = false;
    onProgress({ done, total: songs.length });
    while (done < songs.length) {
        if (stop()) break;
        const ids = songs.slice(done, done + (checked ? batch : Math.max(1, Math.min(first, batch))));
        const { after, adds } = roundOf(current, ids);
        journal.save({ playlistId, adds: adds.map((a) => ({ ids: a.ids.slice(), position: a.position })) });
        await remove(ids);
        await resumeSpotifyDedupe({ playlistId, add, journal });
        current = after;
        done += ids.length;
        onProgress({ done, total: songs.length });
        if (!checked) {
            checked = true;
            const real = await read();
            if (!sameRows(real, after)) return { songs: done, removed: rows.length - real.length, complete: false, mismatch: true, back };
            current = real;
        }
    }
    const end = done ? await read() : rows;
    return { songs: done, removed: rows.length - end.length, complete: planSpotifyDedupe(end).extra === 0, mismatch: false, back };
}

/**
 * The journals in the device's storage (localStorage), one per playlist, so a run never writes over what another
 * playlist's stopped run left to put back. `of(playlistId)` → { load, save, clear }; `pending()` → playlist ids.
 */
export function storageJournals(storage = (typeof localStorage !== 'undefined' ? localStorage : null), key = 'kaona:spotify:dedupe') {
    const all = () => {
        try {
            const v = storage ? JSON.parse(storage.getItem(key) || 'null') : null;
            return v && typeof v === 'object' && !Array.isArray(v) && !v.playlistId ? v : {};
        } catch { return {}; }
    };
    const write = (v) => {
        try { if (!storage) return; if (Object.keys(v).length) storage.setItem(key, JSON.stringify(v)); else storage.removeItem(key); } catch { /* full, private mode */ }
    };
    return {
        of(playlistId) {
            return {
                load: () => all()[playlistId] || null,
                save: (entry) => write({ ...all(), [playlistId]: entry }),
                clear: () => { const v = all(); delete v[playlistId]; write(v); },
            };
        },
        pending: () => Object.keys(all()),
    };
}
