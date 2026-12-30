// What a live radio plays now (Lucas, 21 Nov.: « j'aimerais vraiment connaître le titre et l'artiste joué en
// direct »): the song and its artist, from the feeds each radio's own web player reads (only KEXP documents
// its API; the others can change without notice: then nothing is shown, the radio still plays).
//   - Radio France (FIP and its webradios): the live metadata its player reads, api.radiofrance.fr/livemeta/pull/<station>
//     (title, artist, album, cover, and when the song ends);
//   - NTS: the live feed of its site (the show on air: NTS gives no song);
//   - Radio Nova: the « currentTrack » of its own radios list;
//   - KEXP: its documented plays API (song, artist, album, cover);
//   - the others, and a station he added: the title the stream sends itself (Icecast's StreamTitle, read by the
//     app on a computer: radio_icy.rs);
//   - Rinse FM, Rinse France, Kool and SWU: the schedule of Rinse's site (the show on air: no song is given).
// Nothing is read from a web page. Pure but for `createLiveNow` (its fetch and invoke are given).

/** Where each station of the list says what it plays (live-radios.js ids). Anything else: its stream's title. */
export const NOW_SOURCES = {
    fip: { kind: 'radiofrance', station: 7 },
    fiprock: { kind: 'radiofrance', station: 64 },
    fipjazz: { kind: 'radiofrance', station: 65 },
    fipgroove: { kind: 'radiofrance', station: 66 },
    fipworld: { kind: 'radiofrance', station: 69 },
    fipnouveautes: { kind: 'radiofrance', station: 70 },
    fipreggae: { kind: 'radiofrance', station: 71 },
    fipelectro: { kind: 'radiofrance', station: 74 },
    fippop: { kind: 'none' }, // not in Radio France's live metadata (checked on 21 Nov. 2026)
    nts1: { kind: 'nts', channel: '1' },
    nts2: { kind: 'nts', channel: '2' },
    nova: { kind: 'nova', code: 'radio-nova' },
    kexp: { kind: 'kexp' },
    rinse: { kind: 'rinse', channel: 'uk' },
    rinsefr: { kind: 'rinse', channel: 'france' },
    kool: { kind: 'rinse', channel: 'kool' },
    swu: { kind: 'rinse', channel: 'swu' },
    // 22 Nov. 2026 (Lucas: « garde le même principe […] le titre du morceau […] ainsi que l'artwork »): the feeds
    // the radios' own players read, found then (scratchpad now-sources.md of that session). A station not here
    // keeps its stream's title.
    meuh: { kind: 'meuh', url: 'https://www.radiomeuh.com/storage/curtrack.json' },
    ...Object.fromEntries([['kiosk', 'kioskradiobxl'], ['dublab', 'dublab'], ['netil', 'netilradio'], ['raheem', 'radioraheem'], ['movement', 'movementathens'],
        ['cashmere', 'cashmereradio'], ['radio80k', 'radio80k'], ['dublabde', 'dublabde']].map(([id, s]) => [id, { kind: 'airtime', url: `https://${s}.airtime.pro/api/live-info-v2` }])),
    quantica: { kind: 'airtime', url: 'https://libretime.radioquantica.com/api/live-info-v2' },
    operator: { kind: 'airtime', url: 'https://operator.streamnerd.nl/api/live-info-v2' },
    ...Object.fromEntries([['noods', 'noods-radio'], ['worldwide', 'worldwide-fm'], ['oroko', 'oroko-radio'], ['ola', 'ola-radio']]
        .map(([id, s]) => [id, { kind: 'radiocult', url: `https://api.radiocult.fm/api/station/${s}/schedule/live` }])),
    foundation: { kind: 'radioco', url: 'https://public.radio.co/stations/s0628bdd53/status', strip: 'foundation.fm - ', reverse: true },
    refuge: { kind: 'radioco', url: 'https://public.radio.co/stations/s3699c5e49/status' },
    relativa: { kind: 'radioco', url: 'https://public.radio.co/stations/sd6131729c/status' },
    tsugi: { kind: 'radioking', url: 'https://api.radioking.io/widget/radio/tsugi-radio/track/current' },
    pinata: { kind: 'radioking', url: 'https://api.radioking.io/widget/radio/pinata-radio/track/current' },
    ...Object.fromEntries([['lautshoe', 'shoegaze'], ['lautdream', 'dreampopradio'], ['wiphop', 'wiphopbeatz'], ['flyfm', 'flyfm'], ['dopesoundz', 'radiodopesoundzfm'],
        ['lauthyperpop', 'hyperpop'], ['draingang', 'draingang'], ['bristolsound', 'thebristolsoundwebradio']].map(([id, s]) => [id, { kind: 'lautfm', url: `https://api.laut.fm/station/${s}/current_song` }])),
    rpmain: { kind: 'radioparadise', url: 'https://api.radioparadise.com/api/now_playing?chan=0' },
    rpmellow: { kind: 'radioparadise', url: 'https://api.radioparadise.com/api/now_playing?chan=1' },
    plaza: { kind: 'plaza', url: 'https://api.plaza.one/status' },
    ida: { kind: 'azuracast', url: 'https://broadcast.idaidaida.net/api/nowplaying/1' },
    reboot: { kind: 'azuracast', url: 'https://stream.reboot.fm/api/nowplaying/reboot.fm' },
    phonknation: { kind: 'azuracast', url: 'https://radio.mxnticek.eu/api/nowplaying/phonk' },
    dnbradio: { kind: 'azuracast', url: 'https://azura.drmnbss.org/api/nowplaying/dnbradio' },
    nr1dnb: { kind: 'azuracast', url: 'https://radio.listen-nr1dnb.com/api/nowplaying/nr1_dnb_radio' },
    triphopbeats: { kind: 'azuracast', url: 'https://streaming.coolmusicradio.com/api/nowplaying/cool_music' },
    isekoichill: { kind: 'azuracast', url: 'https://public.isekoi-radio.com/api/nowplaying/chill' },
    soweto: { kind: 'azuracast', url: 'https://radio.d3kani.com/api/nowplaying/soweto_underground' },
    kcrwe24: { kind: 'kcrw', url: 'https://tracklist-api.kcrw.com/Music' },
    wfmu: { kind: 'wfmu', url: 'https://wfmu.org/currentliveshows.php?json=1' },
    wfmudrum: { kind: 'wfmu', url: 'https://wfmu.org/currentliveshows.php?json=1&c=4' },
    fm4: { kind: 'orf', url: 'https://audioapi.orf.at/fm4/api/json/current/live' },
    couleur3: { kind: 'srg', url: 'https://il.srgssr.ch/integrationlayer/2.0/rts/songList/radio/byChannel/8ceb28d9b3f1dd876d1df1780f908578cbefc3d7?pageSize=1' },
    panik: { kind: 'panik', url: 'https://www.radiopanik.org/onair.json' },
    ...Object.fromEntries([['fluxfm', '7efc3ff2-4804-431f-aaa9-7d1f8a7727c7'], ['fluxchill', 'e3d6cb48-55bb-41c5-ab72-9def83aa3ca8'], ['fluxelektro', 'f23a377e-0fcb-4503-8ac2-fb08f45578db'],
        ['fluxclub', '00fc5593-857e-4672-92a5-ac289a98ec01'], ['fluxberlin', 'c7d49649-081e-4790-adda-99d8e22b19a5']].map(([id, c]) => [id, { kind: 'radiosphere', url: `https://fluxmusic.api.radiosphere.io/channels/${c}/current-track` }])),
    egofm: { kind: 'egofm', url: 'https://www.egofm.de/index.php?option=com_playhistory&task=currentall.track&format=json' },
    dlfnova: { kind: 'dlfnova', url: 'https://www.deutschlandfunknova.de/actions/dradio/playlist/onair' },
    mellotron: { kind: 'mellotron', url: 'https://api.lemellotron.com/api/widget/track/current' },
    mouv: { kind: 'radiofrance', station: 6 },
    novahiphop: { kind: 'nova', code: 'nova-hip-hop' },
    novasoul: { kind: 'nova', code: 'nova-soul' },
    novamonde: { kind: 'nova', code: 'nova-sono-mondiale' },
    novadanse: { kind: 'nova', code: 'nova-danse' },
};
export const sourceOf = (id) => NOW_SOURCES[id] || { kind: 'icy' };

