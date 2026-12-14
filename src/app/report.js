// « Signaler » a message or a profile (App Store rule 1.2, Lucas, 30 Nov. 2026): a reason, a word if he wants, and
// « Bloquer aussi » ticked by default; sent to kaona-api (POST /v1/report), whose queue is answered within 24 hours.
// Drawn inside the menu that asked for it (the conversation's « ⋯ », a message's picker, a profile's « ⋯ »), so it
// works in Music's page and in the panel drawn in Video's frame alike.

import { h, clear } from './dom.js';
import { t } from './i18n.js';

export const REPORT_REASONS = ['spam', 'harassment', 'hate', 'sexual', 'violence', 'self-harm', 'impersonation', 'other'];

/**
 * Fills `box` with the form. `target`: { kind: 'message'|'profile', handle, messageId? }; `onDone(result)` after a
 * report sent (result.blocked: he blocked too), `onCancel()` otherwise; `say(text)` shows a short line.
 */
export function fillReportForm(box, { kaona, target, onDone = () => {}, onCancel = () => {}, say = () => {} }) {
    clear(box);
    box.classList.add('kreport');
    let reason = '';
    const send = h('button', { type: 'button', class: 'kinbox__danger kreport__send', disabled: true }, t('mod.send'));
    const reasons = h('div', { class: 'kreport__reasons', role: 'radiogroup', 'aria-label': t('mod.reportTitle') });
    for (const r of REPORT_REASONS) {
        const b = h('button', { type: 'button', class: 'kreport__reason', role: 'radio', 'aria-checked': 'false', onclick: () => {
            reason = r;
            for (const x of reasons.children) { const on = x === b; x.classList.toggle('is-on', on); x.setAttribute('aria-checked', String(on)); }
            send.disabled = false;
        } }, t('mod.reason.' + r));
        reasons.append(b);
    }
    const details = h('textarea', { class: 'kreport__details', rows: '2', maxlength: '500', placeholder: t('mod.details'), 'aria-label': t('mod.details') });
    const block = h('input', { type: 'checkbox', checked: true });
    send.addEventListener('click', async () => {
        if (!reason) return;
        send.disabled = true;
        try {
            const r = await kaona.report({ ...target, reason, details: details.value.trim(), block: block.checked });
            say(t('mod.sent'));
            onDone(r || {});
        } catch (e) {
            send.disabled = false;
            say((e && e.message) || String(e));
        }
    });
    box.append(
        h('p', { class: 'kreport__title' }, h('b', null, target.kind === 'message' ? t('mod.reportMessage') : t('mod.reportProfile')), ' · ', t('mod.reportTitle')),
        reasons,
        details,
        h('label', { class: 'kreport__block' }, block, h('span', null, t('mod.alsoBlock'))),
        h('div', { class: 'kinbox__ask-btns' },
            h('button', { type: 'button', class: 'kinbox__ghost', onclick: onCancel }, t('mod.cancel')),
            send));
    return box;
}
