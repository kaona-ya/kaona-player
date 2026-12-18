// The demonstration sources: what an app with no server of its own has to listen to and watch. Their addresses are
// never in the code: they come from the build's environment (config/services.js) or, failing that, from the public
// configuration of kaona-api (GET /public/app-config: { demoMusicUrl, demoVideoUrl, movieRelayUrl }). Without an
// address, nothing is added and nothing is asked again before the next start.

import { services, serviceUrl } from '../config/services.js';

const KEYS = { demoMusicUrl: 'demoMusic', demoVideoUrl: 'demoVideo', movieRelayUrl: 'movieRelay' };
let remote = null;
let pending = null;

const httpsOnly = (v) => {
    const s = String(v || '').trim().replace(/\/+$/, '');
    try { return new URL(s).protocol === 'https:' ? s : ''; } catch { return ''; }
};

/** The public configuration of kaona-api, once per start ({} when there is none or it does not answer). */
export function loadAppConfig({ fetchImpl } = {}) {
    if (remote) return Promise.resolve(remote);
    if (pending) return pending;
    const url = serviceUrl('api', '/public/app-config');
    if (!url) return Promise.resolve({});
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    pending = (async () => {
        try {
            const res = await doFetch(url, { headers: { accept: 'application/json' } });
            if (!res.ok) return {};
            const body = await res.json();
            const out = {};
            for (const [k, name] of Object.entries(KEYS)) { const v = httpsOnly(body && body[k]); if (v) out[name] = v; }
            remote = out;
            return out;
        } catch { return {}; } finally { pending = null; }
    })();
    return pending;
}

/** One configured address: the build's, else kaona-api's ('' when neither). */
export async function configuredUrl(name, opts) {
    const own = services()[name];
    if (own) return own;
    const cfg = await loadAppConfig(opts);
    return cfg[name] || '';
}

/** Adds the demonstration music catalogue when there is none yet (never throws: a catalogue out of reach is left). */
export async function seedDemoMusic({ library, fetchImpl }) {
    try {
        const url = await configuredUrl('demoMusic', { fetchImpl });
        if (url) await library.ensureDemoCatalogue(url);
    } catch (e) { console.warn('[demo]', e && e.message ? e.message : e); }
}

/** Test hook. */
export function resetAppConfig() { remote = null; pending = null; }
