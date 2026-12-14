// A playlist received from a friend (lot 4 of « Partager et messages », Lucas, 20 Nov.: « il la reçoit en carte,
// peut l'écouter et peut la copier dans ses playlists »). Its songs come by name (kaona-api keeps no device's id):
// each one is found in his own library when it is there (same artist and title, accents and case aside), else kept
// as a song known by name (library.namedTrack), looked for where it plays when it is played, as « Écouter avec »
// does. The order of the friend's playlist is kept.
//
// Pure: no DOM; the Node checks read it (scripts/check-kshare.mjs).

import { fold } from './match.js';

/** The ids of the songs of `items` ({ title, artist, album, durationMs }), in their order, and how many were his. */
export function idsForItems(items, library) {
    const ids = [];
    let own = 0;
    if (!library || !Array.isArray(items)) return { ids, own };
    const listAll = library.allLocalTracks || library.allTracks;
    const all = typeof listAll === 'function' ? listAll.call(library) : [];
    const byKey = new Map();
    for (const t of all || []) {
        if (!t || !t.id || t.unavailable || t.access === 'blocked') continue;
        const k = fold(t.artist) + '|' + fold(t.title);
        if (!byKey.has(k)) byKey.set(k, t.id);
    }
    for (const it of items) {
        if (!it || !String(it.title || '').trim()) continue;
        const hit = byKey.get(fold(it.artist) + '|' + fold(it.title));
        if (hit) { ids.push(hit); own += 1; continue; }
        const g = typeof library.namedTrack === 'function'
            ? library.namedTrack({ title: it.title, artist: it.artist || '', album: it.album || '', durationMs: it.durationMs || 0 })
            : null;
        if (g && g.id) ids.push(g.id);
    }
    return { ids, own };
}

/** What names a received playlist, so the same one copied twice opens the first copy. */
export function copyKey(card) {
    if (!card || card.kind !== 'playlist') return '';
    const items = (card.items || []).slice(0, 20).map((x) => fold(x.artist) + '|' + fold(x.title)).join(';');
    let hsh = 0;
    for (const ch of `${card.title}#${card.count || 0}#${items}`) hsh = (Math.imul(hsh, 31) + ch.codePointAt(0)) | 0;
    return 'pl' + (hsh >>> 0).toString(36);
}

/**
 * His copy of a received playlist, on any device: one of his Kaona playlists of the same name whose songs are the
 * card's (by name, in any order), the account's sync having brought it from where it was copied. `tracksOf(id)`
 * gives a playlist's songs ({ title, artist }). Returns its id, or ''.
 */
export async function findCopy(card, playlists, tracksOf) {
    if (!card || card.kind !== 'playlist' || !Array.isArray(playlists)) return '';
    const want = (card.items || []).map((x) => fold(x.artist) + '|' + fold(x.title)).sort().join(';');
    for (const p of playlists) {
        if (!p || fold(p.title) !== fold(card.title)) continue;
        const songs = await Promise.resolve(tracksOf(p.id)).catch(() => []);
        const have = (songs || []).map((x) => fold(x.artist) + '|' + fold(x.title)).sort().join(';');
        if (have === want) return p.id;
    }
    return '';
}

/**
 * An album received, to play (lot 5): his own when his library has it (same artist and title), else its songs read
 * from Deezer (its id, or found by its name) or Apple (its id), public answers only, each song then kept by name.
 * → { own: albumId } | { items: [{ title, artist, durationMs }] } | null.
 */
export async function albumSongs(card, { library = null, fetchImpl = null } = {}) {
    if (!card || card.kind !== 'album') return null;
    const want = fold(card.artist) + '|' + fold(card.title);
    if (library && typeof library.albums === 'function') {
        const mine = (library.albums() || []).find((a) => a && fold(a.artist) + '|' + fold(a.title) === want);
        if (mine) return { own: mine.id };
    }
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    const json = async (url) => { const r = await doFetch(url, { headers: { Accept: 'application/json' } }); return r && r.ok ? r.json() : null; };
    const ids = card.ids || {};
    let dz = ids.deezer || '';
    if (!dz && !ids.apple && card.artist) {
        const found = await json('https://api.deezer.com/search/album?limit=5&q=' + encodeURIComponent(`artist:"${card.artist}" album:"${card.title}"`)).catch(() => null);
        const hit = ((found && found.data) || []).find((a) => fold(a.title) === fold(card.title)) || null;
        if (hit) dz = String(hit.id);
    }
    if (dz) {
        const a = await json('https://api.deezer.com/album/' + encodeURIComponent(dz)).catch(() => null);
        const rows = (a && a.tracks && a.tracks.data) || [];
        if (rows.length) return { items: rows.map((x) => ({ title: x.title || x.title_short || '', artist: (x.artist && x.artist.name) || card.artist || '', album: card.title, durationMs: (Number(x.duration) || 0) * 1000 })).filter((x) => x.title) };
    }
    if (ids.apple) {
        const b = await json('https://itunes.apple.com/lookup?entity=song&id=' + encodeURIComponent(ids.apple)).catch(() => null);
        const rows = ((b && b.results) || []).filter((x) => x.wrapperType === 'track')
            .sort((x, y) => (x.discNumber || 1) - (y.discNumber || 1) || (x.trackNumber || 0) - (y.trackNumber || 0));
        if (rows.length) return { items: rows.map((x) => ({ title: x.trackName || '', artist: x.artistName || card.artist || '', album: card.title, durationMs: Number(x.trackTimeMillis) || 0 })).filter((x) => x.title) };
    }
    return null;
}
