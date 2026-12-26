#!/usr/bin/env node
// Kaona Player on the Mac: builds the app, signs it with the Developer ID certificate and has Apple
// notarize it. It publishes nothing: the update archive and the .zip to download by hand are left in
// livraison/, with their SHA-256, and scripts/release-player.mjs --artifact signs the update and
// sends it to Kaona Player's own channel, /v1/updates/player/ (darwin-aarch64, where
// tauri.player.macos.conf.json has the installed app ask). It runs on the Mac, from
// scripts/release-player-macos.command in Terminal (codesign and notarytool need the session's
// keychain); scripts/release-player-macos.mjs, on the PC, sends what it builds from: the commit,
// checked out here, and dist-player/ with src-tauri/video-src/, assembled there; and takes the two
// files back.
// It refuses to start with the updater's key in the environment, and its children get no token.
//
//   node scripts/release-player-macos-build.mjs             build, sign for Apple, notarize
//   node scripts/release-player-macos-build.mjs --dry-run   the same, files not committed are accepted
//   node scripts/release-player-macos-build.mjs --version=0.2.53-1
//                                                           a number of Kaona Player's own (release-player.mjs)
//
// Needs, on the Mac, as release-desktop.mjs (environment only: a NAME_FILE variable names a file to read instead):
//   APPLE_SIGNING_IDENTITY, APPLE_TEAM_ID  the « Developer ID Application » certificate of the keychain
//   APPLE_CERTIFICATE(_PASSWORD)        the « Developer ID » .p12 for tauri (base64), or
//   KAONA_DEVELOPER_ID_P12        the Developer ID .p12 file, with KAONA_DEVELOPER_ID_PASSWORD (or _FILE)
//   KAONA_NOTARY_PROFILE                notarytool's keychain profile (default kaona-notary)
//   KAONA_VIDEO_MAC_DIR                 a checkout of Kaona Video for Mac (no default; relative: to ~),
//                                       read only: libmpv and its libraries, src-tauri/lib/*.dylib
//   CARGO_TARGET_DIR (optional)
// The libraries are signed here, one by one, before the build: tauri copies them as resources
// (Contents/Resources/lib, where mpv.rs looks) and does not sign them, and Apple notarizes an
// app only when each Mach-O in it is signed, with the hardened runtime and a timestamp. The app
// built is kept in livraison/, for an install by hand.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { localConfigArgs, localEnv, playerUpdateEndpoints } from './local-config.mjs';
import crypto from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { envValueOrExit, signingKeyVarsIn, buildKeyMessage, withoutPublishSecrets } from './publish-target.mjs';
import { checkMacLibraries, describeMacCheck, writeMacLibmpvNotices, LIBMPV_NOTICES } from '../video/scripts/libmpv-licence.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const dry = argv.includes('--dry-run');
const asked = (argv.find((a) => a.startsWith('--version=')) || '').slice('--version='.length);
function fail(msg) { console.error('✗ ' + msg); process.exit(1); }
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim();
const sh = (cmd, a) => { try { return execFileSync(cmd, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch { return ''; } };
const tauri = path.join(root, 'node_modules/@tauri-apps/cli/tauri.js');

// --run=… is the PC's mark of its launch: the .command writes it in the log's first line.
for (const a of argv) if (!/^--(dry-run|version=.+|run=[0-9a-f]+)$/.test(a)) fail(`option inconnue : ${a}`);
if (process.platform !== 'darwin' || process.arch !== 'arm64') fail(`Kaona Player pour Mac se construit sur le Mac (Apple silicon), pas ici (${process.platform}/${process.arch})`);
const platformKey = 'darwin-aarch64';
if (!fs.existsSync(tauri)) fail('CLI de Tauri absente : npm ci d’abord (le .command le fait)');

const local = localEnv(root);
{
    const present = signingKeyVarsIn(local);
    if (present.length) fail(buildKeyMessage(present));
}
// This script and its children: no key, no publication token, no admin address.
const env = withoutPublishSecrets(local);
for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k];

// One number everywhere, the music code's (release-player.mjs says why).
const conf = readJson('src-tauri/tauri.conf.json');
const player = readJson('src-tauri/tauri.player.conf.json');
let playerMac = null;
try { playerMac = readJson('src-tauri/tauri.player.macos.conf.json'); } catch { fail('src-tauri/tauri.player.macos.conf.json absent ou illisible'); }
const musicVersion = conf.version;
const product = playerMac.productName || player.productName;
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
if (asked && !/^\d+\.\d+\.\d+-[0-9A-Za-z.]+$/.test(asked)) fail(`--version=${asked} : un numéro de Kaona Player seul est une pré-version (x.y.z-n)`);
if (asked && compareVersions(asked, musicVersion) <= 0) fail(`--version=${asked} n’est pas plus récente que ${musicVersion}`);
const version = asked || musicVersion;

// Where the installed app will ask for its updates: Kaona Player's channel, never Kaona Music's
// (tauri.conf.json), whose archive would put Kaona Music in its place.
try { playerUpdateEndpoints(root); } catch (e) { fail(e.message); }

// What is built comes from the commit the PC checked out here, and from what it assembled with it.
const head = git('rev-parse', 'HEAD');
const changed = () => git('diff', '--name-only', 'HEAD').split('\n').filter(Boolean);
const changedBefore = changed();
if (changedBefore.length) {
    if (!dry) fail(`des fichiers suivis ne sont pas commités ici : ${changedBefore.join(', ')}`);
    console.log(`! (essai) des fichiers suivis ne sont pas commités : ${changedBefore.join(', ')}`);
}
let made = null;
try { made = readJson('dist-player/player-build.json'); } catch { /* said below */ }
if (!made) fail('dist-player/ absent : à envoyer depuis le PC (node scripts/release-player-macos.mjs)');
if (made.platform !== 'macos' || made.tauriAlias || made.selftest) fail('dist-player/ n’est pas un assemblage macOS sans auto-test (build-player.mjs --platform macos)');
// Les adresses du Jellyfin et du Seerr par défaut : posées sur le PC à l'assemblage (video/.env.local, servers-env.mjs).
if (!made.video || made.video.servers !== true) fail('dist-player/ : Kaona Video assemblé sans ses adresses de serveur (video/.env.local du PC) : à renvoyer depuis le PC');
if (made.music.commit !== head || made.music.version !== musicVersion) fail(`dist-player/ porte Kaona Music ${made.music.version} ${String(made.music.commit).slice(0, 7)}, ce dossier est à ${musicVersion} ${head.slice(0, 7)} : à renvoyer depuis le PC`);
let videoSrc = null;
try { videoSrc = fs.readFileSync(path.join(root, 'src-tauri/video-src/COMMIT'), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean); } catch { /* said below */ }
if (!videoSrc || !videoSrc.length) fail('src-tauri/video-src/ absent : à envoyer depuis le PC');
if (videoSrc[0] !== made.video.commit) fail(`src-tauri/video-src/ (Kaona Video ${videoSrc[0].slice(0, 7)}) et dist-player/ (Kaona Video ${String(made.video.commit).slice(0, 7)}) ne viennent pas du même commit`);
// COMMIT lists, after the commit, the copied files that differed from it (vendor-video.mjs).
const unclean = made.music.dirty || made.video.dirty || videoSrc.length > 1;
if (unclean && !dry) fail('dist-player/ ou src-tauri/video-src/ vient de fichiers non commités (Kaona Music ou Kaona Video)');
if (unclean) console.log('! (essai) dist-player/ ou src-tauri/video-src/ vient de fichiers non commités');
console.log(`→ ${product} ${version} (${platformKey}) : Kaona Music ${head.slice(0, 7)}, Kaona Video ${made.video.version} ${made.video.commit.slice(0, 7)}`);

// The certificate and the notarization, as release-desktop.mjs finds them.
if (!env.APPLE_SIGNING_IDENTITY) {
    const m = sh('security', ['find-identity', '-v', '-p', 'codesigning']).match(/"(Developer ID Application: [^"]*\(([A-Z0-9]{10})\))"/);
    if (m) { env.APPLE_SIGNING_IDENTITY = m[1]; env.APPLE_TEAM_ID ||= m[2]; }
}
if (!env.APPLE_SIGNING_IDENTITY) fail('certificat « Developer ID Application » absent du trousseau (Xcode › Réglages › Comptes › Gérer les certificats)');
const identity = env.APPLE_SIGNING_IDENTITY;
const team = env.APPLE_TEAM_ID || (/\(([A-Z0-9]{10})\)$/.exec(identity) || [])[1] || '';
if (!team) fail('équipe du certificat inconnue (APPLE_TEAM_ID)');
// The libraries are signed by codesign itself, from the login keychain, where several valid
// certificates may bear that same name (Lucas's Mac had three on 14 Nov.): codesign then refuses a
// name as « ambiguous ». The first valid one, by its SHA-1, as security lists them; they are all of
// the same team, which is what Apple and the library validation look at.
const signWith = ([...sh('security', ['find-identity', '-v', '-p', 'codesigning']).matchAll(/^\s*\d+\)\s+([0-9A-F]{40})\s+"([^"]+)"/gm)]
    .find((m) => m[2] === identity) || [])[1];
