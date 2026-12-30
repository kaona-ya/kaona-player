// The playlists' side bar (Lucas, 18 Nov.: « quand je hover le côté gauche de l'application […] une sidebar
// qui affiche mes playlists […] je peux décider de la pin »). The pointer on the window's left
// edge shows it over the page; its pin keeps it shown, and then the page makes room for it (as the friends'
// panel does on the right, friends-panel.js). Its rows are those of the top bar's « Playlists » menu
// (desk-layout.js), in the same order with the same folders: a copy, each row's click handed to the menu's own.
// Its look is in theme.css (no CSS import: desk-layout.js is loaded by the tests in Node).
// A right click on one of its playlists (Lucas, 20 Nov.): that playlist's menu in light glass (Lire, Aléatoire,
// file, Modifier, Épingler, Radio, Supprimer: library-playlists-ui.js openPlaylistMenu).
// On the sheet, two sides: « Playlists » and « Radios », a glass switch at the top. The radios' side
// shows its kinds of music as folders, without the « Radios » folder around them.
// A « + » beside the « Kaona » folder's name (Lucas, 20 Nov.: the « + Nouvelle playlist » at the foot of the
// folder was not where he looked): it makes a Kaona playlist at once, as that row did (gone from this bar).
// Shown only while the pointer is on the folder's line, right after the word (21 Nov.).

import { h } from './dom.js';
import { t, onLangChange } from './i18n.js';
import { icon } from './icons.js';
import { makeNavSortable, makeFolderSortable, makeTreeSortable } from './nav-sort.js';
import { bindEdgeResize, mirrored } from './side-resize.js';
// Loaded on its own: library-playlists-ui.js brings CSS with it, and this file is also read under Node
// by the tests (desk-layout.js).
let plUi = null;
function loadPlUi() { if (!plUi && typeof document !== 'undefined') import('./library-playlists-ui.js').then((m) => { plUi = m; }).catch(() => {}); }
// Its own CSS, in a browser only (the same reason).
function loadCss() { if (typeof document !== 'undefined') import('./playlists-sidebar.css').catch(() => {}); }

const KEY = 'kaona:playlistsPanel';
const HIDE_MS = 320;

let panel = null;
let body = null;
let pinBtn = null;
let source = null; // the menu's panel (desk-layout.js), its rows the true ones
let hideTimer = 0;
let pinned = false;

const isOpen = () => !!(panel && panel.classList.contains('is-open'));

