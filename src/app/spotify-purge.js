// Spotify leaving a strict account (spotify-admin.js spotifyStrictDecision: an account known not to be the
// administrator): what this device kept of Spotify goes with the source. library.js calls it from removeServer,
// so it runs for an unlink made here and for one made on another device (the source gone at the next sync).
// kaona-api empties the account's side (its spotify-purge.js); this file the device's. Never for the administrator,
// whose copies of his playlists (spotify-mirror.js) and settings stay.
//
//   settings of the device       Spotify's caches (catalogue, mirror, gaps and snapshots, releases, follows),
//                                the server's kept lists (playlists:kept:<source>, playlist:kept:<playlist>)
//   releases:kept                its Spotify part (« Nouveautés »)
//   home:recent                  its songs, albums and playlists, and its covers on the mixes (Home's « récents »)
//   upcoming:kept                all of it (made again from MusicBrainz at the next look)
//   kaona:alternatives           the fallback's choices made for a Spotify song or pointing at one
//   covers:songs, kaona:named-matches, kaona:own-none   the entries of Spotify songs
//   likes, play_log              the hearts and the listens of the source's songs
//   playlists                    the copies of Spotify playlists ('sp_'), and the Spotify songs of the others
//   kaona:player:v1              the player's queue, when it holds or came from Spotify
//   localStorage                 Spotify's own marks (Connect device, App Remote, pause, dedupe journal, Digging)
//
// Each step is on its own: one that fails does not keep the others from running. Pure but for the db and the
// storage it is given; tested in scripts/check-spotify-purge.mjs.

import { isSpotifyCover } from './spotify-brand.js';

export const SPOTIFY_STRICT_CACHE_MS = 24 * 3600 * 1000;

export const SPOTIFY_SETTINGS = ['spotify:catalog-cache', 'spotify:mirrors', 'spotify:mirrorGaps', 'spotify:mirrorSnaps',
    'releases:spotify', 'upcoming:spotifyFollow', 'upcoming:kept'];
export const SPOTIFY_LOCAL = ['kaona:spotify-device', 'kaona:spotify-target', 'kaona:spotify-app', 'kaona:spotify-remote',
    'kaona:spotify-pause', 'kaona:spotify:dedupe', 'kaona:digging:albums', 'kaona:digging:twins'];
const MAPS = ['kaona:alternatives', 'covers:songs', 'kaona:named-matches', 'kaona:own-none', 'likes:unsent'];

/** Whether a value kept on the device names a Spotify song of the source `prefix` ('sub:<server id>:'). */
export function isSpotifyThing(v, prefix) {
    if (typeof v === 'string') return (!!prefix && v.startsWith(prefix)) || v.startsWith('spotify:') || v.startsWith('sp_');
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    if (v.service === 'spotify' || v.source === 'spotify') return true;
    for (const k of ['id', 'trackId', 'ref']) if (typeof v[k] === 'string' && isSpotifyThing(v[k], prefix)) return true;
    for (const k of ['snapshot', 's', 'track', 'v']) if (v[k] && typeof v[k] === 'object' && isSpotifyThing(v[k], prefix)) return true;
    return false;
}

/** An object without its Spotify entries (by key or by value); null when nothing goes. */
export function withoutSpotify(map, prefix) {
    if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
    let changed = false;
    const out = {};
    for (const [k, v] of Object.entries(map)) {
        if (isSpotifyThing(k, prefix) || isSpotifyThing(v, prefix)) { changed = true; continue; }
        out[k] = v;
    }
    return changed ? out : null;
}

/**
 * Home's « récents » (recent-contexts.js) without Spotify: its songs, albums and playlists go (known by their
 * reference, `isRef(ref)`, or by their cover); a mix or a Kaona playlist stays, without a cover of Spotify's.
 * The list itself when nothing changes.
 */
export function recentsWithoutSpotify(list, isRef) {
    let changed = false;
    const out = [];
    for (const x of list) {
        const cover = !!x && isSpotifyCover(x.cover);
        const own = !!x && (x.kind === 'mix' || x.kind === 'playlist');
        if (x && (isSpotifyThing(x, '') || isRef(String(x.ref || '')) || (cover && !own))) { changed = true; continue; }
        if (cover) changed = true;
        out.push(cover ? { ...x, cover: '' } : x);
    }
    return changed ? out : list;
}

const defaultStore = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } };

/**
 * What the device kept of Spotify, gone. `serverId`: the device's id of the Spotify source; `playlistIds`: the ids
 * of its playlists (their kept songs); `accountIds`: the source's ids on the account ('src:…'). Returns what was done, counted.
 */
