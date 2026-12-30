// Les films des amis (Lucas, 20 nov., sur la 0.2.53-44 : en mode Vidéo, le bouton de l'activité des amis
// disparaissait). Dans Kaolu Player, le bouton reste dans la barre du haut, à droite de Réglages comme dans
// Kaona Music, et ouvre ce panneau : pour chaque personne qu'il suit sur Kaona, le dernier film de son journal
// (vu ou noté, Letterboxd ou Kaona : kaona-api profiles.js feed, qui n'envoie que ce que chacun laisse voir).
// Les mêmes rangées de verre que le panneau de Kaona Music (src/app/friends-panel.js de kaona-app) ; un clic
// sur une rangée ouvre la fiche du film ici, un clic sur la photo son profil dans Kaona Music. Ses amis Last.fm
// n'ont pas de films : ils n'y sont pas. Relu chaque minute tant qu'il est ouvert.
// Mêlés à eux, les derniers films des personnes qu'il suit sur Letterboxd (Lucas, 21 nov. : le panneau était
// vide ; kaona-api letterboxd-feed.js, leurs flux publics), les plus récents d'abord, marqués des trois points
// de Letterboxd ; un clic ouvre la fiche du film ici (son id TMDB), sinon sa page sur Letterboxd.

import { L } from './i18n.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { starsLabel } from './journal.js';

const KEY = 'kaona:videoFriendsPanel';
// La largeur choisie, la même que celle du panneau de Kaona Music (même stockage dans Kaolu Player).
const WIDTH_KEY = 'kaona:friendsPanelWidth';
const REFRESH_MS = 60 * 1000;

function ago(at) {
    const s = Math.max(0, (Date.now() - Number(at)) / 1000);
    if (s < 3600) return `il y a ${Math.max(1, Math.round(s / 60))} min`;
    if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
    const d = Math.round(s / 86400);
    return d <= 1 ? 'il y a 1 jour' : `il y a ${d} jours`;
}

// Une photo fixe : la première image dessinée sur un canvas (un GIF animé ne bouge pas), sinon l'initiale.
function stillImg(url, letter, size = 80) {
    const canvas = h('canvas', { width: String(size), height: String(size), 'aria-hidden': 'true' });
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.onload = () => {
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const s = Math.min(img.naturalWidth, img.naturalHeight) || 1;
        ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
    };
    img.onerror = () => canvas.replaceWith(document.createTextNode(letter));
    img.src = url;
    return canvas;
}

// Kaona Music, dans Kaolu Player (son profil, ses amis) : rien hors de Kaolu Player.
function openInMusic(hash) {
    try {
        const kp = window.parent && window.parent !== window ? window.parent.kaonaPlayer : null;
        return !!(kp && typeof kp.openIn === 'function' && kp.openIn('music', hash));
    } catch {
        return false;
    }
}

// Kaona Music a une session (Kaolu Player) : celle de Kaona Vidéo va suivre (la coquille la lui passe, ou son
// propre profil s'ouvre : shell-lib.js, la règle 4 du Kaolu Account retire la copie au démarrage, au plus toutes les 6 h,
// et Kaona Vidéo reste sans session une vingtaine de secondes).
function musicSignedIn() {
    try {
        const kp = window.parent && window.parent !== window ? window.parent.kaonaPlayer : null;
        const music = kp && kp.frames ? kp.frames.music : null;
        const client = music && music.kaona ? music.kaona.kaona : null;
        return !!(client && typeof client.isSignedIn === 'function' && client.isSignedIn());
    } catch {
        return false;
    }
}

/**
 * `getKaona` : le client Kaolu Account du moment (app.js le refait parfois) ; `go` : la navigation de Kaona Video.
 * Rend { button, toggle, refresh, available }.
 */
