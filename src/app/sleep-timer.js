// The sleep timer: after N minutes, after N tracks, or at the end of the
// current track / album / playlist context, the volume fades out, playback
// pauses and the volume comes back for next time. Supports both a quick 4 s
// fade and a gentle 2-minute progressive slope ("fondu doux").

import { t } from './i18n.js';
import { playUiSound } from './kaona-kit.js';

const FADE_STEPS = 12;
const FADE_MS = 4000;
const LONG_FADE_MS = 120000;
const LONG_FADE_STEPS = 24;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// The gentle ending: the volume goes down in steps, playback pauses, and the
// volume comes back for next time. `alive()` false on the way (a cancel,
// another timer): the level is put back and nothing is paused.
export async function softStop(p, { durationMs = FADE_MS, steps = FADE_STEPS, alive = () => true } = {}) {
    if (!p) return false;
    const st0 = p.state ? p.state() : {};
    const v0 = Number.isFinite(st0.volume) ? st0.volume : 1;
    const stepCount = Math.max(1, steps);
    const stepWait = Math.max(1, durationMs / stepCount);
    for (let i = 1; i <= stepCount; i++) {
        if (!alive()) {
            p.setVolume(v0);
            return false;
        }
        p.setVolume(v0 * (1 - i / stepCount));
        await wait(stepWait);
    }
    if (!alive()) {
        p.setVolume(v0);
        return false;
    }
    p.pause();
    p.setVolume(v0);
    return true;
}

export function createSleepTimer({ getPlayer, toast, fadeSteps = FADE_STEPS, fadeMs = FADE_MS, longFadeMs = LONG_FADE_MS } = {}) {
    let mode = null; // 'minutes' | 'track' | 'tracks' | 'context' | null
    let endAt = 0;
    let tracksRemaining = null;
    let longFade = false;
    let longFadeDefault = false;
    let timer = null;
    let unsubscribe = null;
    // A fade belongs to the timer that started it: a cancel, or a new timer,
    // during the fade stops it (and never pauses nor cancels the new one).
    let runId = 0;
    const listeners = new Set();
    const emit = () => { for (const f of listeners) f(status()); };

    function currentOptionValue() {
        if (!mode) return 'off';
        if (mode === 'track') return 'track';
        if (mode === 'tracks') return `tracks:${tracksRemaining}`;
        if (mode === 'context') return 'context';
        const mins = Math.max(1, Math.round((endAt - Date.now()) / 60000));
        return longFade ? `long:${mins}` : String(mins);
    }

    function status() {
        return {
            active: !!mode,
            mode,
            value: currentOptionValue(),
            endAt,
            remainingMs: mode === 'minutes' ? Math.max(0, endAt - Date.now()) : null,
            tracksRemaining: mode === 'track' ? 1 : mode === 'tracks' ? tracksRemaining : null,
            longFade: mode === 'minutes' ? longFade : false,
        };
    }

    const stopSoftly = (durationMs = fadeMs, steps = fadeSteps, myRun = runId) =>
        softStop(getPlayer(), { durationMs, steps, alive: () => myRun === runId });

    function cancel(silent = false) {
        runId++;
        clearTimeout(timer);
        timer = null;
        if (unsubscribe) { unsubscribe(); unsubscribe = null; }
        const was = mode;
        mode = null;
        endAt = 0;
        tracksRemaining = null;
        longFade = false;
        emit();
        if (was && !silent && toast) toast(t('sleepTimer.cancelled'));
    }

    function setMinutes(minutes, { longFade: useLongFade = longFadeDefault } = {}) {
        cancel(true);
        const myRun = ++runId;
        mode = 'minutes';
        longFade = !!useLongFade;
        const totalMs = minutes * 60000;
        endAt = Date.now() + totalMs;
        const actualFadeMs = longFade ? Math.min(longFadeMs, Math.floor(totalMs * 0.5)) : 0;
        const delayMs = Math.max(0, totalMs - actualFadeMs);

        timer = setTimeout(async () => {
            if (myRun !== runId || mode !== 'minutes') return;
            const done = actualFadeMs > fadeMs
                ? await stopSoftly(actualFadeMs, LONG_FADE_STEPS, myRun)
                : await stopSoftly(fadeMs, fadeSteps, myRun);
            if (!done || myRun !== runId) return;
            cancel(true);
            playUiSound('notify');
            if (toast) toast(t('sleepTimer.stopped'));
        }, delayMs);
        emit();
        if (toast) toast(t('sleepTimer.willStopIn', { minutes }) + (longFade ? t('sleepTimer.softFadeNote') : ''));
    }

    // Stops after `count` tracks finish (1 = end of current track).
    function setTracksCount(count = 1) {
        const p = getPlayer();
        if (!p) return;
        const n = Math.max(1, Math.floor(Number(count) || 1));
        cancel(true);
        mode = n === 1 ? 'track' : 'tracks';
        tracksRemaining = n;
        let current = p.state().track;
        unsubscribe = p.on(() => {
            const st = p.state();
            if (st.track && st.track !== current) {
                current = st.track;
                tracksRemaining -= 1;
                if (tracksRemaining <= 0) {
                    p.pause();
                    cancel(true);
                    playUiSound('notify');
                    if (toast) toast(n === 1 ? t('sleepTimer.stoppedAtEnd') : t('sleepTimer.stoppedAfterTracks', { n }));
                } else {
                    emit();
                }
            }
        });
        emit();
        if (toast) {
            toast(n === 1 ? t('sleepTimer.willStopAtEnd') : t('sleepTimer.willStopAfterTracks', { n }));
        }
    }

    function setEndOfTrack() {
        return setTracksCount(1);
    }

    // Stops when the current album / playlist / queue context finishes or changes.
    function setEndOfContext() {
        const p = getPlayer();
        if (!p) return;
        cancel(true);
        mode = 'context';
        const st0 = p.state();
        const startCtxKey = (st0.ctx && st0.ctx.key) || '';
        let currentTrack = st0.track;
        const isLastTrack = () => {
            const q = typeof p.queue === 'function' ? p.queue() : null;
            if (!q) return false;
            const userLen = Array.isArray(q.queue) ? q.queue.length : 0;
            const nextLen = Array.isArray(q.next) ? q.queue ? q.next.length : 0 : 0;
            return userLen === 0 && nextLen === 0;
        };
        let wasAtEnd = isLastTrack();

        unsubscribe = p.on(() => {
            const st = p.state();
            const curCtxKey = (st.ctx && st.ctx.key) || '';
            // Context changed or last track finished/looped
            if ((startCtxKey && curCtxKey && curCtxKey !== startCtxKey) ||
                (wasAtEnd && st.track && st.track !== currentTrack) ||
                (wasAtEnd && currentTrack && !st.playing && !st.track)) {
                p.pause();
                cancel(true);
                playUiSound('notify');
                if (toast) toast(t('sleepTimer.stoppedAtContextEnd'));
                return;
            }
            currentTrack = st.track;
            wasAtEnd = isLastTrack();
        });
        emit();
        if (toast) toast(t('sleepTimer.willStopAtContextEnd'));
    }

    function setLongFade(enabled) {
        longFadeDefault = !!enabled;
        if (mode === 'minutes' && endAt > Date.now()) {
            const remMins = Math.max(1, Math.round((endAt - Date.now()) / 60000));
            setMinutes(remMins, { longFade: longFadeDefault });
        }
    }

    // Applies a value of the selects of the UI: 'off', 'track', 'tracks:N', 'context', 'long:M' or minutes.
    function apply(value) {
        const v = String(value || '');
        if (v === 'off' || !v) return cancel();
        if (v === 'track' || v === 'tracks:1') return setEndOfTrack();
        if (v.startsWith('tracks:')) {
            const n = Number(v.slice(7));
            if (n > 0) return setTracksCount(n);
        }
        if (v === 'context') return setEndOfContext();
        if (v.startsWith('long:')) {
            const m = Number(v.slice(5));
            if (m > 0) return setMinutes(m, { longFade: true });
        }
        const n = Number(v);
        if (n > 0) setMinutes(n);
    }

    return {
        status,
        setMinutes,
        setEndOfTrack,
        setTracksCount,
        setEndOfContext,
        setLongFade,
        cancel,
        apply,
        onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    };
}

