// Kaona Video's « cadence cinéma » on, its default (mpv.rs, cinema_cadence: true), set on mpv directly.
(async () => {
    const set = (name, value) => window.__TAURI_INTERNALS__.invoke('plugin:video|mpv_set_property', { name, value });
    try {
        await set('video-sync', 'display-resample');
        await set('interpolation', 'yes');
        await set('tscale', 'oversample');
        console.log('[trial] cadence cinéma : oui');
    } catch (e) { console.log('[trial] cadence error ' + e); }
    window.__trialLabel = (window.__trialFilm || '').includes('25') ? '25 i/s, cadence cinéma' : '24 i/s, cadence cinéma';
})();