const text = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 200);
const httpsUrl = (v) => (/^https:\/\/[^\s"'<>]+$/i.test(String(v || '')) ? String(v) : '');
/** What is known of a song: { title, artist, album, cover, until } (`until`: ms when it ends, 0 unknown), or null. */
const song = ({ title, artist = '', album = '', cover = '', until = 0 }) => {
    const t = text(title);
    return t ? { title: t, artist: text(artist), album: text(album), cover: httpsUrl(cover), until: Number(until) || 0 } : null;
};

/** Radio France's live metadata: the deepest level's step at its position, a song only (not a show's name). */
export function parseRadioFrance(json, nowMs = Date.now()) {
    const steps = (json && json.steps) || {};
    let cur = null;
    for (const lv of (json && json.levels) || []) {
        const items = (lv && lv.items) || [];
        const pos = lv && lv.position;
        if (Number.isInteger(pos) && pos >= 0 && pos < items.length && steps[items[pos]]) cur = steps[items[pos]];
    }
    if (!cur || cur.embedType !== 'song') return null;
    // Radio France moves to the next song late (a minute or two after the last one ended, seen on 21 Nov.):
    // a song ended a little while ago is still the one on air; long ago, it is not.
    if (Number(cur.end) && Number(cur.end) * 1000 < nowMs - 5 * 60000) return null;
    const artist = (Array.isArray(cur.highlightedArtists) && cur.highlightedArtists.length ? cur.highlightedArtists.join(', ') : '') || cur.performers || cur.authors || '';
    return song({ title: cur.title, artist, album: cur.titreAlbum || '', cover: cur.visual || '', until: Number(cur.end) ? Number(cur.end) * 1000 : 0 });
}

/** NTS's live API: the show on air on that channel (no song): its name as the title. */
export function parseNts(json, channel) {
    const ch = ((json && json.results) || []).find((r) => String(r && r.channel_name) === String(channel));
    const now = ch && ch.now;
    if (!now) return null;
    const details = (now.embeds && now.embeds.details) || {};
    const media = details.media || {};
    return song({
        title: details.name || now.broadcast_title,
        artist: '',
        cover: media.picture_medium || media.picture_large || '',
        until: Date.parse(now.end_timestamp) || 0,
    });
}

const RINSE_URL = 'https://www.rinse.fm/api/query/v1/schedule';
const RINSE_ZONES = { uk: 'Europe/London', france: 'Europe/Paris', kool: 'Europe/London', swu: 'Europe/London' };
const DAY_MIN = 1440;
/** The clock of a time zone, in minutes since 1970 as its walls show it (no zone in it). */
function wallMinutes(nowMs, timeZone) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(nowMs)).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 60000;
}
/**
 * Rinse's schedule, its four stations' shows and nothing else: { channel, start, length, title }, `start` in the
 * station's own clock (wallMinutes). An episode's day is its date, its hour the time of day of `episodeTime`, whose
 * own date and zone mean nothing.
 */
