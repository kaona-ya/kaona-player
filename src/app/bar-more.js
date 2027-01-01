// « … » in the player bar of a computer, in a window too narrow for every button: what is used now and then (the
// sleep timer, the radio alarm, the download, then the thumbs, then the sound) leaves the bar for one menu, and the
// title and the progress keep their room. The style sheets alone say which button leaves and when (theme.css, « The
// bar in a narrow window »): the menu lists the ones that are not shown, and presses them.
// The bar is drawn by the player: the button goes in once it is there, and again if it is redrawn (as bar-sleep.js).

import { h } from './dom.js';
import { icon } from './icons.js';
import { t, onLangChange } from './i18n.js';

const FOLDED = ['.k-thumb--up', '.k-thumb--down', '.k-offbtn', '.k-sleepbtn', '.rk-bell', '.k-eqbtn'];
const shown = (el) => el.getClientRects().length > 0;

/** Where a window opened by a button of the bar goes: over it, or over « … » while it is folded there. */
export function barAnchor(bar, btn) {
    if (btn && shown(btn)) return btn;
    const more = bar && bar.querySelector('.k-barmore');
    return more && shown(more) ? more : btn;
}

/** The buttons of the bar that the window has no room for, as the menu says them. */
export function foldedButtons(bar) {
    return FOLDED.map((s) => bar.querySelector(s)).filter((b) => b && !b.hidden && !b.disabled && !shown(b));
}

/** `openActionSheet`: the app's menu (mobile.js). */
export function setupBarMore({ bar, openActionSheet }) {
    if (!bar) return () => {};
    let btn = null;

    // The menu stands over the bar, at its button.
    function show(title, items) {
        const r = btn.getBoundingClientRect();
        openActionSheet({ title: '', items, at: { x: r.left, y: r.top } });
        const all = document.querySelectorAll('.asheet--menu');
        const sheet = all[all.length - 1];
        if (!sheet) return;
        sheet.setAttribute('aria-label', title);
        sheet.style.top = Math.max(8, Math.round(Math.min(r.top, bar.getBoundingClientRect().top) - sheet.offsetHeight - 8)) + 'px';
    }
    function item(b) {
        const select = b.querySelector('select');
        const drawing = b.querySelector('svg');
        const label = b.title || b.getAttribute('aria-label') || '';
        return {
            iconHtml: drawing ? drawing.outerHTML : '', label, active: b.classList.contains('is-on'),
            onclick: select ? () => choices(label, select) : () => b.click(),
        };
    }
    // The sleep timer is a list: its choices are a second menu, at the same place.
    function choices(label, select) {
        show(label, [...select.options].map((o) => ({
            label: o.textContent, active: o.selected,
            onclick: () => { select.value = o.value; select.dispatchEvent(new Event('change', { bubbles: true })); },
        })));
    }
    function open(e) {
        e.stopPropagation();
        const items = foldedButtons(bar).map(item);
        if (items.length) show(t('playlistsPage.options'), items);
    }
    function label() {
        if (!btn) return;
        btn.title = t('playlistsPage.options');
        btn.setAttribute('aria-label', btn.title);
    }
    function place() {
        const acts = bar.querySelector('.mu-np__acts');
        if (!acts || (btn && acts.lastElementChild === btn)) return;
        if (!btn) { btn = h('button', { type: 'button', class: 'mu-ib k-barmore', 'aria-haspopup': 'dialog', onclick: open }, icon('dots', { size: 19 })); label(); }
        acts.append(btn);
    }

    place();
    const obs = typeof MutationObserver !== 'undefined' ? new MutationObserver(place) : null;
    if (obs) obs.observe(bar, { childList: true, subtree: true });
    const offLang = onLangChange(label);
    return () => { if (obs) obs.disconnect(); if (typeof offLang === 'function') offLang(); };
}
