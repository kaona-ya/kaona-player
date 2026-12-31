// Small DOM helpers. No framework: the player module is vanilla and so is the
// Uppwind site, and the app stays portable between the shells.

/// `url("…")` for a style set through the CSSOM (h's `style` object): quotes and backslashes escaped, line
/// breaks dropped, '' without an address. A cover from another device stays one property, never more
/// declarations.
export function cssUrl(u) {
    const s = String(u || '').replace(/[\n\r\f]/g, '');
    return s ? `url("${s.replace(/[\\"]/g, (c) => '\\' + c)}")` : '';
}

export function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
        for (const [k, v] of Object.entries(attrs)) {
            if (v == null || v === false) continue;
            if (k === 'class') el.className = v;
            // Styles go through the CSSOM: the CSP (style-src 'self') refuses a
            // style attribute, not el.style. Custom properties need setProperty.
            else if (k === 'style') {
                if (typeof v === 'object') {
                    for (const [p, val] of Object.entries(v)) {
                        if (p.startsWith('--')) el.style.setProperty(p, String(val));
                        else el.style[p] = val;
                    }
                } else {
                    el.style.cssText = String(v);
                }
            }
            else if (k === 'dataset') Object.assign(el.dataset, v);
            else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
            else if (v === true) el.setAttribute(k, '');
            else el.setAttribute(k, String(v));
        }
    }
    for (const c of children.flat(Infinity)) {
        if (c == null || c === false) continue;
        el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
}

export function clear(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
}

export function fmtTime(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    const m = Math.floor(s / 60);
    const sec = s % 60;
    if (m >= 60) return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    return `${m}:${String(sec).padStart(2, '0')}`;
}

export function fmtDuration(ms) {
    const min = Math.round((Number(ms) || 0) / 60000);
    if (min >= 60) return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
    return `${min} min`;
}

// `eager`: asked at once, for the first cards of a rail (a lazy picture off
// the right edge waits for the scroll, and shows late on a phone).
// `ahead`: asked well before it scrolls in (loadAhead, on its row): the
// phone's own lazy loading waits until it is almost on screen, and a quick
// scroll down a playlist showed empty squares (Lucas, 6 Nov.).
import { isSpotifyCover, strictCover } from './spotify-brand.js';

export function art(url, { cls = 'card__art', alt = '', eager = false, ahead = false } = {}) {
    const empty = () => h('div', { class: cls + ' art--empty', 'aria-hidden': 'true' }, '♪');
    if (!url) return empty();
    // A cover that no longer loads (gone from the server, offline) shows the ♪, not a hole.
    const later = ahead && typeof IntersectionObserver === 'function';
    const img = h('img', { class: cls, alt, decoding: 'async', ...(isSpotifyCover(url) ? { 'data-svc': 'spotify' } : {}), ...(later ? { 'data-src': url } : { src: url, loading: eager ? 'eager' : 'lazy' }) });
    img.addEventListener('error', () => { if (img.parentNode) img.replaceWith(empty()); }, { once: true });
    fadeInLate(img);
    return img;
}

// A cover that took its time (the network, a lazy one scrolled to) fades in
// over its place instead of popping (Lucas, 7 nov.: « premium »); one already
// in memory, as on a screen drawn again, shows at once, untouched.
const stillMotion = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
export function fadeInLate(img) {
    if (!img || typeof img.animate !== 'function') return img;
    const born = performance.now();
    img.addEventListener('load', () => {
        if (performance.now() - born < 90 || (stillMotion && stillMotion.matches) || !img.isConnected) return;
        img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    }, { once: true });
    return img;
}

// The covers of a row (art `ahead`) asked when the row comes within two
// screens of the view. The row is watched, not the picture: a row off screen
// is not laid out (content-visibility), its picture has no box to watch.
// `now`: asked at once (the first screen of a list).
let aheadIO = null;
const askCovers = (el) => { for (const img of el.querySelectorAll('img[data-src]')) { img.src = img.dataset.src; img.removeAttribute('data-src'); } };
export function loadAhead(el, { now = false } = {}) {
    if (!el || typeof IntersectionObserver !== 'function') return el;
    if (now) { askCovers(el); return el; }
    if (!aheadIO) aheadIO = watchAhead(askCovers, '1600px 0px');
    aheadIO.observe(el);
    return el;
}

