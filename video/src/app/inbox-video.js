// Les messages entre membres Kaona en mode Vidéo (Lucas, 20 nov. : l'icône des messages manquait dans la barre de
// Vidéo, à côté de l'activité des amis). La boîte vit dans Kaona Music (src/app/inbox.js de kaona-app) : ce bouton
// en montre la pastille (le même compte, par `onCount`).
// Lucas, 25 nov. : « le bouton Messages me renvoie en Musique ». Cliqué, il ouvre maintenant la même boîte ici, sans
// changer de mode : les deux cadres de Kaona Player sont de la même origine, et la boîte de Musique se dessine dans
// un élément de cette page (inbox-host.js de kaona-app : une racine d'ombre qui porte l'allure de Musique, les
// couleurs de Vidéo). Le Hub de Musique aussi, sur #/hub (`hubPage`).
// Hors de Kaona Player, ou sans la boîte de Musique : pas de bouton, pas de Hub.

import { L } from './i18n.js';

// Son CSS (inbox-video.css) est chargé par main.js : les tests de Node lisent ce module.

const MESSAGE_D = '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 3.5V17h0A2.5 2.5 0 0 1 4 14.5z"/>';

/** Kaona Player (la coquille) et la boîte de Musique, ou null. */
function musicInbox() {
    try {
        const kp = window.parent !== window ? window.parent.kaonaPlayer : null;
        const music = kp && kp.frames ? kp.frames.music : null;
        const inbox = music && music.__kaonaInbox;
        return kp && inbox && typeof inbox.toggle === 'function' ? { kp, inbox } : null;
    } catch { return null; }
}

/** `toast` : les messages de Vidéo (ce qu'affiche la boîte : « Envoyé », une erreur). */
export function setupVideoInbox({ toast = null } = {}) {
    const buttons = new Set();
    let count = 0;
    let unsub = null;
    let holder = null;

    function paint() {
        for (const b of buttons) {
            const dot = b.querySelector('.vinbox__dot');
            dot.textContent = count > 99 ? '99+' : String(count);
            dot.hidden = !count;
            b.setAttribute('aria-label', count ? L('Messages ({n} non lus)', { n: count }) : L('Messages'));
        }
    }
    // Le compte de Musique, suivi une seule fois (la barre de Vidéo est redessinée à chaque écran).
    function follow() {
        if (unsub) return;
        const m = musicInbox();
        if (!m || typeof m.inbox.onCount !== 'function') return;
        unsub = m.inbox.onCount((n) => { count = Number(n) || 0; paint(); });
    }

    const available = () => document.documentElement.dataset.inPlayer === '1' && !document.documentElement.classList.contains('is-tv') && !!musicInbox();

    // L'élément de cette page où Musique dessine sa boîte (et une fiche ouverte depuis le Hub) : sur <body>, pas
    // dans la barre, redessinée à chaque écran.
    function holderEl() {
        if (holder && holder.isConnected) return holder;
        holder = document.createElement('div');
        holder.className = 'vinbox-host';
        document.body.append(holder);
        return holder;
    }
    const say = (msg) => { try { if (typeof toast === 'function') toast(msg); } catch { /* rien */ } };

    /** La boîte, ouverte ici (ou fermée si elle l'est déjà), sous `anchor`. Sans la nouvelle boîte : en Musique. */
    function open(anchor = null) {
        const m = musicInbox();
        if (!m) return;
        if (typeof m.inbox.hub === 'function') {
            try { m.inbox.toggle(undefined, { win: window, holder: holderEl(), anchor, toast: say }); return; } catch { /* comme avant, ci-dessous */ }
        }
        // Une Musique plus ancienne (sans `hub`) : comme avant, Kaona Player passe en Musique, boîte ouverte.
        if (m.kp.mode !== 'music' && typeof m.kp.setMode === 'function') m.kp.setMode('music');
        setTimeout(() => { try { m.inbox.toggle(true); } catch { /* rien */ } }, 60);
    }

    /** Le bouton de la barre du haut, avant celui de l'activité des amis. */
    function button() {
        // La barre est redessinée à chaque écran : les boutons d'avant s'en vont (un nouveau n'y est pas encore).
        for (const old of [...buttons]) if (!old.isConnected) buttons.delete(old);
        follow();
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'nav-icon vinbox-btn';
        b.title = L('Messages');
        b.setAttribute('aria-label', L('Messages'));
        b.setAttribute('aria-haspopup', 'dialog');
        b.innerHTML = `<span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${MESSAGE_D}</svg></span><span class="vinbox__dot" hidden></span>`;
        b.addEventListener('click', () => open(b));
        buttons.add(b);
        paint();
        return b;
    }

    // ----- le Hub (Lucas, 25 nov.) : la page de Musique (membres Kaona, amis Last.fm, suivre) sur #/hub -----

    /** Le Hub est-il là (Kaona Player, une Musique qui le prête, un Kaona ID) ? */
    const hubAvailable = () => {
        if (!available()) return false;
        const m = musicInbox();
        try { return !!(m && typeof m.inbox.hub === 'function' && (typeof m.inbox.real !== 'function' || m.inbox.real())); } catch { return false; }
    };
    /** Son nom, dans la langue de Musique. */
    function hubLabel() {
        const m = musicInbox();
        try { const v = m && typeof m.inbox.t === 'function' ? m.inbox.t('hub.title') : ''; return v && v !== 'hub.title' ? v : 'Hub'; } catch { return 'Hub'; }
    }
    /** La page #/hub : un élément que Musique remplit (sa page, son allure). */
    function hubPage() {
        const page = document.createElement('div');
        page.className = 'vhub-host';
        const m = musicInbox();
        if (!m || typeof m.inbox.hub !== 'function') return page;
        try { m.inbox.hub({ win: window, holder: page, portal: holderEl(), toast: say }); } catch { /* vide */ }
        return page;
    }

    return { available, button, open, hubAvailable, hubLabel, hubPage };
}
