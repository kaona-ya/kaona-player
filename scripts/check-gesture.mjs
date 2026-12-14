// The phone's gesture engine (src/app/gesture.js, Lucas, 8 nov.: « premium »):
// the rubber band, the projection of a release, the finger's speed over its
// last 80 ms, and an end whose curve starts at that speed. Run by
// scripts/check.mjs.

import assert from 'node:assert/strict';
import { rubberBand, project, sample, velocityOf, settleDuration, settleEasing, motion, translate } from '../src/app/gesture.js';

// The slope at 0 and the top of a CSS cubic-bezier string.
const bezier = (s) => s.match(/cubic-bezier\(([^)]+)\)/)[1].split(',').map(Number);

export async function gestureTests(test) {
    await test('gesture: the rubber band resists, half speed at first, never past its limit', () => {
        assert.equal(rubberBand(0, 40), 0);
        assert.ok(Math.abs(rubberBand(1, 40) - 0.55) < 0.01, 'half speed (0.55) at first');
        assert.ok(rubberBand(100, 40) < 40 && rubberBand(10000, 40) < 40, 'never past the limit');
        assert.ok(rubberBand(10000, 40) > 39, 'but tends to it');
        assert.equal(rubberBand(-100, 40), -rubberBand(100, 40), 'the same upwards');
        assert.ok(rubberBand(200, 40) > rubberBand(100, 40), 'further still moves a little');
        assert.equal(rubberBand(50, 0), 0);
    });

    await test('gesture: a release projected 0.2 s ahead', () => {
        assert.equal(project(100, 0), 100);
        assert.equal(project(100, 0.5), 200);
        assert.equal(project(100, -1), -100);
        assert.equal(project(30, undefined), 30);
    });

    await test('gesture: the finger\'s speed over its last 80 ms', () => {
        assert.equal(velocityOf([]), 0);
        assert.equal(velocityOf([[10, 0]]), 0, 'one sample: no speed');
        // 1 px/ms, then the last 80 ms at 2 px/ms: only those count.
        const pts = [];
        for (let t = 0; t <= 100; t += 10) sample(pts, t, t);
        for (let t = 110; t <= 200; t += 10) sample(pts, 100 + (t - 100) * 2, t);
        assert.ok(Math.abs(velocityOf(pts) - 2) < 1e-9);
        assert.ok(pts.length < 21, 'old samples are dropped');
        // Held still 120 ms before letting go: it had stopped.
        assert.equal(velocityOf(pts, 320), 0);
        // Upwards: negative.
        assert.equal(velocityOf([[0, 0], [-40, 40], [-80, 80]]), -1);
    });

    await test('gesture: the end takes 140 to 420 ms, quicker with a flick', () => {
        assert.equal(settleDuration(0, 1), 0, 'nowhere to go');
        for (const [d, v] of [[5, 0], [300, 0], [3000, 0], [300, 5], [300, -2], [-300, -1]]) {
            const ms = settleDuration(d, v);
            assert.ok(ms >= 140 && ms <= 420, `${d} px at ${v}: ${ms} ms`);
        }
        assert.ok(settleDuration(300, 4) < settleDuration(300, 0), 'a flick toward the end shortens it');
        assert.equal(settleDuration(300, -1), settleDuration(300, 0), 'a finger going away does not');
        assert.equal(settleDuration(-300, -4), settleDuration(300, 4), 'either way');
    });

    await test('gesture: the curve starts at the finger\'s speed, no bounce without momentum', () => {
        // 300 px at 0.8 px/ms: the slope at 0 is v × duration / distance.
        const ms = settleDuration(300, 0.8);
        const [x1, y1, x2, y2] = bezier(settleEasing(300, 0.8, ms));
        assert.ok(Math.abs(y1 / x1 - (0.8 * ms) / 300) < 0.01, 'initial slope = release speed');
        assert.equal(y2, 1, 'it ends at rest');
        assert.ok(x2 < 1 && y1 <= 1, 'no overshoot');
        // Momentum past the end (fast, short way): a small overshoot only.
        const fast = bezier(settleEasing(40, 3, settleDuration(40, 3)));
        assert.ok(fast[1] > 1 && fast[1] <= 1.15, 'a little past the end');
        assert.ok(bezier(settleEasing(40, 3, 140, { overshoot: false }))[1] <= 1, 'none when not wanted');
        // A finger going the other way: the curve first goes on with it, a little.
        assert.ok(bezier(settleEasing(-100, 0.3, 215))[1] < 0);
        assert.ok(bezier(settleEasing(-100, 50, 215))[1] >= -0.5, 'bounded');
        // From where the finger stopped: no initial speed.
        assert.equal(bezier(settleEasing(100, 0, 215))[1], 0);
        assert.equal(settleEasing(0, 1, 200), 'linear');
        assert.ok(x1 >= 0 && x1 <= 1, 'a valid cubic-bezier');
    });

    await test('gesture: motion and translate', () => {
        const m = motion(0, 300, 1);
        assert.equal(m.duration, settleDuration(300, 1));
        assert.match(m.easing, /^cubic-bezier\(/);
        assert.equal(translate('x', 12), 'translate3d(12px, 0, 0)');
        assert.equal(translate('y', -4), 'translate3d(0, -4px, 0)');
    });
}
