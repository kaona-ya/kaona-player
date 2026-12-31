// Kaona's journal on the device (src/app/journal.js): lines with their time,
// the last ones only, never a token or a password. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { note, journalText, journalLines, scrub, installJournal } from '../src/app/journal.js';

export async function journalTests(test) {
    await test('journal: secrets blotted out, last lines kept, as text to copy', async () => {
        assert.equal(scrub('https://jellyfin.home.example/Audio/1/universal?UserId=u&api_key=abc123&MaxStreamingBitrate=320000'), 'https://jellyfin.home.example/Audio/1/universal?UserId=u&api_key=•••&MaxStreamingBitrate=320000');
        assert.equal(scrub('https://jellyfin.home.example/Audio/1/universal?UserId=u&ApiKey=abc123&MaxStreamingBitrate=320000'), 'https://jellyfin.home.example/Audio/1/universal?UserId=u&ApiKey=•••&MaxStreamingBitrate=320000', 'Jellyfin 10.11+');
        assert.equal(scrub('/rest/stream?u=lucas&t=deadbeef&s=salt99&id=5'), '/rest/stream?u=lucas&t=•••&s=•••&id=5');
        assert.equal(scrub('Authorization: OAuth 2-123456-abcdefgh'), 'Authorization: OAuth •••');
        assert.equal(scrub('lecture : 12 titres (t=3 ici)'), 'lecture : 12 titres (t=3 ici)', 'a plain « t=3 » stays');
        // Jellyfin's header, JSON, header lines, Plex, an address's user:password@.
        assert.equal(scrub('Authorization: MediaBrowser Client="Kaona", Token="0123abcd"'), 'Authorization: MediaBrowser Client="Kaona", Token="•••"');
        assert.equal(scrub('{"token":"abc","name":"x","accessToken": "def","salt":"s1"}'), '{"token":"•••","name":"x","accessToken": "•••","salt":"•••"}');
        assert.equal(scrub('X-Emby-Token: abcdef0123 sent'), 'X-Emby-Token: ••• sent');
        assert.equal(scrub('https://plex.local/library?X-Plex-Token=zzz&x=1'), 'https://plex.local/library?X-Plex-Token=•••&x=1');
        assert.equal(scrub('fetch http://lucas:hunter2@nas.local:4533/rest/ping'), 'fetch http://•••@nas.local:4533/rest/ping');
        assert.equal(scrub('ApiKey="k1"'), 'ApiKey="•••"');
        note('kaona', 'audio natif : erreur sur', 'https://x/y?token=secret');
        assert.match(journalLines().at(-1), /^\d\d:\d\d:\d\d\.\d{3} kaona audio natif : erreur sur https:\/\/x\/y$/);
        note('kaona', new Error('refusé : https://music.example.com/a?u=alice&jwt=invented'), 'X-Emby-Token: invented');
        assert.match(journalLines().at(-1), /kaona Error: refusé : https:\/\/music\.example\.com\/a X-Emby-Token: •••$/);
        for (let i = 0; i < 600; i++) note('kaona', 'ligne ' + i);
        assert.equal(journalLines().length, 500);
        assert.match(journalLines().at(-1), /ligne 599$/);
        // The page's warnings go in too, still shown in the console.
        const shown = [];
        const fake = { console: { warn: (...a) => shown.push(a.join(' ')), error: () => {} } };
        installJournal(fake);
        fake.console.warn('[offline]', new Error('le serveur répond 500'));
        assert.equal(shown.length, 1);
        assert.match(journalLines().at(-1), /avert\. \[offline\] Error: le serveur répond 500$/);
        const text = journalText({ version: '0.2.11', plateforme: 'tauri · mobile · android', vide: '' });
        assert.match(text, /^Journal de Kaolu Player\nversion : 0\.2\.11\nplateforme : tauri · mobile · android\ncopié le /);
        assert.doesNotMatch(text, /vide :/);
    });
}
