// Seerr Client & Weekly Magazine Engine ("L'Hebdo Cinéma & Séries")
// - Connects to Seerr's REST API (`/api/v1/discover/movies`, `/api/v1/discover/tv`, `/api/v1/request`)
// - Never exposes the API key or session token in plain text
// - Cross-references weekly Movie & Series releases with the user's Jellyfin library (genres, directors,
//   existing items) and live Seerr download status (`downloadStatus`).

import { L } from '../app/i18n.js';
import { parseTrailerUrl } from './jellyfin.js';
import { pageFetch } from './answer-within.js';

// L'adresse du Seerr par défaut vient de la construction (VITE_KAONA_SEERR_URL, dans un video/.env.local que git
// ignore ; modèle : video/.env.example). Sans elle : vide, et le client dit qu'il n'a pas d'adresse.
export const DEFAULT_SEERR_URL = String((import.meta.env && import.meta.env.VITE_KAONA_SEERR_URL) || '').trim();

export function normalizeSeerrUrl(url) {
    let u = String(url || DEFAULT_SEERR_URL).trim();
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u.replace(/\/+$/, '');
}

const TMDB_GENRE_MAP = {
    28: 'Action',
    12: 'Aventure',
    16: 'Animation',
    35: 'Comédie',
    80: 'Crime',
    99: 'Documentaire',
    18: 'Drame',
    10751: 'Famille',
    14: 'Fantastique',
    36: 'Histoire',
    27: 'Horreur',
    10402: 'Musique',
    9648: 'Mystère',
    10749: 'Romance',
    878: 'Science-Fiction',
    53: 'Thriller',
    10752: 'Guerre',
    37: 'Western',
    10759: 'Action & Aventure',
    10765: 'Sci-Fi & Fantastique',
    10768: 'Guerre & Politique',
};

/**
 * Curated fallback weekly selection (when Seerr is not yet configured or unreachable)
 * so "L'Hebdo Cinéma & Séries" always renders a rich magazine experience.
 * Posters and backdrops are TMDB images: the page shows TMDB's attribution notice (tmdbNotice in app.js).
 */
