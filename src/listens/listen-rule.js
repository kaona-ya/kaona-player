// The listen rule, as Last.fm defines it so our counts stay comparable with
// imported ones: a play counts once the listener has heard half of the track
// or four minutes, whichever comes first, on a track at least 30 seconds long.
//
// The player tells us when a track starts (host.onTrackPlayed); from there we
// poll player.state() once a second and accumulate time while it is playing.
//
// A song another app plays for Kaona is followed by that app's reports instead
// (createReportedListens): same threshold, the time heard read from its place.

const MIN_TRACK_MS = 30 * 1000;
const CAP_MS = 4 * 60 * 1000;

const thresholdFor = (durationMs) => Math.min(durationMs / 2, CAP_MS);
/** Whether `playedMs` of a song `durationMs` long is a listen. */
const isListen = (playedMs, durationMs) => durationMs >= MIN_TRACK_MS && playedMs >= thresholdFor(durationMs);

export function createListenRule({ onListen, now = () => Date.now(), intervalMs = 1000 }) {
    let player = null;
    let timer = null;
    let cur = null; // { id, ctxKey, startedAt, playedMs, lastTick, counted, durationMs }

    function started(id, ctxKey) {
        finish();
        const t = now();
        // onTrackPlayed fires when playback has started, so the clock runs from here.
        cur = { id, ctxKey: ctxKey || '', startedAt: t, playedMs: 0, lastTick: t, counted: false, durationMs: 0 };
    }

    function check() {
        if (!cur || cur.counted) return;
        if (isListen(cur.playedMs, cur.durationMs)) {
            cur.counted = true;
            try {
                onListen({ trackId: cur.id, ctxKey: cur.ctxKey, startedAt: cur.startedAt, msPlayed: cur.playedMs, durationMs: cur.durationMs, counted: true });
            } catch (e) { console.error('[listen-rule]', e); }
        }
    }

    function tick(state) {
        if (!cur) return;
        const st = state || (player ? player.state() : null);
        if (!st || st.track !== cur.id) return;
        if (st.duration > 0) cur.durationMs = Math.round(st.duration * 1000);
        const t = now();
        if (st.playing) {
            if (cur.lastTick != null) cur.playedMs += Math.min(t - cur.lastTick, intervalMs * 2);
            cur.lastTick = t;
        } else {
            cur.lastTick = null;
        }
        check();
    }

    function finish() {
        if (cur) { tick(); cur = null; }
    }

    function attach(p) {
        player = p;
        if (timer) clearInterval(timer);
        timer = setInterval(() => tick(), intervalMs);
        // In Node (tests), the interval must not keep the process alive.
        if (timer && typeof timer.unref === 'function') timer.unref();
    }

    function detach() {
        if (timer) clearInterval(timer);
        timer = null; player = null; cur = null;
    }

    function onEvent(type) {
        if (type === 'ended' || type === 'error') finish();
    }

    /** The song `id` is followed elsewhere from now on: dropped here, and what was known of it returned (or null). */
    function release(id) {
        if (!cur || cur.id !== id) return null;
        const was = cur;
        cur = null;
        return was;
    }

    return { started, tick, finish, release, attach, detach, onEvent, current: () => cur, thresholdFor };
}

// Reports closer than that: the page was awake between the two.
const NEAR_MS = 25 * 1000;
// How far the place said and the clock may disagree (the report's own trip, rounding).
const AGREE_MS = 3000;

/**
 * Listens of the songs another app plays, from its reports: { id, songId, positionMs, durationMs, playing, at }, `at`
 * the time the position was read. `id` names the listen, `songId` is the song in Kaona's player.
 *
 * The time heard between two reports of a song is how far its place moved, never more than the time gone. A place
 * that moved further is a jump: nothing is added. After a long silence (the page asleep) it is added only when the
 * place moved exactly as the clock did. A song that ends and starts again is a new listen.
 *
 * `between(from, to)`, for two reports of two songs: the songs that play from one to the other, in order, [{ id,
 * songId, durationMs }], or null when it is not known for sure. When the time gone is the rest of the first song,
 * those songs whole and the place in the last one, all of it was heard. Otherwise none of it is, and the last song is
 * counted from its report on.
 */
