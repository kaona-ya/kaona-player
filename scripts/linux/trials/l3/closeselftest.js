// The self-test's box covers the page: closed before the window is handled.
(() => {
    const box = document.getElementById('player-selftest');
    if (box) box.remove();
    console.log('[trial] selftest box ' + (box ? 'closed' : 'absent'));
})();
