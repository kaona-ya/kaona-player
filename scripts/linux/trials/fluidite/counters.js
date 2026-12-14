// mpv's own counters over three windows of 10 s, as the Mac measured (docs/KAONA-PLAYER-MAC.md, 15 Nov.): frames
// dropped, late or mistimed, the screen's rate as mpv knows it and as it measures it, and the film's speed (its
// position against the clock). One line « [trial] fluidite <label> <n> {…} » a window; the label is
// window.__trialLabel (cadence-on.js, cadence-off.js, film25.js).
(async () => {
    const names = ['time-pos', 'frame-drop-count', 'decoder-frame-drop-count', 'vo-delayed-frame-count', 'mistimed-frame-count',
        'display-fps', 'estimated-display-fps', 'vsync-jitter', 'vsync-ratio', 'video-sync', 'interpolation', 'tscale',
        'container-fps', 'estimated-vf-fps', 'speed', 'video-speed-correction', 'hwdec-current', 'current-vo', 'pause'];
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const read = async () => {
        const out = { t: performance.now() };
        for (const name of names) {
            try { out[name] = await invoke('plugin:video|mpv_get_property', { name }); }
            catch (e) { out[name] = 'erreur ' + e; }
        }
        return out;
    };
    const num = (x) => (x == null || x === '' ? NaN : Number(x));
    const label = window.__trialLabel || '24 i/s, cadence cinéma';
    let prev = await read();
    console.log('[trial] fluidite ' + label + ' départ ' + JSON.stringify(prev));
    for (let i = 1; i <= 3; i++) {
        await new Promise((r) => setTimeout(r, 10000));
        const cur = await read();
        const secs = (cur.t - prev.t) / 1000;
        const d = (k) => num(cur[k]) - num(prev[k]);
        console.log('[trial] fluidite ' + label + ' ' + i + ' ' + JSON.stringify({
            secondes: +secs.toFixed(2),
            vitesse: +(d('time-pos') / secs).toFixed(4),
            perdues: d('frame-drop-count'),
            perdues_decodeur: d('decoder-frame-drop-count'),
            en_retard: d('vo-delayed-frame-count'),
            mal_calees: d('mistimed-frame-count'),
            ecran: cur['display-fps'],
            ecran_mesure: cur['estimated-display-fps'],
            gigue: cur['vsync-jitter'],
            rapport: cur['vsync-ratio'],
            synchro: cur['video-sync'],
            interpolation: cur.interpolation,
            film: cur['container-fps'],
            film_mesure: cur['estimated-vf-fps'],
            correction: cur['video-speed-correction'],
            hwdec: cur['hwdec-current'],
            vo: cur['current-vo'],
            pause: cur.pause,
            fenetre: innerWidth + '×' + innerHeight,
        }));
        prev = cur;
    }
})();
