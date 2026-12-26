// The music side's layouts on a computer, inside Kaona Player (Lucas, 13 Nov.:
// « l'interface A par défaut », as in Kaona Player for the TV). The same
// four as the TV's (src/app/tv.js of the branch google-tv-player, maquettes in
// Kaona Video's a-lire/maquettes-musique-tv), made for a mouse:
//   a  the navigation as a bar at the top, like Kaona Video's, and Home opens
//      on a poster made from the first mix (the default);
//   b  the same bar, the poster across the whole width;
//   c  a thin rail of icons on the left;
//   d  the side bar as it was.
// Only in Kaona Player's Music frame on a computer: Kaona Music alone keeps
// its side bar. The bar is the side bar's own buttons, moved: what they do
// stays app.js's. Styles: theme.css, « Kaona Player's layouts on a computer ».

import { icon as lineIcon } from './icons.js';
import { t } from './i18n.js';
import { setupPlaylistsSidebar, syncPlaylistsSidebar } from './playlists-sidebar.js';

export const DESK_LAYOUTS = ['a', 'b', 'c', 'd'];
const KEY = 'kaona:deskLayout';

/** Inside Kaona Player, on a computer (frame-boot.js sets data-in-player before this page's module). */
export function deskLayoutApplies(platform) {
    if (typeof document === 'undefined' || !document.documentElement) return false;
    const html = document.documentElement;
    return html.dataset.inPlayer === '1' && !html.classList.contains('is-tv') && !!(platform && platform.desktop && !platform.mobile);
}

export function deskLayout() {
    try {
        const v = localStorage.getItem(KEY);
        return DESK_LAYOUTS.includes(v) ? v : 'a';
    } catch {
        return 'a';
    }
}

export function setDeskLayout(v) {
    if (!DESK_LAYOUTS.includes(v)) return;
    try { localStorage.setItem(KEY, v); } catch { /* private mode */ }
    // The bar is drawn from scratch: simplest is a fresh page, on the same screen.
    location.reload();
}

const topBar = () => ['a', 'b'].includes(document.documentElement.dataset.deskLayout || '');
/// The places in a bar at the top (a, b): the side bar's sub-items would go into « Plus ».
export const deskTopBar = () => typeof document !== 'undefined' && topBar();

// One open panel at a time; a click elsewhere, Escape or a new screen closes it.
let openPanel = null;
// How far the playlists' panel was scrolled (a panel taken off the page forgets it).
let plScroll = 0;
function closePanel() {
    if (!openPanel) return;
    openPanel.panel.classList.remove('is-open');
    openPanel.btn.setAttribute('aria-expanded', 'false');
    openPanel = null;
}

function panelButton(label, iconEl, panel, { arrow = false } = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nav__item desk-menu__btn';
    btn.setAttribute('aria-haspopup', 'true');
    btn.setAttribute('aria-expanded', 'false');
    if (iconEl) btn.appendChild(iconEl);
    const span = document.createElement('span');
    span.className = 'nav__label';
    span.textContent = label;
    btn.appendChild(span);
    // Kaona Video's caret (its icon chevronDown, 14 px), not a text arrow.
    if (arrow) {
        const caret = document.createElement('span');
        caret.className = 'desk-caret';
        caret.setAttribute('aria-hidden', 'true');
        caret.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
        btn.appendChild(caret);
    }
    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const again = openPanel && openPanel.panel === panel;
        closePanel();
        if (again) return;
        const r = btn.getBoundingClientRect();
        if (topBar()) {
            panel.style.left = Math.max(12, Math.min(r.left, window.innerWidth - 340)) + 'px';
            panel.style.top = r.bottom + 8 + 'px';
        } else {
            panel.style.left = r.right + 12 + 'px';
            panel.style.top = Math.max(12, Math.min(r.top - 8, window.innerHeight - 520)) + 'px';
        }
        panel.classList.add('is-open');
        btn.setAttribute('aria-expanded', 'true');
        openPanel = { panel, btn };
    });
    return btn;
}

// The avatar of the Kaona ID (settings-sync.js keeps it); each profile button drawn repaints on a change.
const avatarPainters = new Set();
function profileAvatar() {
    try { return localStorage.getItem('kaona:profileAvatar') || ''; } catch { return ''; }
}
function repaintAvatars() {
    for (const p of [...avatarPainters]) {
        try { p(); } catch { avatarPainters.delete(p); }
    }
}

