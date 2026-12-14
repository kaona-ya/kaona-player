// A source's playlists put in another order in the sidebar, by dragging one of
// them (Lucas, 5 Nov.: « réordonner les playlists Spotify »). With the pointer,
// as the track lists (views.js makeSortable): the page's own drag and drop
// never starts on Windows, where the app's file drop holds it. Only the items
// with a `data-sort-id` move (« Titres likés » stays first); the others make
// room. `onReorder(ids)` gets every movable id in the new order.

import { scrollParent, edgeScroller } from './edge-scroll.js';

export function makeNavSortable(group, onReorder) {
    if (!group || typeof onReorder !== 'function') return group;
    const items = () => [...group.children].filter((el) => el.dataset && el.dataset.sortId);
    let drag = null;

    function move(e) {
        if (!drag || e.pointerId !== drag.id) return;
        drag.y = e.clientY;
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
        const from = drag.list.indexOf(drag.el);
        const to = Math.max(0, Math.min(drag.list.length - 1, from + Math.round(dy / drag.h)));
        drag.to = to;
        drag.list.forEach((el, i) => {
            if (el === drag.el) return;
            const shift = from < to ? (i > from && i <= to ? -drag.h : 0) : (i < from && i >= to ? drag.h : 0);
            el.style.transform = shift ? `translateY(${shift}px)` : '';
        });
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
        d.box.removeEventListener('scroll', paint);
        for (const el of d.list) el.style.transform = '';
        d.el.classList.remove('is-dragging');
        group.classList.remove('is-sorting');
        // The click that ends a drag does not open the playlist.
        const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
        group.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => group.removeEventListener('click', swallow, true), 0);
        const from = d.list.indexOf(d.el);
        if (d.to < 0 || d.to === from) return;
        const ids = d.list.map((el) => el.dataset.sortId);
        const [id] = ids.splice(from, 1);
        ids.splice(d.to, 0, id);
        onReorder(ids);
    }

    // Kept on the group: the side bar's copy of these rows (playlists-sidebar.js) is made sortable with it.
    group._navReorder = onReorder;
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
            drag.list = folds();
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
        onReorder(keys);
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
