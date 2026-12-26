// SoundCloud tests for `npm run check` (called by check.mjs): the client
// against the fake SoundCloud (scripts/soundcloud-mock.mjs), the library with
// a small stand-in for kaona-api's broker, and the host's stream element.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createSoundCloudMock, demoSoundCloud, MOCK_CLIENT_ID, MOCK_CLIENT_SECRET } from './soundcloud-mock.mjs';
import { createSoundCloud, pickStream, largeArtwork, resetSoundcloudUsage, LIKES_ALBUM_ID } from '../src/sources/soundcloud.js';
import { attachStreamElement, STREAM_PREFIX } from '../src/hosts/stream-element.js';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const form = (o) => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() });

// What kaona-api does, in small: PKCE authorization, code exchange, a fresh
// token for devices, refresh with the single-use refresh token. Plus sign-in
// and the account's sources, enough for the library.
function fakeKaonaApi(scBase) {
    const redirect = 'http://kaona-api.test/v1/soundcloud/callback';
    const api = { sessions: {}, sources: {}, pending: new Map(), link: null, calls: [] };
    const json = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
    async function tokenCall(params) {
        const r = await fetch(`${scBase}/oauth/token`, form({ client_id: MOCK_CLIENT_ID, client_secret: MOCK_CLIENT_SECRET, ...params }));
        const data = await r.json();
        if (!r.ok) throw new Error(data.error);
        return data;
    }
    // The browser coming back from SoundCloud.
    api.callback = async (location) => {
        const u = new URL(location);
        const p = api.pending.get(u.searchParams.get('state'));
        api.pending.delete(u.searchParams.get('state'));
        if (!p) throw new Error('unknown state');
        const tok = await tokenCall({ grant_type: 'authorization_code', redirect_uri: redirect, code_verifier: p.verifier, code: u.searchParams.get('code') });
        const me = await (await fetch(`${scBase}/me`, { headers: { Authorization: 'OAuth ' + tok.access_token } })).json();
        api.link = { tok, expiresAt: Date.now() + tok.expires_in * 1000, user: { urn: me.urn, username: me.username, permalinkUrl: me.permalink_url, avatarUrl: me.avatar_url } };
    };
    api.fetch = async (url, { method = 'GET', headers = {}, body } = {}) => {
        const u = new URL(url);
        const data = body ? JSON.parse(body) : null;
        api.calls.push(method + ' ' + u.pathname);
        if (u.pathname === '/v1/auth/magic-link') return json(200, { ok: true, expiresInMinutes: 15, devCode: '111111' });
        if (u.pathname === '/v1/auth/magic-link/verify') { const t = 'tok-' + Object.keys(api.sessions).length; api.sessions[t] = { id: 'u1', email: data.email, handle: 'lucas' }; return json(200, { token: t, user: api.sessions[t], expiresAt: 1 }); }
        if (!api.sessions[(headers.Authorization || '').replace(/^Bearer /, '')]) return json(401, { error: 'session inconnue' });
        if (u.pathname === '/v1/me/sources' && method === 'GET') return json(200, Object.values(api.sources));
        if (u.pathname.startsWith('/v1/me/sources/')) {
            const id = decodeURIComponent(u.pathname.split('/').pop());
            if (method === 'DELETE') { delete api.sources[id]; return json(200, { ok: true }); }
            for (const k of ['password', 'token', 'salt']) if (k in data) return json(400, { error: 'secret refusé' });
            api.sources[id] = data;
            return json(200, { ok: true });
        }
        if (u.pathname === '/v1/soundcloud/link' && method === 'POST') {
            const state = crypto.randomBytes(12).toString('hex');
            const verifier = crypto.randomBytes(40).toString('base64url');
            api.pending.set(state, { verifier });
            const q = new URLSearchParams({ client_id: MOCK_CLIENT_ID, redirect_uri: redirect, response_type: 'code', code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state });
            return json(200, { authorizeUrl: `${scBase}/authorize?${q}`, expiresAt: Date.now() + 600000 });
        }
        if (u.pathname === '/v1/soundcloud/link' && method === 'GET') return json(200, { configured: true, linked: !!api.link, user: api.link ? api.link.user : null, pending: api.pending.size > 0, error: null });
        if (u.pathname === '/v1/soundcloud/link' && method === 'DELETE') { api.link = null; return json(200, { ok: true, linked: false }); }
        if (u.pathname === '/v1/soundcloud/token') {
            if (!api.link) return json(404, { error: "SoundCloud n'est pas relié à ce compte" });
            if (api.link.expiresAt - Date.now() < 120000) {
                const tok = await tokenCall({ grant_type: 'refresh_token', refresh_token: api.link.tok.refresh_token });
                api.link = { ...api.link, tok, expiresAt: Date.now() + tok.expires_in * 1000 };
            }
            return json(200, { accessToken: api.link.tok.access_token, expiresAt: api.link.expiresAt, apiBase: scBase, user: api.link.user });
        }
        return json(404, { error: 'route inconnue' });
    };
    return api;
}

