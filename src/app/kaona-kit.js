// Kaona Kit 1.2.0 integration for Kaolu Player (Desktop, iPhone WKWebView, Android, Google TV).
//
// Strict rules arbitrated by Lucas (hand-over note 21 + ordres-s23/kaona-player.md):
//   1. Interface sound volume capped at 0.5 max (important on Google TV / living-room TV).
//   2. NEVER play a sound on play/pause or volume controls.
//   3. Automatically silence ALL UI sounds while music or video is actively playing.
//   4. Google TV: block `hover` strictly via `isAndroidTv()` (NEVER `platform.mobile`),
//      respect `data-perf="low"` and `html.kaona-lite`.
//   5. iPhone WKWebView: unlock AudioContext on first user touch (`pointerup` / `click`, passive)
//      without modifying vendor/kaona-kit/1.3.0/.
//   7. The kit's own sounds (KaonaMotion.select's hover/click, a toast's notify) obey rules 1-4 too:
//      KaonaSons.jouer is wrapped once at start (guardKitSounds), the kit's files untouched.
//   6. HDR / 4K fullscreen video: zero UI animations over active fullscreen video.

import { isAndroidTv } from './tv.js';
import { t, onLangChange } from './i18n.js';
import { attachBarGestures, initKitGestures } from './kit-gestures.js';

export const UI_SOUND_MAX_VOLUME = 0.5;

const HOVER_IDS = new Set(['hover', 'grain']);
const SILENT_CONTROL_SELECTOR = '[data-mu="toggle"], .mu-play, .hero__play, [data-mu="mute"], .mu-vol, .mu-vol *, input[type="range"]';
const CLICK_SOUND_SELECTOR = '[data-kaona-son], .nav__item, .tabbar__btn, .p-switch__seg, .p-rubrics__seg, .menu__item, .k-menu button, .asheet__item, .desk-menu__item';
const HOVER_SOUND_SELECTOR = '[data-kaona-survol], .nav__item, .menu__item, .k-menu button, .desk-menu__item';

let playerRef = null;
let initialized = false;

function sonsApi() {
    return typeof globalThis !== 'undefined' && globalThis.KaonaSons ? globalThis.KaonaSons : null;
}

function motionApi() {
    return typeof globalThis !== 'undefined' && globalThis.KaonaMotion ? globalThis.KaonaMotion : null;
}

/** True when reduced motion, calm mode, lite mode, or low-perf mode is active. */
export function isMotionReduced() {
    const m = motionApi();
    if (m && typeof m.calm === 'function' && m.calm()) return true;
    if (typeof document === 'undefined' || !document.documentElement) return true;
    const html = document.documentElement;
    if (html.classList.contains('kaona-calm') || html.classList.contains('kaona-lite') || html.dataset.perf === 'low') return true;
    if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return true;
    return false;
}

/** True when a fullscreen video is playing (Rule 6: no UI animations over HDR/4K video). */
export function isVideoFullscreen() {
    if (typeof document === 'undefined') return false;
    const fs = document.fullscreenElement || document.webkitFullscreenElement;
    if (fs && (fs.tagName === 'VIDEO' || (typeof fs.querySelector === 'function' && !!fs.querySelector('video')))) return true;
    try {
        if (typeof window !== 'undefined' && window.parent && window.parent !== window && window.parent.kaonaPlayer) {
            const kp = window.parent.kaonaPlayer;
            if (kp.mode === 'video' && (kp.videoPlaying || kp.fullscreen)) return true;
        }
    } catch { /* cross-origin */ }
    return false;
}

/** True when music or video is currently playing (Rule 3: silence all UI sounds). */
export function isMediaPlaying({ player = playerRef } = {}) {
    try {
        if (player && typeof player.state === 'function' && player.state().playing) return true;
    } catch { /* ignore */ }
    if (typeof document !== 'undefined') {
        const media = document.querySelectorAll('audio, video');
        for (const el of media) {
            if (!el.paused && !el.ended) return true;
        }
    }
    try {
        if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
            const kp = window.parent.kaonaPlayer;
            if (kp && (kp.videoPlaying || kp.playing)) return true;
        }
    } catch { /* cross-origin */ }
    return false;
}

/** Caps KaonaSons volume at UI_SOUND_MAX_VOLUME (0.5). */
export function setUiSoundVolume(v = UI_SOUND_MAX_VOLUME) {
    const api = sonsApi();
    if (!api || typeof api.volume !== 'function') return 0;
    const clamped = Math.max(0, Math.min(UI_SOUND_MAX_VOLUME, Number(v) || 0));
    return api.volume(clamped);
}

/** Returns whether interface sounds are enabled (Settings toggle, localStorage['kaona:sons']). */
export function isUiSoundEnabled() {
    const api = sonsApi();
    if (!api || typeof api.couper !== 'function') return false;
    return !api.couper();
}

