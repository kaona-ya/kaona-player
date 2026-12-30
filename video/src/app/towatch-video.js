// « À voir » dans Kaona Video (Lucas, 21 nov.) : la liste de son Kaolu Account (kaona-api towatch.js), remplie depuis la
// carte d'un film reçu d'un ami (boîte des messages de Kaona Music), depuis une fiche (bouton « À voir ») ou en
// gardant une carte de « À découvrir » (swipe-video.js). Elle a sa page (#/a-voir), une rangée sur l'accueil quand
// elle n'est pas vide, et reste en tête de « Mes favoris » (Lucas, 25 nov. : il ne trouvait pas où allaient les films
// gardés). Construit à la main (createElement) : rien ne dépend du h() de cette app.
// Son CSS est dans share-video.css (chargé par main.js).
// Kaona Kit 1.2.0 (kaona-gestes.js) : l'affiche qui vole vers « Mes favoris » à l'ajout (et la goutte, discrète), la
// coche dessinée du kit (jamais le caractère), le nombre de titres qui change d'un cran, et le retrait qui se défait
// avec la barre « Annuler » (le titre ne part du serveur qu'à la fin du délai).

import { L } from './i18n.js';
import * as kg from './kaona-gestes.js';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const POSTER = /^\/[A-Za-z0-9_-]+\.(jpg|png|webp)$/;

/** L'adresse de la page « À voir ». */
export const TOWATCH_HASH = '#/a-voir';

// La liste a changé (une fiche, un geste de « À découvrir ») : les rangées et la page encore affichées la relisent.
// Une seule écoute pour toute l'app ; chaque rangée ou page affichée s'y inscrit et en sort une fois retirée.
const CHANGED = 'kaona:towatch-changed';
const followers = new Set();
let listening = false;
export function notifyToWatchChanged() {
    try { window.dispatchEvent(new CustomEvent(CHANGED)); } catch { /* pas de fenêtre (tests) */ }
}
function onToWatchChanged(node, run) {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    followers.add({ node, run });
    if (listening) return;
    listening = true;
    window.addEventListener(CHANGED, () => {
        for (const f of [...followers]) {
            if (f.node.isConnected) f.run();
            else followers.delete(f);
        }
    });
}

/** L'action du message « ajouté à « À voir » » : ouvrir la page. */
export const toWatchToastAction = (go) => ({ label: 'Voir À voir', run: () => go(TOWATCH_HASH) });

/** Le bouton « À voir » d'une fiche (film ou série), allumé quand elle y est. */
export function toWatchButton({ kaona, kind = 'film', tmdbId, title, year = null, posterPath = '', toast = () => {}, go = null }) {
    if (!kaona || typeof kaona.putToWatch !== 'function' || !kaona.isSignedIn() || !tmdbId || !title) return null;
    const k = kind === 'series' ? 'series' : 'film';
    const b = el('button', 'btn kvtowatch-btn');
    b.type = 'button';
    let on = false;
    // Sur le téléphone, un rond d'icône au-dessus du nom comme les autres boutons de la fiche (theme.css .kv-ph-ic) ;
    // sur l'ordinateur, le texte seul (« + À voir », ou la coche dessinée du kit devant « À voir »).
    const ICON = { false: '<path d="M12 5v14M5 12h14"/>', true: '<path d="M5 12.5l4.5 4.5L19 7.5"/>' };
    const paint = () => {
        b.innerHTML = `<span class="icon kv-ph-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${ICON[on]}</svg></span>`;
        const mark = el('span', 'kv-desk-mark', on ? null : '+');
        if (on) { const c = kg.checkMark(); if (c) mark.append(c); }
        b.append(mark, el('span', 'kvtowatch-btn__label', L('À voir')));
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', String(on));
    };
    paint();
    kaona.toWatch().then((r) => { on = ((r && r.items) || []).some((x) => x.kind === k && Number(x.tmdbId) === Number(tmdbId)); paint(); }).catch(() => {});
    b.addEventListener('click', async () => {
        b.disabled = true;
        try {
            if (on) await kaona.removeToWatch(k, tmdbId);
            else await kaona.putToWatch(k, tmdbId, { title, year, poster: POSTER.test(String(posterPath || '')) ? `https://image.tmdb.org/t/p/w342${posterPath}` : '' });
            on = !on;
            paint();
            notifyToWatchChanged();
            // L'affiche de la fiche file vers « Mes favoris » (où « À voir » est en tête), qui sursaute.
            if (on) {
                const hero = b.closest('.detail-hero, .item-hero');
                kg.flyToList((hero && hero.querySelector('.detail-hero__poster img, .detail-hero__poster, .item-hero__poster')) || b);
            }
            try {
                if (on && go) toast(L('« {title} » ajouté à « À voir »', { title }), { action: toWatchToastAction(go) });
                else toast(on ? L('« {title} » ajouté à « À voir »', { title }) : L('« {title} » retiré de « À voir »', { title }));
            } catch { /* rien */ }
        } catch (e) { try { toast(L('Impossible : {e}', { e: (e && e.message) || e })); } catch { /* rien */ } }
        b.disabled = false;
    });
    return b;
}

