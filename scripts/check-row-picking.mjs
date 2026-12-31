// Several songs of a list picked with a finger (src/app/row-picking.js). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');

export async function rowPickingTests(test) {
    const { stillThere } = await import('../src/app/row-picking.js').catch(async () => {
        // Its style sheet is Vite's: the function alone, read from the file.
        const src = read('src/app/row-picking.js').match(/export const stillThere = .*;/)[0];
        return import('data:text/javascript,' + encodeURIComponent(src));
    });

    await test('songs picked: the ticks follow a list drawn again, and a place that has another song is let go', () => {
        const songs = ['a', 'b', 'c', 'b'].map((id) => ({ id }));
        const kept = new Map([[3, 'b'], [0, 'a']]);
        assert.deepEqual(stillThere(kept, songs), [0, 3], 'in the order of the list, the same song twice apart');
        assert.deepEqual(stillThere(kept, songs.slice(1)), [], 'the first one was taken out: nothing is ticked by mistake');
        assert.deepEqual(stillThere(kept, []), []);
    });

    await test('songs picked: a tap ticks the row, and its swipe, its long press and its grip wait', () => {
        const m = read('src/app/mobile.js');
        assert.match(m, /if \(pickingIn\(row\)\) return false;/);
        assert.match(m, /kaonaReorder !== 'function' \|\| pickingIn\(list\)\) return false;/);
        assert.match(m, /if \(picking\(\) && [^\n]*return stopPicking\(\);/, 'the back button ends it');
    });
}
