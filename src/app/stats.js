// Listening statistics, computed from the play log (src/db: play_log). Only
// entries that met the listen rule count. Everything here is pure: rows in,
// numbers out; the view draws them.

import { t as tr } from './i18n.js';
import { qualityFields, isHiRes } from './track-info.js';

const DAY = 86400000;
const WEEK = 7 * DAY;

// The periods, the days and the sources' names, in the interface's language
// (read at each call: they follow Réglages › Langue).
export const statsPeriods = () => [
    ['all', tr('topView.period.overall')],
    ['12m', tr('topView.period.12month')],
    ['30d', tr('topView.period.1month')],
    ['7d', tr('topView.period.7day')],
];

export const weekdayLabels = () => [
    tr('stats.weekday.mon'), tr('stats.weekday.tue'), tr('stats.weekday.wed'), tr('stats.weekday.thu'),
    tr('stats.weekday.fri'), tr('stats.weekday.sat'), tr('stats.weekday.sun'),
];

const sourceLabels = () => ({
    local: tr('stats.source.local'),
    uppwind: 'Uppwind',
    soundcloud: 'SoundCloud',
    spotify: 'Spotify',
    youtube: 'YouTube',
    jellyfin: 'Jellyfin',
    subsonic: tr('stats.source.server'),
    sub: tr('stats.source.server'),
});

function startOfWeek(ts) {
    const d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    const day = (d.getDay() + 6) % 7; // Monday first
    d.setDate(d.getDate() - day);
    return d.getTime();
}

function periodCutoff(period, now) {
    if (period === '7d') return now - 7 * DAY;
    if (period === '30d') return now - 30 * DAY;
    if (period === '12m') return now - 365 * DAY;
    return -Infinity;
}

function top(map, n, resolve) {
    return [...map.entries()]
        .map(([key, v]) => ({ key, ...v, ...resolve(key) }))
        .sort((a, b) => b.ms - a.ms || b.plays - a.plays)
        .slice(0, n);
}

function inferSourceKey(trackId, t) {
    if (t && t.service) return String(t.service).toLowerCase();
    if (t && t.source) return String(t.source).toLowerCase();
    const id = String(trackId || '');
    if (id.startsWith('local:')) return 'local';
    if (id.startsWith('yt:')) return 'youtube';
    if (id.startsWith('sub:')) return 'sub';
    // A listen read back from the Kaolu Account whose source is not on this device (portable-keys.js).
    if (id.startsWith('src:')) return 'sub';
    if (id.startsWith('uppwind:')) return 'uppwind';
    return 'local';
}

// `rows`: { trackId, startedAt, msPlayed, counted }. `track(id)` resolves a
// track ({ title, artist, album, albumKey, durationMs }) or null.
export function computeStats(rows, track, { now = Date.now(), weeks = 12, period = 'all', sourceLabel = null } = {}) {
    const allCounted = rows.filter((r) => r.counted !== false && r.counted !== 0);
    const cutoff = periodCutoff(period, now);
    const counted = cutoff > -Infinity ? allCounted.filter((r) => (r.startedAt || 0) >= cutoff) : allCounted;
    const tracks = new Map(), artists = new Map(), albums = new Map(), sourcesMap = new Map();
    const hours = new Array(24).fill(0);
    const weekdays = new Array(7).fill(0);
    const weekly = new Map();
    const thisWeek = startOfWeek(now);
    for (let i = 0; i < weeks; i++) weekly.set(thisWeek - i * WEEK, 0);
    let totalMs = 0;
    let first = Infinity;
    const SOURCE_LABELS = sourceLabels();
    const bump = (map, key, ms, extra) => {
        const e = map.get(key) || { plays: 0, ms: 0, ...extra };
        e.plays += 1; e.ms += ms;
        map.set(key, e);
    };
    for (const r of counted) {
        const ms = r.msPlayed || 0;
        totalMs += ms;
        if (r.startedAt < first) first = r.startedAt;
        const t = track(r.trackId);
        bump(tracks, r.trackId, ms, {});
        if (t) {
            bump(artists, t.artist || tr('common.unknownArtist'), ms, {});
            if (t.albumKey) bump(albums, t.albumKey, ms, { title: t.album || tr('stats.unknownAlbum'), artist: t.albumArtist || t.artist || '' });
        }
        const srcKey = inferSourceKey(r.trackId, t);
        const customLabel = typeof sourceLabel === 'function' && t ? sourceLabel(t) : '';
        const srcName = customLabel || SOURCE_LABELS[srcKey] || srcKey;
        bump(sourcesMap, srcName, ms, { key: srcKey, label: srcName });

        const dt = new Date(r.startedAt);
        hours[dt.getHours()] += ms;
        weekdays[(dt.getDay() + 6) % 7] += ms;
        const w = startOfWeek(r.startedAt);
        if (weekly.has(w)) weekly.set(w, weekly.get(w) + ms);
    }
    // The same week a year ago: what was on repeat then.
    const yearAgoStart = thisWeek - 52 * WEEK, yearAgoEnd = yearAgoStart + WEEK;
    const lastYear = new Map();
    for (const r of allCounted) if (r.startedAt >= yearAgoStart && r.startedAt < yearAgoEnd) bump(lastYear, r.trackId, r.msPlayed || 0, {});

    const resolveTrack = (id) => { const t = track(id); return t ? { title: t.title, artist: t.artist, albumKey: t.albumKey || null } : { title: tr('stats.unavailableTrack'), artist: '', albumKey: null }; };
    return {
        period,
        plays: counted.length,
        totalMs,
        since: first === Infinity ? null : first,
        topTracks: top(tracks, 10, resolveTrack),
        topArtists: top(artists, 8, (name) => ({ name })),
        topAlbums: top(albums, 8, () => ({})),
        sources: top(sourcesMap, 8, () => ({})),
        hours,
        weekdays,
        weekly: [...weekly.entries()].sort((a, b) => a[0] - b[0]).map(([start, ms]) => ({ start, ms })),
        lastYear: top(lastYear, 3, resolveTrack),
        streak: streakDays(allCounted, now),
        bestStreak: bestStreakDays(allCounted),
    };
}