export const CURATED_WEEKLY_DIGEST = {
    movies: [
        {
            tmdbId: 693134,
            mediaType: 'movie',
            title: 'Dune : Deuxième Partie',
            originalTitle: 'Dune: Part Two',
            year: 2024,
            releaseDate: 'Sortie 4K UHD · Dolby Vision P8 / TrueHD Atmos',
            rating: '8.4',
            genres: ['Science-Fiction', 'Aventure', 'Drame'],
            directors: ['Denis Villeneuve'],
            overview:
                'Paul Atréides s’unit à Chani et aux Fremen pour mener la révolte contre ceux qui ont anéanti sa famille. Hanté par de sombres prémonitions, il se trouve confronté au plus grand des dilemmes.',
            posterUrl: 'https://image.tmdb.org/t/p/w500/8b8R8l88Qje9dn9OE8PY05Nxl1X.jpg',
            backdropUrl: 'https://image.tmdb.org/t/p/w1280/xOMo8BRK7PfcJv9JCnx7s5hj0PX.jpg',
            dvBadge: 'Dolby Vision · 4K UHD',
            trailer: parseTrailerUrl('https://www.youtube.com/watch?v=Way9Dexny3w', 'Dune : Deuxième Partie — Bande-annonce VF/VOST'),
        },
        {
            tmdbId: 945961,
            mediaType: 'movie',
            title: 'Alien : Romulus',
            originalTitle: 'Alien: Romulus',
            year: 2024,
            releaseDate: 'Sortie Numérique 4K · Dolby Vision P5 / Atmos',
            rating: '7.3',
            genres: ['Horreur', 'Science-Fiction', 'Thriller'],
            directors: ['Fede Álvarez'],
            overview:
                'En fouillant dans les profondeurs d’une station spatiale abandonnée, un groupe de jeunes colonisateurs de l’espace se retrouve face à face avec la forme de vie la plus terrifiante de l’univers.',
            posterUrl: 'https://image.tmdb.org/t/p/w500/b33nnKl1GSFbao4l3fZDDqsMx0F.jpg',
            backdropUrl: 'https://image.tmdb.org/t/p/w1280/9SSEUrSqhljBMzRe4aBTh17rUaC.jpg',
            dvBadge: 'Dolby Vision · 4K UHD',
            trailer: parseTrailerUrl('https://www.youtube.com/watch?v=x0XDEhP4MQs', 'Alien : Romulus — Bande-annonce officielle'),
        },
        {
            tmdbId: 1184918,
            mediaType: 'movie',
            title: 'Le Robot Sauvage',
            originalTitle: 'The Wild Robot',
            year: 2024,
            releaseDate: 'Sortie 4K UHD · Dolby Vision / Dolby Atmos',
            rating: '8.5',
            genres: ['Animation', 'Science-Fiction', 'Famille'],
            directors: ['Chris Sanders'],
            overview:
                'L’incroyable épopée d’un robot — l’unité ROZZUM 7134 alias “Roz” — qui après avoir fait naufrage sur une île déserte doit apprendre à s’adapter à un environnement hostile en nouant des relations avec les animaux de l’île.',
            posterUrl: 'https://image.tmdb.org/t/p/w500/wTnV3PCVW5O92JMrFvvrRcV39RU.jpg',
            backdropUrl: 'https://image.tmdb.org/t/p/w1280/417tYZ4XUyJrtyZXj7HpvWf1E8f.jpg',
            dvBadge: 'Dolby Vision · 4K UHD',
            trailer: parseTrailerUrl('https://www.youtube.com/watch?v=67vbA5ZJdKQ', 'Le Robot Sauvage — Bande-annonce officielle'),
        },
        {
            tmdbId: 912649,
            mediaType: 'movie',
            title: 'The Substance',
            originalTitle: 'The Substance',
            year: 2024,
            releaseDate: 'Sortie 4K UHD · HDR10 / Dolby Vision',
            rating: '7.4',
            genres: ['Drame', 'Horreur', 'Science-Fiction'],
            directors: ['Coralie Fargeat'],
            overview:
                'Avez-vous déjà rêvé d’une meilleure version de vous-même ? Vous devriez essayer ce nouveau produit : The Substance. Il génère une autre version de vous, plus jeune, plus belle, plus parfaite.',
            posterUrl: 'https://image.tmdb.org/t/p/w500/lqoMzCcZYEFK729d6qzt349fB4o.jpg',
            backdropUrl: 'https://image.tmdb.org/t/p/w1280/7h6TqPB3ESmjuVbxCxAeB1c9OB1.jpg',
            dvBadge: 'Dolby Vision · 4K UHD',
            trailer: parseTrailerUrl('https://www.youtube.com/watch?v=LNlrGhBpYjc', 'The Substance — Bande-annonce officielle'),
        },
    ],
    series: [
        {
            tmdbId: 95396,
            mediaType: 'tv',
            title: 'Severance',
            originalTitle: 'Severance',
            year: 2025,
            releaseDate: 'Nouveaux épisodes · 4K Dolby Vision P5',
            rating: '8.7',
            genres: ['Drame', 'Mystère', 'Sci-Fi & Fantastique'],
            directors: ['Ben Stiller'],
            overview:
                'Mark dirige une équipe d’employés de bureau dont les souvenirs ont été chirurgicalement séparés entre leur vie professionnelle et leur vie privée.',
            posterUrl: 'https://image.tmdb.org/t/p/w500/pPHpeI2X1qEd1CS1SeyrdhZ4qnT.jpg',
            backdropUrl: 'https://image.tmdb.org/t/p/w1280/ixgFmf1X59PUZam2qbAfskx2gQr.jpg',
            dvBadge: 'Dolby Vision P5 · Atmos',
            trailer: parseTrailerUrl('https://www.youtube.com/watch?v=xEQP4VVuyrY', 'Severance — Bande-annonce officielle'),
        },
        {
            tmdbId: 106379,
            mediaType: 'tv',
            title: 'Fallout',
            originalTitle: 'Fallout',
            year: 2024,
            releaseDate: 'Saison complète · 4K Dolby Vision P5',
            rating: '8.4',
            genres: ['Action & Aventure', 'Sci-Fi & Fantastique', 'Drame'],
            directors: ['Jonathan Nolan'],
            overview:
                'Deux cents ans après l’apocalypse, les paisibles habitants de luxueux abris antiatomiques sont contraints de retourner dans le paysage irradié et ultra-violent que leurs ancêtres ont laissé derrière eux.',
            posterUrl: 'https://image.tmdb.org/t/p/w500/AnsSKR9LuK0T9bAOcPVA3PUvyWj.jpg',
            backdropUrl: 'https://image.tmdb.org/t/p/w1280/coaPCIqQBPUZsOnJcWZxhaORcDT.jpg',
            dvBadge: 'Dolby Vision P5 · Atmos',
            trailer: parseTrailerUrl('https://www.youtube.com/watch?v=V-mugKDQDlg', 'Fallout — Bande-annonce officielle'),
        },
        {
            tmdbId: 94605,
            mediaType: 'tv',
            title: 'Arcane',
            originalTitle: 'Arcane',
            year: 2024,
            releaseDate: 'Saison 2 · Animation 4K Dolby Vision',
            rating: '8.8',
            genres: ['Animation', 'Sci-Fi & Fantastique', 'Action & Aventure'],
            directors: ['Christian Linke', 'Pascal Charrue'],
            overview:
                'Au milieu du conflit entre les villes jumelles de Piltover et Zaun, deux sœurs se battent dans des camps opposés d’une guerre entre technologies magiques et convictions contradictoires.',
            posterUrl: 'https://image.tmdb.org/t/p/w500/fqldf2t8ztc9aiwn3k6mlX3tvRT.jpg',
            backdropUrl: 'https://image.tmdb.org/t/p/w1280/q8eejQcg1bAqImEV8jh8RtBD4uH.jpg',
            dvBadge: 'Dolby Vision · Atmos',
            trailer: parseTrailerUrl('https://www.youtube.com/watch?v=fXmAurh012s', 'Arcane — Bande-annonce officielle'),
        },
        {
            tmdbId: 209867,
            mediaType: 'tv',
            title: 'Frieren : Beyond Journey’s End',
            originalTitle: 'Sousou no Frieren',
            year: 2024,
            releaseDate: 'Animé · Sous-titres IA / VOSTFR',
            rating: '8.9',
            genres: ['Animation', 'Aventure', 'Fantastique'],
            directors: ['Keiichiro Saito'],
            overview:
                'Après une quête de dix ans aux côtés du groupe du héros Himmel pour vaincre le Roi Démon, la mage elfe Frieren entreprend un nouveau voyage pour comprendre le cœur humain.',
            posterUrl: 'https://image.tmdb.org/t/p/w500/dqZENchTd7lp5zht7BdlqM7RBhD.jpg',
            backdropUrl: 'https://image.tmdb.org/t/p/w1280/96RT2A47UdzWlUfvIERFyBsLhL2.jpg',
            dvBadge: 'Animé · 1080p / 4K',
            trailer: parseTrailerUrl('https://www.youtube.com/watch?v=Iwr1aLEDpe4', 'Frieren — Bande-annonce officielle'),
        },
    ],
};

