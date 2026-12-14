import { readFileSync, unlinkSync } from 'node:fs';
import { defineConfig } from 'vite';

// Tauri sets TAURI_DEV_HOST when the dev server must be reachable from a
// phone or another machine; otherwise the server stays on localhost.
const host = process.env.TAURI_DEV_HOST;

// Tauri injects `app.security.csp` only into the pages it serves itself (the
// production build). In development the page comes from this server, so the
// `devCsp` of tauri.conf.json is sent here as a header: same policy, one source.
const tauriConf = JSON.parse(readFileSync(new URL('./src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
const devCsp = tauriConf.app?.security?.devCsp ?? tauriConf.app?.security?.csp;
const cspHeader = devCsp && typeof devCsp === 'object'
    ? Object.entries(devCsp).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(' ') : v}`).join('; ')
    : devCsp || undefined;

// The phone's dev bridge (src/dev-bridge.js): the page POSTs its console
// errors to /__kaona, and GETs it for a script to run, which is whatever
// .kaona-cmd.js holds at the repo root (consumed once). Dev server only.
function kaonaDevBridge() {
    const cmdFile = new URL('./.kaona-cmd.js', import.meta.url);
    return {
        name: 'kaona-dev-bridge',
        apply: 'serve',
        configureServer(server) {
            server.middlewares.use('/__kaona', (req, res) => {
                if (req.method === 'POST') {
                    let body = '';
                    req.on('data', (c) => { body += c; });
                    req.on('end', () => { console.log('[app] ' + body.slice(0, 6000)); res.end('ok'); });
                    return;
                }
                let script = '';
                try { script = readFileSync(cmdFile, 'utf8'); unlinkSync(cmdFile); } catch { /* nothing queued */ }
                res.setHeader('Content-Type', 'text/plain; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store');
                res.end(script);
            });
        },
    };
}

export default defineConfig({
    clearScreen: false,
    plugins: [kaonaDevBridge()],
    server: {
        port: 1420,
        strictPort: true,
        host: host || false,
        hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
        watch: { ignored: ['**/src-tauri/**'] },
        headers: cspHeader ? { 'Content-Security-Policy': cspHeader } : {},
    },
    envPrefix: ['VITE_', 'TAURI_ENV_*'],
    build: {
        // The webview is WebView2 on Windows, WebKit on macOS, iOS and Linux.
        target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari13',
        minify: process.env.TAURI_ENV_DEBUG ? false : 'esbuild',
        sourcemap: !!process.env.TAURI_ENV_DEBUG,
        rollupOptions: {
            input: {
                main: new URL('./index.html', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
                mini: new URL('./mini.html', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
            },
        },
    },
});
