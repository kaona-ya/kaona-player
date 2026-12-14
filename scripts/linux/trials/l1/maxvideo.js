// « Agrandir » of Kaona Video's band, as added by frame-boot.js on Linux (clicked by the page, not the mouse).
(() => {
    const b = window.kaonaPlayer.frames.video.document.querySelector('.k-winbar__ctl .k-winbtn--max');
    if (b) b.click();
    console.log('[trial] video max ' + (b ? 'clicked' : 'absent'));
})();