// Inside Kaolu Player (frame-boot.js marks the page): one timer for Musique and
// Vidéo, the shell's (sleep-shared.js), with the choices both modes offer.
const inKaonaPlayer = () => typeof document !== 'undefined' && !!document.documentElement && !!document.documentElement.dataset && document.documentElement.dataset.inPlayer === '1';
export const SHARED_SLEEP_MINUTES = [15, 30, 45, 60];
const sharedSleepOptions = () => [
    ['off', t('sleepTimer.off')],
    ...SHARED_SLEEP_MINUTES.map((n) => [String(n), n % 60 ? t('sleepTimer.optMinutes', { n }) : t('sleepTimer.optHours', { h: n / 60 })]),
    ['track', t('sleepTimer.endOfTrack')],
];

// The choices, in the interface's language.
export const sleepOptions = () => inKaonaPlayer() ? sharedSleepOptions() : [
    ['off', t('sleepTimer.off')],
    ['5', t('sleepTimer.optMinutes', { n: 5 })],
    ['10', t('sleepTimer.optMinutes', { n: 10 })],
    ['15', t('sleepTimer.optMinutes', { n: 15 })],
    ['30', t('sleepTimer.optMinutes', { n: 30 })],
    ['long:30', t('sleepTimer.optMinutes', { n: 30 }) + t('sleepTimer.softFadeSuffix')],
    ['45', t('sleepTimer.optMinutes', { n: 45 })],
    ['60', t('sleepTimer.optHours', { h: 1 })],
    ['long:60', t('sleepTimer.optHours', { h: 1 }) + t('sleepTimer.softFadeSuffix')],
    ['90', t('sleepTimer.optHoursMinutes', { h: 1, m: 30 })],
    ['120', t('sleepTimer.optHours', { h: 2 })],
    ['track', t('sleepTimer.endOfTrack')],
    ['tracks:3', t('sleepTimer.afterTracks', { n: 3 })],
    ['tracks:5', t('sleepTimer.afterTracks', { n: 5 })],
    ['context', t('sleepTimer.endOfContext')],
];

// What the UI shows for a running timer.
export function sleepLabel(st) {
    if (!st || !st.active) return '';
    if (st.mode === 'track') return t('sleepTimer.atTrackEnd');
    if (st.mode === 'tracks') {
        const n = st.tracksRemaining || 1;
        return n === 1 ? t('sleepTimer.atTrackEnd') : t('sleepTimer.inTracks', { n });
    }
    if (st.mode === 'context') return t('sleepTimer.atContextEnd');
    const m = Math.max(1, Math.ceil((st.remainingMs || 0) / 60000));
    const timeStr = m >= 60 ? t('sleepTimer.inHours', { h: Math.floor(m / 60), m: m % 60 }) : t('sleepTimer.inMinutes', { m });
    return st.longFade ? timeStr + t('sleepTimer.softFadeSuffix') : timeStr;
}
