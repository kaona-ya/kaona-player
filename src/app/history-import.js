// « Historique Kaona » : lire un export d'historique sur l'appareil (Lucas, 1er
// déc. : « qu'ils puissent importer n'importe quelle statistique et que ça se
// fusionne ensemble »). Le fichier ne part jamais : seules les écoutes
// normalisées montent au compte (kaona-api, /v1/me/history/imports), qui les
// fond dans l'historique sans doublons.
//
// Formats reconnus, d'après leur contenu (le nom du fichier n'est qu'un indice) :
//   spotify        l'« historique de streaming étendu » (Streaming_History_Audio_*.json) :
//                  `ts` est l'heure de FIN, le début est ts − ms_played
//   spotify-basic  les données du compte (StreamingHistory_music_*.json) : la
//                  dernière année, à la minute près (`endTime`, UTC)
//   listenbrainz   son export (JSON, ou JSONL : une écoute par ligne), ou une
//                  page de son API
//   lastfm         un CSV d'export Last.fm (« lastfm-to-csv » : artiste, album,
//                  titre, date, sans en-tête ; ou avec `uts`/`utc_time`)
//   csv            n'importe quel CSV avec un artiste, un titre et une date
// Un .zip est ouvert (zip-read.js) et chacun de ses fichiers lu ainsi.
//
// Spotify : une lecture compte à partir de 30 s écoutées (Lucas, 2 déc.) ; les
// épisodes de podcast et les lectures en session privée sont écartés.
//
// Bornes : un fichier n'est pas lu au-delà de
// `maxFileBytes`, tous ensemble au-delà de `maxTotalBytes` une fois décompressés
// (zip-read.js compte les octets), un zip au-delà de `maxEntries` fichiers ; on
// ne garde pas plus de `maxListens` écoutes (le plafond d'un compte, kaona-api
// HISTORY_MAX_LISTENS). Les fichiers sont lus un par un, chacun oublié après
// lecture, dans un Worker (history-import-worker.js, par history-import-thread.js
// readHistoryFilesOffThread ; dans la page s'il n'y en a pas). Un nom (artiste, titre, album) est coupé à 300 caractères, une durée
// au-delà de 24 h rend l'écoute illisible, `ext` n'est gardé que s'il est
// exactement une URI de titre Spotify. Le nom des fichiers ne quitte pas
// l'appareil : le libellé d'un import est fait de ses dates (importLabel).
//
//   parseHistoryText(name, text, { room }) → { format, origin, listens, stats } | null
//   readHistoryFiles(files, limits)        → { groups: [{ origin, files, listens, stats, first, last }], skipped, tooBig, capped }
//   sendHistoryGroup({ kaona, group, … })  → { id, added, merged, known, refused, full, stopped, sent }
//   listen = { artist, title, album, startedAt (ms), msPlayed, durationMs?, ext? }

import { isZip, zipEntries, ZipLimitError, ZIP_LIMITS } from './zip-read.js';

export const SPOTIFY_MIN_MS = 30000;
export const ORIGINS = ['spotify', 'spotify-basic', 'listenbrainz', 'lastfm', 'csv'];
export const MAX_TEXT = 300;
export const MAX_PLAYED_MS = 86400000; // 24 h, comme kaona-api (listen-history.js playedMs)
export const IMPORT_LIMITS = { ...ZIP_LIMITS, maxListens: 1000000 };
/// Les bornes d'un appareil : sur Google TV (peu de mémoire), un fichier JSON ou CSV unique est refusé
/// au-delà de 64 Mo au lieu de 128 ; ailleurs, IMPORT_LIMITS.
export const TV_MAX_FILE_BYTES = 64 * 1024 * 1024;
export function deviceLimits({ tv = false } = {}) {
    return tv ? { maxFileBytes: Math.min(IMPORT_LIMITS.maxFileBytes, TV_MAX_FILE_BYTES) } : {};
}
const OLDEST = Date.UTC(2002, 0, 1);
const SPOTIFY_TRACK = /^spotify:track:[A-Za-z0-9]{22}$/;

