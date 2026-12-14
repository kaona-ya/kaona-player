// What paints at the window's middle: each element up from there whose background is not transparent,
// in Kaona Video's page, then in the shell.
(() => {
    const out = {};
    const walk = (doc, x, y) => {
        const seen = [];
        for (let el = doc.elementFromPoint(x, y); el; el = el.parentElement) {
            const s = doc.defaultView.getComputedStyle(el);
            const bg = s.backgroundColor;
            const img = s.backgroundImage;
            if ((bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') || (img && img !== 'none') || s.opacity !== '1') {
                seen.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : ''} bg=${bg}${img !== 'none' ? ' img=' + img.slice(0, 60) : ''}${s.opacity !== '1' ? ' op=' + s.opacity : ''}`);
            }
        }
        return seen;
    };
    const v = window.kaonaPlayer.frames.video;
    out.size = [innerWidth, innerHeight];
    out.video = walk(v.document, v.innerWidth / 2, v.innerHeight / 2);
    out.shell = walk(document, innerWidth / 2, innerHeight / 2);
    console.log('[trial] probe ' + JSON.stringify(out));
})();