if (!signWith) fail(`certificat « ${identity} » introuvable par security find-identity`);
if (!env.APPLE_CERTIFICATE && String(env.KAONA_DEVELOPER_ID_P12 || '').trim()) {
    const p12 = String(env.KAONA_DEVELOPER_ID_P12).trim();
    try { env.APPLE_CERTIFICATE = fs.readFileSync(p12).toString('base64'); } catch { fail(`KAONA_DEVELOPER_ID_P12 : fichier illisible (${p12})`); }
    env.APPLE_CERTIFICATE_PASSWORD = envValueOrExit('KAONA_DEVELOPER_ID_PASSWORD', env);
}
// Without them: the login keychain's own copy (macOS may ask).
// Never to tauri: its bundler hands them to notarytool as arguments (seen in ps).
for (const k of ['APPLE_ID', 'APPLE_PASSWORD', 'APPLE_API_KEY', 'APPLE_API_KEY_PATH', 'APPLE_API_ISSUER']) delete env[k];
// notarytool's stored credentials: the app-specific password stays in the keychain. Tried
// before a long build; a locked keychain (the screen locked overnight) says so on stderr.
const notaryProfile = env.KAONA_NOTARY_PROFILE || 'kaona-notary';
const notary = ['--keychain-profile', notaryProfile];
{
    const r = spawnSync('xcrun', ['notarytool', 'history', ...notary], { encoding: 'utf8' });
    if (r.status !== 0 && /keychainLocked/.test(`${r.stderr || ''}${r.stdout || ''}`)) fail('notarisation impossible : le trousseau du Mac est verrouillé (écran verrouillé ?). Déverrouille la session du Mac puis relance.');
    if (r.status !== 0) fail(`notarisation impossible : profil « ${notaryProfile} » absent ou refusé. Dans le Terminal du Mac : xcrun notarytool store-credentials ${notaryProfile} --apple-id <ton Apple ID> --team-id ${team}`);
}
console.log(`→ signé par ${identity}, notarisé par le profil « ${notaryProfile} »`);

