// Windows, Linux and the Mac: the window has no title bar of its own
// (tauri.windows.conf.json, tauri.linux.conf.json: decorations off; on the Mac the system's traffic
// lights are hidden by macos.rs). Windows resizes it from its edges by itself; on Linux a press within
// 5 px of an edge starts the resize here (`edges`): WebKitGTK takes the press before Tauri's own
// handler can. Its top edge drags the window (a double click maximizes, both done by Tauri on
// data-tauri-drag-region) and the buttons sit in the top right corner, a little inside it
// (suite-look.css): minimize, maximize or restore, close, as thin strokes on Windows and Linux, as
// three softened dots on the Mac (`mac`: green, yellow, red, close in the corner). Closing goes through
// the usual request, so « Fermer dans la zone de notification » still applies (lib.rs). On a Mac in
// full screen only Thème and Réglages stay (`is-mac-fullscreen`). Before « Réduire », one goes through
// the themes (themes.js), then a cog opens the settings (the sidebar's « Réglages » box is not shown
// then).

import { sheetReserve } from '../../player/sheet-bar.js';
import { THEMES } from './themes.js';

import { t, onLangChange } from './i18n.js';

const GLYPHS = {
    min: '<path d="M0.5 5.5h10"/>',
    max: '<rect x="0.5" y="0.5" width="10" height="10"/>',
    restore: '<rect x="0.5" y="2.5" width="8" height="8"/><path d="M2.5 2.5v-2h8v8h-2"/>',
    close: '<path d="m0.5 0.5 10 10"/><path d="m10.5 0.5-10 10"/>',
    theme: '<circle cx="5.5" cy="5.5" r="5"/><path d="M5.5 0.5a5 5 0 0 1 0 10z" fill="currentColor"/>',
    // « Mise à jour disponible »: an arrow into a tray, beside « Réduire », only while one is waiting.
    update: '<path d="M5.5 0.8v6.2M2.8 4.4l2.7 2.7 2.7-2.7M0.8 8.2v2h9.4v-2"/>',
    settings: '<circle cx="5.5" cy="5.5" r="1.7"/><circle cx="5.5" cy="5.5" r="3.5"/><path d="M5.5 0.3v1.7M5.5 9v1.7M0.3 5.5H2M9 5.5h1.7M1.8 1.8l1.2 1.2M8 8l1.2 1.2M1.8 9.2 3 8M8 3l1.2-1.2"/>',
};
const glyph = (name) => `<svg viewBox="0 0 11 11" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1">${GLYPHS[name]}</svg>`;
// The Mac's dots: a colour, and its symbol drawn on hover of the group (suite-look.css).
const DOTS = { min: '<path d="M1 3h4"/>', max: '<path d="M1 3h4M3 1v4"/>', restore: '<path d="M1 3h4M3 1v4"/>', close: '<path d="m1.2 1.2 3.6 3.6M4.8 1.2 1.2 4.8"/>' };
const dot = (name) => `<i class="k-windot" aria-hidden="true"><svg viewBox="0 0 6 6" width="6" height="6">${DOTS[name]}</svg></i>`;

