// Kaolu Player, Kaona Music's side of what the two modes share:
//   - the cross recommendations' matching (src/app/cross-match.js: the artists
//     listened to most, an album that is a film's soundtrack) and what Music
//     answers and asks through the shell (src/app/cross.js);
//   - the one sleep timer (src/app/sleep-shared.js) against the shell's clock
//     (player/shell-lib.js createSleepClock), with a made-up player.
//
//   node scripts/check-cross.mjs
//
// crossTests(test) can be handed the runner of scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { foldText, titleKey, isArtistName, tasteArtists, soundtrackOf, soundtrackScore, bestSoundtrack, likedSoundtracks } from '../src/app/cross-match.js';
import { createCross } from '../src/app/cross.js';
import { createSharedSleep } from '../src/app/sleep-shared.js';
import { sleepLabel, sleepOptions, softStop } from '../src/app/sleep-timer.js';
import { createSleepClock } from '../player/shell-lib.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function fakePlayer() {
    let track = 't1';
    let playing = true;
    let volume = 0.8;
    const subs = new Set();
    const calls = [];
    return {
        calls,
        state: () => ({ track, playing, volume }),
        pause: () => { playing = false; calls.push('pause'); },
        play: () => { playing = true; },
        setVolume: (v) => { volume = v; },
        on: (f) => { subs.add(f); return () => subs.delete(f); },
        advanceTo: (id) => { track = id; for (const f of [...subs]) f(); },
        get listeners() { return subs.size; },
    };
}

