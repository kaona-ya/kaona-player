// Outils de file d'attente :
// - Enregistrer la file (titre en cours + « À suivre » + « Ensuite ») en playlist Kaona ;
// - Mélanger la suite sans toucher au titre en cours de lecture ;
// - Dédoublonner la file d'attente (doublons exacts et inter-sources).

import { dedupeTrackIds } from './duplicates.js';
import { t } from './i18n.js';

function normalizeQueueState(input) {
    if (!input || typeof input !== 'object') return { now: null, queue: [], next: [] };
    if (typeof input.queue === 'function') {
        const q = input.queue() || {};
        const st = typeof input.state === 'function' ? (input.state() || {}) : {};
        return {
            now: q.now || st.track || null,
            queue: Array.isArray(q.queue) ? q.queue : [],
            next: Array.isArray(q.next) ? q.next : [],
        };
    }
    return {
        now: input.now || null,
        queue: Array.isArray(input.queue) ? input.queue : [],
        next: Array.isArray(input.next) ? input.next : [],
    };
}

export function collectQueueIds(queueOrPlayer, { includeNow = true, includeUser = true, includeNext = true } = {}) {
    const q = normalizeQueueState(queueOrPlayer);
    const out = [];
    if (includeNow && q.now) out.push(q.now);
    if (includeUser && Array.isArray(q.queue)) out.push(...q.queue.filter(Boolean));
    if (includeNext && Array.isArray(q.next)) out.push(...q.next.filter(Boolean));
    return [...new Set(out)];
}

export function shuffleArray(items, rng = Math.random) {
    const arr = Array.isArray(items) ? [...items] : [];
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

export function shuffleUserQueue(player, rng = Math.random) {
    if (!player || typeof player.queue !== 'function') return { count: 0, ids: [] };
    const q = player.queue();
    const userIds = Array.isArray(q.queue) ? q.queue.filter(Boolean) : [];
    const nextIds = Array.isArray(q.next) ? q.next.filter(Boolean) : [];
    if (userIds.length > 1) {
        const shuffled = shuffleArray(userIds, rng);
        player.clearQueue();
        player.addToQueue(shuffled);
        return { count: shuffled.length, ids: shuffled, source: 'user' };
    }
    // What follows from the album or playlist stays as it is: copied into the
    // queue, it would play twice (the context goes on after the queue).
    return { count: userIds.length + nextIds.length, ids: [...userIds, ...nextIds], source: 'none' };
}

export function dedupeUserQueue(player, resolveOrLibrary = null, { includeNear = true } = {}) {
    if (!player || typeof player.queue !== 'function') return { removed: 0, keptIds: [], exactCount: 0, nearCount: 0 };
    const q = normalizeQueueState(player);
    const userIds = q.queue.filter(Boolean);
    if (!userIds.length) return { removed: 0, keptIds: [], exactCount: 0, nearCount: 0 };
    const resolve = typeof resolveOrLibrary === 'function'
        ? resolveOrLibrary
        : (id) => (resolveOrLibrary && typeof resolveOrLibrary.getTrackSync === 'function' ? resolveOrLibrary.getTrackSync(id) : null)
            || (typeof player.getTrack === 'function' ? player.getTrack(id) : { id });
    const res = dedupeTrackIds(userIds, resolve, {
        includeNear,
        seedIds: q.now ? [q.now] : [],
    });
    if (res.removedCount > 0) {
        player.clearQueue();
        if (res.keptIds.length) player.addToQueue(res.keptIds);
    }
    return {
        removed: res.removedCount,
        keptIds: res.keptIds,
        exactCount: res.exactCount,
        nearCount: res.nearCount,
    };
}

export async function saveQueueAsPlaylist(arg1, arg2, arg3) {
    const opts = (arg1 && typeof arg1 === 'object' && ('player' in arg1 || 'library' in arg1))
        ? arg1
        : { library: arg1, player: arg2, name: arg3 };
    const { player, library, name, includeNow = true, includeUser = true, includeNext = true } = opts;
    if (!player || !library) throw new Error(t('queueTools.unavailable'));
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error(t('queueTools.nameRequired'));
    const all = collectQueueIds(player, { includeNow, includeUser, includeNext });
    if (!all.length) throw new Error(t('queueTools.empty'));
    const ids = typeof library.keepable === 'function' ? library.keepable(all) : all;
    if (!ids.length) throw new Error(t('library.playlist.spotifyOnly'));
    const playlist = await library.createPlaylist(cleanName);
    const r = await library.addToPlaylist(playlist.id, ids);
    return {
        playlist,
        count: r && typeof r.added === 'number' ? r.added : ids.length,
        ids,
    };
}