export function readRinse(json) {
    const out = [];
    for (const e of (json && Array.isArray(json.episodes) ? json.episodes : [])) {
        const day = Date.parse(String((e && e.episodeDate) || '').slice(0, 10) + 'T00:00:00Z');
        const at = /T(\d\d):(\d\d)/.exec(String((e && e.episodeTime) || ''));
        const channel = dig(e, 'channel.0.slug');
        if (!Number.isFinite(day) || !at || !RINSE_ZONES[channel]) continue;
        // « Miley Serious - 29/12/2026 - 20:00 »: the show's own name when there is one, else this without its date.
        const show = text(dig(e, 'parentShow.0.title') || String(e.title || '').replace(/\s+-\s+\d\d\/\d\d\/\d{4}.*$/, ''));
        const more = [e.artistTitle, e.displayTitle].map(text).filter(Boolean).join(' · ');
        if (!show) continue;
        // « invite FEL », « presents … » go on from the name; a title of its own is set apart.
        out.push({ channel, start: day / 60000 + Number(at[1]) * 60 + Number(at[2]), length: Number(e.episodeLength) || 0, title: !more ? show : show + (/^\p{Ll}/u.test(more) ? ' ' : ' · ') + more });
    }
    return out.sort((a, b) => a.start - b.start);
}
/** The show on air on one of Rinse's stations: the last one begun and not over; null in a hole of the schedule. */
export function rinseNow(shows, channel, nowMs = Date.now()) {
    const mine = (shows || []).filter((s) => s.channel === channel);
    const now = wallMinutes(nowMs, RINSE_ZONES[channel] || 'Europe/London');
    const next = mine.find((s) => s.start > now);
    // No length given: until the next one, a day at most.
    const endOf = (s) => (s.length ? s.start + s.length : Math.min(s.start + DAY_MIN, (mine.find((x) => x.start > s.start) || { start: s.start + 60 }).start));
    const on = mine.filter((s) => s.start <= now && now < endOf(s));
    if (!on.length) return null;
    const latest = on[on.length - 1].start;
    const cur = on.find((s) => s.start === latest);
    const end = Math.min(endOf(cur), next ? next.start : Infinity);
    return song({ title: cur.title, until: Math.floor(nowMs / 60000) * 60000 + (end - now) * 60000 });
}

