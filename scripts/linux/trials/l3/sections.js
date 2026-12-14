// The headings and the rows' labels of Kaona Video's settings as shown (Réglages › Vidéo), to find what Linux has not.
(() => {
    const d = window.kaonaPlayer.frames.video.document;
    const texts = [...d.querySelectorAll('h1, h2, h3, h4, .settings-row__label, .row__label, label, .setting__title, .set-title, [class*="title"]')]
        .filter((el) => el.offsetParent !== null)
        .map((el) => (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 70))
        .filter(Boolean);
    console.log('[trial] sections ' + JSON.stringify([...new Set(texts)].slice(0, 120)));
})();
