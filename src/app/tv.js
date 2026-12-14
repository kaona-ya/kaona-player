// Google TV (the Xiaomi box of the living room, Lucas, 7 Nov.): the remote's
// arrows and OK move a highlight through the page, as in Kaona Video
// (kaona-video src/app/tv.js, from which this comes). MainActivity.kt sends
// the arrows and OK to window.__kaonaTvKey; Back stays KaonaPlugin's
// (window.kaonaBack, mobile.js), with Kaona's TV keyboard and lists closed first.
// The page is drawn 1920 px wide (applyTvViewport), the desktop layout, with
// its side bar.

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex="0"]';

// What opens on top of the page: the arrows stay inside the last one shown.
const OVERLAYS = '.tv-kbd, .tv-select, .asheet-wrap, dialog[open], .ask-veil, .k-devmenu, .cmd-palette, .mp-npfs.is-on';
// Kaona's own, closed by Back before anything else.
const TV_OVERLAYS = '.tv-kbd, .tv-select';

// The TV's keyboard (createTvKeyboard): letters in AZERTY, then digits and symbols.
const KBD_LETTERS = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
    ['a', 'z', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    ['q', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm'],
    ['w', 'x', 'c', 'v', 'b', 'n', 'é', 'è', 'à', 'ç'],
];
const KBD_SYMBOLS = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
    ['@', '.', '/', ':', '-', '_', '?', '!', '&', '='],
    ["'", '"', '#', '+', '(', ')', '%', '*', ',', ';'],
    ['ê', 'ë', 'î', 'ï', 'ô', 'ù', 'û', 'œ', '€', '~'],
];

/** A Google TV: MainActivity's bridge says so (window.KaonaTv), else the browser's name. */
export function isAndroidTv() {
    try {
        if (typeof window !== 'undefined' && window.KaonaTv && typeof window.KaonaTv.isTv === 'function' && window.KaonaTv.isTv()) return true;
    } catch {
        /* no bridge */
    }
    return typeof navigator !== 'undefined' && /GoogleTV|Android TV|AFT|BRAVIA|sdk_google_atv|Leanback/i.test(navigator.userAgent || '');
}

