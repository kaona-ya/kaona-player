// Scroll bars seen only while something scrolls (Lucas, 20 Nov., on the -43): a box that
// scrolls gets « k-scrolling » and --k-sb at 1, and 900 ms after its last move its bar fades
// out (--k-sb down to 0). theme.css draws the thumb from them; the bars hidden for good there
// stay hidden. One listener for every box: scroll does not bubble, but it is seen on the way
// down (capture).

const SHOW_MS = 900;
const FADE_MS = 360;
const live = new Map(); // element → { timer, raf }

function scroller(target, doc) {
    if (!target) return null;
    if (target === doc) return doc.scrollingElement || doc.documentElement;
    return target.nodeType === 1 ? target : null;
}

function show(el, root) {
    let s = live.get(el);
    if (!s) { s = { timer: 0, raf: 0 }; live.set(el, s); }
    if (s.raf) { cancelAnimationFrame(s.raf); s.raf = 0; }
    if (!el.classList.contains('k-scrolling')) el.classList.add('k-scrolling');
    // Not on <html>: its style is watched (the shell copies the accent from it).
    if (el !== root) el.style.setProperty('--k-sb', '1');
    clearTimeout(s.timer);
    s.timer = setTimeout(() => fade(el, root, s), SHOW_MS);
}

function fade(el, root, s) {
    s.timer = 0;
    el.classList.remove('k-scrolling');
    if (el === root || typeof requestAnimationFrame !== 'function') { done(el, root); return; }
    const t0 = performance.now();
    const step = (now) => {
        const k = Math.min(1, (now - t0) / FADE_MS);
        if (k >= 1 || !el.isConnected) { done(el, root); return; }
        el.style.setProperty('--k-sb', (1 - k * k).toFixed(3));
        s.raf = requestAnimationFrame(step);
    };
    s.raf = requestAnimationFrame(step);
}

function done(el, root) {
    if (el !== root) el.style.removeProperty('--k-sb');
    live.delete(el);
}

export function setupScrollReveal(doc = typeof document !== 'undefined' ? document : null) {
    if (!doc || doc.__kaonaScrollReveal) return;
    doc.__kaonaScrollReveal = true;
    const root = doc.documentElement;
    doc.addEventListener('scroll', (e) => {
        const el = scroller(e.target, doc);
        if (el) show(el, root);
    }, { capture: true, passive: true });
}

setupScrollReveal();
