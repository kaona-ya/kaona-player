import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { viewDevices } from '../src/app/connect-view.js';
import { setupDevicesMenu } from '../src/app/devices-menu.js';

// Allow Node to import view modules that transitively import .css / image assets (e.g. attribution.css, orb.png)
register('data:text/javascript,' + encodeURIComponent(`
export async function load(url, context, nextLoad) {
    if (/\\.(css|png|jpg|jpeg|svg|webp)$/i.test(url)) return { format: 'module', shortCircuit: true, source: 'export default "";' };
    return nextLoad(url, context);
}
`));

const memoryStorage = () => {
    const m = new Map();
    return {
        getItem: (k) => (m.has(k) ? m.get(k) : null),
        setItem: (k, v) => m.set(k, String(v)),
        removeItem: (k) => m.delete(k),
    };
};

class FakeNode {}

// Minimal fake DOM element for testing UI helpers in Node
function makeFakeDom() {
    globalThis.Node = FakeNode;
    const docListeners = new Map();
    const createEl = (tag) => {
        const listeners = new Map();
        const classes = new Set();
        const attrs = new Map();
        const children = [];
        const el = Object.assign(new FakeNode(), {
            tagName: String(tag).toUpperCase(),
            style: {},
            dataset: {},
            children,
            parentNode: null,
            isConnected: false,
            offsetWidth: 200,
            textContent: '',
            innerHTML: '',
            classList: {
                add: (...cs) => cs.forEach((c) => c && classes.add(c)),
                remove: (...cs) => cs.forEach((c) => classes.delete(c)),
                toggle: (c, force) => {
                    const on = force !== undefined ? !!force : !classes.has(c);
                    if (on) classes.add(c); else classes.delete(c);
                    return on;
                },
                contains: (c) => classes.has(c),
            },
            set className(v) {
                classes.clear();
                String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
            },
            get className() { return [...classes].join(' '); },
            setAttribute: (k, v) => attrs.set(k, String(v)),
            getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
            removeAttribute: (k) => attrs.delete(k),
            getBoundingClientRect: () => ({ top: 100, right: 100, bottom: 120, left: 80, width: 20, height: 20 }),
            addEventListener: (type, fn, opts) => {
                const list = listeners.get(type) || [];
                list.push({ fn, once: !!(opts && opts.once) });
                listeners.set(type, list);
            },
            removeEventListener: (type, fn) => {
                const list = listeners.get(type) || [];
                listeners.set(type, list.filter((x) => x.fn !== fn));
            },
            dispatchEvent: (ev) => {
                const list = [...(listeners.get(ev.type) || [])];
                let last;
                for (const item of list) {
                    if (item.once) el.removeEventListener(ev.type, item.fn);
                    last = item.fn.call(el, ev);
                }
                return last;
            },
            click: () => el.dispatchEvent({ type: 'click', stopPropagation: () => {}, preventDefault: () => {}, currentTarget: el, target: el }),
            appendChild: (child) => {
                if (child == null) return child;
                if (typeof child === 'string') { el.textContent += child; return child; }
                child.parentNode = el;
                child.isConnected = el.isConnected;
                children.push(child);
                return child;
            },
            append: (...nodes) => nodes.forEach((n) => el.appendChild(n)),
            before: (node) => {
                if (!el.parentNode || !node) return;
                node.parentNode = el.parentNode;
                node.isConnected = el.parentNode.isConnected;
                const idx = el.parentNode.children.indexOf(el);
                if (idx >= 0) el.parentNode.children.splice(idx, 0, node);
                else el.parentNode.children.push(node);
            },
            replaceChildren: (...nodes) => {
                children.length = 0;
                el.textContent = '';
                nodes.forEach((n) => el.appendChild(n));
            },
            remove: () => {
                el.isConnected = false;
                if (el.parentNode) {
                    const idx = el.parentNode.children.indexOf(el);
                    if (idx >= 0) el.parentNode.children.splice(idx, 1);
                }
            },
            contains: (other) => other === el || children.some((c) => c && typeof c.contains === 'function' && c.contains(other)),
            querySelector: (sel) => {
                for (const c of children) {
                    if (!c || typeof c !== 'object') continue;
                    if (sel.startsWith('.') && c.classList && c.classList.contains(sel.slice(1))) return c;
                    if (sel === '[data-mu="queue"]' && c.getAttribute && c.getAttribute('data-mu') === 'queue') return c;
                    if (c.querySelector) {
                        const found = c.querySelector(sel);
                        if (found) return found;
                    }
                }
                return null;
            },
        });
        return el;
    };
    return {
        createElement: createEl,
        createElementNS: (_ns, tag) => createEl(tag),
        createTextNode: (t) => Object.assign(new FakeNode(), { textContent: String(t) }),
        body: (() => { const b = createEl('body'); b.isConnected = true; return b; })(),
        addEventListener: (type, fn) => {
            const list = docListeners.get(type) || [];
            list.push(fn);
            docListeners.set(type, list);
        },
        removeEventListener: (type, fn) => {
            const list = docListeners.get(type) || [];
            docListeners.set(type, list.filter((x) => x !== fn));
        },
        listenerCount: (type) => (docListeners.get(type) || []).length,
    };
}

