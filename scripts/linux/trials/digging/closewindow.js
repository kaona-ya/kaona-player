// The window closed (not to the tray: the setting is off in a fresh profile): mpv goes first (video::shutdown).
window.__TAURI_INTERNALS__.invoke('plugin:window|close').then(() => console.log('[trial] close asked'), (e) => console.log('[trial] close error ' + e));
