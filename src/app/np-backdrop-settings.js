// The now playing screen's animated background, as chosen (np-backdrop.js
// draws it, np-backdrop-panel.js picks it): one base, any of the motions over
// it, one intensity for them all, as on the web now-playing page, plus
// Kaona's own: the speed, the brightness, the cover's tint on the screen's
// buttons and the music driving it all.
//
// Read and written on the device (localStorage, one JSON object). Every change
// is announced by the window event 'kaona:npbg', which the screens and the
// pickers listen to, and account-prefs.js too: since 13 Nov. 2026 the choice
// follows the Kaolu Account (setting `np:backdrop`, the latest change wins), so the
// app installed again and signed in finds it (Lucas: « tous ses paramètres »).

export const NPBG_KEY = 'kaona:npbg';
export const NPBG_EVENT = 'kaona:npbg';

// The aura and the black screen were dropped on 28 October 2026 (Lucas):
// a setting that had one goes back to the blurred cover.
export const BACKGROUNDS = ['blur', 'orb'];
export const MOTIONS = ['orbit', 'drift', 'warp', 'twirl', 'pulse', 'light'];
export const INTENSITIES = ['low', 'medium', 'high', 'max'];
// The phone's screen, in one of four looks (Lucas, 12 Dec. 2026: « les trois me plaisent », in Réglages):
// classic, the cover as a card; glow, the card lighting the screen in its colour; melt, the cover edge to
// edge melting into the background (the former « Pochette pleine largeur »); clear, the texts over the
// picture on glass. `full` is kept, true for melt alone, for the apps before the choice.
export const LOOKS = ['classic', 'glow', 'melt', 'clear'];

// The cover blurred and well alive: the site's motions plus twirl and the
// pulse, strong, with the music.
export const NPBG_DEFAULTS = Object.freeze({
    background: 'blur',
    orbit: true,
    drift: true,
    warp: true,
    twirl: true,
    pulse: true,
    light: false,
    intensity: 'high',
    speed: 1, // 0 (still) to 2
    opacity: 0.9, // 0.3 to 1, over the dark base
    bright: 1, // 0.5 to 1.4
    tint: true, // the screen's buttons in the cover's colour
    react: true, // the music moves it (its levels, from the native engine)
    full: true, // on a phone, the cover edge to edge at the top, melting into the background (Lucas, 26 Nov.)
    look: 'melt', // the phone's screen (LOOKS); melt was the default before the choice
});

const range = (v, min, max, fallback, step) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    const c = Math.min(max, Math.max(min, n));
    return step ? Math.round(c / step) * step : c;
};

/// Any stored or patched object, made a whole and valid setting.
export function sanitizeBackdrop(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const bool = (k) => (typeof s[k] === 'boolean' ? s[k] : NPBG_DEFAULTS[k]);
    const out = {
        background: BACKGROUNDS.includes(s.background) ? s.background : NPBG_DEFAULTS.background,
        intensity: INTENSITIES.includes(s.intensity) ? s.intensity : NPBG_DEFAULTS.intensity,
        speed: Number(range(s.speed, 0, 2, NPBG_DEFAULTS.speed, 0.05).toFixed(2)),
        opacity: Number(range(s.opacity, 0.3, 1, NPBG_DEFAULTS.opacity, 0.05).toFixed(2)),
        bright: Number(range(s.bright, 0.5, 1.4, NPBG_DEFAULTS.bright, 0.05).toFixed(2)),
    };
    for (const k of [...MOTIONS, 'tint', 'react']) out[k] = bool(k);
    // A setting from before the choice has `full` alone: off, the cover as a card.
    out.look = LOOKS.includes(s.look) ? s.look : (s.full === false ? 'classic' : NPBG_DEFAULTS.look);
    out.full = out.look === 'melt';
    return out;
}

// Before 28 October 2026 the background was one exclusive mode and three
// sliders (kaona:npbg-mode, -speed, -bright, -opacity): the sliders are
// kept, the rest takes the new defaults.
const OLD_KEYS = ['kaona:npbg-mode', 'kaona:npbg-speed', 'kaona:npbg-bright', 'kaona:npbg-opacity', 'kaona:npbg-v3'];
function migrate(storage) {
    const old = (k) => storage.getItem(k);
    if (!OLD_KEYS.some((k) => old(k) !== null)) return null;
    const s = { ...NPBG_DEFAULTS };
    if (old('kaona:npbg-speed') !== null) s.speed = old('kaona:npbg-speed');
    if (old('kaona:npbg-bright') !== null) s.bright = old('kaona:npbg-bright');
    if (old('kaona:npbg-opacity') !== null) s.opacity = old('kaona:npbg-opacity');
    for (const k of OLD_KEYS) storage.removeItem(k);
    const clean = sanitizeBackdrop(s);
    storage.setItem(NPBG_KEY, JSON.stringify(clean));
    return clean;
}

function store() {
    try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

export function readBackdrop(storage = store()) {
    if (!storage) return { ...NPBG_DEFAULTS };
    try {
        const raw = storage.getItem(NPBG_KEY);
        if (raw === null) return migrate(storage) || { ...NPBG_DEFAULTS };
        return sanitizeBackdrop(JSON.parse(raw));
    } catch {
        return { ...NPBG_DEFAULTS };
    }
}

function announce() {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof Event === 'function') window.dispatchEvent(new Event(NPBG_EVENT));
}

/// Changes some of it; returns the whole setting.
export function saveBackdrop(patch, storage = store()) {
    const next = sanitizeBackdrop({ ...readBackdrop(storage), ...patch });
    try { if (storage) storage.setItem(NPBG_KEY, JSON.stringify(next)); } catch { /* full or private */ }
    announce();
    return next;
}

export function resetBackdrop(storage = store()) {
    try { if (storage) storage.removeItem(NPBG_KEY); } catch { /* private */ }
    announce();
    return { ...NPBG_DEFAULTS };
}
