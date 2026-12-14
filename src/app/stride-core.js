// « Suivre ma foulée » (Lucas, 13 Nov.: « si je cours lentement, ça joue le
// titre un tout petit peu lentement ; si j'accélère, ça accélère le rythme ;
// et si je sprinte, alors ça joue en speed-up »): from the runner's cadence
// (steps per minute, the phone's pedometer) to the speed of the music.
//
// Nothing here touches the page nor the phone (tests: scripts/check-stride.mjs):
// - the settings and their bounds (`cleanStride`);
// - the curve, a few points joined by straight lines (`curve`, `speedAt`): 1×
//   while walking or standing, the slowest speed in a slow jog, 1× around
//   « mon allure normale », the fast speed above it, the sprint's past its
//   threshold. No step in it: a cadence that wavers never makes the speed jump;
// - the glide (`createGlide`): a cadence far from the last one must be said
//   twice (one odd sample is ignored), the last one stands a few seconds when
//   the phone says nothing, then the runner has stopped, and the speed goes to
//   its target little by little.
//
// The iPhone's engine runs the same glide itself (KaonaStride, at the end of
// WidgetBridge.swift), since the page sleeps screen locked: it gets the curve
// and the glide's numbers from here (`engineArgs`), and stride.js shows what
// it says. A change to `createGlide` is a change to KaonaStrideGlide too
// (scripts/check-stride-swift.mjs compares the two on the Mac).

export const DEFAULTS = Object.freeze({ ref: 160, sprintAt: 185, slow: 0.9, fast: 1.15, sprint: 1.3, sense: 'normal', keepPitch: false });

/// What the sliders allow: steps per minute, and speeds.
export const LIMITS = Object.freeze({
    ref: Object.freeze([120, 200]),
    sprintAt: Object.freeze([130, 230]),
    slow: Object.freeze([0.8, 1]),
    fast: Object.freeze([1, 1.3]),
    sprint: Object.freeze([1, 1.5]),
});

/// The least the sprint's threshold stands above the normal cadence.
export const SPRINT_GAP = 10;

/// « Sensibilité »: how few steps per minute away from the normal cadence
/// give the whole change (`span`), how wide the cadence counted as normal is
/// (`dead`, each side), and how many seconds the speed takes to get there
/// (`tau`: two thirds of the way in that time).
export const SENSES = Object.freeze({
    soft: Object.freeze({ span: 26, dead: 4, tau: 7 }),
    normal: Object.freeze({ span: 18, dead: 3, tau: 4 }),
    lively: Object.freeze({ span: 12, dead: 2, tau: 2.5 }),
});

/// Seconds the last cadence stands when the phone says nothing more.
export const HOLD = 8;
/// Steps per minute: a sample further than this from the last one is only
/// believed when the next one says the same.
export const JUMP = 25;
/// The speed is at its target once this close.
export const SNAP = 0.002;

const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const r2 = (v) => Math.round(v * 100) / 100;

export function cleanStride(s) {
    const o = s && typeof s === 'object' ? s : {};
    const ref = Math.round(clamp(num(o.ref, DEFAULTS.ref), ...LIMITS.ref));
    const sprintAt = Math.round(clamp(num(o.sprintAt, DEFAULTS.sprintAt), Math.max(LIMITS.sprintAt[0], ref + SPRINT_GAP), LIMITS.sprintAt[1]));
    const slow = r2(clamp(num(o.slow, DEFAULTS.slow), ...LIMITS.slow));
    const fast = r2(clamp(num(o.fast, DEFAULTS.fast), ...LIMITS.fast));
    const sprint = r2(clamp(num(o.sprint, DEFAULTS.sprint), Math.max(LIMITS.sprint[0], fast), LIMITS.sprint[1]));
    const sense = Object.prototype.hasOwnProperty.call(SENSES, o.sense) ? o.sense : DEFAULTS.sense;
    return { ref, sprintAt, slow, fast, sprint, sense, keepPitch: !!o.keepPitch };
}

/// Under this cadence the runner walks (or stands): the music at 1×.
export const walkBelow = (cfg) => clamp(cfg.ref - 40, 90, 125);

