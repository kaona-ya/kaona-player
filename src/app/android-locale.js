// Kaona's language in Android's settings (Settings › Apps › Kaona Music ›
// Language, Android 13+), in step with Réglages › Langue (KaonaLocale.kt).
//
// The page keeps the last language it gave Android. When Android says another
// one, it was changed there, and Réglages takes it (synced with the account
// like any change); otherwise Réglages wins and Android is told. « Automatique »
// is Android's "System default" (an empty tag). Checked at start, when the
// setting changes and when Kaona comes back on screen (from Android's settings).

import { LANGS, getLangSetting, setLangSetting, setSystemLang, onLangSettingChange } from './i18n.js';

const KEY = 'kaona:android-locale';

export const toTag = (setting) => (setting === 'auto' ? '' : setting);
export const fromTag = (tag) => (tag === '' ? 'auto' : LANGS.includes(tag) ? tag : null);

/** What to do with Android's tag: take it into Réglages, tell Android, or nothing. */
export function decide(tag, last, setting) {
    const want = toTag(setting);
    if (last != null && tag !== last && fromTag(tag) != null) return { adopt: fromTag(tag) };
    if (tag !== want) return { push: want };
    return {};
}

export function createAndroidLocale({ platform, db }) {
    const on = !!(platform && platform.mobile && platform.os === 'android' && typeof platform.audioCommand === 'function');
    let busy = false;
    // audioCommand is fire-and-forget: the answer comes back by window.__kaonaLocale.
    const send = (cmd, args) => { try { platform.audioCommand(cmd, args); } catch { /* no bridge */ } };

    const ask = () => new Promise((resolve) => {
        const late = setTimeout(() => { window.__kaonaLocale = null; resolve(null); }, 3000);
        window.__kaonaLocale = (tag, system) => {
            clearTimeout(late); window.__kaonaLocale = null;
            setSystemLang(String(system || ''));
            resolve(String(tag || ''));
        };
        send('app-locale', {});
    });
    const last = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
    const remember = (tag) => { try { localStorage.setItem(KEY, tag); } catch { /* private */ } };

    async function sync() {
        if (!on || busy) return;
        busy = true;
        try {
            const tag = await ask();
            if (tag == null) return;   // before Android 13: no such setting
            const d = decide(tag, last(), getLangSetting());
            if (d.adopt) {
                await db.settings.set('ui:lang', d.adopt);
                setLangSetting(d.adopt);
                remember(tag);
            } else if (d.push != null) {
                send('set-app-locale', { tag: d.push });
                remember(d.push);
            } else remember(tag);
        } finally { busy = false; }
    }

    function start() {
        if (!on) return;
        sync();
        // Also from « Automatique » to the same language, which onLangChange misses.
        onLangSettingChange(() => sync());
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
    }

    return { start, sync };
}
