#!/usr/bin/env node
// Kaona Player: builds its Windows installer (Kaona Music and Kaona Video in one shell), then, as a
// separate step, signs a finished file (Windows, Mac or Linux) and publishes it on kaona-api, in
// Kaona Player's own channel, /v1/updates/player/ (where the installed app asks:
// tauri.player.windows.conf.json). Kaona Music's and Kaona Video's channels are not touched.
//
//   node scripts/release-player.mjs             checks, build: no key, no token. Prints the file, its
//                                               SHA-256 and the command of the next step
//   node scripts/release-player.mjs --dry-run   a trial build: files not committed are accepted
//   node scripts/release-player.mjs --no-check  without the tests
//   node scripts/release-player.mjs --version=0.2.53-1
//                                               a number of Kaona Player's own, between two
//                                               versions of Kaona Music (below)
//   node scripts/release-player.mjs --artifact=<file> [--version=…]
//                                               sign that file and publish it. Its name says its platform:
//                                               …_x64-setup.exe, ….AppImage, ….deb (release-player-linux.mjs),
//                                               ….app.tar.gz, with its .zip beside it (release-player-macos.mjs)
//   node scripts/release-player.mjs --artifact=<file> --dry-run
//                                               sign it, show what would be sent
//
// The build runs the code of every dependency, so it refuses to start when the updater's key or its
// password is in the environment, and its children get no publication token. --artifact is the only step
// that reads the key (run it in a shell of its own): it runs the tauri signer alone, and reads the token
// just before sending. A <file>.sig already beside the file is reused (no key needed).
//
// Needs, as release-desktop.mjs (environment only: a NAME_FILE variable names a file to read instead):
//   KAONA_UPDATE_SIGNING_KEY            --artifact only: the updater's key file (or TAURI_SIGNING_PRIVATE_KEY):
//                                       Kaona Player keeps Kaona Music's public key (tauri.conf.json)
//   TAURI_SIGNING_PRIVATE_KEY_PASSWORD  --artifact only: its password (or TAURI_SIGNING_PRIVATE_KEY_PASSWORD_FILE)
//   KAONA_UPDATES_TOKEN_PLAYER          --artifact only: Kaona Player's channel (or _FILE), else the shared
//   KAONA_UPDATES_TOKEN                 (or KAONA_UPDATES_TOKEN_FILE; scripts/publish-target.mjs)
//   KAONA_API (the public address of kaona-api, no default)
//   KAONA_API_ADMIN_URL or KAONA_API_ADMIN_URL_FILE (optional): the uploads by kaona-api's admin address
//     (scripts/publish-target.mjs)
//   RELEASE_NOTES (--artifact; optional, else the last commits' subjects)
//   KAONA_VIDEO_DIR  Kaona Video (default video/ of this repository), taken as it
//                    is checked out there: its tracked files must be committed
//   CARGO_TARGET_DIR (optional) where cargo builds, apart from Kaona Music's
// The version is Kaona Music's (src-tauri/tauri.conf.json): Kaona Player wears
// the number of the music code it carries. A change of Kaona Player alone, between
// two versions of Kaona Music, takes a pre-release of the next one (--version=0.2.53-1):
// newer than 0.2.52 for the updater, older than the 0.2.53 that will follow, which
// is never taken from Kaona Music's numbers (one version number for both).

import fs from 'node:fs';
import path from 'node:path';
import { localConfigArgs, localEnv, playerUpdateEndpoints } from './local-config.mjs';
import crypto from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { releaseNotes } from './release-notes.mjs';
import { targetOrExit, preflight, updaterKeyOrExit, tokenOrExit, signingKeyVarsIn, buildKeyMessage, withoutPublishSecrets } from './publish-target.mjs';
import { signArgs, signedVersionProblem } from './signed-version.mjs';
import { requireServersEnv } from '../video/scripts/servers-env.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const dry = args.has('--dry-run');
const prebuilt = (process.argv.find((a) => a.startsWith('--artifact=')) || '').slice('--artifact='.length);
const check = !args.has('--no-check');
const fail = (msg) => { console.error('✗ ' + msg); process.exit(1); };
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));

if (args.has('--no-build')) fail('--no-build n’existe plus : signer et publier le fichier construit avec --artifact=<fichier>');
if (process.argv.some((x) => x === '--artifact' || x === '--artifact=')) fail('écrire --artifact=<fichier>');

