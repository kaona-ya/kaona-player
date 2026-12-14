import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const host = process.env.TAURI_DEV_HOST;

const tauriConf = JSON.parse(readFileSync(new URL('./src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
const devCsp = tauriConf.app?.security?.devCsp ?? tauriConf.app?.security?.csp;
const cspHeader = devCsp && typeof devCsp === 'object'
    ? Object.entries(devCsp).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(' ') : v}`).join('; ')
    : devCsp || undefined;

export default defineConfig({
    clearScreen: false,
    server: {
        port: 1422,
        strictPort: true,
        host: host || false,
        hmr: host ? { protocol: 'ws', host, port: 1423 } : undefined,
        watch: { ignored: ['**/src-tauri/**'] },
        headers: cspHeader ? { 'Content-Security-Policy': cspHeader } : {},
    },
    envPrefix: ['VITE_', 'TAURI_ENV_*'],
    // La version de l'appli (tauri.conf.json), annoncée à Jellyfin.
    define: { __KAONA_VERSION__: JSON.stringify(tauriConf.version || '') },
    build: {
        target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari13',
        minify: process.env.TAURI_ENV_DEBUG ? false : 'esbuild',
        sourcemap: !!process.env.TAURI_ENV_DEBUG,
    },
});
