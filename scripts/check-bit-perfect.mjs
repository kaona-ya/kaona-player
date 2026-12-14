// Windows' bit-perfect mode, the page's side (the engine is Rust's,
// native_audio.rs): the servers' untouched files (rawUrl, library.streamFor),
// Réglages' toggle (bit-perfect-view.js, kaona:bit-perfect), the engine's
// outputs, the greyed equalizer, the volume held at 100 % (audio-bus.js
// fixedVolume, audio-output.js lockBarVolume). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { createJellyfin } from '../src/sources/jellyfin.js';
import { createSubsonic, credentialsFor } from '../src/sources/subsonic.js';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createAudioBus } from '../src/app/audio-bus.js';
import { lockBarVolume } from '../src/app/audio-output.js';
import { createMockServer, demoCatalog } from './subsonic-mock.mjs';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const tick = () => new Promise((r) => setTimeout(r, 0));

// A page that only remembers: elements, their attributes, children, listeners.
function fakePage() {
    class FakeNode {}
    const make = (tag) => {
        const el = new FakeNode();
        Object.assign(el, {
            tagName: tag.toUpperCase(), children: [], attrs: {}, style: {}, dataset: {}, className: '', textContent: '', listeners: {},
            classList: { toggle() {}, add(c) { el.className = (el.className + ' ' + c).trim(); } },
            setAttribute(k, v) { el.attrs[k] = String(v); },
            getAttribute(k) { return k in el.attrs ? el.attrs[k] : null; },
            addEventListener(type, fn) { (el.listeners[type] = el.listeners[type] || []).push(fn); },
            append(...c) { el.children.push(...c); },
            replaceChildren(...c) { el.children = c; },
        });
        return el;
    };
    const document = { createElement: make, createTextNode: (t) => ({ textContent: String(t) }) };
    return { document, Node: FakeNode };
}
const all = (el) => (el && el.children ? [el, ...el.children.flatMap(all)] : []);
const textOf = (el) => (el ? (el.textContent || '') + (el.children || []).map(textOf).join('') : '');
const fire = (el, type, event) => { for (const fn of el.listeners[type] || []) fn(event); };

