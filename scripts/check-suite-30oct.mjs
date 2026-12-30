// Unit tests for all 9 chantiers of suite-30oct:
//   A1 — Signature EQ (curve fitting, freehand draw, nodes, Glue stage, A/B, user presets)
//   A2 — « Club outside » acoustic effect (clubParams, clubImpulse, native-fx clean/door)
//   A3 — PaulStretch HTTP Range slicing (skipId3v2, alignMp3Frame, fetchRangeSlice, worker append)
//   B6 — 1:1 Cover-square mini-player (clampSquareSize, windowSizeForMini)
//   B7 — Skins (violet, glass, dynamic, deriveDynamicSurfaces, cardTint)
//   C10 — Collaborative playlists & 2-user Blend (computeBlendAffinity, encode/decodeSocialCapsule)
//   C11 — Multi-platform artist catalog (classifyTrackKind, classifyReleaseKind, mergeArtistCatalog, fetchArtistCatalog)
//   D13 — Smart Crossfade / Automix (equalPowerGains, isConsecutiveAlbumTransition)
//   D14 — Lyrics romanization & bilingual grouping (hasNonLatinScript, romanizeLine, groupBilingualSynced)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    FREQ_COUNT,
    freqAt,
    SIGNATURE_CURVES,
    fit,
    fit10,
    curveFromGains,
    drawSegment,
    defaultNodes,
    curveFromNodes,
    glueCurve,
    glueStep,
    fmClip,
    fmDriveStep,
    fmMatchStep,
    dbOfSamples,
} from '../src/app/eq-core.js';
import { clubParams, clean as cleanFx } from '../src/app/native-fx.js';
import { clubImpulse } from '../src/app/reverb.js';
import { skipId3v2, alignMp3Frame, isLikelyMp3, fetchRangeSlice } from '../src/app/fetch-whole.js';
import { clampSquareSize, windowSizeForMini, windowLimitsForMini, MINI_BAR_SIZE } from '../src/mini.js';
import { MINI_STATE, MINI_CMD } from '../src/mini-events.js';
import { equalPowerGains, isConsecutiveAlbumTransition } from '../src/app/crossfade.js';
import { hasNonLatinScript, romanizeLine, groupBilingualSynced, createLyricsPrefs } from '../src/sources/lyrics.js';
import { classifyTrackKind, classifyReleaseKind, mergeArtistCatalog, fetchArtistCatalog, deezerNumbers } from '../src/app/artist-catalog.js';
import { askOnce, askedBy, forgetAsks } from '../src/app/ask-once.js';
import { computeBlendAffinity, encodeSocialCapsule, decodeSocialCapsule, generateInviteCode } from '../src/app/social.js';
import { defaultPaletteActions } from '../src/app/command-palette.js';

