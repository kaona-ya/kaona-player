// « Suivre ma foulée » on the iPhone: the music's speed follows the runner's
// cadence (stride-core.js says how). This is the page's side:
// - the settings, `kaona:stride` in localStorage (this phone only, like
//   `kaona:speed`); whether the mode is on is not kept: it is off at each start;
// - the engine does the work (KaonaStride, at the end of WidgetBridge.swift:
//   the pedometer, the glide, the speed through its own `fx`), since the page
//   sleeps screen locked. It is told with the `stride` command and answers by
//   window.__kaonaStride: { there, running } to `ask` (it has a pedometer),
//   then while it runs { state: 'on', cadence, pace, speed }, or 'denied',
//   'unavailable', and 'off' when it stops by itself;
// - the speed itself is native-fx.js's: `drive` while the mode is on (the
//   manual control waits and shows it), the user's own setting back after.
//
// Nothing here on a computer, in a browser or on Android (no pedometer told
// to the page there): `available` stays false and the screens show nothing.

import { cleanStride, engineArgs, zoneOf, LIMITS } from './stride-core.js';

const KEY = 'kaona:stride';

export function createStride({ platform, fx, toast = () => {}, tr = (k) => k, storage = (typeof localStorage !== 'undefined' ? localStorage : null) } = {}) {
    const read = () => { try { return cleanStride(JSON.parse((storage && storage.getItem(KEY)) || 'null')); } catch { return cleanStride(null); } };
    const write = (v) => { try { if (storage) storage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode */ } };
    const can = !!(platform && platform.os === 'ios' && platform.nativeAudio && typeof platform.audioCommand === 'function' && fx && typeof fx.drive === 'function');
    let settings = read();
    let there = false;     // the engine has a pedometer (its answer to `ask`)
    let status = 'off';    // 'off' | 'asking' | 'on' | 'denied' | 'unavailable'
    let live = { cadence: null, pace: null, speed: 1 };
    const listeners = new Set();
    const notify = () => { for (const fn of listeners) { try { fn(); } catch { /* ignore */ } } };
    const running = () => status === 'on' || status === 'asking';
    const say = (args) => platform.audioCommand('stride', args);
    // What the engine runs with: the curve and the glide's numbers, and the
    // rest of the sound as native-fx.js says it (its speed is where it starts).
    // `own` is the user's own sound, for when the mode stops.
    const tell = (args) => say({ on: true, ...engineArgs(settings), fx: args, own: fx.ownArgs() });

    function stop(next) {
        status = next;
        live = { cadence: null, pace: null, speed: 1 };
        fx.drive(null);
        notify();
    }

    /// The engine's word.
    function hear(msg) {
        if (!msg || typeof msg !== 'object') return;
        if (typeof msg.there === 'boolean') there = msg.there;
        const s = msg.state;
        // Running there and not here: a page that started again. Off, as shown.
        if ((s === 'on' || msg.running === true) && !running()) { say({ on: false, own: fx.ownArgs() }); notify(); return; }
        // Stopped there while the page slept (its 'off' was not heard).
        if (msg.running === false && status === 'on') { stop('off'); return; }
        if (s === 'on') {
            status = 'on';
            live = {
                cadence: typeof msg.cadence === 'number' ? msg.cadence : null,
                pace: typeof msg.pace === 'number' ? msg.pace : null,
                speed: msg.speed > 0 ? msg.speed : live.speed,
            };
            fx.pace(live.speed);
        } else if (s === 'denied' || s === 'unavailable') {
            if (running()) { stop(s); toast(tr(s === 'denied' ? 'stride.denied' : 'stride.unavailable'), 7000); return; }
        } else if (s === 'off') {
            // By itself: a long time without running (KaonaStride.idleLimit).
            if (running()) { stop('off'); toast(tr('stride.stoppedIdle'), 5000); return; }
        }
        notify();
    }

    function turnOn() {
        if (!can || !there) return false;
        if (running()) return true;
        const own = fx.state();
        const start = own.preset === 'stretched' ? 1 : own.rate;
        status = 'asking';
        live = { cadence: null, pace: null, speed: start };
        fx.drive({ rate: start, keepPitch: settings.keepPitch, send: tell });
        notify();
        return true;
    }

    function turnOff() {
        if (!running()) { if (status !== 'off') { status = 'off'; notify(); } return; }
        // One word for both: the mode off and the user's own speed back.
        say({ on: false, own: fx.ownArgs() });
        stop('off');
    }

    function set(patch) {
        settings = cleanStride({ ...settings, ...patch });
        write(settings);
        if (running()) fx.drive({ rate: live.speed, keepPitch: settings.keepPitch, send: tell });
        notify();
        return true;
    }

    return {
        attach() {
            if (!can) return;
            globalThis.__kaonaStride = hear;
            say({ ask: true });
            // Back in front with the mode on: is it still running there?
            if (typeof document !== 'undefined' && document.addEventListener) {
                document.addEventListener('visibilitychange', () => { if (!document.hidden && running()) say({ ask: true }); });
            }
        },
        /// The phone can do it: the screens show the mode.
        get available() { return can && there; },
        get on() { return running(); },
        state: () => ({
            available: can && there,
            on: running(),
            status,
            settings: { ...settings },
            cadence: live.cadence,
            pace: live.pace,
            speed: live.speed,
            zone: status === 'on' && live.cadence != null ? zoneOf(settings, live.cadence) : null,
        }),
        turnOn,
        turnOff,
        toggle: () => (running() ? (turnOff(), false) : turnOn()),
        set,
        /// « C'est mon allure normale »: the cadence now is the reference; the
        /// sprint's threshold stays as far above it as it was.
        capture() {
            const c = live.cadence;
            if (status !== 'on' || !(c >= LIMITS.ref[0])) return false;
            const ref = Math.min(LIMITS.ref[1], Math.round(c));
            return set({ ref, sprintAt: ref + (settings.sprintAt - settings.ref) });
        },
        /// The simulator only (KaonaStride ignores it on a phone): a cadence
        /// played without moving, [[seconds, steps per minute], …].
        fake(seq) {
            if (!can || !platform.simulator) return false;
            say({ fake: seq });
            return true;
        },
        get canFake() { return can && !!platform.simulator; },
        onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    };
}