// A token straight from the fake SoundCloud, the way kaona-api gets one.
async function directToken(scBase) {
    const verifier = crypto.randomBytes(40).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const a = await fetch(`${scBase}/authorize?client_id=${MOCK_CLIENT_ID}&redirect_uri=http://127.0.0.1:9/cb&response_type=code&code_challenge=${challenge}&code_challenge_method=S256&state=s&approve=1`, { redirect: 'manual' });
    const code = new URL(a.headers.get('location')).searchParams.get('code');
    const r = await fetch(`${scBase}/oauth/token`, form({ grant_type: 'authorization_code', client_id: MOCK_CLIENT_ID, client_secret: MOCK_CLIENT_SECRET, redirect_uri: 'http://127.0.0.1:9/cb', code_verifier: verifier, code }));
    return r.json();
}

// A media element as far as the player and the adapter use it.
class FakeMedia extends EventTarget {
    constructor() { super(); this._src = ''; this.played = 0; this.loads = 0; this.paused = true; this.attrs = new Map(); }
    get src() { return this._src; }
    set src(v) { this._src = String(v); this.attrs.set('src', String(v)); }
    getAttribute(n) { return this.attrs.has(n) ? this.attrs.get(n) : null; }
    removeAttribute(n) { this.attrs.delete(n); if (n === 'src') this._src = ''; }
    load() { this.loads++; }
    play() { this.played++; this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
    canPlayType() { return ''; }
}

export async function soundcloudTests(test) {
    await test('soundcloud: stream choice and artwork size', () => {
        assert.equal(pickStream({ preview_mp3_128_url: 'p', http_mp3_128_url: 'h', hls_aac_160_url: 'a', hls_mp3_128_url: 'm' }).format, 'hls_mp3_128');
        assert.equal(pickStream({ preview_mp3_128_url: 'p', http_mp3_128_url: 'h', hls_aac_160_url: 'a' }).format, 'hls_aac_160');
        assert.equal(pickStream({ preview_mp3_128_url: 'p', http_mp3_128_url: 'h' }).hls, false);
        assert.equal(pickStream({ preview_mp3_128_url: 'p', http_mp3_128_url: 'h', hls_mp3_128_url: 'm' }, { progressive: true }).format, 'http_mp3_128', 'the iPhone’s effects: the file first');
        assert.equal(pickStream({ preview_mp3_128_url: 'p', hls_mp3_128_url: 'm' }, { progressive: true }).format, 'hls_mp3_128', 'no file: HLS as usual');
        assert.deepEqual(pickStream({ preview_mp3_128_url: 'p' }), { url: 'p', hls: false, preview: true, format: 'preview_mp3_128', codec: 'MP3', bitRate: 128 });
        assert.deepEqual([pickStream({ hls_aac_160_url: 'a' }).codec, pickStream({ hls_aac_160_url: 'a' }).bitRate], ['AAC', 160], 'the badge says what streams');
        assert.equal(pickStream({}), null);
        assert.equal(largeArtwork('https://i1.sndcdn.com/artworks-abc-large.jpg'), 'https://i1.sndcdn.com/artworks-abc-t500x500.jpg');
        assert.equal(largeArtwork('https://i1.sndcdn.com/avatars-x-large.jpg?1'), 'https://i1.sndcdn.com/avatars-x-t500x500.jpg?1');
        assert.equal(largeArtwork(null), '');
    });

    await test('soundcloud client against the fake SoundCloud: likes, playlists, pages, streams, likes, expired token', async () => {
        const mock = createSoundCloudMock({ catalog: demoSoundCloud({ seconds: 12, silent: true }) });
        const { url } = await mock.listen(0);
        try {
            let tok = await directToken(url);
            let asked = 0;
            let renewing = null; // like kaona-client: concurrent forced asks share one renewal
            const getToken = async ({ force } = {}) => {
                asked++;
                if (force) {
                    renewing = renewing || fetch(`${url}/oauth/token`, form({ grant_type: 'refresh_token', client_id: MOCK_CLIENT_ID, client_secret: MOCK_CLIENT_SECRET, refresh_token: tok.refresh_token }))
                        .then((r) => r.json()).then((r) => { tok = r; }).finally(() => { renewing = null; });
                    await renewing;
                }
                return { accessToken: tok.access_token, apiBase: url, expiresAt: Date.now() + 3600000 };
            };
            const sc = createSoundCloud({ getToken, pageSize: 2 });
            await sc.ping();
            assert.equal(sc.me.username, 'lucas-demo');
            assert.deepEqual(await sc.allAlbums(), [], 'no albums on SoundCloud');
            const albums = await sc.playlists();
            assert.equal(albums[0].pinned, true, 'the likes come first');
            assert.deepEqual(albums.map((a) => [a.id, a.name, a.songCount]), [
                [LIKES_ALBUM_ID, 'Likes SoundCloud', 5],
                ['soundcloud:playlists:5001', 'Matin', 3],
                ['soundcloud:playlists:5002', 'Soirée', 2],
                ['soundcloud:playlists:5003', "Sélection d'un ami", 2],
            ]);
            assert.equal(albums[3].artist, 'ami-du-son');
            assert.equal(albums[3].liked, true);
            const before = mock.calls.filter((c) => c.path === '/me/likes/tracks').length;
            const likes = await sc.album(LIKES_ALBUM_ID);
            assert.equal(mock.calls.filter((c) => c.path === '/me/likes/tracks').length - before, 3, 'five likes, two per page: three pages through next_href');
            assert.deepEqual(likes.song.map((s) => [s.title, s.access, s.track]), [
                ['Nuit claire', 'playable', 1], ["Brume d'été", 'playable', 2], ['Extrait doré (Go+)', 'preview', 3], ['Bloqué ici', 'blocked', 4], ['Signal', 'playable', 5],
            ]);
            const signal = likes.song[4];
            assert.equal(signal.artist, 'Uppermost', 'the publisher metadata names the artist');
            assert.equal(signal.uploader, 'Uppwind Records', 'the uploader is credited apart');
            assert.match(signal.permalinkUrl, /^https:\/\/soundcloud\.com\//);
            assert.match(sc.coverUrl(signal.coverArt), /-t500x500\.svg$/);
            assert.equal(sc.coverUrl(LIKES_ALBUM_ID), '');
            const matin = await sc.playlist('soundcloud:playlists:5001');
            assert.deepEqual(matin.entry.map((s) => s.title), matin.song.map((s) => s.title), 'entry, like Subsonic and Jellyfin');
            assert.equal(matin.entry[0].albumId, null, 'a playlist track has no album page');
            assert.deepEqual(matin.song.map((s) => s.title), ["Brume d'été", 'Coda', 'Nuit claire']);
            assert.equal(matin.song[1].coverArt.includes('/artworks/u'), true, 'no artwork: the uploader avatar');

            assert.equal(mock.counters.streams, 0, 'nothing is streamed while listing');
            const hls = await sc.resolveStream(likes.song[0].id);
            assert.equal(hls.format, 'hls_mp3_128');
            // The fake serves media from the API's own origin, so the token goes along;
            // the real CDN's signed URLs (another origin) get no header.
            assert.match(hls.headers.Authorization, /^OAuth /);
            const m3u8 = await (await fetch(hls.url)).text();
            assert.match(m3u8, /#EXTM3U[\s\S]*seg-0\.mp3[\s\S]*#EXT-X-ENDLIST/);
            const seg = Buffer.from(await (await fetch(new URL(m3u8.split('\n').find((l) => l.startsWith('seg-')), hls.url))).arrayBuffer());
            assert.equal(seg.subarray(0, 3).toString(), 'ID3', 'packed audio with its timestamp');
            assert.equal(seg[seg.indexOf(0xff, 10) + 1] & 0xfe, 0xfa, 'then MPEG audio frames');
            const preview = await sc.resolveStream(likes.song[2].id);
            assert.equal(preview.preview, true);
            await assert.rejects(sc.resolveStream(likes.song[3].id), /bloqué/);
            assert.equal(mock.counters.streams, 2, 'blocked tracks are refused before counting');

            const found = await sc.search('brume');
            assert.equal(found.songs.length, 1);
            assert.equal((await sc.search('soirée')).albums.length, 1);

            await sc.unstar('soundcloud:tracks:9001');
            assert.equal(mock.likes.has(9001), false);
            await sc.star('soundcloud:tracks:9001');
            assert.equal(mock.likes.has(9001), true);

            mock.expireAccessTokens();
            asked = 0;
            assert.equal((await sc.song('soundcloud:tracks:9006')).title, 'Coda');
            const t = await sc.song('soundcloud:tracks:9002');
            assert.equal(t.title, "Brume d'été");
            await sc.allAlbums();
            assert.ok(asked >= 2, 'a 401 asks for a fresh token once, then retries');
        } finally {
            await mock.close();
        }
    });

    await test("soundcloud: an uploader's page, its most played and its latest (Lucas, 30 oct.)", async () => {
        const catalog = demoSoundCloud({ seconds: 12, silent: true });
        const lum = catalog.users.find((u) => u.username === 'Lumière Test');
        catalog.tracks.push(
            { id: 9101, title: 'Tube', user: lum, seconds: 12, access: 'playable', plays: 5000, created_at: '2024/01/01 10:00:00 +0000' },
            { id: 9102, title: 'Tout neuf', user: lum, seconds: 12, access: 'playable', plays: 3, created_at: '2026/10/01 10:00:00 +0000' });
        const mock = createSoundCloudMock({ catalog });
        const { url } = await mock.listen(0);
        try {
            const tok = await directToken(url);
            const sc = createSoundCloud({ getToken: async () => ({ accessToken: tok.access_token, expiresAt: Date.now() + 3600e3, apiBase: url }) });
            const page = await sc.artistPage('https://soundcloud.com/lumi-re-test');
            assert.equal(page.name, 'Lumière Test');
            assert.equal(page.followers, lum.id * 10);
            assert.equal(page.top[0].title, 'Tube', 'the most played first');
            assert.equal(page.recent[0].title, 'Tout neuf', 'the latest first');
            assert.ok(page.top.every((s) => s.service === 'soundcloud' && s.uploader === 'Lumière Test'));
            await assert.rejects(() => sc.artistPage('https://soundcloud.com/personne'));

            // A set by its page (a pasted link, Lucas 4 nov.): its songs in order, not added to the account's lists.
            const set = catalog.playlists[0];
            const before = (await sc.playlists()).length;
            const owner = set.user.username.toLowerCase().replace(/[^a-z0-9]+/g, '-');
            const got = await sc.playlistByUrl(`https://m.soundcloud.com/${owner}/sets/${set.id}`);
            assert.equal(got.title, set.title);
            assert.deepEqual(got.entry.map((s) => s.id), set.tracks.map((id) => `soundcloud:tracks:${id}`));
            assert.equal((await sc.playlists()).length, before, 'not one of the account\'s playlists');
            await assert.rejects(() => sc.playlistByUrl(`https://soundcloud.com/${owner}/sets/0`));
        } finally { await mock.close(); }
    });

    await test('soundcloud in the library: link through the account, albums, placeholders, second device, unlink', async () => {
        const mock = createSoundCloudMock({ catalog: demoSoundCloud({ seconds: 12, silent: true }) });
        const { url } = await mock.listen(0);
        try {
            const api = fakeKaonaApi(url);
            let refuse = null; // the addresses refused
            let refusedWith = 429;
            const device = async (name) => {
                const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:' + name });
                const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl: (...a) => (refuse && refuse(String(a[0])) ? Promise.resolve({ ok: false, status: refusedWith, text: async () => '{}' }) : fetch(...a)) };
                const kaona = createKaonaClient({ db, baseUrl: 'http://kaona-api.test', fetchImpl: api.fetch });
                await kaona.load();
                await kaona.requestMagicLink('lucas@example.org');
                await kaona.verify({ email: 'lucas@example.org', code: '111111' });
                const library = createLibrary({ db, platform, kaona });
                await library.load();
                return { db, kaona, library };
            };
            const desk = await device('desk');
            await assert.rejects(desk.library.addSoundCloud(), /pas relié/);

            // « Connecter SoundCloud »: the page, the user's yes, the callback.
            const authorizeUrl = await desk.library.linkSoundCloud();
            const waiting = desk.library.waitForSoundCloud({ intervalMs: 20 });
            const yes = await fetch(authorizeUrl + '&approve=1', { redirect: 'manual' });
            assert.equal(yes.status, 302);
            await api.callback(yes.headers.get('location'));
            const server = await waiting;
            assert.equal(server.kind, 'soundcloud');
            assert.equal(server.username, 'lucas-demo');
            assert.equal(server.token, '');
            assert.equal(server.salt, '', 'no secret in the servers row');

            assert.equal(desk.library.albums().filter((a) => a.serverId === server.id).length, 0, 'nothing among the albums');
            for (let i = 0; i < 50 && !desk.library.serverPlaylists().length; i++) await new Promise((r) => setTimeout(r, 20));
            const lists = desk.library.serverPlaylists().filter((p) => p.serverId === server.id);
            assert.deepEqual(lists.map((p) => p.title), ['Likes SoundCloud', 'Matin', "Sélection d'un ami", 'Soirée'], 'the likes first, then by title');
            const likesAlbum = lists[0];
            assert.equal(likesAlbum.service, 'soundcloud');
            assert.match(likesAlbum.permalinkUrl, /\/likes$/);
            const tracks = await desk.library.serverPlaylistTracks(likesAlbum.id);
            assert.equal(tracks.length, 5);
            assert.ok(tracks.every((t) => desk.library.isLiked(t.id)), 'SoundCloud likes are hearts');
            const playable = desk.library.playerTrackSync(tracks[0].id);
            assert.equal(playable.streamUrl, STREAM_PREFIX + tracks[0].id, 'the player gets a placeholder');
            assert.equal(playable.service, 'soundcloud');
            assert.ok(playable.permalinkUrl && playable.uploader, 'what the attribution needs travels with the track');
            // A blocked track: listed, marked, refused with an explicit error, no /streams call.
            const blocked = desk.library.playerTrackSync(tracks[3].id);
            assert.equal(blocked.access, 'blocked');
            assert.match(blocked.unplayable, /Indisponible sur SoundCloud/);
            assert.ok(blocked.permalinkUrl, 'the page stays linked, for the attribution and a fallback');
            assert.equal(desk.library.unplayableReason(tracks[0].id), null);
            const streamsBefore = mock.counters.streams;
            // With the fallback on, a blocked track has no stream until a replacement
            // was searched for; its placeholder is still refused before SoundCloud.
            assert.equal(blocked.streamUrl, '', 'no stream before the fallback search');
            await assert.rejects(desk.library.resolveStream('kaona-stream:' + tracks[3].id), (e) => e.code === 'unplayable' && /Indisponible sur SoundCloud/.test(e.message));
            assert.equal(mock.counters.streams, streamsBefore, 'refused before asking SoundCloud');
            // A preview: the real length, not 30 s.
            assert.equal(desk.library.isPreviewOnly(tracks[2].id), true);
            assert.equal(tracks[2].durationMs, 12000);
            const stream = await desk.library.resolveStream(playable.streamUrl);
            assert.equal(stream.hls, true);
            assert.equal((await fetch(stream.url)).status, 200);

            // A heart taken back: unliked on SoundCloud too.
            assert.equal(desk.library.toggleLike(tracks[1].id), false);
            await new Promise((r) => setTimeout(r, 50));
            assert.equal(mock.likes.has(9002), false);
            // The copy kept on the device loses the song, not its dates: the likes are not due a whole read for that.
            const kept = await desk.db.settings.get('playlist:kept:' + likesAlbum.id, null);
            assert.equal(kept.entry.length, 4);
            assert.ok(kept.at > 0 && kept.wholeAt > 0, 'its dates stay');
            assert.equal((await desk.library.keptPlaylistTracks(likesAlbum.id)).fresh, true);

            // The playlists he likes refused, or failing: they stay listed, from the last list kept.
            const listed = () => desk.library.serverPlaylists().filter((p) => p.serverId === server.id).map((p) => p.title);
            const whole = listed();
            assert.ok(whole.includes("Sélection d'un ami"));
            const refresh = async () => { await desk.library.refreshServers(); for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 10)); };
            for (const [status, tries] of [[500, 2], [429, 1]]) {
                let refusals = 0;
                refusedWith = status;
                refuse = (href) => /\/me\/likes\/playlists/.test(href) && ++refusals;
                await refresh();
                assert.equal(refusals, tries, `HTTP ${status}: ${tries} try(ies)`);
                assert.deepEqual(listed(), whole, `HTTP ${status}`);
            }
            // A failure that passes: the second try has them.
            resetSoundcloudUsage();
            let once = 0;
            refusedWith = 500;
            refuse = (href) => /\/me\/likes\/playlists/.test(href) && ++once === 1;
            await refresh();
            assert.equal(once, 2);
            assert.deepEqual(listed(), whole);
            refuse = null;
            resetSoundcloudUsage();

            const src = Object.values(api.sources).find((s) => s.kind === 'soundcloud');
            assert.deepEqual(Object.keys(src).sort(), ['addedAt', 'id', 'kind', 'name', 'url', 'username'], 'the account source carries no secret');

            // Another device of the account: no SoundCloud page, no click either
            // (added at sign-in); « Ajouter ici » meanwhile gives the same source.
            const authsBefore = mock.calls.filter((c) => c.path === '/authorize').length;
            const phone = await device('phone');
            await phone.library.syncSources();
            assert.equal(phone.library.servers.filter((s) => s.kind === 'soundcloud').length, 1, 'there without a click');
            const offered = phone.library.accountSources.find((s) => s.kind === 'soundcloud');
            await phone.library.addFromAccount(offered);
            assert.equal(phone.library.servers.filter((s) => s.kind === 'soundcloud').length, 1);
            assert.equal(mock.calls.filter((c) => c.path === '/authorize').length, authsBefore);
            await phone.library.syncSources();
            assert.equal(phone.library.accountSources.find((s) => s.kind === 'soundcloud').local, true, 'same source id on both devices');

            // « Déconnecter »: gone from the account and from this device.
            await desk.library.unlinkSoundCloud();
            assert.equal(desk.library.soundcloudServer, null);
            assert.equal(api.link, null);
            assert.equal(Object.values(api.sources).some((s) => s.kind === 'soundcloud'), false);
            assert.equal(desk.library.serverPlaylists().filter((p) => p.serverId === server.id).length, 0);
        } finally {
            await mock.close();
        }
    });

