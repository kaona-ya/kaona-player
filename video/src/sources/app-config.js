// The public configuration of kaona-api (GET /public/app-config): the addresses the app does not carry itself.
//   { demoVideoUrl, movieRelayUrl }   (every address is https; anything else is dropped)
// Read once per start; nothing when there is no kaona-api address or it does not answer.

const ENV = (typeof import.meta !== 'undefined' && import.meta.env) || {};

export const httpsUrl = (v) => {
    const s = String(v || '').trim().replace(/\/+$/, '');
    try { return new URL(s).protocol === 'https:' ? s : ''; } catch { return ''; }
};

let cached = null;

export async function loadAppConfig({ apiBase = '', fetchImpl } = {}) {
    if (cached) return cached;
    const api = String(apiBase || ENV.VITE_KAONA_API || '').replace(/\/+$/, '');
    if (!api) return {};
    try {
        const res = await (fetchImpl || fetch)(api + '/public/app-config', { headers: { accept: 'application/json' } });
        if (!res.ok) return {};
        const body = (await res.json()) || {};
        cached = { demoVideoUrl: httpsUrl(body.demoVideoUrl), movieRelayUrl: httpsUrl(body.movieRelayUrl) };
        return cached;
    } catch { return {}; }
}

/** Test hook. */
export function resetAppConfig() { cached = null; }
