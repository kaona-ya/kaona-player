// Filtres de recherche avancés pour Kaona Music : la seule syntaxe de règles,
// celle de la barre de recherche.
//   artist:Uppermost   artiste:"Daft Punk"
//   album: Discovery
//   year:2020          year:2010-2019   year:>=2020   year:<=2005
//   duration:<180      duree:180-360    (en secondes)
//   source:local       source:uppwind   source:soundcloud   source:spotify   source:jellyfin
//   is:liked           is:offline       is:lossless          is:hires          is:unplayed

import { fold } from './match.js';
import { t } from './i18n.js';
import { normalizeCodec, isLossless } from './track-info.js';

// Their labels in the interface's language (read at each call), and the
// icon drawn before it (icons.js, by name: no font symbol, Lucas 18 Nov.).
// One « Lossless » chip (Lucas, 18 Nov.): Hi-Res is part of it (the songs
// keep their « Hi-Res » tag); is:hires stays a rule that can be typed.
export const searchFilterChipList = () => [
    ['is:liked', t('common.liked'), 'liked'],
    ['is:offline', t('common.offline'), 'offline'],
    ['is:lossless', t('searchFilters.lossless')],
    ['source:local', t('searchFilters.local')],
    ['source:uppwind', 'Uppwind'],
    ['source:soundcloud', 'SoundCloud'],
    ['source:spotify', 'Spotify'],
];

// The rules shown under the search: the flags always, a source only when
// the user has it (local: titles on the device; the others: a linked source).
export function searchFilterChips({ kinds = [], hasLocal = false } = {}) {
    const have = new Set(kinds);
    return searchFilterChipList().filter(([token]) => {
        if (!token.startsWith('source:')) return true;
        const src = token.slice(7);
        return src === 'local' ? hasLocal : have.has(src);
    });
}

// The syntax, for the field's tooltip.
export const searchSyntaxHint = () => t('searchFilters.syntaxHint');

// Seconds (or any count): 180, 180-360, >=180, >180, <=180, <180.
function parseNumericRange(raw) {
    const s = String(raw || '').trim();
    let m = /^(\d+)\s*[-..]+\s*(\d+)$/.exec(s);
    if (m) {
        const a = Number(m[1]), b = Number(m[2]);
        return { min: Math.min(a, b), max: Math.max(a, b) };
    }
    m = /^>=\s*(\d+)$/.exec(s);
    if (m) return { min: Number(m[1]), max: Infinity };
    m = /^>\s*(\d+)$/.exec(s);
    if (m) return { min: Number(m[1]) + 1, max: Infinity };
    m = /^<=\s*(\d+)$/.exec(s);
    if (m) return { min: -Infinity, max: Number(m[1]) };
    m = /^<\s*(\d+)$/.exec(s);
    if (m) return { min: -Infinity, max: Number(m[1]) - 1 };
    m = /^(\d+)$/.exec(s);
    if (m) return { min: Number(m[1]), max: Number(m[1]) };
    return null;
}

function parseYearSpec(raw) {
    const s = String(raw || '').trim();
    let m = /^(\d{4})\s*[-..]+\s*(\d{4})$/.exec(s);
    if (m) {
        const a = Number(m[1]), b = Number(m[2]);
        return { min: Math.min(a, b), max: Math.max(a, b) };
    }
    m = /^>=\s*(\d{4})$/.exec(s);
    if (m) return { min: Number(m[1]), max: Infinity };
    m = /^>\s*(\d{4})$/.exec(s);
    if (m) return { min: Number(m[1]) + 1, max: Infinity };
    m = /^<=\s*(\d{4})$/.exec(s);
    if (m) return { min: -Infinity, max: Number(m[1]) };
    m = /^<\s*(\d{4})$/.exec(s);
    if (m) return { min: -Infinity, max: Number(m[1]) - 1 };
    m = /^(\d{4})$/.exec(s);
    if (m) {
        const y = Number(m[1]);
        return { min: y, max: y };
    }
    return null;
}