export function createReportedListens({ onListen, contextOf = () => '', release = () => null, between = () => null }) {
    let cur = null;  // { id, songId, startedAt, playedMs, durationMs, counted }
    let prev = null; // the last report

    function reset() { cur = null; prev = null; }

    function start(r, startedAt, heardMs) {
        cur = { id: r.id, songId: r.songId, startedAt: Math.round(startedAt), playedMs: heardMs, durationMs: 0, counted: false };
        // The player's own rule may still follow this song: one count for one play.
        const was = release(r.songId);
        if (was && was.counted && r.at - was.startedAt < r.durationMs) cur.counted = true;
    }

    function count() {
        if (cur.counted || !isListen(cur.playedMs, cur.durationMs)) return;
        cur.counted = true;
        try {
            onListen({ trackId: cur.id, ctxKey: contextOf(cur.songId) || '', startedAt: cur.startedAt, msPlayed: Math.round(cur.playedMs), durationMs: cur.durationMs, counted: true });
        } catch (e) { console.error('[listen-rule]', e); }
    }

    // From the last report to `r`, without a stop, a jump nor a song left out: true, and each song has its time.
    function through(r) {
        if (!prev || !prev.playing || !r.playing || !(prev.durationMs > 0) || !(r.durationMs > 0)) return false;
        const songs = between(prev, r);
        if (!songs || songs.some((s) => !s.id || !(s.durationMs > 0))) return false;
        const rest = prev.durationMs - prev.positionMs;
        const whole = songs.reduce((n, s) => n + s.durationMs, 0);
        if (rest < 0 || Math.abs(rest + whole + r.positionMs - (r.at - prev.at)) > AGREE_MS) return false;
        cur.playedMs += rest;
        count();
        let at = r.at - r.positionMs - whole;
        for (const s of songs) {
            start({ ...s, at: at + s.durationMs }, at, s.durationMs);
            cur.durationMs = Math.round(s.durationMs);
            count();
            at += s.durationMs;
        }
        start(r, at, r.positionMs);
        return true;
    }

    function report(r) {
        if (!r || !r.id) { reset(); return; }
        const gone = prev ? r.at - prev.at : 0;
        if (prev && gone <= 0) return; // a report that came late
        const near = !!prev && gone <= NEAR_MS;
        if (cur && cur.id !== r.id && through(r)) {
            // Each song has its time already.
        } else if (!cur || cur.id !== r.id) {
            // It came on since the last report, if its place allows it.
            const since = !!prev && r.playing && r.positionMs <= gone + AGREE_MS;
            const place = since ? Math.min(r.positionMs, gone) : 0;
            start(r, r.at - place, near ? place : 0);
        } else if (prev.playing) {
            const moved = r.positionMs - prev.positionMs;
            const again = moved + r.durationMs; // over, then from its start
            if (moved >= 0) {
                const exact = Math.abs(moved - gone) <= AGREE_MS;
                if (exact || (near && moved < gone)) cur.playedMs += Math.min(moved, gone);
            } else if (near && r.playing && Math.abs(again - gone) <= AGREE_MS) {
                const place = Math.min(r.positionMs, gone);
                start(r, r.at - place, place);
            }
        } else if (r.playing && !cur.playedMs) {
            cur.startedAt = Math.round(r.at);
        }
        prev = r;
        if (r.durationMs > 0) cur.durationMs = Math.round(r.durationMs);
        count();
    }

    /** Whether a report read at `at` comes after a silence: the page was asleep since the last one. */
    const silentUntil = (at) => !!prev && at - prev.at > NEAR_MS;

    return { report, reset, silentUntil, current: () => cur };
}
