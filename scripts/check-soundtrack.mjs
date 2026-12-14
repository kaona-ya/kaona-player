// A film's soundtrack (soundtrack.js): which album is it, which is only an album of the same name.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { soundtrackQueries, soundtrackScore, pickSoundtracks, soundtrackTracks } from '../src/app/soundtrack.js';

export async function soundtrackTests(test) {
    await test('soundtrack: an album that says it is the film’s music, not one that only has its name', () => {
        const film = { title: 'Drive', year: 2011 };
        assert.ok(soundtrackScore({ title: 'Drive (Original Motion Picture Soundtrack)', year: 2011 }, film) > 0);
        assert.ok(soundtrackScore({ title: 'Drive', year: 2011, genres: ['Soundtrack'] }, film) > 0, 'its genre says so');
        assert.ok(soundtrackScore({ title: 'Drive', year: 2011 }, film) > 0, 'the exact title, the film’s year');
        assert.equal(soundtrackScore({ title: 'Drive', year: 1984 }, film), 0, 'an album of that name from another time');
        assert.equal(soundtrackScore({ title: 'Overdrive Soundtrack', year: 2011 }, film), 0, 'the title as a whole word');
        assert.equal(soundtrackScore({ title: 'Night Call', year: 2011 }, film), 0);
        assert.ok(soundtrackScore({ title: 'Amélie – Bande originale du film', year: 2001 }, { title: 'Amelie', year: 2001 }) > 0, 'accents and French words');
        assert.deepEqual(soundtrackQueries(' Dune '), ['Dune soundtrack', 'Dune bande originale', 'Dune']);
        assert.deepEqual(soundtrackQueries(''), []);
    });

    await test('soundtrack: the likeliest album first, songs kept by their album', () => {
        const film = { title: 'Dune', year: 2021 };
        const albums = [
            { id: 'a', title: 'Dune', year: 1984, genres: ['Soundtrack'] },
            { id: 'b', title: 'Dune (Original Motion Picture Soundtrack)', year: 2021 },
            { id: 'c', title: 'Sand Dunes', year: 2021 },
            { id: 'b', title: 'Dune (Original Motion Picture Soundtrack)', year: 2021 },
        ];
        assert.deepEqual(pickSoundtracks(albums, film).map((a) => a.id), ['b', 'a'], 'the film’s year first, none twice, « Dunes » is not « Dune »');
        const tracks = [
            { id: 1, album: 'Dune (Original Motion Picture Soundtrack)', year: 2021 },
            { id: 2, album: 'Greatest Hits' },
            { id: 3, album: 'The Dune Sketchbook (Music from the Soundtrack)', year: 2021 },
        ];
        assert.deepEqual(soundtrackTracks(tracks, film).map((t) => t.id), [1, 3]);
        assert.deepEqual(pickSoundtracks(null, film), []);
    });
}
