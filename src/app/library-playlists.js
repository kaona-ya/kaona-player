// The playlists of the library tab (the logic; its menus and
// marks are in library-playlists-ui.js): one list over every source
// (Kaona, Jellyfin and Subsonic servers, SoundCloud, Spotify), a folder per
// platform, playlists pinned on top, and several orders. A long press (or a
// right click) on a playlist opens its menu: pin, and move it in the custom
// order.
//
//   library:pinned  ids pinned on top (synced across devices, settings-sync.js)
//   library:sort    'recent' | 'added' | 'alpha' | 'creator' | 'custom' (synced)
//   library:order   the custom order, ids (this device: too long to sync)

import { playlistArt } from './playlist-art.js';
import { mirroredIds } from './spotify-mirror.js';
import { t } from './i18n.js';
import { BRAND } from '../config/brand.js';

// A function: the labels follow the interface's language.
export const SORTS = () => [
    { key: 'recent', label: t('common.recent'), sub: t('libraryPlaylists.sort.recentSub') },
    { key: 'added', label: t('libraryPlaylists.sort.added') },
    { key: 'alpha', label: t('libraryPlaylists.sort.alpha') },
    { key: 'creator', label: t('libraryPlaylists.sort.creator') },
    { key: 'custom', label: t('libraryPlaylists.sort.custom'), sub: t('libraryPlaylists.sort.customSub') },
];
export const MAX_PINS = 30; // a synced setting holds 2 KB

const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
const byTitle = (a, b) => fold(a.title).localeCompare(fold(b.title), 'fr');

// A song liked on Spotify and on Jellyfin is one like, counted once (the library's card and the page agree).
function likedCount(library) {
    const kept = typeof library.likedEverywhereKept === 'function' ? library.likedEverywhereKept() : null;
    return kept ? kept.length : library.likedTracks().length;
}

/// Every playlist as one shape: { id, route, title, owner, count, cover,
/// source: { key, kind, name }, locked, added, idx }.
export function playlistEntries(library, me = '') {
    const out = [];
    // « Titres likés » (Lucas, 3 Nov.): every like, as a playlist among Kaona's
    // own, on Home and in the library; pinned like any other, never renamed nor deleted.
    if (typeof library.likedTracks === 'function') {
        const at = typeof library.lovedAt === 'function' ? library.lovedAt(library.playlists.map((p) => p.id)) : 0;
        out.push({
            // `after`: how many of Kaona's playlists come before it, when he dragged it lower in the side bar.
            after: at,
            id: 'liked', route: '/liked', title: t('common.liked'), owner: me || t('libraryPlaylists.owner.you'),
            // The list as shown (each song once, library.js likedEverywhere) when made; else every liked copy.
            count: likedCount(library), cover: playlistArt(library, 'liked') || null, icon: '♥\uFE0E', source: { key: 'kaona', kind: 'kaona', name: BRAND },
            locked: true, liked: true, added: 0, idx: -1,
        });
    }
    out.push(...library.playlists.map((p, i) => ({
        id: p.id, route: '/playlist/' + encodeURIComponent(p.id), title: p.title, owner: me || t('libraryPlaylists.owner.you'),
        // Its own picture (playlist-art.js: the one he chose, or its Spotify playlist's), else its songs' covers.
        count: p.count || 0, cover: playlistArt(library, p.id) || null, covers: typeof library.playlistCovers === 'function' ? library.playlistCovers(p.id) : null,
        source: { key: 'kaona', kind: 'kaona', name: BRAND },
        locked: false, added: p.createdAt || p.updatedAt || 0, idx: i,
        // Made on this device lately (library.js playlistMadeAt): « Récents » counts it as played then.
        made: typeof library.playlistMadeAt === 'function' ? library.playlistMadeAt(p.id) : 0,
    })));
    if (out.length && out[0].liked && out[0].after) out.splice(out[0].after, 0, out.shift());
    for (const g of library.playlistGroups()) {
        g.playlists.forEach((p, i) => {
        // A Spotify playlist followed, not the account's: Spotify gives none
        // of its songs (since 2026), it only showed empty (Lucas, 4 Nov.).
        if (g.kind === 'spotify' && p.locked) return;
        out.push({
            id: p.id, route: '/server-playlist/' + encodeURIComponent(p.id), title: p.title,
            owner: p.owner || (p.service ? '' : g.name), count: p.count || 0, cover: p.cover || null,
            source: { key: g.key, kind: g.kind, name: g.name }, locked: !!p.locked,
            // Jellyfin says when; Spotify and SoundCloud list the newest first.
            added: Date.parse(p.created || '') || 0, idx: i, sourcePinned: !!p.pinned,
        });
        });
    }
    // Jellyfin playlists kept as backups of Spotify ones: the Spotify one is
    // whole (songs not on the server too). A Jellyfin playlist with the
    // name of one of his own Spotify playlists is left out; the others stay.
    const shadow = shadowedBySpotify(library.playlistGroups());
    // A Spotify playlist that has its Kaona copy (spotify-mirror.js): the copy stands for it.
    const mirrored = mirroredIds(library);
    return shadow.size || mirrored.size ? out.filter((e) => !shadow.has(e.id) && !mirrored.has(e.id)) : out;
}