// What finds an element again after the page is drawn anew (all its buttons are new).
function keyOf(el) {
    if (!el) return '';
    const tvKey = el.getAttribute('data-tv-key');
    if (tvKey) return 'k:' + tvKey;
    if (el.id) return '#' + el.id;
    if (el.dataset && el.dataset.trackId) return 'row:' + el.dataset.trackId;
    const text = (el.getAttribute('aria-label') || el.title || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    return `${el.tagName}|${el.getAttribute('href') || ''}|${text}`;
}

/** The elements one can reach in `root`, with their centre. */
export function focusables(root) {
    if (!root) return [];
    const list = [];
    for (const el of root.querySelectorAll(FOCUSABLE)) {
        const r = el.getBoundingClientRect();
        if (r.width > 4 && r.height > 4) list.push({ el, rect: r, cx: r.left + r.width / 2, cy: r.top + r.height / 2 });
    }
    return list;
}

// Up and down never cross between the side bar and the page (only left and
// right do): at the top of a page an entry of the menu sometimes won.
const sideOf = (el) => (el && typeof el.closest === 'function' && el.closest('.kaona__side') ? 'side' : 'page');

/** The neighbour in a direction: on the same row first for left and right, the closest one for up and down. */
export function neighbour(items, cur, dir) {
    let best = null;
    let bestScore = Infinity;
    const vertical = dir === 'UP' || dir === 'DOWN';
    const side = sideOf(cur.el);
    for (const c of items) {
        if (c.el === cur.el) continue;
        if (vertical && sideOf(c.el) !== side) continue;
        const dx = c.cx - cur.cx;
        const dy = c.cy - cur.cy;
        if (dir === 'LEFT' && dx >= -6) continue;
        if (dir === 'RIGHT' && dx <= 6) continue;
        if (dir === 'UP' && dy >= -6) continue;
        if (dir === 'DOWN' && dy <= 6) continue;
        let score;
        if (!vertical) {
            const sameRow = Math.abs(dy) < Math.max(cur.rect.height, c.rect.height) * 0.75;
            score = Math.abs(dx) + Math.abs(dy) * (sameRow ? 2.5 : 14);
        } else {
            score = Math.abs(dy) * 2 + Math.abs(dx) * 0.85;
        }
        if (score < bestScore) {
            bestScore = score;
            best = c;
        }
    }
    return best;
}

/**
 * The remote, on a TV only.
 * - `root()`: where the arrows move (the whole app);
 * - `content()`: the page without the side bar (where to aim after a new page).
 * Back is chained: Kaona's TV keyboard and lists first, then what was there (mobile.js).
 */
export function setupRemote({ root, content = root }) {
    let lastKey = '';
    let lastOutside = null;
    let pending = null;
    let selectedAt = 0;
    let selectedHash = '';
    const keyByPage = new Map();
    // A mouse on the box (the G502): while it is used, nothing moves by itself.
    let mouseMode = false;
    let mouseButtonAt = 0;
    let keyboardRef = null;
    // The slider taken in hand by OK (left and right set it), or null.
    let sliderOn = null;

    const fieldKind = (el) => {
        if (!el || el === document.body) return '';
        if (el.tagName === 'SELECT') return 'select';
        if (el.tagName === 'TEXTAREA' || el.isContentEditable) return 'text';
        if (el.tagName === 'INPUT') {
            const t = (el.type || 'text').toLowerCase();
            return ['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image'].includes(t) ? '' : 'text';
        }
        return '';
    };

    const visible = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 4 && r.height > 4;
    };
    function overlayRoot(sel = OVERLAYS) {
        const all = [...document.querySelectorAll(sel)].filter(visible);
        return all.length ? all[all.length - 1] : null;
    }

    function focus(el) {
        if (!el) return false;
        for (const old of document.querySelectorAll('.tv-focused')) old.classList.remove('tv-focused');
        el.classList.add('tv-focused');
        lastKey = keyOf(el);
        if (!el.closest(OVERLAYS)) {
            lastOutside = el;
            keyByPage.set(location.hash, lastKey);
        }
        try {
            el.focus({ preventScroll: true });
            el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        } catch {
            /* gone */
        }
        return true;
    }

    function move(dir) {
        const items = focusables(overlayRoot() || root());
        if (!items.length) return false;
        const active = document.querySelector('.tv-focused') || document.activeElement;
        const cur = items.find((i) => i.el === active);
        if (!cur) {
            // A window just closed: back on what opened it; a part drawn anew: on the same element.
            const free = !overlayRoot();
            const back = free && lastOutside && items.find((i) => i.el === lastOutside);
            const same = !back && items.find((i) => keyOf(i.el) === lastKey);
            const page = content();
            const first = !back && !same && free && page && items.find((i) => page.contains(i.el));
            return focus((back || same || first || items[0]).el);
        }
        const next = neighbour(items, cur, dir);
        return next ? focus(next.el) : false;
    }

    function leaveMouse() {
        if (!mouseMode) return;
        mouseMode = false;
        document.documentElement.classList.remove('is-mouse');
    }

    // OK on what is highlighted. A row (role="button", not a real button)
    // plays on Enter, as with a keyboard (views.js); a click there only selects it.
    function press(t) {
        selectedAt = Date.now();
        selectedHash = location.hash;
        const real = /^(BUTTON|A|INPUT|SELECT|SUMMARY)$/.test(t.tagName);
        if (!real && t.getAttribute('role') === 'button') {
            const ev = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true });
            t.dispatchEvent(ev);
            if (ev.defaultPrevented) return true;
        }
        t.click();
        return true;
    }

    function key(name) {
        if (name === 'SELECT' && (keyboardRef?.justPressed || Date.now() - mouseButtonAt < 700)) return true;
        leaveMouse();
        // In a text field, left and right go to the next field: one types with Kaona's keyboard.
        if (fieldKind(document.activeElement) === 'text' && (name === 'LEFT' || name === 'RIGHT')) return move(name);
        // A slider: OK takes it in hand (it lights up), left and right set it; OK, up or down let it go.
        const slider = document.querySelector('.tv-focused') || document.activeElement;
        const isSlider = slider instanceof HTMLInputElement && slider.type === 'range';
        if (sliderOn && (sliderOn !== slider || name === 'UP' || name === 'DOWN')) {
            sliderOn.classList.remove('tv-slider-on');
            sliderOn = null;
        }
        if (name === 'SELECT' && isSlider) {
            const on = sliderOn !== slider;
            slider.classList.toggle('tv-slider-on', on);
            sliderOn = on ? slider : null;
            return true;
        }
        if ((name === 'LEFT' || name === 'RIGHT') && isSlider && sliderOn === slider) {
            const min = Number(slider.min || 0);
            const max = Number(slider.max || 100);
            const step = Number(slider.step) > 0 ? Number(slider.step) : Math.max(1, (max - min) / 20);
            const next = Math.max(min, Math.min(max, Number(slider.value) + (name === 'RIGHT' ? step : -step)));
            if (next !== Number(slider.value)) {
                slider.value = String(next);
                slider.dispatchEvent(new Event('input', { bubbles: true }));
                slider.dispatchEvent(new Event('change', { bubbles: true }));
            }
            return true;
        }
        // OK in a field: Kaona's keyboard, or its list.
        if (name === 'SELECT' && fieldKind(document.activeElement)) return tapField();
        if (name === 'LEFT' || name === 'RIGHT' || name === 'UP' || name === 'DOWN') return move(name);
        if (name === 'SELECT') {
            const t = document.querySelector('.tv-focused') || document.activeElement;
            // Something opened on top (the now playing screen, a sheet) and the
            // highlight is still behind it: OK goes into it, never to the row behind.
            const ov = overlayRoot();
            if (ov && !(t && ov.contains(t))) return move('DOWN');
            if (t && t !== document.body && document.contains(t)) return press(t);
            return move('DOWN');
        }
        return false;
    }

    // Back: Kaona's TV keyboard or list closes first (Escape); then the page's
    // own Back (sheets, the now playing screen, the previous screen); then an
    // open menu or palette, which closes on Escape.
    const prevBack = typeof window.kaonaBack === 'function' ? window.kaonaBack : null;
    function back() {
        const esc = () => {
            const target = document.activeElement && document.activeElement !== document.body ? document.activeElement : document.body;
            target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
            setTimeout(restoreAfterOverlay, 80);
            return true;
        };
        if (overlayRoot(TV_OVERLAYS)) return esc();
        const handled = prevBack ? !!prevBack() : false;
        if (handled) {
            setTimeout(restoreAfterOverlay, 120);
            return true;
        }
        if (overlayRoot()) return esc();
        return false;
    }
    window.kaonaBack = back;
    window.__kaonaTvKey = key;
    document.documentElement.classList.add('is-tv');

    function restoreAfterOverlay() {
        if (mouseMode || overlayRoot()) return;
        const cur = document.querySelector('.tv-focused');
        if (cur && document.contains(cur) && visible(cur)) return;
        const items = focusables(root());
        const same = (lastOutside && items.find((i) => i.el === lastOutside)) || items.find((i) => keyOf(i.el) === keyOf(lastOutside));
        if (same) focus(same.el);
        else afterRender();
    }

    const enterMouse = () => {
        if (mouseMode) return;
        mouseMode = true;
        document.documentElement.classList.add('is-mouse');
        clearTimeout(pending);
        pending = null;
        for (const old of document.querySelectorAll('.tv-focused')) old.classList.remove('tv-focused');
    };
    window.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'mouse' && (e.movementX || e.movementY)) enterMouse();
    }, true);
    window.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse') {
            mouseButtonAt = Date.now();
            enterMouse();
        }
    }, true);
    window.addEventListener('pointerup', (e) => {
        if (e.pointerType === 'mouse') mouseButtonAt = Date.now();
    }, true);
    window.addEventListener('click', (e) => {
        const el = e.target;
        if (el instanceof Element && fieldKind(el) === 'text' && !el.closest('.tv-kbd')) keyboard.open(el);
    }, true);

    const keyboard = createTvKeyboard({ focus, fieldKind });
    keyboardRef = keyboard;
    // Lists (<select>): Android opened a huge system window on the box; a small one of Kaona's instead.
    const picker = createTvSelect({ focus });
    const grab = (e) => {
        const el = e.target;
        if (!(el instanceof HTMLSelectElement) || el.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.type === 'click') picker.open(el);
    };
    for (const type of ['pointerdown', 'mousedown', 'click']) window.addEventListener(type, grab, true);

    function tapField() {
        const el = document.activeElement;
        const kind = fieldKind(el);
        if (kind === 'text') return keyboard.open(el), true;
        if (kind === 'select') return picker.open(el), true;
        return false;
    }

    // A keyboard plugged into the box, and the emulator, send arrow keys.
    window.addEventListener('keydown', (e) => {
        if (fieldKind(document.activeElement) === 'text' && !keyboard.isOpen) return;
        const dir = { ArrowLeft: 'LEFT', ArrowRight: 'RIGHT', ArrowUp: 'UP', ArrowDown: 'DOWN' }[e.key];
        if (dir && !e.defaultPrevented) {
            e.preventDefault();
            leaveMouse();
            move(dir);
        }
    }, true);

    // After a new page or a page drawn anew: keep the highlight if it is still
    // there; else the same element (drawn anew), the one last used on this page
    // (Back), or, after OK changed the page, the first one of the page.
    function afterRender() {
        clearTimeout(pending);
        pending = null;
        if (mouseMode) return;
        const started = Date.now();
        const navigated = started - selectedAt < 1500 && location.hash !== selectedHash;
        const wanted = navigated ? [] : [lastKey, keyByPage.get(location.hash)].filter(Boolean);
        const step = () => {
            pending = null;
            if (mouseMode) return;
            const cur = document.querySelector('.tv-focused');
            if (cur && document.contains(cur) && visible(cur)) return;
            const ov = overlayRoot();
            const all = focusables(ov || root());
            for (const k of wanted) {
                const same = all.find((i) => keyOf(i.el) === k);
                if (same) return void focus(same.el);
            }
            const page = ov || content();
            const items = all.filter((i) => page && page.contains(i.el));
            const elapsed = Date.now() - started;
            if (items.length && (elapsed >= 300 || !wanted.length)) return void focus(items[0].el);
            if (elapsed < 3000) pending = setTimeout(step, 100);
            else if (all.length) focus(all[0].el);
        };
        pending = setTimeout(step, 60);
    }

    // The views replace the children of the page (app.js render): aim again.
    const main = content();
    if (main) new MutationObserver(() => afterRender()).observe(main, { childList: true });
    window.addEventListener('hashchange', () => afterRender());
    // The now playing screen and the sheets: their first button, then back where one was.
    new MutationObserver(() => {
        const ov = overlayRoot();
        const cur = document.querySelector('.tv-focused');
        if (ov && !(cur && ov.contains(cur))) {
            clearTimeout(pending);
            pending = setTimeout(() => {
                const o = overlayRoot();
                const c = document.querySelector('.tv-focused');
                if (!mouseMode && o && !(c && o.contains(c))) {
                    const items = focusables(o);
                    if (items.length) focus(items[0].el);
                }
            }, 250);
        } else if (!ov && cur && !document.contains(cur)) {
            setTimeout(restoreAfterOverlay, 80);
        }
    }).observe(document.body, { childList: true, attributes: true, attributeFilter: ['class', 'open'], subtree: false });
    afterRender();
    return { afterRender };
}

