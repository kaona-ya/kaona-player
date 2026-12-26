// Spotify as a source of playlists: the client against a fake api.spotify.com
// (pages, the 2026 shape of playlist items, a token that dies once), then the
// library: the source added through the account, its folder in the sidebar,
// its songs found again in the user's other sources, a copy into a Kaona
// playlist. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createSpotify, LIKED_ID, LIKED_TITLE } from '../src/sources/spotify.js';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createFallback } from '../src/app/fallback.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createSettingsSync, SHARED_SETTINGS } from '../src/app/settings-sync.js';
import { createFeedback, mergeFeedback, FEEDBACK_KEY } from '../src/app/feedback.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const API = 'https://spotify.test/v1';

const song = (id, name, artists, ms, extra = {}) => ({
    type: 'track', id, name, duration_ms: ms, artists: artists.map((a) => ({ name: a })),
    album: { name: extra.album || name, release_date: '2021-05-01', images: [{ url: `https://i.scdn.co/image/${id}` }], artists: [{ name: artists[0] }] },
    external_ids: { isrc: 'FR' + id.toUpperCase() }, external_urls: { spotify: `https://open.spotify.com/track/${id}` }, is_local: false,
});

// What api.spotify.com answers for an account "me-id": its liked songs
// (two pages), a playlist of its own, one it follows (no items for us).
function fakeSpotify({ pageSize = 2 } = {}) {
    const sp = { calls: [], tokens: new Set(['at-1']), dead: new Set() };
    const liked = [song('lev', 'Lever', ['Lumière Test'], 2000), song('abs', 'Absent', ['Personne'], 200000), song('br', 'Brume', ['Lumière Test', 'Invité'], 2000)];
    const own = {
        id: 'pl-own', name: 'Matin', collaborative: false, owner: { id: 'me-id', display_name: 'Noé' }, images: [{ url: 'https://i.scdn.co/image/pl-own' }],
        external_urls: { spotify: 'https://open.spotify.com/playlist/pl-own' }, items: { total: 4 },
    };
    const followed = { id: 'pl-ed', name: 'Today’s Top Hits', collaborative: false, owner: { id: 'spotify', display_name: 'Spotify' }, images: [], external_urls: { spotify: 'https://open.spotify.com/playlist/pl-ed' }, items: { total: 50 } };
    const ownItems = [
        { added_at: '2026-01-01', item: song('lev', 'Lever', ['Lumière Test'], 2000) },
        { added_at: '2026-01-01', item: { type: 'episode', id: 'ep1', name: 'Un podcast' } },
        { added_at: '2026-01-01', item: { ...song('loc', 'Fichier local', ['X'], 1000), is_local: true } },
        { added_at: '2026-01-01', item: song('abs', 'Absent', ['Personne'], 200000) },
    ];
    const json = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body), json: async () => body });
    const paged = (u, list) => {
        const offset = Number(u.searchParams.get('offset')) || 0;
        const items = list.slice(offset, offset + pageSize);
        const next = offset + pageSize < list.length ? `${u.origin}${u.pathname}?offset=${offset + pageSize}&limit=${pageSize}` : null;
        return json(200, { items, next, total: list.length });
    };
    sp.fetchImpl = async (url, init = {}) => {
        const u = new URL(url);
        const auth = ((init.headers || {}).Authorization || '').replace(/^Bearer /, '');
        sp.calls.push(u.pathname + u.search);
        if (!sp.tokens.has(auth) || sp.dead.has(auth)) return json(401, { error: { status: 401, message: 'The access token expired' } });
        const p = u.pathname.replace(/^\/v1/, '');
        if (p === '/me') return json(200, { id: 'me-id', display_name: 'Noé' });
        if (p === '/me/playlists') return paged(u, [own, followed]);
        if (p === '/me/tracks') return paged(u, liked.map((t) => ({ added_at: '2026-01-01', track: t })));
        // Feb. 2026: likes are written through /me/library (uris).
        if (p === '/me/library') {
            const ids = (u.searchParams.get('uris') || '').split(',').map((x) => x.replace(/^spotify:track:/, ''));
            (sp.libraryWrites = sp.libraryWrites || []).push([init.method, ...ids]);
            // Spotify's list itself is left as is: Kaona must not wait for it to change.
            return json(200, {});
        }
        if (p === '/playlists/pl-own/items') return paged(u, ownItems);
        if (p === '/playlists/pl-ed/items') return json(403, { error: { status: 403, message: 'Forbidden' } });
        if (p === '/search') {
            sp.searches = (sp.searches || 0) + 1;
            sp.lastLimit = u.searchParams.get('limit');
            const q = (u.searchParams.get('q') || '').toLowerCase();
            const catalog = [song('omt', 'One More Time', ['Daft Punk'], 320000, { album: 'Discovery' }), ...liked];
            return json(200, { tracks: { items: catalog.filter((t) => t.name.toLowerCase().includes(q) || t.artists.some((a) => a.name.toLowerCase().includes(q))), next: null } });
        }
        if (p.startsWith('/tracks/')) { const t = liked.find((x) => x.id === p.split('/').pop()); return t ? json(200, t) : json(404, {}); }
        return json(404, { error: { status: 404, message: 'not found' } });
    };
    return sp;
}

