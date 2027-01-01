// Catalogue de démonstration de Kaona Video (version web, Kaolu Suite et page produit de Kaolu Player).
// Un client compatible Jellyfin (films, une série en saisons, reprise, favoris, sous-titres, Pour vous et Mon journal)
// pour essayer le lecteur dans le navigateur sans serveur.
//
// (12 déc. 2026, retour de Lucas : « lancer une vidéo ouvre simplement une vidéo YouTube ») Le catalogue ne montre plus
// des films du commerce qui ouvraient leur bande-annonce YouTube : ce sont les films ouverts de la Blender Foundation
// (licences Creative Commons, crédit dans chaque fiche), lus en entier dans le lecteur de Kaolu Player. Les fichiers
// sont les WebM 1080p de Wikimedia Commons (upload.wikimedia.org : hôte stable, CORS ouvert, requêtes Range), rien
// n'est copié dans le dépôt. Les fiches disent ce que sont vraiment ces fichiers (VP9 1080p, Opus, SDR), sans faux
// Dolby Vision ni Atmos.

import { TOS_SUBTITLES_EN, TOS_SUBTITLES_FR } from './demo-subtitles.js';

export const DEMO_SERVER_ID = 'demo-showcase';

export const DEMO_SERVER = {
    id: DEMO_SERVER_ID,
    name: 'Open Movies · Kaolu Player demo',
    kind: 'jellyfin',
    // The demo catalogue's Jellyfin, from the build (VITE_DEMO_URL); none configured: the demo server has no address.
    url: String((import.meta.env && import.meta.env.VITE_DEMO_URL) || ''),
    user_id: 'demo-user',
    userId: 'demo-user',
    username: 'Kaolu visitor',
    token: 'demo-token',
    isDemo: true,
};

// Wikimedia Commons : le dérivé WebM 1080p (VP9 + Opus) d'un fichier, et ses images.
const COMMONS = 'https://upload.wikimedia.org/wikipedia/commons';
const commonsVideo = (dir, name) => `${COMMONS}/transcoded/${dir}/${name}/${name}.1080p.vp9.webm`;
const commonsFrame = (dir, name) => `${COMMONS}/thumb/${dir}/${name}/1280px-${name}.jpg`;
const commonsImage = (dir, name) => `${COMMONS}/thumb/${dir}/${name}/500px-${name}`;

export const DEMO_MEDIA_HOST = 'upload.wikimedia.org';

// Les anciennes répliques inventées (« ♪ Ouverture 4K Dolby Vision ♪ ») ne servent plus qu'à une piste de démo sans
// texte à elle ; les films du catalogue portent leurs propres répliques (Tears of Steel : ses sous-titres officiels).
export const DEMO_SUBTITLE_CUES = { fre: [], eng: [], ai: [] };

// Un téléphone montre ces images larges dans un cadre haut : `backdropFocus` dit où est le sujet (background-position
// horizontal, en %), sinon le milieu de l'image, qui coupe un visage posé sur le côté. Sans effet dans un cadre large.
export const backdropStyle = (it) => ({
    backgroundImage: `url("${it.backdropUrl}")`,
    ...(Number.isFinite(it.backdropFocus) ? { backgroundPositionX: `${it.backdropFocus}%` } : {}),
});

/**
 * Convertit un fichier .srt ou .vtt en tableau de répliques `{ start, end, text }`.
 */
export function parseSubtitleTextToCues(rawText) {
    const text = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!text) return [];
    const blocks = text.split(/\n{2,}/);
    const cues = [];
    const timeRe = /(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})/;
    for (const block of blocks) {
        const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
        if (!lines.length || lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE')) continue;
        let timeIdx = 0;
        if (!timeRe.test(lines[0]) && lines.length > 1 && timeRe.test(lines[1])) {
            timeIdx = 1;
        }
        const m = lines[timeIdx]?.match(timeRe);
        if (!m) continue;
        const start =
            (Number(m[1] || 0) * 3600) +
            (Number(m[2] || 0) * 60) +
            Number(m[3] || 0) +
            Number(m[4] || 0) / 1000;
        const end =
            (Number(m[5] || 0) * 3600) +
            (Number(m[6] || 0) * 60) +
            Number(m[7] || 0) +
            Number(m[8] || 0) / 1000;
        const body = lines
            .slice(timeIdx + 1)
            .join('\n')
            .replace(/<[^>]+>/g, '')
            .replace(/\{\\[^}]+\}/g, '')
            .trim();
        if (body && end > start) {
            cues.push({ start, end, text: body });
        }
    }
    return cues;
}