const nameKey = (s) => fold(s).replace(/\s+/g, ' ').trim();
/// The Jellyfin playlists that have the name of one of the account's own
/// Spotify playlists (not those followed): their ids.
export function shadowedBySpotify(groups) {
    const names = new Set();
    for (const g of groups || []) if (g.kind === 'spotify') for (const p of g.playlists || []) if (!p.locked && !p.folder) names.add(nameKey(p.title));
    const out = new Set();
    if (!names.size) return out;
    for (const g of groups || []) if (g.kind === 'jellyfin') for (const p of g.playlists || []) if (!p.folder && names.has(nameKey(p.title))) out.add(p.id);
    return out;
}

/// When each playlist was last played (the play log's context keys are
/// 'playlist:' + id).
export async function lastPlayed(library) {
    const at = new Map();
    let rows = [];
    try { rows = await library.recentPlays(1500); } catch { /* no log */ }
    for (const r of rows) {
        const key = String(r.ctxKey || r.ctx_key || '');
        if (!key.startsWith('playlist:')) continue;
        const id = key.slice(9);
        const t = Number(r.startedAt || r.started_at) || 0;
        if (t > (at.get(id) || 0)) at.set(id, t);
    }
    return at;
}

export function sortEntries(list, sort, opts = {}) {
    // « Titres likés » first, whatever the order (Lucas, 7 nov.).
    const sorted = sortRest(list.filter((e) => !e.liked), sort, opts);
    return [...list.filter((e) => e.liked), ...sorted];
}
function sortRest(list, sort, { played = new Map(), order = [] } = {}) {
    const l = list.slice();
    if (sort === 'alpha') return l.sort(byTitle);
    // Mine first (Lucas, 4 Nov.), in each source's own order (Spotify's, as
    // arranged there), then the others' by creator.
    if (sort === 'creator') {
        const mine = (e) => (e.source.kind === 'kaona' || (e.source.kind === 'spotify' && !e.locked) ? 1 : 0);
        const rank = (e) => (e.source.kind === 'kaona' ? 0 : 1);
        return l.sort((a, b) => (mine(b) - mine(a))
            || (mine(a)
                ? (rank(a) - rank(b)) || fold(a.source.name).localeCompare(fold(b.source.name), 'fr') || (a.idx - b.idx)
                : fold(a.owner).localeCompare(fold(b.owner), 'fr') || byTitle(a, b)));
    }
    if (sort === 'added') return l.sort((a, b) => (b.added - a.added) || (a.idx - b.idx));
    if (sort === 'custom') {
        const pos = new Map(order.map((id, i) => [id, i]));
        // One not in his order yet (made since he set it) first (Lucas, 25 Nov.: the new ones on top), the newest first.
        // No order yet: by title, as before.
        const at = (e) => (pos.has(e.id) ? pos.get(e.id) : order.length ? -1 : 1e6);
        return l.sort((a, b) => at(a) - at(b) || (at(a) < 0 ? (b.added - a.added) || byTitle(a, b) : byTitle(a, b)));
    }
    // 'recent': played lately first, then the newest. A new playlist counts as played when it was made (Lucas, 25 Nov.:
    // the new ones on top).
    const last = (e) => Math.max(played.get(e.id) || 0, Number(e.made) || 0);
    return l.sort((a, b) => (last(b) - last(a)) || (b.added - a.added) || (a.idx - b.idx));
}

/// The folders: one per platform or server, with its playlists' count.
const KIND_NAMES = { jellyfin: 'Jellyfin', subsonic: 'Subsonic', navidrome: 'Navidrome', uppwind: 'Uppwind', spotify: 'Spotify', soundcloud: 'SoundCloud' };

export function folders(entries) {
    const map = new Map();
    for (const e of entries) {
        if (e.source.kind === 'kaona') continue;
        const f = map.get(e.source.key) || { key: e.source.key, kind: e.source.kind, name: e.source.name, count: 0 };
        f.count++;
        map.set(e.source.key, f);
    }
    const perKind = new Map();
    for (const f of map.values()) perKind.set(f.kind, (perKind.get(f.kind) || 0) + 1);
    for (const f of map.values()) {
        const k = KIND_NAMES[f.kind];
        if (k && perKind.get(f.kind) === 1) f.name = k;
        else if (k && f.name !== k) f.name = `${k} · ${f.name}`;
    }
    const rank = { spotify: 0, soundcloud: 1 };
    return [...map.values()].sort((a, b) => (rank[a.kind] ?? 2) - (rank[b.kind] ?? 2) || fold(a.name).localeCompare(fold(b.name), 'fr'));
}

// ----- The page « Playlists » of Kaolu Player's sheet (playlists-page.js) -----

/// How many playlists a row holds, as he sets it.
export const COLS = { min: 3, max: 14, def: 7 };
export const colsOf = (v) => (Number.isInteger(v) ? Math.max(COLS.min, Math.min(COLS.max, v)) : COLS.def);

/** What the page shows, in order: the pinned ones, « Titres likés », then the rest as sorted. Pure (tested). */
export function pageEntries(pls, { src = '', hidden = new Set() } = {}) {
    const shown = (e) => !hidden.has('pl:' + e.id) && (src || !hidden.has('folder:' + e.source.key));
    const sorted = sortEntries(pls.entries, pls.sort, pls).filter(shown);
    if (src) return [...sorted.filter((e) => e.source.key === src && e.liked), ...sorted.filter((e) => e.source.key === src && !e.liked)];
    const pinned = pls.pinned.map((id) => sorted.find((e) => e.id === id)).filter(Boolean);
    const first = new Set(pinned);
    const liked = sorted.filter((e) => e.liked && !first.has(e));
    for (const e of liked) first.add(e);
    return [...pinned, ...liked, ...sorted.filter((e) => !first.has(e))];
}
