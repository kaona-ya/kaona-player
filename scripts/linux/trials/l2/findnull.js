// Which element of Kaona Video's page shows « null » during a film (seen at the top left, 14 Nov.).
(() => {
    const d = window.kaonaPlayer.frames.video.document;
    const hits = [];
    const walker = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!/null/.test(n.nodeValue || '')) continue;
        const chain = [];
        for (let el = n.parentElement; el && chain.length < 6; el = el.parentElement) chain.push(el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''));
        hits.push({ text: n.nodeValue.slice(0, 40), chain: chain.join(' < ') });
    }
    console.log('[trial] null-text ' + JSON.stringify(hits));
})();