// What codesign says of a signature: who signed, with which flags, and whether Apple's clock did.
function codeSignature(file) {
    const verified = spawnSync('codesign', ['--verify', '--strict', file], { encoding: 'utf8' }).status === 0;
    const d = spawnSync('codesign', ['-dvv', file], { encoding: 'utf8' });
    const info = `${d.stdout || ''}${d.stderr || ''}`;
    const flags = ((/\bflags=0x[0-9a-f]+\(([^)]*)\)/.exec(info) || [])[1] || '').split(',');
    return {
        verified,
        authority: (/^Authority=(.*)$/m.exec(info) || [])[1] || '',
        team: (/^TeamIdentifier=(.*)$/m.exec(info) || [])[1] || '',
        runtime: flags.includes('runtime'),
        timestamp: /^Timestamp=/m.test(info),
    };
}
// What notarization asks of each Mach-O: our certificate, the hardened runtime, a secure timestamp.
const ours = (s) => s.verified && s.authority.startsWith('Developer ID Application: ') && s.team === team && s.runtime && s.timestamp;

const targetDir = path.resolve(root, 'src-tauri', env.CARGO_TARGET_DIR || 'target');
const bundleDir = path.join(targetDir, 'release', 'bundle', 'macos');

// libmpv and its libraries (IINA's, through Kaona Video's setup-mpv.mjs): Kaona Video for Mac's
// copy, read only, into src-tauri/lib/ (not in git), which then holds those and nothing else.
// A copy signed here differs from its source by its signature, so its bytes cannot say whether
// the source changed: the size and date of the source each copy was made from are kept beside
// the build, and a source that is not the same any more is copied again.
if (!String(env.KAONA_VIDEO_MAC_DIR || '').trim()) fail('KAONA_VIDEO_MAC_DIR absent : le dossier de Kaona Video pour Mac (sa libmpv dans src-tauri/lib)');
const videoMac = path.resolve(os.homedir(), String(env.KAONA_VIDEO_MAC_DIR).trim());
const libFrom = path.join(videoMac, 'src-tauri', 'lib');
const libTo = path.join(root, 'src-tauri', 'lib');
const libRecord = path.join(targetDir, 'kaona-player-libmpv.json');
let dylibs = [];
try { dylibs = fs.readdirSync(libFrom).filter((f) => f.endsWith('.dylib') && fs.statSync(path.join(libFrom, f)).isFile()).sort(); } catch { /* said below */ }
if (!dylibs.includes('libmpv.2.dylib')) fail(`libmpv.2.dylib absent de ${libFrom} (Kaona Video pour Mac, KAONA_VIDEO_MAC_DIR)`);
// Only an LGPL libmpv, with libraries that may go with Kaona Player's licence (FFmpeg without --enable-gpl,
// nothing under the GPL only, nothing unknown): video/scripts/libmpv-licence.mjs, as setup-mpv.mjs checks
// them. IINA's libmpv is GPL: until an LGPL build replaces it, this stops every macOS release, the trial
// (--dry-run) included.
{
    const licence = checkMacLibraries(libFrom);
    console.log(describeMacCheck(licence));
    if (!licence.ok) fail(`libmpv et ses bibliothèques (${libFrom}) ne peuvent pas partir avec Kaona Player : aucune construction`);
}
fs.mkdirSync(libTo, { recursive: true });
for (const f of fs.readdirSync(libTo)) {
    if (dylibs.includes(f) || LIBMPV_NOTICES.includes(f)) continue;
    fs.rmSync(path.join(libTo, f), { recursive: true, force: true });
    console.log(`  src-tauri/lib/${f} retiré (absent de Kaona Video pour Mac)`);
}
let madeFrom = {};
try { madeFrom = JSON.parse(fs.readFileSync(libRecord, 'utf8')); } catch { /* none yet: every copy is made again */ }
let copied = 0;
for (const f of dylibs) {
    const from = path.join(libFrom, f), to = path.join(libTo, f);
    const { size, mtimeMs } = fs.statSync(from);
    const was = madeFrom[f];
    if (fs.existsSync(to) && was && was.size === size && was.mtimeMs === mtimeMs) continue;
    fs.rmSync(to, { force: true });
    fs.copyFileSync(from, to);
    // codesign writes into it.
    fs.chmodSync(to, fs.statSync(to).mode | 0o200);
    madeFrom[f] = { size, mtimeMs };
    copied += 1;
}
// Licence texts and sources of libmpv go in the same folder, hence into the app (bundle.resources « lib/* »).
writeMacLibmpvNotices(libTo);
fs.mkdirSync(targetDir, { recursive: true });
fs.writeFileSync(libRecord, JSON.stringify(Object.fromEntries(dylibs.map((f) => [f, madeFrom[f]])), null, 2) + '\n');
// Signed before the build, with the keychain as it is: the build empties its list (below). An
// unanswered keychain prompt (codesign not yet allowed to use the key, or the keychain locked)
// would wait for ever: two minutes, then it stops.
let signed = 0;
for (const f of dylibs) {
    const file = path.join(libTo, f);
    if (ours(codeSignature(file))) continue;
    // Extended attributes (Finder info, a quarantine) are refused by codesign; tauri clears the app's too.
    execFileSync('xattr', ['-c', file]);
    const r = spawnSync('codesign', ['--force', '--timestamp', '--options', 'runtime', '--sign', signWith, file], { encoding: 'utf8', timeout: 120000 });
    if (r.error && r.error.code === 'ETIMEDOUT') fail(`codesign ne répond plus (${f}) : le trousseau attend sans doute une réponse sur l’écran du Mac (session à déverrouiller, ou « Toujours autoriser » pour codesign), puis relance`);
    if (r.status !== 0) fail(`codesign ${f} : ${String(r.stderr || (r.error && r.error.message) || '').trim()}`);
    if (!ours(codeSignature(file))) fail(`${f} : signature inattendue après codesign (codesign -dvv ${file})`);
    signed += 1;
}
console.log(`→ libmpv : ${dylibs.length} bibliothèques dans src-tauri/lib/ (${copied} copiée(s) de ${libFrom}, ${signed} signée(s))`);

