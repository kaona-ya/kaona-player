// « Partager » (Lucas, 20 Nov., a-lire/PLAN-PARTAGE-MESSAGES.md): what a page shares, made into a card that may
// leave the device. A card names the thing (title, artist, album, year) and carries the public ids it has (Spotify,
// Deezer, Apple, ISRC, TMDB, MusicBrainz), never a device's id (local:, sub:, named:), a path, or a cover of his
// music servers (a Subsonic or Jellyfin address carries a token, a local one means nothing elsewhere): a cover that
// is not a public https picture is left for the one found by name (artist-photos.js namedCover). kaona-api
// (messages.js cleanCard) cleans it again: this side only keeps it small.
//
// Pure: no DOM, read by the Node checks (scripts/check-share.mjs).

import { LINK_SCHEMES } from '../config/brand.js';

export const KINDS = ['track', 'album', 'artist', 'playlist', 'film', 'series'];
export const SECRET_PARAMS = /^(u|t|s|p|token|api_key|apikey|x-emby-token|x-mediabrowser-token|x-plex-token|access_token)$/i;

/**
 * The picture services Kaona's covers come from (as kaona-api messages.js COVER_HOSTS): a card's cover is loaded by
 * whoever receives it, so it may only point at them; his own servers' pictures are found again by name instead.
 */
export const COVER_HOSTS = ['dzcdn.net', 'mzstatic.com', 'scdn.co', 'spotifycdn.com', 'sndcdn.com', 'ytimg.com', 'ggpht.com',
    'theaudiodb.com', 'lastfm.freetls.fastly.net', 'coverartarchive.org', 'archive.org', 'image.tmdb.org', 'uppwind.com', 'discogs.com', 'bcbits.com'];

/**
 * A picture address his own account may keep (what plays now, Home's « récents », a playlist's snapshot, the mix
 * pool): http(s), and no credentials in it. A Subsonic cover address carries the user, the salted token and its salt,
 * a Plex one its token: those never leave the device, and the other device finds the picture again by the song's
 * reference. A Jellyfin cover has none and stays. '' otherwise.
 */
export function accountCover(url) {
    let u;
    try { u = new URL(String(url || '')); } catch { return ''; }
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return '';
    // This device's own addresses (a local file under asset.localhost, the relays, Linux's media server whose path
    // holds its token) mean nothing elsewhere.
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]') return '';
    for (const k of u.searchParams.keys()) if (SECRET_PARAMS.test(k)) return '';
    return u.href;
}

/** A picture another person may open: https, no credentials, one of COVER_HOSTS. */
export function publicCover(url) {
    let u;
    try { u = new URL(String(url || '')); } catch { return ''; }
    if (u.protocol !== 'https:' || u.username || u.password) return '';
    for (const k of u.searchParams.keys()) if (SECRET_PARAMS.test(k)) return '';
    const host = u.hostname.toLowerCase();
    if (!COVER_HOSTS.some((d) => host === d || host.endsWith('.' + d))) return '';
    return u.href.length <= 1000 ? u.href : '';
}

const clean = (s, max = 300) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);
const n = (v) => { const x = Math.round(Number(v)); return Number.isFinite(x) && x > 0 ? x : 0; };

/** The public ids a song (or an album, an artist) carries in Kaona's shapes. */
export function idsOf(x) {
    const ids = {};
    if (!x || typeof x !== 'object') return ids;
    const td = x.trackData || {};
    const sp = x.spotify || td.spotify || null;
    const spId = (sp && sp.id) || (/^spotify:(?:track|album|artist|playlist):([A-Za-z0-9]{22})$/.exec(String(x.uri || (sp && sp.uri) || '')) || [])[1];
    if (spId && /^[A-Za-z0-9]{22}$/.test(spId)) ids.spotify = spId;
    const dz = x.deezerId || td.deezerId || (/^dz:(\d+)$/.exec(String(x.ref || '')) || [])[1];
    if (dz && /^\d{1,20}$/.test(String(dz))) ids.deezer = String(dz);
    const ap = x.appleId || td.appleId || (/^ap:(\d+)$/.exec(String(x.ref || '')) || [])[1];
    if (ap && /^\d{1,20}$/.test(String(ap))) ids.apple = String(ap);
    const isrc = String(x.isrc || td.isrc || '').toUpperCase();
    if (/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc)) ids.isrc = isrc;
    const mb = String(x.mbid || x.recordingMbid || td.mbid || '');
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(mb)) ids.mbid = mb;
    return ids;
}

function withIds(card, ids) { if (ids && Object.keys(ids).length) card.ids = ids; return card; }

export function trackCard(tr) {
    if (!tr || !clean(tr.title)) return null;
    const card = { kind: 'track', title: clean(tr.title) };
    if (clean(tr.artist)) card.artist = clean(tr.artist);
    if (clean(tr.album)) card.album = clean(tr.album);
    if (n(tr.year)) card.year = n(tr.year);
    if (n(tr.durationMs)) card.durationMs = n(tr.durationMs);
    const cover = publicCover(tr.cover); if (cover) card.cover = cover;
    return withIds(card, idsOf(tr));
}