const str = (v) => (typeof v === 'string' ? v.trim() : (typeof v === 'number' ? String(v) : ''));
/// Un texte coupé à `max` caractères, sans couper un caractère en deux (paire de substitution).
export function cut(s, max = MAX_TEXT) {
    if (s.length <= max) return s;
    let c = s.slice(0, max);
    const last = c.charCodeAt(c.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) c = c.slice(0, -1);
    return c.trimEnd();
}
/// Un nom (artiste, titre, album) : un texte, 300 caractères au plus.
const name = (v) => cut(str(v));
/// Une durée en ms : un entier de 0 à 24 h, sinon NaN (l'écoute est illisible).
const playedMs = (v) => {
    const n = Math.round(Number(v) || 0);
    return n <= MAX_PLAYED_MS ? Math.max(0, n) : NaN;
};
const emptyStats = () => ({ read: 0, kept: 0, short: 0, private: 0, notMusic: 0, invalid: 0, over: 0 });
const okTime = (ms) => Number.isFinite(ms) && ms >= OLDEST && ms <= Date.now() + 86400000;

// ----- dates -----------------------------------------------------------------

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/// Une date d'export → ms (UTC quand le fichier ne dit pas son fuseau, comme Last.fm et Spotify), ou NaN.
export function parseWhen(v) {
    const s = str(v);
    if (!s) return NaN;
    if (/^\d{9,11}$/.test(s)) return Number(s) * 1000; // secondes Unix
    if (/^\d{12,14}$/.test(s)) return Number(s); // millisecondes
    // « 01 Jan 2020 12:34 » (Last.fm), « 1 Jan 2020, 12:34 »
    let m = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
    if (m && m[2].toLowerCase() in MONTHS) return Date.UTC(+m[3], MONTHS[m[2].toLowerCase()], +m[1], +m[4], +m[5], +(m[6] || 0));
    // « 2024-01-31 12:34[:56] » sans fuseau : UTC
    m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/.exec(s);
    if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    // ISO 8601 avec fuseau
    if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(s)) return Date.parse(s);
    return NaN;
}

// ----- JSON ------------------------------------------------------------------

function spotifyExtended(rows, room) {
    const stats = emptyStats();
    const listens = [];
    for (const r of rows) {
        stats.read++;
        if (!r || typeof r !== 'object') { stats.invalid++; continue; }
        const title = name(r.master_metadata_track_name);
        const artist = name(r.master_metadata_album_artist_name);
        if (!title || !artist) { stats.notMusic++; continue; } // un podcast, une vidéo, un titre local sans nom
        if (r.incognito_mode === true) { stats.private++; continue; }
        const ms = playedMs(r.ms_played);
        // Plus de 24 h « écoutées » : pas une écoute (et son début, calculé depuis la fin, serait faux).
        if (Number.isNaN(ms)) { stats.invalid++; continue; }
        if (ms < SPOTIFY_MIN_MS) { stats.short++; continue; }
        const end = Date.parse(str(r.ts));
        const startedAt = end - ms;
        if (!okTime(startedAt)) { stats.invalid++; continue; }
        if (listens.length >= room) { stats.over++; continue; }
        const uri = str(r.spotify_track_uri);
        listens.push({ artist, title, album: name(r.master_metadata_album_album_name), startedAt, msPlayed: ms, ...(SPOTIFY_TRACK.test(uri) ? { ext: uri } : {}) });
        stats.kept++;
    }
    return { format: 'spotify', origin: 'spotify', listens, stats };
}

function spotifyBasic(rows, room) {
    const stats = emptyStats();
    const listens = [];
    for (const r of rows) {
        stats.read++;
        if (!r || typeof r !== 'object') { stats.invalid++; continue; }
        if (r.podcastName || r.episodeName) { stats.notMusic++; continue; }
        const title = name(r.trackName);
        const artist = name(r.artistName);
        if (!title || !artist) { stats.notMusic++; continue; }
        const ms = playedMs(r.msPlayed);
        if (Number.isNaN(ms)) { stats.invalid++; continue; }
        if (ms < SPOTIFY_MIN_MS) { stats.short++; continue; }
        const startedAt = parseWhen(r.endTime) - ms;
        if (!okTime(startedAt)) { stats.invalid++; continue; }
        if (listens.length >= room) { stats.over++; continue; }
        listens.push({ artist, title, album: '', startedAt, msPlayed: ms });
        stats.kept++;
    }
    return { format: 'spotify-basic', origin: 'spotify-basic', listens, stats };
}