async function withPage(fn) {
    const before = { document: globalThis.document, Node: globalThis.Node, localStorage: globalThis.localStorage };
    const page = fakePage();
    globalThis.document = page.document;
    globalThis.Node = page.Node;
    globalThis.localStorage = memoryStorage();
    try { return await fn(); } finally {
        for (const [k, v] of Object.entries(before)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
    }
}

export async function bitPerfectTests(test) {
    await test('bit-perfect: Jellyfin and Subsonic hand the file as stored (rawUrl)', () => {
        const jf = createJellyfin({ url: 'https://jellyfin.home.example', token: 'tok-123', userId: 'user-1', deviceId: 'dev-1', fetchImpl: async () => { throw new Error('no network here'); } });
        const raw = new URL(jf.rawUrl('s1'));
        assert.equal(raw.pathname, '/Audio/s1/stream');
        assert.equal(raw.searchParams.get('static'), 'true');
        assert.equal(raw.searchParams.get('ApiKey'), 'tok-123');
        assert.equal(raw.searchParams.get('DeviceId'), 'dev-1');
        assert.equal(raw.searchParams.get('AudioCodec'), null, 'never transcoded');
        const sub = createSubsonic({ url: 'https://music.example', username: 'kaona', ...credentialsFor('sesame') });
        const s = new URL(sub.rawUrl('42'));
        assert.equal(s.pathname, '/rest/stream');
        assert.equal(s.searchParams.get('id'), '42');
        assert.equal(s.searchParams.get('format'), 'raw');
        assert.equal(s.searchParams.get('maxBitRate'), null);
    });

    await test('bit-perfect: streamFor gives the engine the raw stream, files stay files', async () => {
        const catalog = demoCatalog(path.join(os.tmpdir(), 'kaona-subsonic-mock-bitperfect'), { seconds: 2 });
        const mock = createMockServer({ catalog, user: 'kaona', password: 'sesame' });
        const { url } = await mock.listen(0);
        try {
            const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:bitperfect' });
            await db.tracks.upsertMany([{ id: 'local:a', path: '/m/a.flac', folder: '/m', title: 'A', artist: 'B', album: 'C', durationMs: 1000 }]);
            const platform = { kind: 'test', bitPerfect: true, canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl: (...a) => fetch(...a) };
            const kaona = createKaonaClient({ db });
            await kaona.load();
            const library = createLibrary({ db, platform, kaona });
            await library.load();
            await library.addServer({ url, username: 'kaona', password: 'sesame', name: 'Mock' });
            for (let i = 0; i < 50 && !library.serverPlaylists().length; i++) await new Promise((r) => setTimeout(r, 20));
            const tracks = await library.serverPlaylistTracks(library.serverPlaylists()[0].id);
            const raw = new URL(library.playerTrackSync(tracks[0].id).streamUrl);
            assert.equal(raw.pathname, '/rest/stream');
            assert.equal(raw.searchParams.get('format'), 'raw');
            assert.equal(raw.searchParams.get('maxBitRate'), null);
            assert.equal(library.playerTrackSync('local:a').streamUrl, 'file:///m/a.flac');
            // The page's own player: the stream as before.
            platform.bitPerfect = false;
            assert.equal(new URL(library.playerTrackSync(tracks[0].id).streamUrl).searchParams.get('format'), null);
        } finally {
            await mock.close();
        }
    });

    await test('bit-perfect: Réglages writes kaona:bit-perfect and offers the restart', async () => {
        await withPage(async () => {
            const { bitPerfectSection } = await import('../src/app/bit-perfect-view.js');
            assert.equal(bitPerfectSection({ platform: { nativeEngine: false } }), null, 'no engine, no choice');
            const toasts = [];
            let reloads = 0;
            const section = bitPerfectSection({ platform: { nativeEngine: true, bitPerfect: false }, toast: (m) => toasts.push(m), reload: () => { reloads++; } });
            assert.ok(textOf(section).includes('Bit-perfect (WASAPI exclusif)'));
            assert.ok(textOf(section).includes('24 bits / 96 ou 192 kHz'));
            const box = all(section).find((e) => e.tagName === 'INPUT' && e.attrs.type === 'checkbox');
            assert.equal(box.attrs.checked, undefined, 'off by default');
            const restartRow = all(section).find((e) => e.className === 'form__row' && textOf(e).includes('Relancer maintenant'));
            assert.equal(restartRow.style.display, 'none');
            fire(box, 'change', { target: { checked: true } });
            assert.equal(localStorage.getItem('kaona:bit-perfect'), 'on');
            assert.equal(restartRow.style.display, '');
            assert.equal(toasts.at(-1), 'Relance Kaona pour l’appliquer');
            fire(all(restartRow).find((e) => e.tagName === 'BUTTON'), 'click', {});
            assert.equal(reloads, 1, '« Relancer maintenant » reloads the page');
            fire(box, 'change', { target: { checked: false } });
            assert.equal(localStorage.getItem('kaona:bit-perfect'), null, 'off is no key at all');
            assert.equal(restartRow.style.display, 'none', 'back to what plays: nothing to restart');
        });
    });

    await test('bit-perfect: while it plays, the engine\'s outputs are listed and chosen', async () => {
        await withPage(async () => {
            const { bitPerfectSection } = await import('../src/app/bit-perfect-view.js');
            const chosen = [];
            const toasts = [];
            localStorage.setItem('kaona:bit-perfect', 'on');
            const platform = {
                nativeEngine: true, bitPerfect: true,
                engineDevices: async () => [{ id: 'dev-1', name: 'Haut-parleurs', default: true }, { id: 'dev-2', name: 'Carte USB 2|2', default: false }],
                engineDevice: () => 'dev-2',
                setEngineDevice: async (id) => { chosen.push(id); },
            };
            const section = bitPerfectSection({ platform, toast: (m) => toasts.push(m) });
            assert.equal(all(section).find((e) => e.tagName === 'INPUT').attrs.checked, '');
            await tick();
            await tick();
            const select = all(section).find((e) => e.tagName === 'SELECT');
            assert.ok(select, 'the engine\'s outputs');
            const options = select.children.map((o) => [o.attrs.value, textOf(o), o.attrs.selected !== undefined]);
            assert.deepEqual(options, [['', 'Sortie par défaut de Windows', false], ['dev-1', 'Haut-parleurs', false], ['dev-2', 'Carte USB 2|2', true]]);
            fire(select, 'change', { target: { value: 'dev-1' } });
            await tick();
            assert.deepEqual(chosen, ['dev-1']);
            assert.equal(toasts.at(-1), 'Son sur Haut-parleurs');
        });
    });

    await test('bit-perfect: the equalizer stays in sight, greyed', async () => {
        await withPage(async () => {
            const { audioOutputSection } = await import('../src/app/audio-output-view.js');
            const { EQ_PRESETS } = await import('../src/app/audio-output.js');
            const { flatCurve, defaultNodes } = await import('../src/app/eq-core.js');
            const audioOut = {
                supports: { output: false, eq: false, graph: false },
                eq: { on: true, preset: 'flat', gains: EQ_PRESETS.flat.gains.slice(), glue: false, mode: 'draw', curve: flatCurve(), nodes: defaultNodes(), ab: false },
                output: { id: '', label: '' },
                outputs: async () => ({ named: true, list: [] }),
                onChange: () => () => {},
                setEq: () => { throw new Error('nothing may change in bit-perfect'); },
            };
            assert.equal(audioOutputSection({ audioOut, toast: () => {} }), null, 'the engine plays: nothing to show without bit-perfect');
            const section = audioOutputSection({ audioOut, toast: () => {}, bitPerfect: true });
            const greyed = all(section).find((e) => e.className === 'is-disabled');
            assert.ok(greyed, 'a greyed box');
            assert.equal(greyed.attrs['aria-disabled'], 'true');
            assert.ok(all(greyed).some((e) => e.className === 'sig-eq'), 'the equalizer inside');
            assert.ok(textOf(section).includes('Désactivé en bit-perfect'));
            assert.ok(!all(section).some((e) => e.tagName === 'SELECT' && e.attrs['aria-label'] === 'Sortie audio'), 'no page output list');
        });
    });

    await test('bit-perfect: the volume stays at 100 %, the bar\'s control greyed', () => {
        const storage = memoryStorage();
        storage.setItem('kaona:volume', '0.4');
        const listeners = {};
        const audio = { __native: true, volume: 1, currentTime: 0, duration: 100, paused: true, addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); } };
        const bus = createAudioBus({ storage, fixedVolume: true });
        bus.attach({ _audio: audio, state: () => ({ track: 'sub:1:a' }) });
        assert.equal(bus.hooks.getVolume(), 1);
        bus.hooks.setVolume(0.2);
        assert.equal(bus.hooks.getVolume(), 1, 'the slider cannot lower it');
        assert.equal(audio.volume, 1, 'the element is left alone');
        assert.equal(storage.getItem('kaona:volume'), '0.4', 'the level of the other mode is kept');
        // The page's own player: the bus as before.
        const free = createAudioBus({ storage });
        assert.equal(free.hooks.getVolume(), 0.4);

        const button = { disabled: false, title: 'Couper le son' };
        const range = { disabled: false, title: '' };
        const classes = new Set();
        const attrs = {};
        const vol = { querySelectorAll: () => [button, range], classList: { add: (c) => classes.add(c) }, setAttribute: (k, v) => { attrs[k] = v; } };
        const bar = { querySelector: (sel) => (sel === '.mu-vol' ? vol : null) };
        assert.equal(lockBarVolume(bar), true);
        assert.equal(button.disabled, true);
        assert.equal(range.disabled, true);
        assert.equal(range.title, 'Volume à la carte (bit-perfect)');
        assert.ok(classes.has('is-disabled'));
        assert.equal(attrs['aria-disabled'], 'true');
        assert.equal(lockBarVolume(null), false);
    });
}
