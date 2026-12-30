// Les conditions d'utilisation avant le premier message, dans Kaona Video :
// kaona-api refuse un film envoyé tant qu'elles ne sont pas acceptées (code `terms_required`) ; le client
// (kaona-client, withTerms) appelle cette fenêtre, puis renvoie le message une fois acceptées. Mêmes règles que
// la fenêtre de Kaona Music (src/app/terms-gate.js), dans la langue de Video (L()).

import { L } from './i18n.js';

// The terms' page: the site's legal folder from the build (VITE_LEGAL_BASE_URL); none configured, no link.
const LEGAL_BASE = String((import.meta.env && import.meta.env.VITE_LEGAL_BASE_URL) || '').replace(/\/+$/, '');
const TERMS_URL = LEGAL_BASE ? LEGAL_BASE + '/terms' : '';

/** La fenêtre ; rend true une fois acceptées, false sinon. `open(url)` : ouvrir le texte complet. */
export function showVideoTermsGate({ url = TERMS_URL, open = (u) => window.open(u, '_blank', 'noopener,noreferrer') } = {}) {
    return new Promise((resolve) => {
        document.querySelectorAll('.kv-terms').forEach((n) => n.remove());
        const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
        const overlay = el('div', 'kv-modal kv-terms');
        const card = el('div', 'kv-modal__card');
        card.setAttribute('role', 'dialog');
        card.setAttribute('aria-modal', 'true');
        card.style.maxWidth = '460px';
        const title = el('h2', 'card-panel__title', L('Conditions d’utilisation'));
        title.style.margin = '0 0 10px';
        const lead = el('p', null, L('Avant ton premier message, accepte les règles de la communauté Kaolu.'));
        const list = el('ul');
        list.style.cssText = 'margin:0 0 12px;padding-left:18px;display:grid;gap:8px;font-size:13.5px;line-height:1.45;opacity:.85';
        for (const r of [
            'Tolérance zéro : aucun contenu haineux, harcelant, sexuel, violent ou illégal, aucune usurpation d’identité.',
            'Tu peux signaler un message ou un profil et bloquer quelqu’un. Chaque signalement est traité sous 24 heures : le contenu est retiré et son auteur exclu.',
            'Un filtre refuse les mots haineux et les menaces.',
        ]) list.append(el('li', null, L(r)));
        const read = el('a', null, L('Lire les conditions complètes'));
        if (url) read.href = url; else read.hidden = true;
        read.style.cssText = 'color:var(--k-accent,#c4a8ff);font-size:13px';
        read.addEventListener('click', (e) => { e.preventDefault(); if (url) open(url); });
        const btns = el('div');
        btns.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-top:16px';
        const cancel = el('button', 'btn', L('Annuler'));
        const accept = el('button', 'btn btn--primary', L('J’accepte'));
        cancel.type = 'button';
        accept.type = 'button';
        btns.append(cancel, accept);
        card.append(title, lead, list, read, btns);
        overlay.append(card);
        let done = false;
        const end = (ok) => {
            if (done) return;
            done = true;
            overlay.remove();
            document.removeEventListener('keydown', onKey, true);
            resolve(ok);
        };
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); end(false); } };
        cancel.addEventListener('click', () => end(false));
        accept.addEventListener('click', () => end(true));
        overlay.addEventListener('click', (e) => { if (e.target === overlay) end(false); });
        document.addEventListener('keydown', onKey, true);
        document.body.append(overlay);
        setTimeout(() => accept.focus(), 0);
    });
}
