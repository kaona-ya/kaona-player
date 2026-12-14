// The animated background's picker, as on lucasmoreau.fr/nowplaying: the
// base, the motions (each on or off, all at one intensity), then Kaona's own
// (speed, brightness, opacity, the cover's tint, the visualizer, the music).
// The same picker sits in the now playing screen's panel (« Fond animé »,
// over the live background) and in Réglages › Écran de lecture; each change
// is saved at once (np-backdrop-settings.js) and every open picker follows.

import { h } from './dom.js';
import { t, dateLocale } from './i18n.js';
import { BACKGROUNDS, INTENSITIES, LOOKS, NPBG_EVENT, readBackdrop, saveBackdrop, resetBackdrop } from './np-backdrop-settings.js';
import '../np-backdrop.css';

// Warp and twirl need WebGL: asked once, the context given back at once
// (iOS caps how many a page holds).
let webgl = null;
function hasWebGl() {
    if (webgl !== null) return webgl;
    try {
        const gl = document.createElement('canvas').getContext('webgl', { failIfMajorPerformanceCaveat: true, powerPreference: 'low-power' });
        webgl = !!gl;
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
        webgl = false;
    }
    return webgl;
}

// The arrows move between the chips of a group (the ARIA radio pattern). The
// player seeks the song on the arrows from the document: they are taken
// first, at the window, and go no further.
const ARROWS = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
let arrowsTaken = false;
function takeArrows() {
    if (arrowsTaken || typeof window === 'undefined') return;
    arrowsTaken = true;
    window.addEventListener('keydown', (e) => {
        const step = ARROWS[e.key];
        const group = step && e.target && e.target.closest ? e.target.closest('.npbg-set__chips') : null;
        if (!group || typeof group.npbgStep !== 'function') return;
        e.preventDefault();
        e.stopPropagation();
        group.npbgStep(step);
    }, true);
}

const reducedQuery = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null);
const pct = (v) => `${Math.round(v * 100)} %`;

