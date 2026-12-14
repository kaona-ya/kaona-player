// Inside Kaona Player: say to the shell when something covers this page, so
// that its « Musique | Vidéo » pill (drawn above this frame, player/shell.js)
// goes away under it. Lucas, 13 nov.: « juste par dessus file on voit la
// pilule musique et vidéo. Je pense que c'est peut-être pas pertinent
// d'afficher cette pilule par-dessus. »
//
// Nothing is counted (no « opened » and « closed » to keep in step): the
// answer is read from the page each time its classes or its layers change, so
// a screen closed by a drag, by Escape, by a route or by a tab cannot leave
// the pill hidden.

// The « now playing » screen (this device's, another device's), a sheet of
// actions (mobile.js openActionSheet), a dialog (dialog.sheet, shown with
// showModal), a question (dialog.js), the drawer (app.js setMenu). And what takes the whole window behind a veil
// (Lucas, 21 Nov.: « la pilule Musique | Vidéo reste visible par-dessus » a cover opened large): the cover in the
// middle of the window (cover-zoom.js), the keyboard shortcuts and the command palette (.keys-veil). Each is in
// the page only while it shows.
export const COVER_SELECTOR = [
    '.mp-npfs.is-on',
    '.k-rnp.is-on',
    '.asheet-wrap.is-on',
    'dialog[open]',
    '.ask-veil',
    '#kaona.is-menu-open',
    // The messages on a phone (inbox.js): full screen.
    '.kinbox.is-open.is-full',
    '.k-czoom',
    '.keys-veil',
].join(', ');

export function isCovered(doc) {
    try { return !!doc.querySelector(COVER_SELECTOR); } catch { return false; }
}

// `shell()` gives window.parent.kaonaPlayer or null, asked each time: this
// frame can start before the shell's module has run (frame-boot.js).
export function watchCover({ doc = document, win = window, shell } = {}) {
    if (typeof win.MutationObserver !== 'function' || !doc.body) return () => {};
    let said = null;
    let queued = false;
    const tell = () => {
        queued = false;
        const on = isCovered(doc);
        // The shell reads this when it wires the frame (after our first word, or before it).
        win.__kaonaCovered = on;
        if (on === said) return;
        try {
            const s = shell();
            if (s && typeof s.setCovered === 'function') { s.setCovered('music', on); said = on; }
        } catch { /* no shell above: Kaona Music alone */ }
    };
    // One look per burst of changes (a list that fills changes hundreds of nodes).
    const later = () => { if (!queued) { queued = true; Promise.resolve().then(tell); } };
    const watch = new win.MutationObserver(later);
    watch.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'open'] });
    tell();
    return () => watch.disconnect();
}
