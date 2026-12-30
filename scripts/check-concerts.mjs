// Concerts near Lucas (src/app/concerts.js; Lucas, 13 Nov.): the artists asked
// (his most played, once each, « Pas pour moi » left out, names never cut at a
// comma), the place found by Open-Meteo, what the page lists (to come, in the
// radius, once, by date), its empty states, what was kept, and the daily
// refresh that tells of a new concert once; the Kaona client's method in both
// forms. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createLocalDb } from '../src/db/local-db.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { SHARED_SETTINGS } from '../src/app/settings-sync.js';
import {
    distanceKm, isoDay, firstArtist, pickArtists, eventKey, prepareEvents, unseen, concertsState,
    cleanPlace, parsePlaces, placeLabel, createConcerts, RADII, MAX_ARTISTS, GEOCODER,
} from '../src/app/concerts.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const PARIS = { name: 'Paris', admin1: 'Île-de-France', country: 'France', countryCode: 'FR', lat: 48.8534, lng: 2.3488 };
const ev = (artist, date, city, lat, lng, extra = {}) => ({ id: 'tm:' + artist + date, artist, name: artist, date, time: '20:00', venue: 'Salle', city, country: 'FR', lat, lng, distanceKm: null, url: 'https://www.ticketmaster.fr/e/' + date, source: 'ticketmaster', ...extra });

// A kaona-api as the HTTP client sees it: the calls, and the answers given in turn.
function fakeKaona(answers) {
    const calls = [];
    let i = 0;
    return {
        kind: 'http', calls, signedIn: true,
        isSignedIn() { return this.signedIn; },
        async concerts(body) {
            calls.push(body);
            const a = answers[Math.min(i++, answers.length - 1)];
            if (a instanceof Error) throw a;
            return JSON.parse(JSON.stringify(a));
        },
    };
}
const fakeLibrary = () => ({
    likedTracks: () => [
        { artist: 'Kavinsky feat. Lovefoxxx', albumArtist: 'Kavinsky' },
        { artist: 'Earth, Wind & Fire', albumArtist: 'Various Artists' },
        { artist: 'Earth, Wind & Fire' },
        { artist: 'Justice' },
    ],
    artists: () => [{ name: 'Petit Biscuit', trackCount: 3 }, { name: 'Various Artists', trackCount: 90 }, { name: 'Air', trackCount: 40 }],
    onChange: () => {},
});

