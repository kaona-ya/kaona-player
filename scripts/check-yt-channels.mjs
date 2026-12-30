// « Chaînes YouTube » (yt-channels-core.js, yt-channels.js): the feed read, an upload's title as a song, what is not
// a song skipped (by its title or its length), the strict match (a remix never stands for the original, nor another
// song of the same artist), a pass's plan, no channel by default, the administrator by kaona-api's isAdmin only; then the service with a fake library and a fake
// account route (300 uploads): every song in at once as a name (its video kept), the names replaced run after run
// by his songs (strictMatch, newest first, within the budget), the new uploads on top, at most 300, 0.2.54-14's
// playlists cleaned up, the feed when signed out and the 300 once signed in, unticked and its playlist gone.
// The real library's chain for such a name (his sources first, the video last, no search) is in
// check-named-play.mjs. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseFeed, parseUpload, skipReason, strictMatch, parseChannelInput, channelList, splitVersion, artistsOf, decodeEntities, playlistIdOf, PLAYLIST_CAP, durationSkip, uploadSong, planFill } from '../src/app/yt-channels-core.js';
import { createYtChannels, KEYS } from '../src/app/yt-channels.js';
import { SHARED_SETTINGS } from '../src/app/settings-sync.js';
import { createAccountAdmin, PREVIEW_NON_ADMIN_KEY } from '../src/app/spotify-admin.js';
import seed from '../src/app/yt-channels-seed.js';

// A list of three made-up channels, for the default ticks of Kaona's administrator (`seed` of createYtChannels).
const TEST_SEED = ['aa', 'bb', 'cc'].map((x) => ({ id: 'UCseed0channel0number0' + x, name: 'Seed ' + x, handle: '@seed' + x, thumb: '' }));
const memStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } }; };

const CH = 'UCbrumaire0channel0tests';
const feedXml = (entries, name = 'Brumaire') => `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
 <id>yt:channel:brumaire0channel0tests</id>
 <yt:channelId>brumaire0channel0tests</yt:channelId>
 <title>${name}</title>
${entries.map(([v, title, day]) => ` <entry>
  <id>yt:video:${v}</id>
  <yt:videoId>${v}</yt:videoId>
  <yt:channelId>${CH}</yt:channelId>
  <title>${title}</title>
  <published>2026-11-${String(day).padStart(2, '0')}T10:00:00+00:00</published>
  <media:group><media:title>${title}</media:title></media:group>
 </entry>`).join('\n')}
</feed>`;

function memDb(init = {}) {
    const m = new Map(Object.entries(init));
    return { settings: { get: async (k, d) => (m.has(k) ? m.get(k) : d), set: async (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); } }, m };
}

/** A library with playlists in memory and a catalogue his sources « have ». */
function fakeLibrary({ catalogue = [], youtubeAllowed = true } = {}) {
    const lists = new Map();
    const titles = new Map();
    const tracks = new Map();
    const asked = [];
    const writes = { add: 0, set: 0 };
    const armed = new Set();
    return {
        lists, titles, tracks, asked, writes, armed, youtubeAllowed,
        get playlists() { return [...lists.keys()].map((id) => ({ id, title: titles.get(id) })); },
        playlistById: (id) => (lists.has(id) ? { id, title: titles.get(id) } : null),
        createPlaylistWithId: async (id, title) => { if (!lists.has(id)) { lists.set(id, []); titles.set(id, title); } return { id }; },
        playlistItemIds: async (id) => [...(lists.get(id) || [])],
        addToPlaylist: async (id, ids, { at } = {}) => {
            writes.add++;
            const cur = lists.get(id);
            const fresh = [...new Set(ids)].filter((x) => !cur.includes(x));
            cur.splice(Number.isInteger(at) && at < cur.length ? at : cur.length, 0, ...fresh);
            return { added: fresh.length };
        },
        setPlaylistTracks: async (id, ids) => { writes.set++; lists.set(id, [...new Set(ids)]); return { count: ids.length }; },
        removeFromPlaylist: async (id, pos) => { lists.get(id).splice(pos, 1); },
        removePlaylist: async (id) => { lists.delete(id); },
        getTrackSync: (id) => tracks.get(id) || null,
        namedTrack: ({ title, artist, ytVideo, durationMs }) => {
            const t = { id: 'named:' + artist + '|' + title, title, artist, source: 'ghost', durationMs, ...(ytVideo ? { ytVideo } : {}) };
            tracks.set(t.id, t);
            return t;
        },
        armNamed: (id) => { armed.add(id); return id; },
        askedWith: [],
        findAlternatives: async function (g, opts) { asked.push(g.artist + ' - ' + g.title); this.askedWith.push(opts || {}); return catalogue.filter((c) => c.artist.toLowerCase().includes(g.artist.toLowerCase().split(' ')[0])).map((track) => ({ track })); },
        soundcloudUsage: () => ({ search: 0, blocked: false }),
    };
}

/** The account's route (kaona-api /v1/youtube/channel), for a channel of `uploads` (newest first). */
function fakeAccount(uploads, { channel = { id: CH, name: 'Brumaire', handle: '@brumaire', thumb: 'https://yt3.example/h.jpg' } } = {}) {
    const k = { signedIn: true, asks: [], uploads, channel };
    k.isSignedIn = () => k.signedIn;
    k.youtubeChannel = async ({ id, handle, max }) => {
        k.asks.push({ id, handle, max });
        if (handle && handle.toLowerCase() !== '@brumaire') throw Object.assign(new Error('chaîne YouTube introuvable'), { status: 404 });
        return { channel: k.channel, videos: k.uploads.slice(0, max), complete: k.uploads.length <= max, cached: false };
    };
    return k;
}
const HOUR = 3600000;
const T0 = Date.parse('2026-11-25T00:00:00Z');
/** n uploads, newest first: « Artist i - Song i », 4 min each; every 10th a short, every 25th a 2 h mix. */
const makeUploads = (n, { from = 0, at = T0 } = {}) => Array.from({ length: n }, (_, k) => {
    const i = from + k;
    return { videoId: 'v' + String(i).padStart(10, '0'), title: i % 25 === 24 ? `Brumaire Radio ${i}` : `Artist ${i} - Song ${i}`, published: at - k * HOUR, durationMs: i % 10 === 9 ? 40000 : i % 25 === 24 ? 2 * 3600000 : 240000, thumb: '', embeddable: true };
});
const idle = async (yt) => { while (yt.busy()) await new Promise((r) => setTimeout(r, 2)); };

