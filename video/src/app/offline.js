// Films hors ligne : ce qui se décide sans toucher à l'appareil ni au serveur (testé dans scripts/check.mjs).
// Le téléchargement lui-même est dans src-tauri/src/offline.rs, son déroulé dans app.js (downloadItemOffline).

import { L } from './i18n.js';
import { getStreamQualityProfile } from '../sources/jellyfin.js';

// Ce que le film hors ligne garde en plus de sa ligne dans offline_videos : la piste audio choisie, les
// sous-titres enregistrés à côté de lui, de quoi le relire comme en ligne (réglage `video:offline:<id>`).
export const offlineManifestKey = (itemId) => `video:offline:${itemId}`;

// Les sous-titres en images (Blu-ray, DVD) : Jellyfin ne peut pas en donner le texte.
const IMAGE_SUBTITLES = ['PGS', 'PGSSUB', 'HDMV_PGS_SUBTITLE', 'DVDSUB', 'DVD_SUBTITLE', 'DVBSUB', 'DVB_SUBTITLE', 'VOBSUB', 'XSUB', 'DVB_TELETEXT'];
export const isImageSubtitle = (track) => IMAGE_SUBTITLES.includes(String(track?.codec || '').toUpperCase());

// Le son que l'iPhone lit tel quel dans un MP4 ; le reste (TrueHD, DTS…) est converti par Jellyfin.
const COPIED_AUDIO = ['EAC3', 'AC3', 'AAC', 'ALAC'];

// Le fichier d'origine (un MKV) refait en MP4 sur l'appareil (src-tauri/src/mkv2mp4.rs) : ce que l'iPhone en
// lit. Le son : essayé dans AVFoundation (Mac, 14 nov.) ; MP3 dans une entrée « .mp3 », Opus laissé au serveur
// (pas lu en 5.1, pas sûr sur un iPhone). L'image : H.264 8 bits 4:2:0, HEVC Main et Main 10 4:2:0 ; le
// Dolby Vision 8.x se lit par son image de base (HDR10, SDR, HLG), comme ce que le serveur prépare pour l'iPhone.
const ORIGIN_AUDIO = ['AAC', 'AC3', 'EAC3', 'MP3', 'FLAC', 'ALAC'];
// Une piste de remplacement, quand le son choisi ne se lit pas : du Dolby Digital (Plus d'abord).
const ORIGIN_SWAP_AUDIO = ['EAC3', 'AC3'];
const ORIGIN_H264 = ['BASELINE', 'CONSTRAINED BASELINE', 'MAIN', 'HIGH'];
const ORIGIN_HEVC = ['MAIN', 'MAIN 10'];

// Ce qui, dans l'image, empêche le fichier d'origine de se lire une fois refait (rien : il se lira).
function originVideoProblem(item) {
    const codec = String(item?.videoCodec || '').toUpperCase();
    const profile = String(item?.videoProfile || '').toUpperCase();
    const depth = Number(item?.videoBitDepth) || 8;
    if (item?.isInterlaced) return 'image entrelacée';
    if (codec === 'H264' || codec === 'AVC') {
        if (profile && !ORIGIN_H264.includes(profile)) return `H.264 ${item.videoProfile}`;
        if (depth > 8) return `H.264 ${depth} bits`;
    } else if (codec === 'HEVC' || codec === 'H265') {
        if (profile && !ORIGIN_HEVC.includes(profile)) return `HEVC ${item.videoProfile}`;
        if (depth > 10) return `HEVC ${depth} bits`;
    } else {
        return L('vidéo {codec}', { codec: codec || L('inconnue') });
    }
    if (item?.isDolbyVision && !(Number(item.dvProfileNum) === 8 && [1, 2, 4, 6].includes(Number(item.dvBlCompat)))) {
        return `Dolby Vision ${item.dvProfile || 'd’un profil inconnu'}`;
    }
    return '';
}

