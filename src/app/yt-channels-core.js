// « Chaînes YouTube » (Lucas, 25 Nov.), the pure part: no DOM, no network, read by scripts/check-yt-channels.mjs.
// A channel's uploads come through the account (kaona-api's /v1/youtube/channel: its 300 latest with their
// lengths) or, signed out, from its public Atom feed (feeds/videos.xml, its ~15 latest); each upload's title
// « Artiste - Titre » becomes a song (uploadSong), played by name at once and replaced later by the song of his
// sources only when the artist and the title truly agree (strictMatch): a loose search found other songs.

export const FEED_URL = (id) => 'https://www.youtube.com/feeds/videos.xml?channel_id=' + encodeURIComponent(id);
export const PLAYLIST_PREFIX = 'k_yt_';
export const playlistIdOf = (channelId) => PLAYLIST_PREFIX + String(channelId || '');
export const PLAYLIST_CAP = 300;
export const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** XML/HTML entities of a feed or a page (&amp; &#39; &#x2019;). */
export function decodeEntities(s) {
    return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
        if (e[0] === '#') {
            const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
            try { return Number.isFinite(n) ? String.fromCodePoint(n) : m; } catch { return m; }
        }
        const v = ENTITIES[e.toLowerCase()];
        return v === undefined ? m : v;
    });
}

const tag = (xml, name) => {
    const m = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>').exec(xml);
    return m ? decodeEntities(m[1].replace(/^<!\[CDATA\[|\]\]>$/g, '')).trim() : '';
};

/** The feed's channel and entries, newest first: { channel: { id, name }, entries: [{ videoId, title, published, thumb }] }. */
export function parseFeed(xml) {
    const text = String(xml || '');
    const head = text.split('<entry')[0];
    const rawId = tag(head, 'yt:channelId');
    const channel = { id: rawId ? (rawId.startsWith('UC') ? rawId : 'UC' + rawId) : '', name: tag(head, 'title') };
    const entries = [];
    for (const m of text.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
        const e = m[1];
        const videoId = tag(e, 'yt:videoId');
        if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) continue;
        const published = Date.parse(tag(e, 'published')) || 0;
        entries.push({ videoId, title: tag(e, 'title'), published, thumb: 'https://i.ytimg.com/vi/' + videoId + '/hqdefault.jpg' });
    }
    entries.sort((a, b) => b.published - a.published);
    return { channel, entries };
}

/** What « Ajouter une chaîne » was given: { id } for /channel/UC…, { handle } for /@x, @x or the bare name x, else null. */
export function parseChannelInput(input) {
    const s = String(input || '').trim();
    if (!s) return null;
    let m = /(?:^|\/channel\/)(UC[A-Za-z0-9_-]{22})(?:[/?#]|$)/.exec(s);
    if (m) return { id: m[1] };
    m = /(?:^|youtube\.com\/|^\s*)@([A-Za-z0-9._·-]{3,100})(?:[/?#]|$)/i.exec(s);
    if (m) return { handle: '@' + m[1] };
    m = /^[\p{L}\p{N}_-][\p{L}\p{N}._·-]{2,29}$/u.exec(s);
    if (m && !/\.(com|be|net|org|fr|tv)$/i.test(s)) return { handle: '@' + s };
    return null;
}

// ----- An upload's title as a song -------------------------------------------------------------------------

// What a video's title adds to the song's: (Official Video), [Visualizer], (Lyrics), [Free Download]…
const NOISE = /\b(official|video|videoclip|clip|visuali[sz]er|lyrics?|lyric video|audio|music video|hd|hq|4k|free (?:download|dl)|out now|premiere|teaser|remaster(?:ed)?(?: \d{4})?|explicit|clean|full version)\b/i;
// (« (Live) », « (Demo) », « (Part 2) » are other recordings too: never the plain song.)
const VERSION = /\b(remix|rmx|edit|vip|rework|re-?work|bootleg|flip|dub|version|mix|refix|cover|acoustic|instrumental|extended|sped up|slowed|live|demo|session|part|pt|unplugged|a ?cappella|acapella|reprise|stripped|orchestral|piano)\b/i;
// A version that is the song itself: no version.
const PLAIN_VERSION = /^(original(?: mix| version)?|extended(?: mix| version)?|radio(?: edit| mix| version)?|album version|main mix|club mix)$/i;

const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');

/** A title without its feat. part: « Song (feat. X) », « Song ft. X ». */
const dropFeat = (s) => String(s || '').replace(/[([]\s*(?:feat|ft|featuring|with)\.?\s[^)\]]*[)\]]/gi, ' ').replace(/\s(?:feat|ft|featuring)\.?\s.*$/i, ' ').trim();

/**
 * A title cut in its core and its version: « Autumn (Hyungmin Remix) » → { core: 'autumn', version: 'hyungmin remix' };
 * Spotify's « Autumn - Hyungmin Remix » the same. Tags that only describe the video (Official Video, Lyrics) go;
 * « (Original Mix) » is no version.
 */
export function splitVersion(title) {
    let s = dropFeat(String(title || ''));
    const versions = [];
    s = s.replace(/[([]([^)\]]*)[)\]]/g, (m, inner) => {
        const v = inner.trim();
        if (VERSION.test(v) && !PLAIN_VERSION.test(v)) versions.push(v);
        return ' ';
    });
    // « Song - Hyungmin Remix » (Spotify), « Song - Remastered 2011 »
    const dash = /\s[-–—]\s([^-–—]+)$/.exec(s);
    if (dash) {
        const v = dash[1].trim();
        if (VERSION.test(v) || NOISE.test(v) || PLAIN_VERSION.test(v)) {
            if (VERSION.test(v) && !PLAIN_VERSION.test(v) && !NOISE.test(v)) versions.push(v);
            s = s.slice(0, dash.index);
        }
    }
    return { core: fold(s), version: fold(versions.join(' ')) };
}

