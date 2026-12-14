(async () => {
    try { await window.__TAURI_INTERNALS__.invoke('embed_hide'); console.log('[trial] embed_hide ok'); } catch (e) { console.log('[trial] embed_hide error ' + e); }
})();
