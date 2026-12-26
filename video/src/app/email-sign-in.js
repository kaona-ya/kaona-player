// La connexion par e-mail demandée par-dessus ce qu'on faisait : une action que la session de cet appareil n'ouvre pas
// (kaona-client, withAccess), ou l'administration. Pourquoi, l'adresse où part le code, puis le code. Même fenêtre
// que les conditions d'utilisation (terms-gate.js).

import { L } from './i18n.js';

/** La session d'avant remise à la place de celle qui vient de s'ouvrir, qui est fermée. */
export async function restoreSession(kaona, before) {
    await kaona.signOut().catch(() => {});
    if (before) await kaona.setRawSession(before);
}

/**
 * Le code reçu par e-mail ouvre la session ; rend celle d'avant (restoreSession, si la suite échoue). Un compte qui
 * avait déjà une adresse n'en change pas par ce chemin : une autre personne, et la session d'avant revient.
 */
export async function verifyByEmail({ kaona, email, code, device }) {
    const before = kaona.getRawSession();
    await kaona.verify({ email, code, device });
    if (before && before.user && before.user.email && kaona.me().id !== before.user.id) {
        await restoreSession(kaona, before);
        throw Object.assign(new Error(L('Cette adresse ouvre un autre compte : rien n’a changé sur cet appareil.')), { stop: true });
    }
    return before;
}

/**
 * Rend true une fois `submit(code)` passé, false si la fenêtre est fermée. Une erreur de `submit` s'écrit dans la
 * fenêtre ; avec `stop: true`, elle la ferme et remonte. `request(email)` envoie le code.
 */
export function showVideoEmailSignIn({ email, text, request, submit }) {
    return new Promise((resolve, reject) => {
        document.querySelectorAll('.kv-email').forEach((n) => n.dispatchEvent(new Event('kv:close')));
        const el = (tag, cls, words) => { const n = document.createElement(tag); if (cls) n.className = cls; if (words) n.textContent = words; return n; };
        const overlay = el('div', 'kv-modal kv-email');
        const card = el('form', 'kv-modal__card');
        card.noValidate = true;
        card.setAttribute('role', 'dialog');
        card.setAttribute('aria-modal', 'true');
        card.setAttribute('aria-label', L('Se connecter par e-mail'));
        card.style.maxWidth = '460px';
        const title = el('h2', 'card-panel__title', L('Se connecter par e-mail'));
        title.style.margin = '0 0 10px';
        const lead = el('p', null, text);
        lead.style.margin = '0 0 10px';
        const status = el('p', 'card-panel__desc', L('Un code sera envoyé à {email}.', { email }));
        status.setAttribute('role', 'status');
        status.style.overflowWrap = 'anywhere';
        const field = el('div', 'form-field');
        field.hidden = true;
        const label = el('label', null, L('Code reçu par e-mail'));
        const code = el('input', 'text-input');
        code.id = 'kv-email-code';
        label.htmlFor = code.id;
        code.type = 'text';
        code.inputMode = 'numeric';
        code.autocomplete = 'one-time-code';
        code.placeholder = '123456';
        code.maxLength = 12;
        field.append(label, code);
        const btns = el('div');
        btns.style.cssText = 'display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:16px';
        const cancel = el('button', 'btn', L('Annuler'));
        const go = el('button', 'btn btn--primary', L('Recevoir le code'));
        cancel.type = 'button';
        go.type = 'submit';
        btns.append(cancel, go);
        card.append(title, lead, status, field, btns);
        overlay.append(card);
        let sent = false;
        let done = false;
        const end = (finish, value) => {
            if (done) return;
            done = true;
            overlay.remove();
            document.removeEventListener('keydown', onKey, true);
            finish(value);
        };
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); end(resolve, false); } };
        card.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (go.disabled || (sent && !code.value.trim())) return;
            go.disabled = true;
            try {
                if (sent) {
                    status.textContent = L('Connexion…');
                    await submit(code.value.trim());
                    end(resolve, true);
                    return;
                }
                status.textContent = L('Envoi du code…');
                const r = await request(email);
                sent = true;
                status.textContent = L('Code envoyé à {email}, valable {minutes} minutes.', { email, minutes: r.expiresInMinutes });
                field.hidden = false;
                go.textContent = L('Se connecter');
                code.focus();
            } catch (err) {
                if (err && err.stop) { end(reject, err); return; }
                status.textContent = L('Erreur : {e}', { e: (err && err.message) || err });
            } finally {
                go.disabled = false;
            }
        });
        cancel.addEventListener('click', () => end(resolve, false));
        overlay.addEventListener('kv:close', () => end(resolve, false));
        overlay.addEventListener('click', (e) => { if (e.target === overlay) end(resolve, false); });
        document.addEventListener('keydown', onKey, true);
        document.body.append(overlay);
        setTimeout(() => go.focus(), 0);
    });
}