/**
 * Par où passe un film hors ligne pour le lecteur <video> (iPhone) :
 * - 'origine' : le fichier du serveur (un MKV) tel quel, à la vitesse du réseau, refait en MP4 sur l'appareil
 *   (une piste vidéo, la piste audio gardée) ;
 * - 'direct' : un MP4, copié tel quel ;
 * - 'hls' : préparé par le serveur (Jellyfin, à 10 fois le temps réel au plus : le reste, TrueHD, DTS, une
 *   qualité réduite, Dolby Vision 5 et 7…).
 * `item` : ce que dit inspectMediaStreams ; `audio` : la piste choisie ; `convert` : l'appareil sait refaire le
 * fichier (Kaona Player sur iPhone). Rend la piste gardée (`audio`) : une autre de la même langue en Dolby
 * Digital quand la choisie ne se lit pas (`swappedFrom` : la choisie), et pourquoi (`reason`, pour le journal).
 */
export function offlineRoute(item, { quality = 'original', audio = null, convert = true } = {}) {
    const container = String(item?.container || '').toUpperCase();
    const codec = (a) => String(a?.codec || '').toUpperCase();
    const heard = (a) => a?.badge || codec(a) || 'd’origine';
    if (getStreamQualityProfile(quality).maxBitrate) return { route: 'hls', reason: 'qualité réduite', audio };
    if (['MP4', 'M4V', 'MOV'].includes(container)) return { route: 'direct', reason: 'MP4 lu tel quel', audio };
    if (!convert) return { route: 'hls', reason: 'pas de conversion sur cet appareil', audio };
    if (container !== 'MKV' && container !== 'MATROSKA') return { route: 'hls', reason: `conteneur ${container || 'inconnu'}`, audio };
    const video = originVideoProblem(item);
    if (video) return { route: 'hls', reason: video, audio };
    if (!audio) return { route: 'hls', reason: 'pas de piste audio', audio };
    if (audio.isExternal) return { route: 'hls', reason: 'son dans un fichier à côté du film', audio };
    if (ORIGIN_AUDIO.includes(codec(audio))) return { route: 'origine', reason: '', audio };
    // Le son choisi ne se lit pas (TrueHD, DTS…) : une piste de la même langue en Dolby Digital, s'il y en a
    // une, et ni un commentaire ni une audiodescription ; la plus riche d'abord.
    const known = audio.lang && audio.lang !== 'und';
    const others = (Array.isArray(item?.audioTracks) ? item.audioTracks : []).filter(
        (a) => known && a !== audio && a.index !== audio.index && !a.isExternal && a.lang === audio.lang && ORIGIN_SWAP_AUDIO.includes(codec(a)) && !/comment|descri/i.test(a.title || '')
    );
    others.sort((a, b) => ORIGIN_SWAP_AUDIO.indexOf(codec(a)) - ORIGIN_SWAP_AUDIO.indexOf(codec(b)) || (Number(b.channels) || 0) - (Number(a.channels) || 0));
    if (others.length) return { route: 'origine', reason: L('son {a} remplacé par {b}', { a: heard(audio), b: heard(others[0]) }), audio: others[0], swappedFrom: audio };
    return { route: 'hls', reason: L('son {nom} (l’iPhone ne le lit pas)', { nom: heard(audio) }), audio };
}

/**
 * La place qu'il faut sur l'appareil pour garder un film de `size` octets : un fichier d'origine et le MP4
 * qui en est fait sont là ensemble le temps de la conversion (le double), plus une marge. `free` : la place
 * libre (null : inconnue, on ne bloque pas). Rend { need, enough }.
 */
export function offlineSpaceNeeded(route, size, free = null) {
    const bytes = Number(size) || 0;
    const need = (route === 'origine' ? 2 * bytes : bytes) + 64 * 1024 * 1024;
    return { need, enough: free == null || !Number.isFinite(Number(free)) || Number(free) >= need };
}

/**
 * Une ligne de offline_videos ne se lira pas : pourquoi.
 * - 'playlist' : ce n'est pas un film mais la liste de lecture HLS gardée par erreur (les MKV téléchargés
 *   sur iPhone avant le correctif), ou une page d'erreur : à retélécharger ;
 * - 'missing' : le fichier n'est plus là.
 * `info` : ce que dit l'appareil du fichier ({ exists, size, kind }, offline_inspect), s'il a pu le dire.
 */
