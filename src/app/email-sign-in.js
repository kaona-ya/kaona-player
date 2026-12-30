// The sign-in by e-mail asked over what he was doing (session-access.js): why, the address the code goes to, then the
// code, by the same steps as « Reconnecte-toi » (account-lock.js). The session is still open: nothing else of that screen
// applies. The glass window of the terms of use (terms-gate.js), drawn in Kaona Video's frame too.

import { h } from './dom.js';
import { t } from './i18n.js';
import { stepForm, codeStep } from './account-lock.js';
import { signInAgain } from './session-access.js';
import { isScopeRefusal } from '../kaona-client/index.js';

/**
 * Resolves with what `check(code)` answered, '' when closed. `text`: why, one or two sentences. `doc`, `parent`: the
 * page it is drawn on.
 */
export function showEmailSignIn({ kaona, email, text, check, doc = document, parent = null }) {
    return new Promise((resolve) => {
        (parent || doc).querySelectorAll('dialog.kaccess').forEach((d) => d.dispatchEvent(new Event('cancel')));
        const prev = doc.activeElement;
        let done = false;
        const end = (answer) => {
            if (done) return;
            done = true;
            try { dlg.close(); } catch { /* closed */ }
            dlg.remove();
            if (prev && typeof prev.focus === 'function') { try { prev.focus(); } catch { /* gone */ } }
            resolve(answer);
        };
        const cancel = () => h('button', { type: 'button', class: 'btn', onclick: () => end('') }, t('common.cancel'));
        const step = h('div');
        const draw = (form) => { step.replaceChildren(form); return form; };
        const first = draw(stepForm(h('div', { class: 'muted' }, t('access.sendTo', { email })), t('views.settings.getCode'), async () => {
            const sent = await kaona.requestMagicLink(email);
            draw(codeStep({ ...sent, email }, async (code) => end(await check(code)), cancel())).querySelector('input').focus();
        }, cancel()));
        const dlg = h('dialog', { class: 'sheet kterms kaccess', 'aria-labelledby': 'kaccess-title' },
            h('div', { class: 'sheet__head', id: 'kaccess-title' }, t('access.signIn')),
            h('div', { class: 'kterms__body' }, h('p', { class: 'kterms__lead' }, text), step));
        dlg.addEventListener('cancel', (e) => { e.preventDefault(); end(''); });
        (parent || doc.body).append(dlg);
        try { dlg.showModal(); } catch { dlg.setAttribute('open', ''); }
        setTimeout(() => { try { first.querySelector('.btn--primary').focus(); } catch { /* gone */ } }, 0);
    });
}

/** The whole of it: the window, then Kaolu Player told that the session changed. → 'same' | 'other' | ''. */
export function emailSignIn({ kaona, device = '', text, doc, parent }) {
    return signInAgain({
        kaona, device,
        askCode: (email, check) => showEmailSignIn({ kaona, email, text, check, doc, parent }),
        onSignedIn: () => {
            try { if (window.parent !== window && window.parent.kaonaPlayer) window.parent.kaonaPlayer.notifySync('music'); } catch { /* not in Kaolu Player */ }
        },
    });
}

/** « Se connecter par e-mail » beside something refused for the kind of session (`e`), then `after()`; else null. */
export function accessButton({ kaona, e, after, say, cls = 'btn' }) {
    const me = typeof kaona.me === 'function' ? kaona.me() : null;
    if (!isScopeRefusal(e) || !me || !me.email || typeof kaona.signInForAccess !== 'function') return null;
    return h('button', { type: 'button', class: cls, onclick: async () => {
        try { if (await kaona.signInForAccess(e)) after(); } catch (ex) { say((ex && ex.message) || String(ex)); }
    } }, t('access.signIn'));
}
