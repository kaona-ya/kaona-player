// Découvrir with his Last.fm friends as neighbours (kaona-api computes them,
// /v1/lastfm/neighbours), alone or joined to ListenBrainz's similar users.
// Run by scripts/check.mjs; no network (a fake ListenBrainz).

import assert from 'node:assert/strict';

const friendsOf = {
    user: 'ecoute-test',
    neighbours: [{ user_name: 'amie', similarity: 0.5 }],
    songs: { amie: [
        { track_name: 'A Moment Apart', artist_name: 'Odesza', listen_count: 50 },
        { track_name: 'Never Be Like You', artist_name: 'Flume', listen_count: 40 },
    ] },
};

export async function discoverFriendsTests(test) {
    const { fetchDiscover } = await import('../src/app/discover.js');

    await test('discover: his Last.fm friends alone are neighbours, without asking ListenBrainz', async () => {
        const fetchImpl = async () => { throw new Error('ListenBrainz asked without a name'); };
        const d = await fetchDiscover('', { fetchImpl, localPlays: [{ artist: 'Flume', title: 'Never Be Like You' }], lastfm: friendsOf });
        assert.deepEqual(d.neighbours, [{ user_name: 'lastfm:amie', label: 'amie', similarity: 0.5, source: 'lastfm' }]);
        assert.deepEqual(d.songs.map((s) => [s.artist, s.title]), [['Odesza', 'A Moment Apart']], 'a song he already played is left out');
        assert.deepEqual(d.songs[0].by, ['amie'], 'shown by the friend’s name, not the key');
        assert.equal(d.songs[0].newArtist, true);
    });

    await test('discover: ListenBrainz neighbours and Last.fm friends together, a same name kept apart', async () => {
        const lb = {
            '/user/me/similar-users': { payload: [{ user_name: 'amie', similarity: 0.8 }] },
            '/stats/user/amie/recordings': { payload: { recordings: [{ track_name: 'Loud Places', artist_name: 'Jamie xx', listen_count: 30 }] } },
        };
        const fetchImpl = async (url) => {
            const path = new URL(url).pathname.replace(/^\/1/, '');
            const body = lb[path];
            return body ? { ok: true, status: 200, json: async () => body } : { ok: true, status: 204, json: async () => null };
        };
        const d = await fetchDiscover('me', { fetchImpl, lastfm: friendsOf });
        assert.deepEqual(d.neighbours.map((n) => [n.user_name, n.source]), [['amie', 'listenbrainz'], ['lastfm:amie', 'lastfm']], 'a ListenBrainz « amie » and a Last.fm « amie » are two neighbours');
        const titles = d.songs.map((s) => s.title).sort();
        assert.deepEqual(titles, ['A Moment Apart', 'Loud Places', 'Never Be Like You']);
        // Without friends (an older kaona-api): ListenBrainz alone, as before.
        const alone = await fetchDiscover('me', { fetchImpl, lastfm: null });
        assert.deepEqual(alone.neighbours.map((n) => n.user_name), ['amie']);
    });
}