export async function concertsTests(test) {
    await test('concerts: distance, local day, the artist a credit names first (never cut at a comma)', () => {
        const lyon = distanceKm(PARIS, { lat: 45.764, lng: 4.8357 });
        assert.ok(lyon > 385 && lyon < 400, String(lyon));
        assert.equal(isoDay(new Date(2026, 10, 5, 23, 30).getTime()), '2026-11-05');
        assert.equal(firstArtist('Daft Punk feat. Pharrell Williams'), 'Daft Punk');
        assert.equal(firstArtist('Kavinsky ft. Lovefoxxx'), 'Kavinsky');
        assert.equal(firstArtist('Earth, Wind & Fire'), 'Earth, Wind & Fire');
        assert.equal(firstArtist('AC/DC'), 'AC/DC');
    });

    await test('concerts: the artists asked — in order, once each, no « Various », none refused, 40 at most', () => {
        const names = pickArtists([['Daft Punk', { name: 'Justice' }, 'Various Artists'], ['daft punk', 'Air', 'Nope Band', ''], ['Justice', 'Phoenix']], { skip: (n) => n === 'Nope Band' });
        assert.deepEqual(names, ['Daft Punk', 'Justice', 'Air', 'Phoenix']);
        const many = pickArtists([Array.from({ length: 90 }, (_, i) => 'Artist ' + i)]);
        assert.equal(many.length, MAX_ARTISTS);
        assert.equal(MAX_ARTISTS, 40);
    });

    await test('concerts: the page lists what is to come, within the radius, each evening once, by date', () => {
        const list = prepareEvents([
            ev('Justice', '2026-12-02', 'Bruxelles', 50.8482, 4.3488),             // 264 km
            ev('Daft Punk', '2026-12-05', 'Paris', 48.8386, 2.3786, { time: '21:00' }),
            ev('Daft Punk', '2026-12-05', 'PARIS', 48.8386, 2.3786, { source: 'bandsintown' }), // the same evening
            ev('Air', '2026-12-05', 'Versailles', 48.8049, 2.1204, { time: '21:00' }),
            ev('Phoenix', '2026-11-10', 'Paris', 48.87, 2.33),                     // over
            ev('M83', '2026-12-01', 'Paris', null, null, { distanceKm: 12 }),     // unplaced: the server's distance
            ev('Kavinsky', '2026-12-05', 'Paris', 48.87, 2.33, { time: '19:30' }),
            { artist: 'Broken', date: 'soon' },
        ], { place: PARIS, radiusKm: 100, today: '2026-11-14' });
        assert.deepEqual(list.map((e) => `${e.date} ${e.time} ${e.artist}`), [
            '2026-12-01 20:00 M83',
            '2026-12-05 19:30 Kavinsky',
            '2026-12-05 21:00 Daft Punk',   // the nearest first at the same hour
            '2026-12-05 21:00 Air',
        ]);
        assert.equal(list[0].distanceKm, 12);
        assert.ok(list[2].distanceKm >= 1 && list[2].distanceKm <= 4, 'worked out again from the place');
        assert.deepEqual(prepareEvents(list, { place: PARIS, radiusKm: 10, today: '2026-11-14' }).map((e) => e.artist), ['Kavinsky', 'Daft Punk'], 'a smaller radius: M83 (12 km) and Versailles (18 km) out');
        assert.equal(eventKey({ artist: 'Daft Punk', date: '2026-12-05', city: 'Paris' }), eventKey({ artist: 'daft punk', date: '2026-12-05', city: 'PARIS' }));
        assert.deepEqual(unseen(list, [eventKey(list[0]), eventKey(list[1])]).map((e) => e.artist), ['Daft Punk', 'Air']);
        assert.equal(unseen(list, null).length, 4);
    });

    await test('concerts: the empty states, each said, then the list', () => {
        const base = { signedIn: true, place: PARIS, artists: ['Daft Punk'] };
        assert.equal(concertsState({ ...base, demo: true }), 'demo');
        assert.equal(concertsState({ ...base, signedIn: false }), 'signedOut');
        assert.equal(concertsState({ ...base, place: null }), 'noPlace');
        assert.equal(concertsState({ ...base, error: Object.assign(new Error('route inconnue'), { status: 404 }) }), 'notDeployed');
        assert.equal(concertsState({ ...base, error: new Error('down') }), 'error');
        assert.equal(concertsState({ ...base, answer: { configured: false, events: [] } }), 'notConfigured');
        assert.equal(concertsState({ ...base, artists: [], answer: { configured: true, events: [] } }), 'noArtists');
        assert.equal(concertsState({ ...base }), 'loading');
        assert.equal(concertsState({ ...base, answer: { configured: true, events: [], pending: 3 } }), 'loading', 'still looked up');
        assert.equal(concertsState({ ...base, answer: { configured: true, events: [], pending: 0 } }), 'nothing');
        assert.equal(concertsState({ ...base, answer: { configured: true, events: [ev('Air', '2026-12-05', 'Paris', 48.8, 2.3)] } }), 'list');
    });

    await test('concerts: a city found by Open-Meteo, kept clean; junk is no place', async () => {
        const places = parsePlaces({ results: [
            { id: 2996944, name: 'Lyon', latitude: 45.74846, longitude: 4.84671, country_code: 'FR', country: 'France', admin1: 'Auvergne-Rhône-Alpes' },
            { name: 'Nowhere', latitude: 'x', longitude: 2 },
        ], generationtime_ms: 0.4 });
        assert.deepEqual(places, [{ name: 'Lyon', admin1: 'Auvergne-Rhône-Alpes', country: 'France', countryCode: 'FR', lat: 45.7485, lng: 4.8467 }]);
        assert.equal(placeLabel(places[0]), 'Lyon, Auvergne-Rhône-Alpes, France');
        assert.equal(placeLabel({ name: 'Paris', admin1: 'Paris', country: 'France' }), 'Paris, France');
        assert.deepEqual(parsePlaces({ generationtime_ms: 0.2 }), [], 'nothing found');
        for (const junk of [null, 'Paris', { name: 'Paris' }, { name: '', lat: 1, lng: 2 }, { name: 'X', lat: 91, lng: 0 }, { name: 'X', lat: '48', lng: '2' }]) assert.equal(cleanPlace(junk), null, JSON.stringify(junk));
        const asked = [];
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:concerts:geo' });
        const c = createConcerts({ db, kaona: fakeKaona([]), fetchImpl: async (url) => { asked.push(new URL(url)); return { ok: true, status: 200, json: async () => ({ results: [{ name: 'Lyon', latitude: 45.75, longitude: 4.85, country_code: 'FR', country: 'France' }] }) }; } });
        const found = await c.findPlaces('  Lyon ');
        assert.equal(found[0].name, 'Lyon');
        assert.equal(asked[0].origin + asked[0].pathname, GEOCODER);
        assert.deepEqual([asked[0].searchParams.get('name'), asked[0].searchParams.get('count'), asked[0].searchParams.get('language')], ['Lyon', '5', 'fr']);
        assert.deepEqual(await c.findPlaces('L'), [], 'one letter: nothing asked');
        assert.equal(asked.length, 1);
    });

    await test('concerts: only the artists and the place go to the account; the answer is kept for the page', async () => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:concerts:load' });
        const answer = { configured: true, sources: ['ticketmaster'], events: [ev('Justice', '2026-12-02', 'Paris', 48.87, 2.33), ev('Air', '2026-11-01', 'Paris', 48.87, 2.33)], pending: 0, limited: false };
        const kaona = fakeKaona([answer]);
        const c = createConcerts({
            db, kaona, library: fakeLibrary(), now: () => new Date(2026, 10, 14, 12).getTime(),
            known: { isNope: (artist) => artist === 'Petit Biscuit' },
            seedArtists: async () => [{ name: 'Daft Punk', own: null }, { name: 'Justice' }],
        });
        assert.equal((await c.load()).state, 'noPlace');
        assert.equal(kaona.calls.length, 0);
        await c.setPlace(PARIS);
        assert.equal(await c.radius(), 100);
        await c.setRadius(42);
        assert.equal(await c.radius(), 100, 'only the radii offered');
        assert.deepEqual(RADII, [50, 100, 200, 500]);
        const out = await c.load();
        assert.equal(out.state, 'list');
        assert.deepEqual(out.events.map((e) => e.artist), ['Justice'], 'November 1st is over');
        assert.deepEqual(kaona.calls, [{ lat: PARIS.lat, lng: PARIS.lng, radiusKm: 100, artists: ['Daft Punk', 'Justice', 'Earth, Wind & Fire', 'Kavinsky', 'Air'] }],
            'the seeds, his liked songs’ artists (the most liked first, by their album artist), what he owns most; « Pas pour moi » and « Various » left out');
        assert.deepEqual((await c.kept()).events.map((e) => e.artist), ['Justice']);
        await c.setRadius(50);
        assert.equal(await c.kept(), null, 'another radius: what was kept is for another area');
    });

    await test('concerts: no route on the server, no key on it, signed out, the demo: each its state', async () => {
        const at = () => new Date(2026, 10, 14, 12).getTime();
        const make = async (kaona) => {
            const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:concerts:' + Math.random() });
            await db.settings.set('concerts:place', PARIS);
            return createConcerts({ db, kaona, library: fakeLibrary(), now: at, seedArtists: async () => ['Daft Punk'] });
        };
        assert.equal((await (await make(fakeKaona([Object.assign(new Error('route inconnue'), { status: 404 })]))).load()).state, 'notDeployed');
        const down = await (await make(fakeKaona([new Error('Serveur Kaona injoignable')]))).load();
        assert.deepEqual([down.state, down.error], ['error', 'Serveur Kaona injoignable']);
        assert.equal((await (await make(fakeKaona([{ configured: false, sources: [], events: [] }]))).load()).state, 'notConfigured');
        assert.equal((await (await make(fakeKaona([{ configured: true, events: [], pending: 0 }]))).load()).state, 'nothing');
        const out = fakeKaona([]);
        out.signedIn = false;
        assert.equal((await (await make(out)).load()).state, 'signedOut');
        assert.equal(out.calls.length, 0);
        // The demo client answers « not configured » and the page says it is the demo.
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:concerts:demo' });
        const mock = createKaonaClient({ db });
        await mock.load();
        await mock.requestMagicLink('lucas@example.org');
        const r = await mock.concerts({ lat: 1, lng: 2, radiusKm: 100, artists: ['Daft Punk'] });
        assert.deepEqual([r.configured, r.events, r.demo], [false, [], true]);
        await db.settings.set('concerts:place', PARIS);
        assert.equal((await createConcerts({ db, kaona: mock, seedArtists: async () => ['Daft Punk'] }).load()).state, 'demo');
    });

    await test('concerts: the HTTP client posts the names and the place, nothing else, with the session', async () => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:concerts:http' });
        await db.settings.set('kaona:session', { token: 'tok-1', user: { id: 'u1', email: 'lucas@example.org', handle: 'lucas' } });
        const sent = [];
        const kaona = createKaonaClient({ db, baseUrl: 'https://api.test/', fetchImpl: async (url, init) => { sent.push({ url, init }); return { ok: true, status: 200, json: async () => ({ configured: true, sources: [], events: [], pending: 0, limited: false }) }; } });
        await kaona.load();
        await kaona.concerts({ lat: 48.85, lng: 2.35, radiusKm: 200, artists: ['Justice'], email: 'lucas@example.org' });
        assert.equal(sent[0].url, 'https://api.test/v1/me/concerts');
        assert.equal(sent[0].init.method, 'POST');
        assert.equal(sent[0].init.headers.Authorization, 'Bearer tok-1');
        assert.deepEqual(JSON.parse(sent[0].init.body), { lat: 48.85, lng: 2.35, radiusKm: 200, artists: ['Justice'] });
        await kaona.signOut().catch(() => {});
        await assert.rejects(() => kaona.concerts({ lat: 1, lng: 2, artists: [] }));
        // The place and the radius follow the Kaolu Account; no secret goes with them.
        assert.ok(SHARED_SETTINGS.includes('concerts:place') && SHARED_SETTINGS.includes('concerts:radius'));
        assert.ok(!SHARED_SETTINGS.includes('concerts:seen') && !SHARED_SETTINGS.includes('concerts:kept'), 'what this device saw stays on it');
    });

    await test('concerts: the daily refresh tells of a new concert once; the first time tells nothing', async () => {
        let clock = new Date(2026, 10, 14, 9).getTime();
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:concerts:daily' });
        await db.settings.set('concerts:place', PARIS);
        const one = ev('Justice', '2026-12-02', 'Paris', 48.87, 2.33);
        const two = ev('Daft Punk', '2026-12-05', 'Paris', 48.8386, 2.3786);
        const three = ev('Air', '2026-12-09', 'Paris', 48.86, 2.35);
        const four = ev('Phoenix', '2026-12-12', 'Paris', 48.86, 2.35);
        const kaona = fakeKaona([
            { configured: true, events: [one], pending: 0 },
            { configured: true, events: [one, two], pending: 1 },       // still looking: asked again
            { configured: true, events: [one, two], pending: 0 },
            { configured: true, events: [one, two, three, four], pending: 0 },
        ]);
        const toasts = [];
        const slept = [];
        const c = createConcerts({ db, kaona, library: fakeLibrary(), now: () => clock, seedArtists: async () => ['Justice', 'Daft Punk'], toast: (text, ms, action) => toasts.push({ text, action }), go: (p) => toasts.push({ go: p }), sleep: async (ms) => { slept.push(ms); } });
        await c.refreshIfDue();
        assert.equal(kaona.calls.length, 1);
        assert.deepEqual(toasts, [], 'the first time on this device: nothing « new »');
        assert.deepEqual(await c.seenList(), [eventKey(one)]);
        await c.refreshIfDue();
        assert.equal(kaona.calls.length, 1, 'once a day at most');
        clock += 21 * 3600 * 1000;
        await c.refreshIfDue();
        assert.equal(kaona.calls.length, 3, 'asked again while the server still looked up some artists');
        assert.deepEqual(slept, [10000]);
        assert.equal(toasts.length, 1);
        assert.match(toasts[0].text, /^Concert près de chez toi : Daft Punk, .+ à Paris$/);
        assert.equal(toasts[0].action.label, 'Voir');
        toasts[0].action.onclick();
        assert.deepEqual(toasts[1], { go: '/concerts' });
        clock += 21 * 3600 * 1000;
        await c.refreshIfDue();
        assert.equal(toasts[2].text, '2 nouveaux concerts près de chez toi');
        clock += 21 * 3600 * 1000;
        await c.refreshIfDue();
        assert.equal(toasts.length, 3, 'told once');
    });
}
