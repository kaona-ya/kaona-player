// What passes on the radio, kept (radio-keep.js): a song heard 30 s is noted once, the journals merged, the heart
// and « + » on the song found on his sources; the radio alarm (radio-alarm.js): its setting checked, its next ring,
// a ring missed by a sleeping PC, the volume rising. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createHeardTracker, mergeLogs, songKey, createRadioKeep, HEARD_PLAYLIST_ID, LOCAL_LOG_KEY } from '../src/app/radio-keep.js';
import { cleanAlarm, nextAlarmAt, dueBetween, rampUp, createRadioAlarm, LATE_MS } from '../src/app/radio-alarm.js';

const song = { title: 'Spa', artist: 'Anna Erhard', album: 'Botanical Mood', cover: 'https://www.radiofrance.fr/a.jpg' };

function memDb(init = {}) {
    const m = new Map(Object.entries(init));
    return { settings: { get: async (k, d) => (m.has(k) ? m.get(k) : d), set: async (k, v) => { m.set(k, v); } }, m };
}

export async function radioKeepTests(test) {
    await test('radio keep: a song noted once, after 30 s heard in a row on one radio', () => {
        const tr = createHeardTracker({ minMs: 30000 });
        const base = { station: 'fip', stationName: 'FIP', song, playing: true };
        assert.equal(tr.step({ ...base, now: 0 }), null);
        assert.equal(tr.step({ ...base, now: 20000 }), null);
        const line = tr.step({ ...base, now: 31000 });
        assert.deepEqual(line, { at: 0, station: 'fip', stationName: 'FIP', title: 'Spa', artist: 'Anna Erhard', album: 'Botanical Mood', cover: 'https://www.radiofrance.fr/a.jpg' });
        assert.equal(tr.step({ ...base, now: 60000 }), null, 'once');
        // A pause starts the count again; another song too.
        assert.equal(tr.step({ ...base, playing: false, now: 70000 }), null);
        assert.equal(tr.step({ ...base, now: 80000 }), null);
        assert.equal(tr.step({ ...base, now: 100000 }), null);
        assert.ok(tr.step({ ...base, now: 111000 }));
        assert.equal(tr.step({ ...base, song: { title: 'Other', artist: 'X' }, now: 120000 }), null);
        assert.equal(tr.step({ ...base, song: { title: 'A show' }, now: 121000 }), null);
        assert.equal(tr.step({ ...base, song: { title: 'A show' }, now: 200000 }), null, 'a show’s name is not noted');
        assert.equal(tr.step({ ...base, station: '', now: 200000 }), null);
        assert.equal(tr.step({ ...base, song: { ...song, cover: 'http://x/a.jpg' }, station: 'nts1', now: 300000 }), null);
        assert.equal(tr.step({ ...base, song: { ...song, cover: 'http://x/a.jpg' }, station: 'nts1', now: 340000 }).cover, '', 'https covers only');
        assert.equal(songKey({ title: 'Été', artist: 'Ô' }), 'o|ete');
    });

    await test('radio keep: the server’s journal and this device’s, once each, newest first', () => {
        const a = { at: 60000 * 10, station: 'fip', title: 'A' };
        const b = { at: 60000 * 20 + 5, station: 'fip', title: 'B' };
        assert.deepEqual(mergeLogs([a, b], [{ ...b, at: 60000 * 20 + 30 }], [null, { title: 'x' }]).map((e) => e.title), ['B', 'A']);
    });

    await test('radio keep: ♥ and « + » on the song found on his sources, the journal sent to his account', async () => {
        const likes = new Set();
        const lists = new Map();
        const library = {
            namedTrack: (s) => ({ id: 'named:' + s.title, title: s.title, artist: s.artist }),
            findAlternativesSync: () => [],
            findAlternatives: async () => [{ track: { id: 'yt:1', source: 'youtube' } }, { track: { id: 'sp_track1', source: 'spotify' } }],
            armNamed: (id) => id,
            isLiked: (id) => likes.has(id),
            toggleLike: (id) => { if (likes.has(id)) likes.delete(id); else likes.add(id); return likes.has(id); },
            playlistById: (id) => lists.get(id) || null,
            createPlaylistWithId: async (id, title) => { lists.set(id, { id, title, items: [] }); return lists.get(id); },
            addToPlaylist: async (id, ids) => { const p = lists.get(id); const fresh = ids.filter((x) => !p.items.includes(x)); p.items.push(...fresh); return { added: fresh.length }; },
        };
        let state = { playing: true, track: 'radio:fip' };
        const liveRadios = { nowOf: () => song, playing: () => 'radio:fip', byId: () => ({ id: 'fip', name: 'FIP' }), onChange: () => {} };
        const sent = [];
        const kaona = { me: () => ({ handle: 'lucas' }), putRadioLog: async (e) => { sent.push(...e); return { ok: true }; }, radioLog: async () => ({ entries: [{ at: 1, station: 'nts1', stationName: 'NTS 1', title: 'Old' }] }) };
        const db = memDb();
        const toasts = [];
        let clock = 1.7e12;
        const keep = createRadioKeep({ library, liveRadios, getPlayer: () => ({ state: () => state, paintBar() {} }), kaona, db, toast: (m) => toasts.push(m), now: () => clock });
        await keep.ready;
        assert.equal(keep.isLiked('radio:fip'), false);
        assert.equal(keep.like('radio:fip'), true, 'the player gets its answer at once');
        await keep.resolve(song);
        await new Promise((r) => setTimeout(r, 0));
        assert.ok(likes.has('sp_track1'), 'his source’s copy, not YouTube’s');
        assert.equal(keep.isLiked('radio:fip'), true);
        await keep.addHeard('radio:fip');
        assert.equal(lists.get(HEARD_PLAYLIST_ID).title, 'Entendu à la radio');
        assert.deepEqual(lists.get(HEARD_PLAYLIST_ID).items, ['sp_track1']);
        await keep.addHeard('radio:fip');
        assert.match(toasts.at(-1), /déjà/);
        // The journal: 30 s on FIP, noted here and sent.
        keep.tick(); clock += 31000; keep.tick();
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(db.m.get(LOCAL_LOG_KEY).length, 1);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].title, 'Spa');
        assert.ok(!('sent' in sent[0]));
        assert.equal(db.m.get(LOCAL_LOG_KEY)[0].sent, true);
        assert.deepEqual((await keep.entries()).map((e) => e.title), ['Spa', 'Old']);
        // No song said: nothing liked, a word.
        liveRadios.nowOf = () => null;
        assert.equal(keep.like('radio:fip'), false);
        state = { playing: false };
    });

    await test('radio alarm: the setting checked, its next ring', () => {
        assert.deepEqual(cleanAlarm(null), { on: false, time: '07:30', days: [1, 2, 3, 4, 5], station: '', fadeMin: 2 });
        assert.deepEqual(cleanAlarm({ on: true, time: '25:00', days: [7, 1, 1, 'x'], station: 'fip', fadeMin: 4 }), { on: true, time: '07:30', days: [1], station: 'fip', fadeMin: 2 });
        assert.equal(cleanAlarm({ on: true, days: [] }).on, false, 'no day: off');
        // Sunday 22 Nov. 2026, 10:00 local.
        const sun = new Date(2026, 10, 22, 10, 0).getTime();
        const cfg = { on: true, time: '07:30', days: [1, 2, 3, 4, 5], station: 'fip' };
        assert.equal(nextAlarmAt(cfg, sun), new Date(2026, 10, 23, 7, 30).getTime(), 'Monday');
        assert.equal(nextAlarmAt({ ...cfg, days: [0] }, sun), new Date(2026, 10, 29, 7, 30).getTime(), 'next Sunday');
        assert.equal(nextAlarmAt({ ...cfg, days: [0], time: '11:00' }, sun), new Date(2026, 10, 22, 11, 0).getTime(), 'today');
        assert.equal(nextAlarmAt({ ...cfg, station: '' }, sun), null);
        assert.equal(nextAlarmAt({ ...cfg, on: false }, sun), null);
    });

    await test('radio alarm: rings once when due, still after a short sleep, not hours late', () => {
        const cfg = { on: true, time: '07:30', days: [1], station: 'fip' };
        const at = new Date(2026, 10, 23, 7, 30).getTime();
        assert.equal(dueBetween(cfg, at - 15000, at + 1000), at);
        assert.equal(dueBetween(cfg, at + 1000, at + 16000), null, 'once');
        assert.equal(dueBetween(cfg, at - 3600000, at + LATE_MS - 1000), at, 'the PC woke within the quarter hour');
        assert.equal(dueBetween(cfg, at - 3600000, at + 3 * 3600000), null, 'hours late: not now');
    });

    await test('radio alarm: the volume rises from silence, stops when he touches it', async () => {
        const seen = [];
        const ok = await rampUp({ setVolume: (v) => seen.push(v) }, 0.8, { ms: 0, steps: 4, wait: async () => {} });
        assert.equal(ok, true);
        assert.deepEqual(seen.map((v) => Math.round(v * 1000) / 1000), [0.05, 0.2, 0.45, 0.8]);
        let n = 0;
        const stopped = await rampUp({ setVolume: () => { n++; } }, 1, { ms: 0, steps: 10, wait: async () => {}, alive: () => n < 3 });
        assert.equal(stopped, false);
        assert.equal(n, 3);
    });

    await test('radio alarm: kept on this device, rings the radio chosen at its hour', async () => {
        const db = memDb();
        let clock = new Date(2026, 10, 23, 7, 29, 50).getTime();
        const played = [];
        let vol = 0.6;
        const player = { state: () => ({ volume: vol, playing: true }), setVolume: (v) => { vol = v; } };
        const liveRadios = { byId: (id) => (id === 'fip' ? { id: 'fip', name: 'FIP' } : null), play: (st) => played.push(st.id) };
        const alarm = createRadioAlarm({ db, liveRadios, getPlayer: () => player, now: () => clock });
        await alarm.ready;
        await alarm.set({ on: true, station: 'fip', days: [1], time: '07:30', fadeMin: 1 });
        assert.deepEqual(db.m.get('radio:alarm'), { on: true, time: '07:30', days: [1], station: 'fip', fadeMin: 1 });
        assert.match(alarm.tip(), /aujourd’hui/);
        clock += 20000;
        alarm.check();
        assert.deepEqual(played, ['fip']);
        assert.equal(vol, 0, 'from silence');
        alarm.check();
        assert.deepEqual(played, ['fip'], 'once');
        // The radio chosen is no longer in the list: he is woken all the same, and told.
        const said = [];
        const gone = { byId: () => ({ id: 'somalush', name: 'SomaFM Lush', retired: true }), all: () => [{ id: 'nts1', name: 'NTS 1' }], play: (st) => played.push(st.id) };
        const other = createRadioAlarm({ db, liveRadios: gone, getPlayer: () => player, toast: (x) => said.push(x), now: () => clock, wait: async () => {} });
        await other.ready;
        await other.set({ on: true, station: 'somalush' });
        await other.ring();
        assert.deepEqual(played, ['fip', 'nts1']);
        assert.match(said[0], /SomaFM Lush · Cette radio n’est plus dans la liste/);
    });
}

