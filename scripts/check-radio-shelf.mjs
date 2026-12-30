// The playlists placed in « Radios » (src/app/radio-shelf.js), the members to follow (src/app/people-list.js), and the
// layers that lie over a system webview (src/app/overlay-signal.js). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SHELF_KEY, SHELF_MAX, shelfName, shelfOrder, shelfWith, createRadioShelf } from '../src/app/radio-shelf.js';
import { peopleToFollow } from '../src/app/people-list.js';
import { layerOver, watchLayers } from '../src/app/overlay-signal.js';
import { SHARED_SETTINGS, MERGES } from '../src/app/settings-sync.js';

const library = { allServers: [{ id: 's1' }, { id: 's2' }], accountSourceId: (row) => 'account-' + row.id };
const kaolu = (id) => ({ id: 'kaona:' + id });
const source = (serverId, subId) => ({ id: `${serverId}:${subId}`, serverId, subId });
const read = (path) => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');

function shelfOf(start = null) {
    const kept = new Map(start ? [[SHELF_KEY, start]] : []);
    let at = 1000;
    let changes = 0;
    const db = { settings: { get: async (k, d) => (kept.has(k) ? structuredClone(kept.get(k)) : d), set: async (k, v) => { await null; kept.set(k, structuredClone(v)); } } };
    const shelf = createRadioShelf({ db, library, onChange: () => { changes++; }, now: () => ++at });
    return { shelf, kept, changes: () => changes };
}