export function parseSearchQuery(rawQuery) {
    const input = String(rawQuery || '');
    const filters = {
        artists: [],
        albums: [],
        years: [],
        durations: [],
        sources: [],
        flags: new Set(),
    };
    const textParts = [];
    // Matches key:"quoted value", key:'quoted value', or key:unquoted, or regular words
    const tokenRe = /([a-zA-Zéèêàù]+):(?:"([^"]+)"|'([^']+)'|(\S+))|(\S+)/g;
    let match;
    while ((match = tokenRe.exec(input)) !== null) {
        const [, rawKey, qDouble, qSingle, unquoted, bareWord] = match;
        if (bareWord !== undefined) {
            textParts.push(bareWord);
            continue;
        }
        const key = fold(rawKey);
        const val = (qDouble ?? qSingle ?? unquoted ?? '').trim();
        if (!val) continue;

        if (key === 'artist' || key === 'artiste') {
            filters.artists.push(fold(val));
        } else if (key === 'album') {
            filters.albums.push(fold(val));
        } else if (key === 'year' || key === 'annee') {
            const yr = parseYearSpec(val);
            if (yr) filters.years.push(yr);
            else textParts.push(match[0]);
        } else if (key === 'duration' || key === 'duree') {
            const dr = parseNumericRange(val);
            if (dr) filters.durations.push(dr);
            else textParts.push(match[0]);
        } else if (key === 'source' || key === 'src') {
            filters.sources.push(fold(val));
        } else if (key === 'is') {
            const f = fold(val);
            if (f === 'liked' || f === 'favori' || f === 'favoris' || f === 'fav') filters.flags.add('liked');
            else if (f === 'offline' || f === 'telecharge' || f === 'local') filters.flags.add('offline');
            else if (f === 'lossless' || f === 'flac') filters.flags.add('lossless');
            else if (f === 'hires' || f === 'hi-res' || f === 'hd') filters.flags.add('hires');
            else if (f === 'unplayed' || f === 'jamais') filters.flags.add('unplayed');
            else textParts.push(match[0]);
        } else {
            textParts.push(match[0]);
        }
    }

    const hasFilters = Boolean(
        filters.artists.length ||
        filters.albums.length ||
        filters.years.length ||
        filters.durations.length ||
        filters.sources.length ||
        filters.flags.size
    );

    return {
        text: textParts.join(' ').trim(),
        filters,
        hasFilters,
    };
}

// Lossless by what a list of songs already says, no details asked: the flag, the codec (Jellyfin's
// MediaStreams), the container or suffix (« flac », Subsonic's suffix), a MIME type, the file's extension.
export function isLosslessTrack(track) {
    if (!track) return false;
    if (track.lossless === true) return true;
    for (const raw of [track.codec, track.suffix, track.format, track.contentType]) {
        // A container ffmpeg names as a list (« mov,mp4,m4a,… »): each name.
        for (const part of String(raw || '').split(',')) if (isLossless(normalizeCodec(part))) return true;
    }
    const probe = `${track.codec || ''} ${track.format || ''} ${track.suffix || ''} ${track.contentType || ''} ${track.path || ''} ${track.streamUrl || ''}`.toLowerCase();
    return /\b(flac|wav|alac|aiff|aif|ape|wv)\b|\.(flac|wav|alac|aiff|aif)(\?|$)/i.test(probe);
}

/// Lossless and above the CD (more than 16 bits or 48 kHz), by the catalog's fields.
export function isHiResTrack(track) {
    return isLosslessTrack(track) && ((track.bitDepth > 16) || (track.sampleRate > 48000));
}

export function trackSourceKind(track, context = {}) {
    if (!track) return '';
    if (track.source === 'local' || String(track.id || '').startsWith('local:')) return 'local';
    if (track.source === 'youtube' || String(track.id || '').startsWith('yt:')) return 'youtube';
    if (track.service) return fold(track.service);
    if (track.serverId && typeof context.serverById === 'function') {
        const srv = context.serverById(track.serverId);
        if (srv && srv.kind) return fold(srv.kind);
    }
    if (track.source) return fold(track.source);
    return '';
}

function sourceMatches(kind, wanted) {
    if (!kind || !wanted) return false;
    if (kind === wanted) return true;
    if (wanted === 'server' || wanted === 'serveur' || wanted === 'sub') {
        return kind === 'sub' || kind === 'subsonic' || kind === 'jellyfin' || kind === 'navidrome';
    }
    return false;
}

