#!/usr/bin/env node
// Kaona Player on Linux: built on a Linux host (scripts/linux-player.mjs: Docker,
// Ubuntu 22.04, in ~/kaona-player-linux), then copied back here. This script only builds: it signs
// nothing and publishes nothing. Each file is then signed and published by scripts/release-player.mjs
// --artifact (the commands are printed at the end), in Kaona Player's own channel, /v1/updates/player/:
// the AppImage under linux-x86_64, the .deb under linux-x86_64-deb (the installed app asks with
// ?bundle=, tauri.player.linux.conf.json).
// It refuses to start with the updater's key in the environment, and its children get no token.
//
//   node scripts/release-player-linux.mjs             checks, build, copy back
//   node scripts/release-player-linux.mjs --dry-run   a trial build: files not committed are accepted
//   node scripts/release-player-linux.mjs --no-check  without the tests
//   node scripts/release-player-linux.mjs --version=0.2.53-4
//                                                     a number of Kaona Player's own (release-player.mjs)
//
// Needs:
//   KAONA_VIDEO_DIR  Kaona Video (default video/ of this repository), committed
//   KAONA_LINUX_HOST (required: ssh name of the Linux build host) and the Docker
//     images of linux-player.mjs --image

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { signingKeyVarsIn, buildKeyMessage, withoutPublishSecrets } from './publish-target.mjs';
import { localEnv, playerUpdateEndpoints } from './local-config.mjs';
import { requireServersEnv } from '../video/scripts/servers-env.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const dry = args.has('--dry-run');
const check = !args.has('--no-check');
const fail = (msg) => { console.error('✗ ' + msg); process.exit(1); };
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));

if (args.has('--no-build')) fail('--no-build n’existe plus : signer et publier chaque fichier construit avec release-player.mjs --artifact=<fichier>');
if (process.platform !== 'win32' || process.arch !== 'x64') fail(`Kaona Player pour Linux se construit depuis Windows x64 (ici ${process.platform}/${process.arch})`);
{
    const present = signingKeyVarsIn(localEnv(root));
    if (present.length) fail(buildKeyMessage(present));
}
// What every child gets: no key, no publication token, no admin address.
const env = withoutPublishSecrets(process.env);
try { playerUpdateEndpoints(root); } catch (e) { fail(e.message); }
// A stray quote in the system PATH keeps cmd.exe from finding node (CLAUDE.md, « État connu »).
for (const k of Object.keys(env)) if (k.toUpperCase() === 'PATH') env[k] = env[k].replace(/"/g, '');

// One number everywhere, the music code's; a pre-release of the next one for Kaona Player alone.
const conf = readJson('src-tauri/tauri.conf.json');
const musicVersion = conf.version;
const product = readJson('src-tauri/tauri.player.conf.json').productName;
const cargoVersion = (/^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(path.join(root, 'src-tauri/Cargo.toml'), 'utf8')) || [])[1];
if (readJson('package.json').version !== musicVersion || cargoVersion !== musicVersion) fail(`versions différentes : tauri.conf.json ${musicVersion}, package.json ${readJson('package.json').version}, Cargo.toml ${cargoVersion}`);
function compareVersions(a, b) {
    const parse = (v) => { const [core, pre = ''] = String(v).split('-'); return { nums: core.split('.').map((n) => Number(n) || 0), pre }; };
    const x = parse(a), y = parse(b);
    for (let i = 0; i < 3; i++) if ((x.nums[i] || 0) !== (y.nums[i] || 0)) return (x.nums[i] || 0) > (y.nums[i] || 0) ? 1 : -1;
    if (x.pre === y.pre) return 0;
    if (!x.pre) return 1;
    if (!y.pre) return -1;
    return x.pre > y.pre ? 1 : -1;
}
const asked = (process.argv.find((a) => a.startsWith('--version=')) || '').slice('--version='.length);
if (asked && !/^\d+\.\d+\.\d+-[0-9A-Za-z.]+$/.test(asked)) fail(`--version=${asked} : un numéro de Kaona Player seul est une pré-version (x.y.z-n)`);
if (asked && compareVersions(asked, musicVersion) <= 0) fail(`--version=${asked} n'est pas plus récente que ${musicVersion}`);
const version = asked || musicVersion;

const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', env }).trim();
const node = (script, ...a) => {
    const r = spawnSync(process.execPath, [path.join(root, script), ...a], { cwd: root, env, stdio: 'inherit' });
    if (r.status !== 0) fail(`${script} a échoué`);
};

// What is published comes from commits (linux-player.mjs sends HEAD).
if (git('status', '--porcelain', '--untracked-files=no')) {
    if (!dry) fail('des fichiers suivis ne sont pas commités dans ce dépôt (git status)');
    console.log('(essai : des fichiers suivis ne sont pas commités, et linux-player.mjs envoie HEAD)');
}

const out = path.join(root, 'src-tauri', 'target', 'linux-player');
const appimage = path.join(out, `${product}_${version}_amd64.AppImage`);
const deb = path.join(out, `${product}_${version}_amd64.deb`);

{
    // Les adresses du Jellyfin et du Seerr par défaut viennent de video/.env.local (servers-env.mjs) : sans elles, rien ne part.
    requireServersEnv(path.resolve(process.env.KAONA_VIDEO_DIR || path.join(root, 'video')), { who: 'release-player-linux' });
    console.log(`→ ${product} ${version} pour Linux : le code natif de Kaona Video, puis les deux interfaces sous la coquille`);
    node('scripts/vendor-video.mjs');
    node('scripts/build-player.mjs', '--platform', 'linux');
    const made = readJson('dist-player/player-build.json');
    if (made.platform !== 'linux' || !made.titlebar || made.selftest || made.tauriAlias) fail('dist-player/ n’est pas un assemblage Linux sans auto-test');
    if (made.video.servers !== true) fail('dist-player/ : Kaona Video construit sans ses adresses de serveur (video/.env.local)');
    if (made.music.version !== musicVersion) fail(`dist-player/ porte Kaona Music ${made.music.version}, pas ${musicVersion}`);
    if (made.video.dirty && !dry) fail(`Kaona Video a des fichiers suivis non commités (${env.KAONA_VIDEO_DIR || 'video/'})`);
    console.log(`  Kaona Music ${made.music.commit.slice(0, 7)}, Kaona Video ${made.video.version} ${made.video.commit.slice(0, 7)}`);
    if (check) {
        console.log('→ tests');
        node('scripts/check-player.mjs');
        node('scripts/check.mjs');
    }
    console.log('→ build sur la machine Linux : le .deb et l’AppImage, sans signature de mise à jour');
    node('scripts/linux-player.mjs', '--send', '--build', 'release', ...(asked ? ['--version', asked] : []));
    fs.rmSync(out, { recursive: true, force: true });
    node('scripts/linux-player.mjs', '--fetch-bundles', '--out', out);
    // A .sig of an earlier build of this version would not match the new file.
    for (const f of [appimage, deb]) fs.rmSync(f + '.sig', { force: true });
}

for (const f of [appimage, deb]) if (!fs.existsSync(f)) fail(`introuvable : ${f}`);
console.log(`✓ ${product} ${version} construit pour Linux, pas publié`);
for (const f of [appimage, deb]) {
    const file = path.relative(root, f).split(path.sep).join('/');
    console.log(`  ${file}\n    SHA-256 ${crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')}`);
    if (!dry) console.log(`    signer et publier : node scripts/release-player.mjs --artifact="${file}"${asked ? ` --version=${asked}` : ''}`);
}
if (dry) console.log('(essai : construction à ne pas publier)');
