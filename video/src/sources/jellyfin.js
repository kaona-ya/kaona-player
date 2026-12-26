// Jellyfin Video Client for Kaona Video (v0.2 — "Jellyfin Vitaminé").
// Speaks directly to Jellyfin's REST API:
// - Password sign-in (`/Users/AuthenticateByName`) and Quick Connect (`/QuickConnect/*`)
// - Video Libraries (`/Users/{userId}/Views`) : Films, Séries, Animés, Collections
// - Resume / En cours (`/Users/{userId}/Items/Resume`), Next Up (`/Shows/NextUp`) & Latest
// - Full MediaStreams & Dolby Vision RPU inspection (Profiles 5, 7, 8, HDR10+, TrueHD Atmos)
// - Whisper AI Subtitle detection (`Généré par IA (Whisper)` / `Généré et traduit par IA (Whisper)`)
// - Trickplay (Intel Arc A380) sprite sheet coordinate & tile URL calculator
// - Intro Skipper (`/Episode/{id}/IntroTimestamps` & `/MediaSegments/{id}`) for Intro & Credits skipping
// - RemoteTrailers & LocalTrailers playback support
// - 100% Direct Play stream URLs (`/Videos/{id}/stream.{container}?static=true`)

import { answerWithin, movedError, QUICK_ANSWER_MS } from './answer-within.js';
import { answeredBy } from '../../../player/own-host.js';

export const JELLYFIN_CLIENT = 'Kaona Video';
// Posée par Vite depuis tauri.conf.json (vite.config.js) ; absente hors construction (tests).
// eslint-disable-next-line no-undef
export const JELLYFIN_VERSION = typeof __KAONA_VERSION__ !== 'undefined' && __KAONA_VERSION__ ? __KAONA_VERSION__ : '0.0.0';
// L'adresse du Jellyfin par défaut n'est pas écrite ici : elle vient de la construction (VITE_KAONA_JELLYFIN_URL,
// dans un video/.env.local que git ignore ; modèle : video/.env.example). Sans elle : vide.
export const DEFAULT_JELLYFIN_URL = String((import.meta.env && import.meta.env.VITE_KAONA_JELLYFIN_URL) || '').trim();

/**
 * Live streaming bitrate & container profiles for iOS (Super Retina XDR AVPlayer) and DesktopOSD:
 * - 'original': 0% video transcoding (Direct Play for .mp4/.m4v/.mov, or Direct Stream fMP4 remux for .mkv)
 * - '1080p-20m': 1080p @ 20 Mbps
 * - '1080p-8m': 1080p @ 8 Mbps (4G/5G mobile network)
 * - '720p-4m': 720p @ 4 Mbps
 */
export const STREAM_QUALITY_PROFILES = [
    {
        id: 'original',
        label: 'Original (sans perte)',
        shortLabel: 'Original',
        maxBitrate: null,
        maxWidth: null,
        maxHeight: null,
        directStream: true,
        description: 'Le fichier tel quel, sans réencodage : Dolby Vision et son HD compris',
    },
    {
        id: '1080p-20m',
        label: '1080p · 20 Mbps',
        shortLabel: '1080p · 20 Mbps',
        maxBitrate: 20_000_000,
        maxWidth: 1920,
        maxHeight: 1080,
        directStream: false,
        description: 'Full HD, pour une bonne connexion',
    },
    {
        id: '1080p-8m',
        label: '1080p · 8 Mbps (4G/5G)',
        shortLabel: '1080p · 8 Mbps (4G/5G)',
        maxBitrate: 8_000_000,
        maxWidth: 1920,
        maxHeight: 1080,
        directStream: false,
        description: 'Pour une connexion moyenne (4G, 5G)',
    },
    {
        id: '720p-4m',
        label: '720p · 4 Mbps',
        shortLabel: '720p · 4 Mbps',
        maxBitrate: 4_000_000,
        maxWidth: 1280,
        maxHeight: 720,
        directStream: false,
        description: 'Pour une connexion faible',
    },
    {
        id: '480p-1500k',
        label: '480p · 1,5 Mbps',
        shortLabel: '480p · 1,5 Mbps',
        maxBitrate: 1_500_000,
        maxWidth: 854,
        maxHeight: 480,
        directStream: false,
        description: 'Pour une connexion très faible (une image moins nette)',
    },
    {
        id: '360p-700k',
        label: '360p · 0,7 Mbps',
        shortLabel: '360p · 0,7 Mbps',
        maxBitrate: 700_000,
        maxWidth: 640,
        maxHeight: 360,
        directStream: false,
        description: 'En dernier recours : la connexion ne suit presque pas',
    },
];

export function getStreamQualityProfile(qualityId = 'original') {
    return (
        STREAM_QUALITY_PROFILES.find((p) => p.id === qualityId || p.label === qualityId) ||
        STREAM_QUALITY_PROFILES[0]
    );
}

