#!/usr/bin/env node
// A fake SoundCloud to develop and test Kaona's SoundCloud source before the
// real app is registered (soundcloud.com/you/apps needs Artist Pro). No
// dependency. It answers what Kaona and kaona-api call, in the shapes of the
// real API:
//
//   GET  /authorize               a consent page (OAuth 2.1, PKCE S256 required)
//   POST /oauth/token             authorization_code and refresh_token grants (refresh tokens are single use)
//   POST /sign-out                { access_token } invalidates it
//   GET  /me, /me/likes/tracks, /me/likes/playlists, /me/playlists
//   GET  /playlists/:urn, /playlists/:urn/tracks, /tracks/:urn, /tracks/:urn/streams
//   POST/DELETE /likes/tracks/:urn
//   HLS media: playlist.m3u8 + MP3 segments (ID3 timestamps), preview MP3; signed for five minutes
//
// API calls want `Authorization: OAuth <token>`; lists page with limit (≤ 200),
// linked_partitioning=true and next_href; `access` filters playable, preview,
// blocked. Demo tracks are sine tones when ffmpeg is on the PATH, silence
// otherwise (valid MP3 frames written here).
//
//   npm run mock:soundcloud            port 4590, client kaona-dev / kaona-dev-secret
//   options: --port 4590 --client-id … --client-secret … --expires 3600 --auto-approve --silent --seconds 40
//
// GET /__log lists the calls, /__state the counters, /__reset clears both.
// scripts/check.mjs imports this file and runs the real client against it.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const MOCK_CLIENT_ID = 'kaona-dev';
export const MOCK_CLIENT_SECRET = 'kaona-dev-secret';

// ----- MP3 ------------------------------------------------------------------
// MPEG-1 Layer III at 48 kHz: 1152 samples (24 ms) per frame, and at 128 kbit/s
// exactly 384 bytes per frame, never padded.

const SAMPLE_RATE = 48000;
const FRAME_SECONDS = 1152 / SAMPLE_RATE;
const SEGMENT_FRAMES = 417; // ≈ 10 s

/// `seconds` of digital silence: frame headers, zero side information.
export function silentMp3(seconds) {
    const frames = Math.ceil(seconds / FRAME_SECONDS);
    const frame = Buffer.alloc(384);
    frame[0] = 0xff; frame[1] = 0xfb; frame[2] = 0x94; frame[3] = 0xc0; // MPEG-1 L3, 128k, 48 kHz, mono
    return Buffer.concat(Array(frames).fill(frame));
}

let ffmpegChecked = null;
function hasFfmpeg() {
    if (ffmpegChecked === null) {
        try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); ffmpegChecked = true; } catch { ffmpegChecked = false; }
    }
    return ffmpegChecked;
}