// The profile at the right end of the bar, as Kaona Video's: the initial of the Kaona ID in a round of
// the accent, or a figure without one. It opens Général, where Kaona Player keeps the account and the
// servers of both modes (Kaona Video's leads to its sources, which send there too).
function deskAvatar(side) {
    const name = ((side.querySelector('.account__name') || {}).textContent || '').trim();
    const handle = name.charAt(0) === '@' ? name.slice(1) : '';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'desk-avatar';
    const label = handle ? t('desk.profile', { name: handle }) : t('desk.account');
    btn.title = label;
    btn.setAttribute('aria-label', label);
    const dot = document.createElement('span');
    dot.className = 'desk-avatar__dot';
    dot.setAttribute('aria-hidden', 'true');
    // The letter (or a figure), and over it the avatar chosen on Kaona OS once the account gave it (Lucas, 16 Nov.).
    const paint = () => {
        if (handle) dot.textContent = handle.charAt(0).toUpperCase();
        else dot.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c1.3-3.6 4.1-5.5 7.5-5.5s6.2 1.9 7.5 5.5"/></svg>';
        const url = profileAvatar();
        if (!url) return;
        const img = document.createElement('img');
        img.alt = '';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.onerror = () => img.remove();
        img.src = url;
        dot.appendChild(img);
    };
    paint();
    avatarPainters.add(paint);
    btn.appendChild(dot);
    // A click opens his Kaona Player profile (Lucas, 17 Nov.: « ça n'ouvre pas les paramètres, mais ça ouvre son
    // profil »); signed out, the account's settings. A right click: the settings, as before.
    const settings = () => {
        try {
            if (window.parent !== window && window.parent.kaonaPlayer && typeof window.parent.kaonaPlayer.openSettings === 'function') {
                window.parent.kaonaPlayer.openSettings('general');
                return;
            }
        } catch { /* not the player's page */ }
        location.hash = '#/settings?tab=general';
    };
    btn.addEventListener('click', () => { if (handle) location.hash = '#/profile'; else settings(); });
    btn.addEventListener('contextmenu', (e) => { e.preventDefault(); settings(); });
    return btn;
}

// ----- Room for the Musique | Vidéo pill on the bar (Lucas, 29 Nov.) -----
// The shell docks the pill on the bar's line, just left of the round buttons, only where it covers nothing
// (shell-lib.js pillDock); in a narrow window the tabs reached it and it fell back to the middle of the title
// bar, which Lucas finds wrong. The bar now keeps that room itself: the last tabs fold into « Plus » (never
// « Accueil », the Playlists button, nor the tab on screen) until the pill fits.
/** The pill on the bar (182 px in French, the widest), its gap from the round buttons (12), the room it keeps from the last tab (8), a margin. */
export const PILL_RESERVE = 206;

/**
 * Which tabs go into « Plus » (their indices, in order): none when every tab fits without « Plus »; else from the
 * last one, never one of `keep`, until the tabs, the gaps and « Plus » (`plus` wide, after the last tab) fit in
 * `room`. A tab of no width (a hidden title) takes no gap. Pure.
 * 3 Dec.: « Plus » was always counted, even when nothing had to fold: in French at 1400 px the tabs needed 688 px
 * of 724 and « Hub » went into a « Plus » of its own (the retours du 1er déc. said no « Plus » at 1400 px).
 */
export function pickFolds({ widths = [], gap = 0, room = Infinity, plus = 0, keep = [] } = {}) {
    const folded = new Set();
    const need = (withPlus) => {
        let sum = 0;
        let shown = 0;
        widths.forEach((w, i) => { if (!folded.has(i) && w > 0) { sum += w; shown += 1; } });
        // A gap before each tab after the first, and before « Plus ».
        return withPlus ? sum + gap * shown + plus : sum + gap * Math.max(0, shown - 1);
    };
    if (need(false) <= room) return [];
    for (let i = widths.length - 1; i >= 0 && need(true) > room; i--) if (!keep.includes(i) && widths[i] > 0) folded.add(i);
    return [...folded].sort((a, b) => a - b);
}

let deskBar = null; // { side, nav, more, moreBtn, tabs, plBtn }: the bar drawn last
let fitQueued = false;
let fitSig = '';
const watched = new WeakSet();

function scheduleFit() {
    if (fitQueued || typeof requestAnimationFrame !== 'function') return;
    fitQueued = true;
    requestAnimationFrame(() => { fitQueued = false; fitDeskTabs(); });
}

