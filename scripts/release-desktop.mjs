#!/usr/bin/env node
// Builds Kaona for this desktop, then, as a separate step, signs the finished
// file and publishes it on kaona-api, which serves it to the installed apps.
//
//   node scripts/release-desktop.mjs            build only: no key, no token. Prints the file, its
//                                               SHA-256 and the command of the next step
//   node scripts/release-desktop.mjs --artifact=<file> [--target=<platform>]
//                                               sign that file and publish it
//   node scripts/release-desktop.mjs --artifact=<file> --dry-run
//                                               sign it, show what would be sent
//
// The build runs the code of every dependency, so it refuses to start when the updater's key or its password
// is in the environment, and its children get no publication token. --artifact is the only step that reads the
// key (run it in a shell of its own); it runs the tauri signer alone, and reads the token just before sending.
// The signature and the upload happen on the machine that runs that step, never in the CI (which only builds,
// without the local addresses: its files are not for publication). Linux: scripts/release-linux.mjs builds,
// then --artifact with --target=linux-x86_64 (and linux-x86_64-deb). Mac: scripts/release-macos.command builds,
// signs and notarizes for Apple, then --artifact=<…app.tar.gz> with --target=darwin-aarch64, and again with
// --target=darwin-x86_64 for a universal build. A <file>.sig already beside the file is reused (no key needed).
//
// Needs (environment only: a NAME_FILE variable names a file to read instead):
//   KAONA_UPDATE_SIGNING_KEY            --artifact only: the updater's key file (or TAURI_SIGNING_PRIVATE_KEY)
//   TAURI_SIGNING_PRIVATE_KEY_PASSWORD  --artifact only: its password (or TAURI_SIGNING_PRIVATE_KEY_PASSWORD_FILE)
//   KAONA_UPDATES_TOKEN_ROOT            --artifact only: Kaona Music's channel (or _FILE), else the shared
//   KAONA_UPDATES_TOKEN                 (or KAONA_UPDATES_TOKEN_FILE; scripts/publish-target.mjs)
//   KAONA_API (the public address of kaona-api, no default)
//   KAONA_API_ADMIN_URL or KAONA_API_ADMIN_URL_FILE (optional): the uploads by kaona-api's admin address
//     (scripts/publish-target.mjs)
//   RELEASE_NOTES (optional, else the last commit's subject)
// On a Mac, also, for the build, the Apple signature and the notarization, from the login keychain
// unless set (scripts/release-macos.command runs it from Terminal):
//   APPLE_SIGNING_IDENTITY, APPLE_TEAM_ID  the « Developer ID Application » certificate
//   APPLE_CERTIFICATE(_PASSWORD)           the « Developer ID » .p12 (base64), or
//   KAONA_DEVELOPER_ID_P12           the Developer ID .p12 file, with KAONA_DEVELOPER_ID_PASSWORD (or _FILE)
//                                          tauri imports it in a keychain of its own,
//                                          so codesign never waits on a keychain prompt
//   the notarization                       notarytool's keychain profile « kaona-notary »
//                                          (KAONA_NOTARY_PROFILE), made once in Terminal:
//                                          xcrun notarytool store-credentials kaona-notary
//                                            --apple-id <Apple ID> --team-id <Team ID>
//                                          (it asks for the app-specific password itself).
//                                          The password is never in an argument, a log or
//                                          a file: tauri only signs, and the app is
//                                          notarized here once the keychains are back.
// The version is the one of src-tauri/tauri.conf.json: bump it first.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { localConfigArgs, localEnv } from './local-config.mjs';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { releaseNotes } from './release-notes.mjs';
import { targetOrExit, preflight, updaterKeyOrExit, tokenOrExit, envValueOrExit, signingKeyVarsIn, buildKeyMessage, withoutPublishSecrets } from './publish-target.mjs';
import { signArgs, signedVersionProblem } from './signed-version.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const opt = (name) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : ''; };
const prebuilt = opt('artifact');

