// Kaolu Player: one sleep timer for Musique and Vidéo. The shell holds it
// (player/shell-lib.js, createSleepClock: it outlives both frames' pages), set
// from either mode and shown in both. This is Kaona Music's side of it, with
// the interface of its own timer (sleep-timer.js), so that the queue screen,
// the bar's moon, the phone's sheet and Réglages draw it as they did:
//   - a time in minutes, or « à la fin du titre », asked of the shell;
//   - when the shell says the time has come, the music ends as it always did
//     (softStop: the volume goes down, then pause);
//   - « à la fin du titre »: watched here, and said to the shell once stopped
//     (Kaona Video watches its film's end the same way; the first one wins).
//
// The iPhone: its page sleeps behind a locked screen while the engine plays
// (KaonaAudio.swift), and a timer of the page then never comes. The engine is
// told the time (`native`, the `sleep` command): it fades out and pauses by
// itself, on its own clock, a moment before the shell's time. Awake, the page
// finds the music paused and has nothing left to do.
//
// Kaona Music on its own (no shell above it) keeps its timer as it was.

import { t } from './i18n.js';
import { createSleepTimer, softStop } from './sleep-timer.js';
import { playUiSound } from './kaona-kit.js';

const FADE_MS = 4000;
const FADE_STEPS = 12;
// The engine has finished this long before the shell's time.
const NATIVE_LEAD_MS = 300;

const playerShell = () => {
    try { return typeof window !== 'undefined' && window.parent !== window && window.parent.kaonaPlayer ? window.parent.kaonaPlayer : null; } catch { return null; }
};
const inPlayerPage = () => typeof document !== 'undefined' && !!document.documentElement && !!document.documentElement.dataset && document.documentElement.dataset.inPlayer === '1';