// The list of a <select> on the TV: its options as buttons, the chosen one lit.
function createTvSelect({ focus }) {
    let pop = null;
    let target = null;

    function close(refocus = true) {
        const el = target;
        if (pop) pop.remove();
        pop = null;
        target = null;
        if (refocus && el && document.contains(el) && !document.documentElement.classList.contains('is-mouse')) focus(el);
    }

    function choose(value) {
        const el = target;
        close();
        if (!el || el.value === value) return;
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function open(el) {
        close(false);
        target = el;
        pop = document.createElement('div');
        pop.className = 'tv-select';
        pop.setAttribute('role', 'listbox');
        let current = null;
        for (const opt of el.options) {
            if (opt.disabled || opt.hidden) continue;
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'tv-select__item' + (opt.value === el.value ? ' is-selected' : '');
            b.textContent = opt.textContent;
            b.setAttribute('data-tv-key', `opt:${opt.value}`);
            b.addEventListener('click', (e) => {
                e.stopPropagation();
                choose(opt.value);
            });
            if (opt.value === el.value) current = b;
            pop.append(b);
        }
        document.body.append(pop);
        // Against the field: below if there is room, else above; never off the screen.
        const r = el.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const w = Math.max(r.width, 220);
        pop.style.minWidth = `${Math.min(w, vw - 32)}px`;
        pop.style.left = `${Math.max(16, Math.min(r.left, vw - Math.min(w, vw - 32) - 16))}px`;
        const ph = pop.offsetHeight;
        const below = vh - r.bottom - 16;
        const top = ph <= below ? r.bottom + 6 : Math.max(16, r.top - ph - 6);
        pop.style.top = `${Math.min(top, vh - ph - 16)}px`;
        pop.style.maxHeight = `${vh - 32}px`;
        const first = current || pop.querySelector('.tv-select__item');
        if (first) {
            focus(first);
            first.scrollIntoView({ block: 'nearest' });
        }
    }

    window.addEventListener('keydown', (e) => {
        if (pop && e.key === 'Escape') {
            e.preventDefault();
            e.stopImmediatePropagation();
            close();
        }
    }, true);
    window.addEventListener('pointerdown', (e) => {
        if (pop && e.target instanceof Node && !pop.contains(e.target) && !(e.target instanceof HTMLSelectElement)) close(false);
    }, true);

    return { open, close };
}

// Kaona's keyboard on the TV: its keys are buttons, the remote moves on them
// as anywhere else and a mouse clicks them. The text goes to the field that
// opened it, with an "input" event as real typing; Google's keyboard stays
// closed (inputmode="none"). Its labels are signs, the same in every language.
function createTvKeyboard({ focus, fieldKind }) {
    let target = null;
    let veil = null;
    let preview = null;
    let symbols = false;
    let upper = false;
    let pointerPressAt = 0;

    document.addEventListener('focusin', (e) => {
        const el = e.target;
        if (el instanceof Element && fieldKind(el) === 'text' && !el.closest('.tv-kbd')) el.setAttribute('inputmode', 'none');
    }, true);

    const alive = () => target && document.contains(target);

    function showValue() {
        if (!preview || !target) return;
        const v = target.value || '';
        preview.textContent = v ? (target.type === 'password' ? '•'.repeat(v.length) : v) : target.placeholder || '';
        preview.classList.toggle('is-placeholder', !v);
    }

    function changed() {
        target.dispatchEvent(new Event('input', { bubbles: true }));
        showValue();
    }

    // Where to write: at the caret if the field has the focus (a mouse), else at the end.
    function caret() {
        const v = target.value || '';
        try {
            if (document.activeElement === target && typeof target.selectionStart === 'number') return [target.selectionStart, target.selectionEnd];
        } catch {
            /* email or number: no caret */
        }
        return [v.length, v.length];
    }

    function place(pos) {
        try {
            target.setSelectionRange(pos, pos);
        } catch {
            /* none */
        }
    }

    function insert(text) {
        if (!alive()) return close(false);
        const v = target.value || '';
        const [start, end] = caret();
        const max = target.maxLength > 0 ? target.maxLength : Infinity;
        if (v.length - (end - start) + text.length > max) return;
        target.value = v.slice(0, start) + text + v.slice(end);
        place(start + text.length);
        if (upper) {
            upper = false;
            draw();
        }
        changed();
    }

    function erase() {
        if (!alive()) return close(false);
        const v = target.value || '';
        const [start, end] = caret();
        if (start === end && start === 0) return;
        const from = start === end ? start - 1 : start;
        target.value = v.slice(0, from) + v.slice(end);
        place(from);
        changed();
    }

    // Done: as Enter on a real keyboard (the pages listen to keydown Enter), then it closes.
    function submit() {
        if (!alive()) return close(false);
        const el = target;
        close(false);
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
        el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        if (el.form && typeof el.form.requestSubmit === 'function') {
            try {
                el.form.requestSubmit();
            } catch {
                /* none */
            }
        }
    }

    function button(label, onPress, cls = '', id = label) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tv-kbd__key' + (cls ? ' ' + cls : '');
        b.textContent = label;
        b.setAttribute('data-tv-key', 'kbd:' + id.toLowerCase());
        b.addEventListener('mousedown', (e) => e.preventDefault());
        // A mouse: the key under the pointer, as soon as the button is released.
        b.addEventListener('pointerup', (e) => {
            if (e.pointerType !== 'mouse' && e.pointerType !== 'touch') return;
            e.preventDefault();
            pointerPressAt = Date.now();
            onPress();
        });
        b.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (Date.now() - pointerPressAt < 600) return;
            onPress();
        });
        return b;
    }

    function draw() {
        if (!veil) return;
        const keys = veil.querySelector('.tv-kbd__keys');
        const cur = document.querySelector('.tv-kbd .tv-focused');
        const keepKey = cur ? cur.getAttribute('data-tv-key') : null;
        keys.textContent = '';
        for (const row of symbols ? KBD_SYMBOLS : KBD_LETTERS) {
            const r = document.createElement('div');
            r.className = 'tv-kbd__row';
            for (const k of row) {
                const ch = upper && !symbols ? k.toUpperCase() : k;
                r.append(button(ch, () => insert(ch)));
            }
            keys.append(r);
        }
        const last = document.createElement('div');
        last.className = 'tv-kbd__row';
        last.append(
            button('⇧', () => { upper = !upper; symbols = false; draw(); }, 'tv-kbd__key--wide' + (upper ? ' is-on' : ''), 'shift'),
            button(symbols ? 'abc' : '&123', () => { symbols = !symbols; draw(); }, 'tv-kbd__key--wide', 'symbols'),
            button('␣', () => insert(' '), 'tv-kbd__key--space', 'space'),
            button('⌫', () => erase(), 'tv-kbd__key--wide', 'erase'),
            button('OK', () => submit(), 'tv-kbd__key--wide tv-kbd__key--ok', 'ok'),
            button('✕', () => close(), 'tv-kbd__key--wide', 'close'),
        );
        keys.append(last);
        if (keepKey) {
            const same = [...keys.querySelectorAll('.tv-kbd__key')].find((b) => b.getAttribute('data-tv-key') === keepKey) || keys.querySelector('.tv-kbd__key');
            if (same) focus(same);
        }
    }

    function open(el) {
        if (!el || fieldKind(el) !== 'text') return;
        el.setAttribute('inputmode', 'none');
        target = el;
        if (!veil) {
            veil = document.createElement('div');
            veil.className = 'tv-kbd';
            veil.setAttribute('role', 'dialog');
            preview = document.createElement('div');
            preview.className = 'tv-kbd__preview';
            const keys = document.createElement('div');
            keys.className = 'tv-kbd__keys';
            veil.append(preview, keys);
            document.body.append(veil);
            symbols = false;
            upper = false;
            draw();
        }
        showValue();
        try {
            const r = el.getBoundingClientRect();
            const top = veil.getBoundingClientRect().top;
            if (r.top < 0 || r.bottom > top - 8) el.scrollIntoView({ block: 'start' });
        } catch {
            /* none */
        }
        // The remote starts on the « a »; a mouse clicks where it wants.
        if (!document.documentElement.classList.contains('is-mouse')) {
            const first = veil.querySelector('.tv-kbd__row:nth-child(2) .tv-kbd__key') || veil.querySelector('.tv-kbd__key');
            if (first) focus(first);
        }
    }

    function close(refocus = true) {
        const el = target;
        if (veil) veil.remove();
        veil = null;
        preview = null;
        target = null;
        if (refocus && el && document.contains(el) && !document.documentElement.classList.contains('is-mouse')) focus(el);
    }

    window.addEventListener('keydown', (e) => {
        if (veil && e.key === 'Escape') {
            e.preventDefault();
            e.stopImmediatePropagation();
            close();
        }
    }, true);

    return {
        open,
        close,
        get justPressed() {
            return Date.now() - pointerPressAt < 600;
        },
        get isOpen() {
            return !!veil;
        },
    };
}

// The page's width on the TV. The box draws 1920 × 1080 at a density of 2:
// the page had 960 × 540 CSS px only, too big. It gets 1920, which the web
// view shrinks to fill the screen (MainActivity: useWideViewPort): one pixel
// of the page for one pixel of the box's picture, the sharpest.
export const TV_WIDTH = 1920;

export function applyTvViewport(width = TV_WIDTH) {
    const meta = document.querySelector('meta[name="viewport"]');
    if (!meta) return;
    const screenCss = (window.screen && window.screen.width) || 960;
    const scale = Math.min(1, screenCss / width).toFixed(4);
    meta.setAttribute('content', `width=${width}, initial-scale=${scale}, minimum-scale=${scale}, maximum-scale=${scale}, user-scalable=no, viewport-fit=cover`);
}