    await test('web: a home-network server in https gets an explicit hint', async () => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:webhint' });
        const down = async () => { throw new TypeError('Failed to fetch'); };
        const platform = { kind: 'web', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl: down };
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        await assert.rejects(library.addServer({ url: 'https://192.0.2.10:8096', username: 'lucas', password: 'x' }), /réseau local[\s\S]*ts\.net/);
        await assert.rejects(library.addServer({ url: 'https://nas.example.org', username: 'lucas', password: 'x' }), /CORS[\s\S]*Tailscale/);
    });

    await test('stream element: placeholder resolved at play time, HLS through hls.js only without native HLS, errors', async () => {
        const resolved = [];
        const errors = [];
        let answer = { url: 'https://cdn.example/a.mp3', hls: false };
        const media = new FakeMedia();
        attachStreamElement(media, {
            resolve: async (p) => { resolved.push(p); await new Promise((r) => setTimeout(r, 10)); if (answer instanceof Error) throw answer; return answer; },
            onError: (e) => errors.push(e.message),
        });
        // A plain address goes straight through.
        media.src = 'https://music.example/x.flac';
        assert.equal(media._src, 'https://music.example/x.flac');
        assert.equal(resolved.length, 0);

        // A placeholder: the player sees it set, play() waits for the real URL.
        media.src = STREAM_PREFIX + 'sub:c1:soundcloud:tracks:1';
        assert.equal(media.getAttribute('src'), STREAM_PREFIX + 'sub:c1:soundcloud:tracks:1');
        assert.equal(media._src, '', 'what played before stops');
        media.load();
        await media.play();
        assert.equal(media.played, 0);
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(media._src, 'https://cdn.example/a.mp3');
        assert.equal(media.played, 1, 'play() is honoured once the URL is known');

        // Two quick changes: only the last one plays.
        answer = { url: 'https://cdn.example/b.mp3', hls: false };
        media.src = STREAM_PREFIX + 'one';
        answer = { url: 'https://cdn.example/c.mp3', hls: false };
        media.src = STREAM_PREFIX + 'two';
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(media._src, 'https://cdn.example/c.mp3');

        // HLS without native support: hls.js, loaded on demand, gets the URL.
        const made = [];
        class FakeHls {
            static isSupported() { return true; }
            static Events = { ERROR: 'hlsError' };
            constructor(cfg) { this.cfg = cfg; made.push(this); }
            on() {}
            loadSource(u) { this.source = u; }
            attachMedia(m) { this.media = m; m.src = 'blob:mse-1'; }
            destroy() { this.destroyed = true; }
        }
        const hlsMedia = new FakeMedia();
        let loads = 0;
        attachStreamElement(hlsMedia, { resolve: async () => ({ url: 'https://cdn.example/p.m3u8', hls: true }), loadHls: async () => { loads++; return { default: FakeHls }; } });
        hlsMedia.src = STREAM_PREFIX + 'h';
        hlsMedia.play();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(loads, 1);
        assert.equal(made[0].source, 'https://cdn.example/p.m3u8');
        assert.equal(made[0].cfg.enableWorker, false, 'no blob: worker');
        assert.equal(hlsMedia._src, 'blob:mse-1', 'hls.js may set its MediaSource URL');
        assert.equal(hlsMedia.__kaonaStream.usingHls, true);
        hlsMedia.src = 'https://music.example/y.mp3';
        assert.equal(made[0].destroyed, true, 'a new address destroys hls.js');
        assert.equal(hlsMedia._src, 'https://music.example/y.mp3');
        // The next song plays from Spotify or YouTube: its silent clock is a blob: too, and the stream before it
        // must stop (both were heard at once).
        hlsMedia.src = STREAM_PREFIX + 'h2';
        hlsMedia.play();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(hlsMedia.__kaonaStream.usingHls, true);
        hlsMedia.src = 'blob:clock';
        assert.equal(made[1].destroyed, true, 'a silent clock destroys hls.js');
        assert.equal(hlsMedia.__kaonaStream.usingHls, false);
        assert.deepEqual([hlsMedia._src, hlsMedia.src], ['blob:clock', 'blob:clock'], 'the player sees the clock, not the stream before it');

        // Native HLS (Safari, WKWebView): hls.js is never loaded.
        const safari = new FakeMedia();
        safari.canPlayType = () => 'maybe';
        let safariLoads = 0;
        attachStreamElement(safari, { resolve: async () => ({ url: 'https://cdn.example/p.m3u8', hls: true }), loadHls: async () => { safariLoads++; return { default: FakeHls }; }, probeNative: async () => true });
        safari.src = STREAM_PREFIX + 's';
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(safariLoads, 0);
        assert.equal(safari._src, 'https://cdn.example/p.m3u8');

        // A Chromium that answers "maybe" and then fails: the probe says no once,
        // and hls.js plays this track and the next ones.
        const chromium = new FakeMedia();
        chromium.canPlayType = () => 'maybe';
        let probes = 0;
        const before = made.length;
        attachStreamElement(chromium, { resolve: async (p) => ({ url: `https://cdn.example/${p.slice(-1)}.m3u8`, hls: true }), loadHls: async () => ({ default: FakeHls }), probeNative: async () => { probes++; return false; } });
        chromium.src = STREAM_PREFIX + '1';
        await new Promise((r) => setTimeout(r, 20));
        chromium.src = STREAM_PREFIX + '2';
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(probes, 1, 'probed once per session');
        assert.deepEqual(made.slice(before).map((x) => x.source), ['https://cdn.example/1.m3u8', 'https://cdn.example/2.m3u8']);
        assert.equal(chromium.__kaonaStream.nativeHls, false);

        // A refusal becomes the element's own error event.
        let fired = 0;
        media.addEventListener('error', () => fired++);
        answer = new Error('titre bloqué par SoundCloud (droits ou région)');
        media.src = STREAM_PREFIX + 'blocked';
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(fired, 1);
        assert.deepEqual(errors, ['titre bloqué par SoundCloud (droits ou région)']);
        assert.ok(media.getAttribute('src'), 'the player still sees an address, so it handles the error');
    });
}