function listenBrainz(rows, room) {
    const stats = emptyStats();
    const listens = [];
    for (const r of rows) {
        stats.read++;
        if (!r || typeof r !== 'object') { stats.invalid++; continue; }
        const m = r.track_metadata || {};
        const title = name(m.track_name);
        const artist = name(m.artist_name);
        const at = typeof r.listened_at === 'number' || /^\d+$/.test(str(r.listened_at)) ? Number(r.listened_at) * 1000 : parseWhen(r.listened_at);
        if (!title || !artist || !okTime(at)) { stats.invalid++; continue; }
        if (listens.length >= room) { stats.over++; continue; }
        const info = m.additional_info || {};
        // La durée du titre : gardée entre 1 ms et 24 h, oubliée sinon (l'écoute reste).
        const d = playedMs(info.duration_ms);
        listens.push({ artist, title, album: name(m.release_name), startedAt: at, msPlayed: 0, ...(d > 0 ? { durationMs: d } : {}) });
        stats.kept++;
    }
    return { format: 'listenbrainz', origin: 'listenbrainz', listens, stats };
}

function fromJson(data, room = Infinity) {
    let rows = data;
    if (rows && !Array.isArray(rows) && rows.payload && Array.isArray(rows.payload.listens)) rows = rows.payload.listens; // une page de l'API ListenBrainz
    if (rows && !Array.isArray(rows) && Array.isArray(rows.listens)) rows = rows.listens;
    if (!Array.isArray(rows)) return null;
    const first = rows.find((r) => r && typeof r === 'object');
    if (!first) return null;
    if ('ts' in first && ('ms_played' in first || 'master_metadata_track_name' in first)) return spotifyExtended(rows, room);
    if ('endTime' in first && 'msPlayed' in first) return 'trackName' in first || 'artistName' in first ? spotifyBasic(rows, room) : null;
    if ('listened_at' in first && 'track_metadata' in first) return listenBrainz(rows, room);
    return null;
}

// ----- CSV -------------------------------------------------------------------

/// Les lignes d'un CSV (guillemets, séparateur deviné parmi , ; et tabulation), une à une : celui qui lit
/// peut s'arrêter avant la fin sans que tout le fichier soit découpé en mémoire.
export function* csvRowIter(text) {
    const s = String(text || '').replace(/^\uFEFF/, '');
    const nl = s.indexOf('\n');
    const firstLine = s.slice(0, nl > 0 ? nl : s.length);
    const sep = [',', ';', '\t'].map((c) => [c, firstLine.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (quoted) {
            if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c;
        } else if (c === '"' && cell === '') quoted = true;
        else if (c === sep) { row.push(cell); cell = ''; }
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && s[i + 1] === '\n') i++;
            row.push(cell); cell = '';
            if (row.some((x) => x.trim())) yield row;
            row = [];
        } else cell += c;
    }
    row.push(cell);
    if (row.some((x) => x.trim())) yield row;
}

/// Toutes les lignes d'un CSV (au plus `maxRows`).
export function csvRows(text, { maxRows = Infinity } = {}) {
    const rows = [];
    if (maxRows <= 0) return rows;
    for (const r of csvRowIter(text)) {
        rows.push(r);
        if (rows.length >= maxRows) break;
    }
    return rows;
}

