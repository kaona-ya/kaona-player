// Home's « récents » grid (src/app/recent-contexts.js), with two fake
// devices that reach the same Jellyfin under their own server ids: what one
// starts (an album, a playlist of the server, a mix, a song) is noted once,
// latest first, and the other finds it again as its own. Run by
// scripts/check.mjs.

import assert from 'node:assert/strict';
import { createRecentContexts } from '../src/app/recent-contexts.js';

// A device: its server id for the shared source « src:jf ».
function device(serverId) {
    const sub = (rest) => `sub:${serverId}:${rest}`;
    const albums = new Map([[sub('al1'), { id: sub('al1'), title: 'Discovery', artist: 'Daft Punk', cover: 'https://jf.example/al1.jpg' }]]);
    const serverPlaylists = new Map([[sub('pl9'), { id: sub('pl9'), title: 'electronic', cover: 'https://jf.example/pl9.jpg' }]]);
    return {
        sub,
        library: {
            portableRef: (id) => (String(id).startsWith(`sub:${serverId}:`) ? 'src:jf:' + String(id).slice(`sub:${serverId}:`.length) : null),
            idFromRef: (ref) => (String(ref).startsWith('src:jf:') ? sub(String(ref).slice(7)) : null),
            albumById: (id) => albums.get(id) || null,
            playlistById: (id) => (id === 'p42' ? { id, title: 'Ma playlist' } : null),
            serverPlaylistById: (id) => serverPlaylists.get(id) || null,
        },
    };
}

function sharedDb() {
    const store = new Map();
    return { settings: { get: async (k, d) => (store.has(k) ? structuredClone(store.get(k)) : d), set: async (k, v) => { store.set(k, structuredClone(v)); } } };
}

export async function recentTests(test) {
    await test('home « récents »: albums, playlists, mixes and songs, shared by the devices', async () => {
        const pc = device('pc1');
        const phone = device('ph7');
        const db = sharedDb(); // the account's copy of home:recent, as settings-sync carries it
        const rPc = createRecentContexts({ library: pc.library, db });
        const rPhone = createRecentContexts({ library: phone.library, db });
        const state = (track, key, title, playing = true) => ({ track, playing, ctx: { key, title }, trackData: { title: 'Titre', artist: 'Artiste', cover: 'https://jf.example/t.jpg' } });

        await rPc.note(state(pc.sub('t1'), 'album:' + pc.sub('al1'), 'Discovery'));
        await rPc.note(state(pc.sub('t2'), 'album:' + pc.sub('al1'), 'Discovery'));
        await rPc.note(state(pc.sub('t3'), 'playlist:' + pc.sub('pl9'), 'electronic'));
        await rPc.note(state(pc.sub('t4'), 'playlist:p42', 'Ma playlist'));
        await rPc.note(state(pc.sub('t5'), 'mix:daily', 'Mix du jour'));
        await rPc.note(state(pc.sub('t6'), 'search:daft', 'Recherche'));
        await rPc.note(state(pc.sub('t7'), 'album:' + pc.sub('al1'), 'Discovery', false));
        await rPc.note(state('local:C:/a.flac', 'search:x', 'Recherche'));

        const list = await rPhone.list();
        assert.deepEqual(list.map((e) => e.kind), ['track', 'mix', 'playlist', 'server-playlist', 'album'], 'latest first, the album once, a paused start and a file of the PC not noted');
        assert.equal(list[4].title, 'Discovery');
        assert.ok(list.every((e) => !JSON.stringify(e).includes('pc1')), 'no id of the PC in what travels');

        const routes = list.map((e) => rPhone.resolve(e));
        assert.deepEqual(routes[4], { route: '/album/' + encodeURIComponent(phone.sub('al1')) }, 'the album, as the phone knows it');
        assert.deepEqual(routes[3], { route: '/server-playlist/' + encodeURIComponent(phone.sub('pl9')) });
        assert.deepEqual(routes[2], { route: '/playlist/p42' });
        assert.deepEqual(routes[1], { route: '/mix/daily' });
        assert.deepEqual(routes[0], { trackId: phone.sub('t6') }, 'the song played from a search');

        // Played again: back on top, still once.
        await rPhone.note(state(phone.sub('t9'), 'album:' + phone.sub('al1'), 'Discovery'));
        const again = await rPc.list();
        assert.equal(again[0].kind, 'album');
        assert.equal(again.filter((e) => e.kind === 'album').length, 1);
    });
}

export async function scrobbleCleanTests(test) {
    const { cleanForScrobble: c } = await import('../src/app/scrobble-clean.js');
    await test('scrobbles: SoundCloud titles as Last.fm knows the songs, other sources untouched', async () => {
        const sc = (artist, title, uploader = artist) => c({ artist, title, service: 'soundcloud', uploader });
        assert.deepEqual(sc('QUIET BISON', 'QUIET BISON - Goblin [FREE DL]'), { artist: 'QUIET BISON', title: 'Goblin', album: '' });
        assert.deepEqual(sc('Thissongissick.com', 'Dzeko & Torres - 2014 In 10 Minutes'), { artist: 'Dzeko & Torres', title: '2014 In 10 Minutes', album: '' }, 'a channel posting someone else');
        assert.equal(sc('k?d', 'Justice - We Are Your Friends (k?d Remix)').title, 'We Are Your Friends (k?d Remix)', 'a remix keeps its name');
        assert.equal(sc('Gavrosh', 'Flume - Never Be Like You (Gavrosh remix) [FREE DL]').artist, 'Flume');
        assert.deepEqual(sc('Lofi Label', 'Artist X - Night Drive | FREE DOWNLOAD'), { artist: 'Artist X', title: 'Night Drive', album: '' });
        assert.equal(sc('Sorrow', 'Acedia - Original Mix').title, 'Acedia');
        assert.equal(sc('ODESZA', 'Higher Ground (feat. Naomi Wild)').title, 'Higher Ground (feat. Naomi Wild)', 'a feat. stays');
        assert.deepEqual(c({ artist: 'Burial', title: 'Archangel [FREE DL]', service: '' }), { artist: 'Burial', title: 'Archangel [FREE DL]', album: '' }, 'not SoundCloud: untouched');
    });
}
