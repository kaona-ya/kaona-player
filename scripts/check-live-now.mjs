// The live radios' songs (live-now.js), the stations he changes (live-radios.js), the side bar's folders
// (nav-sort.js). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { NOW_SOURCES, parseRadioFrance, parseNts, parseNova, parseKexp, parseIcy, nextAskIn, sourceOf, createLiveNow } from '../src/app/live-now.js';
import { STATIONS, customStation, withEdit, orderStations, stationTrack, stationCover, stationArt, LOGOS, hlsUrl, adFreeUrl, liveWay, directOnly, retiredStation, groupStations, siteOf } from '../src/app/live-radios.js';
import { createAudioOutput } from '../src/app/audio-output.js';
import { safeEdit, readEdits, editFrom, editedAlbum, editedTrack, UNKNOWN_ARTIST } from '../src/app/album-edits.js';
import { orderFolders, foldTarget } from '../src/app/nav-sort.js';

// The stations played through the app's local relay where it exists.
const MARKED = ['egofm', 'fluxberlin', 'fluxchill', 'fluxclub', 'fluxelektro', 'fluxfm', 'kexp', 'lautdream', 'lautshoe', 'meuh', 'nova', 'novadanse', 'novahiphop', 'novamonde', 'novasoul', 'tsugi'];

