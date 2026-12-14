window.__TAURI_INTERNALS__.invoke('plugin:window|set_fullscreen', { value: true }).then(() => console.log('[trial] fullscreen on'), (e) => console.log('[trial] fullscreen error ' + e));
