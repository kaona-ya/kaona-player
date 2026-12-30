// The settings that follow the Kaolu Account (src/app/settings-sync.js): every key
// of the list is one kaona-api accepts (its src/settings.js: the same rules,
// copied here), none names a secret nor a thing of one device, and the plain
// choices added on 13 Nov. 2026 travel from one install to the next.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createSettingsSync, SHARED_SETTINGS } from '../src/app/settings-sync.js';

// kaona-api src/settings.js.
const KEY = /^[a-z][a-zA-Z0-9:_.-]{0,63}$/;
const SECRET = /key|token|secret|password|passwd|session|salt|cookie/i;
// The one secret the account keeps (kaona-api settings.js, KEPT_SECRETS; Lucas, 13 Nov.: his own YouTube
// Data key, « souvenue avec mon Kaolu Account »). Discord's application follows the account since then too.
const KEPT_SECRETS = ['youtube:key'];
const MAX_KEYS = 100;

// What stays on the device on purpose: its identity and secrets, its caches,
// what depends on its screen, its storage, its network or its output.
const DEVICE_ONLY = [
    'kaona:session', 'kaona:deviceId', 'discord:relay',
    'updates:auto', 'updates:lastCheck', 'connect:approveJellyfin', 'sources:declined', 'sources:state', 'servers:spare', 'servers:jfid',
    'quality:wifi', 'quality:mobile', 'quality:offline', 'offline:mode', 'offline:wifiOnly', 'offline:capGb', 'offline:playlists', 'offline:lists',
    'desktop:mediaKeys', 'desktop:shortcuts', 'desktop:closeToTray', 'albums:source', 'home:cols:albums', 'home:cols:artists', 'home:cols:playlists',
    'covers:found', 'covers:songs', 'discover:cache', 'youtube:cache', 'kaona:alternatives', 'playlists:sync', 'settings:sync',
    // Under this device's song ids, or with its servers' snapshots: account-prefs.js
    // copies what can travel into fallback:choices and radios:list; its own
    // whole maps, the account's rows and the listens' cursor are this device's.
    'radios:saved', 'account:full:fallback:choices', 'account:full:radios:list', 'account:rows', 'account:history', 'likes:unliked', 'likes:unsent',
    'account:owner', 'account:ownerEmail', 'account:leaving', 'offline:leftFiles',
    // « Chaînes YouTube » (yt-channels.js): the names this device looked for in vain, when, its clean-up of 0.2.54-14.
    'ytch2:tried', 'ytch2:upgradeAt', 'ytch2:migrated',
];

function memoryDb(initial = {}) {
    const values = new Map(Object.entries(initial));
    return { settings: { get: async (k, fallback = null) => (values.has(k) ? values.get(k) : fallback), set: async (k, v) => { values.set(k, v); } }, values };
}

function account() {
    const stored = {};
    return {
        stored,
        client: () => ({
            isSignedIn: () => true,
            getSettings: async () => ({ values: JSON.parse(JSON.stringify(stored)) }),
            putSettings: async ({ values }) => {
                // As kaona-api: refused names, the newest wins key by key.
                for (const [k, e] of Object.entries(values)) {
                    if (!KEY.test(k) || (SECRET.test(k) && !KEPT_SECRETS.includes(k))) throw new Error(`réglage invalide : ${k}`);
                    if (JSON.stringify(e.v).length > 16 * 1024) throw new Error(`valeur trop longue : ${k}`);
                    if (!stored[k] || stored[k].at < e.at) stored[k] = { v: e.v, at: e.at };
                }
                return { values: stored };
            },
        }),
    };
}

export async function settingsSharedTests(test) {
    await test('settings sync: every shared key is one the account accepts, none a secret nor a device’s own', async () => {
        assert.equal(new Set(SHARED_SETTINGS).size, SHARED_SETTINGS.length, 'no key twice');
        assert.ok(SHARED_SETTINGS.length <= MAX_KEYS, 'under the account’s 100 keys');
        for (const k of SHARED_SETTINGS) {
            assert.ok(KEY.test(k), `${k}: a name kaona-api takes`);
            assert.ok(!SECRET.test(k) || KEPT_SECRETS.includes(k), `${k}: not the name of a secret`);
            assert.ok(!DEVICE_ONLY.includes(k), `${k} belongs to the device`);
        }
        for (const k of ['audio:normalize', 'audio:fade', 'audio:crossfade', 'audio:crossfade-smart', 'theme:mode', 'theme:accent', 'theme:cardTint', 'fallback:sources', 'fallback:format', 'ui:lang', 'discover:nope', 'radio:feedback', 'home:sort:albums',
            // What lived in localStorage or under device ids (account-prefs.js; its own tests in check-account-prefs.mjs).
            'np:backdrop', 'lyrics:romanize', 'eq:presets', 'artists:photo', 'lyrics:offsets', 'fallback:choices', 'radios:list']) {
            assert.ok(SHARED_SETTINGS.includes(k), `${k} follows the account`);
        }
    });

    await test('settings sync: installed again and signed in, the choices come back (fade, « jamais dans un album », tint, format, Home’s order)', async () => {
        const acc = account();
        let clock = 1000;
        const now = () => ++clock;
        // The phone before: its choices, made after it began syncing.
        const before = memoryDb();
        const s1 = createSettingsSync({ db: before, kaona: acc.client(), now });
        await s1.sync();
        await before.settings.set('audio:fade', 4);
        await before.settings.set('audio:normalize', false);
        await before.settings.set('audio:crossfade', 6);
        await before.settings.set('audio:crossfade-smart', false);
        await before.settings.set('theme:cardTint', false);
        await before.settings.set('fallback:format', 'lossless');
        await before.settings.set('home:sort:albums', 'year');
        await before.settings.set('quality:mobile', '128'); // this device's own: stays
        await s1.sync();
        assert.equal(acc.stored['audio:crossfade-smart'].v, false);
        assert.equal(acc.stored['quality:mobile'], undefined, 'a device’s own setting never goes up');

        // The app removed and installed again: an empty base, the same account.
        const fresh = memoryDb();
        const applied = [];
        const s2 = createSettingsSync({ db: fresh, kaona: acc.client(), onApplied: (keys) => applied.push(...keys), now });
        const r = await s2.sync();
        assert.deepEqual(r.sent, [], 'nothing of an empty install overwrites the account');
        for (const [k, v] of [['audio:fade', 4], ['audio:normalize', false], ['audio:crossfade', 6], ['audio:crossfade-smart', false], ['theme:cardTint', false], ['fallback:format', 'lossless'], ['home:sort:albums', 'year']]) {
            assert.deepEqual(await fresh.settings.get(k, 'absent'), v, `${k} is back`);
            assert.ok(applied.includes(k), `${k} is told to the app (main.js applied.fn)`);
        }
        assert.equal(await fresh.settings.get('quality:mobile', 'absent'), 'absent');
    });
}
