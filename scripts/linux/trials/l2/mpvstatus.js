// What the plugin « video » says of libmpv (mpv_status).
(async () => {
    try {
        const s = await window.__TAURI_INTERNALS__.invoke('plugin:video|mpv_status');
        console.log('[trial] mpv_status ' + JSON.stringify(s));
    } catch (e) { console.log('[trial] mpv_status error ' + e); }
})();
