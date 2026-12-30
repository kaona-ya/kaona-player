// Digging: Lucas's MyDiscover page (mydiscover-view.js) with its corner of
// Kaona's side bar, the albums he saved on Spotify and the playlists he owns
// there, each opened in the page. For his Kaolu Account only (canMyDiscover): the
// caller asks.
//
// The albums cost ONE request to Spotify (/me/albums, the first 50, as the
// page's own side bar), at most once an hour and never during the quota
// pause (spotify.js), kept on the device in localStorage, off the synced
// settings. The playlists are the side bar's Spotify folder, already loaded:
// no request. Both sides speak Spotify's own ids, so a pick here is the same
// album or playlist there.
//
// And his Kaona playlists (26 Nov.), the side bar's Kaona folder: each opened
// in the page as the list Kaona has of it (digging-kaona.js).

import { spotifyBlocked, LIKED_ID } from '../sources/spotify.js';
import { KAONA_ID } from './digging-kaona.js';

const ALBUMS_KEY = 'kaona:digging:albums';
const ALBUMS_TTL_MS = 3600 * 1000;
// A Spotify id (22 letters and digits), and what embed.rs lets through.
const ID = /^[A-Za-z0-9]{1,64}$/;

// Read once (the side bar asks at every render), then kept here; only this
// module writes it.
let kept = null;
function stored() {
    if (kept) return kept;
    kept = { at: 0, list: [] };
    try {
        if (typeof localStorage !== 'undefined') {
            const v = JSON.parse(localStorage.getItem(ALBUMS_KEY) || 'null');
            if (v && Array.isArray(v.list)) kept = { at: Number(v.at) || 0, list: v.list };
        }
    } catch { /* private mode, or not JSON */ }
    return kept;
}
function store(v) {
    kept = v;
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(ALBUMS_KEY, JSON.stringify(v)); } catch { /* private mode */ }
}

/// The saved albums last fetched ({ id, name, artist, cover }), newest first.
export const diggingAlbums = () => stored().list.filter((a) => a && ID.test(a.id || ''));

/// His own (or collaborative) Spotify playlists, the liked songs first, as
/// the side bar's Spotify folder has them: the ones Spotify gives the songs
/// of, which is MyDiscover's own filter.
export function diggingPlaylists(library) {
    const g = ((library && library.playlistGroups()) || []).find((x) => x.kind === 'spotify');
    return (g ? g.playlists : [])
        .filter((p) => !p.locked && (p.subId === LIKED_ID || ID.test(p.subId || '')))
        .map((p) => ({ kind: p.subId === LIKED_ID ? 'liked' : 'playlist', id: p.subId === LIKED_ID ? '' : p.subId, title: p.title }));
}

/// The side bar's Kaona folder, for Digging: « Titres likés » first, then his
/// Kaona playlists in the side bar's order and with its names
/// (library.playlists). `hidden`: the side bar's hidden keys (library:hidden),
/// `pl:<id>` and `folder:kaona`: what is hidden there is hidden here too.
/// The playlists shared with him by friends are not his: left out.
export function diggingKaonaPlaylists(library, hidden = null, likedTitle = 'Titres likés') {
    const off = hidden instanceof Set ? hidden : new Set(hidden || []);
    if (off.has('folder:kaona')) return [];
    const lists = ((library && library.playlists) || [])
        .filter((p) => p && KAONA_ID.test(String(p.id || '')) && !off.has('pl:' + p.id))
        .map((p) => ({ kind: 'kaona', id: String(p.id), title: p.title || '' }));
    return [{ kind: 'kaona-liked', id: '', title: likedTitle }, ...lists];
}

/// A Kaona item's route: #/digging/kaona-liked, #/digging/kaona/<id>.
export const diggingKaonaPath = (p) => (p.kind === 'kaona-liked' ? '/digging/kaona-liked' : '/digging/kaona/' + encodeURIComponent(p.id));

let inflight = null;
let lastTry = 0; // a failure waits its hour too
/// The saved albums asked again when the kept list is over an hour old (or
/// `force`), once at a time; a failure keeps the list there was. `onChange`
/// when a new list came. → true when Spotify was asked and answered.
export function refreshDiggingAlbums({ library, force = false, onChange = null, now = Date.now() } = {}) {
    if (inflight) return inflight;
    const s = library && library.spotifyServer;
    const c = s && library.clientOf(s.id);
    if (!c || typeof c.savedAlbums !== 'function' || library.offlineNow || spotifyBlocked('library')) return Promise.resolve(false);
    if (!force && (now - stored().at < ALBUMS_TTL_MS || now - lastTry < ALBUMS_TTL_MS)) return Promise.resolve(false);
    lastTry = now;
    inflight = c.savedAlbums()
        .then((list) => { store({ at: Date.now(), list }); if (onChange) onChange(); return true; })
        .catch((e) => { console.warn('[digging]', e && e.message ? e.message : e); return false; })
        .finally(() => { inflight = null; });
    return inflight;
}

/// What a route asks the page for: #/digging/album/<id>, …/playlist/<id>,
/// …/liked; anything else (#/digging, #/mydiscover) is the page's root. A
/// Kaona playlist (…/kaona/<id>, …/kaona-liked) is a `ref`: the list is made
/// from it (digging-kaona.js open).
export function diggingSelectOf(parts) {
    const [, kind, id] = parts || [];
    if ((kind === 'album' || kind === 'playlist') && ID.test(id || '')) return { kind, id };
    if (kind === 'liked') return { kind: 'liked' };
    if (kind === 'kaona' && KAONA_ID.test(id || '')) return { kind: 'kaona-ref', ref: { kind: 'kaona', id } };
    if (kind === 'kaona-liked') return { kind: 'kaona-ref', ref: { kind: 'kaona-liked', id: '' } };
    return { kind: 'home' };
}

/// For the tests: nothing kept, nothing tried.
export function resetDigging() { store({ at: 0, list: [] }); lastTry = 0; inflight = null; }
