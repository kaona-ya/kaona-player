// Home in Kaona Music's frame, and what its tiles and shelves measure (accueil A : three rows that scroll sideways).
(() => {
    const w = window.kaonaPlayer.frames.music;
    const d = w.document;
    if (!/#\/home/.test(w.location.hash)) w.location.hash = '#/home';
    setTimeout(() => {
        const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; };
        const tiles = d.querySelector('.page--home > .tiles');
        const arts = [...d.querySelectorAll('.page--home > .tiles .tile__art')].slice(0, 3).map(r);
        const shelves = [...d.querySelectorAll('.home__shelf-head')].map((h) => (h.textContent || '').trim().slice(0, 40));
        console.log('[trial] accueil ' + JSON.stringify({
            layout: d.documentElement.dataset.deskLayout,
            titres: w.kaona.library.tracks?.length,
            hero: r(d.querySelector('.desk-hero')), heroGrid: !!d.querySelector('.desk-hero .mix-art__img'),
            tuiles: tiles ? tiles.children.length : 0, tuilesBoite: r(tiles), tuilesDefile: tiles ? tiles.scrollWidth > tiles.clientWidth : null,
            tuile: r(d.querySelector('.page--home > .tiles .tile')), pochettes: arts,
            etageres: shelves, toutVoir: d.querySelectorAll('.home__shelf-all').length,
            rangee: r(d.querySelector('.grid--row')), rangeeDefile: (() => { const g = d.querySelector('.grid--row'); return g ? g.scrollWidth > g.clientWidth : null; })(),
        }));
    }, 1500);
})();
