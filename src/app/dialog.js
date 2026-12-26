// A question in Kaona's own look, instead of the system's confirm(): no
// Windows sound, the app's buttons, Escape to say no and Enter to say yes.
//   if (!(await askConfirm('Supprimer la playlist ?', { ok: 'Supprimer', danger: true }))) return;
// `careful`: a question that grants something (another device's access): the
// focus on « no », Enter says what the focused button says, never yes by
// itself. `timeoutMs`: no answer by then is a no. Every question is a small light glass
// card, nothing dimmed nor blurred behind (theme.css .ask, 21 Nov.); `light` still raises
// it over the playlists' own cards (playlist-glass.css).
// `other`: the label of a third answer, between « no » and « yes »; it resolves 'other'.

import { h } from './dom.js';
import { t } from './i18n.js';

// `body`: an element shown under the question (a list of what it will do).
export function askConfirm(text, { ok = t('dialog.confirm'), cancel = t('common.cancel'), danger = false, careful = false, timeoutMs = 0, light = false, body = null, other = '' } = {}) {
    return new Promise((resolve) => {
        const prev = document.activeElement;
        let done = false;
        let timer = 0;
        const finish = (v) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            document.removeEventListener('keydown', onKey, true);
            veil.remove();
            if (prev && prev.focus) { try { prev.focus(); } catch { /* gone */ } }
            resolve(v);
        };
        const onKey = (e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
            else if (e.key === 'Enter' && !careful) { e.preventDefault(); e.stopPropagation(); finish(true); }
        };
        const yes = h('button', { type: 'button', class: 'btn ' + (danger ? 'btn--danger' : 'btn--primary'), onclick: () => finish(true) }, ok);
        const no = h('button', { type: 'button', class: 'btn', onclick: () => finish(false) }, cancel);
        const third = other ? h('button', { type: 'button', class: 'btn', onclick: () => finish('other') }, other) : null;
        const veil = h('div', { class: 'ask-veil' + (light ? ' ask-veil--light' : ''), onclick: (e) => { if (e.target === veil) finish(false); } },
            h('div', { class: 'ask', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': text },
                h('p', { class: 'ask__text' }, text),
                body,
                h('div', { class: 'ask__acts' }, no, third, yes)));
        document.body.append(veil);
        document.addEventListener('keydown', onKey, true);
        (careful ? no : yes).focus();
        if (timeoutMs > 0) timer = setTimeout(() => finish(false), timeoutMs);
    });
}
