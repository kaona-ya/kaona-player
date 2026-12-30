// Tooltips on a computer: the page draws them (suite-look.css .k-tip), in a layer at the root of the
// page, instead of the system's, which cannot be glass. Any element with a `title` gets one: while the
// mouse is over it, the title moves to data-k-title (so that the system's tooltip does not show too)
// and comes back when the mouse leaves; an element without a name of its own keeps it as aria-label
// meanwhile. A tooltip shows after a short rest, at once when one was just showing. A press, a key, a
// scroll or the window losing focus hides it. A title ending in a shortcut in brackets, « Replier
// (Ctrl B) », shows the shortcut in its own small box. The sidebar folded into a rail of icons
// (look-uppwind.js, html.lk-folded): each entry shows its hidden name.
//
// An element marked data-tip-now (the marks of the folded playlists' bar, playlists-sidebar.js) shows it at once, and
// when the keyboard reaches it too.
//
// Beside the element when it stands in a narrow column at the window's edge (the rail), else under
// it, or above when there is no room under it; always inside the window.

const DELAY_MS = 450;
const WARM_MS = 400;
const GAP = 8;
const EDGE = 8;
const KEYS = /^(.*\S)\s*\(((?:Ctrl|Cmd|⌘|⌥|⇧|Maj|Shift|Alt|Option|F\d{1,2})\b[^()]*)\)$/;

/** The text and the shortcut of a title: « Replier (Ctrl B) » → ['Replier', 'Ctrl B']. */
export function splitTitle(title) {
    const text = String(title || '').trim();
    const m = KEYS.exec(text);
    return m ? [m[1], m[2].trim()] : [text, ''];
}

/** The keys of a shortcut: « Ctrl B », « Ctrl+O », « ⌘O » → ['Ctrl', 'B'], ['Ctrl', 'O'], ['⌘', 'O']. */
export function shortcutKeys(shortcut) {
    return String(shortcut || '').split(/[+\s]+/).filter(Boolean)
        .flatMap((k) => { const m = /^([⌘⌥⌃⇧]+)(.+)$/.exec(k); return m ? [...m[1], m[2]] : [k]; });
}

/** Where the tooltip goes: `rect` the element's box, `size` the tooltip's, `view` the window's.
 *  `side`: true beside the element (right in a left-to-right page, left otherwise). */
export function placeTip(rect, size, view, { side = false, rtl = false } = {}) {
    const clampX = (x) => Math.max(EDGE, Math.min(x, view.width - EDGE - size.width));
    const clampY = (y) => Math.max(EDGE, Math.min(y, view.height - EDGE - size.height));
    if (side) {
        const right = rect.right + GAP;
        const left = rect.left - GAP - size.width;
        const x = rtl ? (left >= EDGE ? left : right) : (right + size.width <= view.width - EDGE ? right : left);
        return { x: Math.round(clampX(x)), y: Math.round(clampY(rect.top + (rect.height - size.height) / 2)) };
    }
    const below = rect.bottom + GAP;
    const above = rect.top - GAP - size.height;
    const y = below + size.height <= view.height - EDGE || above < EDGE ? below : above;
    return { x: Math.round(clampX(rect.left + (rect.width - size.width) / 2)), y: Math.round(clampY(y)) };
}

/** A narrow column at the window's left or right edge (the rail, a folded sidebar). */
function inEdgeColumn(el) {
    const col = el.closest('.lk-rail, .kaona__side, .plpanel, nav');
    if (!col) return false;
    const r = col.getBoundingClientRect();
    return r.width <= 96 && (r.left < 120 || r.right > window.innerWidth - 120);
}

