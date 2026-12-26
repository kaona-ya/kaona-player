// Android : la télécommande d'une Google TV (flèches, OK, lecture) et le bouton Retour.
// MainActivity transmet les touches à window.__kaonaTvKey et le Retour à window.kaonaBack ;
// sur téléphone, seul le Retour sert.

import { L } from './i18n.js';
import { androidOrder } from '../hosts/android-video.js';

// Un élément marqué tabindex="-1" est sauté (sur une carte du carrousel, seul le bouton Lecture compte).
const FOCUSABLE = 'button:not([disabled]):not([tabindex="-1"]), a[href]:not([tabindex="-1"]), input:not([disabled]), select:not([disabled]), [tabindex="0"]';

// Ce qui se ferme d'abord au Retour : menus, fenêtres, palette (comme Échap sur PC), et les menus
// du lecteur (Audio, Sous-titres…), où les flèches restent tant qu'ils sont ouverts.
const OVERLAYS = '.smooth-prep, .kv-modal, .ctx-menu, .cmd-palette, .cmd-palette-veil, .keys-veil, .trailer-modal, .osd-popover, .tv-kbd, .tv-select, .playback-error, .still-watching.is-visible';

// Le clavier de Kaona sur la TV (createTvKeyboard) : lettres en AZERTY, puis chiffres et symboles.
const KBD_LETTERS = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
    ['a', 'z', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    ['q', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm'],
    ['w', 'x', 'c', 'v', 'b', 'n', 'é', 'è', 'à', 'ç'],
];
const KBD_SYMBOLS = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
    ['@', '.', '/', ':', '-', '_', '?', '!', '&', '='],
    ["'", '"', '#', '+', '(', ')', '%', '*', ',', ';'],
    ['ê', 'ë', 'î', 'ï', 'ô', 'ù', 'û', 'œ', '€', '~'],
];

// Ce qu'on vise en arrivant sur une page : les boutons de la fiche, puis les affiches. Pas les
// boutons principaux en général : dans les Réglages, ce serait « Enregistrer » au milieu de la page.
const PREFERRED = '.hero-card__play, .detail-hero__actions button, .poster-card, .wide-card';

