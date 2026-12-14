#!/usr/bin/env node
// A fake Subsonic server to develop and test Kaona's server mode without
// Navidrome. No dependency. JSON answers, salted-token (u, t, s) or password
// (p) authentication, audio streams with ranges, covers, stars, scrobbles.
//
//   npm run mock:subsonic                    a generated demo catalogue (WAV + covers)
//   npm run mock:subsonic -- D:\Musique       a catalogue built from a folder: Artist/Album/tracks
//   options: --port 4533 --user kaona --password sesame --no-cors
//            --add "Artiste/Album/Titre[:secondes]"  (répétable) un titre de plus
//            dans le catalogue de démonstration, pour essayer le repli entre sources
//
// In Kaona: address http://127.0.0.1:4533, user kaona, password sesame.
// GET /__log returns the calls received (JSON); GET /__reset clears them, the
// stars and the breaks. GET /__break?title=Lever (or ?id=…) makes the stream
// of those songs answer 404, like a file gone from the disk: the fallback of
// Kaona then plays the same song from another source. GET /__break alone
// lists what is broken. scripts/check.mjs imports this file and runs the real client
// against it.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const API_VERSION = '1.16.1';
const AUDIO = { mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', aiff: 'audio/aiff', aif: 'audio/aiff' };
const IMAGE = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

const ext = (f) => path.extname(f).slice(1).toLowerCase();
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const idOf = (s) => md5(s).slice(0, 10);

// ----- Catalogues -----------------------------------------------------------
// A catalogue is { artists: [{ id, name, albumCount }], albums: [{ id, name,
// artist, artistId, year, genre, cover: { file, mime } | null, songs: [{ id,
// title, track, file, suffix, contentType, duration }] }].

/// Builds a catalogue from a folder: <root>/<Artist>/<Album>/<tracks>, or
/// <root>/<Artist - Album>/<tracks>, or audio files right under the root.
/// Titles come from the file names, covers from the first image of the album
/// folder. Durations are unknown (0); the player reads the real one.
export function catalogFromFolder(root) {
    const files = [];
    const walk = (dir) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else if (AUDIO[ext(e.name)]) files.push(p);
        }
    };
    walk(root);
    const byDir = new Map();
    for (const f of files.sort()) {
        const dir = path.dirname(f);
        if (!byDir.has(dir)) byDir.set(dir, []);
        byDir.get(dir).push(f);
    }
    const albums = [];
    for (const [dir, list] of byDir) {
        let album = 'Divers';
        let artist = 'Artiste inconnu';
        if (dir !== root) {
            album = path.basename(dir);
            const parent = path.dirname(dir);
            if (parent !== root) artist = path.basename(parent);
            else if (album.includes(' - ')) [artist, album] = album.split(' - ', 2).map((s) => s.trim());
        }
        const image = fs.readdirSync(dir).find((n) => IMAGE[ext(n)]);
        const albumId = idOf(path.relative(root, dir) || '.');
        albums.push({
            id: albumId, name: album, artist, artistId: idOf('artist:' + artist.toLowerCase()), year: null, genre: null,
            cover: image ? { file: path.join(dir, image), mime: IMAGE[ext(image)] } : null,
            songs: list.map((f, i) => {
                const stem = path.basename(f, path.extname(f));
                const m = /^(\d{1,3})\s*[-._]\s*(.+)$/.exec(stem);
                return { id: idOf(path.relative(root, f)), title: m ? m[2] : stem, track: m ? Number(m[1]) : i + 1, file: f, suffix: ext(f), contentType: AUDIO[ext(f)], duration: 0 };
            }),
        });
    }
    return withArtists(albums);
}