/** The artists of a name: « Five Suns x Cortese », « A & B », « A, B feat. C » → ['five suns', 'cortese'] (folded). */
export function artistsOf(name) {
    return String(name || '').split(/\s*(?:,|;|\/|\s&\s|\sx\s|\s×\s|\sand\s|\svs\.?\s|\sfeat\.?\s|\sft\.?\s|\sfeaturing\s|\swith\s)\s*/i)
        .map(fold).filter(Boolean);
}

/** Why an upload is not a song ('' when it is one): a short, a DJ mix, a live set, a podcast, a full album… */
export function skipReason(rawTitle) {
    const raw = String(rawTitle || '');
    if (/#[\p{L}_][\p{L}\p{N}_]*/u.test(raw)) return 'hashtag';
    // The words are looked for without the song's own version: « (Original Mix) », « (Extended Mix) » stay songs.
    const plain = raw.replace(/[([]\s*(?:original|extended|radio|club|main|dub|vocal|instrumental)\s+mix\s*[)\]]/gi, ' ').replace(/\b(?:original|extended|radio|club|main|dub|vocal|instrumental)\s+mix\b/gi, ' ');
    const rules = [
        ['mix', /\b(?:dj[ -]?mix|mix(?:tape)?(?:\s*(?:#|vol\.?|no\.?|n°)?\s*\d+)|(?:mini|guest|continuous|live|summer|winter|spring|autumn|fall|weekly|monthly|yearly|year|essential|exclusive|deep house|house|techno)\s+mix|mix\s*(?:@|at\b|by\b|for\b|from\b|of\b|\||[-–—]|$)|^mix\b)/i],
        ['live', /\blive\s+(?:at|from)\b|\blive\s*@|\b(?:boiler room|live stream|livestream)\b/i],
        ['set', /\b(?:dj[ -]?set|live set|b2b)\b|\bset\s*(?:@|at\b|from\b|\||[-–—)\]]|$)/i],
        ['jam', /\bjams?\b/i],
        ['podcast', /\b(?:podcast|episode|ep\.\s*\d+|radio show|show\s*#?\d+)\b/i],
        ['album', /\b(?:full (?:album|ep|lp)|album (?:stream|mix)|full length)\b/i],
        ['trailer', /\b(?:trailer|teaser|behind the scenes|making of|interview|documentary|unboxing|announcement|tutorial)\b/i],
    ];
    for (const [why, re] of rules) if (re.test(plain)) return why;
    return '';
}

/** A video's title with what only the video adds taken off (for matching): tags, « | label », a « PREMIERE: » before it. */
export function cleanUploadTitle(s) {
    let t = String(s || '').replace(/\s+/g, ' ').trim();
    t = t.replace(/^\s*(?:premiere|exclusive|out now|new)\s*[:|]\s*/i, '');
    t = t.split(/\s[|｜]\s/)[0];
    t = t.replace(/[([]([^)\]]*)[)\]]/g, (m, inner) => (NOISE.test(inner) && !VERSION.test(inner) ? ' ' : m));
    return t.replace(/\s+/g, ' ').trim();
}

/**
 * An upload as a song: { artist, title } (title keeps its version, « Autumn (Hyungmin Remix) »), or { skip } when
 * it is not one (see skipReason; 'split' when no « Artiste - Titre » and no channel to name the artist).
 * An artist's own channel (Uppermost, Bonobo) titles its uploads « Titre » alone: with `channel` given, its name
 * (without « - Topic », « VEVO ») stands as the artist (Lucas, 25 Nov.); the strict match still decides. A title
 * with no letter nor digit (« ❤️ ») is never a song.
 */
export const channelArtist = (name) => String(name || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').replace(/\s*\((?:official)\)$/i, '').replace(/\s+official$/i, '').trim();
export function parseUpload(rawTitle, { channel = '' } = {}) {
    const why = skipReason(rawTitle);
    if (why) return { skip: why };
    const clean = cleanUploadTitle(rawTitle);
    const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(clean);
    if (!m) {
        const artist = channelArtist(channel);
        const title = dropFeat(clean).replace(/^["“](.+)["”]$/, '$1').trim();
        if (!fold(artist) || !fold(title)) return { skip: 'split' };
        return { artist, title, byChannel: true };
    }
    const artist = dropFeat(m[1]).replace(/\s+/g, ' ').trim();
    // A second dash is the song's own (« Song - Hyungmin Remix »): kept in the title.
    const title = m[2].replace(/^["“](.+)["”]$/, '$1').trim();
    if (!fold(artist) || !fold(title)) return { skip: 'split' };
    return { artist, title };
}

// A short (under a minute) or a long mix (over 15 min) is no song, whatever its title says.
export const SHORT_MS = 60000;
export const LONG_MS = 15 * 60000;
/** Why an upload's length makes it no song ('' when it may be one, or when its length is unknown: the feed's). */
export function durationSkip(ms) {
    const n = Number(ms) || 0;
    if (!n) return '';
    if (n < SHORT_MS) return 'short';
    if (n > LONG_MS) return 'long';
    return '';
}
/** An upload ({ title, durationMs }) as a song of `channel`: parseUpload after its length. */
export function uploadSong(entry, channel = '') {
    const why = durationSkip(entry && entry.durationMs);
    if (why) return { skip: why };
    return parseUpload(entry && entry.title, { channel });
}

/**
 * What a pass adds to a channel's playlist, given its uploads (newest first) and the channel's mark (what the
 * account keeps: { at: the newest upload handled, full: its 300 read once through the account, seen: the feed's
 * videos handled until then }): `top` the newer ones (on top), `bottom` the older ones a feed never gave (a first
 * read through the account after the feed's 15: put under), and the next mark.
 */
export function planFill(entries, mark = {}, { whole = false } = {}) {
    const at = Number(mark && mark.at) || 0;
    const full = !!(mark && mark.full);
    const list = (entries || []).filter((e) => e && e.videoId);
    let top;
    let bottom = [];
    if (full) top = list.filter((e) => e.published > at);
    else {
        const known = new Set((mark && mark.seen) || []);
        const fresh = list.filter((e) => !known.has(e.videoId));
        top = fresh.filter((e) => !at || e.published > at);
        bottom = at ? fresh.filter((e) => e.published <= at) : [];
    }
    const nextFull = full || !!whole;
    const next = { at: Math.max(at, ...list.map((e) => Number(e.published) || 0)), full: nextFull };
    if (!nextFull) next.seen = [...new Set([...list.map((e) => e.videoId), ...((mark && mark.seen) || [])])].slice(0, 40);
    return { top, bottom, mark: next };
}

/**
 * Whether a song found on his sources is the upload's: one artist in common, the same title once folded (case,
 * accents, punctuation, feat.), the same version (a remix never stands for the original, nor the original for it).
 */
export function strictMatch(candidate, want) {
    if (!candidate || !want) return false;
    const ca = artistsOf(candidate.artist);
    const wa = artistsOf(want.artist);
    if (!ca.length || !wa.length || !wa.some((a) => ca.includes(a))) return false;
    const c = splitVersion(candidate.title);
    const w = splitVersion(want.title);
    if (!c.core || !w.core || c.core !== w.core) return false;
    if (!c.version && !w.version) return true;
    if (!c.version || !w.version) return false;
    // « Hyungmin Remix » and « Hyungmin Remix » or « Hyungmin Rmx »: the same words, « rmx » as « remix ».
    const norm = (v) => v.replace(/\brmx\b/g, 'remix').replace(/\b(?:the|official)\b/g, '').replace(/\s+/g, ' ').trim();
    return norm(c.version) === norm(w.version);
}

/** The channels shown: the list's own (in its order), then those he added, each once. */
export function channelList(seed, custom) {
    const out = [];
    const seen = new Set();
    for (const c of [...(seed || []), ...(custom || [])]) {
        if (!c || !CHANNEL_ID.test(String(c.id || '')) || seen.has(c.id)) continue;
        seen.add(c.id);
        out.push({ id: c.id, name: String(c.name || c.handle || c.id), handle: c.handle || '', thumb: c.thumb || '', custom: !!c.custom });
    }
    return out;
}