export async function spotifyTests(test) {
    await test('spotify client: liked songs first, own playlists with their songs, followed ones locked', async () => {
        const sp = fakeSpotify();
        let token = 'at-1';
        let asked = 0;
        const client = createSpotify({ getToken: async ({ force } = {}) => { asked++; if (force) { token = 'at-2'; sp.tokens.add('at-2'); } return { accessToken: token, expiresAt: Date.now() + 3600e3, apiBase: API }; }, fetchImpl: sp.fetchImpl });
        assert.equal(client.kind, 'spotify');
        assert.deepEqual(await client.allAlbums(), [], 'no albums: playlists only');

        const lists = await client.playlists();
        assert.deepEqual(lists.map((p) => [p.id, p.name, p.songCount, !!p.pinned, !!p.locked]), [
            [LIKED_ID, LIKED_TITLE, 3, true, false],
            ['pl-own', 'Matin', 4, false, false],
        ], 'the others’ playlists left out (Spotify never gives their songs)');
        assert.equal(lists[1].order, 0, 'Spotify’s own order');
        assert.equal(lists[1].coverArt, 'https://i.scdn.co/image/pl-own');
        assert.equal(lists[1].permalinkUrl, 'https://open.spotify.com/playlist/pl-own');
        assert.ok(sp.calls.some((c) => c.includes('offset=2')), 'every page is read');

        const own = await client.playlist('pl-own');
        assert.deepEqual(own.entry.map((s) => s.title), ['Lever', 'Absent'], 'podcasts and local files left out');
        const lever = own.entry[0];
        assert.equal(lever.access, 'elsewhere', 'never played from Spotify');
        assert.equal(lever.service, 'spotify');
        assert.equal(lever.duration, 2);
        assert.equal(lever.isrc, 'FRLEV');
        assert.equal(lever.coverArt, 'https://i.scdn.co/image/lev');
        assert.equal(client.coverUrl(lever.coverArt), 'https://i.scdn.co/image/lev');
        assert.equal(lever.permalinkUrl, 'https://open.spotify.com/track/lev');
        assert.ok(sp.calls.some((c) => c.startsWith('/v1/playlists/pl-own/items')), 'the 2026 path, /items');

        const locked = await client.playlist('pl-ed');
        assert.deepEqual(locked.entry, [], 'a followed playlist is not asked for its songs');
        assert.ok(!sp.calls.some((c) => c.startsWith('/v1/playlists/pl-ed/items')));

        const liked = await client.playlist(LIKED_ID);
        assert.equal(liked.entry[2].artist, 'Lumière Test, Invité', 'every artist, for the matching');
        assert.equal((await client.search('brume')).songs[0].title, 'Brume');
        assert.equal((await client.song('abs')).title, 'Absent');
        await assert.rejects(client.resolveStream('lev'), /ne se lit pas/);

        // A token that dies early: one fresh one, one retry.
        sp.dead.add('at-1');
        const before = asked;
        await client.playlists();
        assert.ok(asked > before && token === 'at-2');
    });

    await test('spotify in the library: folder, songs found in other sources, copy into a Kaona playlist', async () => {
        const sp = fakeSpotify();
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:spotify' });
        // On the disk: "Lever" and "Brume" (the same songs as on Spotify).
        await db.tracks.upsertMany([
            { id: 'local:lever', path: '/m/lever.mp3', folder: '/m', title: 'Lever', artist: 'Lumière Test', album: 'Aurore', durationMs: 2000 },
            { id: 'local:brume', path: '/m/brume.mp3', folder: '/m', title: 'Brume', artist: 'Lumière Test', album: 'Aurore', durationMs: 2000 },
        ]);
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl: sp.fetchImpl };
        const kaona = createKaonaClient({ db });
        await kaona.load();
        // The account's side of Spotify (kaona-api), in small.
        let linked = false;
        Object.assign(kaona, {
            spotifyStatus: async () => ({ configured: true, linked, user: linked ? { id: 'me-id', username: 'Noé', permalinkUrl: 'https://open.spotify.com/user/me-id' } : null, pending: false, error: null }),
            spotifyLink: async () => ({ authorizeUrl: 'https://accounts.spotify.test/authorize?state=x', expiresAt: Date.now() + 600000 }),
            spotifyUnlink: async () => { linked = false; return { ok: true, linked: false }; },
            spotifyToken: async () => ({ accessToken: 'at-1', expiresAt: Date.now() + 3600e3, apiBase: API }),
        });
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        await library.setFallbackSources(true);

        await assert.rejects(library.addService('spotify'), /pas relié/);
        assert.match(await library.linkService('spotify'), /^https:\/\/accounts\.spotify\.test\/authorize/);
        const waiting = library.waitForService('spotify', { intervalMs: 10 });
        linked = true; // the user said yes on Spotify's page
        const server = await waiting;
        assert.equal(server.kind, 'spotify');
        assert.equal(server.username, 'me-id', 'the stable account id');
        assert.equal(server.token, '');
        assert.equal(library.spotifyServer.id, server.id);

        for (let i = 0; i < 50 && !library.playlistGroups().length; i++) await new Promise((r) => setTimeout(r, 10));
        const groups = library.playlistGroups();
        assert.deepEqual(groups.map((g) => [g.kind, g.name]), [['spotify', 'Spotify']]);
        assert.deepEqual(groups[0].playlists.map((p) => p.title), ['Titres likés', 'Matin'], 'liked songs first, then his own');
        assert.equal(library.albums().filter((a) => a.serverId === server.id).length, 0);

        const liked = groups[0].playlists[0];
        const tracks = await library.serverPlaylistTracks(liked.id);
        assert.equal(tracks.length, 3);
        // Spotify's likes are hearts in Kaona; a heart taken goes to Spotify.
        assert.equal(library.isLiked(tracks[2].id), true, 'a Spotify like shows as a heart');
        assert.equal(library.toggleLike(tracks[2].id), false);
        assert.equal(library.isLiked(tracks[2].id), false);
        for (let i = 0; i < 50 && !sp.libraryWrites; i++) await new Promise((r) => setTimeout(r, 5));
        assert.deepEqual(sp.libraryWrites, [['DELETE', tracks[2].id.split(':').pop()]], 'unliked on Spotify too');
        assert.ok(!(await library.likedEverywhere()).some((t) => t.id === tracks[2].id), 'it stays out of « Titres likés »');
        assert.equal(library.toggleLike(tracks[2].id), true, 'liked again');
        for (let i = 0; i < 50 && sp.libraryWrites.length < 2; i++) await new Promise((r) => setTimeout(r, 5));
        assert.equal(sp.libraryWrites[1][0], 'PUT');
        assert.equal(library.isPlayable(tracks[0]), false);

        // « Trouver où écouter »: Lever and Brume are on the disk, Absent nowhere.
        const r = await library.findHomes(tracks.map((t) => t.id));
        assert.equal(r.total, 3);
        assert.deepEqual(r.bySource, { 'fichiers locaux': 2 });
        assert.equal(r.missing.length, 1);
        const lever = library.playerTrackSync(tracks[0].id);
        assert.equal(lever.streamUrl, 'file:///m/lever.mp3', 'the Spotify song plays from the file');
        assert.equal(lever.title, 'Lever');
        assert.equal(lever.via.label, 'fichiers locaux');
        const brume = library.playerTrackSync(tracks[2].id);
        assert.equal(brume.streamUrl, 'file:///m/brume.mp3', '"A, B" matches the artist A');
        assert.match(library.unplayableReason(tracks[1].id), /Spotify ne se lit pas/);

        // Spotify's engine ready: what he has elsewhere still plays from there
        // (his rule), Spotify plays the rest, with a silent clock.
        library.setSpotifyPlayable(() => true);
        assert.equal(library.playerTrackSync(tracks[0].id).streamUrl, 'file:///m/lever.mp3', 'his own copy first');
        assert.equal(library.playerTrackSync(tracks[0].id).spotify, undefined, 'nothing for Spotify to play');
        assert.equal(await library.localCopy(tracks[0].id).then((t) => t && t.id), 'local:lever');
        const bySpotify = library.playerTrackSync(tracks[1].id);
        assert.equal(bySpotify.via, undefined, 'Absent is nowhere else: Spotify plays it');
        assert.equal(bySpotify.spotify.uri, 'spotify:track:abs');
        assert.ok(bySpotify.streamUrl && !bySpotify.streamUrl.startsWith('file:'), 'a silent clock');
        assert.equal(await library.localCopy(tracks[1].id), null, 'no copy of its own');
        // Songs known by name only (Last.fm's tops): found in his own sources, or not.
        const byName = await library.matchNamed([{ title: 'Lever', artist: 'Lumière Test' }, { title: 'Brume (Remastered 2011)', artist: 'lumière test' }, { title: 'Nulle part', artist: 'Personne' }]);
        assert.deepEqual(byName.map((r) => r.track && r.track.id), ['local:lever', 'local:brume', null]);
        assert.equal(library.unplayableReason(tracks[1].id), null);
        library.setSpotifyPlayable(null);
        assert.equal(library.playerTrackSync(tracks[0].id).streamUrl, 'file:///m/lever.mp3', 'engine off: the fallback again');

        // Strict Spotify (an account that is not the administrator): a Spotify song plays by Spotify or not at all.
        let strict = true;
        library.setSpotifyStrict(() => strict);
        assert.equal(library.activeAlternative(tracks[0]), null, 'strict: no other source stands for it');
        assert.equal(library.playerTrackSync(tracks[0].id).via, undefined, 'strict: not the file');
        assert.notEqual(library.playerTrackSync(tracks[0].id).streamUrl, 'file:///m/lever.mp3');
        assert.equal(await library.resolveFallback(tracks[0].id), null, 'strict: no fallback');
        assert.equal(await library.localCopy(tracks[0].id), null, 'strict: no copy of its own');
        assert.deepEqual(await library.findAlternatives(tracks[0], { remote: true, spotify: true }), [], 'strict: nothing looked for');
        assert.match(library.unplayableReason(tracks[0].id), /Ouvre-le dans Spotify/);
        library.setSpotifyPlayable(() => true);
        const strictPlay = library.playerTrackSync(tracks[0].id);
        assert.equal(strictPlay.spotify.uri, 'spotify:track:lev', 'strict and the engine ready: Spotify plays it');
        assert.equal(strictPlay.via, undefined);
        library.setSpotifyPlayable(null);
        // Spotify refuses the song (the engine's onFail, the iPhone's release): the fallback finds nothing to play
        // instead, says so and moves on; nothing is remembered for it.
        const said = [];
        const moves = [];
        const fakePlayer = {
            pause: () => moves.push('pause'), state: () => ({ track: tracks[0].id }), queue: () => ({ queue: ['next-song'] }),
            next: () => moves.push('next'), playNext: (ids) => moves.push('playNext:' + ids.join(',')),
        };
        const fb = createFallback({ library, toast: (m) => said.push(String(m)), getPlayer: () => fakePlayer });
        await fb.onError({ trackId: tracks[0].id, track: library.playerTrackSync(tracks[0].id), reason: 'spotify', message: 'Spotify: no device' });
        assert.ok(!moves.some((m) => m.startsWith('playNext:')), 'strict: not started again from another source');
        assert.deepEqual(moves, ['pause'], 'paused (the player was not playing: no skip)');
        assert.equal(said.length, 1);
        assert.equal(library.activeAlternative(tracks[0]), null);
        library.chooseAlternative(tracks[0].id, 'local:lever');
        assert.equal(library.activeAlternative(tracks[0]), null, 'strict: a choice is not taken');
        assert.deepEqual(await library.youtubeAlternatives(tracks[0]), [], 'strict: YouTube not asked');
        // The answer changes (the administrator signs in): read again at once, nothing was lost.
        strict = false;
        assert.equal(library.playerTrackSync(tracks[0].id).streamUrl, 'file:///m/lever.mp3', 'not strict: the file again');
        library.setSpotifyStrict(null);
        assert.equal(library.playerTrackSync(tracks[0].id).streamUrl, 'file:///m/lever.mp3', 'unset: as before');

        // Copied into Kaona: a playlist of its own, which mixes sources.
        const copy = await library.copyServerPlaylist(liked.id);
        assert.equal(copy.playlist.title, 'Titres likés');
        assert.equal(copy.added, 3);
        await library.addToPlaylist(copy.playlist.id, ['local:lever']);
        const mixed = await library.playlistTracks(copy.playlist.id);
        assert.deepEqual(mixed.map((t) => t.source === 'local' ? 'local' : t.service), ['spotify', 'spotify', 'spotify', 'local']);
        // Another account's playlist is no longer listed: nothing to copy.
        assert.equal(groups[0].playlists.length, 2);

        // The whole catalogue, beyond the account: a song nowhere in the library.
        const found = await library.searchCatalogs('one more');
        assert.deepEqual(found.map((g) => [g.kind, g.tracks.map((t) => t.title)]), [['spotify', ['One More Time']]]);
        assert.equal(sp.lastLimit, '10', 'the 2026 limit');
        assert.equal(found[0].tracks[0].access, 'elsewhere', 'played from the other sources');
        assert.ok(library.getTrackSync(found[0].tracks[0].id), 'known to the library: playable, addable to a playlist');
        assert.deepEqual(await library.searchCatalogs('o'), [], 'one letter: no call');

        await library.unlinkService('spotify');
        assert.equal(library.spotifyServer, null);
        assert.equal(library.playlistGroups().length, 0);
    });

    await test('account services on every device: added without a click, a removal stays on its device', async () => {
        const sp = fakeSpotify();
        const UPPWIND = { albums: [{ slug: 'el', title: 'eternal love', year: '2026', artist: 'Uppermost', cover: '', tracks: [{ id: 'el__a', title: 'altitude', artist: 'Uppermost', audio: '/audio-lib/el/a.mp3' }] }] };
        const fetchImpl = async (u, init) => (String(u).startsWith('https://uppwind.example/') ? { ok: true, status: 200, json: async () => UPPWIND } : sp.fetchImpl(u, init));
        // One account shared by the devices (the mock client's store), Spotify linked on it.
        let shared = {};
        const accountStore = { get: async () => shared, set: async (v) => { shared = JSON.parse(JSON.stringify(v)); } };
        const device = async (name) => {
            const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:' + name });
            const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
            const kaona = createKaonaClient({ db, accountStore });
            await kaona.load();
            await kaona.requestMagicLink('aube@example.org');
            Object.assign(kaona, {
                spotifyStatus: async () => ({ configured: true, linked: true, user: { id: 'me-id', username: 'Noé', permalinkUrl: 'https://open.spotify.com/user/me-id' }, pending: false, error: null }),
                spotifyToken: async () => ({ accessToken: 'at-1', expiresAt: Date.now() + 3600e3, apiBase: API }),
                spotifyUnlink: async () => ({ ok: true, linked: false }),
            });
            const library = createLibrary({ db, platform, kaona });
            const events = [];
            library.onChange((what, data) => { if (what === 'account-added') events.push(data.names); });
            await library.load();
            return { db, kaona, library, events };
        };

        // The Mac: Spotify linked and the Uppwind catalogue added by hand.
        const mac = await device('mac');
        await library_ready(mac.library);
        await mac.library.addService('spotify');
        await mac.library.addUppwind({ url: 'https://uppwind.example', artists: 'Uppermost' });
        await mac.library.syncSources();
        assert.deepEqual(mac.library.accountSources.map((s) => s.kind).sort(), ['spotify', 'uppwind']);

        // The iPhone signs in: both are there without a click.
        const phone = await device('phone');
        await phone.library.syncSources({ push: true });
        await new Promise((r) => setTimeout(r, 20)); // the start's own sync reports too
        assert.deepEqual(phone.library.servers.map((s) => s.kind).sort(), ['spotify', 'uppwind']);
        assert.deepEqual(phone.events.flat().sort(), ['Catalogue Uppwind', 'Spotify'].sort(), 'it says so');
        assert.ok(phone.library.accountSources.every((s) => s.local));
        assert.equal(phone.library.servers.find((s) => s.kind === 'spotify').token, '', 'no secret on the device either');

        // Spotify removed on the phone only: not added back at the next start…
        await phone.library.removeFromDevice(phone.library.spotifyServer.id);
        await phone.library.syncSources();
        assert.equal(phone.library.spotifyServer, null);
        assert.ok(phone.library.accountSources.some((s) => s.kind === 'spotify' && !s.local), 'the account keeps it');
        const again = createLibrary({ db: phone.db, platform: { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl }, kaona: phone.kaona });
        await again.load();
        await again.syncSources();
        assert.equal(again.spotifyServer, null, 'the refusal is kept on the device');
        // …until « Ajouter ici ».
        await again.addFromAccount(again.accountSources.find((s) => s.kind === 'spotify'));
        assert.ok(again.spotifyServer);
        await again.removeServer(again.spotifyServer.id);
        await again.syncSources();
        assert.ok(again.spotifyServer, 'once added again, it is no longer refused');
        assert.ok(mac.library.spotifyServer, 'the Mac never lost it');
    });
}

