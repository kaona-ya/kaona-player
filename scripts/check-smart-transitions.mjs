// Smart transitions (Lucas, 7 Nov.): never a
// crossfade between consecutive tracks of an album (src/app/crossfade.js
// isConsecutiveAlbumTransition; the iPhone's engine has the same rule,
// KaonaAudio.swift albumNeighbours, fed by src/app/native-queue.js).
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { isConsecutiveAlbumTransition as inAlbum } from '../src/app/crossfade.js';

export async function smartTransitionsTests(test) {
    await test('smart transitions: no crossfade inside an album, one between albums', () => {
        const a = (n, d = 1, x = {}) => ({ albumKey: 'jf:alb1', album: 'Discovery', albumArtist: 'Daft Punk', artist: 'Daft Punk', trackNo: n, discNo: d, ...x });
        assert.equal(inAlbum(a(1), a(2)), true, 'next track of the album');
        assert.equal(inAlbum(a(2), a(1)), false, 'backwards is not the album order');
        assert.equal(inAlbum(a(1), a(3)), false, 'a track skipped');
        assert.equal(inAlbum(a(12, 1), a(1, 2)), true, 'track 1 of the next disc');
        assert.equal(inAlbum(a(12, 1), a(2, 2)), false, 'not the next disc’s first');
        assert.equal(inAlbum(a(1), a(2), { shuffle: true }), false, 'shuffled: it may crossfade');
        assert.equal(inAlbum(a(1), a(2, 1, { albumKey: 'jf:alb2' })), false, 'another album key');
        assert.equal(inAlbum(a(1), a(2, 1, { albumKey: 'JF:ALB1 ' })), true, 'keys compared without case nor spaces');
        // No key: the album's title and artist.
        const n = (t, x = {}) => ({ album: 'Kind of Blue', albumArtist: 'Miles Davis', trackNo: t, ...x });
        assert.equal(inAlbum(n(1), n(2)), true, 'same title and album artist');
        assert.equal(inAlbum(n(1), n(2, { album: 'kind of blue ' })), true, 'title without case');
        assert.equal(inAlbum(n(1), n(2, { albumArtist: 'Bill Evans' })), false, 'same title, another artist');
        assert.equal(inAlbum({ album: 'Live', artist: 'X', trackNo: 1 }, { album: 'Live', artist: 'X', trackNo: 2 }), true, 'the artist when no album artist');
        assert.equal(inAlbum({ album: 'Greatest Hits', albumArtist: 'A', trackNo: 1 }, { album: 'Greatest Hits', albumArtist: 'B', trackNo: 2 }), false);
        // Numbers: strings too; none on both, the same album is enough; one only, not sure: a crossfade.
        assert.equal(inAlbum(n('3'), n('4')), true, 'numbers as strings');
        assert.equal(inAlbum(n(0), n(null)), true, 'no numbers: same album');
        assert.equal(inAlbum(n(3), n(null)), false, 'a number on one only');
        assert.equal(inAlbum({ trackNo: 1 }, { trackNo: 2 }), false, 'no album known');
        assert.equal(inAlbum(null, a(2)), false);
        assert.equal(inAlbum({ album: '', trackNo: 1 }, { album: '', trackNo: 2 }), false, 'empty titles are not an album');
    });

    await test('smart transitions: the engine is told the rule and where each song sits', async () => {
        const hadWindow = 'window' in globalThis;
        if (!hadWindow) globalThis.window = globalThis;
        try {
            const { createCrossfade } = await import('../src/app/crossfade.js');
            const sent = [];
            const cf = createCrossfade({ bus: {}, native: (cmd, a) => sent.push([cmd, a]), AudioClass: null });
            cf.attach({ _audio: { __native: true } });
            cf.configure(6, { smart: true });
            assert.deepEqual(sent.at(-1), ['crossfade', { seconds: 6, smart: true }]);
            cf.setSmart(false);
            assert.deepEqual(sent.at(-1), ['crossfade', { seconds: 6, smart: false }]);

            const { createNativeQueue } = await import('../src/app/native-queue.js');
            const q = [];
            const el = { __native: true, src: 'https://nas.example/a' };
            const tracks = {
                a: { title: 'A', album: 'Discovery', albumKey: 'alb1', albumArtist: 'Daft Punk', trackNo: 1, discNo: 1, streamUrl: 'https://nas.example/a' },
                b: { title: 'B', album: 'Discovery', albumKey: 'alb1', albumArtist: 'Daft Punk', trackNo: '2', streamUrl: 'https://nas.example/b' },
            };
            let shuffle = false;
            const listeners = [];
            const player = { _audio: el, state: () => ({ track: 'a', shuffle }), queue: () => ({ queue: ['b'] }), on: (f) => listeners.push(f), next() {} };
            const nq = createNativeQueue({ library: { playerTrackSync: (id) => tracks[id] || null }, getPlayer: () => player, send: (c, x) => q.push([c, x]) });
            nq.push();
            const m = q.filter(([c]) => c === 'queue').at(-1)[1];
            assert.deepEqual([m.current.albumKey, m.current.trackNo, m.current.discNo, m.items[0].albumKey, m.items[0].trackNo, m.items[0].discNo, m.items[0].albumArtist], ['alb1', 1, 1, 'alb1', 2, 0, 'Daft Punk']);
            assert.equal(m.shuffle, false);
            shuffle = true;
            nq.push();
            assert.equal(q.filter(([c]) => c === 'queue').at(-1)[1].shuffle, true, 'shuffle on: the list goes again, marked');
        } finally {
            if (!hadWindow) delete globalThis.window;
        }
    });
}
