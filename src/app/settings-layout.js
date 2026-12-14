// The settings at full width on a computer (Lucas, 25 Nov.: « la sidebar des playlists et l'activité des amis
// n'ont rien à faire dans les réglages »): while the route is the settings' (#/settings, #/sources), <html>
// wears `is-settings-route` and settings-layout.css slides both side panels away (playlists-sidebar.js on the
// left, friends-panel.js on the right) and gives the page their room. Their own state (pinned, open, kept on
// this device) is never touched: leaving the settings brings them back as they were. A class only, at load and
// at each hashchange; the left navigation (.kaona__side) stays.

// Its CSS in a browser only (the tests read this file under Node).
if (typeof document !== 'undefined') import('./settings-layout.css').catch(() => {});

const SETTINGS_HEADS = new Set(['settings', 'sources']);

/** The route of a hash is the settings' (« #/settings?tab=general », « #/sources/… »). */
export function isSettingsHash(hash) {
    const head = String(hash || '').replace(/^#\/?/, '').split(/[/?]/)[0];
    return SETTINGS_HEADS.has(head);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined' && document.documentElement) {
    const sync = () => document.documentElement.classList.toggle('is-settings-route', isSettingsHash(location.hash));
    sync();
    window.addEventListener('hashchange', sync);
}