/** Radio Nova's radios list: its station's current track. */
export function parseNova(json, code = 'radio-nova') {
    const r = (Array.isArray(json) ? json : []).find((x) => x && x.radio && x.radio.code === code);
    const tr = r && r.currentTrack;
    if (!tr) return null;
    return song({ title: tr.title, artist: tr.artist, cover: tr.image || tr.cover || '' });
}

/** KEXP's plays: the newest one, a song only (an air break has no song). */
export function parseKexp(json) {
    const p = json && Array.isArray(json.results) ? json.results[0] : null;
    if (!p || p.play_type === 'airbreak' || !p.song) return null;
    return song({ title: p.song, artist: p.artist, album: p.album || '', cover: p.thumbnail_uri || p.image_uri || '' });
}

// ----- 22 Nov. 2026: the other radios' feeds ---------------------------------------------------------------
const dig = (o, path) => path.split('.').reduce((v, k) => (v == null ? v : v[k]), o);
const unHtml = (s) => text(String(s == null ? '' : s).replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
const isFile = (s) => /\.(mp3|wav|flac|aiff?|m4a|ogg)$/i.test(String(s || '').trim()) || /^\s*-\s/.test(String(s || ''));
/** « Artist - Title » in one string. */
const split = (s, cover = '', until = 0) => { const n = parseIcy(s); return n ? song({ ...n, cover, until }) : null; };

/** Airtime / LibreTime (live-info-v2): the song when it has an artist and a real title, else the show on air. */
export function parseAirtime(json) {
    const cur = json && json.tracks && json.tracks.current;
    const m = (cur && cur.metadata) || {};
    const showOf = (s) => (Array.isArray(s) ? s[0] : s) || null;
    const show = showOf(json && json.shows && json.shows.current);
    const img = show && httpsUrl(show.image_path);
    if (m.artist_name && m.track_title && !isFile(m.track_title)) return song({ title: unHtml(m.track_title), artist: unHtml(m.artist_name), cover: img || '' });
    return show && show.name ? song({ title: unHtml(show.name), cover: img || '' }) : null;
}
/** Radiocult: the song of the playlist (« Live Now » is no artist), else the show. */
export function parseRadiocult(json) {
    const r = json && json.result;
    if (!r || r.status === 'offAir') return null;
    const m = r.metadata || {};
    const art = (m.artwork && (m.artwork['512x512'] || m.artwork['256x256'])) || '';
    const until = Number(m.playoutStartUnixTimestamp) && Number(m.duration) ? (Number(m.playoutStartUnixTimestamp) + Number(m.duration)) * 1000 : 0;
    if (m.title && m.artist && m.artist !== 'Live Now') return song({ title: m.title, artist: m.artist, album: m.album || '', cover: art, until });
    const c = r.content || {};
    return c.title ? song({ title: unHtml(c.title), until: Date.parse(c.endDateUtc) || 0 }) : null;
}
/** radio.co: « Artist - Title » (or a show), its cover unless it is the station's logo. */
export function parseRadioco(json, strip = '', reverse = false) {
    const tr = json && json.current_track;
    if (!tr || !tr.title) return null;
    let t = String(tr.title);
    if (strip && t.toLowerCase().startsWith(strip.toLowerCase())) t = t.slice(strip.length);
    const art = tr.artwork_url_large || tr.artwork_url || '';
    const cover = /station_logos/.test(art) ? '' : art;
    // Foundation FM writes « title - artist ».
    const m = reverse ? /^(.+?)\s+[-–—]\s+(.+)$/.exec(t) : null;
    return m ? song({ title: m[1], artist: m[2], cover }) : split(t, cover);
}
/** RadioKing: song, artist, its cover unless it is the radio's own, and its end. */
export const parseRadioking = (j) => (j && j.title ? song({ title: j.title, artist: j.artist || '', album: j.album || '', cover: j.default_cover ? '' : j.cover || '', until: Date.parse(String(j.end_at || '').replace(/\+0000$/, 'Z')) || 0 }) : null);
/** laut.fm: song and artist, its end (« 2026-11-22 11:04:20 +0100 »). */
export function parseLautfm(j) {
    if (!j || j.type !== 'song' || !j.title) return null;
    const m = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) ([+-]\d\d)(\d\d)$/.exec(String(j.ends_at || ''));
    return song({ title: j.title, artist: (j.artist && j.artist.name) || '', album: j.album || '', until: m ? Date.parse(`${m[1]}T${m[2]}${m[3]}:${m[4]}`) || 0 : 0 });
}
export const parseRadioParadise = (j, nowMs = Date.now()) => (j && j.title ? song({ title: j.title, artist: j.artist || '', album: j.album || '', cover: j.cover || j.cover_med || '', until: Number(j.time) > 0 ? nowMs + Number(j.time) * 1000 : 0 }) : null);
export function parsePlaza(j) {
    const s = j && j.song;
    if (!s || !s.title) return null;
    const until = Number(j.updated_at) && Number(s.length) ? (Number(j.updated_at) + Number(s.length) - (Number(s.position) || 0)) * 1000 : 0;
    return song({ title: s.title, artist: s.artist || '', album: s.album || '', cover: s.artwork_src || '', until });
}
export function parseAzuracast(j) {
    const np = j && j.now_playing;
    const s = np && np.song;
    if (!s || !s.title) return null;
    const until = Number(np.played_at) && Number(np.duration) ? (Number(np.played_at) + Number(np.duration)) * 1000 : 0;
    const art = s.art && !/\/generic_song|\/art\/0$/.test(s.art) ? s.art : '';
    return s.artist ? song({ title: s.title, artist: s.artist, album: s.album || '', cover: art, until }) : split(s.title, art, until);
}
export const parseMeuh = (j) => { const s = Array.isArray(j) ? j[0] : null; return s && s.titre ? song({ title: s.titre, artist: s.artist || '', album: s.album || '', cover: s.imgSrc || '' }) : null; };
export const parseKcrw = (j) => (j && j.title && j.artist ? song({ title: j.title, artist: j.artist, album: j.album || '', cover: j.albumImageLarge || j.albumImage || '' }) : null);
/** WFMU: the song, or « Artist - Title » in its title alone (Give the Drummer Radio). */
export function parseWfmu(j) {
    const s = j && j.segment;
    if (!s || !s.title_html) return j && j.program && j.program.title_html ? song({ title: unHtml(j.program.title_html) }) : null;
    return s.artist_html ? song({ title: unHtml(s.title_html), artist: unHtml(s.artist_html), album: unHtml(s.album_html), cover: s.image || '' }) : split(unHtml(s.title_html));
}
/** ORF (FM4): the song item on air now, its cover unless the station's own. */
export function parseOrf(j, nowMs = Date.now()) {
    const b = Array.isArray(j) ? j.find((x) => x && Number(x.start) <= nowMs && nowMs < Number(x.end)) || j[0] : null;
    const it = b && Array.isArray(b.items) ? b.items.filter((i) => i && i.type === 'M' && Number(i.start) <= nowMs + 30000 && nowMs < Number(i.end)).pop() : null;
    if (!it) return null;
    const path = dig(it, 'images.0.versions.0.path') || '';
    return song({ title: it.title, artist: it.interpreter || '', cover: /fm4_cover|station/i.test(path) ? '' : path, until: Number(it.end) || 0 });
}
export function parseSrg(j) {
    const s = j && Array.isArray(j.songList) ? j.songList.find((x) => x && x.isPlayingNow) : null;
    if (!s || !s.title) return null;
    const start = Date.parse(s.date) || 0;
    return song({ title: s.title, artist: dig(s, 'artist.name') || '', album: dig(s, 'cd.name') || '', until: start && Number(s.duration) ? start + Number(s.duration) : 0 });
}
export const parsePanik = (j) => { const d = j && j.data; return d && d.track_title ? song({ title: d.track_title, artist: d.track_artist || '' }) : d && d.nonstop && d.nonstop.title ? song({ title: d.nonstop.title }) : null; };
export const parseRadiosphere = (j) => { const t = j && j.trackInfo; return t && t.title ? song({ title: t.title, artist: t.artistCredits || '', cover: t.artwork || '' }) : null; };
export const parseEgofm = (j) => { const c = dig(j, 'data.tracks.egofm.current.track'); return c ? split(String(c)) : null; };
export function parseDlfNova(j) {
    const p = j && j.playlistItem;
    if (!p || !p.title || (p.type && p.type !== 'Music')) return null;
    return song({ title: p.title, artist: p.artist || '', cover: p.cover || '', until: Number(p.stoptime) ? Number(p.stoptime) * 1000 : 0 });
}
export const parseMellotron = (j) => (j && j.title ? song({ title: j.title, artist: j.artist || '', album: j.album || '', cover: j.cover && !/\/airtable\/?$/.test(j.cover) ? j.cover : '', until: Date.parse(j.end_at) || 0 }) : null);

