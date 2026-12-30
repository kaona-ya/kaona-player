// Le panneau « Signal et diagnostic » n'annonce que ce qui est mesuré : une valeur inconnue vaut 0 et ne
// s'écrit pas.

import { L } from './i18n.js';
import { playMethodLabel } from './library.js';

export const frameSize = (video) => ({ width: Number(video?.videoWidth) || 0, height: Number(video?.videoHeight) || 0 });

export const sizeLabel = (width, height) => (width > 0 && height > 0 ? `${width}×${height}` : '—');

export const hzPart = (hz) => (hz > 0 ? ` · ${hz} Hz` : '');

// `say` : la langue montrée (L d'i18n.js).

const pair = (label, value, say) => say('{label} : {value}', { label: say(label), value });

/** Ce que le lecteur dit de l'image, morceau par morceau : « Matrice : bt.709 · Gamma : bt.1886 », « — » s'il ne dit rien. */
export const factsLine = (pairs, say = L) =>
    pairs
        .filter(([, value]) => value)
        .map(([label, value]) => (label ? pair(label, value, say) : String(value)))
        .join(' · ') || '—';

export const bitsPart = (bits) => (bits > 0 ? `${bits} bits` : '');

/** « Écran en HDR (10 bits · 120 Hz) » : ce que l'écran dit de lui, sans ce qu'il ne dit pas. */
export function hdrOnText(info, say = L) {
    const facts = [bitsPart(info?.bitsPerChannel), info?.refreshHz > 0 ? `${info.refreshHz} Hz` : ''].filter(Boolean);
    return `${say('Écran en HDR')}${facts.length ? ` (${facts.join(' · ')})` : ''}`;
}

/**
 * La ligne « Écran » : l'état de l'écran, jamais déduit du film. `bitsPerChannel` à 0 : l'appareil ne le lit pas,
 * et rien n'est dit du HDR.
 */
export function screenLine({ display, android = false, dropped = 0, say = L } = {}) {
    const d = display || {};
    const known = d.bitsPerChannel > 0;
    const state = (d.modeLabel && say(d.modeLabel)) || (!known ? '' : `${d.enabled ? say(android ? 'HDMI HDR actif' : 'HDR de Windows activé') : 'SDR'} · ${bitsPart(d.bitsPerChannel)}`);
    const hz = d.refreshHz > 0 ? `${d.refreshHz} Hz` : '';
    const screen = [state, hz].filter(Boolean).join(' · ') || '—';
    return `${screen}${d.outputMode ? ` (${d.outputMode})` : ''} · ${pair('Images perdues', Number(dropped) || 0, say)}`;
}

/** Ce que le lecteur garde des métadonnées HDR du fichier (`kept` : hdrMetadataToKeep). */
export const keptLabel = (session, kept, say = L) =>
    [
        session.isDolbyVision ? say(kept.dolbyVision ? 'Dolby Vision gardé' : 'Dolby Vision retiré (image HDR10 dessous)') : '',
        session.hasHdr10Plus ? say(kept.hdr10Plus ? 'HDR10+ gardé' : 'HDR10+ retiré') : '',
    ]
        .filter(Boolean)
        .join(' · ');

/** La charge de la box, en une ligne (SystemLoad.kt). */
export function loadLabel(load, say = L) {
    const parts = [];
    if (typeof load.cpu === 'number') parts.push(say('Processeur {n} %', { n: load.cpu }));
    if (typeof load.app === 'number') parts.push(say('Kaolu {n} %', { n: load.app }));
    if (typeof load.freq === 'number') parts.push(say('fréquence {n} % ({mhz} MHz)', { n: load.freq, mhz: load.freqMhz }));
    if (typeof load.memFree === 'number') parts.push(say('mémoire {free} / {total} Mo libres', { free: load.memFree, total: load.memTotal }));
    return parts.join(' · ') || say('Mesure en cours…');
}