// Kaona playlists on the account, between two devices that do not hold
// the same files: what one cannot resolve, it finds in its own sources.
export async function playlistSyncTests(test) {
    await test('playlists on the account: same playlists everywhere, songs found on each device, deletions follow', async () => {
        const sp = fakeSpotify();
        let shared = {};
        const accountStore = { get: async () => shared, set: async (v) => { shared = JSON.parse(JSON.stringify(v)); } };
        const tick = () => new Promise((r) => setTimeout(r, 5));
        const device = async (name, files) => {
            const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:pl:' + name });
            await db.tracks.upsertMany(files);
            const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl: sp.fetchImpl };
            const kaona = createKaonaClient({ db, accountStore });
            await kaona.load();
            await kaona.requestMagicLink('aube@example.org');
            Object.assign(kaona, {
                spotifyStatus: async () => ({ configured: true, linked: true, user: { id: 'me-id', username: 'Noé', permalinkUrl: 'https://open.spotify.com/user/me-id' }, pending: false, error: null }),
                spotifyToken: async () => ({ accessToken: 'at-1', expiresAt: Date.now() + 3600e3, apiBase: API }),
            });
            const library = createLibrary({ db, platform, kaona });
            await library.load();
            await library.setFallbackSources(true);
            return { db, kaona, library };
        };
        const file = (id, dir, title, artist, extra = {}) => ({ id, path: `/${dir}/${id}.mp3`, folder: '/' + dir, title, artist, album: 'Aurore', durationMs: 2000, ...extra });

        // The Mac: "Lever" on its disk, Spotify on the account.
        const mac = await device('mac', [file('local:mac-lever', 'Users/me/Music', 'Lever', 'Lumière Test', { artworkPath: '/Users/me/.cache/c.jpg' })]);
        await mac.library.addService('spotify');
        await mac.library.syncSources();
        for (let i = 0; i < 50 && !mac.library.playlistGroups().length; i++) await tick();
        const liked = mac.library.playlistGroups()[0].playlists[0];
        const spotifySongs = await mac.library.serverPlaylistTracks(liked.id);
        const mix = await mac.library.createPlaylist('Soirée mélangée');
        await mac.library.addToPlaylist(mix.id, ['local:mac-lever', spotifySongs[2].id]); // Lever (file), Brume (Spotify)
        let r = await mac.library.syncPlaylists();
        const onAccount = shared['#playlists:aube@example.org'][mix.id];
        assert.equal(onAccount.title, 'Soirée mélangée');
        assert.deepEqual(onAccount.items.map((it) => it.ref.split(':')[0]), ['local', 'src'], 'a file keeps its id, a Spotify song its portable reference');
        assert.equal(onAccount.items[1].ref, mac.library.portableRef(spotifySongs[2].id));
        const raw = JSON.stringify(onAccount);
        for (const bad of ['/Users/me', 'artworkPath', 'serverId', 'file://']) assert.ok(!raw.includes(bad), 'nothing of the device on the account: ' + bad);
        assert.equal(onAccount.items[0].s.title, 'Lever');

        // The iPhone: its own "Lever" and "Brume" (other ids), Spotify added by itself.
        const phone = await device('phone', [file('local:ph-lever', 'var/mobile', 'Lever', 'Lumière Test'), file('local:ph-brume', 'var/mobile', 'Brume', 'Lumière Test')]);
        await phone.library.syncSources();
        await phone.library.syncPlaylists();
        const there = phone.library.playlists.find((p) => p.title === 'Soirée mélangée');
        assert.ok(there, 'the playlist is on the phone without doing anything');
        assert.equal(there.id, mix.id);
        const tracks = await phone.library.playlistTracks(there.id);
        assert.deepEqual(tracks.map((t) => t.title), ['Lever', 'Brume']);
        assert.ok(tracks[1].id.startsWith('sub:' + phone.library.spotifyServer.id + ':'), 'the Spotify reference resolved to this device');
        await phone.library.findHomes(tracks.map((t) => t.id));
        assert.equal(phone.library.playerTrackSync(tracks[0].id).streamUrl, 'file:///var/mobile/local:ph-lever.mp3', "the Mac's file: played from the phone's own copy");
        assert.equal(phone.library.playerTrackSync(tracks[1].id).streamUrl, 'file:///var/mobile/local:ph-brume.mp3', 'the Spotify song: from the phone too');

        // Edited on the phone: renamed, one song out, one in. The Mac follows.
        await tick();
        await phone.library.renamePlaylist(there.id, 'Soirée');
        await phone.library.removeFromPlaylist(there.id, 0);
        await phone.library.addToPlaylist(there.id, ['local:ph-lever']);
        await phone.library.syncPlaylists();
        await mac.library.syncPlaylists();
        assert.equal(mac.library.playlistById(mix.id).title, 'Soirée');
        const back = await mac.library.playlistTracks(mix.id);
        assert.deepEqual(back.map((t) => t.title), ['Brume', 'Lever']);
        assert.equal(back[0].id, spotifySongs[2].id, 'the Spotify song is the Mac\'s own again');
        assert.equal(back[1].access, 'elsewhere', "the phone's file is a ghost on the Mac");
        await mac.library.findHomes(back.map((t) => t.id));
        assert.equal(mac.library.playerTrackSync(back[1].id).streamUrl, 'file:///Users/me/Music/local:mac-lever.mp3', '…found in the Mac\'s own files');

        // Both change it: the newest wins.
        await tick();
        await mac.library.renamePlaylist(mix.id, 'Mac');
        await tick();
        await phone.library.renamePlaylist(there.id, 'iPhone (plus récent)');
        await mac.library.syncPlaylists();
        await phone.library.syncPlaylists();
        await mac.library.syncPlaylists();
        assert.equal(mac.library.playlistById(mix.id).title, 'iPhone (plus récent)');
        assert.equal(phone.library.playlistById(there.id).title, 'iPhone (plus récent)');

        // Deleted on the Mac: gone from the phone at its next sync, not resent.
        const other = await phone.library.createPlaylist('Route');
        await phone.library.syncPlaylists();
        await mac.library.syncPlaylists();
        assert.ok(mac.library.playlists.some((p) => p.title === 'Route'));
        await mac.library.removePlaylist(mix.id);
        r = await mac.library.syncPlaylists();
        assert.equal(r.removed, 1);
        await phone.library.syncPlaylists();
        assert.equal(phone.library.playlistById(there.id), null, 'deleted on the phone too');
        await mac.library.syncPlaylists();
        assert.equal(mac.library.playlistById(mix.id), null, 'and does not come back');
        assert.ok(phone.library.playlistById(other.id), 'the other one stays');
        assert.equal(shared['#playlists:aube@example.org'][mix.id].deleted, true);
    });
}