// Les pistes d'un fichier de démonstration : une piste son Opus (celle du fichier), et les sous-titres que le film
// a vraiment (des répliques prêtes, lues par syncWebSubtitles sans rien demander à personne).
function buildDemoTracks(spec) {
    const channels = spec.audioChannels || 2;
    const layout = channels === 6 ? '5.1' : 'Stereo';
    const audioTracks = [
        {
            index: 1,
            mpvAid: 1,
            codec: 'OPUS',
            lang: spec.audioLang || 'eng',
            title: `Original · Opus ${layout}`,
            channels,
            channelLayout: channels === 6 ? '5.1' : '2.0',
            isDefault: true,
            badge: 'Opus',
            label: `${String(spec.audioLang || 'eng').toUpperCase()} · Opus · ${channels}ch`,
        },
    ];
    // index (celui de Jellyfin) et mpvSid ne doivent jamais se recouvrir : le lecteur reconnaît une piste par l'un ou
    // l'autre (syncWebSubtitles), et « 2 » désignait à la fois l'index de l'anglais et le mpvSid du français.
    const subtitleTracks = (spec.subtitles || []).map((s, i) => ({
        index: 10 + i,
        mpvSid: 1 + i,
        codec: 'SUBRIP',
        lang: s.lang,
        title: s.title,
        isDefault: false,
        isForced: false,
        isExternal: true,
        externalUrl: null,
        isAiWhisper: false,
        isAiTranslated: false,
        aiBadge: '',
        label: `${s.lang.toUpperCase()} · ${s.title}`,
        cues: parseSubtitleTextToCues(s.text),
    }));
    return { audioTracks, subtitleTracks };
}

// Le crédit que demande la licence : l'œuvre, ses auteurs, la licence, et d'où vient le fichier.
const creditLine = (spec) =>
    `${spec.originalTitle || spec.title} (${spec.year}) — ${spec.credit} Licensed ${spec.license}. File: Wikimedia Commons.`;
// Le texte officiel de la licence (« CC BY 3.0 », « CC BY-SA 3.0 »…) sur creativecommons.org, lié depuis le lecteur.
export function licenseUrlOf(license) {
    const m = /^CC (BY(?:-SA)?) (\d\.\d)$/.exec(String(license || '').trim());
    return m ? `https://creativecommons.org/licenses/${m[1].toLowerCase()}/${m[2]}/` : '';
}

