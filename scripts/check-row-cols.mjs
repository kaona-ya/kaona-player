// The columns of a list of songs on a computer (row-cols.js): the order a click on a title gives, the widths
// dragged and kept. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { nextSort, safeCols, colVars, draggedCols, readCols, saveCols, COLS_DEFAULT, COLS_LIMITS, COLS_KEY } from '../src/app/row-cols.js';
import { olderKept, keepOlder, periodAhead, LF_OLD_KEY } from '../src/app/lastfm-days-cache.js';

export async function rowColsTests(test) {
    await test('rows: « Date d’ajout » sorts the newest first, then the oldest, then the list’s own order', () => {
        let s = nextSort({ key: '', dir: 0 }, 'added');
        assert.deepEqual(s, { key: 'added', dir: -1 }, 'first click: the newest first');
        s = nextSort(s, 'added');
        assert.deepEqual(s, { key: 'added', dir: 1 }, 'second: the oldest first');
        s = nextSort(s, 'added');
        assert.deepEqual(s, { key: '', dir: 0 }, 'third: the playlist’s order');
        // The other columns: A to Z (or the shortest) first, the other way, then the list’s order: the same three clicks.
        for (const key of ['title', 'sub', 'time']) {
            const a = nextSort({ key: '', dir: 0 }, key);
            assert.deepEqual(a, { key, dir: 1 });
            assert.deepEqual(nextSort(a, key), { key, dir: -1 });
            assert.deepEqual(nextSort(nextSort(a, key), key), { key: '', dir: 0 });
        }
        assert.deepEqual(nextSort({ key: 'title', dir: -1 }, 'added'), { key: 'added', dir: -1 }, 'another column: its own first direction');
    });

    await test('rows: the columns’ widths dragged by their edge, within bounds, kept on the device', () => {
        assert.deepEqual(safeCols(null), COLS_DEFAULT);
        assert.deepEqual(safeCols({ share: 9, added: -4 }), { share: COLS_LIMITS.share[1], added: COLS_LIMITS.added[0] });
        assert.deepEqual(safeCols({ share: 'x', added: NaN }), COLS_DEFAULT);
        assert.deepEqual(colVars(COLS_DEFAULT), { '--col-title': '1.000fr', '--col-sub': '1.000fr', '--col-added': '136px' }, 'the default: the list as it was, the date wide enough to be read');
        const at = { title: 400, sub: 400, added: 136 };
        // The edge between the title and the album, dragged 100 px to the right: the title grows as the album shrinks.
        const wider = draggedCols(COLS_DEFAULT, 'title', 100, at);
        assert.equal(wider.share, 500 / 800);
        assert.equal(wider.added, 136, 'the date is not touched');
        assert.equal(colVars(wider)['--col-title'], '1.250fr');
        assert.equal(colVars(wider)['--col-sub'], '0.750fr');
        // Neither column of text under 110 px, nor the share out of its bounds.
        assert.equal(draggedCols(COLS_DEFAULT, 'title', 5000, at).share, (800 - 110) / 800 > 0.8 ? 0.8 : (800 - 110) / 800);
        assert.equal(draggedCols(COLS_DEFAULT, 'title', -5000, at).share, 0.2);
        // The date's left edge dragged 60 px to the left: 60 px wider; to the right: narrower, never under its least.
        assert.equal(draggedCols(COLS_DEFAULT, 'added', -60, at).added, 196);
        assert.equal(draggedCols(COLS_DEFAULT, 'added', 500, at).added, COLS_LIMITS.added[0]);
        assert.equal(draggedCols(COLS_DEFAULT, 'added', -5000, at).added, COLS_LIMITS.added[1]);
        // A narrow window: the date takes no more than the two columns of text can give.
        assert.equal(draggedCols(COLS_DEFAULT, 'added', -200, { title: 130, sub: 130, added: 136 }).added, 136 + 40);
        // Kept on the device, read back safe.
        const kept = new Map();
        const storage = { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => kept.set(k, v) };
        assert.deepEqual(readCols(storage), COLS_DEFAULT);
        saveCols(wider, storage);
        assert.deepEqual(JSON.parse(kept.get(COLS_KEY)), wider);
        assert.deepEqual(readCols(storage), wider);
        kept.set(COLS_KEY, '{oops');
        assert.deepEqual(readCols(storage), COLS_DEFAULT, 'a broken value: the default');
    });

    await test('calendar: an older period is kept on the device, shown at once the next time, the one before read ahead', () => {
        const kept = new Map();
        let room = Infinity;
        const storage = { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => { if (v.length > room) throw new Error('full'); kept.set(k, v); } };
        const answer = (n) => ({ offset: n, days: { ['2025-0' + n + '-01']: n }, tops: { ['2025-0' + n + '-01']: [['Burial', n]] }, since: null, total: n, maxOffset: 9 });
        assert.equal(olderKept(storage, 'lucas', 1), null, 'nothing yet');
        assert.equal(keepOlder(storage, 'lucas', 1, answer(1), 1000), true);
        assert.equal(keepOlder(storage, 'lucas', 2, answer(2), 2000), true);
        const one = olderKept(storage, 'lucas', 1);
        assert.deepEqual(one.days, { '2025-01-01': 1 });
        assert.deepEqual(one.tops, { '2025-01-01': [['Burial', 1]] });
        assert.equal(one.maxOffset, 9);
        assert.equal(olderKept(storage, 'lucas', 2).total, 2);
        assert.equal(olderKept(storage, 'lucas', 3), null);
        // Another account on this device does not see his days, and its own periods replace his.
        assert.equal(olderKept(storage, 'autre', 1), null);
        keepOlder(storage, 'autre', 1, answer(4), 3000);
        assert.equal(olderKept(storage, 'lucas', 1), null);
        assert.equal(olderKept(storage, 'autre', 1).total, 4);
        // Today's period (0), one too far or an empty answer are not kept here.
        assert.equal(keepOlder(storage, 'lucas', 0, answer(0)), false);
        assert.equal(keepOlder(storage, 'lucas', 10, answer(1)), false);
        assert.equal(keepOlder(storage, 'lucas', 1, null), false);
        // Full: the periods furthest back go first.
        kept.clear();
        for (const n of [1, 2, 3]) keepOlder(storage, 'lucas', n, answer(n));
        room = kept.get(LF_OLD_KEY).length; // no room for one more
        assert.equal(keepOlder(storage, 'lucas', 4, answer(4)), true);
        assert.equal(olderKept(storage, 'lucas', 4).total, 4, 'the one just read is kept');
        assert.equal(olderKept(storage, 'lucas', 3), null, 'the furthest back went');
        assert.equal(olderKept(storage, 'lucas', 1).total, 1);
        kept.set(LF_OLD_KEY, '{oops');
        assert.equal(olderKept(storage, 'lucas', 1), null, 'a broken value: nothing');
        // Read ahead: the period before the one on screen, while there is one.
        assert.equal(periodAhead(0), 1);
        assert.equal(periodAhead(3), 4);
        assert.equal(periodAhead(9), 0, 'no further back than the server reads');
        assert.equal(periodAhead(2, { maxOffset: 2 }), 0);
        assert.equal(periodAhead(2, { olderOk: false }), 0, 'nothing before an empty period');
    });
}
