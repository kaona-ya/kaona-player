// What he changes on Spotify itself, in Kaona at once (Lucas, 20 Nov.: « j'ai liké un titre sur Spotify, il
// n'est pas dans Titres likés » ; « j'ai créé une playlist sur Spotify, elle n'apparaît pas »). Before, his
// likes and his playlists were read at start only. Now, while the window is shown: when it comes in front
// (focus, shown again), then every 45 s his likes and every minute his playlists, ONE request each (their
// first page, newest first: sources/spotify.js checkLiked, checkPlaylists), the whole list only when it
// changed further down (the counts) and, for the playlists, every ten minutes (one renamed far down). Hidden
// or minimized, nothing is asked; Spotify's pause (429, Retry-After) stops it as every other call.
// A playlist list that changed starts the pass of his Kaona copies (spotify-mirror.js), one at a time.
//
// Spotify can answer 429 with a long wait (QUOTA_EXCEEDED) to /me/playlists. So: his likes
// every 5 min (every minute with « Titres likés » open), the first page of his playlists every 10 min, the
// whole list every hour, and « in front again » not more than every 2 min.
//
// Lucas, 21 Nov. (0.2.53-45): liked in the Spotify app, « Titres likés » open in Kaona did not follow until
// clicked. In Kaolu Player the Music app is a frame of the shell: the window's focus goes to the frame that
// had it, often the shell's (its pill, its bar), so the frame's own 'focus' may never come. Its parent's
// is heard too (same origin), and the frame shown again by the shell (data-frame-hidden, frame-boot.js).
// « Titres likés » open: its likes every 20 s (one request each). A frame behind Kaona Video asks nothing.

// Nobody at the window for ten minutes (no key, no click, no wheel, not in front again): his likes and the first
// page of his playlists every hour only, and one look at once when he is back. A window left open for days
// would else use up, alone, a quota shared with his other devices.

import { spotifyBlocked } from '../sources/spotify.js';

const shown = () => {
    if (typeof document === 'undefined') return true;
    if (document.visibilityState === 'hidden') return false;
    const root = document.documentElement;
    return !(root && root.dataset && root.dataset.frameHidden === '1');
};
// « Titres likés » on screen (app.js routes #/liked and #/kaona-playlist).
const likesOpen = () => typeof location !== 'undefined' && /^#\/(liked|kaona-playlist)(?:[/?]|$)/.test(location.hash || '');

/// Where « in front again » is heard: the frame's window and document, its parent's window (the shell, when
/// of the same origin), the shell showing the frame again. Returns what takes them off.
function listenFront(onFront) {
    const offs = [];
    const on = (target, type) => {
        try {
            if (!target || typeof target.addEventListener !== 'function') return;
            target.addEventListener(type, onFront);
            offs.push(() => { try { target.removeEventListener(type, onFront); } catch { /* gone */ } });
        } catch { /* another origin */ }
    };
    if (typeof window !== 'undefined') {
        on(window, 'focus');
        let up = null;
        try { up = window.parent && window.parent !== window && window.parent.document ? window.parent : null; } catch { up = null; }
        if (up) { on(up, 'focus'); on(up.document, 'visibilitychange'); }
    }
    if (typeof document !== 'undefined') on(document, 'visibilitychange');
    if (typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.documentElement) {
        const root = document.documentElement;
        let was = root.dataset.frameHidden === '1';
        const mo = new MutationObserver(() => { const now = root.dataset.frameHidden === '1'; if (was && !now) onFront(); was = now; });
        mo.observe(root, { attributes: true, attributeFilter: ['data-frame-hidden'] });
        offs.push(() => mo.disconnect());
    }
    const offAll = () => { for (const off of offs.splice(0)) off(); };
    // The frame reloaded or gone: nothing of it left on the shell's window.
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('pagehide', offAll, { once: true });
    return offAll;
}