export function createDemoItem(spec) {
    const { audioTracks, subtitleTracks } = buildDemoTracks(spec);
    const durationSec = spec.durationSec || 600;
    const positionSec = spec.positionSec || 0;
    const progressPct = positionSec > 0 ? Math.min(95, Math.round((positionSec / durationSec) * 100)) : 0;
    const subtitle =
        spec.type === 'Episode'
            ? `${spec.seriesName || ''} · S${String(spec.seasonNumber || 1).padStart(2, '0')}E${String(spec.episodeNumber || 1).padStart(2, '0')}`
            : spec.year
            ? String(spec.year)
            : '';
    const credit = spec.credit ? creditLine(spec) : '';
    const bitrate = spec.bitrate || 3_800_000;
    return {
        id: `jf:${DEMO_SERVER_ID}:${spec.rawId}`,
        rawId: spec.rawId,
        serverId: DEMO_SERVER_ID,
        serverName: DEMO_SERVER.name,
        serverUrl: DEMO_SERVER.url,
        sourceKind: 'jellyfin',
        title: spec.title,
        subtitle,
        originalTitle: spec.originalTitle || spec.title,
        sortTitle: spec.title,
        type: spec.type || 'Movie',
        year: spec.year || null,
        overview: [spec.overview || '', credit].filter(Boolean).join('\n\n'),
        credit,
        license: spec.license || '',
        // ce que le lecteur affiche pendant la lecture : l'œuvre et ses auteurs, puis la licence en lien
        attribution: spec.credit ? `${spec.originalTitle || spec.title} (${spec.year}) — ${spec.credit}` : '',
        licenseUrl: licenseUrlOf(spec.license),
        tagline: spec.tagline || '',
        communityRating: spec.communityRating || '',
        criticRating: null,
        officialRating: spec.officialRating || '',
        genres: spec.genres || ['Animation'],
        studios: spec.studios || ['Blender Foundation'],
        directors: spec.directors || [],
        cast: spec.cast || [],
        tmdbId: spec.tmdbId || null,
        imdbId: spec.imdbId || '',
        isAnime: false,
        seriesName: spec.seriesName || null,
        seriesId: spec.seriesId || null,
        seasonNumber: spec.seasonNumber ?? null,
        episodeNumber: spec.episodeNumber ?? null,
        seasonName: spec.seasonName || null,
        durationSec,
        positionSec,
        progressPct,
        playedPercentage: progressPct,
        watched: Boolean(spec.watched),
        favorite: Boolean(spec.isFavorite),
        isFavorite: Boolean(spec.isFavorite),
        lastPlayedAt: spec.lastPlayedAt || null,
        posterUrl: spec.posterUrl,
        backdropUrl: spec.backdropUrl || spec.posterUrl,
        backdropFocus: spec.backdropFocus ?? null,
        episodeThumbUrl: spec.episodeThumbUrl || spec.backdropUrl || spec.posterUrl,
        mediaSourceId: `ms-${spec.rawId}`,
        container: spec.container || 'WEBM',
        size: Math.round((bitrate / 8) * durationSec),
        bitrate,
        videoCodec: spec.videoCodec || 'VP9',
        width: 1920,
        height: spec.height || 1080,
        bitDepth: 8,
        // La cadence n'est pas déclarée : le lecteur la lit ou la mesure (app/frame-rate.js, 3 déc.).
        fps: 0,
        hdrType: '',
        isDolbyVision: false,
        dvProfile: '',
        dvStrippable: false,
        hasHdr10Plus: false,
        isHdr: false,
        is4k: false,
        resolution: '1080p',
        colorSpace: 'bt709',
        colorTransfer: 'bt709',
        colorPrimaries: 'bt709',
        audioTag: spec.audioChannels === 6 ? 'Opus 5.1' : 'Opus 2.0',
        audioChannels: spec.audioChannels || 2,
        audioLang: String(spec.audioLang || 'eng').toUpperCase(),
        videoStreamIndex: 0,
        audioTracks,
        subtitleTracks,
        hasWhisperAiSubtitles: false,
        whisperAiBadge: '',
        // Pas de bande-annonce : « Lecture » lit le film lui-même, dans le lecteur.
        trailers: [],
        primaryTrailer: null,
        trickplay: null,
        chapters: spec.chapters || [],
        introSegments: spec.introSegments || [],
        streamUrl: spec.streamUrl || '',
        fallbackStreamUrl: '',
        isDemoItem: true,
    };
}

const BBB = ['c/c0', 'Big_Buck_Bunny_4K.webm'];
const SINTEL = ['f/f1', 'Sintel_movie_4K.webm'];
const TOS = ['1/10', 'Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm'];
const ED = ['a/a2', 'Elephants_Dream_%282006%29.webm'];
const SPRING = ['a/a5', 'Spring_-_Blender_Open_Movie.webm'];
const CAM1 = ['d/d0', 'Caminandes-_Llama_Drama_-_Short_Movie.ogv'];
const CAM2 = ['7/7c', 'Caminandes_-_Gran_Dillama_-_Blender_Foundation%27s_new_Open_Movie.webm'];
const CAM3 = ['a/ab', 'Caminandes_3_-_Llamigos_-_Blender_Animated_Short.webm'];

