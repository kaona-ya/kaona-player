// « Écouter ensemble » from a conversation (Lucas, 22 Nov., lot 5): the engine that keeps two players together,
// without a screen (duo-ui.js draws the pill and the invitations; scripts/check-lot5.mjs drives it with a fake
// player and a fake clock). Each one plays the song on his own sources, by its name (never the other's server):
// kaona-api duo.js only keeps the last word of either, { track, positionMs, playing, at, by, version }.
//
//   - one long poll on GET /v1/duo/:id?after=<the session's version>&wait=1 (25 s), invited or live;
//   - his word (`by` the other one, a newer version): another song plays here by its name, at its position plus
//     the time gone by on the server's clock; a pause or a play is followed; more than 2.5 s apart: a seek;
//   - what he does here (another song, play or pause, a seek: read each second and at each player event) goes
//     to the server, never what was just applied from the other one (held until that song really plays);
//   - ended by the other one, declined, or gone from the server (a restart, 30 min unread): onEnd(reason).

import { decideRemote, localChange, localOf, duoView, remotePosition, songKey, songSnapshot, versionOf, DRIFT_MS } from './duo-core.js';

const WAIT_INVITED_MS = 3000;
const APPLY_HOLD_MS = 1500;   // after a pause, a play or a seek applied: what the player says meanwhile is ours
const NEW_SONG_HOLD_MS = 20000; // a song by its name may take that long to be found and to start
const MIN_SEND_GAP_MS = 300;  // the server takes 5 writes a second at most