/// Writes a small demo catalogue into `dir` (sine-wave WAVs and plain-colour
/// PNG covers) and returns it. Files already there are kept.
export function demoCatalog(dir, { seconds = 45, extra = [] } = {}) {
    const spec = [
        { artist: 'Lumière Test', album: 'Aurore', year: 2024, genre: 'Ambient', color: [224, 72, 62], tracks: [['Lever', 440], ['Brume', 523], ['Zénith', 659]] },
        { artist: 'Lumière Test', album: 'Nuit', year: 2025, genre: 'Electronic', color: [46, 91, 186], tracks: [['Crépuscule', 330], ['Minuit', 392]] },
        { artist: 'Autre Artiste', album: 'Singles', year: null, genre: null, color: [46, 158, 91], tracks: [['Écho', 294]] },
    ];
    // --add "Artist/Album/Title[:seconds]": more songs, grouped by album.
    for (const line of extra) {
        const m = /^([^/]+)\/([^/]+)\/([^:]+?)(?::(\d+))?$/.exec(String(line).trim());
        if (!m) continue;
        let a = spec.find((x) => x.artist === m[1] && x.album === m[2]);
        if (!a) { a = { artist: m[1], album: m[2], year: null, genre: null, color: [120, 120, 130], tracks: [] }; spec.push(a); }
        a.tracks.push([m[3], 262 + 37 * a.tracks.length, m[4] ? Number(m[4]) : undefined]);
    }
    const albums = spec.map((a) => {
        const albumDir = path.join(dir, a.artist, a.album);
        fs.mkdirSync(albumDir, { recursive: true });
        const cover = path.join(albumDir, 'cover.png');
        if (!fs.existsSync(cover)) writeSolidPng(cover, a.color);
        return {
            id: idOf(a.artist + '/' + a.album), name: a.album, artist: a.artist, artistId: idOf('artist:' + a.artist.toLowerCase()),
            year: a.year, genre: a.genre, cover: { file: cover, mime: 'image/png' },
            songs: a.tracks.map(([title, freq, own], i) => {
                const len = own || seconds;
                const file = path.join(albumDir, `${String(i + 1).padStart(2, '0')} - ${title}${own ? ` (${own} s)` : ''}.wav`);
                if (!fs.existsSync(file)) writeSineWav(file, freq, len);
                return { id: idOf(a.album + '/' + title), title, track: i + 1, file, suffix: 'wav', contentType: 'audio/wav', duration: len };
            }),
        };
    });
    return withArtists(albums);
}

function withArtists(albums) {
    const artists = new Map();
    for (const a of albums) {
        const cur = artists.get(a.artistId) || { id: a.artistId, name: a.artist, albumCount: 0 };
        cur.albumCount += 1;
        artists.set(a.artistId, cur);
    }
    return { artists: [...artists.values()], albums };
}

function writeSineWav(file, freq, seconds, rate = 22050) {
    const n = Math.round(seconds * rate);
    const data = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 0.25 * 32767), i * 2);
    const h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
    h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
    h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
    h.write('data', 36); h.writeUInt32LE(data.length, 40);
    fs.writeFileSync(file, Buffer.concat([h, data]));
}

function writeSolidPng(file, [r, g, b], size = 300) {
    const row = Buffer.alloc(1 + size * 3);
    for (let x = 0; x < size; x++) { row[1 + x * 3] = r; row[2 + x * 3] = g; row[3 + x * 3] = b; }
    const chunk = (type, data) => {
        const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
        const body = Buffer.concat([Buffer.from(type), data]);
        const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
        return Buffer.concat([len, body, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
    fs.writeFileSync(file, Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(size).fill(row)))), chunk('IEND', Buffer.alloc(0)),
    ]));
}

// ----- Server ---------------------------------------------------------------

