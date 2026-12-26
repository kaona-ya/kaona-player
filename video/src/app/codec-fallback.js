// Le repli par le lecteur réseau quand le lecteur Android ne sait pas lire une piste d'un film Jellyfin lu tel quel
// (KaonaVideoPlayer.kt appelle window.__kaonaVideoFallback avec la raison).
//
// - Son : FFmpeg (extension de Media3, son seulement) décode le DTS, le TrueHD et le Dolby quand l'appareil ne
//   le fait pas. S'il manque, ou pour une piste qu'il ne connaît pas, Jellyfin convertit le son de la piste
//   choisie dans le premier format que l'appareil lit vraiment : l'E-AC-3 seulement s'il le décode (lui ou
//   FFmpeg), sinon l'AAC. L'image reste celle du fichier.
// - Image : rien ne décode plus l'image en logiciel sur Android. Un téléphone sans décodeur
//   MPEG-2 ni H.264 10 bits (le S24+, 12 déc.) reçoit une image réencodée en H.264 8 bits par le lecteur réseau.
// - Sans serveur (hors-ligne, vidéos de l'appareil) : pas de repli ; le lecteur Android le dit à l'écran.

export const FALLBACK_AUDIO = 'audio_codec_unsupported';
export const FALLBACK_VIDEO = 'video_codec_unsupported';

// Le débit de l'image réencodée : de quoi garder un 1080p propre sans charger le lecteur réseau pour rien.
export const VIDEO_FALLBACK_BITRATE = 20_000_000;
// Le format de l'image réencodée : le H.264 8 bits, que tout appareil Android décode.
export const VIDEO_FALLBACK_CODECS = 'h264';

// Les sons que le flux du lecteur réseau garde tels quels, le premier étant celui de la conversion. `caps` vient de
// KaonaAndroidVideo.getCapabilitiesJson() ; null (pas d'Android, pont absent) : le choix par défaut de jellyfin.js.
export function fallbackAudioCodecs(caps) {
    if (!caps || typeof caps !== 'object') return null;
    if (caps.ffmpegExt) return 'eac3,ac3,aac,alac';
    const list = [];
    if (caps.eac3Hardware) list.push('eac3');
    if (caps.ac3Hardware) list.push('ac3');
    list.push('aac');
    return list.join(',');
}

// Ce que demande le repli : les options de directStreamHlsUrl et le message à l'écran.
export function fallbackPlan(reason, caps) {
    const r = String(reason || '');
    const audioCodecs = fallbackAudioCodecs(caps);
    if (r === FALLBACK_VIDEO) {
        return {
            kind: 'video',
            hls: { audioCodecs, videoCodecs: VIDEO_FALLBACK_CODECS, maxBitrate: VIDEO_FALLBACK_BITRATE },
            message: 'Image du fichier illisible ici : convertie par le serveur',
        };
    }
    if (r === FALLBACK_AUDIO) {
        return {
            kind: 'audio',
            hls: { audioCodecs },
            message: 'Son du fichier illisible ici : converti par le serveur, image d’origine',
        };
    }
    return { kind: 'other', hls: { audioCodecs }, message: 'Lecture relancée par le serveur' };
}

// La piste son à garder dans le flux du lecteur réseau : celle que le lecteur vient de choisir (detail.aid, numéro de piste
// du lecteur), sinon celle de la séance. `meta` : les pistes Jellyfin de la séance ({ index, mpvAid }).
export function fallbackAudioTrack(meta, sessionAid, detail) {
    const list = Array.isArray(meta) ? meta : [];
    const want = detail && detail.aid != null && detail.aid !== '' ? String(detail.aid) : sessionAid;
    if (want == null || want === '') return null;
    return list.find((a) => String(a.mpvAid) === String(want)) || list.find((a) => String(a.index) === String(want)) || null;
}
