// Tests for « Nouveautés » (src/app/releases-view.js) and « Tes classiques
// oubliés » (src/app/top-view.js), against fake library and kaona objects
// with no network calls. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

let hooksInstalled = false;
function ensureViewImports() {
    if (hooksInstalled) return;
    hooksInstalled = true;
    registerHooks({
        // Only the two screens under test get a stand-in for views.js: the
        // suites that run after this one import the real one.
        resolve(specifier, ctx, next) {
            if (specifier === './views.js' && /\/src\/app\/(releases|top)-view\.js$/.test(ctx.parentURL || '')) {
                return { url: 'data:text/javascript,export function trackRows() {} export default "";', shortCircuit: true };
            }
            return next(specifier, ctx);
        },
        load(url, ctx, next) {
            if (/\.(css|png)$/.test(url)) {
                return { format: 'module', shortCircuit: true, source: 'export default "";' };
            }
            return next(url, ctx);
        },
    });
}

async function withDomGlobals(fn) {
    ensureViewImports();
    return fn();
}

export async function releasesTests(test) {
    await withDomGlobals(async () => {
        const { newReleases, unseenCount } = await import('../src/app/releases-view.js');
        const DAY = 86400000;

        await test('releases: sorted latest first, 30-day filter, and one failing source does not erase the other', async () => {
            const now = Date.now();
            const askedNames = [];
            const library = {
                soundcloudFeed: async () => [
                    { id: 'sc:old', title: 'Too Old', createdAt: now - 35 * DAY, access: 'playable' },
                    { id: 'sc:older', title: 'Week Ago', createdAt: now - 7 * DAY, access: 'playable' },
                    { id: 'sc:fresh', title: 'Today', createdAt: now - 1 * DAY, access: 'playable' },
                    { id: 'sc:preview', title: 'Preview Only', createdAt: now - 2 * DAY, access: 'preview' },
                    { id: 'sc:blocked', title: 'Blocked', createdAt: now - 2 * DAY, access: 'blocked' },
                    { id: 'sc:nodate', title: 'No Date' },
                ],
                spotifyReleases: async ({ names }) => {
                    askedNames.push(...names);
                    return [
                        { id: 'sp:old', title: 'Old Album', createdAt: now - 45 * DAY },
                        { id: 'sp:mid', title: 'Ten Days Ago', createdAt: now - 10 * DAY },
                        { id: 'sp:new', title: 'Yesterday', createdAt: now - 1 * DAY },
                    ];
                },
            };
            const kaona = {
                isSignedIn: () => true,
                lastfmStats: async ({ period }) => ({
                    artists: period === '3month' ? [{ name: 'Flume' }] : [{ name: 'ODESZA' }],
                }),
            };

            const res = await newReleases(library, kaona);
            assert.deepEqual(res.soundcloud.map((t) => t.id), ['sc:fresh', 'sc:older'], 'SoundCloud: last 30 days, playable only, latest first');
            assert.deepEqual(res.spotify.map((t) => t.id), ['sp:new', 'sp:mid'], 'Spotify: last 30 days, latest first');
            assert.deepEqual(askedNames, ['Flume', 'ODESZA'], 'Spotify queried with Last.fm artists');

            // unseenCount: counts tracks created after releases:seen
            const db = { settings: { get: async () => now - 5 * DAY } };
            assert.equal(await unseenCount(library, db, kaona), 2, 'only sc:fresh and sp:new came after 5 days ago');

            // SoundCloud fails -> Spotify still preserved
            const scDown = { ...library, soundcloudFeed: async () => { throw new Error('SC 503'); } };
            const resScDown = await newReleases(scDown, kaona);
            assert.deepEqual(resScDown.soundcloud, []);
            assert.deepEqual(resScDown.spotify.map((t) => t.id), ['sp:new', 'sp:mid']);

            // Spotify fails -> SoundCloud still preserved
            const spDown = { ...library, spotifyReleases: async () => { throw new Error('SP 429'); } };
            // Kept on the device: found again at once, the songs from their snapshots.
            const store = new Map();
            const keptDb = { settings: { get: async (k, d) => (store.has(k) ? store.get(k) : d), set: async (k, v) => { store.set(k, v); } } };
            const { keptReleases } = await import('../src/app/releases-view.js');
            await newReleases(library, kaona, keptDb);
            await new Promise((r) => setTimeout(r, 0));
            const kept = await keptReleases({ getTrackSync: () => null, adoptSnapshot: (id, snap) => ({ ...snap, adopted: true }) }, keptDb);
            assert.ok(kept && kept.soundcloud.length === res.soundcloud.length && kept.spotify.length === res.spotify.length, 'the same lists, kept');
            assert.ok(kept.soundcloud.every((t) => t.adopted), 'from their snapshots');
            assert.equal(await keptReleases({ getTrackSync: () => null }, { settings: { get: async () => null } }), null, 'nothing kept yet');
            const resSpDown = await newReleases(spDown, kaona);
            assert.deepEqual(resSpDown.soundcloud.map((t) => t.id), ['sc:fresh', 'sc:older']);
            assert.deepEqual(resSpDown.spotify, []);
        });
    });
}