const HEADS = {
    artist: ['artist', 'artist name', 'artistname', 'artist_name', 'artiste', 'interprete', 'interprète'],
    title: ['track', 'title', 'track name', 'trackname', 'track_name', 'song', 'song name', 'name', 'titre'],
    album: ['album', 'album name', 'album_name', 'release', 'release_name', 'release name'],
    when: ['uts', 'date', 'time', 'timestamp', 'played at', 'played_at', 'listened at', 'listened_at', 'scrobble time', 'utc_time', 'datetime', 'date time', 'start time', 'end time', 'endtime', 'ts'],
};
const head = (cells) => {
    const low = cells.map((c) => c.trim().toLowerCase());
    const find = (names) => {
        for (const n of names) { const i = low.indexOf(n); if (i >= 0) return i; }
        return -1;
    };
    return { artist: find(HEADS.artist), title: find(HEADS.title), album: find(HEADS.album), when: find(HEADS.when), lastfm: low.includes('uts') || low.includes('utc_time') || low.some((x) => x.includes('scrobble')) };
};

function fromCsv(text, fileName, room = Infinity) {
    // Lu ligne à ligne : seules les écoutes gardées restent en mémoire, jamais toutes les lignes du fichier
    // (un CSV de 128 Mo à cellules minuscules ferait sinon des millions de tableaux).
    const it = csvRowIter(text);
    const top = it.next();
    if (top.done) return null;
    const first = top.value;
    let cols = head(first);
    let origin = cols.lastfm || /last\.?fm|scrobble/i.test(fileName) ? 'lastfm' : 'csv';
    let pending = null; // la première ligne quand elle n'est pas un en-tête
    if (cols.artist < 0 || cols.title < 0 || cols.when < 0) {
        // Sans en-tête : « lastfm-to-csv » (artiste, album, titre, date).
        if (first.length >= 4 && Number.isFinite(parseWhen(first[3]))) {
            cols = { artist: 0, album: 1, title: 2, when: 3 };
            pending = first;
            origin = 'lastfm';
        } else return null;
    }
    const stats = emptyStats();
    const listens = [];
    const one = (r) => {
        stats.read++;
        const artist = name(r[cols.artist]);
        const title = name(r[cols.title]);
        const at = parseWhen(r[cols.when]);
        if (!artist || !title || !okTime(at)) { stats.invalid++; return true; }
        // Plus de place : le reste du fichier n'est pas lu (l'import le dit, « capped »).
        if (listens.length >= room) { stats.over++; return false; }
        listens.push({ artist, title, album: cols.album >= 0 ? name(r[cols.album]) : '', startedAt: at, msPlayed: 0 });
        stats.kept++;
        return true;
    };
    if (!pending || one(pending)) for (const r of it) if (!one(r)) break;
    return { format: origin === 'lastfm' ? 'lastfm-csv' : 'csv', origin, listens, stats };
}

// ----- lecture -----------------------------------------------------------------

/// Un fichier texte → ses écoutes, ou null (pas un historique reconnu). `room` : les écoutes
/// qu'on peut encore garder ; les suivantes sont comptées dans `stats.over`, pas gardées.
export function parseHistoryText(fileName, text, { room = Infinity } = {}) {
    const s = String(text || '').replace(/^﻿/, '').trim();
    if (!s) return null;
    if (s[0] === '[' || s[0] === '{') {
        let data;
        try { data = JSON.parse(s); } catch {
            // JSONL : une écoute par ligne (l'export de ListenBrainz).
            const rows = [];
            for (const line of s.split(/\r?\n/)) {
                const l = line.trim();
                if (!l) continue;
                try { rows.push(JSON.parse(l)); } catch { return null; }
            }
            return fromJson(rows, room);
        }
        return fromJson(data, room);
    }
    return fromCsv(s, fileName, room);
}

const READABLE = /\.(json|jsonl|csv|tsv|txt)$/i;
// L'export Spotify contient aussi les vidéos : pas de la musique.
const NOT_MUSIC = /Streaming_History_Video_|StreamingHistory_podcast/i;
// Un nom de fichier montré à l'écran (jamais envoyé) : sans son dossier, pas trop long.
const shown = (n) => cut(String(n).split('/').pop(), 120);
const pause = () => new Promise((resolve) => setTimeout(resolve, 0));

async function bytesOf(file) {
    if (file && typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer());
    if (file && file.bytes instanceof Uint8Array) return file.bytes;
    return new TextEncoder().encode(String((file && file.text) || ''));
}