export async function radioShelfTests(test) {
    await test('radio shelf: a playlist has the same name on every device, a folder or a lost source has none', () => {
        assert.equal(shelfName(library, kaolu('a')), 'kaona:a');
        assert.equal(shelfName(library, source('s1', '42')), 'account-s1|42');
        for (const p of [null, {}, { id: 'f', folder: true }, { id: 'liked', pinned: true }, source('gone', '42'), { id: 'x', serverId: 's1' }]) assert.equal(shelfName(library, p), '');
    });

    await test('radio shelf: placed, put in order, taken out; the source is never touched', async () => {
        const { shelf, kept, changes } = shelfOf();
        const [a, b, c] = [kaolu('a'), source('s1', '42'), kaolu('c')];
        const ids = () => shelf.pick([c, b, a]).map((p) => p.id);
        await shelf.load();
        assert.deepEqual(ids(), []);
        // Three at once: none is lost.
        await Promise.all([shelf.place(a), shelf.place(b), shelf.place(c)]);
        assert.deepEqual(ids(), [a.id, b.id, c.id]);
        await shelf.place(b);
        assert.deepEqual(ids(), [a.id, c.id, b.id], 'placed again: last, and once');
        await shelf.reorder([b, a]);
        assert.deepEqual(ids(), [b.id, a.id, c.id], 'one that is not shown keeps its place after');
        await shelf.takeOut(a);
        assert.equal(shelf.has(a), false);
        assert.deepEqual(ids(), [b.id, c.id]);
        assert.equal(kept.get(SHELF_KEY)['kaona:a'].gone, true, 'said to the other devices');
        await shelf.place({ id: 'f', folder: true });
        assert.deepEqual(ids(), [b.id, c.id], 'a folder is not placed');
        assert.ok(changes() >= 6);
    });

    await test('radio shelf: two devices, both placings are kept; what comes from the account is read again', async () => {
        const one = shelfWith({}, ['a'], 10);
        const two = shelfWith({}, ['b'], 20);
        const both = MERGES[SHELF_KEY](one, two);
        assert.deepEqual(shelfOrder(both).sort(), ['a', 'b']);
        assert.ok(SHARED_SETTINGS.includes(SHELF_KEY));
        const { shelf, kept } = shelfOf(shelfWith({}, ['kaona:a'], 5));
        await shelf.load();
        assert.ok(shelf.has(kaolu('a')));
        kept.set(SHELF_KEY, shelfWith(kept.get(SHELF_KEY), ['kaona:a', 'kaona:c'], 50));
        await shelf.place(kaolu('d'));
        assert.deepEqual(shelf.pick([kaolu('a'), kaolu('c'), kaolu('d')]).map((p) => p.id), ['kaona:a', 'kaona:c', 'kaona:d']);
        for (const bad of [null, 'x', [], 3, { a: null }]) assert.deepEqual(shelfOrder(bad), []);
        const many = shelfWith({}, Array.from({ length: SHELF_MAX + 40 }, (_, i) => 'account-server-0000|playlist-identifier-' + i), 1760000000000);
        assert.ok(JSON.stringify(many).length < 15000, 'fits a synced setting');
    });

    await test('people: only those not followed yet; no answer is no list, and asked again', async () => {
        let asked = 0;
        let answer = async () => ({ people: [{ handle: 'a' }, { handle: 'b', following: 'accepted' }, { handle: 'me' }, null, {}] });
        const kaona = { me: () => ({ handle: 'me' }), discoverProfiles: () => { asked++; return answer(); } };
        assert.deepEqual((await peopleToFollow(kaona, { now: 1 })).map((p) => p.handle), ['a']);
        await peopleToFollow(kaona, { now: 2 });
        assert.equal(asked, 1, 'kept five minutes');
        answer = async () => { throw new Error('HTTP 502'); };
        assert.equal(await peopleToFollow(kaona, { now: 1e9 }), null);
        answer = async () => ({ people: [{ handle: 'c' }] });
        assert.deepEqual((await peopleToFollow(kaona, { now: 1e9 + 1 })).map((p) => p.handle), ['c']);
        assert.equal(await peopleToFollow({ me: () => null, discoverProfiles() { throw new Error('asked'); } }), null, 'signed out: nothing asked');
    });

    await test('friends: a service that does not answer leaves no error on the screen', () => {
        const panel = read('src/app/friends-panel.js');
        assert.ok(!panel.includes('lastfmDown'));
        assert.ok(!/fpanel__empty' \}, [^\n]*(\.message|String\(\(?e)/.test(panel), 'a sentence of ours, never the raw error');
        assert.match(panel, /LASTFM_WAIT_MS = \d+/);
        const app = read('src/app/app.js');
        assert.ok(app.includes("location.replace('#/profile?tab=friends')"), 'the former « Hub » opens the friends');
        for (const f of ['src/app/app.js', 'src/app/friends-panel.js', 'src/app/social.js', 'video/src/app/app.js']) assert.ok(!read(f).includes("'#/hub'"), f);
    });

    // A page: `layers` are body's children.
    const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
    const layer = (box, { id = '', tag = 'DIV', attrs = {}, cls = [], css = {}, children = [] } = {}) => ({ id, tagName: tag, getAttribute: (k) => attrs[k] ?? null, css, children, classList: { contains: (c) => cls.includes(c) }, getBoundingClientRect: () => box });
    const place = { x: 232, y: 68, width: 900, height: 740 };
    const over = (...layers) => layerOver({ body: { children: layers } }, place, (el) => el.css);

    await test('webview over the page: a menu or a dialog over its place, not what is beside it', () => {
        assert.equal(over(layer(rect(0, 0, 1440, 900), { id: 'kaona' })), false, 'the app itself');
        assert.equal(over(layer(rect(8, 68, 216, 740)), layer(rect(1136, 68, 296, 740))), false, 'the panels on its sides');
        assert.equal(over(layer(rect(20, 40, 236, 90))), true, 'a menu that goes over its corner');
        assert.equal(over(layer(rect(0, 0, 238, 900))), false, 'an edge');
        assert.equal(over(layer(rect(0, 0, 0, 0), { children: [layer(rect(500, 300, 300, 200))] })), true, 'a holder: what it holds');
        assert.equal(over(layer(rect(500, 700, 300, 50), { cls: ['toast'] })), false, 'a short message');
        // What stays on screen for hours never sends the page away.
        for (const kept of [{ attrs: { role: 'status' } }, { attrs: { 'aria-hidden': 'true' } }, { tag: 'NAV' }]) assert.equal(over(layer(rect(500, 600, 300, 150), kept)), false);
        for (const css of [{ display: 'none' }, { visibility: 'hidden' }, { pointerEvents: 'none' }]) assert.equal(over(layer(rect(0, 0, 1440, 900), { css })), false);
        assert.equal(layerOver(null, place), false);
        assert.equal(layerOver({ body: { children: [] } }, null), false);
    });

    await test('webview over the page: said once when a layer comes, once when it leaves', () => {
        const watchers = [];
        const frames = [];
        class MutationObserver { constructor(fn) { this.fn = fn; this.on = false; watchers.push(this); } observe() { this.on = true; } disconnect() { this.on = false; } }
        const children = [];
        const body = { children };
        const said = [];
        const style = globalThis.getComputedStyle;
        globalThis.getComputedStyle = (el) => el.css;
        const change = () => { for (const w of watchers) if (w.on) w.fn(); while (frames.length) frames.shift()(); };
        try {
            const watch = watchLayers({ doc: { body }, win: { MutationObserver, requestAnimationFrame: (f) => frames.push(f) }, place: () => place, said: (v) => said.push(v) });
            change();
            assert.deepEqual(said, []);
            children.push(layer(rect(300, 100, 200, 300)));
            change();
            children.push(layer(rect(300, 100, 200, 300)));
            change();
            assert.deepEqual(said, [true]);
            children.length = 0;
            change();
            assert.deepEqual(said, [true, false]);
            watch.end();
            children.push(layer(rect(300, 100, 200, 300)));
            change();
            assert.deepEqual(said, [true, false], 'ended: nothing more');
        } finally { globalThis.getComputedStyle = style; }
    });
}
