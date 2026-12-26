// Speed and effects on the desktop (Réglages › Vitesse et effets, and the
// bar's button, fx-popover.js): the presets of Uppwind's player, « Slowed +
// reverb », « Slowed more », « Sped up » and « Stretched », plus « Club
// outside » (behind the door), with the same settings and the same face as the
// iPhone's (native-fx.js), done here by the page:
// - the speed is the player's element's own (playbackRate, kept across songs
//   by defaultPlaybackRate); the pitch follows it, the « slowed » sound, unless
//   « Garder la hauteur »;
// - the reverb and « Club outside » live in the Web Audio graph
//   (reverb.js, audio-output.js graph()), so in the desktop app only;
// - « Stretched » (2× to 200×) is PaulStretch on the whole song
//   (stretch-engine.js), the player seeing the stretched clock.
// The packaged player is not changed: everything goes through its element.

import { PRESETS, PS, DEFAULT_DOOR, cleanNative, mixReverb } from './native-fx.js';
import { createReverb } from './reverb.js';
import { createStretchEngine } from './stretch-engine.js';
import { strictPlayingNow, onStrictPlaying } from './spotify-strict.js';

const SPEED_KEY = 'kaona:speed';
const ETIRE = 'stretched';
const GLIDE_MS = 300;

export function createDesktopFx({ platform, getPlayer, audioOut = null, toast = () => {}, storage = (typeof localStorage !== 'undefined' ? localStorage : null), makeEngine = createStretchEngine, makeReverb = createReverb }) {
    const read = () => { try { return cleanNative(JSON.parse((storage && storage.getItem(SPEED_KEY)) || 'null')); } catch { return cleanNative(null); } };
    const write = (v) => { try { if (storage) storage.setItem(SPEED_KEY, JSON.stringify(v)); } catch { /* private mode */ } };
    let st = read();
    // The song put back at start was saved with the stretched clock.
    let restoredStretch = st.preset === ETIRE;
    let glide = 0;
    let attachedEl = null;
    const listeners = new Set();
    const notify = () => { for (const fn of listeners) { try { fn(st); } catch { /* ignore */ } } };
    const reverb = makeReverb();
    const engine = makeEngine({ audioOut, getPlayer, toast, onChange: notify });

    const element = () => { const p = getPlayer(); return p ? p._audio : null; };
    const supported = () => {
        const el = element();
        return !!el && !el.__native && !(platform && (platform.os === 'ios' || platform.os === 'android'));
    };
    const graphOk = () => !!(audioOut && audioOut.supports && audioOut.supports.graph);
    const caps = () => ({ keepPitch: true, reverb: graphOk(), stretch: graphOk() });
    // Strict Spotify: while a Spotify song plays, speed, reverb and « Stretched » are off (the song is not Kaona's to
    // change), and come back with the next song.
    const blockedNow = () => strictPlayingNow();
    const wantsStretch = () => st.preset === ETIRE && graphOk() && !blockedNow();
    const muteElement = (on) => {
        const g = audioOut && audioOut.graph ? audioOut.graph() : null;
        if (!g || !g.element) return;
        try { g.element.gain.cancelScheduledValues(g.ctx.currentTime); g.element.gain.setTargetAtTime(on ? 0 : 1, g.ctx.currentTime, 0.05); } catch { g.element.gain.value = on ? 0 : 1; }
    };

    function setPitch(el, keep) {
        for (const k of ['preservesPitch', 'mozPreservesPitch', 'webkitPreservesPitch']) {
            if (k in el && el[k] !== keep) { try { el[k] = keep; } catch { /* read-only here */ } }
        }
    }

    // The element's speed; a glide of 300 ms when it changes while playing.
    function applyRate(instant = false) {
        const el = element();
        if (!el || el.__native) return;
        clearInterval(glide);
        glide = 0;
        const r = blockedNow() || st.preset === ETIRE ? 1 : st.rate;
        const keep = st.keepPitch || Math.abs(r - 1) < 0.0005;
        try { if (el.defaultPlaybackRate !== r) el.defaultPlaybackRate = r; } catch { /* ignore */ }
        setPitch(el, keep);
        const from = Number(el.playbackRate) > 0 ? Number(el.playbackRate) : 1;
        if (instant || el.__kaonaStretched || el.paused || Math.abs(from - r) < 0.005) {
            try { el.playbackRate = r; } catch { /* ignore */ }
            return;
        }
        const t0 = Date.now();
        glide = setInterval(() => {
            const k = Math.min(1, (Date.now() - t0) / GLIDE_MS);
            const e = k * k * (3 - 2 * k);
            try { el.playbackRate = from + (r - from) * e; } catch { /* ignore */ }
            if (k >= 1) { clearInterval(glide); glide = 0; }
        }, 30);
    }

    function applyReverb() {
        if (!graphOk()) return;
        const on = !!st.reverb && !blockedNow();
        const club = !!st.club && !blockedNow();
        if (on || club) audioOut.ensureGraph();
        reverb.apply(audioOut.graph(), { on, ...mixReverb(st), club, door: st.door });
    }

    async function beginStretch({ quiet = false } = {}) {
        if (!wantsStretch()) return;
        const el0 = element();
        // Not before the song's metadata: the player puts its saved position
        // back then (loadedmetadata calls again).
        if (!el0 || !(el0.readyState >= 1)) return;
        const restored = restoredStretch;
        const res = await engine.begin({ stretch: st.stretch, window: st.window, restored });
        if (res.ok || res.why === 'stopped') restoredStretch = false;
        if (res.ok || res.why === 'stopped' || res.why === 'reloading') return;
        restoredStretch = false;
        // This song does not stretch (a stream, a silent clock): it plays as it is.
        muteElement(false);
        const el = element();
        if (el) el.__kaonaNoFade = false;
        if (!quiet && res.why && !res.told) toast(res.why, 5000);
    }

    function applyStretch({ quiet = false } = {}) {
        if (wantsStretch()) {
            if (engine.engaged) engine.setParams({ stretch: st.stretch, window: st.window });
            else beginStretch({ quiet });
        } else if (engine.engaged) {
            engine.end('mode');
        } else {
            muteElement(false);
            const el = element();
            if (el) el.__kaonaNoFade = false;
        }
    }

    function apply({ save = true, quiet = false } = {}) {
        if (save) write(st);
        if (!supported()) { notify(); return; }
        applyRate();
        applyReverb();
        applyStretch({ quiet });
        notify();
    }

    const set = (next) => { st = cleanNative({ ...st, ...next }); apply(); return true; };

    return {
        /// At start: this device's settings (never synced), and the song
        /// changes followed (Stretched goes on with the next one).
        attach() {
            const el = element();
            if (!el || !supported() || attachedEl === el) return;
            attachedEl = el;
            onStrictPlaying(() => apply({ save: false, quiet: true }));
            // A song is changing: the old stretch stops, the new one stays
            // silent until it is stretched in turn.
            el.addEventListener('loadstart', () => {
                engine.trackChanged();
                if (wantsStretch()) { muteElement(true); el.__kaonaNoFade = true; }
            });
            // After the other handlers (the player's restore, reloadCurrent's).
            el.addEventListener('loadedmetadata', () => {
                applyRate(true);
                if (wantsStretch() && !engine.engaged) setTimeout(() => beginStretch({ quiet: true }), 0);
            });
            // The graph now rather than in the middle of a song (it reloads it).
            if ((st.reverb || st.club || st.preset === ETIRE) && graphOk()) audioOut.ensureGraph();
            apply({ save: false, quiet: true });
        },
        get supported() { return supported(); },
        get kind() { return 'desktop'; },
        /// A strict Spotify song is playing: the controls wait (fx-view.js).
        get blocked() { return blockedNow(); },
        get caps() { return caps(); },
        get stretchMax() { return PS.MAX; },
        state: () => ({ ...st }),
        stretchState: () => engine.state(),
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
        onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        /// The rate a second element should play at (crossfade.js).
        get rate() { return st.preset === ETIRE ? 1 : st.rate; },
    };
}
