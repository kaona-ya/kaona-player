// Updates of the app outside any store, as the user sees them: a quiet check
// at start (at most once a day), again each day the desktop app stays open, a banner when a version is waiting, and the
// same check and install from the settings. The work is done in Rust: the
// desktop updater (src-tauri/src/update.rs), Android's APK (android.rs, which
// hands it to Android's installer); this is only the UI.

import { h } from './dom.js';
import { t, onLangChange } from './i18n.js';
import { afterStartup, UPDATE_CHECK_AFTER_MS } from './after-startup.js';
import { PLAYER_NAME } from '../config/brand.js';

const DAY = 86400000;

/**
 * Compares two versions as semver does (the order tauri-plugin-updater uses): 1 when a > b, -1 when a < b,
 * 0 when equal. Numbers compare as numbers (0.2.10 > 0.2.9); a pre-release suffix sorts before its release
 * and its numeric parts compare as numbers too: 0.2.54-24 > 0.2.54-6, 0.2.54-10 > 0.2.54-9, 0.2.54 > 0.2.54-24.
 * A leading « v » and build metadata (+…) are ignored.
 */
export function compareVersions(a, b) {
    const parse = (v) => {
        const clean = String(v == null ? '' : v).trim().replace(/^v/i, '').split('+')[0];
        const dash = clean.indexOf('-');
        const core = dash < 0 ? clean : clean.slice(0, dash);
        const pre = dash < 0 ? '' : clean.slice(dash + 1);
        return { nums: core.split('.').map((n) => Number.parseInt(n, 10) || 0), pre: pre ? pre.split('.') : [] };
    };
    const x = parse(a);
    const y = parse(b);
    for (let i = 0; i < Math.max(x.nums.length, y.nums.length, 3); i++) {
        const d = (x.nums[i] || 0) - (y.nums[i] || 0);
        if (d) return d > 0 ? 1 : -1;
    }
    if (!x.pre.length && !y.pre.length) return 0;
    if (!x.pre.length) return 1;
    if (!y.pre.length) return -1;
    for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
        const p = x.pre[i];
        const q = y.pre[i];
        if (p === undefined) return -1;
        if (q === undefined) return 1;
        const pn = /^\d+$/.test(p);
        const qn = /^\d+$/.test(q);
        if (pn && qn) { const d = Number(p) - Number(q); if (d) return d > 0 ? 1 : -1; continue; }
        if (pn !== qn) return pn ? -1 : 1;
        if (p !== q) return p > q ? 1 : -1;
    }
    return 0;
}

/**
 * The release notes as 3 or 4 short bullets at most (hand-over note 24 §2.3): one per line or « - » item, the
 * Markdown marks and headings dropped, each cut at `max` characters on a word.
 */