// ----- On the sheet (html.k-sheet, sheet.css): the bar is always there -----
// Its edge drags it from 176 to 320 px; under 130 px it folds into a rail of the folders' marks, and dragged back out
// it opens again. No pin, no close, no tab on the window's edge.
const SHEET_W = 'kaona:sidebarWidth';
const SHEET_RAIL = 'kaona:sidebarRail';
export const RAIL_W = 54;
const SIDE_MIN = 176;
const SIDE_MAX = 320;
const FOLD_AT = 130;
const onSheet = () => typeof document !== 'undefined' && document.documentElement.classList.contains('k-sheet');
let rail = false;
let sideW = 0; // 0: the sheet's own (sheet.css), narrower in a narrow window
/** What a width asked by the edge gives: the rail under 130 px, else a width within the bounds. Pure. */
export function sidebarAt(px) {
    return px < FOLD_AT ? { rail: true, width: 0 } : { rail: false, width: Math.max(SIDE_MIN, Math.min(SIDE_MAX, Math.round(px))) };
}
function setSide(px, { keep = false } = {}) {
    const at = sidebarAt(px);
    if (!at.rail) sideW = at.width;
    setRail(at.rail);
    if (keep) try { if (sideW) localStorage.setItem(SHEET_W, String(sideW)); localStorage.setItem(SHEET_RAIL, rail ? '1' : '0'); } catch { /* no storage */ }
}
function setRail(on) {
    const html = document.documentElement;
    const was = rail;
    rail = !!on;
    html.classList.toggle('k-rail', rail);
    if (rail) html.style.setProperty('--ks-side', RAIL_W + 'px');
    else if (sideW) html.style.setProperty('--ks-side', sideW + 'px');
    else html.style.removeProperty('--ks-side');
    if (was !== rail && body) copyRows();
}
function sheetGrip() {
    const grip = h('div', { class: 'plpanel__grip', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': t('sideResize.label') });
    onLangChange(() => grip.setAttribute('aria-label', t('sideResize.label')));
    try { sideW = Number(localStorage.getItem(SHEET_W)) || 0; rail = localStorage.getItem(SHEET_RAIL) === '1'; } catch { /* no storage */ }
    if (sideW) sideW = sidebarAt(Math.max(FOLD_AT, sideW)).width;
    bindEdgeResize(grip, {
        limits: () => ({ min: RAIL_W, max: SIDE_MAX }),
        grows: () => (mirrored() ? -1 : 1),
        apply: (w) => setSide(w),
        keep: (w) => setSide(w, { keep: true }),
        reset: () => { sideW = 0; setRail(false); try { localStorage.removeItem(SHEET_W); localStorage.removeItem(SHEET_RAIL); } catch { /* no storage */ } },
        current: () => panel.getBoundingClientRect().width,
        remember: () => {},
        activeClass: 'is-side-resizing',
        host: document.documentElement,
    });
    // From the keyboard, one step folds the bar and one step opens it (its widths in between fold it).
    grip.addEventListener('keydown', (e) => {
        const out = mirrored() ? 'ArrowLeft' : 'ArrowRight';
        const into = mirrored() ? 'ArrowRight' : 'ArrowLeft';
        const w = panel.getBoundingClientRect().width;
        if ((rail && e.key === out) || (!rail && e.key === into && w <= SIDE_MIN)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            setSide(rail ? SIDE_MIN : RAIL_W, { keep: true });
        }
    }, true);
    setRail(rail);
    return grip;
}
// ----- The two sides -----
const SHEET_SIDE = 'kaona:sidebarSide';
let side = 'playlists';
let sideTabs = null;
const radiosFold = (root) => root && root.querySelector('[data-fold-key="radios"]');
function setSideShown(next, { keep = true } = {}) {
    side = next === 'radios' ? 'radios' : 'playlists';
    if (keep) try { localStorage.setItem(SHEET_SIDE, side); } catch { /* no storage */ }
    if (body) { body.scrollTop = 0; copyRows(); }
}
function sideStrip() {
    try { side = localStorage.getItem(SHEET_SIDE) === 'radios' ? 'radios' : 'playlists'; } catch { /* no storage */ }
    const tab = (id) => h('button', { type: 'button', role: 'tab', 'data-side': id, onclick: () => { if (side !== id) setSideShown(id); } });
    sideTabs = h('div', { class: 'plpanel__tabs', role: 'tablist', 'aria-label': t('common.playlists') }, tab('playlists'), tab('radios'));
    sideTabs.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        const next = side === 'radios' ? 'playlists' : 'radios';
        const to = sideTabs.querySelector(`[data-side="${next}"]`);
        if (to.hidden) return;
        e.preventDefault();
        setSideShown(next);
        to.focus();
    });
    // The « Radios » folder's own right click (its name, hiding it), from its tab.
    sideTabs.addEventListener('contextmenu', (e) => {
        const real = e.target.closest('[data-side="radios"]') && radiosFold(source)?.querySelector('.nav__folder');
        if (!real) return;
        e.preventDefault();
        e.stopPropagation();
        real.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, button: 2 }));
    });
    return sideTabs;
}
/** The copy's rows for the side shown, and the switch's words. The radios hidden: the playlists alone, no switch. */
function layOutSides(copy) {
    if (!sideTabs) return;
    const fold = radiosFold(copy);
    const shown = fold ? side : 'playlists';
    const words = { playlists: t('common.playlists'), radios: (fold && fold.querySelector('.nav__folder .nav__label')?.textContent) || t('folder.radios') };
    for (const b of sideTabs.querySelectorAll('[data-side]')) {
        const id = b.dataset.side;
        if (b.textContent !== words[id]) b.textContent = words[id];
        b.setAttribute('aria-selected', String(id === shown));
        b.tabIndex = id === shown ? 0 : -1;
        b.classList.toggle('is-on', id === shown);
        if (id === 'radios') b.hidden = !fold;
    }
    sideTabs.classList.toggle('is-alone', !fold);
    panel.dataset.side = shown;
    if (!fold || rail || shown !== 'radios') return;
    for (const chev of fold.querySelectorAll('.nav__subfold > .nav__chev')) chev.replaceWith(icon('folder', { cls: 'nav__foldic' }));
    const add = source.querySelector('.nav__folds')?._folderAdd?.('radios');
    const group = fold.querySelector('.nav__group');
    if (add && group) group.append(h('button', { type: 'button', class: 'nav__item nav__item--sub plpanel__addone', onclick: (e) => {
        e.preventDefault();
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        add.run({ x: r.left, y: r.bottom + 6 });
    } }, icon('plus', { size: 16 }), h('span', { class: 'nav__label' }, add.label)));
}

