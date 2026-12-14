// The whole of a song's file, in memory, for the stretch (« Stretched »), plus
// HTTP Range slice helpers (ported from Uppwind music-paulstretch.js) for
// instant startup on MP3 streams supporting Range requests:
// - First slice (~12 s, ~384 KiB) is fetched and aligned to an MPEG frame sync
//   word (skipping ID3v2 headers on byte 0), then decoded immediately;
// - Subsequent slices (~30 s, ~960 KiB) are appended in the background while
//   PaulStretch plays;
// - For FLAC, M4A, Ogg or servers without readable Content-Range (such as the
//   relay), fetchWhole seamlessly fetches the complete file by ranges.

import { t as tr } from './i18n.js';

export const TOO_BIG = 'Fichier trop lourd pour l’étirement.';
export const FIRST_SLICE_SEC = 12;
export const SLICE_SEC = 30;
export const DEFAULT_BYTERATE = 32000; // ~256 kbps MP3

const tooBig = () => new Error(tr('stretch.tooBig'));

// "bytes a-b/total" → { start, end, total } (total null for "*"), or null.
export function parseContentRange(v) {
    const m = /^\s*bytes\s+(\d+)\s*-\s*(\d+)\s*\/\s*(\d+|\*)\s*$/i.exec(v || '');
    if (!m) return null;
    return { start: +m[1], end: +m[2], total: m[3] === '*' ? null : +m[3] };
}

/// Skips an ID3v2 tag header at the start of `u8` (if present) and returns the
/// byte offset where audio frames begin.
export function skipId3v2(u8) {
    if (!u8 || u8.length < 10) return 0;
    if (u8[0] === 0x49 && u8[1] === 0x44 && u8[2] === 0x33) {
        const size = ((u8[6] & 0x7f) << 21) | ((u8[7] & 0x7f) << 14) | ((u8[8] & 0x7f) << 7) | (u8[9] & 0x7f);
        const footer = (u8[5] & 0x10) ? 10 : 0;
        return Math.min(u8.length, 10 + size + footer);
    }
    return 0;
}

/// Scans `u8` for the first valid MPEG audio frame sync word (after skipping
/// ID3v2 when `isFirstSlice` is true) and returns a sliced ArrayBuffer starting
/// on that frame boundary so `decodeAudioData` can decode arbitrary MP3 slices.
export function alignMp3Frame(ab, isFirstSlice = false) {
    const u8 = ab instanceof Uint8Array ? ab : new Uint8Array(ab);
    let i = isFirstSlice ? skipId3v2(u8) : 0;
    const limit = Math.min(u8.length - 4, i + 65536);
    for (; i < limit; i++) {
        if (u8[i] !== 0xff || (u8[i + 1] & 0xe0) !== 0xe0) continue;
        const ver = (u8[i + 1] >> 3) & 3;
        const layer = (u8[i + 1] >> 1) & 3;
        const brIdx = (u8[i + 2] >> 4) & 15;
        const srIdx = (u8[i + 2] >> 2) & 3;
        if (ver !== 1 && layer !== 0 && brIdx !== 0 && brIdx !== 15 && srIdx !== 3) {
            return u8.slice(i).buffer;
        }
    }
    return u8.slice(isFirstSlice ? skipId3v2(u8) : 0).buffer;
}

/// Looks like an MP3 stream (by URL path/query or Content-Type) that can be
/// decoded slice-by-slice with `alignMp3Frame`.
export function isLikelyMp3(url, contentType = '') {
    if (/audio\/(mpeg|mp3)/i.test(contentType || '')) return true;
    return /\.mp3(\?|$)/i.test(url || '') || /TranscodingContainer=mp3/i.test(url || '');
}

// Appends one answer's body to `acc`, never holding more than `max` bytes:
// a server that ignores ranges and hides its length is cut off as it streams.
async function drain(r, acc, max) {
    const reader = r.body && typeof r.body.getReader === 'function' ? r.body.getReader() : null;
    if (!reader) {
        const b = new Uint8Array(await r.arrayBuffer());
        if (acc.n + b.byteLength > max) throw tooBig();
        if (b.byteLength) { acc.parts.push(b); acc.n += b.byteLength; }
        return b.byteLength;
    }
    let got = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || !value.byteLength) continue;
        if (acc.n + value.byteLength > max) {
            try { await reader.cancel(); } catch { /* already closed */ }
            throw tooBig();
        }
        acc.parts.push(value);
        acc.n += value.byteLength;
        got += value.byteLength;
    }
    return got;
}

