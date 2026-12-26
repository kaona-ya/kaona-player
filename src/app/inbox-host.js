// The messages and the Hub drawn in Kaona Video's frame (Lucas, 25 Nov.: « en mode Vidéo, le bouton Messages me
// renvoie en Musique »; « un Hub en Vidéo »). Both frames of Kaona Player are of the same origin: Video hands this
// frame an element of its own page (inbox-video.js of kaona-video), and the very panel of inbox.js, the very Hub
// of hub-view.js, are drawn into it: one client, one poll, nothing written twice. Their look comes along in a
// shadow root carrying this page's CSS, so that neither page's rules reach the other's; the colours are Video's
// (custom properties go through the shadow's edge: its --k-accent, its --k-fg).
//
// The CSS goes as a constructed sheet (the CSSOM: the CSP's style-src 'self' refuses a <style>, not this), made
// once per Video page; an older web view without constructed sheets gets this page's <link>s cloned instead.

// Video's document → its CSSStyleSheet of this page's CSS (by document: the frame's window stays the same object
// when Video's page loads again, and a sheet is its document's only).
const sheets = new WeakMap();

// From inside a shadow root, `html[…]` matches nothing: the light theme's rules ask the holder instead (sameTheme).
const LIGHT = /html\[data-theme="light"\](?::not\(\.is-tv\))?(?=[\s>+~,{])/g;

/** All of this page's CSS as text (the rules each sheet lets us read; @import is not allowed in a constructed sheet). */
function cssText() {
    const out = [];
    for (const s of Array.from(document.styleSheets)) {
        let rules = null;
        try { rules = s.cssRules; } catch { rules = null; }
        if (!rules) continue;
        for (const r of Array.from(rules)) if (!/^@import/i.test(r.cssText)) out.push(r.cssText.replace(LIGHT, ':host([data-theme="light"])'));
    }
    return out.join('\n');
}

// A module loaded later brings its CSS later (a stylesheet more): the sheet is made again from this page's CSS.
const madeWith = new WeakMap(); // the sheet → how many stylesheets this page had then
function sheetFor(win) {
    let sheet = sheets.get(win.document);
    if (sheet) {
        if (madeWith.get(sheet) !== document.styleSheets.length) {
            try { sheet.replaceSync(cssText()); madeWith.set(sheet, document.styleSheets.length); } catch { /* as it was */ }
        }
        return sheet;
    }
    try {
        if (!win.CSSStyleSheet || !('adoptedStyleSheets' in win.Document.prototype)) return null;
        sheet = new win.CSSStyleSheet();
        sheet.replaceSync(cssText());
        madeWith.set(sheet, document.styleSheets.length);
        sheets.set(win.document, sheet);
        return sheet;
    } catch { return null; }
}

/** Video's sheet made again if this page has CSS it lacks (the Hub's, loaded when first asked). */
export function refreshLook(win) { try { sheetFor(win); } catch { /* as it was */ } }

/** The holder says its page's theme, now and when it changes. */
function sameTheme(win, holder) {
    const page = win.document.documentElement;
    const say = () => { const v = page.dataset.theme || 'dark'; if (holder.dataset.theme !== v) holder.dataset.theme = v; };
    say();
    try { new win.MutationObserver(say).observe(page, { attributes: true, attributeFilter: ['data-theme'] }); } catch { /* the theme of now */ }
}

/** `holder` (an element of Video's page) with its shadow root, this page's look in it; the root. */
export function shadowOf(win, holder) {
    const root = holder.shadowRoot || holder.attachShadow({ mode: 'open' });
    if (root.__kaonaStyled) return root;
    const sheet = sheetFor(win);
    if (sheet) root.adoptedStyleSheets = [sheet];
    else {
        for (const el of Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))) {
            const c = win.document.createElement(el.tagName.toLowerCase());
            if (el.tagName === 'LINK') { c.rel = 'stylesheet'; c.href = el.href; } else c.textContent = el.textContent;
            root.append(c);
        }
    }
    root.__kaonaStyled = true;
    sameTheme(win, holder);
    // Typing in a field in there: Video's shortcuts (on its window: « / », « ? », the space, the arrows) see the
    // holder as the target, not the field, and would take the keys. Stopped at the root's edge; capture-phase
    // listeners (the panel's Échap) still hear them.
    const typing = (e) => {
        const el = typeof e.composedPath === 'function' ? e.composedPath()[0] : e.target;
        if (el && el.nodeType === 1 && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) e.stopPropagation();
    };
    for (const type of ['keydown', 'keypress', 'keyup']) root.addEventListener(type, typing);
    return root;
}

/** Kaona Player's shell, or null (Kaona Music on its own). */
export function playerShell() {
    try { return window.parent !== window && window.parent.kaonaPlayer ? window.parent.kaonaPlayer : null; } catch { return null; }
}

/** Is Kaona Player showing Video now? */
export function videoShown() {
    const kp = playerShell();
    return !!(kp && kp.mode === 'video');
}

/**
 * A route of Kaona Music asked from Video's side (a profile, a Last.fm friend, a Blend, Réglages): Kaona Player
 * goes to Music on that screen. `/hub` stays in Video (its own #/hub).
 */
export function musicRoute(route, videoWin) {
    const r = String(route || '');
    if (/^\/hub\/?$/.test(r) && videoWin) { try { videoWin.location.hash = '#/hub'; return true; } catch { /* below */ } }
    const kp = playerShell();
    if (kp && typeof kp.openIn === 'function' && kp.openIn('music', '#' + (r.startsWith('/') ? r : '/' + r))) return true;
    try { location.hash = '#' + r; } catch { /* nothing more */ }
    return false;
}

// What this page puts on its own <body> while Video shows (compat.js's sheet, the share menu): carried into
// Video's holder, else it opens out of sight. Its Échap stays this page's; its own buttons and backdrop close it.
const CARRIED = /\b(sa-sheet-wrap|kshare-pop)\b/;
let watcher = null;
let carryTo = null;
export function carryPopupsTo(root) {
    carryTo = root;
    if (watcher || typeof MutationObserver !== 'function' || !document.body) return;
    watcher = new MutationObserver((list) => {
        if (!carryTo || !carryTo.host || !carryTo.host.isConnected || !videoShown()) return;
        for (const m of list) for (const n of Array.from(m.addedNodes)) {
            if (n.nodeType === 1 && n.parentNode === document.body && CARRIED.test(n.className || '')) carryTo.append(n);
        }
    });
    watcher.observe(document.body, { childList: true });
}
