// A small gesture engine for the phone (Lucas, 8 nov.: « premium »), after
// Apple's « Designing Fluid Interfaces » (WWDC18): a drag starts after 10 px
// (hysteresis), follows the finger 1:1, and on release the movement goes on
// at the finger's own speed instead of a fixed CSS transition that ignores
// it. The helpers are pure (scripts/check-gesture.mjs tries them); animateTo
// drives an element with the Web Animations API, on `transform` only, which
// WebKit runs at 120 Hz on ProMotion (opacity and filter stay at 60).

// The finger's travel before a gesture starts and picks its axis.
export const HYSTERESIS = 10;
// How far ahead a release is projected (ms) and the speed of a flick (px/ms).
export const PROJECT_MS = 200;
export const FLICK = 0.45;
// The finger's speed is read over its last 80 ms: older moves say nothing
// about the release, a pause before it means it stopped.
export const VELOCITY_WINDOW = 80;

// Past a limit the drag resists, as iOS's rubber band: half speed at first,
// never further than `limit`. offset' = (d·L·c)/(L + c·|d|), c = 0.55.
export function rubberBand(d, limit, c = 0.55) {
    if (!d || !(limit > 0)) return 0;
    return (d * limit * c) / (limit + c * Math.abs(d));
}

// Where a release would end if it carried on: position + velocity × 0.2 s.
export function project(pos, velocity, ms = PROJECT_MS) {
    return pos + (velocity || 0) * ms;
}

// Keeps the samples of a drag ([value, timeMs]), the recent ones only.
export function sample(points, value, t) {
    points.push([value, t]);
    while (points.length > 2 && points[0][1] < t - VELOCITY_WINDOW * 1.5) points.shift();
    return points;
}

// The finger's velocity in px/ms over the last 80 ms before `now` (the last
// sample's time by default). Fewer than two samples in it: the finger had
// stopped, 0.
export function velocityOf(points, now) {
    if (!points || !points.length) return 0;
    const end = now == null ? points[points.length - 1][1] : now;
    const recent = points.filter((p) => p[1] >= end - VELOCITY_WINDOW && p[1] <= end);
    if (recent.length < 2) return 0;
    const a = recent[0];
    const b = recent[recent.length - 1];
    return b[1] > a[1] ? (b[0] - a[0]) / (b[1] - a[1]) : 0;
}

// How long the end takes: a short way or a fast finger, quickly. A flick
// toward the target makes it decelerate from the finger's speed (twice the
// average speed of an ease-out); without one, a little more for a longer way.
export function settleDuration(distance, velocity) {
    const dist = Math.abs(distance);
    if (dist < 0.5) return 0;
    const toward = (velocity || 0) * Math.sign(distance);
    const natural = 180 + dist * 0.35;
    const flick = toward > 0.05 ? (2 * dist) / toward : Infinity;
    return Math.round(Math.max(140, Math.min(420, natural, flick)));
}

const round = (n) => Math.round(n * 1000) / 1000;

// A cubic-bezier whose slope at the start is the finger's speed: progress is
// distance/duration per ms, so the slope is velocity × duration / distance.
// It ends at rest, without bounce; only momentum past the end (a slope the
// curve cannot reach without passing 1) overshoots a little, damping-like.
export function settleEasing(distance, velocity, duration, { overshoot = true } = {}) {
    if (!distance || !duration) return 'linear';
    const slope = ((velocity || 0) * duration) / distance;
    const top = overshoot ? 1.15 : 1;
    let x1 = 0.25;
    if (slope * x1 > top) x1 = Math.max(0.04, top / slope);
    const y1 = Math.max(-0.5, Math.min(top, slope * x1));
    return `cubic-bezier(${round(x1)}, ${round(y1)}, 0.35, 1)`;
}

// Both at once, for the elements that move along with the one driven.
export function motion(from, to, velocity, opts) {
    const duration = reducedMotion() ? 0 : settleDuration(to - from, velocity);
    return { duration, easing: settleEasing(to - from, velocity, duration, opts) };
}

export function reducedMotion() {
    try { return !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch { return false; }
}

export const translate = (axis, v) => (axis === 'x' ? `translate3d(${v}px, 0, 0)` : `translate3d(0, ${v}px, 0)`);

// Moves `el` from `from` to `to` (px on `axis`) at the release `velocity`.
// The final transform is set inline first, so when the animation ends (it
// fills nothing) the element simply stays there; onDone then runs. Reduced
// motion: there at once. Returns the timing, for the elements that follow.
export function animateTo(el, { from, to, velocity = 0, axis = 'y', onDone, overshoot = true } = {}) {
    const m = motion(from, to, velocity, { overshoot });
    if (el._kGesture) { const a = el._kGesture; el._kGesture = null; a.cancel(); }
    el.style.transform = translate(axis, to);
    if (!m.duration || typeof el.animate !== 'function') { if (onDone) onDone(); return m; }
    const a = el.animate([{ transform: translate(axis, from) }, { transform: translate(axis, to) }], m);
    el._kGesture = a;
    a.onfinish = () => {
        if (el._kGesture !== a) return;
        el._kGesture = null;
        if (onDone) onDone();
    };
    return m;
}

// An element still on its way (another gesture waits for it to end).
export const isAnimating = (el) => !!(el && el._kGesture);