export function offlineProblem(row, info = null) {
    if (info && info.exists === false) return 'missing';
    if (info && (info.kind === 'playlist' || info.kind === 'text')) return 'playlist';
    const size = Number(info?.exists ? info.size : row?.size) || 0;
    // Le plus court des épisodes pèse des dizaines de Mo ; une liste de lecture, quelques centaines d'octets.
    if (size > 0 && size < 256 * 1024) return 'playlist';
    return '';
}

/** La piste audio d'un choix du lecteur : `aid` est un numéro d'ordre (mpvAid), ou « auto ». */
export function offlineAudioTrack(audioTracks = [], aid = 'auto') {
    const list = Array.isArray(audioTracks) ? audioTracks : [];
    if (aid != null && aid !== 'auto' && aid !== '') {
        const found = list.find((a) => String(a.mpvAid) === String(aid));
        if (found) return found;
    }
    return list.find((a) => a.isDefault) || list[0] || null;
}

/** Ce que devient la piste audio dans la copie : gardée telle quelle, ou convertie (dit dans la fenêtre de téléchargement). */
export function offlineAudioNote(track, route = 'hls') {
    if (!track) return '';
    const codec = String(track.codec || '').toUpperCase();
    if (route === 'origine' || COPIED_AUDIO.includes(codec)) return L('gardée telle quelle');
    return L('convertie en Dolby Digital+ {canaux} (l’iPhone ne lit pas le {format})', { canaux: Number(track.channels) > 2 ? '5.1' : L('stéréo'), format: track.badge || codec || L('format d’origine') });
}

/** Ce que les pastilles de la copie doivent dire : une qualité réduite n'est plus ni 4K ni Dolby Vision. */
export function offlineCopyLook(item, qualityId = 'original') {
    const profile = getStreamQualityProfile(qualityId);
    if (!profile.maxBitrate) return { dvProfile: item?.dvProfile || '', hdrType: item?.hdrType || '', resolution: item?.resolution || '' };
    return { dvProfile: '', hdrType: 'SDR', resolution: profile.maxHeight ? `${profile.maxHeight}p` : item?.resolution || '' };
}

/**
 * Les sous-titres à enregistrer à côté du film : ceux en texte, le choisi d'abord, puis ceux par défaut
 * ou forcés, puis les autres (huit au plus) ; ceux en images ne peuvent pas l'être.
 * `sid` : le choix du lecteur (numéro d'ordre mpvSid, `ext:<n>`, « no », « auto »).
 */
export function offlineSubtitlePlan(subtitleTracks = [], sid = 'no', max = 8) {
    const list = (Array.isArray(subtitleTracks) ? subtitleTracks : []).filter((s) => s && s.index != null);
    const chosen =
        sid == null || sid === 'no' || sid === 'auto'
            ? null
            : String(sid).startsWith('ext:')
            ? (Array.isArray(subtitleTracks) ? subtitleTracks : [])[Number(String(sid).slice(4))] || null
            : list.find((s) => !s.isExternal && String(s.mpvSid) === String(sid)) || null;
    const text = list.filter((s) => !isImageSubtitle(s));
    const rank = (s) => (s === chosen ? 0 : s.isForced ? 1 : s.isDefault ? 2 : s.isAiWhisper ? 4 : 3);
    const kept = text
        .map((s, order) => ({ s, order }))
        .sort((a, b) => rank(a.s) - rank(b.s) || a.order - b.order)
        .slice(0, max)
        .map(({ s }) => s);
    return {
        text: kept,
        image: list.filter(isImageSubtitle),
        chosenIndex: chosen && !isImageSubtitle(chosen) ? chosen.index : null,
        chosenIsImage: !!(chosen && isImageSubtitle(chosen)),
    };
}

/** Le poids attendu de la copie, en octets (0 : inconnu). `item` : { size, bitrate, durationSec }. */
export function offlineSizeEstimate(item, qualityId = 'original') {
    const size = Number(item?.size) || 0;
    const profile = getStreamQualityProfile(qualityId);
    if (!profile.maxBitrate) return size;
    const seconds = Number(item?.durationSec) || 0;
    if (!seconds) return 0;
    // Le débit demandé vaut pour l'image et le son ensemble ; un film déjà plus léger ne grossit pas.
    const capped = Math.round((profile.maxBitrate / 8) * seconds);
    return size ? Math.min(size, capped) : capped;
}

