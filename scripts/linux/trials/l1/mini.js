// Kaona Music's mini-player (Ctrl+Maj+M in the Music frame): a window of its own, with Tauri's own scripts.
(() => {
    const w = window.kaonaPlayer.frames.music;
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'M', ctrlKey: true, shiftKey: true, bubbles: true }));
    console.log('[trial] mini asked');
})();