function normTitle(s) {
    return String(s || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '');
}

/**
 * Computes download progress & network drive status from Seerr's `mediaInfo` and cross-references with Jellyfin items.
 */
export function resolveNasStatus(hebdoItem, jellyfinItems = []) {
    const tmdbId = hebdoItem.tmdbId ? Number(hebdoItem.tmdbId) : null;
    const tNorm = normTitle(hebdoItem.title);
    const oNorm = normTitle(hebdoItem.originalTitle);

    const jfMatch = jellyfinItems.find((jf) => {
        if (tmdbId && jf.tmdbId && Number(jf.tmdbId) === tmdbId) return true;
        const jfTitle = normTitle(jf.title);
        const jfOrig = normTitle(jf.originalTitle);
        return (tNorm && (jfTitle === tNorm || jfOrig === tNorm)) || (oNorm && (jfTitle === oNorm || jfOrig === oNorm));
    });

    // Extract user taste profile (top genres & directors) from Jellyfin library
    const userGenres = new Set();
    const userDirectors = new Set();
    for (const jf of jellyfinItems) {
        for (const g of jf.genres || []) userGenres.add(g.toLowerCase());
        for (const d of jf.directors || []) userDirectors.add(d.toLowerCase());
    }

    const matchedDirector = (hebdoItem.directors || []).find((d) => userDirectors.has(d.toLowerCase()));
    const matchedGenre = (hebdoItem.genres || []).find((g) => userGenres.has(g.toLowerCase()));
    const affinityReason = matchedDirector
        ? L('Réalisateur déjà dans votre bibliothèque : {nom}', { nom: matchedDirector })
        : matchedGenre
        ? L('Dans vos genres : {genre}', { genre: L(matchedGenre) })
        : '';

    if (jfMatch) {
        return {
            status: 'available',
            statusLabel: 'Disponible sur mon serveur',
            jellyfinItem: jfMatch,
            downloadPercent: 100,
            downloadTitle: '',
            timeLeft: '',
            affinityReason,
        };
    }

    const mi = hebdoItem.mediaInfo;
    if (mi) {
        // Seerr mediaInfo.status: 1=UNKNOWN, 2=PENDING, 3=PROCESSING, 4=PARTIALLY_AVAILABLE, 5=AVAILABLE
        const dlList = [
            ...(Array.isArray(mi.downloadStatus4k) ? mi.downloadStatus4k : []),
            ...(Array.isArray(mi.downloadStatus) ? mi.downloadStatus : []),
        ];
        if (dlList.length > 0) {
            const dl = dlList[0];
            const size = Number(dl.size) || 0;
            const left = Number(dl.sizeLeft) || 0;
            const pct = size > 0 ? Math.max(1, Math.min(99, Math.round(((size - left) / size) * 100))) : null;
            return {
                status: 'downloading',
                statusLabel: pct === null ? 'Téléchargement en cours' : L('Téléchargement sur le serveur ({pct} %)', { pct }),
                jellyfinItem: null,
                downloadPercent: pct,
                downloadTitle: dl.title || '',
                timeLeft: dl.timeLeft || '',
                affinityReason,
            };
        }
        if (mi.status === 5 || mi.status4k === 5 || mi.status === 4) {
            return {
                status: 'available',
                statusLabel: 'Disponible sur le serveur',
                jellyfinItem: null,
                downloadPercent: 100,
                downloadTitle: '',
                timeLeft: '',
                affinityReason,
            };
        }
        if (mi.status === 2 || mi.status === 3 || mi.status4k === 2 || mi.status4k === 3) {
            return {
                status: 'requested',
                statusLabel: 'Demandé sur Seerr · En file',
                jellyfinItem: null,
                downloadPercent: 0,
                downloadTitle: '',
                timeLeft: '',
                affinityReason,
            };
        }
    }

    return {
        status: 'missing',
        statusLabel: 'Non présent sur le serveur',
        jellyfinItem: null,
        downloadPercent: 0,
        downloadTitle: '',
        timeLeft: '',
        affinityReason,
    };
}

