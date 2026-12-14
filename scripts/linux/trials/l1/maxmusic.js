// « Agrandir » of Kaona Music's window buttons (window-controls.js).
(() => {
    const b = window.kaonaPlayer.frames.music.document.querySelector('.k-winbtns .k-winbtn--max');
    if (b) b.click();
    console.log('[trial] music max ' + (b ? 'clicked' : 'absent'));
})();