/** On the rail, each folder shows its name beside it at once (tooltips.js) and opens the bar on itself. */
function railRows(copy) {
    for (const folder of copy.querySelectorAll('.nav__folder')) {
        const name = (folder.querySelector('.nav__label')?.textContent || '').trim();
        folder.title = name;
        folder.setAttribute('aria-label', name);
        folder.dataset.tipNow = '1';
        const real = body._pair && body._pair.get(folder);
        folder.addEventListener('click', (e) => {
            if (!rail) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            side = folder.closest('.nav__fold')?.dataset.foldKey === 'radios' ? 'radios' : 'playlists';
            try { localStorage.setItem(SHEET_SIDE, side); } catch { /* no storage */ }
            setRail(false);
            try { localStorage.setItem(SHEET_RAIL, '0'); } catch { /* no storage */ }
            if (real && real.getAttribute('aria-expanded') === 'false') real.click();
        }, true);
    }
}

// The button that shows the bar (Lucas, 28 Nov.: the edge alone was not found): a tab on the window's left edge,
// shown while the bar is away, gone while it is out (the bar has its own pin and close).
let tab = null;
// As kaona-kit.js isVideoFullscreen (not imported: this file is read under Node by the tests).
const videoFullscreen = () => { const fs = document.fullscreenElement; return !!(fs && (fs.tagName === 'VIDEO' || fs.querySelector('video'))); };
function syncTab() {
    if (!tab) return;
    const open = isOpen();
    const was = tab.classList.contains('is-away');
    tab.classList.toggle('is-away', open);
    tab.setAttribute('aria-expanded', open ? 'true' : 'false');
    tab.tabIndex = open ? -1 : 0;
    // Back on the edge: it hops once (Kaona Kit 1.2.0 bump; skipped under the kit's guards, a video in full screen).
    if (was && !open) {
        const m = globalThis.KaonaMotion;
        if (m && typeof m.bump === 'function' && !videoFullscreen()) setTimeout(() => m.bump(tab, { scale: 1.12 }), 240);
    }
}

// Set once the bar was pinned, unpinned or closed by a click (28 Nov.): the start alone writes nothing, so the
// showcase's ?plpanel=open still applies to a visitor who came before without ever touching the bar.
const CHOSEN = 'kaona:playlistsPanel:chosen';

function setPinned(on, { keep = true } = {}) {
    pinned = !!on;
    if (keep) { try { localStorage.setItem(KEY, pinned ? '1' : '0'); localStorage.setItem(CHOSEN, '1'); } catch { /* no storage */ } }
    document.documentElement.classList.toggle('has-plpanel', pinned);
    if (panel) panel.classList.toggle('is-pinned', pinned);
    if (pinBtn) {
        pinBtn.classList.toggle('is-on', pinned);
        pinBtn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
        pinBtn.title = pinned ? t('plpanel.unpin') : t('plpanel.pin');
        pinBtn.setAttribute('aria-label', pinBtn.title);
    }
    if (pinned) show(); else hideSoon();
}

