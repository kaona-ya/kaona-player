// « Écouter ensemble » (src/app/together.js): the host's room holds the
// Jellyfin key (sent to kaona-api only), the songs are shared before they
// play, the state goes to the engine; a song of another source pauses the
// guests; a guest's own player stops when the session starts.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTogether, parseTogetherLink } from '../src/app/together.js';
import { PROBE_TOKEN } from '../src/app/nas-probe.js';

// kaona-api's order (together.js open): the server's id, then the token asked to kaona-api's Jellyfin, which refuses
// a made-up one. `nasId`: kaona-api's Jellyfin id.
const realOpen = (nasId, answer) => async (b) => {
    if (b.serverId !== nasId) throw Object.assign(new Error('ce serveur Jellyfin n’est pas celui du NAS : l’écoute à plusieurs ne passe que par lui'), { status: 400 });
    if (b.token === PROBE_TOKEN) throw Object.assign(new Error('Jellyfin refuse ce jeton : reconnecte ton serveur dans Kaona'), { status: 400 });
    return answer(b);
};

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const C = 'cccccccccccccccccccccccccccccccc';

export async function togetherTests(test) {
    await test('together: a friend’s Jellyfin is asked about without its key, and its key never goes', async () => {
        const track = { id: 'sub:friend:' + A, source: 'sub', serverId: 'friend', subId: A, title: 'Lever', artist: 'Lumière' };
        const library = {
            getTrackSync: () => track,
            serverById: (id) => ({ id, kind: 'jellyfin' }),
            clientOf: () => ({ token: 'jellyfin-key-of-a-friend', serverId: async () => 'friend-jellyfin' }),
        };
        const sent = [];
        const kaona = { baseUrl: 'https://kaona-api.example', isSignedIn: () => true, togetherState: async () => ({ count: 0 }), togetherOpen: async (b) => { sent.push(b); return realOpen('nas-jellyfin', () => ({ roomId: 'r', guestToken: 'g' }))(b); } };
        const st = { track: track.id, playing: true, duration: 200, time: 1, trackData: track };
        const player = { state: () => st, time: () => 1, queue: () => ({ queue: [], next: [] }), on: () => () => {}, pause() {} };
        const memory = new Map();
        const device = { getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) };
        const tg = createTogether({ library, kaona, platform: { kind: 'tauri', mobile: false, os: 'windows' }, getPlayer: () => player, toast() {}, device });
        await assert.rejects(tg.start());
        assert.deepEqual(sent.map((b) => b.token), [PROBE_TOKEN], 'only the made-up token');
        assert.equal(memory.size, 0);
    });

    await test('together: a room with the key on the server only, songs shared before they play', async () => {
        const tracks = {
            ['sub:jf:' + A]: { id: 'sub:jf:' + A, source: 'sub', serverId: 'jf', subId: A, title: 'Lever', artist: 'Lumière' },
            ['sub:jf:' + B]: { id: 'sub:jf:' + B, source: 'sub', serverId: 'jf', subId: B, title: 'Brume', artist: 'Lumière' },
            ['sub:jf:' + C]: { id: 'sub:jf:' + C, source: 'sub', serverId: 'jf', subId: C, title: 'Zénith', artist: 'Lumière' },
            'sub:sc:1': { id: 'sub:sc:1', source: 'sub', serverId: 'sc', subId: '1', service: 'soundcloud', title: 'Nuage', artist: 'X' },
        };
        const library = {
            getTrackSync: (id) => tracks[id] || null,
            serverById: (id) => ({ id, kind: id === 'jf' ? 'jellyfin' : 'soundcloud' }),
            clientOf: () => ({ token: 'jellyfin-key-of-the-host', serverId: async () => 'nas-jellyfin' }),
        };
        const calls = [];
        const kaona = {
            baseUrl: 'https://kaona-api.example',
            isSignedIn: () => true,
            togetherOpen: async (b) => { calls.push(['open', b]); return realOpen('nas-jellyfin', () => ({ roomId: 'room1234567890abcdef', guestToken: 'guest-token' }))(b); },
            togetherShare: async (id, t) => { calls.push(['share', id, t]); return { ok: true }; },
            togetherClose: async (id) => { calls.push(['close', id]); return { ok: true }; },
            togetherState: async (id, st) => { calls.push(['state', id, st]); return { count: 0 }; },
        };
        const native = [];
        const platform = { os: 'ios', nativeAudio: true, audioCommand: (cmd, args) => native.push([cmd, args]) };
        let st = { track: 'sub:jf:' + A, playing: true, duration: 200, time: 42, trackData: tracks['sub:jf:' + A], ctx: { title: 'Mix' } };
        let queue = ['sub:jf:' + B];
        const listeners = new Set();
        const player = {
            state: () => st, time: () => st.time, queue: () => ({ queue: [], next: queue }),
            on: (f) => { listeners.add(f); return () => listeners.delete(f); },
            pause: () => { st = { ...st, playing: false }; },
        };
        const tg = createTogether({ library, kaona, platform, getPlayer: () => player });
        assert.equal(tg.available, true);

        await tg.start();
        assert.deepEqual(calls[0], ['open', { serverId: 'nas-jellyfin', token: PROBE_TOKEN, tracks: [] }], 'asked about first, without the key');
        assert.deepEqual(calls[1], ['open', { serverId: 'nas-jellyfin', token: 'jellyfin-key-of-the-host', tracks: [A, B] }], 'the key to kaona-api, with the song now and the next');
        calls.splice(0, 1);
        // The iPhone shares a link like the others (Lucas, 3 Nov.): the engine's SharePlay is not asked.
        assert.ok(!native.some(([c]) => c === 'together-start'), 'no SharePlay');
        const shared = native.find(([c]) => c === 'share-text')[1];
        assert.ok(shared.text.includes('https://kaona-api.example/ensemble/room1234567890abcdef#guest-token'), 'the link, through the share sheet');
        assert.equal(tg.mode, 'link');
        assert.ok(!JSON.stringify(native).includes('jellyfin-key-of-the-host'), 'never to the phone of the guest');
        const stateOf = () => calls.filter((c) => c[0] === 'state').at(-1)[2];
        const state = stateOf();
        assert.deepEqual([state.itemId, state.positionMs, state.playing], [A, 42000, true]);

        // The next song: shared before its state goes.
        st = { ...st, track: 'sub:jf:' + C, trackData: tracks['sub:jf:' + C], time: 0 };
        queue = [];
        for (const f of listeners) f(st);
        await new Promise((r) => setTimeout(r, 0));
        assert.deepEqual(calls.find((c) => c[0] === 'share'), ['share', 'room1234567890abcdef', [C]]);
        assert.equal(stateOf().itemId, C);

        // A SoundCloud song: not shared, the guests pause.
        st = { ...st, track: 'sub:sc:1', trackData: tracks['sub:sc:1'] };
        for (const f of listeners) f(st);
        await new Promise((r) => setTimeout(r, 0));
        assert.equal(stateOf().itemId, null);

        await tg.stop();
        assert.deepEqual(calls.at(-1), ['close', 'room1234567890abcdef']);
        assert.ok(!native.some(([c]) => c === 'together-stop'), 'by a link: nothing to stop in the engine');
        assert.equal(tg.hosting, false);

        // A guest: its own song stops when the session starts.
        st = { ...st, playing: true };
        tg.onEvent({ role: 'guest', event: 'joined' });
        assert.equal(st.playing, false);
        tg.onEvent({ role: 'guest', event: 'state', title: 'Lever', artist: 'Lumière', playing: true, shareable: true });
        assert.equal(tg.status.title, 'Lever');
        tg.onEvent({ role: 'guest', event: 'ended' });
        assert.equal(tg.status, null);
    });
    await test('together on the desktop: a link to give, no share sheet, the state to kaona-api', async () => {
        const track = { id: 'sub:jf:' + A, source: 'sub', serverId: 'jf', subId: A, title: 'Lever', artist: 'Lumière' };
        const library = {
            getTrackSync: (id) => (id === track.id ? track : null),
            serverById: (id) => ({ id, kind: 'jellyfin' }),
            clientOf: () => ({ token: 'jellyfin-key-of-the-host', serverId: async () => 'nas-jellyfin' }),
        };
        const states = [];
        const kaona = {
            baseUrl: 'https://kaona-api.example',
            isSignedIn: () => true,
            togetherOpen: realOpen('nas-jellyfin', () => ({ roomId: 'room1234567890abcdef', guestToken: 'guest-token-0123456789abc' })),
            togetherShare: async () => ({ ok: true }),
            togetherState: async (id, s) => { states.push(s); return { count: 1 }; },
            togetherClose: async () => ({ ok: true }),
            togetherGuestState: async () => ({ state: null, count: 1 }),
        };
        const native = [];
        const st = { track: track.id, playing: true, duration: 200, time: 10, trackData: track };
        const player = { state: () => st, time: () => st.time, queue: () => ({ queue: [], next: [] }), on: () => () => {}, pause() {} };
        for (const os of ['macos', 'windows']) {
            const platform = { kind: 'tauri', mobile: false, desktop: true, os, audioCommand: (cmd, args) => native.push([cmd, args]) };
            const tg = createTogether({ library, kaona, platform, getPlayer: () => player, toast() {} });
            assert.equal(tg.available, true, os);
            assert.equal(tg.mode, 'link');
            await tg.start();
            assert.equal(tg.link, 'https://kaona-api.example/ensemble/room1234567890abcdef#guest-token-0123456789abc');
            assert.equal(native.length, 0, os + ': no share sheet, no native command');
            assert.equal(states.at(-1).itemId, A);
            await tg.stop();
            assert.equal(tg.link, '');
        }
        // The web version and a phone without Kaona ID stay as they were.
        const web = createTogether({ library, kaona, platform: { kind: 'web', mobile: false, os: 'windows' }, getPlayer: () => player });
        assert.equal(web.available, false);
        // A friend's link joins, on the desktop too.
        const guest = createTogether({ library, kaona, platform: { kind: 'tauri', mobile: false, os: 'macos' }, getPlayer: () => player, toast() {} });
        assert.equal(guest.join('kaona://ensemble/room1234567890abcdef#guest-token-0123456789abc'), true);
        assert.equal(guest.status.role, 'guest');
        guest.leave();
        assert.equal(guest.join('https://example.org/nothing'), false);
    });
    await test('together in Kaona Player (iPhone): kaonaplayer://ensemble/… joins, the invitation names Kaona Player, Kaona Music alone says Kaona Music', async () => {
        const room = 'room1234567890abcdef';
        const token = 'guest-token-0123456789abc';
        const page = `https://kaona-api.example/ensemble/${room}#${token}`;
        for (const link of [`kaonaplayer://ensemble/${room}#${token}`, `kaona://ensemble/${room}#${token}`, page, `Écoute avec moi sur Kaona Player : ${page}`]) {
            assert.deepEqual(parseTogetherLink(link), { roomId: room, token }, link);
        }
        // The other links of the scheme (KaonaEntry), a room without its token, a room too short: not a room.
        for (const link of ['kaonaplayer://share', 'kaonaplayer://spotify-callback?code=x', 'kaonaplayer://bascule', `kaonaplayer://ensemble/${room}`, `kaonaplayer://ensemble/short#${token}`, '', null]) {
            assert.equal(parseTogetherLink(link), null, String(link));
        }

        const track = { id: 'sub:jf:' + A, source: 'sub', serverId: 'jf', subId: A, title: 'Lever', artist: 'Lumière' };
        const library = {
            getTrackSync: (id) => (id === track.id ? track : null),
            serverById: (id) => ({ id, kind: 'jellyfin' }),
            clientOf: () => ({ token: 'jellyfin-key-of-the-host', serverId: async () => 'nas-jellyfin' }),
        };
        const kaona = {
            baseUrl: 'https://kaona-api.example',
            isSignedIn: () => true,
            togetherOpen: realOpen('nas-jellyfin', () => ({ roomId: room, guestToken: token })),
            togetherShare: async () => ({ ok: true }),
            togetherState: async () => ({ count: 0 }),
            togetherClose: async () => ({ ok: true }),
            togetherGuestState: async () => ({ state: null, count: 1 }),
        };
        const st = { track: track.id, playing: true, duration: 200, time: 10, trackData: track };
        const player = { state: () => st, time: () => st.time, queue: () => ({ queue: [], next: [] }), on: () => () => {}, pause() {} };
        // `schemes`: what kaona-api says its /ensemble page opens (none said: an older one, kaona:// only).
        const invitation = async (extra, schemes = ['kaona', 'kaonaplayer']) => {
            const native = [];
            const platform = { os: 'ios', nativeAudio: true, audioCommand: (cmd, args) => native.push([cmd, args]) };
            const api = { ...kaona, togetherOpen: realOpen('nas-jellyfin', () => ({ roomId: room, guestToken: token, ...(schemes ? { schemes } : {}) })) };
            const tg = createTogether({ library, kaona: api, platform, getPlayer: () => player, toast() {}, ...extra });
            await tg.start();
            await tg.stop();
            return native.find(([c]) => c === 'share-text')[1].text;
        };
        assert.equal(await invitation({ inPlayer: () => true }), `Écoute avec moi sur Kaona Player : ${page}`);
        assert.equal(await invitation({ inPlayer: () => false }), `Écoute avec moi sur Kaona Player : ${page}`);
        // Not told: asked of the page itself.
        assert.equal(await invitation({}), `Écoute avec moi sur Kaona Player : ${page}`);
        // Even with legacy schemes, the user-facing app name is always Kaona Player (hand-over note 22).
        assert.equal(await invitation({ inPlayer: () => true }, null), `Écoute avec moi sur Kaona Player : ${page}`);
        assert.equal(await invitation({ inPlayer: () => true }, ['kaona']), `Écoute avec moi sur Kaona Player : ${page}`);
        assert.equal(await invitation({ inPlayer: () => true }, 'kaonaplayer'), `Écoute avec moi sur Kaona Player : ${page}`, 'a list, nothing else');

        const guest = createTogether({ library, kaona, platform: { os: 'ios', nativeAudio: true, audioCommand() {} }, getPlayer: () => player, toast() {} });
        assert.equal(guest.join(`kaonaplayer://ensemble/${room}#${token}`), true);
        assert.equal(guest.status.role, 'guest');
        guest.leave();
        assert.equal(guest.join('kaonaplayer://share'), false);
    });

    // A link opened from elsewhere asks first; nothing paused nor followed before the yes.
    await test('together: a link opened from elsewhere asks before it pauses the music and follows the room', async () => {
        const room = 'room1234567890abcdef';
        const token = 'guest-token-0123456789abc';
        const kaona = { baseUrl: 'https://kaona-api.example', isSignedIn: () => true, togetherGuestState: async () => ({ state: null, count: 1 }) };
        let playing = true;
        const player = { state: () => ({ playing, track: 'x' }), time: () => 0, queue: () => ({ queue: [], next: [] }), on: () => () => {}, pause() { playing = false; } };
        let answer;
        const asked = [];
        const tg = createTogether({ library: {}, kaona, platform: { os: 'windows', kind: 'tauri', mobile: false }, getPlayer: () => player, toast() {}, askJoin: () => { asked.push(1); return new Promise((r) => { answer = r; }); } });
        assert.equal(tg.join(`kaona://ensemble/${room}#${token}`), true, 'taken as a link');
        await new Promise((r) => setTimeout(r, 0));
        assert.equal(asked.length, 1);
        assert.equal(playing, true, 'not paused while asked');
        assert.notEqual((tg.status || {}).role, 'guest');
        answer(false);
        await new Promise((r) => setTimeout(r, 0));
        assert.equal(playing, true, 'no: nothing changes');
        assert.notEqual((tg.status || {}).role, 'guest');
        // Yes: paused, a guest of the room.
        tg.join(`kaona://ensemble/${room}#${token}`);
        await new Promise((r) => setTimeout(r, 0));
        answer(true);
        await new Promise((r) => setTimeout(r, 0));
        assert.equal(playing, false);
        assert.equal(tg.status.role, 'guest');
        tg.leave();
        // Pasted in the devices menu by the user: his own answer, not asked again.
        tg.join(`kaona://ensemble/${room}#${token}`, { asked: true });
        assert.equal(asked.length, 2);
        assert.equal(tg.status.role, 'guest');
        tg.leave();
        const src = fs.readFileSync(path.join(ROOT, 'src/app/devices-menu.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'src/app/mobile.js'), 'utf8');
        assert.equal(src.split('join(field.value, { asked: true })').length, 3, 'the two pasted links');
        assert.match(fs.readFileSync(path.join(ROOT, 'src/app/app.js'), 'utf8'), /askJoin: \(\) => askConfirm\(t\('together\.joinAsk'\)/);
    });
    await test('Kaona Player on the iPhone has its own scheme: kaonaplayer:// declared, opened by « Partager » and by Spotify, taken by KaonaEntry; Kaona Music’s two are left to it', () => {
        const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
        const apple = 'src-tauri/gen/apple/';
        const yml = read(apple + 'project.yml');
        const schemes = [...yml.matchAll(/CFBundleURLSchemes: \[([^\]]*)\]/g)].map((m) => m[1].trim());
        assert.deepEqual(schemes, ['kaonaplayer'], 'one scheme, not Kaona Music’s kaona or kaona-player');
        // The committed Info.plist is what Xcode builds with: written by « xcodegen generate » from project.yml.
        const plist = read(apple + 'kaona-app_iOS/Info.plist');
        const declared = /<key>CFBundleURLSchemes<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(plist);
        assert.ok(declared, 'Info.plist regenerated after project.yml (xcodegen generate, on the Mac)');
        assert.deepEqual([...declared[1].matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1]), ['kaonaplayer']);
        // « Partager › Kaona Player »: its name apart from Kaona Music’s « Kaona », and Kaona Player to the front.
        assert.match(read(apple + 'KaonaShare/Info.plist'), /<key>CFBundleDisplayName<\/key>\s*<string>Kaona Player<\/string>/);
        const share = read(apple + 'KaonaShare/ShareViewController.swift');
        assert.match(share, /URL\(string: "kaonaplayer:\/\/share"\)/);
        assert.match(read(apple + 'Sources/kaona-app/SpotifyBridge.swift'), /redirect = URL\(string: "kaonaplayer:\/\/spotify-callback"\)!/);
        for (const f of ['KaonaShare/ShareViewController.swift', 'Sources/kaona-app/SpotifyBridge.swift']) {
            assert.ok(!/URL\(string: "kaona(-player)?:\/\//.test(read(apple + f)), f + ': no link of Kaona Music’s');
        }
        const entry = read(apple + 'Sources/kaona-app/KaonaAudio.swift');
        assert.match(entry, /static let scheme = "kaonaplayer"/);
        assert.match(entry, /guard scheme == "kaona" \|\| scheme == Self\.scheme else \{ return false \}/);
        // A room: Music on screen first, then the page.
        assert.match(entry, /url\.host == "ensemble"[\s\S]{0,300}joinTogether\([\s\S]{0,120}music: true\)/);
        assert.match(entry, /url\.host == "share"[\s\S]{0,120}kaonaShareArrived\(\)[\s\S]{0,40}return true/);
        assert.match(entry, /url\.host == "spotify-callback"[\s\S]{0,120}return true/);
        // iOS 27 runs the app on scenes: the link comes to tao's scene delegate, not to the app
        // delegate, and the link that launched the app is in the scene's connection options.
        assert.match(entry, /NSClassFromString\("TaoSceneDelegate"\)/);
        assert.match(entry, /scene\(_:openURLContexts:\)\)[\s\S]{0,300}KaonaEntry\.shared\.open\(c\.url\)/);
        assert.match(entry, /scene\(_:willConnectTo:options:\)\)[\s\S]{0,500}for c in options\.urlContexts \{ _ = KaonaEntry\.shared\.open\(c\.url\) \}/);
        const showMusic = /static let showMusic = "([^"]*)"/.exec(entry);
        assert.ok(showMusic, 'the script that shows Music');
        // What that script does, in the shell and in Kaona Music alone (no shell: nothing).
        const run = (win) => { new Function('window', showMusic[1])(win); return win; };
        const modes = [];
        run({ kaonaPlayer: { mode: 'video', setMode: (m) => modes.push(m) } });
        run({ kaonaPlayer: { mode: 'music', setMode: (m) => modes.push(m) } });
        run({});
        assert.deepEqual(modes, ['music'], 'only from Video, only in Kaona Player');
        // What was shared: Music shown, then handed over; a cold start waits for the page’s first message.
        const bridge = read(apple + 'Sources/kaona-app/ShareBridge.swift');
        assert.match(bridge, /\\\(KaonaEntry\.showMusic\) k\.share\(/);
        assert.match(bridge, /func kaonaShareArrived\(\) \{\r?\n\s+DispatchQueue\.main\.async \{ if watching \{ kaonaCheckShare\(\) \} \}/);
        assert.match(read('player/shell.js'), /const kaonaPlayer = \{\r?\n\s+get mode\(\) \{ return mode; \},\r?\n\s+setMode,/);
    });
}
