// The terms of use, accepted before the first message (App Store rule 1.2, Lucas, 30 Nov. 2026): kaona-api refuses a
// message, an invitation or a shared playlist until they are (code `terms_required`); the client (kaona-client
// withTerms) then calls this, and sends again once accepted. Three rules in short, the full text on the configured legal pages.

import { h } from './dom.js';
import { t } from './i18n.js';
import { openExternal } from './attribution.js';
import { legalUrls } from './strings/moderation.js';

/** The dialog; resolves true when accepted, false when cancelled. `doc`: the page it is drawn on. */
export function showTermsGate({ url = legalUrls().terms, platform = null, doc = document, parent = null } = {}) {
    return new Promise((resolve) => {
        (parent || doc).querySelectorAll('dialog.kterms').forEach((d) => d.remove());
        const prev = doc.activeElement;
        const dlg = h('dialog', { class: 'sheet kterms', 'aria-labelledby': 'kterms-title' });
        let done = false;
        const end = (ok) => {
            if (done) return;
            done = true;
            try { dlg.close(); } catch { /* closed */ }
            dlg.remove();
            if (prev && typeof prev.focus === 'function') { try { prev.focus(); } catch { /* gone */ } }
            resolve(ok);
        };
        const accept = h('button', { type: 'button', class: 'btn btn--primary', onclick: () => end(true) }, t('mod.termsAccept'));
        dlg.append(
            h('div', { class: 'sheet__head', id: 'kterms-title' }, t('mod.termsTitle')),
            h('div', { class: 'kterms__body' },
                h('p', { class: 'kterms__lead' }, t('mod.termsLead')),
                h('ul', { class: 'kterms__rules' }, h('li', null, t('mod.termsRule1')), h('li', null, t('mod.termsRule2')), h('li', null, t('mod.termsRule3'))),
                h('a', { href: url, class: 'kterms__link', onclick: (e) => { e.preventDefault(); openExternal(platform, url); } }, t('mod.termsRead'))),
            h('div', { class: 'kterms__btns' },
                h('button', { type: 'button', class: 'btn', onclick: () => end(false) }, t('mod.cancel')),
                accept));
        dlg.addEventListener('cancel', (e) => { e.preventDefault(); end(false); });
        // In Video's frame, inside the panel's shadow root: it has Music's look there.
        (parent || doc.body).append(dlg);
        try { dlg.showModal(); } catch { dlg.setAttribute('open', ''); }
        setTimeout(() => { try { accept.focus(); } catch { /* gone */ } }, 0);
    });
}
