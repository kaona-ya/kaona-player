// The numbers of the profile (profile-view.js), kept apart from its page so the tests read them without the
// page's stylesheet.

import { albumLikeKey } from './album-likes.js';

const DAY = 86400000;
const fold = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/**
 * His tops from the listens: artists, albums, songs since `since`. An album is known by its artist and title
 * (albumLikeKey): a song of a playlist carries the playlist's albumKey (17 Nov., the Mix du jour). `albumIdOf`:
 * the library's album of a key, to open it.
 */
export function topsOf(log, since = 0, albumIdOf = () => null) {
    const artists = new Map(), albums = new Map(), songs = new Map();
    for (const p of log || []) {
        const tr = p && p.track;
        if (!tr || (Number(p.startedAt) || 0) < since) continue;
        const bump = (m, k, v) => { if (!k) return; const x = m.get(k); if (x) x.n += 1; else m.set(k, { ...v, n: 1 }); };
        bump(artists, tr.artistKey || fold(tr.artist), { name: tr.artist, id: tr.artistKey, cover: tr.cover });
        if (tr.album) { const k = albumLikeKey({ artist: tr.artist, title: tr.album }); bump(albums, k, { title: tr.album, artist: tr.artist, id: albumIdOf(k), cover: tr.cover }); }
        bump(songs, tr.id, { track: tr });
    }
    const top = (m, n) => [...m.values()].sort((a, b) => b.n - a.n).slice(0, n);
    return { artists: top(artists, 12), albums: top(albums, 12), songs: top(songs, 10) };
}

/** Plays per day for the last `weeks` weeks (oldest first), for the calendar. */
export function daysOf(log, weeks = 26, now = Date.now()) {
    const end = new Date(now); end.setHours(0, 0, 0, 0);
    const n = weeks * 7;
    const out = new Array(n).fill(0);
    const start = end.getTime() - (n - 1) * DAY;
    for (const p of log || []) {
        const at = Number(p && p.startedAt) || 0;
        if (at < start) continue;
        const i = Math.floor((at - start) / DAY);
        if (i >= 0 && i < n) out[i] += 1;
    }
    return out;
}

