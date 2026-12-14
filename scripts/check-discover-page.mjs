// Découvrir v2 (src/app/discover-entry.js, for discover-page.js): a seed's page from a wave of the
// sources — his copy, SoundCloud's track or the ghost of each name, the deep
// sample, what was shown three days or played left out a while.

import assert from 'node:assert/strict';
import { entryOfWave, listOfEntry } from '../src/app/discover-entry.js';

export async function discoverPageTests(test) {
    const ghosts = new Map();
    const library = {
        getTrackSync: (id) => (id === 'own:1' ? { id, title: 'Mine', artist: 'Me' } : ghosts.get(id) || null),
        namedTrack: ({ title, artist }) => { const id = 'named:' + (artist + '-' + title).toLowerCase().replace(/[^a-z0-9]/g, ''); const t = { id, title, artist }; ghosts.set(id, t); return t; },
    };
    const seed = { key: 'bicep|glue', id: 'own:9', title: 'Glue', artist: 'Bicep' };
    const names = (n) => Array.from({ length: n }, (_, i) => ({ key: 'a' + i + '|t' + i, title: 'T' + i, artist: 'A' + i, own: '', sc: '', score: 100 - i }));

    await test('découvrir: a seed’s page — his copy by its id, SoundCloud’s by its, the others as ghosts; cards and names by id', async () => {
        const wave = {
            names: { mix: [{ key: 'me|mine', title: 'Mine', artist: 'Me', own: 'own:1', sc: '', score: 3 }, { key: 'x|y', title: 'Y', artist: 'X', own: '', sc: 'sc:5', score: 2 }, { key: 'z|w', title: 'W', artist: 'Z', own: '', sc: '', score: 1 }] },
            nameWhy: { 'z|w': { parts: [{ s: 'lastfm', p: 1 }] } },
            counts: { lastfm: 3 },
        };
        const e = entryOfWave({ library, seed, wave, shownView: null, day: 20000 });
        assert.deepEqual(e.lanes.mix.slice(0, 2), ['own:1', 'sc:5']);
        assert.ok(e.lanes.mix[2].startsWith('named:'), 'a ghost for the name he has nowhere');
        assert.equal(e.names['own:1'].own, true);
        assert.deepEqual(e.why[e.lanes.mix[2]].parts[0].s, 'lastfm');
        assert.deepEqual(e.lanes.soundcloud, [], 'a lane with no names: empty');
        assert.equal(e.seed.title, 'Glue');
    });

    await test('découvrir: 15 cards a lane — the top 8 and 7 drawn deeper, the same all day; hidden names out, shown ones lower', async () => {
        const wave = { names: { lastfm: names(50) } };
        const a = entryOfWave({ library, seed, wave, shownView: null, day: 20000 });
        const b = entryOfWave({ library, seed, wave, shownView: null, day: 20000 });
        assert.equal(a.lanes.lastfm.length, 15);
        assert.deepEqual(a.lanes.lastfm, b.lanes.lastfm, 'the same draw all day');
        assert.deepEqual(a.lanes.lastfm.slice(0, 8).map((id) => ghosts.get(id).title), ['T0', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']);
        const view = { hidden: (k) => k === 'a0|t0', factor: (k) => (k === 'a1|t1' ? 0.1 : 1) };
        const c = entryOfWave({ library, seed, wave, shownView: view, day: 20000 });
        const titles = c.lanes.lastfm.map((id) => ghosts.get(id).title);
        assert.ok(!titles.includes('T0'), 'hidden: left out');
        assert.notEqual(titles[0], 'T1', 'shown before: lower');
    });

    await test('découvrir: one list — the sources mixed rank by rank, each song once, marked with its source', () => {
        const entry = {
            lanes: { mix: ['m1', 'm2'], soundcloud: ['s1', 'm1', 's2'], lastfm: ['l1'], deezer: [] },
            why: { m1: { parts: [{ s: 'lbsimilar', p: 1 }, { s: 'deezer', p: 3 }] }, m2: { parts: [{ s: 'artists', p: 1 }] } },
        };
        const rows = listOfEntry(entry, { lanes: ['mix', 'soundcloud', 'lastfm', 'deezer'] });
        assert.deepEqual(rows.map((r) => r.id), ['m1', 's1', 'l1', 'm2', 's2'], 'rank by rank, a duplicate once');
        assert.deepEqual(rows.map((r) => r.lane), ['deezer', 'soundcloud', 'lastfm', 'mix', 'soundcloud'], 'the mix marked with the source that weighs most');
        const kept = listOfEntry(entry, { lanes: ['mix', 'soundcloud', 'lastfm'], keep: (id) => id !== 's1', skip: ['l1'] });
        assert.deepEqual(kept.map((r) => r.id), ['m1', 'm2', 's2'], 'what may not show, and the seed’s key, left out');
        assert.deepEqual(listOfEntry(entry, { lanes: ['soundcloud'] }).map((r) => r.id), ['s1', 'm1', 's2'], 'one source (a chip): its own order');
    });
}
