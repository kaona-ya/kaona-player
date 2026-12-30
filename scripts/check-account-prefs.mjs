// What lived on the device only and follows the Kaolu Account (src/app/account-prefs.js,
// timed-map.js, portable-keys.js): the maps merge entry by entry, a song is
// named by its source, and the app removed, installed again and signed in
// finds it all, with the real settings-sync.js against an account that has
// kaona-api's rules (16 KB a value, 64 KB a request, no secret's name).
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createSettingsSync, SHARED_SETTINGS, MERGES, inBatches } from '../src/app/settings-sync.js';
import { createAccountPrefs, ACCOUNT_PREFS, ACCOUNT_MAPS, eqPresetOf, safePhotoUrl, MAP_CHARS } from '../src/app/account-prefs.js';
import { mergeTimed, stampPlain, plainOf, fitTimed, pruneGone, timedOf, same } from '../src/app/timed-map.js';
import { createPortableKeys, keyOfDeviceId } from '../src/app/portable-keys.js';
import { onAccountApplied } from '../src/app/prefs-bus.js';
import { NPBG_DEFAULTS } from '../src/app/np-backdrop-settings.js';

// kaona-api src/settings.js and src/app.js (MAX_BODY).
const KEY = /^[a-z][a-zA-Z0-9:_.-]{0,63}$/;
const SECRET = /key|token|secret|password|passwd|session|salt|cookie/i;
const MAX_VALUE = 16 * 1024;
const MAX_BODY = 64 * 1024;

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, keys: () => [...m.keys()] }; };
function memoryDb(initial = {}) {
    const values = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
    // Values go through JSON, as in the device's base.
    return { settings: { get: async (k, fallback = null) => (values.has(k) ? JSON.parse(values.get(k)) : fallback), set: async (k, v) => { values.set(k, JSON.stringify(v)); } }, values };
}

function account() {
    const stored = {};
    const puts = [];
    return {
        stored, puts,
        client: () => ({
            isSignedIn: () => true,
            getSettings: async () => ({ values: JSON.parse(JSON.stringify(stored)) }),
            putSettings: async ({ values }) => {
                const body = JSON.stringify({ values });
                if (Buffer.byteLength(body) > MAX_BODY) throw new Error('corps trop long');
                puts.push(Object.keys(values));
                for (const [k, e] of Object.entries(values)) {
                    if (!KEY.test(k) || SECRET.test(k)) throw new Error(`réglage invalide : ${k}`);
                    if (JSON.stringify(e.v).length > MAX_VALUE) throw new Error(`valeur trop longue : ${k}`);
                }
                for (const [k, e] of Object.entries(values)) if (!stored[k] || stored[k].at < e.at) stored[k] = { v: JSON.parse(JSON.stringify(e.v)), at: e.at };
                return { values: stored };
            },
        }),
    };
}

// A library of server rows: `row` is this install's own id, `src` the source's id on the account.
function fakeLibrary(rows, { locals = [], tracks = {} } = {}) {
    const lib = {
        servers: rows.map((r) => ({ id: r.row, kind: r.kind || 'jellyfin', src: r.src })),
        reloads: 0, asked: [],
        accountSourceId: (s) => s.src,
        portableRef(id) {
            const m = /^sub:([^:]+):(.+)$/.exec(String(id));
            if (!m) return String(id).startsWith('local:') ? String(id) : null;
            const s = lib.servers.find((x) => x.id === m[1]);
            return s ? `${s.src}:${m[2]}` : null;
        },
        idFromRef(ref) {
            const m = /^(src:[^:]+):(.+)$/.exec(String(ref));
            if (m) { const s = lib.servers.find((x) => x.src === m[1]); return s ? `sub:${s.id}:${m[2]}` : null; }
            return locals.includes(ref) ? ref : null;
        },
        getTrackSync: (id) => tracks[id] || null,
        trackSnapshot: (id) => tracks[id] || null,
        playerTrack: async (id) => { lib.asked.push(id); return tracks[id] || null; },
        reloadChoices: async () => { lib.reloads++; },
    };
    return lib;
}

function device({ acc, rows, clock, legacy = {}, settings = {}, locals = [], tracks = {} }) {
    const storage = memoryStorage();
    for (const [k, v] of Object.entries(legacy)) storage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
    const db = memoryDb(settings);
    const library = fakeLibrary(rows, { locals, tracks });
    const d = { storage, db, library, applied: [] };
    d.sync = createSettingsSync({ db, kaona: acc.client(), now: clock, onApplied: async (keys) => { d.applied.push(...(await d.prefs.apply(keys))); } });
    d.prefs = createAccountPrefs({ db, storage, adopt: d.sync.adopt, now: clock, delayMs: 5 });
    d.prefs.attachLibrary(library);
    d.json = (k, fallback = null) => { const v = JSON.parse(storage.getItem(k) || 'null'); return v == null ? fallback : v; };
    // A sync, what it took written into the device's copies, and what those gave back sent.
    d.round = async () => { const r = await d.sync.sync(); await d.prefs.idle(); const r2 = await d.sync.sync(); await d.prefs.idle(); return { taken: [...r.taken, ...r2.taken], sent: [...r.sent, ...r2.sent] }; };
    return d;
}

