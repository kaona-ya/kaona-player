// A song dragged with the mouse onto one of Kaona's playlists in the sidebar
// is added to it (desktop and web), instead of « + Playlist ».
// Lists that sort themselves (a playlist, the queue: makeSortable in views.js)
// keep their own drag, which moves the song within them.
// Held on a playlist of the side bar (Lucas, 18 Nov.), the playlist opens in the page: the song then goes where it
// is let go between two of its songs, a line showing where, the page scrolling by itself near its top or bottom.

import { h } from './dom.js';
import { t } from './i18n.js';
// The playlists' light glass popups (the chooser, a copy's missing songs): this module is the shell's on every
// platform and never loaded by the Node checks, unlike views.js.
import './playlist-glass.css';

// Other places a song may be let go (Lucas, 20 Nov.: a friend of the activity panel, inbox.js): a selector and what
// a drop does there, `onDrop(element, trackId)`. Highlighted like a playlist, never opened by holding.
const extraTargets = [];
export function addSongDropTarget(selector, onDrop) { extraTargets.push({ selector, onDrop }); }

export function setupDragToPlaylist({ library, toast, root = document.body }) {
    let drag = null;
    let chip = null;
    let over = null;
    let holdTimer = 0;
    let line = null; // the line between two songs of the opened playlist
    let gap = -1; // where the song goes in it (before the song at that index), -1: not over its list
    let scrollRaf = 0;
    let scrollV = 0;

    const HOLD_MS = 650;
    const EDGE = 70;
    // The opened playlist's list, when it is the one the song was held on.
    const openedList = () => {
        if (!drag || !drag.opened || location.hash.replace(/^#/, '') !== '/playlist/' + encodeURIComponent(drag.opened)) return null;
        return document.querySelector('.page--playlist .list');
    };
    const scroller = (el) => {
        for (let n = el; n && n !== document.body; n = n.parentElement) {
            const cs = getComputedStyle(n);
            if (/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 4) return n;
        }
        return document.scrollingElement || document.documentElement;
    };
    function autoScroll(list, y) {
        const sc = scroller(list);
        const r = sc === document.scrollingElement || sc === document.documentElement ? { top: 0, bottom: window.innerHeight } : sc.getBoundingClientRect();
        scrollV = y < r.top + EDGE ? -Math.ceil((r.top + EDGE - y) / 4) : y > r.bottom - EDGE ? Math.ceil((y - (r.bottom - EDGE)) / 4) : 0;
        if (scrollV && !scrollRaf) {
            const step = () => {
                if (!scrollV || !drag) { scrollRaf = 0; return; }
                sc.scrollTop += scrollV;
                if (drag.lastX != null) placeLine(drag.lastX, drag.lastY);
                scrollRaf = requestAnimationFrame(step);
            };
            scrollRaf = requestAnimationFrame(step);
        }
    }
    // The gap under the pointer: before the first song whose middle is below it.
    function placeLine(x, y) {
        const list = openedList();
        const rows = list ? [...list.querySelectorAll('.row[data-index]')] : [];
        const lr = list ? list.getBoundingClientRect() : null;
        if (!list || !lr || x < lr.left || x > lr.right || y < lr.top - 30 || y > lr.bottom + 30) { gap = -1; if (line) line.hidden = true; return; }
        let at = rows.length;
        for (let i = 0; i < rows.length; i++) { const r = rows[i].getBoundingClientRect(); if (y < r.top + r.height / 2) { at = i; break; } }
        const ref = rows[at] ? rows[at].getBoundingClientRect() : rows.length ? rows[rows.length - 1].getBoundingClientRect() : lr;
        const top = rows[at] ? ref.top : ref.bottom;
        gap = rows[at] ? Number(rows[at].dataset.index) : rows.length;
        if (!line) { line = h('div', { class: 'drop-line' }); root.append(line); }
        line.hidden = false;
        line.style.transform = `translate(${Math.round(lr.left)}px, ${Math.round(top - 1)}px)`;
        line.style.width = Math.round(lr.width) + 'px';
    }

    const targetAt = (x, y) => {
        const el = document.elementFromPoint(x, y);
        if (!el || !el.closest) return null;
        for (const x2 of extraTargets) { const hit = el.closest(x2.selector); if (hit) return hit; }
        return el.closest('[data-drop-playlist]');
    };
    function setOver(el) {
        if (over === el) return;
        if (over) over.classList.remove('is-drop');
        over = el;
        if (over) over.classList.add('is-drop');
        clearTimeout(holdTimer);
        // Held there: the playlist opens (a Kaona playlist, the only ones a song goes into).
        if (over && drag && over.dataset.dropPlaylist) {
            const id = over.dataset.dropPlaylist;
            holdTimer = setTimeout(() => {
                if (!drag || over !== el) return;
                drag.opened = id;
                location.hash = '#/playlist/' + encodeURIComponent(id);
            }, HOLD_MS);
        }
    }
    function end() {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', cancel);
        if (chip) { chip.remove(); chip = null; }
        if (line) { line.remove(); line = null; }
        cancelAnimationFrame(scrollRaf); scrollRaf = 0; scrollV = 0;
        setOver(null);
        clearTimeout(holdTimer);
        document.body.classList.remove('is-dragging-song');
        drag = null;
    }
    function move(e) {
        if (!drag || e.pointerId !== drag.id) return;
        if (!drag.moved) {
            if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 7) return;
            drag.moved = true;
            const tr = library.getTrackSync(drag.trackId);
            chip = h('div', { class: 'song-chip' }, tr ? `${tr.title}${tr.artist ? ' - ' + tr.artist : ''}` : t('dragToPlaylist.oneSong'));
            root.append(chip);
            document.body.classList.add('is-dragging-song');
        }
        e.preventDefault();
        chip.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 10}px)`;
        setOver(targetAt(e.clientX, e.clientY));
        drag.lastX = e.clientX; drag.lastY = e.clientY;
        const list = openedList();
        if (list) { placeLine(e.clientX, e.clientY); autoScroll(list, e.clientY); }
    }
    async function up(e) {
        if (!drag || e.pointerId !== drag.id) return;
        const d = drag;
        const target = d.moved ? targetAt(e.clientX, e.clientY) : null;
        // Let go inside the playlist it opened: there, between its songs (a list sorted by a column has no
        // order of its own: at the end).
        const list = d.moved && !target ? openedList() : null;
        // An empty playlist has no list: let go anywhere on its page, it goes in.
        const emptyPage = d.moved && !target && !list && d.opened && location.hash.replace(/^#/, '') === '/playlist/' + encodeURIComponent(d.opened) ? document.querySelector('.page--playlist') : null;
        const onEmpty = emptyPage && (() => { const r = (emptyPage.closest('.kaona__main') || emptyPage).getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; })();
        const into = list && gap >= 0 ? { id: d.opened, at: list.querySelector('.row[draggable="true"]') ? gap : -1 } : onEmpty ? { id: d.opened, at: -1 } : null;
        end();
        if (!d.moved) return;
        // The click that ends a drag does not play the row.
        const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
        d.row.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => d.row.removeEventListener('click', swallow, true), 0);
        if (into) {
            try {
                const r = await library.addToPlaylist(into.id, [d.trackId]);
                const ids = await library.playlistItemIds(into.id);
                const from = r.added ? ids.length - 1 : ids.indexOf(d.trackId);
                if (into.at >= 0 && from >= 0) {
                    const to = from < into.at ? into.at - 1 : into.at;
                    if (to !== from) await library.movePlaylistItem(into.id, from, to);
                }
                const p = (library.playlists || []).find((x) => x.id === into.id);
                const title = p ? p.title : t('dragToPlaylist.thePlaylist');
                toast(r.added ? t('dragToPlaylist.added', { title }) : t('dragToPlaylist.moved', { title }));
            } catch (err) { toast(t('dragToPlaylist.failed', { msg: err.message || err })); }
            return;
        }
        if (!target) return;
        const extra = extraTargets.find((x) => target.matches(x.selector));
        if (extra) { try { await extra.onDrop(target, d.trackId); } catch (err) { toast(t('dragToPlaylist.failed', { msg: err.message || err })); } return; }
        const id = target.dataset.dropPlaylist;
        try {
            const r = await library.addToPlaylist(id, [d.trackId]);
            const p = (library.playlists || []).find((x) => x.id === id);
            const title = p ? p.title : t('dragToPlaylist.thePlaylist');
            toast(r.added ? t('dragToPlaylist.added', { title }) : t('dragToPlaylist.already', { title }));
        } catch (err) { toast(t('dragToPlaylist.failed', { msg: err.message || err })); }
    }
    const cancel = () => end();

    // A song of a playlist (whose rows move within it, makeSortable in views.js) taken out of its list
    // towards the side bar (Lucas, 18 Nov.): the drag becomes this one, as if it had started here.
    function startFrom(row, e) {
        if (drag || !row || !row.dataset.trackId) return false;
        drag = { id: e.pointerId, row, trackId: row.dataset.trackId, x0: e.clientX - 100, y0: e.clientY, moved: false };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
        document.addEventListener('pointercancel', cancel);
        move(e);
        return true;
    }
    if (typeof window !== 'undefined') window.__kaonaSongDrag = { start: startFrom, isTarget: (x, y) => !!targetAt(x, y) };

    document.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'mouse' || e.button !== 0) return;
        const row = e.target.closest && e.target.closest('.list .row[data-track-id]');
        if (!row || row.closest('.list--sortable')) return;
        if (e.target.closest('button, a, input')) return;
        drag = { id: e.pointerId, row, trackId: row.dataset.trackId, x0: e.clientX, y0: e.clientY, moved: false };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
        document.addEventListener('pointercancel', cancel);
    });
}
