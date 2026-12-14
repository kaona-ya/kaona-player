// Down one screen in Kaona Video's settings.
(() => {
    const d = window.kaonaPlayer.frames.video.document;
    const scroller = [...d.querySelectorAll('*')].find((el) => el.scrollHeight > el.clientHeight + 50 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) || d.scrollingElement;
    scroller.scrollBy(0, scroller.clientHeight * 0.85);
    console.log('[trial] scroll ' + scroller.scrollTop + '/' + scroller.scrollHeight);
})();