/**
 * L'avancement à montrer, d'après ce que dit le téléchargement (offline_download_status) :
 * le temps de film reçu pour du HLS (exact), sinon les octets sur le poids annoncé ou estimé ; un fichier
 * d'origine, l'avancement que le téléchargement compte lui-même (`permille` : 95 % pour le recevoir, le reste
 * pour le convertir). 100 % n'est dit qu'une fois le fichier prêt.
 */
export function offlineProgress(status, estimateBytes = 0, route = '') {
    const loadedBytes = Number(status?.loadedBytes) || 0;
    const totalMs = Number(status?.totalMs) || 0;
    let fraction = 0;
    let totalBytes = Number(status?.totalBytes) || 0;
    if (totalMs > 0) {
        fraction = (Number(status.doneMs) || 0) / totalMs;
        // Après quelques minutes de film, le poids reçu dit assez bien le poids final.
        totalBytes = fraction >= 0.03 ? Math.round(loadedBytes / fraction) : Number(estimateBytes) || 0;
    } else {
        if (!totalBytes) totalBytes = Number(estimateBytes) || 0;
        fraction = totalBytes > 0 ? loadedBytes / totalBytes : 0;
    }
    if (route === 'origine' || status?.stage === 'convert') {
        const permille = Number(status?.permille);
        fraction = Number.isFinite(permille) ? permille / 1000 : fraction * 0.95;
    } else if (status?.stage === 'finish') fraction = 0.99;
    const percent = Math.max(0, Math.min(99, Math.floor(fraction * 100)));
    return { percent, loadedBytes, totalBytes: Math.max(totalBytes, loadedBytes) };
}

/**
 * Le message d'un téléchargement qui échoue, tel qu'il peut s'afficher et s'écrire dans le journal : sans
 * adresse (celle du flux porte la clé du serveur, `ApiKey=…`) ni jeton, sur une ligne.
 */