/// The settings' short report (Lucas, 3 Nov.): the listens since `since`,
/// the share of lossless and of Hi-Res in that time (of the songs whose file
/// is known: `known` says if any is), the sources by time. `track(id)` as in
/// computeStats. Pure: rows in, numbers out.
export function listeningReport(rows, track, { since = 0, now = Date.now(), sourceLabel = null } = {}) {
    const SOURCE_LABELS = sourceLabels();
    let plays = 0, ms = 0, knownMs = 0, losslessMs = 0, hiresMs = 0;
    const sources = new Map();
    for (const r of rows) {
        if (r.counted === false || r.counted === 0) continue;
        const at = r.startedAt || 0;
        if (at < since || at > now) continue;
        const d = r.msPlayed || 0;
        plays += 1; ms += d;
        const t = track(r.trackId);
        const qf = t ? qualityFields(t) : {};
        if (qf.lossless === true || qf.lossless === false) {
            knownMs += d;
            if (qf.lossless) { losslessMs += d; if (isHiRes(qf)) hiresMs += d; }
        }
        const key = inferSourceKey(r.trackId, t);
        const label = (typeof sourceLabel === 'function' && t ? sourceLabel(t) : '') || SOURCE_LABELS[key] || key;
        const e = sources.get(label) || { label, ms: 0, plays: 0 };
        e.ms += d; e.plays += 1; sources.set(label, e);
    }
    const pct = (x) => (knownMs ? Math.round(100 * x / knownMs) : null);
    return {
        plays, ms, known: knownMs > 0, lossless: pct(losslessMs), hires: pct(hiresMs),
        sources: [...sources.values()].sort((a, b) => b.ms - a.ms).map((s) => ({ ...s, share: ms ? Math.round(100 * s.ms / ms) : 0 })),
    };
}

// Consecutive days with at least one listen, ending today or yesterday.
function streakDays(rows, now) {
    const days = new Set(rows.map((r) => new Date(r.startedAt).toDateString()));
    let n = 0;
    const d = new Date(now);
    if (!days.has(d.toDateString())) d.setDate(d.getDate() - 1);
    while (days.has(d.toDateString())) { n += 1; d.setDate(d.getDate() - 1); }
    return n;
}

// Longest consecutive-day listening streak across the log.
export function bestStreakDays(rows) {
    if (!rows || !rows.length) return 0;
    const daySet = new Set();
    for (const r of rows) {
        if (!r || !r.startedAt) continue;
        const d = new Date(r.startedAt);
        d.setHours(12, 0, 0, 0);
        daySet.add(Math.round(d.getTime() / DAY));
    }
    const sorted = [...daySet].sort((a, b) => a - b);
    if (!sorted.length) return 0;
    let best = 1;
    let cur = 1;
    for (let i = 1; i < sorted.length; i++) {
        if (sorted[i] === sorted[i - 1] + 1) {
            cur += 1;
            if (cur > best) best = cur;
        } else {
            cur = 1;
        }
    }
    return best;
}

export function fmtHours(ms) {
    const h = ms / 3600000;
    if (h < 1) return tr('stats.minutes', { n: Math.round(ms / 60000) });
    return h < 10 ? tr('stats.hoursDecimal', { h }) : tr('stats.hours', { n: Math.round(h) });
}