export async function liveNowTests(test) {
    await test('live radio: the song and its artist from what each radio publishes', async () => {
        const now = Date.UTC(2026, 10, 21, 12) ;
        const rf = {
            steps: {
                show: { title: 'Club Jazzafip', embedType: 'expression', end: now / 1000 + 3000 },
                s1: { title: 'Spa', highlightedArtists: ['Anna Erhard'], titreAlbum: 'Botanical Mood', visual: 'https://www.radiofrance.fr/s3/x/400x400.jpg', embedType: 'song', end: now / 1000 + 91 },
            },
            levels: [{ items: ['show'], position: 0 }, { items: ['s0', 's1', 's2'], position: 1 }],
        };
        assert.deepEqual(parseRadioFrance(rf, now), { title: 'Spa', artist: 'Anna Erhard', album: 'Botanical Mood', cover: 'https://www.radiofrance.fr/s3/x/400x400.jpg', until: (now / 1000 + 91) * 1000 });
        assert.equal(parseRadioFrance({ steps: { a: { title: 'Le journal', embedType: 'expression' } }, levels: [{ items: ['a'], position: 0 }] }, now), null, 'a show, not a song');
        assert.equal(parseRadioFrance({ steps: { a: { title: 'Old', embedType: 'song', end: now / 1000 - 600 } }, levels: [{ items: ['a'], position: 0 }] }, now), null, 'ended long ago');
        assert.equal(parseRadioFrance({ steps: { a: { title: 'Late', embedType: 'song', end: now / 1000 - 99 } }, levels: [{ items: ['a'], position: 0 }] }, now).title, 'Late', 'Radio France late by a minute or two: still on air');
        assert.equal(parseRadioFrance(null, now), null);
        const nts = { results: [{ channel_name: '1', now: { broadcast_title: 'THE ONE GLOVE', end_timestamp: '2026-11-21T12:00:00Z', embeds: { details: { name: 'The One Glove Breakfast Show w/ Sirrey ', media: { picture_medium: 'https://media.ntslive.co.uk/x.jpg' } } } } }, { channel_name: '2', now: { broadcast_title: 'IN FOCUS', embeds: {} } }] };
        assert.deepEqual(parseNts(nts, '1'), { title: 'The One Glove Breakfast Show w/ Sirrey', artist: '', album: '', cover: 'https://media.ntslive.co.uk/x.jpg', until: Date.parse('2026-11-21T12:00:00Z') });
        assert.equal(parseNts(nts, '2').title, 'IN FOCUS');
        assert.equal(parseNts(nts, '3'), null);
        assert.deepEqual(parseNova([{ radio: { code: 'nouvo-nova' }, currentTrack: { title: 'x' } }, { radio: { code: 'radio-nova' }, currentTrack: { title: 'BIG LOVE', artist: "PETE HELLER'S BIG LOVE", image: 'https://www.nova.fr/a.jpg' } }]),
            { title: 'BIG LOVE', artist: "PETE HELLER'S BIG LOVE", album: '', cover: 'https://www.nova.fr/a.jpg', until: 0 });
        assert.equal(parseNova([{ radio: { code: 'radio-nova' }, currentTrack: null }]), null);
        assert.deepEqual(parseKexp({ results: [{ play_type: 'trackplay', song: 'God of You', artist: 'Danielle Ponder', album: 'Everything Has Changed', thumbnail_uri: 'https://coverartarchive.org/r/1-250.jpg' }] }),
            { title: 'God of You', artist: 'Danielle Ponder', album: 'Everything Has Changed', cover: 'https://coverartarchive.org/r/1-250.jpg', until: 0 });
        assert.equal(parseKexp({ results: [{ play_type: 'airbreak' }] }), null, 'an air break');
        // A stream's own title.
        assert.deepEqual(parseIcy('Vince Staples - Go Go Gorilla (Dirty)'), { title: 'Go Go Gorilla (Dirty)', artist: 'Vince Staples', album: '', cover: '', until: 0 });
        assert.deepEqual(parseIcy(' - Recovery Channel w/ Maya @ Kiosk Radio 20.05.2025'), { title: 'Recovery Channel w/ Maya @ Kiosk Radio 20.05.2025', artist: '', album: '', cover: '', until: 0 }, 'no artist before the dash');
        assert.equal(parseIcy('NTS 2 - IN FOCUS: SPACEMEN 3 (R)', 'NTS 2').title, 'IN FOCUS: SPACEMEN 3 (R)', 'the station’s own name is not an artist');
        assert.equal(parseIcy('NTS 2 - IN FOCUS', 'NTS 2').artist, '');
        for (const nothing of ['', 'Now Playing info goes here', '   ', 'Rinse FM']) assert.equal(parseIcy(nothing, 'Rinse FM'), null, JSON.stringify(nothing));
        assert.equal(parseKexp({ results: [{ play_type: 'trackplay', song: 'x', thumbnail_uri: 'javascript:alert(1)' }] }).cover, '', 'only an https picture');
        // When to ask again.
        assert.equal(nextAskIn({ until: now + 60000 }, now), 63000, 'just after the song ends');
        assert.equal(nextAskIn({ until: now + 1000 }, now), 8000, 'never sooner than 8 s');
        assert.equal(nextAskIn({ until: now + 10 * 60000 }, now), 90000, 'never later than 90 s');
        assert.equal(nextAskIn(null, now), 30000);
        // Each station of the list has its source; one he added, its stream.
        assert.equal(sourceOf('fip').station, 7);
        assert.equal(sourceOf('kexp').kind, 'kexp');
        assert.equal(sourceOf('dublab').kind, 'airtime');
        assert.equal(sourceOf('meuh').kind, 'meuh');
        assert.equal(sourceOf('kxlu').kind, 'icy', 'no feed: its stream');
        // 22 Nov.: the other feeds (answers as they came that day, cut down).
        const L = await import('../src/app/live-now.js');
        assert.deepEqual(L.parseAirtime({ tracks: { current: { metadata: { track_title: '230721_X.mp3', artist_name: null } } }, shows: { current: [{ name: 'Cucurucu Colada', image_path: '' }] } }), { title: 'Cucurucu Colada', artist: '', album: '', cover: '', until: 0 }, 'a file: the show');
        assert.equal(L.parseAirtime({ tracks: { current: { metadata: { track_title: 'Khala My Friend', artist_name: 'Amanaz' } } }, shows: { current: { name: 'SUNDAZE' } } }).artist, 'Amanaz');
        assert.equal(L.parseRadiocult({ result: { status: 'schedule', metadata: { title: 'La Pierre', artist: 'Aldorande', artwork: { '512x512': 'https://x.test/a.jpg' }, playoutStartUnixTimestamp: 100, duration: 50 }, content: { title: 'WWFM' } } }).until, 150000);
        assert.equal(L.parseRadiocult({ result: { status: 'schedule', metadata: { title: 'x', artist: 'Live Now' }, content: { title: 'The show' } } }).title, 'The show');
        assert.equal(L.parseRadiocult({ result: { status: 'offAir' } }), null);
        const fd = L.parseRadioco({ current_track: { title: 'foundation.fm - blindsided - kessoncoda & biig piig', artwork_url_large: 'https://is1-ssl.mzstatic.com/a.jpg' } }, 'foundation.fm - ', true);
        assert.deepEqual([fd.title, fd.artist, !!fd.cover], ['blindsided', 'kessoncoda & biig piig', true]);
        assert.equal(L.parseRadioco({ current_track: { title: 'Show (r) - Someone', artwork_url_large: 'https://images.radio.co/station_logos/s.jpg' } }).cover, '', 'the station’s logo is no cover');
        assert.equal(L.parseRadioking({ title: 'Conspiracy', artist: 'Saul Williams ', cover: 'https://image.radioking.io/c.jpg', default_cover: true, end_at: '2026-11-22T10:03:52+0000' }).cover, '');
        assert.equal(L.parseLautfm({ type: 'song', title: 'Bastion', artist: { name: 'Draugnim' }, ends_at: '2026-11-22 11:04:20 +0100' }).until, Date.parse('2026-11-22T10:04:20Z'));
        assert.equal(L.parseRadioParadise({ time: 94, artist: 'Vince Staples', title: 'Cotton', cover: 'https://img.radioparadise.com/c.jpg' }, 1000).until, 95000);
        assert.equal(L.parseOrf([{ start: 0, end: 9e12, items: [{ type: 'M', title: 'Singing Softly', interpreter: 'Kings Of Convenience', start: 10, end: 500, images: [{ versions: [{ path: 'https://radiobilder.orf.at/fm4/imgcov/fm4_cover.jpg' }] }] }] }], 100).cover, '', 'FM4’s own picture');
        assert.equal(L.parseWfmu({ segment: { title_html: 'Bill Watkins - Missed the Workhouse', artist_html: null } }).artist, 'Bill Watkins');
        assert.equal(L.parseWfmu({ segment: { title_html: 'some &amp; level', artist_html: 'Scott' } }).title, 'some & level');
        assert.equal(L.parseEgofm({ data: { tracks: { egofm: { current: { track: 'Justice - Flower in a Hurricane' } } } } }).title, 'Flower in a Hurricane');
        assert.equal(L.parseDlfNova({ playlistItem: { title: 'News', type: 'Wort' } }), null, 'not a song');
        assert.equal(L.parseSrg({ songList: [{ isPlayingNow: true, date: '2026-11-22T10:58:29+01:00', duration: 272000, title: 'Blinfold', artist: { name: 'Morcheeba' } }] }).artist, 'Morcheeba');
        for (const st of STATIONS) assert.ok(sourceOf(st.id), st.id);
        // The reader: the right address, NTS asked once for its two channels, a stream's title through `icy`.
        const asked = [];
        const reader = createLiveNow({ fetchJson: async (url) => { asked.push(url); return url.includes('nts.live') ? nts : url.includes('radiofrance') ? rf : null; }, icy: async (url) => (url.includes('dublab') ? 'Vince Staples - Go Go Gorilla' : ''), nowMs: () => now });
        const by = (id) => STATIONS.find((s) => s.id === id);
        assert.equal((await reader.readNow(by('fip'))).title, 'Spa');
        assert.ok(asked.includes('https://api.radiofrance.fr/livemeta/pull/7'));
        assert.equal((await reader.readNow(by('nts1'))).title, 'The One Glove Breakfast Show w/ Sirrey');
        assert.equal((await reader.readNow(by('nts2'))).title, 'IN FOCUS');
        assert.equal(asked.filter((u) => u.includes('nts.live')).length, 1, 'one asking for both channels');
        assert.equal((await reader.readNow(by('dublab'))).artist, 'Vince Staples');
        assert.equal(await reader.readNow(by('meuh')), null);
        assert.equal(await createLiveNow({ fetchJson: async () => { throw new Error('down'); } }).readNow(by('kexp')), null, 'a radio silent: nothing known');
        assert.equal(await createLiveNow({ fetchJson: async () => null }).readNow(by('dublab')), null, 'no stream titles on a phone');
    });

    await test('live radio: Rinse’s four stations show the show on air, in each station’s own clock', async () => {
        const { readRinse, rinseNow } = await import('../src/app/live-now.js');
        const ep = (channel, day, hour, length, name, more = {}) => ({ title: `${name} - x`, episodeDate: `${day}T00:00:00+00:00`, episodeTime: `2020-01-01T${hour}:00+00:00`, episodeLength: length, channel: [{ slug: channel }], parentShow: [{ title: name }], ...more });
        const json = { episodes: [
            ep('france', '2026-12-29', '21:00', 180, 'Late'), ep('france', '2026-12-30', '09:00', 300, 'Playlist'), ep('france', '2026-12-30', '12:00', 120, 'Noon', { displayTitle: 'invite Mira Sol' }),
            ep('uk', '2026-12-30', '12:00', null, 'Series', { artistTitle: 'Vela', displayTitle: 'HQ1' }), ep('uk', '2026-12-30', '14:00', 60, 'After'),
            { ...ep('kool', '2026-12-30', '10:00', 60, ''), title: 'No Show - 30/12/2026 - 10:00', parentShow: [] }, ep('elsewhere', '2026-12-30', '09:00', 60, 'x'), { title: 'broken' }, null,
        ] };
        const shows = readRinse(json);
        assert.equal(shows.length, 6, 'its four stations, each entry read');
        const at = (iso, ch) => { const n = rinseNow(shows, ch, Date.parse(iso)); return n && [n.title, new Date(n.until).toISOString().slice(11, 16)]; };
        assert.deepEqual(at('2026-12-30T09:30:20Z', 'france'), ['Playlist', '11:00'], 'Paris: 10:30 there, until the next one');
        assert.deepEqual(at('2026-12-30T11:30:00Z', 'france'), ['Noon invite Mira Sol', '13:00'], 'the last one begun, over the long one');
        assert.deepEqual(at('2026-12-29T22:59:00Z', 'france'), ['Late', '23:00'], 'up to midnight');
        assert.equal(at('2026-12-29T23:30:00Z', 'france'), null, 'a hole of the schedule');
        assert.deepEqual(at('2026-12-30T13:30:00Z', 'uk'), ['Series · Vela · HQ1', '14:00'], 'no length: until the next one');
        assert.deepEqual(at('2026-12-30T10:10:00Z', 'kool'), ['No Show', '11:00'], 'no show page: the title without its date');
        const summer = readRinse({ episodes: [ep('france', '2026-07-10', '12:00', 60, 'Paris'), ep('uk', '2026-07-10', '12:00', 60, 'London')] });
        const july = (iso, ch) => (rinseNow(summer, ch, Date.parse(iso)) || {}).title;
        assert.equal(july('2026-07-10T10:30:00Z', 'france'), 'Paris', 'summer time');
        assert.equal(july('2026-07-10T11:30:00Z', 'uk'), 'London');
        assert.equal(july('2026-07-10T10:30:00Z', 'uk'), undefined);
        assert.deepEqual(readRinse(null), []);
        for (const id of ['rinse', 'rinsefr', 'kool', 'swu']) assert.equal(sourceOf(id).kind, 'rinse');
        // One reading for the four, kept; a failed one asked again a minute later.
        let asked = 0; let now = Date.parse('2026-12-30T11:30:00Z'); let up = false;
        const r = createLiveNow({ fetchJson: async () => { asked += 1; if (!up) throw new Error('down'); return json; }, nowMs: () => now });
        const by = (id) => STATIONS.find((s) => s.id === id);
        assert.equal(await r.readNow(by('rinsefr')), null);
        await r.readNow(by('rinse'));
        assert.equal(asked, 1, 'not hammered while it is down');
        up = true; now += 61000;
        assert.equal((await r.readNow(by('rinsefr'))).title, 'Noon invite Mira Sol');
        await r.readNow(by('kool')); now += 3600000; await r.readNow(by('swu'));
        assert.equal(asked, 2, 'one for the four stations, for hours');
        const shown = stationTrack(by('rinsefr'), { liveWord: 'En direct', now: { title: 'Noon', artist: '' } });
        assert.equal(shown.title, 'Noon');
    });

    await test('live radio: the player shows the song, the station as its album; stations changed and ordered', () => {
        const fip = STATIONS.find((s) => s.id === 'fip');
        const tr = stationTrack(fip, { liveWord: 'En direct', now: { title: 'Spa', artist: 'Anna Erhard', cover: 'https://www.radiofrance.fr/c.jpg' } });
        assert.deepEqual([tr.id, tr.title, tr.artist, tr.album, tr.cover, tr.streamUrl], ['radio:fip', 'Spa', 'Anna Erhard', 'FIP', 'https://www.radiofrance.fr/c.jpg', fip.url]);
        const show = stationTrack(fip, { liveWord: 'En direct', now: { title: 'Club Jazzafip', artist: '' } });
        assert.equal(show.artist, 'FIP · En direct');
        assert.equal(show.cover, LOGOS.fip, 'no cover given: the logo');
        assert.equal(stationTrack(fip, { liveWord: 'En direct' }).title, 'FIP', 'nothing known: the station');
        // What he changes of a station of the list: its name, place, kind and picture, never its stream.
        const art = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
        const e = withEdit(fip, { name: '  Fip  ', where: 'Paris 16e', tag: '', art, url: 'https://evil.test/' });
        assert.deepEqual([e.name, e.where, e.tag, e.url, e.edited], ['Fip', 'Paris 16e', '', fip.url, true]);
        assert.equal(stationCover(e), art, 'his picture first');
        assert.equal(withEdit(fip, { art: 'https://x.test/a.png' }).art, undefined, 'only a picture he chose (data:)');
        assert.equal(stationArt('data:image/svg+xml;base64,PHN2Zz4='), '', 'no SVG (scripts)');
        // His own station keeps its id when its address changes.
        const mine = customStation({ name: 'Ma radio', url: 'https://a.test/live', where: 'Lyon', tag: 'Dub' });
        const moved = customStation({ ...mine, url: 'https://b.test/live' });
        assert.equal(moved.id, mine.id);
        assert.deepEqual([moved.where, moved.tag], ['Lyon', 'Dub']);
        assert.notEqual(customStation({ name: 'x', url: 'https://b.test/live' }).id, mine.id, 'a new one: its id from its stream');
        assert.equal(customStation({ id: '../x', name: 'x', url: 'https://c.test/live' }).id.startsWith('c'), true, 'a strange id is not kept');
        // Order: his first, the others after as they were.
        const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
        assert.deepEqual(orderStations(list, ['c', 'a', 'gone']).map((s) => s.id), ['c', 'a', 'b', 'd']);
        assert.deepEqual(orderStations(list, null).map((s) => s.id), ['a', 'b', 'c', 'd']);
    });

    await test('side bar: the folders in his order, the place a dragged folder takes', () => {
        const f = [{ key: 'kaona' }, { key: 'radios' }, { key: 'sp' }, { key: 'jf' }];
        assert.deepEqual(orderFolders(f, ['jf', 'kaona']).map((x) => x.key), ['jf', 'kaona', 'radios', 'sp']);
        assert.deepEqual(orderFolders(f, []).map((x) => x.key), ['kaona', 'radios', 'sp', 'jf']);
        // Titles' middles at 10, 50, 90, 130; the second folder (index 1) dragged.
        const mids = [10, 50, 90, 130];
        assert.equal(foldTarget(mids, 5, 1), 0, 'above all: first');
        assert.equal(foldTarget(mids, 70, 1), 1, 'between its neighbours: where it was');
        assert.equal(foldTarget(mids, 100, 1), 2, 'past the third');
        assert.equal(foldTarget(mids, 999, 1), 3, 'below all: last');
        assert.equal(foldTarget(mids, 30, 3), 1, 'the last one dragged up');
    });

    await test('radios: FIP by HLS, the marked stations through the relay, the others from their own address', () => {
        const st = (id) => STATIONS.find((x) => x.id === id);
        assert.equal(hlsUrl(st('fip')), 'https://stream.radiofrance.fr/fip/fip_hifi.m3u8?id=radiofrance');
        assert.equal(hlsUrl(st('fipjazz')), 'https://stream.radiofrance.fr/fipjazz/fipjazz_hifi.m3u8?id=radiofrance');
        assert.equal(hlsUrl(st('nova')), '');
        assert.equal(hlsUrl({ ...st('fip'), custom: true }), '', 'a station he added is never turned into another');
        assert.equal(stationTrack(st('fip'), { hls: true }).streamUrl, 'kaona-stream:radio:fip');
        assert.equal(stationTrack(st('fip')).streamUrl, st('fip').url, 'not asked: its Icecast stream');
        const relay = 'http://127.0.0.1:5000/tok';
        const through = STATIONS.filter((s) => stationTrack(s, { relay }).streamUrl !== s.url);
        assert.deepEqual(through.map((s) => s.id).sort(), MARKED, 'these stations, no other');
        for (const s of through) {
            assert.equal(stationTrack(s, { hls: true, relay }).streamUrl, relay + '/a?u=' + encodeURIComponent(s.url), s.id);
            assert.equal(stationTrack(s).streamUrl, s.url, s.id + ': no relay (Android, Mac, Linux): as it is');
            assert.equal(adFreeUrl({ ...s, custom: true }, relay), s.url, s.id + ': an address he added is read as it is');
        }
        const mine = customStation({ name: 'La mienne', url: 'https://ice6.somafm.com/lush-128-mp3' });
        assert.equal(stationTrack(mine, { hls: true, relay }).streamUrl, mine.url);
    });

    await test('radios on Windows and the iPhone: FIP by HLS, the relay where there is one', () => {
        const base = 'http://127.0.0.1:5000/tok';
        assert.deepEqual(liveWay({ os: 'windows', mobile: false, liveBase: base }), { hls: true, relay: base });
        assert.deepEqual(liveWay({ os: 'ios', mobile: true, liveBase: base }), { hls: true, relay: base }, 'the iPhone: both');
        assert.deepEqual(liveWay({ os: 'ios', mobile: true, liveBase: '' }), { hls: true, relay: '' }, 'no relay started: FIP by HLS still');
        assert.deepEqual(liveWay({ os: 'android', mobile: true, liveBase: base }), { hls: false, relay: '' }, 'Android: each its own stream');
        assert.deepEqual(liveWay({ os: 'macos', mobile: false }), { hls: false, relay: '' });
        assert.deepEqual(liveWay(null), { hls: false, relay: '' });
    });

    await test('radios: the page plays each station by its way, and the equalizer hears both', async () => {
        // live-view.js carries style sheets and pictures (the bundler's), and mobile.js needs a screen: stand-ins
        // for them, for this page only (the suites that run after this one import the real mobile.js).
        registerHooks({
            resolve: (name, ctx, next) => (name === './mobile.js' && /\/live-(view|touch)\.js$/.test(ctx.parentURL || '')
                ? { url: 'data:text/javascript,export const openActionSheet = null, haptic = null;', shortCircuit: true } : next(name, ctx)),
            load: (at, ctx, next) => (/\.(css|png)$/.test(at) ? { format: 'module', source: 'export default "";', shortCircuit: true } : next(at, ctx)),
        });
        const { createLiveRadios } = await import('../src/app/live-view.js');
        const base = 'http://127.0.0.1:5000/tok';
        const url = (id) => STATIONS.find((x) => x.id === id).url;
        const db = { settings: { get: async (k, d) => d, set: async () => {} } };
        const radios = (platform) => createLiveRadios({ db, getPlayer: () => null, platform });
        const windows = { kind: 'tauri', os: 'windows', mobile: false, liveBase: base };
        const live = radios(windows);
        const eq = createAudioOutput({ platform: windows, library: { servers: [] }, AudioCtx: null, isLive: live.isStream });
        const nova = live.track('radio:nova').streamUrl;
        assert.equal(nova, base + '/a?u=' + encodeURIComponent(url('nova')));
        assert.equal(live.isStream(nova), true, 'a radio still: no place to go back to');
        assert.equal(eq.routeUrl(nova), nova, 'heard as it is, not relayed twice');
        const nts = live.track('radio:nts1').streamUrl;
        assert.equal(nts, url('nts1'));
        assert.equal(live.isStream(nts), true);
        assert.equal(eq.routeUrl(nts), base + '/r?u=' + encodeURIComponent(nts), 'relayed as it comes, for the equalizer only');
        assert.equal(live.isStream(base + '/a?u=' + encodeURIComponent(url('nts1'))), false, 'never asked that way');
        const phone = radios({ kind: 'tauri', os: 'android', mobile: true });
        assert.equal(phone.track('radio:nova').streamUrl, url('nova'));
        assert.equal(phone.isStream(url('nova')), true);
    });

    await test('radios: SomaFM is no longer offered, an address of theirs he added is read from where it is', () => {
        assert.deepEqual(STATIONS.filter((x) => /soma/i.test(x.id + x.name + x.url)), []);
        assert.deepEqual(Object.keys(LOGOS).filter((k) => /^soma/.test(k)), []);
        assert.deepEqual(Object.keys(NOW_SOURCES).filter((k) => /^soma/.test(k)), []);
        const mine = customStation({ name: 'La mienne', url: 'https://ice6.somafm.com/lush-128-mp3' });
        assert.equal(stationTrack(mine).streamUrl, 'https://ice6.somafm.com/lush-128-mp3');
        assert.equal(directOnly(mine.url), true);
        assert.equal(siteOf(mine), 'https://somafm.com/');
        for (const url of [STATIONS.find((x) => x.id === 'nts1').url, 'https://somafm.com.example.net/x', '', null]) assert.equal(directOnly(url), false);
        assert.equal(siteOf({ id: 'custom1', custom: true, url: 'https://radio.example.com/live' }), '', 'unknown: no link');
    });

    await test('radios: a station no longer in the list keeps its name and says so, and breaks nothing', () => {
        for (const id of ['somabeat', 'somagroove', 'somafluid', 'somacliq', 'somasynph', 'somadeep', 'soman5md', 'somavapor', 'somalush', 'somaindie', 'somapoptron', 'soma7soul', 'somasonic', 'somadubstep', 'somatrip']) {
            const st = retiredStation(id);
            assert.match(st.name, /^SomaFM /, id);
            const tr = stationTrack(st, { liveWord: 'En direct', goneWord: 'Plus dans la liste', hls: true });
            assert.deepEqual([tr.id, tr.title, tr.artist, tr.streamUrl], ['radio:' + id, st.name, 'Plus dans la liste', '']);
            assert.match(tr.cover, /^data:image\/svg/);
        }
        assert.equal(retiredStation('fip'), null);
        assert.equal(retiredStation('toString'), null);
        assert.equal(retiredStation('somalush', { somalush: { name: 'Ma Lush' } }).name, 'Ma Lush', 'the name he gave it');
        // In the order he chose: the others keep their places.
        assert.deepEqual(orderStations(STATIONS, ['kexp', 'somalush', 'fip']).slice(0, 2).map((x) => x.id), ['kexp', 'fip']);
        for (const g of groupStations(STATIONS)) assert.ok(g.stations.length, g.name);
    });

    await test('album corrected: title, artist and cover, its songs with it, a field put back is no correction', () => {
        const artistId = (n) => 'artist:' + n.toLowerCase();
        const a = { id: 'album:sub:jf:1', title: 'Sorow', artist: UNKNOWN_ARTIST, artistKey: artistId(UNKNOWN_ARTIST), cover: 'https://nas/x.jpg' };
        assert.equal(safeEdit({ title: '  ', artist: '' }), null);
        assert.equal(safeEdit({ cover: 'data:image/svg+xml;base64,PHN2Zz4=' }), null, 'no SVG');
        const e = editFrom({ title: a.title, artist: a.artist }, { title: 'Sorrow', artist: 'Azza' });
        assert.deepEqual(e, { title: 'Sorrow', artist: 'Azza' });
        assert.equal(editFrom({ title: 'Sorrow', artist: 'Azza' }, { title: 'Sorrow', artist: 'Azza' }), null, 'as the source gives it: nothing kept');
        const kept = editFrom({ title: 'X', artist: 'Y' }, { title: 'X', artist: 'Y' }, { cover: 'data:image/png;base64,AAAA' });
        assert.deepEqual(kept, { cover: 'data:image/png;base64,AAAA' }, 'the cover chosen stays when the form does not touch it');
        assert.equal(editFrom({ title: 'X', artist: 'Y' }, { title: 'X', artist: 'Y', cover: '' }, kept), null, "'' takes it away");
        const b = editedAlbum(a, e, artistId);
        assert.equal(b.title, 'Sorrow');
        assert.equal(b.artist, 'Azza');
        assert.equal(b.artistKey, 'artist:azza');
        assert.deepEqual(b.orig, { title: 'Sorow', artist: UNKNOWN_ARTIST, cover: 'https://nas/x.jpg' });
        assert.equal(editedAlbum(a, null, artistId), a);
        const song = { id: 's1', title: 'One', artist: UNKNOWN_ARTIST, album: 'Sorow', albumKey: a.id, artistKey: artistId(UNKNOWN_ARTIST) };
        const s2 = editedTrack(song, e, UNKNOWN_ARTIST, artistId);
        assert.equal(s2.artist, 'Azza');
        assert.equal(s2.album, 'Sorrow');
        assert.equal(s2.artistKey, 'artist:azza', 'its link leads to the new artist');
        const guest = editedTrack({ ...song, artist: 'Guest' }, e, UNKNOWN_ARTIST, artistId);
        assert.equal(guest.artist, 'Guest', 'a guest on one song keeps his name');
        const m = readEdits({ [a.id]: { title: 'Sorrow', artist: 'Azza', cover: 'data:image/png;base64,AAAA' } }, { [a.id]: 'data:image/png;base64,BBBB', other: 'javascript:x' });
        assert.deepEqual(m.get(a.id), { title: 'Sorrow', artist: 'Azza', cover: 'data:image/png;base64,BBBB' }, 'names synced, the cover from the device');
        assert.equal(m.has('other'), false);
    });
}