export function matchesTrackFilter(track, filters, context = {}) {
    if (!track) return false;
    if (!filters) return true;

    if (filters.artists && filters.artists.length) {
        const hay = fold(`${track.artist || ''} ${track.albumArtist || ''}`);
        if (!filters.artists.every((a) => hay.includes(a))) return false;
    }
    if (filters.albums && filters.albums.length) {
        const hay = fold(track.album || '');
        if (!filters.albums.every((a) => hay.includes(a))) return false;
    }
    if (filters.years && filters.years.length) {
        const yr = Number(track.year) || (context.albumYear ? Number(context.albumYear(track)) : 0);
        if (!yr || !filters.years.every((r) => yr >= r.min && yr <= r.max)) return false;
    }
    if (filters.durations && filters.durations.length) {
        const sec = track.durationMs ? track.durationMs / 1000 : (Number(track.duration) || 0);
        if (!sec || !filters.durations.every((r) => sec >= r.min && sec <= r.max)) return false;
    }
    if (filters.sources && filters.sources.length) {
        const kind = trackSourceKind(track, context);
        if (!filters.sources.some((s) => sourceMatches(kind, s))) return false;
    }
    if (filters.flags && filters.flags.size) {
        if (filters.flags.has('unplayed')) {
            const plays = Number(track.playCount) || (typeof context.playCount === 'function' ? Number(context.playCount(track.id)) : 0);
            if (plays > 0) return false;
        }
        if (filters.flags.has('liked')) {
            const liked = typeof context.isLiked === 'function' ? context.isLiked(track.id) : !!track.liked;
            if (!liked) return false;
        }
        if (filters.flags.has('offline')) {
            const off = track.source === 'local'
                || String(track.id || '').startsWith('local:')
                || (typeof context.isOffline === 'function' && context.isOffline(track.id));
            if (!off) return false;
        }
        if (filters.flags.has('lossless') && !isLosslessTrack(track)) {
            return false;
        }
        if (filters.flags.has('hires') && !isHiResTrack(track)) {
            return false;
        }
    }
    return true;
}

export function matchesAlbumFilter(album, filters, context = {}) {
    if (!album) return false;
    if (!filters) return true;
    if (filters.flags && filters.flags.size) {
        // Track-level flags like is:liked or is:lossless don't match album cards unless only is:offline is used
        if (filters.flags.has('liked') || filters.flags.has('lossless') || filters.flags.has('hires') || filters.flags.has('unplayed')) return false;
        // is:offline: only the albums this device can play without a network.
        if (filters.flags.has('offline') && !(typeof context.albumOffline === 'function' && context.albumOffline(album))) return false;
    }
    if (filters.durations && filters.durations.length) return false;
    if (filters.artists && filters.artists.length) {
        const hay = fold(album.artist || '');
        if (!filters.artists.every((a) => hay.includes(a))) return false;
    }
    if (filters.albums && filters.albums.length) {
        const hay = fold(album.title || '');
        if (!filters.albums.every((a) => hay.includes(a))) return false;
    }
    if (filters.years && filters.years.length) {
        const yr = Number(album.year) || 0;
        if (!yr || !filters.years.every((r) => yr >= r.min && yr <= r.max)) return false;
    }
    if (filters.sources && filters.sources.length) {
        const kind = trackSourceKind(album, context);
        if (!filters.sources.some((s) => sourceMatches(kind, s))) return false;
    }
    return true;
}

export function filterSearchResults(results, filters, context = {}) {
    const r = results || { tracks: [], albums: [], artists: [] };
    if (!filters) return r;
    const tracks = (r.tracks || []).filter((t) => matchesTrackFilter(t, filters, context));
    const albums = (r.albums || []).filter((a) => matchesAlbumFilter(a, filters, context));
    const artists = (r.artists || []).filter((ar) => {
        if (filters.flags && filters.flags.size) return false;
        if (filters.albums && filters.albums.length) return false;
        if (filters.years && filters.years.length) return false;
        if (filters.durations && filters.durations.length) return false;
        if (filters.sources && filters.sources.length) return false;
        if (filters.artists && filters.artists.length) {
            const hay = fold(ar.name || '');
            return filters.artists.every((a) => hay.includes(a));
        }
        return true;
    });
    return { tracks, albums, artists };
}

export function hasQueryToken(rawQuery, token) {
    const parts = String(rawQuery || '').trim().split(/\s+/).filter(Boolean);
    const target = token.toLowerCase();
    return parts.some((p) => p.toLowerCase() === target);
}

export function toggleQueryToken(rawQuery, token) {
    const parts = String(rawQuery || '').trim().split(/\s+/).filter(Boolean);
    const target = token.toLowerCase();
    const exists = parts.some((p) => p.toLowerCase() === target);
    const next = exists
        ? parts.filter((p) => p.toLowerCase() !== target)
        : [...parts, token];
    return next.join(' ');
}