export const DEMO_ITEMS = [
    createDemoItem({
        rawId: 'demo-sintel',
        tmdbId: 45745,
        title: 'Sintel',
        type: 'Movie',
        year: 2010,
        tagline: 'A lonely young woman searches for her baby dragon.',
        overview:
            'Sintel nurses a wounded baby dragon she names Scales. When the dragon is taken from her, she sets out on a long journey through snow, desert and forest to find him again.',
        genres: ['Animation', 'Fantasy', 'Adventure'],
        directors: ['Colin Levy'],
        credit: '© Blender Foundation, durian.blender.org.',
        license: 'CC BY 3.0',
        posterUrl: commonsImage('8/8f', 'Sintel_poster.jpg'),
        backdropUrl: commonsFrame(...SINTEL),
        backdropFocus: 70,
        durationSec: 888,
        positionSec: 312,
        height: 818,
        isFavorite: true,
        streamUrl: commonsVideo(...SINTEL),
    }),
    createDemoItem({
        rawId: 'demo-tears-of-steel',
        tmdbId: 133701,
        title: 'Tears of Steel',
        type: 'Movie',
        year: 2012,
        tagline: 'A group of warriors and scientists try to save the world from destructive robots.',
        overview:
            'In a future Amsterdam, scientists and fighters gather in an old church to replay a breakup from the past: the one that turned a young robotics student against the world.',
        genres: ['Science Fiction', 'Action'],
        directors: ['Ian Hubert'],
        credit: '© Blender Foundation, mango.blender.org.',
        license: 'CC BY 3.0',
        posterUrl: commonsImage('7/70', 'Tos-poster.png'),
        backdropUrl: commonsFrame(...TOS),
        backdropFocus: 72,
        durationSec: 734,
        height: 800,
        subtitles: [
            { lang: 'eng', title: 'English (official)', text: TOS_SUBTITLES_EN },
            { lang: 'fre', title: 'Français (official)', text: TOS_SUBTITLES_FR },
        ],
        streamUrl: commonsVideo(...TOS),
    }),
    createDemoItem({
        rawId: 'demo-big-buck-bunny',
        tmdbId: 10378,
        title: 'Big Buck Bunny',
        type: 'Movie',
        year: 2008,
        tagline: 'A giant rabbit takes his revenge on three bullying rodents.',
        overview:
            'A big, gentle rabbit enjoys a quiet day in the meadow until three rodents spoil it for him and for the butterflies he loves. Time for a lesson.',
        genres: ['Animation', 'Comedy'],
        directors: ['Sacha Goedegebure'],
        credit: '© Blender Foundation, peach.blender.org.',
        license: 'CC BY 3.0',
        posterUrl: commonsImage('c/c5', 'Big_buck_bunny_poster_big.jpg'),
        backdropUrl: commonsFrame(...BBB),
        backdropFocus: 44,
        durationSec: 635,
        audioChannels: 6,
        isFavorite: true,
        streamUrl: commonsVideo(...BBB),
    }),
    createDemoItem({
        rawId: 'demo-spring',
        title: 'Spring',
        type: 'Movie',
        year: 2019,
        tagline: 'A shepherd girl and her dog face ancient spirits to continue the cycle of life.',
        overview:
            'A young shepherd and her dog climb into the mountains to meet the spirits of the season, in a short film made entirely with free software.',
        genres: ['Animation', 'Fantasy'],
        directors: ['Andy Goralczyk'],
        credit: '© Blender Animation Studio, cloud.blender.org.',
        license: 'CC BY 4.0',
        posterUrl: commonsImage('0/05', 'Spring2019PillarPosterBlender.jpg'),
        backdropUrl: commonsFrame(...SPRING),
        backdropFocus: 58,
        durationSec: 464,
        height: 804,
        streamUrl: commonsVideo(...SPRING),
    }),
    createDemoItem({
        rawId: 'demo-elephants-dream',
        tmdbId: 9761,
        title: 'Elephants Dream',
        type: 'Movie',
        year: 2006,
        tagline: 'The first open movie.',
        overview:
            'Emo and Proog walk through the endless rooms of a strange machine. Proog wants to show Emo its wonders; Emo is no longer sure what to believe.',
        genres: ['Animation', 'Science Fiction'],
        directors: ['Bassam Kurdali'],
        credit: '© Blender Foundation and Netherlands Media Art Institute, orange.blender.org.',
        license: 'CC BY 2.5',
        posterUrl: commonsImage('0/0c', 'ElephantsDreamPoster.jpg'),
        backdropUrl: commonsFrame(...ED),
        backdropFocus: 27,
        durationSec: 658,
        streamUrl: commonsVideo(...ED),
    }),
    createDemoItem({
        rawId: 'demo-caminandes',
        title: 'Caminandes',
        type: 'Series',
        year: 2013,
        tagline: 'Koro the llama, at the end of the world.',
        overview:
            'In Patagonia, Koro the llama keeps trying to reach the greener grass on the other side of the road, the fence, or a penguin.',
        genres: ['Animation', 'Comedy'],
        directors: ['Pablo Vazquez'],
        credit: '© Blender Foundation, caminandes.com.',
        license: 'CC BY 3.0',
        posterUrl: commonsImage('a/aa', 'Blender_Foundation_-_Caminandes_-_Episode_3_-_Llamigos_-_Cover_thumbnail.png'),
        backdropUrl: commonsFrame(...CAM3),
        backdropFocus: 19,
        streamUrl: commonsVideo(...CAM1),
    }),
];

