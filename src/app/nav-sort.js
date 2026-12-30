// A source's playlists put in another order in the sidebar, by dragging one of
// them (Lucas, 5 Nov.: « réordonner les playlists Spotify »). With the pointer,
// as the track lists (views.js makeSortable): the page's own drag and drop
// never starts on Windows, where the app's file drop holds it. Only the items
// with a `data-sort-id` move (« Titres likés » stays first); the others make
// room. `onReorder(ids)` gets every movable id in the new order.

import { scrollParent, edgeScroller } from './edge-scroll.js';

//
// `drop` { key(id), run(id) }: a row carried over another folder. `key(id)` names the folder that takes it (its
// `data-fold-key`, '' for none); let go over it, `run(id)` instead of a new order.
// In the playlists' bar with its two sides (playlists-sidebar.js), the other side's rows are not shown: its tab takes
// the row in their place.
function tabUnder(group, key, x, y) {
    const panel = key && group.closest('.plpanel');
    const tab = panel && panel.querySelector(`.plpanel__tabs > [data-side="${key === 'radios' ? 'radios' : 'playlists'}"]:not([aria-selected="true"])`);
    const r = tab && tab.getBoundingClientRect();
    return r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom ? tab : null;
}

export function makeNavSortable(group, onReorder, drop = null) {
    if (!group || typeof onReorder !== 'function') return group;
    const items = () => [...group.children].filter((el) => el.dataset && el.dataset.sortId);
    let drag = null;

    function move(e) {
        if (!drag || e.pointerId !== drag.id) return;
        drag.y = e.clientY;
        drag.x = e.clientX;
        if (!drag.moved) {
            if (Math.abs(e.clientY - drag.y0) < 6) return;
            drag.moved = true;
            drag.list = items();
            drag.h = drag.el.getBoundingClientRect().height || 32;
            drag.el.classList.add('is-dragging');
            group.classList.add('is-sorting');
            // Its box carried along near its edges, and what it scrolled counted (edge-scroll.js; Lucas, 22 Nov.:
            // « quand je clique et hold une playlist […] et que je scroll […] ça la lâche »).
            drag.box = scrollParent(group);
            drag.st0 = drag.box.scrollTop;
            drag.edge = edgeScroller(drag.box, paint);
            drag.box.addEventListener('scroll', paint, { passive: true });
        }
        e.preventDefault();
        drag.edge.at(e.clientY);
        paint();
    }

    function paint() {
        if (!drag || !drag.moved) return;
        const dy = drag.y - drag.y0 + (drag.box.scrollTop - drag.st0);
        drag.el.style.transform = `translateY(${dy}px)`;
        const over = foldUnder();
        if (over !== drag.over) {
            if (drag.over) drag.over.classList.remove('is-drop-in');
            if (over) over.classList.add('is-drop-in');
            // The row would cover the folder's name: the lit folder shows where it goes.
            drag.el.classList.toggle('is-over-fold', !!over);
            drag.over = over;
        }
        // Over the folder that takes it: the others close the gap, nothing moves in its own.
        if (over) { for (const el of drag.list) if (el !== drag.el) el.style.transform = ''; return; }
        const from = drag.list.indexOf(drag.el);
        const to = Math.max(0, Math.min(drag.list.length - 1, from + Math.round(dy / drag.h)));
        drag.to = to;
        drag.list.forEach((el, i) => {
            if (el === drag.el) return;
            const shift = from < to ? (i > from && i <= to ? -drag.h : 0) : (i < from && i >= to ? drag.h : 0);
            el.style.transform = shift ? `translateY(${shift}px)` : '';
        });
    }

    // The folder under the pointer when it takes this row (never the row's own).
    function foldUnder() {
        const key = drop && drop.key(drag.el.dataset.sortId);
        const folds = key && group.closest('.nav__folds');
        if (!folds || drag.x == null) return null;
        const tab = tabUnder(group, key, drag.x, drag.y);
        if (tab) return tab;
        const fold = [...folds.children].find((f) => f.dataset && f.dataset.foldKey === key && !f.contains(group));
        if (!fold) return null;
        const r = fold.getBoundingClientRect();
        const b = drag.box.getBoundingClientRect();
        const inside = drag.x >= r.left && drag.x <= r.right && drag.y >= Math.max(r.top, b.top) && drag.y <= Math.min(r.bottom, b.bottom);
        return inside ? fold : null;
    }

    function up(e) {
        if (!drag || e.pointerId !== drag.id) return;
        const d = drag;
        drag = null;
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', up);
        if (!d.moved) return;
        d.edge.stop();
        if (d.over) d.over.classList.remove('is-drop-in');
        d.el.classList.remove('is-over-fold');
        d.box.removeEventListener('scroll', paint);
        for (const el of d.list) el.style.transform = '';
        d.el.classList.remove('is-dragging');
        group.classList.remove('is-sorting');
        // The click that ends a drag does not open the playlist.
        const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
        group.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => group.removeEventListener('click', swallow, true), 0);
        if (d.over) { if (e.type !== 'pointercancel') drop.run(d.el.dataset.sortId); return; }
        const from = d.list.indexOf(d.el);
        if (d.to < 0 || d.to === from) return;
        const ids = d.list.map((el) => el.dataset.sortId);
        const [id] = ids.splice(from, 1);
        ids.splice(d.to, 0, id);
        onReorder(ids);
    }

    // Kept on the group: the side bar's copy of these rows (playlists-sidebar.js) is made sortable with it.
    group._navReorder = onReorder;
    group._navDrop = drop;
    group.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'mouse' || e.button !== 0) return;
        const el = e.target.closest && e.target.closest('[data-sort-id]');
        if (!el || el.parentElement !== group) return;
        drag = { el, id: e.pointerId, y0: e.clientY, y: e.clientY, moved: false, to: -1 };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
        document.addEventListener('pointercancel', up);
    });
    return group;
}