export async function ytChannelsTests(test) {
    await test('yt channels: the Atom feed read (entities, newest first, the channel’s id)', () => {
        const f = parseFeed(feedXml([['aaaaaaaaaaa', 'Borka &amp; The Gang - He Say', 3], ['bbbbbbbbbbb', 'Affani - Drivin&#39;', 5]]));
        assert.equal(f.channel.id, CH);
        assert.equal(f.channel.name, 'Brumaire');
        assert.deepEqual(f.entries.map((e) => e.videoId), ['bbbbbbbbbbb', 'aaaaaaaaaaa']);
        assert.equal(f.entries[1].title, 'Borka & The Gang - He Say');
        assert.equal(f.entries[0].title, "Affani - Drivin'");
        assert.ok(f.entries[0].published > f.entries[1].published);
        assert.equal(decodeEntities('&#x2019;&quot;'), '’"');
    });

    await test('yt channels: an upload’s title as « Artiste - Titre », the video’s tags taken off', () => {
        assert.deepEqual(parseUpload('Phil Anker - Fix It'), { artist: 'Phil Anker', title: 'Fix It' });
        assert.deepEqual(parseUpload("Affani - Drivin'"), { artist: 'Affani', title: "Drivin'" });
        assert.deepEqual(parseUpload('Squash – Fanta Sí (Baby Rollén Remix)'), { artist: 'Squash', title: 'Fanta Sí (Baby Rollén Remix)' });
        assert.deepEqual(parseUpload('Bicep — Glue (Official Video)'), { artist: 'Bicep', title: 'Glue' });
        assert.deepEqual(parseUpload('Fred again.. - Delilah [Visualizer] | Atlantic Records'), { artist: 'Fred again..', title: 'Delilah' });
        assert.deepEqual(parseUpload('PREMIERE: Modex - Grounding (Lyrics)'), { artist: 'Modex', title: 'Grounding' });
        assert.deepEqual(parseUpload('Artist feat. Guest - Song'), { artist: 'Artist', title: 'Song' });
        // Songs, whatever words they carry.
        assert.deepEqual(parseUpload('Kerri Chandler - Rain (Original Mix)'), { artist: 'Kerri Chandler', title: 'Rain (Original Mix)' });
        assert.deepEqual(parseUpload('Ben Böhmer - Set Me Free'), { artist: 'Ben Böhmer', title: 'Set Me Free' });
        assert.deepEqual(parseUpload('Five Suns x Cortese - Autumn (Hyungmin Remix)'), { artist: 'Five Suns x Cortese', title: 'Autumn (Hyungmin Remix)' });
        assert.deepEqual(parseUpload('Dusky - Mixed Feelings (Extended Mix)'), { artist: 'Dusky', title: 'Mixed Feelings (Extended Mix)' });
    });

    await test('yt channels: what is not a song is skipped (shorts, mixes, sets, jams, podcasts, albums, trailers, no split)', () => {
        const skip = (s) => parseUpload(s).skip || '';
        assert.equal(skip('New track out now #shorts'), 'hashtag');
        assert.equal(skip('Artist - Song #house'), 'hashtag');
        assert.equal(skip('Brumaire Mix 2026'), 'mix');
        assert.equal(skip('Summer Mix - Deep House'), 'mix');
        assert.equal(skip('DJ Mix by Someone'), 'mix');
        assert.equal(skip('Peggy Gou - Live at Boiler Room Seoul'), 'live');
        assert.equal(skip('Artist - DJ Set @ Fabric'), 'set');
        assert.equal(skip('Artist - Sunrise Set'), 'set');
        assert.equal(skip('THE MOSKALUS JAMS #30: Fran Trelles'), 'jam');
        assert.equal(skip('Label Podcast 112 - Guest'), 'podcast');
        assert.equal(skip('Episode 4 - Something'), 'podcast');
        assert.equal(skip('eternal love (Full Album)'), 'album');
        assert.equal(skip('Artist - Album (Official Trailer)'), 'trailer');
        assert.equal(skip('Behind the scenes - Studio'), 'trailer');
        assert.equal(skip('in the end (only love remains)'), 'split');
        assert.equal(skip('❤️'), 'split');
        assert.equal(skip('Artist - ❤️'), 'split');
        // An artist's own channel: its name as the artist, unless the upload is not a song or has no letter.
        assert.deepEqual(parseUpload('in the end (only love remains)', { channel: 'Uppermost' }), { artist: 'Uppermost', title: 'in the end (only love remains)', byChannel: true });
        assert.deepEqual(parseUpload('Kerala (Official Video)', { channel: 'BonoboVEVO' }), { artist: 'Bonobo', title: 'Kerala', byChannel: true });
        assert.deepEqual(parseUpload('Rosewood', { channel: 'Bonobo - Topic' }), { artist: 'Bonobo', title: 'Rosewood', byChannel: true });
        assert.equal(parseUpload('❤️', { channel: 'Uppermost' }).skip, 'split');
        assert.equal(parseUpload('eternal love (Full Album)', { channel: 'Uppermost' }).skip, 'album');
        assert.equal(parseUpload('Bonobo Live at Alexandra Palace', { channel: 'Bonobo' }).skip, 'live');
        assert.deepEqual(parseUpload('Phil Anker - Fix It', { channel: 'Moskalus' }), { artist: 'Phil Anker', title: 'Fix It' }, 'a split title keeps its artist');
        assert.ok(strictMatch({ artist: 'Uppermost', title: 'In the End (Only Love Remains)' }, parseUpload('in the end (only love remains)', { channel: 'Uppermost' })));
        assert.ok(!strictMatch({ artist: 'Uppermost', title: 'Perfect Harmony' }, parseUpload('in the end (only love remains)', { channel: 'Uppermost' })));
        for (const s of ['Kerri Chandler - Rain (Original Mix)', 'Ben Böhmer - Set Me Free', 'X - Set in Stone', 'X - Live in the Moment', 'X - Song (Live)', 'A - Sunset', 'A - Remixed', 'A - Song (Club Mix)']) assert.equal(skipReason(s), '', s);
    });

    await test('yt channels: the strict match (same artist, same title, same version)', () => {
        const want = { artist: 'Five Suns x Cortese', title: 'Autumn (Hyungmin Remix)' };
        assert.ok(strictMatch({ artist: 'Five Suns, Cortese', title: 'Autumn - Hyungmin Remix' }, want));
        assert.ok(strictMatch({ artist: 'Cortese', title: 'Autumn (Hyungmin Remix)' }, want), 'one artist in common');
        assert.ok(!strictMatch({ artist: 'Five Suns', title: 'Autumn' }, want), 'the original is not the remix');
        assert.ok(!strictMatch({ artist: 'Five Suns', title: 'Autumn - Other Remix' }, want), 'another remix');
        assert.ok(!strictMatch({ artist: 'Squash', title: 'Fanta Sí (Baby Rollén Remix)' }, { artist: 'Squash', title: 'Fanta Sí' }), 'the remix is not the original');
        assert.ok(strictMatch({ artist: 'Squash', title: 'Fanta Si - Baby Rollen Remix' }, { artist: 'Squash', title: 'Fanta Sí (Baby Rollén Remix)' }), 'accents');
        assert.ok(strictMatch({ artist: 'Kerri Chandler', title: 'Rain - Original Mix' }, { artist: 'Kerri Chandler', title: 'Rain' }), '« Original Mix » is the song');
        assert.ok(strictMatch({ artist: 'Kerri Chandler', title: 'Rain' }, { artist: 'Kerri Chandler', title: 'Rain (Original Mix)' }));
        assert.ok(strictMatch({ artist: 'Dimola', title: 'Let’s Go!' }, { artist: 'DIMOLA', title: "Let's Go" }), 'case and punctuation');
        assert.ok(strictMatch({ artist: 'Borka and The Gang', title: 'He Say' }, { artist: 'Borka & The Gang', title: 'He Say' }));
        assert.ok(strictMatch({ artist: 'Artist', title: 'Song (feat. Guest)' }, { artist: 'Artist', title: 'Song' }), 'feat. aside');
        assert.ok(strictMatch({ artist: 'Bicep', title: 'Glue - Remastered 2021' }, { artist: 'Bicep', title: 'Glue' }), 'remastered is the song');
        // Another recording (live, demo, a part) is not the song, either way.
        for (const v of ['Song (Live)', 'Song - Live', 'Song (Demo)', 'Song (Part 2)', 'Song (Acoustic)', 'Song - Live at Wembley']) {
            assert.ok(!strictMatch({ artist: 'A', title: v }, { artist: 'A', title: 'Song' }), v + ' is not Song');
            assert.ok(!strictMatch({ artist: 'A', title: 'Song' }, { artist: 'A', title: v }), 'Song is not ' + v);
        }
        assert.ok(strictMatch({ artist: 'A', title: 'Song - Live' }, { artist: 'A', title: 'Song (Live)' }));
        // Another song of the same artist: never.
        assert.ok(!strictMatch({ artist: 'Vince Void', title: 'Les Yeux Fermés' }, { artist: 'Vince Void', title: 'Les Yeux dans les Yeux' }));
        assert.ok(!strictMatch({ artist: 'Other', title: 'Monday' }, { artist: 'Bliss Inc', title: 'Monday' }), 'the same title by another');
        assert.ok(!strictMatch({ artist: 'A', title: '❤️' }, { artist: 'A', title: '❤️' }), 'nothing left to compare');
        assert.ok(!strictMatch(null, { artist: 'A', title: 'B' }));
        assert.deepEqual(splitVersion('Good To Be Here (Marc Brauner Remix)'), { core: 'good to be here', version: 'marc brauner remix' });
        assert.deepEqual(artistsOf('CRYME x Ben Reymann'), ['cryme', 'ben reymann']);
    });

    await test('yt channels: a short or a long mix left out by its length; a pass’s plan (top, under, the mark)', () => {
        assert.equal(durationSkip(40000), 'short');
        assert.equal(durationSkip(16 * 60000), 'long');
        assert.equal(durationSkip(240000), '');
        assert.equal(durationSkip(0), '', 'the feed says no length');
        assert.equal(uploadSong({ title: 'A - B', durationMs: 30000 }).skip, 'short');
        assert.equal(uploadSong({ title: 'A - B', durationMs: 3 * 3600000 }).skip, 'long');
        assert.deepEqual(uploadSong({ title: 'A - B', durationMs: 200000 }), { artist: 'A', title: 'B' });
        assert.deepEqual(uploadSong({ title: 'Lonely', durationMs: 200000 }, 'theuppermostinlife'), { artist: 'theuppermostinlife', title: 'Lonely', byChannel: true });
        const e = (v, at) => ({ videoId: v, published: at });
        // First read through the account: all on top, the mark full.
        let p = planFill([e('c', 30), e('b', 20), e('a', 10)], {}, { whole: true });
        assert.deepEqual(p.top.map((x) => x.videoId), ['c', 'b', 'a']);
        assert.deepEqual(p.mark, { at: 30, full: true });
        // Then the newer ones only.
        p = planFill([e('d', 40), e('c', 30)], { at: 30, full: true }, { whole: true });
        assert.deepEqual(p.top.map((x) => x.videoId), ['d']);
        assert.deepEqual(p.bottom, []);
        // The feed's 15 first (signed out), then the account's 300: the older ones under, nothing twice.
        p = planFill([e('c', 30), e('b', 20)], {});
        assert.deepEqual(p.mark, { at: 30, full: false, seen: ['c', 'b'] });
        p = planFill([e('d', 40), e('c', 30), e('b', 20), e('a', 10)], p.mark, { whole: true });
        assert.deepEqual(p.top.map((x) => x.videoId), ['d']);
        assert.deepEqual(p.bottom.map((x) => x.videoId), ['a']);
        assert.deepEqual(p.mark, { at: 40, full: true });
    });

    await test('yt channels: no channel offered by default; an address understood', () => {
        assert.deepEqual(seed, [], 'none by default: every account adds its own');
        for (const c of TEST_SEED) assert.match(c.id, /^UC[A-Za-z0-9_-]{22}$/, c.handle);
        assert.deepEqual(parseChannelInput('https://www.youtube.com/@brume../videos'), { handle: '@brume..' });
        assert.deepEqual(parseChannelInput('@brumaire'), { handle: '@brumaire' });
        assert.deepEqual(parseChannelInput('youtube.com/channel/UCzyxwvutsrqponmlkjihgfe'), { id: 'UCzyxwvutsrqponmlkjihgfe' });
        assert.deepEqual(parseChannelInput(' brumaire '), { handle: '@brumaire' }, 'the name alone');
        assert.equal(parseChannelInput('youtube.com'), null);
        assert.equal(parseChannelInput('https://example.com/brumaire'), null);
        assert.equal(parseChannelInput('hello world'), null);
        // A channel is found through the account or by its id's public feed: never by reading a page of YouTube.
        const appSrc = fs.readFileSync(new URL('../src/app/yt-channels.js', import.meta.url), 'utf8');
        assert.doesNotMatch(appSrc, /getText\('https:\/\/www\.youtube\.com\/'/, 'no channel page fetched');
        const list = channelList(TEST_SEED, [{ id: 'UCabcdefghijklmnopqrstuv', name: 'Thylacine', custom: true }, { id: TEST_SEED[0].id, name: 'again' }, { id: null, name: 'no id' }]);
        assert.equal(list.length, 4, 'the list’s, then his, each once, never one without an id');
        assert.equal(list[3].name, 'Thylacine');
        assert.ok(list[3].custom);
        assert.equal(playlistIdOf(CH), 'k_yt_' + CH);
        for (const k of [KEYS.on, KEYS.custom, KEYS.marks, KEYS.run]) assert.ok(SHARED_SETTINGS.includes(k), k);
        for (const k of [KEYS.tried, KEYS.upgraded, KEYS.migrated]) assert.ok(!SHARED_SETTINGS.includes(k), k + ' stays here');
        for (const k of ['ytchannels:on', 'ytchannels:custom', 'ytchannels:marks', 'ytchannels:run']) assert.ok(!SHARED_SETTINGS.includes(k), k + ': 0.2.54-14’s, left behind');
    });

    await test('yt channels: Kaona’s administrator gets the list ticked until he chooses, the default never written', async () => {
        const db = memDb();
        const yt = createYtChannels({ library: fakeLibrary(), db, platform: {}, seed: TEST_SEED, wait: async () => {}, isAdmin: async () => true });
        await yt.ready;
        assert.equal(yt.ticked().length, 3);
        assert.ok(yt.isTicked(TEST_SEED[1].id));
        assert.equal(db.m.has(KEYS.on), false, 'nothing written: another device’s choice stays');
        await yt.setTicked(TEST_SEED[1].id, false);
        assert.deepEqual(await db.settings.get(KEYS.on), TEST_SEED.filter((c, i) => i !== 1).map((c) => c.id));
        const none = createYtChannels({ library: fakeLibrary(), db: memDb({ [KEYS.on]: [] }), platform: {}, seed: TEST_SEED, wait: async () => {}, isAdmin: async () => true });
        await none.ready;
        assert.equal(none.ticked().length, 0, 'all unticked stays so');
        // Known later (the account's answer came after the start): ticked then.
        let later = false;
        const slow = createYtChannels({ library: fakeLibrary(), db: memDb(), platform: {}, seed: TEST_SEED, wait: async () => {}, isAdmin: async () => later });
        await slow.ready;
        assert.equal(slow.ticked().length, 0);
        later = true;
        await slow.refreshIfDue();
        assert.equal(slow.ticked().length, 3);
    });

    await test('yt channels: a Jellyfin administrator whose account does not say isAdmin is not Kaona’s administrator', async () => {
        const store = memStore();
        let asked = 0;
        const library = fakeLibrary();
        library.servers = [{ id: 'jf1', kind: 'jellyfin', name: 'Jellyfin' }];
        library.jellyfinIsAdmin = async () => { asked++; return true; };
        for (const said of [null, false]) {
            const accountIsAdmin = createAccountAdmin({ kaona: { me: () => ({ id: 'acct-1' }), isAdmin: () => said }, store });
            assert.equal(accountIsAdmin(), false, `isAdmin ${said}: no`);
            const yt = createYtChannels({ library, db: memDb(), seed: TEST_SEED, wait: async () => {}, isAdmin: async () => accountIsAdmin() });
            await yt.ready;
            await yt.refreshIfDue();
            assert.equal(yt.ticked().length, 0, 'nothing ticked by default');
        }
        assert.equal(asked, 0, 'the Jellyfin’s administrator never asked');
        // Another account that never had an answer: no, even with a kept yes of the first one.
        const admin = createAccountAdmin({ kaona: { me: () => ({ id: 'acct-1' }), isAdmin: () => true }, store });
        assert.equal(admin(), true, 'kaona-api says so');
        assert.equal(createAccountAdmin({ kaona: { me: () => ({ id: 'acct-2' }), isAdmin: () => null }, store })(), false, 'another account');
        store.setItem(PREVIEW_NON_ADMIN_KEY, '1');
        assert.equal(admin(), false, 'the standard user’s preview');
        // app.js asks nothing else: no admin rights from a music server.
        const appSrc = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
        const at = appSrc.indexOf('createYtChannels({');
        assert.ok(at > 0);
        assert.match(appSrc.slice(at, at + 200), /isAdmin: async \(\) => accountIsAdmin\(\)/);
        assert.doesNotMatch(appSrc, /jellyfinIsAdmin/, 'no Jellyfin administrator in app.js');
    });

    await test('yt channels: the channels the account already fills stay ticked and listed without a list of their own; nothing deleted before the account is read', async () => {
        const A = 'UCkept0channel0number0aa';
        const B = 'UCkept0channel0number0bb';
        const library = fakeLibrary();
        await library.createPlaylistWithId(playlistIdOf(A), 'Chaîne A');
        await library.createPlaylistWithId(playlistIdOf(B), 'Chaîne B');
        // A new device, the account's settings not there yet: the clean-up deletes nothing and waits.
        const early = createYtChannels({ library, db: memDb(), kaona: fakeAccount([]), wait: async () => {}, searchCap: 0 });
        await early.ready;
        await early.migrate();
        assert.ok(library.lists.has(playlistIdOf(A)) && library.lists.has(playlistIdOf(B)), 'nothing deleted');
        // The account's marks (it never chose: no `on`): both ticked, shown under their playlist's name, kept.
        const db = memDb({ [KEYS.marks]: { [A]: { at: 1, full: true }, [B]: { at: 1, full: true } } });
        const kaona = fakeAccount([], { channel: { id: A, name: 'Chaîne A lue', handle: '@chainea', thumb: 'https://yt3.example/a.jpg' } });
        const yt = createYtChannels({ library, db, kaona, wait: async () => {}, searchCap: 0 });
        await yt.ready;
        assert.deepEqual(yt.ticked(), [A, B]);
        assert.deepEqual(yt.channels().map((c) => [c.id, c.name, c.custom]), [[A, 'Chaîne A', true], [B, 'Chaîne B', true]]);
        await yt.migrate();
        assert.ok(library.lists.has(playlistIdOf(A)) && library.lists.has(playlistIdOf(B)), 'kept by the clean-up');
        assert.equal(db.m.has(KEYS.on), false, 'no choice written');
        // A pass reads its name: kept among his channels, by the account.
        await yt.fill(A);
        assert.deepEqual(await db.settings.get(KEYS.custom), [{ id: A, name: 'Chaîne A lue', handle: '@chainea', thumb: 'https://yt3.example/a.jpg' }]);
        assert.equal(yt.channels()[0].name, 'Chaîne A lue');
        // Unticked by hand: the other stays, now chosen.
        await yt.setTicked(B, false);
        assert.deepEqual(await db.settings.get(KEYS.on), [A]);
        assert.equal(library.lists.has(playlistIdOf(B)), false);
        assert.deepEqual(yt.channels().map((c) => c.id), [A]);
    });

    await test('yt channels: any other account gets the list as suggestions, none ticked, nothing filled', async () => {
        for (const isAdmin of [async () => false, async () => null, null]) {
            const library = fakeLibrary();
            const db = memDb();
            const kaona = fakeAccount(makeUploads(5));
            const yt = createYtChannels({ library, db, kaona, seed: TEST_SEED, wait: async () => {}, isAdmin, searchCap: 0 });
            await yt.ready;
            assert.equal(yt.channels().length, 3, 'the list shown');
            assert.equal(yt.ticked().length, 0, 'none ticked');
            assert.equal(await yt.refreshIfDue(), false);
            await yt.refresh();
            await idle(yt);
            assert.equal(kaona.asks.length, 0);
            assert.equal(library.lists.size, 0, 'no playlist made');
            assert.equal(db.m.has(KEYS.on), false);
            // Ticked by hand: that one only.
            await yt.setTicked(CH, true);
            await idle(yt);
            assert.deepEqual(yt.ticked(), [CH]);
            assert.equal(library.lists.get(playlistIdOf(CH)).length, 5);
        }
    });

    await test('yt channels: the first pass, 300 uploads through the account, every song in at once (no search), its video kept', async () => {
        const uploads = makeUploads(320);
        const kaona = fakeAccount(uploads);
        const library = fakeLibrary();
        const db = memDb({ [KEYS.on]: [CH] });
        const yt = createYtChannels({ library, db, kaona, wait: async () => {}, now: () => T0, searchCap: 0 });
        await yt.refresh();
        await idle(yt);
        const pid = playlistIdOf(CH);
        const songs = uploads.slice(0, 300).filter((u) => !uploadSong(u, 'Brumaire').skip);
        assert.ok(songs.length >= 250, 'most are songs');
        assert.equal(kaona.asks[0].max, 300);
        assert.equal(kaona.asks[0].id, CH, 'by its verified id');
        assert.equal(library.titles.get(pid), 'Brumaire');
        const ids = library.lists.get(pid);
        assert.equal(ids.length, songs.length, 'every song at the first pass');
        assert.deepEqual(ids.slice(0, 2), ['named:Artist 0|Song 0', 'named:Artist 1|Song 1'], 'newest first');
        assert.ok(!ids.includes('named:Artist 9|Song 9'), 'a short left out');
        assert.ok(!ids.some((x) => x.includes('Brumaire Radio')), 'a long mix left out');
        assert.equal(library.asked.length, 0, 'not one search');
        assert.equal(library.writes.add, 1, 'one write');
        assert.equal(library.tracks.get(ids[0]).ytVideo, 'v0000000000', 'its video kept, for the last resort');
        assert.ok(ids.every((x) => library.armed.has(x)), 'armed: played from the playlist in any way, each looks for where it plays');
        assert.deepEqual((await db.settings.get(KEYS.marks))[CH], { at: T0, full: true });
        assert.deepEqual([yt.statusOf(CH).count, yt.statusOf(CH).found], [songs.length, 0]);
    });

    await test('yt channels: the names replaced by his songs run after run (strict, newest first, the budget), new uploads on top, at most 300', async () => {
        const uploads = makeUploads(300);
        // His sources have songs 0, 1 (a remix only: never the original), 2, 5 and 300 (later).
        const catalogue = [
            { id: 'sp:s0', artist: 'Artist 0', title: 'Song 0', source: 'sub' },
            { id: 'sp:s1-remix', artist: 'Artist 1', title: 'Song 1 - Someone Remix', source: 'sub' },
            { id: 'yt:s2', artist: 'Artist 2', title: 'Song 2', source: 'youtube' },
            { id: 'sc:s2', artist: 'Artist 2', title: 'Song 2', source: 'sub' },
            { id: 'sc:s5', artist: 'Artist 5', title: 'Song 5 (Original Mix)', source: 'sub' },
        ];
        const kaona = fakeAccount(uploads);
        const library = fakeLibrary({ catalogue });
        const db = memDb({ [KEYS.on]: [CH] });
        let clock = T0;
        const yt = createYtChannels({ library, db, kaona, wait: async () => {}, now: () => clock, searchCap: 4 });
        await yt.refresh();
        await idle(yt);
        const pid = playlistIdOf(CH);
        const total = library.lists.get(pid).length;
        assert.deepEqual(library.asked, ['Artist 0 - Song 0', 'Artist 1 - Song 1', 'Artist 2 - Song 2', 'Artist 3 - Song 3'], 'the newest first, 4 searches');
        // Never Spotify's catalogue in the background (Lucas, 26 Nov.: its pause on Kaona's app stopped the playback).
        assert.ok(library.askedWith.length === 4 && library.askedWith.every((o) => o.spotify === false && o.remote === true), 'his servers and SoundCloud only, not Spotify');
        assert.deepEqual(library.lists.get(pid).slice(0, 4), ['sp:s0', 'named:Artist 1|Song 1', 'sc:s2', 'named:Artist 3|Song 3'], 'in their places; the remix refused, the YouTube copy too');
        assert.equal(library.lists.get(pid).length, total);
        assert.deepEqual([yt.statusOf(CH).count, yt.statusOf(CH).found], [total, 2]);
        assert.equal((await db.settings.get(KEYS.tried))['named:Artist 1|Song 1'], 1, 'looked for in vain once');

        // Six hours later: the next names (those tried in vain wait for their turn again, up to three times).
        library.asked.length = 0;
        clock += 6 * HOUR + 1;
        assert.equal(await yt.refreshIfDue(), true, 'the names every 6 h');
        await idle(yt);
        assert.deepEqual(library.asked, ['Artist 1 - Song 1', 'Artist 3 - Song 3', 'Artist 4 - Song 4', 'Artist 5 - Song 5']);
        assert.equal(library.lists.get(pid)[5], 'sc:s5', '« (Original Mix) » is the song');
        assert.equal(yt.statusOf(CH).found, 3);

        // Twelve hours later: the new uploads on top (the latest 50 asked), the oldest go past 300.
        kaona.uploads = [...makeUploads(60, { from: 300, at: T0 + 60 * HOUR }), ...uploads];
        catalogue.push({ id: 'sp:s300', artist: 'Artist 300', title: 'Song 300', source: 'sub' });
        library.asked.length = 0;
        clock = T0 + 13 * HOUR;
        kaona.asks.length = 0;
        await yt.refresh();
        await idle(yt);
        assert.equal(kaona.asks[0].max, 50, 'once full, the latest 50');
        assert.equal(kaona.asks[1].max, 300, 'all 50 newer: the 300 again');
        const ids = library.lists.get(pid);
        assert.equal(ids.length, PLAYLIST_CAP);
        assert.equal(ids[0], 'sp:s300', 'the newest on top, found at once');
        assert.ok(ids.includes('named:Artist 358|Song 358'));
        assert.ok(!ids.includes('named:Artist 298|Song 298'), 'the oldest gone');
        assert.equal(new Set(ids).size, ids.length, 'each once');
    });

    await test('yt channels: 0.2.54-14’s playlists: those of other channels deleted once, a kept one filled anew', async () => {
        const library = fakeLibrary();
        await library.createPlaylistWithId('k_yt_UCold0channel0number0one', 'Old one (the wrong one)');
        await library.createPlaylistWithId('k_yt_UCold0channel0number0two', 'Old two (the wrong one)');
        await library.createPlaylistWithId(playlistIdOf(CH), 'Brumaire');
        library.lists.get(playlistIdOf(CH)).push('yt:old1', 'sp:old2');
        await library.createPlaylistWithId('mine', 'His own');
        const db = memDb({ 'ytchannels:on': ['UCold0channel0number0one', CH], [KEYS.on]: [CH] });
        const yt = createYtChannels({ library, db, kaona: fakeAccount(makeUploads(20)), wait: async () => {}, searchCap: 0 });
        await yt.refresh();
        await idle(yt);
        assert.deepEqual([...library.lists.keys()].sort(), ['k_yt_' + CH, 'mine'].sort(), 'the others’ gone, his own kept');
        const ids = library.lists.get(playlistIdOf(CH));
        assert.ok(!ids.includes('yt:old1') && ids.length === 18, 'made anew from the 20 (two shorts aside)');
        assert.equal(library.writes.set, 1);
        assert.equal(await db.settings.get(KEYS.migrated), true);
        // Once: a k_yt_ playlist made later by another device is not this clean-up's business.
        await library.createPlaylistWithId('k_yt_UCzzzzzzzzzzzzzzzzzzzzzz', 'later');
        await yt.refresh();
        await idle(yt);
        assert.ok(library.lists.has('k_yt_UCzzzzzzzzzzzzzzzzzzzzzz'));
        assert.equal(library.lists.get(playlistIdOf(CH)).length, 18, 'nothing twice');
    });

    await test('yt channels: signed out the feed’s 15, signed in the 300 under them; a phone the same names', async () => {
        const uploads = makeUploads(40, { at: Date.parse('2026-11-20T10:00:00Z') });
        // The feed: its 15 latest, with no length.
        const day = (ms) => new Date(ms).toISOString();
        const xml = `<feed><yt:channelId>brumaire0channel0tests</yt:channelId><title>Brumaire</title>${uploads.slice(0, 15).map((u) => `<entry><yt:videoId>${u.videoId}</yt:videoId><title>${u.title}</title><published>${day(u.published)}</published></entry>`).join('')}</feed>`;
        const kaona = fakeAccount(uploads);
        kaona.signedIn = false;
        const library = fakeLibrary({ youtubeAllowed: false });
        const db = memDb({ [KEYS.on]: [CH] });
        const yt = createYtChannels({ library, db, kaona, platform: { fetchImpl: async () => ({ ok: true, text: async () => xml }) }, wait: async () => {}, searchCap: 0 });
        assert.equal(yt.viaAccount(), false);
        await yt.refresh();
        await idle(yt);
        const pid = playlistIdOf(CH);
        assert.equal(library.lists.get(pid).length, 15, 'the feed’s 15 (its short has no length: kept)');
        assert.equal(kaona.asks.length, 0);
        assert.equal((await db.settings.get(KEYS.marks))[CH].full, false);
        kaona.signedIn = true;
        await yt.refresh();
        await idle(yt);
        const ids = library.lists.get(pid);
        assert.equal(kaona.asks[0].max, 300, 'not full yet: the 300');
        assert.equal(ids.length, 15 + uploads.slice(15).filter((u) => !uploadSong(u, 'Brumaire').skip).length, 'the older ones under, nothing twice');
        assert.equal(ids[15], 'named:Artist 15|Song 15');
        assert.equal((await db.settings.get(KEYS.marks))[CH].full, true);
        // Nothing at all without the account nor a native fetch.
        const none = createYtChannels({ library: fakeLibrary(), db: memDb({ [KEYS.on]: [CH] }), platform: {}, wait: async () => {} });
        assert.equal(none.canFetch(), false);
        assert.equal(await none.refreshIfDue(), false);
        await assert.rejects(none.addChannel('@brumaire'), (e) => e.code === 'unavailable');
        await assert.rejects(none.addChannel('nope nope'), (e) => e.code === 'bad');
        // Signed out with a native fetch and no YouTube key: a @handle is not looked up on YouTube's pages; its id
        // is asked for (code 'handle').
        const fetched = [];
        const fetchImpl = async (url) => { fetched.push(url); return { ok: true, status: 200, text: async () => '' }; };
        const signedOut = createYtChannels({ library: fakeLibrary(), db: memDb({ [KEYS.on]: [] }), platform: { fetchImpl }, wait: async () => {} });
        await assert.rejects(signedOut.addChannel('@brumaire'), (e) => e.code === 'handle');
        assert.deepEqual(fetched, [], 'nothing asked of YouTube');
    });

    await test('yt channels: « Ajouter une chaîne » by the YouTube Data API with the user’s key, or by a pasted id; never a page', async () => {
        const CH2 = 'UCabcdefghijklmnopqrstuv';
        const asked = [];
        const api = { items: [{ id: CH2, snippet: { title: 'Thylacine', customUrl: '@thylacine', thumbnails: { default: { url: 'https://yt3.example/t.jpg' } } } }] };
        const xml = `<feed><yt:channelId>abcdefghijklmnopqrstuv</yt:channelId><title>Thylacine</title></feed>`;
        const fetchImpl = async (url) => {
            asked.push(url);
            const u = new URL(url);
            if (u.hostname === 'www.googleapis.com') {
                const known = u.searchParams.get('forHandle') === '@thylacine' || u.searchParams.get('id') === CH2;
                return { ok: true, status: 200, text: async () => JSON.stringify(known ? api : { items: [] }) };
            }
            return { ok: true, status: 200, text: async () => xml };
        };
        // Signed out, the key set: channels.list by forHandle, with the key, and nothing else.
        const yt = createYtChannels({ library: fakeLibrary(), db: memDb({ [KEYS.on]: [], 'youtube:key': 'test-key' }), platform: { fetchImpl }, wait: async () => {}, searchCap: 0 });
        const c = await yt.addChannel('https://www.youtube.com/@thylacine');
        assert.deepEqual(c, { id: CH2, name: 'Thylacine', handle: '@thylacine', thumb: 'https://yt3.example/t.jpg' });
        const first = new URL(asked[0]);
        assert.equal(first.origin + first.pathname, 'https://www.googleapis.com/youtube/v3/channels');
        assert.equal(first.searchParams.get('forHandle'), '@thylacine');
        assert.equal(first.searchParams.get('key'), 'test-key');
        await assert.rejects(yt.addChannel('@nobody-here'), (e) => e.code === 'notfound');
        // Signed out, no key: a pasted id is read from the channel's public feed.
        asked.length = 0;
        const noKey = createYtChannels({ library: fakeLibrary(), db: memDb({ [KEYS.on]: [] }), platform: { fetchImpl }, wait: async () => {}, searchCap: 0 });
        const byId = await noKey.addChannel(CH2);
        assert.equal(byId.id, CH2);
        assert.equal(byId.name, 'Thylacine');
        assert.ok(asked.every((u) => u.startsWith('https://www.youtube.com/feeds/videos.xml?channel_id=')), 'the public feed only');
        // Through the account, which does not know the handle: the key finds it.
        const kaona = fakeAccount([]);
        const withAccount = createYtChannels({ library: fakeLibrary(), db: memDb({ [KEYS.on]: [], 'youtube:key': 'test-key' }), kaona, platform: { fetchImpl }, wait: async () => {}, searchCap: 0 });
        assert.equal((await withAccount.addChannel('@thylacine')).id, CH2);
        assert.ok(!asked.some((u) => /youtube\.com\/@/.test(u)), 'no channel page fetched');
    });

    await test('yt channels: « Ajouter une chaîne » by its handle through the account, ticked and filled; unknown; another device’s untick obeyed', async () => {
        const kaona = fakeAccount(makeUploads(5), { channel: { id: 'UCabcdefghijklmnopqrstuv', name: 'Thylacine', handle: '@thylacine', thumb: 'https://yt3.example/t.jpg' } });
        kaona.youtubeChannel = (orig => async (a) => (a.handle && a.handle.toLowerCase() === '@thylacine' ? { channel: kaona.channel, videos: kaona.uploads, complete: true } : orig(a)))(kaona.youtubeChannel);
        const library = fakeLibrary();
        const db = memDb({ [KEYS.on]: [] });
        const yt = createYtChannels({ library, db, kaona, wait: async () => {}, searchCap: 0 });
        const c = await yt.addChannel('https://www.youtube.com/@thylacine');
        assert.deepEqual(c, { id: 'UCabcdefghijklmnopqrstuv', name: 'Thylacine', handle: '@thylacine', thumb: 'https://yt3.example/t.jpg' });
        await idle(yt);
        assert.equal(library.lists.get('k_yt_UCabcdefghijklmnopqrstuv').length, 5);
        assert.equal(yt.channels().length, 1);
        assert.ok(yt.channels()[0].custom);
        await assert.rejects(yt.addChannel('@nobody-here'), (e) => e.code === 'notfound');
        // Unticked on another device: the account's value comes, the playlist goes here too.
        await db.settings.set(KEYS.on, []);
        await yt.reload();
        assert.equal(library.lists.has('k_yt_UCabcdefghijklmnopqrstuv'), false);
        // Taken off the list.
        await yt.removeChannel('UCabcdefghijklmnopqrstuv');
        assert.equal(yt.channels().length, 0);
    });

    await test('yt channels: the account cannot (a server without the route): the feed; a channel failing is not asked again each hour, the names not looked for each hour', async () => {
        const xml = `<feed><yt:channelId>brumaire0channel0tests</yt:channelId><title>Brumaire</title><entry><yt:videoId>vfeed000001</yt:videoId><title>Modex - Grounding</title><published>2026-11-24T10:00:00Z</published></entry></feed>`;
        const kaona = fakeAccount([]);
        kaona.youtubeChannel = async () => { throw Object.assign(new Error('route inconnue'), { status: 404 }); };
        const library = fakeLibrary();
        const yt = createYtChannels({ library, db: memDb({ [KEYS.on]: [CH] }), kaona, platform: { fetchImpl: async () => ({ ok: true, text: async () => xml }) }, wait: async () => {}, searchCap: 0 });
        await yt.refresh();
        await idle(yt);
        assert.deepEqual(library.lists.get(playlistIdOf(CH)), ['named:Modex|Grounding']);

        // Nothing reads the channel: an error, then no new attempt for 3 h; the names not looked for again before 6 h.
        let clock = T0;
        let asks = 0;
        const down = fakeAccount([]);
        down.youtubeChannel = async () => { asks++; throw Object.assign(new Error('HTTP 500'), { status: 500 }); };
        const lib2 = fakeLibrary();
        const db2 = memDb({ [KEYS.on]: [CH] });
        const yt2 = createYtChannels({ library: lib2, db: db2, kaona: down, wait: async () => {}, now: () => clock, searchCap: 3 });
        assert.equal(await yt2.refreshIfDue(), true, 'never filled: at once');
        await idle(yt2);
        assert.equal(asks, 1);
        assert.ok(yt2.statusOf(CH).error);
        const lookedAt = await db2.settings.get(KEYS.upgraded);
        clock += HOUR;
        await yt2.refreshIfDue();
        await idle(yt2);
        assert.equal(asks, 1, 'not again within the hour');
        assert.equal(await db2.settings.get(KEYS.upgraded), lookedAt, 'the names not looked for again');
        clock += 3 * HOUR;
        await yt2.refreshIfDue();
        await idle(yt2);
        assert.equal(asks, 2, 'tried again after 3 h');
    });
}
