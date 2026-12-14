// Google TV (src/app/tv.js): the remote's arrows pick the right neighbour,
// up and down never leave the page for the side bar, and the box is known
// by MainActivity's bridge. Run by scripts/check.mjs.

import assert from 'node:assert/strict';

export async function tvTests(test) {
    const { neighbour, isAndroidTv } = await import('../src/app/tv.js');

    // An element as neighbour() sees it: a box, and whether it is in the side bar.
    const item = (name, x, y, w = 100, h = 40, side = false) => ({
        el: { name, closest: (sel) => (side && sel === '.kaona__side' ? {} : null) },
        rect: { left: x, top: y, width: w, height: h },
        cx: x + w / 2,
        cy: y + h / 2,
    });

    await test('tv: the arrows go to the closest element on their side, never from the page to the side bar by up or down', () => {
        const menu = [item('Accueil', 0, 100, 200, 40, true), item('Recherche', 0, 150, 200, 40, true)];
        const cards = [item('A', 300, 100), item('B', 420, 100), item('C', 300, 200), item('D', 420, 200)];
        const all = [...menu, ...cards];
        assert.equal(neighbour(all, cards[0], 'RIGHT').el.name, 'B');
        assert.equal(neighbour(all, cards[0], 'DOWN').el.name, 'C');
        assert.equal(neighbour(all, cards[1], 'LEFT').el.name, 'A');
        assert.equal(neighbour(all, cards[0], 'LEFT').el.name, 'Accueil', 'left reaches the side bar');
        assert.equal(neighbour(all, cards[0], 'UP'), null, 'nothing above the first row: the side bar is not chosen');
        assert.equal(neighbour(all, menu[0], 'DOWN').el.name, 'Recherche');
        assert.equal(neighbour(all, menu[1], 'DOWN'), null, 'down in the side bar stays in it');
    });

    await test('tv: the box is known by MainActivity’s bridge, a phone is not', () => {
        const had = 'window' in globalThis;
        if (!had) globalThis.window = globalThis;
        try {
            window.KaonaTv = { isTv: () => true };
            assert.equal(isAndroidTv(), true);
            window.KaonaTv = { isTv: () => false };
            assert.equal(isAndroidTv(), false);
            delete window.KaonaTv;
            assert.equal(isAndroidTv(), false);
        } finally {
            delete globalThis.KaonaTv;
            if (!had) delete globalThis.window;
        }
    });
}