function show() {
    clearTimeout(hideTimer);
    if (!panel) return;
    if (!isOpen()) copyRows();
    panel.classList.add('is-open');
    syncTab();
}

function hideSoon() {
    clearTimeout(hideTimer);
    if (pinned) return;
    hideTimer = setTimeout(() => {
        // A row held and carried past the bar's edge keeps the bar shown.
        if (body && body.querySelector('.is-sorting')) { hideSoon(); return; }
        if (!pinned && panel) { panel.classList.remove('is-open'); syncTab(); }
    }, HIDE_MS);
}

// The menu's rows, copied: a click on a copy clicks the menu's row it stands for (its route, a folder opened).
function copyRows() {
    if (!body) return;
    // Not under a row he holds (a new copy would drop it): once he lets it go.
    if (body.querySelector('.is-sorting')) { setTimeout(copyRows, 250); return; }
    // The radios' side needs their folder open: opened once, the menu is drawn again and copied.
    const folded = side === 'radios' && sideTabs && !rail && source && source.isConnected && radiosFold(source)?.querySelector('.nav__folder[aria-expanded="false"]');
    if (folded) { folded.click(); if (!folded.isConnected) return; }
    if (!source || !source.isConnected) { body.replaceChildren(h('p', { class: 'plpanel__empty' }, t('plpanel.empty'))); return; }
    const scroll = body.scrollTop;
    const copy = source.cloneNode(true);
    copy.className = 'plpanel__list';
    copy.removeAttribute('style');
    ownGradients(copy);
    const mine = [...copy.querySelectorAll('button, a')];
    const theirs = [...source.querySelectorAll('button, a')];
    const pair = new Map();
    mine.forEach((el, i) => {
        pair.set(el, theirs[i]);
        el.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const real = theirs[i];
            if (real && real.isConnected) real.click();
        });
    });
    body._pair = pair;
    // Dragged here as in the menu (Lucas, 21 Nov.): the folders and the rows of a folder, with the menu's own
    // callbacks (nav-sort.js keeps them on its boxes).
    const theirFolds = source.querySelector('.nav__folds');
    const myFolds = copy.querySelector('.nav__folds');
    if (theirFolds && myFolds && theirFolds._foldReorder) makeFolderSortable(myFolds, theirFolds._foldReorder);
    const theirGroups = [...source.querySelectorAll('.nav__group')];
    [...copy.querySelectorAll('.nav__group')].forEach((g, i) => { const real = theirGroups[i]; if (real && real._navReorder) makeNavSortable(g, real._navReorder, real._navDrop); if (real && real._tree) makeTreeSortable(g, real._tree, real._treeDrop); });
    if (rail) railRows(copy); else addKaonaPlus(copy);
    layOutSides(copy);
    body.replaceChildren(copy);
    body.scrollTop = scroll;
}

// The marks drawn with a gradient (Jellyfin's) name it by an id: a copy keeps the id, so its `url(#…)` pointed at
// the menu's own gradient, hidden with the menu, and the mark was drawn with nothing (Lucas, 21 Nov.: « l'icône
// Jellyfin est invisible dans la sidebar de playlist »). Each gradient of the copy gets an id of its own.
let gradSeq = 0;
export function ownGradients(root) {
    for (const g of root.querySelectorAll('linearGradient[id], radialGradient[id]')) {
        const old = g.id;
        const mine = old + '-p' + (++gradSeq);
        g.id = mine;
        for (const el of root.querySelectorAll('[fill], [stroke]')) {
            for (const attr of ['fill', 'stroke']) {
                const v = el.getAttribute(attr);
                if (v && v.includes('url(#' + old + ')')) el.setAttribute(attr, v.replace('url(#' + old + ')', 'url(#' + mine + ')'));
            }
        }
    }
    return root;
}