/// Des fichiers (File, ou { name, bytes } / { name, text }) → leurs écoutes, groupées par origine.
/// `skipped` : pas reconnus ou illisibles ; `tooBig` : pas lus, au-delà d'un plafond ;
/// `capped` : `maxListens` atteint, le reste n'est pas gardé.
export async function readHistoryFiles(files, limits = {}) {
    const lim = { ...IMPORT_LIMITS, ...limits };
    const budget = { left: lim.maxTotalBytes }; // les octets décompressés qu'on peut encore lire, tous fichiers confondus
    const groups = new Map();
    const skipped = [];
    const tooBig = [];
    const dec = new TextDecoder('utf-8');
    let kept = 0;
    let capped = false;

    // Un fichier lu : analysé tout de suite, puis oublié (jamais tous les fichiers décompressés ensemble).
    function take(fileName, bytes) {
        if (NOT_MUSIC.test(fileName)) return;
        const r = parseHistoryText(fileName, dec.decode(bytes), { room: lim.maxListens - kept });
        if (!r) { if (!/\.(txt)$/i.test(fileName)) skipped.push(shown(fileName)); return; }
        let g = groups.get(r.origin);
        if (!g) { g = { origin: r.origin, files: [], listens: [], stats: emptyStats(), first: null, last: null }; groups.set(r.origin, g); }
        g.files.push(shown(fileName));
        for (const k of Object.keys(g.stats)) g.stats[k] += r.stats[k] || 0;
        if (r.stats.over) capped = true;
        kept += r.listens.length;
        for (const l of r.listens) {
            g.listens.push(l);
            if (g.first == null || l.startedAt < g.first) g.first = l.startedAt;
            if (g.last == null || l.startedAt > g.last) g.last = l.startedAt;
        }
    }

    for (const f of files || []) {
        const fileName = String((f && f.name) || 'fichier');
        if (kept >= lim.maxListens) { capped = true; break; }
        if (budget.left <= 0) { tooBig.push(shown(fileName)); continue; }
        // La taille du fichier avant de le lire : un zip compte pour ce qu'il pèse compressé.
        const declared = Number(f && f.size);
        const cap = /\.zip$/i.test(fileName) ? lim.maxTotalBytes : lim.maxFileBytes;
        if (Number.isFinite(declared) && declared > cap) { tooBig.push(shown(fileName)); continue; }
        let bytes;
        try { bytes = await bytesOf(f); } catch { skipped.push(shown(fileName)); continue; }
        if (isZip(bytes)) {
            let entries;
            try { entries = zipEntries(bytes, { maxEntries: lim.maxEntries, maxFileBytes: lim.maxFileBytes, budget }); } catch (e) {
                (e instanceof ZipLimitError ? tooBig : skipped).push(shown(fileName));
                continue;
            }
            for (const e of entries) {
                if (!READABLE.test(e.name) || NOT_MUSIC.test(e.name)) continue;
                if (kept >= lim.maxListens) { capped = true; break; }
                let data;
                try { data = await e.read(); } catch (err) {
                    (err instanceof ZipLimitError ? tooBig : skipped).push(shown(e.name));
                    continue;
                }
                take(e.name, data);
                data = null;
                await pause(); // l'interface respire entre deux fichiers
            }
        } else {
            if (bytes.length > lim.maxFileBytes || bytes.length > budget.left) { tooBig.push(shown(fileName)); continue; }
            budget.left -= bytes.length;
            take(fileName, bytes);
            await pause();
        }
    }
    const out = [...groups.values()];
    for (const g of out) g.listens.sort((a, b) => a.startedAt - b.startedAt);
    return { groups: out.sort((a, b) => ORIGINS.indexOf(a.origin) - ORIGINS.indexOf(b.origin)), skipped, tooBig, capped };
}

