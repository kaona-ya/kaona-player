// YouTube as the last resort of the fallback, through the official APIs only:
// the YouTube Data API v3 finds the video (search.list, then videos.list for
// the durations), the official embedded player plays it (src/app/youtube-dock.js),
// visible. Nothing here downloads or reads YouTube's audio, and nothing ever
// should (CLAUDE.md).
//
// Quota: a search.list costs 100 units, a videos.list 1, and a key has 10,000
// units a day. So a search runs only when a track is played and found nowhere
// else, or when the user asks for it, and its answer is kept per song in the
// device's settings (`youtube:cache`), for 30 days.
//
// Signed in to a Kaona server that has a key, the search goes through the
// account (`remote`: kaona-api's /v1/youtube/search, a cache shared between
// accounts): no key on the device. The user's own key stays as the way out.

import { normalizeTitle, artistNames, cleanTitle } from '../app/match.js';
import { t } from '../app/i18n.js';
import { services, serviceUrl } from '../config/services.js';

export const YOUTUBE_API = 'https://www.googleapis.com/youtube/v3';
export const YOUTUBE_EMBED_ORIGIN = 'https://www.youtube-nocookie.com';
// The apps (tauri://localhost, http://tauri.localhost) have no http(s) address,
// which YouTube refuses (error 153): they frame this page of the web version,
// which frames the player and passes the messages along (public/yt-relay.js).
// The relay page's origin and address, from the build's configuration ('' when none is set up: no relay).
export const youtubeRelayOrigin = () => services().youtubeRelayOrigin;
export const youtubeRelayUrl = () => serviceUrl('youtubeRelayOrigin', '/kaona-player/yt-relay.html');
const CACHE_DAYS = 30;
const CACHE_MAX = 200; // the web build keeps its settings in localStorage: stay small

/// "PT1H2M3S" → 3723000 ms. "P0D" (a live stream) → 0.
export function parseIsoDuration(iso) {
    const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(String(iso || ''));
    if (!m) return 0;
    const [, d, h, min, s] = m;
    return Math.round((((Number(d) || 0) * 24 + (Number(h) || 0)) * 3600 + (Number(min) || 0) * 60 + (Number(s) || 0)) * 1000);
}

/// One cache entry per song: artist and title, normalized.
export const songKey = (track) => `${artistNames(track && track.artist).join(',')}|${normalizeTitle(track && track.title)}`;

/// The query sent to search.list: the first artist and the clean title.
export function searchQuery(track) {
    const artist = String((track && track.artist) || '').split(/\s*(?:,|;|&|\sfeat\.?\s|\sft\.?\s)\s*/i)[0];
    const unknown = !artistNames(artist).length;
    return [unknown ? '' : artist, cleanTitle(track && track.title)].filter(Boolean).join(' ').trim();
}

/// A video as Kaona keeps it: enough to rank it, show it and play it.
export const videoTrack = (v) => ({
    id: 'yt:' + v.videoId,
    source: 'youtube',
    videoId: v.videoId,
    title: v.title,
    artist: v.channel,
    channel: v.channel,
    durationMs: v.durationMs || 0,
    cover: v.thumb || '',
    url: 'https://www.youtube.com/watch?v=' + encodeURIComponent(v.videoId),
});

function apiError(status, body) {
    const reason = body && body.error && Array.isArray(body.error.errors) && body.error.errors[0] ? body.error.errors[0].reason : '';
    const msg = (body && body.error && body.error.message) || '';
    if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') return new Error(t('youtube.quota'));
    if (reason === 'keyInvalid' || /API key not valid/i.test(msg)) return new Error(t('youtube.keyRefused'));
    if (reason === 'accessNotConfigured') return new Error(t('youtube.notEnabled'));
    if (status === 403 && /referer|referrer|blocked/i.test(msg + reason)) return new Error(t('youtube.keyRestricted'));
    return new Error(t('youtube.error', { msg: msg || 'HTTP ' + status }));
}

