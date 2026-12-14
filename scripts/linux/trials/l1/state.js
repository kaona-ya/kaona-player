// What the shell and its two frames say of themselves (L1 trial).
(() => {
    const kp = window.kaonaPlayer;
    const frame = (m) => {
        try {
            const w = kp.frames[m];
            if (!w) return null;
            const d = w.document;
            return {
                boot: w.__kaonaFrameBoot,
                href: String(w.location.href),
                winctl: !!(d.body && d.body.classList.contains('has-winctl')),
                desk: d.documentElement.dataset.kpDesk || null,
                layout: d.documentElement.getAttribute('data-desk-layout'),
                title: d.title,
            };
        } catch (e) { return String(e); }
    };
    console.log('[trial] state ' + JSON.stringify({ mode: kp.mode, ua: navigator.userAgent, size: [innerWidth, innerHeight], music: frame('music'), video: frame('video'), build: kp.buildInfo }));
})();
