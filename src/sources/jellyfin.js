// A Jellyfin server as a source, through its own API: no Subsonic plugin
// needed. The client speaks the same small interface as the Subsonic client
// (ping, allAlbums, album, song, search, playlists, playlist, star, unstar,
// scrobble, streamUrl, coverUrl), so the library treats it like any server. Signing in gives an
// access token and a user id; like the Subsonic token they stay on the device
// and never reach the account.

import { t } from '../app/i18n.js';
import { answeredBy } from '../../player/own-host.js';
import { answering, movedError, pageFetch, presence, ANSWER_MS } from './answering.js';

export const JELLYFIN_CLIENT = 'Kaona';
export const JELLYFIN_VERSION = '0.1.0';

export function normalizeJellyfinUrl(url) {
    let u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u.replace(/\/+$/, '').replace(/\/web\/?(index\.html)?$/i, '');
}

/// Is there an Emby at this address (/emby/System/Info/Public)? Its public
/// info, or null. A Jellyfin answers there too, by compatibility: it is not one. `own`: see publicInfo.
export async function probeEmby(url, fetchImpl, { own = false } = {}) {
    const info = await publicInfo(`${normalizeJellyfinUrl(url)}/emby/System/Info/Public`, fetchImpl, own);
    return info && info.Id && !/jellyfin/i.test(String(info.ProductName || '')) ? info : null;
}

/// Is there a Jellyfin at this address? Answers its public info, or null. `own`: see publicInfo.
export async function probeJellyfin(url, fetchImpl, { own = false } = {}) {
    const info = await publicInfo(`${normalizeJellyfinUrl(url)}/System/Info/Public`, fetchImpl, own);
    return info && /jellyfin/i.test(String(info.ProductName || '')) ? info : null;
}

/// What a server says of itself without a session, or null. `own`: an address another host answers for is an error
/// that says which one (movedError), whatever that host says.
async function publicInfo(url, fetchImpl, own) {
    const doFetch = fetchImpl || pageFetch;
    let other = '';
    let info = null;
    try {
        const res = await doFetch(url, { headers: { Accept: 'application/json' } });
        other = own ? answeredBy(url, res.url) : '';
        if (!other && res.ok) info = await res.json();
    } catch { /* nobody there, or not such a server */ }
    if (other) throw movedError(other);
    return info;
}

// ----- Quick Connect -------------------------------------------------------
// A new device signs in without the password: it asks the server for a code
// (Initiate), the user approves the code from a device already signed in
// (Kaona's « Autoriser un appareil », or Jellyfin's own Quick Connect page),
// and the new device trades its secret for its own access token. The
// password is never typed on the new device, and never travels.

const clientHeader = (deviceId) => `MediaBrowser Client="${JELLYFIN_CLIENT}", Device="${JELLYFIN_CLIENT}", DeviceId="${deviceId}", Version="${JELLYFIN_VERSION}"`;

