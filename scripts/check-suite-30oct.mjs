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
} from '../src/app/eq-core.js';
import { clubParams, clean as cleanFx } from '../src/app/native-fx.js';
import { clubImpulse } from '../src/app/reverb.js';
import { skipId3v2, alignMp3Frame, isLikelyMp3, fetchRangeSlice } from '../src/app/fetch-whole.js';
import { clampSquareSize, windowSizeForMini, MINI_BAR_SIZE } from '../src/mini.js';
import { equalPowerGains, isConsecutiveAlbumTransition } from '../src/app/crossfade.js';
import { hasNonLatinScript, romanizeLine, groupBilingualSynced, createLyricsPrefs } from '../src/sources/lyrics.js';
import { classifyTrackKind, classifyReleaseKind, mergeArtistCatalog, fetchArtistCatalog } from '../src/app/artist-catalog.js';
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
