// « Musique | Vidéo » on the iPhone (docs/PONT-MUSIQUE-VIDEO.md §7): Kaona
// Video asked with canOpenURL, or kaona-video://bascule opened, by
// WidgetBridge.swift ("app-switch"); its answer (installed or not) comes back
// through window.__kaonaVideoThere. No answer in time: not there.
// iOS pauses the other app's sound itself: neither playing nor onResult here.

export function iosAppSwitch(send, { win = typeof window !== 'undefined' ? window : {}, wait = 2000 } = {}) {
    let waiting = [];
    win.__kaonaVideoThere = (there) => { const w = waiting; waiting = []; for (const r of w) r(!!there); };
    const ask = (go) => new Promise((resolve) => {
        let timer = null;
        const done = (v) => { clearTimeout(timer); waiting = waiting.filter((r) => r !== done); resolve(v); };
        timer = setTimeout(() => done(false), wait);
        waiting.push(done);
        Promise.resolve().then(() => send({ type: 'app-switch', go })).catch(() => done(false));
    });
    return {
        available: () => ask(false),
        async go() { if (!(await ask(true))) throw new Error('Kaona Video absente'); },
    };
}
