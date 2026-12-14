// Mobile data (Android, iPhone): what Kaona used over mobile data since the
// start of the month, as Android counts it for the app (KaonaData.kt, streams,
// downloads and covers together) or as the iPhone's engine counts its own
// bytes (KaonaNet in KaonaAudio.swift: the music only), and an optional cap. The cap and the day
// the month starts are this phone's (localStorage), never synced.
//
// Past 90 % of the cap: a word, once a month. At the cap, on mobile data, a
// song that is not on the phone is paused with a word; offline songs play on.
import { t as tr } from './i18n.js';

const CAP_KEY = 'kaona:data-cap-mb'; // 0 or nothing: no cap
const DAY_KEY = 'kaona:data-reset-day'; // 1 to 28
const WARNED_KEY = 'kaona:data-warned'; // the period already warned about
const PINCHED_KEY = 'kaona:data-pinched'; // the period already told about the 320 kbit/s

const read = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* private */ } };

/** The start of the current period: day `day` of this month, or of the last one. */
export function periodStart(day, now = new Date()) {
    const d = Math.min(28, Math.max(1, Math.round(day) || 1));
    let start = new Date(now.getFullYear(), now.getMonth(), d);
    if (start > now) start = new Date(now.getFullYear(), now.getMonth() - 1, d);
    return start;
}

/** « 1,2 Go », « 340 Mo » in the interface's language. */
export function formatBytes(bytes) {
    const mb = bytes / 1e6;
    if (mb >= 1000) return tr('dataUsage.gb', { n: (mb / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) });
    return tr('dataUsage.mb', { n: Math.round(mb).toLocaleString() });
}

export function createDataUsage({ platform, library, getPlayer, toast }) {
    const kind = platform && platform.mobile && (platform.os === 'android' || (platform.os === 'ios' && platform.nativeAudio)) ? platform.os : '';
    const supported = !!(kind && typeof platform.audioCommand === 'function');
    let bytes = null; // the last count, null before the first answer
    let pending = null;
    let timer = null;
    let stopped = false; // paused at the cap, this period

    const cap = () => Math.max(0, Number(read(CAP_KEY, 0)) || 0) * 1e6;
    const day = () => Number(read(DAY_KEY, 1)) || 1;
    const since = () => periodStart(day());
    const metered = () => !!(library.quality && library.quality.metered);

    /** Android's count for the period (bytes), asked again. */
    function refresh() {
        if (!supported) return Promise.resolve(null);
        if (pending) return pending;
        pending = new Promise((resolve) => {
            const done = (b) => { clearTimeout(late); pending = null; window.__kaonaData = null; resolve(b); };
            const late = setTimeout(() => done(bytes), 5000);
            window.__kaonaData = (b) => { bytes = Math.max(0, Number(b) || 0); done(bytes); check(); };
            platform.audioCommand('data-usage', { since: since().getTime() });
        });
        return pending;
    }

    function check() {
        const c = cap();
        if (!c || bytes == null) { stopped = false; if (library.quality && typeof library.quality.setPinch === 'function') library.quality.setPinch(false); return; }
        const period = String(since().getTime());
        if (bytes >= c * 0.9 && bytes < c && read(WARNED_KEY, '') !== period) {
            write(WARNED_KEY, period);
            toast(tr('dataUsage.nearCap', { used: formatBytes(bytes), cap: formatBytes(c) }), 6000);
        }
        // The last 10 %: the servers' songs come as mp3 320 on mobile data
        // (stream-quality.js), said once; the files on the phone play as they are.
        const pinch = bytes >= c * 0.9 && bytes < c;
        if (library.quality && typeof library.quality.setPinch === 'function') library.quality.setPinch(pinch);
        if (pinch && metered() && read(PINCHED_KEY, '') !== period) {
            write(PINCHED_KEY, period);
            toast(tr('dataUsage.pinched', { cap: formatBytes(c) }), 7000);
        }
        if (bytes < c) { stopped = false; return; }
        guard();
    }

    // At the cap, on mobile data: a streamed song waits for Wi-Fi.
    function guard() {
        const p = getPlayer();
        if (!p || !metered()) return;
        const s = p.state();
        if (!s.playing || !s.track || library.isOffline(s.track)) return;
        p.pause();
        if (!stopped) toast(tr('dataUsage.capReached', { cap: formatBytes(cap()) }), 7000);
        stopped = true;
    }

    function start() {
        if (!supported) return;
        refresh();
        // Every minute while something plays on mobile data; at once on a
        // new song or a change of network.
        timer = setInterval(() => { const p = getPlayer(); if (p && p.state().playing && metered()) refresh(); }, 60000);
        if (library.quality) library.quality.onChange(() => refresh());
        let last = '';
        const hook = () => {
            const p = getPlayer();
            if (!p) return;
            p.on(() => {
                const s = p.state();
                if (s.track !== last) { last = s.track || ''; if (s.playing && metered() && cap() && bytes != null && bytes >= cap()) guard(); }
            });
        };
        if (getPlayer()) hook(); else setTimeout(hook, 2000);
    }

    return {
        supported,
        kind, // 'android' or 'ios': who counts (the note under the figure)
        start,
        refresh,
        get bytes() { return bytes; },
        get since() { return since(); },
        get capMb() { return cap() / 1e6; },
        setCapMb(mb) { write(CAP_KEY, Math.max(0, Math.round(Number(mb) || 0))); stopped = false; return refresh(); },
        get resetDay() { return day(); },
        setResetDay(d) { write(DAY_KEY, Math.min(28, Math.max(1, Math.round(Number(d) || 1)))); return refresh(); },
        stop() { clearInterval(timer); },
    };
}
