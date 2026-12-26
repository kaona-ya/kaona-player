// « Cet appareil » (étape 9) : ce que l'appareil sait lire et afficher, d'après ce qu'il en dit
// lui-même. Sur Windows, mpv (FFmpeg) décode tout et Windows décrit l'écran ; dans un navigateur
// ou la WebView, MediaCapabilities ; sur Google TV, le lecteur natif (MediaCodecList) s'il répond.

import { L } from './i18n.js';
import { AMP_FORMATS } from './audio-output.js';

// [nom, type MIME, largeur, hauteur] : ce qu'on demande à MediaCapabilities.
export const VIDEO_PROBES = [
    ['HEVC 10 bits (4K HDR)', 'video/mp4; codecs="hvc1.2.4.L153.B0"', 3840, 2160],
    ['Dolby Vision', 'video/mp4; codecs="dvh1.05.06"', 3840, 2160],
    ['AV1', 'video/mp4; codecs="av01.0.12M.10"', 3840, 2160],
    ['H.264', 'video/mp4; codecs="avc1.640028"', 1920, 1080],
];
export const AUDIO_PROBES = [
    ['E-AC3 (Dolby Digital+)', 'audio/mp4; codecs="ec-3"'],
    ['AC3 (Dolby Digital)', 'audio/mp4; codecs="ac-3"'],
    ['AAC', 'audio/mp4; codecs="mp4a.40.2"'],
    ['Opus', 'audio/webm; codecs="opus"'],
];

const yesNo = (v) => (v ? 'oui' : 'non');
// Le son que l'appareil ne décode pas lui-même (DTS, TrueHD, Dolby) : par l'extension FFmpeg de Media3, sinon le lecteur réseau.
const ffmpegLine = (caps) =>
    caps && caps.ffmpegExt ? 'oui, par FFmpeg (si la chaîne ne les prend pas tels quels)' : 'non : convertis par le serveur (film du serveur seulement)';

// La sortie vers un ampli (Réglages) : les formats qui partent tels quels, le reste décodé ici.
function ampLine(formats = []) {
    const names = AMP_FORMATS.filter(([id]) => formats.includes(id)).map(([, name]) => name);
    return names.length ? L('ampli : {formats} partent tels quels, le reste est décodé ici', { formats: names.join(', ') }) : L('ampli : aucun format coché, tout est décodé ici');
}

// MediaCapabilities pour chaque format : { kind, label, supported, smooth }.
export async function probeMedia(mc) {
    if (!mc || typeof mc.decodingInfo !== 'function') return [];
    const ask = (config) => mc.decodingInfo(config).catch(() => ({ supported: false, smooth: false }));
    const video = await Promise.all(
        VIDEO_PROBES.map(async ([label, contentType, width, height]) => {
            const r = await ask({ type: 'media-source', video: { contentType, width, height, bitrate: 20e6, framerate: 24 } });
            return { kind: 'video', label, supported: !!r.supported, smooth: !!r.smooth };
        })
    );
    const audio = await Promise.all(
        AUDIO_PROBES.map(async ([label, contentType]) => {
            const r = await ask({ type: 'media-source', audio: { contentType, channels: '6', bitrate: 640000, samplerate: 48000 } });
            return { kind: 'audio', label, supported: !!r.supported, smooth: !!r.smooth };
        })
    );
    return [...video, ...audio];
}

/**
 * Les rubriques de la page, en lignes [libellé, valeur].
 * mpv : { available, version, renderer } ; displayHdr : { supported, enabled, bitsPerChannel, refreshHz }
 * (Windows ; ailleurs, 0 : inconnu, et le HDR est celui que dit la page) ; androidCaps : { dolbyVision, hevcMain10, eac3 } (lecteur natif Google TV) ;
 * media : ce que probeMedia a trouvé ; screen : { width, height, dpr, hdr } ; telemetry : la lecture en cours.
 */
