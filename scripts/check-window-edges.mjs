// The window's edges on Windows and Linux (window-controls.js edgeAt): where a press
// resizes the frameless window, and in which direction. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { edgeAt } from '../src/app/window-controls.js';

export async function windowEdgeTests(test) {
    await test('window edges: 8 px on each side and the corners, nothing inside', () => {
        assert.equal(edgeAt(640, 400, 1280, 820), '');
        assert.equal(edgeAt(1278, 400, 1280, 820), 'East');
        assert.equal(edgeAt(1270, 400, 1280, 820), '', 'ten pixels in: the page');
        assert.equal(edgeAt(0, 400, 1280, 820), 'West');
        assert.equal(edgeAt(640, 2, 1280, 820), 'North');
        assert.equal(edgeAt(640, 819, 1280, 820), 'South');
        assert.equal(edgeAt(1, 1, 1280, 820), 'NorthWest');
        assert.equal(edgeAt(1279, 819, 1280, 820), 'SouthEast');
    });
}