/// Where his hand is heard: the frame's window and its parent's (the shell). Returns what takes them off.
function listenUsed(onUse) {
    const offs = [];
    const on = (w) => {
        try {
            for (const type of ['pointerdown', 'keydown', 'wheel']) {
                w.addEventListener(type, onUse, { capture: true, passive: true });
                offs.push(() => { try { w.removeEventListener(type, onUse, { capture: true }); } catch { /* gone */ } });
            }
        } catch { /* another origin */ }
    };
    const offAll = () => { for (const off of offs.splice(0)) off(); };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        on(window);
        try { if (window.parent && window.parent !== window && window.parent.document) on(window.parent); } catch { /* another origin */ }
        window.addEventListener('pagehide', offAll, { once: true });
    }
    return offAll;
}

export function createSpotifyWatch({
    library, onPlaylists = null, log = () => {}, now = () => Date.now(), visible = shown, fast = likesOpen,
    likesEvery = 5 * 60000, likesFast = 60000, listsEvery = 10 * 60000, deepEvery = 60 * 60000, minGap = 2 * 60000, tick = 5000,
    idleAfter = 10 * 60000, idleEvery = 60 * 60000, stuckAfter = 60000, listen = listenFront, listenUse = listenUsed,
}) {
    let busy = null;
    let busyAt = 0;
    let timer = null;
    let unlisten = null;
    let unuse = null;
    let lastUse = now();
    let lastLikes = now();
    let lastLists = now();
    let lastDeep = now();

    /// One look at Spotify when due (`front`: the window just came in front, sooner but not twice in 2 min).
    function check({ front = false } = {}) {
        // A request that never answers would stop the watch for good: after a minute, another one.
        if (busy && now() - busyAt < stuckAfter) return busy;
        if (!visible() || (spotifyBlocked('library') && spotifyBlocked('playlists')) || !library.spotifyServer) return Promise.resolve(null);
        busyAt = now();
        const run = (async () => {
            const t = now();
            const out = { likes: null, lists: false };
            const idle = !front && t - lastUse >= idleAfter;
            const every = front ? minGap : idle ? idleEvery : fast() ? likesFast : likesEvery;
            if (t - lastLikes >= every && !spotifyBlocked('library') && typeof library.refreshSpotifyLikes === 'function') {
                lastLikes = t;
                out.likes = await library.refreshSpotifyLikes().catch((e) => { log('titres likés : ' + (e.message || e)); return null; });
                if (out.likes && (out.likes.added || out.likes.removed)) log(`titres likés : ${out.likes.added} ajouté(s), ${out.likes.removed} retiré(s) sur Spotify`);
            }
            if (spotifyBlocked('playlists')) return out;
            if (t - lastLists >= (front ? minGap : idle ? idleEvery : listsEvery) && typeof library.refreshSpotifyPlaylists === 'function') {
                lastLists = t;
                const deep = !idle && t - lastDeep >= deepEvery;
                if (deep) lastDeep = t;
                out.lists = await library.refreshSpotifyPlaylists({ deep }).catch((e) => { log('playlists : ' + (e.message || e)); return false; });
                if (out.lists && typeof onPlaylists === 'function') { try { onPlaylists(); } catch (e) { log('erreur : ' + (e.message || e)); } }
            }
            return out;
        })().finally(() => { if (busy === run) busy = null; });
        busy = run;
        return run;
    }

    const onFront = () => { if (visible()) { lastUse = now(); check({ front: true }).catch(() => {}); } };
    // Back after a while: as in front again. Else only noted.
    const onUse = () => {
        const away = now() - lastUse >= idleAfter;
        lastUse = now();
        if (away) onFront();
    };

    function start() {
        if (timer) return;
        timer = setInterval(() => { check().catch(() => {}); }, tick);
        if (timer && timer.unref) timer.unref();
        unlisten = listen(onFront);
        unuse = listenUse(onUse);
    }

    function stop() {
        clearInterval(timer);
        timer = null;
        if (typeof unlisten === 'function') unlisten();
        unlisten = null;
        if (typeof unuse === 'function') unuse();
        unuse = null;
    }

    return { check, start, stop, onFront, onUse };
}
