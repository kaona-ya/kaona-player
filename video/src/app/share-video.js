// « Partager » d'une fiche de film ou de série (Lucas, 20 nov., lot 1 du plan « Partager et messagerie » de
// kaona-app) : le même petit menu en verre que dans Kaona Music, « Copier le lien » (la page publique de kaona-api,
// /k/<code>, lisible sans Kaona, avec TMDB) et « Envoyer à un ami » (une personne suivie, un petit mot si l'on veut).
// La carte ne porte que l'identifiant TMDB, le titre, l'année et l'affiche de TMDB ; la boîte de réception est dans
// Kaona Music (barre du haut), qui ouvre la fiche ici (kaonaPlayer.openIn('video', '#/film/<id>')).
//
// Construit à la main (createElement) : rien ne dépend du h() de cette app.

import { L } from './i18n.js';

// Its CSS (share-video.css) is loaded by main.js: the Node checks read this module.

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const LINK = '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>';
const SHARE = '<path d="M12 15V4"/><path d="m8 7.5 4-4 4 4"/><path d="M6 11.5v7a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5v-7"/>';
const PEOPLE = '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><circle cx="17" cy="9" r="2.5"/><path d="M15.5 14.2A4.5 4.5 0 0 1 21 18.5"/>';
const svg = (d, size = 18) => { const s = el('span', 'icon'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`; return s; };

/** La carte d'un film ou d'une série de TMDB, ou null. */
export function screenCard({ kind = 'film', tmdbId, title, year = 0, posterPath = '' }) {
    if (!/^\d{1,10}$/.test(String(tmdbId || '')) || !String(title || '').trim()) return null;
    const card = { kind: kind === 'series' ? 'series' : 'film', title: String(title).trim().slice(0, 300), ids: { tmdb: String(tmdbId) } };
    const y = Math.round(Number(year)); if (y > 1000 && y < 3000) card.year = y;
    if (/^\/[A-Za-z0-9_.-]+$/.test(String(posterPath || ''))) card.cover = `https://image.tmdb.org/t/p/w342${posterPath}`;
    return card;
}

async function copyText(text) {
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; } } catch { /* plus bas */ }
    try {
        const f = el('textarea'); f.value = text; f.style.cssText = 'position:fixed;left:-9999px;opacity:0';
        document.body.append(f); f.select(); const ok = document.execCommand('copy'); f.remove(); return ok;
    } catch { return false; }
}

