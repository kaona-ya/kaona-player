// How long the Spotify app takes to do what Kaona asks (spotify-app.js), as
// Kaona can see it: from the touch to the command accepted (`ackMs`), then to
// the first report of Spotify's own state that shows it done (`seenMs`), and
// for a move in the song, how far that report is from the place asked for
// (`gapMs`). The sound itself is not measured: Kaona never hears Spotify's
// audio. What reaches the ear after `seenMs` is the Spotify app's own delay.
//
// One measure at a time: a new touch replaces the one still waiting. Kept in
// memory only (the last MAX), and written to the app's log, one line each.

const MAX = 40;
// Not seen by then: written as not confirmed.
const GIVE_UP_MS = 15000;
// A report this close to the place asked for shows the move done.
const SEEK_CLOSE_MS = 1000;

/// what: 'play' | 'pause' | 'seek' | 'next' | 'prev' | 'song' (a Spotify song touched in Kaona).
export function createLatencyProbe({ log = () => {}, now = () => Date.now() } = {}) {
    let open = null; // { what, t0, path, ackMs, want, fromUri, uri }
    // Seen done before the command's answer came (Spotify's state is pushed as soon as it changes): its
    // answer still completes it, then it is written.
    let early = null; // { m, t0 }
    const done = [];

    function write(m) {
        const parts = [`mesure spotify : ${m.what}`];
        if (m.path) parts.push(`par ${m.path}`);
        if (m.ackMs != null) parts.push(`accepté en ${m.ackMs} ms`);
        parts.push(m.seenMs == null ? 'pas confirmé' : `vu en ${m.seenMs} ms`);
        if (m.gapMs != null) parts.push(`écart ${m.gapMs} ms`);
        log(parts.join(', '));
    }

    function close(seenMs, gapMs) {
        const m = { what: open.what, path: open.path || '', ackMs: open.ackMs, seenMs, gapMs };
        const t0 = open.t0;
        open = null;
        done.push(m);
        if (done.length > MAX) done.shift();
        if (m.ackMs == null && seenMs != null) early = { m, t0 };
        else write(m);
        return m;
    }

    return {
        /// A touch: `want` the place asked for (seek, ms), `fromUri` the song shown, `uri` the song sent (song).
        start(what, { want = null, fromUri = '', uri = '' } = {}) {
            if (early) { write(early.m); early = null; }
            open = { what, t0: now(), path: '', ackMs: null, want, fromUri, uri };
        },
        /// The command accepted, and by which way ('App Remote' | 'Web API').
        ack(path) {
            if (!open && early) {
                early.m.path = path;
                early.m.ackMs = now() - early.t0;
                write(early.m);
                early = null;
                return;
            }
            if (!open || open.ackMs != null) return;
            open.path = path;
            open.ackMs = now() - open.t0;
        },
        /// One of Spotify's reports, as read (before Kaona's own smoothing): { uri, playing, positionMs, at }.
        /// `at` the time the position was true; the measure is closed when the report shows the touch done.
        see({ uri = '', playing = false, positionMs = 0, at = 0 } = {}) {
            if (!open) return null;
            const t = now();
            const age = t - open.t0;
            if (age > GIVE_UP_MS) return close(null, null);
            const o = open;
            let shown = false;
            let gap = null;
            if (o.what === 'play') shown = playing;
            else if (o.what === 'pause') shown = !playing;
            else if (o.what === 'next' || o.what === 'prev') shown = !!uri && uri !== o.fromUri;
            else if (o.what === 'song') shown = !!uri && uri === o.uri && playing;
            else if (o.what === 'seek' && o.want != null && (!o.fromUri || uri === o.fromUri)) {
                // Where Spotify should be now had it moved at the touch, against where it says it is now.
                const said = positionMs + (playing && at ? Math.max(0, t - at) : 0);
                const expected = o.want + (playing ? age : 0);
                gap = Math.round(said - expected);
                shown = Math.abs(gap) <= SEEK_CLOSE_MS;
            }
            if (!shown) return null;
            return close(age, gap);
        },
        /// The measures kept, oldest first.
        list: () => done.slice(),
        /// The median of each kind and way: { 'seek · App Remote': { n, ackMs, seenMs, gapMs } }.
        summary() {
            const groups = new Map();
            for (const m of done) {
                const k = `${m.what} · ${m.path || '?'}`;
                if (!groups.has(k)) groups.set(k, []);
                groups.get(k).push(m);
            }
            const median = (xs) => {
                const v = xs.filter((x) => x != null).sort((a, b) => a - b);
                return v.length ? v[Math.floor((v.length - 1) / 2)] : null;
            };
            const out = {};
            for (const [k, ms] of groups) {
                out[k] = { n: ms.length, ackMs: median(ms.map((m) => m.ackMs)), seenMs: median(ms.map((m) => m.seenMs)), gapMs: median(ms.map((m) => (m.gapMs == null ? null : Math.abs(m.gapMs)))) };
            }
            return out;
        },
    };
}