// De quoi retrouver un élément après un nouvel affichage, qui recrée tous les boutons. Les boutons
// dont le libellé change (« Reprendre à 40:00 », « Veille · 30 min », « Vu ») portent data-tv-key.
function keyOf(el) {
    if (!el) return '';
    const tvKey = el.getAttribute('data-tv-key');
    if (tvKey) return 'k:' + tvKey;
    if (el.id) return '#' + el.id;
    const text = (el.getAttribute('aria-label') || el.title || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    return `${el.tagName}|${el.getAttribute('href') || ''}|${text}`;
}

/** Les éléments qu'on peut atteindre, avec leur centre, dans `root`. */
export function focusables(root) {
    if (!root) return [];
    const list = [];
    for (const el of root.querySelectorAll(FOCUSABLE)) {
        const r = el.getBoundingClientRect();
        // Une réglette (la barre de lecture du film) est fine au repos : 4 px de haut. Elle compte quand même,
        // sinon la flèche haut sautait de Lecture au bouton Retour sans jamais la prendre (Lucas, 12 nov.).
        const thin = typeof el.matches === 'function' && el.matches('input[type="range"]') && r.height > 0;
        if (r.width > 4 && (r.height > 4 || thin)) list.push({ el, rect: r, cx: r.left + r.width / 2, cy: r.top + r.height / 2 });
    }
    return list;
}

/**
 * Le voisin dans une direction : sur la même rangée d'abord pour gauche/droite,
 * le plus proche verticalement pour haut/bas. `null` s'il n'y en a pas.
 */
// Haut et bas ne passent jamais entre la barre latérale et la page (seules gauche et droite le font) :
// en haut d'une page, ou sous une rangée plus courte, une entrée du menu gagnait parfois.
const sideOf = (el) => (el && typeof el.closest === 'function' && el.closest('.kaona__side') ? 'side' : 'page');
// La navigation en haut de l'écran (barre N1 ou capsule N3, Réglages > Apparence) : c'est l'inverse. Haut et bas
// passent entre elle et la page, gauche et droite non (la première affiche d'une rangée ne file pas vers un onglet).
export const topNav = () =>
    typeof document !== 'undefined' && typeof document.querySelector === 'function' && !!document.querySelector('.kaona[data-nav="barre"], .kaona[data-nav="capsule"]');

export function neighbour(items, cur, dir) {
    let best = null;
    let bestScore = Infinity;
    const vertical = dir === 'UP' || dir === 'DOWN';
    const side = sideOf(cur.el);
    const top = topNav();
    const blocked = top ? !vertical : vertical;
    for (const c of items) {
        if (c.el === cur.el) continue;
        if (blocked && sideOf(c.el) !== side) continue;
        // Haut et bas : pas vers un élément de la même ligne (à moitié à la même hauteur). Dans le carrousel, le
        // bouton de la carte voisine, plus petite, est quelques pixels plus haut : la flèche haut y partait au lieu
        // de monter à la barre du haut (box, 10 nov.).
        if (vertical && c.rect && cur.rect && typeof c.rect.top === 'number' && typeof cur.rect.top === 'number') {
            const overlap = Math.min(c.rect.bottom, cur.rect.bottom) - Math.max(c.rect.top, cur.rect.top);
            if (overlap > Math.min(c.rect.height, cur.rect.height) * 0.5) continue;
        }
        const dx = c.cx - cur.cx;
        const dy = c.cy - cur.cy;
        if (dir === 'LEFT' && dx >= -6) continue;
        if (dir === 'RIGHT' && dx <= 6) continue;
        if (dir === 'UP' && dy >= -6) continue;
        if (dir === 'DOWN' && dy <= 6) continue;
        let score;
        if (dir === 'LEFT' || dir === 'RIGHT') {
            const sameRow = Math.abs(dy) < Math.max(cur.rect.height, c.rect.height) * 0.75;
            score = Math.abs(dx) + Math.abs(dy) * (sameRow ? 2.5 : 14);
        } else {
            // L'écart de côté se mesure jusqu'au bord de l'élément, pas jusqu'à son milieu : un menu de
            // toute la largeur juste au-dessus (« Le bouton Accueil ouvre », Réglages) passait après un
            // menu plus étroit, plus haut, dont le milieu était plus près (Lucas, 9 nov.).
            const r = c.rect;
            const gapX = r && typeof r.left === 'number' ? (cur.cx < r.left ? r.left - cur.cx : cur.cx > r.right ? cur.cx - r.right : 0) : Math.abs(dx);
            score = Math.abs(dy) * 2 + gapX * 0.85;
            // Navigation en haut : la page d'abord, même hors de l'écran (elle défile) ; la barre seulement quand
            // la page n'a plus rien au-dessus. Sinon, la barre, toujours visible, passait avant la rangée d'au-dessus.
            if (top && sideOf(c.el) !== side) score += 1e6;
        }
        if (score < bestScore) {
            bestScore = score;
            best = c;
        }
    }
    return best;
}

/**
 * Branche la télécommande et le Retour.
 * - `isTv` : vrai sur une Google TV (flèches gérées ici) ;
 * - `root()` : la zone où l'on se déplace (le lecteur pendant une lecture, sinon toute l'appli) ;
 * - `content()` : le contenu de la page, sans la barre latérale (où viser après un affichage) ;
 * - `player()` : `{ paused, togglePause(), seek(sec), wake() }` ou null hors lecture.
 */
export function setupRemote({ isTv, root, content = root, player }) {
    // Une partie de l'appli donne la sélection à un élément (« Lire maintenant » de la carte Épisode
    // suivant…) : CustomEvent('kaona:tvfocus') sur lui. Installé plus bas, une fois focus() défini.
    // Le dernier élément choisi, hors fenêtre (à retrouver quand elle se ferme), et dans le lecteur
    // (à retrouver quand le lecteur se redessine) ; l'heure du dernier OK (une navigation voulue).
    let lastKey = '';
    let lastOutside = null;
    let playerKey = '';
    let popRank = -1;
    let selectedAt = 0;
    let selectedHash = '';
    const keyByPage = new Map();
    let pending = null;
    // Une souris branchée sur le boîtier : tant qu'elle sert, rien ne bouge ni ne défile tout seul. Le
    // focus de la télécommande, reposé (et la page défilée jusqu'à lui) après chaque affichage, faisait
    // bouger la page sous le pointeur : le clic tombait ailleurs. La télécommande reprend à sa première touche.
    let mouseMode = false;
    let keyboardRef = null;
    // La réglette prise en main par OK (gauche et droite la règlent), ou null.
    let sliderOn = null;
    // Dernier bouton de souris : le boîtier fabrique un OK à chaque clic (voir MainActivity), à ignorer.
    let mouseButtonAt = 0;
    // Un champ de saisie ("text"), une liste ("select") ou rien : les cases à cocher restent des boutons.
    const fieldKind = (el) => {
        if (!el || el === document.body) return '';
        if (el.tagName === 'SELECT') return 'select';
        if (el.tagName === 'TEXTAREA' || el.isContentEditable) return 'text';
        if (el.tagName === 'INPUT') {
            const t = (el.type || 'text').toLowerCase();
            return ['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image'].includes(t) ? '' : 'text';
        }
        return '';
    };
    const isTyping = () => fieldKind(document.activeElement) !== '';

    function focus(el) {
        if (!el) return false;
        for (const old of document.querySelectorAll('.tv-focused')) old.classList.remove('tv-focused');
        el.classList.add('tv-focused');
        lastKey = keyOf(el);
        if (!el.closest(OVERLAYS)) lastOutside = el;
        // Le rang dans le menu ouvert du lecteur, seulement si le focus y est (sinon -1).
        const pop = el.closest('.osd-popover');
        popRank = pop ? focusables(pop).findIndex((i) => i.el === el) : -1;
        if (el.closest('.theater')) {
            if (!pop) playerKey = lastKey;
        } else {
            playerKey = '';
            if (!el.closest(OVERLAYS)) keyByPage.set(location.hash, lastKey);
        }
        try {
            el.focus({ preventScroll: true });
            // Dans le carrousel de l'accueil, les cartes se calent à gauche (aimant du défilement) : le centrer
            // en même temps le faisait trembler (Lucas, 10 nov.). Là, juste ce qu'il faut pour voir la carte.
            const inCarousel = !!el.closest('.hero-cards__track');
            el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: inCarousel ? 'nearest' : 'center' });
        } catch {
            /* rien */
        }
        return true;
    }

    function overlayRoot() {
        const all = document.querySelectorAll(OVERLAYS);
        return all.length ? all[all.length - 1] : null;
    }

    function move(dir) {
        const items = focusables(overlayRoot() || root());
        if (!items.length) return false;
        const active = document.querySelector('.tv-focused') || document.activeElement;
        const cur = items.find((i) => i.el === active);
        if (!cur) {
            // Une fenêtre vient de se fermer : on revient sur ce qui l'avait ouverte. Une partie de page
            // redessinée (la fiche après « Favoris ») : sur le même bouton, sinon sur ceux de la fiche.
            const free = !overlayRoot();
            const back = free && lastOutside && items.find((i) => i.el === lastOutside);
            const same = !back && items.find((i) => keyOf(i.el) === lastKey);
            // Dans le lecteur : jamais « Fermer » (le premier bouton) par défaut, mais Lecture/Pause.
            if (!back && !same && free && player()) {
                const play = items.find((i) => i.el.id === 'osd-play-btn');
                return focus((play || items[items.length - 1]).el);
            }
            const page = content();
            const pref = !back && !same && free && items.find((i) => i.el.matches(PREFERRED) && page?.contains(i.el));
            return focus((back || same || pref || items[0]).el);
        }
        const next = neighbour(items, cur, dir);
        // Haut ou bas, et le suivant est loin (des cartes sans bouton entre les deux, comme « Ta télé »
        // et « Ton boîtier » dans les Réglages) : la page défile d'un petit pas pour qu'on puisse lire,
        // la sélection reste. Elle passe au suivant quand il arrive à l'écran.
        // Pas dans le menu de gauche : il ne défile pas avec la page, et ses derniers boutons (Espace VIP,
        // Réglages), tout en bas de l'écran, passaient pour « hors de l'écran » : la flèche bas faisait
        // défiler l'accueil au lieu d'y aller (Lucas, 9 nov.).
        if ((dir === 'UP' || dir === 'DOWN') && !overlayRoot() && !player() && sideOf(cur.el) !== 'side') {
            const page = content();
            const scroller = page?.closest?.('.kaona__main') || page;
            const h = window.innerHeight || 1080;
            const r = next?.el.getBoundingClientRect();
            const offscreen = !r || (dir === 'DOWN' ? r.top > h * 0.92 : r.bottom < h * 0.08);
            const canScroll = scroller && (dir === 'DOWN' ? scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2 : scroller.scrollTop > 0);
            if (offscreen && canScroll && !(next && sideOf(next.el) === 'side')) {
                scroller.scrollBy({ top: (dir === 'DOWN' ? 1 : -1) * Math.round(h * 0.35), behavior: 'smooth' });
                return true;
            }
            // Navigation en haut : on y monte depuis le haut de la page, qui revient tout en haut (son titre visible).
            if (dir === 'UP' && next && sideOf(next.el) === 'side' && scroller && scroller.scrollTop > 0) {
                scroller.scrollTo({ top: 0, behavior: 'smooth' });
            }
        }
        return next ? focus(next.el) : false;
    }

    // Après la fermeture d'une fenêtre : le focus revient sur l'élément qui l'avait ouverte, ou sur son double.
    function restoreAfterOverlay() {
        if (mouseMode || overlayRoot() || player()) return;
        const cur = document.querySelector('.tv-focused');
        if (cur && document.contains(cur) && !cur.closest(OVERLAYS)) return;
        const items = focusables(root());
        const same = (lastOutside && items.find((i) => i.el === lastOutside)) || items.find((i) => keyOf(i.el) === keyOf(lastOutside));
        if (same) focus(same.el);
    }

    // Pendant la lecture, un bouton visible du lecteur a-t-il le focus ? Sinon, les flèches avancent et reculent.
    const playerFocus = () => {
        const f = document.querySelector('.tv-focused');
        if (!f || !document.contains(f) || !root().contains(f)) return null;
        // Un bouton masqué entre-temps (« Passer l'intro » après son clic) ne compte plus.
        const r = f.getBoundingClientRect();
        if (r.width <= 4 || r.height <= 4) return null;
        const theaterEl = f.closest('.theater');
        if (theaterEl && theaterEl.classList.contains('is-idle') && !f.closest('.osd-popover, .theater__stats, .theater__skip-btn, .theater__next-ep-btn')) {
            return null;
        }
        return f;
    };

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('kaona:tvfocus', (e) => {
            if (!mouseMode && e.target instanceof Element) focus(e.target);
        });
    }

    function leaveMouse() {
        if (!mouseMode) return;
        mouseMode = false;
        document.documentElement.classList.remove('is-mouse');
    }

    // Une flèche tenue (Lucas, 9 nov.) : les répétitions passent au plus toutes les 80 ms à
    // l'horizontale et toutes les 112 ms à la verticale ; le premier appui n'est jamais retardé. Sinon, la
    // sélection filait trop vite et la page n'arrivait plus à suivre.
    const lastKeyAt = new Map();
    function tooSoon(name) {
        const gap = name === 'LEFT' || name === 'RIGHT' ? 80 : name === 'UP' || name === 'DOWN' ? 112 : 0;
        if (!gap) return false;
        const now = Date.now();
        if (now - (lastKeyAt.get(name) || 0) < gap) return true;
        lastKeyAt.set(name, now);
        return false;
    }
    // Quelqu'un est là (le lecteur s'en sert pour « Toujours là ? » et l'écran de pause).
    const touched = () => {
        try {
            window.dispatchEvent(new Event('kaona:userinput'));
        } catch {
            /* rien */
        }
    };

    function key(name) {
        if (tooSoon(name)) return true;
        // Le lecteur peut garder une touche pour lui (l'écran de pause se ferme d'abord, « Toujours là ? »).
        const taker = player();
        const taken = !!(taker && typeof taker.intercept === 'function' && taker.intercept(name));
        touched();
        if (taken) return true;
        if (name === 'SELECT' && (keyboardRef?.justPressed || Date.now() - mouseButtonAt < 700)) return true;
        leaveMouse();
        // Dans un champ de texte, gauche/droite passent au champ voisin (ceux de la connexion à Jellyfin
        // sont côte à côte) : on écrit avec le clavier de Kaona, qui a son propre curseur.
        if (fieldKind(document.activeElement) === 'text' && (name === 'LEFT' || name === 'RIGHT')) return move(name);
        // Une réglette (l'intensité de l'Affiche vivante…) : OK la prend en main (elle s'allume), gauche et
        // droite la règlent ; OK, haut ou bas la rendent, et les flèches circulent à nouveau.
        const slider = document.querySelector('.tv-focused') || document.activeElement;
        const isSlider = slider instanceof HTMLInputElement && slider.type === 'range';
        // OK tenu une demi-seconde (MainActivity) : le menu de l'élément choisi, comme un clic droit
        // (carte : Favori, Vu, Lecture… ; dans le lecteur : son, sous-titres, vitesse).
        if (name === 'LONG_SELECT') {
            // Dans le lecteur, dans une fenêtre ou un champ : un OK tenu reste un OK.
            const t = document.querySelector('.tv-focused') || document.activeElement;
            // Seules les affiches ont un menu (Favori, Vu…) ; ailleurs, un OK un peu long reste un OK.
            if (player() || overlayRoot() || !t || !t.closest?.('.poster-card, .wide-card, .video-row')) return key('SELECT');
            const r = t.getBoundingClientRect();
            t.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + Math.min(r.height / 2, 60) }));
            // La première entrée du menu, prête pour la télécommande. Pas de menu pour cet élément (un
            // bouton des Réglages) : c'était un OK un peu long, on le fait.
            setTimeout(() => {
                const first = document.querySelector('.ctx-menu button, .ctx-menu [role="menuitem"], .ctx-menu label');
                if (first) focus(first);
                else key('SELECT');
            }, 30);
            return true;
        }
        // La barre de lecture du film choisie : gauche et droite reculent ou avancent de 10 s, OK met en
        // pause (à la place des boutons -10 s / +10 s).
        if (slider?.id === 'osd-scrubber' && player()) {
            const p = player();
            if (name === 'LEFT' || name === 'RIGHT') return p.wake(), p.seek(name === 'LEFT' ? -10 : 10), true;
            if (name === 'SELECT') return p.wake(), p.togglePause(), true;
        }
        if (sliderOn && (sliderOn !== slider || name === 'UP' || name === 'DOWN')) {
            sliderOn.classList.remove('tv-slider-on');
            sliderOn = null;
        }
        if (name === 'SELECT' && isSlider) {
            const on = sliderOn !== slider;
            slider.classList.toggle('tv-slider-on', on);
            sliderOn = on ? slider : null;
            return true;
        }
        if ((name === 'LEFT' || name === 'RIGHT') && isSlider && sliderOn === slider) {
            const min = Number(slider.min || 0);
            const max = Number(slider.max || 100);
            const step = Number(slider.step) > 0 ? Number(slider.step) : Math.max(1, (max - min) / 20);
            const next = Math.max(min, Math.min(max, Number(slider.value) + (name === 'RIGHT' ? step : -step)));
            if (next !== Number(slider.value)) {
                slider.value = String(next);
                slider.dispatchEvent(new Event('input', { bubbles: true }));
                slider.dispatchEvent(new Event('change', { bubbles: true }));
            }
            return true;
        }
        // OK dans un champ : le clavier de Kaona (ou la liste). MainActivity le fait d'habitude, mais
        // elle ne sait qu'un champ est actif que si la page a le focus d'Android (pas toujours au lancement).
        if (name === 'SELECT' && fieldKind(document.activeElement)) return !!window.__kaonaTvTapField?.();
        if (fieldKind(document.activeElement) === 'text' && name !== 'UP' && name !== 'DOWN') return false;
        const p = player();
        if (p) {
            const wasIdle = !!document.querySelector('.theater.is-idle');
            p.wake();
            if (name === 'PLAY_PAUSE') return p.togglePause(), true;
            if (name === 'PLAY') return p.paused && p.togglePause(), true;
            if (name === 'PAUSE') return !p.paused && p.togglePause(), true;
            if (name === 'FF') return p.seek(10), true;
            if (name === 'RW') return p.seek(-10), true;
            if (name === 'NEXT' || name === 'PREV') return p.episode?.(name === 'NEXT' ? 'next' : 'prev'), true;
            // La télécommande Xiaomi n'a pas de touches lecture : OK met en pause,
            // gauche/droite reculent ou avancent de 10 s, haut/bas vont aux boutons.
            if (!overlayRoot() && (wasIdle || !playerFocus())) {
                if (name === 'SELECT') return p.togglePause(), true;
                if (name === 'LEFT') return p.seek(-10), true;
                if (name === 'RIGHT') return p.seek(10), true;
            }
        }
        if (name === 'LEFT' || name === 'RIGHT' || name === 'UP' || name === 'DOWN') return move(name);
        if (name === 'SELECT') {
            const t = document.querySelector('.tv-focused') || document.activeElement;
            if (t && t !== document.body && typeof t.click === 'function') {
                selectedAt = Date.now();
                selectedHash = location.hash;
                t.click();
                return true;
            }
        }
        return false;
    }

    // Retour : on ferme ce qui est ouvert (comme Échap), puis on revient à la page d'avant.
    // `false` laisse Android mettre l'appli en arrière-plan.
    // Un second Retour dans les 250 ms est ignoré : un appui un peu appuyé fermait deux choses d'un coup.
    let lastBackAt = 0;
    function back() {
        const now = Date.now();
        if (now - lastBackAt < 250) return true;
        lastBackAt = now;
        const taker = player();
        const taken = !!(taker && typeof taker.intercept === 'function' && taker.intercept('BACK'));
        touched();
        if (taken) return true;
        // Dans le lecteur, un premier Retour quitte les boutons (les flèches avancent à nouveau).
        if (isTv && player() && !overlayRoot() && playerFocus()) {
            for (const old of document.querySelectorAll('.tv-focused')) old.classList.remove('tv-focused');
            document.activeElement?.blur?.();
            playerKey = '';
            return true;
        }
        if (overlayRoot() || player()) {
            const target = document.activeElement && document.activeElement !== document.body ? document.activeElement : document.body;
            if (isTyping()) target.blur();
            (isTyping() ? document.body : target).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            if (isTv) setTimeout(restoreAfterOverlay, 80);
            return true;
        }
        const hash = location.hash || '';
        if (hash && hash !== '#/' && hash !== '#') {
            history.back();
            return true;
        }
        // En bas de l'accueil : un premier Retour remonte en haut, sur la première carte ; le suivant
        // quitte l'appli.
        if (isTv) {
            const page = content();
            const scroller = page?.closest?.('.kaona__main') || page;
            if (scroller && scroller.scrollTop > 200) {
                scroller.scrollTo({ top: 0, behavior: 'smooth' });
                const items = focusables(root()).filter((i) => page.contains(i.el));
                const first = items.find((i) => i.el.matches(PREFERRED)) || items[0];
                if (first) setTimeout(() => focus(first.el), 60);
                return true;
            }
        }
        return false;
    }

    window.kaonaBack = back;
    if (!isTv) return { afterRender() {}, refocusPlayer() {} };
    window.__kaonaTvKey = key;
    document.documentElement.classList.add('is-tv');

    const enterMouse = () => {
        if (mouseMode) return;
        mouseMode = true;
        document.documentElement.classList.add('is-mouse');
        clearTimeout(pending);
        pending = null;
        for (const old of document.querySelectorAll('.tv-focused')) old.classList.remove('tv-focused');
    };
    // Un vrai mouvement de souris (pas un toucher simulé pour ouvrir le clavier, ni un mousemove
    // fabriqué par le navigateur après un défilement, qui n'a pas de mouvement).
    window.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'mouse' && (e.movementX || e.movementY)) enterMouse();
    }, true);
    window.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse') {
            mouseButtonAt = Date.now();
            enterMouse();
        }
    }, true);
    window.addEventListener('pointerup', (e) => {
        if (e.pointerType === 'mouse') mouseButtonAt = Date.now();
    }, true);
    // Un clic de souris (ou un toucher) dans un champ de texte : le clavier de Kaona.
    window.addEventListener('click', (e) => {
        const el = e.target;
        if (el instanceof Element && fieldKind(el) === 'text' && !el.closest('.tv-kbd')) keyboard.open(el);
    }, true);

    // Dire à MainActivity si un champ a le focus : OK y ouvre alors le clavier à l'écran.
    const tellField = () => {
        try {
            window.KaonaAndroidVideo?.setFieldFocus?.(fieldKind(document.activeElement));
        } catch {
            /* rien */
        }
    };
    document.addEventListener('focusin', tellField);
    document.addEventListener('focusout', () => setTimeout(tellField, 0));

    // OK dans un champ : MainActivity appelle ceci. Android n'ouvre le clavier (ou la liste d'un
    // <select>) que sur un vrai toucher : on en simule un au centre du champ (KaonaVideoPlayer.tapAt).
    const keyboard = createTvKeyboard({ focus, fieldKind });
    keyboardRef = keyboard;
    // Les listes (<select>) : sur la box, Android ouvrait une énorme fenêtre système. Une petite liste
    // de Kaona à la place, posée contre le champ.
    const picker = isTv ? createTvSelect({ focus }) : null;
    if (picker) {
        const grab = (e) => {
            const el = e.target;
            if (!(el instanceof HTMLSelectElement) || el.disabled) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.type !== 'click') return;
            picker.open(el);
        };
        for (const type of ['pointerdown', 'mousedown', 'click']) window.addEventListener(type, grab, true);
    }

    window.__kaonaTvTapField = () => {
        const el = document.activeElement;
        const kind = fieldKind(el);
        if (!kind) return false;
        // Un champ de texte : le clavier de Kaona, que la souris et la télécommande savent utiliser
        // (celui de Google, Gboard, ne réagit pas aux clics de souris).
        if (kind === 'text') return keyboard.open(el), true;
        if (kind === 'select' && picker) return picker.open(el), true;
        const r = el.getBoundingClientRect();
        // Avec la page réduite (applyTvViewport), un pixel CSS fait moins d'un pixel de l'écran.
        const s = Math.min(1, ((window.screen && window.screen.width) || window.innerWidth) / (window.innerWidth || 1));
        try {
            return androidOrder('tapAt', (r.left + r.width / 2) * s, (r.top + r.height / 2) * s);
        } catch {
            return false;
        }
    };

    // Le clavier de l'émulateur et certaines télécommandes arrivent en touches fléchées.
    window.addEventListener(
        'keydown',
        (e) => {
            if (isTyping() || player()) return;
            const dir = { ArrowLeft: 'LEFT', ArrowRight: 'RIGHT', ArrowUp: 'UP', ArrowDown: 'DOWN' }[e.key];
            if (dir) {
                e.preventDefault();
                leaveMouse();
                move(dir);
            } else if (e.key === 'Enter' && key('SELECT')) {
                e.preventDefault();
            }
        },
        true
    );

    return {
        // Après un affichage : garder le focus s'il est encore là. Sinon :
        // - affichage sans OK récent (rechargement en fond) : le même élément, redessiné ;
        // - après un OK (on change de page) : la fiche ou les affiches du contenu, qu'on attend
        //   jusqu'à 3 s (pages chargées par le réseau), avec le premier élément du contenu en attendant.
        afterRender() {
            clearTimeout(pending);
            pending = null;
            if (mouseMode) return;
            const started = Date.now();
            // Un OK récent qui a changé de page : on vise le contenu. Un OK qui redessine la même page
            // (« Marquer comme vu », « Favoris ») : on reste sur le même bouton.
            const navigated = started - selectedAt < 1500 && location.hash !== selectedHash;
            // Sans OK : le même élément (rechargement), ou celui qu'on avait sur cette page (Retour).
            const wantedKeys = navigated ? [] : [lastKey, keyByPage.get(location.hash)].filter(Boolean);
            let auto = null;
            const step = () => {
                pending = null;
                if (mouseMode || player()) return;
                const cur = document.querySelector('.tv-focused');
                const alive = !!cur && document.contains(cur);
                // Déjà un focus que l'on n'a pas posé soi-même (l'utilisateur a bougé) : on n'y touche plus.
                if (alive && cur !== auto) return;
                const ov = overlayRoot();
                const area = ov || content() || root();
                const items = focusables(area);
                const elapsed = Date.now() - started;
                if (!alive) {
                    // La page a déjà donné le focus à un élément (un champ du formulaire) : on le garde.
                    const active = document.activeElement;
                    if (active && active !== document.body && items.some((i) => i.el === active)) {
                        focus(active);
                        return;
                    }
                }
                if (wantedKeys.length) {
                    const all = focusables(ov || root());
                    for (const k of wantedKeys) {
                        const same = all.find((i) => keyOf(i.el) === k);
                        if (same) {
                            focus(same.el);
                            return;
                        }
                    }
                }
                const preferred = items.find((i) => i.el.matches(PREFERRED));
                if (preferred) {
                    if (preferred.el !== cur) focus(preferred.el);
                    // L'élément voulu peut arriver plus tard (les épisodes d'une série, après le héros) :
                    // la fiche garde le focus en attendant, et on continue de le chercher.
                    if (!wantedKeys.length) return;
                    auto = preferred.el;
                }
                if (!preferred && !alive && items.length && elapsed >= 300) {
                    auto = items[0].el;
                    focus(auto);
                }
                if (elapsed < 3000) {
                    pending = setTimeout(step, 100);
                } else if (!document.querySelector('.tv-focused')) {
                    const first = focusables(root())[0];
                    if (first) focus(first.el);
                }
            };
            pending = setTimeout(step, 40);
        },
        // Le lecteur vient de se redessiner (menu ouvert ou fermé, piste choisie…) : tous ses boutons
        // sont neufs. Le focus va au menu ouvert, sinon au bouton qui l'avait, s'il en avait un.
        refocusPlayer() {
            if (mouseMode || !player()) return;
            const cur = document.querySelector('.tv-focused');
            if (cur && document.contains(cur)) return;
            const pop = document.querySelector('.osd-popover');
            if (pop) {
                const inPop = focusables(pop);
                // Le même élément (son libellé a pu changer : même rang), sinon l'élément coché.
                const sel =
                    inPop.find((i) => keyOf(i.el) === lastKey)?.el ||
                    (popRank >= 0 && inPop[popRank]?.el) ||
                    pop.querySelector('.osd-popover__item.is-selected') ||
                    inPop[0]?.el;
                if (sel) focus(sel);
                return;
            }
            if (!playerKey) return;
            const same = focusables(root()).find((i) => keyOf(i.el) === playerKey);
            if (same) focus(same.el);
        },
    };
}