export async function forgottenClassicsTests(test) {
    await withDomGlobals(async () => {
        const { forgottenClassics } = await import('../src/app/top-view.js');

        await test('top: forgottenClassics uses kaona.lastfmForgotten when present, else falls back to overall minus 3month', async () => {
            let statsCalled = 0;
            const withApi = {
                lastfmForgotten: async () => ({
                    tracks: [
                        { name: 'Hyperballad', artist: 'Björk', playcount: 84 },
                        { name: 'Teardrop', artist: 'Massive Attack', playcount: 72 },
                    ],
                }),
                lastfmStats: async () => { statsCalled++; return { tracks: [] }; },
            };
            const fromApi = await forgottenClassics(withApi);
            assert.deepEqual(fromApi.map((t) => t.name), ['Hyperballad', 'Teardrop']);
            assert.equal(statsCalled, 0, 'lastfmStats not called when lastfmForgotten succeeds');

            // Fallback when lastfmForgotten is absent (or fails with a non-409 error)
            const fallbackKaona = {
                lastfmStats: async ({ period }) => {
                    if (period === 'overall') {
                        return {
                            tracks: [
                                { name: 'Veridis Quo', artist: 'Daft Punk', playcount: 120 },
                                { name: 'Archangel', artist: 'Burial', playcount: 95 },
                                { name: ' Étoile Polaire! ', artist: 'NTO', playcount: 60 },
                            ],
                        };
                    }
                    return {
                        tracks: [
                            { name: 'veridis quo', artist: 'daft punk' },
                            { name: 'Etoile Polaire', artist: 'nto' },
                        ],
                    };
                },
            };
            const fromFallback = await forgottenClassics(fallbackKaona);
            assert.deepEqual(fromFallback.map((t) => t.name), ['Archangel'], 'overall minus 3month (normalized)');

            // Fallback when lastfmForgotten rejects with a network/500 error, but 409 rethrows
            const failing500 = {
                ...fallbackKaona,
                lastfmForgotten: async () => { throw Object.assign(new Error('502'), { status: 502 }); },
            };
            assert.deepEqual((await forgottenClassics(failing500)).map((t) => t.name), ['Archangel']);

            const failing409 = {
                ...fallbackKaona,
                lastfmForgotten: async () => { throw Object.assign(new Error('Relie Last.fm'), { status: 409 }); },
            };
            await assert.rejects(() => forgottenClassics(failing409), { status: 409 });
        });

        await test('top: a period of forgotten classics is a top less the one since (6m: six months less three)', async () => {
            const tops = { '6month': ['A', 'B', 'C'], '3month': ['B'], '12month': ['A', 'B', 'C', 'D'], '1month': [] };
            const kaona = { lastfmStats: async ({ period }) => ({ tracks: (tops[period] || []).map((n) => ({ name: n, artist: 'x', playcount: 3 })) }), lastfmForgotten: async () => { throw new Error('not for a period'); } };
            assert.deepEqual((await forgottenClassics(kaona, '6m')).map((t) => t.name), ['A', 'C']);
            assert.deepEqual((await forgottenClassics(kaona, '1y')).map((t) => t.name), ['D']);
            const { spanOfDay, SPAN_KEYS } = await import('../src/app/forgotten-spans.js');
            assert.ok(SPAN_KEYS.includes(spanOfDay()), 'one period a day');
            assert.notEqual(spanOfDay(0), spanOfDay(86400000), 'another the next day');
        });
    });
}
