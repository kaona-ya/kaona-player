// The end of a list, as on the iPhone (Android only): pulled past its bottom,
// the page follows the finger with a growing resistance, then springs back,
// instead of Android's own stretch (switched off in mobile.css, .os-android).
// The top keeps the pull to refresh (mobile.js), as on the iPhone.

// UIScrollView's rubber band: the further, the harder (0.55, as iOS).
export const rubber = (d, size) => (1 - 1 / ((d * 0.55) / size + 1)) * size;

export function setupBounce(scroller) {
    if (!scroller || scroller.__bounce) return;
    scroller.__bounce = true;
    let startY = 0;
    let offset = 0;
    let active = false;

    const atBottom = () => scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
    const set = (px, animate) => {
        scroller.style.transition = animate ? 'transform .45s cubic-bezier(.2, .9, .25, 1)' : 'none';
        scroller.style.transform = px ? `translate3d(0, ${-px}px, 0)` : '';
    };

    scroller.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) return;
        startY = e.touches[0].clientY;
        active = false;
        offset = 0;
    }, { passive: true });

    scroller.addEventListener('touchmove', (e) => {
        if (e.touches.length !== 1) return;
        const pulled = startY - e.touches[0].clientY; // > 0: the finger goes up, past the end
        if (!active) {
            if (pulled <= 0 || !atBottom()) { startY = e.touches[0].clientY; return; }
            active = true;
            startY = e.touches[0].clientY;
            return;
        }
        offset = Math.max(0, rubber(Math.max(0, pulled), scroller.clientHeight));
        set(offset, false);
    }, { passive: true });

    const release = () => {
        if (!active) return;
        active = false;
        offset = 0;
        set(0, true);
    };
    scroller.addEventListener('touchend', release, { passive: true });
    scroller.addEventListener('touchcancel', release, { passive: true });
}