// The « + » beside a folder's name, after the rows were paired with the menu's (a row more would shift every
// pair): Kaona's makes a playlist (the foot row « + Nouvelle playlist » leaves this bar for it), the radios'
// adds a radio, Spotify's, SoundCloud's and Jellyfin's make a playlist there (Lucas, 22 Nov.; app.js folderAdd).
function addKaonaPlus(copy) {
    const add = copy.querySelector('.nav__add');
    if (add) add.remove();
    const theirFolds = source && source.querySelector('.nav__folds');
    const what = (key) => (theirFolds && typeof theirFolds._folderAdd === 'function' ? theirFolds._folderAdd(key) : null);
    for (const folder of copy.querySelectorAll('.nav__folder')) {
        const fold = folder.closest('.nav__fold');
        const key = fold && fold.dataset.foldKey;
        const isKaona = !!folder.querySelector('.nav__mark--orb');
        const it = key ? what(key) : null;
        if (!it && !isKaona) continue;
        const label = it ? it.label : t('common.newPlaylist');
        const plus = h('button', { type: 'button', class: 'plpanel__plus', title: label, 'aria-label': label,
            onclick: (e) => {
                e.preventDefault();
                e.stopPropagation();
                clearTimeout(hideTimer);
                const r = plus.getBoundingClientRect();
                if (it) it.run({ x: r.left, y: r.bottom + 6 }); else newKaonaPlaylist();
            } }, icon('plus', { size: 15 }));
        // The folder's button keeps to its name, the « + » right after it; the rest of the line still opens or
        // folds the folder.
        const row = h('div', { class: 'plpanel__frow', onclick: (e) => { if (e.target === row) folder.click(); } });
        folder.replaceWith(row);
        row.append(folder, plus);
    }
}

// The menu's own « + Nouvelle playlist » when the folder is open; folded, the same steps here (app.js newPlaylist).
async function newKaonaPlaylist() {
    clearTimeout(hideTimer);
    const real = source && source.querySelector('.nav__add');
    if (real && real.isConnected) { real.click(); return; }
    const shell = plUi && plUi.playlistShell();
    if (!shell || !shell.library) return;
    const { promptSheet } = await import('./views.js');
    const name = await promptSheet(t('common.newPlaylist'), '', { placeholder: t('app.newPlaylist.placeholder'), ok: t('app.newPlaylist.create') });
    if (!name) return;
    try {
        const p = await shell.library.createPlaylist(name);
        shell.go('/playlist/' + encodeURIComponent(p.id));
    } catch (e) { if (shell.toast) shell.toast(e.message || String(e)); }
}