export function createMockServer({ catalog, user = 'kaona', password = 'sesame', cors = true, log = () => {} }) {
    const starred = new Set();
    const calls = [];
    const broken = new Set(); // song ids whose stream answers 404
    const songs = catalog.albums.flatMap((a) => a.songs.map((s) => ({ ...s, album: a })));
    const corsHeaders = cors ? { 'Access-Control-Allow-Origin': '*' } : {};

    const songJson = (s) => ({
        id: s.id, parent: s.album.id, isDir: false, title: s.title, album: s.album.name, artist: s.album.artist,
        albumId: s.album.id, artistId: s.album.artistId, track: s.track, year: s.album.year, genre: s.album.genre,
        coverArt: s.album.cover ? s.album.id : undefined, size: fs.statSync(s.file).size, contentType: s.contentType,
        suffix: s.suffix, duration: s.duration, path: `${s.album.artist}/${s.album.name}/${path.basename(s.file)}`, type: 'music',
        // OpenSubsonic's quality fields (the badge): a WAV 16/44.1 stereo, an MP3 at 320.
        bitRate: s.suffix === 'wav' ? 1411 : 320, samplingRate: 44100, bitDepth: s.suffix === 'wav' ? 16 : undefined, channelCount: 2,
        ...(starred.has(s.id) ? { starred: new Date().toISOString() } : {}),
    });
    const albumJson = (a) => ({
        id: a.id, name: a.name, artist: a.artist, artistId: a.artistId, coverArt: a.cover ? a.id : undefined,
        songCount: a.songs.length, duration: a.songs.reduce((t, s) => t + s.duration, 0), created: '2026-01-01T00:00:00Z',
        year: a.year ?? undefined, genre: a.genre ?? undefined,
    });
    const mockPlaylist = () => {
        const first = catalog.albums.map((a) => songs.find((x) => x.album === a)).filter(Boolean);
        return { id: 'pl1', name: 'Démo', owner: user, public: false, songCount: first.length, duration: first.reduce((t, s) => t + s.duration, 0), created: '2026-01-01T00:00:00Z', changed: '2026-01-01T00:00:00Z' };
    };
    const ok = (extra = {}) => ({ 'subsonic-response': { status: 'ok', version: API_VERSION, type: 'kaona-mock', serverVersion: '0.1', openSubsonic: true, ...extra } });
    const fail = (code, message) => ({ 'subsonic-response': { status: 'failed', version: API_VERSION, error: { code, message } } });

    function sendJson(res, body) {
        const data = JSON.stringify(body);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data), ...corsHeaders });
        res.end(data);
    }
    function sendFile(req, res, file, mime) {
        const size = fs.statSync(file).size;
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
        const head = { 'Content-Type': mime, 'Accept-Ranges': 'bytes', ...corsHeaders };
        if (range && (range[1] || range[2])) {
            const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
            const end = range[2] && range[1] ? Math.min(Number(range[2]), size - 1) : size - 1;
            res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
            fs.createReadStream(file, { start, end }).pipe(res);
        } else {
            res.writeHead(200, { ...head, 'Content-Length': size });
            fs.createReadStream(file).pipe(res);
        }
    }
    const authenticated = (q) => {
        if (q.u !== user) return false;
        if (q.t && q.s) return q.t === md5(password + q.s);
        if (q.p) return q.p === password || q.p === 'enc:' + Buffer.from(password).toString('hex');
        return false;
    };

    function handle(req, res) {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (req.method === 'OPTIONS') { res.writeHead(204, { ...corsHeaders, 'Access-Control-Allow-Headers': '*' }); return res.end(); }
        if (url.pathname === '/__log') return sendJson(res, calls);
        if (url.pathname === '/__reset') { calls.length = 0; starred.clear(); broken.clear(); return sendJson(res, { ok: true }); }
        if (url.pathname === '/__break') {
            const title = (url.searchParams.get('title') || '').toLowerCase();
            const id = url.searchParams.get('id') || '';
            for (const x of songs) if ((title && x.title.toLowerCase() === title) || (id && x.id === id)) broken.add(x.id);
            return sendJson(res, songs.filter((x) => broken.has(x.id)).map((x) => ({ id: x.id, title: x.title, artist: x.album.artist })));
        }
        const m = /^\/rest\/([a-zA-Z0-9]+)(?:\.view)?$/.exec(url.pathname);
        if (!m) { res.writeHead(404, corsHeaders); return res.end(); }
        const method = m[1];
        const q = Object.fromEntries(url.searchParams.entries());
        const { u, t, s, p, v, c, f, ...params } = q;
        calls.push({ method, params, client: c, version: v });
        log(method, params);
        if (!u || !(t || p)) return sendJson(res, fail(10, 'Required parameter is missing'));
        if (!authenticated(q)) return sendJson(res, fail(40, 'Wrong username or password'));

        switch (method) {
            case 'ping': return sendJson(res, ok());
            case 'getLicense': return sendJson(res, ok({ license: { valid: true } }));
            case 'getArtists': return sendJson(res, ok({ artists: { ignoredArticles: '', index: [{ name: 'A-Z', artist: catalog.artists }] } }));
            case 'getArtist': {
                const a = catalog.artists.find((x) => x.id === params.id);
                if (!a) return sendJson(res, fail(70, 'Artist not found'));
                return sendJson(res, ok({ artist: { ...a, album: catalog.albums.filter((x) => x.artistId === a.id).map(albumJson) } }));
            }
            case 'getAlbumList2': {
                const offset = Number(params.offset || 0);
                const size = Math.min(Number(params.size || 10), 500);
                return sendJson(res, ok({ albumList2: { album: catalog.albums.slice(offset, offset + size).map(albumJson) } }));
            }
            case 'getAlbum': {
                const a = catalog.albums.find((x) => x.id === params.id);
                if (!a) return sendJson(res, fail(70, 'Album not found'));
                return sendJson(res, ok({ album: { ...albumJson(a), song: songs.filter((x) => x.album === a).map(songJson) } }));
            }
            case 'getSong': {
                const x = songs.find((y) => y.id === params.id);
                return sendJson(res, x ? ok({ song: songJson(x) }) : fail(70, 'Song not found'));
            }
            case 'search3': {
                const needle = String(params.query || '').toLowerCase();
                const hit = (str) => String(str || '').toLowerCase().includes(needle);
                const lim = (key, def) => Number(params[key] || def);
                return sendJson(res, ok({ searchResult3: {
                    artist: catalog.artists.filter((a) => hit(a.name)).slice(0, lim('artistCount', 20)),
                    album: catalog.albums.filter((a) => hit(a.name) || hit(a.artist)).slice(0, lim('albumCount', 20)).map(albumJson),
                    song: songs.filter((x) => hit(x.title) || hit(x.album.name) || hit(x.album.artist)).slice(0, lim('songCount', 20)).map(songJson),
                } }));
            }
            // One playlist: the first song of every album, as a server would hold.
            case 'getPlaylists': return sendJson(res, ok({ playlists: { playlist: [mockPlaylist()] } }));
            case 'getPlaylist': {
                if (params.id !== 'pl1') return sendJson(res, fail(70, 'Playlist not found'));
                return sendJson(res, ok({ playlist: { ...mockPlaylist(), entry: catalog.albums.map((a) => songs.find((x) => x.album === a)).filter(Boolean).map(songJson) } }));
            }
            case 'star': if (params.id) starred.add(params.id); return sendJson(res, ok());
            case 'unstar': if (params.id) starred.delete(params.id); return sendJson(res, ok());
            case 'scrobble': return sendJson(res, ok());
            case 'getStarred2': return sendJson(res, ok({ starred2: { artist: [], album: [], song: songs.filter((x) => starred.has(x.id)).map(songJson) } }));
            case 'getCoverArt': {
                const a = catalog.albums.find((x) => x.id === params.id);
                if (!a || !a.cover) { res.writeHead(404, corsHeaders); return res.end(); }
                return sendFile(req, res, a.cover.file, a.cover.mime);
            }
            case 'stream':
            case 'download': {
                const x = songs.find((y) => y.id === params.id);
                if (!x || broken.has(x.id)) { res.writeHead(404, corsHeaders); return res.end(); }
                return sendFile(req, res, x.file, x.contentType);
            }
            default: return sendJson(res, fail(0, `Not supported by the mock: ${method}`));
        }
    }

    const server = http.createServer((req, res) => {
        try { handle(req, res); } catch (e) { log('error', String(e)); if (!res.headersSent) sendJson(res, fail(0, String(e.message || e))); }
    });
    return {
        server, calls, starred, broken,
        listen: (port = 4533, host = '127.0.0.1') => new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(port, host, () => resolve({ url: `http://${host}:${server.address().port}`, port: server.address().port }));
        }),
        close: () => new Promise((resolve) => server.close(() => resolve())),
    };
}

