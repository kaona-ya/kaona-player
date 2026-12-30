// The configured MyDiscover page in Kaona, shown as Digging:
// its grid of playlists, its Spotify session. Its saved albums and playlists
// are in Kaona's side bar (digging.js), each pick opened in the page; asked
// with ?embed=kaona, the site leaves out its own side bar and footer. Not
// drawn here: the page is a webview of its own laid over the content area
// (embed.rs), a top-level page, so its Spotify sign-in works and stays (the
// site's cookies, in Kaona's profile). For the administrator's Kaolu Account only,
// on the desktop (Windows, macOS, Linux), and only when the build has the page's address.

import { h } from './dom.js';
import { serviceUrl } from '../config/services.js';
import { watchLayers } from './overlay-signal.js';

/// The page's address from the build's configuration ('' when none is set up).
export const mydiscoverUrl = () => serviceUrl('mydiscover');

/// The administrator's account (isAdmin of kaona-api's GET /v1/auth/me, kaona-client), on a desktop that can lay
/// a webview over the page. Not said yet (null), or another account: no.
export function canMyDiscover(platform, kaona) {
    const admin = !!kaona && typeof kaona.isAdmin === 'function' && kaona.isAdmin() === true;
    return admin && !!mydiscoverUrl() && !!platform && typeof platform.embedShow === 'function';
}

const SHEET_INSET = 6;
const onSheet = () => typeof document !== 'undefined' && !!document.documentElement && !!document.documentElement.classList && document.documentElement.classList.contains('k-sheet');

let shown = false;
let watching = null;
let layers = null; // what lies over its place (overlay-signal.js)

/// Hidden when another screen shows (kept: back at once, still signed in).
export function hideMyDiscover(platform) {
    if (!shown) return;
    shown = false;
    if (watching) { watching.disconnect(); watching = null; }
    if (layers) { layers.end(); layers = null; }
    window.removeEventListener('resize', onResize);
    if (platform && platform.embedHide) platform.embedHide().catch(() => {});
}

let place = () => null;
function onResize() { const r = place(); if (r && plat) plat.embedBounds(r).catch(() => {}); if (layers) layers.look(); }
let plat = null;

// The pick the page is asked for ({ kind: album|playlist|liked|home, id }),
// and the one it has (its first address, or a pick embed.rs handed over).
// The screen is drawn again on every library event: only a new pick is sent,
// else the page would reload its grid each time.
let wanted = null;
let lastKey = null;
let sending = null;
let nonce = 0;
let forceNext = false; // a click in the side bar: sent even if it is the last pick
// A Kaona playlist (digging-kaona.js): its list rides in the fragment (`kaona=<data>`), known by its
// signature; a changed list is a new pick. Pending while Kaona reads it: nothing sent yet.
const keyOf = (s) => s.kind + ':' + (s.sig || s.id || '');
const fragmentOf = (s) => (s.kind === 'album' || s.kind === 'playlist' || s.kind === 'kaona' ? s.kind + '=' + s.id : s.kind);
const pending = (s) => !!s && (s.pending === true || (s.kind === 'kaona' && !s.id));

// Kaona's playlists as tiles of the page's grid (digging-kaona.js tilesData: { data, sig }): they ride with
// every pick sent (`&lists=`), so a page still loading gets them, and go alone when they change.
let tiles = null;
let tilesSent = null; // the signature the page has
let tilesSending = null;

async function send(again = false) {
    if (!shown || !plat || typeof plat.embedSelect !== 'function') return;
    if (!wanted || pending(wanted)) return sendTiles();
    const sel = wanted;
    const key = keyOf(sel);
    if (forceNext) { again = true; forceNext = false; }
    if (!again && (key === lastKey || key === sending)) return sendTiles();
    sending = key;
    const t = tiles;
    try {
        // False: the page is not there yet (signing in to Spotify, say); asked again at the next render.
        if ((await plat.embedSelect({ kind: sel.kind, id: sel.id || '', ...(t ? { lists: t.data } : {}), n: ++nonce })) === true) {
            lastKey = key;
            if (t) tilesSent = t.sig;
        }
    } catch (e) { console.warn('[digging]', e); }
    finally { if (sending === key) sending = null; }
    return sendTiles();
}
// The tiles alone, when the page lacks the last ones.
async function sendTiles() {
    const t = tiles;
    if (!t || t.sig === tilesSent || t.sig === tilesSending || !shown || !plat || typeof plat.embedSelect !== 'function') return;
    tilesSending = t.sig;
    try {
        if ((await plat.embedSelect({ kind: 'lists', id: t.data, n: ++nonce })) === true) tilesSent = t.sig;
    } catch (e) { console.warn('[digging]', e); }
    finally { if (tilesSending === t.sig) tilesSending = null; }
}