/**
 * Les lignes du panneau : [nom, valeur], dans la langue montrée. `renderer` : le lecteur qui joue (« android »,
 * « mpv », « web »). `converts` : les réglages de conversion HDR agissent. `st` : ce que le lecteur mesure.
 * `videoFps`, `shownFps` : la cadence du film, celle qui est montrée.
 * `kept` : les métadonnées HDR gardées, pour un film qui en a.
 */
export function signalRows({ renderer = 'web', converts = renderer === 'mpv', st = {}, session = {}, display, videoFps = 0, shownFps = 0, toneMapping = '', targetPeak = 'auto', kept = null, say = L } = {}) {
    const android = renderer === 'android';
    const tracks = st.tracks || [];
    const audio = tracks.find((t) => t.trackType === 'audio' && t.selected);
    const sub = tracks.find((t) => t.trackType === 'sub' && t.selected);
    const dvProfile = session.dvProfile || st.dvProfile || '';
    const isDv = !!(st.dolbyVision || dvProfile || String(session.hdrType || '').includes('Dolby Vision'));
    const signal = isDv ? `Dolby Vision${dvProfile && dvProfile !== 'DV' ? ` ${dvProfile}` : ''}` : st.hdrType || session.hdrType || 'SDR';
    const rate = st.videoBitrate > 0 ? `${(st.videoBitrate / 1_000_000).toFixed(1)} Mbit/s` : say(playMethodLabel(session.playMethod));
    const shown = shownFps > 0 ? ` · ${say('rendu : {n} fps', { n: shownFps.toFixed(2) })}` : '';
    const codec = st.videoCodec ? `${st.videoCodec.toUpperCase()} · ` : '';
    // Rien n'est converti par le lecteur du navigateur : la ligne ne paraît que là où les réglages agissent.
    let conversion = '';
    if (android && signal !== 'SDR') conversion = say('Pass-through HDMI matériel direct vers le téléviseur (sans conversion)');
    else if (converts) {
        const name = say(toneMapping);
        conversion = targetPeak === 'auto' ? say('{name} · luminosité max : automatique', { name }) : say('{name} · luminosité max : {n} nits', { name, n: targetPeak });
    }
    const rows = [
        ['Rendu', android ? say('Media3 ExoPlayer · SurfaceView HDR matériel') : renderer === 'mpv' ? `mpv ${st.vo || 'gpu-next'} · libplacebo` : say('Navigateur intégré')],
        ['Flux Vidéo', `${codec}${sizeLabel(st.width, st.height)} @ ${videoFps > 0 ? videoFps.toFixed(3) : '—'} fps${shown}${rate ? ` (${rate})` : ''}`],
        ['Format Pixel', factsLine([['', st.videoFormat], ['Décodeur', st.hwdec]], say)],
        ['Signal HDR / DV', factsLine([['', signal], ['Pic', st.sigPeak > 0 ? `${Math.round(st.sigPeak * 203)} nits` : '']], say)],
        kept && ['Métadonnées HDR', [keptLabel(session, kept, say), st.videoFilter ? pair('mpv', st.videoFilter, say) : ''].filter(Boolean).join(' · ')],
        ['Colorimétrie', factsLine([['Matrice', st.colormatrix], ['Primaires', st.primaries], ['Gamma', st.gamma]], say)],
        conversion && ['Conversion HDR', conversion],
        ['Écran / Sortie HDMI', screenLine({ display, android, dropped: st.droppedFrames, say })],
        ['Audio', factsLine([['', String(audio?.codec || '').toUpperCase()], ['', audio?.channels > 0 ? say('{n} canaux', { n: audio.channels }) : '']], say)],
        st.load && ['Charge de la box', loadLabel(st.load, say)],
        typeof st.bufferSec === 'number' && ['Réserve', say('{s} s de vidéo chargée d’avance · Images perdues : {n}', { s: st.bufferSec.toFixed(1), n: st.droppedFrames ?? 0 })],
        ['Sous-titres', sub ? `${sub.title || sub.lang || `#${sub.id}`}` : say('Désactivés')],
    ];
    return rows.filter(Boolean).map(([name, value]) => [say(name), value]);
}