/// `seen(el)` once for each element observed, when it comes within `margin` of the view. The margin of the window
/// alone says nothing where the page scrolls in a frame of its own (.kaona__main on a computer): the frame's margin
/// too, or, for a browser that does not know it, a second watch from that frame.
export function watchAhead(seen, margin) {
    const all = [];
    const hit = (entries) => {
        for (const e of entries) {
            if (!e.isIntersecting) continue;
            for (const io of all) io.unobserve(e.target);
            seen(e.target);
        }
    };
    all.push(new IntersectionObserver(hit, { rootMargin: margin, scrollMargin: margin }));
    if (!('scrollMargin' in IntersectionObserver.prototype)) {
        const frame = document.querySelector('.kaona__main');
        if (frame) all.push(new IntersectionObserver(hit, { root: frame, rootMargin: margin }));
    }
    return { observe: (el) => { for (const io of all) io.observe(el); }, unobserve: (el) => { for (const io of all) io.unobserve(el); } };
}

// A cover at the size it is shown: Subsonic takes `size`, Jellyfin
// `maxWidth`; other addresses (local files, Uppwind) stay as they are.
// Four covers in a square (a Kaona playlist's, library.playlistCovers); fewer
// than four: the first one alone.
export function mosaic(urls, { cls = 'card__art', size = 0 } = {}) {
    const list = (urls || []).filter(Boolean);
    // A strict account's Spotify covers are never cut into a collage: the first one, whole.
    if (list.length < 4 || list.some(strictCover)) return art(thumb(list[0], size), { cls });
    return h('div', { class: cls + ' art-mosaic', 'aria-hidden': 'true' },
        ...list.slice(0, 4).map((u) => art(thumb(u, size ? Math.round(size / 2) : 0), { cls: 'art-mosaic__cell' })));
}

export function thumb(url, size) {
    if (!url || !size) return url;
    let u = String(url).replace(/([?&])size=\d+/, `$1size=${size}`).replace(/([?&])maxWidth=\d+/, `$1maxWidth=${size}`);
    // The public covers (radios, suggestions, Discover) come at 500 to 1000 px:
    // a row of 40 px loaded them whole (Lucas, 4 Nov.: radios slow to show).
    const px = size * 2;
    if (/dzcdn\.net\/images\//.test(u)) u = u.replace(/\/\d{2,4}x\d{2,4}(-[^/]*\.jpg)$/, `/${[120, 250, 500, 1000].find((n) => n >= px) || 1000}x${[120, 250, 500, 1000].find((n) => n >= px) || 1000}$1`);
    else if (/sndcdn\.com\//.test(u)) u = u.replace(/-(t500x500|original|t300x300|large|crop)\.(jpg|png)/, px <= 100 ? '-large.$2' : px <= 300 ? '-t300x300.$2' : '-t500x500.$2');
    else if (/mzstatic\.com\//.test(u)) u = u.replace(/\/\d{2,4}x\d{2,4}(bb|cc)?\.(jpg|png|webp)$/, `/${Math.min(1000, Math.max(60, px))}x${Math.min(1000, Math.max(60, px))}bb.$2`);
    // Spotify's covers carry their size in the address (64, 300, 640 px): a
    // small one was shown big on Home's cards (Lucas, 9 Nov.: blurry covers).
    else if (/i\.scdn\.co\/image\/ab67616d0000(4851|1e02|b273)/.test(u)) u = u.replace(/ab67616d0000(4851|1e02|b273)/, px <= 64 ? 'ab67616d00004851' : px <= 300 ? 'ab67616d00001e02' : 'ab67616d0000b273');
    // Last.fm's: /i/u/34s/, 64s, 174s, 300x300 → the size asked.
    else if (/lastfm\.freetls\.fastly\.net\/i\/u\/(34s|64s|174s|300x300|770x0)\//.test(u)) u = u.replace(/\/i\/u\/(34s|64s|174s|300x300|770x0)\//, px <= 64 ? '/i/u/64s/' : px <= 300 ? '/i/u/300x300/' : '/i/u/770x0/');
    // YouTube's: the 120 px one to the 480 px one (always there).
    else if (/i\.ytimg\.com\/vi\//.test(u) && px > 120) u = u.replace(/\/(default|mqdefault)\.jpg/, '/hqdefault.jpg');
    return u;
}

// cyrb53: a fast 53-bit string hash, enough for stable ids from paths and names.
export function hash(str, seed = 0) {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
    h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
    h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function lastSegment(path) {
    const parts = String(path || '').split(/[\\/]+/).filter(Boolean);
    return parts[parts.length - 1] || path;
}
