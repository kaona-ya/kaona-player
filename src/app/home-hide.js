// « Masquer de l'accueil » (Lucas, 8 Dec.): a right click (a long press on a phone's section title) on anything of
// Home hides it there, the same on all his devices (the setting home:hidden, settings-sync.js): a whole section (the
// « Pour toi » carousel, « Swipe du jour », « Pour toi », « Tes playlists », the recently played…) or one card of it
// (a playlist, a mix, an album, a tile). Réglages › Données › « Éléments masqués de l'accueil » shows them again,
// one at a time or all at once.
//
// home:hidden = { artists: [folded name], albums: ['artist|title'], sections: [{ key, label }], items: [{ key, label }] }
// (artists and albums: the long press of « Tes artistes », before; kept as they were). 200 of each at most.
//
//   loadHomeHidden(db)                       { artists, albums, sections, items } (Sets of keys; labels kept)
//   hideOnHome(db, kind, key, label)         kind: artists | albums | sections | items
//   showOnHome(db, kind, key), showAllOnHome(db)
//   markSection(el, key, label), markItem(el, key, label)   what a right click may hide (data attributes)
//   applyHomeHidden(page, hidden)            takes out what is hidden (cards and sections marked)
//   homeHideMenu(page, { db, rerender, openMenu })          the right click on Home
//   hiddenHomeList(db)                       [{ kind, key, label }] for Réglages

export const HOME_HIDDEN = 'home:hidden';
const MAX = 200;

const asList = (v) => (Array.isArray(v) ? v : []);
// A section or an item: { key, label } (a bare string from an older version: its own label).
const entry = (x) => (x && typeof x === 'object' ? { key: String(x.key || ''), label: String(x.label || x.key || '') } : { key: String(x || ''), label: String(x || '') });

async function read(db) {
    const v = (db && (await db.settings.get(HOME_HIDDEN, null).catch(() => null))) || {};
    return {
        artists: asList(v.artists).map(String),
        albums: asList(v.albums).map(String),
        sections: asList(v.sections).map(entry).filter((x) => x.key),
        items: asList(v.items).map(entry).filter((x) => x.key),
    };
}

export async function loadHomeHidden(db) {
    const v = await read(db);
    return {
        artists: new Set(v.artists),
        albums: new Set(v.albums),
        sections: new Set(v.sections.map((x) => x.key)),
        items: new Set(v.items.map((x) => x.key)),
    };
}

export async function hideOnHome(db, kind, key, label = '') {
    if (!db || !key) return;
    const v = await read(db);
    if (kind === 'artists' || kind === 'albums') {
        v[kind] = [...v[kind].filter((x) => x !== key), key].slice(-MAX);
    } else if (kind === 'sections' || kind === 'items') {
        v[kind] = [...v[kind].filter((x) => x.key !== key), { key, label: String(label || key) }].slice(-MAX);
    } else return;
    await db.settings.set(HOME_HIDDEN, v);
}

export async function showOnHome(db, kind, key) {
    if (!db) return;
    const v = await read(db);
    if (kind === 'artists' || kind === 'albums') v[kind] = v[kind].filter((x) => x !== key);
    else if (kind === 'sections' || kind === 'items') v[kind] = v[kind].filter((x) => x.key !== key);
    await db.settings.set(HOME_HIDDEN, v);
}

export async function showAllOnHome(db) {
    if (db) await db.settings.set(HOME_HIDDEN, { artists: [], albums: [], sections: [], items: [] });
}

/** Everything hidden, for Réglages: [{ kind, key, label }], sections first. */
export async function hiddenHomeList(db) {
    const v = await read(db);
    return [
        ...v.sections.map((x) => ({ kind: 'sections', ...x })),
        ...v.items.map((x) => ({ kind: 'items', ...x })),
        ...v.artists.map((k) => ({ kind: 'artists', key: k, label: k })),
        ...v.albums.map((k) => ({ kind: 'albums', key: k, label: k.split('|').reverse().join(' · ') })),
    ];
}

export function markSection(el, key, label) {
    if (el && el.dataset && key) { el.dataset.homeKey = key; el.dataset.homeLabel = label || key; }
    return el;
}
export function markItem(el, key, label) {
    if (el && el.dataset && key) { el.dataset.homeItem = key; el.dataset.homeLabel = label || key; }
    return el;
}

