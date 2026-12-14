// The listen rule, as Last.fm defines it so our counts stay comparable with
// imported ones: a play counts once the listener has heard half of the track
// or four minutes, whichever comes first, on a track at least 30 seconds long.
//
// The player tells us when a track starts (host.onTrackPlayed); from there we
// poll player.state() once a second and accumulate time while it is playing.

const MIN_TRACK_MS = 30 * 1000;
const CAP_MS = 4 * 60 * 1000;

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

    function thresholdFor(durationMs) {
        return Math.min(durationMs / 2, CAP_MS);
    }

    function check() {
        if (!cur || cur.counted || cur.durationMs < MIN_TRACK_MS) return;
        if (cur.playedMs >= thresholdFor(cur.durationMs)) {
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

    return { started, tick, finish, attach, detach, onEvent, current: () => cur, thresholdFor };
}