export function createDuoSync({
    kaona, getPlayer = () => null, playSong = async () => false, me = () => '',
    now = () => Date.now(), setTimer = (f, t) => setTimeout(f, t), clearTimer = (x) => clearTimeout(x),
    onChange = () => {}, onEnd = () => {}, tickMs = 1000,
} = {}) {
    let gen = 0;
    let id = '';
    let view = null;
    let inviter = false;
    let lastVersion = 0;
    let server = { now: 0, at: 0 }; // the server's time at the last answer, and the local time it came
    let baseline = null;            // the local state last seen, { …localOf, at }
    let hold = 0;                   // until when the player's changes are ours (applied)
    let pending = null;             // a song of his being started here: { key, track, playback, server }
    const aliases = new Map();      // a local id that plays his song -> his track (its own name kept)
    let seeded = false;             // the first look once live: his song goes first (the one who asked)
    let seq = 0;
    let lastSentAt = 0;
    let sendTimer = 0;
    let tickTimer = 0;
    let unsub = null;
    let watched = null;
    let eventTimer = 0;

    const live = () => !!view && view.state === 'live';
    const myHandle = () => {
        const m = view && view.members && view.members[view.me === 'b' ? 1 : 0];
        return (m && m.handle) || me() || '';
    };
    const sleep = (t, g) => new Promise((res) => setTimer(() => res(g === gen), t));

    function localNow() {
        const p = getPlayer();
        let l = null;
        try { l = p ? localOf(p.state()) : null; } catch { l = null; }
        if (l && aliases.has(l.id)) { const tr = aliases.get(l.id); l.key = songKey(tr); l.track = tr; }
        return l;
    }

    // ----- the loop ---------------------------------------------------------------------------------------------

    async function loop(g) {
        let fails = 0;
        while (g === gen) {
            const t0 = now();
            let r;
            try {
                // The session's version (an answer, an end, a playback bump it): waited beyond, invited or live.
                r = await kaona.duoRead(id, { after: versionOf(view), wait: true });
            } catch (e) {
                if (g !== gen) return;
                if (e && (e.status === 404 || e.status === 403 || e.status === 410)) { finish('gone'); return; }
                fails++;
                if (!(await sleep(Math.min(30000, 2000 * fails), g))) return;
                continue;
            }
            if (g !== gen) return;
            fails = 0;
            const was = versionOf(view);
            handle(r);
            if (g !== gen) return;
            // An answer at once with nothing new (a server without the long poll): not a busy loop.
            if (now() - t0 < 1000 && versionOf(view) === was) { if (!(await sleep(live() ? 2000 : WAIT_INVITED_MS, g))) return; }
        }
    }

    /** An answer of the server (the session's view, bare or in { session }). */
    function handle(r) {
        const v = duoView(r && r.session && typeof r.session === 'object' ? r.session : r);
        if (!v || v.id !== id) return;
        const before = view ? view.state : '';
        view = v;
        server = { now: v.now || 0, at: now() };
        if (v.state === 'ended' || v.state === 'declined') { finish(v.state === 'declined' ? 'declined' : 'ended'); return; }
        if (v.state !== before) onChange(snapshot());
        if (v.state !== 'live') return;
        const pb = v.playback;
        if (pb && pb.version > lastVersion) {
            const d = decideRemote({ playback: pb, local: localNow(), me: myHandle(), lastVersion, serverNow: v.now, sinceMs: 0 });
            lastVersion = pb.version;
            // A newer word of his on the song being started here: where it settles, not a second start.
            if (d.act !== 'none' && pending && songKey(pb.track) === pending.key) { pending.playback = pb; pending.server = { ...server }; }
            else apply(d, pb);
        }
        watch();
    }

    // ----- his word, applied here -------------------------------------------------------------------------------

    function apply(d, pb) {
        const p = getPlayer();
        if (!p || d.act === 'none') return;
        if (d.act === 'play') {
            // Ready once playSong handed it to the player (it may first look for it a while: the song before still
            // plays then, and must not be taken for his).
            const mine = { key: songKey(d.track), track: d.track, playback: pb, server: { ...server }, since: now(), ready: false };
            pending = mine;
            hold = now() + NEW_SONG_HOLD_MS;
            Promise.resolve(playSong(d.track, { playing: d.playing })).then((ok) => {
                if (pending !== mine) return;
                if (ok === false) { pending = null; hold = now() + APPLY_HOLD_MS; rebase(); } else mine.ready = true;
            }).catch(() => { if (pending === mine) { pending = null; hold = now() + APPLY_HOLD_MS; rebase(); } });
            return;
        }
        hold = now() + APPLY_HOLD_MS;
        try {
            if (d.seekMs != null) p.seek(d.seekMs / 1000);
            if (d.play) p.play();
            if (d.pause) p.pause();
        } catch { /* the player said no: the next word of his tries again */ }
        rebase();
    }

    /** The song of his started here: once it really plays (or waits, paused), at his position now. */
    function settle(cur) {
        if (!pending) return false;
        if (now() - pending.since > NEW_SONG_HOLD_MS) { pending = null; rebase(); return true; }
        if (!pending.ready || !cur || cur.loading) return true;
        const wantPlaying = !!pending.playback.playing;
        if (wantPlaying && (!cur.playing || !cur.durationMs)) return true;
        const p = getPlayer();
        aliases.set(cur.id, pending.track);
        const at = remotePosition(pending.playback, pending.server.now, now() - pending.server.at);
        try {
            if (Math.abs(cur.positionMs - at) > DRIFT_MS) p.seek(at / 1000);
            if (!wantPlaying && cur.playing) p.pause();
        } catch { /* as above */ }
        pending = null;
        hold = now() + APPLY_HOLD_MS;
        rebase();
        return true;
    }

    // ----- what he does here ------------------------------------------------------------------------------------

    function rebase() { const l = localNow(); baseline = l ? { ...l, at: now() } : null; seeded = true; }

    function check() {
        if (!live()) return;
        const cur = localNow();
        if (pending && settle(cur)) return;
        if (now() < hold) { baseline = cur ? { ...cur, at: now() } : null; return; }
        if (cur && cur.loading) return; // a song being found: told once it plays
        if (!cur) { baseline = null; return; } // nothing of his plays (a radio, an extract): nothing said
        const first = !seeded;
        seeded = true;
        // Nothing played here before: a song started is his gesture; the first look once live, only for the one
        // who asked (or when nothing plays on the other side yet).
        const change = baseline ? localChange(baseline, cur, now() - baseline.at) : (!first || inviter || !view.playback ? 'track' : '');
        baseline = { ...cur, at: now() };
        if (change) send();
    }

    function send() {
        clearTimer(sendTimer);
        const gap = now() - lastSentAt;
        if (gap < MIN_SEND_GAP_MS) { sendTimer = setTimer(send, MIN_SEND_GAP_MS - gap); return; }
        const cur = localNow();
        if (!live() || !cur) return;
        const track = songSnapshot(cur.track, cur.durationMs);
        if (!track) return;
        lastSentAt = now();
        const g = gen;
        kaona.duoPlayback(id, { track, positionMs: cur.positionMs, playing: cur.playing, seq: ++seq }).then((r) => {
            if (g !== gen) return;
            const v = duoView(r && r.session && typeof r.session === 'object' ? r.session : r);
            if (v && v.playback && v.playback.version > lastVersion && v.playback.by && v.playback.by.toLowerCase() === myHandle().toLowerCase()) lastVersion = v.playback.version;
            if (v && v.version > versionOf(view) && view) view = { ...view, version: v.version };
        }).catch((e) => {
            if (g !== gen) return;
            if (e && e.status === 429) { sendTimer = setTimer(send, 1000); return; }
            // 409: not live (any more): the long poll says what it became.
            if (e && (e.status === 404 || e.status === 403 || e.status === 410)) finish('gone');
        });
    }

    function watch() {
        if (!tickTimer) { const tick = () => { check(); tickTimer = setTimer(tick, tickMs); }; tickTimer = setTimer(tick, tickMs); }
        const p = getPlayer();
        if (p && p !== watched && typeof p.on === 'function') {
            if (unsub) { try { unsub(); } catch { /* gone */ } }
            watched = p;
            unsub = p.on(() => { clearTimer(eventTimer); eventTimer = setTimer(check, 250); });
        }
    }

    // ----- start, stop ------------------------------------------------------------------------------------------

    function reset() {
        gen++;
        clearTimer(sendTimer); clearTimer(tickTimer); clearTimer(eventTimer);
        sendTimer = 0; tickTimer = 0; eventTimer = 0;
        if (unsub) { try { unsub(); } catch { /* gone */ } }
        unsub = null; watched = null;
        pending = null; baseline = null; hold = 0; lastVersion = 0; seeded = false; aliases.clear();
    }

    /**
     * Follow a session. `asInviter`: he asked (his song goes first once the other one joins); otherwise what
     * plays here waits for a gesture of his. `opts.loop: false` (the checks): no polling, handle() is called by hand.
     */
    function start(sessionId, { asInviter = false, first = null, loop: doLoop = true } = {}) {
        reset();
        id = String(sessionId || '');
        inviter = !!asInviter;
        view = null;
        if (!id) return;
        if (!inviter) { const l = localNow(); baseline = l ? { ...l, at: now() } : null; }
        if (first) handle(first);
        if (doLoop && id) loop(gen);
    }

    function finish(reason) {
        const last = snapshot();
        reset();
        view = null;
        id = '';
        onEnd(reason, last);
    }

    /** He leaves (« Quitter », « Annuler »): ended for both. */
    async function leave() {
        const was = id;
        if (!was) return;
        finish('left');
        try { await kaona.duoEnd(was); } catch { /* ended by the server on its own */ }
    }

    function snapshot() { return view ? { id: view.id, state: view.state, me: view.me, members: view.members } : (id ? { id, state: 'invited' } : null); }

    return {
        start, leave, stop: () => { reset(); view = null; id = ''; },
        get id() { return id; },
        get state() { return view ? view.state : (id ? 'invited' : ''); },
        get view() { return view; },
        // For the checks.
        _handle: handle, _check: check,
    };
}
