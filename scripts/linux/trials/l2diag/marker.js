// A red block in Kaona Video's page, over the film: is the page drawn over it?
(() => {
    const d = window.kaonaPlayer.frames.video.document;
    const m = d.createElement('div');
    m.id = 'kp-trial-marker';
    m.style.cssText = 'position:fixed;left:100px;top:100px;width:200px;height:100px;background:#ff0000;z-index:2147483647;pointer-events:none';
    d.body.appendChild(m);
    console.log('[trial] marker added');
})();
