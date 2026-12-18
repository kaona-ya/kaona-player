// « Signaler un bug / Report a Bug » for Kaona Music alone (an Android phone, the
// web): Kaona Player's shell has its own (player/shell.js), and this one sends the
// same envelope to the same relay. Its words are the shell's (player/shell-lib.js,
// the 15 languages), so the two never say it differently.
//
// The report goes to Kaona Studio's public relay, which posts it in a private
// channel: the app never holds a webhook address. It carries the user's words, a
// category, an optional contact, and what the app is (name, version, platform,
// language, the screen's address without its query). No journal, no server
// address, no token: the form shows all of it before it is sent.

import { h } from './dom.js';
import { serviceUrl } from '../config/services.js';
import { getLang } from './i18n.js';
import { shellStrings } from '../../player/shell-lib.js';

/** Where a report is sent (the build's configuration); '' when none is set up: the form is not offered. */
export const bugReportUrl = () => serviceUrl('bugReport');
const TIMEOUT_MS = 15000;
const CATEGORIES = [['bug', 'bugCatBug'], ['crash', 'bugCatCrash'], ['ui', 'bugCatUi'], ['performance', 'bugCatPerf'], ['other', 'bugCatOther']];

/** What goes with the user's words (shown in the form, then sent). */
export function bugEnvelope({ version = '', platform = {}, lang = getLang(), hash = '' } = {}) {
    const os = platform.os || (platform.mobile ? 'mobile' : platform.kind || 'web');
    return {
        app: 'kaona-player',
        version: String(version || '').slice(0, 32),
        platform: [os, platform.mobile ? 'phone' : '', platform.kind || ''].filter(Boolean).join(' · ').slice(0, 80),
        locale: lang,
        diagnostics: { mode: 'music', screen: String(hash || '').split('?')[0].slice(0, 80) },
    };
}

/** The payload as the relay takes it (lib/kaona-os.js in kaona-os): 8 to 2000 characters. */
export function bugPayload(envelope, { category = 'bug', message = '', contact = '' } = {}) {
    return {
        ...envelope,
        category: CATEGORIES.some(([k]) => k === category) ? category : 'bug',
        message: String(message || '').trim().slice(0, 2000),
        contact: String(contact || '').trim().slice(0, 120),
    };
}

/** The discreet button beside « Réglages »; null under Kaona Player (its shell has one). */
export function bugButton(ctx) {
    if (ctx.playerShell || !bugReportUrl()) return null;
    const s = shellStrings(getLang());
    return h('button', { type: 'button', class: 'btn btn--mini bug-btn', title: s.reportBug, 'aria-label': s.reportBug, onclick: () => openBugReport(ctx) },
        h('span', { class: 'bug-btn__icon', 'aria-hidden': 'true' }, '!'), h('span', { class: 'bug-btn__label' }, s.reportBug));
}

/** The form: a small glass card (theme.css .ask), nothing dimmed nor blurred behind. */
export async function openBugReport({ platform = {} } = {}) {
    if (document.querySelector('.bug-veil') || !bugReportUrl()) return;
    const s = shellStrings(getLang());
    const version = typeof platform.appVersion === 'function' ? await platform.appVersion().catch(() => '') : '';
    const envelope = bugEnvelope({ version, platform, hash: location.hash });
    const prev = document.activeElement;

    const category = h('select', { class: 'select bug__input' }, CATEGORIES.map(([k, key]) => h('option', { value: k }, s[key])));
    const message = h('textarea', { class: 'bug__input bug__message', rows: 5, maxlength: 2000, placeholder: s.bugPlaceholder });
    const contact = h('input', { class: 'bug__input', type: 'text', maxlength: 120, placeholder: s.bugContactPlaceholder, autocomplete: 'off' });
    const status = h('p', { class: 'bug__status', role: 'status', 'aria-live': 'polite' });
    const submit = h('button', { type: 'submit', class: 'btn btn--primary' }, s.bugSend);
    const cancel = h('button', { type: 'button', class: 'btn', onclick: () => close() }, s.bugCancel);
    const sent = h('details', { class: 'bug__data' }, h('summary', null, s.bugData), h('pre', null, JSON.stringify(envelope, null, 2)));

    const say = (text, error = false) => { status.textContent = text; status.classList.toggle('is-error', error); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    const close = () => {
        document.removeEventListener('keydown', onKey, true);
        veil.remove();
        if (prev && prev.focus) { try { prev.focus(); } catch { /* gone */ } }
    };

    const form = h('form', { class: 'ask bug', role: 'dialog', 'aria-modal': 'true', 'aria-label': s.bugTitle, onsubmit: async (e) => {
        e.preventDefault();
        const payload = bugPayload(envelope, { category: category.value, message: message.value, contact: contact.value });
        if (payload.message.length < 8) { say(s.bugTooShort, true); message.focus(); return; }
        submit.disabled = true;
        submit.textContent = s.bugSending;
        say('');
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        const giveUp = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null;
        try {
            // The page's own fetch, as the shell's: the relay answers any origin (CORS *).
            const res = await fetch(bugReportUrl(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                ...(ctrl ? { signal: ctrl.signal } : {}),
            });
            if (!res || !res.ok) throw new Error('HTTP ' + (res && res.status));
            message.value = '';
            say(s.bugSent);
            setTimeout(close, 1100);
        } catch {
            say(s.bugFailed, true);
        } finally {
            if (giveUp) clearTimeout(giveUp);
            submit.disabled = false;
            submit.textContent = s.bugSend;
        }
    } },
        h('h2', { class: 'bug__title' }, s.bugTitle),
        h('p', { class: 'bug__sub muted' }, s.bugSub),
        h('label', { class: 'bug__field' }, h('span', null, s.bugCategory), category),
        h('label', { class: 'bug__field' }, h('span', null, s.bugMessage), message),
        h('label', { class: 'bug__field' }, h('span', null, s.bugContact), contact),
        sent,
        status,
        h('div', { class: 'ask__acts' }, cancel, submit));
    const veil = h('div', { class: 'ask-veil bug-veil', onclick: (e) => { if (e.target === veil) close(); } }, form);
    document.body.append(veil);
    document.addEventListener('keydown', onKey, true);
    message.focus();
}