const caminandesEpisode = (n, spec) =>
    createDemoItem({
        seriesId: 'demo-caminandes',
        seriesName: 'Caminandes',
        seasonNumber: 1,
        episodeNumber: n,
        seasonName: 'Season 1',
        type: 'Episode',
        genres: ['Animation', 'Comedy'],
        directors: ['Pablo Vazquez'],
        ...spec,
    });

const DEMO_EPISODES_BY_SERIES = {
    'demo-caminandes': [
        caminandesEpisode(1, {
            rawId: 'demo-caminandes-s01e01',
            title: 'Llama Drama',
            year: 2013,
            overview: 'Koro wants to cross the road. The road has other plans.',
            credit: '© Blender Foundation, caminandes.com.',
            license: 'CC BY 3.0',
            posterUrl: commonsFrame(...CAM1),
            backdropUrl: commonsFrame(...CAM1),
            backdropFocus: 27,
            durationSec: 90,
            streamUrl: commonsVideo(...CAM1),
        }),
        caminandesEpisode(2, {
            rawId: 'demo-caminandes-s01e02',
            title: 'Gran Dillama',
            year: 2013,
            overview: 'The grass is greener behind an electric fence.',
            credit: '© Blender Foundation, caminandes.com.',
            license: 'CC BY-SA 3.0',
            posterUrl: commonsImage('a/a8', 'Blender_Foundation_-_Caminandes_-_Episode_2_-_Gran_Dillama_-_Cover_thumbnail.png'),
            backdropUrl: commonsFrame(...CAM2),
            backdropFocus: 29,
            durationSec: 146,
            positionSec: 40,
            streamUrl: commonsVideo(...CAM2),
        }),
        caminandesEpisode(3, {
            rawId: 'demo-caminandes-s01e03',
            title: 'Llamigos',
            year: 2016,
            overview: 'Winter has come. Koro meets Oti the penguin, and a single red berry.',
            credit: '© Blender Foundation, caminandes.com.',
            license: 'CC BY 3.0',
            posterUrl: commonsImage('a/aa', 'Blender_Foundation_-_Caminandes_-_Episode_3_-_Llamigos_-_Cover_thumbnail.png'),
            backdropUrl: commonsFrame(...CAM3),
            backdropFocus: 19,
            durationSec: 150,
            streamUrl: commonsVideo(...CAM3),
        }),
    ],
};

// « Pour vous » et « Mon journal » de la démo : les films du catalogue (posterPath peut être une adresse entière,
// recos.js posterOf). Rien « à demander » : tout le catalogue ouvert est déjà là.
const byRaw = (rawId) => DEMO_ITEMS.find((x) => x.rawId === rawId);
const recoOf = (rawId, reasons) => {
    const it = byRaw(rawId);
    return { tmdbId: it.tmdbId, title: it.title, year: it.year, posterPath: it.posterUrl, reasons, status: 'disponible' };
};

export const DEMO_RECOMMENDATIONS = {
    updatedAt: Date.now() - 2 * 3600_000,
    surLeNas: [
        recoOf('demo-tears-of-steel', ['Science Fiction', 'Official subtitles']),
        recoOf('demo-elephants-dream', ['The first open movie']),
        recoOf('demo-big-buck-bunny', ['Animation', 'Opus 5.1']),
    ],
    aVoir: [recoOf('demo-tears-of-steel', [])],
    aDemander: [],
};

