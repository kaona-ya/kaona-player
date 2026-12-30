// « Playlists » on Kaolu Player's sheet (html.k-sheet): every playlist of every platform on one page, his own first,
// covers in a grid whose number of columns he sets (− and +), or a list. One quiet line above: the platforms by name,
// the order in a small menu, the size, the view. views.js gives the entries and what a playlist does.

import { h, art, thumb, mosaic } from './dom.js';
import { t } from './i18n.js';
import { icon, iconHtml } from './icons.js';
import { openActionSheet, haptic } from './mobile.js';
import { folders, SORTS, pageEntries, colsOf, COLS } from './library-playlists.js';
import { multiSelect } from './multi-select.js';
import { sortLabel, sourceIcon, onLongPress, playlistShell, openPlaylistsMenu, deletePlaylists } from './library-playlists-ui.js';
import { BRAND } from '../config/brand.js';
import { lovedArt } from './loved-art.js';
import './playlists-page.css';

export const VIEW_KEY = 'library:sheetView';
export const COLS_KEY = 'library:sheetCols';

/** A small menu under the button pressed. */
function menuAt(btn, items) {
    const r = btn.getBoundingClientRect();
    openActionSheet({ cover: null, title: '', at: { x: r.left, y: r.bottom + 6 }, className: 'asheet--plmenu', items });
}

/**
 * `extras`: other shelves after the playlists ({ title, sub, icon, onclick }); `menu(e)`: a playlist's own menu;
 * `more`: the « … » menu's lines.
 */