// Titles a stream sends when it has nothing to say: not a song.
const EMPTY_ICY = /^(now playing info goes here|unknown|untitled|-|live|on air)$/i;
/** A stream's own title (« Artist - Title », sometimes a show's name alone). */
export function parseIcy(streamTitle, stationName = '') {
    let s = text(streamTitle).replace(/^[-–—\s]+|[-–—\s]+$/g, '');
    if (!s || EMPTY_ICY.test(s)) return null;
    if (stationName && s.toLowerCase() === String(stationName).toLowerCase()) return null;
    const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(s);
    // « NTS 2 - IN FOCUS: … »: the station's own name before the dash is not an artist.
    if (m && stationName && m[1].toLowerCase() === String(stationName).toLowerCase()) return song({ title: m[2] });
    return m ? song({ title: m[2], artist: m[1] }) : song({ title: s });
}

/** When to ask again: at the song's end when it is known (a little after), else every `every` ms. */
export function nextAskIn(now, nowMs = Date.now(), { every = 30000, least = 8000, most = 90000 } = {}) {
    if (now && now.until > nowMs) return Math.max(least, Math.min(most, now.until - nowMs + 3000));
    return every;
}

/**
 * The reader: `readNow(station)` asks the station's source once (null: nothing known). `fetchJson(url)` reads a
 * JSON answer (the app's fetch, which reaches any https server from a computer); `icy(url)` gives a stream's
 * StreamTitle or '' (absent: no stream titles, a phone).
 */