function watchDeskBar(side) {
    if (watched.has(side)) return;
    watched.add(side);
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => scheduleFit()).observe(side);
    window.addEventListener('resize', scheduleFit);
    window.addEventListener('hashchange', scheduleFit);
    // Measured again once the fonts are in (4 Dec.: at 1400 px a first fit made with the fallback font, narrower,
    // kept every tab on the bar and the pill fell back to the title bar; nothing resized after it). As Kaona Video's.
    try {
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => scheduleFit());
        if (document.fonts && typeof document.fonts.addEventListener === 'function') document.fonts.addEventListener('loadingdone', () => scheduleFit());
    } catch { /* no document.fonts */ }
}

/** The narrowest the search pill keeps its word; narrower than that it shows its icon only. */
const SEARCH_MIN = 140;
const SEARCH_ICON = 40;

/**
 * Where the search pill (centered on the bar) can stand between the tabs left on the bar and the pill's room:
 * its left edge and its width, or null when it fits where it is. `lo` and `hi`: the free stretch; `from`, `w`:
 * its own place; `mid`: the bar's middle. Pure.
 */
export function searchSpot({ lo, hi, from, w, mid }) {
    if (from >= lo && from + w <= hi) return null;
    const avail = Math.max(0, hi - lo);
    const width = avail >= SEARCH_MIN ? Math.min(w, avail) : SEARCH_ICON;
    const left = Math.min(Math.max(mid - width / 2, lo), Math.max(lo, hi - width));
    return { left, width, compact: width < SEARCH_MIN };
}

/** Puts the search pill back in the middle (`spot` null), or where the bar leaves it room (nav, right: the bar's tabs and round buttons). */
function placeSearch(mid, spot) {
    mid.classList.remove('is-compact');
    mid.style.removeProperty('--lk-search-shift');
    mid.style.removeProperty('--lk-search-w');
    if (!spot || !mid.offsetParent) return;
    const sr = spot.side.getBoundingClientRect();
    const rtl = getComputedStyle(spot.side).direction === 'rtl';
    const edges = [...spot.nav.children].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
    const here = mid.getBoundingClientRect();
    const middle = sr.left + sr.width / 2;
    const lo = rtl ? spot.right.right + PILL_RESERVE : Math.max(sr.left, ...edges.map((r) => r.right)) + 12;
    const hi = rtl ? Math.min(sr.right, ...edges.map((r) => r.left)) - 12 : spot.right.left - PILL_RESERVE;
    const at = searchSpot({ lo, hi, from: here.left, w: here.width, mid: middle });
    if (!at) return;
    mid.classList.toggle('is-compact', at.compact);
    mid.style.setProperty('--lk-search-w', Math.round(at.width) + 'px');
    mid.style.setProperty('--lk-search-shift', Math.round(at.left + at.width / 2 - middle) + 'px');
}

/** The tabs that fit beside the round buttons and the pill's room; the others in « Plus ». */
function fitDeskTabs() {
    const b = deskBar;
    if (!b || !b.side.isConnected || !b.nav.isConnected) return;
    const { side, nav, more, moreBtn, tabs, plBtn } = b;
    // Back on the bar first, all of them, each in its own place, measured as they are.
    for (const el of tabs) nav.insertBefore(el, moreBtn);
    const right = side.querySelector(':scope > .desk-right');
    const wasHidden = moreBtn.hidden;
    if (wasHidden) moreBtn.hidden = false; // measured with its width
    if (right) {
        const nr = nav.getBoundingClientRect();
        const rr = right.getBoundingClientRect();
        if (rr.width > 0 && nr.width > 0) {
            const gap = parseFloat(getComputedStyle(nav).columnGap) || 0;
            const widths = tabs.map((el) => el.getBoundingClientRect().width);
            const keep = tabs.map((el, i) => (i === 0 || el === plBtn || el.classList.contains('is-active') ? i : -1)).filter((i) => i >= 0);
            // The room from the bar's first tab: to the right of it, to the left in a language written from right to left.
            const rtl = getComputedStyle(nav).direction === 'rtl';
            const roomTo = (r, keepFree) => (rtl ? nr.right - r.right : r.left - nr.left) - keepFree;
            let room = roomTo(rr, PILL_RESERVE);
            // The Uppwind look's search pill (look-uppwind.js) sits in the middle of the bar: the tabs stop before it.
            const mid = side.querySelector(':scope > .lk-search');
            if (mid) placeSearch(mid, null);
            if (mid && mid.offsetParent) room = Math.min(room, roomTo(mid.getBoundingClientRect(), 12));
            const out = pickFolds({ widths, gap, room, plus: moreBtn.getBoundingClientRect().width, keep });
            if (out.length) more.prepend(...out.map((i) => tabs[i]));
            moreBtn.hidden = !more.children.length;
            if (mid) placeSearch(mid, { side, nav, right: rr });
        }
    }
    moreBtn.hidden = !more.children.length;
    // The pill looks for its place again at once, not at its next round (shell.js, placePill).
    const sig = tabs.filter((el) => el.parentElement === nav).length + ':' + Math.round(window.innerWidth);
    if (sig !== fitSig) {
        fitSig = sig;
        try {
            if (window.parent !== window && window.parent.kaonaPlayer && typeof window.parent.kaonaPlayer.placePill === 'function') window.parent.kaonaPlayer.placePill();
        } catch { /* not the player's page */ }
    }
}