/** Enables or disables interface sounds via KaonaSons.couper() (`kaona:sons`). */
export function setUiSoundEnabled(enabled) {
    const api = sonsApi();
    if (!api || typeof api.couper !== 'function') return false;
    api.couper(!enabled);
    if (enabled) setUiSoundVolume(UI_SOUND_MAX_VOLUME);
    return !api.couper();
}

/**
 * Application wrapper around KaonaSons.jouer() enforcing all arbitrated rules:
 * - silenced when `kaona:sons` is off
 * - silenced whenever music or video is actively playing
 * - `hover` strictly blocked on Google TV (`isAndroidTv()`, never `platform.mobile`)
 * - volume capped at 0.5 max
 */
export function playUiSound(id, opts = {}, deps = {}) {
    const api = deps.sons || sonsApi();
    if (!api || typeof api.jouer !== 'function') return false;
    // The kit's own jouer, before guardKitSounds wrapped it (never the wrapper: it calls back here).
    const play = deps.play || api[RAW_JOUER] || api.jouer.bind(api);
    if (typeof api.couper === 'function' && api.couper()) return false;
    const normId = String(id || '').trim().toLowerCase();
    const checkTv = typeof deps.isTv === 'function' ? deps.isTv : isAndroidTv;
    if (HOVER_IDS.has(normId) && checkTv()) return false;
    const playing = typeof deps.isPlaying === 'function' ? deps.isPlaying() : isMediaPlaying();
    if (playing) return false;
    if (typeof api.volume === 'function' && api.volume() > UI_SOUND_MAX_VOLUME) {
        api.volume(UI_SOUND_MAX_VOLUME);
    }
    const safeOpts = opts && typeof opts === 'object' ? { ...opts } : {};
    if (safeOpts.volume != null) {
        safeOpts.volume = Math.max(0, Math.min(1, Number(safeOpts.volume) || 0));
    }
    return !!play(id, safeOpts);
}

const RAW_JOUER = Symbol.for('kaona-player.rawJouer');

/** The clicks of Kaolu Player: tabs and menus have their own sound in the collections. */
const CLICK_TARGETS = {
    'click-tab': '.nav__item, .tabbar__btn, .p-switch__seg, .p-rubrics__seg',
    'click-menu': '.menu__item, .k-menu button, .asheet__item, .desk-menu__item, [role="menu"], [role^="menuitem"]',
};

/**
 * The sounds of Kaolu Player and the user's own choices (KaonaSons.collections), on a computer with a mouse: the
 * phone and Google TV keep the kit's sounds. Volume 100 is UI_SOUND_MAX_VOLUME: a choice only goes down from there.
 */
export function activateSoundCollections({ mobile = false, tv = isAndroidTv(), api = sonsApi(), finePointer = hasFinePointer() } = {}) {
    if (mobile || tv || !finePointer || !api || typeof api.collections !== 'function') return false;
    return !!api.collections('player', { volume: 100, clics: Object.keys(CLICK_TARGETS), cibles: CLICK_TARGETS });
}

function hasFinePointer() {
    try { return !window.matchMedia || window.matchMedia('(hover: hover) and (pointer: fine)').matches; } catch { return false; }
}

/** A sound of Kaolu Player ('add', 'like') when its collections are on; otherwise the kit's own (`true`). */
export function ownSound(id, api = sonsApi()) {
    return api && typeof api.collections === 'function' && api.collections() ? id : true;
}

/**
 * Rule 7: the kit calls KaonaSons.jouer itself (KaonaMotion.select: `hover` on an option, `click` on a
 * choice; a toast: `notify`). Those calls go through playUiSound too: silent while music or video plays,
 * no hover on Google TV, volume <= 0.5, `kaona:sons` respected. Wraps once; returns the api.
 */
export function guardKitSounds(api = sonsApi(), deps = {}) {
    if (!api || typeof api.jouer !== 'function' || api[RAW_JOUER]) return api;
    const raw = api.jouer.bind(api);
    Object.defineProperty(api, RAW_JOUER, { value: raw, configurable: true });
    api.jouer = (id, opts) => playUiSound(id, opts, { ...deps, sons: api });
    // The settings' « listen » buttons play through jouerBrut: the same rules.
    if (typeof api.jouerBrut === 'function') {
        const rawBrut = api.jouerBrut.bind(api);
        api.jouerBrut = (id, opts) => playUiSound(id, opts, { ...deps, sons: api, play: rawBrut });
    }
    return api;
}

/** Attach the active music player instance for playback detection and bar gestures. */
export function setPlayerRef(player) {
    playerRef = player || null;
}

function configureToasts() {
    const m = motionApi();
    if (m && m.toasts && typeof m.toasts.configure === 'function') {
        m.toasts.configure({ label: t('kit.notifications'), closeLabel: t('kit.close') });
    }
}

/**
 * Rule 5 (iPhone WKWebView): unlock Web Audio on first user touch (`pointerup` or `click`)
 * without modifying vendor/kaona-kit/1.3.0/kaona-sons.js. Plays a silent (volume: 0) trigger
 * only when idle so AudioContext is unlocked cleanly and auto-suspends after 4 s.
 */