// codesign looks through the user's whole keychain list: a login keychain macOS keeps locked
// makes it wait on a prompt nobody sees. While tauri builds, the list holds only tauri's own
// keychain (the .p12's) and an empty one of ours, always unlocked; the list comes back after,
// even on an error or Ctrl+C (release-desktop.mjs does the same, and says more).
let keychains = null;
function restoreKeychains() {
    if (!keychains) return;
    try { execFileSync('security', ['list-keychains', '-d', 'user', '-s', ...keychains]); } catch { /* the .command puts it back too */ }
    keychains = null;
}
if (env.APPLE_CERTIFICATE) {
    const list = execFileSync('security', ['list-keychains', '-d', 'user'], { encoding: 'utf8' })
        .split('\n').map((l) => l.trim().replace(/^"|"$/g, '')).filter(Boolean);
    if (list.length) {
        keychains = list;
        process.on('exit', restoreKeychains);
        process.on('SIGINT', () => process.exit(130));
        // Holds nothing: its password is no secret.
        const empty = path.join(os.homedir(), 'Library/Keychains/kaona-empty.keychain-db');
        if (!fs.existsSync(empty)) execFileSync('security', ['create-keychain', '-p', 'kaona-empty', empty]);
        execFileSync('security', ['unlock-keychain', '-p', 'kaona-empty', empty]);
        execFileSync('security', ['set-keychain-settings', empty]);
        execFileSync('security', ['list-keychains', '-d', 'user', '-s', empty]);
    }
}