/** After each drawing of the side bar (app.js, renderSidebar). */
export function arrangeDeskSidebar(side) {
    const layout = document.documentElement.dataset.deskLayout;
    if (!side || !layout || layout === 'd') return;
    // A folder opened or closed in the playlists' panel draws the side bar again: the new panel opens
    // where the old one was, scrolled the same (Lucas, 17 Nov.: it closed at each folder).
    const reopen = openPanel && openPanel.panel.classList.contains('desk-menu--playlists')
        ? { left: openPanel.panel.style.left, top: openPanel.panel.style.top, scroll: plScroll } : null;
    closePanel();
    const nav = side.querySelector('.nav');
    if (!nav || nav.querySelector('.desk-menu__btn')) return;
    avatarPainters.clear();
    const item = (path) => nav.querySelector(`:scope > .nav__item[data-path="${path}"]`);

    // The playlists leave the column for a panel.
    const titles = nav.querySelectorAll(':scope > .nav__title');
    const plTitle = titles.length > 1 ? titles[titles.length - 1] : null;
    let plBtn = null;
    if (plTitle) {
        const panel = document.createElement('div');
        panel.className = 'desk-menu desk-menu--playlists';
        while (plTitle.nextSibling) panel.appendChild(plTitle.nextSibling);
        const firstIcon = panel.querySelector('.nav__icon');
        plBtn = panelButton(plTitle.textContent || t('common.playlists'), firstIcon ? firstIcon.cloneNode(true) : null, panel);
        side.appendChild(panel);
        panel.addEventListener('scroll', () => { plScroll = panel.scrollTop; }, { passive: true });
        if (reopen) {
            panel.style.left = reopen.left;
            panel.style.top = reopen.top;
            panel.classList.add('is-open');
            plBtn.setAttribute('aria-expanded', 'true');
            openPanel = { panel, btn: plBtn };
            panel.scrollTop = reopen.scroll;
        }
    }
    // The left side bar shows the same rows (playlists-sidebar.js).
    syncPlaylistsSidebar(plTitle ? side.querySelector(':scope > .desk-menu--playlists') : null);

    // In the bar (Lucas, 13 Nov.): Home, Discover, Playlists, Albums, Artists, Digging, then « Plus » for
    // the rest, Tracks among them; « Recherche » a tab again, after Accueil (4 Dec., as Kaona Video's bar).
    // The rail (c) keeps every entry, its icons only.
    if (topBar()) {
        // Radios right of Digging (Lucas, 21 Nov.: « l'onglet radio, tu peux l'afficher à droite de Digging »).
        // Every tab, the first ones first (29 Nov. evening, Lucas: « plus on élargit le lecteur, plus on affiche les
        // onglets » ; « Titres » was in « Plus » on Windows and on the bar elsewhere): the bar shows as many as fit
        // (fitDeskTabs folds the last ones into « Plus », Journal first), all of them in a wide window.
        // 1er déc. (Lucas) : plus de « Plus » par défaut. Artistes passe dans le profil (onglet entre Journal et
        // Statistiques), Journal et Statistiques y sont déjà : ils quittent la barre (leurs pages restent, #/artists,
        // #/recent, #/stats). Titres devient « Fichiers locaux », avec « Ouvrir un fichier… » dans sa page : le bouton
        // du même nom quitte « Plus ». « Plus » ne revient que dans une fenêtre trop étroite (fitDeskTabs).
        // 4 déc. (Lucas) : Recherche redevient un onglet, entre Accueil et Découvrir comme dans la barre de Kaona Video ;
        // à droite, sa place est à la cloche des notifications (music-bell.js), pour que les boutons ronds entre la
        // pastille et le profil soient les mêmes dans les deux modes.
        // 4 déc. (Lucas, suite) : « Fichiers locaux » devient « Hors-ligne », tout à droite après Hub, comme dans Kaona
        // Video (où le même onglet tient Fichiers locaux, Téléchargés et l'Administration) ; sa page garde ses onglets
        // Sur l'ordinateur, Téléchargés, Doublons (views.js, withTracksTabs).
        const order = ['/home', '/search', '/discover', null, '/albums', '/digging', '/live', '/upcoming', '/hub', '/tracks'];
        for (const path of ['/artists', '/recent', '/stats']) { const el = item(path); if (el) el.remove(); }
        const tracksItem = item('/tracks');
        const tracksLabel = tracksItem && tracksItem.querySelector('.nav__label');
        if (tracksLabel) tracksLabel.textContent = t('desk.offline');
        if (tracksItem) tracksItem.title = t('desk.offline');
        const keep = new Set(order.filter(Boolean).map(item).filter(Boolean));
        const more = document.createElement('div');
        more.className = 'desk-menu desk-menu--more';
        for (const el of [...nav.children]) {
            if (keep.has(el) || el.classList.contains('nav__title')) continue;
            more.appendChild(el);
        }
        // The tabs in that order (null: the Playlists button).
        for (const path of order) {
            const el = path ? item(path) : plBtn;
            if (el) nav.appendChild(el);
        }
        const open = side.querySelector(':scope > .side__open-btn');
        if (open) open.remove();
        // « Plus » is always made: a narrow window folds tabs into it (fitDeskTabs); it shows only with something in it.
        const moreBtn = panelButton(t('desk.more'), null, more, { arrow: true });
        moreBtn.hidden = !more.children.length;
        nav.appendChild(moreBtn);
        side.appendChild(more);
        deskBar = { side, nav, more, moreBtn, tabs: [...nav.children].filter((el) => el !== moreBtn), plBtn };
        // At the right, as Kaona Video's: Réglages as a round button, then the profile.
        const right = document.createElement('div');
        right.className = 'desk-right';
        // Notifications, Messages, then his friends' activity, then Réglages, left to right, as Kaona Video's bar
        // (Lucas, 21 Nov.: « Message, puis activité des amis, puis réglage, dans cet ordre-là » ; 4 Dec.: the bell
        // left of Messages, « zéro différence » between the two modes), all as the same round button.
        if (window.__kaonaBell && typeof window.__kaonaBell.button === 'function') right.appendChild(window.__kaonaBell.button());
        if (window.__kaonaInbox && typeof window.__kaonaInbox.button === 'function') right.appendChild(window.__kaonaInbox.button());
        if (window.__kaonaFriends && typeof window.__kaonaFriends.button === 'function') right.appendChild(window.__kaonaFriends.button());
        const foot = side.querySelector(':scope > .side__foot');
        if (foot) right.appendChild(foot);
        right.appendChild(deskAvatar(side));
        side.appendChild(right);
        watchDeskBar(side);
        scheduleFit();
    } else if (plBtn) {
        nav.appendChild(plBtn);
    }
}

