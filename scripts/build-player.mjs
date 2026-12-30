// Kaolu Player: the web half, built into dist-player/ (docs/KAONA-PLAYER.md).
//
//   node scripts/build-player.mjs [--date <text>] [--platform <ios|windows|linux|…>] [--selftest]
//
//   dist-player/index.html, shell.js, shell-lib.js, shell.css   the shell (player/)
//   dist-player/frame-boot.js                                   first script of each frame
//   dist-player/music/                                          Kaona Music, this worktree, base /music/
//   dist-player/video/                                          Kaona Video, base /video/
//   dist-player/player-build.json                               the two commits and the date
//
// --selftest writes "selftest": true in player-build.json: the shell then runs
// its self-test by itself at start (a test build, never a release).
//
// Kaona Video is in video/ of this repository (git subtree, 28 Nov.: one Kaona
// Player); another place is given by KAONA_VIDEO_DIR (a Kaona Video root, such as
// an old checkout). Its node_modules: npm run setup:video. Nothing is written
// there: its Vite runs from its folder with an output folder here, and its
// config is loaded without the temporary file Vite writes by default
// (--configLoader native). Its `git status` is compared before and after.
//
// Both apps are built as their own release builds are: plain `vite build`.
// No VITE_* or TAURI_ENV_* variable of the shell is passed on (each is named
// in the output); what Vite reads is the .env files of each app's folder,
// none of them in git. Kaona Video's default Jellyfin and Seerr come from
// there only (VITE_KAONA_JELLYFIN_URL, VITE_KAONA_SEERR_URL in
// video/.env.local, model video/.env.example, video/scripts/servers-env.mjs):
// without them the build goes on, says so, and writes "servers": false in
// player-build.json; the release scripts refuse to start without them.
// --platform sets TAURI_ENV_PLATFORM for both (vite.config.js: « windows » targets chrome105, anything else safari13).
//
// --platform windows also renames Tauri's page globals in both apps' scripts
// (tauriAlias, player/shell-lib.js) and says so on the frame-boot.js tag
// (data-tauri-alias), in every page that starts a module: on Windows each frame
// has a bridge of its own that cannot be replaced (docs/KAONA-PLAYER-WINDOWS.md).
//
// --platform linux and --platform macos mark the frame-boot.js tag
// (data-kp-titlebar, TITLEBAR_PLATFORMS): there a frame has no title-bar script
// of Tauri's, and frame-boot.js does its work (docs/KAONA-PLAYER-LINUX.md,
// docs/KAONA-PLAYER-MAC.md).
//
// The Tauri build takes dist-player/ as it is (src-tauri/tauri.player.conf.json:
// frontendDist ../dist-player, no beforeBuildCommand). scripts/check-player.mjs
// checks the result.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tauriAlias, TAURI_ALIAS_PLATFORMS, TITLEBAR_PLATFORMS, bootTag as makeBootTag } from '../player/shell-lib.js';
import { withoutPublishSecrets } from './publish-target.mjs';
import { readServersEnv, serverProblems } from '../video/scripts/servers-env.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The VITE_* lines of .env.local (git-ignored), which a plain file copy cannot read through Vite. */
function readLocalViteEnv(dir) {
    const out = {};
    try {
        for (const line of fs.readFileSync(path.join(dir, '.env.local'), 'utf8').split(/\r?\n/)) {
            const m = /^\s*(VITE_[A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
            if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
        }
    } catch { /* no local file */ }
    return out;
}
const videoDir = path.resolve(process.env.KAONA_VIDEO_DIR || path.join(root, 'video'));
const out = path.join(root, 'dist-player');
const argv = process.argv.slice(2);
const option = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const flag = (name) => argv.includes(name);

const SHELL_FILES = ['index.html', 'shell.js', 'shell-lib.js', 'brand.js', 'server-secrets.js', 'shell-config.js', 'round-window.js', 'shell.css', 'frame-boot.js'];
const SHELL_FONTS = ['inter-latin.woff2', 'inter-latin-ext.woff2', 'OFL.txt'];
const MODULE_TAG = /<script\b[^>]*\btype\s*=\s*"module"/;
const APPS = [
    { mode: 'music', name: 'Kaona Music', dir: root },
    { mode: 'video', name: 'Kaona Video', dir: videoDir },
];

function fail(message) {
    console.error(`build-player: ${message}`);
    process.exit(1);
}
const inside = (parent, child) => { const r = path.relative(parent, child); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

// The variables a build would read, none of them from this shell; no release key, no publication token.
function buildEnv() {
    const env = withoutPublishSecrets(process.env);
    const dropped = [];
    for (const key of Object.keys(env)) {
        if (/^(VITE_|TAURI_ENV_)/i.test(key)) { dropped.push(key); delete env[key]; }
    }
    const platform = option('--platform');
    if (platform) env.TAURI_ENV_PLATFORM = platform;
    return { env, dropped, platform: platform || null };
}

function vite(app, env, extra = []) {
    const bin = path.join(app.dir, 'node_modules', 'vite', 'bin', 'vite.js');
    if (!fs.existsSync(bin)) fail(`${app.name}: Vite absent (${bin}). npm install dans ${app.dir} ?`);
    const outDir = path.join(out, app.mode);
    const args = [bin, 'build', `--base=/${app.mode}/`, '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn', ...extra];
    console.log(`\n== ${app.name} (${app.dir}) → dist-player/${app.mode}/`);
    const r = spawnSync(process.execPath, args, { cwd: app.dir, env, stdio: 'inherit' });
    if (r.status !== 0) fail(`${app.name}: vite build a échoué (code ${r.status})`);
    if (!fs.existsSync(path.join(outDir, 'index.html'))) fail(`${app.name}: pas d'index.html dans ${outDir}`);
}

function walk(dir) {
    const files = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) files.push(...walk(p));
        else files.push(p);
    }
    return files;
}

// Every address of the built index.html is under /<mode>/ (but the boot script).
function checkIndex(mode) {
    const html = fs.readFileSync(path.join(out, mode, 'index.html'), 'utf8');
    const problems = [];
    const urls = [...html.matchAll(/\b(?:src|href)\s*=\s*"([^"]*)"/g)].map((m) => m[1]);
    for (const url of urls) {
        if (url === '/frame-boot.js') continue;
        if (/^\/(src|assets)\//.test(url)) problems.push(`${mode}/index.html: adresse absolue non déplacée ${url}`);
        else if (url.startsWith('/') && !url.startsWith('//') && !url.startsWith(`/${mode}/`)) problems.push(`${mode}/index.html: ${url} n'est pas sous /${mode}/`);
    }
    if (!urls.some((u) => u.startsWith(`/${mode}/assets/`))) problems.push(`${mode}/index.html: aucune adresse sous /${mode}/assets/`);
    return problems;
}

// Absolute paths written by hand in an app's code (Vite only moves the ones it
// knows): a fetch('/…'), a "/icons/…", a url(/…) in a style sheet. Reported, not fatal.
function scanBundle(mode) {
    const dir = path.join(out, mode);
    // What sits at the root of the built app (public files, assets/) and the usual folder names.
    const names = [...new Set([...fs.readdirSync(dir), 'assets', 'src', 'public', 'icons', 'img', 'images', 'fonts', 'static'])]
        .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const own = `(?!\\/)(?!${mode}\\/)`;
    const patterns = [
        ['fetch', new RegExp(`\\bfetch\\(\\s*["'\`]\\/${own}`, 'g')],
        ['loader', new RegExp(`(?:\\bimport|\\bnew\\s+(?:URL|Worker|SharedWorker|Audio|Image|EventSource))\\(\\s*["'\`]\\/${own}`, 'g')],
        ['root path', new RegExp(`["'\`]\\/(?:${names.join('|')})(?=["'\`/?#])`, 'g')],
        ['css url', new RegExp(`url\\(\\s*["']?\\/${own}`, 'g')],
        ['markup', new RegExp(`\\b(?:src|href)\\s*=\\s*\\\\?["']\\/${own}`, 'g')],
    ];
    const found = [];
    for (const file of walk(dir)) {
        if (!/\.(js|mjs|css|html)$/.test(file)) continue;
        const text = fs.readFileSync(file, 'utf8');
        const rel = path.relative(out, file).split(path.sep).join('/');
        for (const [label, re] of patterns) {
            if (label === 'css url' && !file.endsWith('.css')) continue;
            for (const m of text.matchAll(re)) {
                const around = text.slice(Math.max(0, m.index - 30), m.index + 70).replace(/\s+/g, ' ');
                // The boot script is ours, and absolute on purpose.
                if (around.includes('/frame-boot.js')) continue;
                found.push({ file: rel, kind: label, around });
            }
        }
    }
    return found;
}

// The pages of an app that take frame-boot.js: index.html, and where Tauri's globals are
// renamed every page that starts a module (Kaona Music's mini-player window runs the same scripts).
function bootPages(mode, alias) {
    if (!alias) return ['index.html'];
    const dir = path.join(out, mode);
    return fs.readdirSync(dir).filter((f) => f.endsWith('.html') && MODULE_TAG.test(fs.readFileSync(path.join(dir, f), 'utf8'))).sort();
}

function insertBoot(mode, page, tag) {
    const file = path.join(out, mode, page);
    const html = fs.readFileSync(file, 'utf8');
    if (html.includes('/frame-boot.js')) fail(`${mode}/${page} a déjà frame-boot.js`);
    const at = html.search(MODULE_TAG);
    if (at < 0) fail(`${mode}/${page}: pas de <script type="module">`);
    const lineStart = html.lastIndexOf('\n', at) + 1;
    const indent = /^[ \t]*$/.test(html.slice(lineStart, at)) ? html.slice(lineStart, at) : '';
    fs.writeFileSync(file, html.slice(0, at) + tag + '\n' + indent + html.slice(at));
}

// Tauri's page globals renamed in an app's scripts. Says how many files changed.
function aliasScripts(mode) {
    let files = 0;
    for (const file of walk(path.join(out, mode))) {
        if (!/\.(js|mjs)$/.test(file)) continue;
        const text = fs.readFileSync(file, 'utf8');
        const renamed = tauriAlias(text);
        if (renamed === text) continue;
        fs.writeFileSync(file, renamed);
        files += 1;
    }
    return files;
}

// `dirty`: a tracked file differs from the commit (a new, untracked file is not told here).
// Only the files under `dir` (`-- .`): Kaona Video in video/ is told apart from Kaona Music,
// the same repository; Kaona Music's (the root) are the whole repository's.
function repoState(dir) {
    return { commit: git(dir, 'rev-parse', 'HEAD'), status: git(dir, 'status', '--porcelain', '--', '.'), dirty: git(dir, 'status', '--porcelain', '--untracked-files=no', '--', '.') !== '' };
}

// ---------------------------------------------------------------- the build

if (path.basename(out) !== 'dist-player' || !inside(root, out)) fail(`dossier de sortie inattendu : ${out}`);
if (!fs.existsSync(path.join(videoDir, 'package.json'))) fail(`Kaona Video introuvable (${videoDir}) : video/ manque, ou KAONA_VIDEO_DIR ?`);
if (inside(videoDir, out) || path.resolve(videoDir) === path.resolve(root)) fail('la sortie ne doit pas être dans le dossier de Kaona Video');
for (const f of SHELL_FILES) if (!fs.existsSync(path.join(root, 'player', f))) fail(`player/${f} absent`);

const { env, dropped, platform } = buildEnv();
if (dropped.length) console.log(`(variables non transmises aux builds : ${dropped.join(', ')})`);
// Kaona Video's default servers, from its .env files only (the shell's VITE_* are dropped above).
const serverGaps = serverProblems(readServersEnv(videoDir).values);
if (serverGaps.length) console.log(`! Kaona Video sans serveur par défaut (${serverGaps.map((p) => `${p.key} ${p.why}`).join(', ')}) : video/.env.local, modèle video/.env.example`);
const videoBefore = repoState(videoDir);

// (a) clean
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// (b) Kaona Music, (c) Kaona Video
vite(APPS[0], env);
vite(APPS[1], env, ['--configLoader', 'native']);

const videoAfter = repoState(videoDir);
if (videoAfter.commit !== videoBefore.commit || videoAfter.status !== videoBefore.status) {
    fail(`le dépôt de Kaona Video a changé pendant le build :\n${videoAfter.status}`);
}

// (d) the shell, and Inter for its own words on a computer (shell.css): Kaona Music's files, which
// Kaona Video has too (« Kaona Inter »), in fonts/ (font-src 'self').
for (const f of SHELL_FILES) fs.copyFileSync(path.join(root, 'player', f), path.join(out, f));
// The shell's own addresses, from the build's configuration (shell-config.js in player/ holds none).
{
    const env = { ...readLocalViteEnv(root), ...process.env };
    const raw = String(env.VITE_BUG_REPORT_URL || '').trim().replace(/\/+$/, '');
    const ok = /^https:\/\/[^\s'"\\]+$/.test(raw) || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/[^\s'"\\]*)?$/.test(raw);
    fs.writeFileSync(path.join(out, 'shell-config.js'), `export const BUG_REPORT_URL = ${JSON.stringify(ok ? raw : '')};\n`);
}
fs.mkdirSync(path.join(out, 'fonts'), { recursive: true });
for (const f of SHELL_FONTS) fs.copyFileSync(path.join(root, 'src/assets/fonts', f), path.join(out, 'fonts', f));

// (e) frame-boot.js before each app's module; on Windows, Tauri's globals renamed first
const alias = TAURI_ALIAS_PLATFORMS.includes(platform);
// Linux: frame-boot.js does the work of Tauri's title-bar script in each frame.
const titlebar = TITLEBAR_PLATFORMS.includes(platform);
// The attributes are what frame-boot.js reads (data-tauri-alias, data-kp-titlebar).
const bootTag = makeBootTag({ alias, titlebar });
const aliased = {};
for (const app of APPS) {
    if (alias) aliased[app.mode] = aliasScripts(app.mode);
    for (const page of bootPages(app.mode, alias)) insertBoot(app.mode, page, bootTag);
}

// (f) what was built
const musicState = repoState(root);
const build = {
    date: option('--date') || new Date().toISOString(),
    platform,
    music: { commit: musicState.commit, version: readJson(path.join(root, 'package.json')).version, dirty: musicState.dirty },
    video: { commit: videoAfter.commit, version: readJson(path.join(videoDir, 'package.json')).version, dirty: videoAfter.dirty, servers: !serverGaps.length },
};
if (flag('--selftest')) build.selftest = true;
if (alias) build.tauriAlias = true;
if (titlebar) build.titlebar = true;
fs.writeFileSync(path.join(out, 'player-build.json'), JSON.stringify(build, null, 2) + '\n');

// ---------------------------------------------------------------- the checks

const problems = [];
for (const app of APPS) {
    problems.push(...checkIndex(app.mode));
    for (const page of bootPages(app.mode, alias)) {
        const html = fs.readFileSync(path.join(out, app.mode, page), 'utf8');
        const boot = html.indexOf(bootTag);
        const mod = html.search(MODULE_TAG);
        if (boot < 0 || mod < 0 || boot > mod) problems.push(`${app.mode}/${page}: frame-boot.js n'est pas avant le module`);
    }
    if (!alias) continue;
    if (!aliased[app.mode]) problems.push(`${app.mode}: aucun nom de Tauri à renommer (le bundle ne parle plus à Tauri ?)`);
    for (const file of walk(path.join(out, app.mode))) {
        if (!/\.(js|mjs|html)$/.test(file)) continue;
        const text = fs.readFileSync(file, 'utf8');
        if (tauriAlias(text) !== text) problems.push(`${path.relative(out, file)}: un nom de Tauri n'est pas renommé`);
    }
}
const shell = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
for (const ref of [...shell.matchAll(/\b(?:src|href)\s*=\s*"\/([^"]+)"/g)].map((m) => m[1])) {
    if (!fs.existsSync(path.join(out, ref))) problems.push(`index.html: /${ref} absent de dist-player/`);
}

console.log('\n== dist-player/');
for (const entry of fs.readdirSync(out, { withFileTypes: true })) {
    const p = path.join(out, entry.name);
    const files = entry.isDirectory() ? walk(p) : [p];
    const bytes = files.reduce((n, f) => n + fs.statSync(f).size, 0);
    console.log(`  ${(entry.name + (entry.isDirectory() ? '/' : '')).padEnd(20)} ${String(files.length).padStart(4)} fichier(s) ${(bytes / 1024).toFixed(0).padStart(7)} Ko`);
}
console.log(`  music ${build.music.commit.slice(0, 7)} (${build.music.version}${build.music.dirty ? ', modifié' : ''}), video ${build.video.commit.slice(0, 7)} (${build.video.version}${build.video.dirty ? ', modifié' : ''}), ${build.date}${build.selftest ? ', auto-test au démarrage' : ''}`);

if (alias) console.log(`  noms de Tauri renommés (${platform}) : ${APPS.map((a) => `${a.mode} ${aliased[a.mode]} fichier(s)`).join(', ')}`);

const hardCoded = APPS.flatMap((app) => scanBundle(app.mode));
if (hardCoded.length) {
    console.log(`\n== chemins absolus écrits à la main : ${hardCoded.length}`);
    for (const h of hardCoded.slice(0, 40)) console.log(`  ${h.file} [${h.kind}] …${h.around}…`);
    if (hardCoded.length > 40) console.log(`  … et ${hardCoded.length - 40} autre(s)`);
} else {
    console.log('\n== chemins absolus écrits à la main : aucun');
}

if (problems.length) {
    console.error(`\n✗ build-player : ${problems.length} problème(s)`);
    for (const p of problems) console.error('  ' + p);
    process.exit(1);
}
console.log('\n✓ build-player : dist-player/ prêt');
