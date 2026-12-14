// Jam Kaona, the host's side (src/app/jam.js, src/app/jam-qr.js;
// docs/JAM-KAONA.md): the room opens with kaona-api's Jellyfin token, sent to
// kaona-api only; the TV says what plays, its queue (who added what) and what
// its list plays after; it takes the guests' songs into its queue, each once;
// it keeps the hand (move, remove, pause, a new QR code, a guest sent away,
// the end); a reload of the page goes on with the same Jam. The QR code: the
// link in capitals before its #, a code of version 3.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createJam, JAM_PROBE_TOKEN } from '../src/app/jam.js';
import { jamQrSegments, jamQrText, jamQrMatrix } from '../src/app/jam-qr.js';

const id = (n) => n.toString(16).padStart(32, '0');
const A = id(1);
const B = id(2);
const C = id(3);
const PIC = id(0xa1b);
const LINK = 'https://kaona-api.lucasmoreau.fr/jam#CP2JGWJ6IB276BCHNE';

// A library with two Jellyfin servers (a friend's, then kaona-api's) and a SoundCloud song.
function setup({ kept = null, nas = null } = {}) {
    const tracks = {
        ['sub:nas:' + A]: { id: 'sub:nas:' + A, source: 'sub', serverId: 'nas', subId: A, title: 'Lever du jour', artist: 'Lumière', album: 'Aube', durationMs: 200000, cover: `https://jf.example/Items/${PIC}/Images/Primary?maxWidth=600&tag=x` },
        'sub:sc:1': { id: 'sub:sc:1', source: 'sub', serverId: 'sc', subId: '1', service: 'soundcloud', title: 'Nuage', artist: 'X', durationMs: 100000, cover: 'https://i1.sndcdn.com/a.jpg' },
    };
    // On kaona-api's Jellyfin, not yet known here: fetched when a guest adds it.
    const remote = {
        ['sub:nas:' + B]: { id: 'sub:nas:' + B, source: 'sub', serverId: 'nas', subId: B, title: 'Brume', artist: 'Lumière', durationMs: 180000, cover: '' },
        ['sub:nas:' + C]: { id: 'sub:nas:' + C, source: 'sub', serverId: 'nas', subId: C, title: 'Zénith', artist: 'Lumière', durationMs: 170000, cover: '' },
    };
    const fetched = [];
    const library = {
        servers: [{ id: 'friend', kind: 'jellyfin' }, { id: 'sc', kind: 'soundcloud' }, { id: 'nas', kind: 'jellyfin' }],
        clientOf: (sid) => ({ token: sid === 'nas' ? 'nas-jellyfin-key' : 'friend-jellyfin-key', serverId: async () => (sid === 'nas' ? 'nas-id' : 'friend-id') }),
        getTrackSync: (tid) => tracks[tid] || null,
        playerTrack: async (tid) => {
            fetched.push(tid);
            if (!remote[tid]) throw new Error('introuvable');
            tracks[tid] = remote[tid];
            return tracks[tid];
        },
    };
    let st = { track: null, playing: false, duration: 0, time: 0, trackData: null };
    let user = [];
    let next = [];
    const listeners = new Set();
    const notify = () => { for (const f of listeners) f(st); };
    const player = {
        state: () => st,
        time: () => st.time,
        queue: () => ({ user: user.slice(), queue: user.slice(), next: next.slice(), upNext: next.slice() }),
        on: (f) => { listeners.add(f); return () => listeners.delete(f); },
        addToQueue: (ids) => { const l = ids.filter((x) => tracks[x]); user = user.concat(l); notify(); return l.length; },
        moveInQueue: (a, b) => { if (a < 0 || b < 0 || a >= user.length || b >= user.length) return false; const [m] = user.splice(a, 1); user.splice(b, 0, m); notify(); return true; },
        removeFromQueue: (i) => { if (i < 0 || i >= user.length) return false; user.splice(i, 1); notify(); return true; },
        play: (tid, at = 42) => { st = { track: tid, playing: true, duration: tracks[tid].durationMs / 1000, time: at, trackData: tracks[tid] }; notify(); },
        setNext: (l) => { next = l; },
        get user() { return user; },
    };
    const calls = [];
    let answer = () => ({ adds: [], guests: [], expiresAt: 1 });
    const kaona = {
        baseUrl: 'https://kaona-api.example',
        jamOpen: async (b) => {
            calls.push(['open', b]);
            // kaona-api's order (jam.js open): the server's id first, then the token asked to kaona-api's Jellyfin.
            if (b.serverId !== 'nas-id') throw Object.assign(new Error('ce serveur Jellyfin n’est pas celui du NAS : le Jam ne passe que par lui'), { status: 400 });
            if (b.token !== 'nas-jellyfin-key') throw Object.assign(new Error('Jellyfin refuse ce jeton : reconnecte ton serveur dans Kaona'), { status: 400 });
            return { roomId: 'room1234567890abcdef', hostToken: 'host-token-of-the-room', key: 'CP2JGWJ6IB276BCHNE', link: LINK, expiresAt: 99 };
        },
        jamSync: async (roomId, token, body) => { calls.push(['sync', roomId, token, JSON.parse(JSON.stringify(body))]); return answer(body); },
        jamNewKey: async (roomId, token) => { calls.push(['key', roomId, token]); return { key: 'ABCDEFGHIJKLMNOPQR', link: 'https://kaona-api.lucasmoreau.fr/jam#ABCDEFGHIJKLMNOPQR' }; },
        jamRemoveGuest: async (roomId, token, g) => { calls.push(['kick', roomId, token, g]); return { ok: true, key: 'ZZZZZZZZZZZZZZZZZZ', link: 'https://kaona-api.lucasmoreau.fr/jam#ZZZZZZZZZZZZZZZZZZ' }; },
        jamClose: async (roomId, token) => { calls.push(['close', roomId, token]); return { ok: true }; },
    };
    const toasts = [];
    const timers = [];
    const memory = new Map(kept ? [['kaona:jam:room', kept]] : []);
    const store = { getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) };
    const kept2 = new Map(nas ? [['kaona:jam:nas', nas]] : []);
    const device = { getItem: (k) => (kept2.has(k) ? kept2.get(k) : null), setItem: (k, v) => kept2.set(k, String(v)), removeItem: (k) => kept2.delete(k) };
    const jam = createJam({
        library, kaona, getPlayer: () => player, toast: (m) => toasts.push(m),
        setTimer: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimer: () => {}, store, device,
    });
    const syncs = () => calls.filter((c) => c[0] === 'sync').map((c) => c[3]);
    return { jam, player, library, kaona, calls, syncs, toasts, timers, memory, device: kept2, fetched, setAnswer: (f) => { answer = f; } };
}

