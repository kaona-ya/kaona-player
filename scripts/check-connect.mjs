// Kaona Connect between two devices of one account (the demo account client,
// fake players): the phone sees the PC and what it plays, pauses it, moves
// its position and volume, takes its queue over, and hands its own over.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createLocalDb } from '../src/db/local-db.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createConnect } from '../src/app/connect.js';
import { setStrictRule } from '../src/app/spotify-strict.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const until = async (test, ms = 2000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await new Promise((r) => setTimeout(r, 10)); } return false; };

// A player as connect.js uses it: state, queue, time, transport, listeners.
function fakePlayer(tracks) {
    const calls = [];
    const listeners = new Set();
    let ids = [];
    let pos = 0;
    let playing = false;
    let t = 0;
    let volume = 0.8;
    let hand = [];
    const audio = { listeners: {}, addEventListener(e, f) { (this.listeners[e] ||= []).push(f); }, removeEventListener(e, f) { this.listeners[e] = (this.listeners[e] || []).filter((x) => x !== f); }, fire(e) { for (const f of this.listeners[e] || []) f(); } };
    const st = () => ({ track: ids[pos] || '', trackData: ids[pos] ? tracks[ids[pos]] : null, playing, volume, shuffle: false, duration: 300, time: t, ctx: { title: 'Mix' } });
    const tell = () => { for (const f of listeners) f(st()); };
    return {
        calls, _audio: audio,
        state: st, time: () => t,
        queue: () => ({ queue: hand.slice(), next: ids.slice(pos + 1) }),
        on: (f) => { listeners.add(f); return () => listeners.delete(f); },
        play: async () => { calls.push('play'); playing = true; tell(); },
        pause: () => { calls.push('pause'); playing = false; tell(); },
        toggle: async () => { calls.push('toggle'); playing = !playing; tell(); },
        next: () => { calls.push('next'); pos = Math.min(ids.length - 1, pos + 1); tell(); },
        prev: () => { calls.push('prev'); pos = Math.max(0, pos - 1); tell(); },
        seek: (s) => { calls.push('seek:' + s); t = s; tell(); },
        setVolume: (v) => { calls.push('volume:' + v); volume = v; tell(); },
        playTracks: (list, i) => { calls.push('playTracks:' + list.join(',') + '@' + i); ids = list; pos = i; playing = true; tell(); },
        // What follows changes, the song playing stays (a lane chosen: replaceUpcoming).
        setNext: (list) => { ids = [...ids.slice(0, pos + 1), ...list]; tell(); },
        // Songs queued by hand (« Ajouter à la file »).
        setQueue: (list) => { hand = list.slice(); tell(); },
    };
}

