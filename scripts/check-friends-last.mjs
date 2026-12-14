// The last song known of each Last.fm friend (src/app/friends-last.js: Last.fm silent, the
// friends' panel listed names with empty rows). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { withKnownTracks, FRIENDS_LAST_MAX_AGE_MS } from '../src/app/friends-last.js';

const MIN = 60000;

export async function friendsLastTests(test) {
    const now = Date.UTC(2026, 10, 26, 9);
    const song = (title, at, live = false) => ({ title, artist: 'Odesza', album: 'A Moment Apart', cover: 'c.jpg', at, live });

    await test('friends last: an answer with songs is kept as it is, and remembered', () => {
        const friends = [{ name: 'Ambre', track: song('Line Of Sight', now - 5 * MIN) }, { name: 'nuage_77', track: song('Loyal', now, true) }];
        const r = withKnownTracks(friends, null, { now });
        assert.deepEqual(r.friends, friends);
        assert.equal(r.kept.ambre.title, 'Line Of Sight');
        assert.equal(r.kept.nuage_77.at, now, 'a song playing now: kept with the time it was seen');
        assert.equal('live' in r.kept.ambre, false);
    });

    await test('friends last: Last.fm silent, each friend shows his last song known, never « en cours »', () => {
        const kept = withKnownTracks([{ name: 'Ambre', track: song('Line Of Sight', now - 5 * MIN) }, { name: 'nuage_77', track: song('Loyal', now - MIN, true) }], null, { now: now - MIN }).kept;
        const r = withKnownTracks([{ name: 'ambre', track: null }, { name: 'nuage_77', track: null }, { name: 'iris', track: null }], kept, { now });
        assert.equal(r.friends[0].track.title, 'Line Of Sight', 'the name in another case is the same friend');
        assert.equal(r.friends[0].track.at, now - 5 * MIN);
        assert.equal(r.friends[1].track.live, false);
        assert.equal(r.friends[1].track.stale, true);
        assert.equal(r.friends[2].track, null, 'nothing known: no song');
        assert.deepEqual(Object.keys(r.kept).sort(), ['ambre', 'nuage_77'], 'what was kept stays kept');
    });

    await test('friends last: a song the server kept (stale) is shown, a newer one replaces the kept one', () => {
        const kept = { ambre: { title: 'Old', artist: 'A', album: '', cover: '', at: now - 60 * MIN } };
        const stale = withKnownTracks([{ name: 'Ambre', track: { ...song('Server kept', now - 30 * MIN), stale: true } }], kept, { now });
        assert.equal(stale.friends[0].track.title, 'Server kept');
        assert.equal(stale.kept.ambre.title, 'Old', 'the server\'s stale song is not taken for a new one');
        const fresh = withKnownTracks([{ name: 'Ambre', track: song('New', now - MIN) }], kept, { now });
        assert.equal(fresh.kept.ambre.title, 'New');
    });

    await test('friends last: too old or broken kept songs are dropped', () => {
        const kept = { old: { title: 'X', at: now - FRIENDS_LAST_MAX_AGE_MS - 1 }, bad: { at: now }, list: [1], ok: { title: 'Y', at: now - MIN } };
        const r = withKnownTracks([{ name: 'old', track: null }, { name: 'ok', track: null }], kept, { now });
        assert.equal(r.friends[0].track, null);
        assert.equal(r.friends[1].track.title, 'Y');
        assert.deepEqual(Object.keys(r.kept), ['ok']);
        for (const k of [null, undefined, 'x', [], 3]) assert.deepEqual(withKnownTracks([{ name: 'a', track: null }], k, { now }).friends, [{ name: 'a', track: null }]);
        assert.deepEqual(withKnownTracks(null, null, { now }).friends, []);
    });
}