// « Monter » in a playlist's right click (Lucas, 22 Nov.: « soit je move up juste au-dessus, soit je move up en
// haut du dossier, soit je move up tout à fait en haut de la sidebar »): what each one does with the order of its
// folder (the callbacks nav-sort.js keeps on the boxes). The top of the bar: first of its folder, and its folder
// first of all. Null when the playlist does not move (« Titres likés », a source's pinned likes).
export function moveIds(ids, from, to) {
    const out = ids.slice();
    const [x] = out.splice(from, 1);
    out.splice(to, 0, x);
    return out;
}
/** The same, for a playlist right-clicked elsewhere (Home): its row in this bar, when it is there. */
export const movesFor = (id) => movesOf(body && [...body.querySelectorAll('[data-sort-id]')].find((el) => el.dataset.sortId === id && el.matches('.nav__item')));
function movesOf(row) {
    const group = row && row.closest('.nav__group');
    const id = row && row.dataset.sortId;
    // In a folder that holds folders (nav-sort.js makeTreeSortable): the same steps, among the rows of its own folder.
    const root = group && group.closest('.nav__group--root');
    const reorder = group && (group._navReorder || (root && root._tree && ((ids) => root._tree.order(group === root ? '' : group.dataset.tree, ids))));
    const inner = !!root && group !== root;
    if (!group || !id || typeof reorder !== 'function') return null;
    const ids = [...group.children].filter((el) => el.dataset && el.dataset.sortId).map((el) => el.dataset.sortId);
    const i = ids.indexOf(id);
    if (i < 0) return null;
    const folds = row.closest('.nav__folds');
    const fold = row.closest('.nav__fold');
    const keys = folds ? [...folds.children].filter((el) => el.dataset && el.dataset.foldKey).map((el) => el.dataset.foldKey) : [];
    const k = fold ? keys.indexOf(fold.dataset.foldKey) : -1;
    const foldReorder = folds && folds._foldReorder;
    return {
        above: i > 0 ? () => reorder(moveIds(ids, i, i - 1)) : null,
        folderTop: i > 0 ? () => reorder(moveIds(ids, i, 0)) : null,
        barTop: !inner && (i > 0 || k > 0) ? async () => {
            if (i > 0) await reorder(moveIds(ids, i, 0));
            if (k > 0 && typeof foldReorder === 'function') await foldReorder(moveIds(keys, k, 0));
        } : null,
        // « Descendre » (Lucas, 22 Nov.: « proposer également la fonctionnalité de descendre »), the same ways down.
        below: i < ids.length - 1 ? () => reorder(moveIds(ids, i, i + 1)) : null,
        folderBottom: i < ids.length - 1 ? () => reorder(moveIds(ids, i, ids.length - 1)) : null,
        barBottom: inner ? null : i < ids.length - 1 || (k >= 0 && k < keys.length - 1) ? async () => {
            if (i < ids.length - 1) await reorder(moveIds(ids, i, ids.length - 1));
            if (k >= 0 && k < keys.length - 1 && typeof foldReorder === 'function') await foldReorder(moveIds(keys, k, keys.length - 1));
        } : null,
    };
}

/** After each drawing of the side bar (desk-layout.js arrangeDeskSidebar): the menu's rows changed. */
export function syncPlaylistsSidebar(menuPanel) {
    source = menuPanel || null;
    if (isOpen()) copyRows();
}

