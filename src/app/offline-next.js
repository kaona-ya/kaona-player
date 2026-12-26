// No network (or the offline mode chosen): the playback goes on with what is on the device.
//
// A song that is not on the device cannot play there, and the player (packages/music-player) stays on it without
// a word. fallback.js asks here for the next one that plays, whatever lies between, and goes to it as a tap
// further down « À suivre » does (queue-jump.js: the songs passed over stay in the list). native-queue.js hands
// the iPhone's engine only those songs, so it goes on the same way with the screen locked.

import { upcomingAll } from './queue-ahead.js';
import { t as tr } from './i18n.js';

/// Whether `id` can play without a network: its own file, or a copy of it on the device. A song the library does
/// not know (a file opened in passing, a radio) is left to the player.
export function playsOffline(library, id) {
    const t = library.getTrackSync(id);
    if (!t) return true;
    return library.isPlayable(t) || !!(typeof library.activeAlternative === 'function' && library.activeAlternative(t));
}

/// Goes to the next song on the device; false when there is none ahead (nothing is changed then).
export function nextOnDevice(library, p) {
    const ids = upcomingAll(p);
    const now = p.state().track;
    const k = ids.findIndex((id) => id !== now && playsOffline(library, id));
    if (k < 0) return false;
    let user = (p.queue().queue || []).length;
    for (let i = 0; i < k; i++) {
        if (user > 0) { p.removeFromQueue(0); user -= 1; } else if (!p.removeFromNext(0, { skip: true })) break;
    }
    p.next();
    return true;
}

/// A failure's words for a message: without a network, the HTTP client's own (an address, in English) say nothing
/// to the listener.
export function failureWords(e) {
    const msg = String((e && e.message) || e || '');
    return /error sending request|failed to fetch|load failed|networkerror/i.test(msg) ? tr('common.offline') : msg;
}