// The app only, as Kaona Music on the Mac. Not tauri.release.conf.json: its beforeBuildCommand would
// build Kaona Music's own page, where Kaona Player takes dist-player/ as it is. The update archive is
// made below, from the notarized app.
const appPath = path.join(bundleDir, `${product}.app`);
console.log(`→ build de ${product} ${version}, sans signature de mise à jour`);
const started = Date.now();
{
    const r = spawnSync(process.execPath, [tauri, 'build', '--bundles', 'app',
        '--config', path.join(root, 'src-tauri/tauri.player.conf.json'),
        '--config', path.join(root, 'src-tauri/tauri.player.macos.conf.json'),
        '--config', JSON.stringify({ ...(asked ? { version: asked } : {}), bundle: { createUpdaterArtifacts: false } }), ...localConfigArgs(root, 'player')], { cwd: root, env, stdio: 'inherit' });
    restoreKeychains();
    if (r.status !== 0) fail('le build a échoué');
}
{
    const plist = path.join(appPath, 'Contents', 'Info.plist');
    if (!fs.existsSync(plist) || fs.statSync(plist).mtimeMs < started - 2000) fail(`${path.relative(bundleDir, plist)} ne sort pas de ce build`);
}
// Tauri may rewrite tracked files (Cargo.toml's features, after the configuration): put back as
// committed, and said, for the next build starts from a clean folder.
{
    const touched = changed().filter((f) => !changedBefore.includes(f));
    if (touched.length) {
        console.log(`! le build a modifié ${touched.join(', ')} (à commiter s’il le faut) : remis comme au commit`);
        execFileSync('git', ['-C', root, 'checkout', '--', ...touched]);
    }
}

// What Apple checks, checked first: the app sealed with our certificate and the hardened
// runtime, and each library it carries signed the same way.
{
    const v = spawnSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], { encoding: 'utf8' });
    if (v.status !== 0) fail(`codesign --verify --deep --strict refuse l’app :\n${String(v.stderr).trim()}`);
    if (!ours(codeSignature(appPath))) fail(`${product}.app n’est pas signée par ${identity} avec le durcissement et l’horodatage`);
    const libDir = path.join(appPath, 'Contents', 'Resources', 'lib');
    const carried = fs.existsSync(libDir) ? fs.readdirSync(libDir).filter((f) => f.endsWith('.dylib')).sort() : [];
    const missing = dylibs.filter((f) => !carried.includes(f));
    if (missing.length) fail(`Contents/Resources/lib : ${missing.length} bibliothèque(s) sur ${dylibs.length} absente(s) (${missing.slice(0, 3).join(', ')}) : bundle.resources « lib/* » ?`);
    const noNotice = LIBMPV_NOTICES.filter((n) => !fs.existsSync(path.join(libDir, n)));
    if (noNotice.length) fail(`Contents/Resources/lib : textes de licence de libmpv absents (${noNotice.join(', ')})`);
    const unsigned = carried.filter((f) => !ours(codeSignature(path.join(libDir, f))));
    if (unsigned.length) fail(`Contents/Resources/lib : ${unsigned.length} bibliothèque(s) sans la signature Developer ID durcie (${unsigned.slice(0, 3).join(', ')})`);
    console.log(`→ signatures vérifiées : l’app et ses ${carried.length} bibliothèques (Developer ID, durcissement, horodatage)`);
}