/// The curve: [steps per minute, speed] points, the cadences rising.
export function curve(settings) {
    const c = cleanStride(settings);
    const s = SENSES[c.sense];
    const walk = walkBelow(c);
    const raw = [
        [walk, 1],
        [walk + 10, c.slow],
        [c.ref - s.span, c.slow],
        [c.ref - s.dead, 1],
        [c.ref + s.dead, 1],
        [Math.min(c.ref + s.span, c.sprintAt - 2), c.fast],
        [c.sprintAt, c.fast],
        [c.sprintAt + 5, c.sprint],
    ];
    // Close settings may cross two points: each one stays after the one before.
    const out = [];
    for (const [x, y] of raw) out.push([out.length ? Math.max(x, out[out.length - 1][0] + 1) : x, y]);
    return out;
}

/// The speed the curve gives at a cadence: flat before its first point and
/// after its last one.
export function speedAt(points, cadence) {
    if (!points || !points.length) return 1;
    const c = num(cadence, 0);
    if (c <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) {
        const [x1, y1] = points[i];
        if (c <= x1) {
            const [x0, y0] = points[i - 1];
            return y0 + ((y1 - y0) * (c - x0)) / (x1 - x0);
        }
    }
    return points[points.length - 1][1];
}

/// What the runner is doing, for the screen: 'still', 'walk', 'slow',
/// 'steady', 'fast' or 'sprint'.
export function zoneOf(settings, cadence) {
    const c = cleanStride(settings);
    const v = num(cadence, 0);
    if (v < 30) return 'still';
    if (v < walkBelow(c)) return 'walk';
    const dead = SENSES[c.sense].dead;
    if (v < c.ref - dead) return 'slow';
    if (v <= c.ref + dead) return 'steady';
    return v < c.sprintAt ? 'fast' : 'sprint';
}

/// The glide. `sample(t, cadence)` as the phone says a cadence (t in seconds,
/// any clock), `stopped(t)` when it says the runner paused, `step(t)` a few
/// times a second: the speed now, its target, the cadence believed.
export function createGlide({ points, tau = SENSES.normal.tau, hold = HOLD, jump = JUMP, start = 1 } = {}) {
    let pts = points || [];
    let rise = tau > 0 ? tau : SENSES.normal.tau;
    let cadence = null;   // the one believed; null before the first
    let pending = null;   // one far from it, waiting to be said again
    let heardAt = null;   // when the phone last spoke
    let steppedAt = null;
    let speed = num(start, 1);
    return {
        /// New settings while running: the cadence and the speed stay.
        tune({ points: p, tau: k } = {}) {
            if (p && p.length) pts = p;
            if (k > 0) rise = k;
        },
        sample(t, c) {
            if (typeof c !== 'number' || !Number.isFinite(c) || c < 0) return;
            heardAt = t;
            const near = (a, b) => Math.abs(a - b) <= jump;
            if (near(c, cadence == null ? 0 : cadence) || (pending != null && near(c, pending))) {
                cadence = c;
                pending = null;
            } else {
                pending = c;
            }
        },
        stopped(t) {
            heardAt = t;
            cadence = 0;
            pending = null;
        },
        step(t) {
            if (heardAt != null && t - heardAt > hold) { cadence = 0; pending = null; }
            const target = cadence == null ? 1 : speedAt(pts, cadence);
            const dt = steppedAt == null ? 0 : Math.max(0, t - steppedAt);
            steppedAt = t;
            speed += (target - speed) * (1 - Math.exp(-dt / rise));
            if (Math.abs(target - speed) < SNAP) speed = target;
            return { speed, target, cadence };
        },
    };
}

/// What the engine needs to run the glide itself (the `stride` command).
export function engineArgs(settings) {
    const c = cleanStride(settings);
    // `ref` and `sprintAt` are for its journal only: the curve says it all.
    return { points: curve(c), tau: SENSES[c.sense].tau, hold: HOLD, jump: JUMP, keepPitch: c.keepPitch, ref: c.ref, sprintAt: c.sprintAt };
}