export function albumCard(al, { ref = '' } = {}) {
    if (!al || !clean(al.title)) return null;
    const card = { kind: 'album', title: clean(al.title) };
    if (clean(al.artist)) card.artist = clean(al.artist);
    if (n(al.year)) card.year = n(al.year);
    const cover = publicCover(al.cover); if (cover) card.cover = cover;
    const ids = idsOf({ ...al, ref: ref || al.ref || '' });
    delete ids.isrc;
    return withIds(card, ids);
}

export function artistCard(name, { cover = '', ids = null } = {}) {
    if (!clean(name)) return null;
    const card = { kind: 'artist', title: clean(name) };
    const c = publicCover(cover); if (c) card.cover = c;
    return withIds(card, ids ? idsOf(ids) : {});
}

/** A playlist: its title, its count, and up to 500 songs by name (so the friend finds them in his sources). */
export function playlistCard(title, tracks, { cover = '' } = {}) {
    if (!clean(title)) return null;
    const list = (Array.isArray(tracks) ? tracks : []).filter((x) => x && clean(x.title));
    const card = { kind: 'playlist', title: clean(title), count: list.length };
    const c = publicCover(cover); if (c) card.cover = c;
    card.items = list.slice(0, 500).map((x) => {
        const it = { title: clean(x.title) };
        if (clean(x.artist)) it.artist = clean(x.artist);
        if (clean(x.album)) it.album = clean(x.album);
        if (n(x.durationMs)) it.durationMs = n(x.durationMs);
        const ids = idsOf(x); delete ids.mbid;
        return withIds(it, ids);
    });
    return card;
}

/** A film or a series of Kaona Video, by its TMDB id. */
export function screenCard({ kind = 'film', tmdbId, title, year = 0, poster = '' }) {
    if (!/^\d{1,10}$/.test(String(tmdbId || '')) || !clean(title)) return null;
    const card = { kind: kind === 'series' ? 'series' : 'film', title: clean(title), ids: { tmdb: String(tmdbId) } };
    if (n(year)) card.year = n(year);
    const c = publicCover(poster); if (c) card.cover = c;
    return card;
}

/** What to look for a cover by name (artist-photos.js namedCover), when the card has none. */
export function coverQuery(card) {
    if (!card || card.cover || !card.artist) return null;
    if (card.kind === 'track') return { artist: card.artist, title: card.title, album: card.album || '' };
    if (card.kind === 'album') return { artist: card.artist, album: card.title, title: '' };
    return null;
}

/** One line of text for a card (a notification, the inbox's last message). */
export function cardLine(card) {
    if (!card) return '';
    return [card.title, card.kind === 'artist' || card.kind === 'film' || card.kind === 'series' ? (card.year || '') : card.artist || ''].filter(Boolean).join(' · ');
}

/**
 * Where a card received opens in Kaona: { play: song } for a song (found in his sources as « Écouter avec »),
 * { route } for a Music page, { artist } (his page by name), { playlist } (its songs by name), { video } for
 * Kaona Video's, { external } otherwise.
 */
export function cardTarget(card) {
    if (!card) return null;
    // Only numeric catalogue ids (Deezer, Apple, TMDB) make a route or a link: a card is written by whoever
    // shared it.
    const raw = card.ids || {};
    const num = (v) => (/^\d{1,12}$/.test(String(v ?? '')) ? String(v) : '');
    const ids = { deezer: num(raw.deezer), apple: num(raw.apple), tmdb: num(raw.tmdb) };
    switch (card.kind) {
        case 'track': return { play: { title: card.title, artist: card.artist || '', album: card.album || '', cover: card.cover || '' } };
        case 'album':
            if (ids.deezer) return { route: '/release/dz:' + ids.deezer };
            if (ids.apple) return { route: '/release/ap:' + ids.apple };
            return { route: '/search?q=' + encodeURIComponent([card.artist, card.title].filter(Boolean).join(' ')) };
        case 'artist': return { artist: card.title };
        case 'playlist': return { playlist: card.items || [] };
        case 'film': return ids.tmdb ? { video: '#/film/' + ids.tmdb, external: `https://www.themoviedb.org/movie/${ids.tmdb}` } : null;
        case 'series': return ids.tmdb ? { video: '#/serie/' + ids.tmdb, external: `https://www.themoviedb.org/tv/${ids.tmdb}` } : null;
        default: return null;
    }
}

const CARD_LINK = new RegExp(`^(?:${LINK_SCHEMES.join('|')})://k/([A-Za-z0-9]{10})\\b`, 'i');
/** A link of Kaona to a shared card: kaoluplayer://k/<code>, an older scheme, or the public page's address. */
export function shareCodeOf(url) {
    const m = CARD_LINK.exec(String(url || '')) || /^https:\/\/[^/]+\/k\/([A-Za-z0-9]{10})(?:[?#]|$)/.exec(String(url || ''));
    return m ? m[1] : '';
}
