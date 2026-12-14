// Tests for YouTube-style seek shortcuts (src/app/shortcuts-help.js) and the
// command palette's search & ranking (src/app/command-palette.js).
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { handleYoutubeSeekKey, shortcutList } from '../src/app/shortcuts-help.js';
import { buildPaletteItems, defaultPaletteActions } from '../src/app/command-palette.js';

export async function shortcutsPaletteTests(test) {
    await test('shortcuts: YouTube-style ← / → (±5 s, Shift ±10 s), J (−10 s), 0–9 (0 %–90 %) and M (mute/unmute)', async () => {
        let time = 42;
        let volume = 0.7;
        const player = {
            state: () => ({ track: 't1', time, duration: 200, volume }),
            time: () => time,
            seek: (s) => { time = s; },
            setVolume: (v) => { volume = v; },
        };
        const memory = { lastVolume: 0.8 };

        // Left / right arrows: ±5 s
        assert.equal(handleYoutubeSeekKey(player, 'ArrowRight', { memory }), true);
        assert.equal(time, 47);
        assert.equal(handleYoutubeSeekKey(player, 'ArrowLeft', { memory }), true);
        assert.equal(time, 42);

        // Shift + arrows and J: ±10 s, clamped to [0, duration]
        assert.equal(handleYoutubeSeekKey(player, 'ArrowRight', { shiftKey: true, memory }), true);
        assert.equal(time, 52);
        assert.equal(handleYoutubeSeekKey(player, 'j', { memory }), true);
        assert.equal(time, 42);
        time = 3;
        handleYoutubeSeekKey(player, 'ArrowLeft', { shiftKey: true, memory });
        assert.equal(time, 0, 'clamped at 0 s');
        time = 198;
        handleYoutubeSeekKey(player, 'ArrowRight', { memory });
        assert.equal(time, 200, 'clamped at duration');

        // Digits 0..9 jump to 0 %..90 % of the track
        assert.equal(handleYoutubeSeekKey(player, '0', { memory }), true);
        assert.equal(time, 0);
        assert.equal(handleYoutubeSeekKey(player, '5', { memory }), true);
        assert.equal(time, 100);
        assert.equal(handleYoutubeSeekKey(player, '9', { memory }), true);
        assert.equal(time, 180);

        // M mutes and restores the previous volume
        assert.equal(handleYoutubeSeekKey(player, 'm', { memory }), true);
        assert.equal(volume, 0);
        assert.equal(handleYoutubeSeekKey(player, 'M', { memory }), true);
        assert.equal(volume, 0.7);

        // Listed in the help modal
        const keys = shortcutList({ desktop: true, mac: false }).map(([k]) => k);
        assert.ok(keys.includes('← / →') && keys.includes('0 – 9') && keys.includes('Ctrl + K'));
    });

    await test('command palette: ranks actions, playlists, artists, albums and playable tracks', async () => {
        const library = {
            playlists: [{ id: 'p1', title: 'Nocturnes', count: 12 }],
            serverPlaylists: () => [{ id: 'sp1', title: 'Synthwave 80s', serverName: 'Jellyfin' }],
            artists: () => [{ name: 'Kavinsky', trackCount: 8 }, { name: 'Air', trackCount: 15 }],
            albums: () => [{ id: 'al1', title: 'OutRun', artist: 'Kavinsky' }],
            allTracks: () => [
                { id: 't1', title: 'Nightcall', artist: 'Kavinsky', album: 'OutRun' },
                { id: 't2', title: 'Nightcall (Unavailable)', artist: 'Kavinsky', unavailable: true },
            ],
        };
        const actions = defaultPaletteActions({ getPlayer: () => null, go: () => {}, radio: {}, sleep: {}, library, toast: () => {} });

        // Empty query returns quick actions and playlists without dumping every song.
        const initial = buildPaletteItems({ query: '', library, actions });
        assert.ok(initial.some((x) => x.kind === 'action' && x.id === 'act:daily'));
        assert.ok(initial.some((x) => x.kind === 'playlist' && x.id === 'p1'));
        assert.ok(!initial.some((x) => x.kind === 'track'), 'tracks only appear once the user types');

        // Typing a query searches artists, albums and playable tracks.
        const kav = buildPaletteItems({ query: 'kavinsky', library, actions });
        assert.equal(kav[0].kind, 'artist');
        assert.equal(kav[0].title, 'Kavinsky');
        assert.ok(kav.some((x) => x.kind === 'album' && x.title === 'OutRun'));
        assert.ok(kav.some((x) => x.kind === 'track' && x.id === 't1'));
        assert.ok(!kav.some((x) => x.id === 't2'), 'unavailable tracks are left out');

        // A song playing: « Radio de ce titre » opens its page (radio.open), as the track menu does.
        assert.ok(!actions.some((a) => a.id === 'act:radio'), 'nothing playing, no song radio');
        const opened = [];
        const withSong = defaultPaletteActions({
            getPlayer: () => ({ state: () => ({ track: 't1' }) }), go: () => {}, radio: { open: (x) => opened.push(x.id) }, sleep: {},
            library: { ...library, getTrackSync: (id) => library.allTracks().find((x) => x.id === id) || null }, toast: () => {},
        });
        const act = withSong.find((a) => a.id === 'act:radio');
        assert.ok(act && act.sub.includes('Nightcall'));
        act.run();
        assert.deepEqual(opened, ['t1']);
    });
}
