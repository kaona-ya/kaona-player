// The shell's pill (« Musique | Vidéo ») at start, every 200 ms for 4 s: waiting (hidden), docked on the bar, where;
// then the bar's tabs in order and the cog's opacity (retours de Lucas du 17 nov., venus de Windows).
(() => {
    const root = document.documentElement;
    const pill = document.getElementById('player-switch');
    const seen = [];
    const t0 = Date.now();
    const tick = setInterval(() => {
        const b = pill ? pill.getBoundingClientRect() : null;
        const vis = pill ? getComputedStyle(pill).visibility + '/' + getComputedStyle(pill).opacity : '-';
        seen.push([Date.now() - t0, root.hasAttribute('data-pill-wait') ? 'attend' : 'montrée', root.hasAttribute('data-pill-docked') ? 'barre' : 'milieu', b ? Math.round(b.left) : null, vis]);
        if (Date.now() - t0 > 4000) {
            clearInterval(tick);
            console.log('[trial] pilule ' + JSON.stringify(seen));
            try {
                const d = window.kaonaPlayer.frames.music.document;
                const tabs = [...d.querySelectorAll('#sidebar .nav__item')].map((a) => (a.textContent || a.getAttribute('aria-label') || '').trim()).filter(Boolean);
                const cog = d.querySelector('.desk-right .nav__item .nav__icon');
                console.log('[trial] barre ' + JSON.stringify({ onglets: tabs, rouage: cog ? getComputedStyle(cog).opacity : null }));
            } catch (e) { console.log('[trial] barre erreur ' + e); }
        }
    }, 200);
})();