export function createLiveNow({ fetchJson, icy = null, nowMs = () => Date.now() } = {}) {
    const shared = new Map(); // url -> { at, p } (NTS and Nova answer for all their channels at once)
    const once = (url, ms = 10000) => {
        const k = shared.get(url);
        if (k && nowMs() - k.at < ms) return k.p;
        const p = Promise.resolve().then(() => fetchJson(url)).catch(() => null);
        shared.set(url, { at: nowMs(), p });
        if (shared.size > 40) shared.delete(shared.keys().next().value);
        return p;
    };
    // Rinse's schedule is long and holds the days to come: one reading for its four stations, kept three hours; one that
    // failed is asked again a minute later.
    let rinse = null;
    const rinseShows = () => {
        if (rinse && nowMs() - rinse.at < (rinse.empty ? 60000 : 3 * 3600000)) return rinse.p;
        const mine = { at: nowMs(), empty: false, p: null };
        mine.p = Promise.resolve().then(() => fetchJson(RINSE_URL)).catch(() => null).then((j) => { const list = readRinse(j); mine.empty = !list.length; return list; });
        rinse = mine;
        return mine.p;
    };
    async function readNow(st) {
        if (!st) return null;
        const src = st.custom ? { kind: 'icy' } : sourceOf(st.id);
        try {
            if (src.kind === 'radiofrance') return parseRadioFrance(await once(`https://api.radiofrance.fr/livemeta/pull/${src.station}`), nowMs());
            if (src.kind === 'nts') return parseNts(await once('https://www.nts.live/api/v2/live'), src.channel);
            if (src.kind === 'rinse') return rinseNow(await rinseShows(), src.channel, nowMs());
            if (src.kind === 'nova') return parseNova(await once('https://www.nova.fr/radios-data/www.nova.fr/all.json'), src.code);
            if (src.kind === 'kexp') return parseKexp(await once('https://api.kexp.org/v2/plays/?format=json&limit=1&ordering=-airdate'));
            const P = { meuh: parseMeuh, airtime: parseAirtime, radiocult: parseRadiocult, radioking: parseRadioking, lautfm: parseLautfm,
                plaza: parsePlaza, azuracast: parseAzuracast, kcrw: parseKcrw, wfmu: parseWfmu, srg: parseSrg, panik: parsePanik, radiosphere: parseRadiosphere,
                egofm: parseEgofm, dlfnova: parseDlfNova, mellotron: parseMellotron };
            if (src.kind === 'radioco') return parseRadioco(await once(src.url), src.strip || '', !!src.reverse);
            if (src.kind === 'radioparadise') return parseRadioParadise(await once(src.url), nowMs());
            if (src.kind === 'orf') return parseOrf(await once(src.url), nowMs());
            if (P[src.kind] && src.url) {
                const got = P[src.kind](await once(src.url));
                // A feed silent (an off-air schedule, an empty answer): the stream's own title then.
                if (got || typeof icy !== 'function' || !st.url) return got;
                return parseIcy(await icy(st.url), st.name);
            }
            if (src.kind === 'icy' && typeof icy === 'function' && st.url) return parseIcy(await icy(st.url), st.name);
        } catch { /* nothing known */ }
        return null;
    }
    return { readNow };
}
