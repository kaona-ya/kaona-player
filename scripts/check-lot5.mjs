// Lot 5 « Social B » (22 Nov.): listening together from a conversation (duo-core.js decisions, duo-sync.js engine
// driven by a fake player and a fake clock, nothing audible), the invitations a message carries, the shared
// playlists' helpers, the client's new routes. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createKaonaClient } from '../src/kaona-client/index.js';
import {
    DRIFT_MS, fold, songKey, songSnapshot, duoView, otherOf, versionOf, remotePosition, decideRemote, localChange, localOf,
    parseInvite, duoList, inviteLook, sharedView, sharedList, madeByMe, addedBy, itemsToAdd, moveOf, moved, sharedIdOf,
} from '../src/app/duo-core.js';
import { createDuoSync } from '../src/app/duo-sync.js';

const NIGHTCALL = { title: 'Nightcall', artist: 'Kavinsky', album: 'OutRun', cover: 'https://e-cdns-images.dzcdn.net/images/cover/x/500x500.jpg', durationMs: 258000 };
const pb = (o = {}) => ({ track: NIGHTCALL, positionMs: 10000, playing: true, at: 1000000, by: 'bruno', version: 5, ...o });

export async function lot5Tests(test) {
    await test('lot 5: the client calls the duo and shared playlist routes; the demo answers empty or says it needs an account', async () => {
        const calls = [];
        const fetchImpl = async (url, init = {}) => {
            calls.push([init.method || 'GET', String(url).replace('http://api.test', ''), init.body === undefined ? undefined : JSON.parse(init.body)]);
            return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        };
        const store = new Map([['kaona:session', { token: 'tok', user: { id: 'u', handle: 'me' } }]]);
        const db = { settings: { get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); } } };
        const k = createKaonaClient({ db, baseUrl: 'http://api.test', fetchImpl });
        await k.load();
        await k.duoStart('@bruno'); await k.duoAnswer('d1', 1); await k.duoEnd('d1');
        await k.duoPlayback('d1', { track: { title: 'A' }, positionMs: 1, playing: true, seq: 1 });
        await k.duoRead('d1'); await k.duoRead('d1', { after: 7, wait: true }); await k.myDuos();
        await k.sharedPlaylists(); await k.sharedPlaylist('p1'); await k.sharedCreate('@bruno'); await k.sharedCreate('bruno', 'Nous');
        await k.sharedAdd('p1', [{ title: 'A' }]); await k.sharedAdd('p1', [{ title: 'A' }], 2);
        await k.sharedRemove('p1', 3, 9); await k.sharedMove('p1', 0, 2, 9); await k.sharedRename('p1', 'X'); await k.sharedDelete('p1');
        assert.deepEqual(calls.map((c) => c[0] + ' ' + c[1]), [
            'POST /v1/duo', 'POST /v1/duo/d1/answer', 'DELETE /v1/duo/d1', 'PUT /v1/duo/d1/playback',
            'GET /v1/duo/d1?after=0', 'GET /v1/duo/d1?after=7&wait=1', 'GET /v1/me/duo',
            'GET /v1/me/shared-playlists', 'GET /v1/shared-playlists/p1', 'POST /v1/shared-playlists', 'POST /v1/shared-playlists',
            'POST /v1/shared-playlists/p1/items', 'POST /v1/shared-playlists/p1/items',
            'DELETE /v1/shared-playlists/p1/items/3?v=9', 'POST /v1/shared-playlists/p1/move', 'PUT /v1/shared-playlists/p1', 'DELETE /v1/shared-playlists/p1',
        ]);
        assert.deepEqual(calls[0][2], { with: 'bruno' });
        assert.deepEqual(calls[1][2], { accept: true });
        assert.deepEqual(calls[9][2], { with: 'bruno' });
        assert.deepEqual(calls[10][2], { with: 'bruno', title: 'Nous' });
        assert.deepEqual(calls[11][2], { items: [{ title: 'A' }] });
        assert.deepEqual(calls[12][2], { items: [{ title: 'A' }], at: 2 }, 'the insert position when given');
        assert.deepEqual(calls[14][2], { from: 0, to: 2, v: 9 });
        const mock = createKaonaClient({ db: { settings: { get: async () => null, set: async () => {} } } });
        assert.deepEqual((await mock.myDuos()).sessions, []);
        assert.deepEqual((await mock.sharedPlaylists()).playlists, []);
        await assert.rejects(() => mock.duoStart('x'), /Compte Kaolu/);
        await assert.rejects(() => mock.sharedCreate('x'), /Compte Kaolu/);
    });

    await test('lot 5: a song\'s key and snapshot: folded names, a public cover only, its length', () => {
        assert.equal(fold('Beyoncé (Remastered 2011)'), 'beyonce');
        assert.equal(songKey({ title: 'Nightcall - 2010 Remaster', artist: 'KAVINSKY' }), songKey({ title: 'Nightcall', artist: 'Kavinsky' }));
        assert.equal(songKey({ title: '' }), '');
        assert.deepEqual(songSnapshot({ title: 'A', artist: 'B', cover: 'https://nas.example/Items/1/Images/Primary?api_key=s', durationMs: 1000, id: 'sub:1:2' }), { title: 'A', artist: 'B', durationMs: 1000 }, 'his Jellyfin never leaves');
        assert.deepEqual(songSnapshot({ title: 'A' }, 61234.4), { title: 'A', durationMs: 61234 });
        assert.equal(songSnapshot({ title: ' ' }), null);
    });

    await test('lot 5: the duo view checked, its version, the other one, the position extrapolated on the server\'s clock', () => {
        const v = duoView({ id: 'd1', state: 'live', me: 'b', members: [{ handle: 'anna', name: 'Anna' }, { handle: 'bruno' }], playback: pb({ seq: 3 }), version: 12, now: 1004000 });
        assert.equal(v.version, 12, 'the session\'s own version, waited beyond');
        assert.equal(versionOf(v), 12);
        assert.equal(versionOf(null), 0);
        assert.equal(versionOf(duoView({ id: 'd', state: 'live', playback: pb({ version: 4 }) })), 4, 'an older server: the playback\'s');
        assert.equal(otherOf(v).handle, 'anna');
        assert.equal(v.playback.seq, 3);
        assert.equal(duoView({ id: '../x' }), null);
        assert.equal(duoView({ id: 'd2', state: 'weird' }).state, 'ended');
        assert.equal(duoView({ id: 'd3', state: 'live', playback: { track: { title: '' } } }).playback, null);
        // 10 s in, written at 1 000 000, the server says 1 004 000 and 500 ms passed here since: 14.5 s.
        assert.equal(remotePosition(pb(), 1004000, 500), 14500);
        assert.equal(remotePosition(pb({ playing: false }), 1004000, 500), 10000, 'paused: where it stopped');
        assert.equal(remotePosition(pb(), 1000000 + 999999, 0), 258000, 'never past the song\'s end');
        assert.equal(remotePosition(pb(), 900000, 0), 10000, 'a clock behind: no going back');
    });

    await test('lot 5: what to do with his playback: a new song, follow a pause or a play, seek past 2.5 s, never his own echo', () => {
        const me = 'anna';
        const here = { key: songKey(NIGHTCALL), playing: true, positionMs: 14000 };
        // Another song here, or nothing: his plays, at his position now.
        assert.deepEqual(decideRemote({ playback: pb(), local: { key: 'x|y', playing: true, positionMs: 0 }, me, serverNow: 1004000 }),
            { act: 'play', track: NIGHTCALL, positionMs: 14000, playing: true });
        assert.equal(decideRemote({ playback: pb(), local: null, me, serverNow: 1004000 }).act, 'play');
        assert.equal(decideRemote({ playback: pb({ playing: false }), local: null, me, serverNow: 1004000 }).playing, false, 'his paused song waits paused here');
        // The same song, together (1 s apart): nothing.
        assert.deepEqual(decideRemote({ playback: pb(), local: { ...here, positionMs: 13000 }, me, serverNow: 1004000 }), { act: 'none', why: 'together' });
        // 2.5 s exactly: nothing; more: a seek.
        assert.equal(decideRemote({ playback: pb(), local: { ...here, positionMs: 14000 - DRIFT_MS }, me, serverNow: 1004000 }).act, 'none');
        assert.deepEqual(decideRemote({ playback: pb(), local: { ...here, positionMs: 30000 }, me, serverNow: 1004000 }), { act: 'sync', seekMs: 14000 });
        // His pause followed (and the place where he paused).
        assert.deepEqual(decideRemote({ playback: pb({ playing: false, positionMs: 14000 }), local: here, me, serverNow: 1004000 }), { act: 'sync', pause: true });
        assert.deepEqual(decideRemote({ playback: pb({ playing: false, positionMs: 60000 }), local: here, me, serverNow: 1004000 }), { act: 'sync', pause: true, seekMs: 60000 });
        // His play followed.
        assert.deepEqual(decideRemote({ playback: pb(), local: { ...here, playing: false }, me, serverNow: 1004000 }), { act: 'sync', play: true });
        // His own word come back, an old one, an empty one: nothing.
        assert.equal(decideRemote({ playback: pb({ by: 'Anna' }), local: null, me, serverNow: 1004000 }).why, 'echo');
        assert.equal(decideRemote({ playback: pb({ by: '@anna' }), local: null, me: '@ANNA', serverNow: 1004000 }).why, 'echo');
        assert.equal(decideRemote({ playback: pb({ version: 5 }), local: null, me, lastVersion: 5 }).why, 'old');
        assert.equal(decideRemote({ playback: null }).why, 'empty');
    });

    await test('lot 5: what changed here worth sending, and the player\'s state read for the duo', () => {
        const a = { key: 'k|a', playing: true, positionMs: 10000 };
        assert.equal(localChange(null, a), 'track');
        assert.equal(localChange(a, { ...a, key: 'k|b' }), 'track');
        assert.equal(localChange(a, { ...a, playing: false }), 'playing');
        assert.equal(localChange(a, { ...a, positionMs: 11000 }, 1000), '', 'it played on by itself');
        assert.equal(localChange(a, { ...a, positionMs: 60000 }, 1000), 'seek');
        assert.equal(localChange({ ...a, playing: false }, { ...a, playing: false, positionMs: 10500 }, 5000), '', 'paused: it stays');
        assert.equal(localChange(a, null), '', 'nothing plays: nothing said');
        const st = { source: 'tracks', track: 'sub:1:2', trackData: { title: 'Nightcall', artist: 'Kavinsky' }, playing: true, time: 12.5, duration: 258, loading: false };
        assert.deepEqual(localOf(st), { key: songKey(NIGHTCALL), playing: true, positionMs: 12500, durationMs: 258000, loading: false, track: st.trackData, id: 'sub:1:2' });
        assert.equal(localOf({ ...st, source: 'radio' }), null, 'a radio is not shared');
        assert.equal(localOf({ ...st, preview: true }), null, 'nor an extract');
        assert.equal(localOf({ ...st, trackData: null }), null);
    });

    await test('lot 5: invitations: checked, their look from the sessions he has, a line for the list', () => {
        assert.deepEqual(parseInvite({ kind: 'listen', session: 'd1' }), { kind: 'listen', session: 'd1' });
        assert.deepEqual(parseInvite({ kind: 'sharedPlaylist', playlist: 'p1', title: ' Nous ' }), { kind: 'sharedPlaylist', playlist: 'p1', title: 'Nous' });
        assert.equal(parseInvite({ kind: 'listen', session: 'a/b' }), null);
        assert.equal(parseInvite({ kind: 'card' }), null);
        assert.equal(parseInvite(null), null);
        const sessions = duoList({ sessions: [{ id: 'd1', state: 'invited' }, { id: 'd2', state: 'live' }, { id: 'bad id' }] });
        assert.deepEqual(sessions.map((s) => s.id), ['d1', 'd2']);
        assert.deepEqual(duoList([{ id: 'd9', state: 'live' }]).map((s) => s.id), ['d9'], 'a bare list too');
        assert.equal(inviteLook({ session: 'd1' }, { mine: false, sessions }), 'join');
        assert.equal(inviteLook({ session: 'd1' }, { mine: true, sessions }), 'waiting');
        assert.equal(inviteLook({ session: 'd2' }, { sessions }), 'live');
        assert.equal(inviteLook({ session: 'gone' }, { sessions }), 'ended', 'not among his sessions: ended');
        assert.equal(inviteLook({ session: 'd1' }, { sessions: duoList({ sessions: [{ id: 'd1', state: 'declined' }] }) }), 'ended');
    });

    await test('lot 5: shared playlists: views checked, who made it, who added what, songs added once, a drag read as one move', () => {
        const raw = { id: 'p1', title: 'Anna & Bruno', mine: false, with: { handle: 'anna', name: 'Anna' }, items: [{ title: 'A', artist: 'X', by: 'anna', at: 1 }, { title: '' }, { title: 'B', by: 'bruno' }], updatedAt: 5, version: 3 };
        const v = sharedView({ playlist: raw });
        assert.equal(v.items.length, 2, 'an item without a title is dropped');
        assert.deepEqual(sharedView(raw), v, 'bare or in { playlist }');
        assert.equal(sharedView({ id: 'x y' }), null);
        assert.equal(madeByMe(v, 'bruno'), false);
        assert.equal(madeByMe({ ...v, mine: true }), true);
        assert.equal(madeByMe(sharedView({ ...raw, mine: undefined, createdBy: 'Bruno' }), 'bruno'), true);
        assert.equal(madeByMe(sharedView({ ...raw, mine: undefined, with: null }), 'bruno'), true, 'the other one left: his alone');
        assert.equal(madeByMe(sharedView({ ...raw, mine: undefined }), 'bruno'), null, 'unknown');
        assert.equal(addedBy(v.items[0], 'bruno'), 'them');
        assert.equal(addedBy(v.items[1], '@Bruno'), 'me');
        assert.deepEqual(sharedList({ playlists: [{ id: 'a', updatedAt: 1 }, { id: 'b', updatedAt: 9 }, null] }).map((p) => p.id), ['b', 'a']);
        const add = itemsToAdd([
            { title: 'a', artist: 'x' }, // already there (folded)
            { title: 'Nightcall', artist: 'Kavinsky', cover: 'asset://localhost/c.jpg', durationMs: 258000, id: 'local:9' },
            { title: 'Nightcall (Remastered)', artist: 'Kavinsky' }, // twice
            { title: '' },
        ], v.items);
        assert.deepEqual(add, [{ title: 'Nightcall', artist: 'Kavinsky', durationMs: 258000 }], 'no device id, no local cover');
        assert.deepEqual(moveOf(['0', '2', '3', '1', '4']), { from: 1, to: 3 }, 'moved down');
        assert.deepEqual(moveOf(['3', '0', '1', '2']), { from: 3, to: 0 }, 'moved up');
        assert.equal(moveOf(['0', '1', '2']), null);
        assert.deepEqual(moved(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd']);
        assert.deepEqual(moved(['a', 'b'], 5, 0), ['a', 'b']);
        assert.equal(sharedIdOf(['shared', 'p1']), 'p1');
        assert.equal(sharedIdOf(['shared', '../x']), '');
        assert.equal(sharedIdOf(['playlist', 'p1']), '');
    });

    await test('lot 5: the duo engine follows his song, settles it, sends his own gestures and never echoes', async () => {
        let clock = 2000000;
        const timers = [];
        const sent = [];
        const played = [];
        let state = { source: 'tracks', track: 'sub:1:1', trackData: { title: 'Other', artist: 'Someone' }, playing: true, time: 30, duration: 200, loading: false };
        const listeners = new Set();
        const player = {
            state: () => state,
            seek: (s) => { state = { ...state, time: s }; player.seeks.push(s); },
            play: () => { state = { ...state, playing: true }; },
            pause: () => { state = { ...state, playing: false }; player.pauses++; },
            on: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
            seeks: [], pauses: 0,
        };
        const kaona = {
            duoPlayback: async (id, body) => { sent.push(body); return { id, state: 'live', me: 'a', members: [{ handle: 'anna' }, { handle: 'bruno' }], playback: { ...body, at: clock, by: 'anna', version: 100 + sent.length }, version: 100 + sent.length, now: clock }; },
            duoRead: async () => new Promise(() => {}),
            duoEnd: async () => ({}),
        };
        const ended = [];
        let foundNow;
        const found = new Promise((res) => { foundNow = res; });
        const engine = createDuoSync({
            kaona, getPlayer: () => player, me: () => 'anna', now: () => clock,
            setTimer: (f, ms) => { timers.push({ f, at: clock + ms }); return timers.length; }, clearTimer: () => {},
            // Looked for a while first (as library.resolveFallback): the song before plays on meanwhile.
            playSong: async (track, { playing }) => { played.push([track.title, playing]); await found; state = { source: 'tracks', track: 'sp:xyz', trackData: { title: 'Nightcall - Remastered', artist: 'Kavinsky' }, playing: false, time: 0, duration: 0, loading: true }; return true; },
            onEnd: (r) => ended.push(r),
        });
        const view = (o = {}) => ({ id: 'd1', state: 'live', me: 'a', members: [{ handle: 'anna' }, { handle: 'bruno' }], playback: null, version: 1, now: clock, ...o });
        // He was invited (not the one who asked): what plays here waits for a gesture of his.
        engine.start('d1', { asInviter: false, loop: false });
        engine._handle(view());
        engine._check();
        assert.equal(sent.length, 0, 'joining sends nothing by itself');
        // Bruno plays Nightcall, 10 s in, written 2 s before the server's answer.
        engine._handle(view({ version: 2, playback: { track: NIGHTCALL, positionMs: 10000, playing: true, at: clock - 2000, by: 'bruno', version: 2 } }));
        assert.deepEqual(played, [['Nightcall', true]], 'his song played here by its name');
        // Still looked for: the song before (loaded, playing) is not taken for his, nothing seeks, nothing is sent.
        clock += 300; state = { ...state, time: 30.3 }; engine._check();
        assert.deepEqual(player.seeks, []);
        assert.equal(sent.length, 0);
        // A newer word of his on the same song meanwhile: where it settles (written now, 10.5 s in).
        engine._handle(view({ version: 3, playback: { track: NIGHTCALL, positionMs: 10500, playing: true, at: clock, by: 'bruno', version: 3 } }));
        assert.equal(played.length, 1, 'not started twice');
        foundNow();
        await new Promise((res) => setTimeout(res, 0));
        engine._check();
        assert.equal(sent.length, 0, 'what was applied is not sent back while the song loads');
        // Found on Spotify under another name, playing from 0, a second later: put at his position (11.5 s).
        clock += 1000;
        state = { ...state, loading: false, playing: true, duration: 258, time: 0.4 };
        engine._check();
        assert.deepEqual(player.seeks, [11.5]);
        clock += 1000; state = { ...state, time: 14 }; engine._check();
        clock += 1000; state = { ...state, time: 15 }; engine._check();
        assert.equal(sent.length, 0, 'no echo of his song, though named otherwise here');
        // His pause, then a seek of his own: sent, with Bruno's name of the song (not « - Remastered »).
        clock += 1000; state = { ...state, time: 16, playing: false }; engine._check();
        assert.equal(sent.length, 1);
        assert.equal(sent[0].playing, false);
        assert.equal(sent[0].track.title, 'Nightcall');
        assert.equal(sent[0].seq, 1);
        clock += 1000; state = { ...state, time: 120 }; engine._check();
        assert.equal(sent.length, 2, 'a seek of his');
        assert.equal(sent[1].positionMs, 120000);
        assert.equal(sent[1].seq, 2);
        // The server gives his own word back: nothing applied.
        const seeks = player.seeks.length;
        engine._handle(view({ version: 103, playback: { track: NIGHTCALL, positionMs: 0, playing: true, at: clock, by: 'anna', version: 103 } }));
        assert.equal(player.seeks.length, seeks);
        assert.equal(state.playing, false, 'his own echo changes nothing');
        // Bruno ends it.
        engine._handle(view({ state: 'ended', version: 104 }));
        assert.deepEqual(ended, ['ended']);
        assert.equal(engine.id, '');
        assert.equal(engine.state, '');
    });

    await test('lot 5: the one who asked sends his song once live; a declined invitation ends quietly', async () => {
        let clock = 5000;
        const sent = [];
        const state = { source: 'tracks', track: 'sub:1:1', trackData: { title: 'Teardrop', artist: 'Massive Attack' }, playing: true, time: 42, duration: 330, loading: false };
        const player = { state: () => state, seek() {}, play() {}, pause() {}, on: () => () => {} };
        const kaona = { duoPlayback: async (id, b) => { sent.push(b); return null; }, duoRead: async () => new Promise(() => {}), duoEnd: async () => ({}) };
        const ended = [];
        const engine = createDuoSync({ kaona, getPlayer: () => player, me: () => 'anna', now: () => clock, setTimer: () => 0, clearTimer: () => {}, onEnd: (r) => ended.push(r) });
        engine.start('d1', { asInviter: true, loop: false, first: { id: 'd1', state: 'invited', me: 'a', members: [{ handle: 'anna' }, { handle: 'bruno' }], version: 1, now: clock } });
        engine._check();
        assert.equal(sent.length, 0, 'nothing while invited');
        assert.equal(engine.state, 'invited');
        engine._handle({ id: 'd1', state: 'live', me: 'a', members: [{ handle: 'anna' }, { handle: 'bruno' }], playback: null, version: 2, now: clock });
        engine._check();
        assert.equal(sent.length, 1);
        assert.deepEqual(sent[0].track, { title: 'Teardrop', artist: 'Massive Attack', durationMs: 330000 });
        assert.equal(sent[0].positionMs, 42000);
        clock += 1000;
        engine._check();
        assert.equal(sent.length, 1, 'once');
        const e2 = createDuoSync({ kaona, getPlayer: () => player, now: () => clock, setTimer: () => 0, clearTimer: () => {}, onEnd: (r) => ended.push(r) });
        e2.start('d2', { asInviter: true, loop: false });
        e2._handle({ id: 'd2', state: 'declined', version: 2 });
        assert.deepEqual(ended, ['declined']);
    });
}