function setupIosAudioUnlock() {
    if (typeof document === 'undefined') return () => {};
    const unlock = () => {
        const api = sonsApi();
        if (!api || typeof api.etat !== 'function') return;
        if (api.etat() === 'running') {
            cleanup();
            return;
        }
        if (api.couper() || isMediaPlaying()) return;
        setUiSoundVolume(UI_SOUND_MAX_VOLUME);
        try { api.jouer('click', { volume: 0 }); } catch { /* ignore */ }
        if (api.etat() === 'running') cleanup();
    };
    const cleanup = () => {
        document.removeEventListener('pointerup', unlock, true);
        document.removeEventListener('click', unlock, true);
    };
    document.addEventListener('pointerup', unlock, { passive: true, capture: true });
    document.addEventListener('click', unlock, { passive: true, capture: true });
    return cleanup;
}

/** Delegated UI sounds for menus and navigation (never play/pause, never volume, never TV hover). */
function setupDelegatedSounds() {
    if (typeof document === 'undefined') return () => {};
    const onClick = (e) => {
        const target = e.target;
        if (!(target instanceof Element)) return;
        if (target.closest(SILENT_CONTROL_SELECTOR)) return;
        const el = target.closest(CLICK_SOUND_SELECTOR);
        if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
        const custom = el.getAttribute('data-kaona-son');
        playUiSound(custom || 'click');
    };
    const onPointerOver = (e) => {
        if (e.pointerType && e.pointerType !== 'mouse') return;
        if (isAndroidTv()) return;
        const target = e.target;
        if (!(target instanceof Element)) return;
        if (target.closest(SILENT_CONTROL_SELECTOR)) return;
        const el = target.closest(HOVER_SOUND_SELECTOR);
        if (!el || el.disabled || (e.relatedTarget instanceof Node && el.contains(e.relatedTarget))) return;
        const custom = el.getAttribute('data-kaona-survol');
        playUiSound(custom || 'hover');
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('pointerover', onPointerOver, { passive: true, capture: true });
    return () => {
        document.removeEventListener('click', onClick, true);
        document.removeEventListener('pointerover', onPointerOver, true);
    };
}

/** Brief visual pulse on a button (`transform`/`opacity` only, ends in 260 ms). */
export function pulseElement(el, cls = 'km-pulse', ms = 280) {
    if (!el || isMotionReduced() || isVideoFullscreen()) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), ms);
}

/**
 * Attaches the Kaona Kit gestures to the player bar (1.2.0: kit-gestures.js attachBarGestures):
 * - `s2·m2`: play / pause, the triangle that splits into two bars, and its wave (zero sound)
 * - `s3·a1`, `s5·a5`, `s15·g10`: the kit's volume control over the bar's range (zero sound)
 * - `s5·a3`, `s8·d1`: the bar's heart, toward « Titres likés »
 * - `s2·m3` + `s1·d2`: next / previous, the cover slides from the side it goes, the title swaps
 * - `s4·a5`: loading ring around play button while buffering
 */
export function attachPlayerMotion(bar, player) {
    setPlayerRef(player);
    if (!bar || !player || typeof player.on !== 'function') return () => {};
    const stopGestures = attachBarGestures(bar, player);

    let lastTrack = (player.state && player.state().track) || '';
    let lastTitle = '';

    const off = player.on(() => {
        const st = player.state ? player.state() : {};
        const toggleBtn = bar.querySelector('[data-mu="toggle"]');
        if (toggleBtn) {
            toggleBtn.classList.toggle('km-is-loading', !!st.loading && !isMotionReduced() && !isVideoFullscreen());
        }
        const track = st.track || '';
        const title = (st.trackData && st.trackData.title) || '';
        if (track && track !== lastTrack) {
            lastTrack = track;
            if (!isMotionReduced() && !isVideoFullscreen()) {
                const titleEl = bar.querySelector('.mu-np__t');
                const m = motionApi();
                if (titleEl && title && lastTitle && title !== lastTitle && m && typeof m.swap === 'function') {
                    // Use swap on a clean text transition without breaking player's textContent
                    m.swap(titleEl, title);
                }
            }
            lastTitle = title;
        } else if (title && !lastTitle) {
            lastTitle = title;
        }
    });

    return () => {
        stopGestures();
        if (typeof off === 'function') off();
    };
}

/** One-time initialization called during boot in src/main.js. */
export function initKaonaKit({ mobile = false } = {}) {
    if (initialized) return;
    initialized = true;
    setUiSoundVolume(UI_SOUND_MAX_VOLUME);
    guardKitSounds();
    activateSoundCollections({ mobile });
    // Google TV box is low-power: set data-perf="low" unless explicitly overridden
    if (typeof document !== 'undefined' && document.documentElement && isAndroidTv() && !document.documentElement.dataset.perf) {
        document.documentElement.dataset.perf = 'low';
    }
    configureToasts();
    onLangChange(() => configureToasts());
    setupIosAudioUnlock();
    setupDelegatedSounds();
    initKitGestures();
}
