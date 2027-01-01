// Tests unitaires de Kaona Video Player (sans Tauri) :
// - Détection des profils Dolby Vision (P5, P7, P8), HDR10, 4K UHD, TrueHD Atmos
// - Génération des URLs Direct Play Jellyfin (zéro transcodage)
// - Persistance de la base locale et formatage des durées

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
    normalizeJellyfinUrl,
    ticksToSeconds,
    secondsToTicks,
    inspectMediaStreams,
    createJellyfinClient,
    detectWhisperAiSubtitle,
    parseTrailerUrl,
    parseTrickplayManifest,
    computeTrickplayCue,
    parseIntroSegments,
    STREAM_QUALITY_PROFILES,
    getStreamQualityProfile,
    buildDirectStreamHlsUrl,
    resolveIosPlaybackStream,
    CATALOG_FIELDS,
    DEFAULT_JELLYFIN_URL,
} from '../src/sources/jellyfin.js';
import { resolveNasStatus, CURATED_WEEKLY_DIGEST, DEFAULT_SEERR_URL, normalizeSeerrUrl, createSeerrClient } from '../src/sources/seerr.js';
import { fmtTime, fmtRuntime, fmtBytes } from '../src/app/dom.js';
import { cropFor, cropNote, barsShort } from '../src/app/crop.js';
import {
    createPlayerGestureController,
    enterMobileLandscape,
    exitMobileLandscape,
} from '../src/app/gestures.js';
import {
    THEMES,
    ACCENT_SWATCHES,
    extractLivingPaletteFromPixels,
    deriveDynamicSurfaces,
    paletteFromSeed,
    createThemeManager,
} from '../src/app/themes.js';
import { createWebPlatform } from '../src/hosts/host-web.js';
import { setLang } from '../src/app/i18n.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { probeMedia, deviceSections } from '../src/app/device.js';
import { pickTracksForProfile, sameLang, normalizeProfilePrefs, langShort, langName, trackName } from '../src/app/profile.js';
// Kaolu Player : recommandations croisées et minuteur de veille commun (ses essais tournent à l'import).
import './check-cross.mjs';
// Kaona Swipe : « À découvrir » sur l'accueil Vidéo.
import './check-swipe.mjs';
// L'accueil : films et séries à parts égales dans « À la une ».
import './check-hero.mjs';
// Le nom de la série des cartes d'épisodes, et les rubriques masquées de l'accueil.
import './check-series-title.mjs';
import './check-atelier.mjs';
// La recherche (Kaona d'abord, TMDB dessous) et le son principal de la fiche, ses logos.
import './check-search.mjs';
// Les pastilles des formats (4K UHD, Dolby Atmos…) : jamais coupées.
import './check-badges.mjs';
// L'avance calculée du mode fluide local (le script du filtre).
import './check-smooth-lead.mjs';
// Les sources de démonstration et le relais de la base de films.
import './check-relay.mjs';
// Les 15 langues de l'interface (app/i18n.js, app/strings/).
import './check-i18n.mjs';
// Aucune phrase en dur à l'écran sans traduction.
import './check-i18n-slots.mjs';
// Le catalogue (Films, Séries, Animés) : lu en entier par pages, jaquettes à la taille, grille par morceaux.
import './check-catalog.mjs';
import './check-passerelle.mjs';
// Le repli par le lecteur réseau du lecteur Android : son lisible par l'appareil, piste choisie, image réencodée.
import './check-codec-fallback.mjs';
// Les conditions d'utilisation avant le premier message, même si le serveur ne les impose pas.
import './check-terms.mjs';
// Le rôle d'administrateur de GET /v1/auth/me (8 déc.).
import './check-admin-role.mjs';
import './check-session-access.mjs';
// Les télés de chaque profil (/v1/me/tv, 8 déc.) : rien d'écrit sans geste, tv:* jamais touchés.
import './check-tv-profiles.mjs';
import { forYouLists, posterOf, letterboxdCsv, readAgoLabel, readLetterboxdExport, letterboxdImportLabel, seenMark, seenTitle, seenDateLabel } from '../src/app/recos.js';
import { zipEntries } from '../src/app/zip.js';
import { audioCodec, channelsLabel, buildLibraryRows, filterLibraryRows, sortLibraryRows, lastPlayedLabel, bitrateLabel, watchingLabel, transcodeReasonsLabel, playMethodLabel, taskLine, taskNoticeText } from '../src/app/library.js';

// 1. URLs & Ticks
assert.equal(normalizeJellyfinUrl('192.0.2.10:8096/web/index.html'), 'http://192.0.2.10:8096');
assert.equal(ticksToSeconds(36_000_000_000), 3600);
assert.equal(secondsToTicks(120), 1_200_000_000);

// 2. Dolby Vision Profile 5 (Web-DL IPT-PQ-C2)
const dvP5 = inspectMediaStreams({
    Id: 'movie1',
    MediaSources: [
        {
            Id: 'ms1',
            Container: 'mkv',
            Size: 18_500_000_000,
            MediaStreams: [
                {
                    Type: 'Video',
                    Codec: 'hevc',
                    Width: 3840,
                    Height: 2160,
                    BitDepth: 10,
                    VideoRange: 'HDR',
                    VideoRangeType: 'DOVI',
                    DvProfile: 5,
                    VideoDoViTitle: 'Dolby Vision Profile 5 (05.06)',
                },
                {
                    Type: 'Audio',
                    Index: 1,
                    Codec: 'eac3',
                    Language: 'fra',
                    Channels: 6,
                    Title: 'French Dolby Digital Plus with Dolby Atmos',
                    IsDefault: true,
                },
            ],
        },
    ],
});
assert.equal(dvP5.isDolbyVision, true);
assert.equal(dvP5.dvProfile, 'P5');
assert.equal(dvP5.hdrType, 'Dolby Vision');
assert.equal(dvP5.resolution, '4K UHD');
assert.equal(dvP5.audioTracks[0].badge, 'Dolby Atmos');

// 3. Dolby Vision Profile 7 / 8 (UHD Blu-ray Remux with HDR10 base layer + TrueHD Atmos)
const dvP7 = inspectMediaStreams({
    Id: 'movie2',
    MediaSources: [
        {
            Id: 'ms2',
            Container: 'mkv',
            MediaStreams: [
                {
                    Type: 'Video',
                    Codec: 'hevc',
                    Width: 3840,
                    Height: 2160,
                    BitDepth: 10,
                    VideoRange: 'HDR',
                    VideoRangeType: 'DOVIWithHDR10',
                    DvProfile: 7,
                },
                {
                    Type: 'Audio',
                    Index: 1,
                    Codec: 'truehd',
                    Profile: 'Dolby TrueHD + Dolby Atmos',
                    Channels: 8,
                },
            ],
        },
    ],
});
assert.equal(dvP7.isDolbyVision, true);
assert.equal(dvP7.dvProfile, 'P7');
assert.equal(dvP7.hdrType, 'Dolby Vision · HDR10');
assert.equal(dvP7.audioTag, 'TrueHD Atmos');

// 4. Direct Play URL (must have static=true to bypass Jellyfin transcoding)
const client = createJellyfinClient({
    id: 'srv1',
    name: 'NAS',
    url: 'http://192.0.2.10:8096',
    token: 'tok123',
    userId: 'u1',
});
const dpUrl = client.directPlayUrl('item99', 'ms99', 'MKV');
assert.ok(dpUrl.includes('/Videos/item99/stream.mkv?static=true'));
assert.ok(dpUrl.includes('MediaSourceId=ms99'));
assert.ok(dpUrl.includes('ApiKey=tok123'));

// 5. Formatters & Database
assert.equal(fmtTime(3665), '1:01:05');
assert.equal(fmtRuntime(7500), '2 h 05 min');
assert.ok(fmtBytes(2147483648).includes('Go'));

const web = createWebPlatform(null);
const db = await web.openDb();
await db.settings.set('video:theme', 'oled');
assert.equal(await db.settings.get('video:theme'), 'oled');

// 6. Sous-titres IA Whisper ("Généré par IA (Whisper)" / "Généré et traduit par IA (Whisper)")
const aiSub1 = detectWhisperAiSubtitle('Français - Généré par IA (Whisper)');
assert.equal(aiSub1.isAiWhisper, true);
assert.equal(aiSub1.isAiTranslated, false);
assert.equal(aiSub1.aiBadge, 'IA (Whisper)');

const aiSub2 = detectWhisperAiSubtitle('Français - Généré et traduit par IA (Whisper)');
assert.equal(aiSub2.isAiWhisper, true);
assert.equal(aiSub2.isAiTranslated, true);
assert.equal(aiSub2.aiBadge, 'IA · Traduit (Whisper)');

const officialSub = detectWhisperAiSubtitle('Français (VFF Complet)');
assert.equal(officialSub.isAiWhisper, false);
assert.equal(officialSub.aiBadge, '');

// 7. Bandes-annonces (RemoteTrailers YouTube & MP4 direct)
const ytTrailer = parseTrailerUrl('https://www.youtube.com/watch?v=Way9Dexny3w', 'Bande-annonce VF');
assert.equal(ytTrailer?.isDirectVideo, false);
assert.equal(ytTrailer?.videoId, 'Way9Dexny3w');
assert.ok(ytTrailer?.embedUrl.includes('youtube-nocookie.com/embed/Way9Dexny3w'));

// 8. Vignettes Trickplay (Intel Arc A380 sprite sheets)
const trickplayItem = {
    Id: 'ep42',
    MediaSources: [{ Id: 'ms42' }],
    Trickplay: {
        ms42: {
            320: {
                Width: 320,
                Height: 180,
                TileWidth: 10,
                TileHeight: 10,
                ThumbnailCount: 250,
                Interval: 10000, // 1 vignette toutes les 10s
            },
        },
    },
};
const manifest = parseTrickplayManifest(trickplayItem);
assert.ok(manifest);
assert.equal(manifest.width, 320);
assert.equal(manifest.tileWidth * manifest.tileHeight, 100);

// À t = 1250s -> index = 125 -> planche 1, tuile 25 -> ligne 2, colonne 5
const cue = computeTrickplayCue(
    manifest,
    'https://jellyfin.example:8920',
    'ep42',
    'tok123',
    1250,
);
assert.ok(cue);
assert.equal(cue.sheetIndex, 1);
assert.equal(cue.col, 5);
assert.equal(cue.row, 2);
assert.equal(cue.backgroundPosition, '-1600px -360px');
assert.ok(cue.sheetUrl.includes('/Videos/ep42/Trickplay/320/1.jpg'));
// Le confort du lecteur (barre de lecture au doigt, recherche d'une réplique, qualité automatique) : à part.
await import('./check-lecteur.mjs');
// Le panneau des films des amis (Kaolu Player) : à part, avec son propre petit DOM.
await import('./check-friends-video.mjs');

// 9. Intro Skipper & MediaSegments
const segments = parseIntroSegments({
    introTimestamps: {
        Introduction: { Valid: true, IntroStart: 42.5, IntroEnd: 118.0 },
        Credits: { Valid: true, IntroStart: 2410, IntroEnd: 2520 },
    },
});
assert.equal(segments.length, 2);
assert.equal(segments[0].type, 'intro');
assert.equal(segments[0].label, "Passer l'intro");
assert.equal(segments[0].startSec, 43);
assert.equal(segments[0].endSec, 118);
assert.equal(segments[1].type, 'outro');
assert.equal(segments[1].label, 'Passer le générique');

// 10. L'Hebdo Cinéma & Séries + Seerr lecteur réseau Status
const nasMatch = resolveNasStatus(CURATED_WEEKLY_DIGEST.movies[0], [
    {
        id: 'jf-dune',
        title: 'Dune : Deuxième Partie',
        year: 2024,
        genres: ['Science-Fiction'],
        directors: ['Denis Villeneuve'],
    },
]);
assert.equal(nasMatch.status, 'available');
assert.ok(nasMatch.affinityReason.includes('Denis Villeneuve'));

const nasDownloading = resolveNasStatus(
    {
        ...CURATED_WEEKLY_DIGEST.movies[1],
        mediaInfo: {
            status: 3,
            downloadStatus: [{ size: 20_000_000_000, sizeLeft: 5_000_000_000 }],
        },
    },
    [],
);
assert.equal(nasDownloading.status, 'downloading');
assert.equal(nasDownloading.downloadPercent, 75);
// Une taille inconnue : pas de pourcentage. Et la page Prochainement ne dit que ce que Seerr dit : la date, le
// genre, « Film » ou « Série », jamais un format d'image ni un résumé qu'il n'a pas donnés ; injoignable, elle le dit.
{
    const unknown = resolveNasStatus({ tmdbId: 1, title: 'Essai', mediaInfo: { status: 3, downloadStatus: [{ title: 'x' }] } }, []);
    assert.deepEqual([unknown.status, unknown.downloadPercent, unknown.statusLabel], ['downloading', null, 'Téléchargement en cours']);
    const answers = { '/discover/movies': { results: [{ id: 7, title: 'Essai', releaseDate: '2027-02-03', genreIds: [18] }] }, '/discover/tv': { results: [] }, '/request?': { results: [{ id: 3, type: 'movie', media: { tmdbId: 7, downloadStatus: [{ title: 'Essai' }] } }] } };
    const fetchImpl = async (url) => ({ ok: true, status: 200, json: async () => answers[Object.keys(answers).find((k) => String(url).includes(k))] });
    const digest = await createSeerrClient({ url: 'https://seerr.example.com', apiKey: 'k', fetchImpl }).getWeeklyDigest();
    assert.equal(digest.source, 'seerr');
    assert.deepEqual([digest.movies.length, digest.series.length, digest.activeDownloads[0].percent], [1, 0, null]);
    const film = digest.movies[0];
    assert.deepEqual([film.date, film.dvBadge, film.overview], ['2027-02-03', 'Film', '']);
    assert.ok(!/4K|Dolby|HDR/.test(JSON.stringify(film)), 'aucun format inventé');
    const down = await createSeerrClient({ url: 'https://seerr.example.com', apiKey: 'k', fetchImpl: async () => { throw new Error('hors ligne'); } }).getWeeklyDigest();
    assert.deepEqual([down.source, down.unreachable], ['curated', true]);
}

// 10b. Les adresses par défaut viennent de la construction (VITE_KAONA_JELLYFIN_URL, VITE_KAONA_SEERR_URL) :
// hors construction, vides ; un Seerr sans adresse ne demande rien à l'origine de l'appli.
assert.equal(DEFAULT_JELLYFIN_URL, '', 'Aucune adresse de Jellyfin écrite dans le code');
assert.equal(DEFAULT_SEERR_URL, '', 'Aucune adresse de Seerr écrite dans le code');
assert.equal(normalizeSeerrUrl(''), '', 'Sans adresse : vide, pas « https: »');
assert.equal(normalizeSeerrUrl('seerr.example/'), 'https://seerr.example');
{
    let asked = 0;
    const noSeerr = createSeerrClient({ url: '', apiKey: 'k', fetchImpl: async () => { asked += 1; return { ok: true, json: async () => ({}) }; } });
    await assert.rejects(noSeerr.testConnection(), /aucune adresse/, 'Seerr sans adresse : une erreur claire');
    assert.equal(asked, 0, 'Seerr sans adresse : aucune requête');
}
// La garde des scripts de publication (servers-env.mjs) : les deux adresses, vraies, ou rien ne part.
{
    const se = await import('./servers-env.mjs');
    assert.deepEqual(se.parseEnv('# note\nVITE_KAONA_JELLYFIN_URL = "https://jf.test:8920"\nexport VITE_KAONA_SEERR_URL=https://seerr.test # fin\nAUTRE'), { VITE_KAONA_JELLYFIN_URL: 'https://jf.test:8920', VITE_KAONA_SEERR_URL: 'https://seerr.test' });
    assert.deepEqual(se.serverProblems({ VITE_KAONA_JELLYFIN_URL: 'https://jf.test:8920', VITE_KAONA_SEERR_URL: 'https://seerr.test' }), []);
    assert.deepEqual(se.serverProblems({}).map((p) => p.key), se.SERVER_VARS, 'Absentes : les deux');
    const ex = se.parseEnv(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env.example'), 'utf8'));
    assert.ok(se.SERVER_VARS.every((k) => k in ex), 'Le modèle .env.example porte les deux variables des serveurs');
    assert.deepEqual(Object.keys(ex).filter((k) => !se.SERVER_VARS.includes(k)).sort(), ['VITE_DEMO_URL', 'VITE_DEMO_VIDEO_URL', 'VITE_KAONA_API', 'VITE_LEGAL_BASE_URL', 'VITE_MOVIE_RELAY_URL', 'VITE_PLAYER_PAGE_URL'], 'et celles des autres services');
    assert.equal(se.serverProblems(ex).length, 2, 'Les valeurs du modèle (.example) ne partent jamais dans une version');
    assert.equal(se.serverProblems({ VITE_KAONA_JELLYFIN_URL: 'jf.test', VITE_KAONA_SEERR_URL: 'ftp://seerr.test' }).length, 2, 'Une adresse incomplète : refusée');
}

// 11. iOS Super Retina XDR Dolby Vision & 4K Native Playback (Direct Stream HLS / fMP4 vs Direct Play MP4)
// 11a. .mkv source -> remuxes HEVC Dolby Vision into fMP4 on the fly (0% video transcoding)
const mkvIosStream = client.resolveIosStream({
    rawId: 'dune2-mkv',
    mediaSourceId: 'ms-dune2',
    container: 'MKV',
    videoStreamIndex: 0,
});
assert.equal(mkvIosStream.playMethod, 'DirectStream');
assert.equal(mkvIosStream.isDirectStreamRemux, true);
assert.equal(mkvIosStream.isDirectPlay, false);
assert.ok(
    mkvIosStream.url.includes(
        '/Videos/dune2-mkv/master.m3u8?VideoCodec=hevc,h264&VideoStreamIndex=0&SegmentContainer=mp4&MinSegments=1&BreakOnNonKeyFrames=true'
    ),
    'Le flux .mkv sur iOS doit utiliser le remux HLS fMP4 sans ré-encodage vidéo'
);
assert.ok(mkvIosStream.url.includes('AllowVideoStreamCopy=true'));

// 11b. .mp4 source -> uses Direct Play directly on iOS AVPlayer
const mp4IosStream = client.resolveIosStream({
    rawId: 'dune2-mp4',
    mediaSourceId: 'ms-dune2-mp4',
    container: 'MP4',
    videoStreamIndex: 0,
});
assert.equal(mp4IosStream.playMethod, 'DirectPlay');
assert.equal(mp4IosStream.isDirectPlay, true);
assert.ok(mp4IosStream.url.includes('/Videos/dune2-mp4/stream.mp4?static=true'));

// 11c. Live Bitrate Selector profiles in mobile OSD
const expectedLabels = [
    'Original (sans perte)',
    '1080p · 20 Mbps',
    '1080p · 8 Mbps (4G/5G)',
    '720p · 4 Mbps',
    '480p · 1,5 Mbps',
    '360p · 0,7 Mbps',
];
assert.deepEqual(
    STREAM_QUALITY_PROFILES.map((p) => p.label),
    expectedLabels
);

const hls20m = client.directStreamHlsUrl('dune2-mkv', {
    mediaSourceId: 'ms-dune2',
    videoStreamIndex: 0,
    quality: '1080p-20m',
});
assert.ok(hls20m.includes('MaxStreamingBitrate=20000000'));
assert.ok(hls20m.includes('MaxWidth=1920'));
assert.ok(hls20m.includes('MaxHeight=1080'));

const hls8m = buildDirectStreamHlsUrl({
    baseUrl: 'https://jellyfin.example:8920',
    rawId: 'dune2-mkv',
    mediaSourceId: 'ms-dune2',
    quality: '1080p-8m',
});
assert.ok(hls8m.includes('MaxStreamingBitrate=8000000'));

const hls4m = resolveIosPlaybackStream({
    baseUrl: 'https://jellyfin.example:8920',
    rawId: 'dune2-mkv',
    mediaSourceId: 'ms-dune2',
    container: 'mkv',
    quality: '720p-4m',
});
assert.equal(hls4m.playMethod, 'Transcode');
assert.ok(hls4m.url.includes('MaxStreamingBitrate=4000000'));
assert.ok(hls4m.url.includes('MaxWidth=1280'));
assert.ok(hls4m.url.includes('MaxHeight=720'));

// 11d. Un identifiant de lecture (PlaySessionId) neuf par adresse HLS. Sans lui, Jellyfin range les segments de
// toutes les lectures d'un film par un appareil sous le même nom, et ressert ceux qu'une conversion précédente a
// laissés (d'autres codecs) sans relancer ffmpeg : Coco en AVI ne se chargeait plus sur l'iPhone (13 nov.).
const playSessionOf = (u) => new URL(u).searchParams.get('PlaySessionId');
assert.match(playSessionOf(hls8m), /^[0-9a-f]{32}$/);
assert.notEqual(
    playSessionOf(hls8m),
    playSessionOf(buildDirectStreamHlsUrl({ baseUrl: 'https://jellyfin.example:8920', rawId: 'dune2-mkv', quality: '1080p-8m' })),
    'Deux adresses HLS du même film doivent porter deux identifiants de lecture'
);
assert.equal(
    playSessionOf(buildDirectStreamHlsUrl({ baseUrl: 'http://192.0.2.10:8096', rawId: 'coco-avi', playSessionId: 'abc123' })),
    'abc123'
);
assert.equal(playSessionOf(mkvIosStream.url), mkvIosStream.playSessionId);
assert.equal(playSessionOf(hls4m.url), hls4m.playSessionId);
// La lecture directe d'un .mp4 ne passe pas par une conversion : pas d'identifiant.
assert.equal(mp4IosStream.playSessionId, '');
assert.ok(!mp4IosStream.url.includes('PlaySessionId'));
{
    // À l'arrêt, l'identifiant de la lecture est rendu à Jellyfin, qui arrête ffmpeg et efface ses segments.
    const stops = [];
    const stopClient = createJellyfinClient({
        id: 'srv1',
        name: 'NAS',
        url: 'http://192.0.2.10:8096',
        token: 'tok123',
        userId: 'u1',
        fetchImpl: async (url, init = {}) => {
            if (String(url).endsWith('/Sessions/Playing/Stopped')) stops.push(JSON.parse(init.body));
            return { ok: true, status: 204, json: async () => ({}) };
        },
    });
    const cocoStream = stopClient.resolveIosStream({ rawId: 'coco-avi', mediaSourceId: 'ms-coco', container: 'avi' });
    assert.equal(cocoStream.playMethod, 'DirectStream');
    assert.match(cocoStream.playSessionId, /^[0-9a-f]{32}$/);
    // Une adresse demandée sans lecture (téléchargement) ne prend pas la place de celle de la lecture.
    assert.notEqual(playSessionOf(stopClient.iosStreamUrl({ rawId: 'coco-avi', container: 'avi' })), cocoStream.playSessionId);
    await stopClient.reportStop('coco-avi', 'ms-coco', 1767, cocoStream.playMethod);
    assert.equal(stops.length, 1);
    assert.equal(stops[0].PlaySessionId, cocoStream.playSessionId);
    // Une fois rendu, il n'est plus envoyé ; une lecture directe n'en envoie jamais.
    await stopClient.reportStop('coco-avi', 'ms-coco', 1767);
    stopClient.resolveIosStream({ rawId: 'dune2-mp4', container: 'mp4' });
    await stopClient.reportStop('dune2-mp4', 'ms-dune2-mp4', 10);
    assert.equal(stops.length, 3);
    assert.ok(!('PlaySessionId' in stops[1]) && !('PlaySessionId' in stops[2]));
}

// 12. Mobile Touch Gestures (Double-tap -10s/+10s, Vertical Brightness/Volume, Long-press 2x, Pinch-to-zoom)
let seekEvents = [];
let brightnessState = 100;
let volumeState = 80;
let speedState = 1.0;
let zoomState = 'contain';

const gestures = createPlayerGestureController({
    getBrightness: () => brightnessState,
    getVolume: () => volumeState,
    getZoomMode: () => zoomState,
    onDoubleTapSeek: (ev) => seekEvents.push(ev),
    onBrightnessChange: ({ percent }) => {
        brightnessState = percent;
    },
    onVolumeChange: ({ volume }) => {
        volumeState = volume;
    },
    onLongPressSpeed: ({ speed }) => {
        speedState = speed;
    },
    onZoomModeChange: ({ mode }) => {
        zoomState = mode;
    },
});

// Double-tap left (-10 s) on 852px wide iPhone Landscape stage
gestures.registerTap(120, 200, 852, 1000);
const dtLeft = gestures.registerTap(124, 202, 852, 1180);
assert.equal(dtLeft.type, 'double-tap');
assert.equal(dtLeft.side, 'left');
assert.equal(dtLeft.deltaSec, -10);
assert.equal(dtLeft.cumulativeSec, -10);

// Double-tap right (+10 s) and triple-tap (+20 s)
gestures.registerTap(740, 200, 852, 2000);
const dtRight1 = gestures.registerTap(742, 198, 852, 2150);
const dtRight2 = gestures.registerTap(744, 199, 852, 2320);
assert.equal(dtRight1.side, 'right');
assert.equal(dtRight1.deltaSec, 10);
assert.equal(dtRight2.cumulativeSec, 20);

// Vertical swipe on left half -> Brightness
const bSwipe = gestures.swipeVertical(150, 280, 140, 852, 393, 80);
assert.equal(bSwipe.target, 'brightness');
assert.ok(brightnessState > 80);

// Vertical swipe on right half -> Volume
const vSwipe = gestures.swipeVertical(680, 120, 260, 852, 393, 90);
assert.equal(vSwipe.target, 'volume');
assert.ok(volumeState < 90);

// Long press -> 2x speed while pressed, 1x on release
gestures.beginLongPress();
assert.equal(speedState, 2.0);
gestures.endLongPress();
assert.equal(speedState, 1.0);

// Pinch-to-zoom -> toggle between 16:9 ('contain') and OLED fullscreen fill ('cover')
const pinchOut = gestures.pinch(120, 180);
assert.equal(pinchOut.mode, 'cover');
assert.equal(zoomState, 'cover');
const pinchIn = gestures.pinch(180, 110);
assert.equal(pinchIn.mode, 'contain');
assert.equal(zoomState, 'contain');

// Automatic Landscape on playback start & Portrait on close
assert.equal(await enterMobileLandscape(web), 'landscape');
assert.equal(web.getOrientation(), 'landscape');
assert.equal(await exitMobileLandscape(web), 'portrait');
assert.equal(web.getOrientation(), 'portrait');

// 13. Offline Download with Progress Tracking & Offline Playback
const progressSteps = [];
const dlResult = await web.downloadOfflineVideo(
    'jf:srv1:dune2',
    'https://jellyfin.example:8920/Videos/dune2/stream.mp4?static=true',
    'mp4',
    (p) => progressSteps.push(p.percent),
    async () => {
        throw new Error('Simulated offline / local fallback');
    }
);
assert.ok(dlResult.offlineReady);
assert.ok(progressSteps.length >= 2);
assert.equal(progressSteps[progressSteps.length - 1], 100);
await db.saveOfflineVideo({
    itemId: 'jf:srv1:dune2',
    serverId: 'srv1',
    rawId: 'dune2',
    title: 'Dune : Deuxième Partie',
    subtitle: 'Téléchargé hors-ligne',
    path: dlResult.path,
    container: 'MP4',
    size: dlResult.size,
    dvProfile: 'P8',
    hdrType: 'Dolby Vision · HDR10',
    resolution: '4K UHD',
    durationSec: 9960,
});
const savedOffline = await db.getOfflineVideos();
assert.equal(savedOffline.length, 1);
assert.equal(savedOffline[0].title, 'Dune : Deuxième Partie');

// 14. Mobile iPhone Layout Verification (393 × 852 Portrait & 852 × 393 Paysage)
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const themeCss = fs.readFileSync(path.join(__dirname, '../src/theme.css'), 'utf8');
const appJs = fs.readFileSync(path.join(__dirname, '../src/app/app.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');

// Check viewport-fit=cover & iOS Bottom Tab Bar in HTML / CSS / App
assert.ok(indexHtml.includes('viewport-fit=cover'), 'index.html doit activer viewport-fit=cover pour la Dynamic Island');
assert.ok(indexHtml.includes('id="tabbar"'), 'index.html doit inclure la Bottom Tab Bar iOS (#tabbar)');
assert.ok(themeCss.includes('env(safe-area-inset-top'), 'theme.css doit gérer safe-area-inset-top');
assert.ok(themeCss.includes('env(safe-area-inset-bottom'), 'theme.css doit gérer safe-area-inset-bottom');
assert.ok(themeCss.includes('.ios-tabbar'), 'theme.css doit styler la Bottom Tab Bar iOS');
// Sans la place de la barre latérale, une page peu remplie ne prenait pas toute la largeur.
assert.match(themeCss, /@media \(max-width: 900px\) \{(?:\s+\/\*[^*]*\*\/)?\s+\.kaona \{\s+grid-template-columns: minmax\(0, 1fr\);\s+grid-template-areas:\s+'main'\s+'bar';/, 'au plus 900 px : une seule colonne');
// Téléphone Android : la bulle de la barre du bas est sous l'onglet ouvert, à chaque onglet, de gauche à droite comme en
// arabe. Les places se calculent d'après theme.css, pour une barre de 372 px.
{
    const css = themeCss.replace(/\/\*[\s\S]*?\*\//g, '');
    const phone = css.slice(css.indexOf('html.os-android:not(.is-tv) .ios-tabbar {'));
    const props = (sel) => {
        const at = phone.indexOf(`${sel} {`);
        const body = at < 0 ? '' : phone.slice(phone.indexOf('{', at) + 1, phone.indexOf('}', at));
        return Object.fromEntries(body.split(';').filter((d) => d.includes(':')).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]));
    };
    const base = props('html.os-android:not(.is-tv) .ios-tabbar__bubble');
    const places = { ltr: base, rtl: { ...base, ...props("html[dir='rtl'].os-android:not(.is-tv) .ios-tabbar__bubble") } };
    const edge = Number(/^\d+px (\d+)px$/.exec(props('html.os-android:not(.is-tv) .ios-tabbar').padding)[1]);
    const WIDTH = 372;
    for (const [dir, place] of Object.entries(places)) {
        for (const count of [5, 6]) {
            for (let index = 0; index < count; index++) {
                // Une longueur de theme.css en px : `whole` vaut 100 %.
                const px = (value, whole) => {
                    const sum = value.replace(/^translateX\((.*)\)$/, '$1').replace(/calc/g, '').replace(/var\(--tab-count, 5\)/g, count).replace(/var\(--tab-index, 0\)/g, index).replace(/100%/g, whole).replace(/px/g, '');
                    assert.match(sum, /^[\d\s.()+*/-]+$/, value);
                    return Function(`return ${sum}`)();
                };
                const width = px(place.width, WIDTH);
                const left = place.left === 'auto' ? WIDTH - px(place.right, WIDTH) - width : px(place.left, WIDTH);
                const bubble = left + px(place.transform, width) + width / 2;
                const fromStart = edge + ((index + 0.5) * (WIDTH - 2 * edge)) / count;
                const tab = dir === 'rtl' ? WIDTH - fromStart : fromStart;
                assert.ok(Math.abs(bubble - tab) < 0.01, `la bulle est sous l'onglet ouvert (${dir}, onglet ${index + 1} sur ${count}) : ${bubble} au lieu de ${tab}`);
            }
        }
    }
}
// Téléphone : un message long reste dans sa bulle. Le texte commence au bord de la marge ; la rondeur d'un coin, à la
// hauteur des premières lettres, ne doit pas aller plus loin. Les places se calculent d'après theme.css.
{
    const css = themeCss.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\r\n/g, '\n');
    const toast = /\n\.toast \{([^}]*)\}/.exec(css)[1] + ((/\n@media \(max-width: 900px\) \{\n {4}\.toast \{([^}]*)\}/.exec(css) || [])[1] || '');
    const last = (name) => [...toast.matchAll(new RegExp(`(?:^|[\\s;])${name}: ([^;]+);`, 'g'))].pop()?.[1];
    const [padTop, padSide] = last('padding').split(' ').map(parseFloat);
    for (const lines of [1, 3, 6]) {
        const height = 2 * padTop + lines * 19.5;
        const round = Math.min(parseFloat(last('border-radius')), height / 2);
        const down = Math.max(0, round - padTop - 3);
        const corner = round - Math.sqrt(round * round - down * down);
        assert.ok(corner <= padSide - 8, `un message de ${lines} ligne(s) : le coin avance de ${Math.round(corner)} px, le texte commence à ${padSide} px`);
    }
    assert.equal(last('width'), 'max-content', 'la bulle calée au milieu ne s’arrête pas à la moitié de l’écran');
    assert.equal(last('max-width'), 'calc(100vw - 28px)');
}
// Tablette couchée : la barre du haut commence sous celle du système ; sur l'ordinateur, sous les boutons de la fenêtre.
{
    const css = themeCss.replace(/\/\*[\s\S]*?\*\//g, '');
    const tops = [...css.matchAll(/([^{}]+)\{\s*--winbar-h: ([^;]+);\s*\}/g)].map((m) => [m[1].trim(), m[2]]);
    assert.deepEqual(tops, [['.kaona', 'var(--k-sa-top, env(safe-area-inset-top, 0px))'], ['.kaona.has-winbar', '30px']]);
}
// Téléphone, dans Kaolu Player : sans carrousel en tête, l'Accueil commence sous la pilule « Musique | Vidéo ».
assert.ok(appJs.includes("main.classList.toggle('is-home', route.name === 'home')"), 'app.js doit marquer la page d’accueil');
const homePad = themeCss.match(/\.kaona__main\.is-home:not\(\.has-hero-top\) \{\s*padding-top: calc\(var\(--k-sa-top, env\(safe-area-inset-top, 0px\)\) \+ (\d+)px\);/);
assert.ok(homePad && Number(homePad[1]) >= 50, 'l’Accueil doit laisser la place de la pilule (6 px + 40 px)');
assert.match(themeCss, /\.demo-films > \.section__head > \.section__sub \{\s*grid-row: 2;/, 'la phrase des films à découvrir passe sous le titre');
assert.ok(themeCss.includes('@media (max-height: 500px)'), 'theme.css doit optimiser le mode Paysage iPhone (852×393)');
// Un bouton en colonne : son contenu prend toute sa largeur, aussi sur les moteurs web anciens.
for (const cls of ['disc-card', 'home-req', 'rq-q', 'video-card', 'p60-bellpop__open']) {
    const rules = [...themeCss.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === `.${cls}`);
    const column = rules.find((m) => /flex-direction:\s*column;/.test(m[2]));
    assert.ok(column && /align-items:\s*stretch;/.test(column[2]), `.${cls} doit étirer son contenu (align-items: stretch)`);
}

// Verify the 5 iOS Bottom Tab Bar items in app.js
for (const tabLabel of ['Accueil', "L'Hebdo", 'Films & Séries', 'Hors ligne', 'Réglages']) {
    assert.ok(appJs.includes(tabLabel), `La Bottom Tab Bar iOS doit contenir l'onglet "${tabLabel}"`);
}
// Verify PiP & AirPlay 2 buttons in OSD
assert.ok(appJs.includes('osd-airplay-btn') && appJs.includes('webkitShowPlaybackTargetPicker'), 'Bouton AirPlay 2 natif requis dans l’OSD');
assert.ok(appJs.includes('osd-pip-btn') && appJs.includes('webkitSetPresentationMode'), 'Bouton Picture-in-Picture (PiP) natif iOS requis dans l’OSD');

// 15. End-to-End Mobile iPhone DOM & Layout Test (393 × 852 Portrait & 852 × 393 Paysage)
{
    class MiniNode {}
    class MiniText extends MiniNode {
        constructor(text) {
            super();
            this.nodeValue = String(text);
        }
        get textContent() { return this.nodeValue; }
        set textContent(v) { this.nodeValue = String(v); }
    }
    const idRegistry = new Map();
    class MiniElement extends MiniNode {
        constructor(tagName) {
            super();
            this.tagName = String(tagName || 'div').toUpperCase();
            this.className = '';
            this.id = '';
            this.attributes = new Map();
            this.dataset = {};
            this.children = [];
            this.parentElement = null;
            this.listeners = new Map();
            this.innerHTML = '';
            const styleStore = {};
            this.style = new Proxy(styleStore, {
                get(target, prop) {
                    if (prop === 'setProperty') return (k, v) => { target[k] = String(v); };
                    if (prop === 'removeProperty') return (k) => { delete target[k]; };
                    return target[prop] || '';
                },
                set(target, prop, val) {
                    target[prop] = String(val);
                    return true;
                },
            });
            this.classList = {
                add: (...cls) => {
                    const set = new Set(this.className.split(/\s+/).filter(Boolean));
                    cls.forEach((c) => set.add(c));
                    this.className = [...set].join(' ');
                },
                remove: (...cls) => {
                    const set = new Set(this.className.split(/\s+/).filter(Boolean));
                    cls.forEach((c) => set.delete(c));
                    this.className = [...set].join(' ');
                },
                toggle: (c, force) => {
                    const set = new Set(this.className.split(/\s+/).filter(Boolean));
                    const shouldHave = force !== undefined ? !!force : !set.has(c);
                    if (shouldHave) set.add(c);
                    else set.delete(c);
                    this.className = [...set].join(' ');
                    return shouldHave;
                },
                contains: (c) => this.className.split(/\s+/).filter(Boolean).includes(c),
            };
        }
        get firstChild() { return this.children[0] || null; }
        setAttribute(k, v) {
            this.attributes.set(k, String(v));
            if (k === 'id') {
                this.id = String(v);
                idRegistry.set(this.id, this);
            }
        }
        getAttribute(k) { return this.attributes.get(k) ?? null; }
        removeAttribute(k) { this.attributes.delete(k); }
        prepend(...nodes) {
            this.append(...nodes);
        }
        append(...nodes) {
            for (const n of nodes) {
                if (!n) continue;
                if (n instanceof MiniNode) {
                    n.parentElement = this;
                    this.children.push(n);
                    if (n instanceof MiniElement) this._indexIds(n);
                } else {
                    this.children.push(new MiniText(String(n)));
                }
            }
        }
        _indexIds(el) {
            if (el.id) idRegistry.set(el.id, el);
            for (const c of el.children) {
                if (c instanceof MiniElement) this._indexIds(c);
            }
        }
        removeChild(child) {
            const idx = this.children.indexOf(child);
            if (idx >= 0) this.children.splice(idx, 1);
        }
        remove() {
            if (this.parentElement) this.parentElement.removeChild(this);
        }
        addEventListener(type, fn) {
            if (!this.listeners.has(type)) this.listeners.set(type, []);
            this.listeners.get(type).push(fn);
        }
        removeEventListener(type, fn) {
            const list = this.listeners.get(type) || [];
            const idx = list.indexOf(fn);
            if (idx >= 0) list.splice(idx, 1);
        }
        click() {
            for (const fn of this.listeners.get('click') || []) {
                fn({ currentTarget: this, target: this, detail: 1, stopPropagation() {}, preventDefault() {} });
            }
        }
        getBoundingClientRect() {
            return {
                left: 0,
                top: 0,
                width: globalThis.window.innerWidth,
                height: globalThis.window.innerHeight,
            };
        }
        get textContent() {
            return this.children.map((c) => c.textContent || '').join('');
        }
        set textContent(v) {
            this.children = [new MiniText(String(v))];
        }
        querySelectorAllByClass(cls, out = []) {
            for (const c of this.children) {
                if (c instanceof MiniElement) {
                    if (c.classList.contains(cls)) out.push(c);
                    c.querySelectorAllByClass(cls, out);
                }
            }
            return out;
        }
        pause() { this.paused = true; }
        play() { this.paused = false; return Promise.resolve(); }
    }

    globalThis.Node = MiniNode;
    const docEl = new MiniElement('html');
    const bodyEl = new MiniElement('body');
    const kaonaShell = new MiniElement('div');
    kaonaShell.className = 'kaona';
    const sidebarEl = new MiniElement('aside');
    sidebarEl.setAttribute('id', 'sidebar');
    const mainEl = new MiniElement('main');
    mainEl.setAttribute('id', 'app');
    const tabbarEl = new MiniElement('nav');
    tabbarEl.setAttribute('id', 'tabbar');
    tabbarEl.className = 'ios-tabbar';
    const theaterEl = new MiniElement('div');
    theaterEl.setAttribute('id', 'theater');
    theaterEl.className = 'theater';
    kaonaShell.append(sidebarEl, mainEl, tabbarEl);
    bodyEl.append(kaonaShell, theaterEl);

    globalThis.location = { hash: '#/' };
    globalThis.window = {
        innerWidth: 393,
        innerHeight: 852,
        addEventListener() {},
        removeEventListener() {},
    };
    globalThis.document = {
        title: 'Kaona Video Player',
        documentElement: docEl,
        body: bodyEl,
        activeElement: null,
        createElement: (tag) => new MiniElement(tag),
        createTextNode: (txt) => new MiniText(txt),
        getElementById: (id) => idRegistry.get(id) || null,
        querySelector: (sel) => {
            if (sel.startsWith('#')) return idRegistry.get(sel.slice(1)) || null;
            if (sel.startsWith('.')) return bodyEl.querySelectorAllByClass(sel.slice(1))[0] || null;
            return null;
        },
    };

    const { createApp } = await import('../src/app/app.js');
    const iosPlatform = createWebPlatform(null);
    const iosDb = await iosPlatform.openDb();
    const app = createApp({
        sidebar: sidebarEl,
        main: mainEl,
        theater: theaterEl,
        tabbar: tabbarEl,
        platform: iosPlatform,
        db: iosDb,
    });
    await app.init();

    // A. Portrait 393 × 852 check: Bottom Tab Bar must have 5 tabs
    assert.equal(globalThis.window.innerWidth, 393);
    assert.equal(globalThis.window.innerHeight, 852);
    const tabItems = tabbarEl.querySelectorAllByClass('ios-tabbar__item');
    assert.equal(tabItems.length, 5, 'La Bottom Tab Bar iOS en Portrait (393×852) doit afficher 5 onglets');
    assert.deepEqual(
        tabItems.map((el) => el.textContent),
        ['Accueil', 'Rechercher', 'Catalogue', 'TV', 'Réglages']
    );
    // L'interface en anglais (3 déc.) : la barre web suit déjà (h() traduit son texte), la barre NATIVE de l'iPhone
    // recevait les libellés français tels quels (setNativeTabbar) ; ils passent maintenant par L(). Puis retour au
    // français, sans le pont, pour la suite.
    const nativePosts = [];
    globalThis.window.webkit = { messageHandlers: { kaona: { postMessage: (m) => nativePosts.push(m) } } };
    await setLang('en');
    const nativeBar = nativePosts.filter((m) => m && m.type === 'tabbar').pop();
    assert.ok(nativeBar, 'la barre native reçoit ses onglets');
    assert.deepEqual(nativeBar.tabs.map((t) => t.label), ['Home', 'Search', 'Catalog', 'TV', 'Settings']);
    delete globalThis.window.webkit;
    docEl.classList.remove('has-native-tabbar');
    await setLang('fr');
    assert.deepEqual(
        tabbarEl.querySelectorAllByClass('ios-tabbar__item').map((el) => el.textContent),
        ['Accueil', 'Rechercher', 'Catalogue', 'TV', 'Réglages']
    );

    // Navigate to Films & Séries (#/movies) -> verify mobile subnav pills render
    app.go('#/movies');
    const subnavPills = mainEl.querySelectorAllByClass('ios-subnav__pill');
    assert.ok(subnavPills.length >= 5, 'La barre de sous-navigation mobile Films/Séries/Animés doit être présente');

    // B. Launch a movie -> automatic switch to Landscape (852 × 393) + Theater OSD
    globalThis.window.innerWidth = 852;
    globalThis.window.innerHeight = 393;
    await app.playLocalVideo({
        id: 'local:dune2-dv',
        path: 'offline://dune2.mp4',
        title: 'Dune : Deuxième Partie',
        container: 'MP4',
        dvProfile: 'P8',
        hdrType: 'Dolby Vision · HDR10',
        resolution: '4K UHD',
        durationSec: 9960,
        positionSec: 120,
        isOfflineCopy: true,
    });

    assert.equal(docEl.getAttribute('data-orientation'), 'landscape', 'Le lancement d’un film doit basculer automatiquement en mode Paysage (Landscape)');
    assert.equal(bodyEl.classList.contains('is-landscape'), true);
    assert.equal(bodyEl.classList.contains('is-playing'), true);

    // Verify OSD buttons in 852 × 393 Landscape: Quality selector, AirPlay 2, PiP, Aspect Ratio
    // La qualité est en tête du menu « Vidéo » (l'ancien bouton « Original » y est rangé).
    const qualityBtn = globalThis.document.getElementById('osd-badges-btn');
    const airplayBtn = globalThis.document.getElementById('osd-airplay-btn');
    const pipBtn = globalThis.document.getElementById('osd-pip-btn');
    // Format, veille, chapitres… : rangés derrière la roue crantée (Lucas, 9 nov.).
    const moreBtn = globalThis.document.getElementById('osd-more-btn');
    assert.ok(moreBtn, 'La roue crantée (#osd-more-btn) doit être dans l’OSD mobile');
    moreBtn.click();
    const aspectBtn = globalThis.document.getElementById('osd-aspect-btn');
    assert.ok(qualityBtn, 'Le bouton Vidéo (#osd-badges-btn, avec la qualité) doit être présent dans l’OSD mobile');
    // AirPlay : seulement quand la vidéo du navigateur le propose (Safari) ; ce faux navigateur ne l'a pas.
    assert.equal(airplayBtn, null, 'Pas de bouton AirPlay là où AirPlay n’existe pas');
    // Téléphone : plus de bouton, l'image dans l'image démarre seule en quittant l'appli (Lucas, 6 nov.).
    assert.equal(pipBtn, null, 'Pas de bouton Picture-in-Picture sur téléphone : elle est automatique');
    assert.ok(aspectBtn, 'Le bouton Format 16:9 / OLED (#osd-aspect-btn) doit être présent dans l’OSD mobile');

    // Open Quality Popover and verify all 4 bitrate options render in DOM
    qualityBtn.click();
    const qualityPopover = globalThis.document.getElementById('osd-video-popover');
    assert.ok(qualityPopover, 'Le popover de sélection de débit en direct doit s’ouvrir dans l’OSD');
    const popoverText = qualityPopover.textContent;
    for (const label of expectedLabels) {
        assert.ok(popoverText.includes(label), `Le popover OSD doit proposer "${label}"`);
    }

    // Test live bitrate switch, zoom mode (Pinch-to-zoom 16:9 <-> OLED cover), brightness & 2x speed
    await app.switchPlaybackQuality('1080p-8m');
    assert.equal(app.getActiveSession().quality, '1080p-8m');
    await app.setZoomMode('cover');
    assert.equal(app.getActiveSession().zoomMode, 'cover');
    await app.setBrightness(115);
    assert.equal(app.getActiveSession().brightness, 115);
    await app.setPlaybackSpeed(2.0, true);
    assert.equal(app.getActiveSession().speed, 2.0);
    assert.equal(app.getActiveSession().isLongPress2x, true);
    await app.setPlaybackSpeed(1.0, false);
    assert.equal(app.getActiveSession().speed, 1.0);

    // C. Close player -> automatic return to Portrait (393 × 852)
    globalThis.window.innerWidth = 393;
    globalThis.window.innerHeight = 852;
    await app.closePlayback();
    assert.equal(docEl.getAttribute('data-orientation'), 'portrait', 'La fermeture du lecteur doit restaurer le mode Portrait');
    assert.equal(bodyEl.classList.contains('is-landscape'), false);
    assert.equal(bodyEl.classList.contains('is-playing'), false);

    // (12 déc.) Démo web : un film libre se lit avec son attribution CC BY à l'écran, hors des commandes (elles se
    // cachent au repos et, en apparence « classique », n'ont pas le bloc d'informations), la licence en lien.
    {
        const { DEMO_ITEMS: demoItems } = await import('../src/sources/demo.js');
        await app.setDemoMode(true);
        const sintelItem = demoItems.find((x) => x.rawId === 'demo-sintel');
        await app.playJellyfinItem(sintelItem);
        const credit = globalThis.document.getElementById('osd-credit');
        assert.ok(credit, 'Démo : la ligne de crédit est dans le lecteur');
        assert.ok(theaterEl.children.includes(credit), 'Démo : le crédit est un enfant direct du lecteur, pas des commandes');
        assert.equal(theaterEl.classList.contains('has-credit'), true, 'Démo : la barre du haut lui laisse sa ligne (has-credit)');
        assert.ok(!theaterEl.querySelectorAllByClass('theater__bottom').some((b) => b.querySelectorAllByClass('theater__credit').length), 'Démo : le crédit n’est pas dans les commandes');
        assert.match(credit.textContent, /^Sintel \(2010\) — © Blender Foundation, durian\.blender\.org\. CC BY 3\.0 · Wikimedia Commons$/);
        const link = credit.querySelectorAllByClass('theater__credit-link')[0];
        assert.ok(link, 'Démo : la licence est un lien');
        assert.equal(link.getAttribute('href'), 'https://creativecommons.org/licenses/by/3.0/');
        assert.equal(link.getAttribute('target'), '_blank');
        // commandes cachées : le crédit reste (aucune règle .is-idle ne le vise, et il ne vit pas dans .theater__bottom)
        theaterEl.classList.add('is-idle');
        assert.ok(globalThis.document.getElementById('osd-credit'), 'Démo : le crédit reste quand les commandes se cachent');
        const css = fs.readFileSync(path.join(__dirname, '../src/theme.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        assert.ok(!/\.theater__credit[^{]*\{[^}]*(?:display:\s*none|opacity:\s*0[;\s])/.test(css), 'Démo : le crédit n’est jamais masqué par le thème');
        assert.ok(!/is-idle[^{]*theater__credit/.test(css), 'Démo : aucune règle de repos ne vise le crédit');
        // tout ce qui s'affiche en haut du lecteur se place sous le crédit, à sa hauteur mesurée (une à plusieurs lignes)
        for (const cls of ['theater__top', 'theater__format', 'theater__corner-badges', 'theater__speed-pill', 'theater__stats']) {
            const rule = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].find((m) => m[1].split(',').some((s) => s.trim() === `.theater.has-credit .${cls}`));
            assert.ok(rule && /--credit-(?:h|end)/.test(rule[2]), `Démo : .${cls} passe sous le crédit`);
        }
        theaterEl.classList.remove('is-idle');
        // une vidéo de démo que son site refuse : ni session expirée, ni serveur, ni conversion, et « Réessayer » reste
        const proto = Object.getPrototypeOf(theaterEl);
        proto.querySelector = function (sel) { return /^\.[\w-]+$/.test(sel) ? this.querySelectorAllByClass(sel.slice(1))[0] || null : null; };
        for (const [category, http] of [['auth', 403], ['missing', 404], ['server', 503], ['format', 0]]) {
            app.showPlaybackError({ category, code: 'ERREUR', http });
            const cards = theaterEl.querySelectorAllByClass('playback-error');
            assert.equal(cards.length, 1, `Démo : une seule carte d’erreur (${category})`);
            assert.match(cards[0].textContent, /La vidéo de démonstration ne peut pas être lue/);
            assert.ok(!/session|Jellyfin|NAS|convertie|720p/.test(cards[0].textContent), `Démo : l’explication d’un serveur ne sert pas ici (${category})`);
            assert.match(cards[0].textContent, /Réessayer/);
        }
        delete proto.querySelector;
        await app.closePlayback();
        assert.equal(theaterEl.querySelectorAllByClass('theater__credit').length, 0, 'Démo : le crédit part avec le lecteur');
        // un titre qui n'est pas de la démo n'a pas de ligne de crédit
        await app.playLocalVideo({ id: 'local:essai', path: 'offline://essai.mp4', title: 'Essai', durationSec: 600, isOfflineCopy: true });
        assert.equal(theaterEl.querySelectorAllByClass('theater__credit').length, 0, 'Hors démo : pas de ligne de crédit');
        assert.equal(theaterEl.classList.contains('has-credit'), false, 'Hors démo : la barre du haut à sa place');
        await app.closePlayback();
        await app.setDemoMode(false);
        globalThis.window.innerWidth = 393;
        globalThis.window.innerHeight = 852;
    }

    // 16. Kaona Video Rename + Kaona Music Living Cover & Anti-Spoiler Policy
    const tauriConf = JSON.parse(fs.readFileSync(path.join(__dirname, '../src-tauri/tauri.conf.json'), 'utf8'));
    // 13 nov. : le nom affiché devient « Kaolu Player » (Lucas : « partout ») ; productName reste « Kaona Video »,
    // l'identité de l'installation Windows (dossier, raccourci) que les mises à jour remplacent.
    assert.equal(tauriConf.productName, 'Kaona Video', 'productName reste "Kaona Video" (installation Windows)');
    assert.equal(tauriConf.app.windows[0].title, 'Kaolu Player', 'Le titre de la fenêtre doit être "Kaolu Player"');
    assert.ok(indexHtml.includes('<title>Kaolu Player</title>'), 'index.html doit avoir <title>Kaolu Player</title>');

    // Verify 7 Kaona Themes, 9 Swatches & Living Cover palette extraction
    assert.equal(THEMES.length, 7);
    assert.equal(ACCENT_SWATCHES.length, 9);
    const seedPal = paletteFromSeed('Dune : Deuxième Partie');
    assert.equal(seedPal.length, 3);
    const surfaces = deriveDynamicSurfaces(seedPal[0]);
    assert.ok(surfaces.bgHex.startsWith('#'));
    const themeMgr = createThemeManager({ db: iosDb, root: kaonaShell });
    await themeMgr.load();
    // 0.3.22 : les Couleurs vivantes (affiche vivante, teinte des cartes) sont coupées par défaut.
    assert.equal(themeMgr.livingCover, false, 'L’affiche vivante doit être coupée par défaut');
    assert.equal(themeMgr.cardTint, false, 'La teinte des cartes doit être coupée par défaut');
    assert.notEqual(docEl.getAttribute('data-living'), 'on');

    // Verify Anti-Spoiler Episode Mapping & Search query
    let lastSearchUrl = '';
    const mockClient = createJellyfinClient({
        id: 'srv1',
        name: 'NAS',
        url: 'https://jellyfin.example:8920',
        token: 'tok123',
        userId: 'u1',
        fetchImpl: async (url) => {
            lastSearchUrl = String(url);
            const payload = {
                Items: [
                    {
                        Id: 'ep101',
                        Name: 'Le Piège (Spoiler Frame)',
                        Type: 'Episode',
                        SeriesId: 'series99',
                        SeriesName: 'Shōgun',
                        SeriesPrimaryImageTag: 'tagSeries99',
                        ParentBackdropItemId: 'series99',
                        ParentBackdropImageTags: ['bgSeries99'],
                        ImageTags: { Primary: 'tagEpisodeSpoiler101' },
                    },
                ],
            };
            return {
                ok: true,
                status: 200,
                json: async () => payload,
                text: async () => JSON.stringify(payload),
            };
        },
    });
    const nextUpMapped = await mockClient.getNextUpItems(5);
    assert.equal(nextUpMapped.length, 1);
    assert.ok(
        nextUpMapped[0].posterUrl.includes('/Items/series99/Images/Primary'),
        "Anti-spoiler : posterUrl d'un épisode doit TOUJOURS utiliser l'affiche principale de la série (SeriesId) et jamais la capture de l'épisode"
    );
    assert.ok(
        !nextUpMapped[0].posterUrl.includes('ep101'),
        "Anti-spoiler : posterUrl ne doit pas pointer vers l'ID de l'épisode"
    );
    assert.ok(
        nextUpMapped[0].backdropUrl.includes('/Items/series99/Images/Backdrop'),
        "Anti-spoiler : backdropUrl d'un épisode doit utiliser le backdrop de la série"
    );
    assert.ok(
        nextUpMapped[0].episodeThumbUrl.includes('/Items/ep101/Images/Primary'),
        "episodeThumbUrl conserve la vignette d'épisode séparément"
    );

    await mockClient.search('Shogun');
    assert.ok(
        lastSearchUrl.includes('IncludeItemTypes=Movie%2CSeries') && !lastSearchUrl.includes('Episode'),
        'La recherche Jellyfin ne doit interroger que Movie,Series (jamais Episode)'
    );
    assert.ok(
        appJs.includes("includeItemTypes: 'Movie,Series'") && !appJs.includes("includeItemTypes: 'Movie,Series,Episode,Video'"),
        'renderSearch dans app.js ne doit jamais demander les épisodes'
    );
}

// Étape 8 : segments d'Intro Skipper (Jellyfin 12, /MediaSegments), session de lecture, raisons de transcodage.
{
    const segs = parseIntroSegments({
        mediaSegments: {
            Items: [
                { Type: 'Intro', StartTicks: 30 * 1e7, EndTicks: 110 * 1e7 },
                { Type: 'Recap', StartTicks: 0, EndTicks: 25 * 1e7 },
                { Type: 'Outro', StartTicks: 2400 * 1e7, EndTicks: 2520 * 1e7 },
                { Type: 'Preview', StartTicks: 2520 * 1e7, EndTicks: 2580 * 1e7 },
                { Type: 'Commercial', StartTicks: 1000 * 1e7, EndTicks: 1060 * 1e7 },
            ],
        },
    });
    assert.deepEqual(segs.map((s) => [s.type, s.label]), [['intro', "Passer l'intro"], ['recap', 'Passer le résumé'], ['outro', 'Passer le générique'], ['preview', "Passer l'aperçu"]], 'L’aperçu n’est plus un résumé ; pas de pub');

    const asked = [];
    const sessionClient = createJellyfinClient({
        id: 'srv', name: 'NAS', url: 'http://nas:8096', token: 'tok', userId: 'u1', deviceId: 'kaona-video-abc',
        fetchImpl: async (url) => {
            asked.push(url);
            const body = url.includes('/Sessions')
                ? [
                      { NowPlayingItem: { Id: 'other' }, PlayState: { PlayMethod: 'DirectPlay' } },
                      { NowPlayingItem: { Id: 'item42' }, PlayState: { PlayMethod: 'Transcode' }, TranscodingInfo: { TranscodeReasons: ['AudioCodecNotSupported', 'ContainerBitrateExceedsLimit'] } },
                  ]
                : { Items: [] };
            return { ok: true, status: 200, json: async () => body };
        },
    });
    assert.deepEqual(await sessionClient.getSessionPlayback('item42'), { method: 'Transcode', reasons: ['AudioCodecNotSupported', 'ContainerBitrateExceedsLimit'] });
    assert.ok(asked.at(-1).includes('/Sessions?deviceId=kaona-video-abc'), 'Sa propre session seulement');
    assert.equal(await sessionClient.getSessionPlayback('absent'), null);
    await sessionClient.getIntroSegments('item42');
    assert.ok(asked.at(-1).includes('/MediaSegments/item42') && !asked.some((u) => u.includes('IntroTimestamps')), 'Les segments de Jellyfin seulement');

    assert.equal(transcodeReasonsLabel(['AudioCodecNotSupported', 'ContainerBitrateExceedsLimit']), 'codec audio non pris en charge, débit au-dessus de la limite');
    assert.equal(transcodeReasonsLabel('VideoRangeTypeNotSupported,Inconnue'), 'plage dynamique (HDR, DV) non prise en charge, Inconnue');
    assert.equal(playMethodLabel('DirectStream'), 'Direct Stream (remux)');
}

// Étape 7 : « Pour vous » sans les films vus, l'export pour Letterboxd, la date de lecture du flux.
{
    const items = [
        { type: 'Movie', title: 'Dune : Deuxième partie', year: 2024, tmdbId: 693134, imdbId: 'tt15239678', watched: false, rawId: 'jfdune2', serverId: 'srv' },
        { type: 'Movie', title: 'Inception', year: 2010, tmdbId: 27205, imdbId: 'tt1375666', watched: true, lastPlayedAt: '2026-10-28T21:04:00Z' },
        { type: 'Movie', title: 'Arnaques, crimes et "botanique"', year: 1998, tmdbId: 100, imdbId: '', watched: true, lastPlayedAt: '2026-10-30T20:00:00Z' },
        { type: 'Episode', title: 'Anjin', watched: true, tmdbId: 5 },
    ];
    const lists = forYouLists(
        { surLeNas: [{ tmdbId: 693134, title: 'Dune : Deuxième partie' }, { tmdbId: 27205, title: 'Inception' }], aDemander: [{ tmdbId: 157336, title: 'Interstellar' }] },
        items
    );
    assert.deepEqual(lists.surLeNas.map((f) => [f.tmdbId, f.item && f.item.rawId]), [[693134, 'jfdune2']], 'Inception, déjà vu, écarté ; Dune avec son élément Jellyfin');
    assert.deepEqual(lists.aDemander.map((f) => f.tmdbId), [157336]);
    assert.equal(posterOf('/p.jpg'), 'https://image.tmdb.org/t/p/w342/p.jpg');
    assert.equal(posterOf(null), '');
    assert.equal(
        letterboxdCsv(items),
        'Title,Year,tmdbID,imdbID,WatchedDate\n"Arnaques, crimes et ""botanique""",1998,100,,2026-10-30\nInception,2010,27205,tt1375666,2026-10-28\n',
        'Les films vus seulement, le plus récent d’abord, au format d’import de Letterboxd'
    );
    const now = Date.parse('2026-11-01T20:00:00Z');
    assert.equal(readAgoLabel(null, now), 'pas encore lu');
    assert.equal(readAgoLabel(now - 3 * 3600000, now), 'lu il y a 3 h');
    assert.equal(readAgoLabel(now - 30 * 3600000, now), 'lu hier');
    assert.ok(appJs.includes("'#/pour-vous'") && appJs.includes('function voteButtons') && appJs.includes('function renderLetterboxdBlock'), 'La page Pour vous, les pouces, Letterboxd');
    assert.ok(fs.readFileSync(path.join(__dirname, '../src/hosts/host-web.js'), 'utf8').includes('async saveTextFile'), 'L’export dans la version web');
    assert.ok(fs.readFileSync(path.join(__dirname, '../src/hosts/host-tauri.js'), 'utf8').includes("invoke('save_text_file'"), 'L’export dans l’appli');
}

// Import Letterboxd : le .zip ouvert sur l'appareil, ses listes de films seules (jamais profile.csv),
// l'état de l'import, la liste « à voir » sans les films vus.
{
    // Un .zip fait à la main : [nom, texte, compressé ?], puis un commentaire.
    const makeZip = (files, comment = '') => {
        const parts = [];
        const dir = [];
        let offset = 0;
        for (const [name, text, deflate] of files) {
            const raw = Buffer.from(text, 'utf8');
            const data = deflate ? zlib.deflateRawSync(raw) : raw;
            const n = Buffer.from(name, 'utf8');
            const local = Buffer.alloc(30);
            local.writeUInt32LE(0x04034b50, 0);
            local.writeUInt16LE(20, 4);
            local.writeUInt16LE(0x800, 6);
            local.writeUInt16LE(deflate ? 8 : 0, 8);
            local.writeUInt32LE(data.length, 18);
            local.writeUInt32LE(raw.length, 22);
            local.writeUInt16LE(n.length, 26);
            const central = Buffer.alloc(46);
            central.writeUInt32LE(0x02014b50, 0);
            central.writeUInt16LE(20, 4);
            central.writeUInt16LE(20, 6);
            central.writeUInt16LE(0x800, 8);
            central.writeUInt16LE(deflate ? 8 : 0, 10);
            central.writeUInt32LE(data.length, 20);
            central.writeUInt32LE(raw.length, 24);
            central.writeUInt16LE(n.length, 28);
            central.writeUInt32LE(offset, 42);
            parts.push(local, n, data);
            dir.push(central, n);
            offset += 30 + n.length + data.length;
        }
        const central = Buffer.concat(dir);
        const note = Buffer.from(comment, 'utf8');
        const end = Buffer.alloc(22);
        end.writeUInt32LE(0x06054b50, 0);
        end.writeUInt16LE(files.length, 8);
        end.writeUInt16LE(files.length, 10);
        end.writeUInt32LE(central.length, 12);
        end.writeUInt32LE(offset, 16);
        end.writeUInt16LE(note.length, 20);
        return new Uint8Array(Buffer.concat([...parts, central, end, note]));
    };
    const zip = makeZip(
        [
            ['profile.csv', 'Date Joined,Username,Given Name\n2020-01-01,lucas_lb,Lucas\n', true],
            ['watched.csv', '\uFEFFDate,Name,Year,Letterboxd URI\n2024-01-01,Amélie,2001,https://boxd.it/1\n', true],
            ['watchlist.csv', 'Date,Name,Year,Letterboxd URI\n', false],
            ['likes/films.csv', 'Date,Name,Year,Letterboxd URI\n2024-01-02,Amélie,2001,https://boxd.it/1\n', true],
            ['deleted/diary.csv', 'Date,Name\n', true],
        ],
        'export Letterboxd'
    );
    assert.deepEqual(zipEntries(zip).map((e) => [e.name, e.method]), [['profile.csv', 8], ['watched.csv', 8], ['watchlist.csv', 0], ['likes/films.csv', 8], ['deleted/diary.csv', 8]]);
    const files = await readLetterboxdExport(zip.buffer);
    assert.deepEqual(Object.keys(files).sort(), ['likes/films.csv', 'watched.csv', 'watchlist.csv'], 'Jamais profile.csv ni le reste du .zip');
    assert.equal(files['watched.csv'], 'Date,Name,Year,Letterboxd URI\n2024-01-01,Amélie,2001,https://boxd.it/1\n', 'Décompressé, accents compris, sans BOM');
    const nested = await readLetterboxdExport(makeZip([['letterboxd-lucas/watched.csv', 'Date,Name\n', true], ['letterboxd-lucas/profile.csv', 'x', false]]));
    assert.deepEqual(Object.keys(nested), ['watched.csv'], 'Un export rezippé dans son dossier');
    await assert.rejects(readLetterboxdExport(makeZip([['photo.jpg', 'x', false]])), /pas un export Letterboxd/);
    assert.throws(() => zipEntries(new Uint8Array(100)), /illisible/);

    assert.equal(letterboxdImportLabel(null), 'Aucun export importé.');
    const at = Date.parse('2026-11-02T15:00:00Z');
    assert.equal(
        letterboxdImportLabel({ importedAt: at, films: 307, watchlist: 18, total: 323, found: 100, waiting: 200 }),
        'Export du 2 novembre : 307 films vus, 18 à voir. Recherche des films sur TMDB : 123 sur 323…'
    );
    assert.equal(letterboxdImportLabel({ importedAt: at, films: 1, watchlist: 0, total: 1, found: 1, waiting: 0 }), 'Export du 2 novembre : 1 film vu, 0 à voir ; 1 sur 1 trouvés sur TMDB.');

    const mine = forYouLists({ aVoir: [{ tmdbId: 693134, status: 'disponible' }, { tmdbId: 27205, status: 'disponible' }, { tmdbId: 157336, status: null }] }, [
        { type: 'Movie', title: 'Dune : Deuxième partie', tmdbId: 693134, watched: false, rawId: 'jfdune2' },
        { type: 'Movie', title: 'Inception', tmdbId: 27205, watched: true },
    ]);
    assert.deepEqual(mine.aVoir.map((f) => [f.tmdbId, f.item && f.item.rawId]), [[693134, 'jfdune2'], [157336, null]], 'Sans les films vus dans Jellyfin');
    assert.ok(appJs.includes('readLetterboxdExport(await file.arrayBuffer())') && appJs.includes("section('À voir'"), 'L’import dans « Mon profil », la liste dans « Pour vous »');
}

// Étape 4 : les pistes nommées en français, les tâches de l'admin et leurs avis, les menus du lecteur.
{
    assert.equal(langName('fre'), 'Français');
    assert.equal(langName('fr'), 'Français', 'Le code à deux lettres de kaona-api aussi');
    assert.equal(langName('und'), 'Langue inconnue');
    assert.equal(trackName({ lang: 'fre', title: 'VFF' }), 'Français · VFF');
    assert.equal(trackName({ lang: 'eng', title: 'English' }), 'Anglais', 'Un titre qui ne dit que la langue');
    assert.equal(trackName({ lang: 'fre', title: 'French - Dolby Digital - 5.1 - Default' }), 'Français', 'Pas le long titre de Jellyfin');
    assert.equal(trackName({ lang: 'und', title: 'Japanese' }), 'Japonais', 'La langue dite par le titre');
    assert.equal(trackName({ lang: 'eng', title: 'Commentaire du réalisateur' }), 'Anglais · Commentaire du réalisateur');
    assert.equal(trackName({ lang: 'fre', forced: true }), 'Français · forcés');

    const version = { kind: 'version', title: 'Dune (2021)', lang: 'fr', state: 'telechargement', progress: 60, message: 'reste 00:42:00' };
    assert.equal(taskLine(version), 'version avec l’audio en français · téléchargement 60 % · reste 00:42:00');
    assert.equal(taskNoticeText({ ...version, state: 'prete', message: 'piste audio en français présente' }), 'La version avec l’audio en français est prête.');
    assert.equal(
        taskNoticeText({ ...version, state: 'prete', message: 'attention : pas de piste audio en français dans ce fichier' }),
        'La nouvelle version est prête, mais sans piste audio en français.'
    );
    assert.equal(taskNoticeText({ kind: 'sous-titres', lang: 'en', state: 'prete' }), 'Les sous-titres en anglais sont prêts.');
    assert.equal(taskNoticeText({ kind: 'version', lang: '', state: 'echec', message: 'échec du téléchargement' }), 'Échec : échec du téléchargement.');

    // Des lignes de menu avec leur icône, sans points de suspension ni nom d'outil (retours de Lucas, 13 nov.).
    assert.ok(
        appJs.includes("'Trouver une autre langue'") && appJs.includes("'Demander une autre langue'") && appJs.includes("'Trouver des sous-titres'") && appJs.includes("'Demander des sous-titres'"),
        'Les menus Audio et Sous-titres'
    );
    assert.ok(appJs.includes("'Trouver une meilleure version'") && !/\((Bazarr|Radarr)\)…/.test(appJs), 'Plus de « Chercher (Bazarr)… » ni de « Meilleure version (Radarr)… » dans le lecteur');
    assert.ok(appJs.includes("'/admin/v1/taches'") && appJs.includes('Recharger ici') && appJs.includes('Me prévenir quand Bazarr en trouve'), 'Les tâches et leurs avis');
}

// Étape 9 : « Cet appareil », le mode nuit, la veille du lecteur, l'anti-marquage OLED.
{
    const win = deviceSections({
        mpv: { available: true, version: '0.39', renderer: 'gpu-next' },
        displayHdr: { supported: true, enabled: false, bitsPerChannel: 10, refreshHz: 119.88 },
        screen: { width: 1920, height: 1080, dpr: 2, hdr: false },
        audioExclusive: true,
    });
    assert.deepEqual(win.map((s) => s.title), ['Lecteur', 'Écran', 'Vidéo', 'Audio']);
    const rows = Object.fromEntries(win.flatMap((s) => s.rows));
    assert.equal(rows['Définition'], '3840 × 2160');
    assert.equal(rows.HDR, 'pris en charge, désactivé dans Windows');
    assert.equal(rows['Fréquence'], '119.88 Hz');
    assert.equal(rows['Mode nuit'], 'disponible : le son est alors décodé ici');
    const tv = Object.fromEntries(deviceSections({ androidCaps: { dolbyVision: true, hevcMain10: true, eac3: false } }).flatMap((s) => s.rows));
    assert.deepEqual([tv.Moteur, tv['Dolby Vision'], tv['E-AC3 (Dolby Digital+)']], ['lecteur natif Android (Media3)', 'oui', 'non : converti par le serveur']);
    assert.match(tv['DTS, TrueHD'], /^non : convertis par le serveur/);
    // Les vraies capacités (getCapabilitiesJson) : le décodeur de l'appareil, sinon l'extension FFmpeg.
    const phone = Object.fromEntries(deviceSections({ androidCaps: { eac3: true, eac3Hardware: false, ffmpegExt: true } }).flatMap((s) => s.rows));
    assert.equal(phone['E-AC3 (Dolby Digital+)'], 'oui, par FFmpeg');
    assert.match(phone['DTS, TrueHD'], /^oui, par FFmpeg/);
    const fakeMc = { decodingInfo: async (c) => ({ supported: !String((c.video || c.audio).contentType).includes('dvh1'), smooth: true }) };
    const media = await probeMedia(fakeMc);
    const web = Object.fromEntries(deviceSections({ media, screen: { width: 1280, height: 720, hdr: true } }).flatMap((s) => s.rows));
    assert.deepEqual([web['Dolby Vision'], web['AV1'], web.HDR], ['non', 'oui', 'oui']);
    assert.deepEqual(await probeMedia(null), [], 'Sans MediaCapabilities : rien');

    assert.ok(appJs.includes('NIGHT_AF') && appJs.includes("'video:nightMode'"), 'Le mode nuit, retenu sur l’appareil');
    assert.ok(appJs.includes("openPopover === 'sleep'") && appJs.includes("'90'"), 'La veille dans le lecteur, jusqu’à 90 min');
    assert.ok(appJs.includes('is-oled-rest') && appJs.includes('wakeFromOledRest'), 'L’anti-marquage OLED');
}

// Profil Kaona : les pistes choisies au lancement d'une lecture d'après les préférences du profil.
{
    const audios = [
        { mpvAid: 1, lang: 'eng', isDefault: true },
        { mpvAid: 2, lang: 'fra', isDefault: false },
    ];
    const subs = [
        { mpvSid: 1, lang: 'fre', isForced: true, isDefault: false },
        { mpvSid: 2, lang: 'fre', isForced: false, isDefault: false, isAiWhisper: true },
        { mpvSid: 3, lang: 'fre', isForced: false, isDefault: false },
        { mpvSid: 4, lang: 'eng', isForced: false, isDefault: true },
        { mpvSid: null, lang: 'jpn', isForced: false, isExternal: true, externalUrl: 'http://nas/sub.srt' },
    ];
    assert.equal(pickTracksForProfile(audios, subs, normalizeProfilePrefs(null)), null, 'Profil sans préférence : le fichier décide');
    assert.ok(sameLang('fre', 'fra') && sameLang('FR', 'fre') && !sameLang('fre', 'eng') && !sameLang('', ''));
    assert.deepEqual(pickTracksForProfile(audios, subs, { audioLang: 'fre', forcedOnly: true }), { aid: '2', sid: '1' }, 'VF et ses sous-titres forcés');
    assert.deepEqual(pickTracksForProfile(audios, subs, { subtitleLang: 'fre' }), { aid: '1', sid: '3' }, 'VO sous-titrée : les officiels avant Whisper');
    assert.deepEqual(pickTracksForProfile(audios, subs, { audioLang: 'fre', subtitleLang: 'fre' }), { aid: '2', sid: '1' }, 'Audio déjà en français : les forcés seulement');
    assert.deepEqual(pickTracksForProfile(audios, subs, { audioLang: 'jpn', subtitleLang: 'jpn' }), { aid: '1', sid: 'ext:4' }, 'Sous-titres externes : ext:<index>');
    assert.deepEqual(pickTracksForProfile(audios, subs, { forcedOnly: true }), { aid: '1', sid: 'no' }, 'Pas de forcés dans la langue de l’audio : rien');
    assert.equal(normalizeProfilePrefs({ blackBars: 'zoom' }).blackBars, 'original');
}

// Étape 11 : le son décodé ici par défaut, l'ampli en option ; les métadonnées HDR que le profil garde.
{
    const { audioOutputOptions, normalizeAmpFormats, DEFAULT_AMP_FORMATS, LEGACY_AMP_FORMATS } = await import('../src/app/audio-output.js');
    const { hdrMetadataToKeep } = await import('../src/app/profile.js');

    assert.deepEqual(audioOutputOptions(), { audioExclusive: false, audioSpdif: '' }, 'Sans ampli : tout est décodé ici');
    assert.deepEqual(audioOutputOptions({ amp: true, formats: ['dts-hd', 'ac3', 'mp3'] }), { audioExclusive: true, audioSpdif: 'ac3,dts-hd' }, 'Les formats cochés, dans l’ordre, rien d’inconnu');
    assert.deepEqual(audioOutputOptions({ amp: true, formats: ['ac3'], night: true }), { audioExclusive: true, audioSpdif: '' }, 'Le mode nuit décode le son');
    assert.deepEqual(normalizeAmpFormats(null), DEFAULT_AMP_FORMATS);
    assert.deepEqual(normalizeAmpFormats(null, LEGACY_AMP_FORMATS), ['ac3', 'eac3', 'truehd', 'dts-hd'], 'L’ancienne sortie exclusive garde ses formats');
    assert.deepEqual(normalizeAmpFormats([]), [], 'Aucun format coché : tout décodé');

    const amp = Object.fromEntries(deviceSections({ mpv: { available: true }, audioExclusive: true, ampFormats: ['ac3', 'truehd'] }).flatMap((s) => s.rows));
    assert.equal(amp.Sortie, 'ampli : Dolby Digital, Dolby TrueHD (Atmos) partent tels quels, le reste est décodé ici');
    const here = Object.fromEntries(deviceSections({ mpv: { available: true } }).flatMap((s) => s.rows));
    assert.equal(here.Sortie, 'décodée ici : mpv décode tout, TrueHD et DTS-HD compris');

    const prefs = normalizeProfilePrefs(null);
    assert.deepEqual([prefs.dolbyVision, prefs.hdr10Plus, prefs.hdrPriority], [true, true, 'dv'], 'Les deux gardés, le Dolby Vision d’abord');
    assert.deepEqual(
        Object.values(normalizeProfilePrefs({ dolbyVision: false, hdr10Plus: 0, hdrPriority: 'hdr10' })).slice(4),
        [false, true, 'dv'],
        'Seul false retire ; une priorité inconnue redevient dv'
    );

    // Ce que Jellyfin dit du fichier : un hybride Dolby Vision 8.1 + HDR10+, un profil 5, un 8.1 seul, un HDR10+ seul.
    const video = (stream) => inspectMediaStreams({ MediaSources: [{ Id: 'm', MediaStreams: [{ Type: 'Video', Codec: 'hevc', Width: 3840, Height: 2160, ...stream }] }] });
    const hybrid = video({ VideoRangeType: 'DOVIWithHDR10Plus', DvProfile: 8, DvBlSignalCompatibilityId: 1 });
    assert.deepEqual([hybrid.isDolbyVision, hybrid.dvStrippable, hybrid.hasHdr10Plus, hybrid.hdrType], [true, true, true, 'Dolby Vision · HDR10+']);
    const p5 = video({ VideoRangeType: 'DOVI', DvProfile: 5, DvBlSignalCompatibilityId: 0 });
    assert.deepEqual([p5.isDolbyVision, p5.dvStrippable, p5.hasHdr10Plus], [true, false, false], 'Profil 5 : rien sous le Dolby Vision');
    const p81 = video({ VideoRangeType: 'DOVIWithHDR10', DvProfile: 8, DvBlSignalCompatibilityId: 1 });
    assert.deepEqual([p81.dvStrippable, p81.hasHdr10Plus, p81.hdrType], [true, false, 'Dolby Vision · HDR10']);
    const plus = video({ VideoRangeType: 'HDR10Plus' });
    assert.deepEqual([plus.isDolbyVision, plus.hasHdr10Plus, plus.hdrType], [false, true, 'HDR10+']);
    const sdr = video({ VideoRangeType: 'SDR' });

    const keep = (p, file) => hdrMetadataToKeep(normalizeProfilePrefs(p), file);
    const all = { dolbyVision: true, hdr10Plus: true };
    assert.deepEqual(keep(null, sdr), all, 'SDR : aucun filtre');
    assert.deepEqual(keep({ dolbyVision: false, hdr10Plus: false }, sdr), all, 'Rien à retirer d’un fichier qui n’en a pas');
    assert.deepEqual(keep(null, p81), all);
    assert.deepEqual(keep({ dolbyVision: false }, p81), { dolbyVision: false, hdr10Plus: true }, 'Sans Dolby Vision : l’HDR10 dessous');
    assert.deepEqual(keep({ dolbyVision: false }, p5), all, 'Jamais retiré d’un profil 5');
    assert.deepEqual(keep({ dolbyVision: false }, { ...p81, dvStrippable: false }), all, 'Ni d’un profil inconnu');
    assert.deepEqual(keep(null, hybrid), { dolbyVision: true, hdr10Plus: false }, 'Les deux : le Dolby Vision d’abord');
    assert.deepEqual(keep({ hdrPriority: 'hdr10plus' }, hybrid), { dolbyVision: false, hdr10Plus: true }, 'Ou l’HDR10+ d’abord');
    assert.deepEqual(keep({ hdr10Plus: false }, hybrid), { dolbyVision: true, hdr10Plus: false });
    assert.deepEqual(keep({ dolbyVision: false, hdr10Plus: false }, hybrid), { dolbyVision: false, hdr10Plus: false }, 'Ni l’un ni l’autre : l’HDR10');
    assert.deepEqual(keep({ hdr10Plus: false }, plus), { dolbyVision: true, hdr10Plus: false });
    assert.deepEqual(keep({ dolbyVision: false }, {}), all, 'Un fichier local : Jellyfin n’en dit rien, tout reste');

    assert.ok(appJs.includes('...mpvOutputOptions(session)') && appJs.includes('...mpvOutputOptions(activeSession)'), 'Chaque lancement de mpv reçoit la sortie audio et les métadonnées HDR');
    assert.ok(appJs.includes("'video:ampFormats'") && appJs.includes('renderAmpFormats()'), 'Les formats de l’ampli, retenus sur l’appareil');
    const mpvRs = fs.readFileSync(path.join(__dirname, '../src-tauri/src/mpv.rs'), 'utf8');
    assert.ok(!mpvRs.includes('let _ = api.set_option(ctx, "audio-spdif"'), 'Plus de son brut forcé à la création de mpv');
    assert.ok(mpvRs.includes('pub audio_spdif: Option<String>') && mpvRs.includes('hdr_metadata_filter('), 'mpv_play règle audio-spdif et le filtre HDR');
}

// MediaInfo dans le tableau de bord : les colonnes au choix et le panneau « Informations du fichier ».
{
    const lib = await import('../src/app/library.js');
    // Ce que kaona-api donne (src/mediainfo.js, summarize) pour un Dolby Vision 8.1 sur HDR10 en DTS-HD MA.
    const summary = {
        general: { format: 'Matroska', duration: 10140.5, bitrate: 14000000, title: 'Le Phare Bleu (2021) UHD', encodedDate: '2021-05-04 10:00:00 UTC', application: 'mkvmerge v70.0.0' },
        video: {
            format: 'HEVC', profile: 'Main 10', width: 3840, height: 2160, frameRate: 23.976, bitDepth: 10, bitrate: 6500000,
            hdrFormat: 'Dolby Vision / SMPTE ST 2086', hdrProfile: 'dvhe.08 / ', hdrLevel: '06 / ', hdrSettings: 'BL+RPU / ', hdrCompatibility: 'HDR10 / HDR10',
            transfer: 'PQ', primaries: 'BT.2020', masteringPrimaries: 'Display P3', masteringLuminance: 'min: 0.0050 cd/m2, max: 4000 cd/m2', maxCll: 1000, maxFall: 400, encoder: 'x265',
        },
        audio: [
            { format: 'DTS', commercial: 'DTS-HD Master Audio', features: 'XLL', channels: 6, layout: 'C L R Ls Rs LFE', bitrate: 3500000, language: 'fr', title: 'VFF', default: true, forced: false },
            { format: 'E-AC-3', commercial: 'Dolby Digital Plus with Dolby Atmos', features: 'JOC', channels: 6, language: 'en', default: false, forced: false },
        ],
        text: [{ format: 'PGS', language: 'fr', title: '', default: false, forced: true }],
        chapters: 2,
    };
    const item = (id, name, mi, extra = {}) => ({
        Id: id, Type: 'Movie', Name: name, RunTimeTicks: 101405000000,
        MediaSources: [{ Id: `s${id}`, Size: 16.3e9, Container: 'mkv', MediaStreams: [{ Type: 'Video', Codec: 'hevc', Width: 3840, Height: 2160, BitDepth: 10 }], ...(mi ? { MediaInfo: mi } : {}) }],
        ...extra,
    });
    const rows = lib.buildLibraryRows([item('1', 'Le Phare Bleu', summary), item('2', 'Les Monts Clairs', null)]);
    assert.deepEqual([rows[0].width, rows[0].height, Math.round(rows[0].durationSec)], [3840, 2160, 10141]);
    assert.equal(rows[0].mi.video.maxCll, 1000);
    assert.equal(rows[1].mi, null, 'pas encore lu par MediaInfo');

    assert.equal(lib.miHdrLabel(summary.video), 'Dolby Vision 8.1 (BL+RPU) · HDR10');
    assert.equal(lib.miHdrLabel({ hdrFormat: 'Dolby Vision', hdrProfile: 'dvhe.05', hdrSettings: 'BL+RPU', hdrCompatibility: '' }), 'Dolby Vision 5 (BL+RPU)');
    assert.equal(lib.miHdrLabel({ hdrFormat: 'Dolby Vision / SMPTE ST 2094 App 4', hdrProfile: 'dvhe.08 / ', hdrSettings: 'BL+RPU / ', hdrCompatibility: 'HDR10 / HDR10+ Profile B' }), 'Dolby Vision 8.1 (BL+RPU) · HDR10+', 'Un hybride Dolby Vision + HDR10+');
    assert.equal(lib.miHdrLabel({ hdrFormat: 'SMPTE ST 2094 App 4 / SMPTE ST 2086', hdrCompatibility: 'HDR10+ Profile A / HDR10' }), 'HDR10+', 'HDR10+ dit déjà HDR10');
    assert.equal(lib.miHdrLabel({ transfer: 'BT.709' }), 'SDR');
    assert.equal(lib.miHdrLabel({ transfer: 'HLG' }), 'HLG');
    assert.equal(lib.miLuminanceLabel(summary.video), '0,005 – 4000 nits');
    assert.equal(lib.miCllLabel(summary.video), '1000 / 400');
    assert.equal(lib.rateLabel(6500000), '6,5 Mb/s');
    assert.equal(lib.miDateLabel('2021-05-04 10:00:00 UTC'), '04/05/2021');
    assert.deepEqual(summary.audio.map(lib.miAudioLabel), ['DTS-HD MA 5.1', 'E-AC-3 Atmos 5.1']);
    assert.equal(lib.miAudioLabel({ format: 'MLP FBA', commercial: 'Dolby TrueHD with Dolby Atmos', channels: 8 }), 'TrueHD Atmos 7.1');
    assert.equal(lib.miAudioLabel({ format: 'AC-3', commercial: 'Dolby Digital', channels: 2 }), 'AC-3 2.0');

    const ids = lib.LIBRARY_COLUMNS.map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length, 'Des colonnes toutes différentes');
    assert.deepEqual(lib.normalizeLibraryColumns(null), lib.DEFAULT_LIBRARY_COLUMNS, 'Rien de choisi : les colonnes de départ');
    assert.deepEqual(lib.normalizeLibraryColumns(['cll', 'video', 'inconnue']), ['video', 'cll'], 'Dans l’ordre du tableau, rien d’inconnu');
    const col = (id) => lib.LIBRARY_COLUMNS.find((c) => c.id === id);
    assert.deepEqual(['hdr', 'cll', 'luminance', 'videoBitrate', 'audioDetail', 'encoder', 'definition'].map((id) => col(id).text(rows[0])), [
        'Dolby Vision 8.1 (BL+RPU) · HDR10', '1000 / 400', '0,005 – 4000 nits', '6,5 Mb/s', 'DTS-HD MA 5.1 · E-AC-3 Atmos 5.1', 'x265', '3840×2160',
    ]);
    assert.equal(col('hdr').text(rows[1]), '', 'Une case vide tant que MediaInfo n’a pas lu le fichier');
    assert.deepEqual(lib.sortLibraryRows(rows, 'cll', 'desc').map((r) => r.title), ['Le Phare Bleu', 'Les Monts Clairs'], 'Triable par MaxCLL');
    assert.deepEqual(lib.sortLibraryRows(rows, 'cll', 'asc').map((r) => r.title), ['Les Monts Clairs', 'Le Phare Bleu']);

    const sections = lib.mediaInfoSections({ summary, tracks: [], size: 16.3e9 });
    assert.deepEqual(sections.map((s) => s.title), ['Général', 'Vidéo', 'Audio 1', 'Audio 2', 'Sous-titres', 'Chapitres']);
    const rowsOf = (title) => Object.fromEntries(sections.find((s) => s.title === title).rows);
    assert.equal(rowsOf('Vidéo')['Plage dynamique'], 'Dolby Vision 8.1 (BL+RPU) · HDR10');
    assert.equal(rowsOf('Vidéo')['MaxCLL / MaxFALL'], '1000 / 400');
    assert.equal(rowsOf('Général').Taille, '15.2 Go');
    assert.equal(rowsOf('Audio 1').Langue, 'Français');
    assert.equal(rowsOf('Audio 1').Piste, 'par défaut');
    assert.deepEqual(sections.find((s) => s.title === 'Sous-titres').rows, [['Français', 'PGS · forcés']]);
    const tracks = [
        { '@type': 'General', Format: 'Matroska', FileSize: '17500000000' },
        { '@type': 'Audio', '@typeorder': '1', Format: 'DTS' },
        { '@type': 'Audio', '@typeorder': '2', Format: 'E-AC-3' },
        { '@type': 'Menu', extra: { _00_00_00_000: 'Chapitre 1', _00_10_00_000: 'Chapitre 2' } },
    ];
    const all = lib.mediaInfoSections({ summary, tracks }, { all: true });
    assert.deepEqual(all.map((s) => s.title), ['Général', 'Audio 1', 'Audio 2', 'Chapitres'], 'Tout afficher : chaque piste de MediaInfo');
    assert.deepEqual(all[0].rows, [['Format', 'Matroska'], ['FileSize', '17500000000']]);
    assert.deepEqual(all[3].rows, [['00:00:00.000', 'Chapitre 1'], ['00:10:00.000', 'Chapitre 2']]);

    assert.ok(appJs.includes('openFileInfoPanel(r)') && appJs.includes('`/mediainfo/${encodeURIComponent(r.id)}`') && appJs.includes('?texte=1'), 'Le panneau « Informations du fichier »');
    assert.ok(appJs.includes("'video:adminColumns'") && appJs.includes('openColumnsMenu(e, draw)') && appJs.includes('onContextmenu'), 'Les colonnes au clic droit, retenues sur l’appareil');
}

// Client Kaolu Account : le profil ouvert par le compte Jellyfin, ses préférences, les routes admin sur leur port.
{
    const store = new Map();
    const fakeDb = { settings: { get: async (k, d) => (store.has(k) ? store.get(k) : d), set: async (k, v) => { store.set(k, v); } } };
    const calls = [];
    const jf = { serverId: 'srv', userId: 'jf1', name: 'Camille', admin: true };
    const fakeFetch = async (url, init = {}) => {
        calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
        const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
        if (url.endsWith('/v1/auth/jellyfin')) {
            return init.headers.Authorization
                ? json(200, { ok: true, linked: true, user: { id: 'u_mail', email: 'camille@example.org', handle: 'camille' }, jellyfin: jf })
                : json(200, { token: 'kaona-session', user: { id: 'u_jf', email: null, handle: 'camille' }, expiresAt: 1, jellyfin: jf });
        }
        if (url.endsWith('/v1/me/profile-prefs')) return json(200, { audioLang: 'fre', subtitleLang: '', forcedOnly: true, blackBars: 'original', updatedAt: 1 });
        if (url.endsWith('/admin/v1/moi')) return json(200, { admin: true });
        return json(404, { error: 'route inconnue' });
    };
    const kc = createKaonaClient({ db: fakeDb, baseUrl: 'https://api.test', adminUrl: 'https://admin.test:8443/', fetchImpl: fakeFetch });
    await kc.signInWithJellyfin({ serverId: 'srv', token: 'jellyfin-token', device: 'Kaona Video (test)', localServerId: 'jf_local' });
    assert.equal(calls[0].url, 'https://api.test/v1/auth/jellyfin');
    assert.equal(calls[0].headers.Authorization, undefined, 'Connexion par Jellyfin : sans session Kaona');
    assert.deepEqual(calls[0].body, { serverId: 'srv', token: 'jellyfin-token', device: 'Kaona Video (test)' });
    assert.equal(kc.me().email, null, 'Compte famille : pas d’e-mail');
    assert.deepEqual(kc.jellyfin(), { ...jf, localServerId: 'jf_local' });
    assert.equal(store.get('kaona:session').token, 'kaona-session', 'Session gardée sur l’appareil');
    assert.equal((await kc.getProfilePrefs()).forcedOnly, true);
    await kc.admin('/admin/v1/moi', 'jellyfin-token');
    assert.equal(calls.at(-1).url, 'https://admin.test:8443/admin/v1/moi', 'Les routes admin sur leur propre port');
    assert.equal(calls.at(-1).headers['X-Jellyfin-Token'], 'jellyfin-token');
    assert.equal(calls.at(-1).headers.Authorization, 'Bearer kaona-session');
    await kc.linkJellyfin({ serverId: 'srv', token: 'jellyfin-token', localServerId: 'jf_local' });
    assert.equal(calls.at(-1).headers.Authorization, 'Bearer kaona-session', 'Relier : avec la session du compte à e-mail');
    assert.equal(kc.me().email, 'camille@example.org');
    assert.equal(kc.jellyfin().localServerId, 'jf_local');
    // Un VIP lit le tableau de bord sur le port public, en GET seulement, avec son jeton Jellyfin.
    await kc.vip('/bibliotheque', 'jellyfin-token').catch(() => {});
    assert.equal(calls.at(-1).url, 'https://api.test/v1/video/vip/bibliotheque', 'L’espace VIP sur le port public');
    assert.equal(calls.at(-1).method, 'GET');
    assert.equal(calls.at(-1).headers['X-Jellyfin-Token'], 'jellyfin-token');
    // Sous-titres par Bazarr : un POST sur le port admin, avec un numéro de résultat, jamais l'objet de Bazarr.
    await kc.admin('/admin/v1/sous-titres/abc', 'jellyfin-token', { method: 'POST', body: { searchId: 's1', n: 2 } }).catch(() => {});
    assert.equal(calls.at(-1).url, 'https://admin.test:8443/admin/v1/sous-titres/abc');
    assert.deepEqual(calls.at(-1).body, { searchId: 's1', n: 2 });
    assert.equal(calls.at(-1).headers['Content-Type'], 'application/json');
    // Qualité : un profil demande une meilleure version, sur le port public (un signalement dans Seerr).
    await kc.requestBetterQuality({ tmdbId: 438631, title: 'Dune' }).catch(() => {});
    assert.equal(calls.at(-1).url, 'https://api.test/v1/video/qualite');
    assert.deepEqual(calls.at(-1).body, { tmdbId: 438631, title: 'Dune' });
    // Une autre langue (famille) : de même, avec le type de piste et la langue.
    await kc.requestTrack({ tmdbId: 438631, title: 'Dune', type: 'audio', lang: 'fre' }).catch(() => {});
    assert.equal(calls.at(-1).url, 'https://api.test/v1/video/piste');
    assert.deepEqual(calls.at(-1).body, { tmdbId: 438631, title: 'Dune', type: 'audio', lang: 'fre' });
    // Recommandations : les pouces, Letterboxd, les deux listes et une demande, sur le port public.
    await kc.putVote(438631, { vote: 1, title: 'Dune', year: 2021 }).catch(() => {});
    assert.equal(calls.at(-1).url, 'https://api.test/v1/video/votes/438631');
    assert.equal(calls.at(-1).method, 'PUT');
    assert.deepEqual(calls.at(-1).body, { vote: 1, title: 'Dune', year: 2021 });
    await kc.putLetterboxd('lucas_lb').catch(() => {});
    assert.deepEqual([calls.at(-1).url, calls.at(-1).body], ['https://api.test/v1/me/letterboxd', { username: 'lucas_lb' }]);
    await kc.getRecommendations().catch(() => {});
    assert.equal(calls.at(-1).url, 'https://api.test/v1/video/recommandations');
    await kc.requestFilm({ tmdbId: 157336 }).catch(() => {});
    assert.deepEqual([calls.at(-1).url, calls.at(-1).body], ['https://api.test/v1/video/demande', { tmdbId: 157336 }]);
}

// « Vous regardez » : ce que montre le lecteur à tout le monde.
{
    const session = {
        resolution: '4K UHD',
        dvProfile: 'P7',
        hdrType: 'Dolby Vision · HDR10',
        aid: '2',
        audioTracksMeta: [
            { mpvAid: 1, badge: 'AC3', channels: 6, isDefault: true },
            { mpvAid: 2, badge: 'TrueHD Atmos', channels: 8 },
        ],
        size: 48 * 1073741824,
    };
    assert.equal(watchingLabel(session), '4K · DV P7 · TrueHD Atmos 7.1 · 48.0 Go', 'La piste audio jouée, pas celle par défaut');
    assert.equal(watchingLabel({ ...session, aid: 'auto', dvProfile: '', hdrType: 'HDR10', size: 0 }), '4K · HDR10 · AC3 5.1');
    assert.equal(watchingLabel({ resolution: '1080p', hdrType: 'SDR', audioTracksMeta: [] }), '1080p');
    assert.equal(watchingLabel(null), '');
}

// Jellyfin avec l'autorisation « legacy » coupée (versions récentes) : le jeton dans les adresses s'appelle ApiKey.
{
    const sub = inspectMediaStreams(
        { Id: 'it1', MediaSources: [{ Id: 'ms1', MediaStreams: [{ Type: 'Subtitle', Index: 4, Codec: 'srt', Language: 'fre', IsExternal: true }] }] },
        'http://nas:8096',
        'tok456'
    ).subtitleTracks[0];
    assert.ok(sub.externalUrl.includes('ApiKey=tok456') && !sub.externalUrl.includes('api_key'), 'Sous-titres externes : ApiKey');
}

// Tableau de bord de l'administration : lignes, libellés audio, marqueurs, filtres et tri.
{
    assert.equal(audioCodec({ Codec: 'truehd', Profile: 'Dolby TrueHD + Dolby Atmos' }).name, 'TrueHD Atmos');
    assert.equal(audioCodec({ Codec: 'dts', Profile: 'DTS-HD MA' }).name, 'DTS-HD MA');
    assert.equal(audioCodec({ Codec: 'dts', Profile: 'DTS-HD MA + DTS:X' }).name, 'DTS:X');
    assert.equal(audioCodec({ Codec: 'eac3', Profile: 'Dolby Digital Plus + Dolby Atmos' }).name, 'E-AC-3 Atmos');
    assert.equal(audioCodec({ Codec: 'dts' }).name, 'DTS');
    assert.equal(channelsLabel({ ChannelLayout: '5.1(side)' }), '5.1');
    assert.equal(channelsLabel({ Channels: 8 }), '7.1');
    assert.equal(langShort('fra'), 'FR');
    assert.equal(langShort('jpn'), 'JA');
    assert.equal(langShort(''), '?');

    const items = [
        { Id: 'm1', Type: 'Movie', Name: 'Dune', ProductionYear: 2021, DateCreated: '2026-10-30T10:00:00Z', LastPlayedDate: '2026-10-20T21:00:00Z',
          MediaSources: [{ Container: 'mkv', Size: 52e9, Bitrate: 78e6, Path: '/home/user/videos/Dune (2021).mkv', MediaStreams: [
              { Type: 'Video', Codec: 'hevc', Width: 3840, Height: 2160, BitDepth: 10, VideoRangeType: 'DOVIWithHDR10', DvProfile: 7 },
              { Type: 'Audio', Codec: 'truehd', Profile: 'Dolby TrueHD + Dolby Atmos', Channels: 8, ChannelLayout: '7.1', Language: 'eng' },
              { Type: 'Audio', Codec: 'ac3', Channels: 6, Language: 'fre' },
              { Type: 'Subtitle', Codec: 'pgssub', Language: 'fre', IsForced: true },
          ] }] },
        { Id: 'm2', Type: 'Movie', Name: 'Heat', ProductionYear: 1995, DateCreated: '2026-10-20T10:00:00Z', LastPlayedDate: null,
          MediaSources: [{ Container: 'mkv', MediaStreams: [
              { Type: 'Video', Codec: 'h264', Width: 1920, Height: 1080, VideoRangeType: 'SDR' },
              { Type: 'Audio', Codec: 'dts', Profile: 'DTS-HD MA', Channels: 6, Language: 'fre' },
          ] }, { Container: 'mkv', MediaStreams: [] }] },
        { Id: 'e1', Type: 'Episode', Name: 'Pilote', SeriesName: 'Shōgun', ParentIndexNumber: 1, IndexNumber: 1, DateCreated: '2026-10-10T10:00:00Z',
          MediaSources: [{ Container: 'mp4', MediaStreams: [
              { Type: 'Video', Codec: 'hevc', Width: 1920, Height: 1080, VideoRangeType: 'HDR10' },
              { Type: 'Audio', Codec: 'eac3', Channels: 6, Language: 'jpn' },
              { Type: 'Subtitle', Codec: 'srt', Language: 'eng', IsExternal: true },
          ] }] },
    ];
    const rows = buildLibraryRows(items);
    const [dune, heat, shogun] = rows;
    assert.equal(dune.dvProfile, 'P7', 'Même détection que le lecteur');
    assert.equal(dune.range.key, 'dv');
    assert.equal(dune.resolution, '4K UHD');
    assert.deepEqual(dune.audio.map((a) => `${a.label} ${a.short}`), ['TrueHD Atmos 7.1 EN', 'AC-3 5.1 FR']);
    assert.equal(dune.noSubsFrEn, false, 'Des sous-titres FR (forcés)');
    assert.equal(dune.oneAudio, false);
    assert.equal(heat.oneAudio, true, 'Une seule piste audio');
    assert.equal(heat.noSubsFrEn, true, 'Sans sous-titres FR/EN');
    assert.equal(heat.versions, 2);
    assert.equal(heat.range.key, 'sdr');
    assert.deepEqual(shogun.series, { name: 'Shōgun', season: 1, episode: 1 });
    assert.equal(shogun.range.key, 'hdr10');
    assert.equal(shogun.subtitles[0].external, true);
    assert.equal(shogun.noSubsFrEn, false, 'Un sous-titre anglais externe compte');

    const ids = (list) => list.map((r) => r.id);
    assert.deepEqual(ids(filterLibraryRows(rows, { type: 'Movie' })), ['m1', 'm2']);
    assert.deepEqual(ids(filterLibraryRows(rows, { range: 'dv' })), ['m1']);
    assert.deepEqual(ids(filterLibraryRows(rows, { resolution: '1080p' })), ['m2', 'e1']);
    assert.deepEqual(ids(filterLibraryRows(rows, { audio: 'atmos' })), ['m1']);
    assert.deepEqual(ids(filterLibraryRows(rows, { audio: 'dtshd' })), ['m2']);
    assert.deepEqual(ids(filterLibraryRows(rows, { oneAudio: true, noSubsFrEn: true })), ['m2']);
    assert.deepEqual(ids(filterLibraryRows(rows, { q: 'shogun' })), ['e1'], 'Recherche sans accents');
    assert.deepEqual(ids(filterLibraryRows(rows, { q: 'dune (2021).mkv' })), ['m1'], 'Recherche dans le nom du fichier');
    assert.deepEqual(ids(sortLibraryRows(rows, 'dateAdded', 'desc')), ['m1', 'm2', 'e1']);
    assert.deepEqual(ids(sortLibraryRows(rows, 'video', 'desc')), ['m1', 'e1', 'm2'], '4K DV, puis 1080p HDR10, puis 1080p SDR');
    assert.deepEqual(ids(sortLibraryRows(rows, 'lastPlayed', 'desc')), ['m1', 'm2', 'e1'], 'Jamais lus : à la fin');
    assert.equal(lastPlayedLabel(null), 'jamais');
    assert.equal(lastPlayedLabel('2026-10-20T21:00:00Z', Date.parse('2026-11-01T12:00:00Z')), 'il y a 12 j');
    assert.equal(lastPlayedLabel('2026-10-31T21:00:00Z', Date.parse('2026-11-01T12:00:00Z')), 'hier', 'Hier soir : hier, pas aujourd’hui');
    assert.equal(bitrateLabel(78e6), '78 Mb/s');
}

// Mises à jour de l'appli de bureau : une recherche discrète par jour, le bandeau, l'installation.
{
    const { createUpdates } = await import('../src/app/updates.js');
    const store = new Map();
    const db = {
        settings: {
            get: async (k, d) => (store.has(k) ? store.get(k) : d),
            set: async (k, v) => {
                store.set(k, v);
            },
        },
    };
    let next = null;
    let progress = null;
    let installs = 0;
    const platform = {
        canUpdate: true,
        checkUpdate: async () => next,
        installUpdate: async () => {
            installs++;
            progress({ received: 50, total: 100 });
        },
        onUpdateProgress: async (fn) => {
            progress = fn;
            return () => {
                progress = null;
            };
        },
    };
    const toasts = [];
    const timers = [];
    let changes = 0;
    const updates = createUpdates({
        platform,
        db,
        toast: (msg) => toasts.push(msg),
        onChange: () => changes++,
        every: (fn, ms) => timers.push(['every', ms]),
        later: (fn, ms) => timers.push(['later', ms]),
    });
    updates.startup();
    assert.deepEqual(timers, [['every', 3600000], ['later', 8000]], 'chaque heure, et 8 s après le lancement');

    // Rien de neuf : rien à dire en silence, une seule recherche par jour, « à jour » quand on demande.
    assert.equal(await updates.due(), true);
    assert.equal(await updates.due(), false, 'déjà cherché aujourd’hui');
    assert.deepEqual(toasts, []);
    await updates.check();
    assert.deepEqual(toasts, ['Kaolu Player est à jour']);

    // Une version attend : un seul bandeau, même après deux recherches.
    next = { version: '0.3.0', current: '0.2.0', notes: 'Import de l’export Letterboxd' };
    await updates.check({ quiet: true });
    await updates.check({ quiet: true });
    const banners = () => document.body.querySelectorAllByClass('update-banner');
    assert.equal(banners().length, 1);
    assert.match(banners()[0].textContent, /Kaolu Player 0\.3\.0 est disponible\./);
    assert.equal(updates.available.version, '0.3.0');
    assert.equal(await updates.due(), false, 'une version attend déjà');

    // Installer : le bandeau part, l'avancement en pour cent, l'écoute retirée à la fin.
    await updates.install();
    assert.equal(installs, 1);
    assert.equal(banners().length, 0);
    assert.ok(toasts.includes('Mise à jour : 50 %'));
    assert.equal(progress, null);
    assert.equal(updates.installing, false);

    // Un échec est dit, et l'installation ne reste pas « en cours ».
    platform.installUpdate = async () => {
        throw new Error('signature invalide');
    };
    await updates.install();
    assert.equal(toasts.at(-1), 'Mise à jour impossible : signature invalide');
    assert.equal(updates.installing, false);
    assert.ok(changes > 0, 'la carte des Réglages est redessinée');

    // Ce que répond l'appli native se dit dans la langue de l'appli. Android sans l'accord d'installer des applis : la
    // phrase du téléphone vient de KaonaPlugin.kt (par Tauri, « [code] - message », le code ne se voit pas), celle de la
    // TV d'android-video.js. Un téléchargement où plus rien n'arrive : update.rs. Un processus à part : changer de
    // langue touche tout le module.
    {
        const fs = await import('node:fs');
        const { execFileSync } = await import('node:child_process');
        const { fileURLToPath } = await import('node:url');
        const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
        const kt = read('../../src-tauri/gen/android/app/src/main/java/fr/lucasmoreau/kaona/player/KaonaPlugin.kt').match(/canRequestPackageInstalls\(\)\) \{\s*invoke\.reject\("([^"]+)", "([^"]+)"\)/);
        const tv = read('../src/hosts/android-video.js').match(/err === 'permission'\) reject\(new Error\('([^']+)'\)\)/);
        const stalled = read('../../src-tauri/src/update.rs').match(/const STALLED: &str = "([^"]+)";/);
        assert.ok(kt && tv && stalled, 'les trois phrases sont lues');
        const child = `
import assert from 'node:assert/strict';
import { LANGS, TABLES, loadAllLangs, setLang, L } from './src/app/i18n.js';
import { createUpdates } from './src/app/updates.js';
await loadAllLangs();
for (const [error, phrase] of JSON.parse(process.argv[1])) {
    for (const code of LANGS) {
        await setLang(code);
        const said = [];
        const platform = { canUpdate: true, android: true, onUpdateProgress: async () => () => {}, installUpdate: async () => { throw error; } };
        await createUpdates({ platform, db: {}, toast: (m) => said.push(m) }).install();
        const words = code === 'fr' ? phrase : TABLES[code][phrase];
        assert.ok(words, code + ' : phrase absente');
        assert.equal(said.at(-1), L('Mise à jour impossible : {e}', { e: words }), code);
        assert.ok(code === 'fr' || words !== phrase, code + ' : ' + said.at(-1));
    }
}
`;
        const cases = JSON.stringify([[`[${kt[2]}] - ${kt[1]}`, kt[1][0].toLowerCase() + kt[1].slice(1)], [tv[1], tv[1]], [stalled[1], stalled[1]]]);
        execFileSync(process.execPath, ['--input-type=module', '-e', child, cases], { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'inherit' });
    }

    // Le site et les téléphones : ni recherche, ni minuterie, ni message.
    const none = createUpdates({
        platform: { canUpdate: false },
        db,
        toast: () => assert.fail('aucun message'),
        every: () => assert.fail('aucune minuterie'),
        later: () => assert.fail('aucune minuterie'),
    });
    none.startup();
    assert.equal(await none.check(), null);

    // Kaolu Player sur un téléphone Android : le bouton cherche et installe, rien ne part seul, pas de bandeau.
    const said = [];
    let found = { version: '0.5.0', current: '0.4.0', notes: '' };
    let asked = 0;
    let put = 0;
    const phone = createUpdates({
        platform: { canUpdate: true, updatesOnDemand: true, android: true, checkUpdate: async () => (asked++, found), installUpdate: async () => { put++; }, onUpdateProgress: async () => () => {} },
        db: { settings: { get: async (k, d) => d, set: async () => {} } },
        toast: (msg) => said.push(msg),
        isAuto: () => true,
        every: () => assert.fail('aucune minuterie'),
        later: () => assert.fail('aucune installation toute seule'),
    });
    phone.startup();
    assert.equal(await phone.due(), false);
    assert.equal(asked, 0);
    const before = document.body.querySelectorAllByClass('update-banner').length;
    await phone.check();
    assert.equal(phone.available.version, '0.5.0');
    assert.equal(document.body.querySelectorAllByClass('update-banner').length, before);
    assert.deepEqual(said, []);
    assert.equal(await phone.due(), false);
    assert.equal(put, 0);
    await phone.install();
    assert.equal(put, 1);
    found = null;
    await phone.check();
    assert.equal(said.at(-1), 'Kaolu Player est à jour');

    // L'hôte Android : ce téléphone garde les commandes de l'hôte Tauri ; la TV et Kaona Video seule, les leurs.
    const { androidHost } = await import('../src/hosts/android-video.js');
    const names = ['checkUpdate', 'installUpdate', 'onUpdateProgress'];
    const rootEl = document.documentElement;
    const hadAttr = rootEl.getAttribute;
    const hadTv = window.KaonaTv;
    const build = ({ tv, inPlayer, store = '' }) => {
        rootEl.getAttribute = (k) => (k === 'data-in-player' ? (inPlayer ? '1' : null) : null);
        window.KaonaTv = { store: () => store };
        return androidHost({ isTv: () => tv }, async () => null);
    };
    try {
        const own = build({ tv: false, inPlayer: true });
        assert.ok(names.every((n) => !(n in own)), 'le téléphone demande à Kaolu Player');
        assert.ok(own.canUpdate && own.updatesOnDemand);
        assert.equal(build({ tv: false, inPlayer: true, store: 'play' }).canUpdate, false, 'Google Play met à jour la sienne');
        for (const other of [build({ tv: true, inPlayer: true }), build({ tv: false, inPlayer: false })]) {
            assert.ok(names.every((n) => typeof other[n] === 'function') && other.canUpdate && !other.updatesOnDemand);
        }
        // La mise à jour part par le canal réservé aux pages de l'appli (AppOrders.kt), jamais sans lui.
        const { androidOrder, hasAndroidOrders } = await import('../src/hosts/android-video.js');
        assert.equal(hasAndroidOrders(), false);
        assert.equal(androidOrder('tapAt', 1, 2), false, 'pas de canal, pas d’ordre');
        const sent = [];
        window.KaonaAndroidOrders = { postMessage: (text) => sent.push(JSON.parse(text)) };
        assert.ok(hasAndroidOrders() && androidOrder('tapAt', 1.5, 2) && androidOrder('forgetRemote'));
        assert.deepEqual(sent, [{ name: 'tapAt', args: [1.5, 2] }, { name: 'forgetRemote', args: [] }]);
        // Un oui ou non part comme tel, un nombre aussi : AppOrders les lit par leur type.
        sent.length = 0;
        assert.ok(androidOrder('setPcTile', false) && androidOrder('setHomeMode', 'video') && androidOrder('setPictureOverlay', 35, 0));
        assert.deepEqual(sent, [{ name: 'setPcTile', args: [false] }, { name: 'setHomeMode', args: ['video'] }, { name: 'setPictureOverlay', args: [35, 0] }]);
        // Une longue liste (les rangées de l'Accueil Kaona) part entière, en un seul message.
        sent.length = 0;
        const longList = JSON.stringify({ items: Array.from({ length: 4000 }, (_, i) => ({ route: `#/item/s/${i}`, title: `Titre « ${i} » \\ "é"`, image: 'https://media.example.com/Items/' + i })) });
        assert.ok(longList.length > 300000 && androidOrder('setHomeItems', longList));
        assert.ok(sent.length === 1 && sent[0].name === 'setHomeItems' && sent[0].args.length === 1 && sent[0].args[0] === longList);
        delete window.KaonaAndroidOrders;
        const page = ['../src/hosts/android-video.js', '../src/app/app.js', '../src/app/tv.js'].map((p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')).join('\n');
        const boxSettings = ['setHomeMode', 'setHomeReplace', 'setPcTile', 'openAccessibilitySettings', 'setUiRefresh', 'setPictureOverlay', 'setTvPicture', 'openKaonaHome', 'setHomeItems', 'setScreensaverItems'];
        for (const name of ['setRemoteConfig', 'forgetRemote', 'tapAt', 'downloadAndInstallUpdate', ...boxSettings]) {
            assert.match(page, new RegExp(`androidOrder\\(\\s*'${name}'`), name);
            assert.ok(!new RegExp(`(?:Video|native|bridge)\\??\\.${name}\\b`).test(page), `${name} : jamais par window.KaonaAndroidVideo`);
        }
        assert.ok(!/\bsetHomeLauncher\b/.test(page), 'setHomeLauncher : la page ne l’appelle pas');
        // Sans le canal, le réglage est désactivé dans l'écran des Réglages : la liste, le bouton ou le curseur.
        const flat = page.replace(/\s+/g, ' ');
        for (const [name, off] of [
            ['setHomeMode', "class: 'select', disabled: !hasAndroidOrders(), onChange: (e) => { if (!androidOrder('setHomeMode', e.target.value)) return;"],
            ['setHomeReplace', "disabled: !canOrder, onClick: () => { if (!androidOrder('setHomeReplace', !on)) return;"],
            ['openAccessibilitySettings', "disabled: !canOrder, onClick: () => androidOrder('openAccessibilitySettings') }"],
            ['setUiRefresh', "class: 'select', disabled: !hasAndroidOrders(), onChange: (e) => { if (!androidOrder('setUiRefresh', e.target.value)) return;"],
            ['setPictureOverlay', "value: String(cur[key]), disabled: !hasAndroidOrders(),"],
            ['setTvPicture', "if (!platform.tv || !hasAndroidOrders() || typeof native?.getTvInfo !== 'function') return false;"],
            ['openKaonaHome', "{ class: 'btn', type: 'button', disabled: !hasAndroidOrders(), onClick: () => androidOrder('openKaonaHome') }"],
            ['openKaonaHome', "{ class: 'btn btn--ghost', type: 'button', disabled: !canOrder, onClick: () => androidOrder('openKaonaHome') }"],
            ['setHomeItems', 'function syncHomeItems() { if (!platform.tv || !hasAndroidOrders()) return;'],
            ['setScreensaverItems', "if (!platform.tv || !hasAndroidOrders()) return '';"],
            ['setScreensaverItems', 'if (route) location.hash = route; } catch {} // La liste part par le canal de l\'appli (androidOrder) ; sans lui, l\'écran de veille garde la sienne. if (!hasAndroidOrders()) return;'],
        ]) {
            assert.ok(flat.includes(off), `${name} : désactivé sans le canal`);
        }
        assert.ok(flat.includes('const canOrder = hasAndroidOrders();'));
        assert.equal((page.match(/androidOrder\('openKaonaHome'\)/g) || []).length, 2, 'les deux boutons de l’Accueil Kaona');
    } finally {
        rootEl.getAttribute = hadAttr;
        if (hadTv === undefined) delete window.KaonaTv;
        else window.KaonaTv = hadTv;
    }
}

// Barres noires (étape 6) : ce que mpv recadre selon le mode et l'instant.
{
    const scope = { w: 3840, h: 1600, x: 0, y: 280 };
    const info = {
        status: 'pret',
        width: 3840,
        height: 2160,
        segments: [
            { from: 0, to: 1200, ...scope },
            { from: 1200, to: 1500, w: 3840, h: 2160, x: 0, y: 0 },
            { from: 1500, to: 3600, ...scope },
        ],
        widest: scope,
    };
    assert.equal(cropFor(info, 'auto', 10), '3840x1600+0+280');
    assert.equal(cropFor(info, 'auto', 1300), '', 'la scène IMAX garde tout son cadre');
    assert.equal(cropFor(info, 'auto', 9999), '3840x1600+0+280', 'après la fin : le dernier format');
    assert.equal(cropFor(info, 'crop', 1300), '3840x1600+0+280', 'sans barres : le format le plus large tout du long');
    assert.equal(cropFor(info, 'original', 10), '');
    assert.equal(cropFor({ status: 'pret', width: 1920, height: 1080, segments: [], widest: null }, 'auto', 10), '');
    assert.equal(cropFor({ status: 'attente' }, 'auto', 10), '');
    assert.equal(cropFor(null, 'crop', 10), '');
    assert.match(cropNote(info), /change 2 fois de format/);
    assert.match(cropNote({ status: 'pret', segments: [] }), /pas de barres noires/);
    assert.match(cropNote({ status: 'analyse' }), /quelques minutes/);
    assert.match(cropNote({ status: 'indisponible' }), /indisponible/);
    assert.equal(barsShort('crop'), 'sans barres');
}

// Retours du 3 novembre : clic droit propre à Kaona, icônes centrées, « IA Whisper » retiré, les
// animés (animation produite au Japon), Letterboxd (marques des affiches, « Vus sur Letterboxd »),
// Affiche vivante sans banding.
{
    // Animés : l'animation japonaise ou marquée « anime » ; pas Coco (sa piste japonaise n'y fait rien),
    // ni Les Simpson, ni une série japonaise en prises de vues réelles.
    const payload = {
        Items: [
            { Id: 'chihiro', Name: 'Le Voyage de Chihiro', Type: 'Movie', Genres: ['Animation', 'Fantastique'], ProductionLocations: ['Japan'] },
            { Id: 'coco', Name: 'Coco', Type: 'Movie', Genres: ['Animation', 'Familial'], ProductionLocations: ['United States of America'], MediaStreams: [{ Type: 'Audio', Language: 'jpn', Index: 1, Codec: 'ac3' }] },
            { Id: 'simpson', Name: 'Les Simpson', Type: 'Series', Genres: ['Animation', 'Comédie'], ProductionLocations: ['United States of America'] },
            { Id: 'marque', Name: 'Un animé', Type: 'Series', Genres: ['Animation'], Tags: ['anime'] },
            { Id: 'shogun', Name: 'Shōgun', Type: 'Series', Genres: ['Drame'], ProductionLocations: ['Japan'] },
        ],
    };
    let asked = '';
    const animeClient = createJellyfinClient({
        id: 'srv1',
        name: 'NAS',
        url: 'https://nas.example',
        token: 't',
        userId: 'u1',
        fetchImpl: async (url) => {
            asked = String(url);
            return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
        },
    });
    const got = await animeClient.getItems({ includeItemTypes: 'Movie,Series', genres: 'Animation|Anime' });
    assert.deepEqual(got.filter((x) => x.isAnime).map((x) => x.rawId), ['chihiro', 'marque']);
    assert.ok(decodeURIComponent(asked).includes('ProductionLocations'), 'Jellyfin donne le pays de production');
    // Le catalogue (getCatalog, CATALOG_FIELDS) aussi : la page Animés en est tirée.
    assert.ok(CATALOG_FIELDS.split(',').includes('ProductionLocations'), 'Le catalogue a le pays de production');
    assert.ok(appJs.includes('all = allCachedItems.filter((x) => x.isAnime)'), 'La page Animés ne garde que les animés');

    // Vu / non vu : la route de Jellyfin 10.9 et suivants, l'ancienne si le serveur ne la connaît pas.
    const calls = [];
    const playedClient = createJellyfinClient({
        id: 'srv1',
        name: 'NAS',
        url: 'https://nas.example',
        token: 't',
        userId: 'u1',
        fetchImpl: async (url, opts = {}) => {
            calls.push(`${opts.method || 'GET'} ${String(url).replace('https://nas.example', '')}`);
            const status = String(url).includes('/UserPlayedItems/old') ? 404 : 200;
            return { ok: status === 200, status, json: async () => ({}), text: async () => '' };
        },
    });
    await playedClient.setPlayed('abc', true);
    await playedClient.setPlayed('abc', false);
    await playedClient.setPlayed('old', true);
    assert.deepEqual(calls, [
        'POST /UserPlayedItems/abc?userId=u1',
        'DELETE /UserPlayedItems/abc?userId=u1',
        'POST /UserPlayedItems/old?userId=u1',
        'POST /Users/u1/PlayedItems/old',
    ]);

    // Clic droit : le menu de Kaona partout, sauf dans un champ de texte, sur un texte sélectionné, ou
    // déjà pris (le tableau de bord) ; sur une affiche, ses actions ; dans le lecteur, la lecture.
    assert.ok(appJs.includes("window.addEventListener('contextmenu'") && appJs.includes('if (e.defaultPrevented) return;'), 'Le clic droit de Kaona');
    assert.ok(appJs.includes('cardItems.set(cardEl, item)') && appJs.includes("t.closest('.poster-card, .wide-card"), 'Les affiches connaissent leur titre');
    for (const label of ['Lire depuis le début', 'Ajouter aux favoris', 'Marquer comme vu', 'Informations du fichier', 'Arrêter la lecture', 'Actualiser la page']) {
        assert.ok(appJs.includes(label), `Menu : ${label}`);
    }

    // Les pictogrammes centrés : sans l'interligne du texte autour.
    assert.match(themeCss, /\.icon \{[^}]*display: inline-flex;[^}]*line-height: 0;/);

    // « IA Whisper » : plus sur les affiches, l'accueil, la recherche, la fiche ni le lecteur ; « IA » dans le menu des sous-titres.
    assert.ok(!/IA · Whisper|Sous-titres IA Whisper|Badge IA Whisper|IA \(Whisper\)/.test(appJs), 'Plus de « IA Whisper » affiché');
    assert.ok(appJs.includes('function aiSubBadge(ai)'), '« IA » dans le menu des sous-titres');

    // Letterboxd : la marque des affiches et sa bulle.
    const now = Date.parse('2026-11-03T20:00:00Z');
    assert.deepEqual(seenMark({ rating: 4.5, liked: true }), { rating: '4,5', liked: true });
    assert.deepEqual(seenMark({ rating: 2 }), { rating: '2', liked: false });
    assert.deepEqual(seenMark({ rating: null, liked: false }), { rating: '', liked: false });
    assert.equal(seenMark(null), null);
    assert.equal(seenDateLabel('2026-10-30', now), '30 oct.');
    assert.equal(seenDateLabel('2019-05-02', now), '2 mai 2019');
    assert.equal(seenDateLabel('', now), '');
    assert.equal(seenTitle({ rating: 4.5, liked: true, watchedOn: '2026-10-30' }, now), 'Vu sur Letterboxd le 30 oct., noté 4,5 sur 5, aimé');
    assert.equal(seenTitle({ watchedOn: null }, now), 'Vu sur Letterboxd');
    const kc = createKaonaClient({ db: { settings: { get: async () => null, set: async () => {} } } });
    assert.equal(typeof kc.getLetterboxdDiary, 'function', 'Le journal Letterboxd dans le client kaona-api');
    assert.ok(appJs.includes("h('h2', { class: 'section__title' }, 'Vus sur Letterboxd')"), 'La rangée « Vus sur Letterboxd »');

    // Affiche vivante : ni flou ni opacité de calque (pas tramés : du banding) ; la force dans les couleurs.
    const lc = themeCss.slice(themeCss.indexOf('.living-cover {'), themeCss.indexOf('@keyframes lc-drift'));
    assert.ok(!/filter: blur|opacity: 0\.\d/.test(lc.replace(/--lc-opacity: 0\.\d+;/, '')), 'Affiche vivante sans flou ni opacité de calque');
    assert.ok(/\.living-cover\.is-on \{\s*opacity: 1;/.test(lc) && lc.includes('calc(0.4 * var(--lc-opacity))'), 'La force dans les couleurs des dégradés');
}

// Libellés du 4 novembre : plus d'iPhone, de LG C3, d'Intel Arc ni de Kodi sur un PC ; AirPlay seulement
// là où le système le propose ; la carte Seerr (sa clé API) réservée à l'administrateur.
{
    for (const old of ['Calibration LG TV C3', 'Super Retina XDR', 'Mode Avion iOS', 'Trickplay Arc A380', 'comme Streamyfin', '(Living Cover)', '(is4k:', 'Optimisations Cinéma (Kodi', 'AirPlay 2 : diffusez', 'Réglages DV & iPhone', 'Fichiers locaux (VLC)', 'libmpv ${mpvInfo.version} · Dolby Vision']) {
        assert.ok(!appJs.includes(old), `Ancien libellé encore là : ${old}`);
    }
    assert.ok(appJs.includes("webVideoEl && typeof webVideoEl.webkitShowPlaybackTargetPicker === 'function'"), 'AirPlay seulement s’il existe');
    assert.ok(appJs.includes("webVideoEl ? 'Image dans l’image' : 'Premier plan'"), 'Le bouton qui garde la fenêtre au premier plan le dit');
    assert.ok(/adminState\.ok\s*\? h\(\s*'form',\s*\{ class: 'card-panel', onSubmit: handleSaveSeerr \}/.test(appJs), 'La carte Seerr est réservée à l’administrateur');
}

console.log(
    '✓ Tous les tests Kaona Video v0.3 sont passés (Renommage Kaona Video, Affiche vivante Living Cover & 6 thèmes Kaona Music, Anti-spoiler Recherche & Séries, Dolby Vision P5/P7/P8, Direct Stream fMP4 iOS, Gestes tactiles, Hors-ligne).',
);

// Le rôle VIP : l'espace en lecture seule (port public), sans sous-titres ni qualité, et la carte
// « Rôles » de l'administration.
{
    const appJs = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
    assert.ok(appJs.includes("kaona.vip('/moi'") && appJs.includes("'Espace VIP'"), 'L’espace VIP, si kaona-api dit que ce profil l’est');
    assert.ok(appJs.includes("onSubtitles: !adminState.ok ? null") && appJs.includes("onQuality: !adminState.ok ? null"), 'Un VIP ne change aucun fichier');
    assert.ok(appJs.includes("onSubtitles ? { label: 'Sous-titres'") && appJs.includes("onQuality && r.type === 'Movie'"), 'Ni menu ni bouton qui changent un fichier pour un VIP');
    assert.ok(appJs.includes("adminState.ok ? cardOf('Tâches'") && appJs.includes("s.lectures ? cardOf('Lectures en cours'") && appJs.includes("s.nas ? cardOf('Santé du serveur'"), 'Les cartes de l’admin seulement');
    assert.ok(appJs.includes('renderRolesCard(srv)') && appJs.includes('/admin/v1/roles/'), 'La carte « Rôles » de l’administration');
    console.log('✓ Rôle VIP');
}

// « Mon journal » (étape 10) : tris, filtres, mots des notes ; l'onglet, la fiche d'un film, les appels.
{
    const { sortJournal, filterJournal, journalFacets, journalSummary, starsLabel, sourcesLabel, runtimeLabel, decadeOf } = await import('../src/app/journal.js');
    const films = [
        { tmdbId: 1, title: 'Heat', year: 1995, rating: 2, liked: false, watchedOn: '2026-10-25', popularity: 30, genres: ['Crime'], directors: ['Michael Mann'], status: null, sources: ['letterboxd', 'jellyfin'] },
        { tmdbId: 2, title: 'Blade Runner 2049', year: 2017, rating: 4.5, liked: true, watchedOn: '2026-10-30', popularity: 80, genres: ['Science-Fiction'], directors: ['Denis Villeneuve'], status: 'disponible', sources: ['letterboxd'] },
        { tmdbId: 3, title: 'Premier Contact', originalTitle: 'Arrival', year: 2016, rating: null, liked: false, watchedOn: '', popularity: 50, genres: ['Science-Fiction', 'Drame'], directors: ['Denis Villeneuve'], status: 'disponible', sources: ['kaona'] },
    ];
    assert.deepEqual(sortJournal(films, 'vu').map((f) => f.tmdbId), [2, 1, 3], 'Vu récemment, les films sans date à la fin');
    assert.deepEqual(sortJournal(films, 'note-basse').map((f) => f.tmdbId), [1, 2, 3], 'Sans note à la fin, dans les deux sens');
    assert.deepEqual(sortJournal(films, 'sortie-ancienne').map((f) => f.tmdbId), [1, 3, 2]);
    assert.deepEqual(sortJournal(films, 'popularite').map((f) => f.tmdbId), [2, 3, 1]);
    assert.deepEqual(filterJournal(films, { genre: 'Science-Fiction', nas: 'oui' }).map((f) => f.tmdbId), [2, 3]);
    assert.deepEqual(filterJournal(films, { query: 'arrival villeneuve' }).map((f) => f.tmdbId), [3], 'Le titre original et le réalisateur, sans accents');
    assert.deepEqual(filterJournal(films, { decade: '1990' }).map((f) => f.tmdbId), [1]);
    assert.deepEqual(filterJournal(films, { note: 'aimes' }).map((f) => f.tmdbId), [2]);
    const facets = journalFacets(films);
    assert.deepEqual(facets.genres[0], ['Science-Fiction', 2]);
    assert.deepEqual(facets.directors, [['Denis Villeneuve', 2]], 'Un réalisateur à partir de deux films');
    assert.deepEqual(facets.decades, [2010, 1990]);
    assert.equal(decadeOf(2017), 2010);
    assert.equal(journalSummary(films), '3 films · 2 notés (moyenne 3,3) · 1 aimé');
    assert.equal(starsLabel(4.5), '★★★★½');
    assert.equal(starsLabel(null), '');
    assert.equal(sourcesLabel(['letterboxd', 'jellyfin']), 'Letterboxd · vu sur Kaolu');
    assert.equal(runtimeLabel(169), '2 h 49');
    const appJs = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
    assert.ok(appJs.includes("'Mes favoris'") && appJs.includes("route.name === 'film') renderFilmSheet(route.tmdbId)"), '« Mes favoris » (le journal) et la fiche d’un film');
    assert.ok(appJs.includes("go(`#/film/${item.tmdbId}`)"), 'La fiche du NAS mène au journal');
    const clientJs = fs.readFileSync(new URL('../src/kaona-client/index.js', import.meta.url), 'utf8');
    assert.ok(clientJs.includes("'/v1/video/journal'") && clientJs.includes('/v1/video/film/'), 'Les appels du journal');
    console.log('✓ Mon journal');
}

// « Demander… » avec le choix de la version (l'administrateur) ; Seerr pour les autres ; la pastille DV retirée.
{
    const appJs = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
    // La fenêtre « Demander » : qualités avec les versions trouvées, la version que le serveur prendrait, toutes
    // les versions en colonnes ; l'administrateur seul en choisit une précise.
    assert.ok(appJs.includes('function openRequestSheet(r, {') && appJs.includes('kaona.grabVersion(r.tmdbId') && appJs.includes('kaona.grabSerieVersion(r.tmdbId'), 'La fenêtre « Demander » et ses versions');
    assert.ok(appJs.includes('function openVersionsPanel(f, { preview = false, found: given = null } = {})') && appJs.includes('return openRequestSheet('), 'L’ancienne fenêtre des versions mène à « Demander »');
    assert.ok(appJs.includes("text: 'Indisponible'") && appJs.includes('function qualityState(found, q)'), 'Une qualité indisponible le dit');
    assert.ok(appJs.includes('const staff = hasAdminAccess() && !previewNonAdmin();'), 'Choisir une version précise : l’administrateur dont la session ouvre l’administration, sans les VIP');
    // Les textes de la fenêtre restent génériques : ni mots techniques de source, ni noms de services.
    const sheet = appJs.slice(appJs.indexOf('function openRequestSheet('), appJs.indexOf('function paintFoot('))
        .replace(/\.seeders\b|maxSeeders|seedClass|seedText|rq-seed|'seeds'|\bseeds:|\.indexer\b|v\.team\b|rq-v__team/g, '');
    for (const w of [/indexeur/i, /seeder/i, /leecher/i, /torrent/i, /tracker/i, /'Team'/, /Radarr/, /Sonarr/, /\bpartage\b/i]) assert.ok(!w.test(sheet), 'La fenêtre « Demander » sans ' + w);
    assert.ok(!/\.append\([^)]*\? h\([^)]*\) : null\s*\)/.test(appJs.slice(appJs.indexOf('function openRequestSheet('), appJs.indexOf('function openRequestDialog('))), 'Jamais « null » ajouté au DOM dans « Demander »');
    assert.ok(appJs.includes('if (adminState.ok && srv) {') && !appJs.includes('(adminState.ok || vipState.ok) && srv') && appJs.includes('askSeerr({ tmdbId: f.tmdbId })'), 'L’administrateur seul choisit une version, les autres passent par Seerr');
    assert.equal((appJs.match(/kaona\.requestFilm\(/g) || []).length, 1, 'Une seule demande à Seerr, dans requestButton');
    assert.ok(!appJs.includes("'brand__tag'"), 'Plus de pastille DV à côté du nom');
    const clientJs = fs.readFileSync(new URL('../src/kaona-client/index.js', import.meta.url), 'utf8');
    assert.ok(clientJs.includes('/v1/video/versions/') && clientJs.includes('/recherche'), 'Les appels des versions');
    console.log('✓ Demander une version');
}

// Version Web : Catalogue de démonstration, sous-titres navigateur et préservation du <video>.
{
    const {
        DEMO_SERVER_ID,
        createDemoClient,
        parseSubtitleTextToCues,
    } = await import('../src/sources/demo.js');
    const dc = createDemoClient();
    assert.equal(dc.id, DEMO_SERVER_ID);
    const views = await dc.getVideoLibraries();
    assert.equal(views.length, 2, '2 médiathèques de démonstration (Films, Séries & Animés)');
    const resume = await dc.getResumeItems();
    assert.ok(resume.length >= 2, 'Titres en reprise dans la démo');
    const cam = await dc.getItemDetails('demo-caminandes');
    assert.equal(cam.type, 'Series');
    const eps = await dc.getEpisodes('demo-caminandes');
    assert.equal(eps.length, 3, '3 épisodes jouables dans Caminandes');
    // (12 déc.) Chaque titre se lit dans le lecteur : un fichier ouvert de Wikimedia Commons, jamais une bande-annonce
    // YouTube, avec le crédit de sa licence dans la fiche.
    const { DEMO_ITEMS, DEMO_MEDIA_HOST, DEMO_JOURNAL_FILMS, DEMO_RECOMMENDATIONS } = await import('../src/sources/demo.js');
    for (const it of [...DEMO_ITEMS.filter((x) => x.type === 'Movie'), ...eps]) {
        assert.equal(new URL(it.streamUrl).hostname, DEMO_MEDIA_HOST, `${it.title} : un fichier de ${DEMO_MEDIA_HOST}`);
        assert.match(it.streamUrl, /\.webm$/, `${it.title} : un WebM que le navigateur lit`);
        assert.equal(dc.directPlayUrl(it.rawId), it.streamUrl);
        assert.equal(it.primaryTrailer, null, `${it.title} : plus de bande-annonce YouTube`);
        assert.match(it.credit, /CC BY/, `${it.title} : le crédit de la licence`);
        assert.ok(it.overview.includes(it.credit), `${it.title} : le crédit est dans la fiche`);
        for (const u of [it.posterUrl, it.backdropUrl]) assert.equal(new URL(u).hostname, DEMO_MEDIA_HOST, `${it.title} : images de ${DEMO_MEDIA_HOST}`);
        assert.ok(!it.isDolbyVision && !it.is4k, `${it.title} : pas de faux Dolby Vision ni de faux 4K`);
    }
    // Sur un téléphone, l'image large est coupée en hauteur : chaque titre dit où est son sujet, le même style sert au
    // carrousel et à la fiche ; sans réponse, la feuille de style garde le milieu.
    const { backdropStyle } = await import('../src/sources/demo.js');
    for (const it of [...DEMO_ITEMS, ...eps]) assert.ok(it.backdropFocus >= 0 && it.backdropFocus <= 100, `${it.title} : le cadrage de son image`);
    assert.deepEqual(backdropStyle({ backdropUrl: 'https://example.com/a.jpg', backdropFocus: 0 }), { backgroundImage: 'url("https://example.com/a.jpg")', backgroundPositionX: '0%' });
    assert.deepEqual(backdropStyle({ backdropUrl: 'https://example.com/a.jpg' }), { backgroundImage: 'url("https://example.com/a.jpg")' });
    const tos = await dc.getItemDetails('demo-tears-of-steel');
    assert.deepEqual(tos.subtitleTracks.map((t) => t.lang), ['eng', 'fre'], 'Tears of Steel : ses sous-titres officiels');
    assert.ok(tos.subtitleTracks.every((t) => t.cues.length > 50), 'des répliques prêtes, sans appel réseau');
    assert.equal(tos.subtitleTracks[0].cues[0].text, "You're a jerk, Thom.");
    // Une piste se reconnaît par son index ou son mpvSid (syncWebSubtitles) : aucun des deux ne doit désigner une autre piste.
    const sidOwners = (sid) => tos.subtitleTracks.filter((t) => String(t.mpvSid) === sid || String(t.index) === sid);
    for (const t of tos.subtitleTracks) for (const sid of [String(t.mpvSid), String(t.index)]) assert.deepEqual(sidOwners(sid), [t], `piste ${sid} : une seule`);
    const resumeIds = new Set(DEMO_ITEMS.concat(eps).map((x) => x.rawId));
    assert.ok(resume.every((x) => resumeIds.has(x.rawId)), 'la reprise ne pointe que sur le catalogue');
    const { posterOf } = await import('../src/app/recos.js');
    for (const f of [...DEMO_JOURNAL_FILMS, ...DEMO_RECOMMENDATIONS.surLeNas]) assert.equal(new URL(posterOf(f.posterPath)).hostname, DEMO_MEDIA_HOST);
    assert.equal(posterOf('/abc.jpg'), 'https://image.tmdb.org/t/p/w342/abc.jpg', 'un chemin TMDB reste un chemin TMDB');
    const appSrc = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
    assert.ok(!/full\.isDemoItem && full\.primaryTrailer/.test(appSrc), 'Lecture ne détourne plus la démo vers YouTube');
    for (const it of [...DEMO_ITEMS.filter((x) => x.type === 'Movie'), ...eps]) {
        assert.ok(/Blender (?:Foundation|Animation Studio)/.test(it.credit) && /Licensed CC BY/.test(it.credit) && it.credit.includes(it.title), `${it.title} : crédit avec titre, Blender Foundation et licence`);
    }

    const cues = parseSubtitleTextToCues(
        '1\n00:00:01,000 --> 00:00:04,500\nBonjour Kaona Video\n\n2\n00:00:05.000 --> 00:00:08.000\nDeuxième ligne'
    );
    assert.equal(cues.length, 2);
    assert.equal(cues[0].text, 'Bonjour Kaona Video');
    assert.equal(cues[0].start, 1);
    assert.equal(cues[0].end, 4.5);
    console.log('✓ Version Web & Catalogue de démonstration');
}

// Films hors ligne sur l'iPhone : ce qui est téléchargé (un MKV par la liste HLS que le téléchargement suit,
// jamais la liste elle-même), les copies illisibles des versions d'avant, sous-titres, poids, avancement.
{
    const { resolveOfflineDownload, subtitleVttUrl } = await import('../src/sources/jellyfin.js');
    const { offlineProblem, offlineAudioTrack, offlineAudioNote, offlineSubtitlePlan, offlineSizeEstimate, offlineProgress, offlineErrorText, buildOfflineManifest, offlineSessionTracks, isImageSubtitle, offlineManifestKey } = await import(
        '../src/app/offline.js'
    );
    // Un téléchargement qui échoue : son message s'affiche et part au journal, sans adresse ni clé du serveur.
    const leak = offlineErrorText('error sending request for url (https://nas.example.test:8920/Videos/dune2/main.m3u8?MediaSourceId=dune2ms&ApiKey=SECRET123&PlaySessionId=abc): connection closed');
    assert.equal(leak, 'error sending request for url ([adresse]): connection closed');
    assert.ok(!/SECRET123|https?:|nas\.example/.test(leak));
    assert.equal(offlineErrorText(new Error('segment 12 : HTTP 500 pour http://192.0.2.10:8096/Videos/x/hls1/main/12.mp4?ApiKey=abc')), 'segment 12 : HTTP 500 pour [adresse]');
    assert.equal(offlineErrorText('refusé : ApiKey=abcdef&x=1, token=zzz'), 'refusé : ApiKey=…&x=1, token=…', 'une clé citée sans adresse');
    assert.equal(offlineErrorText('kaonafilm://localhost/var/mobile/film.mp4 illisible'), '[adresse] illisible');
    assert.equal(offlineErrorText('Téléchargement annulé'), 'Téléchargement annulé');
    assert.equal(offlineErrorText(null), 'téléchargement interrompu');
    assert.equal(offlineErrorText('ligne 1\n  ligne 2'), 'ligne 1 ligne 2');
    assert.ok(offlineErrorText('x'.repeat(900)).length <= 240);
    const base = { baseUrl: 'https://jellyfin.example:8920/', rawId: 'dune2', mediaSourceId: 'dune2ms', token: 'tok', deviceId: 'iphone-1' };

    // Un MP4 en qualité d'origine : le fichier du serveur, tel quel.
    const mp4 = resolveOfflineDownload({ ...base, container: 'MP4', quality: 'original' });
    assert.equal(mp4.kind, 'direct');
    assert.equal(mp4.container, 'mp4');
    assert.match(mp4.url, /\/Videos\/dune2\/stream\.mp4\?static=true&MediaSourceId=dune2ms&ApiKey=tok$/);

    // Un MKV : la liste HLS de la lecture (mêmes codecs), à suivre par le téléchargement, rangée en .mp4.
    const mkv = resolveOfflineDownload({ ...base, container: 'mkv', quality: 'original', audioStreamIndex: 2, playSessionId: 'dl1' });
    assert.equal(mkv.kind, 'hls');
    assert.equal(mkv.container, 'mp4');
    assert.equal(mkv.playSessionId, 'dl1');
    const q = new URL(mkv.url).searchParams;
    assert.match(new URL(mkv.url).pathname, /\/Videos\/dune2\/master\.m3u8$/);
    assert.equal(q.get('AudioStreamIndex'), '2', 'la piste audio choisie, par son index Jellyfin');
    assert.equal(q.get('PlaySessionId'), 'dl1', 'un identifiant de lecture à lui : arrêté à la fin sans toucher la lecture en cours');
    assert.equal(q.get('AllowVideoStreamCopy'), 'true', 'l’image copiée, comme à la lecture');
    assert.equal(q.get('AudioCodec'), 'eac3,ac3,aac,alac');
    assert.equal(q.get('SegmentContainer'), 'mp4', 'des segments fMP4 : mis bout à bout, ils font un MP4');
    assert.equal(q.get('SubtitleStreamIndex'), null, 'les sous-titres sont gardés à côté, pas dans le flux');
    // Sans identifiant donné, chaque téléchargement a le sien.
    const idOf = (u) => new URL(u).searchParams.get('PlaySessionId');
    const a1 = idOf(resolveOfflineDownload({ ...base, container: 'mkv' }).url);
    const a2 = idOf(resolveOfflineDownload({ ...base, container: 'mkv' }).url);
    assert.match(a1, /^[0-9a-f]{32}$/);
    assert.notEqual(a1, a2);
    // Une qualité réduite passe par le HLS même pour un MP4.
    const low = resolveOfflineDownload({ ...base, container: 'mp4', quality: '720p-4m' });
    assert.equal(low.kind, 'hls');
    assert.equal(new URL(low.url).searchParams.get('MaxStreamingBitrate'), '4000000');
    assert.equal(
        subtitleVttUrl({ ...base, index: 4 }),
        'https://jellyfin.example:8920/Videos/dune2/dune2ms/Subtitles/4/0/Stream.vtt?ApiKey=tok'
    );
    const client = createJellyfinClient({ id: 'srv', name: 'NAS', url: base.baseUrl, token: 'tok', userId: 'u', deviceId: 'iphone-1', fetchImpl: async () => ({ ok: true, json: async () => ({}) }) });
    const plan = client.offlineDownload({ rawId: 'dune2', mediaSourceId: 'dune2ms', container: 'MKV', videoStreamIndex: 0 }, { audioStreamIndex: 3 });
    assert.equal(plan.kind, 'hls');
    assert.equal(new URL(plan.url).searchParams.get('DeviceId'), 'iphone-1');
    assert.equal(new URL(plan.url).searchParams.get('AudioStreamIndex'), '3');
    assert.equal(client.subtitleVttUrl({ rawId: 'dune2', mediaSourceId: 'dune2ms' }, 5), 'https://jellyfin.example:8920/Videos/dune2/dune2ms/Subtitles/5/0/Stream.vtt?ApiKey=tok');

    // Les copies qui ne se liront pas : la liste de lecture gardée à la place du film, le fichier disparu.
    assert.equal(offlineProblem({ size: 913 }), 'playlist', 'quelques centaines d’octets : une liste, pas un film');
    assert.equal(offlineProblem({ size: 24_000_000_000 }), '');
    assert.equal(offlineProblem({ size: 0 }), '', 'poids inconnu : on ne conclut pas');
    assert.equal(offlineProblem({ size: 5_000_000 }, { exists: true, size: 5_000_000, kind: 'playlist' }), 'playlist');
    assert.equal(offlineProblem({ size: 5_000_000 }, { exists: true, size: 5_000_000, kind: 'text' }), 'playlist', 'une page d’erreur');
    assert.equal(offlineProblem({ size: 5_000_000 }, { exists: false, size: 0, kind: 'unknown' }), 'missing');
    assert.equal(offlineProblem({ size: 913 }, { exists: true, size: 8_000_000_000, kind: 'mp4' }), '', 'le fichier lui-même fait foi');
    assert.equal(offlineProblem({ size: 8_000_000_000 }, { exists: true, size: 913, kind: 'unknown' }), 'playlist');

    // Le son de la copie : le choix du lecteur (numéro d'ordre), sinon la piste par défaut.
    const audios = [
        { index: 1, mpvAid: 1, lang: 'eng', title: 'Anglais TrueHD Atmos 7.1', codec: 'TRUEHD', channels: 8, badge: 'TrueHD Atmos', isDefault: true },
        { index: 2, mpvAid: 2, lang: 'fre', title: 'Français E-AC-3 5.1', codec: 'EAC3', channels: 6, badge: 'EAC3', isDefault: false },
    ];
    assert.equal(offlineAudioTrack(audios, '2').index, 2);
    assert.equal(offlineAudioTrack(audios, 'auto').index, 1);
    assert.equal(offlineAudioTrack(audios, '9').index, 1);
    assert.equal(offlineAudioTrack([], 'auto'), null);
    assert.equal(offlineAudioNote(audios[1]), 'gardée telle quelle');
    assert.match(offlineAudioNote(audios[0]), /^convertie en Dolby Digital\+ 5\.1 .*TrueHD Atmos/);
    const { offlineCopyLook } = await import('../src/app/offline.js');
    const look = { dvProfile: 'P8', hdrType: 'Dolby Vision · HDR10', resolution: '4K UHD' };
    assert.deepEqual(offlineCopyLook(look, 'original'), look);
    assert.deepEqual(offlineCopyLook(look, '720p-4m'), { dvProfile: '', hdrType: 'SDR', resolution: '720p' }, 'une copie réduite n’est plus annoncée en 4K Dolby Vision');

    // Les sous-titres : le texte est gardé (le choisi d'abord), les images ne peuvent pas l'être.
    const subs = [
        { index: 3, mpvSid: 1, lang: 'fre', title: 'Français (PGS)', codec: 'PGSSUB', isDefault: true },
        { index: 4, mpvSid: 2, lang: 'eng', title: 'Anglais', codec: 'SUBRIP' },
        { index: 5, mpvSid: 3, lang: 'fre', title: 'Français forcés', codec: 'ASS', isForced: true },
        { index: 6, mpvSid: 4, lang: 'fre', title: 'Français', codec: 'SUBRIP' },
        { index: 7, mpvSid: null, lang: 'fre', title: 'Français (fichier)', codec: 'SRT', isExternal: true, externalUrl: 'x' },
    ];
    assert.ok(isImageSubtitle(subs[0]) && !isImageSubtitle(subs[1]));
    const p1 = offlineSubtitlePlan(subs, '4');
    assert.deepEqual(p1.text.map((s) => s.index), [6, 5, 4, 7], 'le choisi, les forcés, puis les autres');
    assert.deepEqual(p1.image.map((s) => s.index), [3]);
    assert.equal(p1.chosenIndex, 6);
    assert.equal(offlineSubtitlePlan(subs, 'ext:4').chosenIndex, 7, 'un sous-titre à côté du fichier');
    const p2 = offlineSubtitlePlan(subs, '1');
    assert.equal(p2.chosenIndex, null);
    assert.equal(p2.chosenIsImage, true, 'le sous-titre choisi est en images : dit à l’utilisateur');
    assert.equal(offlineSubtitlePlan(subs, 'no', 2).text.length, 2);
    assert.deepEqual(offlineSubtitlePlan(undefined, 'no'), { text: [], image: [], chosenIndex: null, chosenIsImage: false });

    // Le poids attendu : celui du fichier en original, le débit demandé sinon (jamais plus que le fichier).
    const film = { size: 40_000_000_000, durationSec: 9000 };
    assert.equal(offlineSizeEstimate(film, 'original'), 40_000_000_000);
    assert.equal(offlineSizeEstimate(film, '1080p-8m'), 9_000_000_000);
    assert.equal(offlineSizeEstimate({ size: 700_000_000, durationSec: 9000 }, '1080p-20m'), 700_000_000);
    assert.equal(offlineSizeEstimate({ durationSec: 0 }, '720p-4m'), 0);

    // L'avancement : le temps de film reçu (HLS), sinon les octets ; 100 % seulement une fois le fichier prêt.
    assert.deepEqual(offlineProgress({ loadedBytes: 0, totalMs: 0, stage: 'start' }, 1000), { percent: 0, loadedBytes: 0, totalBytes: 1000 });
    assert.deepEqual(offlineProgress({ loadedBytes: 2_000_000_000, doneMs: 900_000, totalMs: 9_000_000, stage: 'film' }, 1), { percent: 10, loadedBytes: 2_000_000_000, totalBytes: 20_000_000_000 });
    assert.equal(offlineProgress({ loadedBytes: 500, totalBytes: 1000, stage: 'film' }).percent, 50);
    assert.equal(offlineProgress({ loadedBytes: 1000, totalBytes: 1000, stage: 'film' }).percent, 99);
    assert.equal(offlineProgress({ loadedBytes: 5, doneMs: 9, totalMs: 9, stage: 'finish' }).percent, 99);

    // Ce que l'appli garde du film, et les pistes que le lecteur retrouve sans serveur.
    const item = { id: 'jf:srv:dune2', rawId: 'dune2', serverId: 'srv', mediaSourceId: 'dune2ms', type: 'Movie', title: 'Dune 2', durationSec: 9960, audioTracks: audios, chapters: [{ index: 0, name: 'Arrakis', startSec: 0 }], isDolbyVision: true };
    const manifest = buildOfflineManifest({
        item,
        plan: { kind: 'hls' },
        quality: 'original',
        audio: audios[1],
        result: { regular: true, durationMs: 9_959_500, chosenSubtitle: 6 },
        subtitles: [{ ...subs[3], path: '/hors-ligne/jf_srv_dune2.sub6.vtt' }, { ...subs[2], path: '/hors-ligne/jf_srv_dune2.sub5.vtt' }],
        imageSubtitles: [subs[0]],
        posterPath: '/hors-ligne/jf_srv_dune2.poster.jpg',
    });
    assert.equal(offlineManifestKey(item.id), 'video:offline:jf:srv:dune2');
    assert.equal(manifest.durationSec, 9960, 'la durée du fichier fait');
    assert.equal(manifest.audio.index, 2);
    assert.deepEqual(manifest.audioTracks, [], 'du HLS : une seule piste dans la copie');
    assert.deepEqual(JSON.parse(JSON.stringify(manifest)), manifest, 'se range tel quel dans les réglages');
    const t = offlineSessionTracks(manifest);
    assert.equal(t.audioTracksMeta.length, 1);
    assert.equal(t.audioTracksMeta[0].lang, 'fre');
    assert.deepEqual(t.subtitleTracksMeta.map((s) => [s.mpvSid, s.index, s.offlinePath]), [[1, 6, '/hors-ligne/jf_srv_dune2.sub6.vtt'], [2, 5, '/hors-ligne/jf_srv_dune2.sub5.vtt']]);
    assert.equal(t.sid, '1', 'les sous-titres choisis au téléchargement, affichés au démarrage');
    assert.equal(offlineSessionTracks({ ...manifest, chosenSubtitle: null }).sid, 'no');
    assert.deepEqual(offlineSessionTracks(null), { audioTracksMeta: [], subtitleTracksMeta: [], sid: 'no' });
    // Un MP4 copié tel quel garde toutes ses pistes audio.
    const direct = buildOfflineManifest({ item, plan: { kind: 'direct' }, audio: audios[0], result: {} });
    assert.equal(offlineSessionTracks(direct).audioTracksMeta.length, 2);

    // Un film fini sans la page (l'iPhone verrouillé, l'appli fermée avant son retour) : ce que le
    // téléchargement avait gardé de lui suffit à le ranger. Ni adresse ni jeton n'y voyagent.
    const { offlineDownloadContext, offlineRecordFromContext, offlineResumeOptions, offlineSpeedText } = await import('../src/app/offline.js');
    const context = offlineDownloadContext({
        item: { ...item, subtitle: 'Film', posterUrl: 'https://nas/poster', size: 5, bavard: 'x' },
        full: { ...item, bavard: 'x' },
        plan: { kind: 'hls', url: 'https://nas/master.m3u8?ApiKey=tok', playSessionId: 'dl' },
        quality: 'original',
        audio: audios[1],
        subPlan: { text: [subs[3], subs[2]], image: [subs[0]], chosenIndex: 6 },
        container: 'mp4',
    });
    assert.deepEqual(JSON.parse(JSON.stringify(context)), context, 'voyage tel quel jusqu’à l’appareil et retour');
    assert.ok(!/tok|bavard|master\.m3u8/.test(JSON.stringify(context)), 'ni adresse, ni jeton, ni plus que le manifeste ne lit');
    const record = offlineRecordFromContext(context, {
        path: '/hors-ligne/jf_srv_dune2.mp4',
        size: 2_400_000_000,
        regular: true,
        durationMs: 9_959_500,
        sidecars: [
            { name: 'sub6.vtt', path: '/hors-ligne/jf_srv_dune2.sub6.vtt', error: '' },
            { name: 'sub5.vtt', path: '', error: 'HTTP 500' },
            { name: 'poster.jpg', path: '/hors-ligne/jf_srv_dune2.poster.jpg', error: '' },
        ],
    });
    assert.deepEqual([record.row.itemId, record.row.path, record.row.size, record.row.container, record.row.title], ['jf:srv:dune2', '/hors-ligne/jf_srv_dune2.mp4', 2_400_000_000, 'MP4', 'Dune 2']);
    assert.deepEqual(record.manifest.subtitles.map((s) => [s.index, s.path]), [[6, '/hors-ligne/jf_srv_dune2.sub6.vtt']], 'le sous-titre manqué n’est pas promis');
    assert.deepEqual([record.manifest.kind, record.manifest.audio.index, record.manifest.chosenSubtitle, record.manifest.durationSec], ['hls', 2, 6, 9960]);
    assert.equal(record.manifest.posterPath, '/hors-ligne/jf_srv_dune2.poster.jpg');
    assert.deepEqual(record.manifest.chapters, item.chapters);
    assert.equal(offlineRecordFromContext(null, { path: 'x' }), null);
    assert.equal(offlineRecordFromContext(context, null), null);
    // Un fichier gardé tel quel (libmpv, Android) : sa ligne, pas de manifeste.
    const plain = offlineRecordFromContext(offlineDownloadContext({ item, container: 'mkv' }), { path: '/hors-ligne/x.mkv', size: 9 });
    assert.deepEqual([plain.manifest, plain.row.container, plain.row.size], [null, 'MKV', 9]);
    // Un téléchargement arrêté (l'appli fermée, l'appareil qui reprend la main) : « Reprendre » le relance
    // avec les mêmes choix, pour qu'il reparte du fichier déjà reçu plutôt que de zéro.
    assert.deepEqual(offlineResumeOptions(context, { subtitleTracks: subs }), { quality: 'original', audioIndex: 2, aid: '2', sid: '4', route: 'hls' });
    assert.equal(offlineSubtitlePlan(subs, offlineResumeOptions(context, { subtitleTracks: subs }).sid).chosenIndex, 6, 'le même sous-titre au démarrage');
    const origine = offlineDownloadContext({ item, full: item, plan: { kind: 'origine' }, quality: 'original', audio: audios[1], subPlan: { text: [subs[4]], image: [], chosenIndex: 7 } });
    assert.deepEqual(offlineResumeOptions(origine, { subtitleTracks: subs }), { quality: 'original', audioIndex: 2, aid: '2', sid: 'ext:4' }, 'la voie du fichier d’origine se redécide pareil');
    const muet = offlineDownloadContext({ item, full: item, plan: { kind: 'hls' }, quality: '1080p-20m', audio: null, subPlan: { text: [], image: [], chosenIndex: null } });
    assert.deepEqual(offlineResumeOptions(muet, null), { quality: '1080p-20m', audioIndex: null, aid: 'auto', sid: 'no', route: 'hls' });
    assert.equal(offlineResumeOptions(offlineDownloadContext({ item, container: 'mkv' }), item), null, 'un fichier gardé tel quel reprend sans choix');
    assert.equal(offlineResumeOptions(null, item), null);
    // Le journal dit où le temps est passé.
    assert.equal(offlineSpeedText({ elapsedMs: 720_000, fetchedBytes: 2_304_000_000, waitMs: 610_000, transferMs: 390_000 }), 'en 12 min, 3,2 Mo/s, attente serveur 61 %');
    assert.equal(
        offlineSpeedText({ elapsedMs: 30_000, fetchedBytes: 60_000_000, waitMs: 0, transferMs: 1000, resumedBytes: 900_000_000, sidecarsMs: 4200 }),
        'en 30 s, 2,0 Mo/s, attente serveur 0 %, sous-titres et affiche 4 s, repris à 900 Mo'
    );
    assert.equal(offlineSpeedText({}), '');
    console.log('✓ Films hors ligne (iPhone) : adresses, copies illisibles, sous-titres, poids, avancement, film fini sans la page');
}

// Le fichier d'origine (iPhone) : un MKV que l'iPhone lit une fois refait en MP4 sur l'appareil se télécharge
// tel quel, à la vitesse du réseau ; le reste passe par le serveur (HLS). Ce qui se décide d'après Jellyfin.
{
    const { offlineRoute, offlineSpaceNeeded, offlineProgress, offlineSpeedText, offlineAudioNote, buildOfflineManifest, offlineSessionTracks } = await import('../src/app/offline.js');
    const { resolveOfflineDownload } = await import('../src/sources/jellyfin.js');
    const film = inspectMediaStreams({
        Id: 'dune2',
        MediaSources: [
            {
                Id: 'dune2ms',
                Container: 'mkv',
                Size: 8_400_000_000,
                MediaStreams: [
                    { Type: 'Video', Index: 0, Codec: 'hevc', Profile: 'Main 10', BitDepth: 10, Width: 3840, Height: 2160, VideoRangeType: 'DOVIWithHDR10', DvProfile: 8, DvBlSignalCompatibilityId: 1 },
                    { Type: 'Audio', Index: 1, Codec: 'truehd', Language: 'fre', Channels: 8, Title: 'Français TrueHD Atmos 7.1', IsDefault: true },
                    { Type: 'Audio', Index: 2, Codec: 'ac3', Language: 'fre', Channels: 2, Title: 'Audiodescription' },
                    { Type: 'Audio', Index: 3, Codec: 'ac3', Language: 'fre', Channels: 6, Title: 'Français AC-3 5.1' },
                    { Type: 'Audio', Index: 4, Codec: 'eac3', Language: 'fre', Channels: 6, Title: 'Français E-AC-3 5.1' },
                    { Type: 'Audio', Index: 5, Codec: 'dts', Language: 'eng', Channels: 6, Title: 'Anglais DTS-HD MA' },
                    { Type: 'Audio', Index: 6, Codec: 'aac', Language: 'eng', Channels: 2, Title: 'Anglais (fichier à côté)', IsExternal: true },
                    { Type: 'Subtitle', Index: 7, Codec: 'subrip', Language: 'fre' },
                ],
            },
        ],
    });
    const [truehd, , ac3, eac3, dts, external] = film.audioTracks;
    assert.deepEqual([film.videoProfile, film.videoBitDepth, film.dvProfileNum, film.dvBlCompat, film.isInterlaced, external.isExternal], ['Main 10', 10, 8, 1, false, true]);

    // HEVC Main 10, Dolby Vision 8.1 (base HDR10), E-AC-3 : le fichier d'origine.
    assert.deepEqual(offlineRoute(film, { audio: eac3 }), { route: 'origine', reason: '', audio: eac3 });
    // TrueHD : la piste E-AC-3 de la même langue (pas l'audiodescription), dit dans la fenêtre.
    const swapped = offlineRoute(film, { audio: truehd });
    assert.deepEqual([swapped.route, swapped.audio.index, swapped.swappedFrom.index], ['origine', 4, 1]);
    assert.match(swapped.reason, /TrueHD.*remplacé/);
    // Sans E-AC-3, l'AC-3 5.1 plutôt que l'AC-3 stéréo (une audiodescription, de toute façon écartée).
    const noEac3 = { ...film, audioTracks: film.audioTracks.filter((a) => a !== eac3) };
    assert.equal(offlineRoute(noEac3, { audio: truehd }).audio.index, 3);
    // DTS sans autre piste anglaise en Dolby : le serveur.
    assert.deepEqual([offlineRoute(film, { audio: dts }).route, offlineRoute(film, { audio: dts }).reason], ['hls', 'son DTS-HD (l’iPhone ne le lit pas)']);
    // Une piste dans un fichier à côté du film n'est pas dans son fichier d'origine.
    assert.equal(offlineRoute(film, { audio: external }).route, 'hls');
    // Une qualité réduite, un MP4, un appareil qui ne convertit pas, un AVI : comme avant.
    assert.equal(offlineRoute(film, { audio: eac3, quality: '720p-4m' }).route, 'hls');
    assert.equal(offlineRoute({ ...film, container: 'MP4' }, { audio: eac3 }).route, 'direct');
    assert.equal(offlineRoute(film, { audio: eac3, convert: false }).route, 'hls');
    assert.equal(offlineRoute({ ...film, container: 'AVI' }, { audio: eac3 }).reason, 'conteneur AVI');
    // L'image : Dolby Vision 5 et 7, 8 sans image de base, H.264 High 10, HEVC 4:2:2, MPEG-2, entrelacé.
    const look = (extra) => offlineRoute({ ...film, ...extra }, { audio: eac3 });
    assert.deepEqual([look({ dvProfileNum: 5, dvProfile: 'P5' }).route, look({ dvProfileNum: 5, dvProfile: 'P5' }).reason], ['hls', 'Dolby Vision P5']);
    assert.equal(look({ dvProfileNum: 7, dvProfile: 'P7' }).route, 'hls');
    assert.equal(look({ dvBlCompat: 0 }).route, 'hls');
    assert.equal(look({ isDolbyVision: false, videoCodec: 'H264', videoProfile: 'High 10', videoBitDepth: 10 }).reason, 'H.264 High 10');
    assert.equal(look({ isDolbyVision: false, videoProfile: 'Main 4:2:2 10' }).route, 'hls');
    assert.equal(look({ isDolbyVision: false, videoCodec: 'MPEG2VIDEO' }).reason, 'vidéo MPEG2VIDEO');
    assert.equal(look({ isInterlaced: true }).reason, 'image entrelacée');
    assert.equal(look({ isDolbyVision: false, videoCodec: 'H264', videoProfile: 'High', videoBitDepth: 8 }).route, 'origine');
    // Le son que l'iPhone lit tel quel une fois le MKV refait : AAC, AC-3, E-AC-3, MP3, FLAC, ALAC ; pas Opus
    // (une seule piste dans le fichier : rien pour la remplacer).
    for (const [codec, route] of [['AAC', 'origine'], ['MP3', 'origine'], ['FLAC', 'origine'], ['ALAC', 'origine'], ['OPUS', 'hls'], ['VORBIS', 'hls']]) {
        const lone = { ...eac3, codec };
        assert.equal(offlineRoute({ ...film, audioTracks: [lone] }, { audio: lone }).route, route, codec);
    }
    // Opus avec une piste E-AC-3 de la même langue : celle-ci.
    assert.equal(offlineRoute(film, { audio: { ...truehd, codec: 'OPUS', badge: 'OPUS' } }).audio.index, 4);
    assert.equal(offlineAudioNote({ codec: 'FLAC' }, 'origine'), 'gardée telle quelle');

    // L'adresse : le flux « static » (pas de conversion sur le serveur), rangé en .mp4.
    const plan = resolveOfflineDownload({ baseUrl: 'https://nas.example.test:8920/', rawId: 'dune2', mediaSourceId: 'dune2ms', token: 'tok', container: 'mkv', route: 'origine' });
    assert.deepEqual([plan.kind, plan.container, plan.playSessionId], ['origine', 'mp4', '']);
    assert.equal(plan.url, 'https://nas.example.test:8920/Videos/dune2/stream.mkv?static=true&MediaSourceId=dune2ms&ApiKey=tok');
    const client = createJellyfinClient({ id: 'srv', name: 'NAS', url: 'https://nas.example.test:8920', token: 'tok', userId: 'u', deviceId: 'iphone-1', fetchImpl: async () => ({ ok: true, json: async () => ({}) }) });
    assert.equal(client.offlineDownload({ rawId: 'dune2', mediaSourceId: 'dune2ms', container: 'MKV' }, { route: 'origine' }).kind, 'origine');
    assert.equal(client.offlineDownload({ rawId: 'dune2', mediaSourceId: 'dune2ms', container: 'MKV' }).kind, 'hls');

    // La place : le fichier d'origine et sa copie ensemble, le temps de la conversion.
    const margin = 64 * 1024 * 1024;
    assert.deepEqual(offlineSpaceNeeded('origine', 8_000_000_000, 20_000_000_000), { need: 16_000_000_000 + margin, enough: true });
    assert.equal(offlineSpaceNeeded('origine', 8_000_000_000, 12_000_000_000).enough, false);
    assert.equal(offlineSpaceNeeded('hls', 8_000_000_000, 12_000_000_000).enough, true);
    assert.equal(offlineSpaceNeeded('origine', 8_000_000_000, null).enough, true, 'place inconnue : on ne bloque pas');

    // L'avancement : recevoir compte pour 95 %, la conversion pour le reste (le téléchargement le compte).
    assert.equal(offlineProgress({ loadedBytes: 4_200_000_000, totalBytes: 8_400_000_000, stage: 'film', permille: 475 }, 1, 'origine').percent, 47);
    assert.equal(offlineProgress({ loadedBytes: 8_400_000_000, totalBytes: 8_400_000_000, stage: 'convert', permille: 974 }, 1, 'origine').percent, 97);
    assert.equal(offlineProgress({ loadedBytes: 100, totalBytes: 1000, stage: 'film' }, 1, 'origine').percent, 9, 'sans permille : 95 % des octets');
    // Le journal : le débit du réseau sans le temps de la conversion, puis la conversion.
    assert.equal(offlineSpeedText({ elapsedMs: 300_000, remuxMs: 60_000, fetchedBytes: 8_400_000_000, waitMs: 100, transferMs: 239_900 }), 'en 5 min, 35,0 Mo/s, attente serveur 0 %, conversion sur l’appareil 60 s');

    // La copie n'a que la piste audio gardée, comme une copie préparée par le serveur.
    const manifest = buildOfflineManifest({ item: { id: 'jf:srv:dune2', audioTracks: film.audioTracks }, plan: { kind: 'origine' }, audio: eac3, result: {} });
    assert.deepEqual([manifest.kind, manifest.audioTracks.length], ['origine', 0]);
    assert.deepEqual(offlineSessionTracks(manifest).audioTracksMeta.map((a) => [a.index, a.mpvAid]), [[4, 1]]);
    console.log('✓ Films hors ligne (iPhone) : le fichier d’origine refait sur l’appareil, ou le serveur (chemin, son remplacé, place, avancement)');
}

// Lecture en ligne par le <video> (iPhone) : la piste choisie dans le lecteur est un numéro d'ordre, Jellyfin
// attend l'index du flux dans le fichier. Un UHD à deux pistes vidéo (Dolby Vision à deux couches) : les
// pistes audio commencent à l'index 2, les sous-titres à 5.
{
    const { audioStreamIndexFor, subtitleStreamIndexFor } = await import('../src/sources/jellyfin.js');
    const uhd = inspectMediaStreams({
        Id: 'uhd',
        MediaSources: [
            {
                Id: 'uhdms',
                Container: 'mkv',
                MediaStreams: [
                    { Type: 'Video', Index: 0, Codec: 'hevc', Width: 3840, Height: 2160 },
                    { Type: 'Video', Index: 1, Codec: 'hevc', Width: 1920, Height: 1080 },
                    { Type: 'Audio', Index: 2, Codec: 'truehd', Language: 'eng', Channels: 8, IsDefault: true },
                    { Type: 'Audio', Index: 3, Codec: 'eac3', Language: 'fre', Channels: 6 },
                    { Type: 'Audio', Index: 4, Codec: 'ac3', Language: 'fre', Channels: 2, Title: 'Audiodescription' },
                    { Type: 'Subtitle', Index: 5, Codec: 'PGSSUB', Language: 'fre' },
                    { Type: 'Subtitle', Index: 6, Codec: 'subrip', Language: 'fre', IsForced: true },
                    { Type: 'Subtitle', Index: 7, Codec: 'subrip', Language: 'eng' },
                    { Type: 'Subtitle', Index: 8, Codec: 'subrip', Language: 'fre', IsExternal: true },
                ],
            },
        ],
    });
    assert.deepEqual(uhd.audioTracks.map((a) => [a.mpvAid, a.index]), [[1, 2], [2, 3], [3, 4]]);
    assert.deepEqual(uhd.subtitleTracks.map((s) => [s.mpvSid, s.index]), [[1, 5], [2, 6], [3, 7], [null, 8]]);
    // Le son : la 2e piste (la VF) est le flux 3, pas le flux 2 (la VO, que Jellyfin aurait servie).
    assert.equal(audioStreamIndexFor(uhd.audioTracks, '2'), 3);
    assert.equal(audioStreamIndexFor(uhd.audioTracks, 1), 2);
    assert.equal(audioStreamIndexFor(uhd.audioTracks, 'auto'), null, '« auto » : Jellyfin prend sa piste par défaut');
    assert.equal(audioStreamIndexFor(uhd.audioTracks, null), null);
    assert.equal(audioStreamIndexFor(uhd.audioTracks, '9'), null, 'une piste inconnue : rien de faux n’est demandé');
    assert.equal(audioStreamIndexFor(undefined, '1'), null);
    // Les sous-titres : le 2e joint au fichier est le flux 6 (le flux 2 est une piste audio).
    assert.equal(subtitleStreamIndexFor(uhd.subtitleTracks, '2'), 6);
    assert.equal(subtitleStreamIndexFor(uhd.subtitleTracks, 3), 7);
    assert.equal(subtitleStreamIndexFor(uhd.subtitleTracks, 'no'), null);
    assert.equal(subtitleStreamIndexFor(uhd.subtitleTracks, 'auto'), null);
    assert.equal(subtitleStreamIndexFor(uhd.subtitleTracks, 'ext:3'), null, 'à côté du fichier : lu à part, pas dans le flux');
    assert.equal(subtitleStreamIndexFor(uhd.subtitleTracks, '8'), null, 'pas de 8e sous-titre joint (8 est l’index de l’externe)');
    // Un fichier de sous-titres déposé dans le lecteur n'est pas sur le serveur.
    assert.equal(subtitleStreamIndexFor([...uhd.subtitleTracks, { index: 14, mpvSid: 14, isExternal: false, cues: [] }], '14'), null);
    assert.equal(subtitleStreamIndexFor(null, '1'), null);
    // L'adresse de lecture porte ces index.
    const q = new URL(
        resolveIosPlaybackStream({
            baseUrl: 'https://nas.example.test',
            rawId: 'uhd',
            mediaSourceId: 'uhdms',
            container: 'mkv',
            token: 'tok',
            audioStreamIndex: audioStreamIndexFor(uhd.audioTracks, '2'),
            subtitleStreamIndex: subtitleStreamIndexFor(uhd.subtitleTracks, '2'),
        }).url
    ).searchParams;
    assert.equal(q.get('AudioStreamIndex'), '3');
    assert.equal(q.get('SubtitleStreamIndex'), '6');
    assert.equal(q.get('SubtitleMethod'), 'Hls');
    // Rien de choisi : aucun des deux paramètres.
    const q0 = new URL(resolveIosPlaybackStream({ baseUrl: 'https://nas.example.test', rawId: 'uhd', container: 'mkv', token: 'tok', audioStreamIndex: audioStreamIndexFor(uhd.audioTracks, 'auto'), subtitleStreamIndex: subtitleStreamIndexFor(uhd.subtitleTracks, 'no') }).url).searchParams;
    assert.equal(q0.get('AudioStreamIndex'), null);
    assert.equal(q0.get('SubtitleStreamIndex'), null);
    console.log('✓ Lecture en ligne : l’index Jellyfin de la piste audio et du sous-titre choisis');
}

// Le nom d'un film en logo (src/app/title-logo.js) : un logo « français » de TMDB peut être celui du Québec
// (« Âme » pour Soul). On en doute quand le titre en France est le titre original d'un film non français.
{
    const { plainTitle, titleLogoDoubt, originalLogoLanguage, pickTitleLogo } = await import('../src/app/title-logo.js');
    assert.equal(plainTitle('WALL·E'), plainTitle('Wall-E'));
    assert.equal(plainTitle('Amélie'), 'amelie');
    assert.notEqual(plainTitle('君の名は。'), '', 'un titre original en japonais reste un titre');
    const usa = ['United States of America'];
    // Soul : même titre en France, film américain : le logo « français » ne peut être que « Soul » ou « Âme ».
    assert.equal(titleLogoDoubt({ type: 'Movie', title: 'Soul', originalTitle: 'Soul', productionLocations: usa }), true);
    assert.equal(titleLogoDoubt({ type: 'Series', title: 'Severance', originalTitle: 'Severance', productionLocations: usa }), true);
    // Un titre traduit en France : le logo « français » est celui de la France ou du Québec, rien ne les départage.
    assert.equal(titleLogoDoubt({ type: 'Movie', title: 'Là-haut', originalTitle: 'Up', productionLocations: usa }), false);
    assert.equal(titleLogoDoubt({ type: 'Movie', title: 'Your Name.', originalTitle: '君の名は。', productionLocations: ['Japan'] }), false);
    // Un film français : son logo « français » est le logo d'origine.
    assert.equal(titleLogoDoubt({ type: 'Movie', title: 'Intouchables', originalTitle: 'Intouchables', productionLocations: ['France'] }), false);
    assert.equal(titleLogoDoubt({ type: 'Movie', title: 'Valérian', originalTitle: 'Valérian', productionLocations: ['United States of America', 'France'] }), false);
    // Sans titre original, ou pour un épisode (son logo est celui de sa série) : pas de doute ici.
    assert.equal(titleLogoDoubt({ type: 'Movie', title: 'Soul', originalTitle: '', productionLocations: usa }), false);
    assert.equal(titleLogoDoubt({ type: 'Episode', title: 'Pilot', originalTitle: 'Pilot', productionLocations: usa }), false);
    // Pays inconnu : on doute (le titre écrit ne trompe jamais).
    assert.equal(titleLogoDoubt({ type: 'Movie', title: 'Soul', originalTitle: 'Soul' }), true);
    assert.equal(titleLogoDoubt(null), false);

    assert.equal(originalLogoLanguage({ productionLocations: usa }), 'en');
    assert.equal(originalLogoLanguage({ productionLocations: ['Spain', 'United States of America'] }), 'es');
    assert.equal(originalLogoLanguage({ productionLocations: ['Japon'] }), 'ja');
    assert.equal(originalLogoLanguage({ productionLocations: ['Iceland'] }), '');
    assert.equal(originalLogoLanguage({}), '');

    const fr = { url: 'https://image.tmdb.org/t/p/original/ame.png', language: 'fr', rating: 5.5, votes: 4 };
    const en1 = { url: 'https://image.tmdb.org/t/p/original/soul-1.png', language: 'en', rating: 5.3, votes: 2 };
    const en2 = { url: 'https://image.tmdb.org/t/p/original/soul-2.png', language: 'en', rating: 5.8, votes: 9 };
    const none = { url: 'https://image.tmdb.org/t/p/original/soul-0.png', language: '', rating: 5.2, votes: 1 };
    const es = { url: 'https://image.tmdb.org/t/p/original/casa.png', language: 'es', rating: 5.1, votes: 1 };
    // Un logo « fr » existe : celui de la langue d'origine, le mieux noté.
    assert.deepEqual(pickTitleLogo([fr, en1, en2, none], 'en'), { use: 'remote', url: en2.url });
    // Pas de logo « fr » chez TMDB : celui que Jellyfin garde ne peut pas être une traduction.
    assert.deepEqual(pickTitleLogo([en1, none], 'en'), { use: 'stored' });
    assert.deepEqual(pickTitleLogo([], 'en'), { use: 'stored' });
    // La casa de papel : le logo espagnol, pas l'anglais (« Money Heist »).
    assert.deepEqual(pickTitleLogo([fr, en1, es], 'es'), { use: 'remote', url: es.url });
    // Rien dans la langue d'origine : un logo sans langue, sinon le titre écrit (jamais le « fr », ni une autre langue).
    assert.deepEqual(pickTitleLogo([fr, en1, none], 'es'), { use: 'remote', url: none.url });
    assert.deepEqual(pickTitleLogo([fr, en1], 'es'), { use: 'text' });
    assert.deepEqual(pickTitleLogo([fr, en1], ''), { use: 'text' }, 'langue d’origine inconnue');
    assert.deepEqual(pickTitleLogo([fr], 'en'), { use: 'text' });
    // Une adresse qui n'est pas en https n'est pas montrée.
    assert.deepEqual(pickTitleLogo([fr, { ...en1, url: 'http://exemple.test/x.png' }], 'en'), { use: 'text' });

    // Jellyfin : la liste des logos de TMDB, et les pays de production sur chaque titre.
    const asked = [];
    const jf = createJellyfinClient({
        id: 'srv',
        name: 'NAS',
        url: 'https://nas.example.test',
        token: 'tok',
        userId: 'u',
        deviceId: 'd',
        fetchImpl: async (url) => {
            asked.push(String(url));
            if (/RemoteImages/.test(url)) return { ok: true, json: async () => ({ Images: [{ Url: fr.url, Language: 'fr', CommunityRating: 5.5, VoteCount: 4, Type: 'Logo' }, { Url: en2.url, Language: 'en', CommunityRating: 5.8, VoteCount: 9, Type: 'Logo' }, { Url: 'https://x/y.jpg', Language: 'en', Type: 'Backdrop' }] }) };
            return { ok: true, json: async () => ({ Id: 'soul', Type: 'Movie', Name: 'Soul', OriginalTitle: 'Soul', ProductionLocations: usa, ImageTags: { Logo: 'l1' } }) };
        },
    });
    const logos = await jf.getRemoteLogos('soul');
    assert.match(asked[0], /\/Items\/soul\/RemoteImages\?type=Logo&includeAllLanguages=true/);
    assert.deepEqual(logos.map((l) => l.language), ['fr', 'en']);
    assert.deepEqual(pickTitleLogo(logos, 'en'), { use: 'remote', url: en2.url });
    const soul = await jf.getItemDetails('soul');
    assert.deepEqual(soul.productionLocations, usa);
    assert.equal(titleLogoDoubt(soul), true);
    assert.match(soul.logoUrl, /\/Items\/soul\/Images\/Logo/);
    console.log('✓ Nom en logo : un logo « français » douteux (Québec) laisse place à celui d’origine, ou au titre écrit');
}

// Les jaquettes : la langue du titre écrit dessus, et celle d'un titre que Jellyfin n'a pas reconnu.
{
    const { pickPoster, tmdbPosterSize, sameTitle, matchSearchResult, searchQueries } = await import('../src/app/poster-lang.js');
    const t = (p) => `https://image.tmdb.org/t/p/original${p}`;
    const imgs = [
        { url: t('/fr1.jpg'), language: 'fr', rating: 5.2, votes: 3 },
        { url: t('/en1.jpg'), language: 'en', rating: 5.0, votes: 2 },
        { url: t('/en2.jpg'), language: 'en', rating: 5.6, votes: 8 },
        { url: t('/xx.jpg'), language: '', rating: 9, votes: 9 },
        { url: 'http://exemple.test/en.jpg', language: 'en', rating: 10, votes: 10 },
    ];
    assert.equal(pickPoster(imgs, 'en'), 'https://image.tmdb.org/t/p/w500/en2.jpg');
    assert.equal(pickPoster(imgs, 'fr'), 'https://image.tmdb.org/t/p/w500/fr1.jpg');
    assert.equal(pickPoster(imgs, 'de'), '');
    assert.equal(pickPoster(imgs, ''), '');
    assert.equal(tmdbPosterSize('https://image.tmdb.org/t/p/w1280/a.jpg', 'w342'), 'https://image.tmdb.org/t/p/w342/a.jpg');
    // Un nom de dossier avec une faute : le titre de TMDB est retrouvé.
    assert.equal(sameTitle('Le Phare Bleux', 'Le Phare Bleu'), true);
    assert.equal(sameTitle('WALL·E', 'Wall-E'), true);
    assert.equal(sameTitle('Up', 'Us'), false);
    assert.equal(sameTitle('Lumen', 'Lucie'), false);
    const res = [
        { mediaType: 'movie', title: 'How I Met Your Mother', year: 2005, posterPath: '/m.jpg' },
        { mediaType: 'tv', title: 'How I Met Your Father', year: 2022, posterPath: '/f.jpg' },
        { mediaType: 'tv', title: 'How I Met Your Mother', year: 2005, posterPath: '/h.jpg' },
    ];
    assert.equal(matchSearchResult(res, { type: 'Series', title: 'How I Met You Mother', year: null })?.posterPath, '/h.jpg');
    assert.equal(matchSearchResult(res, { type: 'Series', title: 'How I Met You Mother', year: 2015 }), null);
    assert.equal(matchSearchResult([{ ...res[2], posterPath: null }], { type: 'Series', title: 'How I Met Your Mother' }), null);
    assert.deepEqual(searchQueries('How I Met You Mother'), ['How I Met You Mother', 'How I Met You']);
    assert.deepEqual(searchQueries('Lumen'), ['Lumen']);

    const asked = [];
    const jf = createJellyfinClient({
        id: 'srv',
        name: 'NAS',
        url: 'https://nas.example.test',
        token: 'tok',
        userId: 'u',
        deviceId: 'd',
        fetchImpl: async (url) => {
            asked.push(String(url));
            return { ok: true, json: async () => ({ Images: [{ Url: t('/en.jpg'), Language: 'en', CommunityRating: 5, VoteCount: 1, Type: 'Primary' }, { Url: t('/b.jpg'), Language: 'en', Type: 'Backdrop' }] }) };
        },
    });
    const posters = await jf.getRemotePosters('himym');
    assert.match(asked[0], /\/Items\/himym\/RemoteImages\?type=Primary&providerName=TheMovieDb&includeAllLanguages=true/);
    assert.equal(posters.length, 1);
    assert.equal(pickPoster(posters, 'en'), 'https://image.tmdb.org/t/p/w500/en.jpg');

    // Les barres de défilement : la classe pendant qu'on défile, retirée après.
    const { installScrollReveal } = await import('../src/app/scroll-reveal.js');
    const listeners = [];
    const cls = new Set();
    const root = { classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c) } };
    const doc = { documentElement: root, body: {}, scrollingElement: root, addEventListener: (type, fn) => listeners.push(fn), removeEventListener: () => {} };
    installScrollReveal({ doc, delay: 20 });
    listeners[0]({ target: doc });
    assert.equal(cls.has('k-scrolling'), true);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(cls.has('k-scrolling'), false);
    console.log('✓ Jaquettes : titre en français ou en anglais, affiche de TMDB pour un titre mal reconnu ; barres de défilement fugitives');
}

// Barre de son par l'ARC (arc.js) : le Dolby Digital Plus plutôt que le TrueHD, la conversion
// par le lecteur réseau quand rien ne passe, les sous-titres qui suivent une lecture HLS.
{
    const { pickArcAudio, needsArcConversion, arcFriendly, arcAudioOutput, hlsSubtitlePick } = await import('../src/app/arc.js');
    const thd = { index: 1, mpvAid: 1, lang: 'eng', codec: 'TRUEHD', channels: 8, isAtmos: true, title: 'English TrueHD Atmos 7.1' };
    const ddp = { index: 2, mpvAid: 2, lang: 'eng', codec: 'EAC3', channels: 6, isAtmos: true, title: 'English DD+ Atmos' };
    const ac3 = { index: 3, mpvAid: 3, lang: 'eng', codec: 'AC3', channels: 6, title: 'English AC3 5.1' };
    const com = { index: 4, mpvAid: 4, lang: 'eng', codec: 'AC3', channels: 2, title: 'Commentary' };
    const fre = { index: 5, mpvAid: 5, lang: 'fre', codec: 'TRUEHD', channels: 8, title: 'Français TrueHD' };
    const fre20 = { index: 6, mpvAid: 6, lang: 'fre', codec: 'AC3', channels: 2, title: 'Français 2.0' };
    assert.equal(pickArcAudio([thd, ddp, ac3, com], thd), ddp, 'TrueHD Atmos : le DD+ Atmos de la même langue');
    assert.equal(pickArcAudio([thd, ac3, com], thd), ac3, 'Sans DD+ : le Dolby Digital 5.1');
    assert.equal(pickArcAudio([ac3, ddp], ac3), ddp, 'Du Dolby Digital au Dolby Digital Plus');
    assert.equal(pickArcAudio([thd, ddp, fre], fre), fre, 'Jamais une autre langue');
    assert.equal(pickArcAudio([fre, fre20], fre), fre, 'Pas un 2.0 plus pauvre que la conversion en 5.1');
    assert.equal(pickArcAudio([thd, com], thd), thd, 'Jamais un commentaire');
    assert.equal(pickArcAudio([], null), null);
    assert.equal(needsArcConversion(thd), true, 'Le TrueHD ne passe pas par l’ARC');
    assert.equal(needsArcConversion({ codec: 'DTS', channels: 6 }), true, 'Le DTS non plus');
    assert.equal(needsArcConversion({ codec: 'FLAC', channels: 6 }), true, 'Du multicanal décodé arriverait en stéréo');
    assert.equal(needsArcConversion(ddp), false);
    assert.equal(needsArcConversion({ codec: 'AAC', channels: 2 }), false, 'Le stéréo passe');
    assert.equal(arcFriendly(null), true);
    assert.deepEqual(arcAudioOutput(), { audioExclusive: true, audioSpdif: 'ac3,eac3' }, 'PC : le Dolby tel quel');
    assert.deepEqual(arcAudioOutput({ night: true }), { audioExclusive: true, audioSpdif: '' }, 'Mode nuit : décodé');
    const subs = [
        { index: 7, mpvSid: 1, codec: 'PGSSUB' },
        { index: 8, mpvSid: 2, codec: 'SUBRIP' },
        { index: 9, mpvSid: 3, codec: 'ASS' },
        { index: 10, isExternal: true, codec: 'SUBRIP', externalUrl: 'x' },
    ];
    assert.deepEqual(hlsSubtitlePick(subs, '3'), { subtitleStreamIndex: 9, sid: '2' }, 'Le rang parmi les sous-titres texte');
    assert.deepEqual(hlsSubtitlePick(subs, '1'), { subtitleStreamIndex: null, sid: 'no' }, 'Un sous-titre image ne suit pas');
    assert.deepEqual(hlsSubtitlePick(subs, 'no'), { subtitleStreamIndex: null, sid: 'no' });
    assert.deepEqual(hlsSubtitlePick(subs, 'ext:3'), { subtitleStreamIndex: null, sid: 'ext:3' }, 'Un externe reste à part');
    const { arcPlan, sourceSidFromHls, playSessionOf } = await import('../src/app/arc.js');
    const thdOnly = [{ ...thd }, { ...fre }];
    const p1 = arcPlan({ audioTracks: thdOnly, subtitleTracks: subs, aid: '1', sid: '3' });
    assert.deepEqual(p1, { convert: true, audioStreamIndex: 1, subtitleStreamIndex: 9, aid: 'auto', sid: '2', source: { aid: '1', sid: '3' } }, 'TrueHD : converti, le sous-titre texte suit');
    assert.deepEqual(arcPlan({ audioTracks: thdOnly, subtitleTracks: subs, aid: '1', sid: '1' }), { convert: false, aid: '1', sid: '1', reason: 'image-subs' }, 'Sous-titre en image : on le garde, pas de conversion');
    assert.deepEqual(arcPlan({ audioTracks: [ddp], subtitleTracks: subs, aid: '2', sid: 'no' }), { convert: false, aid: '2', sid: 'no' }, 'DD+ : le fichier tel quel');
    assert.equal(arcPlan({ audioTracks: thdOnly, subtitleTracks: subs, aid: 'auto', sid: 'no' }).audioStreamIndex, 1, 'auto : la première piste');
    assert.equal(arcPlan({ audioTracks: thdOnly, subtitleTracks: subs, aid: '1', sid: 'ext:3' }).sid, 'ext:3', 'Un externe reste à part');
    assert.equal(sourceSidFromHls(subs, '2'), '3', 'Le rang 2 du flux, c’est le sous-titre 3 du fichier');
    assert.equal(sourceSidFromHls(subs, '3'), 'ext:3', 'Un externe du flux : ext:<n>');
    assert.equal(sourceSidFromHls(subs, 'no'), 'no');
    assert.equal(sourceSidFromHls(subs, '9'), 'no', 'Hors de la liste : aucun');
    assert.equal(playSessionOf('https://nas/Videos/x/master.m3u8?A=1&PlaySessionId=ab%2Fc&ApiKey=z'), 'ab/c');
    assert.equal(playSessionOf(''), '');
    assert.equal(arcPlan({ audioTracks: thdOnly, subtitleTracks: subs, aid: '1', sid: 'no', videoCodec: 'VC1' }).reason, 'video', 'Une image VC-1 serait réencodée : pas de conversion');
    assert.equal(arcPlan({ audioTracks: thdOnly, subtitleTracks: subs, aid: '1', sid: 'no', videoCodec: 'HEVC' }).convert, true, 'HEVC : copié tel quel');
    const por = { index: 11, mpvAid: 7, lang: 'por', codec: 'TRUEHD', channels: 8 };
    const pol = { index: 12, mpvAid: 8, lang: 'pol', codec: 'EAC3', channels: 6 };
    assert.equal(pickArcAudio([por, pol], por), por, 'Le portugais n’est pas du polonais');
    const ger = { index: 13, mpvAid: 9, lang: 'ger', codec: 'TRUEHD', channels: 8 };
    const deu = { index: 14, mpvAid: 10, lang: 'deu', codec: 'EAC3', channels: 6 };
    assert.equal(pickArcAudio([ger, deu], ger), deu, 'ger et deu : la même langue');
    const { arcAudioMeta, ARC_AUDIO_CODECS } = await import('../src/app/arc.js');
    assert.deepEqual(
        [arcAudioMeta([thd, ddp], { aid: '1' }).codec, arcAudioMeta([thd, ddp], { aid: '1' }).channels, arcAudioMeta([thd, ddp], { aid: '1' }).isAtmos],
        ['EAC3', 6, false],
        'Le son converti : DD+ 5.1 sans Atmos'
    );
    const { buildDirectStreamHlsUrl } = await import('../src/sources/jellyfin.js');
    const arcUrl = buildDirectStreamHlsUrl({ baseUrl: 'https://nas', rawId: 'x', audioStreamIndex: 1, audioCodecs: ARC_AUDIO_CODECS });
    assert.ok(arcUrl.includes('AudioCodec=eac3,ac3&'), 'Le NAS ne garde que le Dolby tel quel');
    assert.ok(buildDirectStreamHlsUrl({ baseUrl: 'https://nas', rawId: 'x' }).includes('AudioCodec=eac3,ac3,aac,alac&'), 'Ailleurs, la liste d’avant');
    console.log('✓ Barre de son par l’ARC : DD+ plutôt que TrueHD, conversion par le NAS, sous-titres en HLS');
}

// Le tableau de bord de l'administrateur (admin-dash.js) : le résumé d'une séance, la durée depuis un démarrage,
// l'incident envoyé sans rien de sensible.
{
    const { viewingNote, sinceText, reportIncident } = await import('../src/app/admin-dash.js');
    const v = { starts: 15, restarts: 14, burst: { starts: 12, from: '2026-11-14T14:48:30Z', to: '2026-11-14T14:59:13Z' } };
    assert.match(viewingNote(v), /^15 lancements, dont 12 en 11 min \(\d\d:\d\d à \d\d:\d\d\)$/);
    assert.equal(viewingNote({ starts: 2, restarts: 1, burst: null }), '2 lancements');
    assert.equal(viewingNote({ starts: 1, restarts: 0, burst: null }), '', 'une lecture tranquille : rien à dire');
    assert.equal(sinceText('2026-11-19T08:14:53Z', Date.parse('2026-11-23T10:14:53Z')), '4 j 2 h');
    assert.equal(sinceText('2026-11-23T09:30:00Z', Date.parse('2026-11-23T10:14:53Z')), '44 min');
    const sent = [];
    const kaona = { isSignedIn: () => true, reportIncident: async (b) => sent.push(b) };
    const session = { sourceKind: 'jellyfin', rawId: 'abc', title: 'Le Tombeau des Lucioles', timePos: 1690.4, playMethod: 'DirectPlay', streamUrl: 'https://nas/x?ApiKey=secret' };
    assert.equal(await reportIncident(kaona, { session, kind: 'network', code: 'IO', device: 'tv' }), true);
    assert.equal(sent[0].positionSec, 1690);
    assert.ok(!JSON.stringify(sent[0]).includes('ApiKey'), 'jamais l’adresse du flux');
    assert.equal(await reportIncident(kaona, { session: { ...session, sourceKind: 'local' }, kind: 'network' }), false, 'un fichier local : rien');
    assert.equal(await reportIncident({ isSignedIn: () => false, reportIncident: async () => {} }, { session, kind: 'network' }), false, 'sans Kaolu Account : rien');
    console.log('✓ Tableau de bord : séances en clair, démarrage, incidents sans rien de sensible');
}

// « Vidéos en ligne » (online-videos.js, lot 5) : les liens reconnus, les lecteurs officiels refaits des seuls identifiants.
{
    const { parseOnlineLink, embedUrl, itemKey } = await import('../src/app/online-videos.js');
    assert.deepEqual(parseOnlineLink('https://www.youtube.com/watch?v=jNQXAC9IVRw&t=10'), { kind: 'youtube', id: 'jNQXAC9IVRw' });
    assert.deepEqual(parseOnlineLink('youtu.be/aqz-KE-bpKQ'), { kind: 'youtube', id: 'aqz-KE-bpKQ' });
    assert.deepEqual(parseOnlineLink('https://youtube.com/shorts/jNQXAC9IVRw'), { kind: 'youtube', id: 'jNQXAC9IVRw' });
    assert.deepEqual(parseOnlineLink('https://music.youtube.com/playlist?list=PL1234567890abcdef'), { kind: 'youtube-list', list: 'PL1234567890abcdef' });
    assert.deepEqual(parseOnlineLink('https://www.twitch.tv/StudioNova'), { kind: 'twitch', channel: 'studionova' });
    assert.deepEqual(parseOnlineLink('https://www.twitch.tv/videos/2290000000'), { kind: 'twitch-video', id: '2290000000' });
    assert.equal(parseOnlineLink('https://evil.example/watch?v=jNQXAC9IVRw'), null, 'un autre site : rien');
    assert.equal(parseOnlineLink('des mots à chercher'), null, 'des mots : une recherche');
    assert.equal(parseOnlineLink('https://www.twitch.tv/directory'), null);
    assert.equal(embedUrl({ kind: 'youtube', id: 'jNQXAC9IVRw' }), 'https://www.youtube-nocookie.com/embed/jNQXAC9IVRw?autoplay=1&rel=0&modestbranding=1&enablejsapi=1');
    assert.equal(embedUrl({ kind: 'twitch', channel: 'studionova' }, 'tauri.localhost'), 'https://player.twitch.tv/?channel=studionova&parent=tauri.localhost&autoplay=true');
    assert.equal(embedUrl({ kind: 'youtube', id: '"><script>' }), '', 'un identifiant douteux : rien');
    assert.equal(itemKey({ kind: 'twitch', channel: 'studionova' }), 'twitch:studionova');
    console.log('✓ Vidéos en ligne : liens YouTube et Twitch, lecteurs officiels');
}

// La carte « Fichier sur le lecteur réseau » (admin-dash.js nasFileCard) : la suppression refusée quand le serveur la refuse,
// la confirmation par le titre (apostrophe de l'iPhone), une seule demande même en cliquant deux fois, le plan dit.
{
    const saved = globalThis.document;
    const node = (tag) => {
        const n = {
            tagName: tag, className: '', textContent: '', disabled: false, value: '', placeholder: '', type: '', title: '', children: [], parent: null, listeners: {},
            append(...k) { for (const c of k) { c.parent = n; n.children.push(c); } },
            replaceChildren(...k) { n.children = []; n.append(...k); },
            remove() { if (n.parent) n.parent.children = n.parent.children.filter((c) => c !== n); },
            addEventListener(t, f) { (n.listeners[t] ||= []).push(f); },
            fire(t) { return Promise.all((n.listeners[t] || []).map((f) => f())); },
            setAttribute() {}, focus() {},
            all() { return n.children.flatMap((c) => [c, ...c.all()]); },
            querySelector(sel) { return n.all().find((c) => c.className.split(' ').includes(sel.slice(1))) || null; },
            text() { return [n.textContent, ...n.children.map((c) => c.text())].join(' '); },
        };
        return n;
    };
    globalThis.document = { createElement: node };
    const { nasFileCard } = await import('../src/app/admin-dash.js');
    const tick = () => new Promise((r) => setTimeout(r, 0));
    const buttons = (card) => card.all().filter((c) => c.tagName === 'button');
    const base = { title: 'L’Île Claire', path: '/home/user/videos/Ile Claire/x.mkv', exists: false, radarr: null, seerr: { mediaId: null }, disk: null };

    const refused = nasFileCard({ load: async () => ({ ...base, exists: true, plan: { radarr: false, jellyfin: 'effacer le dossier', seerr: false, refused: 'le dossier du film contient d’autres vidéos (B.mkv)' } }), remove: async () => assert.fail('jamais') });
    await tick();
    assert.ok(refused.text().includes('B.mkv'), 'la raison du refus est dite');
    assert.equal(buttons(refused).length, 0, 'pas de bouton de suppression');

    let calls = 0;
    let release;
    const card = nasFileCard({
        load: async () => ({ ...base, plan: { radarr: false, jellyfin: 'retirer', seerr: false } }),
        remove: (confirm) => { calls++; assert.equal(confirm, "l'île claire"); return new Promise((r) => { release = r; }); },
        onDeleted: () => { calls += 100; },
    });
    await tick();
    const del = buttons(card).find((b) => b.textContent.startsWith('Retirer de Jellyfin'));
    await del.fire('click');
    assert.ok(card.text().includes('Jellyfin le retire de la bibliothèque'), 'le plan du serveur');
    const input = card.all().find((c) => c.tagName === 'input');
    const go = buttons(card).find((b) => b.textContent === 'Retirer');
    input.value = "l'île claire";
    await input.fire('input');
    assert.equal(go.disabled, false, 'le titre, apostrophe droite et minuscules : accepté');
    go.fire('click');
    go.fire('click');
    await tick();
    input.value = 'x';
    await input.fire('input');
    assert.equal(calls, 1, 'une seule demande');
    assert.ok(go.disabled && input.disabled, 'tout reste bloqué pendant la demande');
    release({ ok: true, steps: [{ step: 'jellyfin', ok: true, detail: 'retiré de la bibliothèque' }] });
    await tick();
    assert.equal(calls, 101, 'fini : retour à la fiche TMDB');
    globalThis.document = saved;
    console.log('✓ Fichier sur Kaona : refus dit, titre confirmé (apostrophe), une seule demande, plan du serveur');
}

// L'avancement d'une demande au lecteur réseau (request-progress.js) : chiffres en français, étapes, ce qui est affiché.
{
    const { progressView, progressStage, isActiveProgress, progressPercent, fmtGo, fmtSpeed, fmtEta } = await import('../src/app/request-progress.js');
    const dl = { stage: 'telechargement', progress: 0.42, leftGb: 48.9, sizeGb: 84.3, etaSec: 72 * 60, speedMBs: 23 };
    assert.equal(progressView(dl).text, '42 % · 48,9 Go restants · encore 1 h 12 · 23 Mo/s');
    assert.equal(progressView(dl).pct, 42);
    assert.equal(progressView(dl).bar, 'fill');
    assert.equal(progressView({ ...dl, leftGb: null, sizeGb: 10, progress: 0.5, etaSec: 0, speedMBs: 0 }).text, '50 % · 5 Go restants', 'les Go restants tirés de la taille, rien à 0');
    assert.equal(progressView({ stage: 'telechargement' }).text, 'Téléchargement…');
    assert.equal(progressView({ stage: 'telechargement' }).bar, 'busy');
    assert.equal(progressView({ stage: 'telechargement', progress: NaN, leftGb: 'x' }).text, 'Téléchargement…');
    assert.equal(fmtEta(2 * 3600 + 5 * 60), 'encore 2 h 05');
    assert.equal(fmtEta(2 * 3600), 'encore 2 h');
    assert.equal(fmtEta(12 * 60 + 10), 'encore 12 min');
    assert.equal(fmtEta(3599), 'encore 1 h', '59 min 59 : une heure, pas « 60 min »');
    assert.equal(fmtEta(30), 'encore moins d’une minute');
    assert.equal(fmtEta(27 * 3600), 'encore 1 j 3 h');
    assert.equal(fmtEta(null), '');
    assert.equal(fmtEta(-5), '');
    assert.equal(fmtGo(48), '48 Go');
    assert.equal(fmtGo(125.4), '125 Go');
    assert.equal(fmtGo(0.85), '850 Mo');
    assert.equal(fmtGo(undefined), '');
    assert.equal(fmtSpeed(4.25), '4,3 Mo/s');
    assert.equal(fmtSpeed(1250), '1,3 Go/s');
    assert.equal(fmtSpeed(0), '');
    assert.equal(progressPercent({ progress: 1.4 }), 100);
    assert.equal(progressPercent({ progress: 0.999 }), 99, 'jamais 100 % avant la fin');
    assert.equal(progressPercent({}), null);
    assert.equal(progressView({ stage: 'attente' }).text, 'En attente…');
    assert.equal(progressView({ stage: 'rangement' }).text, 'Arrivée sur Kaolu…');
    assert.equal(progressView({ stage: 'probleme', problem: 'aucune source' }).text, 'Problème : aucune source');
    assert.equal(progressView({ stage: 'probleme', problem: 'aucune source' }).tone, 'red');
    assert.equal(progressView({ stage: 'disponible' }).text, 'Disponible');
    assert.equal(progressView({ stage: 'telechargement', progress: 0.1, episodes: { total: 10, done: 3, downloading: 2 } }).episodes, '3 épisodes sur 10');
    assert.equal(progressStage({ stage: 'Rangement' }), 'rangement');
    assert.equal(progressStage({ stage: 'autre chose' }), 'inconnu');
    assert.equal(progressStage(null), 'inconnu');
    assert.ok(isActiveProgress({ stage: 'probleme' }) && isActiveProgress({ stage: 'attente' }));
    assert.ok(!isActiveProgress({ stage: 'disponible' }) && !isActiveProgress({ stage: 'inconnu' }) && !isActiveProgress(null));
    console.log('✓ Avancement des demandes : 42 % · 48,9 Go restants · encore 1 h 12 · 23 Mo/s, rangement, problème, disponible');
}

// Le droit de téléchargement du serveur (scripts/check-download-right.mjs).
await (await import('./check-download-right.mjs')).downloadRightTests();

// Un accès expiré n'est pas une panne (scripts/check-server-access.mjs).
await (await import('./check-server-access.mjs')).serverAccessTests();
await (await import('./check-sessions-watch.mjs')).sessionsWatchTests();
await (await import('./check-answer-within.mjs')).answerWithinTests();
await (await import('./check-late-stops.mjs')).lateStopsTests();
(await import('./check-open-failure.mjs')).openFailureTests();
// L'épisode précédent et le suivant, d'une saison à l'autre.
await (await import('./check-episode-nav.mjs')).episodeNavTests();
await (await import('./check-nas-profile.mjs')).nasProfileTests();
await (await import('./check-zip.mjs')).zipTests();
(await import('./check-mpv-names.mjs')).mpvNamesTests();

// Rien d'affiché qui n'ait été mesuré (scripts/check-signal-facts.mjs).
await (await import('./check-signal-facts.mjs')).signalFactsTests();
await (await import('./check-film-sheet.mjs')).filmSheetTests();
await (await import('./check-smooth-langs.mjs')).smoothLangsTests();

// Notifications de l'appli iPhone : nouvel épisode, demande prête (scripts/check-notif.mjs).
{
    const { notifTests, notifLinkTests } = await import('./check-notif.mjs');
    notifTests();
    await notifLinkTests();
}

// « Soirée film à deux » (lot 6) : le cœur de la synchronisation et son moteur (scripts/check-movie-sync.mjs).
{
    const { movieSyncCoreTests, movieSyncEngineTests } = await import('./check-movie-sync.mjs');
    movieSyncCoreTests();
    await movieSyncEngineTests();
    console.log('✓ Soirée film à deux : départ commun, pause suivie sans écho, retard rattrapé, invitation (jour, heure, libellés)');
}

// Le mode fluide, Smooth 60 i/s (app/smooth.js) : la jauge, les sources proposées, le préchargement, le temps
// du flux et du film, les sauts, les sous-titres décalés, les pistes, et les routes de kaona-api (client).
{
    const sm = await import('../src/app/smooth.js');
    // La jauge : vert dès ×1,15, orange de ×1,0 à ×1,15, rouge en dessous ; rien de mesuré : « mesure… ».
    assert.equal(sm.gaugeOf(1.15).tone, 'green');
    assert.equal(sm.gaugeOf(2.4).tone, 'green');
    assert.equal(sm.gaugeOf(1.149).tone, 'orange');
    assert.equal(sm.gaugeOf(1.0).tone, 'orange');
    assert.equal(sm.gaugeOf(1.0).hint, 'préchargement conseillé');
    assert.equal(sm.gaugeOf(0.99).tone, 'red');
    assert.equal(sm.gaugeOf(0.99).hint, 'trop lent : revenir à la lecture normale ?');
    for (const v of [NaN, null, undefined, '', 0, -1, 'abc']) assert.equal(sm.gaugeOf(v).tone, 'none', `vitesse ${v} : pas encore mesurée`);
    assert.equal(sm.gaugeOf(1.234).label, '×1,23');
    assert.equal(sm.gaugeOf(0.3, { paused: true }).tone, 'green', 'Encodeur en pause à 120 s d’avance : jamais « lent »');

    // Les sources : Auto et le serveur pour un film du Jellyfin relié ; Local grisé « bientôt » sur PC.
    const film = { sourceKind: 'jellyfin', serverId: 'jf_nas', rawId: 'abc', itemId: 'jf_nas:abc' };
    const linked = { linkedLocalServerId: 'jf_nas', linkedJellyfinServerId: 'f00dcafe', serverUrl: 'http://192.0.2.10:8096' };
    assert.equal(sm.nasEligible(film, linked), true, 'Le serveur qui a ouvert le profil Kaolu Account (son ServerId)');
    assert.equal(sm.nasEligible(film, { serverUrl: 'https://jellyfin.example:8920', nasHost: 'jellyfin.example' }), true, 'Second signe : l’adresse du NAS');
    assert.equal(sm.nasEligible(film, { serverUrl: '', nasHost: '' }), false, 'Sans adresse du NAS connue (construction sans VITE_KAONA_JELLYFIN_URL) : pas de second signe');
    assert.equal(sm.nasEligible(film, { serverUrl: 'pas une adresse', nasHost: '' }), false, 'Une adresse illisible et aucun hôte connu : non');
    assert.equal(sm.SMOOTH_HOST, '', 'Hors construction, aucun hôte par défaut');
    assert.equal(sm.nasEligible(film, { linkedLocalServerId: 'jf_autre', linkedJellyfinServerId: 'f00dcafe', serverUrl: 'https://jellyfin.ami.example' }), false, 'Un autre serveur : jamais');
    assert.equal(sm.nasEligible(film, { linkedLocalServerId: 'jf_nas', linkedJellyfinServerId: '' }), false, 'Sans ServerId relié : pas par ce signe');
    assert.equal(sm.nasEligible({ ...film, sourceKind: 'local', localPath: 'D:/films/x.mkv' }, linked), false, 'Un fichier local : jamais');
    assert.equal(sm.nasEligible({ ...film, isOfflinePlayback: true }, linked), false, 'Un film hors ligne : jamais');
    assert.equal(sm.nasEligible({ ...film, serverId: 'demo-showcase' }, { ...linked, linkedLocalServerId: 'demo-showcase' }), false, 'La démonstration : jamais');
    assert.equal(sm.nasEligible({ ...film, serverId: 'jf_ami' }, { serverUrl: 'https://jellyfin.example.evil.test', nasHost: 'jellyfin.example' }), false, 'Une adresse qui ressemble : non');
    assert.deepEqual(sm.smoothOptions({ nas: true, localSoon: true }).map((o) => [o.id, o.disabled]), [['auto', false], ['nas', false], ['local', true]], 'Mac : Local « bientôt »');
    assert.deepEqual(sm.smoothOptions({ nas: true, localSoon: false }).map((o) => o.id), ['auto', 'nas'], 'iPhone, Android, box : le NAS seulement');
    assert.deepEqual(sm.smoothOptions({ nas: false, localSoon: true }).map((o) => [o.id, o.disabled, o.note]), [['local', true, 'bientôt']], 'Mac, film d’ailleurs : « bientôt »');
    assert.deepEqual(sm.smoothOptions({ nas: false, localSoon: false }), [], 'Téléphone, film d’ailleurs : rien');
    assert.equal(sm.resolveSource('auto', sm.smoothOptions({ nas: true })), 'nas');
    assert.equal(sm.resolveSource('nas', sm.smoothOptions({ nas: true })), 'nas');
    assert.equal(sm.resolveSource('auto', sm.smoothOptions({ nas: false, localSoon: true })), null, 'Mac : le local n’existe pas encore');

    // Le mode local (PC Windows, mpv.rs smooth_local_status) : ses états, ses options, le choix « Auto ».
    const stBase = { supported: true, needsRestart: false, available: '', trtReady: false };
    assert.equal(sm.localStateOf(null), '');
    assert.equal(sm.localStateOf({ ...stBase, supported: false, available: 'rife' }), '', 'Pas Windows : rien');
    assert.equal(sm.localStateOf({ ...stBase, available: 'rife', trtReady: true }), 'ready');
    assert.equal(sm.localStateOf({ ...stBase, available: 'mv', trtReady: true }), 'prepare', 'Nvidia sans moteur : à préparer (MVTools en attendant)');
    assert.equal(sm.localStateOf({ ...stBase, available: 'mv' }), 'light', 'Sans Nvidia : MVTools');
    assert.equal(sm.localStateOf({ ...stBase }), 'missing', 'Pas de pack');
    assert.equal(sm.localStateOf({ ...stBase, available: 'rife', needsRestart: true }), 'restart');
    assert.deepEqual(sm.smoothOptions({ nas: false, local: 'ready' }).map((o) => [o.id, o.disabled]), [['auto', false], ['local', false]], 'Film d’ailleurs, RIFE prêt : Auto et Local');
    assert.deepEqual(sm.smoothOptions({ nas: false, local: 'prepare' }).map((o) => [o.id, o.disabled, o.note]), [['local', false, 'à préparer']], 'Pas d’Auto sans RIFE prêt ni NAS');
    assert.deepEqual(sm.smoothOptions({ nas: false, local: 'missing' }).map((o) => [o.id, o.disabled, o.note]), [['local', true, 'pack absent']]);
    assert.deepEqual(sm.smoothOptions({ nas: true, local: 'ready' }).map((o) => o.id), ['auto', 'nas', 'local']);
    // Auto : Nvidia prête → local ; sinon le Jellyfin relié → le serveur ; sinon rien.
    assert.equal(sm.resolveSource('auto', sm.smoothOptions({ nas: true, local: 'ready' })), 'local');
    assert.equal(sm.resolveSource('auto', sm.smoothOptions({ nas: true, local: 'prepare' })), 'nas', 'Moteur pas prêt : le NAS');
    assert.equal(sm.resolveSource('auto', sm.smoothOptions({ nas: true, local: 'light' })), 'nas', 'MVTools seul : jamais choisi par Auto');
    assert.equal(sm.resolveSource('auto', sm.smoothOptions({ nas: false, local: 'light' })), null);
    assert.equal(sm.resolveSource('local', sm.smoothOptions({ nas: false, local: 'light' })), 'local', 'MVTools choisi à la main');
    assert.equal(sm.resolveSource('nas', sm.smoothOptions({ nas: true, local: 'ready' })), 'nas', 'Le NAS choisi à la main');
    assert.equal(sm.resolveSource('local', sm.smoothOptions({ nas: true, local: 'missing' })), 'nas', 'Local impossible : comme Auto');
    // Dolby Vision 5 refusé en local, 8.1 accepté ; plus de 47 i/s : déjà fluide.
    assert.equal(sm.dvProfileNumber('P5'), 5);
    assert.equal(sm.dvProfileNumber('8.1'), 8);
    assert.equal(sm.dvProfileNumber(''), 0);
    assert.equal(sm.localRefusal({ dvProfile: 'P5' }, { fps: 23.976 }), 'dv5');
    assert.equal(sm.localRefusal({ dvProfile: 'P8' }, { fps: 23.976 }), '', 'Les films Dolby Vision 8.1 passent');
    assert.equal(sm.localRefusal({ dvProfile: '' }, { fps: 59.94 }), 'deja-fluide');
    // La cadence visée : 59,94 pour 23,976 et 29,97 ; 60 pour 24, 25, 30.
    assert.ok(Math.abs(sm.localTargetFps(23.976023) - 59.94006) < 1e-4);
    assert.ok(Math.abs(sm.localTargetFps(29.97) - 59.94006) < 1e-4);
    assert.equal(sm.localTargetFps(24), 60);
    assert.equal(sm.localTargetFps(25), 60);
    // La jauge du local : le débit du filtre contre la cadence visée, et les images perdues par minute.
    const T60 = 60000 / 1001;
    assert.equal(sm.localGaugeOf({ vfFps: 59.94, target: T60 }).tone, 'green');
    assert.equal(sm.localGaugeOf({ vfFps: 59.94, target: T60 }).label, '59,94 i/s');
    assert.equal(sm.localGaugeOf({ vfFps: 59.94, target: T60, drops: 1, seconds: 30 }).tone, 'green', '2 par minute : encore vert');
    assert.equal(sm.localGaugeOf({ vfFps: 59.94, target: T60, drops: 5, seconds: 30 }).tone, 'orange');
    assert.equal(sm.localGaugeOf({ vfFps: 55, target: T60 }).tone, 'orange');
    assert.equal(sm.localGaugeOf({ vfFps: 40, target: T60 }).tone, 'red');
    assert.equal(sm.localGaugeOf({ vfFps: 59.94, target: T60, drops: 30, seconds: 30 }).tone, 'red');
    assert.equal(sm.localGaugeOf({ vfFps: 0 }).tone, 'none');
    assert.equal(sm.prepareLine({ running: true, percent: 41.6, elapsedSec: 37.4 }), 'Préparation du moteur… 42 % · 37 s');
    assert.equal(sm.prepareLine({ running: true, percent: 100 }), 'Préparation en cours… 0 s — la première fois peut prendre 2 à 4 min', 'Jamais 100 % avant la fin');
    assert.match(sm.prepareLine({}), /^Préparer le moteur RIFE \(1 à 4 min/);
    // Après l'estimation (90 s), plus de « 95 % » figé : une barre sans fin et le temps écoulé (146 s chez Lucas).
    assert.deepEqual(sm.prepareView({ running: true, elapsedSec: 37.4, expectedSec: 90, percent: 42 }), { text: 'Préparation du moteur… 42 % · 37 s', pct: 42, indeterminate: false, running: true });
    assert.equal(sm.prepareView({ running: true, elapsedSec: 84, expectedSec: 90 }).pct, 93);
    const late = sm.prepareView({ running: true, elapsedSec: 130.2, expectedSec: 90, percent: 95 });
    assert.deepEqual(late, { text: 'Préparation en cours… 2 min 10 — la première fois peut prendre 2 à 4 min', pct: null, indeterminate: true, running: true });
    assert.equal(sm.prepareView({ running: true, elapsedSec: 146, expectedSec: 90 }).text, 'Préparation en cours… 2 min 26 — la première fois peut prendre 2 à 4 min');
    assert.equal(sm.prepareLine({ error: 'x', cancelled: true }).startsWith('Préparer'), true, 'Annulée : pas « échoué »');
    assert.equal(sm.prepareLine({ error: 'x' }), 'La préparation a échoué : réessayer');
    assert.deepEqual([5, 60, 120, 130, 185.6].map(sm.fmtElapsed), ['5 s', '1 min', '2 min', '2 min 10', '3 min 06']);
    // MVTools (processeur) jamais sur une source plus large que 1920 ; pendant la préparation, aucun filtre.
    assert.equal(sm.mvAllowed(3840), false);
    assert.equal(sm.mvAllowed(1920), true);
    assert.equal(sm.mvAllowed(0), true, 'Largeur inconnue : comme avant');
    assert.equal(sm.localPlan({ state: 'ready', width: 3840 }), 'rife');
    // La cadence obtenue : les images demandées moins les perdues ; vide après un saut, jamais sur moins de 2 s.
    {
        const at = (ms, asked, drops = 0, generation = 1) => ({ at: ms, asked, drops, generation });
        const feed = (list) => list.reduce((acc, x) => sm.rateSamples(acc, x), []);
        assert.equal(sm.obtainedRate(feed([at(0, 0), at(1500, 90)])), null, 'trop court');
        assert.equal(sm.obtainedRate(feed([at(0, 0), at(1000, 60), at(2000, 120)])), 60);
        assert.equal(sm.obtainedRate(feed([at(0, 0), at(2000, 80, 20)])), 30);
        assert.equal(sm.obtainedRate(feed([at(0, 0), at(3000, 180), at(3500, 9, 0, 2)])), null, 'un saut : on recommence');
        assert.equal(feed(Array.from({ length: 40 }, (_, i) => at(i * 500, i * 30))).length <= 12, true, 'cinq secondes gardées');
        assert.equal(sm.shownRate(null, T60), 0);
        assert.equal(sm.shownRate(59.2, T60), T60, 'à 2 % près : tenue');
        assert.equal(sm.shownRate(41.4, T60), 41);
        assert.equal(sm.shownRate(29.9, T60, 0.5), T60 / 2, 'à demi-vitesse, moitié moins d’images');
        assert.equal(sm.leadOf(null), null);
        assert.equal(sm.leadOf({ engine: 'mv', fps: 60, lead: 0, limit: 0 }).state, 'none');
        assert.equal(sm.leadOf({ engine: 'mv', fps: 60, lead: 10, limit: 600, held: 1 }, { paused: true }).state, 'memory');
        assert.equal(sm.leadOf({ engine: '', fps: 24, lead: 0, limit: 0 }), null, 'l’image telle quelle : pas d’avance');
        assert.equal(sm.leadOf({ engine: 'rife', fps: 60, lead: 0, limit: 600, held: 4 }, { paused: true }), null, 'un film dont les images ne se gardent pas : aucune avance annoncée');
        assert.equal(sm.leadOf({ engine: 'rife', fps: 60, lead: 0, limit: 600, held: 8 }, { paused: true, emptied: true }).state, 'rest');
        assert.equal(sm.leadText({ seconds: 6.65, images: 399, state: '' }), '6,7 s · 399 images');
        const fr = await import('../src/app/frame-rate.js');
        assert.equal(fr.rateChange(23.976, T60), '23,976 → 59,94 FPS');
        assert.equal(fr.rateChange(23.976, 41), '23,976 → 41 FPS');
        assert.equal(fr.rateChange(23.976, 0), '23,976 FPS', 'pas encore mesurée');
        assert.equal(fr.rateChange(0, 0), '');
    }
    assert.equal(sm.localPlan({ state: 'ready', width: 3840, preparing: true }), 'rife', 'Un moteur déjà là sert pendant une nouvelle préparation');
    assert.equal(sm.localPlan({ state: 'prepare', width: 1920, preparing: true }), 'wait', 'Pendant la préparation : lecture normale');
    assert.equal(sm.localPlan({ state: 'prepare', width: 3840 }), 'need-rife');
    assert.equal(sm.localPlan({ state: 'light', width: 3840 }), 'no-4k');
    assert.equal(sm.localPlan({ state: 'prepare', width: 1920 }), 'mv');
    assert.equal(sm.localPlan({ state: 'light', width: 1280 }), 'mv');
    assert.equal(sm.localPlan({ state: 'missing', width: 1280 }), 'none');
    assert.equal(sm.SMOOTH_ERROR_TEXT['local-need-rife'], 'RIFE est nécessaire pour la 4K : appuie sur Préparer');
    // Les chutes qui durent : sous 90 % de la cadence visée plus de 5 s d'affilée.
    let slow = sm.localSlowStep(0, { vfFps: 40, target: T60, now: 1000 });
    assert.deepEqual(slow, { since: 1000, slow: false });
    slow = sm.localSlowStep(slow.since, { vfFps: 41, target: T60, now: 6001 });
    assert.deepEqual(slow, { since: 1000, slow: true });
    assert.deepEqual(sm.localSlowStep(1000, { vfFps: 58, target: T60, now: 7000 }), { since: 0, slow: false }, 'Revenu à la cadence : la chute s’efface');
    assert.deepEqual(sm.localSlowStep(1000, { vfFps: 20, target: T60, now: 9000, paused: true }), { since: 0, slow: false }, 'En pause : pas de chute');
    assert.deepEqual(sm.localSlowStep(0, { vfFps: 0, target: T60, now: 9000 }), { since: 0, slow: false }, 'Pas encore mesuré');
    assert.match(sm.LOCAL_SLOW_TEXT, /^Ta carte graphique est occupée par d’autres apps/);

    // Le préchargement : 10 / 30 / 60 s pour le lecteur réseau ; sans lui, un segment (4 s) d'avance.
    assert.deepEqual(['court', 'moyen', 'long'].map((l) => sm.preloadSeconds(l)), [10, 30, 60]);
    assert.equal(sm.preloadSeconds('inconnu'), 30);
    assert.equal(sm.startThreshold({ preload: false, level: 'long' }), sm.MIN_START_SECONDS);
    assert.equal(sm.startThreshold({ preload: true, level: 'long' }), 60);
    assert.equal(sm.startThreshold({ preload: true, level: 'court' }), 10);
    assert.equal(sm.readyToStart({ secondsAhead: 29.9 }, 30), false);
    assert.equal(sm.readyToStart({ secondsAhead: 30 }, 30), true);
    assert.equal(sm.readyToStart({ secondsAhead: 3, status: 'termine' }, 30), true, 'Le film entier prêt : on part');
    assert.equal(sm.readyToStart(null, 4), false);
    assert.equal(sm.prepText(12.7, 30), 'Préparation du mode fluide… 12 / 30 s');
    assert.equal(sm.prepText(45, 30), 'Préparation du mode fluide… 30 / 30 s');

    // Le choix retenu par appareil (clé kv:smooth), lu prudemment.
    const mem = new Map();
    const store = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
    assert.deepEqual(sm.loadSmoothPrefs(store), { on: false, source: 'auto', preload: false, level: 'moyen' });
    sm.saveSmoothPrefs(store, { on: true, source: 'nas', preload: true, level: 'long', junk: 1 });
    assert.equal(sm.SMOOTH_PREFS_KEY, 'kv:smooth');
    assert.deepEqual(JSON.parse(mem.get('kv:smooth')), { on: true, source: 'nas', preload: true, level: 'long' });
    assert.deepEqual(sm.loadSmoothPrefs(store), { on: true, source: 'nas', preload: true, level: 'long' });
    mem.set('kv:smooth', '{pas du json');
    assert.equal(sm.loadSmoothPrefs(store).on, false, 'Un choix illisible : les valeurs par défaut');
    const broken = {
        getItem: () => {
            throw new Error('bloqué');
        },
        setItem: () => {
            throw new Error('bloqué');
        },
    };
    assert.equal(sm.loadSmoothPrefs(broken).level, 'moyen');
    assert.equal(sm.saveSmoothPrefs(broken, { on: true }).on, true, 'Stockage refusé : le choix vaut pour cette fois');

    // Les erreurs de kaona-api, par leur code HTTP.
    assert.equal(sm.smoothErrorKind({ status: 404 }), 'absent');
    assert.equal(sm.smoothErrorKind({ status: 503 }), 'occupe');
    assert.equal(sm.smoothErrorKind({ status: 422 }), 'dv5');
    assert.equal(sm.smoothErrorKind({ status: 403 }), 'refuse');
    assert.equal(sm.smoothErrorKind({ unreachable: true }), 'injoignable');
    assert.equal(sm.smoothErrorKind({ status: 422, data: { code: 'deja-fluide' } }), 'deja-fluide', 'Le code du corps passe avant le statut');
    assert.equal(sm.smoothErrorKind({ status: 422, data: { code: 'dv5' } }), 'dv5');
    assert.equal(sm.smoothErrorKind({ status: 404, data: { code: 'fichier-absent' } }), 'fichier-absent');
    assert.equal(sm.smoothErrorKind({ status: 404, data: { error: 'smooth indisponible' } }), 'absent');
    assert.match(sm.SMOOTH_ERROR_TEXT['deja-fluide'], /30 i\/s/);
    assert.equal(sm.SMOOTH_ERROR_TEXT.absent, '', '404 : sans bruit');
    assert.match(sm.SMOOTH_ERROR_TEXT.occupe, /occupé/);
    assert.match(sm.SMOOTH_ERROR_TEXT.dv5, /Dolby Vision 5/);

    // Le temps : le flux commence à `base` dans le film.
    assert.equal(sm.toFilm(1200, 15), 1215);
    assert.equal(sm.toStream(1200, 1215), 15);
    assert.equal(sm.toStream(1200, 1100), 0);
    assert.equal(sm.smoothBase({ startPosition: 1196.2 }, 1200), 1196.2, 'Le début du flux rendu par kaona-api (point clé)');
    assert.equal(sm.smoothBase({ startPosition: 0 }, 1200), 0);
    assert.equal(sm.smoothBase({}, 1200), 1200, 'Sans startPosition : la position demandée');

    // Le son copié tel quel : sur l'iPhone et Android, une piste AC-3, E-AC-3 ou AAC (même langue d'abord).
    const tracksAudio = [
        { index: 1, lang: 'eng', codec: 'TRUEHD', isDefault: true },
        { index: 2, lang: 'fre', codec: 'DTS' },
        { index: 3, lang: 'fre', codec: 'AC3' },
        { index: 4, lang: 'eng', codec: 'EAC3' },
    ];
    assert.deepEqual(sm.pickSmoothAudio(tracksAudio, 1, { limited: '' }), { index: 1, changed: false, ok: true }, 'PC (mpv) : tel quel');
    assert.deepEqual(sm.pickSmoothAudio(tracksAudio, null, { limited: '' }), { index: null, changed: false, ok: true }, 'PC : la piste par défaut du NAS');
    assert.deepEqual(sm.pickSmoothAudio(tracksAudio, 2, { limited: 'ios' }), { index: 3, changed: true, ok: true }, 'DTS français → AC-3 français');
    assert.deepEqual(sm.pickSmoothAudio(tracksAudio, null, { limited: 'android' }), { index: 4, changed: true, ok: true }, 'TrueHD par défaut → E-AC-3 de la même langue');
    assert.deepEqual(sm.pickSmoothAudio(tracksAudio, 3, { limited: 'ios' }), { index: 3, changed: false, ok: true });
    assert.equal(sm.pickSmoothAudio([{ index: 1, lang: 'eng', codec: 'TRUEHD' }], 1, { limited: 'ios' }).ok, false, 'Rien de lisible : il faut prévenir');

    // Les sous-titres : décalés du début du flux (Jellyfin retire ces ticks), en WebVTT.
    const vtt = 'https://jf.test/Videos/abc/ms1/Subtitles/3/0/Stream.vtt?ApiKey=k';
    assert.equal(sm.shiftSubtitleUrl(vtt, 0), vtt);
    assert.equal(sm.shiftSubtitleUrl(vtt, 1200.5), 'https://jf.test/Videos/abc/ms1/Subtitles/3/12005000000/Stream.vtt?ApiKey=k');
    assert.equal(sm.shiftSubtitleUrl('https://jf.test/Videos/abc/ms1/Subtitles/7/0/Stream.ass?ApiKey=k', 10), 'https://jf.test/Videos/abc/ms1/Subtitles/7/100000000/Stream.vtt?ApiKey=k');
    assert.ok(sm.isImageSub('PGSSUB') && sm.isImageSub('dvdsub') && !sm.isImageSub('SRT') && !sm.isImageSub('ASS'));

    // Les pistes demandées au lecteur réseau (index de Jellyfin) et leur retour dans la numérotation du lecteur.
    const meta = {
        audioTracksMeta: [
            { index: 1, mpvAid: 1, lang: 'eng', isDefault: true },
            { index: 2, mpvAid: 2, lang: 'fre' },
        ],
        subtitleTracksMeta: [
            { index: 3, mpvSid: 1, lang: 'fre', codec: 'SRT', isExternal: false },
            { index: 4, mpvSid: 2, lang: 'eng', codec: 'PGSSUB', isExternal: false },
            { index: 5, mpvSid: null, lang: 'fre', codec: 'SRT', isExternal: true, externalUrl: 'https://jf.test/Videos/abc/ms1/Subtitles/5/0/Stream.vtt?ApiKey=k' },
        ],
    };
    // mpv : ce que le lecteur a coché passe avant ce que la session a retenu.
    const mpvSess = { ...meta, aid: 'auto', sid: 'auto', telemetry: { tracks: [{ trackType: 'audio', id: 2, selected: true }, { trackType: 'sub', id: 1, selected: true }] } };
    assert.deepEqual(sm.smoothTracksOf(mpvSess, { native: true }), { audioIndex: 2, subIndex: 3 });
    assert.deepEqual(sm.smoothTracksOf({ ...meta, aid: '1', sid: 'no', telemetry: { tracks: [{ trackType: 'sub', id: 1, selected: false }] } }, { native: true }), { audioIndex: 1, subIndex: null });
    assert.deepEqual(sm.smoothTracksOf({ ...meta, aid: 'auto', sid: 'auto', extSubUrl: meta.subtitleTracksMeta[2].externalUrl }, { native: true }), { audioIndex: null, subIndex: 5 }, 'Un sous-titre à côté du fichier, par son URL');
    assert.equal(sm.smoothTracksOf({ ...meta, aid: 'auto', sid: 'ext:2' }, { native: true }).subIndex, 5);
    // La vidéo de la page : le son par son index de Jellyfin, le sous-titre par son numéro ou son index.
    assert.deepEqual(sm.smoothTracksOf({ ...meta, aid: '2', sid: '1' }, { native: false }), { audioIndex: 2, subIndex: 3 });
    assert.deepEqual(sm.smoothTracksOf({ ...meta, aid: 'auto', sid: '5' }, { native: false }), { audioIndex: null, subIndex: 5 });
    // Son converti pour la barre de son (arcSource) : les pistes du fichier y sont gardées.
    assert.deepEqual(sm.smoothTracksOf({ ...meta, aid: '1', sid: '1', arcSource: { aid: '2', sid: '1' } }, { native: true }), { audioIndex: 2, subIndex: 3 });
    assert.deepEqual(sm.fileTracksFor(meta, { audioIndex: 2, subIndex: 3 }, { native: true }), { aid: '2', sid: '1', extSubUrl: '' });
    assert.deepEqual(sm.fileTracksFor(meta, { audioIndex: null, subIndex: 5 }, { native: true }), { aid: 'auto', sid: 'auto', extSubUrl: meta.subtitleTracksMeta[2].externalUrl });
    assert.deepEqual(sm.fileTracksFor(meta, { audioIndex: 1, subIndex: null }, { native: false }), { aid: '1', sid: 'no', extSubUrl: '' });
    assert.deepEqual(sm.fileTracksFor(meta, { audioIndex: 1, subIndex: 5 }, { native: false }), { aid: '1', sid: '5', extSubUrl: '' });

    // Le client Kaolu Account : les routes, le jeton Jellyfin, l'URL d'état signée sans session jointe.
    const calls = [];
    const fakeFetch = async (url, init = {}) => {
        calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
        const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
        if (url === 'https://api.test/v1/video/smooth' && init.body && JSON.parse(init.body).itemId === 'occupe') return json(503, { error: 'occupé', code: 'occupe' });
        if (url === 'https://api.test/v1/video/smooth') return json(200, { sid: 's1', playlist: 'https://nas.test/smooth/s1/index.m3u8?sig=x', state: 'https://nas.test/smooth/s1/state?sig=x', startPosition: 1196.2, generation: 1, downscaled: true, sourceFps: 23.976, outFps: 60 });
        if (url.startsWith('https://nas.test/smooth/s1/state')) return json(200, { speed: 1.2, fps: 72, secondsAhead: 14, segmentsReady: 4, status: 'en-cours' });
        if (url === 'https://api.test/v1/video/smooth/s1/seek') return json(200, { ok: true });
        if (url === 'https://api.test/v1/video/smooth/s1' && init.method === 'DELETE') return json(200, { ok: true });
        return json(404, { error: 'smooth indisponible' });
    };
    const kc = createKaonaClient({ db: { settings: { get: async () => null, set: async () => {} } }, baseUrl: 'https://api.test', fetchImpl: fakeFetch });
    const started = await kc.smoothStart({ itemId: 'abc', mediaSourceId: 'ms1', position: 1200.4, audioIndex: 2, jellyfinToken: 'jf-token', serverId: 'f00dcafe' });
    assert.equal(started.sid, 's1');
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].headers['X-Jellyfin-Token'], 'jf-token');
    assert.deepEqual(calls[0].body, { itemId: 'abc', mediaSourceId: 'ms1', position: 1200.4, audioIndex: 2, serverId: 'f00dcafe' });
    assert.equal(sm.smoothBase(started, 1200.4), 1196.2);
    const st = await kc.smoothState(started.state);
    assert.equal(calls[1].url, 'https://nas.test/smooth/s1/state?sig=x', 'L’URL signée telle quelle');
    assert.equal(calls[1].headers.Authorization, undefined);
    assert.equal(sm.gaugeOf(st.speed).tone, 'green');
    await kc.smoothSeek('s1', 1800, 'jf-token');
    assert.deepEqual([calls[2].method, calls[2].url, calls[2].body], ['POST', 'https://api.test/v1/video/smooth/s1/seek', { position: 1800 }]);
    await kc.smoothStop('s1', 'jf-token');
    assert.deepEqual([calls[3].method, calls[3].url, calls[3].headers['X-Jellyfin-Token']], ['DELETE', 'https://api.test/v1/video/smooth/s1', 'jf-token']);
    await assert.rejects(kc.smoothStart({ itemId: 'occupe', jellyfinToken: 't' }), (e) => sm.smoothErrorKind(e) === 'occupe');
    await assert.rejects(kc.smoothSeek('inconnu', 1, 't'), (e) => sm.smoothErrorKind(e) === 'absent', '404 : pas encore en service');

    // Les crochets du lecteur : le module chargé, ses CSS par main.js (pas par app.js, lu par node).
    const mainJs = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
    assert.ok(mainJs.includes("import './app/smooth.css';"));
    for (const hook of ['smooth.barState()', 'smooth.popover()', 'smooth.syncPopover(keptSmooth)', "group('theater__left', tracksBtn, videoBtn, smoothBtn", 'smooth.diagRows(activeSession)', "makeDraggable(nerdStatsEl, nerdStatsHead, { key: 'kv:stats-pos'", 'smooth.mapTime(activeSession, st.timePos', 'smooth.seek(activeSession, targetSec)', 'smooth.beforeReload(activeSession)', 'smooth.closed(ended)', 'smooth.sessionStarted(activeSession)', 'smooth.section()', 'smooth.onPlayerError(activeSession)', 'smooth.downscaled(s)']) {
        assert.ok(appJs.includes(hook), `crochet du mode fluide : ${hook}`);
    }
    assert.match(appJs, /'theater__right',\s+videoBtn,\s+smoothBtn,/, 'Le bouton « 60 » juste après la qualité');
    // Le témoin de la fenêtre « 60 » : les pertes des 10 dernières secondes, le verdict, les cadences, la définition.
    assert.deepEqual(sm.dropsInWindow([], 1000), { drops: 0, seconds: 0 });
    const t0 = 100000;
    const runs = Array.from({ length: 21 }, (_, i) => ({ t: t0 + i * 1000, drops: i < 5 ? 0 : i - 4 }));
    assert.deepEqual(sm.dropsInWindow(runs, t0 + 20000), { drops: 10, seconds: 10 }, '16 perdues en tout, 10 dans les 10 dernières secondes');
    assert.deepEqual(sm.dropsInWindow(runs.slice(0, 4), t0 + 3000), { drops: 0, seconds: 3 }, 'Moins de 10 s de relevés : depuis le premier');
    const afterSeek = [{ t: t0, drops: 40 }, { t: t0 + 1000, drops: 42 }, { t: t0 + 2000, drops: 0 }, { t: t0 + 3000, drops: 1 }];
    assert.deepEqual(sm.dropsInWindow(afterSeek, t0 + 3000), { drops: 1, seconds: 1 }, 'Un saut remet le compteur de mpv à zéro : rien d’avant ne compte');
    assert.deepEqual(sm.dropsInWindow([{ t: t0, drops: 'x' }, null, { t: t0 + 5000, drops: 2 }], t0 + 5000), { drops: 0, seconds: 0 });
    assert.deepEqual(sm.fluidityVerdict({ fps: 59.8, target: T60, drops: 0, seconds: 10 }), { tone: 'green', label: 'Fluide' });
    assert.deepEqual(sm.fluidityVerdict({ fps: 59.8, target: T60, drops: 1, seconds: 10 }), { tone: 'green', label: 'Fluide' }, 'Une image égarée en 10 s passe');
    assert.deepEqual(sm.fluidityVerdict({ fps: 59.8, target: T60, drops: 3, seconds: 10 }), { tone: 'orange', label: 'Limite' });
    assert.deepEqual(sm.fluidityVerdict({ fps: 59.8, target: T60, drops: 1, seconds: 1 }), { tone: 'green', label: 'Fluide' }, 'Moins de 3 s de relevés : les pertes ne comptent pas encore');
    assert.deepEqual(sm.fluidityVerdict({ fps: 0, drops: 4, seconds: 2 }), { tone: 'none', label: 'Mesure…' });
    assert.deepEqual(sm.fluidityVerdict({ fps: 56, target: T60, drops: 0, seconds: 10 }), { tone: 'orange', label: 'Limite' }, '93 % de la cadence');
    assert.deepEqual(sm.fluidityVerdict({ fps: 52, target: T60, drops: 0, seconds: 10 }), { tone: 'red', label: 'Saccadé' });
    assert.deepEqual(sm.fluidityVerdict({ fps: 59.9, target: T60, drops: 8, seconds: 10 }), { tone: 'red', label: 'Saccadé' }, '8 perdues en 10 s');
    assert.deepEqual(sm.fluidityVerdict({ fps: 0, drops: 0, seconds: 1 }), { tone: 'none', label: 'Mesure…' });
    assert.deepEqual(sm.fluidityVerdict({ fps: 59.9, target: T60, paused: true }), { tone: 'none', label: 'En pause' });
    assert.deepEqual(sm.fluidityVerdict({ fps: 0, drops: 0, seconds: 10, speed: 1.3 }), { tone: 'green', label: 'Fluide' }, 'NAS en avance, sans cadence lue');
    assert.deepEqual(sm.fluidityVerdict({ fps: 60, target: 60, drops: 0, seconds: 10, speed: 0.9 }), { tone: 'red', label: 'Saccadé' }, 'NAS trop lent : le pire signe gagne');
    assert.deepEqual(sm.fluidityVerdict({ fps: 60, target: 60, drops: 0, seconds: 10, speed: 1.05 }), { tone: 'orange', label: 'Limite' });
    assert.deepEqual([sm.fmtFps(60000 / 1001), sm.fmtFps(23.976), sm.fmtFps(60), sm.fmtFps(24.0001), sm.fmtFps(0)], ['59,94', '23,976', '60', '24', '—']);
    assert.deepEqual([sm.resLabel(3840, 1600), sm.resLabel(1920, 800), sm.resLabel(2560, 1440), sm.resLabel(1280, 720), sm.resLabel(720, 480), sm.resLabel(0, 0)], ['4K', '1080p', '1440p', '720p', '480p', '']);
    console.log('✓ Mode fluide (Smooth 60 i/s) : jauge vert / orange / rouge, serveur seulement pour le Jellyfin relié, préchargement 10 / 30 / 60 s, temps du flux, sous-titres décalés, routes kaona-api');
}

// Le panneau « Signal et diagnostic » déplaçable (app/float-drag.js) : gardé dans la fenêtre, sa place retenue.
{
    const fd = await import('../src/app/float-drag.js');
    const view = { w: 1280, h: 720 };
    const size = { w: 440, h: 300 };
    assert.deepEqual(fd.clampPanelPos({ x: 100, y: 50 }, size, view), { x: 100, y: 50 });
    assert.deepEqual(fd.clampPanelPos({ x: -40, y: -10 }, size, view), { x: 8, y: 8 }, 'Pas au-delà du bord haut-gauche');
    assert.deepEqual(fd.clampPanelPos({ x: 5000, y: 5000 }, size, view), { x: 832, y: 412 }, 'Pas au-delà du bord bas-droit');
    assert.deepEqual(fd.clampPanelPos({ x: 1900, y: 1000 }, size, { w: 1920, h: 1080 }), { x: 1472, y: 772 }, 'Placé en plein écran');
    assert.deepEqual(fd.clampPanelPos({ x: 1472, y: 772 }, size, { w: 800, h: 500 }), { x: 352, y: 192 }, 'Puis la fenêtre rétrécie : ramené dedans');
    assert.deepEqual(fd.clampPanelPos({ x: 300, y: 300 }, { w: 900, h: 900 }, { w: 600, h: 400 }), { x: 8, y: 8 }, 'Plus grand que la fenêtre : l’en-tête reste à portée');
    assert.deepEqual(fd.clampPanelPos({ x: NaN, y: 'a' }, size, view), { x: 8, y: 8 });
    assert.deepEqual(fd.clampPanelPos({ x: 10.6, y: 20.4 }, size, view, 0), { x: 11, y: 20 });
    const mem = new Map();
    const store = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v) };
    assert.equal(fd.loadPanelPos(store, 'kv:stats-pos'), null);
    fd.savePanelPos(store, 'kv:stats-pos', { x: 120.4, y: 64.6 });
    assert.deepEqual(fd.loadPanelPos(store, 'kv:stats-pos'), { x: 120, y: 65 });
    mem.set('kv:stats-pos', '{pas du json');
    assert.equal(fd.loadPanelPos(store, 'kv:stats-pos'), null, 'Une valeur abîmée : la place par défaut');
    const broken = { getItem: () => { throw new Error('refusé'); }, setItem: () => { throw new Error('plein'); } };
    assert.equal(fd.loadPanelPos(broken, 'k'), null);
    fd.savePanelPos(broken, 'k', { x: 1, y: 2 });
    assert.equal(fd.loadPanelPos(null, 'k'), null);
    console.log('✓ Panneau « Signal et diagnostic » : déplacé dans la fenêtre seulement, ramené dedans au rétrécissement, place retenue prudemment');
}

// Le mode fluide dans le lecteur (avec le petit DOM des tests) : le menu, l'entrée, la position, le saut, la fin.
{
    const { createSmooth, SMOOTH_ERROR_TEXT } = await import('../src/app/smooth.js');
    const textOf = (n) => (n && typeof n.textContent === 'string' ? n.textContent : '');
    const log = [];
    const mem = new Map();
    const session = {
        sourceKind: 'jellyfin', serverId: 'jf_nas', rawId: 'abc', itemId: 'jf_nas:abc', mediaSourceId: 'ms1', timePos: 1200, duration: 7200, started: true, paused: false,
        streamUrl: 'https://jf.test/orig', playMethod: 'DirectPlay', aid: 'auto', sid: 'no',
        audioTracksMeta: [{ index: 1, mpvAid: 1, lang: 'eng', codec: 'EAC3', isDefault: true }],
        subtitleTracksMeta: [{ index: 3, mpvSid: 1, lang: 'fre', codec: 'SRT' }],
        telemetry: { tracks: [{ trackType: 'audio', id: 1, selected: true }, { trackType: 'sub', id: 1, selected: true }] },
    };
    let active = session;
    let reloads = 0;
    const kaonaFake = {
        smoothStart: async (b) => (log.push(['start', b]), { sid: 's1', playlist: 'https://nas.test/p.m3u8?sig=1', state: 'https://nas.test/st?sig=1', startPosition: 1196, generation: 1, downscaled: false, sourceFps: 23.976, outFps: 60 }),
        smoothState: async () => ({ status: 'en-cours', speed: 1.3, secondsAhead: 40, paused: false }),
        smoothSeek: async (sid, p) => (log.push(['seek', sid, p]), { sid, playlist: 'https://nas.test/p.m3u8?sig=2', state: 'https://nas.test/st?sig=2', startPosition: p - 2, generation: 2 }),
        smoothStop: async (sid) => (log.push(['stop', sid]), { ok: true }),
    };
    const makeSmooth = (platform, linked, extra = {}) =>
        createSmooth({
            platform, getKaona: () => kaonaFake, toast: (m) => log.push(['toast', m]), getSession: () => active, isNative: () => !!platform.nativeMpv, getWebVideo: () => null,
            linkedProfile: () => linked, serverOf: () => ({ url: 'http://192.0.2.10:8096', token: 'jf-token' }),
            clientOf: () => ({ subtitleVttUrl: (it, i) => `https://jf.test/Videos/abc/ms1/Subtitles/${i}/0/Stream.vtt?ApiKey=k` }),
            render: () => {}, updateDom: () => {}, closePopover: () => {}, popoverOpen: () => false, playOptions: () => ({ toneMapping: 'auto' }),
            reloadNormal: async () => { reloads++; }, stopAutoQuality: () => {}, parseCues: () => [], syncWebSubtitles: async () => {},
            storage: { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v) },
            ...extra,
        });
    const pcPlatform = {
        nativeMpv: true, os: 'windows',
        mpvSetProperty: async (k, v) => log.push(['set', k, v]),
        mpvPlay: async (url, o) => log.push(['play', url, o]),
        mpvCommand: async (a) => log.push(['cmd', ...a]),
    };
    // Un téléphone, film d'un autre serveur : pas de section du tout.
    assert.equal(makeSmooth({ os: 'ios' }, { serverId: 'X', localServerId: 'jf_autre' }).section(), null);
    // PC sans les commandes du local (un vieux lecteur), film du lecteur réseau : l'interrupteur, la source, le préchargement.
    const smooth = makeSmooth(pcPlatform, { serverId: 'f00dcafe', localServerId: 'jf_nas' });
    const nodes = smooth.section();
    const all = nodes.map(textOf).join(' | ');
    assert.ok(all.includes('Mode Smooth (60 i/s)') && all.includes('désactivé'), all);
    assert.ok(all.includes('Auto') && all.includes('Serveur Kaolu') && !all.includes('Local'), all);
    assert.ok(all.includes('Préchargement'), all);
    // Allumé : retenu par l'appareil, le lecteur réseau est demandé avec le son et la position, le flux lu depuis son début.
    nodes[1].click();
    for (let i = 0; i < 20 && !smooth.streamOn(session); i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(JSON.parse(mem.get('kv:smooth')).on, true);
    assert.ok(smooth.streamOn(session), 'Le flux fluide est en lecture');
    assert.deepEqual(log.find((l) => l[0] === 'start')[1], { itemId: 'abc', mediaSourceId: 'ms1', position: 1200, audioIndex: 1, jellyfinToken: 'jf-token', serverId: 'f00dcafe' });
    const play = log.find((l) => l[0] === 'play');
    assert.equal(play[1], 'https://nas.test/p.m3u8?sig=1');
    assert.equal(play[2].startSec, 4, 'Le film reprend à 1200 s : 4 s après le début du flux (1196)');
    assert.equal(play[2].aid, 'auto');
    assert.deepEqual(play[2].externalSubs, ['https://jf.test/Videos/abc/ms1/Subtitles/3/11960000000/Stream.vtt?ApiKey=k'], 'Sous-titres décalés du début du flux');
    assert.equal(smooth.mapTime(session, 10), 1206, 'Position du film = startPosition + temps du lecteur');
    assert.equal(smooth.historyUrl(session), 'https://jf.test/orig', 'Jamais l’URL signée dans l’historique');
    assert.ok(smooth.section().map(textOf).join(' ').includes('24 → 60 i/s'));
    // Le panneau « Signal et diagnostic » : le lecteur réseau, la cadence de la source et du flux.
    const nasDiag = smooth.diagRows(session);
    assert.equal(nasDiag.length, 4, JSON.stringify(nasDiag));
    assert.ok(nasDiag[0][1].startsWith('NAS · kaona-smooth') && nasDiag[0][1].includes('23,976 → 60 i/s'), JSON.stringify(nasDiag));
    assert.equal(smooth.liveInfo(session).kind, 'nas');
    // Un saut : toujours par le lecteur réseau, puis le flux rechargé à son nouveau début.
    assert.equal(smooth.seek(session, 3000), true);
    assert.equal(smooth.mapTime(session, 0), 3000, 'Pendant le saut : la position visée');
    for (let i = 0; i < 100 && !log.some((l) => l[0] === 'play' && l[1].endsWith('sig=2')); i++) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(log.find((l) => l[0] === 'seek'), ['seek', 's1', 3000]);
    assert.equal(smooth.mapTime(session, 1), 2999, 'Nouveau startPosition (2998) + 1 s');
    // Fermeture : arrêt sur le lecteur réseau, l'adresse d'origine revient.
    smooth.closed(session);
    assert.ok(log.some((l) => l[0] === 'stop' && l[1] === 's1'));
    assert.equal(session.streamUrl, 'https://jf.test/orig');
    assert.equal(smooth.isOn(session), false);
    active = null;

    // Le mode local sur le PC (mpv.rs) : RIFE prêt, Auto le prend ; le filtre posé, la jauge, pas de préchargement.
    {
        const localCalls = [];
        let status = { supported: true, needsRestart: false, available: 'rife', trtReady: true, engineReady: true, prepare: {} };
        const pcLocal = {
            ...pcPlatform,
            smoothLocalStatus: async () => status,
            smoothLocalSet: async (on, engine) => (localCalls.push([on, engine]), { engine: on ? (status.available === 'rife' ? 'rife' : 'mv') : '' }),
            smoothLocalPrepare: async () => ({ running: true }),
            smoothLocalCancel: async () => ({}),
        };
        const film = { itemId: 'local:x', sourceKind: 'local', localPath: 'D:/films/x.mkv', paused: false, telemetry: { width: 1920, height: 800, fps: 23.976, renderedFps: 59.94, droppedFrames: 0 } };
        active = film;
        mem.clear();
        const sl = makeSmooth(pcLocal, { serverId: '', localServerId: '' });
        sl.section(); // lit l'état du local
        await new Promise((r) => setTimeout(r, 5));
        const txt = sl.section().map(textOf).join(' | ');
        assert.ok(txt.includes('Local (GPU)') && txt.includes('Auto') && !txt.includes('Serveur Kaolu'), txt);
        assert.ok(txt.includes('temps réel, pas de préchargement') && !txt.includes('Préchargement'), txt);
        sl.section()[1].click();
        for (let i = 0; i < 50 && !sl.localOn(film); i++) await new Promise((r) => setTimeout(r, 10));
        assert.ok(sl.localOn(film), 'Le filtre local est posé');
        assert.deepEqual(localCalls[0], [true, 'auto']);
        assert.equal(sl.keepLocal(film), true, 'Gardé si le même film se recharge');
        assert.equal(sl.seek(film, 100), false, 'Un saut en local : le lecteur normal');
        assert.equal(sl.mapTime(film, 42), 42, 'Le temps reste celui du film');
        assert.ok(sl.section().map(textOf).join(' ').includes('RIFE'));
        // Un Dolby Vision 5 : refusé, rien n'est posé.
        sl.sessionStarting();
        assert.equal(sl.keepLocal(film), false);
        const dv5 = { ...film, itemId: 'local:dv5', dvProfile: 'P5' };
        active = dv5;
        localCalls.length = 0;
        sl.sessionStarted(dv5);
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(localCalls.length, 0, 'Dolby Vision 5 : pas de filtre');
        assert.equal(sl.localOn(dv5), false);
        // Éteint : le filtre enlevé.
        active = film;
        sl.sessionStarted(film);
        for (let i = 0; i < 50 && !sl.localOn(film); i++) await new Promise((r) => setTimeout(r, 10));
        sl.section()[1].click();
        for (let i = 0; i < 50 && sl.localOn(film); i++) await new Promise((r) => setTimeout(r, 10));
        assert.equal(sl.localOn(film), false);
        assert.deepEqual(localCalls[localCalls.length - 1][0], false, 'Le filtre enlevé');
        // Moteur pas encore préparé : le bouton « Préparer ».
        status = { ...status, available: 'mv', engineReady: false };
        await new Promise((r) => setTimeout(r, 5));
        const s2 = makeSmooth(pcLocal, { serverId: '', localServerId: '' });
        mem.set('kv:smooth', JSON.stringify({ on: false, source: 'local' }));
        s2.section();
        await new Promise((r) => setTimeout(r, 5));
        const t2 = s2.section().map(textOf).join(' | ');
        assert.ok(t2.includes('à préparer') && t2.includes('Préparer le moteur RIFE'), t2);

        const until = async (f, ms = 3000) => {
            for (let i = 0; i < ms / 20 && !f(); i++) await new Promise((r) => setTimeout(r, 20));
            return f();
        };
        const byId = (id) => globalThis.document.getElementById(id);
        // 1080p avec MVTools en attendant, puis « Préparer » : le filtre est enlevé (lecture normale pendant la
        // construction, la carte graphique est prise).
        const film1080 = { itemId: 'local:1080', sourceKind: 'local', localPath: 'D:/films/y.mkv', paused: false, telemetry: { width: 1920, height: 800, fps: 23.976, renderedFps: 59.9, droppedFrames: 0 } };
        active = film1080;
        mem.set('kv:smooth', JSON.stringify({ on: true, source: 'local' }));
        localCalls.length = 0;
        const s4 = makeSmooth(pcLocal, { serverId: '', localServerId: '' });
        s4.sessionStarted(film1080);
        assert.ok(await until(() => s4.localOn(film1080)), 'MVTools en attendant le moteur');
        assert.deepEqual(localCalls, [[true, 'auto']]);
        assert.ok(s4.section().map(textOf).join(' ').includes('MVTools'));
        status = { ...status, prepare: { running: true, elapsedSec: 1, expectedSec: 90 } };
        byId('smooth-prepare').click();
        assert.ok(await until(() => localCalls.some((c) => c[0] === false)), 'Préparer : le filtre MVTools enlevé');
        assert.equal(s4.localOn(film1080), false);
        assert.equal(s4.keepLocal(film1080), false, 'Pas remis si le film se recharge');
        assert.ok(await until(() => s4.section().map(textOf).join(' ').includes('moteur en préparation')), 'Pendant la préparation : « moteur en préparation »');
        // Annulée : MVTools revient sur ce film en 1080p.
        status = { ...status, prepare: { running: false, cancelled: true } };
        assert.ok(await until(() => s4.localOn(film1080)), 'Préparation annulée : MVTools revient');
        assert.deepEqual(localCalls[localCalls.length - 1], [true, 'auto']);
        s4.closed(film1080);
        status = { ...status, prepare: {} };

        // Un film 4K, moteur pas prêt : jamais MVTools ; la fenêtre du bouton « 60 » se
        // met à jour sur place pendant la préparation ; à la fin, RIFE se pose tout seul.
        const toastsBefore = log.length;
        let renders = 0;
        const film4k = { itemId: 'local:4k', sourceKind: 'local', localPath: 'D:/films/film-4k.mkv', paused: false, telemetry: { width: 3840, height: 1600, fps: 23.976, renderedFps: 0, droppedFrames: 0 } };
        active = film4k;
        status = { supported: true, needsRestart: false, available: 'mv', trtReady: true, engineReady: false, prepare: {} };
        localCalls.length = 0;
        let later = 0; // le temps qui passe pour le témoin (les 10 s de démarrage du filtre)
        const s3 = makeSmooth(pcLocal, { serverId: '', localServerId: '' }, { render: () => renders++, popoverOpen: () => true, now: () => Date.now() + later });
        s3.sessionStarted(film4k);
        assert.ok(await until(() => s3.barState().on), 'Le bouton « 60 » allumé : le mode attend RIFE');
        assert.equal(localCalls.length, 0, '4K sans moteur : aucun filtre (pas de MVTools)');
        assert.deepEqual(s3.barState(), { visible: true, on: true });
        const pop = s3.popover();
        const popText = textOf(pop);
        assert.ok(popText.includes('Mode Smooth 60 i/s') && popText.includes('Beta') && !popText.includes('Bêta') && popText.includes('60 images par seconde'), popText);
        assert.ok(popText.includes('RIFE est nécessaire pour la 4K : appuie sur Préparer'), popText);
        assert.ok(popText.includes('4K : RIFE à préparer'), popText);
        // Le témoin en direct : en attente de RIFE, la lecture reste normale et la fenêtre le dit.
        assert.ok(byId('smooth-live'), 'Le témoin en direct dans la fenêtre « 60 »');
        assert.ok(popText.includes('RIFE · moteur à préparer') && popText.includes('Lecture normale') && popText.includes('4K, 23,976 i/s (lecture normale)'), popText);
        status = { ...status, prepare: { running: true, elapsedSec: 2, expectedSec: 90, percent: 2 } };
        const rStart = renders;
        byId('smooth-prepare').click();
        assert.ok(await until(() => renders > rStart), 'La préparation commence : une nouvelle forme');
        assert.equal(s3.syncPopover(pop), true);
        assert.ok(textOf(pop).includes('Annuler la préparation') && textOf(pop).includes('Lecture normale pendant la préparation'), textOf(pop));
        pop.scrollTop = 140;
        const kids = [...pop.children];
        const line = byId('smooth-prepare-line');
        const r0 = renders;
        // Passé le temps prévu : la ligne change sur place, rien n'est refait, le défilement reste.
        status = { ...status, prepare: { running: true, elapsedSec: 130, expectedSec: 90, percent: 95 } };
        assert.ok(await until(() => line.textContent.startsWith('Préparation en cours… 2 min 10')), line.textContent);
        assert.equal(renders, r0, 'Pas de nouveau dessin pour un progrès');
        assert.equal(s3.syncPopover(pop), true);
        assert.deepEqual([...pop.children], kids, 'La fenêtre garde ses nœuds (mise à jour sur place)');
        assert.equal(pop.scrollTop, 140, 'Le défilement reste');
        assert.ok(byId('smooth-prepare-bar').classList.contains('is-indeterminate'), 'Barre sans fin après l’estimation');
        assert.equal(localCalls.length, 0, 'Pendant la préparation : aucun filtre');
        // Moteur prêt : RIFE posé sur le film en cours, « Mode 60 i/s actif ».
        status = { ...status, available: 'rife', engineReady: true, prepare: { running: false, done: true, elapsedSec: 146, expectedSec: 90, percent: 100 } };
        assert.ok(await until(() => s3.localOn(film4k)), 'RIFE se pose tout seul');
        assert.deepEqual(localCalls, [[true, 'auto']]);
        assert.ok(log.slice(toastsBefore).some((l) => l[0] === 'toast' && l[1] === 'Mode 60 i/s actif'), JSON.stringify(log.slice(toastsBefore)));
        const top = pop.scrollTop;
        assert.equal(s3.syncPopover(pop), true);
        assert.equal(pop.scrollTop, top, 'Nouvelle forme (RIFE en marche) : contenu refait, défilement gardé');
        assert.ok(textOf(pop).includes('RIFE · 1080p'), textOf(pop));
        // RIFE en marche : moteur, image (source → sortie), cadence réelle, verdict, mis à jour sur place.
        assert.ok(textOf(pop).includes('RIFE · carte graphique') && textOf(pop).includes('4K → 1080p, 23,976 → 59,94 i/s'), textOf(pop));
        const kids2 = [...pop.children];
        film4k.telemetry = { ...film4k.telemetry, renderedFps: 59.9, droppedFrames: 0 };
        assert.equal(s3.syncPopover(pop), true);
        assert.equal(byId('smooth-live-verdict').textContent, 'Démarrage…', 'Les 10 premières secondes du filtre : pas de verdict');
        later = 11000;
        s3.syncPopover(pop);
        assert.deepEqual([...pop.children], kids2, 'Un chiffre qui bouge : rien n’est refait');
        assert.equal(byId('smooth-live-verdict').textContent, 'Fluide');
        assert.equal(byId('smooth-live-fps').textContent, '59,90 / 59,94 i/s');
        assert.ok(byId('smooth-live-dot').className.includes('is-green'));
        film4k.telemetry = { ...film4k.telemetry, renderedFps: 50 };
        s3.syncPopover(pop);
        assert.equal(byId('smooth-live-verdict').textContent, 'Saccadé', 'Sous 90 % de la cadence : saccadé');
        const diag = s3.diagRows(film4k);
        assert.deepEqual(diag.map((r) => r[0]), ['Smooth 60 i/s', 'Smooth · cadence', 'Smooth · perdues', 'Smooth · réserve']);
        assert.ok(diag[0][1].startsWith('RIFE · carte graphique · 4K → 1080p') && diag[1][1].includes('50 / 59,94 i/s'), JSON.stringify(diag));
        // La même fenêtre et les mêmes lignes en anglais : tout y est traduit, avec le point décimal.
        const { setLang, L } = await import('../src/app/i18n.js');
        await setLang('en');
        try {
            const said = [textOf(s3.popover()), ...s3.diagRows(film4k).flat().map((x) => L(x))].join(' | ');
            for (const part of ['Smooth mode 60 fps', 'Smooth mode (60 fps)', 'RIFE · graphics card', '4K → 1080p, 23.976 → 59.94 fps', '50 / 59.94 fps', '0 frames', 'Smooth · frame rate', 'Smooth · lost']) assert.ok(said.includes(part), `${part} : ${said}`);
            assert.doesNotMatch(said, /i\/s|\d,\d|carte|lecture|avance|fluide|Serveur|réserve/, said);
            assert.match(s3.diagRows(film4k)[2][1], /^0 frames in \d+ s$/, 'la durée de la mesure, dite une fois');
        } finally { await setLang('fr'); }
        s3.closed(film4k);

        // En local avec une jauge orange ou rouge (la carte graphique est chargée), la source passée au serveur, ou l'état
        // du local perdu un instant : la fenêtre « 60 » et le menu « Vidéo » se dessinent toujours, et le serveur prend le relais.
        for (const [how, rendered] of [['serveur choisi', 55], ['serveur choisi', 30], ['état perdu', 30]]) {
            mem.clear();
            mem.set('kv:smooth', JSON.stringify({ on: true, source: 'auto' }));
            status = { ...status, available: 'rife', engineReady: true };
            const film = { ...session, itemId: `jf_nas:charge-${how}-${rendered}`, telemetry: { width: 1920, height: 800, fps: 23.976, renderedFps: rendered, droppedFrames: 0, tracks: [] } };
            active = film;
            const button = (n, text) => (n.tagName === 'BUTTON' && textOf(n).startsWith(text) ? n : [...(n.children || [])].map((c) => button(c, text)).find(Boolean));
            let asked = 0;
            const s8 = makeSmooth({ ...pcLocal, smoothLocalStatus: async () => (how === 'état perdu' && asked++ ? null : status) }, { serverId: 'f00dcafe', localServerId: 'jf_nas' }, { render: () => s8.section() });
            s8.sessionStarted(film);
            assert.ok(await until(() => s8.localOn(film)), how);
            if (how === 'serveur choisi') {
                const nas = s8.section().map((n) => button(n, 'Serveur Kaolu')).find(Boolean);
                assert.doesNotThrow(() => nas.click(), `${how}, ${rendered} i/s`);
            } else await until(() => asked > 1);
            assert.doesNotThrow(() => { s8.section(); s8.popover(); }, `${how}, ${rendered} i/s : la fenêtre se dessine`);
            if (how === 'serveur choisi') assert.ok(await until(() => !s8.localOn(film) && s8.isOn(film)), 'le serveur prend le relais');
            s8.closed(film);
        }

        // Le relevé du filtre (mpv.rs, SmoothLead) : la cadence écrite est mesurée sur les images montrées, l'avance est
        // celle que le script compte, et un filtre qui ne calcule rien éteint le mode. L'horloge du relevé est celle du lecteur.
        {
            const T60 = 60000 / 1001;
            const drive = (more = {}) => {
                mem.clear();
                mem.set('kv:smooth', JSON.stringify({ on: true, source: 'local' }));
                const film = { itemId: `local:mesure-${Math.random()}`, sourceKind: 'local', localPath: 'D:/films/z.mkv', paused: false, timePos: 100, duration: 7200, telemetry: { width: 1920, height: 800, fps: 23.976, renderedFps: 59.94, droppedFrames: 0, speed: 1, smooth: null } };
                active = film;
                const said = [];
                const s9 = makeSmooth(pcLocal, { serverId: '', localServerId: '' }, { toast: (m) => said.push(m), ...more });
                const at = { ms: 1000, asked: 0, drops: 0 };
                // `ms` de film à `fps` images par seconde demandées, `lost` perdues.
                const run = (ms, fps, lost = 0, sm = {}) => {
                    at.ms += ms;
                    at.asked += Math.round((fps * ms) / 1000);
                    at.drops += lost;
                    film.telemetry = { ...film.telemetry, droppedFrames: at.drops, smooth: { readMs: at.ms, generation: 1, engine: 'rife', fps: T60, asked: at.asked, lead: 0, limit: 600, frameBytes: 3110400, made: 0, held: 0, ...sm } };
                };
                return { film, s9, run, said, at };
            };
            const tick = () => new Promise((r) => setTimeout(r, 1050));
            const { film, s9, run, said } = drive();
            s9.sessionStarted(film);
            assert.ok(await until(() => s9.localOn(film)));
            assert.deepEqual(s9.rateNow(film), { source: 23.976, shown: 0 }, 'pas encore mesurée : rien n’est annoncé');
            assert.equal(s9.leadLine(film), '');
            run(1000, T60);
            await tick();
            run(2500, T60);
            await tick();
            assert.ok(Math.abs(s9.rateNow(film).shown - T60) < 1e-9, 'la cadence visée, tenue');
            run(5000, 45, 20);
            await tick();
            assert.equal(s9.rateNow(film).shown, 41, 'mpv annonce toujours 59,94 : la mesure dit 41');
            assert.ok(s9.liveInfo(film).fps.startsWith('41 / 59,94'), s9.liveInfo(film).fps);
            // En pause : la dernière mesure reste, l'avance grandit, puis elle est pleine.
            film.paused = true;
            run(1000, 0, 0, { lead: 300 });
            assert.equal(s9.leadLine(film), '5,0 s · 300 images · calcul en cours');
            await tick();
            assert.equal(s9.rateNow(film).shown, 41);
            run(1000, 0, 0, { lead: 600 });
            assert.equal(s9.leadLine(film), '10,0 s · 600 images · au maximum');
            assert.ok(textOf(s9.popover()).includes('jusqu’à 10 s d’avance, 1,7 Go de mémoire au plus'));
            // Un saut : le script repart, l'avance est vide et l'affichage le dit.
            run(500, 0, 0, { lead: 12, generation: 2 });
            await tick();
            assert.equal(s9.leadLine(film), '0,2 s · 12 images · vidée par le saut');
            run(100, 0, 0, { lead: 90, generation: 2, held: 2 });
            assert.equal(s9.leadLine(film), '1,5 s · 90 images · batterie faible');
            // Rendue pendant une longue pause ; puis un film qui n'en a pas : l'écran n'en dit rien.
            run(100, 0, 0, { lead: 0, generation: 2, held: 8 });
            assert.equal(s9.leadLine(film), 'mémoire rendue : le calcul reprend à la lecture');
            run(100, 0, 0, { lead: 0, generation: 2, held: 4 });
            assert.equal(s9.leadLine(film), '');
            assert.equal(s9.liveInfo(film).buf, 'aucune : temps réel');
            assert.ok(!textOf(s9.popover()).includes('d’avance'), textOf(s9.popover()));
            run(100, 0, 0, { lead: 0, limit: 0, generation: 2 });
            assert.equal(s9.leadLine(film), '', 'pas assez de mémoire : seule la fenêtre « 60 » le dit');
            assert.equal(s9.liveInfo(film).buf, 'aucune : pas assez de mémoire libre');
            assert.deepEqual(said.filter((m) => m === SMOOTH_ERROR_TEXT['local-filtre']), []);
            s9.closed(film);

            // Le script laisse passer l'image telle quelle : après cinq secondes de film, le mode s'éteint et le dit.
            const dead = drive();
            dead.s9.sessionStarted(dead.film);
            assert.ok(await until(() => dead.s9.localOn(dead.film)));
            for (let i = 0; i < 8 && dead.s9.localOn(dead.film); i++) {
                dead.film.timePos += 1.05;
                dead.run(1050, 24, 0, { engine: '' });
                await tick();
            }
            assert.equal(dead.s9.localOn(dead.film), false);
            assert.ok(dead.said.includes(SMOOTH_ERROR_TEXT['local-filtre']), JSON.stringify(dead.said));
            assert.equal(dead.s9.rateNow(dead.film), null);
            dead.s9.closed(dead.film);
        }
        active = null;
    }
    console.log('✓ Mode fluide dans le lecteur : menu, entrée, position (startPosition + lecteur), saut par le NAS, fermeture ; local : Auto, filtre, DV5 refusé, Préparer');
}

// « Préparer en 60 i/s » (prepare60.js) : le bouton de la fiche, les lignes d'état, l'adresse du film.
{
    const p6 = await import('../src/app/prepare60.js');
    const appJs = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
    const hostJs = fs.readFileSync(new URL('../src/hosts/host-tauri.js', import.meta.url), 'utf8');
    assert.ok(appJs.includes('prepare60.button(item, client)') && appJs.includes('prepare60.panel()') && appJs.includes('async function playPrepared60(job, { live = false } = {})'));
    for (const cmd of ['prepare60_probe', 'prepare60_add', 'prepare60_list', 'prepare60_control', 'prepare60:progress']) assert.ok(hostJs.includes(cmd), cmd);
    assert.equal(p6.prepare60Available({ hasBridge: true, localState: 'ready' }), true);
    assert.equal(p6.prepare60Available({ hasBridge: true, localState: 'prepare' }), false, 'Sans moteur RIFE prêt : pas de bouton');
    assert.equal(p6.prepare60Available({ hasBridge: false, localState: 'ready' }), false);
    const j = (id, status, createdAt, extra = {}) => ({ id, status, createdAt, item: { itemId: 'jf:a:1' }, progress: { percent: 0 }, ...extra });
    assert.equal(p6.jobOfItem([j('a', 'fini', 1), j('b', 'calcul', 2), j('c', 'annule', 3)], 'jf:a:1').id, 'b', 'En cours d’abord');
    assert.equal(p6.jobOfItem([j('a', 'fini', 1), j('c', 'erreur', 3)], 'jf:a:1').id, 'a', 'Puis le dernier fini');
    assert.equal(p6.jobOfItem([j('c', 'erreur', 3)], 'jf:x:9'), null);
    assert.equal(p6.fmtSpan(30), 'moins d’une minute');
    assert.equal(p6.fmtSpan(12 * 60), '12 min');
    assert.equal(p6.fmtSpan(5316), '1 h 29');
    assert.equal(p6.fmtSpan(7200), '2 h');
    assert.equal(p6.fmtBytes(13589012451), '13,6 Go');
    assert.equal(p6.resLabel(1920, 1038), '1080p', 'Format large : encore un 1080p');
    const run = j('b', 'calcul', 2, { progress: { percent: 34.6, etaSec: 3700, fps: 56.4 } });
    assert.equal(p6.jobLine(run), '34 % · encore 1 h 02 · 56 i/s');
    assert.equal(p6.buttonText(run), '60 i/s : 34 %');
    assert.equal(p6.buttonText(j('b', 'fini', 2)), 'Lire en 60 i/s');
    assert.equal(p6.buttonText(null), 'Préparer en 60 i/s');
    assert.equal(p6.jobLine(j('b', 'fini', 2, { outBytes: 16e9 })), 'Prête · 16,0 Go');
    assert.equal(p6.jobLine(j('b', 'pause', 2, { progress: { percent: 71.9 } })), 'En pause à 71 %');
    assert.equal(
        p6.probeSummary({ width: 1920, height: 1038, hdr: 'hdr10', dolbyVision: 8, audio: 5, subtitles: 7 }),
        '1080p 59,94 i/s · HDR10 (de la couche Dolby Vision) · 5 pistes son · 7 sous-titres'
    );
    const url = p6.sourceUrlOf({ url: 'https://jellyfin.example/', token: 'T0K' }, { rawId: 'abc', mediaSourceId: 'ms1' });
    assert.equal(url, 'https://jellyfin.example/Videos/abc/stream.mkv?static=true&MediaSourceId=ms1&ApiKey=T0K', 'Le flux direct du fichier d’origine (Jellyfin récent : ApiKey)');
    assert.equal(p6.sourceUrlOf(null, { rawId: 'abc' }), '');
    // « Regarder » : l'attente avant que la lecture ne puisse plus rattraper le calcul.
    assert.equal(p6.liveWait({ readySec: 0, fps: 0, totalSec: 7200 }), null, 'Vitesse pas encore connue');
    assert.equal(p6.liveWait({ readySec: 60, fps: 72, totalSec: 7200 }), 0, 'Plus vite que la lecture : dès la première minute');
    assert.equal(p6.liveWait({ readySec: 30, fps: 72, totalSec: 7200 }) > 0, true, 'Pas avant la première minute entière');
    assert.equal(p6.liveWait({ readySec: 60, fps: 35, totalSec: 7200 }), 5105, '35 i/s pour 2 h : il faut ~50 min d’avance, ~85 min d’attente');
    assert.equal(p6.liveWait({ readySec: 3100, fps: 35, totalSec: 7200 }), 0);
    assert.equal(p6.liveWait({ readySec: 120, fps: 35, totalSec: 120 }), 0, 'Un film court : tout est prêt');
    assert.equal(p6.buttonText({ status: 'calcul', live: true, progress: { percent: 12.4 } }), 'Regarder en 60 i/s (12 %)');
    assert.equal(p6.liveUrl('D:\\Vidéos\\Film - 60fps.mkv'), 'appending://D:/Vidéos/Film - 60fps.mkv', 'Le fichier qui grandit, lu par appending://');
    assert.ok(appJs.includes('prepare60LiveUrl(job.output)'));
    // Retours du 26 nov. : la cloche (bulle rouge), l'avance nécessaire, la durée en clair.
    assert.ok(appJs.includes("style !== 'rail' ? prepare60.bell() : null, style !== 'rail' && messages.available()"), 'La cloche juste avant Messages');
    const now = 1_800_000_000;
    assert.equal(p6.bellCount([{ status: 'calcul' }, { status: 'pause' }, { status: 'fini', finishedAt: now }, { status: 'fini', finishedAt: now - 99 }], now - 10), 2, 'En cours + fini depuis la dernière ouverture');
    assert.equal(p6.bellCount([], 0), 0);
    assert.equal(p6.liveNeed({ fps: 72, totalSec: 7200 }), 60, 'Plus vite que la lecture : la première minute suffit');
    assert.equal(Math.round(p6.liveNeed({ fps: 35, totalSec: 7200 })), 3041);
    assert.equal(p6.fmtClock(65), '1:05');
    assert.equal(p6.fmtClock(3723), '1:02:03');
    assert.ok(!fs.readFileSync(new URL('../src/app/prepare60.js', import.meta.url), 'utf8').includes('Bêta'), 'BETA sans accent');
    console.log('✓ Préparer en 60 i/s : bouton de la fiche, lignes d’état, adresse du fichier d’origine, commandes du pont, attente de « Regarder »');
}

// Kaona Kit 1.3.0 (kaona-studio fiche de passation 35, 30 nov. 2026 ; remplace 1.2.0, fiche de passation 27) : les quatre fichiers copiés tels
// quels, les listes habillées par le menu en verre sauf sur Google TV, sans flou derrière, sans ✓ ni ⚡ écrits ; les
// sons derrière la garde de kaona-gestes.js (« drop » seulement, 0,5 au plus, jamais pendant une vidéo).
{
    const crypto = await import('node:crypto');
    const root = new URL('../', import.meta.url);
    const sums = {
        'kaona-motion.css': '53fc7ead4e5fb3c8ccb274f5d6082ed5a1f302d1876b546b93a00b62dd0490e6',
        'kaona-motion.js': 'a80d486cf5d75a5fcb6acf574a4f37d53ade088e7743ec1b37560a6ea55966b1',
        'kaona-sons.js': '17bcf5b9385801977771e5ce35404d773be44179d4175ba94d84b932f64940ef',
        'kaona-sons-collections.js': '9992080ef4ab7a3d800b8862408c4491ecfe2f0933967713fdcdfb0d9bd7076c',
        'kaona-sons-textes.js': '34815ec7f469283290982da91972b519ea425b69ed3cbe54a33b9aa00e67f1df',
        'kaona-sons-reglages.js': '4e14c6054d3eb3988f57f448a3763e3e3c0c000f33840f020cc445b494801e60',
        'kaona-sons-reglages.css': '01407b8f141117cb7460155bff76c995ebcb0e3fdc523273b08e30213bb9791d',
    };
    for (const [name, sum] of Object.entries(sums)) {
        const bytes = fs.readFileSync(new URL('vendor/kaona-kit/1.3.0/' + name, root));
        assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), sum, name + ' : identique au kit de kaona-os (jamais modifié dans vendor/)');
    }
    assert.ok(fs.readFileSync(new URL('.gitattributes', root), 'utf8').includes('vendor/kaona-kit/** -text'), 'Les fins de ligne du kit ne sont pas converties');
    const mainJs = fs.readFileSync(new URL('src/main.js', root), 'utf8');
    for (const old of ['1.1.0', '1.2.0']) assert.ok(!fs.existsSync(new URL('vendor/kaona-kit/' + old, root)), 'Le dossier ' + old + ' est parti');
    assert.ok(!/kaona-kit\/1\.[12]\.0/.test(mainJs), 'Plus rien de 1.1.0 ni de 1.2.0 n’est chargé');
    const at = (x) => mainJs.indexOf(x);
    assert.ok(at("'../vendor/kaona-kit/1.3.0/kaona-motion.css'") > 0 && at("'../vendor/kaona-kit/1.3.0/kaona-motion.js'") > 0, 'Le kit 1.3.0 est chargé');
    assert.ok(at("'../vendor/kaona-kit/1.3.0/kaona-sons.js'") > 0 && at("'../vendor/kaona-kit/1.3.0/kaona-sons.js'") < at("'../vendor/kaona-kit/1.3.0/kaona-motion.js'"), 'Les sons avant les gestes');
    // Les sons de Kaolu Player et leurs textes avant la garde, qui les emporte dans sa copie de KaonaSons.
    for (const f of ['kaona-sons-collections.js', 'kaona-sons-textes.js']) assert.ok(at("import '../vendor/kaona-kit/1.3.0/" + f) > at("'../vendor/kaona-kit/1.3.0/kaona-sons.js'"), f + ' chargé au départ');
    // Le bloc « Interface sounds » après la garde des sons : il retient le KaonaSons qu'il trouve (la garde, donc).
    assert.ok(at('installSounds();') > 0 && at('installSounds();') < at("import('../vendor/kaona-kit/1.3.0/kaona-sons-reglages.js')"), 'Le bloc des réglages après la garde des sons');
    assert.ok(at('installSounds();') > 0 && at('installSounds();') < at('await app.init();'), 'La garde des sons avant le premier écran');
    assert.ok(mainJs.indexOf('await app.init();') < mainJs.indexOf('installSelects();'), 'Les listes sont habillées une fois l’appli dessinée');

    const ks = await import('../src/app/kaona-select.js');
    assert.equal(ks.menuClass('select kvdash__select'), 'k-sel k-sel--select k-sel--kvdash__select');
    assert.equal(ks.menuClass('select kselect-native-sr'), 'k-sel k-sel--select', 'La classe posée par le kit n’est pas recopiée');
    assert.equal(ks.menuClass(''), 'k-sel');
    const tvDoc = { documentElement: { classList: { contains: (c) => c === 'is-tv' } } };
    const pcDoc = { documentElement: { classList: { contains: () => false } } };
    assert.equal(ks.onTv(tvDoc), true, 'Google TV : les listes restent natives');
    assert.equal(ks.onTv(pcDoc), false);
    assert.equal(ks.keepsNative(null), true);
    assert.equal(ks.keepsNative({ nodeName: 'SELECT', parentNode: {}, isConnected: true, matches: () => true }), true, 'data-native, multiple');
    assert.equal(ks.keepsNative({ nodeName: 'SELECT', parentNode: {}, isConnected: true, matches: () => false }), false);
    assert.ok(ks.NATIVE_ONLY.includes('.kv-bar__sleep-select'), 'La liste invisible du minuteur de veille reste native');
    assert.equal(ks.installSelects()(), undefined, 'Sans page (Node) : rien, et une fonction d’arrêt');

    const kitCss = fs.readFileSync(new URL('src/app/kaona-kit.css', root), 'utf8');
    assert.ok(/\.kselect__btn,\s*html \.kselect\.k-sel \.kselect__menu \{\s*-webkit-backdrop-filter: none;\s*backdrop-filter: none;/.test(kitCss), 'Pas de flou derrière le bouton ni le menu');
    assert.ok((kitCss.match(/backdrop-filter:\s*[^;]+;/g) || []).every((d) => /:\s*none;$/.test(d)), 'Aucun flou ajouté par la feuille de l’appli');
    for (const f of ['src/app/kaona-select.js', 'src/app/kaona-kit.css']) {
        const text = fs.readFileSync(new URL(f, root), 'utf8');
        assert.ok(!text.includes('✓') && !text.includes('⚡'), f + ' : ni coche ni éclair écrits');
    }
    console.log('✓ Kaona Kit 1.3.0 : fichiers identiques à kaona-studio, listes en menu de verre (natives sur Google TV), sans flou');
}

// Kaona Kit 1.2.0, la vague 2 dans le module Vidéo (kaona-gestes.js) : la garde des sons (« drop » seulement, 0,5 au
// plus, muet pendant une vidéo, Réglages › Sons sur la clé de la suite), les gestes branchés, ni ✓ ni flou.
{
    const root = new URL('../', import.meta.url);
    const kg = await import('../src/app/kaona-gestes.js');
    assert.equal(kg.SOUNDS_KEY, 'kaona:sons');
    assert.ok(kg.UI_VOLUME <= 0.5, 'Volume d’interface 0,5 au plus');
    assert.deepEqual([...kg.ALLOWED_SOUNDS], ['drop', 'goutte'], 'Seule la goutte (décision de Lucas)');
    assert.equal(kg.soundAllowed('drop', { wanted: true, playing: false }), true);
    assert.equal(kg.soundAllowed('drop', { wanted: true, playing: true }), false, 'Muet dès qu’une vidéo joue');
    assert.equal(kg.soundAllowed('drop', { wanted: false, playing: false }), false, 'Réglages › Sons coupé');
    for (const id of ['click', 'hover', 'toggle-on', 'done', 'error', 'cancel', 'close', 'notify']) assert.equal(kg.soundAllowed(id, { wanted: true, playing: false }), false, id + ' : jamais dans le module Vidéo');
    const mem = new Map();
    const st = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
    assert.equal(kg.soundsWanted(st), true, 'Allumés par défaut');
    kg.setSoundsWanted(false, st);
    assert.equal(st.getItem('kaona:sons'), 'off');
    assert.equal(kg.soundsWanted(st), false);
    kg.setSoundsWanted(true, st);
    assert.equal(st.getItem('kaona:sons'), null);
    // La garde posée sur un faux KaonaSons : les menus du kit (hover, click) ne passent plus, la goutte oui, à 0,5.
    const played = [];
    let vol = 0.8;
    globalThis.KaonaSons = { jouer: (id) => (played.push(id), true), volume: (v) => (typeof v === 'number' ? (vol = v) : vol), couper: () => false };
    kg.setPlaybackProbe(() => false);
    const gated = kg.installSounds();
    assert.equal(vol, 0.5, 'KaonaSons.volume(0,5) au démarrage');
    gated.jouer('hover'); gated.jouer('click'); gated.jouer('drop');
    kg.setPlaybackProbe(() => true);
    gated.jouer('drop');
    kg.setPlaybackProbe(() => false);
    assert.deepEqual(played, globalThis.localStorage && globalThis.localStorage.getItem('kaona:sons') === 'off' ? [] : ['drop'], 'Seule la goutte, et pas pendant une vidéo');
    gated.volume(1);
    assert.equal(vol, 0.5, 'Le volume ne dépasse jamais 0,5');
    assert.equal(kg.installSounds(), gated, 'Posée une seule fois');
    assert.equal(kg.soundAllowed('like', { wanted: true, playing: false }), false, 'Sans les sons de Kaolu Player : la goutte');
    delete globalThis.KaonaSons;
    // Sans page ni kit : l'état final, rien d'autre.
    assert.equal(kg.likeGesture(null, true), false);
    assert.equal(kg.flyToList(null), false);
    assert.equal(kg.playPauseGesture(null, true), false);
    assert.equal(kg.volumeHud(50, 'x'), null);
    assert.equal(kg.searchResults(null, [], 'x'), 0);

    const read = (f) => fs.readFileSync(new URL(f, root), 'utf8');
    const appJs = read('src/app/app.js');
    for (const call of ['kg.setPlaybackProbe(', 'kg.likeGesture(', 'kg.playPauseIcon(', 'kg.playPauseGesture(', 'kg.volumeHud(', 'kg.searchResults(', 'kg.pillTo(', 'kg.slideTo(', 'kg.enhanceToggle(', 'kg.soundsBlock(', 'kg.confirmButton(', 'kg.shake(']) assert.ok(appJs.includes(call), 'app.js branche ' + call);
    assert.ok(/'data-kv-nav': hash/.test(appJs) && /'data-kv-nav': hashTarget/.test(appJs), 'Les onglets sont des cibles de vol');
    assert.ok(/playPauseGesture\(ppBtn, false, \{ animate: true \}\)/.test(appJs), 'La pause seule se dessine en mouvement (rien sur une vidéo qui repart)');
    assert.ok(appJs.includes("if (!activeSession || platform.tv || levelBarsOn()) return;"), 'Le carré du volume : ni TV ni téléphone');
    const tw = read('src/app/towatch-video.js');
    for (const call of ['kg.flyToList(', 'kg.countTo(', 'kg.dissolveOut(', 'kg.undoBar(', 'kg.checkMark(']) assert.ok(tw.includes(call), 'towatch-video.js branche ' + call);
    assert.ok(tw.includes("actionLabel: L('Rétablir')"), 'Le bouton de la barre passe par l’i18n (pas le « Undo » du kit)');
    const gestes = read('src/app/kaona-gestes.js');
    assert.ok(/wave: false/.test(gestes), 'Lecture / pause : jamais l’onde (un calque sur l’image)');
    assert.ok(!/requestAnimationFrame|setInterval/.test(gestes), 'Aucune boucle');
    const kitCss = read('src/app/kaona-kit.css');
    assert.ok(/html \.khud,\s*html \.kundo,\s*html \.ktoast \{\s*-webkit-backdrop-filter: none;\s*backdrop-filter: none;/.test(kitCss), 'Ni flou sous le carré du volume, ni sous la barre « Annuler »');
    assert.ok(/--kaona-like: var\(--kaona-accent\)/.test(kitCss), 'Le cœur prend l’accent');
    for (const f of ['src/app/kaona-gestes.js', 'src/app/towatch-video.js', 'src/app/kaona-kit.css']) {
        const text = read(f);
        assert.ok(!text.includes('✓') && !text.includes('✔') && !text.includes('✅'), f + ' : aucune coche écrite (U+2713)');
    }
    const en = (await import('../src/app/strings/en.js')).default;
    for (const k of ['Sons', 'Sons de l’interface', 'Son coupé', 'Volume {n} %', 'Envoi au serveur…', 'Envoi à Seerr…', 'Demandé', 'Retirer de « À voir »', '« {title} » retiré de « À voir »', 'Rétablir', '{n} titre']) assert.ok(en[k], 'en : « ' + k + ' »');
    console.log('✓ Kaona Kit 1.2.0, vague 2 : sons discrets (drop, 0,5, muets pendant une vidéo, Réglages › Sons), cœur, À voir (vol, compteur, Rétablir), lecture / pause, volume, recherche, pastille, saisons, interrupteurs, Demander');
}

// Kaona Kit 1.3.0 (fiche de passation 35) : Réglages › Sons, « Interface sounds » et un interrupteur par type, le bloc du kit ;
// pas de « Hover » sur un téléphone ni sur la TV ; les libellés dans les 14 autres langues (l'anglais en repli).
{
    const kg = await import('../src/app/kaona-gestes.js');
    assert.deepEqual([...kg.SOUND_TYPES], ['hover', 'click', 'toggles', 'notify', 'feedback', 'windows'], 'Les six types du kit, dans son ordre');
    assert.deepEqual(kg.shownSoundTypes({}), [...kg.SOUND_TYPES], 'Ordinateur à la souris : les six');
    for (const o of [{ tv: true }, { mobile: true }, { finePointer: false }]) assert.ok(!kg.shownSoundTypes(o).includes('hover'), 'Sans « Hover » : ' + JSON.stringify(o));
    assert.equal(kg.shownSoundTypes({ tv: true }).length, 5);
    // Le bloc du kit reçoit les libellés et les types ; sans kit, rien.
    assert.equal(kg.soundsBlock({}, { labels: {} }), null, 'Sans KaonaSons.reglages : rien');
    let asked = null;
    globalThis.KaonaSons = { reglages: (host, o) => ((asked = o), { destroy() {}, refresh() {} }) };
    const host = { querySelectorAll: () => [] };
    assert.ok(kg.soundsBlock(host, { labels: { title: 'x' }, tv: true }));
    assert.ok(!asked.groupes.includes('hover') && asked.labels.title === 'x', 'TV : pas de ligne « Hover »');
    delete globalThis.KaonaSons;
    const appJs = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
    const texts = ['Types de sons', 'Survol (souris au-dessus)', 'Clics', 'Interrupteurs activés / désactivés', 'Notifications et messages', 'Terminé, copie, annulation, erreur', 'Fenêtres, dépôts, capture'];
    for (const k of texts) assert.ok(appJs.includes("L('" + k + "')"), 'app.js : L(« ' + k + ' »)');
    for (const lang of ['en', 'es', 'de', 'it', 'pt', 'nl', 'pl', 'tr', 'ru', 'ar', 'sv', 'ja', 'ko', 'zh']) {
        const s = (await import('../src/app/strings/' + lang + '.js')).default;
        for (const k of ['Sons', 'Sons de l’interface', ...texts]) assert.ok(s[k], lang + ' : « ' + k + ' »');
    }
    const en = (await import('../src/app/strings/en.js')).default;
    assert.equal(en['Survol (souris au-dessus)'], 'Hover (mouse over)');
    assert.equal(en['Fenêtres, dépôts, capture'], 'Windows, drops, capture');
    // L'accent (Réglages › Apparence) : l'onde de la nouvelle couleur (themeRipple 'wave'), l'accent posé sans attendre.
    assert.ok(appJs.includes('kg.accentWave(e.currentTarget, sw.hex, () => {'), 'app.js : l’accent part en onde');
    let applied = 0;
    assert.equal(kg.accentWave(null, '#fff', () => applied++), false);
    assert.equal(applied, 1, 'Sans kit : l’accent tout de suite');
    console.log('✓ Kaona Kit 1.3.0 : Réglages › Sons, un interrupteur par type (le bloc du kit), sans « Hover » sur téléphone ni TV, 15 langues ; l’accent en onde');
}

// La barre de l'ordinateur (nav-fit.js, Lucas, 1er déc.) : autant d'onglets que la fenêtre en tient, « Plus » seulement
// quand un onglet principal n'y tient pas ; la place de la pilule « Musique | Vidéo » ; le menu sans En cours,
// Télécommande, Vidéos en ligne, Prochainement ni Pour vous ; « Pour vous » en rangée sur l'accueil ; « Fichiers locaux ».
{
    const { pickFolds, fitNavTabs, tabFit, tabletFolds, PILL_RESERVE } = await import('../src/app/nav-fit.js');
    // Barre du téléphone : « Einstellungen » à 360 px garde sa taille (« TV » est court), de grandes lettres resserrent la rangée.
    assert.equal(tabFit([25, 39, 39, 15, 69], 59), 1);
    const gros = [50, 76, 68, 20, 61];
    const serre = tabFit(gros, 69);
    assert.ok(serre > 0.85 && serre < 1, 'un peu plus petit, pas plus');
    gros.slice(1).forEach((w, i) => assert.ok(((w + gros[i]) * serre) / 2 + 4 <= 69, 'aucun nom n’en touche un autre'));
    assert.equal(tabFit([0, 0], 0), 1);
    assert.equal(PILL_RESERVE, 206, 'La même réserve que Musique');
    // pickFolds : du dernier vers le premier, jamais ceux de keep.
    assert.deepEqual(pickFolds({ widths: [80, 60, 70, 80], gap: 2, room: 1000, plus: 50 }), []);
    assert.deepEqual(pickFolds({ widths: [80, 60, 70, 80], gap: 2, room: 200, plus: 50 }), [2, 3]);
    assert.deepEqual(pickFolds({ widths: [80, 60, 70, 80], gap: 2, room: 200, plus: 50, keep: [0, 3] }), [1, 2]);
    // fitNavTabs : 4 onglets principaux (0-3), 2 d'appoint (4, 5).
    const widths = [80, 60, 70, 80, 100, 120];
    const core = [0, 1, 2, 3];
    const all = 80 + 60 + 70 + 80 + 100 + 120 + 5 * 2;
    assert.deepEqual(fitNavTabs({ widths, core, keep: [0], gap: 2, room: all, plus: 55 }), { hidden: [], plus: false }, 'Large : tout, sans « Plus »');
    assert.deepEqual(fitNavTabs({ widths, core, keep: [0], gap: 2, room: all - 1, plus: 55 }), { hidden: [5], plus: false }, 'Un peu moins : le dernier d’appoint s’efface, sans « Plus »');
    assert.deepEqual(fitNavTabs({ widths, core, keep: [0], gap: 2, room: 296, plus: 55 }), { hidden: [4, 5], plus: false }, 'Les principaux tiennent juste : pas de « Plus »');
    assert.deepEqual(fitNavTabs({ widths, core, keep: [0], gap: 2, room: 295, plus: 55 }), { hidden: [3, 4, 5], plus: true }, 'Étroit : « Plus » et les derniers principaux dedans');
    assert.deepEqual(fitNavTabs({ widths, core, keep: [0, 5], gap: 2, room: 400, plus: 55 }), { hidden: [3, 4], plus: true }, 'La page à l’écran reste un onglet');
    assert.deepEqual(fitNavTabs({ widths, core, keep: [0], gap: 2, room: 10, plus: 55 }), { hidden: [1, 2, 3, 4, 5], plus: true }, 'Accueil reste toujours');

    // tabletFolds : une tablette couchée dans Kaolu Player, en français, un serveur relié (places mesurées dans l'appli
    // Android). Il reste au moins la place de la pilule entre « Plus » et les boutons ronds, et l'onglet ouvert reste.
    const tabletTabs = [78, 62, 70, 79, 96, 109];
    const tablet = (width, keep, rtl = false) => {
        const box = (left, right) => (rtl ? { left: width - right, right: width - left } : { left, right });
        const hidden = tabletFolds({ widths: tabletTabs, keep, gap: 6, plus: 74, tabs: box(213, width - 330), actions: box(width - 308, width - 30) });
        const shown = tabletTabs.filter((_, i) => !hidden.includes(i));
        const end = 213 + shown.reduce((sum, w) => sum + w + 6, 0) + 74;
        assert.ok(width - 308 - end >= PILL_RESERVE, `${width} px : la pilule a sa place (${width - 308 - end} px)`);
        return hidden;
    };
    for (const rtl of [false, true]) {
        assert.deepEqual(tablet(1366, [0], rtl), [], 'Une grande tablette : tous les onglets');
        assert.deepEqual(tablet(1280, [0], rtl), [5], '1280 px : « Mes favoris » dans « Plus »');
        assert.deepEqual(tablet(1280, [0, 5], rtl), [4], 'sauf quand il est ouvert');
        assert.deepEqual(tablet(1180, [0], rtl), [4, 5]);
    }

    // Une fiche du relais (sans compte) : tout ce que la page lit y est, même quand le relais ne le donne pas.
    {
        const { createMovieRelay: relayOf } = await import('../src/sources/movie-relay.js');
        const relay = relayOf({ url: 'https://relais.example.com', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ title: 'Night Ferry' }) }) });
        const f = await relay.film(1);
        for (const list of [f.cast, f.close, f.genres, f.directors, f.mine.sources, f.mine.viewings]) assert.deepEqual(list, [], 'Fiche du relais : une liste, même vide');
    }

    const appJs = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
    const between = (a, b) => appJs.slice(appJs.indexOf(a), appJs.indexOf(b, appJs.indexOf(a)));
    const fitTablet = between('function fitTabletNav()', 'function openNavMore(btn');
    assert.ok(fitTablet.includes('tabletFolds({') && fitTablet.includes('kaonaPlayer.placePill()'), 'La tablette plie ses onglets, puis la pilule prend sa place');
    assert.ok(appJs.includes('for (const it of folded) add(it.hash, it.icon, it.label);'), 'Les onglets pliés sont en tête de « Plus »');
    const entries = between('function deskNavEntries()', 'function openDeskNavMore(');
    for (const gone of ["'#/resume'", "'#/remote'", "'#/en-ligne'", "'#/hebdo'", "'#/pour-vous'", "'#/atelier'", "'#/hub'"]) assert.ok(!entries.includes(gone), 'Ordinateur : plus de ' + gone + ' dans la barre ni « Plus »');
    for (const kept of ["'#/a-voir'", "'#/demandes'", "'#/offline'", "'#/admin'", "'Fichiers locaux'", '#/library/']) assert.ok(entries.includes(kept), 'Ordinateur : ' + kept);
    assert.ok(appJs.includes("const deskNav = () => !platform.tv && !platform.android && platform.os !== 'ios';"), 'L’ordinateur seulement');
    // La box et le téléphone gardent leur menu (la télécommande sur le téléphone, pas sur la box).
    const oldMenu = between('function openNavMore(btn', 'function renderCompactNav(');
    assert.ok(oldMenu.includes("if (!platform.tv && clients.size) add('#/remote', 'tv', 'Télécommande');"));
    // La place de la pilule : mesurée depuis les boutons ronds (.nav-actions, la cloche ou la recherche en tête), dans Kaolu Player.
    const fit = between('function fitDeskNav(', '// Le menu « Plus » des navigations N1 à N3');
    assert.ok(fit.includes("sidebar.querySelector('.nav-actions')") && fit.includes('ar.left - PILL_RESERVE - nr.left') && fit.includes("dataset.inPlayer === '1'"));
    assert.ok(fit.includes('kaonaPlayer.placePill()'), 'La pilule replacée tout de suite');
    assert.ok(fit.includes("if (!fit.plus) moreBtn.style.display = 'none';"), '« Plus » caché quand rien n’y est plié');
    // Lucas, 4 déc. : la fenêtre élargie redessinait la barre à chaque pixel (onglets, avatar et pilule clignotaient) ;
    // elle se replie désormais sur place : les onglets cachés, pas retirés, puis remontrés et remesurés.
    assert.ok(fit.includes("for (const it of hidden) it.el.style.display = 'none';") && !fit.includes('it.el.remove()'), 'Cachés, pas retirés');
    const watch = between('function watchDeskNav()', 'function fitDeskNav(');
    assert.ok(watch.includes('!refitDeskNav()) renderSidebar();'), 'Redimensionner : repli sur place, redessin seulement sans barre');
    const refit = between('function refitDeskNav()', 'function watchDeskNav()');
    assert.ok(refit.includes("it.el.style.display = ''") && refit.includes('b.folded.length = 0') && refit.includes('fitDeskNav(b.style, b.items, b.more, b.folded)'));
    // Les notifications : les demandes du profil, retirables d'un clic, revenues quand leur état change.
    const p60 = await import('../src/app/prepare60.js');
    const notes = [{ key: 'req:1:Disponible sur Kaolu' }, { key: 'req:2:À valider par l’administrateur' }];
    assert.deepEqual(p60.visibleNotes(notes, ['req:1:Disponible sur Kaolu']).map((n) => n.key), ['req:2:À valider par l’administrateur'], 'Retirée : plus dans la liste');
    assert.deepEqual(p60.currentKeys(['req:1:Disponible sur Kaona', 'req:3:En partie sur Kao', 'req:4:Disponible sur Kaolu', 'req:2:Refusée']), ['req:1:Disponible sur Kaolu', 'req:3:En partie sur Kaolu', 'req:4:Disponible sur Kaolu', 'req:2:Refusée'], 'Retirée sous les mots d’avant : elle le reste');
    assert.equal(p60.visibleNotes([{ key: 'req:1:Refusée' }], ['req:1:Disponible sur Kaolu']).length, 1, 'Un autre état : elle revient');
    assert.equal(p60.unseenNotes(notes, ['req:1:Disponible sur Kaolu']), 1);
    assert.deepEqual(p60.keepKeys(['a', 'b'], ['b', 'c'], 2), ['b', 'c'], 'Sans double, les plus récentes');
    assert.ok(appJs.includes("{ label: 'Toutes mes demandes', open: () => go('#/demandes') }"), 'La page des demandes en bas de la liste');
    // « Pour vous » en rangée sur l'accueil, gardée (pas une requête à chaque dessin), et « Tout voir ».
    const home = between('function renderHome()', 'function crossCard(');
    assert.ok(home.includes('homeForYou()'), 'La rangée « Pour vous » sur l’accueil');
    assert.ok(home.includes("go('#/hebdo')"), 'Le bouton « Voir ce qui sort prochainement » de la carte de bienvenue (sans serveur) reste');
    const row = between('function forYouHomeData()', 'function homeDiscover()');
    assert.ok(row.includes('FOR_YOU_TTL') && row.includes("go('#/pour-vous')") && row.includes('kaona.isSignedIn()'));
    // « Prochainement » en rangée, juste après « Pour vous » : la lecture de la page #/hebdo (loadHebdoData), gardée une
    // demi-heure, une seule à la fois ; pas sur le téléphone ni l'iPhone (#/hebdo y est la recherche) ; pas la liste d'exemple.
    assert.ok(home.indexOf('homeForYou()') < home.indexOf('homeUpcoming()') && home.indexOf('homeUpcoming()') < home.indexOf("// Kaolu Player : « Parce que vous écoutez"), 'Prochainement juste après Pour vous');
    const upcoming = between('function homeUpcoming()', 'function homeDiscover()');
    assert.ok(upcoming.includes("if (platform.mobile || platform.os === 'ios') return null;") && upcoming.includes("go('#/hebdo')") && upcoming.includes('HEBDO_HOME_TTL') && upcoming.includes("data.source !== 'curated'"));
    assert.ok(upcoming.includes('discoverCard(') && upcoming.includes('resolveNasStatus(item, allCachedItems)'), 'Les cartes de Découvrir, l’état du NAS');
    const loader = between('function loadHebdoData()', 'async function weeklyDigest()');
    assert.ok(loader.includes('if (hebdoLoad && !hebdoLoad.done) return hebdoLoad.promise;') && loader.includes('kaona.getUpcoming()') && loader.includes('hebdoData = data;'), 'Une seule lecture, la même que la page');
    assert.ok(between('async function renderHebdoView', 'const firstHebdo').includes('await loadHebdoData();'), 'La page Prochainement lit par loadHebdoData');
    // « Fichiers locaux » : les fichiers, « Ouvrir un fichier… » et l'Atelier sur une page ; #/atelier y mène.
    const local = between('function renderLocalView()', '// SOURCES & SERVERS VIEW');
    assert.ok(local.includes('embedded: true') && local.includes("'Ouvrir un fichier… (Ctrl+O)'"));
    assert.ok(appJs.includes("else if (route.name === 'atelier' && deskNav() && !/^#\\/atelier\\/./.test(route.raw)) renderLocalView();"));
    for (const lang of ['en', 'es', 'de', 'it', 'pt', 'nl', 'pl', 'tr', 'ru', 'ar', 'sv', 'ja', 'ko', 'zh']) {
        const s = (await import('../src/app/strings/' + lang + '.js')).default;
        for (const k of ['Fichiers locaux', 'Pour toi', 'Prochainement', 'Tout voir']) assert.ok(s[k], lang + ' : « ' + k + ' »');
    }
    console.log('✓ Barre de l’ordinateur : onglets selon la largeur, « Plus » seulement quand il faut, place de la pilule, menu allégé, « Pour vous » et « Prochainement » sur l’accueil, « Fichiers locaux » avec l’Atelier');
}

// La cadence des vidéos (frame-rate.js, 3 déc.) : le simulateur de l'iPhone affichait « 23,976 FPS » pour une vidéo à
// 30 i/s (le lecteur du navigateur ne donne pas la cadence, Jellyfin non plus pour ce fichier, et l'app mettait 23,976).
{
    const { videoRate, fpsBadgeText, rateLabel, snapRate, rateFromFrameTimes, watchFrameRate } = await import('../src/app/frame-rate.js');
    assert.equal(fpsBadgeText({ telemetryFps: 30 }), '30 FPS');
    assert.equal(fpsBadgeText({ telemetryFps: 29.97 }), '29,97 FPS');
    assert.equal(fpsBadgeText({ telemetryFps: 23.976 }), '23,976 FPS');
    assert.equal(fpsBadgeText({ sessionFps: 30 }), '30 FPS', 'la cadence de Jellyfin quand le lecteur n’en donne pas');
    assert.equal(fpsBadgeText({ telemetryFps: 0, sessionFps: 0 }), '', 'cadence inconnue : pas de pastille, jamais 23,976');
    assert.equal(fpsBadgeText(), '');
    assert.equal(videoRate({ telemetryFps: 25, sessionFps: 30 }), 25, 'le fichier lu passe avant Jellyfin');
    assert.equal(videoRate({ measuredFps: 29.91 }), 29.97, 'une mesure ramenée à la cadence connue');
    assert.equal(videoRate({ measuredFps: 30.2 }), 30);
    assert.equal(videoRate({ measuredFps: 41 }), 0, 'une mesure loin de toute cadence connue ne dit rien');
    assert.equal(snapRate(59.9), 59.94);
    assert.equal(snapRate(24.01), 24);
    assert.equal(rateLabel(23.976), '23,976');
    assert.equal(rateLabel(24), '24');
    // Les images d'une vidéo à 30 i/s, une sautée et une pause : la médiane donne 30.
    const times = [];
    for (let i = 0; i < 60; i++) times.push(i / 30);
    times.splice(20, 1);
    times.push(times[times.length - 1] + 3);
    assert.equal(rateFromFrameTimes(times), 30);
    assert.equal(rateFromFrameTimes(times.slice(0, 10)), 0, 'trop peu d’images');
    assert.equal(rateFromFrameTimes(Array.from({ length: 60 }, (_, i) => i * 1001 / 24000)), 23.976);
    // La mesure sur un faux <video> : une seule réponse, puis plus rien demandé.
    let next = null;
    let asked = 0;
    const video = { requestVideoFrameCallback(cb) { asked++; next = cb; return asked; }, cancelVideoFrameCallback() {} };
    const got = [];
    watchFrameRate(video, (fps) => got.push(fps));
    for (let i = 0; i < 80 && next; i++) { const cb = next; next = null; cb(0, { mediaTime: i / 30 }); }
    assert.deepEqual(got, [30]);
    assert.equal(next, null, 'la mesure s’arrête une fois la cadence trouvée');
    assert.equal(typeof watchFrameRate({}, () => {}), 'function', 'sans requestVideoFrameCallback : rien, sans erreur');
    // Dans l'appli : plus de 23,976 écrit en dur pour la pastille, la télémétrie du navigateur ni les infos de lecture.
    const app = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
    assert.ok(!/st\.renderedFps : 23\.976|activeSession\.fps \|\| 23\.976|toFixed\(3\) : '23\.976'/.test(app), 'aucun 23,976 par défaut');
    assert.ok(app.includes('fpsBadgeText({ telemetryFps: st.fps, sessionFps: activeSession.fps, measuredFps: st.measuredFps })'));
    assert.ok(app.includes('watchFrameRate(measured,'), 'la cadence mesurée sur le <video> quand personne ne la donne');
    // La pastille « Hz » : même règle (6 déc. : « 60 Hz » écrit sur l'iPhone, où personne ne donne la fréquence).
    const { hzBadgeText } = await import('../src/app/frame-rate.js');
    assert.equal(hzBadgeText(120), '120 Hz');
    assert.equal(hzBadgeText(59.94), '59,94 Hz');
    assert.equal(hzBadgeText(0), '', 'fréquence inconnue : pas de pastille');
    assert.equal(hzBadgeText(undefined), '');
    assert.ok(app.includes('hzBadgeText(screenHz())'), 'la pastille lit la fréquence connue');
    assert.ok(!/refreshHz\) : 60;/.test(app), 'aucun 60 Hz par défaut dans la pastille');
    console.log('✓ Cadence des vidéos : celle du fichier, de Jellyfin ou mesurée, jamais 23,976 inventé (pastille FPS), jamais 60 Hz inventé');
}

// Pack de pastilles (badges.js) : aucun par défaut, l'adresse de l'utilisateur en https, motifs risqués
// écartés, un motif lent retiré après son premier essai ; pastilles en texte, sans logo de marque.
{
    const { parseBadgePack, packImage, riskyPattern, badgePackUrl, formatChips, chipsHtml, MAX_PATTERN } = await import('../src/app/badges.js');
    assert.equal(badgePackUrl(''), '', 'aucun pack par défaut');
    assert.equal(badgePackUrl(null), '');
    assert.equal(badgePackUrl(' https://example.com/pack.json '), 'https://example.com/pack.json', 'l’adresse donnée, telle quelle');
    assert.equal(badgePackUrl('http://example.com/pack.json'), '', 'jamais en clair');
    const chips = formatChips({ dvProfile: 'P8', resolution: '4K UHD', audioTag: 'TrueHD Atmos' });
    for (const style of ['minimal', 'verre', 'partage', 'pack']) {
        const html = chipsHtml(chips, style, null);
        assert.ok(html.includes('Dolby') || html.includes('DOLBY'), `${style} : le nom écrit`);
        assert.ok(!/<path[^>]*a6 6|a5\.4 5\.4/.test(html), `${style} : pas de logo Dolby dessiné`);
    }
    for (const bad of ['(a+)+$', '(a*)*b', '(\\w+)*x', '(.*a){2,}', '((ab)+)+', '(?:x+)+y', 'a'.repeat(MAX_PATTERN + 1)]) assert.ok(riskyPattern(bad), bad);
    for (const good of ['(?:dv|dolby[ ._-]?vision)', '\\b(2160p|4k)\\b', '(?:atmos)+', 'true[- ]?hd', '(a|b)+c', 'x{2,3}']) assert.ok(!riskyPattern(good), good);
    const img = 'https://example.com/x.png';
    const pack = parseBadgePack({ filters: [
        { id: 'evil', pattern: '(?i)^(a+)+$', imageURL: img },
        { id: 'hdr', pattern: '(?i)\\bhdr\\b', imageURL: img },
    ] });
    assert.equal(pack[0].re, null, 'motif catastrophique refusé, pas compilé');
    assert.ok(pack[1].re, 'motif ordinaire gardé');
    const t0 = Date.now();
    assert.equal(packImage({ probe: 'a'.repeat(40) + '!' }, pack), null, 'aucun gel sur une chaîne piège');
    assert.ok(Date.now() - t0 < 200);
    assert.equal(packImage({ probe: 'movie hdr' }, pack).id, 'hdr');
    assert.equal(packImage({ pack: ['evil'] }, pack).id, 'evil', 'trouvable par son identifiant');
    // Un motif que rien n'écarte d'avance mais lent à son premier essai : retiré pour la suite.
    const slow = { id: 'slow', re: { test() { const end = Date.now() + 8; while (Date.now() < end); return true; } } };
    assert.equal(packImage({ probe: 'x' }, [slow]), null);
    assert.equal(slow.re, null, 'plus jamais essayé');
    const app = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
    assert.ok(!/FR_BADGES|raw\.githubusercontent\.com/.test(app), 'aucun pack tiers par défaut');
    console.log('✓ Pack de pastilles : aucun par défaut, adresse https, motifs risqués écartés, motif lent retiré, pastilles en texte');
}

// Une source synchronisée par Kaona Video : son adresse sans `user:password@`.
{
    const { publicSource, withoutUserinfo, derivedSourceId } = await import('../src/kaona-client/index.js');
    const typed = { kind: 'jellyfin', name: 'NAS', url: 'https://lucas:hunter2@jf.example.org/', username: 'lucas', token: 'x' };
    const out = publicSource(typed);
    assert.equal(out.url, 'https://jf.example.org');
    assert.equal(out.token, undefined);
    assert.equal(out.id, derivedSourceId(typed), 'même identifiant qu’avant');
    assert.equal(publicSource({ url: 'jf.example.org/web/' }).url, 'https://jf.example.org');
    assert.equal(withoutUserinfo('pas une adresse'), 'pas une adresse');
    console.log('✓ Source synchronisée : adresse sans identifiants');
}

// L'attente d'un code Quick Connect a une fin, et un serveur muet aussi (scripts/check-answer-within.mjs).
await (await import('./check-answer-within.mjs')).answerWithinTests();
console.log('✓ Quick Connect : un code expiré arrête l’attente et le dit, un nouveau code remplace l’ancien');