/** The playlist a card opens, from its route ('/liked' too); '' for anything else. */
export function playlistIdOf(route) {
    if (route === '/liked') return 'liked';
    const m = /^\/(?:server-)?playlist\/([^/?]+)$/.exec(String(route || ''));
    try { return m ? decodeURIComponent(m[1]) : ''; } catch { return m[1]; }
}

/** Takes out of `page` the sections and cards hidden. */
export function applyHomeHidden(page, hidden) {
    if (!page || !hidden || typeof page.querySelectorAll !== 'function') return page;
    for (const el of [...page.querySelectorAll('[data-home-key]')]) if (hidden.sections.has(el.dataset.homeKey)) el.remove();
    for (const el of [...page.querySelectorAll('[data-home-item]')]) if (hidden.items.has(el.dataset.homeItem)) el.remove();
    return page;
}

// The Home drawn last: drawn again when its data comes, under a finger held too, which goes on with the new one.
let latest = null;

/**
 * The right click on Home, a finger held on a phone: on a card marked, « Masquer de l'accueil »
 * for it and for its section (after `cardItems(card)`, what is its own); elsewhere in a section, for the section. A card with a menu of its own (it prevented
 * the default) keeps it. A playlist has the side bar's menu with those two added: `playlistMenu(id, at, items)`.
 * `openMenu({ x, y }, items)`: the app's menu at the pointer (items: { label, onclick }).
 */
export function homeHideMenu(page, { db, rerender = null, openMenu, labels, playlistMenu = null, cardItems = null }) {
    if (!page || typeof page.addEventListener !== 'function' || typeof openMenu !== 'function') return page;
    const done = () => { if (rerender) rerender(); };
    const menuFor = (target) => {
        const card = target.closest && target.closest('[data-home-item]');
        const section = target.closest && target.closest('[data-home-key]');
        const items = [];
        if (card && page.contains(card)) {
            if (cardItems) items.push(...cardItems(card));
            items.push({ label: labels.hideItem(card.dataset.homeLabel), onclick: () => hideOnHome(db, 'items', card.dataset.homeItem, card.dataset.homeLabel).then(done) });
        }
        if (section && page.contains(section)) {
            items.push({ label: labels.hideSection(section.dataset.homeLabel), onclick: () => hideOnHome(db, 'sections', section.dataset.homeKey, section.dataset.homeLabel).then(done) });
        }
        return items;
    };
    const openAt = (target, at) => {
        if (target.closest && target.closest('input, textarea, select, [contenteditable="true"]')) return false;
        const items = menuFor(target);
        if (!items.length) return false;
        const card = target.closest('[data-home-item]');
        const id = playlistMenu && card && page.contains(card) ? playlistIdOf(card.dataset.homeItem) : '';
        if (id) playlistMenu(id, at, items);
        else openMenu(at, items);
        return true;
    };
    latest = { under: (at) => { const el = page.isConnected && document.elementFromPoint(at.x, at.y); return !!el && page.contains(el) && openAt(el, at); } };
    // A finger held: an iPhone's web view sends no contextmenu, so the press is timed here. Android sends one too, after
    // or before the timer: once per press. A row or a card with a press of its own keeps it (onLongPress, mobile.js).
    let timer = 0;
    let from = null;
    let openedAt = 0;
    let swallowUntil = 0;
    const cancel = () => { clearTimeout(timer); timer = 0; };
    page.addEventListener('pointerdown', (e) => {
        cancel();
        openedAt = 0;
        const own = e.target.closest && e.target.closest('[data-hold], .row[data-track-id]');
        if (e.pointerType !== 'touch' || !e.isPrimary || (own && page.contains(own))) return;
        from = { x: e.clientX, y: e.clientY };
        timer = setTimeout(() => {
            timer = 0;
            if (page.isConnected ? openAt(e.target, from) : latest && latest.under(from)) openedAt = Date.now();
        }, 480);
    });
    page.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 8) cancel(); });
    page.addEventListener('pointerup', () => { cancel(); if (openedAt) swallowUntil = Date.now() + 400; });
    page.addEventListener('pointercancel', cancel);
    page.addEventListener('click', (e) => { if (Date.now() < swallowUntil) { e.preventDefault(); e.stopImmediatePropagation(); swallowUntil = 0; } }, true);
    page.addEventListener('contextmenu', (e) => {
        if (e.defaultPrevented) return;
        cancel();
        if (openedAt && Date.now() - openedAt < 2000) { e.preventDefault(); return; }
        if (openAt(e.target, { x: e.clientX, y: e.clientY })) e.preventDefault();
    });
    return page;
}