export function shortNotes(text, { count = 4, max = 90 } = {}) {
    const lines = String(text || '')
        .split(/\r?\n|\s+[•·]\s+/)
        .map((l) => l.replace(/^\s*(?:[-*+•·]|\d+[.)])\s+/, '').replace(/[*_`]+/g, '').trim())
        .filter((l) => l && !/^#{1,6}\s/.test(l) && !/^(?:notes?|changelog|nouveautés)\s*:?$/i.test(l));
    return lines.slice(0, Math.max(0, Math.min(4, count))).map((l) => {
        if (l.length <= max) return l;
        const cut = l.slice(0, max - 1);
        const sp = cut.lastIndexOf(' ');
        return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.–-]+$/, '') + '…';
    });
}
const HOUR = 3600000;
/** How long « À jour » stands on a check: past it, Réglages › Mises à jour asks again on its own. */
export const UP_TO_DATE_FOR_MS = 10 * 60000;
// What update.rs answers when the server sends nothing any more (STALLED).
const STALLED = /^rien reçu depuis 60 secondes/;
// What Android answers when the user did not let the app install apps (KaonaPlugin.kt, code « permission »).
const NOT_ALLOWED = /^\[permission\]/;

// `appName`: the name the banner gives (Kaolu Player in its Music mode, app.js's APP_NAME).
// The first quiet check starts UPDATE_CHECK_AFTER_MS after the launch (after-startup.js). The user's own « Rechercher » is at once.

// `onAvailable(found | null)`: after each check that answered (the window bar's icon, 8 Dec.).
export function createUpdates({ platform, db, toast, appName = PLAYER_NAME, every = (f, ms) => setInterval(f, ms), onAvailable = null }) {
    let available = null; // { version, current, notes }
    // The last check that answered: { at, version } when nothing newer (« À jour · vX.Y.Z »), else null.
    let upToDate = null;
    let installing = false;
    let banner = null;
    let askedAt = 0; // the last check that started, answered or not

    function showBanner() {
        if (!available || banner) return;
        banner = h('div', { class: 'update-banner', role: 'status' },
            h('span', null, t('updates.available', { app: appName, version: available.version })),
            h('div', { class: 'update-banner__acts' },
                h('button', { class: 'btn btn--primary', onclick: () => install() }, platform.desktop ? t('updates.installRestart') : t('updates.install')),
                h('button', { class: 'btn', onclick: () => hideBanner(), 'aria-label': t('updates.later') }, t('updates.later'))));
        document.body.append(banner);
    }
    function hideBanner() { if (banner) { banner.remove(); banner = null; } }
    // Réglages › Langue: a banner on screen is drawn again in the new language.
    onLangChange(() => { if (banner) { hideBanner(); showBanner(); } });

    // `quiet`: no message when there is nothing new or the server is away.
    async function check({ quiet = false } = {}) {
        if (!platform.canUpdate || typeof platform.checkUpdate !== 'function') return null;
        askedAt = Date.now();
        try {
            const found = await platform.checkUpdate();
            const current = (found && found.current) || (typeof platform.appVersion === 'function' ? await platform.appVersion().catch(() => '') : '');
            // Only a version strictly newer is an update (the same one, or an older one, never is).
            available = found && found.version && (!current || compareVersions(found.version, current) > 0) ? found : null;
            await db.settings.set('updates:lastCheck', Date.now());
            // What that check found (a version, or '' for nothing newer): the settings say « À jour » after a restart only from it.
            await db.settings.set('updates:lastFound', available ? String(available.version) : '');
            upToDate = available ? null : { at: Date.now(), version: current };
            if (onAvailable) { try { onAvailable(available); } catch { /* the bar only */ } }
            if (available) showBanner();
            else if (!quiet) toast(current ? t('kp.updates.upToDate', { v: current }) : t('updates.upToDate'));
            return available;
        } catch (e) {
            upToDate = null;
            if (!quiet) toast(t('updates.checkFailed', { msg: e.message || e }));
            return null;
        }
    }

    async function install() {
        if (installing) return;
        installing = true;
        hideBanner();
        toast(t('updates.downloading'), 4000);
        let off = null;
        let failed = false;
        try {
            // Android may close the app while the user is in its settings: the next start offers this version again.
            if (!platform.desktop && available) await db.settings.set('updates:pending', String(available.version));
            off = await platform.onUpdateProgress(({ received, total }) => {
                if (total) toast(t('updates.progress', { pct: Math.round((received / total) * 100) }), 1500);
            });
            // The desktop restarts at the end; Android shows its installer.
            await platform.installUpdate();
        } catch (e) {
            failed = true;
            const msg = String(e.message || e);
            const why = STALLED.test(msg) ? t('updates.stalled') : NOT_ALLOWED.test(msg) ? t('updates.notAllowed') : msg;
            toast(t('updates.failed', { msg: why }), 6000);
        } finally {
            installing = false;
            if (off) off();
            if (!platform.desktop) await db.settings.set('updates:pending', '').catch(() => {});
            // Not installed: the banner comes back.
            if (failed) showBanner();
        }
    }

    // A quiet check if the last one is a day old, unless the user turned it off.
    async function due() {
        if (available || installing) return false;
        if (!(await db.settings.get('updates:auto', true))) return false;
        const last = await db.settings.get('updates:lastCheck', 0);
        if (Date.now() - last < DAY) return false;
        await check({ quiet: true });
        return true;
    }

    // Réglages › Mises à jour on screen: a quiet check when the last one no longer stands (UP_TO_DATE_FOR_MS), unless the
    // user turned the automatic ones off. True when it answered. A server that does not is asked again after a minute.
    async function refresh() {
        if (!platform.canUpdate || available || installing || Date.now() - askedAt < 60000) return false;
        if (!(await db.settings.get('updates:auto', true))) return false;
        const last = await db.settings.get('updates:lastCheck', 0);
        if (Date.now() - last < UP_TO_DATE_FOR_MS) return false;
        await check({ quiet: true });
        return !!(available || upToDate);
    }

    // At start, then every hour while the desktop app runs: it stays open for
    // days in the tray or the Mac's menu bar, and the hour also catches the
    // computer waking up from sleep.
    async function startup() {
        if (!platform.canUpdate) return;
        if (platform.desktop) every(() => { due().catch(() => {}); }, HOUR);
        // A version found by a check of the last 24 h (no new check now): the window bar's icon says it still.
        // The install asks the server again (update.rs), so an old answer never installs anything stale.
        if (onAvailable) {
            const found = String(await db.settings.get('updates:lastFound', '') || '');
            const current = typeof platform.appVersion === 'function' ? await platform.appVersion().catch(() => '') : '';
            if (found && current && compareVersions(found, current) > 0) {
                available = available || { version: found, current };
                try { onAvailable(available); } catch { /* the bar only */ }
            }
        }
        // An installation that was under way when the app closed: offered again, without waiting for the next check.
        const pending = String(await db.settings.get('updates:pending', '') || '');
        if (pending) {
            const current = typeof platform.appVersion === 'function' ? await platform.appVersion().catch(() => '') : '';
            if (current && compareVersions(pending, current) > 0) {
                available = available || { version: pending, current };
                showBanner();
            } else await db.settings.set('updates:pending', '');
        }
        if (!(await db.settings.get('updates:auto', true))) return;
        const last = await db.settings.get('updates:lastCheck', 0);
        if (Date.now() - last < DAY) return;
        afterStartup(() => check({ quiet: true }), UPDATE_CHECK_AFTER_MS);
    }

    return { check, install, startup, due, refresh, get available() { return available; }, get upToDate() { return upToDate; } };
}