/**
 * Le clavier à l'écran de Kaona sur la TV. Les touches sont des boutons : la télécommande s'y déplace
 * comme ailleurs (.tv-kbd est une fenêtre, voir OVERLAYS) et la souris clique dessus. Le texte va dans
 * le champ qui l'a ouvert, avec un événement « input » comme une vraie saisie ; le clavier de Google
 * est tenu fermé (inputmode="none").
 */
// La liste d'un <select> sur la TV : ses options en boutons, l'option choisie en surbrillance. Choisir
// une option change la valeur du champ et prévient la page (« change »), comme la liste d'Android.
function createTvSelect({ focus }) {
    let pop = null;
    let target = null;

    function close(refocus = true) {
        const el = target;
        if (pop) pop.remove();
        pop = null;
        target = null;
        if (refocus && el && document.contains(el) && !document.documentElement.classList.contains('is-mouse')) focus(el);
    }

    function choose(value) {
        const el = target;
        close();
        if (!el || el.value === value) return;
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function open(el) {
        close(false);
        target = el;
        pop = document.createElement('div');
        pop.className = 'tv-select';
        pop.setAttribute('role', 'listbox');
        let current = null;
        for (const opt of el.options) {
            if (opt.disabled || opt.hidden) continue;
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'tv-select__item' + (opt.value === el.value ? ' is-selected' : '');
            b.textContent = opt.textContent;
            b.setAttribute('data-tv-key', `opt:${opt.value}`);
            b.addEventListener('click', (e) => {
                e.stopPropagation();
                choose(opt.value);
            });
            if (opt.value === el.value) current = b;
            pop.append(b);
        }
        document.body.append(pop);
        // Contre le champ : dessous s'il y a la place, sinon dessus ; jamais hors de l'écran.
        const r = el.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const w = Math.max(r.width, 220);
        pop.style.minWidth = `${Math.min(w, vw - 32)}px`;
        pop.style.left = `${Math.max(16, Math.min(r.left, vw - Math.min(w, vw - 32) - 16))}px`;
        const ph = pop.offsetHeight;
        const below = vh - r.bottom - 16;
        const top = ph <= below ? r.bottom + 6 : Math.max(16, r.top - ph - 6);
        pop.style.top = `${Math.min(top, vh - ph - 16)}px`;
        pop.style.maxHeight = `${vh - 32}px`;
        const first = current || pop.querySelector('.tv-select__item');
        if (first) {
            focus(first);
            first.scrollIntoView({ block: 'nearest' });
        }
    }

    // Retour (Échap) ou un clic à côté : on ferme sans rien changer.
    window.addEventListener(
        'keydown',
        (e) => {
            if (pop && e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                close();
            }
        },
        true
    );
    window.addEventListener(
        'pointerdown',
        (e) => {
            if (pop && e.target instanceof Node && !pop.contains(e.target) && !(e.target instanceof HTMLSelectElement)) close(false);
        },
        true
    );

    return { open, close };
}

function createTvKeyboard({ focus, fieldKind }) {
    let target = null;
    let veil = null;
    let preview = null;
    let symbols = false;
    let upper = false;
    // Dernière touche pressée à la souris : le clic (ou l'OK) qui suit ne doit pas en presser une autre.
    let pointerPressAt = 0;

    // Les champs de texte de la page n'ouvrent plus le clavier de Google.
    document.addEventListener(
        'focusin',
        (e) => {
            const el = e.target;
            if (el instanceof Element && fieldKind(el) === 'text' && !el.closest('.tv-kbd')) el.setAttribute('inputmode', 'none');
        },
        true
    );

    const alive = () => target && document.contains(target);

    function showValue() {
        if (!preview || !target) return;
        const v = target.value || '';
        preview.textContent = v ? (target.type === 'password' ? '•'.repeat(v.length) : v) : target.placeholder || '';
        preview.classList.toggle('is-placeholder', !v);
    }

    function changed() {
        target.dispatchEvent(new Event('input', { bubbles: true }));
        showValue();
    }

    // Où écrire : au curseur si le champ a le focus (souris), sinon à la fin. Sans le focus (la
    // télécommande est sur une touche), le navigateur donne un curseur à 0 : tout s'écrivait devant.
    function caret() {
        const v = target.value || '';
        try {
            if (document.activeElement === target && typeof target.selectionStart === 'number') {
                return [target.selectionStart, target.selectionEnd];
            }
        } catch {
            /* type email ou number : pas de curseur */
        }
        return [v.length, v.length];
    }

    function place(pos) {
        try {
            target.setSelectionRange(pos, pos);
        } catch {
            /* rien */
        }
    }

    function insert(text) {
        if (!alive()) return close(false);
        const v = target.value || '';
        const [start, end] = caret();
        const max = target.maxLength > 0 ? target.maxLength : Infinity;
        if (v.length - (end - start) + text.length > max) return;
        target.value = v.slice(0, start) + text + v.slice(end);
        place(start + text.length);
        if (upper) {
            upper = false;
            draw();
        }
        changed();
    }

    function erase() {
        if (!alive()) return close(false);
        const v = target.value || '';
        const [start, end] = caret();
        if (start === end && start === 0) return;
        const from = start === end ? start - 1 : start;
        target.value = v.slice(0, from) + v.slice(end);
        place(from);
        changed();
    }

    // Valider : comme Entrée sur un vrai clavier (les pages écoutent keydown Enter), puis on referme.
    function submit() {
        if (!alive()) return close(false);
        const el = target;
        close(false);
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
        el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        if (el.form && typeof el.form.requestSubmit === 'function') {
            try {
                el.form.requestSubmit();
            } catch {
                /* rien */
            }
        }
    }

    function button(label, onPress, cls = '') {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tv-kbd__key' + (cls ? ' ' + cls : '');
        b.textContent = L(label);
        b.setAttribute('data-tv-key', 'kbd:' + label.toLowerCase());
        // Pas de focus au clic de souris : rien ne bouge, et le champ garde son curseur.
        b.addEventListener('mousedown', (e) => e.preventDefault());
        // La souris : la touche réellement sous le pointeur, dès le bouton relâché. Sur la TV, le clic
        // qui suivait pressait la touche qui avait le focus de la télécommande (« a ») et non celle visée.
        b.addEventListener('pointerup', (e) => {
            if (e.pointerType !== 'mouse' && e.pointerType !== 'touch') return;
            e.preventDefault();
            pointerPressAt = Date.now();
            onPress();
        });
        b.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (Date.now() - pointerPressAt < 600) return;
            onPress();
        });
        return b;
    }

    function draw() {
        if (!veil) return;
        const keys = veil.querySelector('.tv-kbd__keys');
        const cur = document.querySelector('.tv-kbd .tv-focused');
        const keepKey = cur ? cur.getAttribute('data-tv-key') : null;
        keys.textContent = '';
        for (const row of symbols ? KBD_SYMBOLS : KBD_LETTERS) {
            const r = document.createElement('div');
            r.className = 'tv-kbd__row';
            for (const k of row) {
                const ch = upper && !symbols ? k.toUpperCase() : k;
                r.append(button(ch, () => insert(ch)));
            }
            keys.append(r);
        }
        const last = document.createElement('div');
        last.className = 'tv-kbd__row';
        last.append(
            button(
                '⇧ maj',
                () => {
                    upper = !upper;
                    symbols = false;
                    draw();
                },
                'tv-kbd__key--wide' + (upper ? ' is-on' : '')
            ),
            button(
                symbols ? 'abc' : '&123',
                () => {
                    symbols = !symbols;
                    draw();
                },
                'tv-kbd__key--wide'
            ),
            button('espace', () => insert(' '), 'tv-kbd__key--space'),
            button('⌫ effacer', () => erase(), 'tv-kbd__key--wide'),
            button('Valider', () => submit(), 'tv-kbd__key--wide tv-kbd__key--ok'),
            button('Fermer', () => close(), 'tv-kbd__key--wide')
        );
        keys.append(last);
        // Après un changement de disposition (maj, symboles), la télécommande reste au même endroit.
        if (keepKey) {
            const same =
                [...keys.querySelectorAll('.tv-kbd__key')].find((b) => b.getAttribute('data-tv-key') === keepKey) ||
                keys.querySelector('.tv-kbd__key');
            if (same) focus(same);
        }
    }

    function open(el) {
        if (!el || fieldKind(el) !== 'text') return;
        el.setAttribute('inputmode', 'none');
        target = el;
        if (!veil) {
            veil = document.createElement('div');
            veil.className = 'tv-kbd';
            veil.setAttribute('role', 'dialog');
            veil.setAttribute('aria-label', L('Clavier'));
            preview = document.createElement('div');
            preview.className = 'tv-kbd__preview';
            const keys = document.createElement('div');
            keys.className = 'tv-kbd__keys';
            veil.append(preview, keys);
            document.body.append(veil);
            symbols = false;
            upper = false;
            draw();
        }
        showValue();
        // Le champ caché par le clavier : on le remonte (une fois). Visible : rien ne bouge (la souris).
        try {
            const r = el.getBoundingClientRect();
            const top = veil.getBoundingClientRect().top;
            if (r.top < 0 || r.bottom > top - 8) el.scrollIntoView({ block: 'start' });
        } catch {
            /* rien */
        }
        // La télécommande commence sur le « a » ; la souris, elle, clique où elle veut.
        if (!document.documentElement.classList.contains('is-mouse')) {
            const first = veil.querySelector('.tv-kbd__row:nth-child(2) .tv-kbd__key') || veil.querySelector('.tv-kbd__key');
            if (first) focus(first);
        }
    }

    // Fermer : le focus revient au champ (sans rouvrir le clavier), sauf après Valider.
    function close(refocus = true) {
        const el = target;
        if (veil) veil.remove();
        veil = null;
        preview = null;
        target = null;
        if (refocus && el && document.contains(el) && !document.documentElement.classList.contains('is-mouse')) focus(el);
    }

    // Retour (la télécommande envoie Échap) : on ferme le clavier, et rien d'autre.
    window.addEventListener(
        'keydown',
        (e) => {
            if (veil && e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                close();
            }
        },
        true
    );

    return {
        open,
        close,
        // Une touche vient d'être pressée à la souris : l'OK qui arrive juste après en est l'écho.
        get justPressed() {
            return Date.now() - pointerPressAt < 600;
        },
        get isOpen() {
            return !!veil;
        },
    };
}