// ----- CLI ------------------------------------------------------------------

function parseArgs(argv) {
    const o = { port: 4533, user: 'kaona', password: 'sesame', cors: true, folder: null };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--port') o.port = Number(argv[++i]);
        else if (a === '--user') o.user = argv[++i];
        else if (a === '--password') o.password = argv[++i];
        else if (a === '--no-cors') o.cors = false;
        else if (a === '--add') (o.add = o.add || []).push(argv[++i]);
        else if (a === '--help' || a === '-h') { o.help = true; }
        else o.folder = a;
    }
    return o;
}

async function main() {
    const o = parseArgs(process.argv.slice(2));
    if (o.help) {
        console.log('Usage : node scripts/subsonic-mock.mjs [dossier] [--port 4533] [--user kaona] [--password sesame] [--no-cors] [--add "Artiste/Album/Titre[:secondes]"]');
        return;
    }
    let catalog;
    if (o.folder) {
        catalog = catalogFromFolder(path.resolve(o.folder));
        console.log(`Catalogue bâti depuis ${path.resolve(o.folder)} : ${catalog.albums.length} album(s), ${catalog.albums.reduce((n, a) => n + a.songs.length, 0)} piste(s).`);
    } else {
        const dir = path.join(os.tmpdir(), 'kaona-subsonic-mock');
        catalog = demoCatalog(dir, { extra: o.add || [] });
        console.log(`Catalogue de démonstration dans ${dir} : ${catalog.albums.length} albums, ${catalog.albums.reduce((n, a) => n + a.songs.length, 0)} pistes (ondes sinus de 45 s).`);
    }
    const mock = createMockServer({ catalog, user: o.user, password: o.password, cors: o.cors, log: (method, params) => console.log(method, JSON.stringify(params)) });
    const { url } = await mock.listen(o.port);
    console.log(`Faux serveur Subsonic sur ${url}${o.cors ? '' : ' (sans en-têtes CORS)'}`);
    console.log(`Dans Kaona : adresse ${url}, utilisateur ${o.user}, mot de passe ${o.password}. Ctrl-C pour arrêter.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((e) => { console.error(e); process.exit(1); });
}