// Un identifiant de lecture neuf, de la forme de ceux de Jellyfin (32 chiffres hexadécimaux).
export function newPlaySessionId() {
    const bytes = new Uint8Array(16);
    if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
        globalThis.crypto.getRandomValues(bytes);
    } else {
        for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Generates a Jellyfin HLS / fMP4 stream URL (`/Videos/{id}/master.m3u8?VideoCodec=hevc,h264&VideoStreamIndex=...&SegmentContainer=mp4&MinSegments=1&BreakOnNonKeyFrames=true`).
 * When `quality === 'original'`, Jellyfin remuxes the HEVC Dolby Vision (Profiles 5 & 8) or HDR10 stream
 * from a `.mkv` container into fragmented MP4 (`fMP4`) on the fly (`0 %` quality loss, `0 %` video transcoding on network drive)
 * so Apple's native iOS hardware player (`AVPlayer` / `<video>`) decodes Dolby Vision natively on Super Retina XDR.
 */
export function buildDirectStreamHlsUrl({
    baseUrl,
    rawId,
    mediaSourceId = '',
    token = '',
    deviceId = 'kaona-video-ios',
    playSessionId = newPlaySessionId(),
    videoStreamIndex = 0,
    audioStreamIndex = null,
    subtitleStreamIndex = null,
    quality = 'original',
    maxBitrate = null,
    maxWidth = null,
    maxHeight = null,
    // Les sons que le flux peut garder tels quels ; les autres sont convertis dans le premier de la liste.
    // La barre de son par l'ARC (arc.js) n'en garde que 'eac3,ac3'.
    audioCodecs = null,
    // Les images que le flux garde telles quelles (les autres sont réencodées dans la première) ; le repli de
    // l'image d'Android (codec-fallback.js) n'y met que 'h264', avec un débit plafonné : l'image est réencodée.
    videoCodecs = null,
} = {}) {
    const base = normalizeJellyfinUrl(baseUrl);
    const ms = mediaSourceId || rawId;
    const vIdx = videoStreamIndex != null ? Number(videoStreamIndex) : 0;
    const profile = getStreamQualityProfile(quality);
    const effectiveBitrate = maxBitrate != null ? Number(maxBitrate) : profile.maxBitrate;
    const effectiveWidth = maxWidth != null ? Number(maxWidth) : profile.maxWidth;
    const effectiveHeight = maxHeight != null ? Number(maxHeight) : profile.maxHeight;
    const isBitrateLimited = Number.isFinite(effectiveBitrate) && effectiveBitrate > 0;

    const queryParts = [
        `VideoCodec=${videoCodecs || 'hevc,h264'}`,
        `VideoStreamIndex=${encodeURIComponent(String(vIdx))}`,
        'SegmentContainer=mp4',
        'MinSegments=1',
        'BreakOnNonKeyFrames=true',
        `MediaSourceId=${encodeURIComponent(String(ms))}`,
        // Pas de MP3 : AVPlayer refuse le MP3 dans des segments fMP4 (CoreMedia -12848, Coco en AVI XviD + MP3,
        // 13 nov.) ; Jellyfin le convertit alors en E-AC-3 ou AAC.
        `AudioCodec=${audioCodecs || 'eac3,ac3,aac,alac'}`,
        'TranscodingMaxAudioChannels=6',
        'RequireAvc=false',
    ];

    if (!isBitrateLimited) {
        // Direct Stream remux: 0% video re-encoding on the network drive, preserving HEVC Dolby Vision / HDR10 in fMP4
        queryParts.push('AllowVideoStreamCopy=true', 'AllowAudioStreamCopy=true');
        // Un plafond très haut (200 Mb/s) : la copie reste permise pour tout fichier, mais une vidéo que Jellyfin
        // doit convertir (XviD, MPEG-2…) garde sa définition. Sans débit, il réduisait l'image à 416 px de large
        // (« -maxrate 1 », Coco en 720×300 affiché « 300p » puis réduit, 13 nov.).
        queryParts.push('VideoBitRate=200000000', 'MaxStreamingBitrate=200000000');
    } else {
        queryParts.push(
            `VideoBitRate=${Math.round(effectiveBitrate)}`,
            `MaxStreamingBitrate=${Math.round(effectiveBitrate)}`,
            'AllowVideoStreamCopy=false'
        );
        if (effectiveWidth) queryParts.push(`MaxWidth=${Math.round(effectiveWidth)}`);
        if (effectiveHeight) queryParts.push(`MaxHeight=${Math.round(effectiveHeight)}`);
    }

    if (audioStreamIndex != null && audioStreamIndex !== 'auto' && audioStreamIndex !== '') {
        queryParts.push(`AudioStreamIndex=${encodeURIComponent(String(audioStreamIndex))}`);
    }
    if (
        subtitleStreamIndex != null &&
        subtitleStreamIndex !== 'no' &&
        subtitleStreamIndex !== 'auto' &&
        !String(subtitleStreamIndex).startsWith('ext:')
    ) {
        queryParts.push(
            `SubtitleStreamIndex=${encodeURIComponent(String(subtitleStreamIndex))}`,
            'SubtitleMethod=Hls'
        );
    }
    if (deviceId) {
        queryParts.push(`DeviceId=${encodeURIComponent(String(deviceId))}`);
    }
    // Un identifiant par lecture, comme dans les adresses que Jellyfin fabrique lui-même (PlaybackInfo).
    // Le serveur nomme la liste et les segments d'une conversion MD5(fichier-UserAgent-DeviceId-PlaySessionId)
    // (StreamingHelpers.GetOutputFilePath) : sans identifiant, toutes les lectures d'un film par un appareil
    // partagent les mêmes fichiers, quels que soient les codecs ou le débit demandés. Et un segment déjà sur
    // le disque est servi tel quel, sans relancer ffmpeg (DynamicHlsController.GetDynamicSegment : le test
    // File.Exists passe avant tout le reste, en-tête « -1.mp4 » compris ; sans conversion en cours, le journal
    // dit alors « cannot serve … as it doesn't exist and no transcode is running », à tort : le fichier part).
    // Coco, 13 nov. : l'en-tête et les segments 589 à 741 d'une première conversion (HEVC en 416 px + MP3,
    // qu'AVPlayer refuse en fMP4), restés dans /transcodes parce que la lecture suivante de l'iPhone avait
    // arrêté ce ffmpeg sans effacer ses fichiers, étaient resservis à chaque reprise à 29:27, même une fois
    // le MP3 retiré de l'adresse : le serveur ne relançait jamais rien.
    if (playSessionId) {
        queryParts.push(`PlaySessionId=${encodeURIComponent(String(playSessionId))}`);
    }
    if (token) {
        queryParts.push(`ApiKey=${encodeURIComponent(String(token))}`);
    }

    return `${base}/Videos/${encodeURIComponent(String(rawId))}/master.m3u8?${queryParts.join('&')}`;
}

/**
 * Resolves the optimal iOS / Super Retina XDR playback URL and play method:
 * - If `quality === 'original'` and the source container is `.mp4` (or `.m4v` / `.mov`), uses Direct Play (`/Videos/{id}/stream.mp4?static=true`).
 * - If `quality === 'original'` and the source container is `.mkv` (which iOS AVPlayer rejects directly), uses Direct Stream HLS / fMP4 (`/Videos/{id}/master.m3u8?...&SegmentContainer=mp4...`) with 0% video re-encoding.
 * - If `quality` is a lower bitrate preset (`1080p-20m`, `1080p-8m`, `720p-4m`), uses HLS fMP4 with `MaxStreamingBitrate`.
 */
export function resolveIosPlaybackStream({
    baseUrl,
    rawId,
    mediaSourceId = '',
    container = 'mkv',
    token = '',
    deviceId = 'kaona-video-ios',
    playSessionId = newPlaySessionId(),
    videoStreamIndex = 0,
    audioStreamIndex = null,
    subtitleStreamIndex = null,
    quality = 'original',
    maxBitrate = null,
} = {}) {
    const base = normalizeJellyfinUrl(baseUrl);
    const ms = mediaSourceId || rawId;
    const ext = String(container || 'mkv').toLowerCase().replace(/^\./, '');
    const profile = getStreamQualityProfile(quality);
    const effectiveBitrate = maxBitrate != null ? Number(maxBitrate) : profile.maxBitrate;
    const isBitrateLimited = Number.isFinite(effectiveBitrate) && effectiveBitrate > 0;
    const isNativeIosContainer = ['mp4', 'm4v', 'mov'].includes(ext);

    if (!isBitrateLimited && isNativeIosContainer) {
        const url = `${base}/Videos/${encodeURIComponent(String(rawId))}/stream.${ext}?static=true&MediaSourceId=${encodeURIComponent(String(ms))}&ApiKey=${encodeURIComponent(String(token))}`;
        return {
            url,
            playMethod: 'DirectPlay',
            container: ext,
            qualityProfile: profile,
            isDirectPlay: true,
            isDirectStreamRemux: false,
            playSessionId: '',
        };
    }

    const url = buildDirectStreamHlsUrl({
        baseUrl: base,
        rawId,
        mediaSourceId: ms,
        token,
        deviceId,
        playSessionId,
        videoStreamIndex,
        audioStreamIndex,
        subtitleStreamIndex,
        quality: profile.id,
        maxBitrate: effectiveBitrate,
    });

    return {
        url,
        playMethod: isBitrateLimited ? 'Transcode' : 'DirectStream',
        container: 'fmp4',
        qualityProfile: profile,
        isDirectPlay: false,
        isDirectStreamRemux: !isBitrateLimited,
        playSessionId: playSessionId || '',
    };
}

/**
 * Le film à garder hors ligne pour le lecteur <video> (iPhone) : la même adresse et les mêmes choix de
 * codecs que pour le lire (resolveIosPlaybackStream), avec son propre identifiant de lecture.
 * - `direct` : un MP4 que l'iPhone lit tel quel, copié octet pour octet ;
 * - `hls` : un MKV (ou une qualité réduite), que Jellyfin sert en HLS. L'adresse est celle de la liste de
 *   lecture : c'est au téléchargement de la suivre (src-tauri/src/offline.rs), en-tête puis segments,
 *   et d'en faire un MP4. Enregistrer la réponse de cette adresse ne gardait que la liste (quelques
 *   centaines d'octets nommés « .mp4 »).
 * - `origine` (`route: 'origine'`) : le fichier du serveur tel quel (un MKV), par le flux « static » de
 *   Jellyfin : rangé en .mp4, l'appareil le refait en MP4 qu'il lit une fois reçu (offline.rs, mkv2mp4.rs).
 *   Ce flux ne lance aucune conversion sur le serveur (pas de ffmpeg, pas de plafond de lecture), se reprend
 *   par plages, et ne demande que le droit de lire le film (celui de « télécharger » des Réglages de Jellyfin,
 *   qu'exige /Items/{id}/Download, n'y est pas nécessaire).
 * Les sous-titres ne voyagent pas dans le flux : ils sont enregistrés à côté (subtitleVttUrl).
 */
export function resolveOfflineDownload(options = {}) {
    if (options.route === 'origine') {
        const base = normalizeJellyfinUrl(options.baseUrl);
        const ms = options.mediaSourceId || options.rawId;
        return {
            url: `${base}/Videos/${encodeURIComponent(String(options.rawId))}/stream.mkv?static=true&MediaSourceId=${encodeURIComponent(String(ms))}&ApiKey=${encodeURIComponent(String(options.token || ''))}`,
            kind: 'origine',
            container: 'mp4',
            playMethod: 'DirectPlay',
            playSessionId: '',
            qualityProfile: getStreamQualityProfile('original'),
        };
    }
    const stream = resolveIosPlaybackStream({ ...options, subtitleStreamIndex: null, playSessionId: options.playSessionId || newPlaySessionId() });
    return {
        url: stream.url,
        kind: stream.isDirectPlay ? 'direct' : 'hls',
        container: stream.isDirectPlay ? stream.container : 'mp4',
        playMethod: stream.playMethod,
        playSessionId: stream.playSessionId,
        qualityProfile: stream.qualityProfile,
    };
}

/** Le texte d'une piste de sous-titres (jointe au fichier ou à côté), en WebVTT : Jellyfin l'extrait et le convertit. */
export function subtitleVttUrl({ baseUrl, rawId, mediaSourceId = '', index, token = '' }) {
    const base = normalizeJellyfinUrl(baseUrl);
    return `${base}/Videos/${encodeURIComponent(String(rawId))}/${encodeURIComponent(String(mediaSourceId || rawId))}/Subtitles/${encodeURIComponent(String(index))}/0/Stream.vtt?ApiKey=${encodeURIComponent(String(token))}`;
}

/**
 * Le choix d'une piste dans le lecteur est un numéro d'ordre (mpvAid, mpvSid : la 1re piste audio, le 2e
 * sous-titre joint au fichier). Jellyfin, lui, attend l'index du flux dans le fichier (AudioStreamIndex,
 * SubtitleStreamIndex). Les deux ne se valent que par hasard : pour le son, dès que le fichier a deux pistes
 * vidéo (Dolby Vision à deux couches, image jointe) ; pour un sous-titre, jamais (les pistes audio passent
 * avant lui). Un index faux n'est pas refusé : Jellyfin prend alors sa première piste audio.
 * `aid` : un numéro d'ordre ou « auto ». Rend l'index Jellyfin, ou null (rien à demander, piste inconnue).
 */
export function audioStreamIndexFor(audioTracks, aid) {
    if (aid == null || aid === '' || aid === 'auto') return null;
    const track = (Array.isArray(audioTracks) ? audioTracks : []).find((a) => a && a.mpvAid != null && String(a.mpvAid) === String(aid));
    return track && track.index != null ? Number(track.index) : null;
}

/**
 * Pareil pour un sous-titre joint au fichier. `sid` : un numéro d'ordre (mpvSid), « no », « auto » ou `ext:<n>`.
 * Rend null pour un sous-titre à côté du fichier (il n'est pas dans le flux : le lecteur le lit à part) et
 * pour un fichier ajouté dans le lecteur (`cues` : il n'est pas sur le serveur).
 */
export function subtitleStreamIndexFor(subtitleTracks, sid) {
    if (sid == null || sid === '' || sid === 'no' || sid === 'auto' || String(sid).startsWith('ext:')) return null;
    const track = (Array.isArray(subtitleTracks) ? subtitleTracks : []).find((s) => s && !s.isExternal && !Array.isArray(s.cues) && s.mpvSid != null && String(s.mpvSid) === String(sid));
    return track && track.index != null ? Number(track.index) : null;
}

// --- Le catalogue (Films, Séries, Animés, Documentaires, bibliothèques) --------------------------------------
// Sur une bibliothèque de quelques milliers de titres, la liste avec tous les champs de la fiche pesait plus de
// 20 Mo et mettait près d'une demi-minute pour 2 000 titres, surtout pour `People` (les acteurs). Le catalogue ne
// demande que ce que montrent ses cartes, ses tris et ses filtres (format, 4K, Dolby Vision, HDR, animé, versions
// d'un même film) : quelques secondes. `MediaSources` porte déjà les flux de chaque fichier.
// Un titre du catalogue est marqué `partial` : la lecture et le téléchargement redemandent sa fiche entière
// (pistes, chapitres, aperçus de la barre, acteurs).
export const CATALOG_FIELDS =
    'Overview,MediaSources,Genres,ProductionYear,CommunityRating,OfficialRating,OriginalTitle,ParentId,RemoteTrailers,LocalTrailerCount,Tags,ProviderIds,ProductionLocations,DateCreated';
// Des pages de 500, demandées à plusieurs à la fois : la première dit combien il y en a en tout.
export const CATALOG_PAGE = 500;
export const CATALOG_PARALLEL = 4;

/** Les StartIndex des pages qui restent après la première (`firstCount` titres reçus sur `total`). */
export function catalogStarts(total, pageSize = CATALOG_PAGE, firstCount = pageSize) {
    const out = [];
    const size = Math.max(1, Number(pageSize) || CATALOG_PAGE);
    // Une première page plus courte que demandé : tout est là (Jellyfin ne coupe pas une page au milieu).
    if (!(firstCount >= size)) return out;
    for (let start = size; start < (Number(total) || 0); start += size) out.push(start);
    return out;
}

/** Ce titre n'a pas sa fiche entière (pistes, chapitres, acteurs) : la redemander avant de le lire. */
export const needsFullItem = (item) => !!item && (!item.audioTracks || !!item.partial);

// Les jaquettes à la taille où elles sont dessinées : le navigateur prend dans `srcset` le plus petit palier qui
// couvre la largeur de la carte × la densité de l'écran (jamais plus petite que ce qu'il montre), le même pour toutes
// les cartes d'une grille (le cache HTTP de Jellyfin, `max-age` d'un an grâce à `tag`, les garde). Avant, 600 px partout : 145 Ko en moyenne
// pour une carte de 160 à 200 px de large.
export const POSTER_STEPS = [240, 320, 400, 480, 600, 800, 1000];

const JELLYFIN_IMAGE = /\/Items\/[^/?#]+\/Images\/(Primary|Thumb)(\/\d+)?\?/;

/** L'adresse d'une image de Jellyfin à la largeur `width` ; une autre adresse (TMDB, fichier) reste telle quelle. */
export function sizedPosterUrl(url, width) {
    const u = String(url || '');
    if (!u || !JELLYFIN_IMAGE.test(u) || !/[?&]maxWidth=\d+/.test(u)) return u;
    return u.replace(/([?&]maxWidth=)\d+/, `$1${Math.round(Number(width) || 0) || 600}`);
}

/** La même image de Jellyfin, quelle que soit la largeur demandée (comparer une adresse dessinée à celle du titre). */
export const posterKey = (url) => String(url || '').replace(/([?&])maxWidth=\d+&?/, '$1').replace(/[?&]$/, '');

/** Le `srcset` d'une jaquette de Jellyfin (le navigateur prend le palier qu'il lui faut), '' pour une autre adresse. */
export function posterSrcset(url, steps = POSTER_STEPS) {
    if (sizedPosterUrl(url, 1) === String(url || '')) return '';
    return steps.map((w) => `${sizedPosterUrl(url, w)} ${w}w`).join(', ');
}

export function normalizeJellyfinUrl(url) {
    let u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
    return u.replace(/\/+$/, '').replace(/\/web\/?(index\.html)?$/i, '');
}

// Le nom de l'appareil dans Jellyfin (ses sessions, « Lire sur » de l'appli Jellyfin) : réglé par
// setJellyfinDeviceName au démarrage (« Kaona TV » sur la box, « Kaona Desktop » sur le PC).
let deviceName = 'Kaona Desktop';
export function setJellyfinDeviceName(name) {
    if (name) deviceName = String(name).replace(/"/g, '');
}
const clientHeader = (deviceId = 'kaona-video') =>
    `MediaBrowser Client="${JELLYFIN_CLIENT}", Device="${deviceName}", DeviceId="${deviceId}", Version="${JELLYFIN_VERSION}"`;

// L'en-tête d'autorisation de chaque requête à Jellyfin. Aussi remis au natif de l'iPhone pour ses relevés
// en arrière-plan (notif.js) : le même que la page, pour que Jellyfin y voie le même appareil.
export const jellyfinAuthHeader = (token, deviceId = 'kaona-video') => `${clientHeader(deviceId)}, Token="${token}"`;

// Une session de Kaona Video : « Kaona Video », ou « Kaona Video Player » pour un appareil connecté à
// Jellyfin avec une ancienne version (Jellyfin garde le nom du client de la connexion d'origine).
export const isKaonaClient = (client) => /^Kaona Video( Player)?$/.test(String(client || ''));

// Le message d'une réponse refusée par Jellyfin : 401 et 403 disent l'essentiel (le chemin brut, avec
// l'identifiant du compte, n'aidait personne) ; les autres gardent le code et ce qui était demandé.
export const ACCESS_DENIED_MESSAGE = 'Accès refusé par le serveur. Vérifiez votre connexion au serveur et l’accès à distance de votre compte.';
export function jellyfinError(status, what = '') {
    if (status === 401 || status === 403) return Object.assign(new Error(ACCESS_DENIED_MESSAGE), { status });
    return Object.assign(new Error(`Jellyfin HTTP ${status}${what ? ` (${what})` : ''}`), { status });
}

export const ticksToSeconds = (ticks) => Math.round((Number(ticks) || 0) / 10000000);
export const secondsToTicks = (sec) => Math.round((Number(sec) || 0) * 10000000);

/**
 * Detects whether a subtitle stream or mpv track title was generated by Whisper AI.
 */
export function detectWhisperAiSubtitle(titleOrTrack = '') {
    const raw =
        typeof titleOrTrack === 'string'
            ? titleOrTrack
            : `${titleOrTrack?.title || ''} ${titleOrTrack?.DisplayTitle || ''} ${titleOrTrack?.Title || ''}`;
    const isAiWhisper = /g[ée]n[ée]r[ée].*ia|whisper|\bia\s*\(whisper\)/i.test(raw);
    const isAiTranslated = isAiWhisper && /traduit/i.test(raw);
    return {
        isAiWhisper,
        isAiTranslated,
        aiBadge: isAiTranslated
            ? 'IA · Traduit (Whisper)'
            : isAiWhisper
            ? 'IA (Whisper)'
            : '',
    };
}

/**
 * Converts a YouTube or direct trailer URL from Jellyfin's `RemoteTrailers` into an embeddable
 * or playable descriptor.
 */
export function parseTrailerUrl(rawUrl, name = 'Bande-annonce') {
    const u = String(rawUrl || '').trim();
    if (!u) return null;

    // Match YouTube watch?v=, youtu.be/, youtube.com/embed/
    const ytMatch =
        u.match(/(?:youtube\.com\/watch\?[^#]*v=|youtu\.be\/|youtube\.com\/embed\/|youtube-nocookie\.com\/embed\/)([A-Za-z0-9_-]{11})/i);
    if (ytMatch) {
        const videoId = ytMatch[1];
        return {
            name: name || 'Bande-annonce',
            url: u,
            videoId,
            embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1`,
            isDirectVideo: false,
        };
    }

    const isDirectVideo = /\.(mp4|mkv|webm|mov|m3u8)(\?|$)/i.test(u) || u.includes('/Videos/');
    return {
        name: name || 'Bande-annonce',
        url: u,
        videoId: null,
        embedUrl: isDirectVideo ? null : u,
        isDirectVideo,
    };
}

/**
 * Extracts Trickplay metadata from a Jellyfin item (`item.Trickplay`).
 */
export function parseTrickplayManifest(item, mediaSourceId = '') {
    const tp = item?.Trickplay;
    if (!tp || typeof tp !== 'object') return null;

    const msKey =
        mediaSourceId && tp[mediaSourceId]
            ? mediaSourceId
            : Object.keys(tp)[0];
    if (!msKey || !tp[msKey]) return null;

    const byWidth = tp[msKey];
    const widths = Object.keys(byWidth)
        .map((k) => Number(k))
        .filter((n) => n > 0)
        .sort((a, b) => b - a);
    if (!widths.length) return null;

    const variant = (w) => {
        const info = byWidth[String(w)];
        if (!info || !info.Width || !info.Height || !info.Interval) return null;
        return {
            mediaSourceId: msKey,
            widthKey: w,
            width: Number(info.Width) || w,
            height: Number(info.Height) || Math.round((w * 9) / 16),
            tileWidth: Number(info.TileWidth) || 10,
            tileHeight: Number(info.TileHeight) || 10,
            thumbnailCount: Number(info.ThumbnailCount) || 0,
            intervalMs: Number(info.Interval) || 10000,
        };
    };
    const best = variant(widths[0]);
    if (!best) return null;
    // La plus large par défaut (comme avant) ; les autres largeurs du serveur restent à portée
    // (pickTrickplayVariant : un téléphone n'a pas besoin de planches de 640 px sur des données mobiles).
    return { ...best, variants: widths.map(variant).filter(Boolean) };
}

/**
 * La largeur de planches à demander pour un aperçu affiché sur `wantWidth` pixels : la plus petite qui les
 * couvre, sinon la plus large du serveur. Sans largeur voulue (ou un serveur à une seule largeur) : rien ne change.
 */
export function pickTrickplayVariant(trickplay, wantWidth = 0) {
    const list = trickplay && Array.isArray(trickplay.variants) ? trickplay.variants : [];
    if (!(wantWidth > 0) || list.length < 2) return trickplay || null;
    const enough = list.filter((v) => v.width >= wantWidth).sort((a, b) => a.width - b.width)[0];
    return { ...(enough || list[0]), variants: list };
}

/**
 * Computes the exact Trickplay sprite sheet URL and CSS background crop for a given hover timestamp (seconds).
 * `fit` ({ maxWidth, maxHeight }) : la vignette réduite pour tenir dans cette place (jamais agrandie), la
 * planche et le recadrage réduits d'autant.
 */
export function computeTrickplayCue(trickplay, baseUrl, rawId, token, hoverSeconds, fit = null) {
    if (!trickplay || !baseUrl || !rawId) return null;
    const sec = Math.max(0, Number(hoverSeconds) || 0);
    const intervalMs = Math.max(100, Number(trickplay.intervalMs) || 10000);
    let thumbIndex = Math.floor((sec * 1000) / intervalMs);
    if (trickplay.thumbnailCount > 0) {
        thumbIndex = Math.min(trickplay.thumbnailCount - 1, thumbIndex);
    }

    const tileW = Math.max(1, Number(trickplay.tileWidth) || 10);
    const tileH = Math.max(1, Number(trickplay.tileHeight) || 10);
    const tilesPerSheet = tileW * tileH;
    const sheetIndex = Math.floor(thumbIndex / tilesPerSheet);
    const indexInSheet = thumbIndex % tilesPerSheet;
    const col = indexInSheet % tileW;
    const row = Math.floor(indexInSheet / tileW);

    const fullW = Number(trickplay.width) || 320;
    const fullH = Number(trickplay.height) || 180;
    const scale = Math.min(1, fit && fit.maxWidth > 0 ? fit.maxWidth / fullW : 1, fit && fit.maxHeight > 0 ? fit.maxHeight / fullH : 1);
    // Des pixels entiers : une vignette à cheval sur deux pixels montrerait un liseré de sa voisine.
    const w = scale < 1 ? Math.max(1, Math.floor(fullW * scale)) : fullW;
    const h = scale < 1 ? Math.max(1, Math.round((w * fullH) / fullW)) : fullH;
    const base = normalizeJellyfinUrl(baseUrl);
    const msParam = trickplay.mediaSourceId ? `mediaSourceId=${encodeURIComponent(trickplay.mediaSourceId)}&` : '';
    const tokenParam = token ? `ApiKey=${encodeURIComponent(token)}` : '';
    const sheetUrl = `${base}/Videos/${encodeURIComponent(rawId)}/Trickplay/${trickplay.widthKey}/${sheetIndex}.jpg?${msParam}${tokenParam}`;

    return {
        sheetUrl,
        sheetIndex,
        thumbIndex,
        col,
        row,
        width: w,
        height: h,
        scale: w / fullW,
        backgroundSize: `${w * tileW}px ${h * tileH}px`,
        backgroundPosition: `-${col * w}px -${row * h}px`,
    };
}

/**
 * Normalizes Intro Skipper (`/Episode/{id}/IntroTimestamps`) and Jellyfin 10.10+ (`/MediaSegments/{id}`)
 * responses (or chapter markers) into a clean list of skippable segments.
 */
export function parseIntroSegments({ introTimestamps = null, mediaSegments = null, chapters = [] } = {}) {
    const out = [];
    const pushSeg = (type, startSec, endSec) => {
        const s = Number(startSec);
        const e = Number(endSec);
        if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s + 2) return;
        if (out.some((x) => x.type === type && Math.abs(x.startSec - s) < 3)) return;
        out.push({
            type,
            label:
                type === 'outro'
                    ? 'Passer le générique'
                    : type === 'recap'
                    ? 'Passer le résumé'
                    : type === 'preview'
                    ? "Passer l'aperçu"
                    : "Passer l'intro",
            startSec: Math.round(s),
            endSec: Math.round(e),
        });
    };

    // 1. Intro Skipper plugin (`/Episode/{id}/IntroTimestamps`)
    if (introTimestamps && typeof introTimestamps === 'object') {
        if (introTimestamps.Valid && introTimestamps.IntroStart != null && introTimestamps.IntroEnd != null) {
            pushSeg('intro', introTimestamps.IntroStart, introTimestamps.IntroEnd);
        }
        if (introTimestamps.Introduction) {
            const intro = introTimestamps.Introduction;
            if ((intro.Valid !== false) && intro.IntroStart != null && intro.IntroEnd != null) {
                pushSeg('intro', intro.IntroStart, intro.IntroEnd);
            }
        }
        if (introTimestamps.Credits) {
            const cred = introTimestamps.Credits;
            if ((cred.Valid !== false) && cred.IntroStart != null && cred.IntroEnd != null) {
                pushSeg('outro', cred.IntroStart, cred.IntroEnd);
            }
        }
    }

    // 2. Jellyfin 10.10+ `/MediaSegments/{id}`
    const segItems = Array.isArray(mediaSegments?.Items)
        ? mediaSegments.Items
        : Array.isArray(mediaSegments)
        ? mediaSegments
        : [];
    for (const seg of segItems) {
        const t = String(seg.Type || '').toLowerCase();
        const startSec = seg.StartSeconds != null ? Number(seg.StartSeconds) : ticksToSeconds(seg.StartTicks);
        const endSec = seg.EndSeconds != null ? Number(seg.EndSeconds) : ticksToSeconds(seg.EndTicks);
        if (t.includes('intro') || t === 'opening') pushSeg('intro', startSec, endSec);
        else if (t.includes('outro') || t.includes('credit') || t === 'ending') pushSeg('outro', startSec, endSec);
        else if (t.includes('recap')) pushSeg('recap', startSec, endSec);
        else if (t.includes('preview')) pushSeg('preview', startSec, endSec);
    }

    // 3. Fallback: chapters named Intro / Opening / Générique / Credits
    if (out.length === 0 && Array.isArray(chapters) && chapters.length > 1) {
        for (let i = 0; i < chapters.length; i++) {
            const ch = chapters[i];
            const next = chapters[i + 1];
            const name = String(ch.name || ch.Name || '').trim();
            const startSec = ch.startSec != null ? ch.startSec : ticksToSeconds(ch.StartPositionTicks);
            const endSec = next ? (next.startSec != null ? next.startSec : ticksToSeconds(next.StartPositionTicks)) : 0;
            if (endSec > startSec + 5 && endSec - startSec <= 240) {
                if (/^(intro|introduction|opening|op|g[ée]n[ée]rique\s*d[ée]but)\b/i.test(name)) {
                    pushSeg('intro', startSec, endSec);
                } else if (/^(outro|credits|ending|ed|g[ée]n[ée]rique\s*fin|cr[ée]dits)\b/i.test(name)) {
                    pushSeg('outro', startSec, endSec);
                }
            }
        }
    }

    return out;
}

export async function probeJellyfin(url, fetchImpl) {
    const doFetch = answerWithin(fetchImpl, QUICK_ANSWER_MS);
    try {
        const res = await doFetch(`${normalizeJellyfinUrl(url)}/System/Info/Public`, {
            headers: { Accept: 'application/json' },
        });
        if (!res.ok) return null;
        const info = await res.json();
        return info && /jellyfin/i.test(String(info.ProductName || '')) ? info : null;
    } catch {
        return null;
    }
}

// Les profils montrés aux écrans de connexion de Jellyfin (« Qui regarde ? ») : nom, mot de passe ou non,
// photo. Sans jeton : Jellyfin les donne à qui ouvre sa page de connexion.
export async function publicJellyfinUsers({ url, fetchImpl }) {
    const doFetch = answerWithin(fetchImpl, QUICK_ANSWER_MS);
    const base = normalizeJellyfinUrl(url);
    const res = await doFetch(`${base}/Users/Public`, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Erreur Jellyfin HTTP ${res.status}`);
    const list = await res.json();
    return (Array.isArray(list) ? list : [])
        .map((u) => ({
            id: u.Id,
            name: u.Name || '',
            hasPassword: u.HasPassword !== false,
            imageUrl: u.PrimaryImageTag ? `${base}/Users/${u.Id}/Images/Primary?tag=${encodeURIComponent(u.PrimaryImageTag)}&maxWidth=240` : '',
        }))
        .filter((u) => u.id && u.name);
}

export async function signInJellyfin({ url, username, password, deviceId = 'kaona-video', fetchImpl }) {
    const doFetch = answerWithin(fetchImpl, QUICK_ANSWER_MS);
    const base = normalizeJellyfinUrl(url);
    const res = await doFetch(`${base}/Users/AuthenticateByName`, {
        method: 'POST',
        headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: clientHeader(deviceId),
        },
        body: JSON.stringify({ Username: username, Pw: password }),
    });
    if (res.status === 401) throw new Error('Identifiants Jellyfin incorrects.');
    if (!res.ok) throw new Error(`Erreur Jellyfin HTTP ${res.status}`);
    const data = await res.json();
    if (!data || !data.AccessToken || !data.User) {
        throw new Error('Réponse Jellyfin inattendue.');
    }
    return {
        token: data.AccessToken,
        userId: data.User.Id,
        username: data.User.Name || username,
        serverName: data.ServerId || 'Jellyfin',
    };
}

export async function startQuickConnect({ url, deviceId = 'kaona-video', fetchImpl }) {
    const doFetch = answerWithin(fetchImpl, QUICK_ANSWER_MS);
    const base = normalizeJellyfinUrl(url);
    let res = await doFetch(`${base}/QuickConnect/Initiate`, {
        method: 'POST',
        headers: { Accept: 'application/json', Authorization: clientHeader(deviceId) },
    });
    if (res.status === 404 || res.status === 405) {
        res = await doFetch(`${base}/QuickConnect/Initiate`, {
            method: 'GET',
            headers: { Accept: 'application/json', Authorization: clientHeader(deviceId) },
        });
    }
    if (res.status === 429) throw new Error('trop d’essais de connexion en une minute : réessayez dans une minute.');
    if (!res.ok) throw new Error('Quick Connect indisponible sur ce serveur Jellyfin.');
    const r = await res.json();
    return { code: String(r.Code), secret: r.Secret };
}

// Les deux temps de Quick Connect, séparés : le nombre d'essais peut être limité devant Jellyfin. Une fois
// le code validé, on ne revérifie plus : on retente seulement l'échange.
export async function quickConnectValidated({ url, secret, deviceId = 'kaona-video', fetchImpl }) {
    const doFetch = answerWithin(fetchImpl, QUICK_ANSWER_MS);
    const res = await doFetch(`${normalizeJellyfinUrl(url)}/QuickConnect/Connect?secret=${encodeURIComponent(secret)}`, {
        headers: { Accept: 'application/json', Authorization: clientHeader(deviceId) },
    });
    if (!res.ok) return false;
    const r = await res.json().catch(() => null);
    return !!(r && r.Authenticated);
}

export async function quickConnectExchange({ url, secret, deviceId = 'kaona-video', fetchImpl }) {
    const doFetch = answerWithin(fetchImpl, QUICK_ANSWER_MS);
    const res = await doFetch(`${normalizeJellyfinUrl(url)}/Users/AuthenticateWithQuickConnect`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: clientHeader(deviceId) },
        body: JSON.stringify({ Secret: secret }),
    });
    if (!res.ok) return null;
    const auth = await res.json();
    return { token: auth.AccessToken, userId: auth.User.Id, username: auth.User.Name };
}

/**
 * Attendre qu'un code Quick Connect soit validé, puis l'échanger : une demande après l'autre, une coupure
 * passagère ne l'arrête pas. Rend l'accès, ou null si `stopped()` ; échoue avec une phrase à montrer quand le code
 * n'existe plus ou n'a pas été validé en `forMs`.
 */
export async function waitQuickConnect({ url, secret, deviceId = 'kaona-video', fetchImpl, everyMs = 2000, forMs = 5 * 60000, stopped = () => false, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    const doFetch = answerWithin(fetchImpl, QUICK_ANSWER_MS);
    const base = normalizeJellyfinUrl(url);
    const until = now() + forMs;
    let validated = false;
    while (now() < until) {
        await sleep(everyMs);
        if (stopped()) return null;
        try {
            if (!validated) {
                const res = await doFetch(`${base}/QuickConnect/Connect?secret=${encodeURIComponent(secret)}`, {
                    headers: { Accept: 'application/json', Authorization: clientHeader(deviceId) },
                });
                // Jellyfin a oublié ce code (dix minutes, ou il a redémarré).
                if (res.status === 404) break;
                const r = res.ok ? await res.json() : null;
                validated = !!(r && r.Authenticated);
            }
            const auth = validated ? await quickConnectExchange({ url, secret, deviceId, fetchImpl }) : null;
            if (auth) return stopped() ? null : auth;
        } catch (e) {
            // Une adresse qui renvoie ailleurs le fera encore ; une coupure passagère : on redemande.
            if (e && e.movedTo) throw e;
        }
    }
    throw new Error('personne n’a validé le code à temps. Demandez-en un nouveau.');
}

// A commentary, an audio description or an isolated score is never the film's main sound.
const SIDE_AUDIO_RE = /comment|descripti|\bAD\b|malvoyant|isolated|isol[ée]e|score only|director'?s|r[ée]alisateur/i;

/**
 * The rank of an audio track for the sheet's format logo (higher is better), in Lucas's order:
 * TrueHD Atmos > DD+ Atmos > DTS:X > TrueHD > DTS-HD MA > DTS > DD+ > DD > AAC/FLAC/PCM > the rest.
 * track: an audioTracks entry of inspectMediaStreams ({ codec, profile, title, isAtmos }).
 */
export function audioRank(track) {
    const codec = String(track?.codec || '').toUpperCase();
    const text = `${track?.profile || ''} ${track?.title || ''}`.toUpperCase();
    const atmos = !!track?.isAtmos || text.includes('ATMOS');
    if (codec === 'TRUEHD') return atmos ? 100 : 85;
    if (codec === 'EAC3' || codec === 'E-AC-3') return atmos ? 95 : 60;
    if (codec.startsWith('DTS') || codec === 'DCA') {
        if (/DTS[:\s-]?X\b/.test(text)) return 90;
        if (/\bMA\b|MASTER/.test(text)) return 80;
        if (/HRA|HIGH RES|DTS-HD/.test(text)) return 75;
        return 70;
    }
    if (codec === 'AC3') return 50;
    if (codec === 'FLAC' || codec.startsWith('PCM') || codec === 'ALAC') return 40;
    if (codec === 'AAC') return 38;
    if (codec === 'OPUS' || codec === 'VORBIS') return 30;
    return codec ? 10 : 0;
}

/**
 * The film's main sound among its audio tracks: commentaries, audio descriptions and external
 * tracks set aside (unless nothing else is left), then the best by audioRank; on a tie, the track
 * the file marks as default, then the one with more channels, then the first.
 */
export function pickMainAudio(tracks) {
    const list = Array.isArray(tracks) ? tracks.filter(Boolean) : [];
    if (!list.length) return null;
    const main = list.filter((t) => !t.isExternal && !SIDE_AUDIO_RE.test(`${t.title || ''}`));
    const pool = main.length ? main : list;
    let best = null;
    let bestKey = null;
    for (const t of pool) {
        const key = [audioRank(t), t.isDefault ? 1 : 0, Number(t.channels) || 0];
        if (!best || key[0] > bestKey[0] || (key[0] === bestKey[0] && (key[1] > bestKey[1] || (key[1] === bestKey[1] && key[2] > bestKey[2])))) {
            best = t;
            bestKey = key;
        }
    }
    return best;
}

/**
 * The format tag of the main track (item.audioTag), finer than its badge for DTS:
 * « TrueHD Atmos », « Dolby Atmos » (DD+), « DTS:X », « DTS-HD MA », « DTS-HD », « DTS », « TrueHD »,
 * « EAC3 », « AC3 », « FLAC »…
 */
export function mainAudioTag(track) {
    if (!track) return '';
    const codec = String(track.codec || '').toUpperCase();
    if (codec.startsWith('DTS') || codec === 'DCA') {
        const r = audioRank(track);
        return r === 90 ? 'DTS:X' : r === 80 ? 'DTS-HD MA' : r === 75 ? 'DTS-HD' : 'DTS';
    }
    return track.badge || codec;
}

/**
 * Inspects Jellyfin's MediaSources / MediaStreams to detect:
 * - Dolby Vision profile (P5/P7/P8), HDR10 / HLG, 4K resolution
 * - Audio tracks (TrueHD Atmos, DTS-HD, etc.)
 * - Subtitle tracks + Whisper AI subtitle badge (`Généré par IA (Whisper)` / `Généré et traduit par IA (Whisper)`)
 */
export function inspectMediaStreams(item, baseUrl = '', token = '') {
    const sources = Array.isArray(item.MediaSources) ? item.MediaSources : [];
    const primarySource = sources[0] || {};
    const streams = Array.isArray(primarySource.MediaStreams)
        ? primarySource.MediaStreams
        : Array.isArray(item.MediaStreams)
        ? item.MediaStreams
        : [];

    const videoStream = streams.find((s) => s.Type === 'Video') || {};
    const audioStreams = streams.filter((s) => s.Type === 'Audio');
    const subStreams = streams.filter((s) => s.Type === 'Subtitle');

    const rangeType = String(videoStream.VideoRangeType || '').toUpperCase();
    const doviTitle = String(videoStream.VideoDoViTitle || '').toUpperCase();
    const displayTitle = String(videoStream.DisplayTitle || '').toUpperCase();
    // Le profil Dolby Vision du serveur : un entier de 0 à 10, sinon rien : une chaîne du serveur
    // n'arrive jamais en HTML dans la fiche.
    const dvRaw = videoStream.DvProfile;
    const dvProfileNum =
        (typeof dvRaw === 'number' || (typeof dvRaw === 'string' && /^\d{1,2}$/.test(dvRaw.trim()))) &&
        Number.isInteger(Number(dvRaw)) &&
        Number(dvRaw) >= 0 &&
        Number(dvRaw) <= 10
            ? Number(dvRaw)
            : null;

    const isDolbyVision =
        rangeType.includes('DOVI') ||
        doviTitle.includes('DOVI') ||
        doviTitle.includes('DOLBY VISION') ||
        displayTitle.includes('DOVI') ||
        displayTitle.includes('DOLBY VISION') ||
        dvProfileNum != null;

    let dvProfile = '';
    if (isDolbyVision) {
        if (dvProfileNum != null) {
            dvProfile = `P${dvProfileNum}`;
        } else if (doviTitle.includes('PROFILE 7') || displayTitle.includes('P7')) {
            dvProfile = 'P7';
        } else if (doviTitle.includes('PROFILE 8') || displayTitle.includes('P8') || rangeType.includes('DOVIWITHHDR10')) {
            dvProfile = 'P8';
        } else if (doviTitle.includes('PROFILE 5') || displayTitle.includes('P5') || rangeType === 'DOVI') {
            dvProfile = 'P5';
        } else {
            dvProfile = 'DV';
        }
    }

    // HDR10+, alone or with Dolby Vision in the same file; and whether the picture stands without
    // its Dolby Vision (profile 7, or 8 over an HDR10, SDR or HLG base), so that the player may
    // leave it out (Mon profil). A profile 5 has no such base: its colors need the Dolby Vision.
    const hasHdr10Plus = rangeType.includes('HDR10PLUS') || displayTitle.includes('HDR10+') || videoStream.Hdr10PlusPresentFlag === true;
    const dvNum = Number(dvProfileNum);
    const dvStrippable = isDolbyVision && (dvNum === 7 || (dvNum === 8 && [1, 2, 4, 6].includes(Number(videoStream.DvBlSignalCompatibilityId))));

    let hdrType = '';
    if (isDolbyVision && hasHdr10Plus) {
        hdrType = 'Dolby Vision · HDR10+';
    } else if (isDolbyVision && (rangeType.includes('HDR10') || displayTitle.includes('HDR10'))) {
        hdrType = 'Dolby Vision · HDR10';
    } else if (isDolbyVision) {
        hdrType = 'Dolby Vision';
    } else if (rangeType.includes('HDR10PLUS') || displayTitle.includes('HDR10+')) {
        hdrType = 'HDR10+';
    } else if (rangeType.includes('HDR10') || String(videoStream.VideoRange || '').toUpperCase() === 'HDR') {
        hdrType = 'HDR10';
    } else if (rangeType.includes('HLG')) {
        hdrType = 'HLG';
    } else if (videoStream.Codec) {
        hdrType = 'SDR';
    }

    const w = Number(videoStream.Width) || 0;
    const h = Number(videoStream.Height) || 0;
    let resolution = '';
    if (w >= 3800 || h >= 2100) resolution = '4K UHD';
    else if (w >= 1900 || h >= 1000) resolution = '1080p';
    else if (w >= 1200 || h >= 700) resolution = '720p';
    else if (w > 0) resolution = `${h}p`;

    const videoCodec = String(videoStream.Codec || '').toUpperCase();
    const bitDepth = videoStream.BitDepth ? `${videoStream.BitDepth}-bit` : '';
    const rawFps = Number(videoStream.RealFrameRate || videoStream.AverageFrameRate || 0) || 0;
    const fps = rawFps > 0 ? Math.round(rawFps * 1000) / 1000 : 0;

    // Audio tracks
    const audioTracks = audioStreams.map((a, idx) => {
        const codec = String(a.Codec || '').toUpperCase();
        const profile = String(a.Profile || '').toUpperCase();
        const title = a.DisplayTitle || a.Title || a.Language || `Piste audio ${idx + 1}`;
        const isAtmos =
            profile.includes('ATMOS') ||
            String(a.Title || '').toUpperCase().includes('ATMOS') ||
            String(a.DisplayTitle || '').toUpperCase().includes('ATMOS');
        return {
            index: a.Index,
            mpvAid: idx + 1,
            lang: a.Language || 'und',
            title,
            codec,
            profile: a.Profile || '',
            // Une piste dans un fichier à côté du film : pas dans son fichier d'origine.
            isExternal: !!a.IsExternal,
            channels: a.Channels || 2,
            isDefault: !!a.IsDefault,
            isAtmos,
            badge: isAtmos
                ? codec === 'TRUEHD'
                    ? 'TrueHD Atmos'
                    : 'Dolby Atmos'
                : codec === 'TRUEHD'
                ? 'TrueHD'
                : codec.includes('DTS')
                ? 'DTS-HD'
                : codec,
        };
    });

    // Subtitle tracks (embedded + external + Whisper AI detection)
    let embeddedSubCount = 0;
    const subtitleTracks = subStreams.map((s) => {
        const isExternal = !!s.IsExternal;
        const mpvSid = isExternal ? null : ++embeddedSubCount;
        const codec = String(s.Codec || 'srt').toLowerCase();
        let externalUrl = null;
        if (isExternal && baseUrl && item.Id && primarySource.Id) {
            // Un SRT externe est demandé en WebVTT : Jellyfin le convertit en UTF-8 en détectant son
            // encodage. Tel quel, un SRT en Windows-1252 (courant en français) cassait les accents.
            const want = codec === 'srt' || codec === 'subrip' ? 'vtt' : codec;
            externalUrl = `${baseUrl}/Videos/${item.Id}/${primarySource.Id}/Subtitles/${s.Index}/0/Stream.${want}?ApiKey=${encodeURIComponent(token)}`;
        }
        const rawTitle = s.DisplayTitle || s.Title || s.Language || `Sous-titres #${s.Index}`;
        const aiInfo = detectWhisperAiSubtitle(`${rawTitle} ${s.Title || ''} ${s.DisplayTitle || ''}`);

        return {
            index: s.Index,
            mpvSid,
            lang: s.Language || 'und',
            title: rawTitle,
            codec: codec.toUpperCase(),
            isDefault: !!s.IsDefault,
            isForced: !!s.IsForced,
            isExternal,
            externalUrl,
            isAiWhisper: aiInfo.isAiWhisper,
            isAiTranslated: aiInfo.isAiTranslated,
            aiBadge: aiInfo.aiBadge,
        };
    });

    // The format shown on the sheet is the film's main sound, not its first track: a FLAC 2.0
    // commentary listed first used to show « FLAC » on a TrueHD Atmos remux (pickMainAudio).
    const primaryAudio = pickMainAudio(audioTracks);
    const audioTag = primaryAudio ? mainAudioTag(primaryAudio) : '';
    const hasAiSubtitles = subtitleTracks.some((s) => s.isAiWhisper);
    const containerUpper = String(primarySource.Container || item.Container || 'mkv').toUpperCase();
    const iosDirectPlayable = ['MP4', 'M4V', 'MOV'].includes(containerUpper);
    const videoStreamIndex = videoStream.Index != null ? Number(videoStream.Index) : 0;

    return {
        mediaSourceId: primarySource.Id || item.Id,
        container: containerUpper,
        iosDirectPlayable,
        videoStreamIndex,
        size: primarySource.Size || 0,
        bitrate: primarySource.Bitrate || 0,
        isDolbyVision,
        dvProfile,
        dvStrippable,
        hasHdr10Plus,
        hdrType,
        resolution,
        videoCodec,
        bitDepth,
        // Ce qui dit si le fichier d'origine se lira une fois refait en MP4 sur l'iPhone (offlineRoute).
        videoProfile: videoStream.Profile || '',
        videoBitDepth: Number(videoStream.BitDepth) || 0,
        isInterlaced: !!videoStream.IsInterlaced,
        dvProfileNum: dvProfileNum != null ? Number(dvProfileNum) : null,
        dvBlCompat: videoStream.DvBlSignalCompatibilityId != null ? Number(videoStream.DvBlSignalCompatibilityId) : null,
        fps,
        audioTag,
        audioTracks,
        subtitleTracks,
        hasAiSubtitles,
    };
}

export function createJellyfinClient({
    id,
    name,
    url,
    token,
    userId,
    deviceId = 'kaona-video',
    fetchImpl,
    // La largeur des affiches demandées. Sur la box, une image bien plus grande que son cadre (600 px
    // pour une carte de 170) était réduite sans lissage par la carte graphique : bords crénelés.
    posterWidth = 600,
}) {
    const base = normalizeJellyfinUrl(url);
    const doFetch = answerWithin(fetchImpl);
    const quickFetch = answerWithin(fetchImpl, QUICK_ANSWER_MS);

    const authHeader = jellyfinAuthHeader(token, deviceId);

    // L'identifiant de lecture (PlaySessionId) du flux HLS en cours de chaque film. Rendu à Jellyfin à l'arrêt
    // (reportStop), il lui fait arrêter le ffmpeg de cette lecture et effacer ses segments tout de suite
    // (PlaystateController : KillTranscodingJobs(appareil, PlaySessionId, s => true)), sans attendre la minuterie
    // d'une minute après le dernier segment demandé.
    const hlsPlaySessions = new Map();
    const notePlaySession = (rawId, playSessionId) => {
        if (playSessionId) hlsPlaySessions.set(String(rawId), playSessionId);
        else hlsPlaySessions.delete(String(rawId));
    };

    async function apiGet(path, send = doFetch) {
        const res = await send(`${base}${path}`, {
            headers: {
                Accept: 'application/json',
                Authorization: authHeader,
            },
        });
        // Un autre hôte a répondu à sa place (redirection) : son refus, sa page ne disent rien de ce serveur.
        const other = answeredBy(base, res.url);
        if (!res.ok) throw other ? movedError(other) : jellyfinError(res.status, path.split('?')[0].replace(/[0-9a-f]{32}/gi, '…'));
        return other ? res.json().catch(() => { throw movedError(other); }) : res.json();
    }

    async function apiPost(path, body = null) {
        const res = await doFetch(`${base}${path}`, {
            method: 'POST',
            headers: {
                Accept: 'application/json',
                ...(body ? { 'Content-Type': 'application/json' } : {}),
                Authorization: authHeader,
            },
            body: body ? JSON.stringify(body) : undefined,
        });
        return res;
    }

    async function apiDelete(path) {
        const res = await doFetch(`${base}${path}`, {
            method: 'DELETE',
            headers: {
                Accept: 'application/json',
                Authorization: authHeader,
            },
        });
        return res;
    }

    function posterUrl(itemId, tag, maxWidth = 480) {
        // Sans étiquette d'image, Jellyfin n'a pas d'affiche : l'adresse donnerait une image cassée.
        if (!itemId || !tag) return '';
        const q = `?tag=${encodeURIComponent(tag)}&maxWidth=${maxWidth}&quality=90`;
        return `${base}/Items/${itemId}/Images/Primary${q}`;
    }

    // Le logo du titre (image détourée du nom), affiché à la place du titre écrit sur l'iPhone.
    // Pour un épisode, celui de la série.
    function logoUrl(item, maxWidth = 800) {
        if (!item) return '';
        if (item.ImageTags?.Logo) {
            return `${base}/Items/${item.Id}/Images/Logo?tag=${encodeURIComponent(item.ImageTags.Logo)}&maxWidth=${maxWidth}`;
        }
        if (item.ParentLogoItemId && item.ParentLogoImageTag) {
            return `${base}/Items/${item.ParentLogoItemId}/Images/Logo?tag=${encodeURIComponent(item.ParentLogoImageTag)}&maxWidth=${maxWidth}`;
        }
        return '';
    }

    function backdropUrl(item, maxWidth = 1600) {
        if (!item) return '';
        const isEpisode = item.Type === 'Episode';
        // Anti-spoiler: for an Episode, always prefer the parent Series backdrop over an episode frame capture
        if (isEpisode && item.ParentBackdropItemId && Array.isArray(item.ParentBackdropImageTags) && item.ParentBackdropImageTags.length > 0) {
            return `${base}/Items/${item.ParentBackdropItemId}/Images/Backdrop/0?tag=${encodeURIComponent(item.ParentBackdropImageTags[0])}&maxWidth=${maxWidth}&quality=85`;
        }
        if (isEpisode && item.SeriesId) {
            return `${base}/Items/${item.SeriesId}/Images/Backdrop/0?maxWidth=${maxWidth}&quality=85`;
        }
        if (Array.isArray(item.BackdropImageTags) && item.BackdropImageTags.length > 0) {
            return `${base}/Items/${item.Id}/Images/Backdrop/0?tag=${encodeURIComponent(item.BackdropImageTags[0])}&maxWidth=${maxWidth}&quality=85`;
        }
        if (item.ParentBackdropItemId && Array.isArray(item.ParentBackdropImageTags) && item.ParentBackdropImageTags.length > 0) {
            return `${base}/Items/${item.ParentBackdropItemId}/Images/Backdrop/0?tag=${encodeURIComponent(item.ParentBackdropImageTags[0])}&maxWidth=${maxWidth}&quality=85`;
        }
        return '';
    }

    function mapItem(item, { partial = false } = {}) {
        const media = inspectMediaStreams(item, base, token);
        const userData = item.UserData || {};
        const durationSec = ticksToSeconds(item.RunTimeTicks);
        const positionSec = ticksToSeconds(userData.PlaybackPositionTicks);
        const isEpisode = item.Type === 'Episode';

        // Anti-spoiler: for any Episode, posterUrl ALWAYS resolves to the main Series poster (2:3),
        // never to the 16:9 frame capture from the middle of the episode.
        const primaryId = isEpisode && item.SeriesId ? item.SeriesId : item.Id;
        const primaryTag = isEpisode && item.SeriesId
            ? item.SeriesPrimaryImageTag || ''
            : item.ImageTags?.Primary || item.SeriesPrimaryImageTag || '';
        const episodeThumbUrl =
            isEpisode && item.ImageTags?.Primary
                ? posterUrl(item.Id, item.ImageTags.Primary, 420)
                : '';

        const subtitle = isEpisode
            ? `${item.SeriesName || ''} · S${String(item.ParentIndexNumber ?? 1).padStart(2, '0')}E${String(item.IndexNumber || 1).padStart(2, '0')}`
            : item.ProductionYear
            ? String(item.ProductionYear)
            : '';

        const chapters = Array.isArray(item.Chapters)
            ? item.Chapters.map((c, idx) => ({
                  index: idx,
                  name: c.Name || `Chapitre ${idx + 1}`,
                  startSec: ticksToSeconds(c.StartPositionTicks),
              }))
            : [];

        // RemoteTrailers
        const remoteTrailers = Array.isArray(item.RemoteTrailers)
            ? item.RemoteTrailers.map((rt) => parseTrailerUrl(rt.Url, rt.Name || `${item.Name || 'Film'} — Bande-annonce`)).filter(Boolean)
            : [];

        // Trickplay (Intel Arc A380)
        const trickplay = parseTrickplayManifest(item, media.mediaSourceId);

        // Directors & Cast
        const people = Array.isArray(item.People) ? item.People : [];
        const directors = people.filter((p) => p.Type === 'Director').map((p) => p.Name);
        // Les acteurs (l'écran de pause du lecteur : « Avec … »).
        const cast = people.filter((p) => p.Type === 'Actor' || p.Type === 'GuestStar').slice(0, 10).map((p) => p.Name);
        // Les compositeurs (Kaona Player : « La bande originale » de la fiche, cross.js).
        const composers = people.filter((p) => p.Type === 'Composer').map((p) => p.Name);
        const genres = Array.isArray(item.Genres) ? item.Genres : [];
        const tags = Array.isArray(item.Tags) ? item.Tags : [];
        const tmdbId = item.ProviderIds?.Tmdb ? Number(item.ProviderIds.Tmdb) : null;

        // Un animé : de l'animation produite au Japon (pays de TMDB), ou marquée « anime ». Pas une piste
        // audio japonaise : les Blu-ray de Pixar ou Disney en ont souvent une.
        const locations = Array.isArray(item.ProductionLocations) ? item.ProductionLocations : [];
        const isAnime =
            genres.some((g) => /anim|japanimation/i.test(g)) &&
            (locations.some((l) => /japan|japon/i.test(l)) ||
                tags.some((t) => /^anime$/i.test(t.trim())) ||
                genres.some((g) => /^(anime|animé|japanimation)$/i.test(g.trim())));

        return {
            id: `jf:${id}:${item.Id}`,
            rawId: item.Id,
            serverId: id,
            serverName: name,
            sourceKind: 'jellyfin',
            type: item.Type || 'Movie',
            title: item.Name || 'Sans titre',
            originalTitle: item.OriginalTitle || '',
            // Avec le titre original : dit si le logo « français » du titre est à croire (src/app/title-logo.js).
            productionLocations: locations,
            subtitle,
            seriesId: item.SeriesId || null,
            seriesName: item.SeriesName || '',
            seasonId: item.SeasonId || null,
            seasonNumber: item.ParentIndexNumber || null,
            episodeNumber: item.IndexNumber || null,
            // L'épisode suivant (episode-nav.js) : le dernier numéro d'un fichier qui en contient plusieurs, la saison
            // des épisodes spéciaux (0), et une fiche sans fichier (l'épisode n'est pas sur le serveur).
            episodeNumberEnd: item.IndexNumberEnd || null,
            special: isEpisode && item.ParentIndexNumber === 0,
            missing: item.LocationType === 'Virtual',
            year: item.ProductionYear || null,
            overview: item.Overview || '',
            communityRating: item.CommunityRating ? Number(item.CommunityRating).toFixed(1) : null,
            officialRating: item.OfficialRating || '',
            genres,
            directors,
            cast,
            composers,
            tags,
            tmdbId,
            imdbId: item.ProviderIds?.Imdb || '',
            isAnime,
            durationSec,
            positionSec,
            playedPercentage:
                userData.PlayedPercentage || (durationSec > 0 ? Math.min(100, (positionSec / durationSec) * 100) : 0),
            watched: !!userData.Played,
            // Pour l'export des films vus (format d'import de Letterboxd).
            lastPlayedAt: userData.LastPlayedDate || '',
            // Le tri « Ajoutés récemment » du catalogue.
            dateAdded: item.DateCreated || '',
            favorite: !!userData.IsFavorite,
            posterUrl: posterUrl(primaryId, primaryTag, posterWidth),
            episodeThumbUrl,
            backdropUrl: backdropUrl(item, 1920),
            logoUrl: logoUrl(item),
            chapters,
            remoteTrailers,
            primaryTrailer: remoteTrailers[0] || null,
            localTrailerCount: Number(item.LocalTrailerCount) || 0,
            trickplay,
            ...media,
            // Un titre du catalogue (CATALOG_FIELDS) : sans acteurs, chapitres ni aperçus de la barre.
            ...(partial ? { partial: true } : {}),
        };
    }

    // Des titres sans leurs flux (cross.js) : de quoi les reconnaître et montrer leur affiche, rien de plus.
    async function lightItems(query, { people = false, limit = 20 } = {}) {
        const params = new URLSearchParams({
            Recursive: 'true',
            IncludeItemTypes: 'Movie,Series,Video,MusicVideo',
            Fields: `Genres,ProductionYear,OriginalTitle${people ? ',People' : ''}`,
            EnableImageTypes: 'Primary',
            Limit: String(limit),
            ...query,
        });
        const data = await apiGet(`/Users/${userId}/Items?${params.toString()}`);
        return (data.Items || []).map((it) => ({
            serverId: id,
            rawId: it.Id,
            type: it.Type || 'Movie',
            title: it.Name || '',
            originalTitle: it.OriginalTitle || '',
            year: it.ProductionYear || 0,
            genres: Array.isArray(it.Genres) ? it.Genres : [],
            people: (Array.isArray(it.People) ? it.People : []).map((p) => ({ name: p.Name || '', type: p.Type || '', role: p.Role || '' })),
            posterUrl: posterUrl(it.Id, it.ImageTags?.Primary, 400),
        }));
    }

    const ITEM_FIELDS =
        'Overview,MediaSources,MediaStreams,Chapters,Genres,ProductionYear,CommunityRating,OfficialRating,OriginalTitle,ParentId,RemoteTrailers,LocalTrailerCount,Trickplay,People,Studios,Tags,ProviderIds,ProductionLocations,DateCreated';

    return {
        id,
        name,
        url: base,
        userId,
        token,

        /** Ce compte administre-t-il le serveur ? (lu une fois : « Lire sur la TV » en dépend) */
        async isAdmin() {
            const me = await apiGet('/Users/Me');
            return !!me?.Policy?.IsAdministrator;
        },

        /** Le serveur laisse-t-il ce compte télécharger ? (download-right.js) */
        async canDownload() {
            const me = await apiGet('/Users/Me');
            return me?.Policy?.EnableContentDownloading !== false;
        },

        /** Video libraries (Views) on this Jellyfin server */
        async getVideoLibraries() {
            const data = await apiGet(`/Users/${userId}/Views`);
            const items = Array.isArray(data.Items) ? data.Items : [];
            return items
                .filter((v) => {
                    const ct = String(v.CollectionType || '').toLowerCase();
                    return !['music', 'books', 'photos', 'playlists'].includes(ct);
                })
                .map((v) => ({
                    id: v.Id,
                    name: v.Name,
                    collectionType: String(v.CollectionType || 'movies').toLowerCase(),
                    posterUrl: posterUrl(v.Id, v.ImageTags?.Primary, 400),
                }));
        },

        /** Continue watching / En cours */
        async getResumeItems(limit = 16) {
            const data = await apiGet(
                `/Users/${userId}/Items/Resume?Limit=${limit}&Recursive=true&Fields=${ITEM_FIELDS}&MediaTypes=Video&EnableImageTypes=Primary,Backdrop,Thumb,Logo`
            );
            return (data.Items || []).map(mapItem);
        },

        /** Next Up episodes (`/Shows/NextUp`) */
        async getNextUpItems(limit = 16) {
            const data = await apiGet(
                `/Shows/NextUp?UserId=${encodeURIComponent(userId)}&Limit=${limit}&Fields=${ITEM_FIELDS}&EnableImageTypes=Primary,Backdrop,Thumb,Logo`
            );
            return (data.Items || []).map(mapItem);
        },

        /** Recently added items */
        async getLatestItems({ parentId = '', limit = 24 } = {}) {
            const p = parentId ? `&ParentId=${encodeURIComponent(parentId)}` : '';
            const items = await apiGet(
                `/Users/${userId}/Items/Latest?Limit=${limit}${p}&Fields=${ITEM_FIELDS}&IncludeItemTypes=Movie,Series,Video&EnableImageTypes=Primary,Backdrop,Logo`
            );
            return (Array.isArray(items) ? items : []).map(mapItem);
        },

        /** Browse a library or filter by Movie / Series / Favorites */
        async getItems({
            parentId = '',
            includeItemTypes = 'Movie,Series,Video',
            sortBy = 'SortName',
            sortOrder = 'Ascending',
            searchTerm = '',
            filters = '',
            genres = '',
            years = '',
            limit = 150,
        } = {}) {
            const params = new URLSearchParams({
                Recursive: 'true',
                Fields: ITEM_FIELDS,
                IncludeItemTypes: includeItemTypes,
                SortBy: sortBy,
                SortOrder: sortOrder,
                Limit: String(limit),
                EnableImageTypes: 'Primary,Backdrop,Logo',
            });
            if (parentId) params.set('ParentId', parentId);
            if (searchTerm) params.set('SearchTerm', searchTerm);
            if (filters) params.set('Filters', filters);
            if (genres) params.set('Genres', genres);
            // Des années (« 1990,1991,… ») : la recherche par décennie.
            if (years) params.set('Years', years);

            const data = await apiGet(`/Users/${userId}/Items?${params.toString()}`);
            return (data.Items || []).map(mapItem);
        },

        /**
         * Tout le catalogue d'une liste (Films, Séries, Animés, une bibliothèque), sans limite : des pages de
         * CATALOG_PAGE titres, plusieurs à la fois, avec les seuls champs de CATALOG_FIELDS. Les titres reviennent
         * dans l'ordre de `sortBy`, marqués `partial`. `onFirstPage(items)` reçoit la première page dès qu'elle
         * arrive (la grille peut se dessiner avant la suite).
         */
        async getCatalog({
            parentId = '',
            includeItemTypes = 'Movie,Series',
            sortBy = 'SortName',
            sortOrder = 'Ascending',
            genres = '',
            filters = '',
            pageSize = CATALOG_PAGE,
            parallel = CATALOG_PARALLEL,
            onFirstPage = null,
        } = {}) {
            const page = async (start) => {
                const params = new URLSearchParams({
                    Recursive: 'true',
                    Fields: CATALOG_FIELDS,
                    IncludeItemTypes: includeItemTypes,
                    SortBy: sortBy,
                    SortOrder: sortOrder,
                    StartIndex: String(start),
                    Limit: String(pageSize),
                    EnableImageTypes: 'Primary,Backdrop,Logo',
                    EnableTotalRecordCount: 'true',
                });
                if (parentId) params.set('ParentId', parentId);
                if (genres) params.set('Genres', genres);
                if (filters) params.set('Filters', filters);
                return apiGet(`/Users/${userId}/Items?${params.toString()}`);
            };
            const first = await page(0);
            const firstItems = (first.Items || []).map((it) => mapItem(it, { partial: true }));
            if (typeof onFirstPage === 'function') {
                try {
                    onFirstPage(firstItems);
                } catch {
                    /* la page a changé */
                }
            }
            const starts = catalogStarts(first.TotalRecordCount, pageSize, (first.Items || []).length);
            const rest = new Array(starts.length);
            let next = 0;
            const worker = async () => {
                while (next < starts.length) {
                    const k = next++;
                    rest[k] = ((await page(starts[k])).Items || []).map((it) => mapItem(it, { partial: true }));
                }
            };
            await Promise.all(Array.from({ length: Math.min(Math.max(1, parallel), starts.length) }, worker));
            return firstItems.concat(...rest);
        },

        /**
         * Les logos que TMDB a pour un film ou une série, avec leur langue : [{ url, language, rating, votes }].
         * Jellyfin les demande à TMDB (RemoteImages, toutes langues) ; l'image elle-même reste chez TMDB.
         */
        async getRemoteLogos(rawId) {
            const data = await apiGet(`/Items/${encodeURIComponent(rawId)}/RemoteImages?type=Logo&includeAllLanguages=true&limit=60`);
            return (Array.isArray(data?.Images) ? data.Images : [])
                .filter((i) => i && i.Url && (!i.Type || i.Type === 'Logo'))
                .map((i) => ({ url: String(i.Url), language: String(i.Language || ''), rating: Number(i.CommunityRating) || 0, votes: Number(i.VoteCount) || 0 }));
        },

        /**
         * Les affiches que TMDB a pour un film ou une série, avec leur langue (même forme que getRemoteLogos) : la
         * jaquette au titre en français ou en anglais (src/app/poster-lang.js). Seulement TMDB : ses affiches
         * disent leur langue ; la limite est large, Jellyfin met d'abord celles de la langue de la bibliothèque.
         */
        async getRemotePosters(rawId) {
            const data = await apiGet(`/Items/${encodeURIComponent(rawId)}/RemoteImages?type=Primary&providerName=TheMovieDb&includeAllLanguages=true&limit=200`);
            return (Array.isArray(data?.Images) ? data.Images : [])
                .filter((i) => i && i.Url && (!i.Type || i.Type === 'Primary'))
                .map((i) => ({ url: String(i.Url), language: String(i.Language || ''), rating: Number(i.CommunityRating) || 0, votes: Number(i.VoteCount) || 0 }));
        },

        /** L'écran de veille de la box : films et séries au hasard, avec leur fond (et leur logo s'il existe). */
        async getScreensaverItems(limit = 80) {
            const params = new URLSearchParams({
                Recursive: 'true',
                IncludeItemTypes: 'Movie,Series',
                SortBy: 'Random',
                Limit: String(limit),
                Fields: 'ProductionYear,OriginalTitle,ProductionLocations',
                ImageTypes: 'Backdrop',
                EnableImageTypes: 'Backdrop,Logo',
            });
            const data = await apiGet(`/Users/${userId}/Items?${params.toString()}`);
            return (data.Items || [])
                .filter((it) => Array.isArray(it.BackdropImageTags) && it.BackdropImageTags.length > 0)
                .map((it) => ({
                    rawId: it.Id,
                    type: it.Type || 'Movie',
                    title: it.Name || '',
                    originalTitle: it.OriginalTitle || '',
                    productionLocations: Array.isArray(it.ProductionLocations) ? it.ProductionLocations : [],
                    year: it.ProductionYear || 0,
                    backdrop: `${base}/Items/${it.Id}/Images/Backdrop/0?tag=${encodeURIComponent(it.BackdropImageTags[0])}&maxWidth=3840&quality=96`,
                    logo: it.ImageTags?.Logo
                        ? `${base}/Items/${it.Id}/Images/Logo?tag=${encodeURIComponent(it.ImageTags.Logo)}&maxWidth=1600`
                        : '',
                }));
        },

        /**
         * Anti-spoiler Search: searches Films (`Movie`) and Séries (`Series`) only — never individual
         * `Episode` items whose thumbnail stills or synopses could spoil the plot.
         */
        async search(searchTerm = '', limit = 48) {
            const q = String(searchTerm || '').trim();
            if (!q) return [];
            return this.getItems({
                searchTerm: q,
                includeItemTypes: 'Movie,Series',
                limit,
            });
        },

        /**
         * Kaona Player, recommandations croisées (cross.js) : ce que le serveur a autour d'un nom, celui
         * d'un artiste de la musique. Deux listes légères, sans adresse de flux ni clé : `credited`, les
         * titres où une personne de ce nom est créditée (avec leur distribution), et `named`, ceux que la
         * recherche par titre rend. `sameName(nom)` dit si une personne du serveur est bien cet artiste.
         */
        async findAbout(name, { sameName = (other) => other === name, limit = 20 } = {}) {
            const q = String(name || '').trim();
            if (!q) return { credited: [], named: [] };
            const persons = await apiGet(`/Persons?${new URLSearchParams({ SearchTerm: q, Limit: '12', UserId: userId })}`);
            const ids = (persons.Items || []).filter((p) => p && p.Id && sameName(p.Name || '')).map((p) => p.Id).slice(0, 3);
            const [credited, named] = await Promise.all([
                ids.length ? lightItems({ PersonIds: ids.join(','), SortBy: 'ProductionYear,SortName', SortOrder: 'Descending' }, { people: true, limit }) : [],
                lightItems({ SearchTerm: q }, { limit }),
            ]);
            return { credited, named };
        },

        /** Les films et séries dont le titre contient ces mots, en version légère (cross.js : le film d'une bande originale). */
        async findByTitle(title, { limit = 12 } = {}) {
            const q = String(title || '').trim();
            return q ? lightItems({ SearchTerm: q, IncludeItemTypes: 'Movie,Series' }, { limit }) : [];
        },

        /** Full details for a single Movie / Series / Episode */
        async getItemDetails(rawId) {
            const item = await apiGet(`/Users/${userId}/Items/${encodeURIComponent(rawId)}`);
            return mapItem(item);
        },

        /** Trailers (RemoteTrailers + LocalTrailers if any) */
        async getItemTrailers(item) {
            const trailers = [...(item.remoteTrailers || [])];
            if (item.localTrailerCount > 0 && item.rawId) {
                try {
                    const locals = await apiGet(`/Users/${userId}/Items/${encodeURIComponent(item.rawId)}/LocalTrailers`);
                    if (Array.isArray(locals)) {
                        for (const lt of locals) {
                            const msId = lt.MediaSources?.[0]?.Id || lt.Id;
                            const ext = lt.Container || 'mp4';
                            trailers.unshift({
                                name: lt.Name || `${item.title} — Bande-annonce locale`,
                                url: this.directPlayUrl(lt.Id, msId, ext),
                                embedUrl: null,
                                isDirectVideo: true,
                            });
                        }
                    }
                } catch { /* ignore */ }
            }
            return trailers;
        },

        /**
         * Skippable segments (intro, credits, recap, preview) from Jellyfin's `/MediaSegments/{id}`,
         * which Intro Skipper 12.x fills (its « UpdateMediaSegments » setting); else chapter names.
         */
        async getIntroSegments(rawId, fallbackChapters = []) {
            const mediaSegments = await apiGet(`/MediaSegments/${encodeURIComponent(rawId)}`).catch(() => null);
            return parseIntroSegments({
                mediaSegments,
                chapters: fallbackChapters,
            });
        },

        /**
         * How Jellyfin serves the item this device plays (its session): Direct Play, Direct Stream
         * or transcoding, and the reasons it gives. null when it has no such session.
         */
        // --- Lire sur un autre écran (Jellyfin le relaie) ---------------------------------------

        // Cet appareil se déclare pilotable : Jellyfin peut lui envoyer « Lire » (la box, src/app/cast.js).
        async reportRemoteCapabilities() {
            const res = await apiPost('/Sessions/Capabilities/Full', {
                PlayableMediaTypes: ['Video'],
                SupportedCommands: ['DisplayMessage', 'SetAudioStreamIndex', 'SetSubtitleStreamIndex'],
                SupportsMediaControl: true,
                SupportsPersistentIdentifier: true,
            });
            if (!res.ok) throw new Error(`Jellyfin HTTP ${res.status} (capacités)`);
        },

        // Le canal par lequel Jellyfin envoie ses ordres (Play, Playstate…).
        remoteSocketUrl() {
            return `${base.replace(/^http/i, 'ws')}/socket?ApiKey=${encodeURIComponent(token)}&deviceId=${encodeURIComponent(deviceId)}`;
        },

        // Les écrans Kaona Video pilotables de ce compte, sauf celui-ci (la box du salon).
        async getRemoteTargets() {
            const list = await apiGet(`/Sessions?controllableByUserId=${encodeURIComponent(userId)}`, quickFetch);
            return (Array.isArray(list) ? list : [])
                // La box seulement : le téléphone et le PC sont pilotables aussi (pour arrêter une lecture
                // reprise ailleurs), mais « Lire sur la TV » ne doit jamais les viser.
                .filter((s) => s.DeviceId !== deviceId && s.SupportsRemoteControl && isKaonaClient(s.Client) && /^Kaona TV/i.test(s.DeviceName || ''))
                .map((s) => ({ sessionId: s.Id, deviceId: s.DeviceId, name: s.DeviceName || 'Kaona TV', busy: !!s.NowPlayingItem }));
        },

        // --- Télécommande : piloter la box depuis le téléphone ou le PC ------------------------------

        // Les écrans Kaona Video pilotables (sauf celui-ci), avec ce qu'ils lisent et où ils en sont.
        async getRemoteSessions() {
            const list = await apiGet(`/Sessions?controllableByUserId=${encodeURIComponent(userId)}`, quickFetch);
            return (Array.isArray(list) ? list : [])
                .filter((s) => s.DeviceId !== deviceId && s.SupportsRemoteControl && isKaonaClient(s.Client))
                .map((s) => {
                    const it = s.NowPlayingItem || null;
                    const ps = s.PlayState || {};
                    return {
                        sessionId: s.Id,
                        name: s.DeviceName || 'Kaona TV',
                        item: it
                            ? {
                                  rawId: it.Id,
                                  title: it.Name || '',
                                  seriesName: it.SeriesName || '',
                                  season: it.ParentIndexNumber || null,
                                  episode: it.IndexNumber || null,
                                  durationSec: ticksToSeconds(it.RunTimeTicks),
                                  backdropUrl: backdropUrl(it, 1280),
                              }
                            : null,
                        positionSec: ticksToSeconds(ps.PositionTicks),
                        paused: !!ps.IsPaused,
                        audioIndex: ps.AudioStreamIndex ?? null,
                        subtitleIndex: ps.SubtitleStreamIndex ?? null,
                    };
                });
        },

        // Ce que lit le même compte sur ses autres appareils Kaona (box, téléphone, PC), pilotable ou
        // non : la barre du bas de chaque appareil le montre, et peut le reprendre ici.
        async getPlayingElsewhere() {
            const norm = (v) => String(v || '').replace(/-/g, '').toLowerCase();
            const me = norm(userId);
            const list = await apiGet('/Sessions?activeWithinSeconds=300', quickFetch);
            return (Array.isArray(list) ? list : [])
                .filter((s) => s.DeviceId !== deviceId && s.NowPlayingItem && isKaonaClient(s.Client) && norm(s.UserId) === me)
                .map((s) => {
                    const it = s.NowPlayingItem;
                    const ps = s.PlayState || {};
                    return {
                        sessionId: s.Id,
                        name: s.DeviceName || 'Kaona',
                        controllable: !!s.SupportsRemoteControl,
                        item: {
                            rawId: it.Id,
                            type: it.Type || '',
                            title: it.Name || '',
                            seriesName: it.SeriesName || '',
                            season: it.ParentIndexNumber || null,
                            episode: it.IndexNumber || null,
                            durationSec: ticksToSeconds(it.RunTimeTicks),
                            backdropUrl: backdropUrl(it, 1280),
                        },
                        positionSec: ticksToSeconds(ps.PositionTicks),
                        paused: !!ps.IsPaused,
                    };
                });
        },

        // Pause, Unpause, PlayPause, Stop, Seek (à la position donnée).
        async sendPlaystate(sessionId, command, seekSec = null) {
            const q = seekSec == null ? '' : `?seekPositionTicks=${secondsToTicks(seekSec)}`;
            const res = await apiPost(`/Sessions/${encodeURIComponent(sessionId)}/Playing/${command}${q}`, {});
            if (!res.ok) throw new Error(`Jellyfin HTTP ${res.status}`);
        },

        // SetAudioStreamIndex, SetSubtitleStreamIndex (-1 : sans sous-titres)…
        async sendSessionCommand(sessionId, name, args = {}) {
            const res = await apiPost(`/Sessions/${encodeURIComponent(sessionId)}/Command`, { Name: name, Arguments: args });
            if (!res.ok) throw new Error(`Jellyfin HTTP ${res.status}`);
        },

        // Lance un film sur un autre écran, à la position donnée.
        async playOnSession(sessionId, rawId, startSec = 0) {
            const q = `playCommand=PlayNow&itemIds=${encodeURIComponent(rawId)}&startPositionTicks=${secondsToTicks(startSec)}`;
            const res = await apiPost(`/Sessions/${encodeURIComponent(sessionId)}/Playing?${q}`);
            if (!res.ok) throw new Error(`Jellyfin HTTP ${res.status} (lecture à distance)`);
        },

        /**
         * Le débit jusqu'au serveur (Réglages, « Débit jusqu'au lecteur réseau », Lucas, 9 nov.) : le temps de réponse (le
         * meilleur de 3 allers-retours) puis des données aléatoires de Jellyfin (/Playback/BitrateTest, 64 Mo au
         * plus), lues pendant 8 s au plus. Par le fetch de la page : celui du greffon HTTP de Tauri passe par l'IPC,
         * plus lent que le réseau. Le débit compte à partir du premier paquet. `onProgress(part, mbps)`.
         */
        async speedTest({ maxBytes = 64000000, maxSeconds = 8, onProgress = null, pingCount = 3 } = {}) {
            const pageFetch = typeof fetch === 'function' ? (...a) => fetch(...a) : doFetch;
            const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
            const pings = [];
            // `pingCount: 0` : la mesure courte de la qualité automatique, sans les allers-retours.
            for (let i = 0; i < pingCount; i++) {
                const t = now();
                const r = await pageFetch(`${base}/System/Ping?k=${Date.now()}-${i}`, { cache: 'no-store' }).catch(() => null);
                if (r && r.ok) {
                    await r.text().catch(() => '');
                    pings.push(now() - t);
                }
            }
            const url = `${base}/Playback/BitrateTest?size=${Math.round(maxBytes)}&ApiKey=${encodeURIComponent(String(token))}`;
            const asked = now();
            let res = await pageFetch(url, { cache: 'no-store' }).catch(() => null);
            if (!res || !res.ok) res = await doFetch(`${base}/Playback/BitrateTest?size=${Math.round(maxBytes)}`, { headers: { Authorization: authHeader } });
            if (!res.ok) throw jellyfinError(res.status, '/Playback/BitrateTest');
            const total = Number(res.headers.get('Content-Length')) || maxBytes;
            let got = 0;
            let first = 0;
            let t1 = 0;
            let mbps = 0;
            const reader = res.body && typeof res.body.getReader === 'function' ? res.body.getReader() : null;
            if (reader) {
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    const t = now();
                    if (!t1) {
                        t1 = t;
                        first = value.byteLength;
                    }
                    got += value.byteLength;
                    const secs = (t - t1) / 1000;
                    if (secs > 0.05) mbps = ((got - first) * 8) / secs / 1e6;
                    if (onProgress) onProgress(Math.min(1, got / total), mbps);
                    if (secs > maxSeconds) {
                        reader.cancel().catch(() => {});
                        break;
                    }
                }
                // Tout est arrivé d'un bloc (une petite mesure, un relais qui livre en une fois) : rien à
                // chronométrer depuis le premier paquet. Le temps depuis la demande, attente comprise : un
                // débit sous-estimé plutôt que nul.
                if (!(mbps > 0) && got > 0) mbps = (got * 8) / Math.max(0.001, (now() - asked) / 1000) / 1e6;
            } else {
                const t0 = now();
                got = (await res.arrayBuffer()).byteLength;
                mbps = (got * 8) / Math.max(0.001, (now() - t0) / 1000) / 1e6;
            }
            return { mbps: Math.round(mbps * 10) / 10, pingMs: pings.length ? Math.round(Math.min(...pings)) : null, bytes: got };
        },

        async getSessionPlayback(rawId) {
            const sessions = await apiGet(`/Sessions?deviceId=${encodeURIComponent(deviceId)}`).catch(() => []);
            const s = (Array.isArray(sessions) ? sessions : []).find((x) => x.NowPlayingItem && String(x.NowPlayingItem.Id) === String(rawId));
            if (!s) return null;
            const t = s.TranscodingInfo || null;
            const reasons = t ? (Array.isArray(t.TranscodeReasons) ? t.TranscodeReasons : String(t.TranscodeReasons || '').split(',')) : [];
            return { method: String((s.PlayState && s.PlayState.PlayMethod) || ''), reasons: reasons.map((r) => String(r).trim()).filter(Boolean) };
        },

        /**
         * Computes the Trickplay thumbnail sprite sheet & crop for a given hover position in seconds.
         */
        getTrickplayCue(item, hoverSeconds) {
            if (!item?.trickplay) return null;
            return computeTrickplayCue(item.trickplay, base, item.rawId, token, hoverSeconds);
        },

        /** Toggle Favorite state on Jellyfin */
        async setFavorite(rawId, fav) {
            const path = `/Users/${encodeURIComponent(userId)}/FavoriteItems/${encodeURIComponent(rawId)}`;
            if (fav) await apiPost(path);
            else await apiDelete(path);
        },

        /** Vu / non vu sur Jellyfin (une série : tous ses épisodes). Route de Jellyfin 10.9 et suivants, sinon l'ancienne. */
        async setPlayed(rawId, played) {
            const send = (path) => (played ? apiPost(path) : apiDelete(path));
            let res = await send(`/UserPlayedItems/${encodeURIComponent(rawId)}?userId=${encodeURIComponent(userId)}`);
            if (res.status === 404) res = await send(`/Users/${encodeURIComponent(userId)}/PlayedItems/${encodeURIComponent(rawId)}`);
            if (!res.ok) throw new Error(`Jellyfin HTTP ${res.status} (vu)`);
        },

        /** Seasons of a TV Series */
        async getSeasons(seriesRawId) {
            const data = await apiGet(
                `/Shows/${encodeURIComponent(seriesRawId)}/Seasons?UserId=${encodeURIComponent(userId)}&Fields=Overview`
            );
            return (data.Items || []).map((s) => ({
                id: s.Id,
                name: s.Name || `Saison ${s.IndexNumber || 1}`,
                seasonNumber: s.IndexNumber || 1,
                special: s.IndexNumber === 0,
                episodeCount: s.ChildCount || 0,
                posterUrl: posterUrl(s.Id, s.ImageTags?.Primary, 360),
            }));
        },

        /** Episodes of a Season */
        // Le format d'une série (Dolby Vision, 4K, Atmos…), d'après son premier épisode : une série n'a pas
        // de flux à elle. Pour les logos de sa jaquette (src/app/logos.js).
        async getSeriesFormat(seriesRawId) {
            const data = await apiGet(
                `/Shows/${encodeURIComponent(seriesRawId)}/Episodes?UserId=${encodeURIComponent(userId)}&Limit=1&Fields=MediaSources,MediaStreams`
            );
            const ep = (data.Items || []).map(mapItem)[0];
            return ep ? { dvProfile: ep.dvProfile, hdrType: ep.hdrType, resolution: ep.resolution, audioTag: ep.audioTag } : null;
        },

        async getEpisodes(seriesRawId, seasonId = '') {
            const seasonParam = seasonId ? `&SeasonId=${encodeURIComponent(seasonId)}` : '';
            const data = await apiGet(
                `/Shows/${encodeURIComponent(seriesRawId)}/Episodes?UserId=${encodeURIComponent(userId)}${seasonParam}&Fields=${ITEM_FIELDS}`
            );
            return (data.Items || []).map(mapItem);
        },

        /**
         * 100% Direct Play URL (zero transcoding): streams the original MKV/MP4 container
         * with all Dolby Vision RPU metadata, HDR10 base layers, and TrueHD/Atmos audio intact.
         */
        directPlayUrl(rawId, mediaSourceId = '', container = 'mkv') {
            const ext = String(container || 'mkv').toLowerCase();
            const ms = mediaSourceId || rawId;
            return `${base}/Videos/${encodeURIComponent(rawId)}/stream.${ext}?static=true&MediaSourceId=${encodeURIComponent(ms)}&ApiKey=${encodeURIComponent(token)}`;
        },

        /**
         * Direct Stream HLS / fMP4 URL without video re-encoding (`/Videos/{id}/master.m3u8?VideoCodec=hevc,h264&VideoStreamIndex=...&SegmentContainer=mp4&MinSegments=1&BreakOnNonKeyFrames=true`).
         * Remuxes HEVC Dolby Vision (Profiles 5 & 8) and HDR10 `.mkv` files into fragmented `fMP4` on the fly
         * so Apple's native `AVPlayer` / `<video>` decodes Dolby Vision in hardware on iPhone Super Retina XDR.
         */
        directStreamHlsUrl(itemOrRawId, optionsOrMediaSourceId = {}, maybeOptions = {}) {
            const isObj = typeof itemOrRawId === 'object' && itemOrRawId !== null;
            const rawId = isObj ? itemOrRawId.rawId || itemOrRawId.Id || itemOrRawId.id : itemOrRawId;
            const opts =
                typeof optionsOrMediaSourceId === 'string'
                    ? { mediaSourceId: optionsOrMediaSourceId, ...maybeOptions }
                    : optionsOrMediaSourceId || {};
            const mediaSourceId =
                opts.mediaSourceId ||
                (isObj ? itemOrRawId.mediaSourceId || itemOrRawId.MediaSources?.[0]?.Id : '') ||
                rawId;
            const videoStreamIndex =
                opts.videoStreamIndex != null
                    ? opts.videoStreamIndex
                    : isObj && itemOrRawId.videoStreamIndex != null
                    ? itemOrRawId.videoStreamIndex
                    : 0;

            const playSessionId = newPlaySessionId();
            notePlaySession(rawId, playSessionId);
            return buildDirectStreamHlsUrl({
                baseUrl: base,
                rawId,
                mediaSourceId,
                token,
                deviceId,
                playSessionId,
                videoStreamIndex,
                audioStreamIndex: opts.audioStreamIndex ?? null,
                subtitleStreamIndex: opts.subtitleStreamIndex ?? null,
                quality: opts.quality || 'original',
                maxBitrate: opts.maxBitrate ?? null,
                maxWidth: opts.maxWidth ?? null,
                maxHeight: opts.maxHeight ?? null,
                audioCodecs: opts.audioCodecs ?? null,
                videoCodecs: opts.videoCodecs ?? null,
            });
        },

        /**
         * Resolves the iOS stream descriptor (URL + PlayMethod + QualityProfile):
         * - Direct Play (`.mp4?static=true`) when source container is `.mp4` / `.m4v` / `.mov` and quality is `'original'`
         * - Direct Stream HLS fMP4 (`/master.m3u8?...SegmentContainer=mp4...`) when source container is `.mkv` (0% video transcoding)
         * - HLS fMP4 with `MaxStreamingBitrate` when a mobile bitrate preset (`1080p-20m`, `1080p-8m`, `720p-4m`) is selected
         */
        resolveIosStream(itemOrRawId, mediaSourceIdOrOpts = '', containerArg = '', extraOpts = {}, forPlayback = true) {
            const isObj = typeof itemOrRawId === 'object' && itemOrRawId !== null;
            const rawId = isObj ? itemOrRawId.rawId || itemOrRawId.Id || itemOrRawId.id : itemOrRawId;
            let opts = {};
            if (typeof mediaSourceIdOrOpts === 'object' && mediaSourceIdOrOpts !== null) {
                opts = mediaSourceIdOrOpts;
            } else {
                opts = {
                    mediaSourceId: mediaSourceIdOrOpts,
                    container: containerArg,
                    ...(extraOpts || {}),
                };
            }
            const mediaSourceId =
                opts.mediaSourceId ||
                (isObj ? itemOrRawId.mediaSourceId || itemOrRawId.MediaSources?.[0]?.Id : '') ||
                rawId;
            const container =
                opts.container ||
                (isObj ? itemOrRawId.container || itemOrRawId.Container || itemOrRawId.MediaSources?.[0]?.Container : '') ||
                'mkv';
            const videoStreamIndex =
                opts.videoStreamIndex != null
                    ? opts.videoStreamIndex
                    : isObj && itemOrRawId.videoStreamIndex != null
                    ? itemOrRawId.videoStreamIndex
                    : 0;

            const stream = resolveIosPlaybackStream({
                baseUrl: base,
                rawId,
                mediaSourceId,
                container,
                token,
                deviceId,
                videoStreamIndex,
                audioStreamIndex: opts.audioStreamIndex ?? null,
                subtitleStreamIndex: opts.subtitleStreamIndex ?? null,
                quality: opts.quality || 'original',
                maxBitrate: opts.maxBitrate ?? null,
            });
            // Chaque adresse HLS porte un identifiant de lecture neuf (voir buildDirectStreamHlsUrl) ; celui de
            // la lecture est gardé pour reportStop.
            if (forPlayback) notePlaySession(rawId, stream.playSessionId);
            return stream;
        },

        /**
         * Returns the optimal iOS / Super Retina XDR playback URL string (Direct Play for `.mp4`, Direct Stream fMP4 for `.mkv`).
         */
        iosStreamUrl(itemOrRawId, mediaSourceIdOrOpts = '', containerArg = '', extraOpts = {}) {
            // Une adresse sans lecture (téléchargement) : la lecture en cours de ce film garde son identifiant.
            return this.resolveIosStream(itemOrRawId, mediaSourceIdOrOpts, containerArg, extraOpts, false).url;
        },

        /**
         * Ce qu'il faut télécharger pour garder un film hors ligne sur l'iPhone (resolveOfflineDownload) :
         * { url, kind: 'direct' | 'hls' | 'origine', container, playSessionId }. `audioStreamIndex` : l'index
         * Jellyfin de la piste voulue (pas son numéro d'ordre) ; `route: 'origine'` : le fichier d'origine.
         */
        offlineDownload(item, { quality = 'original', audioStreamIndex = null, route = '' } = {}) {
            return resolveOfflineDownload({
                baseUrl: base,
                rawId: item.rawId,
                mediaSourceId: item.mediaSourceId || item.rawId,
                container: item.container || 'mkv',
                token,
                deviceId,
                videoStreamIndex: item.videoStreamIndex ?? 0,
                audioStreamIndex,
                quality,
                route,
            });
        },

        subtitleVttUrl(item, index) {
            return subtitleVttUrl({ baseUrl: base, rawId: item.rawId, mediaSourceId: item.mediaSourceId || item.rawId, index, token });
        },

        /** Arrête la conversion d'une lecture (un téléchargement fini ou annulé) et efface ses segments du serveur. */
        async stopEncoding(playSessionId) {
            if (!playSessionId) return;
            await apiDelete(`/Videos/ActiveEncodings?deviceId=${encodeURIComponent(deviceId)}&playSessionId=${encodeURIComponent(playSessionId)}`).catch(() => {});
        },

        /** Report playback start / progress / stop back to Jellyfin */
        async reportStart(rawId, mediaSourceId, positionSec = 0, playMethod = 'DirectPlay') {
            await apiPost('/Sessions/Playing', {
                ItemId: rawId,
                MediaSourceId: mediaSourceId || rawId,
                PlayMethod: playMethod || 'DirectPlay',
                CanSeek: true,
                PositionTicks: secondsToTicks(positionSec),
            }).catch(() => {});
        },

        // `extra` : AudioStreamIndex, SubtitleStreamIndex… (ce que la télécommande affiche).
        async reportProgress(rawId, mediaSourceId, positionSec = 0, isPaused = false, playMethod = 'DirectPlay', extra = {}) {
            await apiPost('/Sessions/Playing/Progress', {
                ...extra,
                ItemId: rawId,
                MediaSourceId: mediaSourceId || rawId,
                PlayMethod: playMethod || 'DirectPlay',
                CanSeek: true,
                IsPaused: !!isPaused,
                PositionTicks: secondsToTicks(positionSec),
            }).catch(() => {});
        },

        /** Rend `true` si le serveur a reçu l'arrêt (sinon sa position attend : late-stops.js). */
        async reportStop(rawId, mediaSourceId, positionSec = 0, playMethod = 'DirectPlay') {
            // Avec l'identifiant de la lecture HLS, Jellyfin arrête sa conversion et efface ses segments.
            const playSessionId = hlsPlaySessions.get(String(rawId));
            hlsPlaySessions.delete(String(rawId));
            const res = await apiPost('/Sessions/Playing/Stopped', {
                ItemId: rawId,
                MediaSourceId: mediaSourceId || rawId,
                PlayMethod: playMethod || 'DirectPlay',
                PositionTicks: secondsToTicks(positionSec),
                ...(playSessionId ? { PlaySessionId: playSessionId } : {}),
            }).catch(() => null);
            return !!(res && res.ok);
        },
    };
}