/** Le bouton « Partager » d'une fiche ; `card` : celle de screenCard(). Sans Kaolu Account ni carte : rien. */
export function shareScreenButton({ kaona, card, toast = () => {} }) {
    if (!card || !kaona || typeof kaona.shareLink !== 'function') return null;
    const btn = el('button', 'btn kvshare-btn');
    btn.type = 'button';
    btn.title = L('Partager');
    btn.setAttribute('aria-haspopup', 'menu');
    btn.append(svg(SHARE, 17), el('span', null, L('Partager')));
    let pop = null;
    const say = (m) => { try { toast(m); } catch { /* rien */ } };
    const close = () => {
        if (!pop) return;
        pop.remove(); pop = null;
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', close);
    };
    const outside = (e) => { if (pop && !pop.contains(e.target) && !btn.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    const place = () => {
        if (!pop) return;
        const r = btn.getBoundingClientRect();
        const w = pop.offsetWidth || 260; const hh = pop.offsetHeight || 120;
        let y = r.bottom + 8; if (y + hh > innerHeight - 8) y = Math.max(8, r.top - hh - 8);
        pop.style.left = Math.round(Math.min(Math.max(8, r.left), innerWidth - w - 8)) + 'px';
        pop.style.top = Math.round(y) + 'px';
    };
    const item = (icon, label, onclick) => { const b = el('button', 'kvshare-item'); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.append(icon, el('span', null, label)); b.addEventListener('click', onclick); return b; };

    function menu() {
        pop.replaceChildren();
        pop.classList.remove('kvshare-pop--wide');
        if (!kaona.isSignedIn()) { pop.append(el('p', 'kvshare-note', L('Connectez votre Compte Kaolu pour partager.'))); return; }
        const copy = item(svg(LINK, 17), 'Copier le lien', async () => {
            copy.disabled = true;
            try { const r = await kaona.shareLink(card); say((await copyText(r.url)) ? 'Lien copié' : r.url); close(); } catch (e) { say(L('Impossible : ') + ((e && e.message) || e)); copy.disabled = false; }
        });
        pop.append(copy, item(svg(PEOPLE, 17), 'Envoyer à un ami', picker));
    }

    async function picker() {
        pop.replaceChildren();
        pop.classList.add('kvshare-pop--wide');
        const head = el('div', 'kvshare-head');
        const back = el('button', 'kvshare-back', '‹'); back.type = 'button'; back.title = L('Retour'); back.addEventListener('click', menu);
        head.append(back, el('b', null, L('Envoyer à un ami')));
        const field = el('input', 'kvshare-field'); field.type = 'search'; field.placeholder = L('Chercher parmi vos abonnements');
        const list = el('div', 'kvshare-list');
        const note = el('input', 'kvshare-field'); note.type = 'text'; note.maxLength = 1000; note.placeholder = L('Un petit mot (facultatif)');
        const send = el('button', 'kvshare-send', L('Envoyer')); send.type = 'button'; send.disabled = true;
        pop.append(head, field, list, note, send);
        list.append(el('p', 'kvshare-note', L('Chargement…')));
        place();
        let people = []; let chosen = null;
        try { people = (((await kaona.follows()) || {}).following || []).filter((p) => p.state === 'accepted'); } catch (e) { say(L('Impossible : ') + ((e && e.message) || e)); }
        if (!pop) return;
        const paint = () => {
            list.replaceChildren();
            const q = field.value.trim().toLowerCase().replace(/^@/, '');
            const shown = people.filter((p) => !q || String(p.handle).toLowerCase().includes(q) || String(p.name || '').toLowerCase().includes(q));
            if (!shown.length) { list.append(el('p', 'kvshare-note', people.length ? L('Personne de ce nom') : L('Vous ne suivez encore personne sur Kaolu'))); return; }
            for (const p of shown) {
                const b = el('button', 'kvshare-person' + (chosen && chosen.handle === p.handle ? ' is-on' : ''));
                b.type = 'button';
                const pic = el('span', 'kvshare-pic');
                if (p.avatar && /^(https:|data:image\/)/.test(p.avatar)) { const img = el('img'); img.src = p.avatar; img.alt = ''; img.referrerPolicy = 'no-referrer'; pic.append(img); } else pic.textContent = String(p.name || p.handle || '?').charAt(0).toUpperCase();
                const txt = el('span', 'kvshare-person__txt'); txt.append(el('b', null, p.name || p.handle), el('small', null, '@' + p.handle));
                b.append(pic, txt);
                b.addEventListener('click', () => { chosen = p; send.disabled = false; paint(); note.focus(); });
                list.append(b);
            }
        };
        field.addEventListener('input', paint);
        paint(); place(); field.focus();
        const go = async () => {
            if (!chosen) return;
            send.disabled = true; send.textContent = L('Envoi…');
            try {
                const r = await kaona.sendMessage(chosen.handle, { text: note.value.trim(), card });
                const name = chosen.name || '@' + chosen.handle;
                say(r && r.conversation && r.conversation.state === 'pending' ? L('Demande envoyée à {nom} : il ou elle doit accepter', { nom: name }) : L('Envoyé à {nom}', { nom: name }));
                close();
            } catch (e) { say(L('Impossible : ') + ((e && e.message) || e)); send.disabled = false; send.textContent = L('Envoyer'); }
        };
        send.addEventListener('click', go);
        note.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    }

    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (pop) { close(); return; }
        pop = el('div', 'kvshare-pop');
        pop.setAttribute('role', 'menu');
        document.body.append(pop);
        menu(); place();
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('keydown', onKey, true);
        window.addEventListener('resize', close);
    });
    return btn;
}
