// A row held with the mouse (a playlist of the side bar, a song of a playlist) carries its list along (Lucas,
// 22 Nov.: « mettre son curseur en haut de la sidebar de playlist afin de scroller automatiquement […] un peu le
// même comportement que […] sur Spotify », « idem pour le bas »): near the top or the bottom of the box that
// scrolls, the box scrolls by itself, faster the closer the pointer is to its edge (or past it). The lists that
// sort (nav-sort.js, views.js makeSortable) also count what the box scrolled, by this or by the wheel, so the
// row stays under the pointer.

const EDGE = 56; // px from an edge where the scrolling starts
const MOST = 20; // px per frame at the edge itself and past it

/** The nearest box around `el` that scrolls up and down (the page's own when none does). */
export function scrollParent(el) {
    for (let n = el && el.parentElement; n; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (/(auto|scroll|overlay)/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 1) return n;
    }
    return document.scrollingElement || document.documentElement;
}

/** The step of one frame for a pointer at `y` in a box from `top` to `bottom`: < 0 up, > 0 down, 0 none. Pure. */
export function edgeStep(y, top, bottom, edge = EDGE, most = MOST) {
    const room = Math.min(edge, Math.max(8, (bottom - top) / 4));
    if (y < top + room) return -Math.ceil(most * Math.min(1, (top + room - y) / room));
    if (y > bottom - room) return Math.ceil(most * Math.min(1, (y - (bottom - room)) / room));
    return 0;
}

/**
 * The box scrolled while the pointer stays near one of its edges. `at(y)` with each move of the pointer,
 * `stop()` when the row is let go; `onScroll()` after each step that moved the box.
 */
export function edgeScroller(box, onScroll = () => {}) {
    let y = null;
    let raf = 0;
    const page = box === document.scrollingElement || box === document.documentElement || box === document.body;
    const bounds = () => (page ? { top: 0, bottom: window.innerHeight } : box.getBoundingClientRect());
    function tick() {
        raf = 0;
        if (y == null) return;
        const b = bounds();
        const step = edgeStep(y, b.top, b.bottom);
        if (!step) return;
        const before = box.scrollTop;
        box.scrollTop = before + step;
        if (box.scrollTop !== before) onScroll();
        raf = requestAnimationFrame(tick);
    }
    return {
        at(cy) { y = cy; if (!raf) raf = requestAnimationFrame(tick); },
        stop() { y = null; if (raf) cancelAnimationFrame(raf); raf = 0; },
    };
}
