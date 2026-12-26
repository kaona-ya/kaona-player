// The clips of the demonstration source: music videos listed by a manifest the configuration points to. The address
// is never in the code: it comes from the build (VITE_DEMO_VIDEO_URL) or from kaona-api's public configuration
// (GET /public/app-config → demoVideoUrl). The manifest (GET <address>/clips.json) is
//   { "clips": [ { "id", "title", "artist", "year", "durationSec", "video", "poster", "kind": "clip" | "single",
//                  "overview", "container", "videoCodec" } ] }
// and every address in it is https; "shuffle": false keeps its order (otherwise a new order at each start).
// The clips play in Kaona Player's own player, like any file of the demo catalogue.

import { loadAppConfig, httpsUrl } from './app-config.js';

const ENV = (typeof import.meta !== 'undefined' && import.meta.env) || {};

/** The address of the clips' source: the build's, else kaona-api's public configuration ('' when neither). */
export async function resolveDemoVideoUrl({ apiBase = '', fetchImpl } = {}) {
    const own = httpsUrl(ENV.VITE_DEMO_VIDEO_URL);
    if (own) return own;
    return (await loadAppConfig({ apiBase, fetchImpl })).demoVideoUrl || '';
}

/** The manifest's clips as the specs createDemoItem reads ([] when it does not answer or is not as expected). */
export function clipSpecs(manifest) {
    const list = manifest && Array.isArray(manifest.clips) ? manifest.clips : [];
    const out = [];
    for (const c of list.slice(0, 200)) {
        const video = httpsUrl(c && c.video);
        const id = String((c && c.id) || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
        const title = String((c && c.title) || '').trim().slice(0, 160);
        if (!video || !id || !title) continue;
        const poster = httpsUrl(c.poster);
        out.push({
            rawId: 'clip-' + id,
            title,
            type: 'Movie',
            year: Number(c.year) || null,
            overview: String(c.overview || '').slice(0, 600),
            genres: [c.kind === 'single' ? 'Single' : 'Clip'],
            studios: c.artist ? [String(c.artist).slice(0, 80)] : [],
            directors: [],
            durationSec: Number(c.durationSec) > 0 ? Number(c.durationSec) : 240,
            posterUrl: poster,
            backdropUrl: poster,
            streamUrl: video,
            container: String(c.container || 'MP4').slice(0, 8).toUpperCase(),
            videoCodec: String(c.videoCodec || 'H264').slice(0, 8).toUpperCase(),
        });
    }
    return out;
}

/** The clips in a new order (Fisher-Yates); `random` is a test's own. */
export function shuffledClips(list, random = Math.random) {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
}

/** Reads the manifest ([] on any failure: the demo catalogue is then only the open films). The clips come in a new
 *  order at each start, unless the manifest says "shuffle": false. */
export async function loadDemoClipSpecs({ url, fetchImpl, timeoutMs = 4000, random = Math.random } = {}) {
    const base = httpsUrl(url);
    if (!base) return [];
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : 0;
    try {
        const res = await (fetchImpl || fetch)(base + '/clips.json', { headers: { accept: 'application/json' }, signal: ctl ? ctl.signal : undefined });
        if (!res.ok) return [];
        const manifest = await res.json();
        const list = clipSpecs(manifest);
        return manifest && manifest.shuffle === false ? list : shuffledClips(list, random);
    } catch { return []; } finally { clearTimeout(timer); }
}
