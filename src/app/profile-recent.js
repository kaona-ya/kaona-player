// « Activité récente » of his own profile (profile-view.js): this device's listens with his Last.fm
// scrobbles (Lucas, 25 Nov.: « ma dernière activité il y a 6 jours » though he played on the iPhone since;
// Last.fm has every device's). Pure, tested in scripts/check-profile-recent.mjs.
//
//   recentMusic(plays, scrobbles, { limit, tolerance })
//     plays:     library.recentPlays(), newest first: [{ startedAt, track }]
//     scrobbles: kaona.lastfmRecent().tracks: [{ title, artist, album, cover, at, live }], or null
//   -> [{ at, kind: 'music', tr }] (a song of the library, heard here or scrobbled by another device) or
//      [{ at, kind: 'lastfm', x }] (a scrobble known by its name only), newest first, each song once,
//      at most `limit`.
//
// Without scrobbles, exactly the list of before: the newest plays, each song once. With them, one listen
// heard on this device and scrobbled is one row (history.js mergeListens: the device's copy first, the
// same artist and title within `tolerance`), and a song already in the list is not shown again.

import { mergeListens, titleKey } from './history.js';
import { fold } from './match.js';

export const RECENT_TOLERANCE_MS = 5 * 60 * 1000;
const nameKey = (artist, title) => 'n:' + fold(artist) + '|' + titleKey(title);

export function recentMusic(plays, scrobbles, { limit = 8, tolerance = RECENT_TOLERANCE_MS } = {}) {
    const local = Array.isArray(plays) ? plays : [];
    const lf = (Array.isArray(scrobbles) ? scrobbles : []).filter((x) => x && x.title && Number(x.at) > 0);
    const out = [];
    const seen = new Set();
    if (!lf.length) {
        for (const p of local) {
            const tr = p && p.track;
            if (!tr || seen.has(tr.id)) continue;
            seen.add(tr.id);
            out.push({ at: Number(p.startedAt) || 0, kind: 'music', tr });
            if (out.length >= limit) break;
        }
        return out;
    }
    // The plays as old as the oldest scrobble read, at least the songs of before (a few hundred at most).
    const oldest = Math.min(...lf.map((x) => Number(x.at)));
    // Every song of the plays by its name (the newest copy), for a scrobble of another device.
    const known = new Map();
    for (const p of local) {
        const tr = p && p.track;
        if (!tr || !tr.title) continue;
        const k = nameKey(tr.artist, tr.title);
        if (!known.has(k)) known.set(k, tr);
    }
    const entries = [];
    let distinct = 0;
    const ids = new Set();
    for (const p of local) {
        const tr = p && p.track;
        if (!tr) continue;
        const at = Number(p.startedAt) || 0;
        if (at < oldest && distinct >= limit) break;
        if (!ids.has(tr.id)) { ids.add(tr.id); distinct += 1; }
        entries.push({ source: 'device', at, title: tr.title || '', artist: tr.artist || '', track: tr });
        if (entries.length >= 600) break;
    }
    for (const x of lf) entries.push({ source: 'lastfm', at: Number(x.at), title: x.title, artist: x.artist || '', album: x.album || '', cover: x.cover || '', live: !!x.live, x });
    for (const e of mergeListens(entries, { tolerance })) {
        const key = nameKey(e.artist, e.title);
        if (e.source === 'device') {
            const tr = e.track;
            if (seen.has(tr.id) || seen.has(key)) continue;
            seen.add(tr.id);
            seen.add(key);
            out.push({ at: e.at, kind: 'music', tr });
        } else {
            if (seen.has(key)) continue;
            seen.add(key);
            // A song of the library played on another device: the library's row (played by its id).
            const tr = known.get(key);
            if (tr) {
                if (seen.has(tr.id)) continue;
                seen.add(tr.id);
                out.push({ at: e.at, kind: 'music', tr });
                if (out.length >= limit) break;
                continue;
            }
            // The scrobble as Last.fm gave it, its cover from a device's copy merged into it when it had none.
            out.push({ at: e.at, kind: 'lastfm', x: { ...e.x, cover: e.x.cover || e.cover || '' } });
        }
        if (out.length >= limit) break;
    }
    return out;
}

/// The newest listens of the log with their songs (Lucas, 26 Nov.: « Activité récente » 7 days old though he
/// played yesterday and today): library.recentPlays() leaves out every listen whose song this session has not
/// loaded (a server's song, a Spotify or SoundCloud one, a name), so the newest of them are asked for by their id
/// (`load`: library.playerTrack, as the Historique does), `max` at most, four at a time.
///   rows: library.recentListens(), newest first: [{ startedAt, trackId, track | null }]
///   -> [{ startedAt, trackId, track }], newest first, those whose song is known (now)
export async function withRecentSongs(rows, { load, getTrackSync, max = 40, scan = 300 } = {}) {
    const list = (Array.isArray(rows) ? rows : []).slice(0, scan).filter((r) => r && r.trackId);
    const songs = list.map((r) => r.track || null);
    const missing = [];
    const asked = new Set();
    songs.forEach((tr, i) => {
        const id = String(list[i].trackId);
        if (tr || asked.has(id) || missing.length >= max) return;
        asked.add(id);
        missing.push(i);
    });
    const found = new Map();
    let k = 0;
    if (typeof load === 'function') {
        await Promise.all(Array.from({ length: Math.min(4, missing.length) }, async () => {
            while (k < missing.length) {
                const id = String(list[missing[k++]].trackId);
                try {
                    await load(id);
                    const tr = typeof getTrackSync === 'function' ? getTrackSync(id) : null;
                    if (tr) found.set(id, tr);
                } catch { /* gone, or its server is off */ }
            }
        }));
    }
    const out = [];
    list.forEach((r, i) => {
        const tr = songs[i] || found.get(String(r.trackId)) || null;
        if (tr) out.push({ ...r, track: tr });
    });
    return out;
}

/// withRecentSongs found songs the log's rows did not have (then « Activité récente » is drawn again): more rows
/// of the first `scan` with a song than before, whether or not the newest listen was already known (26 Nov.:
/// today's local song known, yesterday's server songs not).
export function foundMoreSongs(rows, resolved, { scan = 300 } = {}) {
    const before = (Array.isArray(rows) ? rows : []).slice(0, scan).filter((r) => r && r.trackId && r.track).length;
    return (Array.isArray(resolved) ? resolved.length : 0) > before;
}
