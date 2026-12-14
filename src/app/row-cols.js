// The columns of a list of songs on a computer (trackRows, views.js): their order when a title is clicked, and
// their widths, changed by dragging a column's edge and kept on the device (Lucas, 21 Nov.: « on doit pouvoir
// changer la largeur des colonnes […] Date d'ajout ne se lit pas en entier »).
// Pure but for readCols/saveCols (localStorage) and bindColResize (the header's handles).

/** The first click's direction on a column: the newest first for a date, A to Z and the shortest first elsewhere. */
export const FIRST_DIR = { added: -1 };

/** A click on a column's title: its first direction, then the other, then the list's own order again. */
export function nextSort(sortBy, key) {
    const first = FIRST_DIR[key] || 1;
    if (!sortBy || sortBy.key !== key) return { key, dir: first };
    return sortBy.dir === first ? { key, dir: -first } : { key: '', dir: 0 };
}

export const COLS_KEY = 'kaona:rowCols';
/** The title's share of the two columns of text (title, then album or artist), and the date's width in pixels. */
export const COLS_DEFAULT = { share: 0.5, added: 136 };
export const COLS_LIMITS = { share: [0.2, 0.8], added: [84, 320], text: 110 };

const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));

/** What was kept, made safe: { share, added }. */
export function safeCols(raw) {
    // Nothing kept (or a value missing) is not zero: the default.
    const num = (v) => (v == null || v === '' ? NaN : Number(v));
    const share = num(raw && raw.share);
    const added = num(raw && raw.added);
    return {
        share: Number.isFinite(share) ? clamp(share, COLS_LIMITS.share) : COLS_DEFAULT.share,
        added: Number.isFinite(added) ? Math.round(clamp(added, COLS_LIMITS.added)) : COLS_DEFAULT.added,
    };
}

/** The list's custom properties for these widths (theme.css: --col-title, --col-sub, --col-added). */
export function colVars(cols) {
    const c = safeCols(cols);
    // Two weights that add up to 2: the default is 1fr and 1fr, as the list was before.
    return { '--col-title': (2 * c.share).toFixed(3) + 'fr', '--col-sub': (2 * (1 - c.share)).toFixed(3) + 'fr', '--col-added': c.added + 'px' };
}

/**
 * The widths while an edge is dragged by `dx` pixels. `edge`: 'title' (between the title and the album: one grows
 * as the other shrinks) or 'added' (the date's left edge: dragged left, it grows). `at`: the widths on screen when
 * the drag began, { title, sub, added } in pixels. Neither column of text goes under COLS_LIMITS.text.
 */
export function draggedCols(cols, edge, dx, at) {
    const c = safeCols(cols);
    if (edge === 'title') {
        const both = Math.max(1, (at.title || 0) + (at.sub || 0));
        const min = Math.min(COLS_LIMITS.text, both / 2);
        const title = Math.min(both - min, Math.max(min, (at.title || 0) + dx));
        return safeCols({ ...c, share: title / both });
    }
    if (edge === 'added') {
        // What the date takes comes off the two columns of text: no more than they can give.
        const room = Math.max(0, (at.title || 0) + (at.sub || 0) - 2 * COLS_LIMITS.text);
        const want = (at.added || c.added) - dx;
        return safeCols({ ...c, added: Math.min(want, (at.added || c.added) + room) });
    }
    return c;
}

export function readCols(storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
    try { return safeCols(JSON.parse((storage && storage.getItem(COLS_KEY)) || 'null')); } catch { return safeCols(null); }
}
export function saveCols(cols, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
    const c = safeCols(cols);
    try { if (storage) storage.setItem(COLS_KEY, JSON.stringify(c)); } catch { /* full or private */ }
    return c;
}

/** The kept widths on a list (its rows inherit them). */
export function applyCols(list, cols = readCols()) {
    for (const [k, v] of Object.entries(colVars(cols))) list.style.setProperty(k, v);
}

/**
 * A handle on a header cell's edge (`cell`: the title's, or the date's): dragged, the column follows; let go, the
 * widths are kept; clicked twice, they go back to what they were. `cells()`: the header's { title, sub, added }
 * cells, measured when the drag begins. The handle is inside the title's button: its own clicks never sort.
 */
export function colHandle({ list, edge, cells, label = '' }) {
    const handle = document.createElement('span');
    handle.className = 'row__resize row__resize--' + edge;
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'vertical');
    if (label) handle.title = label;
    const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
    handle.addEventListener('click', stop);
    handle.addEventListener('dblclick', (e) => {
        stop(e);
        const c = readCols();
        applyCols(list, saveCols(edge === 'title' ? { ...c, share: COLS_DEFAULT.share } : { ...c, added: COLS_DEFAULT.added }));
    });
    handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        stop(e);
        const c = cells();
        const w = (el) => (el ? el.getBoundingClientRect().width : 0);
        const at = { title: w(c.title), sub: w(c.sub), added: w(c.added) };
        const from = readCols();
        const x0 = e.clientX;
        let now = from;
        try { handle.setPointerCapture(e.pointerId); } catch { /* no capture: the document's moves are enough */ }
        list.classList.add('is-resizing');
        const move = (m) => { now = draggedCols(from, edge, m.clientX - x0, at); applyCols(list, now); };
        const end = () => {
            handle.removeEventListener('pointermove', move);
            handle.removeEventListener('pointerup', end);
            handle.removeEventListener('pointercancel', end);
            list.classList.remove('is-resizing');
            saveCols(now);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', end);
        handle.addEventListener('pointercancel', end);
    });
    return handle;
}
