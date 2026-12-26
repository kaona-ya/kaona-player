// A song's sheet in blocks and the queue's rows on a phone (Lucas, 13 nov.:
// « l'organisation visuelle de ces options est plutôt bien agencée », « les
// blocs sont simples d'utilisation et faciles à swiper »): the order of the
// blocks and of their rows (src/app/sheet-groups.js), what the queue's screen
// shows from player.queue() (src/app/queue-rows.js). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SHEET_GROUPS, groupItems, isGrouped } from '../src/app/sheet-groups.js';
import { queueModel, goneCount, movedIds, queueSig, canDragClose } from '../src/app/queue-rows.js';
import { t, setLangSetting } from '../src/app/i18n.js';

const labels = (blocks) => blocks.map((b) => `${b.group}: ${b.items.map((it) => it.label).join(', ')}`);

export async function phoneSheetQueueTests(test) {
    await test('sheet: the blocks come as playback, library, navigation, the rest', () => {
        assert.deepEqual(SHEET_GROUPS, ['play', 'library', 'go', 'more']);
        // Written in the menu's order (a mouse), as mobile.js trackSheet does.
        const blocks = groupItems([
            { group: 'play', label: 'next' }, { group: 'play', label: 'queue' }, { group: 'play', label: 'radio' },
            { group: 'more', label: 'compare' },
            { group: 'library', label: 'playlist' },
            { group: 'library', label: 'like', lead: true },
            { group: 'more', label: 'replace' },
            { group: 'library', label: 'download' },
            { group: 'go', label: 'album' }, { group: 'go', label: 'artist', lead: true },
            { group: 'more', label: 'info' },
        ]);
        assert.deepEqual(labels(blocks), [
            'play: next, queue, radio',
            'library: like, playlist, download',
            'go: artist, album',
            'more: compare, replace, info',
        ]);
    });

    await test('sheet: what takes something away ends its block, a condition that is off leaves no hole', () => {
        const blocks = groupItems([
            { group: 'more', label: 'out of the queue', danger: true },
            null, false, undefined,
            { group: 'library', label: 'downloaded', readonly: true },
            { group: 'library', label: 'remove download', danger: true },
            { group: 'library', label: 'like', lead: true },
            { group: 'more', label: 'out of the playlist', danger: true },
            { group: 'more', label: 'info' },
        ]);
        assert.deepEqual(labels(blocks), [
            'library: like, downloaded, remove download',
            'more: info, out of the queue, out of the playlist',
        ], 'no empty block (play, go), the red rows last and in their own order');
        // A danger row never leads, even marked so.
        assert.deepEqual(labels(groupItems([{ group: 'play', label: 'x', danger: true, lead: true }, { group: 'play', label: 'y' }])), ['play: y, x']);
    });

    await test('sheet: an item without a block joins the last one; a sheet without any stays a list', () => {
        assert.deepEqual(labels(groupItems([{ label: 'loose' }, { group: 'nowhere', label: 'odd' }, { group: 'play', label: 'next' }])), ['play: next', 'more: loose, odd']);
        assert.equal(isGrouped([{ label: 'a' }, null, { label: 'b' }]), false, 'a playlist\'s menu, a sort: one list as before');
        assert.equal(isGrouped([null, { label: 'a', group: 'play' }]), true);
        assert.equal(isGrouped(null), false);
        assert.deepEqual(groupItems(null), []);
        // The items are the caller's own objects (their onclick is kept).
        const it = { group: 'go', label: 'album', onclick() {} };
        assert.equal(groupItems([it])[0].items[0], it);
    });

    const catalog = { a: { id: 'a', title: 'A' }, b: { id: 'b', title: 'B' }, c: { id: 'c', title: 'C' }, d: { id: 'd', title: 'D' } };
    const resolve = (id) => catalog[id] || null;

    await test('queue rows: the song playing, what was queued by hand, then the context, each with its place', () => {
        const m = queueModel({ queue: ['b', 'gone', 'c'], next: ['gone', 'd', 'a'] }, { track: 'a' }, resolve);
        assert.equal(m.now.id, 'a');
        // A song the catalog lost is left out, the others keep their place in
        // the player's lists (removeFromQueue(2), removeFromNext(1), jumpTo).
        assert.deepEqual(m.user.map((x) => [x.index, x.t.id]), [[0, 'b'], [2, 'c']]);
        assert.deepEqual(m.next.map((x) => [x.off, x.t.id]), [[1, 'd'], [2, 'a']]);
        assert.equal(m.gone, 2, 'the lost songs, queued by hand and of the context, as the page says');
        const lost = { queue: Array.from({ length: 119 }, (x, i) => `lost${i}`), next: ['lost', 'd'] };
        assert.equal(goneCount(lost, resolve), 120);
        assert.equal(goneCount(lost, resolve, (id) => id === 'lost0'), 119, 'one still looked for is not said to be gone');
        setLangSetting('fr');
        assert.equal(t('views.queue.gone', { n: 1 }), "1 titre d'une source qui n'est plus là n'est pas affiché.");
        assert.equal(t('views.queue.gone', { n: 120 }), "120 titres d'une source qui n'est plus là ne sont pas affichés.");
        assert.equal(m.count, 4, '« File d\'attente (4) »: the rows to come, not the one playing');
    });

    await test('queue rows: nothing playing, an empty queue, a song known by the player alone', () => {
        const empty = queueModel({ queue: [], next: [] }, { track: '' }, resolve);
        assert.deepEqual(empty, { now: null, user: [], next: [], gone: 0, count: 0 });
        assert.deepEqual(queueModel({}, null, resolve), { now: null, user: [], next: [], gone: 0, count: 0 });
        // Not in the catalog (a shared song): what the player holds of it, without an album to open.
        const m = queueModel({ queue: [], next: [] }, { track: 'zz', trackData: { id: 'zz', title: 'Shared', albumKey: 'k' } }, resolve);
        assert.deepEqual(m.now, { id: 'zz', title: 'Shared', albumKey: null });
        assert.equal(queueModel({ queue: [], next: [] }, { track: 'zz' }, resolve).now, null);
        // No history: the model has no « already played » rows to show.
        assert.deepEqual(Object.keys(m).sort(), ['count', 'gone', 'next', 'now', 'user']);
    });

    await test('queue rows: a row dragged to another place', () => {
        assert.deepEqual(movedIds(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd']);
        assert.deepEqual(movedIds(['a', 'b', 'c', 'd'], 3, 0), ['d', 'a', 'b', 'c']);
        const ids = ['a', 'b'];
        assert.deepEqual(movedIds(ids, 1, 1), ['a', 'b']);
        assert.deepEqual(movedIds(ids, 0, 5), ['a', 'b'], 'out of the list: untouched');
        assert.deepEqual(movedIds(ids, -1, 0), ['a', 'b']);
        assert.notEqual(movedIds(ids, 0, 1), ids, 'a copy: the caller\'s list is not rewritten');
        assert.deepEqual(ids, ['a', 'b']);
    });
    await test('queue tab: the sheet is drawn again when what it shows changes, not otherwise', () => {
        const q = { ctx: { title: 'Album' }, queue: ['b', 'c'], next: ['d'] };
        const sig = queueSig(q, { track: 'a', from: 'ctx' });
        assert.equal(queueSig({ ctx: { title: 'Album' }, queue: ['b', 'c'], next: ['d'] }, { track: 'a', from: 'ctx', position: 12 }), sig, 'the same queue, the song going on');
        assert.notEqual(queueSig({ ...q, queue: ['c', 'b'] }, { track: 'a', from: 'ctx' }), sig, 'reordered');
        assert.notEqual(queueSig({ ...q, next: [] }, { track: 'a', from: 'ctx' }), sig, 'the context emptied');
        assert.notEqual(queueSig(q, { track: 'b', from: 'ctx' }), sig, 'another song playing');
        assert.notEqual(queueSig(q, { track: 'a', from: 'queue' }), sig, 'its label says « depuis la file »');
        assert.notEqual(queueSig({ ...q, queue: ['b'], next: ['c', 'd'] }, { track: 'a', from: 'ctx' }), sig, 'the same songs, another section');
        assert.equal(typeof queueSig({}, null), 'string');
    });

    await test('now playing sheet: pulled down, it closes from the player, and from the queue only at the top of its list or by the header', () => {
        // The player's tab: as before the tabs.
        assert.equal(canDragClose({ tab: 'now' }), true);
        assert.equal(canDragClose({ tab: 'now', pageTop: false }), false, 'scrolled down to the lyrics card');
        assert.equal(canDragClose({ tab: 'now', onControl: true }), false, 'the seek bar, a button');
        assert.equal(canDragClose({ tab: 'now', lyrics: true }), false, 'open lyrics scroll');
        assert.equal(canDragClose({ tab: 'now', onTabs: true, onControl: true }), true, 'the tabs are buttons that can be pulled');
        assert.equal(canDragClose({ tab: 'now', onTabs: true, pageTop: false }), false);
        // The queue's tab.
        assert.equal(canDragClose({ tab: 'queue', listTop: true }), true);
        assert.equal(canDragClose({ tab: 'queue', listTop: false }), false, 'scrolling the list back up does not close the sheet');
        assert.equal(canDragClose({ tab: 'queue', listTop: false, onHeader: true }), true, 'the header closes it wherever the list is');
        assert.equal(canDragClose({ tab: 'queue', listTop: false, onTabs: true, onControl: true }), true);
        assert.equal(canDragClose({ tab: 'queue', listTop: true, onControl: true }), false, 'a grip, « × », a chip');
        assert.equal(canDragClose({ tab: 'queue', listTop: false, onHeader: true, onControl: true }), false, 'the chevron and « … » keep their taps');
        assert.equal(canDragClose({ tab: 'queue', listTop: true, lyrics: true }), false);
        // The page's own scroll does not count on the queue's tab (it is held at the top).
        assert.equal(canDragClose({ tab: 'queue', pageTop: false, listTop: true }), true);
    });

    await test('menu: a right click on rows selected together opens the menu of all of them (30 Nov.), in 15 languages', () => {
        const read = (p) => fs.readFileSync(new URL('../src/app/' + p, import.meta.url), 'utf8');
        const views = read('views.js');
        assert.match(views, /import \{[^}]*\btracksSheet\b[^}]*\} from '\.\/mobile\.js'/);
        assert.match(views, /picked\.length > 1\)[\s\S]{0,400}tracksSheet\(picked,/, 'several selected: the menu of all');
        assert.match(views, /row\.classList\.contains\('is-selected'\)/, 'only when the row clicked is one of them');
        const mobile = read('mobile.js');
        assert.match(mobile, /export function tracksSheet\(/);
        for (const k of ['play', 'playNextToast', 'likeAll', 'unlikeAll']) assert.match(mobile, new RegExp(`tr\\('mobile\\.multi\\.${k}'`), k);
        const keys = ['title', 'play', 'playNextToast', 'likeAll', 'unlikeAll'];
        for (const k of keys) assert.match(read('strings/mobile.js'), new RegExp(`'mobile\\.multi\\.${k}': \\['[^']+', '[^']+'\\]`), `fr/en ${k}`);
        for (const lang of ['ar', 'de', 'es', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'sv', 'tr', 'zh']) {
            const s = read(`strings/${lang}.js`);
            for (const k of keys) assert.match(s, new RegExp(`["']mobile\\.multi\\.${k}["']:`), `${lang}: ${k}`);
            for (const k of ['title', 'playNextToast']) assert.match(s, new RegExp(`["']mobile\\.multi\\.${k}["']: ["'][^"']*\\{n\\}`), `${lang}: ${k} says how many`);
        }
    });
}