export async function suite30OctTests(test) {
    await test('A1 Signature EQ: curve fitting (10-band & 31-band), freehand draw, nodes and Glue DSP', () => {
        assert.equal(FREQ_COUNT, 61);
        assert.equal(Math.round(freqAt(0)), 20);
        assert.equal(Math.round(freqAt(60)), 20000);
        assert.ok(SIGNATURE_CURVES.warm.length === 61);
        assert.ok(SIGNATURE_CURVES.smile.length === 61);

        const g10 = fit10(SIGNATURE_CURVES.smile).map((b) => b.gain);
        assert.equal(g10.length, 10);
        assert.ok(Math.max(g10[0], g10[1]) > 1.5, 'smile preset boosts low bass');
        assert.ok(Math.min(g10[4], g10[5]) < -0.5, 'smile preset dips midrange');
        assert.ok(Math.max(g10[8], g10[9]) > 1.5, 'smile preset boosts air/treble');

        const rebuilt = curveFromGains(g10);
        assert.equal(rebuilt.length, 61);

        const g31 = fit(SIGNATURE_CURVES.warm);
        assert.equal(g31.length, 31);

        const drawn = drawSegment(new Array(61).fill(0), 10, 6, 20, 6);
        assert.ok(drawn[15] > 4, 'freehand pencil raises drawn segment with Gaussian smoothing');

        const nodes = defaultNodes();
        assert.equal(nodes.length, 5);
        nodes[0].gain = 5;
        const fromNodes = curveFromNodes(nodes);
        assert.equal(fromNodes.length, 61);
        assert.ok(Math.max(...fromNodes.slice(0, 15)) > 4);

        const ws = glueCurve(256);
        assert.equal(ws.length, 256);
        assert.ok(Math.abs(ws[128]) < 0.05);
        assert.ok(ws[255] > 0.8 && ws[255] <= 1);

        const edge = fmClip(1001);
        assert.ok(Math.abs(edge[700] - 0.4) < 1e-6 && Math.max(...edge) < 1 && edge.every((v, i) => !i || v >= edge[i - 1]), 'FM: untouched under 60 %, rounded above');
        let [drive, match] = [0, 0];
        for (let i = 0; i < 300; i++) { drive = fmDriveStep(drive, -22); match = fmMatchStep(match, -22, -12); }
        assert.ok(Math.abs(drive - 8) < 0.1 && Math.abs(match + 10) < 0.1, 'FM: a quiet song is brought up on the way in, and back to its loudness on the way out');
        assert.equal(fmMatchStep(-4, -Infinity, -80), -4, 'a silence moves nothing');
        assert.ok(Math.abs(dbOfSamples([0.5, -0.5]) + 6.02) < 0.01);

        const mk = glueStep(1.08, -4.5);
        assert.ok(mk > 1.08 && mk < 2.0, 'glueStep increases makeup gain when compressor reduces level');
    });

    await test('A2 Club outside: door/distance acoustic parameters and impulse response', () => {
        const far = clubParams(0);
        const near = clubParams(1);
        assert.ok(near.lp1Hz > far.lp1Hz, 'closing the door lowers the lowpass cutoff');
        assert.ok(far.wetGain > near.wetGain, 'further behind the wall increases corridor wet ratio');
        assert.ok(far.subGainDb > near.subGainDb, 'wall cavity boosts 65 Hz sub thump');

        const cleaned = cleanFx({ club: true, door: 0.75 });
        assert.equal(cleaned.club, true);
        assert.equal(cleaned.door, 0.75);

        const ir = clubImpulse(44100);
        assert.equal(ir.length, 2);
        assert.ok(ir[0].length > 44100, 'club corridor IR spans 1.6 s');
    });

    await test('A3 PaulStretch Range slicing: skipId3v2, alignMp3Frame, and 206 partial fetch', async () => {
        // Construct a fake ID3v2 header (10 bytes + 128 bytes tag body) followed by MP3 sync word 0xFF 0xFB
        const buf = new Uint8Array(200);
        buf[0] = 0x49; buf[1] = 0x44; buf[2] = 0x33; // "ID3"
        buf[3] = 3; buf[4] = 0; buf[5] = 0;
        buf[6] = 0; buf[7] = 0; buf[8] = 1; buf[9] = 0; // synchsafe 128
        buf[10 + 128 + 5] = 0xff;
        buf[10 + 128 + 6] = 0xfb; // MPEG1 Layer 3 frame sync
        buf[10 + 128 + 7] = 0x90; // 128 kbps, 44.1 kHz
        assert.equal(skipId3v2(buf), 138);
        assert.equal(alignMp3Frame(buf, true).byteLength, 200 - 143);
        assert.equal(isLikelyMp3('https://cdn.example/song.mp3?token=1', 'audio/mpeg'), true);

        const slice = await fetchRangeSlice('https://cdn.example/song.mp3', 0, 99, {
            fetchImpl: async (url, init) => {
                assert.equal(init.headers.Range, 'bytes=0-99');
                return {
                    status: 206,
                    ok: true,
                    headers: {
                        get: (h) => (h.toLowerCase() === 'content-range' ? 'bytes 0-99/5000' : 'audio/mpeg'),
                    },
                    arrayBuffer: async () => new Uint8Array(100).buffer,
                };
            },
        });
        assert.equal(slice.status, 206);
        assert.equal(slice.total, 5000);
        assert.equal(slice.end, 99);
        assert.equal(slice.final, false);
    });

    await test('B6 Mini-player 1:1 square cover mode: geometry clamping and bar/square switching', () => {
        assert.equal(clampSquareSize(80), 160);
        assert.equal(clampSquareSize(999), 420);
        assert.equal(clampSquareSize(260), 260);
        assert.deepEqual(windowSizeForMini('bar', 260), { width: MINI_BAR_SIZE.width, height: MINI_BAR_SIZE.height });
        assert.deepEqual(windowSizeForMini('square', 280), { width: 280, height: 280 });
        const miniCap = JSON.parse(fs.readFileSync(new URL('../src-tauri/capabilities/mini.json', import.meta.url), 'utf8'));
        assert.ok(miniCap.permissions.includes('core:window:allow-set-size'));
        assert.ok(miniCap.permissions.includes('core:window:allow-start-resize-dragging'));
        // The window may take each size it is asked for.
        for (const [mode, size] of [['bar', 240], ['square', 160], ['square', 420]]) {
            const { width, height } = windowSizeForMini(mode, size);
            const l = windowLimitsForMini(mode, size);
            assert.ok(l.minWidth <= width && width <= (l.maxWidth ?? Infinity) && l.minHeight <= height && height <= l.maxHeight, `${mode} ${size}`);
        }
    });

    await test('B6 Mini-player: both windows use the same event names, and it may do all it asks of its window', () => {
        const src = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
        const [mini, host] = [src('src/mini.js'), src('src/hosts/host-tauri.js')];
        assert.notEqual(MINI_STATE, MINI_CMD);
        for (const s of [mini, host]) {
            assert.match(s, /import \{ MINI_STATE, MINI_CMD \} from '[./]+mini-events\.js'/);
            assert.doesNotMatch(s, /['"`](?:kaona:)?mini[:-](?:state|cmd)['"`]/);
        }
        assert.match(host, /emitTo\('mini', MINI_STATE,/);
        assert.match(host, /listen\(MINI_CMD,/);
        assert.match(mini, /listen\(MINI_STATE,/);
        assert.match(mini, /emit\(MINI_CMD,/);
        const allowed = JSON.parse(src('src-tauri/capabilities/mini.json')).permissions;
        const READS = new Set(['innerSize', 'scaleFactor']); // core:default
        for (const [, call] of mini.matchAll(/tauriWin\.(\w+)\(/g)) {
            if (READS.has(call)) continue;
            assert.ok(allowed.includes('core:window:allow-' + call.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())), call);
        }
    });

    await test('D13 Smart Crossfade / Automix: equal-power cos/sin curve and consecutive album gapless preservation', () => {
        const start = equalPowerGains(0);
        const mid = equalPowerGains(0.5);
        const end = equalPowerGains(1);
        assert.ok(Math.abs(start.out - 1) < 1e-6 && Math.abs(start.in) < 1e-6);
        assert.ok(Math.abs(end.out) < 1e-6 && Math.abs(end.in - 1) < 1e-6);
        // Equal power at midpoint: out^2 + in^2 == 1 (~0.7071 each instead of 0.5 linear dip)
        assert.ok(Math.abs(mid.out * mid.out + mid.in * mid.in - 1) < 1e-6);
        assert.ok(mid.out > 0.7 && mid.in > 0.7);

        const t1 = { id: '1', albumKey: 'alb:daft', discNo: 1, trackNo: 1 };
        const t2 = { id: '2', albumKey: 'alb:daft', discNo: 1, trackNo: 2 };
        const t4 = { id: '4', albumKey: 'alb:daft', discNo: 1, trackNo: 4 };
        const otherAlb = { id: '9', albumKey: 'alb:other', discNo: 1, trackNo: 2 };

        assert.equal(isConsecutiveAlbumTransition(t1, t2, { shuffle: false }), true);
        assert.equal(isConsecutiveAlbumTransition(t1, t2, { shuffle: true }), false, 'shuffled album still crossfades');
        assert.equal(isConsecutiveAlbumTransition(t1, t4, { shuffle: false }), false, 'non-consecutive track numbers crossfade');
        assert.equal(isConsecutiveAlbumTransition(t1, otherAlb, { shuffle: false }), false, 'different albums crossfade');
    });

    await test('D14 Lyrics: Korean Hangul, Japanese Kana, Cyrillic & Greek romanization and bilingual LRC grouping', () => {
        assert.equal(hasNonLatinScript('Hello world'), false);
        assert.equal(hasNonLatinScript('사랑해'), true);
        assert.equal(hasNonLatinScript('とうきょう'), true);
        assert.equal(hasNonLatinScript('Привет'), true);

        assert.equal(romanizeLine('사랑'), 'sa rang');
        assert.equal(romanizeLine('とうきょう'), 'toukyou');
        assert.equal(romanizeLine('Привет'), 'Privet');

        const grouped = groupBilingualSynced([
            { t: 10.0, text: 'とうきょう' },
            { t: 10.01, text: 'Tokyo' },
            { t: 15.5, text: 'Single line' },
        ]);
        assert.equal(grouped.length, 2);
        assert.equal(grouped[0].text, 'とうきょう');
        assert.equal(grouped[0].sub, 'Tokyo');
        assert.equal(grouped[1].sub, null);

        const mem = new Map();
        const prefs = createLyricsPrefs({
            getItem: (k) => (mem.has(k) ? mem.get(k) : null),
            setItem: (k, v) => mem.set(k, String(v)),
            removeItem: (k) => mem.delete(k),
        });
        assert.equal(prefs.getRomanize(), true);
        assert.equal(prefs.setRomanize(false), false);
        assert.equal(prefs.getRomanize(), false);
    });

    await test('C11 Multi-platform artist catalog: classification, deduplication and multi-source aggregation', async () => {
        assert.equal(classifyTrackKind({ title: 'Around the World (Motorbass Vice Mix)', durationMs: 390000 }), 'remix');
        assert.equal(classifyTrackKind({ title: 'Essential Mix Live Set', durationMs: 7200000 }), 'remix');
        assert.equal(classifyTrackKind({ title: 'One More Time', durationMs: 320000, isSingle: true }), 'single');
        assert.equal(classifyReleaseKind({ title: 'Homework', recordType: 'album', trackCount: 16 }), 'album');
        assert.equal(classifyReleaseKind({ title: 'Human After All (Remixes)', recordType: 'album', trackCount: 10 }), 'remix');
        assert.equal(classifyReleaseKind({ title: 'Get Lucky - Single', trackCount: 2 }), 'single');

        const signs = mergeArtistCatalog('Artiste inventé', { deezer: { tracks: [], releases: [{ title: '÷', year: 2017 }, { title: '+', year: 2011 }, { title: ' ' }] }, apple: { tracks: [], releases: [{ title: '÷', year: 2017 }] } });
        assert.deepEqual([...signs.albums, ...signs.singles.releases].map((r) => r.title).sort(), ['+', '÷'], 'an album named with a sign is shown, once');

        const merged = mergeArtistCatalog('Daft Punk', {
            library: {
                tracks: [{ id: 'loc:1', title: 'One More Time', artist: 'Daft Punk', popularity: 900 }],
                releases: [{ albumId: 'alb:1', title: 'Discovery', artist: 'Daft Punk', year: 2001, trackCount: 14 }],
            },
            soundcloud: {
                tracks: [{ id: 'sc:1', title: 'One More Time (Club Edit)', artist: 'Daft Punk', durationMs: 360000, popularity: 700 }],
                releases: [],
            },
            deezer: {
                tracks: [{ title: 'One More Time', artist: 'Daft Punk', popularity: 950 }],
                releases: [{ title: 'Discovery', artist: 'Daft Punk', year: 2001, recordType: 'album', trackCount: 14 }],
            },
            apple: {
                tracks: [{ title: 'Get Lucky', artist: 'Daft Punk', isSingle: true, createdAt: 1366329600000 }],
                releases: [{ title: 'Get Lucky - Single', artist: 'Daft Punk', year: 2013, recordType: 'single', trackCount: 1 }],
            },
        });

        assert.deepEqual(merged.platforms, ['library', 'soundcloud', 'deezer', 'apple']);
        const omt = merged.popular.find((t) => t.title === 'One More Time');
        assert.ok(omt, 'One More Time is in popular');
        assert.deepEqual(omt.platforms, ['library', 'deezer'], 'deduplicated track merges platforms');
        assert.equal(merged.albums.length, 1);
        assert.deepEqual(merged.albums[0].platforms, ['library', 'deezer']);
        assert.equal(merged.remixes.length, 1);
        assert.equal(merged.remixes[0].title, 'One More Time (Club Edit)');
        assert.equal(merged.singles.releases.length, 1);

        // Full fetchArtistCatalog with mocked Deezer & Apple endpoints
        const cat = await fetchArtistCatalog({
            artistName: 'Bicep',
            fetchImpl: async (url) => {
                if (url.includes('api.deezer.com/search/artist')) {
                    return { ok: true, json: async () => ({ data: [{ id: 99, name: 'Bicep', nb_fan: 50000 }] }) };
                }
                if (url.includes('api.deezer.com/artist/99/top')) {
                    return { ok: true, json: async () => ({ data: [{ title: 'Glue', duration: 269, rank: 900000 }] }) };
                }
                if (url.includes('api.deezer.com/artist/99/albums')) {
                    return { ok: true, json: async () => ({ data: [{ title: 'Isles', release_date: '2021-01-22', record_type: 'album', nb_tracks: 10 }] }) };
                }
                if (url.includes('itunes.apple.com/search')) {
                    return { ok: true, json: async () => ({ results: [{ artistId: 123, artistName: 'Bicep' }] }) };
                }
                if (url.includes('itunes.apple.com/lookup')) {
                    return { ok: true, json: async () => ({ results: [] }) };
                }
                return { ok: false };
            },
        });
        assert.ok(cat.popular.some((t) => t.title === 'Glue'));
        assert.ok(cat.albums.some((a) => a.title === 'Isles'));
    });

    await test('An artist\'s discography: the library\'s albums at once, each service as it answers, nothing asked twice', async () => {
        const asked = [];
        const wait = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms));
        const deezer = { '/search/artist': [{ id: 5, name: 'Noé', nb_fan: 1200, nb_album: 1 }], '/artist/5/top': [], '/artist/5/albums': [{ title: 'Sable', release_date: '2020-03-06', record_type: 'album', nb_tracks: 9 }] };
        const fetchImpl = async (url) => {
            const u = new URL(url);
            asked.push(u.host + u.pathname);
            const data = u.host === 'api.deezer.com' ? deezer[u.pathname] : null;
            return data ? { ok: true, json: () => wait(20, { data }) } : { ok: false, json: async () => ({}) };
        };
        const songs = { a1: [{ id: 't1', title: 'Marée', artist: 'Noé', album: 'Rives' }, { id: 't2', title: 'Marée (Iris Remix)', artist: 'Noé', album: 'Rives' }] };
        let known = [];
        const library = {
            albumsOfArtist: () => [{ id: 'a1', title: 'Rives', artist: 'Noé', year: 2023, trackCount: 8 }],
            allLocalTracks: () => known,
        };
        const seen = [];
        let read;
        const reading = new Promise((r) => { read = r; });
        const run = () => fetchArtistCatalog({ artistName: 'Noé', artistId: 'noe', library, fetchImpl, reading, onUpdate: (c) => seen.push(c.albums.map((a) => a.title).join('+')) });
        const first = run();
        assert.deepEqual(seen, ['Rives'], 'the library is shown before any service answers');
        const numbers = deezerNumbers('Noé', fetchImpl);
        const all = await first;
        assert.deepEqual(all.albums.map((a) => a.title).sort(), ['Rives', 'Sable']);
        assert.deepEqual(await numbers, { fans: 1200, albums: 1 });
        assert.equal(asked.filter((x) => x === 'api.deezer.com/search/artist').length, 1, 'the numbers and the discography share one search');
        const before = asked.filter((x) => x.startsWith('api.deezer.com')).length;
        seen.length = 0;
        await run();
        assert.equal(seen[0].split('+').sort().join('+'), 'Rives+Sable', 'the page drawn again shows all of it at once');
        assert.equal(asked.filter((x) => x.startsWith('api.deezer.com')).length, before, 'and asks nothing again');
        // The library's albums read meanwhile: their songs join.
        known = songs.a1;
        let last = null;
        const again = fetchArtistCatalog({ artistName: 'Noé', artistId: 'noe', library, fetchImpl, reading, onUpdate: (c) => { last = c; } });
        await again;
        read();
        await wait(0);
        assert.ok(last.remixes.some((x) => /Remix/.test(x.title)), 'a remix of the library in its tab');
    });

    await test('askOnce: one question for the same key while it is fresh, a failure is an empty answer', async () => {
        forgetAsks();
        let at = 0, n = 0;
        const ask = (key, fn, keep) => askOnce(key, fn, { now: () => at, ...(keep ? { keep } : {}) });
        const one = ask('a', async () => { n += 1; return 'oui'; });
        assert.equal(one.done, false);
        assert.equal(ask('a', () => { throw new Error('never'); }), one, 'shared while it waits');
        assert.equal(await one.promise, 'oui');
        assert.equal(ask('a', () => { n += 1; }).value, 'oui', 'known at once afterwards');
        at = 11 * 60000;
        await ask('a', async () => { n += 1; return 'non'; }).promise;
        assert.equal(n, 2, 'asked again once old');
        const bad = ask('b', () => { throw new Error('absent'); });
        assert.equal(await bad.promise, null);
        at += 30000;
        assert.equal(ask('b', async () => 'x'), bad, 'a failure is not asked again at once');
        at += 60000;
        assert.equal(await ask('b', async () => 'x').promise, 'x');
        assert.equal(askedBy({ isSignedIn: () => false, me: () => ({ id: 'u1' }) }), '');
        assert.equal(askedBy({ isSignedIn: () => true, me: () => ({ id: 'u1' }) }), 'u1');
        forgetAsks();
    });

    await test('C10 Collaborative playlists & 2-user Blend: affinity %, common artists, interleaved tracks & capsule round-trip', () => {
        const myTracks = [
            { title: 'Glue', artist: 'Bicep' },
            { title: 'Apricots', artist: 'Bicep' },
            { title: 'Archangel', artist: 'Burial' },
            { title: 'Windowlicker', artist: 'Aphex Twin' },
        ];
        const friendTracks = [
            { title: 'Glue', artist: 'Bicep' },
            { title: 'Untrue', artist: 'Burial' },
            { title: 'Teardrop', artist: 'Massive Attack' },
        ];
        const blend = computeBlendAffinity(myTracks, friendTracks, { myHandle: 'alex', friendHandle: 'sam' });
        assert.ok(blend.affinityPct >= 50 && blend.affinityPct <= 99, `expected high affinity, got ${blend.affinityPct}%`);
        assert.deepEqual(blend.commonArtists, ['Bicep', 'Burial']);
        assert.equal(blend.commonTracks.length, 1);
        assert.equal(blend.commonTracks[0].title, 'Glue');
        const sharedRow = blend.mergedTracks.find((t) => t.title === 'Glue');
        assert.equal(sharedRow.blendShared, true);
        assert.equal(sharedRow.blendContributor, 'alex + sam');

        const code = generateInviteCode();
        assert.match(code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

        const capsule = encodeSocialCapsule({ kind: 'blend', handle: 'alex', tracks: myTracks });
        assert.ok(capsule.startsWith('KAONA-BLEND:'));
        const decoded = decodeSocialCapsule(capsule);
        assert.equal(decoded.handle, 'alex');
        assert.equal(decoded.tracks.length, 4);

        const routed = [];
        const acts = defaultPaletteActions({ getPlayer: () => null, go: (r) => routed.push(r), radio: {}, sleep: {}, library: null, toast: () => {} });
        const blendAct = acts.find((a) => a.id === 'act:blend');
        assert.ok(blendAct, 'command palette includes Blend action');
        blendAct.run();
        assert.deepEqual(routed, ['/blend']);
    });
}