export function offlineErrorText(err) {
    const raw = String((err && err.message) || err || '').trim() || 'téléchargement interrompu';
    return raw
        .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>()]+/gi, '[adresse]')
        .replace(/\b(api_?key|access_token|x-emby-token|token)=[^\s&"'<>()]+/gi, '$1=…')
        .replace(/\s+/g, ' ')
        .slice(0, 240);
}

/** La copie n'a que la piste audio choisie : préparée par le serveur (HLS), ou un fichier d'origine refait. */
export const oneAudioTrack = (kind) => kind === 'hls' || kind === 'origine';

/** Ce que l'appli garde du film téléchargé, pour le relire sans serveur (voir offlineManifestKey). */
export function buildOfflineManifest({ item, plan, quality = 'original', audio = null, result = {}, subtitles = [], imageSubtitles = [], posterPath = '', introSegments = [] }) {
    return {
        v: 1,
        itemId: item.id,
        rawId: item.rawId || '',
        serverId: item.serverId || '',
        mediaSourceId: item.mediaSourceId || '',
        kind: plan?.kind || 'direct',
        quality,
        // Faux : le fichier est resté un MP4 fragmenté (note dit pourquoi) ; il se lit quand même.
        regular: result.regular !== false,
        note: result.note || '',
        savedAt: Date.now(),
        // Du HLS ou un fichier d'origine refait : une seule piste audio dans la copie. Un fichier direct :
        // toutes celles du fichier.
        audio: audio ? { index: audio.index, lang: audio.lang || 'und', title: audio.title || '', codec: audio.codec || '', channels: audio.channels || 2, badge: audio.badge || '' } : null,
        audioTracks: oneAudioTrack(plan?.kind) ? [] : (item.audioTracks || []).map((a) => ({ ...a })),
        subtitles: subtitles.map((s) => ({ index: s.index, lang: s.lang || 'und', title: s.title || '', isForced: !!s.isForced, isDefault: !!s.isDefault, isAiWhisper: !!s.isAiWhisper, path: s.path })),
        imageSubtitles: imageSubtitles.map((s) => ({ index: s.index, lang: s.lang || 'und', title: s.title || '' })),
        chosenSubtitle: result.chosenSubtitle ?? null,
        posterPath,
        type: item.type || '',
        year: item.year || null,
        overview: item.overview || '',
        seriesId: item.seriesId || null,
        seriesName: item.seriesName || '',
        seasonNumber: item.seasonNumber || null,
        episodeNumber: item.episodeNumber || null,
        durationSec: result.durationMs ? Math.round(result.durationMs / 1000) : item.durationSec || 0,
        fps: item.fps || 0,
        chapters: item.chapters || [],
        introSegments,
        isDolbyVision: !!item.isDolbyVision,
        dvStrippable: !!item.dvStrippable,
        hasHdr10Plus: !!item.hasHdr10Plus,
    };
}

// Ce que buildOfflineManifest lit du film : rien de plus ne voyage avec le téléchargement.
const MANIFEST_ITEM_FIELDS = ['id', 'rawId', 'serverId', 'mediaSourceId', 'audioTracks', 'type', 'year', 'overview', 'seriesId', 'seriesName', 'seasonId', 'seasonNumber', 'episodeNumber', 'special', 'durationSec', 'fps', 'chapters', 'isDolbyVision', 'dvStrippable', 'hasHdr10Plus'];

/**
 * Ce que la page confie au téléchargement pour retrouver le film s'il finit sans elle (sur iPhone il
 * continue derrière l'écran verrouillé, où la page dort ; l'appli peut être fermée avant son retour) :
 * la ligne de offline_videos, et de quoi refaire le manifeste. Rendu tel quel par offline_pending.
 * `plan` nul : un fichier gardé tel quel, sans manifeste (libmpv, Android, démonstration).
 */
export function offlineDownloadContext({ item, full = null, plan = null, quality = 'original', audio = null, subPlan = null, container = 'mp4' }) {
    const source = full || item;
    return {
        v: 1,
        row: {
            itemId: item.id,
            serverId: item.serverId,
            rawId: item.rawId,
            title: item.title,
            subtitle: item.subtitle || 'Disponible hors-ligne',
            posterUrl: item.posterUrl,
            container: String(container).toUpperCase(),
            size: item.size || 0,
            ...offlineCopyLook(item, quality),
            durationSec: item.durationSec,
        },
        manifest: plan
            ? {
                  item: Object.fromEntries(MANIFEST_ITEM_FIELDS.filter((k) => source[k] !== undefined).map((k) => [k, source[k]])),
                  plan: { kind: plan.kind },
                  quality,
                  audio,
                  text: subPlan?.text || [],
                  image: subPlan?.image || [],
                  chosenIndex: subPlan?.chosenIndex ?? null,
              }
            : null,
    };
}

/**
 * La ligne de offline_videos et le manifeste d'un film fini sans la page, d'après ce qu'elle avait
 * confié (offlineDownloadContext) et le résultat du téléchargement. Rien si l'un des deux manque.
 */
export function offlineRecordFromContext(context, result, introSegments = []) {
    if (!context?.row?.itemId || !result?.path) return null;
    const row = { ...context.row, path: result.path, size: result.size || context.row.size || 0 };
    const m = context.manifest;
    if (!m) return { row, manifest: null };
    const saved = Array.isArray(result.sidecars) ? result.sidecars : [];
    const subtitles = [];
    for (const s of m.text || []) {
        const file = saved.find((f) => f.name === `sub${s.index}.vtt`);
        if (file && !file.error && file.path) subtitles.push({ ...s, path: file.path });
    }
    const poster = saved.find((f) => f.name === 'poster.jpg' && !f.error);
    const chosenSubtitle = subtitles.some((s) => s.index === m.chosenIndex) ? m.chosenIndex : null;
    const manifest = buildOfflineManifest({
        item: m.item,
        plan: m.plan,
        quality: m.quality,
        audio: m.audio,
        result: { ...result, chosenSubtitle },
        subtitles,
        imageSubtitles: m.image || [],
        posterPath: poster?.path || '',
        introSegments,
    });
    return { row, manifest };
}

/**
 * Les choix d'un téléchargement arrêté, d'après ce qu'il avait confié (offlineDownloadContext), pour le
 * reprendre tel quel : offline.rs ne reprend que la même conversion du même fichier, donc la même qualité,
 * la même voie et la même piste audio ; le sous-titre affiché au démarrage reste aussi celui choisi.
 * `full` : le film tel que le serveur le donne aujourd'hui (ses pistes). Rien sans manifeste (un fichier
 * gardé tel quel, qui reprend sans choix).
 */
export function offlineResumeOptions(context, full = null) {
    const m = context?.manifest;
    if (!m) return null;
    const subs = Array.isArray(full?.subtitleTracks) ? full.subtitleTracks : [];
    const chosen = m.chosenIndex == null ? null : subs.find((s) => s && s.index === m.chosenIndex) || null;
    return {
        quality: m.quality || 'original',
        audioIndex: m.audio?.index ?? null,
        aid: m.audio?.mpvAid != null ? String(m.audio.mpvAid) : 'auto',
        sid: chosen ? (chosen.isExternal ? `ext:${subs.indexOf(chosen)}` : String(chosen.mpvSid)) : 'no',
        ...(m.plan?.kind === 'hls' ? { route: 'hls' } : {}),
    };
}

/**
 * Où le temps d'un téléchargement est passé, pour le journal : « en 12 min, 3,2 Mo/s, attente serveur
 * 61 % ». L'attente : jusqu'au début de chaque réponse (le serveur prépare le segment) ; le reste est
 * la réception. Rien si le téléchargement ne l'a pas mesuré.
 */
export function offlineSpeedText(result) {
    const ms = Number(result?.elapsedMs) || 0;
    if (!ms) return '';
    const wait = Number(result.waitMs) || 0;
    const transfer = Number(result.transferMs) || 0;
    const megabytes = (Number(result.fetchedBytes) || 0) / 1e6;
    // Un fichier d'origine : le débit du réseau, sans le temps de la conversion qui suit.
    const remux = Number(result.remuxMs) || 0;
    const receiving = Math.max(1, ms - remux);
    const span = (t) => (t >= 90000 ? `${Math.round(t / 60000)} min` : `${Math.round(t / 1000)} s`);
    const parts = [
        `en ${span(ms)}`,
        `${(megabytes / (receiving / 1000)).toFixed(1).replace('.', ',')} Mo/s`,
        `attente serveur ${wait + transfer > 0 ? Math.round((wait * 100) / (wait + transfer)) : 0} %`,
    ];
    if (remux) parts.push(`conversion sur l’appareil ${span(remux)}`);
    if (result.sidecarsMs >= 1000) parts.push(`sous-titres et affiche ${Math.round(result.sidecarsMs / 1000)} s`);
    if (result.resumedBytes) parts.push(`repris à ${Math.round(result.resumedBytes / 1e6)} Mo`);
    if (result.restart) parts.push(`reparti de zéro (${result.restart})`);
    return parts.join(', ');
}

/**
 * Les pistes d'une lecture hors ligne, telles que le lecteur les attend : le son de la copie, et les
 * sous-titres enregistrés (leur texte se lit à `offlinePath` quand on les choisit).
 * Rend aussi `sid`, le choix de départ : celui du téléchargement, sinon aucun.
 */
export function offlineSessionTracks(manifest) {
    if (!manifest) return { audioTracksMeta: [], subtitleTracksMeta: [], sid: 'no' };
    const audioTracksMeta = manifest.audio && oneAudioTrack(manifest.kind) ? [{ ...manifest.audio, mpvAid: 1, isDefault: true }] : manifest.audioTracks || [];
    const subtitleTracksMeta = (manifest.subtitles || []).map((s, i) => ({
        index: s.index,
        mpvSid: i + 1,
        lang: s.lang || 'und',
        title: s.title || L('Sous-titres {n}', { n: i + 1 }),
        codec: 'VTT',
        isDefault: !!s.isDefault,
        isForced: !!s.isForced,
        isExternal: false,
        isAiWhisper: !!s.isAiWhisper,
        offlinePath: s.path,
    }));
    const chosen = subtitleTracksMeta.find((s) => manifest.chosenSubtitle != null && s.index === manifest.chosenSubtitle);
    return { audioTracksMeta, subtitleTracksMeta, sid: chosen ? String(chosen.mpvSid) : 'no' };
}