// Les titres retirés dont la barre « Annuler » attend encore : cachés partout, même quand la liste est relue.
const pending = new Set();
const keyOf = (it) => `${it.kind}:${Number(it.tmdbId)}`;
const notPending = (items) => (items ? items.filter((x) => !pending.has(keyOf(x))) : items);
let leaveHooked = false;
let currentBar = null;
function commitOnLeave() {
    if (leaveHooked || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    leaveHooked = true;
    // Quitter la page termine le retrait (la barre ne suit pas d'une page à l'autre).
    window.addEventListener('hashchange', () => { if (currentBar) currentBar.commit(); });
}

// Une affiche de « À voir » : un clic ouvre la fiche, × la retire (après la barre « Annuler »).
function toWatchCard(it, { kaona, go, onRemoved }) {
    const card = el('div', 'poster-card kvtowatch__card');
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    const open = () => go(it.kind === 'series' ? `#/serie/${it.tmdbId}` : `#/film/${it.tmdbId}`);
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
    const art = el('div', 'poster-card__art-wrap');
    if (it.poster) { const img = el('img', 'poster-card__img'); img.src = it.poster; img.alt = it.title; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer'; art.append(img); }
    else art.append(el('div', 'poster-card__placeholder', it.title));
    const x = el('button', 'kvtowatch__x', '×');
    x.type = 'button';
    x.title = L('Retirer de « À voir »');
    x.setAttribute('aria-label', L('Retirer de « À voir »'));
    x.addEventListener('click', (e) => {
        e.stopPropagation();
        x.disabled = true;
        const key = keyOf(it);
        pending.add(key);
        commitOnLeave();
        kg.dissolveOut(card, () => onRemoved(it));
        const bar = kg.undoBar({
            text: L('« {title} » retiré de « À voir »', { title: it.title }),
            actionLabel: L('Rétablir'),
            timeout: 5000,
            onUndo: () => {
                if (currentBar === bar) currentBar = null;
                pending.delete(key);
                notifyToWatchChanged();
            },
            onCommit: async () => {
                if (currentBar === bar) currentBar = null;
                try { await kaona.removeToWatch(it.kind, it.tmdbId); } catch { /* relu ci-dessous : il revient */ }
                pending.delete(key);
                notifyToWatchChanged();
            },
        });
        currentBar = bar;
    });
    art.append(x);
    const meta = el('div', 'poster-card__meta');
    if (it.year) meta.append(el('span', null, String(it.year)));
    if (it.from) meta.append(el('span', null, L('de @{nom}', { nom: it.from })));
    card.append(art, el('div', 'poster-card__title', it.title), meta);
    return card;
}

// La liste lue, puis relue à chaque changement tant que `node` est affiché. La dernière lecture est gardée : un
// nouvel accueil montre tout de suite la rangée telle qu'elle était, sans clignoter, puis la met à jour.
let lastItems = null;
function followToWatch(kaona, node, paint) {
    if (lastItems) paint(notPending(lastItems));
    const load = () => kaona.toWatch().then((r) => { lastItems = (r && r.items) || []; paint(notPending(lastItems)); }).catch(() => paint(null));
    load();
    onToWatchChanged(node, load);
}

const countLabel = (n) => (n > 1 ? L('{n} titres', { n }) : L('{n} titre', { n }));

/**
 * « À voir » en section (grille d'affiches) : en tête de « Mes favoris » (rien quand vide), ou la page #/a-voir
 * (`page: true` : un mot quand elle est vide, pour dire comment la remplir).
 */
export function toWatchSection({ kaona, go, page = false }) {
    if (!kaona || typeof kaona.toWatch !== 'function' || !kaona.isSignedIn()) return null;
    const sec = el('section', 'section kvtowatch' + (page ? ' kvtowatch--page' : ''));
    let shown = [];
    // Le nombre de titres garde son élément d'un dessin à l'autre : il change d'un cran (kit, counter).
    const count = el('span', 'section__sub kvtowatch__n');
    const paint = (items) => {
        if (items) shown = items;
        sec.replaceChildren();
        if (!shown.length) {
            sec.hidden = !page;
            if (page) sec.append(el('p', 'lib-dim', items === null ? L('Lecture de la liste impossible pour l’instant.') : L('Rien pour l’instant. Gardez des films dans « À découvrir » sur l’accueil (glisser à droite), ou touchez « + À voir » sur une fiche : ils arrivent ici.')));
            return;
        }
        sec.hidden = false;
        const grid = el('div', 'poster-grid');
        for (const it of shown) grid.append(toWatchCard(it, { kaona, go, onRemoved: (gone) => paint(shown.filter((y) => y !== gone)) }));
        // La page a déjà son titre « À voir » : la grille seule.
        if (page) { sec.append(grid); return; }
        const head = el('div', 'section__head');
        head.append(el('h2', 'section__title', L('À voir')), count);
        sec.append(head, grid);
        // Le nombre ne saute que s'il a changé (un ajout, un retrait), pas à chaque relecture de la liste.
        const label = countLabel(shown.length);
        if (!count.textContent) count.textContent = label;
        else if (count.textContent !== label) kg.countTo(count, label);
    };
    sec.hidden = !page;
    followToWatch(kaona, sec, paint);
    return sec;
}

/**
 * La rangée « À voir » de l'accueil : les affiches gardées, « Tout voir » mène à la page. Cachée quand la liste est
 * vide ; se remplit d'elle-même quand une carte de « À découvrir » est gardée juste au-dessus.
 */
export function toWatchRow({ kaona, go, phone = false }) {
    if (!kaona || typeof kaona.toWatch !== 'function' || !kaona.isSignedIn()) return null;
    const sec = el('section', 'section kvtowatch kvtowatch--home');
    // Son nom pour « Masquer des rubriques » (home-rows-hide.js).
    sec.dataset.homeRow = 'a-voir';
    sec.dataset.homeRowLabel = 'À voir';
    let shown = [];
    const paint = (items) => {
        if (items) shown = items;
        sec.replaceChildren();
        sec.hidden = !shown.length;
        if (!shown.length) return;
        const head = el('div', 'section__head');
        const more = el('button', 'section__more', phone ? '›' : `${L('Tout voir ({n})', { n: shown.length })} →`);
        more.type = 'button';
        more.setAttribute('aria-label', L('Tout voir ({n})', { n: shown.length }));
        more.addEventListener('click', () => go(TOWATCH_HASH));
        head.append(el('h2', 'section__title', L('À voir')), more);
        const row = el('div', 'poster-row');
        for (const it of shown.slice(0, 20)) row.append(toWatchCard(it, { kaona, go, onRemoved: (gone) => paint(shown.filter((y) => y !== gone)) }));
        sec.append(head, row);
    };
    sec.hidden = true;
    followToWatch(kaona, sec, paint);
    return sec;
}