function joined(acc) {
    const one = acc.parts.length === 1 ? acc.parts[0] : null;
    if (one && one.byteOffset === 0 && one.byteLength === one.buffer.byteLength) return one.buffer;
    const out = new Uint8Array(acc.n);
    let at = 0;
    for (const p of acc.parts) { out.set(p, at); at += p.byteLength; }
    return out.buffer;
}

const httpError = (r) => Object.assign(new Error(`Fichier illisible (HTTP ${r.status}).`), { status: r.status });

// An answer left unread lets its connection go.
function cancel(r) {
    try { if (r.body && r.body.cancel) r.body.cancel().catch(() => {}); } catch { /* already read */ }
}

/// Fetches a single byte range `[from..to]` (inclusive) for Range-sliced
/// PaulStretch startup. Returns `{ status, buffer, start, end, total, final, contentType }`.
export async function fetchRangeSlice(url, from, to, { fetchImpl = fetch, maxBytes = 200 * 1024 * 1024, signal } = {}) {
    const r = await fetchImpl(url, { headers: { Range: `bytes=${from}-${to}` }, signal });
    const contentType = (r.headers && typeof r.headers.get === 'function' && r.headers.get('content-type')) || '';
    if (r.status === 206) {
        const cr = parseContentRange(r.headers && typeof r.headers.get === 'function' ? r.headers.get('content-range') : '');
        const acc = { parts: [], n: 0 };
        await drain(r, acc, maxBytes);
        const buf = joined(acc);
        const start = cr ? cr.start : from;
        const end = cr ? cr.end : from + Math.max(0, buf.byteLength - 1);
        const total = cr ? cr.total : null;
        const final = total != null ? end + 1 >= total : buf.byteLength < (to - from + 1);
        return { status: 206, buffer: buf, start, end, total, final, contentType };
    }
    if (r.status === 200) {
        const len = Number(r.headers && typeof r.headers.get === 'function' ? r.headers.get('content-length') : 0);
        if (len > maxBytes) { cancel(r); throw tooBig(); }
        const acc = { parts: [], n: 0 };
        await drain(r, acc, maxBytes);
        const buf = joined(acc);
        return { status: 200, buffer: buf, start: 0, end: Math.max(0, buf.byteLength - 1), total: buf.byteLength, final: true, contentType };
    }
    cancel(r);
    throw httpError(r);
}

/// The whole file at `url` as an ArrayBuffer, by as many ranges as it takes.
export async function fetchWhole(url, { fetchImpl = fetch, maxBytes = 200 * 1024 * 1024, signal } = {}) {
    const acc = { parts: [], n: 0 };
    let total = null; // known only when Content-Range is readable
    for (;;) {
        if (signal && signal.aborted) throw signal.reason || Object.assign(new Error('aborted'), { name: 'AbortError' });
        const from = acc.n;
        let r = await fetchImpl(url, { headers: { Range: `bytes=${from}-` }, signal });
        if (r.status === 416) {
            if (from > 0) break; // past the end: the relay's way of saying « done »
            // Not even the first byte: an empty file.
            cancel(r);
            throw new Error('Fichier vide.');
        }
        if (r.status === 200) {
            // The whole file, even when a later range was asked: start over with it.
            const len = Number(r.headers.get('content-length'));
            if (len > maxBytes) { cancel(r); throw tooBig(); }
            acc.parts = [];
            acc.n = 0;
            await drain(r, acc, maxBytes);
            break;
        }
        if (r.status !== 206) { cancel(r); throw httpError(r); }
        const cr = parseContentRange(r.headers.get('content-range'));
        if (cr) {
            if (cr.start !== from) { cancel(r); throw new Error(tr('stretch.partial')); }
            if (cr.total != null) {
                if (cr.total > maxBytes) { cancel(r); throw tooBig(); }
                total = cr.total;
            }
        }
        const n = await drain(r, acc, maxBytes);
        if (!n) break;
        if (total != null && acc.n >= total) break;
    }
    return joined(acc);
}
