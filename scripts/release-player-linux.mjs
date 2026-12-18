#!/usr/bin/env node
// Kaona Player on Linux: built on a Linux host (scripts/linux-player.mjs: Docker,
// Ubuntu 22.04, in ~/kaona-player-linux), then signed and published from here
// (the updater key never leaves this machine), in Kaona Player's own channel,
// /v1/updates/player/: the AppImage under linux-x86_64, the .deb under
// linux-x86_64-deb (the installed app asks with ?bundle=, tauri.player.linux.conf.json).
// Kaona Music's channel is not touched, nor Windows' entry of Kaona Player:
// kaona-api adds the platforms up, each with its own version.
//
//   node scripts/release-player-linux.mjs             checks, build, publish
//   node scripts/release-player-linux.mjs --dry-run   checks, build, sign, show what would be sent
//   node scripts/release-player-linux.mjs --no-build  publish what is already built (src-tauri/target/linux-player/)
//   node scripts/release-player-linux.mjs --no-check  without the tests
//   node scripts/release-player-linux.mjs --version=0.2.53-4
//                                                     a number of Kaona Player's own (release-player.mjs)
//
// Needs, as release-player.mjs (environment only: a NAME_FILE variable names a file to read instead):
//   KAONA_UPDATE_SIGNING_KEY            the updater's key file (or TAURI_SIGNING_PRIVATE_KEY)
//   TAURI_SIGNING_PRIVATE_KEY_PASSWORD  its password (or TAURI_SIGNING_PRIVATE_KEY_PASSWORD_FILE)
//   KAONA_UPDATES_TOKEN_PLAYER          Kaona Player's channel (or _FILE), else the shared
//   KAONA_UPDATES_TOKEN                 (or KAONA_UPDATES_TOKEN_FILE; scripts/publish-target.mjs)
//   KAONA_API (the public address of kaona-api, no default), RELEASE_NOTES (optional)
//   KAONA_API_ADMIN_URL or KAONA_API_ADMIN_URL_FILE (optional): the uploads by kaona-api's admin address
//     (scripts/publish-target.mjs)
//   KAONA_VIDEO_DIR  Kaona Video (default video/ of this repository), committed
//   KAONA_LINUX_HOST (required: ssh name of the Linux build host) and the Docker
//     images of linux-player.mjs --image

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { releaseNotes } from './release-notes.mjs';
import { targetOrExit, preflight, updaterKeyOrExit, missingTokenMessage } from './publish-target.mjs';
import { signArgs, signedVersionProblem } from './signed-version.mjs';
import { requireServersEnv } from '../video/scripts/servers-env.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const dry = args.has('--dry-run');
const build = !args.has('--no-build');
const check = build && !args.has('--no-check');
const fail = (msg) => { console.error('✗ ' + msg); process.exit(1); };
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));

if (process.platform !== 'win32' || process.arch !== 'x64') fail(`la clé de signature est sur Windows : Kaona Player pour Linux se publie depuis Windows x64 (ici ${process.platform}/${process.arch})`);

const env = { ...process.env };
updaterKeyOrExit(env);
// A stray quote in the system PATH keeps cmd.exe from finding node (CLAUDE.md, « État connu »).
for (const k of Object.keys(env)) if (k.toUpperCase() === 'PATH') env[k] = env[k].replace(/"/g, '');
// Where the uploads go and with which token (scripts/publish-target.mjs): the admin address when
// KAONA_API_ADMIN_URL (or KAONA_API_ADMIN_URL_FILE) says so, else the public address.
const target = targetOrExit('player', env);
const token = target.token;
const api = target.readBase; // reads and links: the address the installed apps use
if (!token && !dry) fail(missingTokenMessage('player'));
await preflight(target, { dry });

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

const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim();
const node = (script, ...a) => {
    const r = spawnSync(process.execPath, [path.join(root, script), ...a], { cwd: root, env, stdio: 'inherit' });
    if (r.status !== 0) fail(`${script} a échoué`);
};

// What is published comes from commits (linux-player.mjs sends HEAD).
if (build && git('status', '--porcelain', '--untracked-files=no')) {
    if (!dry) fail('des fichiers suivis ne sont pas commités dans ce dépôt (git status)');
    console.log('(essai : des fichiers suivis ne sont pas commités, et linux-player.mjs envoie HEAD)');
}

const out = path.join(root, 'src-tauri', 'target', 'linux-player');
const appimage = path.join(out, `${product}_${version}_amd64.AppImage`);
const deb = path.join(out, `${product}_${version}_amd64.deb`);

if (build) {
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
    console.log('→ build sur la machine Linux : le .deb et l’AppImage, sans signature (elle est faite ici)');
    node('scripts/linux-player.mjs', '--send', '--build', 'release', ...(asked ? ['--version', asked] : []));
    fs.rmSync(out, { recursive: true, force: true });
    node('scripts/linux-player.mjs', '--fetch-bundles', '--out', out);
    // Signed now, from these very files.
    for (const f of [appimage, deb]) fs.rmSync(f + '.sig', { force: true });
}

for (const f of [appimage, deb]) if (!fs.existsSync(f)) fail(`introuvable : ${f}`);

// The check the installed app makes before installing (minisign, prehashed): a signature
// that would be refused is not sent (the same as release-player.mjs).
function signatureProblem(bytes, sigB64, pubB64) {
    try {
        const text = (b64) => Buffer.from(b64, 'base64').toString('utf8').split(/\r?\n/);
        const pk = Buffer.from(text(pubB64)[1], 'base64');
        const lines = text(sigB64);
        const s = Buffer.from(lines[1], 'base64');
        if (pk.length !== 42 || s.length !== 74) return 'format inattendu';
        if (!s.subarray(2, 10).equals(pk.subarray(2, 10))) return 'signée par une autre clé que celle de l’app (tauri.conf.json)';
        const key = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), pk.subarray(10)]), format: 'der', type: 'spki' });
        const alg = s.subarray(0, 2).toString('latin1');
        const message = alg === 'ED' ? crypto.createHash('blake2b512').update(bytes).digest() : bytes;
        if (!crypto.verify(null, message, key, s.subarray(10))) return 'ne correspond pas au fichier';
        const trusted = Buffer.from(String(lines[2] || '').replace(/^trusted comment: /, ''), 'utf8');
        if (!crypto.verify(null, Buffer.concat([s.subarray(10), trusted]), key, Buffer.from(lines[3] || '', 'base64'))) return 'commentaire signé faux';
        return null;
    } catch (e) {
        return `illisible (${e.message})`;
    }
}

