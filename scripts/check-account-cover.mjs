// A cover address that leaves the device (src/app/share-card.js accountCover, publicCover): a Subsonic cover
// address carries the user, the salted token and its salt, a Plex one its token. None of them may reach the
// account: what plays now (resume.js), Home's « récents » (recent-contexts.js), the mix pool
// (prepared-mixes.js), a playlist's snapshot (library.js), nor other people (the profile's favourite albums).
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { accountCover, publicCover } from '../src/app/share-card.js';
import { createRecentContexts } from '../src/app/recent-contexts.js';
import { createResume } from '../src/app/resume.js';
import { slimSnapshot } from '../src/app/prepared-mixes.js';
import { safePhotoUrl } from '../src/app/account-prefs.js';
import { publicCover as discordCover } from '../src/app/discord.js';
import { publicSource, withoutUserinfo } from '../src/kaona-client/index.js';

// Made-up addresses, as each kind of server writes them (subsonic.js, plex.js, jellyfin.js coverUrl).
const SUBSONIC = 'https://nd.example.org/rest/getCoverArt?u=lucas&t=0123456789abcdef&s=c0ffee&v=1.16.1&c=kaona&f=json&id=al-1&size=600';
const SUBSONIC_PLAIN = 'http://192.0.2.10:4533/rest/getCoverArt?u=lucas&p=enc%3A6c75636173&id=al-1';
const PLEX = 'https://plex.example.org:32400/photo/:/transcode?width=600&height=600&minSize=1&url=%2Flibrary%2Fmetadata%2F12%2Fthumb&X-Plex-Token=abcDEF123&X-Plex-Client-Identifier=k';
const JELLYFIN = 'https://jf.example.org/Items/0a1b2c/Images/Primary?maxWidth=600&quality=90&tag=abc';
const JELLYFIN_LAN = 'http://192.0.2.10:8096/Items/0a1b2c/Images/Primary?maxWidth=600&quality=90';
const DEEZER = 'https://e-cdns-images.dzcdn.net/images/cover/a/500x500.jpg';
const CREDENTIALS = /[?&](u|t|s|p|token|api_key|apikey|x-plex-token|x-emby-token|access_token)=/i;

function memDb(initial = {}) {
    const store = new Map(Object.entries(initial));
    return { store, settings: { get: async (k, d) => (store.has(k) ? structuredClone(store.get(k)) : d), set: async (k, v) => { store.set(k, structuredClone(v)); } } };
}

