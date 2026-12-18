// Le repli par le lecteur réseau du lecteur Android (src/app/codec-fallback.js) : le son converti dans un format que
// l'appareil lit vraiment, la piste choisie à la main gardée, l'image réencodée quand rien ne la décode.

import assert from 'node:assert/strict';
import {
    fallbackAudioCodecs,
    fallbackPlan,
    fallbackAudioTrack,
    FALLBACK_AUDIO,
    FALLBACK_VIDEO,
    VIDEO_FALLBACK_BITRATE,
} from '../src/app/codec-fallback.js';
import { buildDirectStreamHlsUrl } from '../src/sources/jellyfin.js';

const q = (u) => new URL(u).searchParams;

// ----- Le son de la conversion selon l'appareil -----
{
    // Pas d'Android (ou pont absent) : le choix par défaut de jellyfin.js.
    assert.equal(fallbackAudioCodecs(null), null);
    // FFmpeg présent : il décode l'E-AC-3, la conversion peut le viser.
    assert.equal(fallbackAudioCodecs({ ffmpegExt: true, eac3Hardware: false }), 'eac3,ac3,aac,alac');
    // Sans FFmpeg, l'E-AC-3 seulement si l'appareil le décode ; sinon l'AAC (jamais un son illisible de plus).
    assert.equal(fallbackAudioCodecs({ ffmpegExt: false, eac3Hardware: true, ac3Hardware: true }), 'eac3,ac3,aac');
    assert.equal(fallbackAudioCodecs({ ffmpegExt: false, eac3Hardware: false, ac3Hardware: false }), 'aac');
    assert.equal(fallbackAudioCodecs({ ffmpegExt: false }).split(',')[0], 'aac');
}

// ----- Ce que demande chaque raison -----
{
    const phone = { ffmpegExt: false, eac3Hardware: false };
    const audio = fallbackPlan(FALLBACK_AUDIO, phone);
    assert.equal(audio.kind, 'audio');
    assert.deepEqual(audio.hls, { audioCodecs: 'aac' });
    assert.match(audio.message, /Son du fichier illisible/);

    const video = fallbackPlan(FALLBACK_VIDEO, { ffmpegExt: true });
    assert.equal(video.kind, 'video');
    assert.equal(video.hls.videoCodecs, 'h264');
    assert.equal(video.hls.maxBitrate, VIDEO_FALLBACK_BITRATE);
    assert.match(video.message, /Image du fichier illisible/);

    // Une erreur de lecture (direct_play_error:…) : relance simple, le son toujours dans un format lisible.
    const other = fallbackPlan('direct_play_error:ERROR_CODE_IO_UNSPECIFIED', phone);
    assert.equal(other.kind, 'other');
    assert.deepEqual(other.hls, { audioCodecs: 'aac' });
}

// ----- La piste son gardée : celle choisie à la main (le lecteur la donne), sinon celle de la séance -----
{
    const meta = [
        { index: 1, mpvAid: 1, codec: 'eac3' },
        { index: 2, mpvAid: 2, codec: 'dts' },
    ];
    // DTS-HD choisie à la main à côté d'une E-AC-3 lisible (cas de l'étape 0) : c'est elle qui part au lecteur réseau.
    assert.equal(fallbackAudioTrack(meta, '1', { aid: '2' }).index, 2);
    assert.equal(fallbackAudioTrack(meta, '1', null).index, 1);
    assert.equal(fallbackAudioTrack(meta, '', {}), null);
    assert.equal(fallbackAudioTrack(null, '1', null), null);
}

// ----- L'adresse du lecteur réseau : l'image réencodée en H.264 (le H.264 10 bits n'est plus copié tel quel) -----
{
    const plan = fallbackPlan(FALLBACK_VIDEO, { ffmpegExt: true });
    const url = buildDirectStreamHlsUrl({ baseUrl: 'https://jellyfin.example', rawId: 'hi10p-mkv', audioStreamIndex: 2, ...plan.hls });
    const p = q(url);
    assert.equal(p.get('VideoCodec'), 'h264');
    assert.equal(p.get('AllowVideoStreamCopy'), 'false');
    assert.equal(p.get('VideoBitRate'), String(VIDEO_FALLBACK_BITRATE));
    assert.equal(p.get('AudioStreamIndex'), '2');
    assert.equal(p.get('AudioCodec'), 'eac3,ac3,aac,alac');

    // Le repli du son garde l'image telle quelle (copie permise, HEVC et H.264).
    const a = q(buildDirectStreamHlsUrl({ baseUrl: 'https://jellyfin.example', rawId: 'dts-mkv', ...fallbackPlan(FALLBACK_AUDIO, { eac3Hardware: false }).hls }));
    assert.equal(a.get('VideoCodec'), 'hevc,h264');
    assert.equal(a.get('AllowVideoStreamCopy'), 'true');
    assert.equal(a.get('AudioCodec'), 'aac');

    // Sans option, rien ne change pour les autres appels.
    const d = q(buildDirectStreamHlsUrl({ baseUrl: 'https://jellyfin.example', rawId: 'x' }));
    assert.equal(d.get('VideoCodec'), 'hevc,h264');
    assert.equal(d.get('AudioCodec'), 'eac3,ac3,aac,alac');
}

console.log('✓ repli du lecteur Android (son de l’appareil, piste choisie, image réencodée)');
