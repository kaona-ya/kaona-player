// « Plus comme ça » and « moins comme ça » in the player bar, right after
// the sleep timer's moon (desktop), as on the full-screen screen (mobile.js): the
// song playing counts more or less in the mixes, radios and Découvrir
// (feedback.js). The bar is drawn by the player: the buttons go in once it is
// there, and again if it is redrawn (as bar-sleep.js).

import { h } from './dom.js';
import { icon } from './icons.js';
import { t, onLangChange } from './i18n.js';

export function setupBarThumbs({ bar, feedback, getPlayer, toast }) {
    if (!bar || !feedback) return { paint: () => {} };
    let up = null;
    let down = null;

    const current = () => {
        const p = getPlayer();
        return p ? p.state().track || '' : '';
    };

    function paint() {
        if (!up) return;
        const id = current();
        const fb = id ? feedback.of(id) : null;
        up.classList.toggle('is-on', fb === 'up');
        down.classList.toggle('is-on', fb === 'down');
        up.setAttribute('aria-pressed', fb === 'up' ? 'true' : 'false');
        down.setAttribute('aria-pressed', fb === 'down' ? 'true' : 'false');
        up.disabled = down.disabled = !id;
        // Strict Spotify: nothing about its songs feeds the mixes, so nothing to press.
        up.hidden = down.hidden = !!id && !feedback.can(id);
    }

    async function vote(value) {
        const id = current();
        if (!id) return;
        const now = await feedback.set(id, value);
        toast(now === 'up' ? t('mobile.np.moreLikeToast') : now === 'down' ? t('mobile.np.lessLikeToast') : t('mobile.np.feedbackCleared'), 2200);
        paint();
    }

    function label() {
        if (!up) return;
        for (const [b, key] of [[up, 'mobile.np.moreLike'], [down, 'mobile.np.lessLike']]) { b.title = t(key); b.setAttribute('aria-label', t(key)); }
    }

    function place() {
        if (up && bar.contains(up)) return;
        // Lucas (4 nov.): beside the sleep timer's moon (bar-sleep.js), else after « + »; after the
        // download button that follows the moon when it is there (bar-offline.js, 20 Nov.).
        const anchor = bar.querySelector('.k-offbtn') || bar.querySelector('.k-sleepbtn') || bar.querySelector('[data-mu="add-current"]');
        if (!anchor) return;
        up = h('button', { type: 'button', class: 'mu-ib k-thumb k-thumb--up', onclick: () => vote('up') }, icon('more'));
        down = h('button', { type: 'button', class: 'mu-ib k-thumb k-thumb--down', onclick: () => vote('down') }, icon('less'));
        anchor.after(up, down);
        label();
        paint();
    }

    place();
    if (typeof MutationObserver !== 'undefined') new MutationObserver(place).observe(bar, { childList: true, subtree: true });
    onLangChange(label);
    return { paint };
}
