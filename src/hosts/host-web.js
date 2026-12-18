// The browser platform: localStorage for the records, no local folders. The
// server mode (Subsonic) and the Uppwind catalogue work here as in the app.
// Chromium's File System Access API for local folders is a later step.

import { createLocalDb } from '../db/local-db.js';
import { t } from '../app/i18n.js';

export async function createWebPlatform() {
    return {
        kind: 'web',
        mobile: typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent),
        canScanFolders: false,
        canDownload: false,
        async openDb() {
            return createLocalDb({ storageKey: 'kaona:db:v1' });
        },
        async pickFolders() {
            throw new Error(t('hostWeb.folders.needDesktop'));
        },
        async scanFolders() {
            return { tracks: [], errors: [] };
        },
        async watchFolders() {
            return [];
        },
        // No tray, no global shortcuts in a browser tab.
        async onMediaAction() { return () => {}; },
        async openMini() { return false; },
        async sendMini() {},
        async onMiniCommand() { return () => {}; },
        async showMain() {},
        async setTrayTooltip() {},
        async setTrayLabels() {},
        async setCloseToTray() {},
        async setStartHidden() {},
        async setHideDock() {},
        async setMediaKeys() { return []; },
        async setGlobalShortcuts() { return []; },
        async onShortcutFire() { return () => {}; },
        async appVersion() { return ''; },
        async setDiscordPresence() { return false; },
        async checkUpdate() { return null; },
        async installUpdate() {},
        async onUpdateProgress() { return () => {}; },
        async updateWidget() {},
        async onFoldersChanged() {
            return () => {};
        },
        fileUrl(path) {
            return path || '';
        },
        async openExternal(url) {
            window.open(url, '_blank', 'noopener,noreferrer');
        },
        async coversDir() {
            return '';
        },
        // The browser downloads the file instead.
        async saveTextFile(suggestedName, contents) {
            const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = suggestedName;
            document.body.append(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            return suggestedName;
        },
    };
}