/// A sine tone as CBR MP3, through ffmpeg, cached in `dir`; null without ffmpeg.
function toneMp3(dir, freq, seconds) {
    if (!hasFfmpeg()) return null;
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `tone-${freq}-${seconds}.mp3`);
    if (!fs.existsSync(file)) {
        try {
            execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${seconds}`, '-af', 'volume=0.25',
                '-ac', '1', '-ar', String(SAMPLE_RATE), '-c:a', 'libmp3lame', '-b:a', '128k', '-reservoir', '0', '-write_xing', '0', '-id3v2_version', '0', file], { stdio: 'ignore' });
        } catch { return null; }
    }
    return fs.readFileSync(file);
}

const BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const RATES = [44100, 48000, 32000];

/// Splits an MPEG-1 Layer III stream into its frames (ID3 tags skipped).
export function mp3Frames(buf) {
    const frames = [];
    let i = 0;
    if (buf.slice(0, 3).toString('latin1') === 'ID3') i = 10 + ((buf[6] << 21) | (buf[7] << 14) | (buf[8] << 7) | buf[9]);
    while (i + 4 <= buf.length) {
        if (buf[i] !== 0xff || (buf[i + 1] & 0xfe) !== 0xfa) { i++; continue; }
        const br = BITRATES[buf[i + 2] >> 4];
        const sr = RATES[(buf[i + 2] >> 2) & 3];
        if (!br || !sr) { i++; continue; }
        const len = Math.floor((144 * br * 1000) / sr) + ((buf[i + 2] >> 1) & 1);
        if (i + len > buf.length) break;
        frames.push(buf.subarray(i, i + len));
        i += len;
    }
    return frames;
}

// The ID3 tag HLS packed audio starts each segment with: its timestamp at 90 kHz.
function id3Timestamp(seconds) {
    const owner = Buffer.from('com.apple.streaming.transportStreamTimestamp\0', 'latin1');
    const pts = Buffer.alloc(8);
    pts.writeBigUInt64BE(BigInt(Math.round(seconds * 90000)) & 0x1ffffffffn);
    const payload = Buffer.concat([owner, pts]);
    const syncsafe = (n) => Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
    const frame = Buffer.concat([Buffer.from('PRIV'), syncsafe(payload.length), Buffer.from([0, 0]), payload]);
    return Buffer.concat([Buffer.from('ID3'), Buffer.from([4, 0, 0]), syncsafe(frame.length), frame]);
}

// ----- Catalogue -------------------------------------------------------------

const AUDIO_DIR = path.join(os.tmpdir(), 'kaona-soundcloud-mock');

/// The demo account: liked tracks (one preview only, one blocked), two own
/// playlists and a playlist liked from someone else.
export function demoSoundCloud({ seconds = 40, silent = false } = {}) {
    const me = { id: 4242, username: 'lucas-demo', color: '#ff5500' };
    const friend = { id: 777, username: 'ami-du-son', color: '#3b82f6' };
    const artists = {
        lumiere: { id: 101, username: 'Lumière Test', color: '#e0483e' },
        autre: { id: 102, username: 'Autre Artiste', color: '#2e9e5b' },
        label: { id: 103, username: 'Uppwind Records', color: '#8b5cf6' },
    };
    const t = (id, title, user, freq, extra = {}) => ({ id, title, user, freq, seconds, access: 'playable', genre: 'Electronic', release_year: 2025, ...extra });
    const tracks = [
        t(9001, 'Nuit claire', artists.lumiere, 440),
        t(9002, "Brume d'été", artists.autre, 523, { genre: 'Ambient', release_year: 2024 }),
        t(9003, 'Signal', artists.label, 659, { publisher_metadata: { artist: 'Uppermost' } }),
        t(9004, 'Extrait doré', artists.lumiere, 392, { access: 'preview', title: 'Extrait doré (Go+)' }),
        t(9005, 'Bloqué ici', artists.autre, 330, { access: 'blocked' }),
        t(9006, 'Coda', artists.label, 587, { genre: 'Piano', artwork: false }),
    ];
    return {
        me, users: [me, friend, ...Object.values(artists)], tracks,
        likes: [9001, 9002, 9004, 9005, 9003],
        playlists: [
            { id: 5001, title: 'Matin', user: me, tracks: [9002, 9006, 9001] },
            { id: 5002, title: 'Soirée', user: me, tracks: [9003, 9005] },
            { id: 5003, title: "Sélection d'un ami", user: friend, tracks: [9006, 9002] },
        ],
        likedPlaylists: [5003],
        silent,
    };
}

// ----- Server ----------------------------------------------------------------

export function createSoundCloudMock({
    catalog = demoSoundCloud(),
    clientId = MOCK_CLIENT_ID,
    clientSecret = MOCK_CLIENT_SECRET,
    expiresIn = 3600,
    autoApprove = false,
    streamQuota = 15000,
    log = () => {},
} = {}) {
    let base = '';
    const calls = [];
    const counters = { streams: 0, refreshes: 0, tokens: 0, signOuts: 0 };
    const codes = new Map();    // code -> { challenge, redirect, expiresAt }
    const access = new Map();   // access token -> expiresAt
    const refresh = new Set();  // live refresh tokens
    const likes = new Set(catalog.likes);
    const audio = new Map();    // track id -> frames
    const byId = new Map(catalog.tracks.map((x) => [x.id, x]));
    const playlists = new Map(catalog.playlists.map((p) => [p.id, p]));
    const now = () => Date.now();
    const cors = { 'Access-Control-Allow-Origin': '*' };

    const idOf = (v) => { const m = /(\d+)$/.exec(decodeURIComponent(String(v || ''))); return m ? Number(m[1]) : NaN; };
    const userJson = (u) => ({
        kind: 'user', id: u.id, urn: `soundcloud:users:${u.id}`, username: u.username,
        permalink: u.username.toLowerCase().replace(/[^a-z0-9]+/g, '-'), permalink_url: `https://soundcloud.com/${u.username.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        avatar_url: `${base}/artworks/u${u.id}-large.svg`,
    });
    const trackJson = (x) => ({
        kind: 'track', id: x.id, urn: `soundcloud:tracks:${x.id}`, title: x.title,
        duration: (x.access === 'preview' ? Math.min(30, x.seconds) : x.seconds) * 1000,
        ...(x.access === 'preview' ? { full_duration: x.seconds * 1000 } : {}),
        artwork_url: x.artwork === false ? null : `${base}/artworks/t${x.id}-large.svg`,
        permalink_url: `${userJson(x.user).permalink_url}/${x.title.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-')}`,
        access: x.access, streamable: x.access !== 'blocked', genre: x.genre, release_year: x.release_year,
        created_at: x.created_at || '2025/06/01 12:00:00 +0000', user: userJson(x.user), user_favorite: likes.has(x.id),
        playback_count: x.plays != null ? x.plays : x.id % 97,
        ...(x.publisher_metadata ? { publisher_metadata: x.publisher_metadata } : {}),
    });
    const playlistJson = (p, withTracks) => ({
        kind: 'playlist', id: p.id, urn: `soundcloud:playlists:${p.id}`, title: p.title,
        duration: p.tracks.reduce((s, id) => s + byId.get(id).seconds * 1000, 0), track_count: p.tracks.length,
        artwork_url: null, permalink_url: `${userJson(p.user).permalink_url}/sets/${p.id}`, user: userJson(p.user),
        created_at: '2025/06/01 12:00:00 +0000', ...(withTracks ? { tracks: p.tracks.map((id) => trackJson(byId.get(id))) } : {}),
    });

    function framesOf(x) {
        if (!audio.has(x.id)) {
            const mp3 = (!catalog.silent && toneMp3(AUDIO_DIR, x.freq, x.seconds)) || silentMp3(x.seconds);
            audio.set(x.id, mp3Frames(mp3));
        }
        return audio.get(x.id);
    }
    const sign = (p) => { const exp = now() + 5 * 60 * 1000; return `${p}?exp=${exp}&sig=${crypto.createHash('sha256').update(p + exp + clientSecret).digest('hex').slice(0, 16)}`; };
    const signed = (url) => {
        const exp = Number(url.searchParams.get('exp'));
        return exp > now() && url.searchParams.get('sig') === crypto.createHash('sha256').update(url.pathname + exp + clientSecret).digest('hex').slice(0, 16);
    };

    function send(res, status, body, headers = {}) {
        const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...cors, ...headers });
        res.end(data);
    }
    function sendBytes(req, res, buf, type) {
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
        const head = { 'Content-Type': type, 'Accept-Ranges': 'bytes', ...cors };
        if (range && (range[1] || range[2])) {
            const start = range[1] ? Number(range[1]) : Math.max(0, buf.length - Number(range[2]));
            const end = range[2] && range[1] ? Math.min(Number(range[2]), buf.length - 1) : buf.length - 1;
            res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${buf.length}`, 'Content-Length': end - start + 1 });
            return res.end(buf.subarray(start, end + 1));
        }
        res.writeHead(200, { ...head, 'Content-Length': buf.length });
        res.end(buf);
    }

    // A list the way the API pages it: an array, or with linked_partitioning
    // { collection, next_href }.
    function list(res, url, items) {
        const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit')) || 50));
        const offset = Math.max(0, Number(url.searchParams.get('cursor') || url.searchParams.get('offset')) || 0);
        const page = items.slice(offset, offset + limit);
        if (url.searchParams.get('linked_partitioning') !== 'true' && url.searchParams.get('linked_partitioning') !== '1') return send(res, 200, page);
        let next = null;
        if (offset + limit < items.length) {
            const u = new URL(url.pathname + url.search, base);
            u.searchParams.set('cursor', String(offset + limit));
            next = u.href;
        }
        return send(res, 200, { collection: page, next_href: next });
    }
    const accessFilter = (url) => new Set((url.searchParams.get('access') || 'playable,preview').split(',').map((s) => s.trim()));
    const tracksOf = (url, ids) => { const keep = accessFilter(url); return ids.map((id) => byId.get(id)).filter((x) => x && keep.has(x.access)).map(trackJson); };

    function consentPage(url, params) {
        const approve = new URL('/authorize', base); approve.search = params.toString(); approve.searchParams.set('approve', '1');
        const deny = new URL('/authorize', base); deny.search = params.toString(); deny.searchParams.set('approve', '0');
        return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Faux SoundCloud · autoriser</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#f2f2f2;font:16px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#333">
<main style="background:#fff;border-radius:8px;padding:32px;max-width:400px;box-shadow:0 2px 12px rgba(0,0,0,.12);text-align:center">
<div style="color:#ff5500;font-weight:700;font-size:20px;margin-bottom:6px">Faux SoundCloud</div>
<p style="margin:0 0 6px">Connecté en tant que <strong>${catalog.me.username}</strong></p>
<p style="margin:0 0 22px;color:#666">L'application <strong>${params.get('client_id')}</strong> veut accéder à tes likes et à tes playlists.</p>
<a id="approve" href="${approve.href}" style="display:inline-block;background:#ff5500;color:#fff;padding:10px 22px;border-radius:4px;text-decoration:none;font-weight:600">Autoriser</a>
<a id="deny" href="${deny.href}" style="display:inline-block;margin-left:10px;color:#666;padding:10px 12px;text-decoration:none">Refuser</a>
<p style="margin:22px 0 0;font-size:12px;color:#999">Serveur de développement de Kaona (scripts/soundcloud-mock.mjs).</p>
</main></body></html>`;
    }

    function authorize(req, res, url) {
        const p = url.searchParams;
        const fail = (msg) => send(res, 400, `<!doctype html><meta charset="utf-8"><p>${msg}</p>`, { 'Content-Type': 'text/html; charset=utf-8' });
        if (p.get('client_id') !== clientId) return fail('client_id inconnu');
        if (p.get('response_type') !== 'code') return fail('response_type doit valoir code');
        if (!p.get('code_challenge') || p.get('code_challenge_method') !== 'S256') return fail('PKCE S256 obligatoire');
        let redirect;
        try { redirect = new URL(p.get('redirect_uri')); } catch { return fail('redirect_uri invalide'); }
        const decision = p.get('approve') ?? (autoApprove ? '1' : null);
        if (decision === null) return send(res, 200, consentPage(url, p), { 'Content-Type': 'text/html; charset=utf-8' });
        const params = new URLSearchParams();
        if (decision === '1') {
            const code = 'mock-code-' + crypto.randomBytes(8).toString('hex');
            codes.set(code, { challenge: p.get('code_challenge'), redirect: redirect.href, expiresAt: now() + 5 * 60 * 1000 });
            params.set('code', code);
        } else {
            params.set('error', 'access_denied');
        }
        if (p.get('state')) params.set('state', p.get('state'));
        redirect.search = params.toString();
        res.writeHead(302, { Location: redirect.href, ...cors });
        res.end();
    }

    function issue() {
        counters.tokens++;
        const at = 'mock-at-' + crypto.randomBytes(12).toString('hex');
        const rt = 'mock-rt-' + crypto.randomBytes(12).toString('hex');
        access.set(at, now() + expiresIn * 1000);
        refresh.add(rt);
        return { access_token: at, refresh_token: rt, expires_in: expiresIn, token_type: 'bearer', scope: '' };
    }

    function token(req, res, raw) {
        if (!/application\/x-www-form-urlencoded/.test(req.headers['content-type'] || '')) return send(res, 400, { error: 'invalid_request', error_description: 'form-encoded body expected' });
        const f = Object.fromEntries(new URLSearchParams(raw));
        if (f.client_id !== clientId || f.client_secret !== clientSecret) return send(res, 401, { error: 'invalid_client' });
        if (f.grant_type === 'authorization_code') {
            const c = codes.get(f.code);
            codes.delete(f.code);
            if (!c || c.expiresAt < now()) return send(res, 400, { error: 'invalid_grant', error_description: 'unknown or expired code' });
            if (new URL(f.redirect_uri || 'x:/').href !== c.redirect) return send(res, 400, { error: 'invalid_grant', error_description: 'redirect_uri mismatch' });
            if (crypto.createHash('sha256').update(f.code_verifier || '').digest('base64url') !== c.challenge) return send(res, 400, { error: 'invalid_grant', error_description: 'code_verifier does not match' });
            return send(res, 200, issue());
        }
        if (f.grant_type === 'refresh_token') {
            counters.refreshes++;
            if (!refresh.delete(f.refresh_token)) return send(res, 400, { error: 'invalid_grant', error_description: 'refresh token already used or unknown' });
            return send(res, 200, issue());
        }
        return send(res, 400, { error: 'unsupported_grant_type' });
    }

    function api(req, res, url) {
        const m = /^OAuth\s+(\S+)$/.exec(req.headers.authorization || '');
        const exp = m ? access.get(m[1]) : 0;
        if (!exp || exp < now()) return send(res, 401, { code: 401, message: 'invalid_token', error: 'unauthorized' });
        const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
        const [a, b, c] = parts;
        if (req.method === 'GET' && a === 'me' && !b) return send(res, 200, { ...userJson(catalog.me), likes_count: likes.size, public_favorites_count: likes.size, playlist_count: catalog.playlists.filter((p) => p.user === catalog.me).length });
        if (req.method === 'GET' && a === 'me' && b === 'likes' && c === 'tracks') return list(res, url, tracksOf(url, [...likes]));
        if (req.method === 'GET' && a === 'me' && b === 'likes' && c === 'playlists') return list(res, url, catalog.likedPlaylists.map((id) => playlistJson(playlists.get(id), url.searchParams.get('show_tracks') === 'true')));
        if (req.method === 'GET' && a === 'me' && b === 'playlists') return list(res, url, catalog.playlists.filter((p) => p.user === catalog.me).map((p) => playlistJson(p, url.searchParams.get('show_tracks') !== 'false')));
        if (req.method === 'GET' && a === 'playlists' && b) {
            const p = playlists.get(idOf(b));
            if (!p) return send(res, 404, { error: 'not found' });
            if (c === 'tracks') return list(res, url, tracksOf(url, p.tracks));
            return send(res, 200, playlistJson(p, url.searchParams.get('show_tracks') !== 'false'));
        }
        if (a === 'tracks' && b) {
            const x = byId.get(idOf(b));
            if (!x) return send(res, 404, { error: 'not found' });
            if (req.method === 'GET' && !c) return send(res, 200, trackJson(x));
            if (req.method === 'GET' && c === 'streams') {
                if (x.access === 'blocked') return send(res, 404, { code: 404, message: 'track not streamable here' });
                if (++counters.streams > streamQuota) return send(res, 429, { code: 429, message: 'rate limit: 15000 stream requests per 24 h' });
                const out = { preview_mp3_128_url: base + sign(`/media/${x.id}/preview.mp3`) };
                // No AAC encoder here: the mock offers the MP3 HLS rendition only.
                if (x.access === 'playable') out.hls_mp3_128_url = base + sign(`/media/${x.id}/playlist.m3u8`);
                return send(res, 200, out);
            }
        }
        // An account (an artist's page in Kaona) or a set (a pasted link) from its page's address.
        if (req.method === 'GET' && a === 'resolve') {
            const set = catalog.playlists.find((p) => playlistJson(p).permalink_url === url.searchParams.get('url'));
            if (set) return send(res, 200, playlistJson(set, false));
            const u = catalog.users.find((x) => userJson(x).permalink_url === url.searchParams.get('url'));
            return u ? send(res, 200, { ...userJson(u), followers_count: u.id * 10, track_count: catalog.tracks.filter((x) => x.user === u).length, city: 'Paris' }) : send(res, 404, { error: 'not found' });
        }
        if (req.method === 'GET' && a === 'users' && b && c === 'tracks') {
            const u = catalog.users.find((x) => x.id === idOf(b));
            return u ? list(res, url, catalog.tracks.filter((x) => x.user === u).map(trackJson)) : send(res, 404, { error: 'not found' });
        }
        if (a === 'likes' && b === 'tracks' && c) {
            const id = idOf(c);
            if (!byId.has(id)) return send(res, 404, { error: 'not found' });
            if (req.method === 'POST') { likes.add(id); return send(res, 201, { status: '201 - Created' }); }
            if (req.method === 'DELETE') { likes.delete(id); return send(res, 200, { status: '200 - OK' }); }
        }
        return send(res, 404, { error: 'not found' });
    }

    function media(req, res, url) {
        const m = /^\/media\/(\d+)\/(playlist\.m3u8|seg-(\d+)\.mp3|preview\.mp3)$/.exec(url.pathname);
        const x = m && byId.get(Number(m[1]));
        if (!x) return send(res, 404, { error: 'not found' });
        // The playlist is signed; its segments carry the same signature, as CDNs do.
        const sigPath = `/media/${x.id}/${m[2] === 'preview.mp3' ? 'preview.mp3' : 'playlist.m3u8'}`;
        const check = new URL(sigPath + url.search, base);
        if (!signed(check)) return send(res, 403, { error: 'expired or unsigned media url' });
        const frames = framesOf(x);
        if (m[2] === 'preview.mp3') return sendBytes(req, res, Buffer.concat(frames.slice(0, Math.round(30 / FRAME_SECONDS))), 'audio/mpeg');
        const count = Math.ceil(frames.length / SEGMENT_FRAMES);
        if (m[2] === 'playlist.m3u8') {
            const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:11', '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD'];
            for (let i = 0; i < count; i++) {
                const n = Math.min(SEGMENT_FRAMES, frames.length - i * SEGMENT_FRAMES);
                lines.push(`#EXTINF:${(n * FRAME_SECONDS).toFixed(3)},`, `seg-${i}.mp3${url.search}`);
            }
            lines.push('#EXT-X-ENDLIST', '');
            return send(res, 200, lines.join('\n'), { 'Content-Type': 'application/vnd.apple.mpegurl' });
        }
        const i = Number(m[3]);
        if (i >= count) return send(res, 404, { error: 'no such segment' });
        const seg = Buffer.concat([id3Timestamp(i * SEGMENT_FRAMES * FRAME_SECONDS), ...frames.slice(i * SEGMENT_FRAMES, (i + 1) * SEGMENT_FRAMES)]);
        return sendBytes(req, res, seg, 'audio/mpeg');
    }

    function artwork(res, url) {
        const m = /^\/artworks\/([tu])(\d+)-([a-z0-9x]+)\.svg$/.exec(url.pathname);
        if (!m) return send(res, 404, { error: 'not found' });
        const id = Number(m[2]);
        const who = m[1] === 'u' ? catalog.users.find((u) => u.id === id) : (byId.get(id) || {}).user;
        if (!who) return send(res, 404, { error: 'not found' });
        const label = m[1] === 'u' ? who.username[0].toUpperCase() : (byId.get(id).title[0] || '♪');
        const size = /t500x500/.test(m[3]) ? 500 : 100;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100"><rect width="100" height="100" fill="${who.color}"/><text x="50" y="64" font-family="sans-serif" font-size="44" text-anchor="middle" fill="#fff">${label}</text></svg>`;
        return send(res, 200, svg, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=3600' });
    }

    const server = http.createServer((req, res) => {
        const url = new URL(req.url, base || 'http://127.0.0.1');
        let raw = '';
        req.on('data', (chunk) => { raw += chunk; });
        req.on('end', () => {
            try {
                if (req.method === 'OPTIONS') { res.writeHead(204, { ...cors, 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range', 'Access-Control-Max-Age': '600' }); return res.end(); }
                if (url.pathname === '/__log') return send(res, 200, calls);
                if (url.pathname === '/__state') return send(res, 200, { ...counters, likes: [...likes], liveAccessTokens: access.size, liveRefreshTokens: refresh.size });
                if (url.pathname === '/__reset') { calls.length = 0; for (const k of Object.keys(counters)) counters[k] = 0; return send(res, 200, { ok: true }); }
                if (!url.pathname.startsWith('/media/') && !url.pathname.startsWith('/artworks/')) {
                    calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams) });
                    log(req.method, url.pathname + url.search);
                }
                if (url.pathname === '/authorize') return authorize(req, res, url);
                if (url.pathname === '/oauth/token' && req.method === 'POST') return token(req, res, raw);
                if (url.pathname === '/sign-out' && req.method === 'POST') {
                    let at = '';
                    try { at = JSON.parse(raw || '{}').access_token; } catch { /* empty */ }
                    if (!at) return send(res, 400, { error: 'bad_request' });
                    counters.signOuts++;
                    return access.delete(at) ? send(res, 200, {}) : send(res, 401, { error: 'unauthorized' });
                }
                if (url.pathname.startsWith('/media/')) return media(req, res, url);
                if (url.pathname.startsWith('/artworks/')) return artwork(res, url);
                return api(req, res, url);
            } catch (e) {
                log('error', String(e && e.stack || e));
                if (!res.headersSent) send(res, 500, { error: String(e.message || e) });
            }
        });
    });

    return {
        server, calls, counters, likes,
        get url() { return base; },
        // Expires every access token now: the next API call answers 401.
        expireAccessTokens() { for (const k of access.keys()) access.set(k, 0); },
        listen: (port = 4590, host = '127.0.0.1') => new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(port, host, () => {
                base = `http://${host}:${server.address().port}`;
                resolve({ url: base, port: server.address().port });
            });
        }),
        close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
    };
}

