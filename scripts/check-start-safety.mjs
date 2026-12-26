// The browser's database damaged or full (local-db.js, and Kaona Video's host-web.js), and the screen of a start
// that failed (boot-error.js). Made-up data. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLocalDb } from '../src/db/local-db.js';
import { createWebPlatform } from '../video/src/hosts/host-web.js';
import { bootErrorView } from '../src/app/boot-error.js';
import { bootErrorView as videoBootErrorView } from '../video/src/app/boot-error.js';

const memory = (start = {}, room = Infinity) => {
    const m = new Map(Object.entries(start));
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { if (String(v).length > room) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); m.set(k, String(v)); }, removeItem: (k) => m.delete(k), room: (n) => { room = n; } };
};
const quiet = async (run) => { const w = console.warn; console.warn = () => {}; try { return await run(); } finally { console.warn = w; } };

export async function startSafetyTests(test) {
    await test('web database: damaged, it is kept aside and what is whole is read', () => quiet(async () => {
        const cut = '{"tracks":[],"likes":[{"trackId":"sub:s:1"';
        let store = memory({ base: cut });
        let db = createLocalDb({ storageKey: 'base', storage: store });
        await db.settings.set('k', 1);
        assert.equal(store.getItem('base:abimee'), cut, 'the damaged text is not lost');
        assert.equal(await db.settings.get('k'), 1);

        store = memory({ base: JSON.stringify({ tracks: null, likes: 'x', playlists: [{ id: 'a', title: 'A' }], settings: { theme: 'nuit' }, seq: 4 }) });
        db = createLocalDb({ storageKey: 'base', storage: store });
        assert.equal(await db.tracks.count(), 0);
        assert.deepEqual(await db.likes.list(), []);
        assert.equal(await db.settings.get('theme'), 'nuit');
        assert.equal((await db.playlists.list()).length, 1);
        assert.ok(store.getItem('base:abimee'));

        store = memory({ base: JSON.stringify({ settings: { a: 1 } }) });
        db = createLocalDb({ storageKey: 'base', storage: store });
        assert.equal(await db.settings.get('a'), 1);
        assert.equal(store.getItem('base:abimee'), null, 'nothing aside when nothing is wrong');
    }));

    await test('web database: damaged and no room for its copy: nothing is written over it, and it is said', () => quiet(async () => {
        const cut = '{"tracks":[],"likes":[{"trackId":"sub:s:1"';
        for (const open of [
            (store) => { const db = createLocalDb({ storageKey: 'base', storage: store }); return { db, failing: (cb) => db.whenSaveFails(cb), key: 'base' }; },
            (store) => { const p = createWebPlatform(store); return { p, failing: (cb) => p.whenSaveFails(cb), key: 'kaona:video:db:v1' }; },
        ]) {
            const store = memory({ base: cut, 'kaona:video:db:v1': cut }, 10);
            const { db, p, failing, key } = open(store);
            const settings = (db || await p.openDb()).settings;
            let said = 0;
            failing(() => { said += 1; });
            assert.equal(said, 1, 'said as soon as someone listens');
            store.room(cut.length - 1); // room for the new base, not for the copy
            await settings.set('a', 1);
            assert.equal(store.getItem(key), cut, 'the original stays');
            assert.equal(await settings.get('a'), 1, 'the session goes on');
            store.room(Infinity);
            await settings.set('b', 2);
            assert.equal(store.getItem(key + ':abimee'), cut);
            assert.deepEqual(JSON.parse(store.getItem(key)).settings, { a: 1, b: 2 });
        }
    }));

    await test('web database: a full storage is said once', () => quiet(async () => {
        const store = memory();
        const db = createLocalDb({ storageKey: 'base', storage: store });
        let said = 0;
        db.whenSaveFails(() => { said += 1; });
        await db.settings.set('a', 1);
        store.room(5);
        await db.settings.set('b', 2);
        await db.settings.set('c', 3);
        assert.equal(said, 1);
        assert.equal(await db.settings.get('c'), 3, 'the session goes on');
        store.room(Infinity);
        await db.settings.set('d', 4);
        assert.equal(JSON.parse(store.getItem('base')).settings.c, 3, 'written as soon as there is room');
    }));

    await test('Vidéo in the browser: the same two rules', () => quiet(async () => {
        const KEY = 'kaona:video:db:v1';
        const text = JSON.stringify({ settings: { langue: 'fr' }, servers: null, watch_history: {} });
        const store = memory({ [KEY]: text });
        const platform = createWebPlatform(store);
        const db = await platform.openDb();
        assert.equal(await db.settings.get('langue'), 'fr');
        assert.deepEqual(await db.getServers(), []);
        assert.equal(store.getItem(KEY + ':abimee'), text);
        let said = 0;
        platform.whenSaveFails(() => { said += 1; });
        store.room(3);
        await db.settings.set('a', 1);
        await db.settings.set('b', 1);
        assert.equal(said, 1);
    }));

    await test('a start that failed: a sentence, a button that tries again, the details folded', () => {
        for (const view of [bootErrorView, videoBootErrorView]) {
            const el = (tag) => ({ tag, children: [], attributes: {}, on: {}, append(...c) { this.children.push(...c); }, setAttribute(k, v) { this.attributes[k] = v; }, addEventListener(k, f) { this.on[k] = f; } });
            let again = 0;
            const box = view(new Error('base illisible'), { title: 'T', help: 'H', retry: 'R', details: 'D' }, { doc: { createElement: el }, reload: () => { again += 1; } });
            assert.deepEqual(box.children.map((c) => c.tag), ['h1', 'p', 'button', 'details']);
            box.children[2].on.click();
            assert.equal(again, 1);
            assert.match(box.children[3].children[1].textContent, /base illisible/);
        }
        for (const file of ['../src/main.js', '../video/src/main.js']) assert.match(readFileSync(new URL(file, import.meta.url), 'utf8'), /boot\(\)\.catch\([\s\S]*bootErrorView/);
    });
}