/// The Data API client. `getKey()` reads the key from the settings (it is
/// never in the code nor in the repo); `cache` is { get(), set(map) } over the
/// device's settings; `now` is for the tests.
export function createYouTubeSearch({ getKey, fetchImpl, cache, remote = null, now = () => Date.now() } = {}) {
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    let memo = null; // the cache map, read once
    const inflight = new Map();

    async function readCache() {
        if (!memo) memo = (cache && (await cache.get())) || {};
        return memo;
    }
    async function writeCache() {
        const keys = Object.keys(memo);
        if (keys.length > CACHE_MAX) {
            keys.sort((a, b) => (memo[a].at || 0) - (memo[b].at || 0));
            for (const k of keys.slice(0, keys.length - CACHE_MAX)) delete memo[k];
        }
        if (cache) await cache.set(memo);
    }

    async function call(path, params) {
        const key = String((await getKey()) || '').trim();
        if (!key) throw new Error(t('youtube.noKey'));
        const url = new URL(`${YOUTUBE_API}/${path}`);
        for (const [k, v] of Object.entries({ ...params, key })) url.searchParams.set(k, String(v));
        const res = await doFetch(url.toString(), { headers: { Accept: 'application/json' } });
        let body = null;
        try { body = await res.json(); } catch { body = null; }
        if (!res.ok) throw apiError(res.status, body);
        return body || {};
    }

    /// The durations, embeddability and details of up to 50 videos (1 unit).
    async function details(ids) {
        if (!ids.length) return [];
        const r = await call('videos', { part: 'contentDetails,snippet,status', id: ids.join(','), maxResults: ids.length });
        return (r.items || []).map((it) => ({
            videoId: it.id,
            title: (it.snippet && it.snippet.title) || '',
            channel: (it.snippet && it.snippet.channelTitle) || '',
            durationMs: parseIsoDuration(it.contentDetails && it.contentDetails.duration),
            thumb: (it.snippet && it.snippet.thumbnails && (it.snippet.thumbnails.medium || it.snippet.thumbnails.default || {}).url) || '',
            embeddable: !(it.status && it.status.embeddable === false),
            live: !!(it.snippet && it.snippet.liveBroadcastContent && it.snippet.liveBroadcastContent !== 'none'),
        })).filter((v) => v.embeddable && !v.live);
    }

    /// The videos YouTube finds for `track` (music category, embeddable),
    /// from the cache when it has them. 101 units otherwise.
    async function search(track, { force = false } = {}) {
        const key = songKey(track);
        if (!key || key === '|') return [];
        const c = await readCache();
        const hit = c[key];
        if (!force && hit && now() - (hit.at || 0) < CACHE_DAYS * 86400000) return hit.videos;
        if (inflight.has(key)) return inflight.get(key);
        const p = (async () => {
            // Through the account first; the own key when the server has none.
            let fromAccount = null;
            if (remote && await remote.available().catch(() => false)) {
                try {
                    fromAccount = await remote.search(searchQuery(track), { force });
                } catch (e) {
                    if (!(e && e.status === 503) || !String((await getKey()) || '').trim()) throw e;
                }
            }
            if (fromAccount) {
                const videos = fromAccount.slice(0, 6);
                c[key] = { at: now(), q: searchQuery(track), videos };
                await writeCache();
                return videos;
            }
            const r = await call('search', {
                part: 'snippet', type: 'video', videoCategoryId: '10', videoEmbeddable: 'true',
                maxResults: 8, q: searchQuery(track), safeSearch: 'none',
            });
            const ids = (r.items || []).map((it) => it.id && it.id.videoId).filter(Boolean);
            const videos = await details(ids);
            // search.list's order is YouTube's relevance: keep it.
            videos.sort((a, b) => ids.indexOf(a.videoId) - ids.indexOf(b.videoId));
            videos.splice(6);
            c[key] = { at: now(), q: searchQuery(track), videos };
            await writeCache();
            return videos;
        })().finally(() => inflight.delete(key));
        inflight.set(key, p);
        return p;
    }

    /// A cheap check of the key: one videos.list (1 unit).
    async function testKey() {
        const r = await call('videos', { part: 'id', id: 'jNQXAC9IVRw' });
        return Array.isArray(r.items);
    }

    async function cacheSize() { return Object.keys(await readCache()).length; }
    async function clearCache() { memo = {}; if (cache) await cache.set(memo); }
    const cached = (track) => (memo && memo[songKey(track)] ? memo[songKey(track)].videos : null);
    /// Whether search(track) would answer from the cache (no unit spent); after readCache().
    const fresh = (track) => { const hit = memo && memo[songKey(track)]; return !!hit && now() - (hit.at || 0) < CACHE_DAYS * 86400000; };

    /// Where a search would go now: 'account', 'key' or 'none'.
    async function mode() {
        if (remote && await remote.available().catch(() => false)) return 'account';
        return String((await getKey()) || '').trim() ? 'key' : 'none';
    }

    return { search, details, testKey, cacheSize, clearCache, cached, fresh, readCache, mode };
}

