// Tests for lyrics timing offset, LRC export formatting and per-track custom lyrics storage.
import assert from 'node:assert/strict';
import {
    parseLrc,
    applyLyricsOffset,
    formatLrcTimestamp,
    formatLrc,
    createLyricsPrefs,
    bestHit,
} from '../src/sources/lyrics.js';

const memoryStorage = () => {
    const m = new Map();
    return {
        getItem: (k) => (m.has(k) ? m.get(k) : null),
        setItem: (k, v) => m.set(k, String(v)),
        removeItem: (k) => m.delete(k),
    };
};

export async function lyricsToolsTests(test) {
    await test('lyrics: the search keeps the version of the same length, synced first', () => {
        const list = [{ id: 1, duration: 250, syncedLyrics: 'a' }, { id: 2, duration: 201, plainLyrics: 'p' }, { id: 3, duration: 200.4, syncedLyrics: 'b' }];
        assert.equal(bestHit(list, 200).id, 3);
        assert.equal(bestHit([{ id: 4, duration: 199 }, { id: 5, duration: 300, syncedLyrics: 's' }], 200).id, 4);
        assert.equal(bestHit(list, 0).id, 1);
        assert.equal(bestHit([], 200), null);
    });
    await test('lyrics tools: applyLyricsOffset shifts timestamps and clamps at 0', () => {
        const synced = [
            { t: 0.3, text: 'Intro' },
            { t: 12.5, text: 'First verse' },
            { t: 65.25, text: 'Chorus' },
        ];
        const advanced = applyLyricsOffset(synced, -0.5);
        assert.deepEqual(advanced, [
            { t: 0, text: 'Intro' },
            { t: 12, text: 'First verse' },
            { t: 64.75, text: 'Chorus' },
        ]);
        const delayed = applyLyricsOffset(synced, 1.2);
        assert.deepEqual(delayed, [
            { t: 1.5, text: 'Intro' },
            { t: 13.7, text: 'First verse' },
            { t: 66.45, text: 'Chorus' },
        ]);
        assert.equal(applyLyricsOffset(null, 1), null);
    });

    await test('lyrics tools: formatLrcTimestamp and formatLrc round-trip with parseLrc', () => {
        assert.equal(formatLrcTimestamp(0), '[00:00.00]');
        assert.equal(formatLrcTimestamp(65.25), '[01:05.25]');
        const synced = [
            { t: 12.5, text: 'Around the world' },
            { t: 75.04, text: 'Around the world again' },
        ];
        const lrc = formatLrc(synced, {
            title: 'Around the World',
            artist: 'Daft Punk',
            album: 'Homework',
            offsetSec: 0.5,
        });
        assert.match(lrc, /^\[ti:Around the World\]/m);
        assert.match(lrc, /^\[ar:Daft Punk\]/m);
        assert.match(lrc, /^\[al:Homework\]/m);
        assert.match(lrc, /^\[00:13\.00\] Around the world$/m);
        assert.match(lrc, /^\[01:15\.54\] Around the world again$/m);
        const reparsed = parseLrc(lrc);
        assert.deepEqual(reparsed, [
            { t: 13, text: 'Around the world' },
            { t: 75.54, text: 'Around the world again' },
        ]);
    });

    await test('lyrics tools: createLyricsPrefs stores per-track offsets and custom lyrics', () => {
        const prefs = createLyricsPrefs(memoryStorage());
        assert.equal(prefs.getOffset('t1'), 0);
        assert.equal(prefs.shiftOffset('t1', -0.5), -0.5);
        assert.equal(prefs.shiftOffset('t1', -0.5), -1);
        assert.equal(prefs.getOffset('t1'), -1);
        assert.equal(prefs.setOffset('t1', 0), 0);
        assert.equal(prefs.getOffset('t1'), 0);

        assert.equal(prefs.getCustom('t1'), null);
        const saved = prefs.setCustom('t1', '[00:05.00] Ligne un\n[00:10.00] Ligne deux');
        assert.equal(saved.source, 'Personnalisées');
        assert.equal(saved.synced.length, 2);
        assert.equal(prefs.getCustom('t1').synced[0].text, 'Ligne un');
        assert.equal(prefs.setCustom('t1', '   '), null);
        assert.equal(saved.saved, true);
        const full = createLyricsPrefs({ getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } });
        assert.equal(full.setCustom('t1', 'Ligne un').saved, false, 'no room left: said, not « enregistrées »');
        assert.equal(prefs.getCustom('t1'), null);
    });
}
