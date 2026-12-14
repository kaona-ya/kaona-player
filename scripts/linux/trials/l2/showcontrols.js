// The player's controls shown, as a mouse moving over the film would (no pointer under weston without a screen).
(() => {
    const w = window.kaonaPlayer.frames.video;
    const t = w.document.querySelector('.theater') || w.document.body;
    for (let i = 0; i < 3; i++) t.dispatchEvent(new w.MouseEvent('mousemove', { bubbles: true, clientX: 500 + i * 10, clientY: 400 }));
    console.log('[trial] controls shown');
})();