// The rows of a folder that holds folders (side-folders.js), at any depth: a line where the row goes, or the folder
// that takes it lit. `tree.move(key, parent, before)`: the row `key` into the folder `parent` ('' the bar's own),
// before the row `before` (null: last). `drop`: as above, for the playlists only.
export function treeTarget({ y, x, rows, rtl = false }) {
    // rows, top to bottom: { key, parent, folder ('' for a playlist), open, top, bottom, left, next (the row after it
    // in the same folder, or null) }. The pointer's x chooses how far out a row goes after the last one of a folder.
    if (!rows.length) return null;
    const last = rows[rows.length - 1];
    let r = rows.find((q) => y < q.bottom) || last;
    const at = (y - r.top) / Math.max(1, r.bottom - r.top);
    if (at < (r.folder ? .3 : .5)) return { parent: r.parent, before: r.key, y: r.top, left: r.left };
    if (r.folder && (r.open ? at < 1 : at <= .7)) {
        const first = rows.find((q) => q.parent === r.folder);
        return r.open && first && at > .7 ? { parent: r.folder, before: first.key, y: first.top, left: first.left } : { parent: r.folder, before: null, into: r.folder };
    }
    const y1 = r.bottom;
    while (!r.next && r.parent && (rtl ? x > r.left : x < r.left)) {
        const up = rows.find((q) => q.folder === r.parent);
        if (!up) break;
        r = up;
    }
    return { parent: r.parent, before: r.next, y: y1, left: r.left };
}
export function makeTreeSortable(root, tree, drop = null) {
    if (!root || !tree || typeof tree.move !== 'function') return root;
    root._tree = tree;
    root._treeDrop = drop;
    const holderOf = (el) => { const g = el.parentElement; return g === root ? '' : (g && g.dataset.tree) || ''; };
    const headOf = (el) => (el.dataset.folder ? el.querySelector('button') : el);
    let drag = null;
    const line = () => { let l = root.querySelector(':scope > .nav__dropline'); if (!l) { l = document.createElement('i'); l.className = 'nav__dropline'; l.setAttribute('aria-hidden', 'true'); l.hidden = true; root.append(l); } return l; };
    const light = (el) => { if (drag.lit === el) return; if (drag.lit) drag.lit.classList.remove('is-drop-in'); if (el) el.classList.add('is-drop-in'); drag.lit = el; };
    function place() {
        if (!drag || !drag.moved) return;
        const bar = line();
        const key = drag.el.dataset.sortId;
        drag.over = '';
        drag.to = null;
        const wants = !drag.el.dataset.folder && drop && drop.key(key);
        const tab = tabUnder(root, wants, drag.x, drag.y);
        if (tab) { drag.over = wants; bar.hidden = true; light(tab); return; }
        const folds = wants && root.closest('.nav__folds');
        const fold = folds && [...folds.children].find((f) => f.dataset && f.dataset.foldKey === wants && !f.contains(root));
        if (fold) {
            const r = fold.getBoundingClientRect();
            if (drag.x >= r.left && drag.x <= r.right && drag.y >= r.top && drag.y <= r.bottom) { drag.over = wants; bar.hidden = true; light(fold); return; }
        }
        const rtl = getComputedStyle(root).direction === 'rtl';
        const els = [...root.querySelectorAll('[data-sort-id]')].filter((el) => !drag.el.contains(el));
        const rows = els.map((el) => {
            const b = headOf(el).getBoundingClientRect();
            const mark = headOf(el).querySelector('.nav__foldic, .nav__cover, .nav__label');
            const m = (mark && mark.getClientRects().length ? mark : headOf(el)).getBoundingClientRect();
            const after = els.slice(els.indexOf(el) + 1).find((q) => q.parentElement === el.parentElement);
            return { key: el.dataset.sortId, el, parent: holderOf(el), folder: el.dataset.folder || '', open: headOf(el).getAttribute('aria-expanded') === 'true', top: b.top, bottom: b.bottom, left: rtl ? m.right : m.left, next: after ? after.dataset.sortId : null };
        });
        const to = treeTarget({ y: drag.y, x: drag.x, rows, rtl });
        drag.to = to;
        light(to && to.into ? rows.find((q) => q.folder === to.into).el : null);
        bar.hidden = !to || !!to.into;
        if (bar.hidden) return;
        const box = root.getBoundingClientRect();
        bar.style.top = `${to.y - box.top - 1}px`;
        bar.style.left = `${rtl ? 8 : to.left - box.left}px`;
        bar.style.right = `${rtl ? box.right - to.left : 8}px`;
    }
    function move(e) {
        if (!drag || e.pointerId !== drag.id) return;
        drag.x = e.clientX;
        drag.y = e.clientY;
        if (!drag.moved) {
            if (Math.abs(e.clientY - drag.y0) < 6) return;
            drag.moved = true;
            drag.el.classList.add('is-dragging');
            root.classList.add('is-sorting');
            drag.box = scrollParent(root);
            drag.edge = edgeScroller(drag.box, place);
            drag.box.addEventListener('scroll', place, { passive: true });
        }
        e.preventDefault();
        drag.edge.at(e.clientY);
        place();
    }
    function up(e) {
        if (!drag || e.pointerId !== drag.id) return;
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', up);
        if (!drag.moved) { drag = null; return; }
        light(null);
        const d = drag;
        drag = null;
        d.edge.stop();
        d.box.removeEventListener('scroll', place);
        d.el.classList.remove('is-dragging');
        root.classList.remove('is-sorting');
        line().remove();
        const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
        root.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => root.removeEventListener('click', swallow, true), 0);
        if (e.type === 'pointercancel') return;
        if (d.over) drop.run(d.el.dataset.sortId);
        else if (d.to) tree.move(d.el.dataset.sortId, d.to.parent, d.to.before);
    }
    root.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'mouse' || e.button !== 0) return;
        const el = e.target.closest && e.target.closest('[data-sort-id]');
        if (!el || !root.contains(el)) return;
        drag = { el, id: e.pointerId, x: e.clientX, y: e.clientY, y0: e.clientY, moved: false, to: null, over: '', lit: null };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
        document.addEventListener('pointercancel', up);
    });
    return root;
}