function mapSeerrResult(raw, mediaTypeOverride = null) {
    const mediaType = mediaTypeOverride || raw.mediaType || (raw.title ? 'movie' : 'tv');
    const title = raw.title || raw.name || 'Sans titre';
    const originalTitle = raw.originalTitle || raw.originalName || title;
    const dateStr = raw.releaseDate || raw.firstAirDate || '';
    const year = dateStr ? Number(dateStr.slice(0, 4)) || null : null;
    const genres = Array.isArray(raw.genreIds)
        ? raw.genreIds.map((id) => TMDB_GENRE_MAP[id]).filter(Boolean)
        : Array.isArray(raw.genres)
        ? raw.genres.map((g) => g.name || g).filter(Boolean)
        : [];

    const posterUrl = raw.posterPath
        ? `https://image.tmdb.org/t/p/w500${raw.posterPath}`
        : raw.posterUrl || '';
    const backdropUrl = raw.backdropPath
        ? `https://image.tmdb.org/t/p/w1280${raw.backdropPath}`
        : raw.backdropUrl || '';

    return {
        tmdbId: raw.id || raw.tmdbId,
        mediaType,
        title,
        originalTitle,
        year,
        date: dateStr,
        releaseDate: '',
        rating: raw.voteAverage ? Number(raw.voteAverage).toFixed(1) : raw.rating || null,
        genres,
        directors: raw.directors || [],
        overview: raw.overview || '',
        posterUrl,
        backdropUrl,
        dvBadge: mediaType === 'movie' ? 'Film' : 'Série',
        mediaInfo: raw.mediaInfo || null,
        trailer: raw.trailer || null,
    };
}