export async function uiCleanupTests(test) {
    await test('library.downloadTracks: cleans up partial audio and cover files when db.offline.put fails', async () => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:dl-clean' });
        const removedFiles = [];
        const platform = {
            kind: 'tauri',
            canDownload: true,
            canScanFolders: false,
            pickFolders: async () => [],
            scanFolders: async () => ({ tracks: [], errors: [] }),
            fileUrl: (p) => 'file://' + p,
            downloadFile: async (_url, name, ext) => ({ path: `/offline/${name}.${ext}`, size: 1024 }),
            removeFiles: async (paths) => { removedFiles.push(...paths); },
            fetchImpl: async () => ({
                ok: true,
                status: 200,
                json: async () => ({
                    'subsonic-response': {
                        status: 'ok',
                        albumList2: { album: [{ id: 'al1', name: 'Test Album', artist: 'Test Artist' }] },
                        album: {
                            id: 'al1',
                            name: 'Test Album',
                            artist: 'Test Artist',
                            song: [{ id: 's1', title: 'Song 1', artist: 'Test Artist', album: 'Test Album', albumId: 'al1', suffix: 'mp3', coverArt: 'cov1' }],
                        },
                    },
                }),
            }),
        };
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        const srv = await library.addServer({ name: 'Sub', url: 'https://sub.example.org', username: 'u', password: 'p' });
        const tracks = await library.albumTracks(`album:sub:${srv.id}:al1`);
        assert.equal(tracks.length, 1);

        // Inject a failure in db.offline.put after downloadFile succeeds
        db.offline.put = async () => { throw new Error('disk quota exceeded in db'); };
        const res = await library.downloadTracks([tracks[0].id]);
        assert.equal(res.done, 0);
        assert.equal(res.failed, 1);
        assert.ok(removedFiles.length >= 1, 'partial downloaded file was removed on failure');
        assert.ok(removedFiles.some((p) => p.endsWith('.mp3')), 'audio file cleaned up');
    });

    await test('swipeToHide: touchcancel resets state without hiding, touchend hides when armed', async () => {
        const prevDoc = globalThis.document;
        const prevWin = globalThis.window;
        globalThis.document = makeFakeDom();
        globalThis.window = { matchMedia: () => ({ matches: false, addEventListener: () => {} }), innerWidth: 1024, innerHeight: 768 };
        try {
            const { swipeToHide } = await import('../src/app/library-playlists-ui.js');
            let hiddenCount = 0;
            const el = globalThis.document.createElement('div');
            el.offsetWidth = 200;
            swipeToHide(el, () => { hiddenCount++; });

            // 1) Swipe past half width (-130px) then touchcancel -> must NOT hide
            el.dispatchEvent({ type: 'touchstart', touches: [{ clientX: 150, clientY: 20 }] });
            el.dispatchEvent({ type: 'touchmove', touches: [{ clientX: 20, clientY: 20 }] });
            assert.equal(el.classList.contains('is-armed'), true);
            el.dispatchEvent({ type: 'touchcancel' });
            assert.equal(el.classList.contains('is-armed'), false);
            assert.equal(el.style.transform, '');
            await new Promise((r) => setTimeout(r, 230));
            assert.equal(hiddenCount, 0, 'touchcancel never triggers onHide');

            // 2) Swipe past half width (-130px) then touchend -> triggers onHide
            el.dispatchEvent({ type: 'touchstart', touches: [{ clientX: 150, clientY: 20 }] });
            el.dispatchEvent({ type: 'touchmove', touches: [{ clientX: 20, clientY: 20 }] });
            el.dispatchEvent({ type: 'touchend' });
            await new Promise((r) => setTimeout(r, 230));
            assert.equal(hiddenCount, 1, 'touchend triggers onHide');
        } finally {
            globalThis.document = prevDoc;
            globalThis.window = prevWin;
        }
    });

    await test('viewDevices, setupDevicesMenu, scrobbleSettings, and startPairing clean up polling and listeners', async () => {
        const prevDoc = globalThis.document;
        const prevWin = globalThis.window;
        const fakeDoc = makeFakeDom();
        globalThis.document = fakeDoc;
        globalThis.window = { matchMedia: () => ({ matches: false, addEventListener: () => {} }), innerWidth: 1024, innerHeight: 768 };
        const { scrobbleSettings } = await import('../src/app/scrobble-view.js');
        const { startPairing, stopPairing } = await import('../src/app/views.js');
        try {
            // 1) viewDevices cleans up watcher even if watch never emitted
            let unwatched = false;
            const fakeConnect = {
                start: () => {},
                watch: () => () => { unwatched = true; },
            };
            const fakeKaona = { isSignedIn: () => true };
            const root = viewDevices({ connect: fakeConnect, kaona: fakeKaona, toast: () => {}, go: () => {} });
            assert.equal(typeof root._cleanup, 'function');
            root._cleanup();
            assert.equal(unwatched, true, 'viewDevices _cleanup unsubscribes connect.watch');

            // 2) setupDevicesMenu returns a cleanup function that removes keydown listener
            const bar = fakeDoc.createElement('div');
            const qBtn = fakeDoc.createElement('button');
            qBtn.setAttribute('data-mu', 'queue');
            bar.appendChild(qBtn);
            const beforeKeyCount = fakeDoc.listenerCount('keydown');
            const destroyMenu = setupDevicesMenu({ bar, connect: fakeConnect, getAudioOut: () => null, toast: () => {} });
            assert.equal(fakeDoc.listenerCount('keydown'), beforeKeyCount + 1);
            destroyMenu();
            assert.equal(fakeDoc.listenerCount('keydown'), beforeKeyCount, 'setupDevicesMenu cleanup removes keydown listener');

            // 2b) open, close, open while the outputs are still asked: the first answer stays out of the second menu
            {
                const bar2 = fakeDoc.createElement('div');
                const q2 = fakeDoc.createElement('button');
                q2.setAttribute('data-mu', 'queue');
                bar2.appendChild(q2);
                fakeDoc.body.appendChild(bar2);
                const asks = [];
                const out = { supports: { output: true }, output: { id: '' }, outputs: () => new Promise((r) => asks.push(r)) };
                const off = setupDevicesMenu({ bar: bar2, connect: fakeConnect, getAudioOut: () => out, toast: () => {} });
                // The fake keeps className as a plain string: found by it.
                const byClass = (el, c) => { for (const k of el.children || []) { if (k && String(k.className || '').split(' ').includes(c)) return k; const f = k && byClass(k, c); if (f) return f; } return null; };
                const ob = byClass(bar2, 'k-outbtn');
                assert.ok(ob, 'the output button is placed');
                const click = () => ob.click();
                click(); click(); click();
                assert.equal(asks.length, 2, 'two opens asked the outputs');
                for (const r of asks) r({ named: true, list: [{ id: 'a', label: 'A' }] });
                await new Promise((r) => setTimeout(r, 0));
                const holder = byClass(fakeDoc.body, 'k-devmenu__outs-holder');
                assert.equal(holder.children.length, 1, 'one list of outputs, not two');
                off();
            }

            // 3) scrobbleSettings stops polling when cancelled or disconnected
            let statusPolls = 0;
            const scrobbleKaona = {
                isSignedIn: () => true,
                scrobbleStatus: async () => {
                    statusPolls++;
                    return { lastfm: { configured: true, linked: false }, listenbrainz: { linked: false } };
                },
                lastfmLink: async () => ({ authorizeUrl: 'https://last.fm/auth' }),
            };
            const sec = await scrobbleSettings({
                kaona: scrobbleKaona,
                platform: { kind: 'tauri', openUrl: () => {} },
                toast: () => {},
                rerender: () => {},
                pollDelayMs: 10,
                linkLastfm: true,
            });
            const btn = sec.children[2].children[0].children[1];
            const clickPromise = btn.click();
            await new Promise((r) => setTimeout(r, 25));
            sec._cancel();
            await clickPromise;
            const pollsAtCancel = statusPolls;
            await new Promise((r) => setTimeout(r, 30));
            assert.equal(statusPolls, pollsAtCancel, 'scrobbleSettings polling stopped after _cancel()');

            // 3 bis) Last.fm no longer offered: ListenBrainz alone, but an account already linked can still be unlinked.
            const words = (n) => (!n ? '' : typeof n === 'string' ? n : [n.textContent, ...(n.children || []).map(words)].join(' '));
            const rowsWith = async (lastfm) => {
                const s = await scrobbleSettings({
                    kaona: { isSignedIn: () => true, scrobbleStatus: async () => ({ lastfm, listenbrainz: { linked: false } }) },
                    platform: { kind: 'tauri' }, toast: () => {}, rerender: () => {},
                });
                return { intro: words(s.children[1]), rows: s.children[2].children.map(words) };
            };
            const none = await rowsWith({ configured: true, linked: false });
            assert.equal(none.rows.length, 1, 'ListenBrainz alone');
            assert.match(none.rows[0], /ListenBrainz/);
            assert.doesNotMatch(none.intro + none.rows.join(' '), /Last\.fm/);
            const linked = await rowsWith({ configured: true, linked: true, user: 'lea' });
            assert.equal(linked.rows.length, 2);
            assert.match(linked.rows[0], /Last\.fm[\s\S]*lea[\s\S]*(Déconnecter|Disconnect)/);

            // 4) startPairing stops polling as soon as isActive() returns false
            let pairPolls = 0;
            let active = true;
            const pairKaona = {
                isSignedIn: () => false,
                startDeviceSignIn: async () => ({ code: '123456', pollToken: 'pt', expiresAt: Date.now() + 60000, interval: 0.01 }),
                pollDeviceSignIn: async () => {
                    pairPolls++;
                    active = false; // simulate leaving #/settings after first poll
                    return false;
                },
            };
            await startPairing({
                kaona: pairKaona,
                platform: { kind: 'web' },
                rerender: () => {},
                onSignedIn: () => {},
                isActive: () => active,
            });
            assert.equal(pairPolls, 1, 'startPairing exited loop once isActive() became false');
            stopPairing();
        } finally {
            globalThis.document = prevDoc;
            globalThis.window = prevWin;
        }
    });
}