const env = localEnv(root);
const fail = (msg) => { console.error('✗ ' + msg); process.exit(1); };
if (args.has('--no-build')) fail('--no-build n’existe plus : signer et publier le fichier construit avec --artifact=<fichier>');
if (process.argv.some((x) => x === '--artifact' || x === '--artifact=')) fail('écrire --artifact=<fichier>');
if (!prebuilt) {
    const present = signingKeyVarsIn(env);
    if (present.length) fail(buildKeyMessage(present));
}
// Where the uploads go (scripts/publish-target.mjs): the admin address when KAONA_API_ADMIN_URL (or
// KAONA_API_ADMIN_URL_FILE) says so, else the public address. The token is read at the time of sending.
const upload = targetOrExit('root', env, { withToken: false });
const api = upload.readBase; // reads and links: the address the installed apps use
const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
const version = conf.version;
// notarytool's stored credentials: the app-specific password stays in the
// keychain (macOS's own, not the login keychain file: no --keychain).
const notaryProfile = env.KAONA_NOTARY_PROFILE || 'kaona-notary';
if (prebuilt) await preflight(upload, { dry: args.has('--dry-run') });

// The platform key the updater asks with ({{target}}-{{arch}}).
// --target=linux-x86_64 (or linux-x86_64-deb, the .deb's) for a build made elsewhere.
const [optTarget, ...optRest] = (opt('target') || '').split('-');
const optArch = optRest.join('-');
const target = optTarget || { win32: 'windows', darwin: 'darwin', linux: 'linux' }[process.platform];
const arch = optArch || { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
if (!target || !arch) fail(`plateforme non gérée : ${process.platform}/${process.arch}`);
if (prebuilt) {
    // Kaona Player's files are signed with the same key: one of them here would take Kaona Music's place.
    if (/^Kaona ?(Player|Video)/.test(path.basename(prebuilt))) fail(`${path.basename(prebuilt)} n’est pas un fichier de Kaona Music`);
    const ends = { windows: '.exe', darwin: '.app.tar.gz', linux: arch.endsWith('-deb') ? '.deb' : '.AppImage' }[target];
    if (!ends || !prebuilt.endsWith(ends)) fail(`${path.basename(prebuilt)} ne va pas avec --target=${target}-${arch}${ends ? ` (attendu : un fichier ${ends})` : ''}`);
}

// macOS opens only a signed and notarized app without a warning.
if (target === 'darwin' && !prebuilt) {
    const sh = (cmd, a) => { try { return execFileSync(cmd, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch { return ''; } };
    if (!env.APPLE_SIGNING_IDENTITY) {
        const m = sh('security', ['find-identity', '-v', '-p', 'codesigning']).match(/"(Developer ID Application: [^"]*\(([A-Z0-9]{10})\))"/);
        if (m) { env.APPLE_SIGNING_IDENTITY = m[1]; env.APPLE_TEAM_ID ||= m[2]; }
    }
    if (!env.APPLE_SIGNING_IDENTITY) fail('certificat « Developer ID Application » absent du trousseau (Xcode › Réglages › Comptes › Gérer les certificats)');
    if (!env.APPLE_CERTIFICATE && String(env.KAONA_DEVELOPER_ID_P12 || '').trim()) {
        const p12 = String(env.KAONA_DEVELOPER_ID_P12).trim();
        try { env.APPLE_CERTIFICATE = fs.readFileSync(p12).toString('base64'); } catch { fail(`KAONA_DEVELOPER_ID_P12 : fichier illisible (${p12})`); }
        env.APPLE_CERTIFICATE_PASSWORD = envValueOrExit('KAONA_DEVELOPER_ID_PASSWORD', env);
    }
    // Without them: the login keychain's own copy (macOS may ask).
    // Never to tauri: its bundler hands them to notarytool as arguments (seen in ps).
    for (const k of ['APPLE_ID', 'APPLE_PASSWORD', 'APPLE_API_KEY', 'APPLE_API_KEY_PATH', 'APPLE_API_ISSUER']) delete env[k];
    // The profile, before a long build.
    const r = spawnSync('xcrun', ['notarytool', 'history', '--keychain-profile', notaryProfile], { encoding: 'utf8' });
    // A locked keychain (the Mac's screen locked overnight) says so on stderr: shown as is.
    if (r.status !== 0 && /keychainLocked/.test(`${r.stderr || ''}${r.stdout || ''}`)) fail('notarisation impossible : le trousseau du Mac est verrouillé (écran verrouillé ?). Déverrouille la session du Mac puis relance l’étape macos.');
    if (r.status !== 0) fail(`notarisation impossible : profil « ${notaryProfile} » absent ou refusé. Dans le Terminal du Mac : xcrun notarytool store-credentials ${notaryProfile} --apple-id <ton Apple ID> --team-id ${env.APPLE_TEAM_ID || '<Team ID>'}`);
    console.log(`→ signé par ${env.APPLE_SIGNING_IDENTITY}, notarisé par le profil « ${notaryProfile} »`);
}

// codesign looks through the user's whole keychain list: a login keychain
// macOS keeps locked (the screen locked, or seen through a remote screen)
// makes it wait on a prompt nobody sees. While tauri builds, the list holds
// only tauri's own keychain (the .p12's) and an empty one of ours, always
// unlocked (macOS puts the login keychain back in a list left empty); the
// list comes back after, even on an error or Ctrl+C.
let keychains = null;
function restoreKeychains() {
    if (!keychains) return;
    try { execFileSync('security', ['list-keychains', '-d', 'user', '-s', ...keychains]); } catch { /* said below */ }
    keychains = null;
}
if (target === 'darwin' && env.APPLE_CERTIFICATE && !prebuilt) {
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

if (!prebuilt) {
    console.log(`→ build ${version} (${target}-${arch}), sans signature de mise à jour`);
    // A Mac needs only the app (and its update archive): no disk image, whose
    // window layout is scripted through the Finder.
    const bundles = target === 'darwin' ? ['--bundles', 'app'] : [];
    const r = spawnSync(process.execPath, [path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'), 'build', ...bundles, '--config', path.join(root, 'src-tauri/tauri.release.conf.json'), ...localConfigArgs(root, 'base'), '--config', JSON.stringify({ bundle: { createUpdaterArtifacts: false } })], { cwd: root, env: withoutPublishSecrets(env), stdio: 'inherit' });
    restoreKeychains();
    if (r.status !== 0) fail('le build a échoué');
}

// The installer the updater runs, and its signature, by platform.
const bundle = path.join(root, 'src-tauri/target/release/bundle');

// macOS: notarized here, the keychains back in place. Apple's ticket is
// stapled on the app (it opens without a network too), then the update
// archive is made from it (signed by the --artifact step).
if (target === 'darwin' && !prebuilt) notarizeMac();
function notarizeMac() {
    const dir = path.join(bundle, 'macos');
    const app = fs.readdirSync(dir).find((f) => f.endsWith('.app'));
    if (!app) fail(`app introuvable dans ${dir}`);
    const appPath = path.join(dir, app);
    const notary = ['--keychain-profile', notaryProfile];
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kaona-notary-'));
    try {
        const zip = path.join(tmp, 'Kaona.zip');
        execFileSync('ditto', ['-c', '-k', '--keepParent', appPath, zip]);
        console.log('→ notarisation par Apple (quelques minutes)…');
        const r = spawnSync('xcrun', ['notarytool', 'submit', zip, ...notary, '--wait', '--output-format', 'json'], { encoding: 'utf8' });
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
        const tgz = path.join(dir, `${app}.tar.gz`);
        for (const f of [tgz, tgz + '.sig']) fs.rmSync(f, { force: true });
        execFileSync('tar', ['--no-mac-metadata', '-czf', tgz, '-C', dir, app], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
        console.log('→ ticket agrafé, archive de mise à jour faite');
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}
function artifact() {
    if (target === 'windows') {
        const dir = path.join(bundle, 'nsis');
        const exe = fs.readdirSync(dir).find((f) => f.endsWith('-setup.exe') && f.includes(`_${version}_`));
        return exe && { file: path.join(dir, exe), sig: path.join(dir, exe + '.sig') };
    }
    if (target === 'darwin') {
        const dir = path.join(bundle, 'macos');
        const tgz = fs.readdirSync(dir).find((f) => f.endsWith('.app.tar.gz'));
        return tgz && { file: path.join(dir, tgz), sig: path.join(dir, tgz + '.sig') };
    }
    const dir = path.join(bundle, 'appimage');
    const img = fs.readdirSync(dir).find((f) => f.endsWith('.AppImage'));
    return img && { file: path.join(dir, img), sig: path.join(dir, img + '.sig') };
}
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
// The build ends here. A .sig left by an earlier build of this version would not match the new file.
if (!prebuilt) {
    const built = artifact();
    if (!built || !fs.existsSync(built.file)) fail(`installeur ${version} introuvable dans ${bundle}`);
    fs.rmSync(built.sig, { force: true });
    const file = path.relative(root, built.file).split(path.sep).join('/');
    console.log(`✓ Kaona ${version} construit pour ${target}-${arch}, pas publié : ${file}`);
    console.log(`  SHA-256 ${sha256(built.file)}`);
    console.log(`  signer et publier : node scripts/release-desktop.mjs --artifact="${file}" --target=${target}-${arch}`);
    process.exit(0);
}
// The finished file, built here or elsewhere: the only step that reads the key, given to the signer alone.
function signed() {
    const file = path.resolve(prebuilt);
    const sig = file + '.sig';
    if (!fs.existsSync(file)) fail(`fichier introuvable : ${prebuilt}`);
    console.log(`  SHA-256 ${sha256(file)}`);
    if (fs.existsSync(sig)) console.log(`→ signature déjà là, réutilisée (${path.basename(sig)})`);
    else {
        const keyed = { ...env };
        updaterKeyOrExit(keyed);
        const signerEnv = { ...withoutPublishSecrets(env), TAURI_SIGNING_PRIVATE_KEY: keyed.TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: keyed.TAURI_SIGNING_PRIVATE_KEY_PASSWORD };
        const r = spawnSync(process.execPath, [path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'), ...signArgs(file, version)], { cwd: root, env: signerEnv, stdio: ['ignore', 'ignore', 'inherit'] });
        if (r.status !== 0) fail('signature impossible de ' + path.basename(file));
    }
    return { file, sig };
}
const a = signed();
if (!fs.existsSync(a.sig)) fail(`signature absente (${path.basename(a.sig)})`);

// A name without spaces, unique per version and platform.
const name = `Kaona_${version}_${target}-${arch}${path.extname(a.file) === '.gz' ? '.app.tar.gz' : path.extname(a.file)}`;
const signature = fs.readFileSync(a.sig, 'utf8').trim();
{ const p = signedVersionProblem(signature, version); if (p) fail(p); }
let notes = env.RELEASE_NOTES || '';
if (!notes) { try { notes = releaseNotes(execFileSync('git', ['log', '-12', '--format=%s'], { cwd: root, encoding: 'utf8', env: withoutPublishSecrets(env) }).split('\n')); } catch { notes = ''; } }

console.log(`→ ${path.basename(a.file)} (${(fs.statSync(a.file).size / 1e6).toFixed(1)} Mo) → ${api}/v1/updates/files/${name}`);
if (args.has('--dry-run')) { console.log('(essai : rien n\'est envoyé)'); process.exit(0); }

const token = tokenOrExit('root', env);
async function put(pathname, body, type) {
    const res = await fetch(upload.putBase + pathname, { method: 'PUT', redirect: 'error', headers: { Authorization: `Bearer ${token}`, 'Content-Type': type }, body });
    const text = await res.text();
    if (!res.ok) fail(`${pathname} : HTTP ${res.status} ${text}`);
    return text;
}
await put(`/v1/updates/files/${encodeURIComponent(name)}`, fs.readFileSync(a.file), 'application/octet-stream');

// kaona-api merges the platforms of a same version: Windows and macOS can
// each publish their own build of it.
const platforms = { [`${target}-${arch}`]: { file: name, signature } };
await put('/v1/updates/manifest', JSON.stringify({ version, notes, pub_date: new Date().toISOString(), platforms }), 'application/json');
console.log(`✓ Kaona ${version} publié pour ${target}-${arch}. Les applications installées le proposeront au prochain lancement.`);