const preset = (id, name, base = 0) => ({ id, name, gains: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((g) => g / 3 + base), curve: Array.from({ length: 61 }, (_, i) => Math.sin(i / 7) * 6.123456789 + base), glue: false });

export async function accountPrefsTests(test) {
    await test('timed map: the latest entry wins whichever side merges, one taken away stays away, a later one comes back', () => {
        const a = { x: { v: 1, at: 10 }, y: { v: 'a', at: 10 }, z: { v: 1, at: 5 } };
        const b = { x: { v: 2, at: 20 }, y: { gone: true, at: 15 }, w: { v: 9, at: 1 } };
        const ab = mergeTimed(a, b), ba = mergeTimed(b, a);
        assert.deepEqual(ab, ba, 'the same whichever side merges');
        assert.equal(JSON.stringify(ab), JSON.stringify(ba), 'and in the same order');
        assert.deepEqual(plainOf(ab), { x: 2, z: 1, w: 9 });
        assert.deepEqual(plainOf(mergeTimed(ab, { y: { v: 'back', at: 30 } })), { x: 2, z: 1, w: 9, y: 'back' });
        assert.deepEqual(mergeTimed(ab, ab), ab, 'merging twice changes nothing');
        // The same instant on both sides: one rule for both.
        assert.deepEqual(mergeTimed({ k: { v: 'a', at: 7 } }, { k: { v: 'b', at: 7 } }), mergeTimed({ k: { v: 'b', at: 7 } }, { k: { v: 'a', at: 7 } }));
        assert.deepEqual(timedOf('nonsense'), {});
        assert.deepEqual(timedOf({ bad: { v: 1 }, ok: { v: 1, at: 3 } }), { ok: { v: 1, at: 3 } });
    });

    await test('timed map: a plain map stamped — unchanged entries keep their time, a missing one is gone, one of a source that is not here is left alone', () => {
        const prev = { a: { v: 1, at: 10 }, b: { v: 2, at: 11 }, far: { v: 3, at: 12 }, old: { gone: true, at: 4 } };
        const next = stampPlain(prev, { a: 1, c: 7 }, 50, { keep: (k) => k === 'far' });
        assert.deepEqual(next.a, { v: 1, at: 10 });
        assert.deepEqual(next.b, { gone: true, at: 50 });
        assert.deepEqual(next.c, { v: 7, at: 50 });
        assert.deepEqual(next.far, { v: 3, at: 12 }, 'not this device’s to drop');
        assert.deepEqual(next.old, { gone: true, at: 4 });
        assert.ok(same(stampPlain(next, { a: 1, c: 7 }, 99, { keep: (k) => k === 'far' }), next), 'stamped again, nothing moves');
        // An entry seen for the first time has its own time when it has one; one that changed, or came back, is of now.
        const own = stampPlain({ a: { v: 1, at: 50 }, z: { gone: true, at: 60 } }, { a: 2, b: 5, c: 6, z: 1 }, 100, { timeOf: (k) => ({ a: 10, b: 20, z: 30 }[k]) });
        assert.deepEqual(own, { b: { v: 5, at: 20 }, a: { v: 2, at: 100 }, c: { v: 6, at: 100 }, z: { v: 1, at: 100 } });
        // What was taken away is remembered, not for ever.
        const gone = {};
        for (let i = 1; i <= 10; i++) gone['g' + i] = { gone: true, at: i };
        assert.deepEqual(Object.keys(pruneGone({ ...gone, live: { v: 1, at: 1 } }, 3)).sort(), ['g10', 'g8', 'g9', 'live']);
        assert.equal(Object.values(fitTimed(Object.fromEntries(Array.from({ length: 100 }, (_, i) => ['g' + i, { gone: true, at: i + 1 }])))).length, 60);
    });

    await test('timed map: cut to what the account keeps — the newest stay, the result is under the limit', () => {
        const big = {};
        for (let i = 1; i <= 200; i++) big['k' + i] = { v: 'x'.repeat(200), at: i };
        const fit = fitTimed(big, MAP_CHARS);
        assert.ok(JSON.stringify(fit).length <= MAP_CHARS);
        const kept = Object.keys(fit);
        assert.ok(kept.includes('k200') && !kept.includes('k1'));
        assert.ok(kept.length > 50 && kept.length < 100);
        assert.deepEqual(fitTimed(fit, MAP_CHARS), fit);
    });

    await test('portable names: a server’s song by its source, an Uppwind song by the catalogue’s id, a file by nothing', () => {
        const before = createPortableKeys(fakeLibrary([{ row: 's1', src: 'src:jf' }, { row: 'u1', kind: 'uppwind', src: 'src:up-a' }]));
        // Installed again: other rows, the Uppwind source under another account id.
        const after = createPortableKeys(fakeLibrary([{ row: 's9', src: 'src:jf' }, { row: 'u9', kind: 'uppwind', src: 'src:up-b' }]));
        assert.equal(before.keyOf('sub:s1:abc:def'), 'src:jf:abc:def');
        assert.equal(after.idOf('src:jf:abc:def'), 'sub:s9:abc:def');
        assert.equal(before.keyOf('sub:u1:42'), 'uppwind:42');
        assert.equal(after.idOf('uppwind:42'), 'sub:u9:42');
        assert.equal(before.keyOf('local:1a2b'), null, 'a file stays on the device');
        assert.equal(before.keyOf('sub:gone:1'), null);
        assert.equal(createPortableKeys(fakeLibrary([])).idOf('src:jf:abc'), null, 'its source is not here');
        assert.deepEqual(before.rowPrefixes(), { s1: 'src:jf', u1: 'uppwind' });
        // An id of another install, with what the account knows of its rows.
        assert.equal(keyOfDeviceId('sub:s1:abc', before.rowPrefixes()), 'src:jf:abc');
        assert.equal(keyOfDeviceId('sub:u1:42', before.rowPrefixes()), 'uppwind:42');
        assert.equal(keyOfDeviceId('sub:zz:1', before.rowPrefixes()), null);
        assert.equal(after.hereOf('sub:s1:abc', before.rowPrefixes()), 'sub:s9:abc');
        assert.equal(after.hereOf('sub:s9:abc', {}), 'sub:s9:abc', 'one of this device’s own');
    });

    await test('account prefs: every one is a shared setting kaona-api takes, the maps are merged, none is a device’s own key', () => {
        for (const item of ACCOUNT_PREFS) {
            assert.ok(SHARED_SETTINGS.includes(item.setting), `${item.setting} is shared`);
            assert.ok(KEY.test(item.setting) && !SECRET.test(item.setting), `${item.setting}: a name the account takes`);
            assert.ok(!SHARED_SETTINGS.includes(item.local), `${item.local} itself stays on the device`);
        }
        assert.deepEqual([...ACCOUNT_MAPS].sort(), ['artists:photo', 'eq:presets', 'fallback:choices', 'lyrics:offsets', 'radios:list']);
        for (const k of ACCOUNT_MAPS) assert.equal(typeof MERGES[k], 'function', `${k} is merged, not taken whole`);
        assert.ok(SHARED_SETTINGS.length <= 100);
    });

    await test('account prefs: removed, installed again, signed in — the background, the romanisation, the presets, the photos, the offsets, the choices and the radios are back', async () => {
        const acc = account();
        let clock = 1000;
        const now = () => ++clock;
        const lossless = { id: 'sub:s1:flac1', title: 'Song', artist: 'A', cover: 'http://nas/rest/getCoverArt?id=1&t=SECRETTOKEN&s=SALT' };
        const before = device({
            acc, clock: now, rows: [{ row: 's1', src: 'src:jf' }, { row: 'u1', kind: 'uppwind', src: 'src:up' }], tracks: { 'sub:s1:flac1': lossless },
            legacy: {
                'kaona:npbg': { ...NPBG_DEFAULTS, background: 'orb', speed: 1.5, light: true },
                'kaona:lyrics:romanize': 'off',
                'kaona:eq-user-presets': [preset('user:a', 'Casque'), preset('user:b', 'Salon', 1)],
                'kaona:artist-photo-choice': { 'daft punk': 'https://cdn.example.org/daft.jpg', 'secret one': 'http://nas:8096/Items/1/Images/Primary?api_key=SECRETTOKEN' },
                'kaona:lyrics:offsets': { 'sub:s1:song1': -1.5, 'sub:u1:77': 0.8, 'local:abcd': 2 },
                'kaona:lyrics:custom': { 'sub:s1:song1': '[00:01.00] typed by hand' },
            },
            settings: {
                'kaona:alternatives': {
                    'sub:s1:mp3': { id: 'sub:s1:flac1', auto: false, at: 5, snapshot: lossless, refused: ['sub:s1:live', 'local:file1'] },
                    'sub:s1:auto': { id: 'sub:s1:flac1', auto: true, at: 5, snapshot: lossless, refused: [] },
                    'sub:u1:9': { none: true, at: 6, refused: [] },
                    'sub:s1:video': { id: 'yt:dQw4', auto: false, at: 7, snapshot: { id: 'yt:dQw4', source: 'youtube', videoId: 'dQw4', title: 'Clip', artist: 'Chaîne', durationMs: 200000, cover: 'https://i.ytimg.com/x.jpg' }, refused: [] },
                    'local:file2': { none: true, at: 8, refused: [] },
                },
                'radios:saved': [
                    { id: 'sub:s1:seed', title: 'Radio · Seed', seed: { id: 'sub:s1:seed', title: 'Seed', artist: 'A', cover: 'http://nas/cover?t=SECRETTOKEN' }, at: 900, ids: ['sub:s1:seed', 'sub:s1:x'], snaps: { 'sub:s1:x': lossless } },
                    { id: 'local:seedfile', title: 'Radio · Fichier', seed: { id: 'local:seedfile', title: 'Fichier', artist: 'B', cover: '' }, at: 800, ids: [], snaps: {} },
                ],
            },
        });
        try {
            await before.prefs.adopt();
            await before.round();
            const up = JSON.stringify(acc.stored);
            for (const k of ['np:backdrop', 'lyrics:romanize', 'eq:presets', 'artists:photo', 'lyrics:offsets', 'fallback:choices', 'radios:list']) {
                assert.ok(acc.stored[k], `${k} is on the account`);
                assert.ok(JSON.stringify(acc.stored[k].v).length <= MAX_VALUE, `${k} fits`);
            }
            assert.ok(!/SECRETTOKEN|SALT|getCoverArt|api_key/.test(up), 'no cover address, no token, no salt went up');
            assert.ok(!/local:/.test(up), 'nothing about a local file went up');
            assert.ok(!/typed by hand/.test(up), 'the lyrics typed by hand stay on the device');
            assert.ok(!/sub:s1|sub:u1/.test(up), 'no id of this install went up');
            assert.equal(acc.stored['fallback:choices'].v['src:jf:auto'], undefined, 'an automatic choice is each device’s own');

            // The app removed and installed again: nothing on the device, other rows, the same sources.
            const after = device({ acc, clock: now, rows: [{ row: 's7', src: 'src:jf' }, { row: 'u7', kind: 'uppwind', src: 'src:up2' }], tracks: { 'sub:s7:flac1': { id: 'sub:s7:flac1', title: 'Song', artist: 'A' } } });
            const told = [];
            const offs = ['kaona:npbg', 'kaona:lyrics:romanize', 'kaona:eq-user-presets', 'kaona:artist-photo-choice', 'kaona:lyrics:offsets', 'kaona:alternatives', 'radios:saved'].map((n) => onAccountApplied(n, (name) => told.push(name)));
            try {
                await after.prefs.adopt();
                const r = await after.round();
                assert.deepEqual(r.sent, [], 'an empty install overwrites nothing on the account');
                assert.equal(after.json('kaona:npbg').background, 'orb');
                assert.equal(after.json('kaona:npbg').speed, 1.5);
                assert.equal(after.storage.getItem('kaona:lyrics:romanize'), 'off');
                const presets = after.json('kaona:eq-user-presets', []);
                assert.deepEqual(presets.map((p) => p.name), ['Casque', 'Salon']);
                assert.equal(presets[0].id, 'user:a');
                assert.equal(presets[0].curve.length, 61);
                assert.ok(Math.abs(presets[0].curve[10] - preset('user:a', 'Casque').curve[10]) < 0.006, 'to the hundredth of a dB');
                assert.deepEqual(after.json('kaona:artist-photo-choice'), { 'daft punk': 'https://cdn.example.org/daft.jpg' });
                assert.deepEqual(after.json('kaona:lyrics:offsets'), { 'sub:s7:song1': -1.5, 'sub:u7:77': 0.8 }, 'under this install’s ids; the file’s offset stayed on the other device');
                const choices = await after.db.settings.get('kaona:alternatives', {});
                assert.equal(choices['sub:s7:mp3'].id, 'sub:s7:flac1');
                assert.equal(choices['sub:s7:mp3'].auto, false);
                assert.deepEqual(choices['sub:s7:mp3'].snapshot, { id: 'sub:s7:flac1', title: 'Song', artist: 'A' }, 'the snapshot is this device’s own');
                assert.deepEqual(choices['sub:s7:mp3'].refused, ['sub:s7:live']);
                assert.equal(choices['sub:u7:9'].none, true);
                assert.equal(choices['sub:s7:video'].id, 'yt:dQw4');
                assert.equal(choices['sub:s7:video'].snapshot.videoId, 'dQw4');
                assert.equal(choices['sub:s7:video'].snapshot.title, 'Clip');
                assert.equal(choices['sub:s7:auto'], undefined);
                assert.ok(after.library.reloads >= 1, 'the library reads its choices again');
                const radios = await after.db.settings.get('radios:saved', []);
                assert.deepEqual(radios.map((e) => [e.id, e.title, e.seed.title, e.seed.artist, e.ids.length]), [['sub:s7:seed', 'Radio · Seed', 'Seed', 'A', 0]], 'the radio is back, to be drawn when opened');
                for (const n of ['kaona:npbg', 'kaona:lyrics:romanize', 'kaona:eq-user-presets', 'kaona:artist-photo-choice', 'kaona:lyrics:offsets', 'kaona:alternatives', 'radios:saved']) assert.ok(told.includes(n), `${n}: the screens are told`);
                // Settled: neither device has anything more to say.
                assert.deepEqual((await after.round()).sent, []);
                assert.deepEqual((await before.round()).sent, []);
                assert.deepEqual((await after.round()).taken, []);
            } finally { after.prefs.stop(); for (const off of offs) off(); }
        } finally { before.prefs.stop(); }
    });

    await test('account prefs: two devices that both had some — the maps keep both sides’ entries, the single values take the account’s', async () => {
        const acc = account();
        let clock = 1000;
        const now = () => ++clock;
        const rows = [{ row: 's1', src: 'src:jf' }];
        const a = device({ acc, clock: now, rows, legacy: { 'kaona:npbg': { ...NPBG_DEFAULTS, background: 'orb' }, 'kaona:eq-user-presets': [preset('user:a', 'Casque')], 'kaona:lyrics:offsets': { 'sub:s1:1': 1, 'sub:s1:2': 2 } } });
        const b = device({ acc, clock: now, rows: [{ row: 's2', src: 'src:jf' }], legacy: { 'kaona:npbg': { ...NPBG_DEFAULTS, speed: 0.5 }, 'kaona:eq-user-presets': [preset('user:b', 'Enceintes')], 'kaona:lyrics:offsets': { 'sub:s2:2': -3, 'sub:s2:3': 3 } } });
        try {
            await a.prefs.adopt(); await a.round();
            await b.prefs.adopt(); await b.round();
            await a.round();
            for (const d of [a, b]) {
                assert.deepEqual(d.json('kaona:eq-user-presets', []).map((p) => p.name).sort(), ['Casque', 'Enceintes']);
                assert.equal(d.json('kaona:npbg').background, 'orb', 'the first device’s background is the account’s');
                assert.equal(d.json('kaona:npbg').speed, 1);
            }
            const row = (d) => d.library.servers[0].id;
            for (const d of [a, b]) assert.deepEqual(Object.keys(d.json('kaona:lyrics:offsets')).sort(), [1, 2, 3].map((n) => `sub:${row(d)}:${n}`));
            assert.equal(a.json('kaona:lyrics:offsets')['sub:s1:2'], b.json('kaona:lyrics:offsets')['sub:s2:2'], 'the same offset on both for the song both had set');
            assert.deepEqual((await a.round()).sent, []);
            assert.deepEqual((await b.round()).sent, []);
        } finally { a.prefs.stop(); b.prefs.stop(); }
    });

    await test('account prefs: a change on one device shows on the other, a preset deleted there leaves here and does not come back', async () => {
        const acc = account();
        let clock = 1000;
        const now = () => ++clock;
        const a = device({ acc, clock: now, rows: [{ row: 's1', src: 'src:jf' }], legacy: { 'kaona:eq-user-presets': [preset('user:a', 'Casque'), preset('user:b', 'Salon')] } });
        const b = device({ acc, clock: now, rows: [{ row: 's2', src: 'src:jf' }] });
        try {
            await a.prefs.adopt(); await a.round();
            await b.prefs.adopt(); await b.round();
            assert.equal(b.json('kaona:eq-user-presets', []).length, 2);
            // B deletes one, saves another, sets an offset and turns the romanisation off (the modules write, then tell).
            b.storage.setItem('kaona:eq-user-presets', JSON.stringify([...b.json('kaona:eq-user-presets').filter((p) => p.name !== 'Salon'), preset('user:c', 'Nuit')]));
            await b.prefs.pushNow('kaona:eq-user-presets');
            b.storage.setItem('kaona:lyrics:offsets', JSON.stringify({ 'sub:s2:5': 2.5 }));
            await b.prefs.pushNow('kaona:lyrics:offsets');
            b.storage.setItem('kaona:lyrics:romanize', 'off');
            await b.prefs.pushNow('kaona:lyrics:romanize');
            b.storage.removeItem('kaona:npbg'); // « Réinitialiser » when nothing was ever chosen: nothing to say
            assert.equal(await b.prefs.pushNow('kaona:npbg'), false);
            await b.round();
            const r = await a.round();
            assert.ok(r.taken.includes('eq:presets') && r.taken.includes('lyrics:offsets') && r.taken.includes('lyrics:romanize'));
            assert.deepEqual(a.json('kaona:eq-user-presets').map((p) => p.name), ['Casque', 'Nuit']);
            assert.deepEqual(a.json('kaona:lyrics:offsets'), { 'sub:s1:5': 2.5 });
            assert.equal(a.storage.getItem('kaona:lyrics:romanize'), 'off');
            assert.ok(a.applied.includes('eq:presets'));
            // The offset set back to 0 on A: gone on B too.
            a.storage.setItem('kaona:lyrics:offsets', '{}');
            await a.prefs.pushNow('kaona:lyrics:offsets');
            await a.round(); await b.round();
            assert.deepEqual(b.json('kaona:lyrics:offsets'), {});
            assert.deepEqual((await a.round()).sent, []);
            assert.deepEqual((await b.round()).sent, []);
            assert.deepEqual(b.json('kaona:eq-user-presets').map((p) => p.name), ['Casque', 'Nuit'], '« Salon » did not come back');
        } finally { a.prefs.stop(); b.prefs.stop(); }
    });

    await test('account prefs: the background chosen then reset — the defaults go up, the old choice does not come back', async () => {
        const acc = account();
        let clock = 1000;
        const now = () => ++clock;
        const a = device({ acc, clock: now, rows: [], legacy: { 'kaona:npbg': { ...NPBG_DEFAULTS, background: 'orb' } } });
        try {
            await a.prefs.adopt(); await a.round();
            assert.equal(acc.stored['np:backdrop'].v.background, 'orb');
            a.storage.removeItem('kaona:npbg');
            assert.equal(await a.prefs.pushNow('kaona:npbg'), true);
            await a.round();
            assert.equal(acc.stored['np:backdrop'].v.background, NPBG_DEFAULTS.background);
            // The app started again: the account's value is this one, nothing to bring back.
            await a.prefs.adopt();
            assert.equal(a.json('kaona:npbg').background, NPBG_DEFAULTS.background);
        } finally { a.prefs.stop(); }
    });

    await test('account prefs: a song whose source is not on this device — its entry waits, is not dropped, and applies when the source comes', async () => {
        const acc = account();
        let clock = 1000;
        const now = () => ++clock;
        const a = device({
            acc, clock: now, rows: [{ row: 's1', src: 'src:jf' }, { row: 'n1', src: 'src:navi' }],
            legacy: { 'kaona:lyrics:offsets': { 'sub:s1:1': 1, 'sub:n1:9': -2 } },
            settings: {
                'kaona:alternatives': { 'sub:s1:mp3': { id: 'sub:n1:flac', auto: false, at: 5, snapshot: null, refused: ['sub:n1:live'] } },
                'radios:saved': [{ id: 'sub:n1:seed', title: 'Radio · N', seed: { id: 'sub:n1:seed', title: 'N', artist: 'X', cover: '' }, at: 5, ids: [], snaps: {} }],
            },
        });
        // The phone has the Jellyfin only.
        const phone = device({ acc, clock: now, rows: [{ row: 's5', src: 'src:jf' }] });
        try {
            await a.prefs.adopt(); await a.round();
            await phone.prefs.adopt(); await phone.round();
            assert.deepEqual(phone.json('kaona:lyrics:offsets'), { 'sub:s5:1': 1 });
            assert.deepEqual(await phone.db.settings.get('radios:saved', []), []);
            assert.equal((await phone.db.settings.get('kaona:alternatives', {}))['sub:s5:mp3'], undefined, 'the chosen copy is not here: nothing forced');
            // The phone changes its own things: what waits stays on the account.
            phone.storage.setItem('kaona:lyrics:offsets', JSON.stringify({ 'sub:s5:1': 1, 'sub:s5:2': 4 }));
            await phone.prefs.pushNow('kaona:lyrics:offsets');
            await phone.prefs.pushNow('kaona:alternatives');
            await phone.prefs.pushNow('radios:saved');
            await phone.round();
            assert.equal(acc.stored['lyrics:offsets'].v['src:navi:9'].v, -2);
            assert.equal(acc.stored['fallback:choices'].v['src:jf:mp3'].v.alt, 'src:navi:flac', 'the choice made elsewhere is still there');
            assert.deepEqual(acc.stored['fallback:choices'].v['src:jf:mp3'].v.refused, ['src:navi:live']);
            assert.ok(!acc.stored['radios:list'].v['src:navi:seed'].gone);
            // The Navidrome is added on the phone.
            phone.library.servers.push({ id: 'n5', kind: 'subsonic', src: 'src:navi' });
            await phone.prefs.refresh();
            assert.deepEqual(phone.json('kaona:lyrics:offsets'), { 'sub:s5:1': 1, 'sub:s5:2': 4, 'sub:n5:9': -2 });
            const c = (await phone.db.settings.get('kaona:alternatives', {}))['sub:s5:mp3'];
            assert.equal(c.id, 'sub:n5:flac');
            assert.deepEqual(c.refused, ['sub:n5:live']);
            assert.deepEqual((await phone.db.settings.get('radios:saved', [])).map((e) => e.id), ['sub:n5:seed']);
            // The chosen copy was not read yet on the phone: asked to its server, behind.
            await new Promise((r) => setTimeout(r, 10));
            assert.deepEqual(phone.library.asked, ['sub:n5:flac']);
            await a.round();
            assert.equal(a.json('kaona:lyrics:offsets')['sub:s1:2'], 4);
            assert.equal((await a.db.settings.get('kaona:alternatives', {}))['sub:s1:mp3'].id, 'sub:n1:flac', 'untouched where it was made');
        } finally { a.prefs.stop(); phone.prefs.stop(); }
    });

    await test('account prefs: more presets than the account keeps — the device keeps them all, the newest go up, an older one follows when room is made', async () => {
        const acc = account();
        let clock = 1000;
        const now = () => ++clock;
        const a = device({ acc, clock: now, rows: [] });
        try {
            await a.prefs.adopt();
            const list = [];
            for (let i = 1; i <= 60; i++) {
                list.push(preset('user:' + i, 'Préréglage ' + String(i).padStart(2, '0')));
                a.storage.setItem('kaona:eq-user-presets', JSON.stringify(list));
                await a.prefs.pushNow('kaona:eq-user-presets');
            }
            await a.round();
            const up = acc.stored['eq:presets'].v;
            const names = Object.keys(up);
            assert.ok(JSON.stringify(up).length <= MAP_CHARS && names.length >= 20 && names.length < 60, `${names.length} of 60 fit`);
            assert.ok(names.includes('préréglage 60') && !names.includes('préréglage 01'), 'the newest are the ones that travel');
            assert.equal(a.json('kaona:eq-user-presets').length, 60, 'the device has them all');
            // Another device gets the newest; the first device loses none when it comes back.
            const b = device({ acc, clock: now, rows: [] });
            try {
                await b.prefs.adopt(); await b.round();
                assert.equal(b.json('kaona:eq-user-presets').length, names.length);
                await a.round();
                assert.equal(a.json('kaona:eq-user-presets').length, 60);
                // The 45 newest deleted on A: the older ones take their place on the account.
                a.storage.setItem('kaona:eq-user-presets', JSON.stringify(a.json('kaona:eq-user-presets').slice(0, 15)));
                await a.prefs.pushNow('kaona:eq-user-presets');
                await a.round(); await b.round();
                assert.ok(acc.stored['eq:presets'].v['préréglage 01'] && !acc.stored['eq:presets'].v['préréglage 01'].gone, 'the oldest is on the account now');
                assert.deepEqual(b.json('kaona:eq-user-presets').map((p) => p.name), a.json('kaona:eq-user-presets').map((p) => p.name));
                assert.equal(b.json('kaona:eq-user-presets').length, 15);
                assert.ok(JSON.stringify(acc.stored['eq:presets'].v).length <= MAP_CHARS);
            } finally { b.prefs.stop(); }
        } finally { a.prefs.stop(); }
    });

    await test('account prefs: two devices with forty radios each — both end with the same forty latest, by the time each was made', async () => {
        const acc = account();
        let clock = 1770000000000;
        const now = () => ++clock;
        const T0 = 1760000000000;
        const radiosOf = (row, shift) => Array.from({ length: 40 }, (_, i) => ({ id: `sub:${row}:${shift}${i}`, title: 'Radio · ' + shift + i, seed: { id: `sub:${row}:${shift}${i}`, title: shift + i, artist: 'A', cover: '' }, at: T0 + i * 1000 + (shift === 'b' ? 500 : 0), ids: ['x'], snaps: {} })).reverse();
        const a = device({ acc, clock: now, rows: [{ row: 's1', src: 'src:jf' }], settings: { 'radios:saved': radiosOf('s1', 'a') } });
        const b = device({ acc, clock: now, rows: [{ row: 's2', src: 'src:jf' }], settings: { 'radios:saved': radiosOf('s2', 'b') } });
        try {
            await a.prefs.adopt(); await a.round();
            await b.prefs.adopt(); await b.round();
            await a.round(); await b.round(); await a.round();
            const names = async (d) => (await d.db.settings.get('radios:saved', [])).map((e) => e.seed.title);
            const onA = await names(a), onB = await names(b);
            assert.equal(onA.length, 40);
            assert.deepEqual(onA, onB, 'the same list on both, newest first');
            // The forty latest of the eighty: a20…a39 and b20…b39, interleaved by their time.
            assert.deepEqual(onA.slice(0, 4), ['b39', 'a39', 'b38', 'a38']);
            assert.deepEqual(onA.slice(-2), ['b20', 'a20']);
            assert.equal((await a.db.settings.get('radios:saved', [])).find((e) => e.seed.title === 'a39').ids.length, 1, 'its own keep their songs');
            assert.deepEqual((await a.round()).sent, []);
            assert.deepEqual((await b.round()).sent, []);
        } finally { a.prefs.stop(); b.prefs.stop(); }
    });

    await test('account prefs: two devices over the account’s limit — they settle on the newest of both, each keeps its own, nothing is swapped for ever', async () => {
        const acc = account();
        let clock = 1770000000000;
        const now = () => ++clock;
        const T0 = 1760000000000;
        // Forty presets each, saved in turn (their ids say when): A's at even seconds, B's at odd ones.
        const presetsOf = (who, shift) => Array.from({ length: 40 }, (_, i) => preset('user:' + (T0 + (i * 2 + shift) * 1000).toString(36), `${who} ${String(i).padStart(2, '0')}`));
        const a = device({ acc, clock: now, rows: [], legacy: { 'kaona:eq-user-presets': presetsOf('A', 0) } });
        const b = device({ acc, clock: now, rows: [], legacy: { 'kaona:eq-user-presets': presetsOf('B', 1) } });
        try {
            await a.prefs.adopt(); await a.round();
            await b.prefs.adopt(); await b.round();
            let quiet = 0;
            for (let i = 0; i < 8 && quiet < 2; i++) {
                const ra = await a.round(), rb = await b.round();
                quiet = ra.sent.length + rb.sent.length + ra.taken.length + rb.taken.length ? 0 : quiet + 1;
            }
            assert.equal(quiet, 2, 'both devices have nothing more to say');
            const up = Object.entries(acc.stored['eq:presets'].v).filter(([, e]) => !e.gone);
            assert.ok(JSON.stringify(acc.stored['eq:presets'].v).length <= MAP_CHARS);
            // The newest of the eighty, in a row: B 39, A 39, B 38, A 38…
            const byTime = [...presetsOf('A', 0), ...presetsOf('B', 1)].sort((x, y) => parseInt(y.id.slice(5), 36) - parseInt(x.id.slice(5), 36)).map((p) => p.name.toLowerCase());
            assert.deepEqual(up.map(([k]) => k).reverse(), byTime.slice(0, up.length));
            assert.ok(up.length >= 20);
            const namesOn = (d) => d.json('kaona:eq-user-presets').map((p) => p.name);
            for (let i = 0; i < 40; i++) {
                assert.ok(namesOn(a).includes(`A ${String(i).padStart(2, '0')}`), 'A keeps all of its own');
                assert.ok(namesOn(b).includes(`B ${String(i).padStart(2, '0')}`), 'B keeps all of its own');
            }
            assert.ok(namesOn(a).includes('B 39') && namesOn(b).includes('A 39'), 'and each has the other’s newest');
        } finally { a.prefs.stop(); b.prefs.stop(); }
    });

    await test('account prefs: only a plain public address of a photo goes up; a preset is kept to the hundredth of a dB', () => {
        assert.equal(safePhotoUrl('https://cdn.example.org/a.jpg?size=800'), true);
        assert.equal(safePhotoUrl('http://nas:8096/Items/1/Images/Primary?maxWidth=800&quality=90'), true);
        for (const u of ['http://nas/rest/getCoverArt?id=1&u=lucas&t=abc&s=def', 'http://nas/Items/1/Images/Primary?api_key=abc', 'https://x.example/a.jpg?token=1', 'asset://localhost/photo.jpg', 'blob:abc', '', null]) assert.equal(safePhotoUrl(u), false, String(u));
        const p = eqPresetOf({ id: 'user:x', name: '  Mon réglage  ', gains: [1.23456, 0, 0, 0, 0, 0, 0, 0, 0, -3.999], curve: Array.from({ length: 61 }, () => 1.23456), glue: 1 });
        assert.deepEqual([p.name, p.gains[0], p.gains[9], p.curve[0], p.glue], ['Mon réglage', 1.23, -4, 1.23, true]);
        assert.equal(eqPresetOf({ name: 'x', gains: [0], curve: [1, 2] }).curve, undefined, 'a curve that is not one is left out (the gains draw it)');
        assert.equal(eqPresetOf({ name: '', gains: [] }), null);
        assert.ok(JSON.stringify(eqPresetOf(preset('user:a', 'Casque'))).length < 600);
    });

    await test('settings sync: what goes up is cut in requests under kaona-api’s 64 KB, each key once', async () => {
        const send = {};
        for (let i = 0; i < 9; i++) send['big:' + i] = { v: 'é'.repeat(7000), at: 5 }; // 14 KB of UTF-8 each
        const parts = inBatches(send);
        assert.ok(parts.length >= 3);
        assert.deepEqual(parts.flatMap((p) => Object.keys(p)), Object.keys(send));
        for (const p of parts) assert.ok(Buffer.byteLength(JSON.stringify({ values: p })) < MAX_BODY);
        assert.deepEqual(inBatches({}), []);
        // Through the sync itself: nine big values of a device reach the account.
        const acc = account();
        const keys = Object.keys(send);
        const db = memoryDb(Object.fromEntries(keys.map((k) => [k, send[k].v])));
        const sync = createSettingsSync({ db, kaona: acc.client(), keys, merges: {} });
        const r = await sync.sync();
        assert.equal(r.sent.length, 9);
        assert.ok(acc.puts.length >= 3);
        assert.equal(Object.keys(acc.stored).length, 9);
    });
}