export function createSeerrClient({ url = DEFAULT_SEERR_URL, apiKey = '', auto4k = true, fetchImpl } = {}) {
    const base = normalizeSeerrUrl(url);
    const doFetch = fetchImpl || pageFetch;

    function headers(extra = {}) {
        const h = {
            Accept: 'application/json',
            'Accept-Language': 'fr-FR,fr;q=0.9',
            ...extra,
        };
        if (apiKey) h['X-Api-Key'] = apiKey;
        return h;
    }

    // Sans adresse (ni saisie ni donnée par la construction) : jamais de requête vers l'origine de l'appli.
    const needBase = () => { if (!base) throw new Error('Seerr : aucune adresse configurée'); };

    async function apiGet(path) {
        needBase();
        const res = await doFetch(`${base}${path}`, { headers: headers() });
        if (!res.ok) throw new Error(`Seerr HTTP ${res.status}`);
        return res.json();
    }

    async function apiPost(path, body = {}) {
        needBase();
        const res = await doFetch(`${base}${path}`, {
            method: 'POST',
            headers: headers({ 'Content-Type': 'application/json' }),
            body: JSON.stringify(body),
        });
        if (!res.ok) {
            const txt = await res.text().catch(() => '');
            throw new Error(`Erreur Seerr (${res.status}) ${txt.slice(0, 120)}`);
        }
        return res.json();
    }

    return {
        url: base,
        configured: !!apiKey,
        auto4k: !!auto4k,

        async testConnection() {
            const st = await apiGet('/api/v1/status');
            return { ok: true, version: st.version || '1.x' };
        },

        /**
         * Fetches the weekly Movies & Series digest from Seerr (in French) or falls back cleanly
         * to the curated weekly selection if Seerr is unreachable.
         */
        async getWeeklyDigest() {
            if (!apiKey) {
                return {
                    source: 'curated',
                    movies: [...CURATED_WEEKLY_DIGEST.movies],
                    series: [...CURATED_WEEKLY_DIGEST.series],
                    activeDownloads: [],
                };
            }
            try {
                const [moviesRes, tvRes, reqRes] = await Promise.all([
                    apiGet('/api/v1/discover/movies?page=1&language=fr'),
                    apiGet('/api/v1/discover/tv?page=1&language=fr'),
                    apiGet('/api/v1/request?take=20&skip=0&sort=added').catch(() => ({ results: [] })),
                ]);

                const movies = (moviesRes.results || []).slice(0, 12).map((m) => mapSeerrResult(m, 'movie'));
                const series = (tvRes.results || []).slice(0, 12).map((t) => mapSeerrResult(t, 'tv'));

                const activeDownloads = [];
                for (const r of reqRes.results || []) {
                    const m = r.media || {};
                    const dl = [
                        ...(Array.isArray(m.downloadStatus4k) ? m.downloadStatus4k : []),
                        ...(Array.isArray(m.downloadStatus) ? m.downloadStatus : []),
                    ];
                    if (dl.length > 0) {
                        const first = dl[0];
                        const size = Number(first.size) || 0;
                        const left = Number(first.sizeLeft) || 0;
                        const pct = size > 0 ? Math.max(1, Math.min(99, Math.round(((size - left) / size) * 100))) : null;
                        activeDownloads.push({
                            id: r.id,
                            tmdbId: m.tmdbId,
                            mediaType: r.type,
                            title: first.title || L('Requête #{n}', { n: r.id }),
                            percent: pct,
                            timeLeft: first.timeLeft || '',
                            is4k: !!r.is4k,
                        });
                    }
                }

                return {
                    source: 'seerr',
                    movies,
                    series,
                    activeDownloads,
                };
            } catch {
                return {
                    source: 'curated',
                    unreachable: true,
                    movies: [...CURATED_WEEKLY_DIGEST.movies],
                    series: [...CURATED_WEEKLY_DIGEST.series],
                    activeDownloads: [],
                };
            }
        },

        /**
         * Resolves the official trailer for a TMDB movie or TV series via Seerr (`/api/v1/movie/{id}?language=fr`).
         */
        async getTrailerForTmdb(mediaType, tmdbId, fallbackTitle = 'Bande-annonce') {
            if (!apiKey || !tmdbId) return null;
            try {
                const kind = mediaType === 'tv' ? 'tv' : 'movie';
                const details = await apiGet(`/api/v1/${kind}/${encodeURIComponent(tmdbId)}?language=fr`);
                const vids = details.relatedVideos || [];
                const tr =
                    vids.find((v) => v.type === 'Trailer' && v.site === 'YouTube') ||
                    vids.find((v) => v.site === 'YouTube');
                if (tr && (tr.url || tr.key)) {
                    const url = tr.url || `https://www.youtube.com/watch?v=${tr.key}`;
                    return parseTrailerUrl(url, tr.name || `${fallbackTitle} — Bande-annonce`);
                }
            } catch { /* ignore */ }
            return null;
        },

        /**
         * Sends a media request to Seerr (`POST /api/v1/request`) for the user's network drive.
         */
        async requestMedia({ mediaType = 'movie', tmdbId, is4k = auto4k, seasons = 'all' }) {
            if (!apiKey) {
                throw new Error('Configurez d’abord votre clé API Seerr dans Sources & Serveurs.');
            }
            const payload = {
                mediaType: mediaType === 'tv' ? 'tv' : 'movie',
                mediaId: Number(tmdbId),
                is4k: !!is4k,
            };
            if (payload.mediaType === 'tv') {
                payload.seasons = seasons === 'all' ? 'all' : [1];
            }
            return apiPost('/api/v1/request', payload);
        },
    };
}
