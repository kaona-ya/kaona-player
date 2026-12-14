// Picks the platform adapter at start-up. Tauri injects a global into its
// webview; its absence means a plain browser.

export function isTauri() {
    return typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window);
}

export async function detectPlatform() {
    if (isTauri()) {
        const m = await import('./hosts/host-tauri.js');
        return m.createTauriPlatform();
    }
    const m = await import('./hosts/host-web.js');
    return m.createWebPlatform();
}