export async function crossTests(test) {
    await test('cross: names are folded the same way for an artist, a film and an album', () => {
        assert.equal(foldText('  Beyoncé & JAY-Z '), 'beyonce and jay z');
        assert.equal(foldText('久石譲'), '久石譲');
        assert.equal(titleKey('The Social Network'), 'social network');
        assert.equal(titleKey('Le Fabuleux Destin d’Amélie Poulain'), 'fabuleux destin d amelie poulain');
        for (const n of ['Various Artists', 'Artistes divers', 'VA', 'Unknown Artist', 'M', '', 'Original Soundtrack']) assert.equal(isArtistName(n), false, n);
        for (const n of ['Nina Simone', 'U2', 'Air']) assert.equal(isArtistName(n), true, n);
    });

    await test('cross: the artists listened to most are the play log of the last months, a like counting double', () => {
        const now = Date.UTC(2026, 10, 14);
        const day = 86400000;
        const plays = [
            ...Array.from({ length: 5 }, () => ({ at: now - 3 * day, artist: 'Nina Simone' })),
            ...Array.from({ length: 3 }, () => ({ at: now - 10 * day, artist: 'Kaytranada' })),
            { at: now - 2 * day, artist: 'nina simone' },
            { at: now - 2 * day, artist: 'Various Artists' },
            { at: now - 400 * day, artist: 'Oubliée' }, { at: now - 400 * day, artist: 'Oubliée' }, { at: now - 400 * day, artist: 'Oubliée' },
            { at: now - day, artist: 'Une seule fois' },
        ];
        const liked = [{ artist: 'Jorja Smith' }, { artist: 'Kaytranada' }, { artist: '' }];
        assert.deepEqual(tasteArtists({ plays, liked, now }), [{ name: 'Nina Simone', score: 6 }, { name: 'Kaytranada', score: 5 }, { name: 'Jorja Smith', score: 2 }]);
        assert.deepEqual(tasteArtists({ plays: [], liked: [], now }), [], 'nothing played, nothing liked: nothing asked');
        assert.equal(tasteArtists({ plays: Array.from({ length: 40 }, (_, i) => [{ at: now, artist: 'A' + i }, { at: now, artist: 'A' + i }]).flat(), now }).length, 12, 'twelve at most');
    });

    await test('cross: an album is a soundtrack when its title says so, and names its film', () => {
        const film = (title) => { const st = soundtrackOf(title); return st ? st.film : null; };
        assert.equal(film('Drive (Original Motion Picture Soundtrack)'), 'Drive');
        assert.equal(film('Drive (Original Motion Picture Soundtrack) [Deluxe Edition]'), 'Drive');
        assert.equal(film('Interstellar: Original Motion Picture Soundtrack'), 'Interstellar');
        assert.equal(film('Le Fabuleux Destin d’Amélie Poulain (Bande originale du film)'), 'Le Fabuleux Destin d’Amélie Poulain');
        assert.equal(film('Amélie : bande originale du film'), 'Amélie');
        assert.equal(film('Bande originale du film « Les Choristes »'), 'Les Choristes');
        assert.equal(film('Music from the Motion Picture Pulp Fiction'), 'Pulp Fiction');
        assert.equal(film('Musique du film Intouchables'), 'Intouchables');
        assert.equal(film('Blade Runner 2049 OST'), 'Blade Runner 2049');
        assert.equal(film('Akira O.S.T.'), 'Akira');
        assert.equal(film('Le Grand Bleu BOF'), 'Le Grand Bleu');
        assert.equal(film('La La Land (Original Motion Picture Score)'), 'La La Land');
        assert.equal(film('Stranger Things, Vol. 1 (A Netflix Original Series Soundtrack)'), 'Stranger Things');
        assert.equal(film('Trainspotting - Music from the Motion Picture, Vol. 2'), 'Trainspotting');
        assert.deepEqual(soundtrackOf('Guardians of the Galaxy: Awesome Mix Vol. 1 (Original Motion Picture Soundtrack)'), { film: 'Guardians of the Galaxy: Awesome Mix', alt: ['Guardians of the Galaxy'] });
        assert.deepEqual(soundtrackOf('Dune: Part Two (Original Motion Picture Soundtrack)'), { film: 'Dune: Part Two', alt: ['Dune'] });
        // Not soundtracks: a word that only looks like the mark, a name, nothing left once the mark is out.
        for (const title of ['Tron: Legacy', 'Discovery', 'Soundtracks for the Blind', 'Bo Burnham: Inside (The Songs)', 'Postcards from the Edge', 'Soundtrack', 'Original Soundtrack', 'Most Wanted', '']) assert.equal(soundtrackOf(title), null, title);
    });

    await test('cross: the album of a film is its named soundtrack, else its own title by its composer; never a namesake', () => {
        const drive = { title: 'Drive', originalTitle: 'Drive', year: 2011, composers: ['Cliff Martinez'] };
        assert.equal(soundtrackScore(drive, { title: 'Drive (Original Motion Picture Soundtrack)', artist: 'Cliff Martinez', year: 2011 }), 100);
        assert.equal(soundtrackScore(drive, { title: 'Drive (Original Motion Picture Soundtrack)', artist: 'Various Artists', year: 2011 }), 100, 'whoever it is filed under');
        assert.equal(soundtrackScore(drive, { title: 'Drive OST', artist: 'x', year: 1997 }), 70, 'the years apart: less surely');
        assert.equal(soundtrackScore(drive, { title: 'Drive', artist: 'Cliff Martinez', year: 2011 }), 80, 'no such word, but the film’s composer');
        assert.equal(soundtrackScore(drive, { title: 'Drive', artist: 'The Cars', year: 2011 }), 0, 'a namesake by someone else');
        assert.equal(soundtrackScore(drive, { title: 'Solaris', artist: 'Cliff Martinez', year: 2011 }), 0, 'the composer’s other album of that year');
        assert.equal(soundtrackScore(drive, { title: 'Baby Driver (Music from the Motion Picture)', artist: 'x', year: 2017 }), 0);
        // The French title in the video library, the original one on the album.
        const amelie = { title: 'Le Fabuleux Destin d’Amélie Poulain', originalTitle: 'Amélie', year: 2001, composers: ['Yann Tiersen'] };
        assert.equal(soundtrackScore(amelie, { title: 'Amélie (Original Soundtrack)', artist: 'Yann Tiersen', year: 2001 }), 100);
        // The name before « : » only with the film's year.
        const dune = { title: 'Dune', originalTitle: 'Dune', year: 2021, composers: ['Hans Zimmer'] };
        assert.equal(soundtrackScore(dune, { title: 'Dune: Part Two (Original Motion Picture Soundtrack)', artist: 'Hans Zimmer', year: 2024 }), 0, '« Dune: Part Two » is not « Dune »');
        assert.equal(soundtrackScore(dune, { title: 'Dune: The Sketchbook (Music from the Soundtrack)', artist: 'Hans Zimmer', year: 2021 }), 85);
        assert.equal(soundtrackScore({ title: '', year: 2000 }, { title: 'OST', artist: '' }), 0);

        const albums = [
            { id: 'a1', title: 'Discovery', artist: 'Daft Punk', year: 2001, trackCount: 14 },
            { id: 'a2', title: 'Drive OST', artist: 'x', year: 1997, trackCount: 10 },
            { id: 'a3', title: 'Drive (Original Motion Picture Soundtrack)', artist: 'Cliff Martinez', year: 2011, trackCount: 19 },
        ];
        assert.equal(bestSoundtrack(drive, albums).id, 'a3', 'the surest one');
        assert.equal(bestSoundtrack({ title: 'Heat', year: 1995, composers: [] }, albums), null, 'no album: silent');
    });

    await test('cross: « ce titre est dans… » comes only from the liked songs of soundtrack albums', () => {
        const albums = { a1: { id: 'a1', title: 'Discovery', year: 2001 }, a3: { id: 'a3', title: 'Drive (Original Motion Picture Soundtrack)', year: 2011 }, a4: { id: 'a4', title: 'Lost in Translation (Original Soundtrack)', year: 2003 } };
        const liked = [
            { title: 'One More Time', albumKey: 'a1' },
            { title: 'Nightcall', albumKey: 'a3' }, { title: 'A Real Hero', albumKey: 'a3' }, { title: 'Nightcall', albumKey: 'a3' },
            { title: 'Just Like Honey', albumKey: 'a4' },
            { title: 'Sans album', albumKey: null }, { title: 'Album parti', albumKey: 'zz' },
        ];
        assert.deepEqual(likedSoundtracks(liked, (id) => albums[id] || null), [
            { film: 'Drive', alt: [], year: 2011, albumId: 'a3', album: 'Drive (Original Motion Picture Soundtrack)', songs: ['Nightcall', 'A Real Hero'] },
            { film: 'Lost in Translation', alt: [], year: 2003, albumId: 'a4', album: 'Lost in Translation (Original Soundtrack)', songs: ['Just Like Honey'] },
        ]);
        assert.deepEqual(likedSoundtracks([], () => null), []);
    });

    await test('cross: Music answers the shell (taste, soundtrack, liked films) and nothing happens without a shell', async () => {
        const now = Date.now();
        const tracks = {
            n1: { id: 'n1', title: 'Sinnerman', artist: 'Nina Simone, Hal Mooney', artistKey: 'ar1', albumKey: 'a0' },
            d1: { id: 'd1', title: 'Nightcall', artist: 'Kavinsky', artistKey: 'ar2', albumKey: 'a3' },
        };
        const albums = [{ id: 'a0', title: 'Pastel Blues', artist: 'Nina Simone', year: 1965 }, { id: 'a3', title: 'Drive (Original Motion Picture Soundtrack)', artist: 'Cliff Martinez', year: 2011, cover: 'http://music.test/cover?id=a3&t=clef' }];
        const library = {
            loadingServers: false,
            quality: { metered: true },
            recentPlays: async () => Array.from({ length: 4 }, () => ({ startedAt: now - 1000, track: tracks.n1 })),
            artists: () => [{ id: 'ar1', name: 'Nina Simone' }, { id: 'ar2', name: 'Kavinsky' }],
            likedTracks: () => [tracks.d1],
            albums: () => albums,
            albumById: (id) => albums.find((a) => a.id === id) || null,
        };
        const provided = {};
        const opened = [];
        const asked = [];
        let answer = [{ serverId: 's', rawId: 'miss', title: 'What Happened, Miss Simone?', year: 2015, poster: '', route: '#/item/s/miss', why: 'doc' }];
        const kp = {
            cross: { provide: (mode, handlers) => { provided[mode] = handlers; }, ask: async (mode, name, arg) => { asked.push([mode, name, arg]); return answer; } },
            openIn: (mode, route) => { opened.push([mode, route]); return true; },
        };
        const cross = createCross({ library, shell: () => kp });
        cross.start();
        assert.deepEqual(Object.keys(provided.music).sort(), ['likedFilms', 'soundtrackFor', 'taste']);
        assert.deepEqual(await provided.music.taste(), { artists: [{ name: 'Nina Simone', score: 4 }, { name: 'Kavinsky', score: 2 }], metered: true }, 'the album artist’s name, and mobile data said');
        const ost = await provided.music.soundtrackFor({ title: 'Drive', originalTitle: 'Drive', year: 2011, composers: ['Cliff Martinez'] });
        assert.deepEqual(ost, { album: { id: 'a3', title: 'Drive (Original Motion Picture Soundtrack)', artist: 'Cliff Martinez', year: 2011, cover: 'http://music.test/cover?id=a3&t=clef' }, route: '#/album/a3', liked: ['Nightcall'] });
        assert.equal(await provided.music.soundtrackFor({ title: 'Heat', year: 1995 }), null);
        assert.deepEqual((await provided.music.likedFilms()).map((f) => [f.film, f.route, f.songs]), [['Drive', '#/album/a3', ['Nightcall']]]);
        // A server's albums still coming: no answer yet, rather than « no album » kept for hours.
        library.loadingServers = true;
        assert.equal(await provided.music.soundtrackFor({ title: 'Drive', year: 2011 }), undefined);
        assert.equal(await provided.music.likedFilms(), undefined);
        assert.equal(await provided.music.taste(), undefined, 'nor the artists: the play log’s songs are not known yet');
        library.loadingServers = false;

        // « En vidéo » on an artist's page: asked of Video, drawn only when there is something.
        const slot = { parentNode: {}, isConnected: true, kids: null, replaceChildren(...k) { this.kids = k; } };
        class El { constructor(tag) { this.tag = tag; this.children = []; this.style = {}; this.dataset = {}; this.attrs = {}; this.on = {}; } setAttribute(k, v) { this.attrs[k] = v; } addEventListener(t, fn) { this.on[t] = fn; } append(...c) { this.children.push(...c); } }
        const before = { document: globalThis.document, Node: globalThis.Node };
        globalThis.Node = El;
        globalThis.document = { createElement: (tag) => new El(tag), createTextNode: (text) => Object.assign(new El('#text'), { text }) };
        try {
            assert.equal(await cross.fillArtistVideos(slot, 'Nina Simone'), true);
            assert.deepEqual(asked.at(-1), ['video', 'aboutArtist', { name: 'Nina Simone' }]);
            assert.ok(slot.kids && slot.kids.length === 1, 'the row is in the page');
            const cardEl = slot.kids[0].children[1].children[0];
            assert.equal(cardEl.className, 'card card--video');
            cardEl.on.click();
            assert.deepEqual(opened, [['video', '#/item/s/miss']], 'a tap shows the film in the Video mode');
            const empty = { ...slot, kids: null, replaceChildren(...k) { this.kids = k; } };
            answer = [];
            assert.equal(await cross.fillArtistVideos(empty, 'Kavinsky'), false);
            assert.equal(empty.kids, null, 'nothing to show: no title over nothing');
            answer = [{ title: 'Sans adresse' }, { title: 'x', route: 'https://ailleurs.test/' }];
            assert.equal(await cross.fillArtistVideos(empty, 'Kavinsky'), false, 'only a route of the app is opened');
            const before = asked.length;
            assert.equal(await cross.fillArtistVideos(empty, 'Various Artists'), false);
            assert.equal(asked.length, before, 'not asked for « Various Artists »');
        } finally { globalThis.document = before.document; globalThis.Node = before.Node; }

        // Kaona Music on its own.
        const alone = createCross({ library, shell: () => null });
        alone.start();
        assert.equal(alone.active, false);
        assert.equal(await alone.fillArtistVideos(slot, 'Nina Simone'), false);
        const app = read('src/app/app.js');
        assert.match(app, /const cross = createCross\(\{ library \}\);\n\s*cross\.start\(\);/);
        assert.match(read('src/app/views.js'), /if \(cross\) cross\.fillArtistVideos\(videosSlot, artist\.name\);/);
    });

    await test('sleep, shared: set from Music, it is the shell’s; the time come, the music fades out and pauses', async () => {
        let now = 1_000_000;
        const timers = [];
        const clock = createSleepClock({ now: () => now, setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimer: (id) => { if (timers[id - 1]) timers[id - 1].fn = null; } });
        const player = fakePlayer();
        const toasts = [];
        const sleep = createSharedSleep({ shell: () => clock, getPlayer: () => player, toast: (m) => toasts.push(m), fadeMs: 24, fadeSteps: 3, now: () => now });
        const seen = [];
        sleep.onChange((st) => seen.push(st.value));
        assert.equal(sleep.status().active, false);

        sleep.apply('30');
        assert.deepEqual(clock.state().kind, 'minutes');
        assert.equal(clock.state().by, 'music');
        const st = sleep.status();
        assert.deepEqual([st.active, st.mode, st.value, st.remainingMs, st.shared], [true, 'minutes', '30', 30 * 60000, true]);
        assert.equal(sleepLabel(st), 'arrêt dans 30 min');
        assert.equal(toasts.at(-1), "La lecture s'arrêtera dans 30 min");
        assert.deepEqual(seen, ['30']);

        // Kaona Video sets another one: Music shows it, and says nothing.
        const said = toasts.length;
        clock.set({ minutes: 45 }, 'video');
        assert.equal(sleep.status().value, '45');
        assert.equal(toasts.length, said, 'the other mode says its own words');

        // The time comes: the shell stops every app; Music's ending is its fade.
        now += 45 * 60000;
        assert.equal(clock.check(), true);
        assert.equal(sleep.status().active, false, 'over at once on the screens');
        assert.equal(player.state().playing, true, 'fading');
        await tick(60);
        assert.equal(player.state().playing, false);
        assert.equal(player.state().volume, 0.8, 'the level is back for next time');
        assert.equal(toasts.at(-1), 'Minuteur : lecture arrêtée');

        // Cancelled from Music: one word, and the shell has none.
        player.play();
        sleep.setMinutes(15);
        sleep.cancel();
        assert.equal(clock.state().active, false);
        assert.equal(toasts.at(-1), 'Minuteur annulé');
        // A new timer during a fade stops that fade, and nothing is paused.
        sleep.setMinutes(1);
        now += 60000;
        clock.check();
        sleep.setMinutes(20);
        await tick(60);
        assert.equal(player.state().playing, true, 'the fade belonged to the timer before');
        assert.equal(player.state().volume, 0.8);
        assert.equal(sleep.status().value, '20');
    });

    await test('sleep, shared: « à la fin du titre » stops at the song’s end and tells the shell; a film that ends first frees Music', () => {
        const clock = createSleepClock({ now: () => 5000, setTimer: () => 1, clearTimer: () => {} });
        const player = fakePlayer();
        const toasts = [];
        const sleep = createSharedSleep({ shell: () => clock, getPlayer: () => player, toast: (m) => toasts.push(m) });
        sleep.apply('track');
        assert.deepEqual([clock.state().kind, sleep.status().mode, sleep.status().value], ['end', 'track', 'track']);
        assert.equal(sleepLabel(sleep.status()), 'arrêt à la fin du titre');
        assert.deepEqual(clock.target(), { mode: 'music', what: 'track' }, 'what « the end » is the end of');
        assert.equal(player.listeners, 1);
        player.advanceTo('t2');
        assert.deepEqual(player.calls, ['pause']);
        assert.equal(clock.state().active, false, 'said to the shell: over for both modes');
        assert.equal(sleep.status().active, false);
        assert.equal(player.listeners, 0);
        assert.equal(toasts.at(-1), 'Minuteur : fin du titre, lecture arrêtée');

        // Set in Video (« fin de l'épisode »), and the film ends first: Music stops watching, pauses nothing.
        player.play();
        player.calls.length = 0;
        clock.set({ end: true }, 'video');
        assert.equal(sleep.status().mode, 'track');
        assert.equal(player.listeners, 1);
        assert.equal(clock.ended('video'), true);
        assert.equal(player.listeners, 0);
        player.advanceTo('t3');
        assert.deepEqual(player.calls, [], 'the next song plays on');
        // What Music's own timer has more is not offered here; asked anyway, the nearest shared one.
        sleep.apply('tracks:3');
        assert.equal(clock.state().kind, 'end');
        sleep.apply('long:30');
        assert.deepEqual([clock.state().kind, clock.state().minutes], ['minutes', 30]);
        sleep.apply('off');
        assert.equal(clock.state().active, false);
    });

    await test('sleep, shared: the iPhone’s engine is told the time (the page sleeps behind a locked screen)', async () => {
        let now = 2_000_000;
        const clock = createSleepClock({ now: () => now, setTimer: () => 1, clearTimer: () => {} });
        const player = fakePlayer();
        const sent = [];
        const sleep = createSharedSleep({ shell: () => clock, getPlayer: () => player, toast: () => {}, native: (msg) => sent.push(msg), fadeMs: 4000, now: () => now });
        assert.deepEqual(sent, [{}], 'at start: nothing armed in the engine (a page loaded again)');
        sleep.setMinutes(30);
        assert.deepEqual(sent.at(-1), { at: now + 30 * 60000 - 300, fade: 4 }, 'a moment before the shell’s time, with the fade’s seconds');
        sleep.setEndOfTrack();
        assert.deepEqual(sent.at(-1), { track: true });
        sleep.cancel(true);
        assert.deepEqual(sent.at(-1), {});

        // The time comes with the page awake: the engine has paused the music itself; the page fades nothing.
        sleep.setMinutes(1);
        const n = sent.length;
        now += 60000;
        player.pause();
        player.calls.length = 0;
        clock.check();
        await tick(5);
        assert.equal(sent.length, n, 'the engine is not interrupted while it ends the music');
        assert.deepEqual(player.calls, []);
        assert.equal(player.state().volume, 0.8, 'no fade of the page on top of the engine’s');
        // Woken long after the time, the listener has started a song again: left alone.
        player.play();
        sleep.setMinutes(1);
        now += 60000 + 8 * 3600000;
        clock.check();
        await tick(5);
        assert.equal(player.state().playing, true, 'the morning after, the music plays on');
        // The time just come and a sound the engine does not play (a fallback's): paused now.
        sleep.setMinutes(1);
        now += 60000;
        clock.check();
        await tick(5);
        assert.equal(player.state().playing, false);

        // Another timer started through Music's own before the shell was there goes to the shell.
        let shell = null;
        const late = createSharedSleep({ shell: () => shell, getPlayer: () => player, toast: () => {}, retryMs: 5 });
        late.setMinutes(10);
        assert.equal(late.status().active, true, 'Music’s own timer meanwhile');
        const clock2 = createSleepClock({ now: () => Date.now(), setTimer: () => 1, clearTimer: () => {} });
        shell = clock2;
        await tick(30);
        assert.deepEqual([clock2.state().kind, clock2.state().minutes], ['minutes', 10]);
        assert.equal(late.status().shared, true);
        late.cancel(true);
    });

    await test('sleep: Kaona Music alone keeps its timer and its choices; inside Kaolu Player, the shared choices', async () => {
        assert.equal(sleepOptions().length, 15, 'alone: all of them');
        globalThis.document = { documentElement: { dataset: { inPlayer: '1' } } };
        try {
            assert.deepEqual(sleepOptions().map(([k]) => k), ['off', '15', '30', '45', '60', 'track']);
            assert.deepEqual(sleepOptions().map(([, label]) => label), ['Minuteur : non', '15 min', '30 min', '45 min', '1 h', 'Fin du titre']);
        } finally { delete globalThis.document; }
        const { createAppSleepTimer } = await import(pathToFileURL(path.join(ROOT, 'src/app/sleep-shared.js')).href);
        const own = createAppSleepTimer({ getPlayer: () => fakePlayer(), toast: () => {}, platform: { os: 'ios', nativeAudio: true, audioCommand: () => { throw new Error('not alone'); } } });
        own.apply('tracks:3');
        assert.equal(own.status().mode, 'tracks', 'no page of the player: Music’s own timer, with all it has');
        assert.equal(own.status().shared, undefined);
        own.cancel(true);
        assert.match(read('src/app/app.js'), /const sleep = createAppSleepTimer\(\{ getPlayer: \(\) => player, toast, platform \}\);/);
        // The gentle ending, on its own.
        const p = fakePlayer();
        assert.equal(await softStop(p, { durationMs: 9, steps: 3 }), true);
        assert.deepEqual([p.state().playing, p.state().volume], [false, 0.8]);
        const q = fakePlayer();
        assert.equal(await softStop(q, { durationMs: 9, steps: 3, alive: () => false }), false);
        assert.deepEqual([q.state().playing, q.state().volume], [true, 0.8]);
        assert.equal(await softStop(null), false);
    });

    await test('sleep: the iPhone’s engine has the command, on the wall clock, and forgets a time long past', () => {
        const swift = read('src-tauri/gen/apple/Sources/kaona-app/KaonaAudio.swift');
        assert.match(swift, /case "sleep":\s*setSleep\(msg\)\s*return/);
        assert.match(swift, /self\?\.sleepCheck\(\)/, 'looked at on the playing song’s tick');
        assert.match(swift, /let left = sleepAt - Date\(\)\.timeIntervalSince1970/, 'against the wall clock');
        assert.match(swift, /if left <= -5 \{[\s\S]*?sleepAt = 0[\s\S]*?return\s*\}\s*if left <= 0 \{ sleepStop\("heure atteinte"\); return \}/, 'long past: forgotten, nothing stopped');
        assert.match(swift, /if sleepTrack \{ sleepStop\("fin du titre"\) \}/);
        assert.match(swift, /let v = pageVolume \* edgeFactor\(\) \* sleepK/, 'one place writes the level');
        const stop = swift.slice(swift.indexOf('private func sleepStop('), swift.indexOf('// ----- a guest of a SharePlay session'));
        assert.match(stop, /pausedByPage = true\s*dropFade\(\)\s*player\.pause\(\)\s*emit\(\["pause"\]\)/, 'paused as by the listener, and the page is told');
        assert.match(stop, /sleepK = 1\s*applyVolume\(\)/, 'the level back for next time');
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    let passed = 0;
    let failed = 0;
    const test = async (name, fn) => {
        try { await fn(); passed++; console.log('  ok  ', name); }
        catch (e) { failed++; process.exitCode = 1; console.log('  FAIL', name); console.log('       ' + String((e && e.stack) || e).split('\n').slice(0, 6).join('\n       ')); }
    };
    await crossTests(test);
    console.log(`\n${passed} test group(s) passed${failed ? `, ${failed} failed` : ''}`);
}
