// Détection et nettoyage des doublons dans les playlists et files d'attente :
// - Doublons exacts : même identifiant de titre (t.id) présent plusieurs fois ;
// - Doublons proches / inter-sources : même titre normalisé (sans « Remastered »,
//   « Official Audio », etc.) et même artiste normalisé, avec une durée proche
//   (écart ≤ 5 % ou durée inconnue sur l'un des deux).
//
// Les playlists (`strict`, Lucas, 4 déc. 2026) sont plus prudentes : une version live,
// remix ou remasterisée reste un autre titre (seuls les « feat. » sont retirés du titre), l'artiste comparé est
// le premier, et la durée doit être connue des deux côtés, à 3 s près ; un même ISRC suffit.

import { fold, cleanTitle, durationsMatch, artistNames } from './match.js';

const durationClose = (aMs, bMs) => durationsMatch(aMs, bMs) !== false;
const msOf = (t) => (t && (t.durationMs || (t.duration ? t.duration * 1000 : 0))) || 0;
const strictClose = (a, b) => {
    const x = msOf(a);
    const y = msOf(b);
    return x > 0 && y > 0 && Math.abs(x - y) <= 3000;
};
// The title without its guests only: « (feat. B) », « [ft. B] », « - feat. B », a trailing « feat. B ».
const GUESTS = /\s*[([{]\s*(?:feat\.?|ft\.?|featuring|with|avec)\s[^()[\]{}]*[)\]}]|\s+[-–—]?\s*(?:feat\.?|ft\.?|featuring)\s.*$/gi;

/** A song in a playlist, for `strict`: its title without guests and its first artist, folded. */
export function strictSignature(track) {
    if (!track) return '';
    const title = fold(String(track.title || '').replace(GUESTS, ''));
    if (!title) return '';
    return `${artistNames(track.artist)[0] || ''}::${title}`;
}
const isrcOf = (t) => String((t && t.isrc) || '').trim().toUpperCase();

export function trackSignature(track) {
    if (!track) return '';
    const title = fold(cleanTitle(track.title || ''));
    const artist = fold(track.artist || '');
    if (!title) return '';
    return `${artist}::${title}`;
}

export function findDuplicates(tracks, { includeNear = true, strict = false } = {}) {
    const list = Array.isArray(tracks) ? tracks : [];
    const seenIds = new Map();       // id -> { index, track }
    const seenSigs = new Map();      // sig -> Array<{ index, track }>
    const duplicates = [];           // { index, track, firstIndex, firstTrack, kind: 'exact' | 'near' }
    const removeIndices = [];
    const keptTracks = [];
    let exactCount = 0;
    let nearCount = 0;
    const seenIsrc = new Map();      // ISRC -> { index, track } (strict)
    const signature = strict ? strictSignature : trackSignature;
    const close = strict ? (a, b) => strictClose(a, b) : (a, b) => durationClose(msOf(a), msOf(b));

    for (let i = 0; i < list.length; i++) {
        const t = list[i];
        if (!t || !t.id) continue;

        if (seenIds.has(t.id)) {
            const first = seenIds.get(t.id);
            duplicates.push({ index: i, track: t, firstIndex: first.index, firstTrack: first.track, kind: 'exact' });
            removeIndices.push(i);
            exactCount++;
            continue;
        }

        // Placeholders of unavailable songs all read « Titre indisponible »: never near duplicates.
        const isrc = strict && includeNear && !t.unavailable ? isrcOf(t) : '';
        const twin = isrc ? seenIsrc.get(isrc) : null;
        if (twin) {
            duplicates.push({ index: i, track: t, firstIndex: twin.index, firstTrack: twin.track, kind: 'near' });
            removeIndices.push(i);
            nearCount++;
            continue;
        }
        if (isrc) seenIsrc.set(isrc, { index: i, track: t });
        const sig = includeNear && !t.unavailable ? signature(t) : '';
        if (sig) {
            const candidates = seenSigs.get(sig) || [];
            const match = candidates.find((c) => close(c.track, t));
            if (match) {
                duplicates.push({ index: i, track: t, firstIndex: match.index, firstTrack: match.track, kind: 'near' });
                removeIndices.push(i);
                nearCount++;
                continue;
            }
            candidates.push({ index: i, track: t });
            seenSigs.set(sig, candidates);
        }

        seenIds.set(t.id, { index: i, track: t });
        keptTracks.push(t);
    }

    return {
        duplicates,
        removeIndices,
        keptTracks,
        keptIds: keptTracks.map((t) => t.id),
        exactCount,
        nearCount,
        totalCount: duplicates.length,
    };
}

export function dedupeTrackIds(ids, resolveTrack = null, { includeNear = true, seedIds = [] } = {}) {
    const list = Array.isArray(ids) ? ids : [];
    const resolve = typeof resolveTrack === 'function' ? resolveTrack : (id) => ({ id, title: '', artist: '' });

    const seenIds = new Set();
    const seenSigs = new Map();
    for (const sid of seedIds || []) {
        if (!sid) continue;
        seenIds.add(sid);
        const st = resolve(sid);
        const sig = includeNear && st ? trackSignature(st) : '';
        if (sig) {
            const arr = seenSigs.get(sig) || [];
            arr.push(st);
            seenSigs.set(sig, arr);
        }
    }

    const keptIds = [];
    let exactCount = 0;
    let nearCount = 0;

    for (const id of list) {
        if (!id) continue;
        if (seenIds.has(id)) {
            exactCount++;
            continue;
        }
        const t = resolve(id);
        const sig = includeNear && t ? trackSignature(t) : '';
        if (sig) {
            const candidates = seenSigs.get(sig) || [];
            const durA = t ? (t.durationMs || (t.duration ? t.duration * 1000 : 0)) : 0;
            const match = candidates.find((c) => durationClose(c.durationMs || (c.duration ? c.duration * 1000 : 0), durA));
            if (match) {
                nearCount++;
                continue;
            }
            candidates.push(t);
            seenSigs.set(sig, candidates);
        }
        seenIds.add(id);
        keptIds.push(id);
    }

    return {
        keptIds,
        removedCount: exactCount + nearCount,
        exactCount,
        nearCount,
    };
}

export async function removePlaylistDuplicates(library, playlistId, { includeNear = true } = {}) {
    const tracks = await library.playlistTracks(playlistId);
    const report = findDuplicates(tracks, { includeNear });
    if (!report.removeIndices.length) return { removed: 0, exactCount: 0, nearCount: 0 };
    const desc = [...report.removeIndices].sort((a, b) => b - a);
    for (const idx of desc) {
        await library.removeFromPlaylist(playlistId, idx);
    }
    return {
        removed: report.removeIndices.length,
        exactCount: report.exactCount,
        nearCount: report.nearCount,
    };
}
