// Speed and effects on the phones (Réglages › Vitesse et effets): the
// desktop's « Slowed + reverb », « Slowed more », « Sped up » and
// « Stretched » (desktop-fx.js, Web Audio), played here by the phone's own
// engine (KaonaFx.swift on the iPhone, KaonaFx.kt on Android, the `fx`
// command).
//
// The settings are the desktop's: `kaona:speed` in localStorage (this device
// only, never synced), the same presets and the same clean(), plus « Garder
// la hauteur ». What changes on a phone:
// - the speed is the player's own (AVPlayer's rate, ExoPlayer's
//   PlaybackParameters); the pitch follows it, the « slowed » sound, as
//   preservesPitch = false on the desktop, or stays (keepPitch);
// - the reverb is a dark hall in the engine (the desktop's impulse convolved
//   in the iPhone's audio tap, Freeverb's combs in an AudioProcessor on
//   Android), with the desktop's wet and direct levels;
// - « Stretched » is the player slowed down, pitch kept, 2 to 32 times on the
//   iPhone (1/32, `.spectral`'s limit) and 2 to 10 on Android (0.1, Sonic's),
//   with PaulStretch's smear (its window, phases drawn at random); the desktop
//   goes to 200 on the whole decoded song. Here the native queue, the lock
//   screen and the downloads go on as they are. Past 32 times the iPhone does
//   as the desktop: its engine decodes the song and stretches it by PaulStretch
//   itself (KaonaStretch, KaonaFx.swift), up to 200. A song it cannot read
//   apart (an HLS stream) stays at the player's 32, and the engine says so
//   (window.__kaonaStretch): its clock, a toast and a line under the controls;
// - the clock: the engine says where it is in the song, the player's element
//   (native-audio.js, setClock) runs that position at the chosen speed and,
//   stretched, counts it stretched like the desktop's « horloge étirée »:
//   3 min at 8× is 24 min on the bar.

import { t } from './i18n.js';
import { strictPlayingNow, onStrictPlaying } from './spotify-strict.js';

export const PRESETS = Object.freeze([
    { id: 'normal', name: 'Normal', rate: 1, reverb: false },
    { id: 'slowed', name: 'Slowed + reverb', rate: 0.85, reverb: true },
    { id: 'slower', name: 'Slowed more', rate: 0.75, reverb: true },
    { id: 'sped', name: 'Sped up', rate: 1.2, reverb: false },
    { id: 'stretched', name: 'Stretched', rate: 1, reverb: true, mode: true },
]);

const ETIRE = 'stretched';
const ANCIEN = 'paulstretch';
export const MIN = 0.7;
export const MAX = 1.25;
export const WET = 0.35;
export const DIRECT = 0.85;
export const DEFAULT_DOOR = 0.35;
export const PS = Object.freeze({
    stretch: 8,
    wet: 0.5,
    window: 0.4,
    MIN: 2,
    MAX: 200,
    WINDOWS: Object.freeze([0.1, 0.2, 0.4, 0.8]),
});
/// The iPhone's most: its engine stretches the song itself (KaonaStretch), as the desktop.
export const IOS_STRETCH_MAX = 200;
/// AVPlayer's slowest rate with the pitch kept (`.spectral`): 1/32. Up to there
/// the player slows the song; past it KaonaStretch plays, and a song it cannot
/// read stays at this.
export const IOS_PLAYER_STRETCH_MAX = 32;
/// ExoPlayer's slowest speed (Sonic): 0.1.
export const ANDROID_STRETCH_MAX = 10;

const r3 = (v) => Math.round(v * 1000) / 1000;
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const borne = (v, a, b) => Math.min(b, Math.max(a, v));
const CURSEUR = 100;

// The same as speed-fx.js (the slider of « Stretched », the stored settings):
// one day a shared module, once the desktop's effects are on main.
export function sliderToStretch(v) {
    const k = borne(num(+v, 0) / CURSEUR, 0, 1);
    const s = PS.MIN * Math.pow(PS.MAX / PS.MIN, k);
    return borne(s < 10 ? Math.round(s * 2) / 2 : Math.round(s), PS.MIN, PS.MAX);
}

export const stretchToSlider = (s) =>
    Math.round((CURSEUR * Math.log(borne(num(+s, PS.stretch), PS.MIN, PS.MAX) / PS.MIN)) / Math.log(PS.MAX / PS.MIN));

