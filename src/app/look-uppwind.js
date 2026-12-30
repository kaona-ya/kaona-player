// The Uppwind look's behaviours (the « Uppwind » theme of Réglages › Apparence, html[data-look="uppwind"];
// its drawing is look-uppwind.css). Each part can be switched off on its own (themes.js LOOK_PARTS,
// <html data-look-off="…">). Nothing runs with Kaona's own look, on a phone or on the TV:
//   - glow: the cover's colour on the player bar (--lk-glow-rgb, class lk-tinted), read by themes.loadCoverPalette;
//   - next: in a song's last seconds, a glass card over the bar names the one that follows;
//   - doze: the cover dozes (class lk-asleep) after two minutes in pause;
//   - ring: the playing row's number is a ring that fills with the song (--lk-p on .row.is-playing);
//   - halo: a blurred copy of each card's cover under it (--lk-art, class lk-halo), a coloured light under the
//     album's big cover (--lk-hero-rgb, class lk-hero-lit);
//   - topbar: in the computer's top-bar layouts, the search is a pill in the middle of the bar (.lk-search) and the
//     places keep their icons;
//   - the content pane is drawn by the stylesheet alone;
//   - rail: the sidebar folds into a pill of icons (html.lk-siderail, html.lk-folded, kept on the device); in the computer's
//     layout with tabs at the top, a pill of icons on the left while the playlists panel is not pinned.
// While they run, <html> has the class lk-live: the rules they feed wait for it (the setting follows the
// account to a phone, where none of this runs).
// The player's DOM is read and decorated, never rebuilt (packages/music-player is not changed here).

import { h, cssUrl } from './dom.js';
import { t, onLangChange } from './i18n.js';
import { icon } from './icons.js';
import { strictCover } from './spotify-brand.js';

export const NEXT_LEAD_S = 8;
export const DOZE_AFTER_MS = 120000;
const TICK_MS = 500;
const RAIL_KEY = 'kaona:lookRail';

/** The track that plays after the current one, from player.queue(): the user's queue first, then the context. */
export function nextTrackId(q) {
    if (!q) return '';
    const first = (q.user && q.user[0]) || (q.next && q.next[0]) || null;
    if (!first) return '';
    return String(typeof first === 'object' ? (first.id || '') : first);
}

/** Whether « Up next » shows: a song long enough, playing, in its last NEXT_LEAD_S seconds, with a next one. */
export function showsNext({ playing, time, duration, hasNext, live }) {
    if (!playing || live || !hasNext) return false;
    if (!(duration >= 30) || !(time >= 0)) return false;
    const left = duration - time;
    return left > 0.4 && left <= NEXT_LEAD_S;
}

/** Where the rail goes: beside the pages in a sidebar ('side'), as a pill beside the playlists panel when the
 *  places are tabs at the top ('panel', the computer's layouts a and b), nowhere when the sidebar is already
 *  a thin rail (layout c). */
export function railMode(deskLayout) {
    if (deskLayout === 'a' || deskLayout === 'b') return 'panel';
    if (deskLayout === 'c') return '';
    return 'side';
}

/** The parts switched off, from <html data-look-off>. */
export const offParts = (attr) => new Set(String(attr || '').split(/\s+/).filter(Boolean));

// The pill's places in the 'panel' mode (the tabs at the top have the rest).
const PANEL_PLACES = [
    { k: 'home', path: '/home', ico: 'home', label: () => t('common.home') },
    { k: 'search', path: '/search', ico: 'search', label: () => t('common.search') },
    { k: 'discover', path: '/discover', ico: 'discover', label: () => t('common.discover') },
    { k: 'liked', path: '/liked', ico: 'liked', label: () => t('common.liked') },
    { k: 'live', path: '/live', ico: 'radio', label: () => t('live.tab') },
];