export async function purgeSpotifyDevice({ db, storage = defaultStore(), serverId = '', accountIds = [], playlistIds = [], log = () => {} } = {}) {
    const prefix = serverId ? `sub:${serverId}:` : '';
    const n = { settings: 0, maps: 0, likes: 0, playlists: 0, playlistItems: 0, local: 0, failed: 0 };
    const step = async (fn) => { try { await fn(); } catch (e) { n.failed++; log('[spotify] effacement : ' + ((e && e.message) || e)); } };
    const settings = db && db.settings;
    if (settings) {
        const keys = [...SPOTIFY_SETTINGS, ...(serverId ? ['playlists:kept:' + serverId] : []), ...playlistIds.map((id) => 'playlist:kept:' + id)];
        for (const key of keys) {
            await step(async () => {
                if ((await settings.get(key, null)) == null) return;
                await settings.set(key, null);
                n.settings++;
            });
        }
        await step(async () => {
            const kept = await settings.get('releases:kept', null);
            if (!kept || typeof kept !== 'object') return;
            const ids = new Set(Array.isArray(kept.spotify) ? kept.spotify : []);
            const snaps = kept.snaps && typeof kept.snaps === 'object' ? kept.snaps : {};
            const left = Object.fromEntries(Object.entries(snaps).filter(([id, s]) => !ids.has(id) && !isSpotifyThing(id, prefix) && !isSpotifyThing(s, prefix)));
            if (!ids.size && Object.keys(left).length === Object.keys(snaps).length) return;
            await settings.set('releases:kept', { ...kept, spotify: [], snaps: left });
            n.settings++;
        });
        await step(async () => {
            const kept = await settings.get('home:recent', null);
            if (!Array.isArray(kept)) return;
            const left = recentsWithoutSpotify(kept, (ref) => accountIds.some((id) => ref.startsWith(id + ':')));
            if (left === kept) return;
            await settings.set('home:recent', left);
            n.settings++;
        });
        // « Plus / moins comme ça » (feedback.js) given to its songs.
        await step(async () => {
            const v = await settings.get('radio:feedback', null);
            if (!v || typeof v !== 'object') return;
            const left = Object.fromEntries(Object.entries(v).map(([k, l]) => [k, Array.isArray(l) ? l.filter((x) => !isSpotifyThing(x && x.id, prefix)) : l]));
            if (JSON.stringify(left) === JSON.stringify(v)) return;
            await settings.set('radio:feedback', left);
            n.settings++;
        });
        for (const key of MAPS) {
            await step(async () => {
                const left = withoutSpotify(await settings.get(key, null), prefix);
                if (!left) return;
                await settings.set(key, left);
                n.maps++;
            });
        }
    }
    if (prefix && db && db.likes) {
        await step(async () => {
            for (const l of await db.likes.list()) {
                if (!String(l.trackId || '').startsWith(prefix)) continue;
                await db.likes.set(l.trackId, false);
                n.likes++;
            }
        });
    }
    if (prefix && db && db.playLog && typeof db.playLog.removeByPrefix === 'function') await step(() => db.playLog.removeByPrefix(prefix));
    if (db && db.playlists) {
        await step(async () => {
            for (const p of await db.playlists.list()) {
                if (String(p.id).startsWith('sp_')) { await db.playlists.remove(p.id); n.playlists++; continue; }
                const items = await db.playlists.items(p.id);
                const kept = items.filter((it) => !isSpotifyThing(it.trackId, prefix) && !isSpotifyThing(it.snapshot, prefix));
                if (kept.length === items.length) continue;
                await db.playlists.setItems(p.id, kept.map((it) => ({ trackId: it.trackId, snapshot: it.snapshot || null })));
                n.playlistItems += items.length - kept.length;
            }
        });
    }
    if (storage) {
        for (const key of SPOTIFY_LOCAL) {
            await step(() => { if (storage.getItem(key) != null) { storage.removeItem(key); n.local++; } });
        }
        await step(() => {
            const raw = storage.getItem('kaona:player:v1');
            if (!raw || !serverId || !raw.includes(`:${serverId}:`)) return;
            storage.setItem('kaona:player:v1', JSON.stringify({ ...JSON.parse(raw), items: [], order: [], pos: -1, queue: [], ctx: { key: '', name: '' }, cur: null, time: 0 }));
            n.local++;
        });
    }
    log('[spotify] effacé de cet appareil : ' + JSON.stringify(n));
    return n;
}