const env = localEnv(root);
if (!prebuilt) {
    if (process.platform !== 'win32' || process.arch !== 'x64') fail(`Kaona Player pour Windows ne se construit que sur Windows x64 (ici ${process.platform}/${process.arch})`);
    const present = signingKeyVarsIn(env);
    if (present.length) fail(buildKeyMessage(present));
    try { playerUpdateEndpoints(root); } catch (e) { fail(e.message); }
}
// A stray quote in the system PATH keeps cmd.exe from finding node (CLAUDE.md, « État connu »).
for (const k of Object.keys(env)) if (k.toUpperCase() === 'PATH') env[k] = env[k].replace(/"/g, '');
// What every child gets: no key, no publication token, no admin address.
const childEnv = withoutPublishSecrets(env);
// Where the uploads go (scripts/publish-target.mjs): the admin address when KAONA_API_ADMIN_URL (or
// KAONA_API_ADMIN_URL_FILE) says so, else the public address. The token is read at the time of sending.
const target = targetOrExit('player', env, { withToken: false });
const api = target.readBase; // reads and links: the address the installed apps use
if (prebuilt) await preflight(target, { dry });

// One number everywhere, the music code's.
const conf = readJson('src-tauri/tauri.conf.json');
const musicVersion = conf.version;
const product = readJson('src-tauri/tauri.player.conf.json').productName;
const cargoVersion = (/^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(path.join(root, 'src-tauri/Cargo.toml'), 'utf8')) || [])[1];
if (readJson('package.json').version !== musicVersion || cargoVersion !== musicVersion) fail(`versions différentes : tauri.conf.json ${musicVersion}, package.json ${readJson('package.json').version}, Cargo.toml ${cargoVersion}`);
if (!product) fail('productName absent de tauri.player.conf.json');

// "1.2.10" > "1.2.9"; a pre-release ("-1") sorts before its release (as kaona-api and the updater do).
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

const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', env: childEnv }).trim();
const node = (script, ...a) => {
    const r = spawnSync(process.execPath, [path.join(root, script), ...a], { cwd: root, env: childEnv, stdio: 'inherit' });
    if (r.status !== 0) fail(`${script} a échoué`);
};

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

// What is published comes from commits, not from a working tree.
if (!prebuilt && git('status', '--porcelain', '--untracked-files=no')) {
    if (!dry) fail('des fichiers suivis ne sont pas commités dans ce dépôt (git status)');
    console.log('(essai : des fichiers suivis ne sont pas commités)');
}

