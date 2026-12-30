// A live radio handed to the page's element piece by piece (Media Source Extensions).
//
// Chromium 159 (WebView2) waits for some two megabytes of an MP3 before an element plays it: a file is there at
// once, a radio sends that much in one or two minutes and seems silent. Its bytes are read here with fetch and
// given to a SourceBuffer, which plays from the first ones. AAC goes the same way.
//
// fetch needs CORS: `urls` are tried in turn (the station's own address, another one its network gives, the app's
// local relay). `openRadio` returns null when none can be fed (no answer, another kind of sound): the caller then
// gives the element the station's own address, as before.

/** The SourceBuffer type for a stream's Content-Type, or '' (Ogg, a playlist, a page). */
export function feedType(contentType) {
    const ct = String(contentType || '').split(/[;,]/)[0].trim().toLowerCase();
    if (/^audio\/(x-)?(mpeg|mp3)$/.test(ct)) return 'audio/mpeg';
    if (/^audio\/(x-)?aacp?$/.test(ct)) return 'audio/aac';
    return '';
}

const HEAD_MS = 8000;      // an address that says nothing for that long: the next one
const SILENT_MS = 15000;   // no more bytes for that long: asked again
const AHEAD_MAX_S = 45;    // enough ahead of what is heard: no more read until it goes down
const KEEP_BEHIND_S = 20;  // kept behind what is heard; the rest is let go
const TRIM_AT_S = 60;
const PAUSE_MS = 10000;    // paused for longer: the stream is closed, « Lire » opens it again on the air
const TRIES = 4;           // openings in a row that bring nothing

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The first of `urls` that answers with a sound that can be fed: { type, reader, abort } or null. */
export async function openRadio(urls, { fetchImpl = (...a) => fetch(...a), supported = () => true, type: only = '', stopped = () => false } = {}) {
    for (const url of urls) {
        if (stopped()) return null;
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), HEAD_MS);
        try {
            const r = await fetchImpl(url, { signal: ctl.signal, cache: 'no-store', credentials: 'omit' });
            const type = r.ok && r.body ? feedType(r.headers.get('content-type')) : '';
            if (!stopped() && type && (!only || type === only) && supported(type)) return { type, reader: r.body.getReader(), abort: () => ctl.abort() };
            ctl.abort();
        } catch { /* the next one */ } finally { clearTimeout(timer); }
    }
    return null;
}

/**
 * Plays `urls` in `media`. `setSrc(blob)` puts the address on the element; `onFail(error)` is called once when the
 * radio stops for good. Resolves to { destroy } once the first bytes' source is open, or null (openRadio).
 */
export async function feedRadio(media, urls, { setSrc, onFail = () => {}, fetchImpl, MS = globalThis.MediaSource, makeUrl = (m) => URL.createObjectURL(m), dropUrl = (u) => URL.revokeObjectURL(u), stopped = () => false, retryMs = 1000 } = {}) {
    if (!MS) return null;
    let gone = false;
    const over = () => gone || stopped();
    const open = (type = '') => openRadio(urls, { fetchImpl, supported: (x) => MS.isTypeSupported(x), type, stopped: over });
    let live = await open();
    if (!live) return null;
    if (over()) { live.abort(); return null; }

    const { type } = live;
    const source = new MS();
    const address = makeUrl(source);
    let buffer = null;
    let idle = false;        // closed by a long pause
    let pauseTimer = 0;
    let wake = null;

    const settled = () => new Promise((resolve, reject) => {
        const ok = () => { off(); resolve(); };
        const ko = () => { off(); reject(new Error('sound refused')); };
        const off = () => { buffer.removeEventListener('updateend', ok); buffer.removeEventListener('error', ko); };
        buffer.addEventListener('updateend', ok);
        buffer.addEventListener('error', ko);
    });
    const end = () => { const b = buffer.buffered; return b.length ? b.end(b.length - 1) : 0; };
    const ahead = () => end() - (media.currentTime || 0);
    async function trim() {
        const b = buffer.buffered;
        const upTo = (media.currentTime || 0) - KEEP_BEHIND_S;
        if (!b.length || upTo - b.start(0) < TRIM_AT_S - KEEP_BEHIND_S) return;
        const done = settled();
        buffer.remove(0, upTo);
        await done;
    }
    async function append(bytes) {
        await trim();
        if (over()) return;
        const done = settled();
        buffer.appendBuffer(bytes);
        await done;
    }
    const read = async () => {
        let timer = 0;
        const silent = new Promise((_, no) => { timer = setTimeout(() => no(new Error('no sound received')), SILENT_MS); });
        try { return await Promise.race([live.reader.read(), silent]); } finally { clearTimeout(timer); }
    };

    async function pump() {
        let empty = 0;       // openings in a row without a byte
        let onAir = false;   // after a long pause: go to what comes now
        while (!over()) {
            if (idle) { await new Promise((r) => { wake = r; }); wake = null; onAir = true; empty = 0; continue; }
            if (!live) {
                if (empty) await wait(retryMs * 2 ** (empty - 1));
                if (over()) return;
                if (idle) continue;
                live = await open(type);
                if (over()) { if (live) live.abort(); return; }
                if (!live) { if (++empty >= TRIES) throw new Error('the radio no longer answers'); continue; }
            }
            if (ahead() > AHEAD_MAX_S) { await wait(500); continue; }
            let got = null;
            try { got = await read(); } catch { got = null; }
            if (over()) return;
            if (!got || got.done) {
                if (live) live.abort();
                live = null;
                if (!idle && ++empty >= TRIES) throw new Error('the radio no longer answers');
                continue;
            }
            const from = end();
            await append(got.value);
            if (over()) return;
            if (end() > from) {
                empty = 0;
                if (onAir) { onAir = false; try { media.currentTime = from; } catch { /* plays on from where it was */ } }
            }
        }
    }

    const onPause = () => {
        clearTimeout(pauseTimer);
        pauseTimer = setTimeout(() => {
            if (over() || !media.paused) return;
            idle = true;
            if (live) live.abort();
            live = null;
        }, PAUSE_MS);
    };
    const onPlay = () => {
        clearTimeout(pauseTimer);
        if (!idle) return;
        idle = false;
        if (wake) wake();
    };
    function destroy() {
        if (gone) return;
        gone = true;
        clearTimeout(pauseTimer);
        media.removeEventListener('pause', onPause);
        media.removeEventListener('play', onPlay);
        if (live) live.abort();
        live = null;
        if (wake) wake();
        try { dropUrl(address); } catch { /* already */ }
    }

    source.addEventListener('sourceopen', () => {
        if (over()) return;
        try { dropUrl(address); } catch { /* kept until the page closes */ }
        (async () => {
            buffer = source.addSourceBuffer(type);
            // One piece after the other, whatever the time written in them: a stream opened again goes on.
            try { buffer.mode = 'sequence'; } catch { /* the only mode for these types */ }
            try { source.duration = Infinity; } catch { /* set by the first bytes */ }
            await pump();
        })().catch((e) => { if (over()) return; destroy(); onFail(e); });
    }, { once: true });
    media.addEventListener('pause', onPause);
    media.addEventListener('play', onPlay);
    setSrc(address);
    return { destroy };
}