// Notarized here, the keychains back in place (release-desktop.mjs, notarizeMac). Apple's ticket
// is stapled on the app (it opens without a network too), then the update archive is made from it.
// Names without spaces, unique per version and platform: the ones the channel serves.
const delivery = path.join(root, 'livraison');
const tgzName = `KaonaPlayer_${version}_${platformKey}.app.tar.gz`;
const zipName = `KaonaPlayer_${version}_${platformKey}.zip`;
const tgz = path.join(delivery, tgzName);
const handZip = path.join(delivery, zipName);
fs.mkdirSync(delivery, { recursive: true });
// A .sig of an earlier build of this version would not match the new archive.
for (const f of [tgz, `${tgz}.sig`, handZip]) fs.rmSync(f, { force: true });
{
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kaona-player-notary-'));
    const zip = path.join(tmp, 'KaonaPlayer.zip');
    execFileSync('ditto', ['-c', '-k', '--keepParent', appPath, zip]);
    console.log('→ notarisation par Apple (quelques minutes)…');
    const r = spawnSync('xcrun', ['notarytool', 'submit', zip, ...notary, '--wait', '--output-format', 'json'], { encoding: 'utf8' });
    fs.rmSync(tmp, { recursive: true, force: true });
    let out = {};
    try { out = JSON.parse(r.stdout); } catch { /* said below */ }
    if (out.status !== 'Accepted') {
        if (out.id) spawnSync('xcrun', ['notarytool', 'log', out.id, ...notary], { stdio: 'inherit' });
        fail(`notarisation refusée : ${[out.status, out.message, r.stderr].filter(Boolean).join(' ').trim()}`);
    }
    console.log(`→ notarisée (${out.id})`);
    execFileSync('xcrun', ['stapler', 'staple', appPath], { stdio: ['ignore', 'ignore', 'inherit'] });
    execFileSync('xcrun', ['stapler', 'validate', appPath], { stdio: ['ignore', 'ignore', 'inherit'] });
    const gk = spawnSync('spctl', ['-a', '-vv', appPath], { encoding: 'utf8' });
    if (gk.status !== 0 || !/Notarized Developer ID/.test(gk.stderr)) fail('Gatekeeper refuse l’app : ' + String(gk.stderr).trim());
    execFileSync('tar', ['--no-mac-metadata', '-czf', tgz, '-C', bundleDir, path.basename(appPath)], { env: { ...env, COPYFILE_DISABLE: '1' } });
    console.log('→ ticket agrafé, Gatekeeper l’accepte, archive de mise à jour faite (pas encore signée)');
}
execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', appPath, handZip]);
{
    // The app inside is the stapled one: Gatekeeper accepts it once unpacked, offline too.
    const check = fs.mkdtempSync(path.join(os.tmpdir(), 'kaona-player-zip-'));
    execFileSync('ditto', ['-x', '-k', handZip, check]);
    const gk = spawnSync('spctl', ['-a', '-vv', path.join(check, `${product}.app`)], { encoding: 'utf8' });
    fs.rmSync(check, { recursive: true, force: true });
    if (gk.status !== 0 || !/Notarized Developer ID/.test(gk.stderr)) fail('le .zip à télécharger : Gatekeeper refuse l’app qu’il contient : ' + String(gk.stderr).trim());
}

// A copy to install by hand (dragged into Applications), replaced at each build.
const delivered = path.join(delivery, `${product}.app`);
fs.rmSync(delivered, { recursive: true, force: true });
execFileSync('ditto', [appPath, delivered]);
console.log(`→ copie à installer à la main : ${delivered}`);

// What the PC takes back (release-player-macos.mjs) and checks on arrival.
const files = [tgz, handZip].map((f) => {
    const data = fs.readFileSync(f);
    return { name: path.basename(f), size: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex') };
});
fs.writeFileSync(path.join(delivery, 'kaona-player-macos.json'), JSON.stringify({ version, commit: head, files }, null, 2) + '\n');
for (const f of files) console.log(`→ livraison/${f.name} : ${(f.size / 1e6).toFixed(1)} Mo, SHA-256 ${f.sha256}`);
console.log(`✓ ${product} ${version} construit pour ${platformKey}, pas publié`);
if (dry) console.log('(essai : construction à ne pas publier)');
else console.log(`  signer et publier, sur le PC : node scripts/release-player.mjs --artifact="livraison/${tgzName}"${asked ? ` --version=${asked}` : ''}`);