/// Continuous acoustic parameters for the « Club outside » (behind the door)
/// effect as `door` moves from 0 (heavy muffled wall) to 1 (near the door).
export function clubParams(door = DEFAULT_DOOR) {
    const d = borne(num(door, DEFAULT_DOOR), 0, 1);
    return {
        door: r3(d),
        lp1Hz: Math.round(115 * Math.pow(820 / 115, d)),
        lp1Q: r3(0.85 - 0.15 * d),
        lp2Hz: Math.round(170 * Math.pow(1350 / 170, d)),
        lp2Q: r3(0.95 - 0.25 * d),
        subGainDb: r3(7.5 - 3.5 * d),
        midCutDb: r3(-10 + 5 * d),
        wetGain: r3(0.42 - 0.14 * d),
        dryGain: r3(0.76 + 0.14 * d),
    };
}

export function clean(s) {
    const o = s && typeof s === 'object' ? s : {};
    const id = o.preset === ANCIEN ? ETIRE : o.preset;
    const p = PRESETS.find((x) => x.id === id) || null;
    const ps = {
        stretch: Math.round(borne(num(o.stretch, PS.stretch), PS.MIN, PS.MAX) * 10) / 10,
        wet: Math.round(borne(num(o.wet, PS.wet), 0, 1) * 100) / 100,
        window: r3(borne(num(o.window, PS.window), 0.05, 1)),
        club: !!o.club,
        door: r3(borne(num(o.door, DEFAULT_DOOR), 0, 1)),
    };
    if (p && p.mode) return Object.assign({ preset: p.id, rate: 1, reverb: o.reverb == null ? true : !!o.reverb }, ps);
    const brut = typeof o.rate === 'number' && Number.isFinite(o.rate) ? o.rate : (p ? p.rate : 1);
    const rate = r3(Math.min(MAX, Math.max(MIN, brut)));
    const reverb = o.reverb == null ? !!(p && p.reverb) : !!o.reverb;
    const q = PRESETS.find((x) => !x.mode && Math.abs(x.rate - rate) < 0.0005 && x.reverb === reverb);
    return Object.assign({ preset: q ? q.id : 'custom', rate, reverb }, ps);
}

export const mixReverb = (s) =>
    s && (s.preset === ETIRE || s.preset === ANCIEN)
        ? { wet: r3(0.9 * s.wet), direct: r3(1 - 0.55 * s.wet) }
        : { wet: WET, direct: DIRECT };

/// The desktop's settings plus the phone's own « Garder la hauteur ».
export const cleanNative = (s) => Object.assign(clean(s), { keepPitch: !!(s && s.keepPitch) });

/// How many times « Stretched » slows the song here (2 to the engine's most).
export const clampStretch = (st, max = IOS_STRETCH_MAX) => Math.min(max, Math.max(PS.MIN, num(st && st.stretch, PS.stretch)));
export const iosStretch = (st) => clampStretch(st, IOS_STRETCH_MAX);

/// The engine's speed, and how the player's clock counts it.
export function clockOf(st, max = IOS_STRETCH_MAX) {
    if (st && st.preset === ETIRE) {
        const k = clampStretch(st, max);
        return { rate: 1 / k, scale: k };
    }
    return { rate: st ? num(st.rate, 1) : 1, scale: 1 };
}

/// What the `fx` command tells the engine (KaonaFx.set on the iPhone and on Android).
export function nativeFxArgs(st, max = IOS_STRETCH_MAX) {
    const stretched = !!st && st.preset === ETIRE;
    const m = mixReverb(st);
    return {
        rate: clockOf(st, max).rate,
        keepPitch: stretched || !!(st && st.keepPitch),
        reverb: !!(st && st.reverb),
        wet: m.wet,
        direct: m.direct,
        smear: stretched,
        window: stretched ? st.window : PS.window,
        // How many times, for the engine that stretches by itself past the
        // player's slowest rate (KaonaStretch on the iPhone); 1: not stretched.
        stretch: stretched ? clampStretch(st, max) : 1,
    };
}

const SPEED_KEY = 'kaona:speed';

