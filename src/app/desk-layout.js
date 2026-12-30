// The music side on a computer, inside Kaolu Player: the navigation as a bar at the top, like Kaona Video's, and Home
// opens on a carousel of the day's mixes. One layout for everyone (`data-desk-layout='a'`).
// Only in Kaolu Player's Music frame on a computer: Kaona Music alone keeps
// its side bar. The bar is the side bar's own buttons, moved: what they do
// stays app.js's. Styles: theme.css, « Kaolu Player's layouts on a computer ».

import { icon as lineIcon } from './icons.js';
import { t } from './i18n.js';
import { mixArt, coverUrls, onMixesMade } from './mix-art.js';
import { setupPlaylistsSidebar, syncPlaylistsSidebar } from './playlists-sidebar.js';
import { sheetBrand, sheetUnderline, sheetSearch, playerShell, hiddenMenus, setHiddenMenus } from '../../player/sheet-bar.js';
import { PLAYER_NAME } from './app-switch.js';


/** Inside Kaolu Player, on a computer (frame-boot.js sets data-in-player before this page's module). */
export function deskLayoutApplies(platform) {
    if (typeof document === 'undefined' || !document.documentElement) return false;
    const html = document.documentElement;
    return html.dataset.inPlayer === '1' && !html.classList.contains('is-tv') && !!(platform && platform.desktop && !platform.mobile);
}

/** The sheet has one layout, the bar at the top: a choice kept by an earlier version is not read. */
export const deskLayout = () => 'a';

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

// The avatar of the Kaolu Account (settings-sync.js keeps it); each profile button drawn repaints on a change.
const avatarPainters = new Set();
function profileAvatar() {
    try { return localStorage.getItem('kaona:profileAvatar') || ''; } catch { return ''; }
}
function repaintAvatars() {
    for (const p of [...avatarPainters]) {
        try { p(); } catch { avatarPainters.delete(p); }
    }
}

// The profile at the right end of the bar, as Kaona Video's: the initial of the Kaolu Account in a round of
// the accent, or a figure without one. It opens Général, where Kaolu Player keeps the account and the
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
    // The letter (or a figure), and over it the avatar chosen on Kaolu Suite once the account gave it (Lucas, 16 Nov.).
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
    // A click opens his Kaolu Player profile (Lucas, 17 Nov.: « ça n'ouvre pas les paramètres, mais ça ouvre son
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

// ----- A window too narrow for every tab: the last ones fold into « Plus » -----
/**
 * Which tabs go into « Plus » (their indices, in order): none when every tab fits without « Plus »; else from the
 * last one, never one of `keep`, until the tabs, the gaps and « Plus » (`plus` wide, after the last tab) fit in
 * `room`. A tab of no width (a hidden title) takes no gap. Pure.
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

let deskBar = null; // { side, nav, more, moreBtn, tabs }: the bar drawn last
let fitQueued = false;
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

/** What the bar keeps between its last tab and the round buttons. */
const TABS_GAP = 16;

// The bar's own parts, kept from one drawing to the next (sheet-bar.js): the line under the page shown, the search.
let underline = null;
let search = null;

/** The tabs that fit before the round buttons; the others in « Plus »; the line under the page shown. */
function fitDeskTabs() {
    const b = deskBar;
    if (!b || !b.side.isConnected || !b.nav.isConnected) return;
    const { side, nav, more, moreBtn, tabs } = b;
    // Back on the bar first, all of them, each in its own place, measured as they are.
    for (const el of tabs) nav.insertBefore(el, moreBtn);
    const right = side.querySelector(':scope > .desk-right');
    moreBtn.hidden = false; // measured with its width
    if (right) {
        const nr = nav.getBoundingClientRect();
        const rr = right.getBoundingClientRect();
        if (rr.width > 0 && nr.width > 0) {
            const gap = parseFloat(getComputedStyle(nav).columnGap) || 0;
            const widths = tabs.map((el) => el.getBoundingClientRect().width);
            const keep = tabs.map((el, i) => (i === 0 || el.classList.contains('is-active') ? i : -1)).filter((i) => i >= 0);
            // The room from the bar's first tab: to the right of it, to the left in a language written from right to
            // left; less what the search still has to widen.
            const rtl = getComputedStyle(nav).direction === 'rtl';
            const room = (rtl ? nr.right - rr.right : rr.left - nr.left) - TABS_GAP - (search ? search.growth() : 0);
            const out = pickFolds({ widths, gap, room, plus: moreBtn.getBoundingClientRect().width, keep });
            if (out.length) more.prepend(...out.map((i) => tabs[i]));
        }
    }
    moreBtn.hidden = !more.children.length;
    underline.place(nav, nav.querySelector(':scope > .nav__item.is-active'));
}

