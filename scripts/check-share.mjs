// « Partager › Kaona » (src/app/share.js): what a shared link names
// (Spotify, YouTube, Apple Music, Deezer, SoundCloud, text), and the song
// found on the server (play, next, playlist) or not (search Kaona).
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { parseShared, splitTitle, createShare } from '../src/app/share.js';

export async function shareTests(test) {
    await test('share: links and text made into a song, found on the server or searched', async () => {
        assert.deepEqual(parseShared({ url: 'https://open.spotify.com/intl-fr/track/4uLU6hMCjMI75M1A2tKUQC?si=abc' }), { kind: 'spotify', id: '4uLU6hMCjMI75M1A2tKUQC', url: 'https://open.spotify.com/intl-fr/track/4uLU6hMCjMI75M1A2tKUQC?si=abc' });
        assert.equal(parseShared({ url: 'https://youtu.be/dQw4w9WgXcQ?si=x' }).id, 'dQw4w9WgXcQ');
        assert.equal(parseShared({ url: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=x' }).kind, 'youtube');
        assert.deepEqual(parseShared({ url: 'https://music.apple.com/fr/album/skin/1093351297?i=1093351305' }).id, '1093351305');
        assert.equal(parseShared({ url: 'https://www.deezer.com/fr/track/119606' }).id, '119606');
        assert.equal(parseShared({ text: 'Écoute ça https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC' }).kind, 'spotify', 'a link inside the text');
        assert.deepEqual(parseShared({ text: 'Flume - Never Be Like You' }), { kind: 'text', query: 'Flume - Never Be Like You' });
        assert.deepEqual(splitTitle('Flume - Never Be Like You (Official Video) feat. Kai'), { artist: 'Flume', title: 'Never Be Like You' });
        assert.deepEqual(splitTitle('Never Be Like You', 'Flume - Topic'), { artist: 'Flume', title: 'Never Be Like You' });

        const asked = [];
        const fetchImpl = async (url) => {
            asked.push(url);
            const json = (b) => ({ ok: true, json: async () => b });
            if (url.includes('youtube.com/oembed')) return json({ title: 'Flume - Never Be Like You ft. Kai (Official Video)', author_name: 'Flume' });
            if (url.includes('itunes.apple.com')) return json({ results: [{ trackName: 'Say It', artistName: 'Flume' }] });
            if (url.includes('api.deezer.com/track')) return json({ title: 'Lever', artist: { name: 'Lumière Test' } });
            if (url.includes('open.spotify.com/oembed')) return json({ title: 'One More Time' });
            return { ok: false, status: 404 };
        };
        const sheets = [];
        const went = [];
        const played = [];
        const own = { id: 'sub:jf:42', title: 'Never Be Like You', artist: 'Flume', cover: 'c', albumKey: null };
        const library = {
            spotifyServer: null,
            matchNamed: async (items) => items.map((it) => ({ item: it, track: /never be like you/i.test(it.title) ? own : null })),
            albumById: () => null,
        };
        const share = createShare({ library, fetchImpl, toast: () => {}, getPlayer: () => ({ playTracks: (ids) => played.push(ids), playNext() {}, addToQueue() {} }), go: (p) => went.push(p), openSheet: (s) => sheets.push(s), choosePlaylist: () => {} });

        assert.deepEqual(await share.describe(parseShared({ url: 'https://music.apple.com/fr/song/say-it/1093351305' })), { title: 'Say It', artist: 'Flume' });
        assert.deepEqual(await share.describe(parseShared({ url: 'https://www.deezer.com/track/1' })), { title: 'Lever', artist: 'Lumière Test' });
        assert.deepEqual(await share.describe(parseShared({ url: 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC' })), { title: 'One More Time', artist: '' }, 'Spotify without the account: its oEmbed');

        await share.handle({ url: 'https://youtu.be/dQw4w9WgXcQ' });
        const found = sheets.pop();
        assert.equal(found.title, 'Never Be Like You', 'found on the server');
        found.items.find((i) => i.label === 'Lire maintenant').onclick();
        assert.deepEqual(played.pop(), ['sub:jf:42']);

        await share.handle({ url: 'https://music.apple.com/fr/song/say-it/1093351305' });
        const missing = sheets.pop();
        assert.equal(missing.title, 'Pas sur ton serveur');
        missing.items[0].onclick();
        assert.equal(went.pop(), '/search?q=Flume%20Say%20It', 'search Kaona for it');
    });
}
