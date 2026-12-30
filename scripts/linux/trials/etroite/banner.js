// Kaona Music's update banner, built by hand as updates.js draws it (showBanner): nothing is asked of the
// server, nothing is downloaded, and its buttons do nothing here.
(() => {
    const w = window.kaonaPlayer.frames.music;
    const d = w && w.document;
    if (!d || !d.body) return console.log('[trial] banner: no Music page');
    if (!d.querySelector('.update-banner')) {
        const banner = d.createElement('div');
        banner.className = 'update-banner';
        banner.setAttribute('role', 'status');
        const text = d.createElement('span');
        text.textContent = 'Kaolu Player 0.2.53-9 est disponible.';
        const install = d.createElement('button');
        install.className = 'btn btn--primary';
        install.textContent = 'Installer et relancer';
        const later = d.createElement('button');
        later.className = 'btn';
        later.textContent = 'Plus tard';
        banner.append(text, install, later);
        d.body.append(banner);
    }
    console.log('[trial] banner shown');
})();
