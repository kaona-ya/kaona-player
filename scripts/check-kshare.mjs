// « Partager » and the messages (share-card.js, share-hook.js, strings/share.js, the client's routes): a card keeps
// only what may leave the device, its target in Kaona, the link's code, the button absent without a menu, the
// words of all 11 languages, and the client's calls to kaona-api.

import assert from 'node:assert/strict';
import fs from 'node:fs';

export async function kshareTests(test) {
    const card = await import('../src/app/share-card.js');
    const { shareButton } = await import('../src/app/share-hook.js');
    const strings = await import('../src/app/strings/share.js');

    await test('share: a song card keeps names and public ids, never a device id nor a server cover', () => {
        const c = card.trackCard({
            id: 'local:abc', path: 'C:/Musique/a.flac', title: ' Alison ', artist: 'Slowdive', album: 'Souvlaki', year: 1993, durationMs: 230000,
            cover: 'https://nas.example.org/rest/getCoverArt.view?id=1&u=lucas&t=abc&s=def', isrc: 'gbaaa9300001',
            trackData: { spotify: { id: '5ifbmo40VjtKvbQGI0kL7t', uri: 'spotify:track:5ifbmo40VjtKvbQGI0kL7t' } },
        });
        assert.deepEqual(c, { kind: 'track', title: 'Alison', artist: 'Slowdive', album: 'Souvlaki', year: 1993, durationMs: 230000, ids: { spotify: '5ifbmo40VjtKvbQGI0kL7t', isrc: 'GBAAA9300001' } });
        for (const bad of ['asset://localhost/C%3A/a.jpg', 'http://img.example.org/a.jpg', 'https://192.0.2.10/a.jpg', 'https://jf.example.org/Items/1/Images/Primary?api_key=x', 'blob:abc', 'data:image/png;base64,xx']) {
            assert.equal(card.publicCover(bad), '', bad);
        }
        assert.equal(card.publicCover('https://e-cdns-images.dzcdn.net/images/cover/a/500x500.jpg'), 'https://e-cdns-images.dzcdn.net/images/cover/a/500x500.jpg');
        assert.equal(card.trackCard({ title: '' }), null);
    });

    await test('share: album, artist, playlist and film cards; a release keeps its Deezer or Apple id', () => {
        assert.deepEqual(card.albumCard({ title: 'Souvlaki', artist: 'Slowdive', year: 1993, cover: 'https://e-cdns-images.dzcdn.net/c.jpg' }, { ref: 'dz:302127' }), { kind: 'album', title: 'Souvlaki', artist: 'Slowdive', year: 1993, cover: 'https://e-cdns-images.dzcdn.net/c.jpg', ids: { deezer: '302127' } });
        assert.equal(card.publicCover('https://tracker.example.org/pixel.gif'), '', 'a host Kaona does not take covers from');
        assert.deepEqual(card.albumCard({ title: 'X', artist: 'Y' }, { ref: 'ap:1440' }).ids, { apple: '1440' });
        assert.deepEqual(card.artistCard('Slowdive', { cover: 'asset://a.jpg' }), { kind: 'artist', title: 'Slowdive' });
        const pl = card.playlistCard('Nuit', Array.from({ length: 600 }, (_, i) => ({ id: 'sub:1:' + i, title: 'T' + i, artist: 'A', cover: 'https://x/y.jpg' })));
        assert.equal(pl.count, 600);
        assert.equal(pl.items.length, 500);
        assert.deepEqual(pl.items[0], { title: 'T0', artist: 'A' });
        assert.deepEqual(card.screenCard({ tmdbId: 976893, title: 'Perfect Days', year: 2023, poster: 'https://image.tmdb.org/t/p/w342/a.jpg' }), { kind: 'film', title: 'Perfect Days', ids: { tmdb: '976893' }, year: 2023, cover: 'https://image.tmdb.org/t/p/w342/a.jpg' });
        assert.equal(card.screenCard({ tmdbId: 'x', title: 'A' }), null);
    });

    await test('share: where a card received opens, a cover asked by name, the link code read back', async () => {
        assert.deepEqual(card.cardTarget({ kind: 'track', title: 'Alison', artist: 'Slowdive' }), { play: { title: 'Alison', artist: 'Slowdive', album: '', cover: '' } });
        assert.deepEqual(card.cardTarget({ kind: 'album', title: 'S', ids: { deezer: '1' } }), { route: '/release/dz:1' });
        assert.deepEqual(card.cardTarget({ kind: 'album', title: 'S', artist: 'A' }), { route: '/search?q=A%20S' });
        assert.deepEqual(card.cardTarget({ kind: 'artist', title: 'Slowdive' }), { artist: 'Slowdive' });
        assert.equal(card.cardTarget({ kind: 'film', title: 'P', ids: { tmdb: '9' } }).video, '#/film/9');
        assert.equal(card.cardTarget({ kind: 'series', title: 'S', ids: { tmdb: '9' } }).external, 'https://www.themoviedb.org/tv/9');
        // Ids written by whoever shared the card: only digits make a route or a link.
        assert.deepEqual(card.cardTarget({ kind: 'album', title: 'S', artist: 'A', ids: { deezer: '1/../../settings', apple: '2' } }), { route: '/release/ap:2' });
        assert.deepEqual(card.cardTarget({ kind: 'album', title: 'S', artist: 'A', ids: { deezer: '1?x=1', apple: 'id9' } }), { route: '/search?q=A%20S' });
        assert.equal(card.cardTarget({ kind: 'album', title: 'S', ids: { deezer: 12345 } }).route, '/release/dz:12345', 'a number is fine');
        assert.equal(card.cardTarget({ kind: 'album', title: 'S', ids: { deezer: '1234567890123' } }).route.startsWith('/search'), true, 'not more than 12 digits');
        assert.equal(card.cardTarget({ kind: 'film', title: 'P', ids: { tmdb: '9#/admin' } }), null);
        assert.equal(card.cardTarget({ kind: 'series', title: 'S' }), null, 'no id: no « #/serie/undefined »');
        // A cover from another device (the phone's remote screen, mobile.js): one CSSOM property, escaped.
        const { cssUrl } = await import('../src/app/dom.js');
        assert.equal(cssUrl('https://x/a.jpg'), 'url("https://x/a.jpg")');
        assert.equal(cssUrl('https://x/a.jpg"); color: red; x: url("y'), 'url("https://x/a.jpg\\"); color: red; x: url(\\"y")');
        assert.equal(cssUrl('a\\b\nc'), 'url("a\\\\bc")');
        assert.equal(cssUrl(''), '');
        assert.equal(cssUrl(null), '');
        const mobile = fs.readFileSync('src/app/mobile.js', 'utf8');
        assert.match(mobile, /k-rnp__bg', style: \{ backgroundImage: cssUrl\(t\.cover\) \}/);
        assert.doesNotMatch(mobile, /style: t\.cover \? `background-image/);
        assert.deepEqual(card.coverQuery({ kind: 'album', title: 'S', artist: 'A' }), { artist: 'A', album: 'S', title: '' });
        assert.equal(card.coverQuery({ kind: 'album', title: 'S', artist: 'A', cover: 'https://x/c.jpg' }), null);
        assert.equal(card.shareCodeOf('kaona://k/Ab3dEf7hJk'), 'Ab3dEf7hJk');
        assert.equal(card.shareCodeOf('kaonaplayer://k/Ab3dEf7hJk'), 'Ab3dEf7hJk');
        assert.equal(card.shareCodeOf('kaoluplayer://k/Ab3dEf7hJk'), 'Ab3dEf7hJk');
        assert.equal(card.shareCodeOf('kaoplayer://k/Ab3dEf7hJk'), 'Ab3dEf7hJk');
        assert.equal(card.shareCodeOf('https://api.example.com/k/Ab3dEf7hJk'), 'Ab3dEf7hJk');
        assert.equal(card.shareCodeOf('kaona://ensemble/room#tok'), '', 'listening together stays as it is');
        assert.equal(card.cardLine({ kind: 'track', title: 'Alison', artist: 'Slowdive' }), 'Alison · Slowdive');
    });

    await test('messages: a card received shows a picture only from the hosts Kaona takes covers from', () => {
        const src = fs.readFileSync('src/app/inbox.js', 'utf8');
        const at = src.indexOf('function cardEl(received)');
        const body = src.slice(at, src.indexOf('async function openCard(', at));
        assert.ok(at > 0);
        assert.match(body, /const card = \{ \.\.\.received, cover: publicCover\(received\.cover\) \};/);
        assert.doesNotMatch(body, /received\.(?!cover\))/, 'the card as received is used for nothing else');
    });

    await test('share: no menu set, no button (the Node checks, the phone)', () => {
        assert.equal(shareButton(() => null), null);
    });

    await test('messages: the « Message » of a profile and the blocked people of Réglages only once the inbox set them', async () => {
        const hook = await import('../src/app/share-hook.js');
        assert.deepEqual(hook.profileMessageActions({ handle: 'paul' }), []);
        assert.equal(hook.blockedPeopleSection(), null);
        hook.setInboxHooks({ profileActions: (p) => ['msg:' + p.handle], blockedSection: () => 'section' });
        assert.deepEqual(hook.profileMessageActions({ handle: 'paul' }), ['msg:paul']);
        assert.equal(hook.blockedPeopleSection(), 'section');
        hook.setInboxHooks({ profileActions: () => { throw new Error('x'); } });
        assert.deepEqual(hook.profileMessageActions({ handle: 'paul' }), [], 'a failing hook shows nothing, the profile stays');
        hook.setInboxHooks(null);
    });

    await test('shared playlist: his own songs found by name, the others kept by name, in the order of the friend', async () => {
        const { idsForItems, copyKey } = await import('../src/app/shared-playlist.js');
        const library = {
            allTracks: () => [{ id: 'local:1', title: 'Alison', artist: 'Slowdive' }, { id: 'sub:2', title: 'Dagger', artist: 'slowdive', unavailable: true }],
            namedTrack: (s) => ({ id: 'named:' + s.title.toLowerCase() }),
        };
        const items = [{ title: 'Dagger', artist: 'Slowdive' }, { title: 'ALISON', artist: 'Slowdivé' }, { title: '' }, { title: 'When the Sun Hits', artist: 'Slowdive' }];
        assert.deepEqual(idsForItems(items, library), { ids: ['named:dagger', 'local:1', 'named:when the sun hits'], own: 1 }, 'an unavailable song is not his; accents and case aside');
        assert.deepEqual(idsForItems(null, library), { ids: [], own: 0 });
        const a = { kind: 'playlist', title: 'Soir', count: 2, items: [{ title: 'A', artist: 'B' }, { title: 'C' }] };
        assert.equal(copyKey(a), copyKey({ ...a, items: a.items.map((x) => ({ ...x })) }), 'the same playlist, the same key');
        assert.notEqual(copyKey(a), copyKey({ ...a, title: 'Matin' }));
        assert.equal(copyKey({ kind: 'track', title: 'A' }), '');
        const { findCopy } = await import('../src/app/shared-playlist.js');
        const lists = [{ id: 'p1', title: 'soir' }, { id: 'p2', title: 'Soir' }];
        const songs = { p1: [{ title: 'A', artist: 'B' }], p2: [{ title: 'C' }, { title: 'a', artist: 'b' }] };
        assert.equal(await findCopy(a, lists, (id) => songs[id]), 'p2', 'the same name and the same songs, in any order: brought by the account');
        assert.equal(await findCopy({ ...a, title: 'Nuit' }, lists, (id) => songs[id]), '');
    });

    await test('shared album: his own first, else Deezer (by id or by name), else Apple', async () => {
        const { albumSongs } = await import('../src/app/shared-playlist.js');
        const card = { kind: 'album', title: 'Souvlaki', artist: 'Slowdive' };
        const library = { albums: () => [{ id: 'al1', title: 'SOUVLAKI', artist: 'slowdive' }] };
        assert.deepEqual(await albumSongs(card, { library }), { own: 'al1' });
        const asked = [];
        const fetchImpl = async (url) => {
            asked.push(url);
            const body = url.includes('/search/album') ? { data: [{ id: 9, title: 'Souvlaki (Remastered)' }, { id: 7, title: 'Souvlaki' }] }
                : url.includes('/album/7') ? { tracks: { data: [{ title: 'Alison', duration: 230, artist: { name: 'Slowdive' } }, { title: 'Machine Gun', duration: 262 }] } }
                : url.includes('itunes') ? { results: [{ wrapperType: 'collection' }, { wrapperType: 'track', trackName: 'B', trackNumber: 2 }, { wrapperType: 'track', trackName: 'A', trackNumber: 1, trackTimeMillis: 1000 }] } : {};
            return { ok: true, json: async () => body };
        };
        assert.deepEqual(await albumSongs(card, { fetchImpl }), { items: [
            { title: 'Alison', artist: 'Slowdive', album: 'Souvlaki', durationMs: 230000 },
            { title: 'Machine Gun', artist: 'Slowdive', album: 'Souvlaki', durationMs: 262000 },
        ] }, 'found by its exact name, not the remaster');
        assert.ok(asked[0].includes('search/album'));
        const ap = await albumSongs({ ...card, ids: { apple: '1' } }, { fetchImpl });
        assert.deepEqual(ap.items.map((x) => x.title), ['A', 'B'], 'Apple, in its order');
        assert.equal(await albumSongs({ kind: 'track', title: 'x' }, { fetchImpl }), null);
    });

    await test('live radios: official https streams, his own stations made safe, tracks of passage', async () => {
        const r = await import('../src/app/live-radios.js');
        assert.ok(r.STATIONS.length >= 15);
        assert.equal(new Set(r.STATIONS.map((x) => x.id)).size, r.STATIONS.length, 'one id each');
        for (const st of r.STATIONS) assert.equal(r.streamUrl(st.url), st.url, st.id + ': https');
        assert.ok(['nts1', 'fip', 'nova'].every((id) => r.STATIONS.some((x) => x.id === id)));
        assert.equal(r.streamUrl('http://radio.example.org/stream'), '', 'not http');
        assert.equal(r.streamUrl('https://u:p@radio.example.org/s'), '');
        assert.equal(r.customStation({ name: '  Ma radio ', url: 'javascript:alert(1)' }), null);
        const c = r.customStation({ name: '  Ma   radio ', url: 'https://radio.example.org/stream' });
        assert.equal(c.name, 'Ma radio');
        assert.ok(c.custom && /^c[0-9a-z]+$/.test(c.id));
        assert.equal(r.customStation({ name: 'Autre', url: 'https://radio.example.org/stream' }).id, c.id, 'the same stream, the same id');
        const tr = r.stationTrack(r.STATIONS.find((x) => x.id === 'fip'), { liveWord: 'En direct' });
        assert.deepEqual([tr.id, tr.title, tr.artist, tr.duration, tr.streamUrl], ['radio:fip', 'FIP', 'En direct · Paris', 0, 'https://icecast.radiofrance.fr/fip-hifi.aac']);
        assert.equal(tr.cover, r.LOGOS.fip, 'its picture: its logo kept in the app, nothing fetched');
        assert.equal(r.initials('FIP Jazz'), 'FJ');
        assert.ok(!decodeURIComponent(r.stationCover({ name: '<b>&', colors: ['#000', '#fff'] })).includes('<b>&'), 'escaped');
        // The radios' own logos, kept in the app (Lucas, 21 Nov.): every station of the list has its file, a station
        // he added keeps its initials even under a known name.
        const fs = await import('node:fs');
        const { fileURLToPath } = await import('node:url');
        // A station whose site gives no usable logo keeps its initials (FluxFM, a few others).
        for (const st of r.STATIONS) {
            const cover = r.stationCover(st);
            if (st.logo) assert.ok(cover.startsWith('file:') && fs.existsSync(fileURLToPath(cover)), st.id + ': its logo is a file of the app');
            else assert.ok(cover.startsWith('data:image/svg+xml'), st.id + ': its initials');
            assert.ok(!/^https?:/.test(cover), st.id + ': nothing fetched from the radio');
            assert.ok(st.tag, st.id + ': its style shown beside its name');
        }
        assert.ok(r.STATIONS.filter((s) => s.logo).length >= 100, 'most stations have their logo');
        assert.equal(r.stationCover(r.STATIONS.find((s) => s.id === 'fipjazz')), r.LOGOS.fip, 'FIP’s webradios share its logo');
        assert.ok(r.stationCover({ ...r.customStation({ name: 'KEXP', url: 'https://x.test/live' }), logo: 'kexp' }).startsWith('data:image/svg+xml'), 'his own station: initials');
        assert.ok(r.stationTrack(r.STATIONS[0]).cover === r.LOGOS.nts);
    });

    await test('share: every key has its 9 other languages, the same placeholders', () => {
        const fr = strings.default;
        const names = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
        for (const [lang, dict] of Object.entries(strings.SHARE_LANGS)) {
            assert.deepEqual(Object.keys(dict).sort(), Object.keys(fr).sort(), lang + ': keys');
            for (const [k, pair] of Object.entries(fr)) assert.equal(names(dict[k]), names(pair[0]), `${k} (${lang})`);
        }
        assert.equal(Object.keys(strings.SHARE_LANGS).length, 9);
    });

    await test('share: the client calls kaona-api\'s routes (share, send, inbox, unread, conversation, read, answer, block)', async () => {
        const { createKaonaClient } = await import('../src/kaona-client/index.js');
        const calls = [];
        const fetchImpl = async (url, init = {}) => {
            calls.push([init.method || 'GET', String(url).replace('http://api.test', ''), init.body ? JSON.parse(init.body) : null]);
            return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        };
        const store = new Map([['kaona:session', { token: 'tok', user: { id: 'u', handle: 'me' } }]]);
        const db = { settings: { get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); } } };
        const k = createKaonaClient({ db, baseUrl: 'http://api.test', fetchImpl });
        await k.load();
        await k.shareLink({ kind: 'track', title: 'A' });
        await k.sendMessage('@paul', { text: 'yo', card: { kind: 'track', title: 'A' } });
        await k.inbox(); await k.inboxUnread(); await k.conversation('paul'); await k.markConversationRead('paul'); await k.answerConversation('paul', true);
        await k.block('paul'); await k.unblock('paul'); await k.sharedCard('Ab3dEf7hJk');
        await k.reactToMessage('@paul', 12, '🔥'); await k.toWatch(); await k.putToWatch('film', 9, { title: 'P' }); await k.removeToWatch('series', 9);
        assert.deepEqual(calls.map((c) => c[0] + ' ' + c[1]), [
            'POST /v1/share', 'POST /v1/messages/paul', 'GET /v1/me/inbox', 'GET /v1/me/inbox/unread', 'GET /v1/me/conversations/paul',
            'POST /v1/me/conversations/paul/read', 'POST /v1/me/conversations/paul/answer', 'POST /v1/block/paul', 'DELETE /v1/block/paul', 'GET /v1/share/Ab3dEf7hJk',
            'POST /v1/me/conversations/paul/messages/12/react', 'GET /v1/video/a-voir', 'PUT /v1/video/a-voir/film/9', 'DELETE /v1/video/a-voir/series/9',
        ]);
        assert.deepEqual(calls[1][2], { text: 'yo', card: { kind: 'track', title: 'A' } });
        assert.deepEqual(calls[6][2], { accept: true });
    });
}
