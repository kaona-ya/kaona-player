window.__TAURI_INTERNALS__.invoke('plugin:window|set_fullscreen', { value: false }).then(() => console.log('[trial] fullscreen off'), (e) => console.log('[trial] fullscreen error ' + e));
