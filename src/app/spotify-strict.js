// Strict Spotify, seen from the modules that have no library at hand (stats, recommendations, lyrics, the
// bridges, the effects). The rule itself is spotifyStrictDecision (spotify-admin.js): app.js hands this module the
// same function it gives library.setSpotifyStrict, so there is one rule and one answer.
//
// For an account known not to be the administrator, a Spotify song is played by Spotify and by nothing else:
// nothing about it feeds a recommendation, a statistic, a scrobble, a lyrics lookup or an effect. For the
// administrator, and while the account is not known, `strictTrack` is always false: nothing changes.

let rule = null;

/** The rule to follow (`() => boolean`), or null for none (never strict). */
export function setStrictRule(fn) { rule = typeof fn === 'function' ? fn : null; }

/** Whether Spotify is strict for the account signed in now. */
export function strictOn() {
    try { return !!rule && rule() === true; } catch { return false; }
}

/** A Spotify song while Spotify is strict. */
export function strictTrack(t) {
    return !!t && t.service === 'spotify' && strictOn();
}

/** The songs that are not strict Spotify ones (the list itself when nothing is strict). */
export function withoutStrict(list) {
    if (!Array.isArray(list) || !strictOn()) return list;
    return list.filter((t) => !(t && t.service === 'spotify'));
}

/** The song playing in `player` (its state's trackData) is a strict Spotify one. */
export function strictPlaying(player) {
    if (!strictOn() || !player || typeof player.state !== 'function') return false;
    try {
        const st = player.state();
        return !!st && !!st.trackData && st.trackData.service === 'spotify';
    } catch { return false; }
}

// What plays now, followed once for everyone who needs to grey something (the effects, the equalizer): app code
// calls watchStrictPlayback(player) once; a screen asks strictPlayingNow() and listens with onStrictPlaying.
let playingStrict = false;
const watchers = new Set();

export const strictPlayingNow = () => playingStrict;

/** `fn(boolean)` each time a strict Spotify song starts or stops playing; returns what stops listening. */
export function onStrictPlaying(fn) {
    watchers.add(fn);
    return () => watchers.delete(fn);
}

/** Follows `player`: tells the listeners when the song playing becomes, or stops being, a strict Spotify one. */
export function watchStrictPlayback(player) {
    const check = () => {
        const now = strictPlaying(player);
        if (now === playingStrict) return;
        playingStrict = now;
        for (const fn of [...watchers]) { try { fn(now); } catch { /* a screen gone */ } }
    };
    if (player && typeof player.on === 'function') player.on(check);
    check();
    return check;
}
