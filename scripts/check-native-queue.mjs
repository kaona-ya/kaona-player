// The iPhone's native engine and the page together (src/app/native-queue.js,
// src/hosts/native-audio.js): the next songs handed over ahead, up to the
// first one without an address; the engine going on by itself while the page
// sleeps, then the player following it without loading those songs again.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';

export async function nativeQueueTests(test) {
    const hadWindow = 'window' in globalThis;
    if (!hadWindow) globalThis.window = globalThis;
    try {
        const { NativeAudioElement } = await import('../src/hosts/native-audio.js');
        const { createNativeQueue, createStreamAhead, AHEAD_FRESH_MS } = await import('../src/app/native-queue.js');

        await test('native queue (iPhone): the next songs go ahead, the player follows the engine without reloading', async () => {
            const sent = [];
            const send = (cmd, args) => sent.push([cmd, args || null]);
            const el = new NativeAudioElement(send, class extends EventTarget {});
            const src = (id) => `https://nas.example/Audio/${id}/universal`;
            const tracks = {
                a: { title: 'A', artist: 'X', streamUrl: src('a'), cover: 'https://nas.example/Items/a/Images/Primary' },
                b: { title: 'B', artist: 'X', streamUrl: src('b') },
                c: { title: 'C', artist: 'Y', streamUrl: src('c') },
                d: { title: 'D', artist: 'Y', streamUrl: 'blob:http://localhost/clock' }, // a silent clock: ends the list
                e: { title: 'E', artist: 'Z', streamUrl: src('e') },
            };
            const library = { playerTrackSync: (id) => tracks[id] || null };
            // A player as native-queue.js sees it: an order, next(), its element.
            const order = ['a', 'b', 'c', 'd', 'e'];
            let pos = 0;
            const listeners = new Set();
            const tell = () => { for (const f of listeners) f(); };
            const player = {
                _audio: el,
                state: () => ({ track: order[pos], playing: !el.paused, trackData: tracks[order[pos]] }),
                queue: () => ({ user: [], next: order.slice(pos + 1) }),
                on: (f) => { listeners.add(f); return () => listeners.delete(f); },
                next: () => { pos = Math.min(order.length - 1, pos + 1); el.src = tracks[order[pos]].streamUrl; el.load(); el.play(); tell(); },
            };
            el.src = src('a');
            await el.play();
            const nq = createNativeQueue({ library, getPlayer: () => player, send, gainOf: (id) => ({ a: 0.5, b: 0.8 })[id] || 1 });
            nq.attach(player);
            nq.push();
            const m = sent.find(([c]) => c === 'meta')[1];
            assert.deepEqual([m.title, m.artist, m.cover], ['A', 'X', 'https://nas.example/Items/a/Images/Primary'], 'the lock screen gets the song now');
            const q = sent.find(([c]) => c === 'queue')[1];
            assert.equal(q.current.src, src('a'));
            assert.equal(q.current.title, 'A');
            assert.deepEqual(q.items.map((i) => i.trackId), ['b', 'c'], 'up to the first song without an address');
            assert.equal(q.items[0].src, src('b'));
            assert.deepEqual([m.gain, q.items[0].gain, q.items[1].gain], [0.5, 0.8, 1], 'each song’s loudness, for the engine going on alone');

            // The engine went on to C by itself (the page was asleep).
            const loadsBefore = sent.filter(([c]) => c === 'load').length;
            window.__kaonaAudio({ types: ['track'], src: src('c'), trackId: 'c', t: 3, d: 210, paused: false, ended: false, ready: 4 });
            assert.equal(player.state().track, 'c', 'the player is on C');
            assert.equal(el.src, src('c'));
            assert.equal(sent.filter(([c]) => c === 'load').length, loadsBefore, 'B and C not loaded again');
            assert.equal(el.duration, 210, 'its state is the engine’s');
            // The engine's events about C reach the player again.
            window.__kaonaAudio({ types: ['timeupdate'], src: src('c'), t: 9, d: 210, paused: false, ended: false, ready: 4 });
            assert.ok(el.currentTime >= 9);

            // A song the user chooses afterwards loads as usual.
            el.src = src('e');
            el.load();
            assert.deepEqual(sent.filter(([c]) => c === 'load').at(-1), ['load', { src: src('e') }]);

            // A stream that wants a header (SoundCloud's API): it goes with that load only.
            el.setNextHeaders({ Authorization: 'OAuth sc-token' });
            el.src = 'https://api.soundcloud.com/tracks/1/streams/hls';
            el.load();
            assert.deepEqual(sent.filter(([c]) => c === 'load').at(-1), ['load', { src: 'https://api.soundcloud.com/tracks/1/streams/hls', headers: { Authorization: 'OAuth sc-token' } }]);
            el.src = src('a');
            el.load();
            assert.deepEqual(sent.filter(([c]) => c === 'load').at(-1), ['load', { src: src('a') }], 'not for the next one');
        });

        await test('native queue (iPhone): a page left behind (its « track » messages lost) catches up before sending the list (Lucas, 23 Nov.)', async () => {
            const sent = [];
            const send = (cmd, args) => sent.push([cmd, args || null]);
            const el = new NativeAudioElement(send, class extends EventTarget {});
            const src = (id) => `https://nas.example/Audio/${id}/universal`;
            const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
            const tracks = Object.fromEntries(ids.map((id) => [id, { title: id.toUpperCase(), artist: 'X', streamUrl: src(id) }]));
            const library = { playerTrackSync: (id) => tracks[id] || null };
            let pos = 0;
            const player = {
                _audio: el,
                state: () => ({ track: ids[pos], playing: true, trackData: tracks[ids[pos]] }),
                queue: () => ({ user: [], next: ids.slice(pos + 1) }),
                on: () => () => {},
                next: () => { pos = Math.min(ids.length - 1, pos + 1); el.src = tracks[ids[pos]].streamUrl; el.load(); el.play(); },
            };
            el.src = src('a');
            await el.play();
            const nq = createNativeQueue({ library, getPlayer: () => player, send });
            // The engine is on D (Next pressed three times, screen locked); the page only hears of D's time.
            window.__kaonaAudio({ types: ['timeupdate'], src: src('d'), t: 4, d: 200, paused: false, ended: false, ready: 4 });
            const loads = sent.filter(([c]) => c === 'load').length;
            nq.push();
            assert.equal(player.state().track, 'd', 'the player is moved to D');
            assert.equal(sent.filter(([c]) => c === 'load').length, loads, 'B, C, D not loaded again: no going back');
            nq.push();
            const q = sent.filter(([c]) => c === 'queue').at(-1)[1];
            assert.equal(q.current.src, src('d'));
            assert.deepEqual(q.items.map((i) => i.trackId), ['e', 'f'], 'the songs after D, never A, B or C');
            // The page's own choice afterwards (an older song) is not undone by the engine's old word.
            el.src = src('a');
            el.load();
            pos = 0;
            nq.push();
            assert.equal(player.state().track, 'a', 'a song chosen by the page stays');
        });

        await test('native queue (iPhone): the lock screen is never blanked by a song the library does not know (SoundCloud radio)', async () => {
            const sent = [];
            const el = new NativeAudioElement((cmd, args) => sent.push([cmd, args || null]), class extends EventTarget {});
            const url = 'https://cf-hls-media.sndcdn.com/x.m3u8';
            let known = null;
            const library = { playerTrackSync: () => ({ title: '', artist: '', streamUrl: url }) };
            const player = {
                _audio: el,
                state: () => ({ track: 'sc:1', playing: true, trackData: null }),
                queue: () => ({ user: [], next: [] }),
                on: () => () => {},
                getTrack: () => known,
            };
            const q = createNativeQueue({ library, getPlayer: () => player, send: (cmd, args) => sent.push([cmd, args || null]) });
            q.push();
            assert.equal(sent.filter(([c]) => c === 'meta').length, 0, 'nothing known: no empty meta');
            known = { title: 'Nuage', artist: 'Nuée', cover: 'https://i1.sndcdn.com/a.jpg' };
            q.push();
            const m = sent.filter(([c]) => c === 'meta').at(-1);
            assert.equal(m[1].title, 'Nuage');
            assert.equal(m[1].artist, 'Nuée');
        });

        await test('native queue (iPhone): a song whose address comes late gets its words again once loaded (lock screen, 6 Nov.)', async () => {
            const sent = [];
            const el = new NativeAudioElement((cmd, args) => sent.push([cmd, args || null]), class extends EventTarget {});
            const tracks = { a: { title: 'A', artist: 'X', streamUrl: 'https://nas.example/a' }, b: { title: 'Tweakin 6', artist: 'Y', streamUrl: '' } };
            let cur = 'a';
            const player = {
                _audio: el,
                state: () => ({ track: cur, playing: true, trackData: tracks[cur] }),
                queue: () => ({ user: [], next: [] }),
                on: () => () => {},
            };
            el.src = tracks.a.streamUrl;
            const q = createNativeQueue({ library: { playerTrackSync: (id) => tracks[id] || null }, getPlayer: () => player, send: (cmd, args) => sent.push([cmd, args || null]) });
            q.attach(player);
            q.push();
            // B is chosen: its words go before its address is found (SoundCloud)…
            cur = 'b';
            q.push();
            const early = sent.filter(([c]) => c === 'meta').at(-1)[1];
            assert.equal(early.title, 'Tweakin 6');
            assert.equal(early.src, 'https://nas.example/a', 'said for the address playing, so the engine keeps them off the old song');
            // …then the address comes: the load, and the words again for it.
            const before = sent.filter(([c]) => c === 'meta').length;
            tracks.b.streamUrl = 'https://cf-hls-media.sndcdn.com/b.m3u8';
            el.src = tracks.b.streamUrl;
            window.__kaonaAudio({ types: ['loadedmetadata'], src: tracks.b.streamUrl, t: 0, d: 200, paused: false, ended: false, ready: 1 });
            const metas = sent.filter(([c]) => c === 'meta');
            assert.ok(metas.length > before, 'the words go again');
            assert.deepEqual([metas.at(-1)[1].title, metas.at(-1)[1].src], ['Tweakin 6', tracks.b.streamUrl]);
            const load = sent.filter(([c]) => c === 'load').at(-1)[1];
            assert.equal(load.src, tracks.b.streamUrl);
        });

        await test('native queue (iPhone): « Normaliser le volume » turned off sends the songs ahead again, with their new factors', async () => {
            const sent = [];
            const el = new NativeAudioElement((cmd, args) => sent.push([cmd, args || null]), class extends EventTarget {});
            const tracks = { a: { title: 'A', artist: 'X', streamUrl: 'https://nas.example/a' }, b: { title: 'B', artist: 'X', streamUrl: 'https://nas.example/b' } };
            const player = {
                _audio: el,
                state: () => ({ track: 'a', playing: true, trackData: tracks.a }),
                queue: () => ({ user: [], next: ['b'] }),
                on: () => () => {},
            };
            el.src = tracks.a.streamUrl;
            let normalize = true;
            const q = createNativeQueue({ library: { playerTrackSync: (id) => tracks[id] || null }, getPlayer: () => player, send: (cmd, args) => sent.push([cmd, args || null]), gainOf: (id) => (normalize ? { a: 0.5, b: 0.8 }[id] : 1) });
            q.push();
            const count = () => sent.filter(([c]) => c === 'queue').length;
            assert.equal(count(), 1);
            q.push();
            assert.equal(count(), 1, 'nothing changed: not sent again');
            normalize = false;
            q.push(); // main.js: bus.onConfigure
            assert.equal(count(), 2, 'the same songs, other factors: sent again');
            const last = sent.filter(([c]) => c === 'queue').at(-1)[1];
            assert.deepEqual([last.current.gain, last.items[0].gain], [1, 1]);
            assert.equal(sent.filter(([c]) => c === 'meta').at(-1)[1].gain, 1, 'the current song’s too');
        });
        await test('native queue (iPhone): a SoundCloud song next gets its address ahead, the engine crossfades into it, the player adopts it (17 nov.)', async () => {
            const sent = [];
            const send = (cmd, args) => sent.push([cmd, args || null]);
            const el = new NativeAudioElement(send, class extends EventTarget {});
            const tracks = {
                a: { title: 'A', artist: 'X', streamUrl: 'https://nas.example/a' },
                s: { title: 'S', artist: 'Y', streamUrl: 'kaona-stream:sc:1' },
                t: { title: 'T', artist: 'Y', streamUrl: 'kaona-stream:sc:2' },
            };
            let clock = 0;
            const asked = [];
            let n = 0;
            const streams = createStreamAhead({ resolve: async (ph) => { asked.push(ph); return { url: `https://cf-hls-media.sndcdn.com/${++n}.m3u8`, hls: true }; }, now: () => clock });
            const order = ['a', 's', 't'];
            let pos = 0;
            const listeners = new Set();
            const player = {
                _audio: el,
                state: () => ({ track: order[pos], playing: true, trackData: tracks[order[pos]] }),
                queue: () => ({ user: [], next: order.slice(pos + 1) }),
                on: (f) => { listeners.add(f); return () => listeners.delete(f); },
                // As stream-element.js: a placeholder is turned into its address by the same ask.
                next: () => { pos += 1; const ph = tracks[order[pos]].streamUrl; streams.take(ph, async () => { asked.push('late:' + ph); return { url: 'https://late.example' }; }).then((r) => { el.src = r.url; el.load(); }); },
            };
            el.src = tracks.a.streamUrl;
            await el.play();
            const nq = createNativeQueue({ library: { playerTrackSync: (id) => tracks[id] || null }, getPlayer: () => player, send, streams });
            nq.attach(player);
            nq.push();
            assert.deepEqual(sent.filter(([c]) => c === 'queue').at(-1)[1].items, [], 'not yet: its address is being asked for');
            assert.deepEqual(asked, ['kaona-stream:sc:1'], 'the first SoundCloud song only, once');
            await new Promise((r) => setTimeout(r, 300));
            const q = sent.filter(([c]) => c === 'queue').at(-1)[1];
            assert.deepEqual(q.items.map((i) => [i.trackId, i.src]), [['s', 'https://cf-hls-media.sndcdn.com/1.m3u8']], 'the engine has S, and stops before T');
            assert.deepEqual(asked, ['kaona-stream:sc:1'], 'not the one after: only the song next (18 Nov., the quota)');
            // The engine crossfaded into S by itself: the player follows with that same address.
            const loads = sent.filter(([c]) => c === 'load').length;
            window.__kaonaAudio({ types: ['track'], src: 'https://cf-hls-media.sndcdn.com/1.m3u8', trackId: 's', t: 2, d: 180, paused: false, ended: false, ready: 4 });
            await new Promise((r) => setTimeout(r, 10));
            assert.equal(player.state().track, 's');
            assert.equal(el.src, 'https://cf-hls-media.sndcdn.com/1.m3u8');
            assert.equal(sent.filter(([c]) => c === 'load').length, loads, 'not started again');
            assert.ok(!asked.some((a) => a.startsWith('late:')), 'not asked again');
            nq.push();
            assert.deepEqual(asked, ['kaona-stream:sc:1', 'kaona-stream:sc:2'], 'S playing, T is next: now its address');
            // An address kept too long is asked for again, never given stale.
            clock += AHEAD_FRESH_MS + 1;
            assert.equal(streams.peek('kaona-stream:sc:2'), null);
        });

        await test('native queue (iPhone): a SoundCloud address that failed is not asked again for a while, nor any while the quota is reached (18 nov.)', async () => {
            let clock = 0;
            let blocked = false;
            const asked = [];
            let answer = 'fail';
            const streams = createStreamAhead({
                now: () => clock,
                blocked: () => blocked,
                resolve: async (ph) => {
                    asked.push(ph);
                    if (answer === 'fail') throw new Error('blocked track');
                    if (answer === 'preview') return { url: 'https://p.example/x.mp3', preview: true };
                    return { url: 'https://cf-hls-media.sndcdn.com/ok.m3u8' };
                },
            });
            const tick = () => new Promise((r) => setTimeout(r, 0));
            streams.ask('kaona-stream:a'); await tick();
            streams.ask('kaona-stream:a'); await tick();
            streams.ask('kaona-stream:a'); await tick();
            assert.deepEqual(asked, ['kaona-stream:a'], 'a failure: asked once, not at every push');
            answer = 'preview';
            streams.ask('kaona-stream:b'); await tick();
            streams.ask('kaona-stream:b'); await tick();
            assert.deepEqual(asked, ['kaona-stream:a', 'kaona-stream:b'], 'a preview: not asked again either');
            clock += AHEAD_FRESH_MS + 1;
            answer = 'ok';
            streams.ask('kaona-stream:a'); await tick();
            assert.equal(asked.length, 3, 'ten minutes later, once more');
            assert.ok(streams.peek('kaona-stream:a'));
            blocked = true;
            streams.ask('kaona-stream:c'); await tick();
            assert.equal(asked.length, 3, 'nothing while SoundCloud is paused');
        });
    } finally {
        delete globalThis.__kaonaAudio;
        if (!hadWindow) delete globalThis.window;
    }
}
