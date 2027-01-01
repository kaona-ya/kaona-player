// The sound from the player bar (desktop), in one small glass window: the equalizer (audio-output-view.js, its compact
// form), then the speed and its effects (speed-panel.js), one under the other. The button (three sliders) is lit while
// something changes the sound, and sits before « Appareils et sorties ». The bar is drawn by the player: the button goes
// in once it is there, and again if it is redrawn (as devices-menu.js).

import { h } from './dom.js';
import { speedPanel } from './speed-panel.js';
import { audioOutputSection } from './audio-output-view.js';
import { t as tr, onLangChange } from './i18n.js';
import { barAnchor } from './bar-more.js';

if (typeof document !== 'undefined') import('./sound-popover.css').catch(() => {});

const SLIDERS = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 4v7M6 16v4M12 4v3M12 12v8M18 4v9M18 18v2"/><circle cx="6" cy="13.5" r="2.3"/><circle cx="12" cy="9.5" r="2.3"/><circle cx="18" cy="15.5" r="2.3"/></svg>';

const eqIn = (audioOut) => !!(audioOut && audioOut.supports && audioOut.supports.eq);
const fxIn = (fx) => !!(fx && fx.supported);

/** What this device has of the two, in words: « Égaliseur · Vitesse et effets »; '' when it has neither. */
export const soundTitle = (audioOut, fx) => [eqIn(audioOut) ? tr('eqPopover.title') : '', fxIn(fx) ? tr('fxView.title') : ''].filter(Boolean).join(' · ');

/** The equalizer over the speed and its effects, for the bar's window and a phone's sheet (mobile.js soundSheet). */
export const soundPanels = ({ audioOut, fx, toast, ask = null, isPlaying = () => false }) => [
    eqIn(audioOut) ? audioOutputSection({ audioOut, toast, ask, popup: true }) : null,
    fxIn(fx) ? speedPanel({ fx, isPlaying }) : null,
].filter(Boolean);

export function setupSoundPopover({ bar, getAudioOut, getFx, toast, isPlaying = () => false, ask = null }) {
    if (!bar) return { refresh: () => {}, destroy: () => {} };
    let btn = null;
    let panel = null;
    let off = null;
    let offEq = null;

    const eqOk = () => eqIn(getAudioOut());
    const fxOk = () => fxIn(getFx());
    const title = () => soundTitle(getAudioOut(), getFx());

    function close() {
        if (!panel) return;
        panel.remove();
        panel = null;
        if (btn) btn.setAttribute('aria-expanded', 'false');
        document.removeEventListener('pointerdown', outside, true);
    }
    // The question of a preset's name (a dialog over the window) is not « outside ».
    const asking = () => !!document.querySelector('dialog[open]');
    const outside = (e) => { if (panel && !panel.contains(e.target) && (!btn || !btn.contains(e.target)) && !asking()) close(); };

    function open() {
        if (!eqOk() && !fxOk()) { toast(tr('eqPopover.unavailable')); return; }
        close();
        panel = h('div', { class: 'k-devmenu k-soundpop', role: 'dialog', 'aria-label': title() },
            ...soundPanels({ audioOut: getAudioOut(), fx: getFx(), toast, ask, isPlaying }));
        document.body.append(panel);
        const r = barAnchor(bar, btn).getBoundingClientRect();
        const top = Math.min(r.top, bar.getBoundingClientRect().top);
        panel.style.right = `${Math.max(8, window.innerWidth - r.right - 8)}px`;
        panel.style.bottom = `${Math.max(8, window.innerHeight - top + 8)}px`;
        btn.setAttribute('aria-expanded', 'true');
        document.addEventListener('pointerdown', outside, true);
    }

    function paint() {
        const [fx, out] = [getFx(), eqOk() ? getAudioOut().eq : null];
        if (btn) btn.classList.toggle('is-on', !!((fx && fx.active) || (out && out.on && (out.glue || out.fm || out.preset !== 'flat'))));
    }

    function place() {
        if (btn && bar.contains(btn)) return;
        if (!eqOk() && !fxOk()) return;
        const anchor = bar.querySelector('.k-outbtn') || bar.querySelector('[data-mu="queue"]');
        if (!anchor) return;
        btn = h('button', { type: 'button', class: 'mu-ib k-eqbtn k-soundbtn', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: (e) => { e.stopPropagation(); panel ? close() : open(); } });
        btn.innerHTML = SLIDERS;
        anchor.before(btn);
        hook();
    }

    // The audio output and the effects arrive one after the other (app.js):
    // the button follows the effects as soon as they are there, and its title too.
    function hook() {
        const fx = getFx();
        if (!off && fx && fx.onChange) off = fx.onChange(paint);
        if (!offEq && eqOk()) offEq = getAudioOut().onChange(paint);
        if (btn) {
            btn.title = title();
            btn.setAttribute('aria-label', title());
        }
        paint();
    }

    place();
    const obs = typeof MutationObserver !== 'undefined' ? new MutationObserver(place) : null;
    if (obs) obs.observe(bar, { childList: true, subtree: true });
    const onKey = (e) => { if (e.key === 'Escape' && panel && !asking()) { e.preventDefault(); close(); } };
    document.addEventListener('keydown', onKey);
    // Réglages › Langue: the button says it in the new language.
    const offLang = onLangChange(hook);
    return {
        refresh: () => { place(); hook(); },
        destroy: () => { close(); if (obs) obs.disconnect(); for (const f of [off, offEq, offLang]) if (typeof f === 'function') f(); document.removeEventListener('keydown', onKey); },
    };
}
