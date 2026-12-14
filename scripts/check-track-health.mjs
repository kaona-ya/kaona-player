// Tests for technical track inspection and library health diagnostics.
import assert from 'node:assert/strict';
import { describeTrackInfo, formatTrackInfoText, auditLibraryHealth } from '../src/app/track-info.js';

export async function trackHealthTests(test) {
    await test('describeTrackInfo: extracts codec, lossless, replaygain, offline, alternative and portableRef', () => {
        const fakeLib = {
            portableRef: (id) => `src:srv1:${id}`,
            sourceLabel: (t) => (t.source === 'local' ? 'Dossier local' : 'Mon Navidrome'),
            offlineInfo: (id) => (id === 'sub:s1:42' ? { bytes: 15728640, mime: 'audio/flac' } : null),
            isOffline: (id) => id === 'sub:s1:42',
            activeAlternative: (t) => (t.id === 'sub:s1:42' ? { id: 'local:abc', title: t.title, source: 'local' } : null),
            isPlayable: () => true,
        };
        const track = {
            id: 'sub:s1:42',
            title: 'Horizon',
            artist: 'Daft Punk',
            album: 'Random Access Memories',
            year: 2013,
            durationMs: 264000,
            source: 'sub',
            suffix: 'flac',
            bitRate: 980,
            sampleRate: 96000,
            bitDepth: 24,
            channels: 2,
            gainDb: -4.256,
            playCount: 12,
        };
        const info = describeTrackInfo(track, fakeLib);
        assert.equal(info.id, 'sub:s1:42');
        assert.equal(info.portableRef, 'src:srv1:sub:s1:42');
        assert.equal(info.codec, 'FLAC');
        assert.equal(info.lossless, true);
        assert.equal(info.bitRate, 980);
        assert.equal(info.durationSec, 264);
        assert.equal(info.gainDb, -4.26);
        assert.equal(info.offline.downloaded, true);
        assert.equal(info.offline.bytes, 15728640);
        assert.equal(info.alternative.id, 'local:abc');
        assert.equal(info.alternative.sourceLabel, 'Dossier local');
        const text = formatTrackInfoText(info);
        assert.match(text, /Titre : Horizon/);
        assert.match(text, /Audio : FLAC · Sans perte · 24 bits · 96 kHz · stéréo · 980 kbps\n/);
        assert.doesNotMatch(text, /Sortie/, 'no output line without the live output');
        assert.match(text, /-4\.26 dB/);
        assert.match(text, /Sur cet appareil \(15\.00 Mo\)/);
        assert.match(text, /Repli actif : Dossier local \(local:abc\)/);
        // What the output does: the Windows mixer at 44.1 kHz, or the card bit-perfect.
        const mixed = describeTrackInfo(track, fakeLib, { out: { sampleRate: 44100, bitDepth: 32, exclusive: false, mixer: 'Windows' } });
        assert.equal(mixed.bitPerfect, false);
        assert.match(formatTrackInfoText(mixed), /Sortie : 32 bits · 44,1 kHz · mélangeur Windows/);
        const exclusive = describeTrackInfo(track, fakeLib, { out: { sampleRate: 96000, bitDepth: 24, exclusive: true } });
        assert.equal(exclusive.bitPerfect, true);
        assert.match(formatTrackInfoText(exclusive), /Sortie : 24 bits · 96 kHz · bit-perfect/);
        // Nothing known about the file but a suffix: the old line, plus the codec's guess.
        const mp3 = describeTrackInfo({ id: 'x', title: 'T', artist: 'A', suffix: 'mp3', bitRate: 320 }, null);
        assert.equal(mp3.codec, 'MP3');
        assert.equal(mp3.lossless, false);
        assert.match(formatTrackInfoText(mp3), /Audio : MP3 · 320 kbps/);
    });

    await test('auditLibraryHealth: detects missing covers, years, durations, gains and unavailable tracks', () => {
        const fakeLib = {
            albums: () => [
                { key: 'a1', title: 'Discovery', artist: 'Daft Punk', cover: 'https://img/1.jpg', year: 2001 },
                { key: 'a2', title: 'Sans Pochette', artist: 'Justice', cover: '', year: 0 },
            ],
            allLocalTracks: () => [
                { id: 't1', title: 'One More Time', artist: 'Daft Punk', durationMs: 320000, gainDb: -3.5, source: 'local' },
                { id: 't2', title: 'Track Sans Durée', artist: 'Justice', durationMs: 0, source: 'local' },
                { id: 't3', title: 'Extrait Bloqué', artist: 'Test', durationMs: 30000, access: 'preview', source: 'sub', service: 'soundcloud' },
            ],
        };
        const rep = auditLibraryHealth(fakeLib);
        assert.equal(rep.albumCount, 2);
        assert.equal(rep.trackCount, 3);
        assert.equal(rep.missingCoverAlbums.length, 1);
        assert.equal(rep.missingCoverAlbums[0].key, 'a2');
        assert.equal(rep.missingYearAlbums.length, 1);
        assert.equal(rep.missingYearAlbums[0].key, 'a2');
        assert.equal(rep.missingDurationTracks.length, 1);
        assert.equal(rep.missingDurationTracks[0].id, 't2');
        assert.equal(rep.missingGainTracks.length, 2);
        assert.equal(rep.unavailableTracks.length, 1);
        assert.equal(rep.unavailableTracks[0].id, 't3');
        assert.equal(rep.totalIssues, 4);
    });
}