// The folders of the side bar put in another order (Lucas, 21 Nov.: « permettre la possibilité de reorder les
// dossiers de playlist ainsi que les radios »): a folder's title dragged up or down, a line where it will go.
// The folders are `.nav__fold[data-fold-key]` children of `container`; their heights differ (open or folded),
// so the place is read from the pointer against the titles' middles, not from a step. `onReorder(keys)` gets
// every folder's key in the new order.
export function foldTarget(mids, y, from) {
    // mids: the titles' middles, top to bottom; y: the pointer; from: the dragged folder's index. The index it
    // takes once moved (0 … mids.length - 1).
    let slot = mids.filter((m) => m < y).length; // folders above the pointer
    if (slot > from) slot -= 1;
    return Math.max(0, Math.min(mids.length - 1, slot));
}

export function makeFolderSortable(container, onReorder) {
    if (!container || typeof onReorder !== 'function') return container;
    container._foldReorder = onReorder;
    const folds = () => [...container.children].filter((el) => el.dataset && el.dataset.foldKey);
    let drag = null;
    const clearMarks = () => { for (const f of folds()) f.classList.remove('is-drop-before', 'is-drop-after', 'is-dragging'); };
    function move(e) {
        if (!drag || e.pointerId !== drag.id) return;
        if (!drag.moved) {
            if (Math.abs(e.clientY - drag.y0) < 6) return;
            drag.moved = true;
            // A folder not shown (the radios, on the playlists' side of the bar) keeps its place.
            drag.list = folds().filter((f) => !f.getClientRects || f.getClientRects().length);
            drag.from = drag.list.indexOf(drag.el);
            drag.el.classList.add('is-dragging');
            container.classList.add('is-sorting');
            drag.box = scrollParent(container);
            drag.edge = edgeScroller(drag.box, () => place(drag && drag.y));
        }
        e.preventDefault();
        drag.y = e.clientY;
        drag.edge.at(e.clientY);
        place(e.clientY);
    }
    function place(y) {
        if (!drag || !drag.moved || y == null) return;
        // The folder's title (in the left panel, Kaona's sits in a row with its « + »: playlists-sidebar.js).
        const mids = drag.list.map((f) => { const b = (f.querySelector('.nav__folder') || f).getBoundingClientRect(); return b.top + b.height / 2; });
        drag.to = foldTarget(mids, y, drag.from);
        for (const f of drag.list) f.classList.remove('is-drop-before', 'is-drop-after');
        if (drag.to === drag.from) return;
        const others = drag.list.filter((f) => f !== drag.el);
        if (drag.to >= others.length) others[others.length - 1].classList.add('is-drop-after');
        else others[drag.to].classList.add('is-drop-before');
    }
    function up(e) {
        if (!drag || e.pointerId !== drag.id) return;
        const d = drag;
        drag = null;
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', up);
        if (!d.moved) return;
        d.edge.stop();
        clearMarks();
        container.classList.remove('is-sorting');
        const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
        container.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => container.removeEventListener('click', swallow, true), 0);
        if (d.to < 0 || d.to === d.from) return;
        const keys = d.list.map((f) => f.dataset.foldKey);
        const [k] = keys.splice(d.from, 1);
        keys.splice(d.to, 0, k);
        onReorder(folds().map((f) => (d.list.includes(f) ? keys.shift() : f.dataset.foldKey)));
    }
    container.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'mouse' || e.button !== 0) return;
        const title = e.target.closest && e.target.closest('.nav__folder');
        const fold = title && title.closest('.nav__fold');
        if (!fold || fold.parentElement !== container || !fold.dataset.foldKey) return;
        drag = { el: fold, id: e.pointerId, y0: e.clientY, moved: false, to: -1, from: -1, list: [] };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
        document.addEventListener('pointercancel', up);
    });
    return container;
}

/** A saved order applied to folders known by `key`: the saved ones first in that order, the others after, as they came. */
export function orderFolders(list, saved) {
    const at = new Map((Array.isArray(saved) ? saved : []).map((k, i) => [k, i]));
    return list.map((f, i) => ({ f, i, k: at.has(f.key) ? at.get(f.key) : Infinity }))
        .sort((a, b) => (a.k - b.k) || (a.i - b.i))
        .map((x) => x.f);
}