/// The picker. `levels`: the engine sends the music's levels (the phones'
/// native engine), so the background can follow it.
export function backdropPanel({ levels = false } = {}) {
    let s = readBackdrop();
    const gl = hasWebGl();
    const updates = [];
    const save = (patch) => { s = saveBackdrop(patch); };
    takeArrows();

    // A row of choices, one of them on.
    function chips(options, key, label) {
        const buttons = options.map(([value, text]) => h('button', {
            type: 'button', class: 'npbg-set__chip', role: 'radio', dataset: { value },
            onclick: () => save({ [key]: value }),
        }, text));
        const group = h('div', { class: 'npbg-set__chips', role: 'radiogroup', 'aria-label': label, style: { '--cols': String(Math.min(options.length, 4)) } }, buttons);
        group.npbgStep = (step) => {
            const i = (options.findIndex(([v]) => v === s[key]) + step + options.length) % options.length;
            save({ [key]: options[i][0] });
            buttons[i].focus();
        };
        updates.push(() => buttons.forEach((b) => {
            const on = b.dataset.value === s[key];
            b.setAttribute('aria-checked', String(on));
            b.tabIndex = on ? 0 : -1;
        }));
        return group;
    }

    // `off`: when the switch can do nothing now (no WebGL; the light without
    // the music), it shows off and greyed, the setting itself kept.
    function toggle(key, label, hint, off = () => false) {
        const btn = h('button', { type: 'button', class: 'npbg-set__sw', role: 'switch', onclick: () => save({ [key]: !s[key] }) },
            h('span', { class: 'npbg-set__sw-t' }, h('span', { class: 'npbg-set__sw-l' }, label), hint ? h('span', { class: 'npbg-set__sw-h' }, hint) : null),
            h('span', { class: 'npbg-set__track', 'aria-hidden': 'true' }));
        updates.push(() => {
            const disabled = off();
            btn.disabled = disabled;
            btn.setAttribute('aria-checked', String(!!s[key] && !disabled));
        });
        return btn;
    }

    function slider(key, label, min, max, step, fmt) {
        // The value is read out from aria-valuetext: the figure beside is for the eyes.
        const out = h('span', { class: 'npbg-set__v', 'aria-hidden': 'true' });
        const input = h('input', {
            type: 'range', class: 'npbg-set__range', min: String(min), max: String(max), step: String(step), 'aria-label': label,
            oninput: (e) => { save({ [key]: Number(e.target.value) }); },
        });
        updates.push(() => {
            const text = fmt(s[key]);
            if (document.activeElement !== input) input.value = String(s[key]);
            if (out.textContent !== text) out.textContent = text;
            input.setAttribute('aria-valuetext', text);
        });
        return h('label', { class: 'npbg-set__slider' }, h('span', { class: 'npbg-set__row' }, h('span', null, label), out), input);
    }

    const note = h('p', { class: 'npbg-set__note' }, t('views.npBg.reduced'));
    updates.push(() => { note.hidden = !(reducedQuery() && reducedQuery().matches); });

    const motion = h('section', { class: 'npbg-set__sec' },
        h('h3', { class: 'npbg-set__h' }, t('views.npBg.motion')),
        note,
        toggle('orbit', t('views.npBg.mode.orbit'), t('views.npBg.hint.orbit')),
        toggle('drift', t('views.npBg.mode.drift'), t('views.npBg.hint.drift')),
        toggle('warp', t('views.npBg.mode.warp'), gl ? t('views.npBg.hint.warp') : t('views.npBg.noGl'), () => !gl),
        toggle('twirl', t('views.npBg.mode.twirl'), gl ? t('views.npBg.hint.twirl') : t('views.npBg.noGl'), () => !gl),
        toggle('pulse', t('views.npBg.mode.pulse'), t(levels ? 'views.npBg.hint.pulseBass' : 'views.npBg.hint.pulse')),
        levels ? toggle('light', t('views.npBg.mode.light'), t('views.npBg.hint.light'), () => !s.react) : null,
        h('p', { class: 'npbg-set__k' }, t('views.npBg.intensity')),
        chips(INTENSITIES.map((v) => [v, t('views.npBg.level.' + v)]), 'intensity', t('views.npBg.intensity')),
        slider('speed', t('views.npBg.speed'), 0, 2, 0.05, (v) => (v ? `${v.toLocaleString(dateLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 2 })}×` : t('views.npBg.still'))));

    const panel = h('div', { class: 'npbg-set' },
        h('section', { class: 'npbg-set__sec' },
            h('h3', { class: 'npbg-set__h' }, t('views.npBg.label')),
            chips(BACKGROUNDS.map((v) => [v, t('views.npBg.mode.' + v)]), 'background', t('views.npBg.label')),
            slider('opacity', t('views.npBg.opacity'), 0.3, 1, 0.05, pct),
            slider('bright', t('views.npBg.bright'), 0.5, 1.4, 0.05, pct)),
        motion,
        h('section', { class: 'npbg-set__sec' },
            h('h3', { class: 'npbg-set__h' }, t('views.npBg.screen')),
            // The screen's look: a phone's layout only (mobile.css .np-full, .np-glow, .np-clear).
            ...(typeof matchMedia === 'function' && matchMedia('(max-width: 860px)').matches
                ? [h('p', { class: 'npbg-set__k' }, t('views.npBg.look')), chips(LOOKS.map((v) => [v, t('views.npBg.look.' + v)]), 'look', t('views.npBg.look'))]
                : []),
            toggle('tint', t('views.npBg.tint'), t('views.npBg.hint.tint')),
            levels ? toggle('react', t('views.npBg.react'), t('views.npBg.hint.react')) : null,
            h('button', { type: 'button', class: 'npbg-set__reset', onclick: () => { s = resetBackdrop(); } }, t('views.npBg.reset'))));

    const update = () => { for (const u of updates) u(); };
    update();

    // Another picker (or a reset) changed it, or the system's reduced motion
    // did: this one follows, while it is on the page. A picker built for a
    // page that has gone (Réglages is built again on each visit) lets go at
    // the next change, once it has had time to be shown.
    const born = Date.now();
    let shown = false;
    const motionQuery = reducedQuery();
    const onChange = () => {
        if (panel.isConnected) shown = true;
        else if (shown || Date.now() - born > 5000) {
            window.removeEventListener(NPBG_EVENT, onChange);
            motionQuery?.removeEventListener?.('change', onChange);
            return;
        }
        s = readBackdrop();
        update();
    };
    window.addEventListener(NPBG_EVENT, onChange);
    motionQuery?.addEventListener?.('change', onChange);
    return panel;
}