// Taille de l'interface sur la TV. Le boîtier dessine en 1920 × 1080 avec une densité de 2 : la page
// n'avait que 960 × 540 px CSS, d'où l'effet « trop zoomé ». On lui donne une largeur plus grande,
// que la WebView réduit pour remplir l'écran (MainActivity active useWideViewPort sur la TV).
// La taille du texte et de l'interface : la largeur de la page, que la box réduit pour remplir l'écran.
// Plus la page est large, plus tout est petit. 1920 : un pixel de la page pour un pixel de l'image du
// boîtier (le plus net, pour qui est près de l'écran). Par défaut 1280 : lisible depuis le canapé.
export const TV_WIDTHS = [
    [960, 'Très grande'],
    [1120, 'Grande'],
    [1280, 'Moyenne (par défaut)'],
    [1440, 'Petite'],
    [1600, 'Très petite'],
    [1920, 'Fine et nette (pixel pour pixel)'],
];
export const TV_DEFAULT_WIDTH = 1280;
const TV_WIDTH_KEY = 'kaona:tvViewportWidth';
const TV_WIDTH_V2 = 'kaona:tvViewportV2';

export function tvViewportWidth() {
    try {
        // Une seule fois (0.3.19) : l'ancienne valeur conseillée (1440), si elle avait été choisie, passe
        // à 1920. Une nouvelle installation n'a rien de gardé : elle prend la taille par défaut (avant la
        // 0.3.22, elle recevait 1920 par erreur, bien trop petit de loin).
        if (!localStorage.getItem(TV_WIDTH_V2)) {
            localStorage.setItem(TV_WIDTH_V2, '1');
            if (Number(localStorage.getItem(TV_WIDTH_KEY)) === 1440) localStorage.setItem(TV_WIDTH_KEY, '1920');
        }
        const v = Number(localStorage.getItem(TV_WIDTH_KEY));
        if (TV_WIDTHS.some(([w]) => w === v)) return v;
    } catch {
        /* stockage indisponible : la valeur par défaut */
    }
    return TV_DEFAULT_WIDTH;
}