if (!prebuilt) {
    const targetDir = path.resolve(root, 'src-tauri', env.CARGO_TARGET_DIR || 'target');
    const exe = path.join(targetDir, 'release', 'bundle', 'nsis', `${product}_${version}_x64-setup.exe`);
    // Les adresses du Jellyfin et du Seerr par défaut viennent de video/.env.local (servers-env.mjs) : sans elles, rien ne part.
    requireServersEnv(path.resolve(process.env.KAONA_VIDEO_DIR || path.join(root, 'video')), { who: 'release-player' });
    console.log(`→ ${product} ${version} : le code natif et la DLL de Kaona Video, puis les deux interfaces sous la coquille`);
    node('scripts/vendor-video.mjs');
    // L'Atelier : une version sans MediaInfo ni mkvmerge n'assemblerait rien (npm run setup:video-tools).
    for (const tool of ['mediainfo.exe', 'mkvmerge.exe', 'mediainfo-LICENSE.txt', 'mkvtoolnix-COPYING.txt']) {
        if (!fs.existsSync(path.join(root, 'src-tauri', 'lib', tool))) fail(`src-tauri/lib/${tool} manque : lancez « npm run setup:video-tools » (${env.KAONA_VIDEO_DIR || 'video/'}), puis recommencez`);
    }
    // libmpv (LGPL) part avec sa licence, celle du FFmpeg qu'elle contient (LGPL-3.0) et l'adresse de ses sources.
    for (const notice of ['libmpv-LICENSE.txt', 'libmpv-SOURCE.txt', 'libmpv-FFmpeg-LGPL-3.0.txt', 'libmpv-FFmpeg-GPL-3.0.txt']) {
        if (!fs.existsSync(path.join(root, 'src-tauri', 'lib', notice))) fail(`src-tauri/lib/${notice} manque : lancez « npm run setup:mpv » (${env.KAONA_VIDEO_DIR || 'video/'}), puis recommencez`);
    }
    // mkvmerge est sous GPL-2.0 : l'archive de ses sources, à l'empreinte notée dans setup-tools.mjs, est posée dans
    // livraison/sources/, à joindre à côté de l'installateur. Tant que l'empreinte n'est pas notée : un avertissement ;
    // une fois notée, une archive absente ou différente arrête la publication.
    {
        const script = path.resolve(root, env.KAONA_VIDEO_DIR || 'video', 'scripts', 'fetch-tool-sources.mjs');
        const r = spawnSync(process.execPath, [script, '--out', path.join(root, 'livraison', 'sources')], { cwd: root, env: childEnv, stdio: 'inherit' });
        if (r.status === 3) console.log('! sources de mkvmerge (GPL-2.0) pas encore préparées : empreinte à noter (video/scripts/fetch-tool-sources.mjs)');
        else if (r.status !== 0 && !dry) fail('sources de mkvmerge (GPL-2.0) absentes de livraison/sources/ : voir video/scripts/fetch-tool-sources.mjs');
        else if (r.status !== 0) console.log('(essai : sources de mkvmerge absentes, une publication s’arrêterait ici)');
    }
    node('scripts/build-player.mjs', '--platform', 'windows');
    const made = readJson('dist-player/player-build.json');
    if (made.platform !== 'windows' || !made.tauriAlias || made.selftest) fail('dist-player/ n’est pas un assemblage Windows sans auto-test');
    if (made.video.servers !== true) fail('dist-player/ : Kaona Video construit sans ses adresses de serveur (video/.env.local)');
    if (made.music.version !== musicVersion) fail(`dist-player/ porte Kaona Music ${made.music.version}, pas ${musicVersion}`);
    if (made.video.dirty && !dry) fail(`Kaona Video a des fichiers suivis non commités (${env.KAONA_VIDEO_DIR || 'video/'})`);
    console.log(`  Kaona Music ${made.music.commit.slice(0, 7)}, Kaona Video ${made.video.version} ${made.video.commit.slice(0, 7)}`);
    if (check) {
        console.log('→ tests');
        node('scripts/check-player.mjs');
        node('scripts/check.mjs');
    }
    console.log('→ build de l’installeur (windows-x86_64), sans signature de mise à jour');
    const started = Date.now();
    const tauri = path.join(root, 'node_modules/@tauri-apps/cli/tauri.js');
    const r = spawnSync(process.execPath, [tauri, 'build', '--bundles', 'nsis',
        '--config', path.join(root, 'src-tauri/tauri.player.conf.json'),
        '--config', path.join(root, 'src-tauri/tauri.player.windows.conf.json'),
        '--config', JSON.stringify({ ...(asked ? { version: asked } : {}), bundle: { createUpdaterArtifacts: false } }), ...localConfigArgs(root, 'player')], { cwd: root, env: childEnv, stdio: 'inherit' });
    if (r.status !== 0) fail('le build a échoué');
    if (!fs.existsSync(exe) || fs.statSync(exe).mtimeMs < started - 2000) fail(`${path.basename(exe)} ne sort pas de ce build`);
    // A .sig left by an earlier build of this version would not match the new file.
    fs.rmSync(exe + '.sig', { force: true });
    const file = path.relative(root, exe).split(path.sep).join('/');
    console.log(`✓ ${product} ${version} construit pour windows-x86_64, pas publié : ${file}`);
    console.log(`  SHA-256 ${sha256(fs.readFileSync(exe))}`);
    if (dry) console.log('(essai : construction à ne pas publier)');
    else console.log(`  signer et publier : node scripts/release-player.mjs --artifact="${file}"${asked ? ` --version=${asked}` : ''}`);
    process.exit(0);
}

// The finished file: its name says its platform, and must carry the version its signature will name.
const KINDS = [
    { ext: '.exe', platform: 'windows-x86_64', asks: 'windows/x86_64', bundle: 'nsis' },
    { ext: '.AppImage', platform: 'linux-x86_64', asks: 'linux/x86_64', bundle: 'appimage' },
    { ext: '.deb', platform: 'linux-x86_64-deb', asks: 'linux/x86_64', bundle: 'deb' },
    { ext: '.app.tar.gz', platform: 'darwin-aarch64', asks: 'darwin/aarch64', bundle: 'app' },
];
const file = path.resolve(prebuilt);
const kind = KINDS.find((k) => file.endsWith(k.ext));
if (!kind) fail(`${path.basename(file)} : attendu un fichier ${KINDS.map((k) => k.ext).join(', ')}`);
// Kaona Music's files are signed with the same key: one of them here would take Kaona Player's place.
if (![`${product}_`, 'KaonaPlayer_'].some((p) => path.basename(file).startsWith(p))) fail(`${path.basename(file)} n’est pas un fichier de ${product}`);
if (!fs.existsSync(file)) fail(`fichier introuvable : ${prebuilt}`);
if (!path.basename(file).includes(`_${version}_`)) fail(`${path.basename(file)} ne porte pas la version ${version}${asked ? '' : ' (un numéro de Kaona Player seul se redit avec --version=)'}`);
const platformKey = kind.platform;
const data = fs.readFileSync(file);
console.log(`  SHA-256 ${sha256(data)}`);
// On the Mac, the .zip to download by hand goes with the archive: in the channel's files, not in the
// manifest (the updater takes the .tar.gz).
let zip = null;
if (platformKey === 'darwin-aarch64') {
    const from = file.slice(0, -kind.ext.length) + '.zip';
    if (!fs.existsSync(from)) fail(`${path.basename(from)} absent à côté de l’archive : le .zip à télécharger part avec elle`);
    zip = { name: `KaonaPlayer_${version}_${platformKey}.zip`, data: fs.readFileSync(from) };
    console.log(`  ${path.basename(from)} : SHA-256 ${sha256(zip.data)}`);
}

