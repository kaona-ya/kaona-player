// How good a server's music is on this device: one quality on Wi-Fi (or a
// wire), one on mobile data, one for the titles downloaded. A server above
// the cap transcodes (Jellyfin, Subsonic); « origine » sends the file as it is.
// These settings stay on the device: a phone and a desktop want different ones.
//
// Mobile data: the Android app and the iPhone ask the system whether the
// network is metered (platform.onNetwork, which sees through a VPN); elsewhere
// the browser's navigator.connection says 'cellular' when it knows.

import { t } from './i18n.js';

// The choices, in the interface's language.
export const qualityOptions = () => [
    ['orig', t('streamQuality.orig')],
    ['320', '320 kbit/s'],
    ['192', '192 kbit/s'],
    ['128', '128 kbit/s'],
    ['96', '96 kbit/s'],
];

// The file as it is everywhere by default, mobile data included (Lucas,
// 1 Nov.: no compressed mp3 unless asked); Settings › Données mobiles shows
// what it costs this month on a phone (data-usage.js).
export const QUALITY_DEFAULTS = { 'quality:wifi': 'orig', 'quality:mobile': 'orig', 'quality:offline': 'orig' };

const kbps = (v) => (v === 'orig' ? 0 : Number(v) || 0);

export function createStreamQuality({ db, platform = {} } = {}) {
    const values = { ...QUALITY_DEFAULTS };
    let metered = false;
    let pinched = false; // the last 10 % of the month's mobile data cap (data-usage.js)
    let watching = false;
    const listeners = new Set();
    const setMetered = (m) => {
        if (metered === !!m) return;
        metered = !!m;
        for (const cb of listeners) { try { cb(metered); } catch { /* a listener's own */ } }
    };

    function watch() {
        if (watching) return;
        watching = true;
        if (typeof platform.onNetwork === 'function') {
            platform.onNetwork(({ metered: m }) => setMetered(m));
            return;
        }
        const c = typeof navigator !== 'undefined' ? navigator.connection : null;
        if (!c) return;
        const read = () => setMetered(c.type === 'cellular');
        read();
        if (typeof c.addEventListener === 'function') c.addEventListener('change', read);
    }

    return {
        async load() {
            for (const [k, d] of Object.entries(QUALITY_DEFAULTS)) values[k] = String(await db.settings.get(k, d));
            watch();
        },
        get: (key) => values[key],
        async set(key, value) {
            if (!(key in QUALITY_DEFAULTS)) return;
            values[key] = String(value);
            await db.settings.set(key, String(value));
        },
        get metered() { return metered; },
        /** cb(metered) when the network goes from Wi-Fi to mobile data, or back. */
        onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },
        /** The month's cap is nearly spent: on mobile data, at most 320 kbit/s until it starts over. */
        setPinch(on) { pinched = !!on; },
        get pinched() { return pinched; },
        /** The cap of a stream now, in kbit/s; 0 for the file as it is. */
        stream: () => {
            const v = kbps(values[metered ? 'quality:mobile' : 'quality:wifi']);
            if (!metered || !pinched) return v;
            return v > 0 ? Math.min(v, 320) : 320;
        },
        /** The cap of a download, in kbit/s; 0 for the file as it is. */
        download: () => kbps(values['quality:offline']),
    };
}