const onSearchPage = () => /^#\/search(?:[/?]|$)/.test(location.hash);
// The page the search was opened from: « Fermer la recherche » goes back to it.
let beforeSearch = '#/home';
/** The page's own field (views.js viewSearch): the bar's words go through it, its results are the page's. */
function sendSearch(text) {
    const field = document.querySelector('.page--search .search');
    if (!field) return false;
    if (field.value !== text) { field.value = text; field.dispatchEvent(new Event('input')); }
    return true;
}
function barSearch() {
    if (search) return search;
    search = sheetSearch({
        label: () => t('common.search'),
        closeLabel: () => t('desk.closeSearch'),
        placeholder: () => t('desk.searchHint'),
        onOpen: () => { if (!onSearchPage()) location.hash = '#/search'; },
        onType: (text, enter) => {
            if (!onSearchPage()) { location.hash = '#/search'; return; }
            sendSearch(text);
            const field = document.querySelector('.page--search .search');
            if (enter && field) field.dispatchEvent(new Event('change'));
        },
        onClose: () => { if (onSearchPage()) location.hash = beforeSearch; },
        onResize: scheduleFit,
    });
    // The page's field just drawn: it takes the words typed meanwhile, or gives its own (an address with a search in it,
    // a recent search clicked, a filter added).
    const meet = () => {
        const field = onSearchPage() && document.querySelector('.page--search .search');
        if (!field || field.dataset.bar) return;
        field.dataset.bar = '1';
        if (search.value() && !field.value) sendSearch(search.value()); else search.sync(field.value);
        field.addEventListener('input', () => search.sync(field.value));
    };
    new MutationObserver(meet).observe(document.getElementById('app') || document.body, { childList: true, subtree: true });
    window.addEventListener('hashchange', (e) => {
        const on = onSearchPage();
        if (on && e.oldURL && !/#\/search(?:[/?]|$)/.test(e.oldURL)) beforeSearch = new URL(e.oldURL).hash || '#/home';
        if (on !== search.isOpen()) search.page(on, { focus: on }); else search.page(on);
    });
    if (onSearchPage()) search.page(true);
    return search;
}

/** The shortcut of the search (/ and ⌘F), its page on screen. */
export function focusBarSearch() {
    const s = barSearch();
    s.page(true, { focus: true });
    s.input.select();
}

// The bar's menus, first to last (null: Playlists).
const TABS = ['/home', '/discover', null, '/albums', '/digging', '/live', '/upcoming', '/tracks'];
// Pages that keep their address and leave the bar: the search is a button, the others are in the profile.
const NOT_TABS = ['/search', '/artists', '/recent', '/stats', '/hub'];
/** « Playlists » is lit on their page and on one of them. */
const onPlaylists = () => /^#\/(?:library|playlist|server-playlist|liked)(?:[/?]|$)/.test(location.hash);

function hideTabOnRightClick(el, id, label) {
    el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        // Accueil stays: there is always a way home.
        if (id === '/home') return;
        import('./mobile.js').then(({ openActionSheet }) => openActionSheet({
            title: label, sub: t('desk.hideMenuSub'), className: 'asheet--plmenu', at: { x: e.clientX, y: e.clientY },
            items: [{ iconHtml: EYE_OFF, label: t('desk.hideMenu'), onclick: () => setHiddenMenus('music', [...hiddenMenus('music'), id]) }],
        })).catch(() => {});
    });
}
const EYE_OFF = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 6.2A9.9 9.9 0 0 1 12 6c5 0 8.5 4.5 9.5 6a17 17 0 0 1-2.6 3.2M6.6 7.6A16.6 16.6 0 0 0 2.5 12c1 1.5 4.5 6 9.5 6a9.6 9.6 0 0 0 4.1-.9"/><path d="M9.9 10a3 3 0 0 0 4.1 4.1"/></svg>';