// Each file signed here (tauri signer: the key read from the environment, nothing printed), then checked.
const items = [
    { file: appimage, platform: 'linux-x86_64', name: `KaonaPlayer_${version}_linux-x86_64.AppImage`, bundle: 'appimage' },
    { file: deb, platform: 'linux-x86_64-deb', name: `KaonaPlayer_${version}_linux-x86_64-deb.deb`, bundle: 'deb' },
];
for (const item of items) {
    if (!fs.existsSync(item.file + '.sig')) {
        const r = spawnSync(process.execPath, [path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'), ...signArgs(item.file, version)], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });
        if (r.status !== 0) fail('signature impossible de ' + path.basename(item.file));
    }
    item.signature = fs.readFileSync(item.file + '.sig', 'utf8').trim();
    { const p = signedVersionProblem(item.signature, version); if (p) fail(path.basename(item.file) + ' : ' + p); }
    item.data = fs.readFileSync(item.file);
    const problem = signatureProblem(item.data, item.signature, conf.plugins.updater.pubkey);
    if (problem) fail(`signature de ${path.basename(item.file)} : ${problem}`);
}

let notes = env.RELEASE_NOTES || '';
if (!notes) { try { notes = releaseNotes(git('log', '-12', '--format=%s').split('\n')); } catch { notes = ''; } }
for (const item of items) console.log(`→ ${path.basename(item.file)} (${(item.data.length / 1e6).toFixed(1)} Mo, signature vérifiée) → ${api}/v1/updates/player/files/${item.name} [${item.platform}]`);
console.log(`  notes : ${notes || '(aucune)'}`);
if (dry) { console.log('(essai : rien n’est envoyé)'); process.exit(0); }

async function put(pathname, body, type) {
    const res = await fetch(target.putBase + pathname, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': type }, body });
    const text = await res.text();
    if (!res.ok) fail(`${pathname} : HTTP ${res.status} ${text}`);
    return text;
}
for (const item of items) await put(`/v1/updates/player/files/${encodeURIComponent(item.name)}`, item.data, 'application/octet-stream');
const platforms = Object.fromEntries(items.map((i) => [i.platform, { file: i.name, signature: i.signature }]));
await put('/v1/updates/player/manifest', JSON.stringify({ version, notes, pub_date: new Date().toISOString(), platforms }), 'application/json');

// What an installed Kaona Player is told now, for each bundle, and the file it will fetch.
for (const item of items) {
    const res = await fetch(`${api}/v1/updates/player/linux/x86_64/0.0.0?bundle=${item.bundle}`);
    const offer = res.status === 200 ? await res.json() : null;
    if (!offer || offer.version !== version || offer.signature !== item.signature) fail(`le canal player ne propose pas ${version} pour ${item.bundle} (HTTP ${res.status})`);
    const head = await fetch(offer.url, { method: 'HEAD' });
    const size = head.headers.get('content-length');
    if (!head.ok || (size !== null && Number(size) !== item.data.length)) fail(`${offer.url} : HTTP ${head.status}, taille ${size} au lieu de ${item.data.length}`);
}
console.log(`✓ ${product} ${version} publié pour Linux (AppImage et .deb). Les Kaona Player installés le proposeront au prochain lancement.`);
