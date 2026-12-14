// The window's edges on Linux (window-controls.js edgeAt): where a press
// resizes the frameless window, and in which direction. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { edgeAt } from '../src/app/window-controls.js';

export async function windowEdgeTests(test) {
    await test('window edges: 5 px on each side and the corners, nothing inside', () => {
        assert.equal(edgeAt(640, 400, 1280, 820), '');
        assert.equal(edgeAt(1278, 400, 1280, 820), 'East');
        assert.equal(edgeAt(1274, 400, 1280, 820), '', 'six pixels in: the page');
        assert.equal(edgeAt(0, 400, 1280, 820), 'West');
        assert.equal(edgeAt(640, 2, 1280, 820), 'North');
        assert.equal(edgeAt(640, 819, 1280, 820), 'South');
        assert.equal(edgeAt(1, 1, 1280, 820), 'NorthWest');
        assert.equal(edgeAt(1279, 819, 1280, 820), 'SouthEast');
    });
}
