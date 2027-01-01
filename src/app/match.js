// Finding "the same song" in another source. Pure functions, no DOM and no
// I/O: the library hands them its tracks, the YouTube client its videos, and
// scripts/check.mjs tests them on their own.
//
// Two tracks are the same song when their titles match once normalized (case,
// accents, punctuation, and the noise around a title: "feat. X", "Remastered
// 2011", "Official Video"), their artists share a name, and their durations
// agree within 5 % when both are known. "Song (Live)" and "Song (Remix)" stay
// different songs: only the words below are noise.

const NOISE = [
    'feat', 'ft', 'featuring', 'with', 'avec',
    'remaster', 'remastered', 'remasterise', 'remasterisee', 'remasterizado',
    'official', 'officiel', 'officielle', 'video', 'clip', 'audio', 'lyrics', 'lyric', 'paroles', 'visualizer', 'visualiser',
    'explicit', 'clean', 'hd', 'hq', '4k', 'mv', 'stereo', 'mono', 'single version', 'album version', 'original mix',
];
// A bracketed or dashed segment goes when it holds one of these words.
const NOISE_RE = new RegExp(`(^|\\s)(${NOISE.map((w) => w.replace(/ /g, '\\s+')).join('|')})(\\s|$)`);
// Words that make a different recording: a video titled with one of them never
// stands for a track whose title does not have it.
const VERSION_WORDS = ['live', 'remix', 'mix', 'edit', 'cover', 'karaoke', 'instrumental', 'acoustic', 'acoustique', 'demo', 'reprise',
    'nightcore', 'sped', 'slowed', 'reverb', '8d', 'extended', 'version', 'reaction', 'tutorial', 'lesson', 'piano'];
const UNKNOWN_ARTISTS = new Set(['', 'artiste inconnu', 'unknown artist', 'unknown', 'various artists', 'artistes divers', 'divers']);

