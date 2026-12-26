// The device waits for its owner (account-switch.js accountLock): their session ended, or was closed from another of
// their devices. This screen alone is drawn: no server, no library, nothing read from them. Two ways out:
//   sign in        by the code sent by e-mail, or from a device already signed in; the owner finds everything as it
//                  was, another account is asked about first (createAccountGate)
//   start fresh    asked twice, then the clearing of a sign-out (leaveDevice), which sets aside what only this device has
// Both end with `restart()`: the page starts again and settles the device.

import { h } from './dom.js';
import { t, dateLocale } from './i18n.js';

const button = (label, onclick, cls = 'btn') => h('button', { type: 'button', class: cls, onclick }, label);
const said = (e) => (e && e.message) || String(e);

/** A form whose answer may be refused: said under it, the button back. */
export function stepForm(fields, submitLabel, submit, other) {
    const err = h('div', { class: 'form__error', role: 'alert' });
    const ok = h('button', { type: 'submit', class: 'btn btn--primary' }, submitLabel);
    return h('form', { class: 'form', onsubmit: async (e) => {
        e.preventDefault();
        err.textContent = '';
        ok.disabled = true;
        try { await submit(); } catch (ex) { err.textContent = said(ex); } finally { ok.disabled = false; }
    } }, fields, err, h('div', { class: 'form__row', style: { flexWrap: 'wrap' } }, ok, other));
}

/** The code sent by e-mail (`sent`: requestMagicLink's answer), typed then checked by `check(code)`. */
export function codeStep(sent, check, other) {
    const { email, devCode, expiresInMinutes } = sent;
    const code = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', placeholder: '123 456', required: true, value: devCode || '' });
    return stepForm([h('div', { class: 'muted' }, t('views.settings.codeSent', { email, minutes: expiresInMinutes || 15 })), h('label', null, t('views.settings.codeLabel'), code)],
        t('views.settings.signIn'), () => check(code.value), other);
}

/** `lock`: { email }, masked; `failed`: the last clearing did not go through; `fresh()`: clears, once confirmed. */
export function accountLockView({ kaona, lock, failed = false, device = '', confirm, note = () => null, fresh, restart }) {
    const box = h('div', { class: 'boot-error account-lock' });
    let run = 0; // a device's code asked for, given up when another step is drawn

    function draw(...step) {
        box.replaceChildren(h('div', null,
            h('h1', null, t('accountLock.title')),
            h('p', null, t('accountLock.help'), lock.email ? [' ', h('strong', { dir: 'auto' }, lock.email)] : null),
            failed ? h('p', { role: 'alert' }, t('accountSwitch.failed')) : null,
            ...step,
            h('div', { class: 'form__row', style: { marginTop: '28px' } }, button(t('accountSwitch.fresh'), startFresh, 'btn btn--danger'))));
        const field = box.querySelector('input');
        if (field) field.focus();
    }

    async function startFresh() {
        if (!await confirm(t('accountSwitch.freshAsk'), { ok: t('accountSwitch.fresh'), danger: true, careful: true, body: note() })) return;
        run++;
        await fresh();
        restart();
    }

    function askEmail() {
        run++;
        const email = h('input', { type: 'email', required: true, autocomplete: 'email', placeholder: t('views.settings.emailPlaceholder') });
        draw(stepForm(h('label', null, t('views.settings.email'), email), t('views.settings.getCode'),
            async () => askCode(await kaona.requestMagicLink(email.value)),
            button(t('views.settings.signInOtherDevice'), askDevice)));
    }

    function askCode(sent) {
        draw(codeStep(sent, async (code) => { await kaona.verify({ email: sent.email, code, device }); restart(); },
            button(t('views.settings.otherEmail'), askEmail)));
    }

    async function askDevice() {
        const mine = ++run;
        const back = button(t('views.settings.email'), askEmail);
        const again = (text) => { if (mine === run) draw(h('div', { class: 'form' }, h('div', { class: 'form__error', role: 'alert' }, text), h('div', { class: 'form__row', style: { flexWrap: 'wrap' } }, button(t('views.pair.retry'), askDevice, 'btn btn--primary'), back))); };
        draw(h('div', { class: 'form' }, h('div', { class: 'muted' }, t('views.pair.requesting')), h('div', { class: 'form__row', style: { flexWrap: 'wrap' } }, back)));
        let r;
        try { r = await kaona.startDeviceSignIn({ device }); } catch (e) { again(said(e)); return; }
        if (mine !== run) return;
        draw(h('div', { class: 'form' },
            h('div', { class: 'muted' }, t('views.pair.waitHelp')),
            h('div', { 'aria-live': 'polite', style: { font: '600 34px/1.2 ui-monospace, Consolas, monospace', letterSpacing: '0.12em', margin: '14px 0 6px', userSelect: 'all', webkitUserSelect: 'all' } }, r.code),
            h('div', { class: 'muted' }, t('views.pair.validUntil', { time: new Date(r.expiresAt).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' }) })),
            h('div', { class: 'form__row', style: { flexWrap: 'wrap' } }, back)));
        while (Date.now() < r.expiresAt) {
            await new Promise((resolve) => setTimeout(resolve, (r.interval || 2) * 1000));
            if (mine !== run) return;
            try { if (await kaona.pollDeviceSignIn(r.pollToken)) { restart(); return; } } catch (e) {
                if (e.status === 410) break;
                if (e.code === 'account_kept') { again(said(e)); return; }
                // Anything else (the network): asked again at the next turn.
            }
        }
        again(t('views.pair.expired'));
    }

    askEmail();
    return box;
}