// a and b: Home opens on a poster made from its first mix (« Mix du jour »), or its first tile.
function deskHero() {
    const page = document.querySelector('#app .page--home');
    if (!page || !topBar()) return;
    const had = page.querySelector(':scope > .desk-hero');
    // « Masquer de l'accueil » on the poster (home-hide.js, views.js viewHome says it): none drawn.
    if (window.__kaonaHeroHidden) {
        if (had) had.remove();
        return;
    }
    if (had) {
        if (had.classList.contains('desk-hero--carousel')) return;
        // Home kept (kept-pages.js): the mix's covers may have come since.
        if (had.dataset.mix && !had.querySelector('.desk-hero__grid')) fillHeroGrid(had);
        return;
    }
    // Layout A: a carousel of « Pour toi » (mockup A, Lucas, 17 Nov.).
    if (document.documentElement.dataset.deskLayout === 'a' && Array.isArray(window.__kaonaHeroItems) && window.__kaonaHeroItems.length) {
        heroCarousel(page, window.__kaonaHeroItems);
        return;
    }
    const src = page.querySelector('.card--mix') || page.querySelector('.tiles .tile');
    if (!src) return;
    const title = (src.querySelector('.card__title, .tile__title') || {}).textContent || '';
    const sub = (src.querySelector('.card__sub, .tile__sub') || {}).textContent || '';
    if (!title) return;
    const mix = src.classList.contains('card--mix');
    const hero = document.createElement('section');
    hero.className = 'desk-hero';
    // What a right click on it may hide (home-hide.js, the page's menu).
    hero.dataset.homeKey = 'hero';
    hero.dataset.homeLabel = t('views.home.heroLabel');
    const artBox = document.createElement('div');
    artBox.className = 'desk-hero__art';
    const art = src.querySelector('.mosaic, .card__art, .tile__art, img');
    if (art) artBox.appendChild(art.cloneNode(true));
    const img = artBox.querySelector('img');
    if (img && img.src) hero.style.setProperty('--desk-hero-img', 'url("' + img.src.replace(/"/g, '%22') + '")');
    const txt = document.createElement('div');
    txt.className = 'desk-hero__txt';
    const k = document.createElement('small');
    k.textContent = mix ? t('desk.forYou') : t('desk.resume');
    const h1 = document.createElement('h1');
    h1.textContent = title;
    const p = document.createElement('p');
    p.textContent = sub;
    // « Écouter » plays the first mix at once (views.js, viewHome, gives the way); « Voir les titres » opens it.
    const canPlay = mix && typeof window.__kaonaHeroPlay === 'function';
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'btn desk-hero__go';
    go.append(lineIcon('play', { size: 14 }), document.createTextNode(' ' + (canPlay ? t('desk.listen') : t('desk.open'))));
    go.addEventListener('click', () => {
        if (canPlay && typeof window.__kaonaHeroPlay === 'function') window.__kaonaHeroPlay();
        else src.click();
    });
    const acts = document.createElement('div');
    acts.className = 'desk-hero__acts';
    acts.append(go);
    if (canPlay) {
        const see = document.createElement('button');
        see.type = 'button';
        see.className = 'btn desk-hero__see';
        see.textContent = t('desk.seeTracks');
        see.addEventListener('click', () => src.click());
        acts.append(see);
    }
    txt.append(k, h1, p, acts);
    hero.append(txt, artBox);
    page.insertBefore(hero, page.firstChild);
    if (mix) hero.dataset.mix = '1';
    if (mix) fillHeroGrid(hero);
    sideScroll(page.querySelector(':scope > .tiles'));
    page.querySelectorAll('.grid--row').forEach(sideScroll);
}

// The carousel of layout A: one poster per mix of « Pour toi » (Mix du jour, Découvertes, the hour's,
// Nouveautés, the forgotten ones), four of its covers at the right; arrows, dots, a swipe or the
// trackpad's sideways move go from one to the next, and it moves on by itself every eight seconds
// (not under the mouse, nor hidden, nor with reduced motion).
const HERO_EVERY_MS = 8000;
function heroCarousel(page, items) {
    const hero = document.createElement('section');
    hero.className = 'desk-hero desk-hero--carousel';
    hero.dataset.homeKey = 'hero';
    hero.dataset.homeLabel = t('views.home.heroLabel');
    hero.setAttribute('aria-roledescription', 'carousel');
    const track = document.createElement('div');
    track.className = 'desk-hero__track';
    const slides = items.map((it, i) => {
        const slide = document.createElement('div');
        slide.className = 'desk-hero__slide desk-hero__slide--' + String(it.kind || 'mix').replace(/[^a-z]/g, '');
        slide.setAttribute('role', 'group');
        slide.setAttribute('aria-roledescription', 'slide');
        if (i) slide.setAttribute('aria-hidden', 'true');
        const txt = document.createElement('div');
        txt.className = 'desk-hero__txt';
        const k = document.createElement('small');
        k.textContent = t('desk.forYou');
        const h1 = document.createElement('h1');
        h1.textContent = it.title || '';
        const p = document.createElement('p');
        p.textContent = it.meta || '';
        const acts = document.createElement('div');
        acts.className = 'desk-hero__acts';
        const open = () => { if (it.route) location.hash = '#' + it.route; };
        const canPlay = it.playable !== false && typeof it.play === 'function' && typeof window.__kaonaHeroPlayItem === 'function';
        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'btn desk-hero__go';
        go.append(lineIcon('play', { size: 14 }), document.createTextNode(' ' + (canPlay ? t('desk.listen') : t('desk.open'))));
        go.addEventListener('click', () => { if (canPlay) window.__kaonaHeroPlayItem(it); else open(); });
        acts.append(go);
        if (canPlay && it.route) {
            const see = document.createElement('button');
            see.type = 'button';
            see.className = 'btn desk-hero__see';
            see.textContent = t('desk.seeTracks');
            see.addEventListener('click', open);
            acts.append(see);
        }
        txt.append(k, h1, p, acts);
        const art = document.createElement('div');
        art.className = 'desk-hero__art desk-hero__art--empty';
        // The picture opens the list, as « Voir les titres » (Lucas, 17 Nov.).
        if (it.route) {
            art.setAttribute('role', 'link');
            art.tabIndex = 0;
            art.title = t('desk.seeTracks');
            art.style.cursor = 'pointer';
            art.addEventListener('click', open);
            art.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
        }
        slide.append(txt, art);
        return slide;
    });
    track.append(...slides);
    hero.append(track);
    // Each poster's four covers, asked when it comes (and the next one), once.
    const asked = new Set();
    const coversFor = (i) => {
        if (asked.has(i) || !items[i] || typeof items[i].loadCovers !== 'function') return;
        asked.add(i);
        Promise.resolve().then(() => items[i].loadCovers()).then((list) => {
            const urls = (Array.isArray(list) ? list : []).map((c) => (typeof c === 'string' ? c : c && (c.src || c.url || c.cover))).filter(Boolean);
            if (!urls.length || !hero.isConnected) return;
            const grid = document.createElement('div');
            // Fewer than four covers: the first, whole (Lucas, 17 Nov.: « Tes soirées » had none).
            grid.className = 'desk-hero__grid' + (urls.length < 4 ? ' desk-hero__grid--one' : '');
            if (urls.length < 4) urls.length = 1;
            for (const c of urls.slice(0, 4)) {
                const im = document.createElement('img');
                im.alt = '';
                im.decoding = 'async';
                im.src = c;
                grid.appendChild(im);
            }
            const art = slides[i].querySelector('.desk-hero__art');
            art.classList.remove('desk-hero__art--empty');
            art.replaceChildren(grid);
        }).catch(() => { asked.delete(i); });
    };
    let at = 0;
    const dots = document.createElement('div');
    dots.className = 'desk-hero__dots';
    // The posters out of view are hidden once the slide is over (Lucas, 8 Dec.: a thin light line at the left of the
    // poster). The poster's width is rarely a whole number of device pixels (a grid column, a display at 125 %): the
    // previous poster's last column, its lightest colour, bled into the first pixel. Shown again while one slides.
    let offTimer = 0;
    const show = (i) => {
        at = (i + slides.length) % slides.length;
        clearTimeout(offTimer);
        for (const s of slides) s.classList.remove('is-off');
        offTimer = setTimeout(() => slides.forEach((s, k) => s.classList.toggle('is-off', k !== at)), still ? 0 : 650);
        track.style.transform = 'translateX(' + (-100 * at) + '%)';
        slides.forEach((s, k) => { if (k === at) s.removeAttribute('aria-hidden'); else s.setAttribute('aria-hidden', 'true'); s.inert = k !== at; });
        [...dots.children].forEach((d, k) => { d.classList.toggle('is-on', k === at); d.setAttribute('aria-current', k === at ? 'true' : 'false'); });
        coversFor(at);
        coversFor((at + 1) % slides.length);
    };
    if (slides.length > 1) {
        items.forEach((it, i) => {
            const d = document.createElement('button');
            d.type = 'button';
            d.className = 'desk-hero__dot';
            d.setAttribute('aria-label', it.title || String(i + 1));
            d.addEventListener('click', () => { show(i); restart(); });
            dots.appendChild(d);
        });
        const arrow = (dir) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'desk-hero__arrow desk-hero__arrow--' + (dir < 0 ? 'prev' : 'next');
            b.setAttribute('aria-label', dir < 0 ? t('common.previous') : t('common.next'));
            b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="' + (dir < 0 ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7') + '"/></svg>';
            b.addEventListener('click', () => { show(at + dir); restart(); });
            return b;
        };
        hero.append(arrow(-1), arrow(1), dots);
        // A swipe with the mouse (or a finger): fifty pixels sideways change the poster; the click
        // that ends it does not press a button.
        let x0 = null;
        let swiped = false;
        hero.addEventListener('pointerdown', (e) => { if (e.button === 0) { x0 = e.clientX; swiped = false; } });
        hero.addEventListener('pointerup', (e) => {
            if (x0 === null) return;
            const dx = e.clientX - x0;
            x0 = null;
            if (Math.abs(dx) > 50) { swiped = true; show(at + (dx < 0 ? 1 : -1)); restart(); }
        });
        hero.addEventListener('click', (e) => { if (swiped) { e.stopPropagation(); e.preventDefault(); swiped = false; } }, true);
        // The trackpad's sideways move: one poster per gesture.
        let wheelSum = 0;
        let wheelLock = 0;
        hero.addEventListener('wheel', (e) => {
            if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
            e.preventDefault();
            if (Date.now() < wheelLock) return;
            wheelSum += e.deltaX;
            if (Math.abs(wheelSum) > 60) { show(at + (wheelSum > 0 ? 1 : -1)); restart(); wheelSum = 0; wheelLock = Date.now() + 550; }
        }, { passive: false });
    }
    let timer = null;
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    function restart() {
        clearInterval(timer);
        if (still || slides.length < 2) return;
        timer = setInterval(() => {
            if (!hero.isConnected) { clearInterval(timer); return; }
            if (document.hidden || hero.matches(':hover') || hero.contains(document.activeElement) || !hero.offsetParent) return;
            show(at + 1);
        }, HERO_EVERY_MS);
    }
    page.insertBefore(hero, page.firstChild);
    show(0);
    restart();
    page.querySelectorAll('.grid--row').forEach(sideScroll);
}