// ----- CLI ------------------------------------------------------------------

function parseArgs(argv) {
    const o = { port: 4590, clientId: MOCK_CLIENT_ID, clientSecret: MOCK_CLIENT_SECRET, expiresIn: 3600, autoApprove: false, silent: false, seconds: 40 };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--port') o.port = Number(argv[++i]);
        else if (a === '--client-id') o.clientId = argv[++i];
        else if (a === '--client-secret') o.clientSecret = argv[++i];
        else if (a === '--expires') o.expiresIn = Number(argv[++i]);
        else if (a === '--seconds') o.seconds = Number(argv[++i]);
        else if (a === '--auto-approve') o.autoApprove = true;
        else if (a === '--silent') o.silent = true;
        else if (a === '--help' || a === '-h') o.help = true;
    }
    return o;
}

async function main() {
    const o = parseArgs(process.argv.slice(2));
    if (o.help) {
        console.log('Usage : node scripts/soundcloud-mock.mjs [--port 4590] [--client-id kaona-dev] [--client-secret kaona-dev-secret] [--expires 3600] [--auto-approve] [--silent] [--seconds 40]');
        return;
    }
    const catalog = demoSoundCloud({ seconds: o.seconds, silent: o.silent });
    const mock = createSoundCloudMock({ catalog, clientId: o.clientId, clientSecret: o.clientSecret, expiresIn: o.expiresIn, autoApprove: o.autoApprove, log: (m, p) => console.log(m, p) });
    const { url } = await mock.listen(o.port);
    console.log(`Faux SoundCloud sur ${url} : compte ${catalog.me.username}, ${catalog.likes.length} likes, ${catalog.playlists.length} playlists, audio ${!o.silent && hasFfmpeg() ? 'sinus (ffmpeg)' : 'silencieux'}.`);
    console.log('Dans le .env de kaona-api (dev) :');
    console.log(`  SOUNDCLOUD_CLIENT_ID=${o.clientId}\n  SOUNDCLOUD_CLIENT_SECRET=${o.clientSecret}\n  SOUNDCLOUD_REDIRECT_URI=http://127.0.0.1:3080/v1/soundcloud/callback\n  SOUNDCLOUD_AUTH_URL=${url}\n  SOUNDCLOUD_API_URL=${url}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((e) => { console.error(e); process.exit(1); });
}