/// Le libellé d'un import, gardé par le compte : ses dates (« 2014-03 → 2026-11 »), jamais le nom
/// d'un fichier (un nom d'export peut porter un pseudo). L'origine, elle, part à part.
export function importLabel(group) {
    const ym = (ms) => new Date(ms).toISOString().slice(0, 7);
    if (!group || !Number.isFinite(group.first) || !Number.isFinite(group.last)) return '';
    const a = ym(group.first);
    const b = ym(group.last);
    return a === b ? a : `${a} → ${b}`;
}

/// Attendre `ms`, ou moins si `signal` arrête tout.
function wait(ms, signal) {
    return new Promise((resolve) => {
        if (signal && signal.aborted) return resolve();
        const done = () => { clearTimeout(id); if (signal) signal.removeEventListener('abort', done); resolve(); };
        const id = setTimeout(done, ms);
        if (signal) signal.addEventListener('abort', done, { once: true });
    });
}

/// Envoie un groupe au compte : un import, puis des lots de `batch`. `onProgress({ done, total })`.
///
/// kaona-api (listen-history.js) répond :
///   - `full: true` quand le compte est plein (un million d'écoutes) : on s'arrête là, ce qui
///     suit serait refusé ; le résultat le dit (`full`) ;
///   - 429 quand un lot a été trop lourd (le compte attend une minute) ou trop de lots en une
///     heure : on attend `waitMs`, on reprend avec un lot deux fois plus petit, `retries` fois ;
///   - 409 pendant qu'une annulation tourne sur le compte : on attend `conflictWaitMs`, `retries` fois.
/// Au-delà, l'erreur part avec `partial` (ce qui est déjà gardé : relancer ne le compte pas deux fois).
/// Créer l'import n'est pas retenté (50 par jour, 500 gardés) : l'erreur porte `stage: 'start'`.
/// `onWait({ ms, status, attempt })` dit l'attente ; `signal` arrête (le résultat dit `stopped`).
export async function sendHistoryGroup({ kaona, group, label = '', batch = 1000, minBatch = 100, retries = 2, waitMs = 65000, conflictWaitMs = 15000, sleep = wait, onProgress = () => {}, onWait = () => {}, signal } = {}) {
    let imp;
    try { ({ import: imp } = await kaona.historyImportStart({ origin: group.origin, label })); } catch (e) {
        throw Object.assign(e instanceof Error ? e : new Error(String(e)), { stage: 'start' });
    }
    const total = { added: 0, merged: 0, known: 0, refused: 0 };
    const list = group.listens;
    let full = false;
    let stopped = false;
    let size = batch;
    let i = 0;
    while (i < list.length) {
        if (signal && signal.aborted) { stopped = true; break; }
        let r;
        for (let attempt = 0; ; attempt++) {
            const part = list.slice(i, i + size);
            try {
                r = await kaona.historyImportAdd(imp.id, part);
                i += part.length;
                break;
            } catch (e) {
                const busy = e && (e.status === 429 || e.status === 409);
                if (!busy || attempt >= retries) throw Object.assign(e instanceof Error ? e : new Error(String(e)), { stage: 'add', partial: { id: imp.id, ...total, full, sent: i } });
                // Un lot trop lourd pour le serveur : le suivant plus petit.
                if (e.status === 429) size = Math.max(minBatch, Math.ceil(size / 2));
                const ms = e.status === 429 ? waitMs : conflictWaitMs;
                onWait({ ms, status: e.status, attempt: attempt + 1 });
                await sleep(ms, signal);
                if (signal && signal.aborted) { stopped = true; break; }
            }
        }
        if (stopped) break;
        for (const k of Object.keys(total)) total[k] += Number(r && r[k]) || 0;
        onProgress({ done: i, total: list.length });
        // Le compte est plein : la suite serait refusée.
        if (r && r.full) { full = true; break; }
    }
    // Rien d'apporté (le même fichier, déjà importé) : l'import ne reste pas dans la liste.
    if (!total.added && !total.merged && typeof kaona.historyImportUndo === 'function') {
        try { await kaona.historyImportUndo(imp.id); return { id: null, ...total, full, stopped, sent: i }; } catch { /* il reste listé, sans effet */ }
    }
    return { id: imp.id, ...total, full, stopped, sent: i };
}
