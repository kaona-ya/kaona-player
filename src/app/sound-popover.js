// Speed, effects and the equalizer from the player bar (desktop), in one glass
// panel (Lucas, 4 nov.: « Vitesse » and « EQ » together, glassmorphism). Two
// tabs over the same sections as Réglages: Vitesse et effets (fx-view.js) and
// Égaliseur (audio-output-view.js); the last tab used opens next time. The
// button (« EQ » with the gauge) is lit while an effect is on, and sits before
// « Appareils et sorties ». The bar is drawn by the player: the button goes in
// once it is there, and again if it is redrawn (as devices-menu.js).

import { h } from './dom.js';
import { fxSection } from './fx-view.js';
import { audioOutputSection } from './audio-output-view.js';
import { t as tr } from './i18n.js';

const GAUGE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 17a8.5 8.5 0 1 1 15 0"/><path d="m12 13 4-5"/><circle cx="12" cy="13" r="1.3" fill="currentColor"/></svg>';
const TAB_KEY = 'kaona:soundpop:tab';

const readTab = () => { try { return localStorage.getItem(TAB_KEY) || 'fx'; } catch { return 'fx'; } };
const saveTab = (k) => { try { localStorage.setItem(TAB_KEY, k); } catch { /* private window */ } };

export function setupSoundPopover({ bar, getAudioOut, getFx, toast, here = 'cet ordinateur' }) {
    if (!bar) return { refresh: () => {}, destroy: () => {} };
    let btn = null;
    let panel = null;
    let off = null;

    const eqOk = () => { const a = getAudioOut(); return !!(a && a.supports && a.supports.eq); };
    const fxOk = () => { const fx = getFx(); return !!(fx && fx.supported); };

    function close() {
        if (!panel) return;
        panel.remove();
        panel = null;
        if (btn) btn.setAttribute('aria-expanded', 'false');
        document.removeEventListener('pointerdown', outside, true);
    }
    const outside = (e) => { if (panel && !panel.contains(e.target) && (!btn || !btn.contains(e.target))) close(); };

    function tabs() {
        const list = [];
        if (fxOk()) list.push(['fx', tr('fxView.title')]);
        if (eqOk()) list.push(['eq', tr('eqPopover.title')]);
        return list;
    }

    function section(key) {
        if (key === 'eq') return audioOutputSection({ audioOut: getAudioOut(), toast, here });
        return fxSection({ fx: getFx(), compact: true });
    }

    function show(key) {
        if (!panel) return;
        const body = panel.querySelector('.k-soundpop__body');
        for (const b of panel.querySelectorAll('.k-soundpop__tab')) {
            const on = b.dataset.tab === key;
            b.classList.toggle('is-on', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
        }
        body.replaceChildren(section(key) || h('p', { class: 'k-devmenu__empty' }, tr('eqPopover.unavailable')));
        panel.dataset.tab = key;
        saveTab(key);
    }

    function open() {
        const list = tabs();
        if (!list.length) { toast(tr('eqPopover.unavailable')); return; }
        close();
        const want = list.some(([k]) => k === readTab()) ? readTab() : list[0][0];
        panel = h('div', { class: 'k-devmenu k-soundpop', role: 'dialog', 'aria-label': list.map(([, l]) => l).join(' · ') },
            list.length > 1 ? h('div', { class: 'k-soundpop__tabs', role: 'tablist' },
                ...list.map(([k, label]) => h('button', { type: 'button', role: 'tab', class: 'k-soundpop__tab', 'data-tab': k, onclick: () => show(k) }, label))) : null,
            h('div', { class: 'k-soundpop__body' }));
        document.body.append(panel);
        show(want);
        const r = btn.getBoundingClientRect();
        panel.style.right = `${Math.max(8, window.innerWidth - r.right - 8)}px`;
        panel.style.bottom = `${Math.max(8, window.innerHeight - r.top + 10)}px`;
        btn.setAttribute('aria-expanded', 'true');
        document.addEventListener('pointerdown', outside, true);
    }

    function paint() {
        const fx = getFx();
        if (btn) btn.classList.toggle('is-on', !!(fx && fx.active));
    }

    function place() {
        if (btn && bar.contains(btn)) return;
        if (!eqOk() && !fxOk()) return;
        const anchor = bar.querySelector('.k-outbtn') || bar.querySelector('[data-mu="queue"]');
        if (!anchor) return;
        btn = h('button', { type: 'button', class: 'mu-ib k-eqbtn k-soundbtn', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: (e) => { e.stopPropagation(); panel ? close() : open(); } });
        btn.innerHTML = `${GAUGE}<span class="k-soundbtn__eq">EQ</span>`;
        anchor.before(btn);
        hook();
    }

    // The audio output and the effects arrive one after the other (app.js):
    // the button follows the effects as soon as they are there, and its title too.
    function hook() {
        const fx = getFx();
        if (!off && fx && fx.onChange) off = fx.onChange(paint);
        if (btn) {
            const title = [fxOk() ? tr('fxView.buttonTitle') : '', eqOk() ? tr('eqPopover.title') : ''].filter(Boolean).join(' · ');
            btn.title = title;
            btn.setAttribute('aria-label', title);
        }
        paint();
    }

    place();
    const obs = typeof MutationObserver !== 'undefined' ? new MutationObserver(place) : null;
    if (obs) obs.observe(bar, { childList: true, subtree: true });
    const onKey = (e) => { if (e.key === 'Escape' && panel) { e.preventDefault(); close(); } };
    document.addEventListener('keydown', onKey);
    return {
        refresh: () => { place(); hook(); },
        destroy: () => { close(); if (obs) obs.disconnect(); if (typeof off === 'function') off(); document.removeEventListener('keydown', onKey); },
    };
}