export async function radioAlarmRingTests(test) {
    await test('radio alarm: a pause on the way puts the volume back, his own level stays, a slow radio still rises', async () => {
        const make = (script) => {
            let vol = 0.6;
            let step = 0;
            const player = { state: () => ({ volume: vol, playing: script.playing(step) }), setVolume: (v) => { vol = v; step++; } };
            if (script.touch) player.state = () => { const s = { volume: step === script.touch ? 0.95 : vol, playing: script.playing(step) }; if (step === script.touch) vol = 0.95; return s; };
            return { player, vol: () => vol };
        };
        const run = async (script) => {
            const m = make(script);
            const liveRadios = { byId: () => ({ id: 'fip', name: 'FIP' }), play: () => {} };
            let clock = new Date(2026, 10, 23, 7, 29, 50).getTime();
            const alarm = createRadioAlarm({ db: memDb(), liveRadios, getPlayer: () => m.player, now: () => clock, wait: async () => {} });
            await alarm.ready;
            await alarm.set({ on: true, station: 'fip', days: [1], time: '07:30', fadeMin: 1 });
            clock += 20000;
            await alarm.ring();
            return m.vol();
        };
        // Paused after it started playing: back to 0.6, not left near silence.
        assert.equal(await run({ playing: (step) => step >= 2 && step < 6 }), 0.6);
        // Slow to start (not playing for a while), then plays: rises to the end.
        assert.equal(Math.round((await run({ playing: (step) => step >= 20 })) * 100) / 100, 0.6);
        // He moved the slider himself on the way: his level stays.
        assert.equal(await run({ playing: () => true, touch: 5 }), 0.95);
    });
}

export async function daySheetTests(test) {
    const { daySongs } = await import('../src/app/day-songs.js');
    await test('day sheet: « Tout rejouer » plays the day in the order heard, Last.fm and radios, each song once', () => {
        const day = {
            tracks: [{ title: 'B', artist: 'y', at: 20 }, { title: 'A', artist: 'x', at: 10 }, { title: 'a', artist: 'X', at: 30 }],
            radios: [{ title: 'R', artist: 'z', at: 15, stationName: 'FIP' }, { title: 'A show', at: 16 }],
        };
        assert.deepEqual(daySongs(day).map((x) => x.title + ':' + x.from), ['A:lastfm', 'R:radio', 'B:lastfm']);
        assert.deepEqual(daySongs(null), []);
    });
}
