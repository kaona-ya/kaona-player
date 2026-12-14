(async () => {
    try {
        await window.__TAURI_INTERNALS__.invoke('embed_bounds', { x: 400, y: 300, width: 500, height: 300 });
        console.log('[trial] embed_bounds ok');
    } catch (e) { console.log('[trial] embed_bounds error ' + e); }
})();
