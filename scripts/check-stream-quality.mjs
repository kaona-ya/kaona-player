// The stream quality (src/app/stream-quality.js): a cap on Wi-Fi, another on
// mobile data, one for downloads, and the URLs Jellyfin and Subsonic get.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createStreamQuality, QUALITY_DEFAULTS } from '../src/app/stream-quality.js';
import { createJellyfin } from '../src/sources/jellyfin.js';
import { createSubsonic } from '../src/sources/subsonic.js';
import { outputRows, describeTrackInfo, qualityBadge, listTag } from '../src/app/track-info.js';
import { createDataUsage } from '../src/app/data-usage.js';

const memoryDb = () => {
    const m = new Map();
    return { settings: { get: async (k, d) => (m.has(k) ? m.get(k) : d), set: async (k, v) => { m.set(k, v); } }, raw: m };
};

export async function streamQualityTests(test) {
    await test('stream quality: Wi-Fi, mobile data (the phone says), downloads, kept on the device', async () => {
        const db = memoryDb();
        let tell = null;
        const q = createStreamQuality({ db, platform: { onNetwork: (cb) => { tell = cb; } } });
        await q.load();
        assert.equal(q.get('quality:wifi'), QUALITY_DEFAULTS['quality:wifi']);
        assert.equal(q.stream(), 0, 'Wi-Fi: the file as it is');
        const seen = [];
        q.onChange((m) => seen.push(m));
        tell({ metered: true });
        tell({ metered: true });
        assert.equal(q.metered, true);
        assert.deepEqual(seen, [true], 'told once per change');
        assert.equal(q.stream(), 0, 'mobile data: the file as it is by default (Lucas, 1 Nov.)');
        await q.set('quality:mobile', '128');
        assert.equal(q.stream(), 128);
        assert.equal(db.raw.get('quality:mobile'), '128');
        // The last 10 % of the month's cap: 320 at most on mobile data, Wi-Fi untouched.
        q.setPinch(true);
        assert.equal(q.stream(), 128, 'a lower choice stays');
        await q.set('quality:mobile', 'orig');
        assert.equal(q.stream(), 320, 'the file as it is becomes 320');
        tell({ metered: false });
        assert.equal(q.stream(), 0, 'Wi-Fi: never pinched');
        q.setPinch(false);
        tell({ metered: true });
        assert.equal(q.stream(), 0);
        await q.set('quality:mobile', '128');
        tell({ metered: false });
        assert.equal(q.stream(), 0);
        assert.equal(q.download(), 0);
        await q.set('quality:offline', '192');
        assert.equal(q.download(), 192);
        await q.set('nope', '1');
        assert.equal(db.raw.has('nope'), false);
        // A second start reads what was chosen.
        const again = createStreamQuality({ db, platform: {} });
        await again.load();
        assert.equal(again.get('quality:mobile'), '128');
        assert.equal(again.stream(), 0, 'no network info: the Wi-Fi quality');
    });

    await test('stream quality: Jellyfin and Subsonic URLs at the cap or as they are', async () => {
        const jf = createJellyfin({ url: 'https://jellyfin.home.example', token: 'tok', userId: 'u1', deviceId: 'd1', fetchImpl: async () => { throw new Error('no network'); } });
        const orig = new URL(jf.streamUrl('t1'));
        assert.equal(orig.pathname, '/Audio/t1/universal');
        assert.equal(orig.searchParams.get('MaxStreamingBitrate'), '100000000');
        assert.match(orig.searchParams.get('Container'), /m4a\|aac/);
        assert.doesNotMatch(orig.searchParams.get('Container'), /alac/, 'Chromium has no ALAC: converted');
        assert.match(new URL(jf.streamUrl('t1', { alac: true })).searchParams.get('Container'), /m4a\|alac/, 'the iPhone takes it as it is');
        assert.equal(new URL(jf.streamUrl('t1', { maxBitRate: 192 })).searchParams.get('MaxStreamingBitrate'), '192000');
        const file = jf.downloadUrl('t1', { suffix: 'flac' });
        assert.equal(file.ext, 'flac');
        assert.equal(new URL(file.url).pathname, '/Items/t1/Download');
        const mp3 = jf.downloadUrl('t1', { maxBitRate: 128, suffix: 'flac' });
        assert.equal(mp3.ext, 'mp3');
        assert.equal(new URL(mp3.url).pathname, '/Audio/t1/stream.mp3');
        assert.equal(new URL(mp3.url).searchParams.get('audioBitRate'), '128000');

        const sub = createSubsonic({ url: 'https://music.example', username: 'u', token: 't', salt: 's', fetchImpl: async () => { throw new Error('no network'); } });
        assert.equal(new URL(sub.streamUrl('s1')).searchParams.get('maxBitRate'), null);
        assert.equal(new URL(sub.streamUrl('s1', { maxBitRate: 0 })).searchParams.get('maxBitRate'), null);
        assert.equal(new URL(sub.streamUrl('s1', { maxBitRate: 192 })).searchParams.get('maxBitRate'), '192');
        assert.equal(new URL(sub.downloadUrl('s1', { suffix: 'flac' }).url).pathname, '/rest/download');
        const capped = sub.downloadUrl('s1', { maxBitRate: 96, suffix: 'flac' });
        assert.equal(capped.ext, 'mp3');
        assert.equal(new URL(capped.url).searchParams.get('format'), 'mp3');
    });

    await test('high resolution on the iPhone: what is read and where it goes, mobile data counted', async () => {
        assert.deepEqual(outputRows(null), []);
        const rows = outputRows({ trackId: 'a', codec: 'flac', bits: 24, fileRate: 96000, route: 'usb', routeName: 'DAC', outRate: 96000 });
        assert.equal(rows.length, 2);
        assert.match(rows[0].value, /^FLAC · 24 .* · 96 kHz$/);
        assert.match(rows[1].value, /96 kHz$/);
        const bt = outputRows({ codec: 'flac', bits: 0, fileRate: 44100, route: 'bluetooth', outRate: 48000 });
        assert.match(bt[0].value, /^FLAC · 44[.,]1 kHz$/, 'an unknown depth is left out');
        assert.match(bt[1].value, /48 kHz$/);
        const info = describeTrackInfo({ id: 'a', title: 'T', codec: 'flac', bitDepth: 24, sampleRate: 96000, bitRate: 2850 }, null, { codec: 'flac', fileRate: 96000, route: 'speaker', outRate: 48000 });
        const audio = info.rows.find((r) => /FLAC/.test(r.value));
        assert.match(audio.value, /24 .*96 kHz · 2850 kbps/, 'bits, kHz and kbps in the sheet');
        assert.ok(info.rows.length > outputRows(null).length + 3);
        // The counter: Android's and the iPhone's (its own engine), nowhere else.
        const lib = { quality: { metered: false }, isOffline: () => false };
        const mk = (platform) => createDataUsage({ platform, library: lib, getPlayer: () => null, toast: () => {} });
        assert.equal(mk({ mobile: true, os: 'ios', nativeAudio: true, audioCommand: () => {} }).kind, 'ios');
        assert.equal(mk({ mobile: true, os: 'ios', nativeAudio: false, audioCommand: () => {} }).supported, false, 'the page player is not counted');
        assert.equal(mk({ mobile: true, os: 'android', audioCommand: () => {} }).kind, 'android');
        assert.equal(mk({ mobile: false, os: 'windows', audioCommand: () => {} }).supported, false);
    });

    await test('quality badge: FLAC 24/96 from the engine, MP3 320 from the library, converted at a cap', () => {
        const flac = { id: 'sub:s1:t1', suffix: 'flac', bitRate: 1411 };
        assert.deepEqual(qualityBadge(flac), { text: 'FLAC · 1411 kbps', short: 'FLAC', lossless: true, converted: false, bitPerfect: false });
        assert.equal(qualityBadge({ ...flac, bitDepth: 24, sampleRate: 96000 }).text, 'FLAC 24/96 · 1411 kbps', 'Jellyfin’s MediaStreams, before the engine speaks');
        assert.equal(qualityBadge({ ...flac, bitDepth: 16, sampleRate: 44100 }, { out: { trackId: flac.id, codec: 'flac', bits: 0, fileRate: 0 } }).text, 'FLAC 16/44.1 · 1411 kbps', 'the engine without figures: the library’s');
        assert.equal(qualityBadge(flac, { out: { trackId: flac.id, codec: 'flac', bits: 24, fileRate: 96000 } }).text, 'FLAC 24/96 · 1411 kbps');
        assert.equal(qualityBadge(flac, { out: { trackId: flac.id, codec: 'flac', bits: 0, fileRate: 44100 } }).text, 'FLAC 44.1k · 1411 kbps');
        assert.equal(qualityBadge(flac, { out: { trackId: 'other', codec: 'mp3' } }).text, 'FLAC · 1411 kbps', 'another song’s reading is ignored');
        const conv = qualityBadge(flac, { out: { trackId: flac.id, codec: 'mp3' }, capKbps: 320 });
        assert.equal(conv.converted, true);
        assert.match(conv.text, /^MP3 320 kbps · /);
        assert.equal(conv.short, 'MP3 320 kbps', 'the first part, for a pill with no room');
        assert.match(qualityBadge(flac, { capKbps: 192 }).text, /^MP3 192 kbps · /, 'a server at a cap, before the engine says');
        assert.deepEqual(qualityBadge({ id: 'sub:s1:t2', suffix: 'mp3', bitRate: 320 }), { text: 'MP3 320 kbps', short: 'MP3 320 kbps', lossless: false, converted: false, bitPerfect: false });
        assert.equal(qualityBadge({ id: 'sub:s1:t2', suffix: 'mp3', bitRate: 320 }, { capKbps: 128 }).text, 'MP3 320 kbps', 'under the cap: as it is');
        assert.equal(qualityBadge({ id: 'sc:1', service: 'soundcloud' }), null, 'nothing known: no badge');
        assert.equal(qualityBadge({ id: 'sc:1' }, { out: { trackId: 'sc:1', codec: 'aac' } }).text, 'AAC');
        assert.equal(qualityBadge({ id: 'sc:1' }, { out: { trackId: 'sc:1', codec: 'aac', kbps: 256 } }).text, 'AAC 256 kbps', 'the engine’s measured rate');
        assert.equal(qualityBadge({ id: 'sub:s1:t2', suffix: 'mp3', bitRate: 320 }, { out: { trackId: 'sub:s1:t2', codec: 'mp3', kbps: 318 } }).text, 'MP3 320 kbps', 'the whole file’s count, to the usual rate');
        assert.equal(qualityBadge({ id: 'sub:s1:t2', suffix: 'mp3' }, { out: { trackId: 'sub:s1:t2', codec: 'mp3', kbps: 245 } }).text, 'MP3 245 kbps', 'a VBR file’s own rate');
    });

    await test('list tag: Hi-Res above the CD, the codec for a lossless file, nothing for mp3', () => {
        assert.deepEqual(listTag({ id: 'jf:s1:t1', codec: 'FLAC', lossless: true, bitDepth: 24, sampleRate: 96000 }), { text: 'Hi-Res', hires: true, title: 'FLAC · 24 bits · 96 kHz' });
        assert.equal(listTag({ id: 'jf:s1:t1', codec: 'FLAC', lossless: true, bitDepth: 16, sampleRate: 88200 }).text, 'Hi-Res', '88.2 kHz counts');
        assert.deepEqual(listTag({ id: 'jf:s1:t2', codec: 'FLAC', lossless: true, bitDepth: 16, sampleRate: 44100 }), { text: 'FLAC', hires: false, title: 'FLAC · 16 bits · 44,1 kHz' });
        assert.equal(listTag({ id: 'sub:s1:t3', suffix: 'flac' }).text, 'FLAC', 'a suffix alone');
        assert.equal(listTag({ id: 'local:4', codec: 'ALAC', lossless: true }).text, 'ALAC');
        assert.equal(listTag({ id: 'jf:s1:t5', codec: 'MP3', lossless: false, bitRate: 320 }), null);
        assert.equal(listTag({ id: 'sc:6', service: 'soundcloud' }), null, 'nothing known');
    });
}