export function setupUppwindLook({ bar, side = null, getPlayer, themes, platform, go = null } = {}) {
    if (typeof document === 'undefined' || !bar || !themes) return { refresh() {}, stop() {} };
    const html = document.documentElement;
    const applies = () => html.dataset.look === 'uppwind' && !html.classList.contains('is-tv') && !(platform && platform.mobile);
    let off = offParts(html.dataset.lookOff);
    const part = (p) => !off.has(p);

    let on = false;
    let timer = 0;
    let unsub = null;
    let dozeTimer = 0;
    let lastTrack = '';
    let lastCover = '';
    let nextShownFor = '';
    let card = null;

    function ensureCard() {
        if (card && bar.contains(card)) return card;
        card = h('div', { class: 'lk-next', 'aria-hidden': 'true' },
            h('img', { class: 'lk-next__art', alt: '', decoding: 'async' }),
            h('span', { class: 'lk-next__txt' }, h('span', { class: 'lk-next__k' }), h('span', { class: 'lk-next__t' })));
        bar.append(card);
        return card;
    }

    function hideCard() {
        if (card) card.classList.remove('is-on');
    }

    function showCard(track) {
        const el = ensureCard();
        const img = el.querySelector('.lk-next__art');
        if (track.cover) { img.src = track.cover; img.hidden = false; } else { img.removeAttribute('src'); img.hidden = true; }
        el.querySelector('.lk-next__k').textContent = t('look.next');
        const title = el.querySelector('.lk-next__t');
        title.replaceChildren(String(track.title || ''), track.artist ? h('small', null, ' - ' + track.artist) : '');
        el.classList.add('is-on');
    }

    async function tint(cover) {
        if (cover === lastCover) return;
        lastCover = cover;
        if (!cover) { bar.classList.remove('lk-tinted'); return; }
        const pal = await themes.loadCoverPalette(cover).catch(() => null);
        if (!on || cover !== lastCover) return;
        if (pal && pal[0]) {
            bar.style.setProperty('--lk-glow-rgb', pal[0].join(', '));
            bar.classList.add('lk-tinted');
        } else bar.classList.remove('lk-tinted');
    }

    function doze(playing) {
        if (playing) {
            clearTimeout(dozeTimer);
            dozeTimer = 0;
            bar.classList.remove('lk-asleep');
        } else if (!dozeTimer && !bar.classList.contains('lk-asleep')) {
            dozeTimer = setTimeout(() => { dozeTimer = 0; if (on) bar.classList.add('lk-asleep'); }, DOZE_AFTER_MS);
        }
    }

    function tick() {
        const player = getPlayer && getPlayer();
        if (!on || !player || typeof player.state !== 'function') return;
        let st;
        try { st = player.state(); } catch { return; }
        const track = st.trackData || null;
        const id = st.track || '';
        if (id !== lastTrack) { lastTrack = id; nextShownFor = ''; hideCard(); }
        if (part('glow')) tint((track && track.cover) || '');
        if (part('doze')) doze(!!st.playing);

        const duration = +st.duration || 0;
        const time = +st.time || 0;
        const live = st.source === 'radio';
        if (part('ring')) {
            const p = duration > 0 && !live ? Math.max(0, Math.min(1, time / duration)) : 0;
            for (const row of document.querySelectorAll('.row.is-playing')) row.style.setProperty('--lk-p', p.toFixed(3));
        }

        if (!part('next')) return;
        let nextId = '';
        try { nextId = typeof player.queue === 'function' ? nextTrackId(player.queue()) : ''; } catch { nextId = ''; }
        if (showsNext({ playing: !!st.playing, time, duration, hasNext: !!nextId && st.repeat !== 'one', live })) {
            if (nextShownFor !== id + '>' + nextId) {
                const next = typeof player.getTrack === 'function' ? player.getTrack(nextId) : null;
                if (next && next.title) { nextShownFor = id + '>' + nextId; showCard(next); }
            }
        } else if (nextShownFor) { nextShownFor = ''; hideCard(); }
    }

    // ── The halo of the covers ────────────────────────────────────────────────────────────────────
    function haloOf(img) {
        if (!on || !part('halo') || !img || img.tagName !== 'IMG' || !img.currentSrc || strictCover(img.currentSrc)) return;
        if (img.classList.contains('card__art')) {
            const c = img.closest('.card');
            if (!c || c.classList.contains('card--artist') || c.classList.contains('card--video')) return;
            c.style.setProperty('--lk-art', cssUrl(img.currentSrc));
            c.classList.add('lk-halo');
        } else if (img.classList.contains('hero__art') && !img.classList.contains('hero__art--round') && !img.closest('.page--artist, .artist-banner')) {
            // (an artist's page has its own light around the photo)
            const src = img.currentSrc;
            themes.loadCoverPalette(src).then((pal) => {
                if (!on || !part('halo') || img.currentSrc !== src || !pal || !pal[0]) return;
                img.style.setProperty('--lk-hero-rgb', pal[0].join(', '));
                img.classList.add('lk-hero-lit');
            }).catch(() => {});
        }
    }
    const onImgLoad = (e) => haloOf(e.target);
    function haloStart() {
        document.addEventListener('load', onImgLoad, true);
        for (const img of document.querySelectorAll('img.card__art, img.hero__art')) if (img.complete) haloOf(img);
    }
    function haloStop() {
        document.removeEventListener('load', onImgLoad, true);
        for (const c of document.querySelectorAll('.lk-halo')) { c.classList.remove('lk-halo'); c.style.removeProperty('--lk-art'); }
        for (const img of document.querySelectorAll('.lk-hero-lit')) { img.classList.remove('lk-hero-lit'); img.style.removeProperty('--lk-hero-rgb'); }
    }

    // ── The rail ──────────────────────────────────────────────────────────────────────────────────
    let foldBtn = null;
    let sideWatch = null;
    let pill = null;
    let offLang = null;
    const calm = () => (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
        || html.classList.contains('kaona-calm') || html.classList.contains('kaona-lite') || html.dataset.perf === 'low';
    const keptFolded = () => { try { return localStorage.getItem(RAIL_KEY) !== 'open'; } catch { return true; } };

    function paintFoldBtn() {
        if (!foldBtn) return;
        const folded = html.classList.contains('lk-folded');
        const label = folded ? t('look.rail.open') : t('look.rail.fold');
        foldBtn.title = label;
        foldBtn.setAttribute('aria-label', label);
        foldBtn.setAttribute('aria-expanded', folded ? 'false' : 'true');
        foldBtn.replaceChildren(icon(folded ? 'sidebarOpen' : 'sidebarClose', { size: 20 }));
    }

    // The sidebar is drawn again on every change (app.js renderSidebar): the button is put back each time.
    function placeFoldBtn() {
        if (!side || !foldBtn || foldBtn.parentNode === side) return;
        side.prepend(foldBtn);
    }

    function fold(folded) {
        const before = side && !calm() && typeof side.animate === 'function' ? side.getBoundingClientRect() : null;
        html.classList.toggle('lk-folded', folded);
        try { if (folded) localStorage.removeItem(RAIL_KEY); else localStorage.setItem(RAIL_KEY, 'open'); } catch { /* private mode */ }
        paintFoldBtn();
        if (!before || !before.width) return;
        const after = side.getBoundingClientRect();
        if (!folded) {
            // The sidebar opens out of the pill: its cut starts at the pill's outline, its rows come right after.
            const cut = `inset(0px ${Math.max(0, after.width - before.width).toFixed(1)}px ${Math.max(0, after.height - before.height).toFixed(1)}px 0px round 32px)`;
            side.animate([{ clipPath: cut }, { clipPath: 'inset(0px 0px 0px 0px round 28px)' }], { duration: 420, easing: 'cubic-bezier(.32,.72,0,1)' });
            for (const c of side.children) if (c !== foldBtn) c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: 160, easing: 'ease-out', fill: 'backwards' });
        } else {
            side.animate([{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'ease-out' });
        }
    }

    function sideRailStart() {
        html.classList.add('lk-siderail');
        html.classList.toggle('lk-folded', keptFolded());
        foldBtn = h('button', { type: 'button', class: 'lk-fold', onclick: () => fold(!html.classList.contains('lk-folded')) });
        paintFoldBtn();
        placeFoldBtn();
        if (side && typeof MutationObserver === 'function') {
            sideWatch = new MutationObserver(placeFoldBtn);
            sideWatch.observe(side, { childList: true });
        }
    }

    function paintPill() {
        if (!pill) return;
        const path = (location.hash || '').replace(/^#/, '').split('?')[0] || '/home';
        for (const b of pill.querySelectorAll('[data-path]')) {
            const p = b.dataset.path;
            if (path === p || path.startsWith(p + '/')) b.setAttribute('aria-current', 'page');
            else b.removeAttribute('aria-current');
        }
    }

    function labelPill() {
        if (!pill) return;
        pill.setAttribute('aria-label', t('look.rail.label'));
        const lib = pill.querySelector('.lk-rail__b--lib');
        if (lib) { lib.title = t('plpanel.show'); lib.setAttribute('aria-label', lib.title); }
        for (const b of pill.querySelectorAll('[data-path]')) {
            const place = PANEL_PLACES.find((x) => x.path === b.dataset.path);
            if (place) { b.title = place.label(); b.setAttribute('aria-label', b.title); }
        }
    }

    function panelRailStart() {
        html.classList.add('lk-rail-panel');
        pill = h('nav', { class: 'lk-rail' },
            // The playlists panel's own tab (playlists-sidebar.js) shows it and pins it: the pill asks it the same.
            h('button', { type: 'button', class: 'lk-rail__b lk-rail__b--lib', onclick: () => { const tab = document.querySelector('.plpanel-tab'); if (tab) tab.click(); } }, icon('sidebarOpen', { size: 20 })),
            ...PANEL_PLACES.map((place) => h('button', { type: 'button', class: 'lk-rail__b', dataset: { path: place.path }, onclick: () => (go ? go(place.path) : (location.hash = '#' + place.path)) }, icon(place.ico, { size: 20 }))));
        labelPill();
        paintPill();
        document.body.append(pill);
        window.addEventListener('hashchange', paintPill);
    }

    function railStart() {
        const mode = railMode(html.dataset.deskLayout || '');
        if (mode === 'side' && side) sideRailStart();
        else if (mode === 'panel') panelRailStart();
        if (mode) offLang = onLangChange(() => { paintFoldBtn(); labelPill(); });
    }

    function railStop() {
        html.classList.remove('lk-siderail', 'lk-folded', 'lk-rail-panel');
        if (sideWatch) { sideWatch.disconnect(); sideWatch = null; }
        if (foldBtn) { foldBtn.remove(); foldBtn = null; }
        if (pill) { pill.remove(); pill = null; window.removeEventListener('hashchange', paintPill); }
        if (typeof offLang === 'function') offLang();
        offLang = null;
    }

    // ── The search pill of the top bar ────────────────────────────────────────────────────────────
    let searchBtn = null;
    let searchWatch = null;
    let offSearchLang = null;
    const topBarLayout = () => ['a', 'b'].includes(html.dataset.deskLayout || '');

    function paintSearch() {
        if (!searchBtn) return;
        const path = (location.hash || '').replace(/^#/, '').split('?')[0];
        if (path === '/search' || path.startsWith('/search/')) searchBtn.setAttribute('aria-current', 'page');
        else searchBtn.removeAttribute('aria-current');
        const label = t('common.search');
        searchBtn.title = label;
        searchBtn.setAttribute('aria-label', label);
        const txt = searchBtn.querySelector('.lk-search__t');
        if (txt) txt.textContent = label;
    }

    // The bar is drawn again on every change (app.js renderSidebar): the pill is put back each time, and the places'
    // names kept as tooltips for the icons that do not show them.
    function placeSearch() {
        if (!side || !searchBtn) return;
        if (searchBtn.parentNode !== side) side.append(searchBtn);
        for (const b of side.querySelectorAll(':scope > .nav > .nav__item[data-path]')) {
            const label = b.querySelector('.nav__label');
            if (label && !b.title) b.title = label.textContent || '';
        }
    }

    function searchStart() {
        if (!side || !topBarLayout()) return;
        searchBtn = h('button', { type: 'button', class: 'lk-search', onclick: () => (go ? go('/search') : (location.hash = '#/search')) },
            icon('search', { size: 18 }), h('span', { class: 'lk-search__t' }, ''));
        paintSearch();
        placeSearch();
        window.addEventListener('hashchange', paintSearch);
        if (typeof MutationObserver === 'function') {
            searchWatch = new MutationObserver(placeSearch);
            searchWatch.observe(side, { childList: true });
        }
        offSearchLang = onLangChange(paintSearch);
        // The places changed width: the bar fits its tabs again (desk-layout.js listens to the window).
        window.dispatchEvent(new Event('resize'));
    }

    function searchStop() {
        if (!searchBtn) return;
        window.removeEventListener('hashchange', paintSearch);
        if (searchWatch) { searchWatch.disconnect(); searchWatch = null; }
        if (typeof offSearchLang === 'function') offSearchLang();
        offSearchLang = null;
        searchBtn.remove();
        searchBtn = null;
        if (side) for (const b of side.querySelectorAll(':scope > .nav > .nav__item[data-path][title]')) b.removeAttribute('title');
        window.dispatchEvent(new Event('resize'));
    }

    function start() {
        if (on) return;
        on = true;
        off = offParts(html.dataset.lookOff);
        html.classList.add('lk-live');
        const player = getPlayer && getPlayer();
        if (player && typeof player.on === 'function') unsub = player.on(() => tick());
        timer = setInterval(tick, TICK_MS);
        if (part('halo')) haloStart();
        if (part('rail')) railStart();
        if (part('topbar')) searchStart();
        tick();
    }

    function stop() {
        if (!on) return;
        on = false;
        html.classList.remove('lk-live');
        clearInterval(timer);
        timer = 0;
        clearTimeout(dozeTimer);
        dozeTimer = 0;
        if (unsub) { try { unsub(); } catch { /* gone */ } unsub = null; }
        bar.classList.remove('lk-tinted', 'lk-asleep');
        bar.style.removeProperty('--lk-glow-rgb');
        hideCard();
        for (const row of document.querySelectorAll('.row[style*="--lk-p"]')) row.style.removeProperty('--lk-p');
        haloStop();
        railStop();
        searchStop();
        lastTrack = '';
        lastCover = '';
        nextShownFor = '';
    }

    // A part ticked or not while the look runs: everything starts again with the new set.
    let lastOff = html.dataset.lookOff || '';
    const sync = () => {
        const nowOff = html.dataset.lookOff || '';
        if (!applies()) { stop(); lastOff = nowOff; return; }
        if (on && nowOff !== lastOff) stop();
        lastOff = nowOff;
        start();
    };
    const offTheme = typeof themes.onChange === 'function' ? themes.onChange(sync) : null;
    // The look is read from <html> (themes.js sets it when its settings load): watch it there too.
    const watch = new MutationObserver(sync);
    watch.observe(html, { attributes: true, attributeFilter: ['data-look', 'data-look-off', 'class'] });
    sync();

    return {
        /** The player is attached after the app: listen to it from then on. */
        refresh() { if (on) { stop(); start(); } else sync(); },
        stop() { stop(); watch.disconnect(); if (offTheme) offTheme(); },
    };
}