// The only step that reads the key, given to the signer alone.
const sig = file + '.sig';
if (fs.existsSync(sig)) console.log(`→ signature déjà là, réutilisée (${path.basename(sig)})`);
else {
    const keyed = { ...env };
    updaterKeyOrExit(keyed);
    const signerEnv = { ...childEnv, TAURI_SIGNING_PRIVATE_KEY: keyed.TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: keyed.TAURI_SIGNING_PRIVATE_KEY_PASSWORD };
    const r = spawnSync(process.execPath, [path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'), ...signArgs(file, version)], { cwd: root, env: signerEnv, stdio: ['ignore', 'ignore', 'inherit'] });
    if (r.status !== 0 || !fs.existsSync(sig)) fail('signature impossible de ' + path.basename(file));
}
const signature = fs.readFileSync(sig, 'utf8').trim();
{ const p = signedVersionProblem(signature, version); if (p) fail(p); }

// The check the installed app makes before installing (minisign,
// prehashed): a signature that would be refused is not sent.
function signatureProblem(bytes, sigB64, pubB64) {
    try {
        const text = (b64) => Buffer.from(b64, 'base64').toString('utf8').split(/\r?\n/);
        const pk = Buffer.from(text(pubB64)[1], 'base64');      // "Ed", key id (8), key (32)
        const lines = text(sigB64);
        const s = Buffer.from(lines[1], 'base64');                // algorithm (2), key id (8), signature (64)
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
const problem = signatureProblem(data, signature, conf.plugins.updater.pubkey);
if (problem) fail(`signature de ${path.basename(file)} : ${problem}`);

// A name without spaces, unique per version and platform.
const name = `KaonaPlayer_${version}_${platformKey}${kind.ext}`;
let notes = env.RELEASE_NOTES || '';
if (!notes) { try { notes = releaseNotes(git('log', '-12', '--format=%s').split('\n')); } catch { notes = ''; } }

console.log(`→ ${path.basename(file)} (${(data.length / 1e6).toFixed(1)} Mo, signature vérifiée) → ${api}/v1/updates/player/files/${name}`);
console.log(`  notes : ${notes || '(aucune)'}`);
if (dry) { console.log('(essai : rien n’est envoyé)'); process.exit(0); }

const token = tokenOrExit('player', env);
async function put(pathname, body, type) {
    const res = await fetch(target.putBase + pathname, { method: 'PUT', redirect: 'error', headers: { Authorization: `Bearer ${token}`, 'Content-Type': type }, body });
    const text = await res.text();
    if (!res.ok) fail(`${pathname} : HTTP ${res.status} ${text}`);
    return text;
}
await put(`/v1/updates/player/files/${encodeURIComponent(name)}`, data, 'application/octet-stream');
if (zip) await put(`/v1/updates/player/files/${encodeURIComponent(zip.name)}`, zip.data, 'application/zip');
// kaona-api keeps the platforms not sent: each has its own version.
const platforms = { [platformKey]: { file: name, signature } };
await put('/v1/updates/player/manifest', JSON.stringify({ version, notes, pub_date: new Date().toISOString(), platforms }), 'application/json');

// What an installed Kaona Player is told now, and the file it will fetch.
const res = await fetch(`${api}/v1/updates/player/${kind.asks}/0.0.0?bundle=${kind.bundle}`);
const offer = res.status === 200 ? await res.json() : null;
if (!offer || offer.version !== version || offer.signature !== signature) fail(`le canal player ne propose pas ${version} (HTTP ${res.status})`);
const head = await fetch(offer.url, { method: 'HEAD' });
const size = head.headers.get('content-length');
if (!head.ok || (size !== null && Number(size) !== data.length)) fail(`${offer.url} : HTTP ${head.status}, taille ${size} au lieu de ${data.length}`);
if (zip) {
    const url = `${api}/v1/updates/player/files/${encodeURIComponent(zip.name)}`;
    const z = await fetch(url, { method: 'HEAD' });
    const zs = z.headers.get('content-length');
    if (!z.ok || (zs !== null && Number(zs) !== zip.data.length)) fail(`${zip.name} : HTTP ${z.status}, taille ${zs} au lieu de ${zip.data.length}`);
    console.log(`✓ ${zip.name} en ligne : ${url}`);
}
console.log(`✓ ${product} ${version} publié pour ${platformKey}. Les Kaona Player installés le proposeront au prochain lancement.`);