async function qcCall(fetchImpl, url, method, path, { deviceId = 'kaona', body } = {}) {
    const doFetch = fetchImpl || pageFetch;
    const res = await doFetch(`${normalizeJellyfinUrl(url)}${path}`, {
        method,
        headers: { Accept: 'application/json', Authorization: clientHeader(deviceId), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    return res;
}

/// Quick Connect on this server (Dashboard › General › Quick Connect):
/// 'on', 'off' (the server answered: turned off) or 'away' (no answer).
export async function quickConnectState(url, fetchImpl) {
    try {
        const res = await qcCall(fetchImpl, url, 'GET', '/QuickConnect/Enabled');
        if (res.status === 401 || res.status === 403) return 'off';
        if (!res.ok) return 'away';
        return (await res.json()) === true ? 'on' : 'off';
    } catch { return 'away'; }
}

/// Is Quick Connect on, on this server?
export async function quickConnectEnabled(url, fetchImpl) {
    return (await quickConnectState(url, fetchImpl)) === 'on';
}

/// Asks for a code: { code, secret }. The code is shown to the user; the
/// secret stays on this device until the code is approved.
export async function startQuickConnect({ url, deviceId, fetchImpl }) {
    let res = await qcCall(fetchImpl, url, 'POST', '/QuickConnect/Initiate', { deviceId });
    if (res.status === 404 || res.status === 405) res = await qcCall(fetchImpl, url, 'GET', '/QuickConnect/Initiate', { deviceId }); // Jellyfin 10.8
    if (res.status === 401 || res.status === 403) throw new Error(t('jellyfin.quickConnect.disabledHelp'));
    if (!res.ok) throw new Error(t('jellyfin.quickConnect.http', { status: res.status }));
    const r = await res.json();
    if (!r || !r.Secret || !r.Code) throw new Error(t('jellyfin.unexpectedReply'));
    return { code: String(r.Code), secret: r.Secret };
}

/// Has the code been approved yet?
export async function quickConnectApproved({ url, secret, deviceId, fetchImpl }) {
    const res = await qcCall(fetchImpl, url, 'GET', `/QuickConnect/Connect?secret=${encodeURIComponent(secret)}`, { deviceId });
    if (res.status === 404) throw new Error(t('jellyfin.quickConnect.expired'));
    if (!res.ok) throw new Error(t('jellyfin.quickConnect.http', { status: res.status }));
    const r = await res.json();
    return !!(r && r.Authenticated);
}

/// The approved secret traded for this device's own session.
export async function finishQuickConnect({ url, secret, deviceId, fetchImpl }) {
    const res = await qcCall(fetchImpl, url, 'POST', '/Users/AuthenticateWithQuickConnect', { deviceId, body: { Secret: secret } });
    if (!res.ok) throw new Error(t('jellyfin.quickConnect.http', { status: res.status }));
    const r = await res.json();
    if (!r || !r.AccessToken || !r.User) throw new Error(t('jellyfin.unexpectedReply'));
    return { token: r.AccessToken, userId: r.User.Id, user: r.User.Name };
}

/// A session given up (POST /Sessions/Logout): Quick Connect approved for
/// another user than the one wanted. The token is not kept anywhere.
export async function signOutJellyfin({ url, token, deviceId, fetchImpl }) {
    const doFetch = fetchImpl || pageFetch;
    try {
        const res = await doFetch(`${normalizeJellyfinUrl(url)}/Sessions/Logout`, {
            method: 'POST',
            headers: { Accept: 'application/json', Authorization: `${clientHeader(deviceId)}, Token="${token}"` },
        });
        return !!res.ok;
    } catch { return false; }
}

const ticksToSeconds = (ticks) => Math.round((Number(ticks) || 0) / 10000000);

// A spare address (`fallbackUrl`, the same server reached another way: the
// public one when the VPN is off): when the address in use does not answer at
// all (no network to it, not an HTTP error), the next one is asked, and stays
// in use until it fails in turn. `onSwitch(base)` says it changed.
// `isOwn(address)`, a promise: whether this same server answers there, asked
// without the session each time the spare is about to take over. Without it, or
// not told so, the spare is left alone.
const TRY_MS = 8000;

// What a song's audio stream holds, in the track's names (library.js normalizeSong).
function qualityOf(m) {
    if (!m) return {};
    const out = {};
    if (m.Codec) out.codec = String(m.Codec).toUpperCase();
    if (Number.isFinite(m.SampleRate) && m.SampleRate > 0) out.sampleRate = m.SampleRate;
    if (Number.isFinite(m.BitDepth) && m.BitDepth > 0) out.bitDepth = m.BitDepth;
    if (Number.isFinite(m.Channels) && m.Channels > 0) out.channels = m.Channels;
    return out;
}

// `flavor: 'emby'` : the same client for an Emby server, which Jellyfin forked
// from. Same shapes, three differences handled here: its API lives under
// /emby, the token travels as X-Emby-Token / api_key, and it has no Quick
// Connect. Its rows are of kind 'emby', kept on this device only.
export function createJellyfin({ url, fallbackUrl = '', token = '', userId = '', deviceId = 'kaona', fetchImpl, onSwitch = () => {}, isOwn = async () => false, flavor = 'jellyfin' }) {
    const emby = flavor === 'emby';
    const P = emby ? '/emby' : '';
    const KEY = emby ? 'api_key' : 'ApiKey';
    let bases = [];
    let at = 0;
    let base = '';
    const setBases = (spare) => {
        bases = [normalizeJellyfinUrl(url), spare ? normalizeJellyfinUrl(spare) : ''].filter((b, i, all) => b && all.indexOf(b) === i);
        at = 0;
        base = bases[0];
    };
    setBases(fallbackUrl);
    // With a spare, an address that hangs is given up after a few seconds.
    const quick = answering(fetchImpl, TRY_MS);
    const asking = new Map(); // spare address -> the question under way, one for all the calls that wait for it
    function own(address) {
        if (!asking.has(address)) asking.set(address, Promise.resolve().then(() => isOwn(address)).catch(() => false).finally(() => asking.delete(address)));
        return asking.get(address);
    }
    const here = presence(fetchImpl, () => [`${bases[0]}${P}/System/Info/Public`], { headers: { Accept: 'application/json' } });
    const present = async () => (await here()) || (bases.length > 1 && !!(await own(bases[1])));
    const patient = answering(fetchImpl, ANSWER_MS, { present });
    const send = (address, init) => (bases.length < 2 ? patient : quick)(address, init);
    let session = { token, userId };

    const authHeader = () => `MediaBrowser Client="${JELLYFIN_CLIENT}", Device="${JELLYFIN_CLIENT}", DeviceId="${deviceId}", Version="${JELLYFIN_VERSION}"` + (session.token ? `, Token="${session.token}"` : '');

    async function call(method, path, { query, body, itself = false } = {}) {
        const p = new URLSearchParams();
        for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
        const qs = p.toString();
        const init = {
            method,
            headers: { Accept: 'application/json', Authorization: authHeader(), ...(emby ? { 'X-Emby-Authorization': authHeader(), ...(session.token ? { 'X-Emby-Token': session.token } : {}) } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined,
        };
        let res = null;
        let lost = null;
        const from = at; // another call may switch meanwhile
        for (let k = 0; k < bases.length && !res; k++) {
            const i = (from + k) % bases.length;
            if (i > 0 && i !== at && !(await own(bases[i]))) continue;
            try {
                res = await send(`${bases[i]}${P}${path}${qs ? '?' + qs : ''}`, init);
                if (i !== at) { at = i; base = bases[i]; onSwitch(base); }
            } catch (e) { lost = e; }
        }
        if (!res) throw lost;
        // Another host answered in its place (a redirection): its refusal, its page say nothing of this server.
        const other = answeredBy(base, res.url);
        if (other && (itself || !res.ok)) throw movedError(other);
        // 401: at the sign-in, the password; anywhere else, a session the server no longer accepts.
        if (res.status === 401) throw Object.assign(new Error(t(path === '/Users/AuthenticateByName' ? 'jellyfin.login.refused' : 'jellyfin.session.expired')), { status: 401 });
        if (!res.ok) {
            // A few words of the reply (Jellyfin writes its exception's message there).
            const detail = typeof res.text === 'function' ? String(await res.text().catch(() => '')).slice(0, 300) : '';
            throw Object.assign(new Error(`Jellyfin ${path}: HTTP ${res.status}`), { status: res.status, detail });
        }
        if (res.status === 204) return null;
        const text = await res.text();
        try { return text ? JSON.parse(text) : null; } catch (e) { throw other ? movedError(other) : e; }
    }

    const items = (query) => call('GET', '/Items', { query: { userId: session.userId, ...query } });
    // One item by its id, asked as /Items?Ids=<id> rather than /Items/<id>: the
    // same answer, but a burst of them (every playlist of the library on a
    // first sync) reads to a server's rate limiting as many hits on one page,
    // not as a crawl of as many pages (some limiters count distinct paths and
    // block an address that asks for too many).
    async function item(id, fields) {
        const r = await items({ Ids: id, ...(fields ? { Fields: fields } : {}) });
        const found = r && Array.isArray(r.Items) ? r.Items.find((x) => x && String(x.Id).toLowerCase() === String(id).toLowerCase()) || r.Items[0] : null;
        if (!found) throw new Error(`Jellyfin /Items/${id}: HTTP 404`);
        return found;
    }

    const isFolderAlbum = (a) => (a.AlbumArtists || []).length > 4 && (a.ChildCount || 0) >= 30;
    const albumJson = (a) => ({
        id: a.Id,
        name: a.Name,
        artist: a.AlbumArtist || (a.AlbumArtists && a.AlbumArtists[0] && a.AlbumArtists[0].Name) || (a.Artists && a.Artists[0]) || 'Artiste inconnu',
        year: a.ProductionYear || null,
        genre: a.Genres && a.Genres[0] ? a.Genres[0] : null,
        genres: Array.isArray(a.Genres) ? a.Genres.filter(Boolean) : [],
        coverArt: a.ImageTags && a.ImageTags.Primary ? a.Id : undefined,
        coverTag: a.ImageTags && a.ImageTags.Primary ? a.ImageTags.Primary : undefined,
        songCount: a.ChildCount || 0,
        duration: ticksToSeconds(a.RunTimeTicks),
        created: a.DateCreated || null,
        // Jellyfin makes an album of every folder: one that holds a whole
        // playlist (many album artists) is a folder, named as on the disk.
        ...(isFolderAlbum(a) ? { folder: { name: String(a.Path || '').split('/').filter(Boolean).pop() || a.Name } } : {}),
    });
    // The audio stream of a song (Fields=MediaStreams): codec, sample rate,
    // bit depth, channels, bit rate in bit/s.
    const audioStream = (s) => (Array.isArray(s.MediaStreams) ? s.MediaStreams.find((m) => m && m.Type === 'Audio') : null) || null;
    const kbps = (bps) => (Number.isFinite(bps) && bps > 0 ? Math.round(bps / 1000) : null);
    const songJson = (s) => songFields(s, audioStream(s));
    const songFields = (s, audio) => ({
        id: s.Id,
        title: s.Name,
        artist: (s.Artists && s.Artists[0]) || s.AlbumArtist || 'Artiste inconnu',
        albumArtist: s.AlbumArtist || null,
        album: s.Album || null,
        albumId: s.AlbumId || null,
        track: s.IndexNumber || null,
        discNumber: s.ParentIndexNumber || null,
        year: s.ProductionYear || null,
        genre: s.Genres && s.Genres[0] ? s.Genres[0] : null,
        duration: ticksToSeconds(s.RunTimeTicks),
        // The song's own picture first: Jellyfin makes an album of a folder, so a
        // folder of singles is one "album" wearing one of their covers.
        coverArt: s.ImageTags && s.ImageTags.Primary ? s.Id : (s.AlbumId && s.AlbumPrimaryImageTag ? s.AlbumId : undefined),
        coverTag: s.ImageTags && s.ImageTags.Primary ? s.ImageTags.Primary : (s.AlbumId && s.AlbumPrimaryImageTag ? s.AlbumPrimaryImageTag : undefined),
        suffix: s.Container || null,
        // The file's own figures (MediaStreams): the quality pill and the
        // track's info sheet say « FLAC 24/96 · 2850 kbps » before a note plays.
        bitRate: kbps(s.Bitrate) || kbps(audio && audio.BitRate),
        ...qualityOf(audio),
        starred: s.UserData && s.UserData.IsFavorite ? true : undefined,
        replayGain: Number.isFinite(s.NormalizationGain) ? { trackGain: s.NormalizationGain } : undefined,
        // The server's own count and date (is:unplayed, sort « récents » of the smart playlists).
        playCount: s.UserData && s.UserData.PlayCount ? s.UserData.PlayCount : undefined,
        created: s.DateCreated || undefined,
    });
    const SONG_FIELDS = 'Genres,ProductionYear,Container,Bitrate,MediaStreams,AlbumPrimaryImageTag,ParentIndexNumber,IndexNumber';

    return {
        kind: emby ? 'emby' : 'jellyfin',
        get base() { return base; },
        get bases() { return bases.slice(); },
        /// The spare address, or none ('').
        setFallback(spare) { const was = base; setBases(spare); if (base !== was) onSwitch(base); },
        get token() { return session.token; },
        get userId() { return session.userId; },
        // The server's own id (« Écouter ensemble » checks it is kaona-api's), never that of another host its address leads to.
        async serverId() { const r = await call('GET', '/System/Info/Public', { itself: true }); return String((r && r.Id) || ''); },

        // POST /Users/AuthenticateByName: the password is used once, here.
        async authenticate(username, password) {
            const r = await call('POST', '/Users/AuthenticateByName', { body: { Username: username, Pw: password } });
            if (!r || !r.AccessToken || !r.User) throw new Error(t('jellyfin.unexpectedReply'));
            session = { token: r.AccessToken, userId: r.User.Id };
            return { token: session.token, userId: session.userId, user: r.User.Name };
        },
        // « Autoriser un appareil »: approves a Quick Connect code shown by
        // another device, for this device's user. A code approved already
        // (by another session: Jellyfin answers 400, or 500 « Request is
        // already authorized » from its InvalidOperationException) throws
        // with `already`. Any other 500 too, with `maybe` as well: outside
        // its development mode Jellyfin hides the exception's message
        // (« Error processing request. »), so that 500 is most likely the
        // same one, said quietly rather than as a failure.
        async authorizeQuickConnect(code) {
            const clean = String(code || '').replace(/\D/g, '');
            if (clean.length < 4) throw new Error(t('jellyfin.quickConnect.incomplete'));
            try {
                await call('POST', '/QuickConnect/Authorize', { query: { code: clean, userId: session.userId } });
            } catch (e) {
                if (e && e.status === 400) throw Object.assign(e, { already: true });
                if (e && e.status === 500) throw Object.assign(e, { already: true, maybe: !/already authori[sz]ed/i.test(String(e.detail || '')) });
                if (/HTTP 404/.test(e.message)) throw Object.assign(new Error(t('jellyfin.quickConnect.unknownCode')), { status: 404 });
                if (/HTTP 403/.test(e.message)) throw new Error(t('jellyfin.quickConnect.disabled'));
                throw e;
            }
            return { ok: true };
        },
        /// Is this session's user an administrator of the server (GET /Users/Me)?
        /// Null when the reply does not say (no Policy, another version, a
        /// proxy that strips fields): then the approving device asks.
        async isAdministrator() {
            const r = await call('GET', '/Users/Me');
            const v = r && r.Policy ? r.Policy.IsAdministrator : undefined;
            return typeof v === 'boolean' ? v : null;
        },
        present,
        async ping() {
            if (!session.token) throw new Error(t('jellyfin.noSession'));
            await call('GET', `/Users/${session.userId}`);
            return { status: 'ok' };
        },
        async allAlbums(pageSize = 500) {
            const all = [];
            for (let start = 0; ; start += pageSize) {
                const r = await items({ IncludeItemTypes: 'MusicAlbum', Recursive: true, SortBy: 'SortName', SortOrder: 'Ascending', Fields: 'Genres,ProductionYear,ChildCount,DateCreated,Path', Limit: pageSize, StartIndex: start });
                const page = (r && r.Items) || [];
                all.push(...page.map(albumJson));
                if (page.length < pageSize || all.length > 50000) break;
            }
            return all;
        },
        // Every song of the library, a page at a time (the smart playlists' index).
        async allSongs(pageSize = 1000) {
            const all = [];
            for (let start = 0; ; start += pageSize) {
                const r = await items({ IncludeItemTypes: 'Audio', Recursive: true, SortBy: 'SortName', SortOrder: 'Ascending', Fields: SONG_FIELDS + ',DateCreated', Limit: pageSize, StartIndex: start });
                const page = (r && r.Items) || [];
                all.push(...page.map(songJson));
                if (page.length < pageSize || all.length > 200000) break;
            }
            return all;
        },
        async album(id) {
            // A folder of thousands of songs: a page at a time.
            const pageSize = 2000;
            const [a, songs] = await Promise.all([
                item(id, 'Path,ChildCount'),
                (async () => {
                    const all = [];
                    for (let start = 0; ; start += pageSize) {
                        const r = await items({ ParentId: id, IncludeItemTypes: 'Audio', SortBy: 'ParentIndexNumber,IndexNumber,SortName', Fields: SONG_FIELDS, Limit: pageSize, StartIndex: start });
                        const page = (r && r.Items) || [];
                        all.push(...page);
                        if (page.length < pageSize || all.length > 50000) break;
                    }
                    return all;
                })(),
            ]);
            return { ...albumJson(a), song: songs.map(songJson) };
        },
        async song(id) {
            return songJson(await item(id, SONG_FIELDS));
        },
        // Several songs at once, as they are now (the downloaded ones' pictures).
        async songs(ids) {
            const r = await items({ Ids: ids.join(','), Fields: SONG_FIELDS });
            return ((r && r.Items) || []).map(songJson);
        },
        /// Who wrote, produced, mixed… the songs of an album, as the files' tags
        /// told Jellyfin (People: Composer, Lyricist, Producer, Mixer,
        /// Engineer, Arranger…, read from the tags since Jellyfin 10.9).
        /// Asked once, when the album's credits are (credits.js), not with
        /// every list of songs.
        async albumPeople(id) {
            const r = await items({ ParentId: id, IncludeItemTypes: 'Audio', SortBy: 'ParentIndexNumber,IndexNumber,SortName', Fields: 'People', Limit: 500 });
            return ((r && r.Items) || []).map((s) => ({
                title: s.Name || '',
                track: s.IndexNumber || null,
                disc: s.ParentIndexNumber || null,
                people: (Array.isArray(s.People) ? s.People : []).filter((p) => p && p.Name).map((p) => ({ name: p.Name, type: p.Type || '', role: p.Role || '' })),
            }));
        },
        /// Jellyfin's InstantMix from an item (a song, an album, a playlist):
        /// songs of the library that go with it, by artist and genre.
        async instantMix(itemId, { limit = 50 } = {}) {
            const r = await call('GET', `/Items/${encodeURIComponent(itemId)}/InstantMix`, { query: { userId: session.userId, Limit: limit, Fields: SONG_FIELDS } });
            return ((r && r.Items) || []).filter((s) => s.Type === 'Audio' || s.MediaType === 'Audio' || !s.Type).map(songJson);
        },
        async search(queryText, { albumCount = 20, songCount = 50 } = {}) {
            const term = String(queryText || '').trim();
            if (!term) return { artists: [], albums: [], songs: [] };
            const [albums, songs] = await Promise.all([
                items({ SearchTerm: term, IncludeItemTypes: 'MusicAlbum', Recursive: true, Limit: albumCount, Fields: 'Genres,ProductionYear,ChildCount' }),
                items({ SearchTerm: term, IncludeItemTypes: 'Audio', Recursive: true, Limit: songCount, Fields: SONG_FIELDS }),
            ]);
            return { artists: [], albums: ((albums && albums.Items) || []).map(albumJson), songs: ((songs && songs.Items) || []).map(songJson) };
        },
        // The user's music playlists, shaped like Subsonic's getPlaylists.
        async playlists() {
            const r = await items({ IncludeItemTypes: 'Playlist', Recursive: true, MediaTypes: 'Audio', SortBy: 'SortName', Fields: 'ChildCount,DateCreated', Limit: 500 });
            return ((r && r.Items) || []).map((p) => ({
                id: p.Id,
                name: p.Name,
                songCount: p.ChildCount || 0,
                duration: ticksToSeconds(p.RunTimeTicks),
                coverArt: p.ImageTags && p.ImageTags.Primary ? p.Id : undefined,
                coverTag: p.ImageTags && p.ImageTags.Primary ? p.ImageTags.Primary : undefined,
                created: p.DateCreated || null,
            }));
        },
        // One playlist and its songs in order, like Subsonic's getPlaylist;
        // a long one comes a page at a time (Lucas's « archive » has 6 400).
        async playlist(id) {
            const pageSize = 2000;
            const [p, items0] = await Promise.all([
                item(id).catch(() => null),
                (async () => {
                    const all = [];
                    for (let start = 0; ; start += pageSize) {
                        const r = await call('GET', `/Playlists/${id}/Items`, { query: { userId: session.userId, Fields: SONG_FIELDS + ',DateCreated', Limit: pageSize, StartIndex: start } });
                        const page = (r && r.Items) || [];
                        all.push(...page);
                        const total = r && Number.isFinite(r.TotalRecordCount) ? r.TotalRecordCount : null;
                        if (page.length < pageSize || (total !== null && all.length >= total) || all.length > 50000) break;
                    }
                    return all;
                })(),
            ]);
            const entry = items0.filter((s) => s.Type === 'Audio' || s.MediaType === 'Audio' || !s.Type).map(songJson);
            return { id, name: (p && p.Name) || 'Playlist', songCount: entry.length, coverArt: p && p.ImageTags && p.ImageTags.Primary ? id : undefined, entry };
        },
        async starred() {
            const r = await items({ IncludeItemTypes: 'Audio', Recursive: true, Filters: 'IsFavorite', Fields: SONG_FIELDS, Limit: 500 });
            return { song: ((r && r.Items) || []).map(songJson), album: [], artist: [] };
        },
        // Lucas's own playlists, edited from Kaona: renamed (Jellyfin 10.9+,
        // UpdatePlaylistDto), deleted (the account needs the right to).
        renamePlaylist: (id, name) => (emby ? Promise.reject(new Error('Emby : renommer une playlist n’est pas géré')) : call('POST', `/Playlists/${id}`, { body: { Name: name } })),
        // A new playlist of his on the server (Lucas, 22 Nov.: « créer des playlists Jellyfin, directement depuis
        // Kaona Player »), empty, private. -> its id.
        async createPlaylist(name) {
            const r = emby
                ? await call('POST', '/Playlists', { query: { Name: String(name), UserId: session.userId, MediaType: 'Audio' } })
                : await call('POST', '/Playlists', { body: { Name: String(name), UserId: session.userId, MediaType: 'Audio', IsPublic: false, Ids: [] } });
            if (!r || !r.Id) throw new Error('Jellyfin : playlist non créée');
            return r.Id;
        },
        // An artist's own photo, as the server has it (matched by MusicBrainz):
        // its address, or '' when the server has none for that exact name.
        async artistImage(name) {
            const r = await call('GET', '/Artists', { query: { userId: session.userId, searchTerm: name, Limit: 8, Fields: 'ImageTags' } });
            const fold = (x) => String(x || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
            const hit = ((r && r.Items) || []).find((a) => fold(a.Name) === fold(name) && a.ImageTags && a.ImageTags.Primary);
            return hit ? this.coverUrl(hit.Id, 400) : '';
        },
        // Every picture the server has of an artist (its photo, its backdrops),
        // for « Changer la photo » on the artist's page.
        async artistImages(name) {
            const r = await call('GET', '/Artists', { query: { userId: session.userId, searchTerm: name, Limit: 8 } });
            const fold = (x) => String(x || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
            const hit = ((r && r.Items) || []).find((a) => fold(a.Name) === fold(name));
            if (!hit) return [];
            const list = (await call('GET', `/Items/${hit.Id}/Images`)) || [];
            return list.filter((i) => ['Primary', 'Backdrop', 'Thumb'].includes(i.ImageType))
                .map((i) => `${base}${P}/Items/${hit.Id}/Images/${i.ImageType}${i.ImageIndex != null ? '/' + i.ImageIndex : ''}?maxWidth=800&quality=90`);
        },
        deletePlaylist: (id) => call('DELETE', `/Items/${id}`),
        star: (id) => call('POST', `/Users/${session.userId}/FavoriteItems/${id}`),
        unstar: (id) => call('DELETE', `/Users/${session.userId}/FavoriteItems/${id}`),
        // A listen marks the item played; Jellyfin counts it and dates it.
        scrobble: (id) => call('POST', `/Users/${session.userId}/PlayedItems/${id}`),
        // The audio element cannot send headers, so the token travels in the
        // query. `universal` serves the file as is when the browser can play
        // it and its bitrate is under the cap (kbit/s, stream-quality.js; none:
        // the original), and transcodes to mp3 otherwise. An m4a plays as is
        // only in AAC: Chromium has no ALAC; `alac` (Apple's webviews, the
        // iPhone's and the Mac's, and the iPhone's engine play it) takes a
        // lossless m4a as it is too.
        streamUrl(id, { maxBitRate = 0, alac = false } = {}) {
            const p = new URLSearchParams({
                UserId: session.userId, DeviceId: deviceId, [KEY]: session.token,
                Container: `mp3,aac,m4a|aac,m4b|aac,${alac ? 'm4a|alac,m4b|alac,' : ''}flac,wav,ogg,opus,webm,webma`,
                TranscodingContainer: 'mp3', TranscodingProtocol: 'http', AudioCodec: 'mp3',
                MaxStreamingBitrate: String(maxBitRate > 0 ? maxBitRate * 1000 : 100000000),
            });
            return `${base}${P}/Audio/${id}/universal?${p.toString()}`;
        },
        // Bit-perfect (Windows' engine): the file itself, as stored, never transcoded.
        rawUrl(id) {
            const p = new URLSearchParams({ static: 'true', [KEY]: session.token, DeviceId: deviceId });
            return `${base}${P}/Audio/${id}/stream?${p.toString()}`;
        },
        // Whether the server lets this user download (its « Allow media downloads » right).
        async canDownload() {
            const u = await call('GET', `/Users/${session.userId}`);
            return !(u && u.Policy && u.Policy.EnableContentDownloading === false);
        },
        // A title to keep on the device: the file itself, or an mp3 at the cap.
        downloadUrl(id, { maxBitRate = 0, suffix = 'mp3' } = {}) {
            if (!(maxBitRate > 0)) return { url: `${base}${P}/Items/${id}/Download?${KEY}=${encodeURIComponent(session.token)}`, ext: suffix };
            const p = new URLSearchParams({
                UserId: session.userId, DeviceId: deviceId, [KEY]: session.token,
                static: 'false', audioCodec: 'mp3', audioBitRate: String(maxBitRate * 1000),
            });
            return { url: `${base}${P}/Audio/${id}/stream.mp3?${p.toString()}`, ext: 'mp3' };
        },
        // The picture's tag (ImageTags) changes when it is replaced on the
        // server: a new address, so caches and the copies of downloaded songs
        // are renewed (library.js offlineCoverOf).
        coverUrl(id, size = 600, tag = '') {
            return id ? `${base}${P}/Items/${id}/Images/Primary?maxWidth=${size}&quality=90${tag ? '&tag=' + encodeURIComponent(tag) : ''}` : '';
        },
    };
}
