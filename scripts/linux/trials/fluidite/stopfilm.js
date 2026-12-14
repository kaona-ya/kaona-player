// Leaving the film as with the keyboard: Échap in Kaona Video's page.
(() => {
    const w = window.kaonaPlayer.frames.video;
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    console.log('[trial] escape');
})();
