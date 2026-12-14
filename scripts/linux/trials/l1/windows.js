// The app's windows, as Tauri lists them.
(async () => {
    try {
        const all = await window.__TAURI_INTERNALS__.invoke('plugin:window|get_all_windows');
        console.log('[trial] windows ' + JSON.stringify(all));
    } catch (e) { console.log('[trial] windows error ' + e); }
})();