// Settings that follow the account: changed on one device, applied on the
// other; the device's own keys (YouTube key, session, Discord) never travel.
export async function settingsSyncTests(test) {
    await test('settings on the account: shared keys follow, the device keeps its own', async () => {
        let shared = {};
        const accountStore = { get: async () => shared, set: async (v) => { shared = JSON.parse(JSON.stringify(v)); } };
        let clock = 1000;
        const device = async (name, before = {}) => {
            const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:st:' + name });
            for (const [k, v] of Object.entries(before)) await db.settings.set(k, v);
            const kaona = createKaonaClient({ db, accountStore });
            await kaona.load();
            await kaona.requestMagicLink('aube@example.org');
            const applied = [];
            const sync = createSettingsSync({ db, kaona, onApplied: (keys) => applied.push(...keys), now: () => ++clock });
            return { db, sync, applied };
        };
        // The Mac had settings before; the iPhone too, older ones for one key.
        const mac = await device('mac', { 'albums:sort': 'added', 'youtube:key': 'AIza-secret', 'discord:on': true });
        const phone = await device('phone', { 'albums:sort': 'year' });
        await mac.sync.sync();
        await phone.sync.sync();
        assert.equal(await phone.db.settings.get('albums:sort'), 'added', 'the account wins over values set before the sync existed');

        // Changed on the Mac: the iPhone takes it and is told which keys. Discord's application and the
        // personal YouTube key follow the account too.
        await mac.db.settings.set('audio:fade', 4);
        await mac.db.settings.set('youtube:enabled', true);
        await mac.db.settings.set('youtube:key', 'AIza-other');
        await mac.sync.sync();
        await phone.sync.sync();
        assert.equal(await phone.db.settings.get('audio:fade'), 4);
        assert.equal(await phone.db.settings.get('youtube:enabled'), true);
        assert.equal(await phone.db.settings.get('discord:on', false), true);
        assert.equal(await phone.db.settings.get('youtube:key', ''), 'AIza-other');
        assert.deepEqual([...new Set(phone.applied)].sort(), ['albums:sort', 'audio:fade', 'discord:on', 'youtube:enabled', 'youtube:key']);

        // Then the iPhone changes one back: newest wins on the Mac.
        await phone.db.settings.set('audio:fade', 0);
        await phone.sync.sync();
        await mac.sync.sync();
        assert.equal(await mac.db.settings.get('audio:fade'), 0);

        // What belongs to a device never reached the account; the YouTube key is the one secret that does.
        const onAccount = JSON.stringify(shared['#settings:aube@example.org']);
        for (const k of ['kaona:session', 'kaona:deviceId']) assert.ok(!onAccount.includes(k), k);
        assert.deepEqual(SHARED_SETTINGS.filter((k) => /key|token|session/i.test(k)), ['youtube:key']);
    });

    await test('settings on the account: « plus / moins comme ça » voted on two devices merge, a vote taken back stays taken back', async () => {
        let shared = {};
        const accountStore = { get: async () => shared, set: async (v) => { shared = JSON.parse(JSON.stringify(v)); } };
        let clock = 9000;
        const tick = () => ++clock;
        const device = async (name) => {
            const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:fb:' + name });
            const kaona = createKaonaClient({ db, accountStore });
            await kaona.load();
            await kaona.requestMagicLink('aube@example.org');
            const applied = [];
            const sync = createSettingsSync({ db, kaona, onApplied: (keys) => applied.push(...keys), now: tick });
            const fb = createFeedback({ db, now: tick });
            return { db, sync, fb, applied };
        };
        const pc = await device('pc');
        const phone = await device('phone');
        // Each votes before seeing the other's.
        await pc.fb.set('named:a', 'up', { artist: 'Burial' });
        await phone.fb.set('named:b', 'down', { artist: 'Muse' });
        await pc.sync.sync();
        await phone.sync.sync();
        await pc.sync.sync();
        for (const d of [pc, phone]) {
            await d.fb.load();
            assert.equal(d.fb.of('named:a'), 'up');
            assert.equal(d.fb.of('named:b'), 'down');
        }
        assert.ok(phone.applied.includes('radio:feedback'), 'the phone is told: its votes are read again');
        // Taken back on the phone: gone on the PC too, not brought back by the PC's older list.
        await phone.fb.set('named:a', 'up');
        await phone.sync.sync();
        await pc.sync.sync();
        await pc.fb.load();
        assert.equal(pc.fb.of('named:a'), null);
        assert.equal(pc.fb.artistScore('Burial'), 0);
        // The newest choice of a song wins, and the value stays small enough for the account.
        const m = mergeFeedback({ up: [{ id: 'x', artist: 'a', at: 5 }], down: [] }, { up: [], down: [{ id: 'x', artist: 'a', at: 7 }] });
        assert.deepEqual(m.down.map((x) => x.id), ['x']);
        assert.equal(m.up.length, 0);
        const big = { up: Array.from({ length: 60 }, (_, i) => ({ id: 'jellyfin-server-0123456789:' + 'f'.repeat(32) + i, artist: 'an artist with a long name ' + i, at: i })), down: [], off: [] };
        assert.ok(JSON.stringify(mergeFeedback(big, big)).length <= 15000);
        assert.ok(SHARED_SETTINGS.includes(FEEDBACK_KEY));
    });

    await test('settings on the account: a key shared later goes up from the device that already had it, a new device takes it', async () => {
        let shared = {};
        const accountStore = { get: async () => shared, set: async (v) => { shared = JSON.parse(JSON.stringify(v)); } };
        let clock = 5000;
        const signedIn = async (db) => { const kaona = createKaonaClient({ db, accountStore }); await kaona.load(); await kaona.requestMagicLink('aube@example.org'); return kaona; };
        // The PC synced before the theme was shared, with its theme chosen.
        const pcDb = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:st:pc' });
        await pcDb.settings.set('theme:mode', 'warm');
        await pcDb.settings.set('theme:accent', 'amber');
        const pcKaona = await signedIn(pcDb);
        const before = SHARED_SETTINGS.filter((k) => !k.startsWith('theme:'));
        await createSettingsSync({ db: pcDb, kaona: pcKaona, keys: before, now: () => ++clock }).sync();
        assert.ok(!JSON.stringify(shared).includes('amber'));
        // The next version shares it: the PC's own goes up…
        await createSettingsSync({ db: pcDb, kaona: pcKaona, now: () => ++clock }).sync();
        // …and a fresh install (Ubuntu), signed in, has the same look at once.
        const ubuntuDb = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:st:ubuntu' });
        const applied = [];
        await createSettingsSync({ db: ubuntuDb, kaona: await signedIn(ubuntuDb), onApplied: (k) => applied.push(...k), now: () => ++clock }).sync();
        assert.equal(await ubuntuDb.settings.get('theme:mode'), 'warm');
        assert.equal(await ubuntuDb.settings.get('theme:accent'), 'amber');
        assert.ok(applied.includes('theme:mode'), 'told, so the theme is applied at once');
    });
}