export function deviceSections({ mpv = null, displayHdr = null, androidCaps = null, androidSetup = null, media = [], screen = null, telemetry = null, audioExclusive = false, ampFormats = [] } = {}) {
    const sections = [];
    const useMpv = !!(mpv && mpv.available);

    sections.push({
        title: 'Lecteur',
        rows: useMpv
            ? [
                  ['Moteur', `libmpv ${mpv.version || ''}`.trim()],
                  ['Rendu', mpv.renderer || 'gpu-next'],
                  ['Décodage matériel', telemetry && telemetry.hwdec ? telemetry.hwdec : 'choisi par mpv à chaque lecture'],
              ]
            : androidCaps
            ? [['Moteur', 'lecteur natif Android (Media3)']]
            : [['Moteur', 'lecteur du navigateur']],
    });

    const screenRows = [];
    if (screen && screen.width) screenRows.push(['Définition', `${Math.round(screen.width * (screen.dpr || 1))} × ${Math.round(screen.height * (screen.dpr || 1))}`]);
    if (displayHdr) {
        if (displayHdr.bitsPerChannel) screenRows.push(['HDR', displayHdr.supported ? (displayHdr.enabled ? 'pris en charge, activé' : 'pris en charge, désactivé dans Windows') : 'non']);
        else if (screen) screenRows.push(['HDR', yesNo(screen.hdr)]);
        if (displayHdr.bitsPerChannel) screenRows.push(['Couleurs', `${displayHdr.bitsPerChannel} bits par couleur`]);
        if (displayHdr.refreshHz) screenRows.push(['Fréquence', `${Math.round(displayHdr.refreshHz * 100) / 100} Hz`]);
    } else if (screen) {
        screenRows.push(['HDR', yesNo(screen.hdr)]);
    }
    if (screenRows.length) sections.push({ title: 'Écran', rows: screenRows });

    if (useMpv) {
        sections.push({
            title: 'Vidéo',
            rows: [
                ['HEVC 10 bits, Dolby Vision (P5, P7, P8), AV1, H.264', 'décodés par mpv (FFmpeg), avec l’aide du GPU quand il le peut'],
                ['Dolby Vision', 'converti par libplacebo pour l’écran (pas de Dolby Vision « natif » sur PC)'],
            ],
        });
        sections.push({
            title: 'Audio',
            rows: [
                ['Sortie', audioExclusive ? ampLine(ampFormats) : 'décodée ici : mpv décode tout, TrueHD et DTS-HD compris'],
                ['Mode nuit', audioExclusive ? 'disponible : le son est alors décodé ici' : 'disponible'],
            ],
        });
    } else if (androidCaps && androidSetup) {
        // Android, installation détectée : ce que la chaîne HDMI accepte, et ce que Kaona en fait.
        const st = androidSetup;
        const fmts = st.audioFormats || [];
        sections.push({
            title: 'Ton installation (détectée)',
            rows: [
                ['Son par HDMI', st.hdmi ? (st.arc ? 'vers un ampli ou une barre de son (ARC/eARC)' : 'vers la télé') : 'pas de sortie HDMI'],
                ['Formats acceptés', fmts.length ? fmts.join(', ') : 'son en clair seulement'],
                ['Son en clair (PCM)', st.pcmChannels > 2 || st.maxChannels > 2 ? L('jusqu’à {n} canaux', { n: Math.max(st.pcmChannels || 0, st.maxChannels || 0) }) : 'stéréo seulement'],
                ['HDR de l’écran', (st.hdrTypes || []).length ? st.hdrTypes.join(', ') : 'non'],
                ['Interface', st.uiSize ? L('{taille} (la vidéo, elle, sort jusqu’en 4K)', { taille: st.uiSize }) : 'inconnue'],
                ['Fréquences', (st.refreshRates || []).length ? [...new Set(st.refreshRates.map((r) => String(Math.round(Number(r) * 1000) / 1000).replace('.', ',')))].map((r) => `${r} Hz`).join(', ') : 'inconnues'],
            ],
        });
        const passthrough = fmts.filter((f) => /DTS|Dolby/.test(f));
        sections.push({
            title: 'Réglé automatiquement',
            rows: [
                ['Son', passthrough.length ? L('transmis tel quel ({formats}), décodé ici sinon', { formats: passthrough.join(', ') }) : 'décodé ici'],
                ['Son sans perte', fmts.includes('DTS-HD') || fmts.includes('Dolby TrueHD') ? 'transmis pour ce que la chaîne accepte' : 'impossible ici : seul le cœur DTS ou le Dolby compressé passent'],
                ['Fréquence auto (Auto-Hz)', st.frameRateSwitch ? 'active quand le réglage est activé' : 'coupée : cet appareil ne change pas de fréquence'],
                ['Dolby Vision', androidCaps.dolbyVision ? 'décodé par l’appareil' : 'non : l’image HDR10 est lue à la place'],
                ['DTS et TrueHD décodés ici', ffmpegLine(androidCaps)],
            ],
        });
    } else if (androidCaps) {
        sections.push({
            title: 'Vidéo',
            rows: [
                ['Dolby Vision', yesNo(androidCaps.dolbyVision)],
                ['HEVC 10 bits', yesNo(androidCaps.hevcMain10)],
            ],
        });
        sections.push({
            title: 'Audio',
            rows: [
                ['E-AC3 (Dolby Digital+)', androidCaps.eac3Hardware ? 'oui, par l’appareil' : androidCaps.eac3 ? 'oui, par FFmpeg' : 'non : converti par le serveur'],
                ['DTS, TrueHD', ffmpegLine(androidCaps)],
            ],
        });
    } else if (media.length) {
        const rowsOf = (kind) => media.filter((m) => m.kind === kind).map((m) => [m.label, m.supported ? (m.smooth ? 'oui' : 'oui, sans garantie de fluidité') : 'non']);
        sections.push({ title: 'Vidéo', rows: rowsOf('video') });
        sections.push({ title: 'Audio', rows: rowsOf('audio') });
    }
    return sections;
}
