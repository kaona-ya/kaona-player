// The folders made by hand inside the side bar's folders (src/app/side-folders.js). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { FOLDERS_KEY, rowOf, folderOf, treeOf, flatten, foldersList, parentOf, moveRow, orderRows, createSideFolders } from '../src/app/side-folders.js';
import { treeTarget } from '../src/app/nav-sort.js';
import { SHARED_SETTINGS, MERGES } from '../src/app/settings-sync.js';

const list = ['a', 'b', 'c', 'd'].map((x) => ({ id: 'row-' + x, name: x }));
const show = (nodes) => nodes.map((n) => (n.folder ? `${n.name}(${show(n.kids)})` : n.name)).join(' ');

function store(start = null) {
    const kept = new Map(start ? [[FOLDERS_KEY, start]] : []);
    let at = 1000;
    let n = 0;
    const db = { settings: { get: async (k, d) => (kept.has(k) ? structuredClone(kept.get(k)) : d), set: async (k, v) => { await null; kept.set(k, structuredClone(v)); } } };
    const f = createSideFolders({ db, now: () => ++at, newId: () => 'n' + (++n) });
    return { f, kept, see: (top = 'kaona', l = list) => show(f.tree(top, l)) };
}

export async function sideFoldersTests(test) {
    await test('side folders: made inside one another, filled, renamed; another folder of the bar keeps its own', async () => {
        const { f, see } = store();
        await f.load();
        assert.equal(f.any('kaona'), false);
        const x = await f.create('kaona', 'X');
        const y = await f.create('kaona', 'Y', x);
        const z = await f.create('kaona', 'Z', y);
        await Promise.all([f.place('b', x), f.place('d', z)]);
        assert.equal(see(), 'X(Y(Z(d)) b) a c');
        await f.rename(y, 'Why');
        assert.equal(see(), 'X(Why(Z(d)) b) a c');
        assert.equal(f.any('spotify'), false);
        assert.equal(see('spotify'), 'a b c d');
        assert.deepEqual(foldersList(f.tree('kaona', list)).map((o) => [...o.path, o.name].join('/')), ['X', 'X/Why', 'X/Why/Z']);
        await f.place('d', '');
        assert.equal(see(), 'X(Why(Z()) b) a c d');
    });

    await test('side folders: a row dragged between the others, into a folder and out; a folder never goes into itself', async () => {
        const { f, see } = store();
        const x = await f.create('kaona', 'X');
        const y = await f.create('kaona', 'Y', x);
        const tree = () => f.tree('kaona', list);
        const go = async (key, parent, before) => { const next = moveRow(tree(), key, parent, before); await f.arrange('kaona', next); return flatten(next); };
        assert.deepEqual(await go(rowOf(x), '', 'row-c'), ['row-a', 'row-b', 'row-c', 'row-d']);
        assert.equal(see(), 'a b X(Y()) c d');
        const flat = await go('row-d', y, null);
        assert.deepEqual(flat, ['row-a', 'row-b', 'row-d', 'row-c'], 'the order without folders follows');
        const now = flat.map((id) => list.find((p) => p.id === id));
        assert.equal(see('kaona', now), 'a b X(Y(d)) c');
        assert.equal(parentOf(tree(), 'row-d'), y);
        assert.equal(parentOf(tree(), 'nobody'), null);
        for (const parent of [x, y]) assert.equal(moveRow(tree(), rowOf(x), parent), null);
        assert.equal(moveRow(tree(), 'row-a', '', 'row-a'), null);
        assert.equal(folderOf(rowOf(x)), x);
        assert.equal(folderOf('row-a'), '');
        assert.equal(show(orderRows(tree(), '', ['row-c', rowOf(x), 'row-a', 'row-b'])), 'c X(Y(d)) a b');
    });

    await test('side folders: taken away, what it held goes up one step; a playlist that is not shown keeps its folder', async () => {
        const { f, see } = store();
        const x = await f.create('kaona', 'X');
        const y = await f.create('kaona', 'Y', x);
        await f.place('a', y); await f.place('b', y);
        const some = list.filter((p) => p.id !== 'row-b');
        await f.arrange('kaona', moveRow(f.tree('kaona', some), rowOf(y), x));
        assert.equal(see(), 'X(Y(a b)) c d');
        await f.remove(y);
        assert.equal(see(), 'X(a b) c d');
        await f.remove(x);
        assert.equal(see(), 'a b c d');
        assert.equal(f.any('kaona'), false);
    });

    await test('side folders: under the pointer, where a row goes: before, after, inside, or out of the last folder', () => {
        //  a / X (open) [ b / Y (shut) ] / c        30 px each
        const row = (key, i, o = {}) => ({ key, parent: '', folder: '', open: false, top: i * 30, bottom: i * 30 + 30, left: 40, next: null, ...o });
        const rows = [row('a', 0, { next: 'fx' }), row('fx', 1, { folder: 'x', open: true, next: 'c' }), row('b', 2, { parent: 'x', left: 60, next: 'fy' }), row('fy', 3, { parent: 'x', folder: 'y', left: 60 }), row('c', 4)];
        const to = (y, x = 100) => { const r = treeTarget({ y, x, rows }); return [r.parent, r.before, r.into || '']; };
        assert.deepEqual(to(5), ['', 'a', '']);
        assert.deepEqual(to(25), ['', 'fx', '']);
        assert.deepEqual(to(33), ['', 'fx', '']);
        assert.deepEqual(to(45), ['x', null, 'x'], 'the middle of a folder: into it');
        assert.deepEqual(to(58), ['x', 'b', ''], 'the foot of an open folder: its first row');
        assert.deepEqual(to(105), ['y', null, 'y']);
        assert.deepEqual(to(118), ['x', null, ''], 'after a shut folder, in the same one');
        assert.deepEqual(to(118, 45), ['', 'c', ''], 'the pointer further out: out of it');
        assert.deepEqual(to(400), ['', null, ''], 'under the last row: at the end');
        assert.equal(treeTarget({ y: 1, x: 1, rows: [] }), null);
    });

    await test('side folders: two devices, both are kept; a loop or a lost parent comes back to the top', async () => {
        const one = store(); const two = store();
        await one.f.create('kaona', 'X'); await one.f.place('a', 'n1');
        await two.f.place('b', 'n1');
        const both = MERGES[FOLDERS_KEY](one.kept.get(FOLDERS_KEY), two.kept.get(FOLDERS_KEY));
        assert.equal(show(treeOf(both, 'kaona', list)), 'X(a b) c d');
        assert.ok(SHARED_SETTINGS.includes(FOLDERS_KEY));
        const f = (p) => ({ v: { t: 'kaona', p, n: 'F', r: 0, a: '' }, at: 1 });
        for (const bad of [{ 'f:1': f('2'), 'f:2': f('1') }, { 'f:1': f('9') }, { 'f:1': f('1') }, { 'f:3': f('1'), 'f:1': f('2'), 'f:2': f('1') }]) {
            assert.equal(foldersList(treeOf(bad, 'kaona', list)).length, Object.keys(bad).length, JSON.stringify(bad));
            assert.equal(flatten(treeOf(bad, 'kaona', list)).length, 4);
        }
    });

    await test('side folders: a list too long for the account is refused, nothing already kept is lost', async () => {
        const { f, kept } = store();
        await f.create('kaona', 'X');
        let refused = 0;
        for (let i = 0; i < 400 && !refused; i++) await f.place('a-long-enough-source-name|' + i, 'n1').catch(() => { refused = i; });
        assert.ok(refused > 120, String(refused));
        assert.ok(JSON.stringify(kept.get(FOLDERS_KEY)).length < 15000);
    });
}