/** Started once on a computer (app.js). Returns a function that stops it. */
export function installTooltips(doc = typeof document !== 'undefined' ? document : null) {
    if (!doc || !doc.body) return () => {};
    const tip = doc.createElement('div');
    tip.className = 'k-tip';
    tip.setAttribute('role', 'tooltip');
    tip.setAttribute('aria-hidden', 'true');
    const text = doc.createElement('span');
    text.className = 'k-tip__t';
    const keys = doc.createElement('span');
    keys.className = 'k-tip__k';
    let target = null;
    let timer = 0;
    let lastShown = 0;
    let ownLabel = false;

    const titleOf = (el) => el.getAttribute('data-k-title') || '';
    let borrowed = false;
    function take(el) {
        const title = el.getAttribute('title');
        if (!title) {
            // A folded rail's entry: its name, without a title to give back.
            const name = (el.querySelector('.nav__label')?.textContent || '').trim();
            if (!name) return false;
            el.setAttribute('data-k-title', name);
            borrowed = true;
            return true;
        }
        el.setAttribute('data-k-title', title);
        el.removeAttribute('title');
        ownLabel = !el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby');
        if (ownLabel) el.setAttribute('aria-label', title);
        return true;
    }
    function giveBack(el) {
        const title = titleOf(el);
        el.removeAttribute('data-k-title');
        if (borrowed) { borrowed = false; return; }
        // A title the code set meanwhile stays; else the one taken comes back.
        if (!el.hasAttribute('title') && title) el.setAttribute('title', title);
        if (ownLabel && el.getAttribute('aria-label') === title) el.removeAttribute('aria-label');
        ownLabel = false;
    }
    function hide() {
        clearTimeout(timer);
        timer = 0;
        if (tip.classList.contains('is-on')) lastShown = Date.now();
        tip.classList.remove('is-on');
        if (target) giveBack(target);
        target = null;
    }
    function show() {
        timer = 0;
        if (!target || !target.isConnected) { hide(); return; }
        const [label, shortcut] = splitTitle(titleOf(target));
        if (!label) { hide(); return; }
        text.textContent = label;
        keys.replaceChildren(...shortcutKeys(shortcut).map((k) => { const key = doc.createElement('kbd'); key.textContent = k; return key; }));
        tip.replaceChildren(text, ...(shortcut ? [keys] : []));
        if (!tip.isConnected) doc.body.append(tip);
        const size = tip.getBoundingClientRect();
        const rtl = (doc.documentElement.getAttribute('dir') || '') === 'rtl';
        const { x, y } = placeTip(target.getBoundingClientRect(), { width: size.width, height: size.height },
            { width: window.innerWidth, height: window.innerHeight }, { side: inEdgeColumn(target), rtl });
        tip.style.transform = `translate(${x}px, ${y}px)`;
        tip.classList.add('is-on');
    }

    const onOver = (e) => {
        if (e.pointerType && e.pointerType !== 'mouse') return;
        const el = !e.target || !e.target.closest ? null
            : e.target.closest('[title], [data-k-title]')
                || (doc.documentElement.classList.contains('lk-folded') ? e.target.closest('.kaona__side .nav__item') : null);
        if (el === target) return;
        hide();
        if (!el || el.closest('.k-tip, iframe') || !take(el)) return;
        target = el;
        timer = setTimeout(show, el.dataset.tipNow || Date.now() - lastShown < WARM_MS ? 0 : DELAY_MS);
    };
    const onFocus = (e) => {
        const el = e.target && e.target.closest ? e.target.closest('[data-tip-now]') : null;
        if (!el || el === target || !el.matches(':focus-visible')) return;
        hide();
        if (!take(el)) return;
        target = el;
        show();
    };
    const onLeave = () => { if (target && target.dataset.tipNow) hide(); };
    const onOut = (e) => {
        if (!target) return;
        const to = e.relatedTarget;
        if (to && target.contains(to)) return;
        hide();
    };
    const onBlur = () => hide();
    doc.addEventListener('pointerover', onOver, true);
    doc.addEventListener('pointerout', onOut, true);
    doc.addEventListener('focusin', onFocus, true);
    doc.addEventListener('focusout', onLeave, true);
    doc.addEventListener('pointerdown', onBlur, true);
    doc.addEventListener('keydown', onBlur, true);
    doc.addEventListener('wheel', onBlur, { capture: true, passive: true });
    window.addEventListener('scroll', onBlur, true);
    window.addEventListener('blur', onBlur);
    return () => {
        hide();
        tip.remove();
        doc.removeEventListener('pointerover', onOver, true);
        doc.removeEventListener('pointerout', onOut, true);
        doc.removeEventListener('focusin', onFocus, true);
        doc.removeEventListener('focusout', onLeave, true);
        doc.removeEventListener('pointerdown', onBlur, true);
        doc.removeEventListener('keydown', onBlur, true);
        doc.removeEventListener('wheel', onBlur, { capture: true });
        window.removeEventListener('scroll', onBlur, true);
        window.removeEventListener('blur', onBlur);
    };
}