/** At start, on a computer (desk-layout.js setupDeskLayout). */
export function setupPlaylistsSidebar() {
    if (panel) return;
    body = h('div', { class: 'plpanel__body' });
    if (typeof document !== 'undefined') import('./sidebar-style.js').then((m) => m.watchCovers(body)).catch(() => {});
    loadPlUi();
    loadCss();
    body.addEventListener('contextmenu', (e) => {
        const row = e.target.closest && e.target.closest('[data-path]');
        const path = (row && row.getAttribute('data-path')) || '';
        const m = path === '/liked' ? ['', '', 'liked'] : /^\/(server-)?playlist\/(.+)$/.exec(path);
        if (!m) {
            // A folder, a radio: the menu's own right click, at the pointer here.
            const el = e.target.closest && e.target.closest('button');
            const real = el && body._pair && body._pair.get(el);
            if (!real || !real.isConnected) return;
            e.preventDefault();
            e.stopPropagation();
            clearTimeout(hideTimer);
            real.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, button: 2 }));
            return;
        }
        if (!plUi || !plUi.playlistShell()) return;
        e.preventDefault();
        e.stopPropagation();
        let id = m[2];
        try { id = decodeURIComponent(id); } catch { /* as it is */ }
        clearTimeout(hideTimer);
        plUi.openPlaylistMenu(id, { x: e.clientX, y: e.clientY }, undefined, { moves: movesOf(row), shelf: true }).catch(() => {});
    });
    pinBtn = h('button', { type: 'button', class: 'plpanel__btn plpanel__pin', onclick: () => setPinned(!pinned) }, icon('pin', { size: 15 }));
    if (onSheet()) {
        const strip = sideStrip();
        onLangChange(() => { const name = t('common.playlists'); panel.setAttribute('aria-label', name); strip.setAttribute('aria-label', name); copyRows(); });
        panel = h('aside', { class: 'plpanel is-open is-pinned', 'aria-label': t('common.playlists') }, strip, body);
        document.documentElement.classList.add('has-plpanel');
        panel.append(sheetGrip());
        document.body.append(panel);
        window.addEventListener('hashchange', () => setTimeout(copyRows, 50));
        copyRows();
        return;
    }
    panel = h('aside', { class: 'plpanel', 'aria-label': t('common.playlists') },
        h('div', { class: 'plpanel__head' },
            h('h2', null, t('common.playlists')),
            h('span', { class: 'plpanel__acts' }, pinBtn,
                h('button', { type: 'button', class: 'plpanel__btn', title: t('common.close'), 'aria-label': t('common.close'), onclick: () => { setPinned(false); panel.classList.remove('is-open'); syncTab(); if (tab) tab.focus({ preventScroll: true }); } }, icon('close', { size: 15 })))),
        body);
    panel.id = 'kaona-plpanel';
    // The visible way in (28 Nov.): a click shows the bar and pins it (not the pointer over it: the tab would slip
    // away under the click); the rest of the edge, under the pointer, still shows it
    // for a moment, as before. Its name is said (aria-label) and shown (title) in the app's language.
    tab = h('button', { type: 'button', class: 'plpanel-tab', 'aria-controls': 'kaona-plpanel', 'aria-expanded': 'false',
        title: t('plpanel.show'), 'aria-label': t('plpanel.show'),
        onclick: () => {
            const m = globalThis.KaonaMotion;
            if (m && typeof m.bump === 'function' && !videoFullscreen()) m.bump(tab, { scale: 0.92 });
            setPinned(true);
        } }, icon('sidebarOpen', { size: 22 }));
    onLangChange(() => {
        tab.title = t('plpanel.show');
        tab.setAttribute('aria-label', tab.title);
        if (pinBtn) { pinBtn.title = pinned ? t('plpanel.unpin') : t('plpanel.pin'); pinBtn.setAttribute('aria-label', pinBtn.title); }
    });
    // The left edge of the window: the pointer there shows the bar.
    const edge = h('div', { class: 'plpanel-edge', 'aria-hidden': 'true' });
    edge.addEventListener('mouseenter', () => show());
    panel.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    panel.addEventListener('mouseleave', () => hideSoon());
    document.body.append(edge, tab, panel);
    window.addEventListener('hashchange', () => { if (isOpen()) setTimeout(copyRows, 50); });
    let kept = null;
    let chosen = false;
    try { kept = localStorage.getItem(KEY); chosen = localStorage.getItem(CHOSEN) === '1'; } catch { /* no storage */ }
    const showcase = showcaseWantsBar(pageSearch());
    // The showcase's frame may be under 860 px wide: the bar is not hidden there (theme.css, hand-over note 32).
    document.documentElement.classList.toggle('plpanel-showcase', showcase);
    setPinned(startPinned(kept, chosen, showcase), { keep: false });
}

/** Pinned at start: as last chosen; the product page's showcase may ask for the bar out (?plpanel=open on the web
 *  version's address) while the visitor has not pinned, unpinned or closed it by a click, never written as theirs. */
export function startPinned(kept, chosen, wanted) {
    if (wanted && !chosen) return true;
    return kept === '1';
}

/** The query of the page, or of the Player shell around it (player/index.html loads /music/index.html without one). */
function pageSearch() {
    if (typeof location === 'undefined') return '';
    let s = location.search || '';
    try { if (window.parent && window.parent !== window) s += '&' + String(window.parent.location.search || '').replace(/^\?/, ''); } catch { /* another origin */ }
    return s;
}

/** The web version opened with ?plpanel=open (the product page's frame). */
export function showcaseWantsBar(search = '') {
    try { return new URLSearchParams(search || '').get('plpanel') === 'open'; } catch { return false; }
}
