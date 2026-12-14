// The sleep timer in the player bar, right after « + » (desktop): a moon, lit
// while a timer runs, over an invisible select with the queue page's options
// (sleep-timer.js). The bar is drawn by the player: the moon goes in once it
// is there, and again if it is redrawn (as devices-menu.js).

import { h } from './dom.js';
import { sleepOptions, sleepLabel } from './sleep-timer.js';
import { t, onLangChange } from './i18n.js';

const MOON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>';

export function setupBarSleep({ bar, sleep }) {
    if (!bar || !sleep) return () => {};
    let box = null;
    let select = null;

    function paint() {
        if (!box) return;
        const st = sleep.status();
        const value = st.active ? (st.value || 'off') : 'off';
        if (![...select.options].some((o) => o.value === value)) select.append(h('option', { value }, sleepLabel(st)));
        select.value = value;
        const label = st.active ? t('sleepTimer.barLabel', { label: sleepLabel(st) }) : t('sleepTimer.barTitle');
        box.classList.toggle('is-on', st.active);
        box.classList.toggle('is-ending', !!(st.active && st.mode === 'minutes' && st.remainingMs != null && st.remainingMs <= 30000));
        box.title = label;
        select.setAttribute('aria-label', label);
    }

    function place() {
        if (box && bar.contains(box)) return;
        const add = bar.querySelector('[data-mu="add-current"]');
        if (!add) return;
        select = h('select', { class: 'k-sleepbtn__select', onchange: (e) => { sleep.apply(e.target.value); paint(); } },
            ...sleepOptions().map(([k, label]) => h('option', { value: k }, label)));
        box = h('span', { class: 'mu-ib k-sleepbtn' }, select);
        box.insertAdjacentHTML('afterbegin', MOON);
        add.after(box);
        paint();
    }

    place();
    const obs = typeof MutationObserver !== 'undefined' ? new MutationObserver(place) : null;
    if (obs) obs.observe(bar, { childList: true, subtree: true });
    const off = sleep.onChange(paint);
    // Réglages › Langue: the choices and the title say it in the new language.
    const offLang = onLangChange(() => {
        if (!select) return;
        const labels = new Map(sleepOptions());
        for (const o of select.options) if (labels.has(o.value)) o.textContent = labels.get(o.value);
        paint();
    });
    // A timer in minutes: the title counts down.
    const tick = setInterval(() => { if (box && sleep.status().mode === 'minutes') paint(); }, 30000);
    return () => { if (obs) obs.disconnect(); if (typeof off === 'function') off(); offLang(); clearInterval(tick); };
}
