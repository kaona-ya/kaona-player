// The trial's library (before.sh) added as Lucas adds a folder, in Kaona Music's frame.
(async () => {
    window.kaonaPlayer.setMode('music');
    const w = window.kaonaPlayer.frames.music;
    try {
        const home = await w.kaona.platform.homeDir?.() || '/w/home';
        await w.kaona.library.addFolderPaths([home.replace(/\/$/, '') + '/Musique']);
        console.log('[trial] dossier ajouté');
    } catch (e) { console.log('[trial] dossier error ' + e); }
})();
