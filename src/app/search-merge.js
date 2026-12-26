// One result per song in a search (Lucas, 17 nov.: « une recherche unique sur toutes mes sources »):
// the same song found on the device, on Jellyfin, on Spotify and on SoundCloud is ONE row. It plays
// its best version (lossless first, then the device, then his servers, then the services) and shows
// the other sources it is on, as small marks (views.js sourceLine, `alsoOn`). Pure: the views draw.
//
// The same song: the same first artist and the same title once the words that only name an edition
// are set aside (« Remastered 2011 », « Radio Edit », « Single Version », « feat. … »), and lengths
// within 4 seconds when both are known. A live take, a remix, an acoustic or instrumental version
// stays its own song (those words are kept).

import { fold } from './match.js';

const EDITION = /\b(remaster(ed)?|remastered \d{4}|\d{4} remaster(ed)?|radio edit|single version|album version|original version|explicit|clean|mono|stereo|deluxe( edition)?|bonus track|feat\.?|ft\.?|featuring|with)\b/i;
const SAME_LENGTH_MS = 4000;

const firstArtist = (a) => fold(String(a || '').split(/,|&|\/| feat\.? | ft\.? | x | with /i)[0]);

/// The song's key: its first artist and its title, without what only names an edition.
export function workKey(t) {
    if (!t) return '';
    let title = String(t.title || '');
    // A bracket or a « - suffix » that only names an edition goes; « (Live) », « (Remix) » stay.
    title = title.replace(/[([{]([^()[\]{}]*)[)\]}]/g, (m, inner) => (EDITION.test(inner) ? ' ' : m));
    title = title.replace(/\s[-–—]\s(.*)$/, (m, tail) => (EDITION.test(tail) ? '' : m));
    return firstArtist(t.artist) + '|' + fold(title).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/// A song found on Spotify.
export const isSpotifyResult = (t) => !!t && t.service === 'spotify';

const SOURCE_RANK = { local: 40, jellyfin: 30, subsonic: 30, navidrome: 30, server: 25, uppwind: 20, spotify: 12, soundcloud: 6, youtube: 0 };

/// How good a version is to play: one that cannot play last; lossless, then its resolution, then a
/// lossy one's bitrate; the source decides between equals (no network first).
export function versionScore(t, kind) {
    if (!t) return -1e9;
    if (t.unavailable || t.access === 'blocked' || t.access === 'preview' || t.access === 'elsewhere') return -1e6 + (SOURCE_RANK[kind] || 0);
    const lossless = !!t.lossless || /^(flac|wav|alac|aiff?|ape|wv)$/i.test(String(t.suffix || t.codec || ''));
    let q = 0;
    if (lossless) q = 1000 + (Number(t.bitDepth) || 16) * 4 + (Number(t.sampleRate) || 44100) / 2000;
    else if (Number(t.bitRate) > 0) q = Math.min(500, Number(t.bitRate));
    else if (kind === 'local' || kind === 'jellyfin' || kind === 'subsonic' || kind === 'navidrome') q = 256;
    else if (kind === 'spotify') q = 320;
    else if (kind === 'soundcloud') q = 160;
    else q = 128;
    return q + (SOURCE_RANK[kind] || 10);
}

const lengthOf = (t) => Number(t && (t.durationMs || (t.duration ? t.duration * 1000 : 0))) || 0;
const closeLength = (a, b) => {
    const x = lengthOf(a);
    const y = lengthOf(b);
    return !x || !y || Math.abs(x - y) <= SAME_LENGTH_MS;
};

/// The songs found, one per song, in the order the first of each came: each the best version, a copy
/// with `alsoOn` (the other sources' kinds, without its own) and `versions` (how many were found).
/// `kindOf(track)`: the source's kind ('local', 'jellyfin', 'spotify'…).
/// `strict`: strict Spotify (spotify-admin.js): a Spotify song is its own row, never joined with a song of
/// another source nor with another Spotify one; the others merge as always.
export function mergeVersions(tracks, kindOf = (t) => t.source || '', { strict = false } = {}) {
    const groups = [];
    const byKey = new Map();
    const aloneIds = new Set();
    for (const t of tracks || []) {
        if (!t) continue;
        if (strict && isSpotifyResult(t)) {
            if (!aloneIds.has(t.id)) { aloneIds.add(t.id); groups.push({ items: [{ t, kind: kindOf(t) || '', score: 0 }] }); }
            continue;
        }
        const key = workKey(t);
        const kind = kindOf(t) || '';
        const candidates = key ? byKey.get(key) || [] : [];
        let g = candidates.find((x) => x.items.every((y) => closeLength(y.t, t)));
        if (!g) {
            g = { items: [] };
            groups.push(g);
            if (key) byKey.set(key, [...candidates, g]);
        }
        if (g.items.some((y) => y.t.id === t.id)) continue;
        g.items.push({ t, kind, score: versionScore(t, kind) });
    }
    return groups.map((g) => {
        const best = g.items.reduce((a, b) => (b.score > a.score ? b : a));
        const alsoOn = [...new Set(g.items.filter((x) => x !== best && x.kind && x.kind !== best.kind).map((x) => x.kind))];
        return g.items.length > 1 ? { ...best.t, alsoOn, versions: g.items.length } : best.t;
    });
}