export async function jamTests(test) {
    await test('jam: the QR code holds the link in capitals before its #, a code of version 3', () => {
        assert.deepEqual(jamQrSegments(LINK), [['HTTPS://KAONA-API.LUCASMOREAU.FR/JAM', 'Alphanumeric'], ['#', 'Byte'], ['CP2JGWJ6IB276BCHNE', 'Alphanumeric']]);
        assert.equal(jamQrText(LINK), 'HTTPS://KAONA-API.LUCASMOREAU.FR/JAM#CP2JGWJ6IB276BCHNE');
        assert.equal(jamQrMatrix(LINK).size, 29, 'version 3: 29 squares a side');
        assert.equal(jamQrMatrix(LINK, { capitals: false }).size, 33, 'as is: version 4');
        // An address the alphanumeric mode cannot write (an underscore), or no key: as is.
        assert.deepEqual(jamQrSegments('https://my_host.example/jam#CP2JGWJ6IB276BCHNE'), [['https://my_host.example/jam#CP2JGWJ6IB276BCHNE', 'Byte']]);
        assert.deepEqual(jamQrSegments('https://kaona-api.lucasmoreau.fr/jam'), [['https://kaona-api.lucasmoreau.fr/jam', 'Byte']]);
    });

    await test('jam: the room opens with kaona-api’s Jellyfin token, to kaona-api only, without Kaona ID', async () => {
        const { jam, calls, player, syncs } = setup();
        assert.equal(jam.supported, true);
        player.play('sub:nas:' + A);
        player.addToQueue(['sub:sc:1']);
        player.setNext(['sub:nas:' + A]);
        const s = await jam.start();
        assert.deepEqual(calls.filter((c) => c[0] === 'open').map((c) => c[1]), [
            { serverId: 'friend-id', token: JAM_PROBE_TOKEN },
            { serverId: 'nas-id', token: JAM_PROBE_TOKEN },
            { serverId: 'nas-id', token: 'nas-jellyfin-key' },
        ], 'each server asked about with a made-up token; the real one to kaona-api’s only');
        assert.ok(!JSON.stringify(calls).includes('friend-jellyfin-key'), 'a friend’s Jellyfin token never leaves');
        assert.equal(s.on, true);
        assert.equal(s.link, LINK);
        const first = syncs()[0];
        assert.equal(calls.find((c) => c[0] === 'sync')[2], 'host-token-of-the-room', 'the room’s own token, not the Jellyfin key');
        assert.ok(!JSON.stringify(syncs()).includes('nas-jellyfin-key'), 'never the Jellyfin key again');
        assert.deepEqual(first.current, { itemId: A, img: PIC, title: 'Lever du jour', artist: 'Lumière', album: 'Aube', durationMs: 200000, positionMs: 42000, playing: true });
        assert.deepEqual(first.queue, [{ itemId: null, img: null, title: 'Nuage', artist: 'X', album: '', durationMs: 100000 }], 'a SoundCloud song: its title, nothing of its Jellyfin');
        assert.deepEqual(first.next.map((e) => e.title), ['Lever du jour']);
        assert.equal(first.after, 0);
        assert.equal(first.open, true);

        // A kaona-api not updated yet (the route unknown): said plainly, nothing open.
        const old = setup();
        old.kaona.jamOpen = async () => { throw Object.assign(new Error('route inconnue'), { status: 404 }); };
        await assert.rejects(old.jam.start(), /pas encore le Jam/);
        assert.equal(old.jam.status.on, false);
        assert.match(old.jam.status.error, /mettre à jour sur son serveur/);
    });

    await test('jam: kaona-api’s server kept from the last Jam goes alone; an unclear answer sends no token', async () => {
        // Kept: no question, kaona-api's token only.
        const k = setup({ nas: 'nas-id' });
        k.player.play('sub:nas:' + A);
        await k.jam.start();
        assert.deepEqual(k.calls.filter((c) => c[0] === 'open').map((c) => c[1]), [{ serverId: 'nas-id', token: 'nas-jellyfin-key' }]);
        // Found by asking: kept for the next time.
        const f = setup();
        f.player.play('sub:nas:' + A);
        await f.jam.start();
        assert.equal(f.device.get('kaona:jam:nas'), 'nas-id');
        // An answer that says neither « not this server » nor « token refused »: no real token sent.
        const u = setup();
        u.kaona.jamOpen = async (b) => { u.calls.push(['open', b]); throw Object.assign(new Error('requête invalide'), { status: 400 }); };
        u.player.play('sub:nas:' + A);
        await assert.rejects(u.jam.start());
        assert.ok(u.calls.filter((c) => c[0] === 'open').every((c) => c[1].token === JAM_PROBE_TOKEN), 'only the made-up token');
        // The kept server no longer kaona-api's (Jellyfin set up again): forgotten.
        const g = setup({ nas: 'friend-id' });
        g.player.play('sub:nas:' + A);
        await assert.rejects(g.jam.start());
        assert.equal(g.device.has('kaona:jam:nas'), false);
    });

    await test('jam: the guests’ songs go to the end of the queue, each once, with who added them', async () => {
        const { jam, player, syncs, setAnswer, toasts, fetched } = setup();
        player.play('sub:nas:' + A);
        await jam.start();
        const adds = [
            { id: 1, itemId: B.toUpperCase(), title: 'Brume', by: 'g-lea', byName: 'Léa' },
            { id: 2, itemId: id(77), title: 'Disparue', by: 'g-sam', byName: 'Sam' },
            { id: 3, itemId: C, title: 'Zénith', by: 'g-sam', byName: 'Sam' },
        ];
        setAnswer(() => ({ adds, guests: [{ id: 'g-lea', name: 'Léa', here: true }, { id: 'g-sam', name: 'Sam', here: false }], expiresAt: 5 }));
        await jam.sync();
        assert.deepEqual(player.user, ['sub:nas:' + B, 'sub:nas:' + C], 'found on its Jellyfin, at the end of the queue; one gone from Jellyfin left out');
        assert.ok(fetched.includes('sub:nas:' + id(77)));
        assert.deepEqual(toasts, ['Léa a ajouté « Brume »', 'Sam a ajouté « Zénith »']);
        assert.deepEqual(jam.status.guests.map((g) => g.name), ['Léa', 'Sam']);
        // The same additions again (the answer lost on the way): taken once only.
        await jam.sync();
        assert.equal(player.user.length, 2);
        const said = syncs().at(-1);
        assert.equal(said.after, 3, 'kaona-api is told what was taken');
        assert.deepEqual(said.queue.map((e) => [e.title, e.by || null]), [['Brume', 'g-lea'], ['Zénith', 'g-sam']], 'who added what');
        assert.deepEqual(jam.rows().map((r) => [r.title, r.by]), [['Brume', 'Léa'], ['Zénith', 'Sam']]);

        // The host's hand: Zénith first, Brume out; the attribution follows the songs, then goes.
        assert.equal(jam.move(1, -1), true);
        assert.equal(jam.remove(1), true);
        setAnswer(() => ({ adds: [], guests: [], expiresAt: 5 }));
        await jam.sync();
        assert.deepEqual(syncs().at(-1).queue.map((e) => [e.title, e.by]), [['Zénith', 'g-sam']]);
        jam.setOpen(false);
        await jam.sync();
        assert.equal(syncs().at(-1).open, false, 'the additions paused');
    });

    await test('jam: a new QR code, a guest sent away, the end; a Jam gone from kaona-api says so', async () => {
        const { jam, calls, player, setAnswer, toasts, memory } = setup();
        player.play('sub:nas:' + A);
        await jam.start();
        assert.ok(memory.get('kaona:jam:room'), 'kept for the page’s life');
        await jam.newQr();
        assert.equal(jam.status.link, 'https://kaona-api.lucasmoreau.fr/jam#ABCDEFGHIJKLMNOPQR');
        setAnswer(() => ({ adds: [], guests: [{ id: 'g-sam', name: 'Sam', here: true }] }));
        await jam.sync();
        await jam.removeGuest('g-sam');
        assert.deepEqual(calls.find((c) => c[0] === 'kick').slice(2), ['host-token-of-the-room', 'g-sam']);
        assert.deepEqual(jam.status.guests, []);
        assert.equal(jam.status.link, 'https://kaona-api.lucasmoreau.fr/jam#ZZZZZZZZZZZZZZZZZZ', 'the link he had lets him in no more');
        await jam.stop();
        assert.deepEqual(calls.at(-1), ['close', 'room1234567890abcdef', 'host-token-of-the-room']);
        assert.equal(jam.status.on, false);
        assert.equal(memory.get('kaona:jam:room'), undefined, 'nothing kept once over');

        // Over on kaona-api (ten minutes without news, the server restarted).
        const other = setup();
        other.player.play('sub:nas:' + A);
        await other.jam.start();
        other.setAnswer(() => { throw Object.assign(new Error('cette Jam est terminée'), { status: 404 }); });
        await other.jam.sync();
        assert.equal(other.jam.status.on, false);
        assert.match(other.toasts.at(-1), /^Le Jam s’est arrêté/);
        assert.deepEqual(toasts, [], 'the host’s own actions: said by the screen (jam-view.js), not here');
    });

    await test('jam: the page reloaded (a TV layout changed) goes on with the same Jam, once the player is there', async () => {
        const first = setup();
        first.player.play('sub:nas:' + A);
        await first.jam.start();
        first.setAnswer(() => ({ adds: [{ id: 4, itemId: B, title: 'Brume', by: 'g-lea', byName: 'Léa' }], guests: [] }));
        await first.jam.sync();
        const kept = first.memory.get('kaona:jam:room');
        assert.ok(kept && !kept.includes('nas-jellyfin-key'), 'the room kept, never the Jellyfin key');

        const again = setup({ kept });
        assert.equal(again.jam.resume(), true);
        assert.equal(again.jam.status.on, true);
        assert.equal(again.jam.status.link, LINK);
        again.player.play('sub:nas:' + A);
        await again.jam.sync();
        const said = again.syncs()[0];
        assert.equal(said.after, 4, 'what was taken before the reload is not taken again');
        assert.equal(again.calls.filter((c) => c[0] === 'open').length, 0, 'the same room');
    });
}
