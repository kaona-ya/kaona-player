// Development only (started from main.js when import.meta.env.DEV, served by
// the Vite plugin in vite.config.js). On a phone there is no devtools window
// to open from the desk, so the page sends its console errors to the dev
// server's console, and runs a script dropped in `.kaona-cmd.js` at the repo
// root, posting the result back. Nothing of this exists in a production build.

const url = (import.meta.env.BASE_URL || '/') + '__kaona';
const send = (kind, text) => fetch(url, { method: 'POST', body: `${kind} ${text}` }).catch(() => {});

function fmt(v) {
    if (v instanceof Error) return v.stack || v.message;
    if (typeof v === 'string') return v;
    try { return JSON.stringify(v); } catch { return String(v); }
}

export function startDevBridge() {
    const error = console.error.bind(console);
    const warn = console.warn.bind(console);
    console.error = (...a) => { error(...a); send('error', a.map(fmt).join(' ')); };
    console.warn = (...a) => { warn(...a); send('warn', a.map(fmt).join(' ')); };
    window.addEventListener('error', (e) => send('error', `${e.message} @ ${e.filename}:${e.lineno}`));
    window.addEventListener('unhandledrejection', (e) => send('rejection', fmt(e.reason)));
    send('hello', navigator.userAgent);

    let busy = false;
    setInterval(async () => {
        if (busy || !window.kaona) return; // scripts expect the app to be up
        busy = true;
        try {
            const r = await fetch(url, { cache: 'no-store' });
            const script = await r.text();
            if (script.trim()) {
                let out;
                try { out = await new Function(`return (async () => {${script}\n})()`)(); } catch (e) { out = 'ERR ' + (e && e.name ? e.name + ': ' + e.message : e) + '\n' + ((e && e.stack) || ''); }
                send('result', fmt(out === undefined ? 'undefined' : out));
            }
        } catch { /* the dev server is away */ }
        busy = false;
    }, 1500);
}