export function createNativeFx({ platform, getPlayer = () => null, toast = () => {}, storage = (typeof localStorage !== 'undefined' ? localStorage : null) } = {}) {
    const read = () => { try { return cleanNative(JSON.parse((storage && storage.getItem(SPEED_KEY)) || 'null')); } catch { return cleanNative(null); } };
    const write = (v) => { try { if (storage) storage.setItem(SPEED_KEY, JSON.stringify(v)); } catch { /* private mode */ } };
    let st = read();
    let ready = false; // the engine answered `fx`: it has the effects
    const listeners = new Set();
    const element = () => { const p = getPlayer(); return p ? p._audio : null; };
    const os = platform && platform.os;
    const max = os === 'android' ? ANDROID_STRETCH_MAX : IOS_STRETCH_MAX;
    // The phones' engines only (KaonaFx.swift, KaonaFx.kt): the page's own
    // element is the desktop's business (desktop-fx.js).
    const native = () => {
        const el = element();
        return !!((os === 'ios' || os === 'android') && typeof platform.audioCommand === 'function' && el && el.__native);
    };
    const notify = () => { for (const fn of listeners) { try { fn(st); } catch { /* ignore */ } } };
    // A song the iPhone's engine could not stretch itself (KaonaStretch: an
    // HLS stream, a file it cannot read): { src, max }, the player's own
    // slowest for that one. The engine says it for each song past that rate.
    let limit = null;
    // The address the engine has, which is the one it names: for a SoundCloud
    // song `src` is the player's placeholder (stream-element.js), not that.
    const srcOf = (el) => (el ? el.currentSrc || el.src : '');
    const maxNow = () => (limit && srcOf(element()) === limit.src ? Math.min(max, limit.max) : max);
    const limited = () => st.preset === ETIRE && maxNow() < max && clampStretch(st, max) > maxNow();
    const setClock = () => { const el = element(); if (ready && el && typeof el.setClock === 'function') el.setClock(clockOf(effective(), maxNow())); };

    // « Suivre ma foulée » (stride.js): while it is on, the speed is the
    // runner's, { rate, keepPitch, send(args) }. The user's own settings wait
    // as they are (and are still saved); their reverb stays, « Stretched » does not.
    let driver = null;
    // Strict Spotify: while a Spotify song plays the engine is told nothing but the plain settings.
    const effective = () => (strictPlayingNow()
        ? { ...st, preset: 'normal', rate: 1, reverb: false, club: false }
        : driver
        ? { ...st, preset: 'custom', rate: driver.rate, keepPitch: !!driver.keepPitch, reverb: st.preset === ETIRE ? false : st.reverb }
        : st);
    function clock() {
        const el = element();
        if (ready && el && typeof el.setClock === 'function') el.setClock(clockOf(effective(), maxNow()));
    }

    function send() {
        if (!native()) return;
        const args = nativeFxArgs(effective(), max);
        // Driven, the engine keeps the speed: everything else goes with its own command.
        if (driver) driver.send(args);
        else platform.audioCommand('fx', args);
        clock();
    }

    // The engine's word about the song it has (window.__kaonaStretch):
    // { src, ok, max, preparing }. Said again after each `fx` command.
    // `preparing`: not heard yet (a server's song comes to the phone first).
    let told = '';      // the song whose limit was said (once a song)
    let preparing = ''; // the song being prepared
    const waiting = () => !!preparing && st.preset === ETIRE && srcOf(element()) === preparing;
    function onStretch(m) {
        if (!m || typeof m.src !== 'string') return;
        limit = m.ok === false ? { src: m.src, max: borne(num(m.max, IOS_PLAYER_STRETCH_MAX), PS.MIN, max) } : null;
        setClock();
        const now = limited() ? limit.src : '';
        const busy = m.ok !== false && m.preparing ? m.src : '';
        if (now === told && busy === preparing) return;
        const say = now && now !== told;
        told = now;
        preparing = busy;
        if (say) toast(t('fxView.stretchLimited', { max: limit.max }), 6000);
        notify();
    }

    function apply({ save = true } = {}) {
        if (save) write(st);
        send();
        notify();
    }

    // « Stretched » and the reverb go through the engine's tap, which AVFoundation
    // gives on a file, not on an HLS stream (KaonaFx.swift): from then on
    // SoundCloud's MP3 file is asked for (soundcloud.js pickStream), and a
    // SoundCloud song playing starts again so the effect applies to it now
    // (Lucas, 3 Nov.: the stretch did nothing on a streamed song).
    const wantsFile = () => os === 'ios' && (st.preset === ETIRE || !!st.reverb);
    function tellStream(before) {
        globalThis.__kaonaFxWantsFile = wantsFile();
        if (before || !wantsFile()) return;
        const p = getPlayer();
        const s = p && typeof p.state === 'function' ? p.state() : null;
        const t = s && s.trackData;
        if (!s || !s.track || !t || t.service !== 'soundcloud' || typeof p.playNext !== 'function') return;
        p.playNext([s.track]);
        p.next();
    }
    const set = (next) => { const before = wantsFile(); st = cleanNative({ ...st, ...next }); apply(); tellStream(before); return true; };

    return {
        /// At start: the engine gets this device's settings (they are not synced).
        attach() {
            if (!native()) return;
            // The engine's answer to `fx` (KaonaFx.swift): it has the effects.
            // An older build says nothing: no section, the clock as it was.
            globalThis.__kaonaFx = () => { if (ready) return; ready = true; send(); notify(); };
            onStrictPlaying(() => { send(); notify(); });
            if (os === 'ios') {
                globalThis.__kaonaStretch = onStretch;
                // Back on screen: the engine went on alone meanwhile, its words
                // lost; asked again, it says where the song there stands.
                if (typeof document !== 'undefined' && document.addEventListener) {
                    document.addEventListener('visibilitychange', () => { if (!document.hidden && ready && st.preset === ETIRE) send(); });
                }
            }
            // With the first song: the engine is in charge by then (a command
            // before it would hand it the lock screen with nothing to play).
            const el = element();
            if (el.src) send();
            else el.addEventListener('loadstart', () => send(), { once: true });
            globalThis.__kaonaFxWantsFile = wantsFile();
        },
        get supported() { return native() && ready; },
        get kind() { return os; },
        /// A strict Spotify song is playing: the controls wait (fx-view.js).
        get blocked() { return strictPlayingNow(); },
        get stretchMax() { return max; },
        /// Under the controls of « Stretched » (fx-view.js): a song that stays at
        /// the player's slowest, or one the engine is still preparing.
        stretchState: () => ({ phase: 'paused', note: limited() ? t('fxView.stretchLimited', { max: limit.max }) : (waiting() ? t('stretch.loading') : '') }),
        state: () => ({ ...st }),
        get active() { return st.preset !== 'normal' || Math.abs(st.rate - 1) > 0.001 || !!st.reverb || !!st.club; },
        setPreset(id) {
            const p = PRESETS.find((x) => x.id === id);
            if (!p) return false;
            return set({ preset: p.id, rate: p.rate, reverb: p.reverb });
        },
        setRate(r) {
            const v = +r;
            if (!Number.isFinite(v)) return false;
            return set({ preset: undefined, rate: v });
        },
        setReverb(on) { return set({ preset: st.preset === ETIRE ? ETIRE : undefined, reverb: !!on }); },
        setClub(on) { return set({ club: !!on }); },
        setDoor(d) { return set({ door: +d }); },
        setKeepPitch(on) { return set({ keepPitch: !!on }); },
        setStretch(next) { return set({ ...next, preset: ETIRE }); },
        reset() { st = cleanNative({ preset: 'normal', rate: 1, reverb: false, club: false, door: DEFAULT_DOOR, keepPitch: st.keepPitch }); apply(); return true; },
        /// « Suivre ma foulée » takes the speed ({ rate, keepPitch, send }) or
        /// gives it back (null): the user's own setting is the engine's again.
        drive(d) {
            driver = d && typeof d.send === 'function' ? { rate: num(d.rate, 1), keepPitch: !!d.keepPitch, send: d.send } : null;
            send();
            notify();
        },
        /// The speed the engine says it plays at while driven: the clock and the screen follow.
        pace(rate) {
            if (!driver || !(rate > 0) || Math.abs(rate - driver.rate) < 0.0005) return;
            driver.rate = rate;
            clock();
            notify();
        },
        /// The speed being driven, or null: the manual control then shows it and waits.
        get driven() { return driver ? { rate: driver.rate, keepPitch: driver.keepPitch } : null; },
        /// What the engine is told with the user's own settings (the driver's way back).
        ownArgs: () => nativeFxArgs(st, max),
        onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    };
}