function fillHeroGrid(hero) {
    const artBox = hero.querySelector('.desk-hero__art');
    if (!artBox) return;
    heroCovers().then((covers) => {
        if (!hero.isConnected || covers.length < 4 || hero.querySelector('.desk-hero__grid')) return;
        const grid = document.createElement('div');
        grid.className = 'desk-hero__grid';
        for (const c of covers.slice(0, 4)) {
            const im = document.createElement('img');
            im.alt = '';
            im.decoding = 'async';
            im.src = c;
            grid.appendChild(im);
        }
        artBox.replaceChildren(grid);
        hero.style.setProperty('--desk-hero-img', 'url("' + String(covers[0]).replace(/"/g, '%22') + '")');
    }).catch(() => {});
}

// « Mix du jour »'s four covers (Lucas, 16 Nov.: « un grid de 4 pochettes qui font partie du mix du jour »),
// from views.js (viewHome gives the way); asked once, then kept ten minutes: Home is drawn again often.
let heroCache = null;
function heroCovers() {
    const load = typeof window.__kaonaHeroCovers === 'function' ? window.__kaonaHeroCovers : null;
    if (!load) return Promise.resolve([]);
    // Four found: kept ten minutes; fewer (the mix not made yet): asked again after thirty seconds.
    if (heroCache && Date.now() - heroCache.at < (heroCache.full ? 600000 : 30000)) return heroCache.p;
    const p = Promise.resolve().then(load).then((list) => (Array.isArray(list) ? list.map((c) => (typeof c === 'string' ? c : c && (c.src || c.url || c.cover))).filter(Boolean) : []));
    const entry = { at: Date.now(), p, full: false };
    heroCache = entry;
    p.then((l) => { entry.full = l.length >= 4; }, () => {});
    return p;
}

// The tiles beside the poster scroll sideways (Lucas, 16 Nov.): the mouse wheel moves them while they can
// go further that way, then the page as usual.
function sideScroll(el) {
    if (!el || el.dataset.sideScroll) return;
    el.dataset.sideScroll = '1';
    el.addEventListener('wheel', (e) => {
        if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
        const max = el.scrollWidth - el.clientWidth;
        if (max <= 1) return;
        const d = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
        if ((d > 0 && el.scrollLeft >= max - 1) || (d < 0 && el.scrollLeft <= 0)) return;
        e.preventDefault();
        el.scrollLeft += d;
    }, { passive: false });
}

/** At start (app.js): the layout on the page, the poster on Home, the panels that close. */
export function setupDeskLayout(platform) {
    if (!deskLayoutApplies(platform)) return false;
    document.documentElement.dataset.deskLayout = deskLayout();
    document.addEventListener('click', (e) => {
        // A folder of the playlists' panel: it stays open (the button clicked may be gone, redrawn).
        if (openPanel && (!e.target.isConnected || (e.target.closest && e.target.closest('.nav__folder')))) return;
        if (openPanel && !openPanel.panel.contains(e.target)) closePanel();
        else if (openPanel && e.target.closest && e.target.closest('.nav__item, .side__open-btn, button')) setTimeout(closePanel, 0);
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePanel(); });
    window.addEventListener('hashchange', closePanel);
    window.addEventListener('kaona:avatar', repaintAvatars);
    window.addEventListener('storage', (e) => { if (!e.key || e.key === 'kaona:profileAvatar') repaintAvatars(); });
    const appEl = document.getElementById('app');
    if (appEl && typeof MutationObserver === 'function') new MutationObserver(() => deskHero()).observe(appEl, { childList: true, subtree: true });
    deskHero();
    // The playlists' side bar, from the window's left edge (Lucas, 18 Nov.).
    setupPlaylistsSidebar();
    return true;
}
