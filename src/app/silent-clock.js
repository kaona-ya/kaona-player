// The clock of a YouTube fallback. The player of uppwind-music-player drives
// an <audio> element and reads its time, its pauses and its end; a YouTube
// video plays in YouTube's own embedded player instead. So the engine gets a
// silent track exactly as long as the video, made here, in memory: its bar,
// its seek, its media keys and its "next at the end" keep working, and the
// YouTube dock (youtube-dock.js) keeps the video in step with it. The clock
// holds no sound at all; the music only ever comes out of YouTube's player.

const RATE = 8000; // 8 kHz, 8-bit, mono: 8 kB a second, every webview reads it

/// A WAV file of `seconds` of silence, as bytes.
export function silentWav(seconds) {
    const n = Math.max(1, Math.round(Math.max(0.1, Number(seconds) || 0) * RATE));
    const bytes = new Uint8Array(44 + n);
    const v = new DataView(bytes.buffer);
    const text = (o, s) => { for (let i = 0; i < s.length; i++) bytes[o + i] = s.charCodeAt(i); };
    text(0, 'RIFF'); v.setUint32(4, 36 + n, true); text(8, 'WAVE');
    text(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, RATE, true); v.setUint32(28, RATE, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    text(36, 'data'); v.setUint32(40, n, true);
    bytes.fill(128, 44); // 8-bit PCM is unsigned: 128 is silence
    return bytes;
}

const urls = new Map(); // whole seconds → blob: URL

/// A blob: URL of a silent clock (a few kept, the oldest released).
export function clockUrl(seconds) {
    const s = Math.max(1, Math.round(Number(seconds) || 0));
    if (urls.has(s)) return urls.get(s);
    if (typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return '';
    const url = URL.createObjectURL(new Blob([silentWav(s)], { type: 'audio/wav' }));
    urls.set(s, url);
    if (urls.size > 4) {
        const [first, old] = urls.entries().next().value;
        urls.delete(first);
        setTimeout(() => { try { URL.revokeObjectURL(old); } catch { /* gone */ } }, 60000);
    }
    return url;
}

// What a song carries in place of its clock: a list names thousands of songs at once, and each clock weighs a
// megabyte or two. The clock itself is made when the player sets that address (hosts/stream-element.js).
export const CLOCK_PREFIX = 'kaona-clock:';
export const clockRef = (seconds) => CLOCK_PREFIX + Math.max(1, Math.round(Number(seconds) || 0));
/// The clock's own address for a reference; any other address as it is.
export const clockOf = (url) => (String(url || '').startsWith(CLOCK_PREFIX) ? clockUrl(String(url).slice(CLOCK_PREFIX.length)) : url);

export const isClockUrl = (url) => [...urls.values()].includes(url);