// `ready()` : la session de Kaolu Account est lue (kaona.load(), au démarrage de l'appli). Avant, le panneau ne dit pas
// « Connecte ton Kaolu Account » : il attend, et l'appli le relit dès qu'elle est lue (Lucas, 26 nov., sur la 0.2.54-17 :
// en passant sur l'onglet Vidéo, le panneau lui demandait de se connecter alors qu'il l'était).
export function setupVideoFriends({ getKaona, go, ready = () => true }) {
    let panel = null;
    let body = null;
    let timer = 0;
    const buttons = new Set();
    const isOpen = () => !!(panel && panel.classList.contains('is-open'));
    const root = document.documentElement;
    // Dans Kaolu Player seulement (son profil et ses amis sont dans Kaona Music), pas sur la box.
    const available = () => root.dataset.inPlayer === '1' && !root.classList.contains('is-tv');

    function setWidth(px) {
        const w = Math.max(260, Math.min(Math.round(window.innerWidth * 0.45), Math.round(px)));
        root.style.setProperty('--vfp-w', w + 'px');
    }

    // Sous la barre du haut, au-dessus de la barre du bas quand elle est là.
    function place() {
        if (!panel) return;
        const side = document.getElementById('sidebar');
        const kaona = document.getElementById('kaona');
        const top = kaona && kaona.dataset.nav && kaona.dataset.nav !== 'laterale' && kaona.dataset.nav !== 'rail' && side ? side.getBoundingClientRect().bottom : 0;
        root.style.setProperty('--vfp-top', Math.round(Math.max(12, top + 8)) + 'px');
        const bar = document.getElementById('player-bar');
        const r = bar && !bar.hidden ? bar.getBoundingClientRect() : null;
        root.style.setProperty('--vfp-bottom', Math.round(r && r.height ? window.innerHeight - r.top + 12 : 12) + 'px');
    }

    function build() {
        if (panel) return;
        body = h('div', { class: 'vfp__body' });
        panel = h('aside', { class: 'vfp', 'aria-label': 'Activité des amis' },
            h('div', { class: 'vfp__head' },
                h('h2', null, 'Activité des amis'),
                h('button', { type: 'button', class: 'vfp__x', title: 'Fermer', 'aria-label': 'Fermer', onClick: () => toggle(false) }, icon('close', { size: 16 }))),
            body);
        // Sa largeur, son bord gauche tiré (comme celui de Kaona Music) ; double-clic : la largeur d'origine.
        const grip = h('div', { class: 'vfp__grip', 'aria-hidden': 'true', title: 'Glisse pour changer la largeur (double-clic : largeur d’origine)' });
        panel.append(grip);
        grip.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            grip.setPointerCapture(e.pointerId);
            const x0 = e.clientX;
            const w0 = panel.getBoundingClientRect().width;
            root.classList.add('is-vfp-resizing');
            const move = (ev) => setWidth(w0 + (x0 - ev.clientX));
            const up = () => {
                grip.removeEventListener('pointermove', move);
                grip.removeEventListener('pointerup', up);
                root.classList.remove('is-vfp-resizing');
                try { localStorage.setItem(WIDTH_KEY, String(Math.round(panel.getBoundingClientRect().width))); } catch { /* pas de stockage */ }
            };
            grip.addEventListener('pointermove', move);
            grip.addEventListener('pointerup', up);
        });
        grip.addEventListener('dblclick', () => { setWidth(300); try { localStorage.removeItem(WIDTH_KEY); } catch { /* pas de stockage */ } });
        let saved = 0;
        try { saved = Number(localStorage.getItem(WIDTH_KEY)) || 0; } catch { /* pas de stockage */ }
        if (saved) setWidth(saved);
        window.addEventListener('resize', place);
        document.body.append(panel);
    }

    // Une personne suivie : sa photo (son profil), l'affiche de son dernier film, le titre, la note, quand.
    function row(f) {
        // Ce qu'il regarde en ce moment passe avant son dernier film (statut, kaona-api profiles.js).
        const watching = f.watching && f.watching.title ? f.watching : null;
        const film = watching || (f.film && (f.film.title || f.film.tmdbId) ? f.film : null);
        const nom = f.name || f.handle || '';
        const who = f.name && f.handle && f.name !== f.handle ? `${f.name} (@${f.handle})` : '@' + (f.handle || '');
        const letter = (nom || '?').charAt(0).toUpperCase();
        const av = h('button', {
            type: 'button', class: 'vfp__av', title: who, 'aria-label': who,
            onClick: (ev) => { ev.stopPropagation(); openInMusic('#/u/' + encodeURIComponent(f.handle)); },
        }, f.avatar ? stillImg(f.avatar, letter) : letter);
        const open = film && film.tmdbId ? () => go(watching && watching.kind === 'tv' ? `#/serie/${film.tmdbId}` : `#/film/${film.tmdbId}`) : null;
        const cover = film && film.poster
            ? h('img', { class: 'vfp__poster', src: film.poster, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
            : h('span', { class: 'vfp__poster' }, icon('film', { size: 14 }));
        if (cover.tagName === 'IMG') cover.addEventListener('error', () => { if (cover.parentNode) cover.replaceWith(h('span', { class: 'vfp__poster' }, icon('film', { size: 14 }))); }, { once: true });
        const stars = film ? starsLabel(film.rating) : '';
        const when = watching ? 0 : film && film.watchedOn ? Date.parse(film.watchedOn) : 0;
        return h('div', {
            class: 'vfp__glass' + (open ? ' is-playable' : '') + (film ? '' : ' is-quiet'),
            role: open ? 'button' : null, tabindex: open ? '0' : null,
            'aria-label': open ? `${film.title || ''}, ${who}` : null,
            onClick: open, onKeydown: open ? (ev) => { if (ev.key === 'Enter') open(); } : null,
        },
            av,
            cover,
            h('span', { class: 'vfp__txt' },
                h('b', null, film ? film.title || '—' : nom),
                h('span', null, watching ? `${nom} · ${L('regarde en ce moment')}` : film ? [nom, stars, film.year ? String(film.year) : ''].filter(Boolean).join(' · ') || who : 'Rien de regardé récemment')),
            h('small', { class: 'vfp__when' + (watching ? ' is-live' : '') }, watching ? 'en direct' : f.status === 'ne-pas-deranger' ? 'ne pas déranger' : when ? ago(when) : ''));
    }

    // Les trois points de Letterboxd (vert, orange, bleu), en CSS.
    const lbxMark = () => h('span', { class: 'vfp__lbx', title: 'Sur Letterboxd', 'aria-label': 'Sur Letterboxd' }, h('i'), h('i'), h('i'));

    // Un film d'une personne suivie sur Letterboxd : sa photo, l'affiche, le titre, son nom et sa note, quand.
    function lbxRow(it) {
        const film = it.film || {};
        const label = it.displayName || it.user || '';
        const who = label && it.user && label !== it.user ? L('{nom} ({compte} sur Letterboxd)', { nom: label, compte: it.user }) : L('{nom} sur Letterboxd', { nom: label });
        const letter = (label || '?').charAt(0).toUpperCase();
        const av = h('span', { class: 'vfp__av', title: who, 'aria-hidden': 'true' }, it.avatar ? stillImg(it.avatar, letter) : letter);
        const external = (url) => { try { window.open(url, '_blank', 'noopener,noreferrer'); } catch { /* pas de fenêtre */ } };
        const open = film.tmdbId ? () => go(`#/film/${film.tmdbId}`) : film.url ? () => external(film.url) : null;
        const cover = film.poster
            ? h('img', { class: 'vfp__poster', src: film.poster, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
            : h('span', { class: 'vfp__poster' }, icon('film', { size: 14 }));
        if (cover.tagName === 'IMG') cover.addEventListener('error', () => { if (cover.parentNode) cover.replaceWith(h('span', { class: 'vfp__poster' }, icon('film', { size: 14 }))); }, { once: true });
        const when = Date.parse(film.watchedAt || film.watchedOn || '') || 0;
        return h('div', {
            class: 'vfp__glass is-lbx' + (open ? ' is-playable' : ''),
            role: open ? 'button' : null, tabindex: open ? '0' : null,
            'aria-label': `${film.title || ''}, ${who}`,
            onClick: open, onKeydown: open ? (ev) => { if (ev.key === 'Enter') open(); } : null,
        },
            av,
            cover,
            h('span', { class: 'vfp__txt' },
                h('b', null, film.title || '—'),
                h('span', null, [label, starsLabel(film.rating), film.year ? String(film.year) : ''].map((v) => String(v).trim()).filter(Boolean).join(' · '), film.liked ? [' ', icon('heart', { size: 11 })] : null)),
            h('small', { class: 'vfp__when' }, lbxMark(), when ? ago(when) : ''));
    }

    let refreshSeq = 0;
    // Relectures tant qu'il n'y a pas de session (une minute au plus).
    let signTries = 0;
    let signTimer = 0;
    // Relectures rapides de suite (Letterboxd encore en lecture), remises à zéro à chaque ouverture.
    let quickTries = 0;
    async function refresh() {
        if (!isOpen()) return;
        place();
        const seq = ++refreshSeq;
        const kaona = getKaona();
        if (!kaona || !kaona.isSignedIn || !kaona.isSignedIn() || typeof kaona.friendsFeed !== 'function') {
            clearTimeout(signTimer);
            // La session pas encore lue : rien à dire, l'appli relit le panneau dès qu'elle l'est.
            if (!ready()) {
                if (!body.querySelector('.vfp__glass')) body.replaceChildren(h('p', { class: 'vfp__empty vfp__loading' }, 'Chargement des films de tes amis…'));
                return;
            }
            // Pas de session : son profil (le serveur Jellyfin) ou celle de Kaona Music (Kaolu Player) peut arriver
            // dans les secondes qui suivent. Relu toutes les 5 s, une minute au plus ; Kaona Music connectée, le
            // panneau attend au lieu de demander de se connecter.
            const coming = musicSignedIn();
            if (!coming) body.replaceChildren(h('p', { class: 'vfp__empty' }, 'Connecte ton Compte Kaolu pour voir les derniers films de tes amis.'));
            else if (!body.querySelector('.vfp__glass')) body.replaceChildren(h('p', { class: 'vfp__empty vfp__loading' }, 'Chargement des films de tes amis…'));
            if (signTries < 12) { signTries += 1; signTimer = setTimeout(() => { if (seq === refreshSeq) refresh(); }, 5000); }
            else if (coming) body.replaceChildren(h('p', { class: 'vfp__empty' }, 'Connecte ton Compte Kaolu pour voir les derniers films de tes amis.'));
            return;
        }
        signTries = 0;
        // Les deux fils à la fois ; l'un en panne (le serveur pas encore à jour : 404) laisse l'autre. Celui de
        // Kaona est dessiné dès qu'il arrive, celui de Letterboxd (plus lent : ses flux) s'y ajoute ensuite.
        const kP = kaona.friendsFeed().then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }));
        const lP = (typeof kaona.letterboxdFriendsFeed === 'function' ? kaona.letterboxdFriendsFeed() : Promise.resolve(null)).then((v) => ({ ok: true, v }), () => ({ ok: false }));
        let lRes = null;
        lP.then((r) => { lRes = r; });
        const kRes = await kP;
        if (!isOpen() || seq !== refreshSeq) return;
        draw(kRes, lRes);
        if (!lRes) {
            lRes = await lP;
            if (!isOpen() || seq !== refreshSeq) return;
            draw(kRes, lRes);
        }
        // Des flux Letterboxd encore en lecture (ou des amis sans film reçu pour l'instant) : relu toutes les 10 s,
        // une minute au plus, plutôt qu'à la minute suivante (Lucas, 24 nov. : vide une à deux minutes au premier coup).
        const v = lRes.ok && lRes.v;
        const pending = v && !v.error && (v.partial || (v.friends > 0 && !(v.items || []).length));
        if (pending && quickTries < 6) { quickTries += 1; setTimeout(() => { if (seq === refreshSeq) refresh(); }, 10 * 1000); }
        else if (!pending) quickTries = 0;
    }

    // `lRes` null : Letterboxd n'a pas encore répondu.
    function draw(kRes, lRes) {
        const list = kRes.ok ? ((kRes.v || {}).friends || []) : null;
        const error = kRes.ok ? null : kRes.e;
        const lbx = lRes && lRes.ok && lRes.v ? lRes.v : null;
        // Les films les plus récents d'abord (Kaona et Letterboxd mêlés), puis ceux qui n'ont rien regardé.
        const at = (f) => (f.film && f.film.watchedOn ? Date.parse(f.film.watchedOn) || 0 : -1);
        const entries = [
            ...(list || []).filter((f) => f && f.handle).map((f) => ({ at: at(f), el: () => row(f) })),
            ...((lbx && lbx.items) || []).filter((it) => it && it.film && it.film.title).map((it) => ({ at: Date.parse(it.film.watchedAt || it.film.watchedOn || '') || 0, el: () => lbxRow(it) })),
        ].sort((a, b) => b.at - a.at);
        const parts = entries.map((e) => e.el());
        // Letterboxd n'a pas laissé lire ses abonnements : dit une fois, en bas, sans cacher le reste.
        if (lbx && lbx.error) parts.push(h('p', { class: 'vfp__empty vfp__note' }, lbxMark(), ` Letterboxd : ${lbx.error}.`));
        if (!entries.length) {
            if (error && list === null && body.querySelector('.vfp__glass')) return; // une erreur passagère : la liste d'avant reste
            if (!lRes && !error) {
                // Rien encore : Letterboxd peut en avoir. Ce qui est affiché reste ; sinon, on le dit.
                if (!body.querySelector('.vfp__glass')) body.replaceChildren(h('p', { class: 'vfp__empty vfp__loading' }, 'Chargement des films de tes amis…'));
                return;
            }
            parts.push(h('p', { class: 'vfp__empty' }, error ? (error.status === 404 ? 'Bientôt disponible.' : error.message || String(error)) : lbx && !lbx.username ? 'Suis des amis, ou relie ton Letterboxd dans « Mon profil », pour voir ici leurs derniers films.' : 'Suis des amis pour voir ici les derniers films de leur journal.'));
            if (!error) parts.push(h('button', { type: 'button', class: 'btn vfp__find', onClick: () => openInMusic('#/profile?tab=friends') }, 'Trouver des amis'));
        }
        body.replaceChildren(...parts);
    }

    function toggle(on = !isOpen()) {
        build();
        panel.classList.toggle('is-open', on);
        root.classList.toggle('has-vfpanel', on);
        try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* pas de stockage */ }
        for (const b of buttons) {
            if (!b.isConnected) { buttons.delete(b); continue; }
            b.classList.toggle('is-on', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        clearInterval(timer);
        clearTimeout(signTimer);
        if (on) { quickTries = 0; signTries = 0; place(); refresh(); timer = setInterval(refresh, REFRESH_MS); }
    }

    /** Le bouton rond de la barre du haut (renderCompactNav), à droite de Réglages. */
    function button() {
        // La barre est redessinée à chaque écran : les boutons d'avant s'en vont.
        for (const b of buttons) if (!b.isConnected) buttons.delete(b);
        const on = isOpen();
        const b = h('button', {
            type: 'button', class: 'nav-icon vfp-btn' + (on ? ' is-on' : ''), title: 'Activité des amis', 'aria-label': 'Activité des amis',
            'aria-pressed': on ? 'true' : 'false', onClick: () => toggle(),
        }, icon('together', { size: 19 }));
        buttons.add(b);
        if (on) setTimeout(place, 0);
        return b;
    }

    // Ouvert au démarrage s'il l'avait laissé ouvert.
    try { if (available() && localStorage.getItem(KEY) === '1') setTimeout(() => { if (available()) toggle(true); }, 1500); } catch { /* pas de stockage */ }
    return { button, toggle, refresh, available };
}