export async function connectTests(test) {
    await test('kaona connect: a Spotify playlist asked from the website plays shuffled, found by its id or its name', async () => {
        const accountStore = (() => { let v = {}; return { get: async () => v, set: async (x) => { v = x; } }; })();
        const toasts = [];
        const make = async (name, id, library) => {
            const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:pp:' + name });
            const kaona = createKaonaClient({ db, accountStore });
            await kaona.load();
            await kaona.requestMagicLink('connect-playlist@example.org');
            const player = fakePlayer({});
            const connect = createConnect({ getPlayer: () => player, library: { deviceId: id, portableRef: (x) => x, idFromRef: (x) => x, playerTrack: async () => ({}), ...library }, kaona, deviceName: name, kind: 'desktop', toast: (t) => toasts.push(t) });
            return { player, connect };
        };
        const lists = [
            { id: 'sp1:37i9', serverId: 'sp1', subId: 'pl0topHits0000000000001', title: 'Today’s Top Hits' },
            { id: 'jf:9', serverId: 'jf', subId: '9', title: 'Soirée' },
            { id: 'sp1:chill', serverId: 'sp1', subId: 'chill1', title: 'Chill 🌙' },
            { id: 'jf:20', serverId: 'jf', subId: '20', title: 'Chill' },
            { id: 'jf:21', serverId: 'jf', subId: '21', title: 'Chill (FLAC)' },
            { id: 'jf:30', serverId: 'jf', subId: '30', title: 'nocturne++ (FLAC)' },
            { id: 'jf:31', serverId: 'jf', subId: '31', title: 'nocturne (FLAC)' },
            { id: 'jf:32', serverId: 'jf', subId: '32', title: 'nocturne (archive) (FLAC)' },
        ];
        const songs = { 'sp1:37i9': [{ id: 's1' }, { id: 's2', unavailable: true }, { id: 's3' }], 'jf:9': [{ id: 'j1' }], 'jf:21': [{ id: 'f1' }], 'jf:30': [{ id: 'pp' }], 'jf:31': [{ id: 'e1' }], 'jf:32': [{ id: 'ar' }], 'jf:20': [{ id: 'm1' }], 'sp1:chill': [{ id: 'c1' }] };
        const pc = await make('PC', 'kaona-pp-pc', {
            serverPlaylists: () => lists,
            serverById: (id) => ({ sp1: { kind: 'spotify' }, jf: { kind: 'jellyfin' } })[id],
            serverPlaylistTracks: async (id) => songs[id] || [],
        });
        const site = await make('site.example/nowplaying', 'kaona-pp-site', {});
        pc.connect.start();
        site.connect.start();
        await site.connect.send('kaona-pp-pc', 'playPlaylist', { service: 'spotify', id: 'pl0topHits0000000000001', name: 'Top', shuffle: true });
        assert.ok(await until(() => pc.player.calls.includes('playTracks:s1,s3@0')), 'its playable songs, from the start');
        assert.ok(toasts.some((x) => /Today’s Top Hits/.test(x)), 'said, with its name');
        // Not known by its id here: its name; nowhere: said.
        await site.connect.send('kaona-pp-pc', 'playPlaylist', { service: 'spotify', id: 'unknown', name: 'soirée' });
        assert.ok(await until(() => pc.player.calls.includes('playTracks:j1@0')), 'found by its name');
        // The Spotify playlist's twin on Jellyfin, its FLAC version first.
        await site.connect.send('kaona-pp-pc', 'playPlaylist', { service: 'spotify', id: 'chill1', name: 'Chill 🌙' });
        assert.ok(await until(() => pc.player.calls.includes('playTracks:f1@0')), 'the Jellyfin twin, in FLAC, before Spotify');
        // « nocturne » is neither « nocturne++ » nor « nocturne (archive) ».
        await site.connect.send('kaona-pp-pc', 'playPlaylist', { service: 'spotify', id: 'el', name: 'nocturne' });
        assert.ok(await until(() => pc.player.calls.includes('playTracks:e1@0')), 'nocturne (FLAC), not nocturne++ nor the archive');
        const before = toasts.length;
        await site.connect.send('kaona-pp-pc', 'playPlaylist', { service: 'spotify', id: 'nope', name: 'Absente' });
        assert.ok(await until(() => toasts.slice(before).some((x) => /Absente/.test(x)), 12000), 'missing: said');
        pc.connect.stop && pc.connect.stop();
        site.connect.stop && site.connect.stop();
    });

    await test('kaona connect: while Spotify is strict, a Spotify playlist asked from elsewhere plays from Spotify or not at all', async () => {
        const lists = [
            { id: 'splaylist:spx:pl1', serverId: 'spx', subId: 'pl1', title: 'Soirée' },
            { id: 'splaylist:srv:9', serverId: 'srv', subId: '9', title: 'Soirée (FLAC)' },
            { id: 'splaylist:srv:10', serverId: 'srv', subId: '10', title: 'Matin' },
        ];
        // What one order played, or what was said.
        const ask = async (strict, args) => {
            setStrictRule(() => strict);
            const played = [];
            const said = [];
            const player = { state: () => ({ track: null }), queue: () => ({ queue: [], next: [] }), on: () => () => {}, pause() {}, playTracks: (ids) => { played.push(...ids); } };
            const library = { deviceId: 'kaona-essai', portableRef: () => null, idFromRef: () => null, serverPlaylists: () => lists, serverById: (id) => ({ kind: id === 'spx' ? 'spotify' : 'jellyfin' }), serverPlaylistTracks: async (id) => [{ id: 'de:' + id }] };
            let on = true;
            const orders = [{ seq: 1, cmd: 'playPlaylist', args }];
            const kaona = { isSignedIn: () => on, connectPresence: async () => {}, connectDevices: ({ wait } = {}) => (wait ? new Promise(() => {}) : Promise.resolve({ devices: [], version: 1 })), connectInbox: (id, { after } = {}) => (after === undefined ? Promise.resolve({ seq: 0 }) : orders.length ? Promise.resolve({ commands: orders.splice(0), seq: 1 }) : new Promise(() => {})) };
            const connect = createConnect({ getPlayer: () => player, library, kaona, deviceName: 'essai', toast: (m) => said.push(m) });
            connect.start();
            const until = Date.now() + 12000; // it waits eight seconds for the lists before it says « missing »
            while (!played.length && !said.length && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
            on = false;
            return played.length ? played : said;
        };
        try {
            const soiree = { service: 'spotify', id: 'pl1', name: 'Soirée' };
            assert.deepEqual(await ask(true, soiree), ['de:splaylist:spx:pl1'], 'Spotify’s own, not the server’s of the same name');
            assert.deepEqual(await ask(true, { id: 'pl1' }), ['de:splaylist:spx:pl1'], 'the same when the order does not say the service');
            assert.deepEqual(await ask(true, { service: 'spotify', id: 'inconnue', name: 'soirée' }), ['de:splaylist:spx:pl1'], 'by its name, at Spotify');
            assert.match((await ask(true, { service: 'spotify', id: 'inconnue', name: 'Matin' })).join(), /« Matin »/, 'not at Spotify: said, nothing else plays');
            assert.deepEqual(await ask(false, soiree), ['de:splaylist:srv:9'], 'the administrator, as before');
            assert.deepEqual(await ask(false, { service: 'spotify', id: 'inconnue', name: 'Matin' }), ['de:splaylist:srv:10']);
        } finally { setStrictRule(null); }
    });

    await test('kaona connect: the phone drives the PC, takes its queue, hands its own', async () => {
        const accountStore = (() => { let v = {}; return { get: async () => v, set: async (x) => { v = x; } }; })();
        const songs = { a: { title: 'One More Time', artist: 'Daft Punk', cover: 'https://i.scdn.co/image/a' }, b: { title: 'Digital Love', artist: 'Daft Punk' }, c: { title: 'Lever', artist: 'Lumière Test' } };
        const toasts = [];
        const device = async (name, id) => {
            const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:cx:' + name });
            const kaona = createKaonaClient({ db, accountStore });
            await kaona.load();
            await kaona.requestMagicLink('connect-test@example.org');
            // Portable references are the same on both devices here.
            const library = { deviceId: id, portableRef: (x) => 'src:acc:' + x, idFromRef: (r) => String(r).replace('src:acc:', ''), playerTrack: async () => ({}) };
            const player = fakePlayer(songs);
            const connect = createConnect({ getPlayer: () => player, library, kaona, deviceName: name, kind: name === 'PC' ? 'desktop' : 'mobile', toast: (t) => toasts.push(t) });
            return { kaona, library, player, connect };
        };
        const pc = await device('PC', 'kaona-pc-test');
        const phone = await device('iPhone', 'kaona-phone-test');
        pc.player.playTracks(['a', 'b', 'c'], 0);
        pc.connect.start();
        phone.connect.start();

        // The phone sees the PC, and what it plays.
        let seen = [];
        const stop = phone.connect.watch((ds) => { seen = ds; });
        assert.ok(await until(() => seen.some((d) => d.id === 'kaona-pc-test' && d.state.track)), 'the PC is listed');
        const pcCard = seen.find((d) => d.id === 'kaona-pc-test');
        assert.equal(pcCard.name, 'PC');
        assert.equal(pcCard.kind, 'desktop');
        assert.equal(pcCard.state.track.title, 'One More Time');
        assert.deepEqual(pcCard.state.refs, ['src:acc:a', 'src:acc:b', 'src:acc:c'], 'its queue, as portable references');
        assert.ok(!seen.some((d) => d.id === 'kaona-phone-test'), 'not itself');

        // Orders: pause, next, position, volume.
        for (const [cmd, args] of [['pause'], ['next'], ['seek', { seconds: 42 }], ['volume', { value: 0.3 }]]) await phone.connect.send('kaona-pc-test', cmd, args);
        assert.ok(await until(() => pc.player.calls.includes('volume:0.3')), 'the PC obeyed');
        assert.deepEqual(pc.player.calls.slice(1), ['pause', 'next', 'seek:42', 'volume:0.3']);
        assert.ok(await until(() => { const d = seen.find((x) => x.id === 'kaona-pc-test'); return d && !d.state.playing && d.state.track.title === 'Digital Love'; }), 'and the phone sees it paused on the next song');

        // The clock paused while YouTube or Spotify starts: the phone still sees « lecture ».
        pc.connect.setStarting(() => true);
        await pc.connect.publish();
        assert.ok(await until(() => { const x = seen.find((y) => y.id === 'kaona-pc-test'); return x && x.state.playing; }), 'starting counts as playing');
        pc.connect.setStarting(null);
        await pc.connect.publish();
        assert.ok(await until(() => { const x = seen.find((y) => y.id === 'kaona-pc-test'); return x && !x.state.playing; }));

        // « Écouter ici »: the PC's queue plays on the phone, where it was; the PC pauses.
        pc.player.calls.length = 0;
        const d = seen.find((x) => x.id === 'kaona-pc-test');
        await phone.connect.takeOver(d);
        assert.ok(phone.player.calls.some((c) => c.startsWith('playTracks:b,c@0')), 'from the song it was on, with what follows');
        assert.ok(await until(() => pc.player.calls.includes('pause')), 'paused on the PC');

        // « Envoyer ma lecture »: the phone's queue goes to the PC; the phone pauses.
        await phone.connect.handOver(d);
        assert.ok(phone.player.calls.includes('pause'));
        // Said at once, and paused even though the song it took over is still « arriving »
        // (no loadedmetadata here): the PC must not see the phone playing when it hands the sound back (below).
        const phoneSeenByPc = () => pc.connect.others.find((o) => o.id === 'kaona-phone-test');
        assert.ok(await until(() => { const x = phoneSeenByPc(); return x && x.state && !x.state.playing && x.state.track; }), 'the PC sees the phone paused');
        assert.ok(await until(() => pc.player.calls.some((c) => c.startsWith('playTracks:'))), 'the PC plays it');
        assert.ok(pc.player.calls.find((c) => c.startsWith('playTracks:')).startsWith('playTracks:b,c@0'));
        assert.ok(toasts.some((t) => /envoyée par iPhone/.test(t)), 'the PC says who sent it');

        // The PC sent its sound to the Android and shows it
        // playing; « next » there, then « Envoyer » to the iPhone from the PC.
        // What goes is the Android's song, where it is, and the Android stops;
        // the PC's own older song stays paused.
        const android = await device('Android', 'kaona-android-test');
        android.connect.start();
        const iphone = phone;
        android.player.playTracks(['a', 'b', 'c'], 0);
        android.player.seek(30);
        pc.player.playTracks(['c'], 0);
        pc.player.pause();
        await pc.connect.publish();
        await android.connect.publish();
        let pcSees = [];
        const stopPc = pc.connect.watch((ds) => { pcSees = ds; });
        await pc.connect.send('kaona-android-test', 'next');
        assert.ok(await until(() => { const x = pcSees.find((y) => y.id === 'kaona-android-test'); return x && x.state.playing && x.state.track.title === 'Digital Love'; }), 'the PC sees the Android on its next song');
        await pc.connect.send('kaona-android-test', 'seek', { seconds: 61 });
        assert.ok(await until(() => android.player.calls.includes('seek:61')));
        await android.connect.publish();
        iphone.player.calls.length = 0;
        pc.player.calls.length = 0;
        await pc.connect.handOver(pcSees.find((x) => x.id === 'kaona-iphone-test') || { id: 'kaona-phone-test', name: 'iPhone' });
        assert.ok(await until(() => iphone.player.calls.some((c) => c.startsWith('playTracks:'))), 'the iPhone plays');
        assert.ok(iphone.player.calls.find((c) => c.startsWith('playTracks:')).startsWith('playTracks:b,c@0'), 'the Android’s song, not the PC’s older one');
        assert.ok(await until(() => { const x = pcSees.find((y) => y.id === 'kaona-phone-test'); return x && x.state.track && x.state.track.title === 'Digital Love' && x.state.positionMs >= 60000; }), 'the PC sees the iPhone where it was sent, not at 0:00, while it loads');
        assert.ok(iphone.player.calls.includes('seek:61') || await until(() => { iphone.player._audio.fire('loadedmetadata'); return iphone.player.calls.includes('seek:61'); }), 'where the Android was');
        assert.equal(android.player.state().playing, false, 'the Android stopped');
        assert.ok(!pc.player.calls.some((c) => c === 'play' || c.startsWith('playTracks:')), 'the PC stays silent');
        stopPc();

        // A device gone: the order is refused, plainly.
        await assert.rejects(phone.connect.send('kaona-nobody', 'play'), /plus en ligne/);
        stop();
        await phone.kaona.signOut();
        await pc.kaona.signOut();
        // Signed out, its loops end: else they keep the tests from exiting.
        await android.kaona.signOut();
    });

    await test('kaona connect: what follows changed on the PC, its song the same (a lane chosen): it goes up at once, and « Écouter ici » takes the new list, not the songs set aside', async () => {
        const accountStore = (() => { let v = {}; return { get: async () => v, set: async (x) => { v = x; } }; })();
        const songs = { a: { title: 'One More Time', artist: 'Daft Punk' }, b: { title: 'Digital Love', artist: 'Daft Punk' }, c: { title: 'Lever', artist: 'Lumière Test' } };
        const device = async (name, id) => {
            const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:cxl:' + name });
            const kaona = createKaonaClient({ db, accountStore });
            await kaona.load();
            await kaona.requestMagicLink('connect-lanes@example.org');
            const library = { deviceId: id, portableRef: (x) => 'src:acc:' + x, idFromRef: (r) => String(r).replace('src:acc:', ''), playerTrack: async () => ({}) };
            const player = fakePlayer(songs);
            const connect = createConnect({ getPlayer: () => player, library, kaona, deviceName: name, kind: name === 'PC' ? 'desktop' : 'mobile' });
            return { kaona, player, connect };
        };
        const pc = await device('PC', 'kaona-pc-lanes');
        const phone = await device('iPhone', 'kaona-phone-lanes');
        pc.player.playTracks(['a', 'b', 'c'], 0);
        pc.connect.start();
        phone.connect.start();
        let seen = [];
        const stop = phone.connect.watch((ds) => { seen = ds; });
        const card = () => seen.find((d) => d.id === 'kaona-pc-lanes');
        const refs = () => String((card() && card().state.refs) || '');
        assert.ok(await until(() => refs() === 'src:acc:a,src:acc:b,src:acc:c'), 'the PC’s queue');
        pc.player.setNext(['x', 'y']);
        assert.ok(await until(() => refs() === 'src:acc:a,src:acc:x,src:acc:y'), 'the new list, at once (' + refs() + ')');
        phone.player.calls.length = 0;
        await phone.connect.takeOver(card());
        assert.ok(phone.player.calls.some((c) => c === 'playTracks:a,x,y@0'), 'the list as it is now: ' + phone.player.calls.join(' '));
        stop();
        await phone.kaona.signOut();
        await pc.kaona.signOut();
    });

    await test('kaona connect: a lane chosen behind eleven songs queued by hand still goes up (the key spans what queueRefs publishes)', async () => {
        const accountStore = (() => { let v = {}; return { get: async () => v, set: async (x) => { v = x; } }; })();
        const songs = { a: { title: 'One More Time', artist: 'Daft Punk' } };
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:cxq:PC' });
        const kaona = createKaonaClient({ db, accountStore });
        await kaona.load();
        await kaona.requestMagicLink('connect-queued@example.org');
        const library = { deviceId: 'kaona-pc-queued', portableRef: (x) => 'src:acc:' + x, idFromRef: (r) => String(r).replace('src:acc:', ''), playerTrack: async () => ({}) };
        const player = fakePlayer(songs);
        const connect = createConnect({ getPlayer: () => player, library, kaona, deviceName: 'PC', kind: 'desktop' });
        const hand = Array.from({ length: 11 }, (_, i) => 'q' + (i + 1));
        player.playTracks(['a', 'own1', 's1', 's2', 's3'], 0);
        player.setQueue(hand);
        connect.start();
        const refs = async () => { const all = await kaona.connectDevices().catch(() => ({})); const d = (all.devices || []).find((x) => x.id === 'kaona-pc-queued'); return String((d && d.state && d.state.refs) || ''); };
        const want = (rest) => ['a', ...hand, 'own1', ...rest].map((x) => 'src:acc:' + x).join(',');
        assert.ok(await until(async () => (await refs()) === want(['s1', 's2', 's3'])), 'the PC’s queue');
        player.setNext(['own1', 'l1', 'l2']);
        assert.ok(await until(async () => (await refs()) === want(['l1', 'l2'])), 'the chosen lane, at once (' + (await refs()) + ')');
        await kaona.signOut();
    });
    await test('kaona connect: shuffle, repeat and like from another device; what comes next is shown (the website’s now playing)', async () => {
        const accountStore = (() => { let v = {}; return { get: async () => v, set: async (x) => { v = x; } }; })();
        const songs = { a: { title: 'One More Time', artist: 'Daft Punk' }, b: { title: 'Digital Love', artist: 'Daft Punk' }, c: { title: 'Lever', artist: 'Lumière Test' } };
        const device = async (name, id, extra = {}) => {
            const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:cxc:' + name });
            const kaona = createKaonaClient({ db, accountStore });
            await kaona.load();
            await kaona.requestMagicLink('connect-controls@example.org');
            const library = { deviceId: id, portableRef: (x) => 'src:acc:' + x, idFromRef: (r) => String(r).replace('src:acc:', ''), playerTrack: async () => ({}), ...extra };
            const player = fakePlayer(songs);
            return { kaona, library, player, connect: createConnect({ getPlayer: () => player, library, kaona, deviceName: name }) };
        };
        // The PC's player turns shuffle and repeat; its library knows hearts.
        const likes = new Set();
        const changes = new Set();
        const pc = await device('PC', 'kaona-pc-controls', {
            getTrackSync: (id) => songs[id] || null,
            isLiked: (id) => likes.has(id),
            toggleLike: (id) => { if (likes.has(id)) likes.delete(id); else likes.add(id); for (const f of changes) f('likes'); },
            onChange: (f) => { changes.add(f); return () => changes.delete(f); },
        });
        let shuffle = false;
        let repeat = 'off';
        const state = pc.player.state;
        pc.player.state = () => ({ ...state(), shuffle, repeat });
        pc.player.toggleShuffle = () => { shuffle = !shuffle; return shuffle; };
        pc.player.cycleRepeat = () => { repeat = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off'; return repeat; };
        const phone = await device('iPhone', 'kaona-phone-controls');
        pc.player.playTracks(['a', 'b', 'c'], 0);
        pc.connect.start();
        phone.connect.start();
        const card = async () => ((await phone.kaona.connectDevices().catch(() => ({}))).devices || []).find((x) => x.id === 'kaona-pc-controls');

        assert.ok(await until(async () => { const d = await card(); return d && d.state.track; }), 'the PC is listed');
        const first = await card();
        assert.equal(first.state.repeat, 'off');
        assert.equal(first.state.liked, false);
        assert.deepEqual(first.state.upNext, [{ ref: 'src:acc:b', title: 'Digital Love', artist: 'Daft Punk', cover: '' }, { ref: 'src:acc:c', title: 'Lever', artist: 'Lumière Test', cover: '' }]);

        await phone.connect.send('kaona-pc-controls', 'shuffle', { value: true });
        await phone.connect.send('kaona-pc-controls', 'repeat', { mode: 'one' });
        await phone.connect.send('kaona-pc-controls', 'like', { value: true });
        assert.ok(await until(() => likes.has('a')), 'the heart is given on the PC');
        assert.equal(shuffle, true);
        assert.equal(repeat, 'one', 'turned twice, to « one »');
        assert.ok(await until(async () => { const d = await card(); return d.state.liked && d.state.shuffle && d.state.repeat === 'one'; }), 'and the phone sees it');

        // Asked again: nothing turns (shuffle on stays on, the heart stays).
        await phone.connect.send('kaona-pc-controls', 'shuffle', { value: true });
        await phone.connect.send('kaona-pc-controls', 'like', { value: true });
        await phone.connect.send('kaona-pc-controls', 'repeat', { mode: 'off' });
        assert.ok(await until(() => repeat === 'off'));
        assert.equal(shuffle, true);
        assert.ok(likes.has('a'));
        await pc.kaona.signOut();
        await phone.kaona.signOut();
    });
    await test('kaona connect: back on screen, the inbox is looked at at once, each order run once (Quick Connect late on the iPhone)', async () => {
        const had = Object.getOwnPropertyDescriptor(globalThis, 'document');
        const fns = [];
        const doc = { hidden: true, addEventListener: (e, f) => { if (e === 'visibilitychange') fns.push(f); }, removeEventListener: () => {} };
        Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
        try {
            let hang = null;
            const order = { seq: 5, from: 'tv', cmd: 'pause', args: {} };
            let pending = [];
            const kaona = {
                isSignedIn: () => true,
                connectPresence: async () => ({}),
                connectDevices: async ({ wait } = {}) => (wait ? new Promise(() => {}) : { version: 1, devices: [] }),
                connectInbox: async (id, { after, wait } = {}) => {
                    if (after === undefined) return { seq: 4, commands: [] };
                    if (wait) return new Promise((r) => { hang = r; }); // a dead connection
                    return { seq: 5, commands: pending };
                },
            };
            const player = fakePlayer({});
            const connect = createConnect({ getPlayer: () => player, library: { deviceId: 'iphone', portableRef: (x) => x, idFromRef: (x) => x, playerTrack: async () => ({}) }, kaona, deviceName: 'iPhone', kind: 'mobile' });
            connect.start();
            assert.ok(await until(() => !!hang), 'waiting');
            pending = [order];
            doc.hidden = false;
            for (const f of fns) f();
            assert.ok(await until(() => player.calls.includes('pause')), 'run on coming back');
            hang({ seq: 5, commands: [order] });
            await new Promise((r) => setTimeout(r, 50));
            assert.equal(player.calls.filter((c) => c === 'pause').length, 1, 'once');
            connect.stop && connect.stop();
        } finally {
            if (had) Object.defineProperty(globalThis, 'document', had); else delete globalThis.document;
        }
    });
}