export async function playlistsPage({ pls, db, go, rerender, src = '', hidden, menu, create, extras = [], more = [] }) {
    const view = (await db.settings.get(VIEW_KEY, 'grid')) === 'list' ? 'list' : 'grid';
    let cols = colsOf(await db.settings.get(COLS_KEY, COLS.def));
    const list = pageEntries(pls, { src, hidden });
    const names = new Map(folders(pls.entries).map((f) => [f.key, f.name]));
    names.set('kaona', BRAND);
    const grid = view === 'grid';
    const mouse = typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;

    const subOf = (e) => [!src ? names.get(e.source.key) || e.source.name : null, t('common.trackCount', { n: e.count })].filter(Boolean).join(' · ');
    const picture = (e, cls, size) => {
        if (e.liked) return lovedArt({ cls: cls, size: grid ? 40 : 18, px: size, own: e.cover || '' });
        if (e.cover) return art(thumb(e.cover, size), { cls, alt: '' });
        if (e.covers) return mosaic(e.covers, { cls, size });
        return h('span', { class: cls + ' plp-art--icon', 'aria-hidden': 'true' }, e.ic ? icon(e.ic, { size: grid ? 30 : 18 }) : sourceIcon(e.source ? e.source.kind : 'kaona'));
    };
    const card = (e) => {
        const el = h('button', { type: 'button', class: grid ? 'plp-card' : 'plp-line', title: e.title, onclick: e.onclick || (() => go(e.route)) },
            picture(e, 'plp-art', grid ? 400 : 96),
            h('span', { class: 'plp-txt' }, h('span', { class: 'plp-name', dir: 'auto' }, e.title), h('span', { class: 'plp-sub', dir: 'auto' }, e.source ? subOf(e) : e.sub || '')),
            e.source && pls.pinned.includes(e.id) ? h('span', { class: 'plp-pin', role: 'img', 'aria-label': t('views.library.pinned') }, icon('pin', { size: 14 })) : null);
        if (!e.source) return el;
        el.dataset.plId = e.id;
        // A mouse held picks several (multi-select.js); its right click, and a touch held, open the menu.
        if (mouse) { el.addEventListener('contextmenu', (ev) => { ev.preventDefault(); menu(e); }); return el; }
        return onLongPress(el, () => menu(e));
    };
    const body = h('div', { class: grid ? 'plp-grid' : 'plp-list', style: { '--pl-cols': String(cols) } }, list.map(card), src ? null : extras.filter(Boolean).map(card));

    if (mouse) {
        const own = (ids) => ids.filter((id) => { const e = list.find((x) => x.id === id); return e && !e.liked && e.source.kind === 'kaona'; });
        const sel = multiSelect(body, {
            name: 'playlists', item: '[data-pl-id]', keyOf: (el) => el.dataset.plId || '', menu: (ids, at) => openPlaylistsMenu(ids, at),
            remove: async (ids) => { const mine = own(ids); if (mine.length && await deletePlaylists({ ids: mine, library: playlistShell().library, toast: playlistShell().toast })) sel.clear(); },
        });
    }

    // The platforms by their name, the one shown lit.
    const tab = (key, label) => h('button', { type: 'button', class: 'plp-tab' + (src === key ? ' is-on' : ''), 'aria-pressed': String(src === key), onclick: () => go('/library?f=playlists' + (key ? '&src=' + encodeURIComponent(key) : '')) }, label);
    const places = folders(pls.entries).filter((f) => !hidden.has('folder:' + f.key));

    const setCols = (d) => {
        // From what is on screen: on a narrow page fewer columns fit than he asked for.
        const now = getComputedStyle(body).gridTemplateColumns.split(' ').filter((x) => x && x !== 'none').length || cols;
        const next = colsOf(Math.min(cols, now) + d);
        if (next === cols) return;
        cols = next;
        haptic();
        body.style.setProperty('--pl-cols', String(cols));
        limits();
        db.settings.set(COLS_KEY, cols).catch(() => {});
    };
    const tool = (name, label, onclick, size = 16) => h('button', { type: 'button', class: 'plp-tool', title: label, 'aria-label': label, onclick }, icon(name, { size }));
    const fewer = tool('minusSign', t('playlistsPage.fewer'), () => setCols(-1));
    const more1 = tool('plusSign', t('playlistsPage.more'), () => setCols(1));
    const limits = () => { fewer.disabled = cols <= COLS.min; more1.disabled = cols >= COLS.max; };
    limits();
    const sortBtn = h('button', {
        type: 'button', class: 'plp-sort', 'aria-haspopup': 'menu', title: t('libraryPlaylistsUi.sort.title'),
        onclick: () => menuAt(sortBtn, SORTS().map((s) => ({
            icon: '', iconHtml: s.key === pls.sort ? iconHtml('check') : '', label: s.label, active: s.key === pls.sort,
            onclick: async () => { await db.settings.set('library:sort', s.key); rerender(); },
        }))),
    }, h('span', null, sortLabel(pls.sort)), icon('down', { size: 12 }));
    const moreBtn = more.filter(Boolean).length ? h('button', {
        type: 'button', class: 'plp-tool', title: t('playlistsPage.options'), 'aria-label': t('playlistsPage.options'), 'aria-haspopup': 'menu',
        onclick: () => menuAt(moreBtn, more.filter(Boolean)),
    }, icon('dots', { size: 16 })) : null;

    return h('div', { class: 'page page--playlists' },
        h('div', { class: 'page__head' },
            h('h1', { class: 'page__title' }, t('common.playlists')),
            h('span', { class: 'page__count' }, String(list.length)),
            h('div', { class: 'page__actions' }, h('button', { type: 'button', class: 'plp-new', onclick: create }, icon('plus', { size: 15 }), h('span', null, t('common.newPlaylist'))))),
        h('div', { class: 'plp-bar' },
            h('div', { class: 'plp-tabs' }, tab('', t('common.all')), tab('kaona', BRAND), places.map((f) => tab(f.key, f.name))),
            h('div', { class: 'plp-tools' },
                sortBtn,
                grid ? [fewer, more1] : null,
                tool(grid ? 'listView' : 'gridView', t(grid ? 'views.library.asList' : 'views.library.asGrid'), async () => { await db.settings.set(VIEW_KEY, grid ? 'list' : 'grid'); rerender(); }),
                moreBtn)),
        body);
}