// La dalle de la télé branchée : « oled » quand elle est reconnue comme OLED (modèle LG lu sur la
// télé, ou « OLED » dans le nom qu'elle donne par le HDMI), sinon « lcd ». Le thème Noir OLED ne
// garde son noir pur que sur une OLED : sur une dalle LCD (VA, QLED…), le texte blanc qui défile
// sur du noir pur laisse une traînée jaunâtre (vu sur une Hisense QLED), qu'un noir à peine
// relevé fait disparaître.
export function detectTvPanel() {
    const read = () => {
        try {
            const t = JSON.parse(window.KaonaAndroidVideo?.getTvInfo?.() || '{}');
            const oled = /^OLED/i.test(t.lgModel || '') || /OLED/i.test(t.name || '');
            document.documentElement.dataset.tvPanel = oled ? 'oled' : 'lcd';
            return !!t.lgModel || !t.lgLinked;
        } catch {
            return true;
        }
    };
    // Le modèle d'une LG reliée arrive quelques secondes après la première lecture.
    if (!read()) setTimeout(read, 5000);
}

// La taille choisie à la main dans les Réglages (et pas reçue d'une version précédente).
export function tvViewportChosen() {
    try {
        return localStorage.getItem('kaona:tvViewportChosen') === '1';
    } catch {
        return false;
    }
}

// 0.3.22, une fois : une box qui n'est pas celle de l'administrateur et qui avait reçu la taille fine par
// erreur (sans l'avoir choisie) repasse à la taille par défaut.
export function fixTvViewportForGuest() {
    try {
        if (localStorage.getItem('kaona:tvViewportV3')) return;
        localStorage.setItem('kaona:tvViewportV3', '1');
        if (!tvViewportChosen() && tvViewportWidth() === 1920) applyTvViewport(TV_DEFAULT_WIDTH);
    } catch {
        /* rien */
    }
}

export function applyTvViewport(width = tvViewportWidth()) {
    try {
        localStorage.setItem(TV_WIDTH_KEY, String(width));
    } catch {
        /* rien */
    }
    const meta = document.querySelector('meta[name="viewport"]');
    if (!meta) return;
    const screenCss = (window.screen && window.screen.width) || 960;
    const scale = Math.min(1, screenCss / width).toFixed(4);
    meta.setAttribute(
        'content',
        `width=${width}, initial-scale=${scale}, minimum-scale=${scale}, maximum-scale=${scale}, user-scalable=no, viewport-fit=cover`
    );
}