/// The item already picked clicked again (the side bar's Digging): the page
/// opens it again, from wherever it went since.
export function reselectDigging() { send(true); }

/// A Digging item clicked from another screen: the page opens it even if it
/// was the last pick (the page may have gone elsewhere since, an artist).
export function pickDigging() { forceNext = true; }

/// The screen: an empty page whose place the webview takes. `select`: what
/// the route asks the page for (digging.js diggingSelectOf), or a Kaona
/// playlist's list (digging-kaona.js open), pending while it is made.
export function viewMyDiscover({ platform, main, select = null, lists = null }) {
    plat = platform;
    const sel = select || { kind: 'home' };
    wanted = sel;
    // `lists`: Kaona's playlists as the grid's tiles (digging-kaona.js tilesData), or null.
    tiles = lists && lists.data ? lists : null;
    const host = h('div', { class: 'embed-host', 'aria-label': 'Digging' });
    place = () => {
        const r = (main || host).getBoundingClientRect();
        // Under the window's top strip (window-controls.js): it keeps its
        // double click (maximize) and its buttons, above the page's Log Out.
        const bar = typeof document !== 'undefined' && typeof document.querySelector === 'function' ? document.querySelector('.k-winbar') : null;
        const shownBar = bar && (typeof getComputedStyle !== 'function' || getComputedStyle(bar).display !== 'none');
        const top = Math.max(r.top, shownBar ? bar.getBoundingClientRect().bottom : 0);
        // On Kaolu Player's sheet the content has round corners: laid this far in, a square fits inside them (a radius
        // of 20 px leaves 5.9 px at each corner).
        const in_ = onSheet() ? SHEET_INSET : 0;
        return { x: r.left + in_, y: top + in_, width: Math.max(1, r.width - 2 * in_), height: Math.max(1, r.bottom - top - 2 * in_) };
    };
    // Once on screen: the webview at the content area's place, following its size.
    requestAnimationFrame(() => {
        if (!host.isConnected) return;
        shown = true;
        // Made now: the pick rides in its first address. Already there: sent if new.
        // Pochette vivante on: the page drops its own background, the webview
        // is see-through (embed.rs) and the living cover shows behind it.
        const root = document.documentElement;
        // The same on the sheet where a webview can be see-through: the sheet itself is the page's background.
        const clear = (root && root.dataset && root.dataset.living === 'on') || (onSheet() && platform.os === 'windows');
        const living = clear ? '&living=1' : '';
        const t = tiles;
        const pick = sel.kind !== 'home' && !pending(sel);
        const hash = pick ? fragmentOf(sel) + (t ? '&lists=' + t.data : '') : t ? 'lists=' + t.data : '';
        const url = mydiscoverUrl() + '?embed=kaona' + living + (hash ? '#' + hash + '&n=0' : '');
        platform.embedShow({ url, ...place() })
            .then((created) => { if (created === true) { if (pick) lastKey = keyOf(sel); if (t) tilesSent = t.sig; } return send(); })
            .catch((e) => console.warn('[mydiscover]', e));
        if (watching) watching.disconnect();
        if (typeof ResizeObserver === 'function') { watching = new ResizeObserver(onResize); watching.observe(main || host); }
        window.removeEventListener('resize', onResize);
        window.addEventListener('resize', onResize);
        // The webview is above everything Kaolu draws: it steps aside while a menu or a dialog is over its
        // place, and comes back as it was.
        if (layers) layers.end();
        layers = watchLayers({
            place: () => place(),
            said: (over) => {
                if (!shown) return;
                const p = over ? platform.embedHide() : platform.embedShow({ url, ...place() });
                Promise.resolve(p).catch((e) => console.warn('[mydiscover]', e));
            },
        });
    });
    return host;
}