/// `shell()`: the shell's `sleep` (or null while it is not there); `native(msg)`:
/// the engine's `sleep` command on the iPhone, null elsewhere.
export function createSharedSleep({ shell, getPlayer, toast = null, native = null, fadeMs = FADE_MS, fadeSteps = FADE_STEPS, retryMs = 400, now = () => Date.now() } = {}) {
    // Until the shell is there (this page can start before its module): Music's own timer.
    const local = createSleepTimer({ getPlayer, toast });
    const listeners = new Set();
    let st = { active: false, kind: null, endAt: 0, minutes: 0, by: null };
    let joined = false;
    let offTrack = null;
    let runId = 0;
    let watchTries = 0;

    const emit = () => { for (const f of [...listeners]) { try { f(status()); } catch { /* a listener's own */ } } };
    local.onChange(() => { if (!joined) emit(); });

    function status() {
        if (!joined) return local.status();
        const mode = !st.active ? null : st.kind === 'end' ? 'track' : 'minutes';
        const remainingMs = mode === 'minutes' ? Math.max(0, st.endAt - now()) : null;
        return {
            active: !!mode,
            mode,
            value: !mode ? 'off' : mode === 'track' ? 'track' : String(Math.max(1, Math.round(remainingMs / 60000))),
            endAt: mode === 'minutes' ? st.endAt : 0,
            remainingMs,
            tracksRemaining: mode === 'track' ? 1 : null,
            longFade: false,
            shared: true,
        };
    }

    function unwatch() {
        if (offTrack) { try { offTrack(); } catch { /* gone */ } offTrack = null; }
    }

    // « À la fin du titre »: the song changes, playback stops there, and the shell is told.
    function watchTrackEnd() {
        unwatch();
        const p = getPlayer();
        if (!p || typeof p.on !== 'function') {
            // The player is made after the app's first screen: looked for again, a few times.
            if (watchTries++ < 40) setTimeout(() => { if (joined && st.active && st.kind === 'end' && !offTrack) watchTrackEnd(); }, retryMs);
            return;
        }
        watchTries = 0;
        let current = p.state().track;
        offTrack = p.on(() => {
            const s = p.state();
            if (!s.track || s.track === current) return;
            if (!current) { current = s.track; return; }
            unwatch();
            p.pause();
            const sh = shell();
            if (sh) sh.ended('music');
            playUiSound('notify');
            if (toast) toast(t('sleepTimer.stoppedAtEnd'));
        });
    }

    function armNative(why) {
        if (!native) return;
        if (st.active && st.kind === 'minutes') native({ at: st.endAt - NATIVE_LEAD_MS, fade: fadeMs / 1000 });
        else if (st.active && st.kind === 'end') native({ track: true });
        // The time has come: the engine is ending the music itself, it is not interrupted.
        else if (why !== 'fired') native({});
    }

    function onShell(next, why) {
        st = next && typeof next === 'object' ? { ...next } : { active: false, kind: null, endAt: 0, minutes: 0, by: null };
        // A fade under way belongs to the timer that started it.
        if (why === 'set' || why === 'cancel') runId++;
        if (st.active && st.kind === 'end') watchTrackEnd(); else unwatch();
        armNative(why);
        emit();
    }

    // The shell's time has come. True when the music was stopped here.
    async function stop({ late = false } = {}) {
        const p = getPlayer();
        if (!p || !p.state().playing) return false;
        if (native) {
            // The engine has faded it out and paused it already. Still playing: woken long after the
            // time, the listener has started it again since (left alone); else a sound the engine
            // does not play (a fallback's), paused now.
            if (late) return false;
            p.pause();
        } else {
            const myRun = ++runId;
            const done = await softStop(p, { durationMs: fadeMs, steps: fadeSteps, alive: () => myRun === runId });
            if (!done) return false;
        }
        playUiSound('notify');
        if (toast) toast(t('sleepTimer.stopped'));
        return true;
    }

    function join() {
        if (joined) return true;
        const sh = shell();
        if (!sh || typeof sh.join !== 'function') return false;
        // A timer started here before the shell was there goes to it.
        const was = local.status();
        local.cancel(true);
        joined = true;
        sh.join('music', {
            onChange: onShell,
            stop,
            playing: () => { const p = getPlayer(); return p && p.state().playing ? 'track' : false; },
        });
        if (was.active && !st.active) {
            if (was.mode === 'minutes') sh.set({ minutes: Math.max(1, Math.round((was.remainingMs || 0) / 60000)) }, 'music');
            else sh.set({ end: true }, 'music');
        }
        return true;
    }
    if (!join()) {
        let tries = 0;
        const again = setInterval(() => { if (join() || ++tries > 60) clearInterval(again); }, retryMs);
    }

    function setMinutes(minutes) {
        const n = Math.round(Number(minutes));
        if (!(n >= 1)) return;
        if (!join()) { local.setMinutes(n); return; }
        shell().set({ minutes: n }, 'music');
        if (toast) toast(t('sleepTimer.willStopIn', { minutes: n }));
    }

    function setEndOfTrack() {
        if (!join()) { local.setEndOfTrack(); return; }
        shell().set({ end: true }, 'music');
        if (toast) toast(t('sleepTimer.willStopAtEnd'));
    }

    function cancel(silent = false) {
        if (!join()) { local.cancel(silent); return; }
        const was = st.active;
        shell().cancel();
        if (was && !silent && toast) toast(t('sleepTimer.cancelled'));
    }

    // A value of the screens' lists: 'off', 'track', or minutes. What Music's own timer has more
    // (« après 3 titres », « fin de l'album », the long fade) is not offered in Kaolu Player
    // (sleepOptions); asked anyway, it is the nearest of the shared ones.
    function apply(value) {
        const v = String(value || '');
        if (v === 'off' || !v) return cancel();
        if (v === 'track' || v === 'context' || v.startsWith('tracks:')) return setEndOfTrack();
        const n = Number(v.startsWith('long:') ? v.slice(5) : v);
        if (n > 0) setMinutes(n);
    }

    return {
        status,
        setMinutes,
        setEndOfTrack,
        setTracksCount: () => setEndOfTrack(),
        setEndOfContext: () => setEndOfTrack(),
        setLongFade: () => {},
        cancel,
        apply,
        onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    };
}

/// Kaona Music's sleep timer: its own, or inside Kaolu Player the shared one.
export function createAppSleepTimer({ getPlayer, toast, platform = null } = {}) {
    if (!inPlayerPage()) return createSleepTimer({ getPlayer, toast });
    const native = platform && platform.os === 'ios' && platform.nativeAudio && typeof platform.audioCommand === 'function'
        ? (msg) => platform.audioCommand('sleep', msg)
        : null;
    return createSharedSleep({ shell: () => { const kp = playerShell(); return kp && kp.sleep ? kp.sleep : null; }, getPlayer, toast, native });
}