export async function setupWindowControls(root, { mac = false, edges = false, themes = null, onSettings = null, toast = null } = {}) {
    let win;
    try { win = (await import('@tauri-apps/api/window')).getCurrentWindow(); } catch { return; }
    const bar = document.createElement('div');
    bar.className = 'k-winbar';
    bar.setAttribute('data-tauri-drag-region', '');
    if (mac) bar.classList.add('k-winbar--mac');
    if (mac) {
        // Full screen (⌃⌘F, or the Fenêtre menu): only Thème and Réglages stay (theme.css).
        const full = () => win.isFullscreen().then((on) => root.classList.toggle('is-mac-fullscreen', on)).catch(() => {});
        full();
        win.onResized(full).catch(() => {});
    }
    const labelled = (b, label) => { b.title = label; b.setAttribute('aria-label', label); };
    // The window's own three on a Mac are dots; Thème, Réglages and the update stay strokes.
    const own = new Set(['min', 'max', 'restore', 'close']);
    const draw = (name) => (mac && own.has(name) ? dot(name) : glyph(name));
    const button = (cls, label, name, onclick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'k-winbtn ' + cls;
        labelled(b, label);
        b.innerHTML = draw(name);
        b.addEventListener('click', onclick);
        return b;
    };
    const max = button('k-winbtn--max', t('windowControls.maximize'), 'max', () => win.toggleMaximize().catch(() => {}));
    const min = button('k-winbtn--min', t('windowControls.minimize'), 'min', () => win.minimize().catch(() => {}));
    const shut = button('k-winbtn--close', t('common.close'), 'close', () => win.close().catch(() => {}));
    const buttons = document.createElement('div');
    buttons.className = 'k-winbtns';
    let themeLabel = null;
    let theme = null;
    if (themes) {
        const label = () => {
            const mode = themes.state().mode;
            return t('windowControls.theme', { theme: (THEMES.find(([k]) => k === mode) || THEMES[0])[1] });
        };
        themeLabel = label;
        theme = button('k-winbtn--theme', label(), 'theme', async () => {
            const i = THEMES.findIndex(([k]) => k === themes.state().mode);
            await themes.setMode(THEMES[(i + 1) % THEMES.length][0]);
            theme.title = label();
            theme.setAttribute('aria-label', theme.title);
            // The click says which theme is now on, not only the hover.
            if (toast) toast(t('windowControls.themeNow', { theme: (THEMES.find(([k]) => k === themes.state().mode) || THEMES[0])[1] }), 1800);
        });
        buttons.append(theme);
    }
    if (onSettings) {
        buttons.append(button('k-winbtn--settings', t('common.settings'), 'settings', onSettings));
        root.classList.add('has-winbar-settings');
    }
    // Hidden until an update is waiting (setUpdate, from updates.js through app.js).
    const update = button('k-winbtn--update', '', 'update', () => { if (onUpdate) onUpdate(); });
    update.hidden = true;
    let onUpdate = null;
    let updateVersion = '';
    const labelUpdate = () => labelled(update, t('windowControls.update', { version: updateVersion }));
    buttons.append(update, min, max, shut);
    bar.append(buttons);
    root.append(bar);
    root.classList.add('is-frameless', 'has-winbar');
    // On the sheet they stand on the bar's own line, which ends before them.
    if (document.documentElement.classList.contains('k-sheet')) sheetReserve(buttons);

    // The middle button says what it will do.
    let full = false;
    const sync = async () => {
        const on = await win.isMaximized().catch(() => false);
        if (edges) full = await win.isFullscreen().catch(() => false);
        max.innerHTML = draw(on ? 'restore' : 'max');
        labelled(max, on ? t('windowControls.restore') : t('windowControls.maximize'));
        root.classList.toggle('is-maximized', on);
    };
    sync();
    // Réglages › Langue: the buttons say it in the new language.
    onLangChange(() => { if (!update.hidden) labelUpdate(); labelled(min, t('windowControls.minimize')); labelled(shut, t('common.close')); if (theme) labelled(theme, themeLabel()); sync(); });
    win.onResized(sync).catch(() => {});
    // The window's focus dims the buttons, as Windows does with its own.
    win.onFocusChanged(({ payload }) => root.classList.toggle('is-unfocused', !payload)).catch(() => {});
    if (edges) {
        // Not maximized nor full screen, and never over the window's buttons.
        const edge = (e) => {
            if (root.classList.contains('is-maximized') || full || document.fullscreenElement) return '';
            if (e.target && e.target.closest && e.target.closest('.k-winbtns')) return '';
            return edgeAt(e.clientX, e.clientY, window.innerWidth, window.innerHeight);
        };
        let shown = '';
        window.addEventListener('mousemove', (e) => {
            const dir = edge(e);
            if (dir === shown) return;
            shown = dir;
            document.documentElement.style.cursor = dir ? CURSORS[dir] : '';
        }, { passive: true });
        window.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            const dir = edge(e);
            if (!dir) return;
            e.preventDefault();
            e.stopPropagation();
            win.startResizeDragging(dir).catch(() => {});
        }, true);
    }
    return {
        /** A version waiting (shown, a click runs `onclick`), or none (hidden). */
        setUpdate(version, onclick) {
            updateVersion = version ? String(version) : '';
            onUpdate = updateVersion ? onclick : null;
            update.hidden = !updateVersion;
            if (updateVersion) labelUpdate();
        },
    };
}

const CURSORS = { North: 'n-resize', South: 's-resize', East: 'e-resize', West: 'w-resize', NorthEast: 'ne-resize', NorthWest: 'nw-resize', SouthEast: 'se-resize', SouthWest: 'sw-resize' };

/// The edge or corner a point is on (8 px), as Tauri names them; '' inside.
export function edgeAt(x, y, w, h, border = 8) {
    const ns = y < border ? 'North' : y >= h - border ? 'South' : '';
    const we = x < border ? 'West' : x >= w - border ? 'East' : '';
    return ns + we;
}