/// Lower case, no accents, "&" read as "and", every other mark a space.
export function fold(s) {
    return String(s ?? '')
        .normalize('NFKD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[’'`´]/g, '')
        .replace(/&/g, ' and ')
        .replace(/\+/g, ' and ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/// The title without its noise: brackets that hold a noise word, a trailing
/// "feat. X", a " - Remastered 2011" suffix. Kept readable (accents and case
/// stay): it is also the query sent to the servers' search.
export function cleanTitle(title) {
    let s = String(title ?? '').trim();
    // (…) and […] groups that are noise.
    s = s.replace(/[([{]([^()[\]{}]*)[)\]}]/g, (all, inner) => (NOISE_RE.test(fold(inner)) ? ' ' : all));
    // " - Remastered 2011", " – Radio Edit / Live" stays.
    s = s.replace(/\s[-–—]\s([^-–—]*)$/, (all, tail) => (NOISE_RE.test(fold(tail)) ? '' : all));
    // A bare "feat. X" or "ft. X" at the end.
    s = s.replace(/\s(feat\.|ft\.|featuring)\s.*$/i, '');
    return s.replace(/\s+/g, ' ').trim();
}

const SYNONYMS = [[/\bpt\b/g, 'part'], [/\bvol\b/g, 'volume'], [/\bn\b/g, 'and']];
export function normalizeTitle(title) {
    let s = fold(cleanTitle(title));
    for (const [re, w] of SYNONYMS) s = s.replace(re, w);
    return s.replace(/^the /, '').trim();
}

/// The names of an artist field: "A feat. B", "A & B", "A, B", "A x B",
/// "A et B" are two people. Each name normalized, "The" dropped.
export function artistNames(artist) {
    const raw = String(artist ?? '');
    const parts = raw
        .split(/\s*(?:,|;|\/|\s&\s|\s\+\s|\sx\s|\s×\s|\svs\.?\s|\sfeat\.?\s|\sft\.?\s|\sfeaturing\s|\swith\s|\sand\s|\set\s)\s*/i)
        .map((p) => fold(p).replace(/^the /, '').trim())
        .filter((p) => p && !UNKNOWN_ARTISTS.has(p));
    return [...new Set(parts)];
}

export const isUnknownArtist = (artist) => artistNames(artist).length === 0;

/// The guest names a title carries: "Song (feat. B)" → ['b'].
export function titleGuests(title) {
    const s = String(title ?? '');
    const m = /[([](?:feat\.?|ft\.?|featuring|with)\s+([^)\]]+)/i.exec(s) || /\s(?:feat\.|ft\.|featuring)\s+(.+)$/i.exec(s);
    return m ? artistNames(m[1]) : [];
}

/// true, false, or null when one of the durations is unknown. The tolerance
/// is 5 % of the longer one, never under 2 s (servers round to the second).
export function durationsMatch(aMs, bMs, tolerance = 0.05) {
    const a = Number(aMs) || 0;
    const b = Number(bMs) || 0;
    if (a <= 0 || b <= 0) return null;
    return Math.abs(a - b) <= Math.max(2000, tolerance * Math.max(a, b));
}

/// The key two copies of a song share: normalized title (artist apart).
export const titleKey = (t) => normalizeTitle(t && t.title);

/// How well `candidate` stands for `track`: 0 when it is another song, more
/// the surer the match. Title must be equal once normalized; artists must
/// share a name (a guest named in the title counts), unless one side has no
/// artist, then the durations must agree; known durations must agree.
export function matchScore(track, candidate) {
    if (!track || !candidate) return 0;
    const ta = normalizeTitle(track.title);
    if (!ta || ta !== normalizeTitle(candidate.title)) return 0;
    const dur = durationsMatch(track.durationMs, candidate.durationMs);
    if (dur === false) return 0;
    const a = new Set([...artistNames(track.artist), ...artistNames(track.albumArtist), ...titleGuests(track.title)]);
    const b = new Set([...artistNames(candidate.artist), ...artistNames(candidate.albumArtist), ...titleGuests(candidate.title)]);
    let score = 100;
    if (a.size && b.size) {
        const shared = [...a].filter((n) => b.has(n)).length;
        if (!shared) return 0;
        score += 30 + (shared === a.size && shared === b.size ? 10 : 0);
    } else if (dur !== true) {
        return 0; // no artist on one side: only a matching duration vouches for it
    }
    if (dur === true) {
        const rel = Math.abs(track.durationMs - candidate.durationMs) / Math.max(track.durationMs, candidate.durationMs);
        score += 20 + Math.round(10 * (1 - Math.min(1, rel / 0.05)));
    }
    return score;
}

// What an uploader writes around a song: « PREMIERE: … », « … [LABEL001] ». A bracket that says which version it is stays.
const UPLOAD_PREFIX_RE = /^\s*(?:(?:track\s+)?premi[eè]re|exclusive|free\s*(?:dl|download))\s*[:|]\s*/i;
const uploadNoise = (title) => String(title ?? '').replace(UPLOAD_PREFIX_RE, '')
    .replace(/\[([^[\]]*)\]/g, (all, inner) => (fold(inner).split(' ').some((w) => VERSION_WORDS.includes(w)) ? all : ' '))
    .replace(/\(\s*(?:free\s*(?:dl|download)|out now)\s*\)/gi, ' ')
    .replace(/\s+/g, ' ').trim();

/// What an upload's title may hold: « Label // Artist - Title » → [{ artist: 'Label // Artist', title: 'Title' }], one
/// reading for each dash (« Label - Artist - Title »). Empty without a dash.
export function uploadReadings(title) {
    const parts = uploadNoise(title).split(/\s+[-–—]\s+/).map((p) => p.trim()).filter(Boolean);
    const out = [];
    for (let i = 1; i < parts.length; i++) out.push({ artist: parts.slice(0, i).join(' / '), title: parts.slice(i).join(' - ') });
    return out;
}
export const uploadKeys = (t) => [...new Set(uploadReadings(t && t.title).map((r) => normalizeTitle(r.title)).filter(Boolean))];

/// How well an upload whose title names both the artist and the song stands for `track`; under any plain match. The
/// uploader is nobody's artist here, so everything has to agree: the song, one artist, and the length to the second or so.
export function uploadScore(track, candidate) {
    const want = normalizeTitle(track && track.title);
    if (!want || !candidate || candidate.service !== 'soundcloud') return 0;
    if (durationsMatch(track.durationMs, candidate.durationMs, 0.01) !== true) return 0;
    const names = new Set([...artistNames(track.artist), ...artistNames(track.albumArtist)]);
    return uploadReadings(candidate.title).some((r) => normalizeTitle(r.title) === want && artistNames(r.artist).some((n) => names.has(n))) ? 60 : 0;
}

/// The candidates that stand for `track`, best first, each id once, the
/// track itself and the refused ids left out. `sourceRank(c)` breaks ties
/// (a local file before a server, a server before SoundCloud). Two copies of
/// the same song in one source (an album and a compilation) count as one.
export function rankAlternatives(track, candidates, { refused = [], sourceRank = () => 0, sourceKey = (c) => c.source || '' } = {}) {
    const no = new Set([track && track.id, ...refused]);
    const seenIds = new Set();
    const seenCopies = new Set();
    const out = [];
    for (const c of candidates || []) {
        if (!c || !c.id || no.has(c.id) || seenIds.has(c.id)) continue;
        seenIds.add(c.id);
        const plain = matchScore(track, c);
        const score = plain || uploadScore(track, c);
        if (!score) continue;
        out.push({ track: c, score: score + sourceRank(c), ...(plain ? {} : { upload: true }) });
    }
    out.sort((x, y) => y.score - x.score || String(x.track.id).localeCompare(String(y.track.id)));
    return out.filter((r) => {
        const copy = `${sourceKey(r.track)}|${normalizeTitle(r.track.title)}|${artistNames(r.track.artist).join(',')}`;
        if (seenCopies.has(copy)) return false;
        seenCopies.add(copy);
        return true;
    });
}

// ----- YouTube videos ------------------------------------------------------

/// "Artist - Title (Official Video)" → { artist: 'Artist', title: 'Title …' };
/// the channel stands for the artist when the title has no dash ("Artist -
/// Topic" and "ArtistVEVO" channels).
export function parseVideoTitle(videoTitle, channel = '') {
    const t = String(videoTitle ?? '').trim();
    const ch = String(channel ?? '').replace(/\s*-\s*topic$/i, '').replace(/vevo$/i, '').replace(/\s*official$/i, '').trim();
    const m = /^(.+?)\s+[-–—|]\s+(.+)$/.exec(t);
    if (m) return { artist: m[1].trim(), title: m[2].trim(), channel: ch };
    return { artist: ch, title: t, channel: ch };
}

/// How well a video stands for `track` (0 = not this song). The title of the
/// video must hold the track's title, the artist must show in the video title
/// or in the channel, and no version word ("live", "cover"…) may appear that
/// the track does not have. Durations within 5 % add to the score; outside,
/// the video is only kept for the manual choice (`strict: false`).
export function videoScore(track, video, { strict = true } = {}) {
    if (!track || !video) return 0;
    const want = normalizeTitle(track.title);
    if (!want) return 0;
    const parsed = parseVideoTitle(video.title, video.channel);
    const got = normalizeTitle(parsed.title);
    const whole = fold(video.title);
    const titleOk = got === want || ` ${got} `.includes(` ${want} `) || ` ${whole} `.includes(` ${want} `);
    if (!titleOk) return 0;
    const trackWords = new Set(fold(track.title).split(' '));
    const videoWords = fold(cleanTitle(parsed.title)).split(' ');
    if (videoWords.some((w) => VERSION_WORDS.includes(w) && !trackWords.has(w))) return 0;
    const names = artistNames(track.artist);
    const hay = ` ${fold(video.title)} ${fold(parsed.channel)} ${fold(video.channel)} `.replace(/ the /g, ' ');
    const hayTight = hay.replace(/\s+/g, '');
    const artistOk = !names.length || names.some((n) => hay.includes(` ${n} `) || hayTight.includes(n.replace(/\s+/g, '')));
    if (!artistOk) return 0;
    let score = 100 + (got === want ? 20 : 0);
    if (/\s-\s*topic$/i.test(String(video.channel || ''))) score += 8;
    if (/official|officiel/i.test(String(video.title || '')) || /vevo$/i.test(String(video.channel || ''))) score += 5;
    const dur = durationsMatch(track.durationMs, video.durationMs);
    if (dur === true) {
        const rel = Math.abs(track.durationMs - video.durationMs) / Math.max(track.durationMs, video.durationMs);
        score += 30 + Math.round(10 * (1 - Math.min(1, rel / 0.05)));
    } else if (dur === false) {
        if (strict) return 0;
        score -= 40;
    }
    return Math.max(1, score);
}

/// Videos for `track`, best first. `strict` (the automatic choice) keeps only
/// those whose duration agrees, when both are known.
export function rankVideos(track, videos, { strict = true, refused = [] } = {}) {
    const no = new Set(refused);
    const seen = new Set();
    return (videos || [])
        .filter((v) => v && v.videoId && !no.has('yt:' + v.videoId) && !seen.has(v.videoId) && seen.add(v.videoId))
        .map((v) => ({ video: v, score: videoScore(track, v, { strict }) }))
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score);
}
