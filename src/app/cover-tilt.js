// A cover that leans toward the pointer, as a card held in the hand: the
// playlist's cover opened in the middle of the window (Lucas, 6 nov.) and the
// computer's full-screen « now playing ». `el` leans, `area` follows the
// pointer (the whole overlay, the whole screen). Nothing moves under
// prefers-reduced-motion or on a touch screen.
// With `float` (the full-screen player), the cover keeps flying when the
// mouse rests or hides: it drifts by itself between soft angles, and takes
// the pointer back where it is (Lucas, 17 Nov.: « un effet de displacement
// de l'orientation, même quand la souris est idle »).

const MAX_DEG = 9;
const FLOAT_DEG = 8;
const IDLE_MS = 2500;
const BLEND_MS = 1600;

// With `touch` (a cover opened big, Lucas 21 nov.: « l'orienter en faisant un drag avec mes doigts »), a finger
// held on a touch screen leans it the same way, and it comes back when the finger leaves; a drag of more
// than a few pixels sets `el.kaonaDragged`, so that the tap which closes the overlay is not taken for one.
export function attachTilt(el, area = el, { float = false, touch = false } = {}) {
    if (!el || !area || typeof window === 'undefined') return () => {};
    const reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    if (reduced || (coarse && !touch)) return () => {};
    el.classList.add('k-tilt');
    let frame = 0;
    let want = null;
    const paint = () => {
        frame = 0;
        if (!want) return;
        const r = el.getBoundingClientRect();
        if (!r.width) return;
        // From the cover's centre, reaching the edges of the area: −1 … 1.
        const a = area.getBoundingClientRect();
        const reachX = Math.max(r.width / 2, Math.max(r.left + r.width / 2 - a.left, a.right - r.left - r.width / 2));
        const reachY = Math.max(r.height / 2, Math.max(r.top + r.height / 2 - a.top, a.bottom - r.top - r.height / 2));
        const nx = Math.max(-1, Math.min(1, (want.x - (r.left + r.width / 2)) / reachX));
        const ny = Math.max(-1, Math.min(1, (want.y - (r.top + r.height / 2)) / reachY));
        el.style.setProperty('--tilt-x', `${(-ny * MAX_DEG).toFixed(2)}deg`);
        el.style.setProperty('--tilt-y', `${(nx * MAX_DEG).toFixed(2)}deg`);
        el.style.setProperty('--tilt-gx', `${(50 + nx * 40).toFixed(1)}%`);
        el.style.setProperty('--tilt-gy', `${(50 + ny * 40).toFixed(1)}%`);
        el.classList.add('is-tilting');
    };
    // ---- the flight on its own (float) ----
    // Three slow waves of unrelated periods per axis: never the same pose twice in a row, never a jerk.
    let idleTimer = 0;
    let flyFrame = 0;
    let flyFrom = null; // the pose when the pointer went still, blended away over BLEND_MS
    let flyAt = 0;
    const angle = (name) => parseFloat(el.style.getPropertyValue(name)) || 0;
    const wave = (t, a, b, c) => (Math.sin(t / a) * 0.55 + Math.sin(t / b + 1.3) * 0.3 + Math.sin(t / c + 2.1) * 0.15);
    const fly = (now) => {
        flyFrame = 0;
        // Off screen (the full screen closed, the app hidden): wait without drawing.
        if (!el.isConnected || !el.getBoundingClientRect().width || document.hidden) {
            stopFlight();
            if (el.isConnected) restLater();
            return;
        }
        const t = now / 1000;
        let x = wave(t, 5.3, 2.9, 1.7) * FLOAT_DEG;
        let y = wave(t + 40, 6.1, 3.7, 2.3) * FLOAT_DEG;
        const k = Math.min(1, (now - flyAt) / BLEND_MS);
        const ease = k * k * (3 - 2 * k);
        if (flyFrom && ease < 1) {
            x = flyFrom.x + (x - flyFrom.x) * ease;
            y = flyFrom.y + (y - flyFrom.y) * ease;
        }
        el.style.setProperty('--tilt-x', `${x.toFixed(2)}deg`);
        el.style.setProperty('--tilt-y', `${y.toFixed(2)}deg`);
        el.style.setProperty('--tilt-gx', `${(50 + (y / MAX_DEG) * 40).toFixed(1)}%`);
        el.style.setProperty('--tilt-gy', `${(50 - (x / MAX_DEG) * 40).toFixed(1)}%`);
        flyFrame = requestAnimationFrame(fly);
    };
    const startFlight = () => {
        if (!float || flyFrame) return;
        flyFrom = { x: angle('--tilt-x'), y: angle('--tilt-y') };
        flyAt = performance.now();
        el.classList.add('is-tilting', 'is-floating');
        flyFrame = requestAnimationFrame(fly);
    };
    const stopFlight = () => {
        clearTimeout(idleTimer);
        if (flyFrame) cancelAnimationFrame(flyFrame);
        flyFrame = 0;
        el.classList.remove('is-floating');
    };
    const restLater = () => {
        if (!float) return;
        clearTimeout(idleTimer);
        idleTimer = setTimeout(startFlight, IDLE_MS);
    };

    // ---- a finger (touch) ----
    let finger = null; // { id, x, y }
    const down = (e) => {
        if (!touch || e.pointerType !== 'touch' || finger) return;
        finger = { id: e.pointerId, x: e.clientX, y: e.clientY };
        el.kaonaDragged = false;
    };
    const fingerMove = (e) => {
        if (!finger || e.pointerId !== finger.id) return;
        if (Math.hypot(e.clientX - finger.x, e.clientY - finger.y) > 8) el.kaonaDragged = true;
        want = { x: e.clientX, y: e.clientY };
        if (!frame) frame = requestAnimationFrame(paint);
    };
    const up = (e) => {
        if (!finger || e.pointerId !== finger.id) return;
        finger = null;
        leave();
    };
    const move = (e) => {
        if (e.pointerType === 'touch') { fingerMove(e); return; }
        if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
        stopFlight();
        want = { x: e.clientX, y: e.clientY };
        if (!frame) frame = requestAnimationFrame(paint);
        restLater();
    };
    const leave = () => {
        want = null;
        stopFlight();
        el.classList.remove('is-tilting');
        el.style.setProperty('--tilt-x', '0deg');
        el.style.setProperty('--tilt-y', '0deg');
        restLater();
    };
    area.addEventListener('pointermove', move, { passive: true });
    area.addEventListener('pointerleave', leave, { passive: true });
    if (touch) {
        area.addEventListener('pointerdown', down, { passive: true });
        area.addEventListener('pointerup', up, { passive: true });
        area.addEventListener('pointercancel', up, { passive: true });
        // The page must not scroll under the finger that leans the cover.
        el.style.touchAction = 'none';
    }
    // Floating from the start: no mouse moved yet (the remote, a screen opened by itself).
    restLater();
    return () => {
        area.removeEventListener('pointermove', move);
        area.removeEventListener('pointerleave', leave);
        area.removeEventListener('pointerdown', down);
        area.removeEventListener('pointerup', up);
        area.removeEventListener('pointercancel', up);
        if (frame) cancelAnimationFrame(frame);
        stopFlight();
        want = null;
        el.classList.remove('is-tilting');
        el.style.setProperty('--tilt-x', '0deg');
        el.style.setProperty('--tilt-y', '0deg');
        el.classList.remove('k-tilt');
    };
}