export async function accountCoverTests(test) {
    await test('covers: an address with a server’s credentials never passes, a Jellyfin or a public one does', () => {
        for (const bad of [SUBSONIC, SUBSONIC_PLAIN, PLEX,
            'https://lucas:secret@nd.example.org/cover.jpg', 'https://jf.example.org/Items/1/Images/Primary?api_key=x', 'https://jf.example.org/Items/1/Images/Primary?ApiKey=x',
            'https://emby.example.org/Items/1/Images/Primary?X-Emby-Token=x', 'https://x.example.org/a.jpg?access_token=x',
            'asset://localhost/C%3A/Musique/cover.jpg', 'file:///C:/Musique/cover.jpg', 'http://asset.localhost/C%3A/Musique/cover.jpg',
            'http://kaonaproxy.localhost/?u=https%3A%2F%2Fnd.example.org%2Fcover.jpg', 'http://127.0.0.1:51234/0123abcd/f/home/me/cover.jpg', 'http://localhost:8096/Items/1/Images/Primary', 'blob:abc', 'data:image/png;base64,AAAA', 'kaona-stream:1', '', null, undefined, 42]) {
            assert.equal(accountCover(bad), '', String(bad));
        }
        assert.equal(accountCover(JELLYFIN), JELLYFIN, 'a Jellyfin cover has no token in its address');
        assert.equal(accountCover(JELLYFIN_LAN), JELLYFIN_LAN, 'at home too');
        assert.equal(accountCover(DEEZER), DEEZER);
        // What other people see is stricter: public catalogues only, never one of his servers.
        for (const bad of [SUBSONIC, PLEX, JELLYFIN, JELLYFIN_LAN]) assert.equal(publicCover(bad), '', bad);
        assert.equal(publicCover(DEEZER), DEEZER);
        // An artist's photo chosen by hand (the synced `artists:photo`, account-prefs.js) follows the same rule.
        for (const bad of [SUBSONIC, SUBSONIC_PLAIN, PLEX, 'http://asset.localhost/C%3A/a.jpg']) assert.equal(safePhotoUrl(bad), false, bad);
        assert.equal(safePhotoUrl(JELLYFIN), true);
    });

    await test('covers: Home’s « récents » keeps no credentials, cleans what was kept and what another device sent', async () => {
        const library = {
            portableRef: (id) => (String(id).startsWith('sub:s1:') ? 'src:nd:' + String(id).slice(7) : null),
            idFromRef: (ref) => (String(ref).startsWith('src:nd:') ? 'sub:s1:' + String(ref).slice(7) : null),
            albumById: (id) => (id === 'sub:s1:al1' ? { id, title: 'Souvlaki', artist: 'Slowdive', cover: SUBSONIC } : id === 'sub:s1:al2' ? { id, title: 'Pygmalion', artist: 'Slowdive', cover: JELLYFIN } : null),
            playlistById: () => null,
            serverPlaylistById: (id) => (id === 'sub:s1:pl1' ? { id, title: 'shoegaze', cover: PLEX } : null),
        };
        // Kept by a version before the fix: an album with a Subsonic address, a song with a Plex one.
        const old = [
            { kind: 'album', ref: 'src:nd:old', title: 'Ancien', sub: 'X', cover: SUBSONIC, at: 1 },
            { kind: 'track', ref: 'src:nd:t0', title: 'Avant', sub: 'X', cover: PLEX, at: 2 },
            { kind: 'album', ref: 'src:nd:jf', title: 'Jellyfin', sub: 'X', cover: JELLYFIN, at: 3 },
        ];
        const db = memDb({ 'home:recent': old });
        const recent = createRecentContexts({ library, db });
        assert.equal(await recent.cleaned, true, 'written back clean at start');
        assert.deepEqual(db.store.get('home:recent').map((e) => e.cover), ['', '', JELLYFIN]);

        const state = (track, key, cover) => ({ track, playing: true, ctx: { key, title: 'x' }, trackData: { title: 'Alison', artist: 'Slowdive', cover } });
        await recent.note(state('sub:s1:t1', 'album:sub:s1:al1', SUBSONIC));
        await recent.note(state('sub:s1:t2', 'playlist:sub:s1:pl1', PLEX));
        await recent.note(state('sub:s1:t3', 'search', SUBSONIC_PLAIN));
        await recent.note(state('sub:s1:t4', 'album:sub:s1:al2', JELLYFIN));
        const stored = db.store.get('home:recent');
        assert.equal(stored.length, 7);
        assert.ok(!CREDENTIALS.test(JSON.stringify(stored)), 'nothing of a server’s credentials in what the settings’ sync sends');
        assert.equal(stored[0].cover, JELLYFIN, 'a cover without credentials stays');
        assert.deepEqual(stored.slice(1, 4).map((e) => [e.kind, e.cover]), [['track', ''], ['server-playlist', ''], ['album', '']]);

        // Another device, not updated yet, sends its own through the account: read clean, written clean.
        db.store.set('home:recent', [{ kind: 'album', ref: 'src:nd:al1', title: 'Souvlaki', sub: 'Slowdive', cover: SUBSONIC, at: 9 }, ...stored]);
        assert.equal((await recent.list())[0].cover, '');
        await recent.note(state('sub:s1:t5', 'search', ''));
        assert.ok(!CREDENTIALS.test(JSON.stringify(db.store.get('home:recent'))));
        assert.equal(await createRecentContexts({ library, db }).cleaned, false, 'nothing to clean the second time');
    });

    await test('covers: what plays now and the mix pool go to the account without a server’s credentials', async () => {
        const tracks = { 'sub:s1:t1': SUBSONIC, 'sub:s1:t2': PLEX, 'sub:s1:t3': JELLYFIN, 'sub:s1:t4': JELLYFIN_LAN, 'sub:s1:t5': SUBSONIC_PLAIN };
        const sent = [];
        for (const [id, cover] of Object.entries(tracks)) {
            const player = {
                state: () => ({ track: id, playing: true, duration: 200, time: 3, trackData: { title: 'Alison', artist: 'Slowdive', album: 'Souvlaki', cover } }),
                queue: () => ({ queue: [], next: [] }),
                time: () => 3,
            };
            const resume = createResume({
                getPlayer: () => player,
                library: { deviceId: 'd1', portableRef: (x) => 'src:nd:' + String(x).slice(7) },
                kaona: { isSignedIn: () => true, putNow: async (body) => { sent.push(body); } },
                deviceName: 'PC', toast: () => {}, go: () => {},
            });
            await resume.onPlayerChange();
        }
        assert.equal(sent.length, 5);
        assert.ok(!CREDENTIALS.test(JSON.stringify(sent)), 'PUT /v1/me/now');
        assert.deepEqual(sent.map((b) => b.track.cover), ['', '', JELLYFIN, JELLYFIN_LAN, '']);
        assert.equal(sent[0].track.ref, 'src:nd:t1', 'the other device finds the cover by the reference');

        const snap = slimSnapshot({ id: 'sub:s1:t1', title: 'Alison', artist: 'Slowdive', cover: SUBSONIC, permalinkUrl: 'https://soundcloud.com/a/b', other: PLEX, duration: 200 });
        assert.deepEqual(snap, { id: 'sub:s1:t1', title: 'Alison', artist: 'Slowdive', permalinkUrl: 'https://soundcloud.com/a/b', duration: 200 });
        assert.equal(slimSnapshot({ title: 'x', cover: JELLYFIN }).cover, JELLYFIN);
    });

    // What Discord fetches, and what a synced source carries.
    await test('discord cover: public catalogues by name, never a key in the address; a source without user:password@', () => {
        assert.equal(discordCover(DEEZER), DEEZER);
        assert.equal(discordCover('https://lastfm.freetls.fastly.net/i/u/300x300/a.png'), 'https://lastfm.freetls.fastly.net/i/u/300x300/a.png');
        assert.equal(discordCover('https://lh3.googleusercontent.com/abc=w544'), 'https://lh3.googleusercontent.com/abc=w544');
        for (const bad of ['https://evil.global.ssl.fastly.net/track.png', 'https://storage.googleusercontent.com/x/y.png',
            'https://i.scdn.co/image/ab67?token=x', 'https://e-cdns-images.dzcdn.net/a.jpg?api_key=k', 'https://u:p@i.scdn.co/image/ab67',
            'http://i.scdn.co/image/ab67', SUBSONIC, JELLYFIN]) assert.equal(discordCover(bad), null, bad);
        assert.deepEqual(publicSource({ id: 's1', kind: 'subsonic', name: 'NAS', url: 'http://lucas:hunter2@nas.local:4533/', username: 'lucas', token: 't', salt: 's' }),
            { id: 's1', kind: 'subsonic', name: 'NAS', url: 'http://nas.local:4533/', username: 'lucas' });
        assert.equal(publicSource({ url: 'https://jf.example.org/' }).url, 'https://jf.example.org/', 'an ordinary address is left as it is');
        assert.equal(withoutUserinfo('pas une adresse'), 'pas une adresse');
    });
}