// Listens go to the account with what they were, for scrobbling.
export async function scrobbleTests(test) {
    await test('listens go to the account with their artist, title and album (scrobbling)', async () => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:scrobble' });
        await db.tracks.upsertMany([{ id: 'local:omt', path: '/m/omt.mp3', folder: '/m', title: 'One More Time', artist: 'Daft Punk', album: 'Discovery', durationMs: 320000 }]);
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }) };
        const kaona = createKaonaClient({ db });
        await kaona.load();
        await kaona.requestMagicLink('scrobble@example.org');
        const sent = [];
        kaona.syncListens = async (list) => { sent.push(...list); return { sent: list.length }; };
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        await library.logPlay({ trackId: 'local:omt', ctxKey: 'album:x', startedAt: 1000, msPlayed: 200000, durationMs: 320000, counted: true });
        for (let i = 0; i < 50 && !sent.length; i++) await new Promise((r) => setTimeout(r, 10));
        assert.equal(sent.length, 1);
        assert.deepEqual([sent[0].artist, sent[0].title, sent[0].album, sent[0].startedAt], ['Daft Punk', 'One More Time', 'Discovery', 1000]);
    });
}

// The library of a device, once its first load has settled.
async function library_ready(library) { await new Promise((r) => setTimeout(r, 10)); return library; }