/** The player's bar on the sheet: the heart right after « Suivant », before the title. The bar is drawn by the player. */
export function heartByTitle(bar) {
    if (!bar || !topBar()) return;
    const place = () => {
        const heart = bar.querySelector('.mu-np__acts > [data-mu="like-current"]');
        const txt = heart && bar.querySelector('.mu-np > .mu-np__txt');
        if (txt) txt.before(heart);
    };
    place();
    new MutationObserver(place).observe(bar, { childList: true, subtree: true });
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

    // The bar at the top: the name and its menu, the tabs, then the round buttons. The rail (c) keeps every entry,
    // its icons only.
    if (topBar()) {
        const brand = side.querySelector(':scope > .brand');
        if (brand) brand.replaceWith(sheetBrand({ name: PLAYER_NAME, mode: 'music' }));
        for (const path of NOT_TABS) { const el = item(path); if (el) el.remove(); }
        // The files on this computer and the downloads: « Local » on the bar, the page keeps its title.
        const rename = (path, word) => {
            const el = item(path);
            const span = el && el.querySelector('.nav__label');
            if (span) { span.textContent = word; el.setAttribute('aria-label', word); }
        };
        rename('/tracks', t('desk.local'));
        // Shorter on the bar, and « Radios » is the playlists' folder.
        rename('/live', t('desk.live'));
        rename('/upcoming', t('desk.upcoming'));
        // Playlists: their page (they are in the bar on the left too).
        if (plBtn) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'nav__item' + (onPlaylists() ? ' is-active' : '');
            const span = document.createElement('span');
            span.className = 'nav__label';
            span.textContent = t('common.playlists');
            btn.append(span);
            btn.addEventListener('click', () => { location.hash = '#/library?f=playlists'; });
            plBtn = btn;
        }
        const off = new Set(hiddenMenus('music'));
        const shown = [];
        for (const path of TABS) {
            const el = path ? item(path) : plBtn;
            if (!el) continue;
            if (path !== '/home' && off.has(path || 'playlists')) { el.remove(); continue; }
            el.removeAttribute('title');
            hideTabOnRightClick(el, path || 'playlists', el.textContent);
            shown.push(el);
        }
        const more = document.createElement('div');
        more.className = 'desk-menu desk-menu--more';
        for (const el of [...nav.children]) if (!shown.includes(el) && !el.classList.contains('nav__title')) more.appendChild(el);
        nav.append(...shown);
        const open = side.querySelector(':scope > .side__open-btn');
        if (open) open.remove();
        // « Plus » is always made: a narrow window folds tabs into it (fitDeskTabs); it shows only with something in it.
        const moreBtn = panelButton(t('desk.more'), null, more, { arrow: true });
        moreBtn.hidden = !more.children.length;
        nav.appendChild(moreBtn);
        side.appendChild(more);
        deskBar = { side, nav, more, moreBtn, tabs: shown };
        // At the right: the search, notifications, messages, friends, settings, the profile, all the same round button.
        const right = document.createElement('div');
        right.className = 'desk-right';
        side.appendChild(right);
        barSearch().mount(right);
        search.relabel();
        for (const part of [window.__kaonaBell, window.__kaonaInbox, window.__kaonaFriends]) if (part && typeof part.button === 'function') right.appendChild(part.button());
        const foot = side.querySelector(':scope > .side__foot');
        if (foot) right.appendChild(foot);
        right.appendChild(deskAvatar(side));
        // What is empty on the bar moves the window.
        for (const el of [side, nav, right]) el.setAttribute('data-tauri-drag-region', '');
        if (!underline) underline = sheetUnderline();
        watchDeskBar(side);
        // At once: the line and the tabs are in place in the very frame that shows them.
        fitDeskTabs();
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
        if (had.dataset.mix && !had.querySelector('.mix-art__img')) fillHeroGrid(had);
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
    const heard = new Set();
    const coversFor = (i) => {
        if (asked.has(i) || !items[i] || typeof items[i].loadCovers !== 'function') return;
        asked.add(i);
        // Its mix may still be in the making: asked again when it is there (mix-art.js).
        if (!heard.has(i)) { heard.add(i); onMixesMade(slides[i], () => { asked.delete(i); coversFor(i); }); }
        Promise.resolve().then(() => items[i].loadCovers()).then((list) => {
            const urls = coverUrls(list);
            if (!urls.length || !hero.isConnected) return;
            const art = slides[i].querySelector('.desk-hero__art');
            art.classList.remove('desk-hero__art--empty');
            fillArt(art, items[i].kind, urls);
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
        track.style.transform = 'translateX(' + (getComputedStyle(track).direction === 'rtl' ? 100 : -100) * at + '%)';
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

// A mix's covers on its poster (mix-art.js), without a tile: the poster has its colour.
function fillArt(box, kind, covers) {
    const pic = mixArt(kind, covers, { cls: 'desk-hero__pic', bare: true });
    box.classList.toggle('desk-hero__art--crate', pic.classList.contains('mix-art'));
    box.replaceChildren(pic);
}

function fillHeroGrid(hero) {
    const artBox = hero.querySelector('.desk-hero__art');
    if (!artBox) return;
    heroCovers().then((covers) => {
        if (!hero.isConnected || !covers.length || hero.querySelector('.mix-art__img')) return;
        fillArt(artBox, 'mix', covers);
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
    // a and b: the sheet, bars that melt into the window and only the page laid on them (sheet.css, sheet-bar.css).
    document.documentElement.classList.toggle('k-sheet', topBar());
    // The shell's own « Musique | Vidéo » leaves: the name's menu does it here.
    const shell = playerShell();
    if (shell && typeof shell.placePill === 'function') shell.placePill();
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