const journalOf = (rawId, extra) => {
    const it = byRaw(rawId);
    return {
        tmdbId: it.tmdbId,
        title: it.title,
        originalTitle: it.originalTitle,
        year: it.year,
        popularity: 80,
        runtime: Math.round(it.durationSec / 60),
        genres: it.genres,
        directors: it.directors,
        posterPath: it.posterUrl,
        backdropPath: it.backdropUrl,
        overview: it.overview,
        status: 'disponible',
        sources: ['jellyfin'],
        ...extra,
    };
};

export const DEMO_JOURNAL_FILMS = [
    journalOf('demo-sintel', { rating: 5, liked: true, watchedOn: '2026-11-06' }),
    journalOf('demo-big-buck-bunny', { rating: 4.5, liked: true, watchedOn: '2026-11-04' }),
    journalOf('demo-elephants-dream', { rating: 4, liked: false, watchedOn: '2026-10-29' }),
];

export function createDemoClient({ clips = [] } = {}) {
    const allEpisodes = Object.values(DEMO_EPISODES_BY_SERIES).flat();
    // The clips of the configured demonstration source (demo-clips.js) come after the open films.
    const catalogue = [...DEMO_ITEMS, ...clips];
    const byRawId = new Map();
    for (const item of [...catalogue, ...allEpisodes]) {
        byRawId.set(item.rawId, item);
    }

    return {
        id: DEMO_SERVER_ID,
        name: DEMO_SERVER.name,
        base: DEMO_SERVER.url,
        server: DEMO_SERVER,
        isDemo: true,

        async isAdmin() {
            return false;
        },

        async getVideoLibraries() {
            return [
                { id: 'demo-movies', name: 'Films', collectionType: 'movies' },
                { id: 'demo-series', name: 'Séries', collectionType: 'tvshows' },
            ];
        },

        async getResumeItems() {
            const eps = DEMO_EPISODES_BY_SERIES['demo-caminandes'];
            return [byRawId.get('demo-sintel'), eps[1]];
        },

        async getNextUpItems() {
            return [DEMO_EPISODES_BY_SERIES['demo-caminandes'][2]];
        },

        async getLatestItems({ includeItemTypes = 'Movie' } = {}) {
            if (includeItemTypes === 'Series') {
                return catalogue.filter((x) => x.type === 'Series');
            }
            if (includeItemTypes === 'Movie') {
                return catalogue.filter((x) => x.type === 'Movie');
            }
            return catalogue;
        },

        async getItems({ includeItemTypes = 'Movie,Series', favoritesOnly = false, filters = '', genres = '', searchTerm = '' } = {}) {
            const types = String(includeItemTypes).split(',').map((s) => s.trim());
            let list = catalogue.filter((x) => types.includes(x.type));
            if (favoritesOnly || String(filters).includes('IsFavorite')) {
                list = list.filter((x) => x.favorite || x.isFavorite);
            }
            if (genres) {
                const gParts = String(genres).toLowerCase().split('|');
                list = list.filter((x) =>
                    (x.genres || []).some((g) => gParts.some((p) => g.toLowerCase().includes(p)))
                );
            }
            if (searchTerm) {
                const q = String(searchTerm).toLowerCase().trim();
                list = list.filter(
                    (x) =>
                        x.title.toLowerCase().includes(q) ||
                        (x.originalTitle || '').toLowerCase().includes(q) ||
                        (x.directors || []).some((d) => d.toLowerCase().includes(q)) ||
                        (x.genres || []).some((g) => g.toLowerCase().includes(q))
                );
            }
            return list;
        },

        // Le catalogue d'une liste (jellyfin.js getCatalog) : la démo a déjà tout, d'un coup.
        async getCatalog({ includeItemTypes = 'Movie,Series', genres = '', filters = '', parentId = '', onFirstPage = null } = {}) {
            const list = parentId ? await this.getItems({ parentId }) : await this.getItems({ includeItemTypes, genres, filters });
            if (typeof onFirstPage === 'function') onFirstPage(list);
            return list;
        },

        async getItemDetails(rawId) {
            return byRawId.get(rawId) || DEMO_ITEMS[0];
        },

        async getItemDetail(rawId) {
            return byRawId.get(rawId) || DEMO_ITEMS[0];
        },

        async getItemTrailers(item) {
            const target = typeof item === 'string' ? byRawId.get(item) : item;
            return target?.trailers || (target?.primaryTrailer ? [target.primaryTrailer] : []);
        },

        async getSeasons(seriesRawId) {
            const eps = DEMO_EPISODES_BY_SERIES[seriesRawId] || [];
            const seasonNums = [...new Set(eps.map((e) => e.seasonNumber || 1))];
            return seasonNums.map((n) => ({
                id: `${seriesRawId}-s${n}`,
                name: `Saison ${n}`,
                seasonNumber: n,
                episodeCount: eps.filter((e) => (e.seasonNumber || 1) === n).length,
                posterUrl: byRawId.get(seriesRawId)?.posterUrl || '',
            }));
        },

        async getSeriesSeasons(seriesRawId) {
            return this.getSeasons(seriesRawId);
        },

        async getSeriesFormat(seriesRawId) {
            const s = byRawId.get(seriesRawId);
            return s ? { dvProfile: s.dvProfile, hdrType: s.hdrType, resolution: s.resolution, audioTag: s.audioTag } : null;
        },

        async getEpisodes(seriesRawId) {
            return DEMO_EPISODES_BY_SERIES[seriesRawId] || [];
        },

        async getSeriesEpisodes(seriesRawId) {
            return DEMO_EPISODES_BY_SERIES[seriesRawId] || [];
        },

        async search(query) {
            return this.getItems({ includeItemTypes: 'Movie,Series', searchTerm: query });
        },

        async getIntroSegments(rawId) {
            const item = byRawId.get(rawId);
            return item?.introSegments || [];
        },

        async getSessionPlayback() {
            return { method: 'DirectPlay', reasons: [] };
        },

        getTrickplayCue() {
            return null;
        },

        async getRemoteTargets() {
            return [];
        },

        async getRemoteSessions() {
            return [];
        },

        async getPlayingElsewhere() {
            return [];
        },

        async reportRemoteCapabilities() {},
        remoteSocketUrl() {
            return '';
        },

        directPlayUrl(rawId) {
            const item = byRawId.get(rawId);
            return item?.streamUrl || DEMO_ITEMS[0].streamUrl;
        },

        directStreamHlsUrl(itemOrRawId) {
            const rawId = typeof itemOrRawId === 'object' ? itemOrRawId?.rawId : itemOrRawId;
            const item = byRawId.get(rawId);
            return item?.streamUrl || DEMO_ITEMS[0].streamUrl;
        },

        resolveIosStream(itemOrRawId) {
            const rawId = typeof itemOrRawId === 'object' ? itemOrRawId?.rawId : itemOrRawId;
            const item = byRawId.get(rawId);
            const url = item?.streamUrl || DEMO_ITEMS[0].streamUrl;
            return {
                url,
                playMethod: 'DirectPlay',
                isDirectPlay: true,
                isDirectStreamRemux: false,
            };
        },

        iosStreamUrl(itemOrRawId) {
            return this.resolveIosStream(itemOrRawId).url;
        },

        async reportStart() {},
        async reportProgress(rawId, _msId, positionSec) {
            const item = byRawId.get(rawId);
            if (item && Number.isFinite(positionSec)) {
                item.positionSec = Math.round(positionSec);
                item.progressPct = Math.min(95, Math.round((item.positionSec / (item.durationSec || 734)) * 100));
                item.playedPercentage = item.progressPct;
            }
        },
        async reportStop(rawId, _msId, positionSec) {
            const item = byRawId.get(rawId);
            if (item && Number.isFinite(positionSec)) {
                item.positionSec = Math.round(positionSec);
            }
        },
        async setFavorite(rawId, fav) {
            const item = byRawId.get(rawId);
            if (item) {
                item.favorite = Boolean(fav);
                item.isFavorite = Boolean(fav);
            }
        },
        async setPlayed(rawId, played) {
            const item = byRawId.get(rawId);
            if (item) {
                item.watched = Boolean(played);
                if (played) {
                    item.positionSec = 0;
                    item.playedPercentage = 0;
                }
            }
        },
    };
}
