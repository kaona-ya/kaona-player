// Digging's page (embed.rs) at a place of the window, over Kaona's page: the window's layers (gtk_layers.rs).
(async () => {
    try {
        const made = await window.__TAURI_INTERNALS__.invoke('embed_show', { url: 'https://www.example.com/mydiscover', x: 200, y: 150, width: 700, height: 450 });
        console.log('[trial] embed_show ' + made);
    } catch (e) { console.log('[trial] embed_show error ' + e); }
})();
