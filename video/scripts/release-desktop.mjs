#!/usr/bin/env node
// Builds Kaona Video for Windows, then, as a separate step, signs its update installer and publishes
// it on kaona-api, which serves it to the installed apps (/v1/updates/video/, src-tauri/src/update.rs).
// Taken from Kaona Music's scripts/release-desktop.mjs, without macOS (scripts/release-macos.mjs).
//
//   node scripts/release-desktop.mjs             build: no key, no token. Prints the file, its SHA-256
//                                                and the command of the next step
//   node scripts/release-desktop.mjs --artifact=<file>
//                                                sign that installer and publish it
//   node scripts/release-desktop.mjs --artifact=<file> --dry-run
//                                                sign it, show what would be sent
//
// The build runs the code of every dependency, so it refuses to start when the updater's key or its
// password is in the environment, and its children get no publication token. --artifact is the only step
// that reads the key (run it in a shell of its own): it runs the tauri signer alone, and reads the token
// just before sending. A <file>.sig already beside the file is reused (no key needed).
//
// Needs (environment only: a NAME_FILE variable names a file to read instead):
//   KAONA_VIDEO_UPDATE_SIGNING_KEY      --artifact only: Kaona Video's updater key file (or TAURI_SIGNING_PRIVATE_KEY)
//   TAURI_SIGNING_PRIVATE_KEY_PASSWORD  --artifact only: its password (or TAURI_SIGNING_PRIVATE_KEY_PASSWORD_FILE)
//   KAONA_UPDATES_TOKEN_VIDEO           --artifact only: Kaona Video's channel (or _FILE), else the shared
//   KAONA_UPDATES_TOKEN                 (or KAONA_UPDATES_TOKEN_FILE; scripts/publish-target.mjs)
//   KAONA_API (the public address of kaona-api, no default)
//   KAONA_API_ADMIN_URL or KAONA_API_ADMIN_URL_FILE (optional): the uploads by kaona-api's admin address
//     (scripts/publish-target.mjs)
//   RELEASE_NOTES (--artifact; optional, else the last commits' subjects)
// None of them is printed or passed as an argument: the signer reads them from its
// environment. The version is the one of src-tauri/tauri.conf.json: bump it first.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { guard, tagRelease } from './garde-publication.mjs';
import { requireServersEnv } from './servers-env.mjs';
import { targetOrExit, preflight, updaterKeyOrExit, tokenOrExit, signingKeyVarsIn, buildKeyMessage, withoutPublishSecrets } from '../../scripts/publish-target.mjs';
import { signArgs, signedVersionProblem } from '../../scripts/signed-version.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const prebuilt = (process.argv.find((a) => a.startsWith('--artifact=')) || '').slice('--artifact='.length);
const fail = (msg) => {
    console.error('✗ ' + msg);
    process.exit(1);
};

if (args.has('--no-build')) fail('--no-build n’existe plus : signer et publier le fichier construit avec --artifact=<fichier>');
if (process.argv.some((x) => x === '--artifact' || x === '--artifact=')) fail('écrire --artifact=<fichier>');
if (process.platform !== 'win32' || process.arch !== 'x64') fail(`seul Windows x64 est publié pour l’instant (ici : ${process.platform}/${process.arch})`);
if (!prebuilt) {
    const present = signingKeyVarsIn(process.env);
    if (present.length) fail(buildKeyMessage(present));
    // Une publication part d'un commit propre et testé (scripts/garde-publication.mjs).
    guard({ label: 'Kaona Video Windows' });
}

const env = { ...process.env };
// La passerelle vers Kaona Player (src/app/passerelle.js, main.js) : l'appli Kaona Video publiée ici
// n'est plus que sa dernière version, qui renvoie vers Kaona Player (28 nov.).
env.VITE_KAONA_PASSERELLE = '1';
// The node and npm running this script, for tauri's beforeBuildCommand (npm run
// build), and rustup's cargo, which tauri builds with: found even when they are
// not on the PATH (Lucas's PC has neither).
const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
const cargoBin = path.join(env.CARGO_HOME || path.join(os.homedir(), '.cargo'), 'bin');
env[pathKey] = [path.dirname(process.execPath), ...(fs.existsSync(cargoBin) ? [cargoBin] : []), env[pathKey] || ''].join(path.delimiter);
// What every child gets: no key, no publication token, no admin address.
const childEnv = withoutPublishSecrets(env);
// Where the uploads go (scripts/publish-target.mjs): the admin address when KAONA_API_ADMIN_URL (or
// KAONA_API_ADMIN_URL_FILE) says so, else the public address. The token is read at the time of sending.
const target = targetOrExit('video', env, { withToken: false });
const api = target.readBase; // reads and links: the address the installed apps use
const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
const version = conf.version;

if (prebuilt) await preflight(target, { dry: args.has('--dry-run') });
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// The build ends here, unsigned.
if (!prebuilt) {
    // Les adresses du Jellyfin et du Seerr par défaut (.env.local de ce dossier, servers-env.mjs) : sans elles, rien ne part.
    requireServersEnv(root, { who: 'release-desktop', shell: childEnv });
    console.log(`→ build ${version} (windows-x86_64), sans signature de mise à jour`);
    // NSIS only: the updater runs it in passive mode; an .msi would only add WiX and minutes.
    const r = spawnSync(
        process.execPath,
        [path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'), 'build', '--bundles', 'nsis', '--config', path.join(root, 'src-tauri/tauri.release.conf.json'), ...(fs.existsSync(path.join(root, 'src-tauri/tauri.local.conf.json')) ? ['--config', path.join(root, 'src-tauri/tauri.local.conf.json')] : []), '--config', JSON.stringify({ bundle: { createUpdaterArtifacts: false } })],
        { cwd: root, env: childEnv, stdio: 'inherit' }
    );
    if (r.status !== 0) fail('le build a échoué');
    const exe = path.join(root, 'src-tauri/target/release/bundle/nsis', `${conf.productName}_${version}_x64-setup.exe`);
    if (!fs.existsSync(exe)) fail(`installeur ${version} introuvable : ${exe}`);
    // A .sig left by an earlier build of this version would not match the new file.
    fs.rmSync(exe + '.sig', { force: true });
    const file = path.relative(root, exe).split(path.sep).join('/');
    console.log(`✓ Kaona Video ${version} construit pour windows-x86_64, pas publié : ${file}`);
    console.log(`  SHA-256 ${sha256(exe)}`);
    console.log(`  signer et publier : node scripts/release-desktop.mjs --artifact="${file}"`);
    process.exit(0);
}

const exe = path.resolve(prebuilt);
const sig = exe + '.sig';
if (path.basename(exe) !== `${conf.productName}_${version}_x64-setup.exe`) fail(`${path.basename(exe)} : attendu ${conf.productName}_${version}_x64-setup.exe`);
if (!fs.existsSync(exe)) fail(`installeur introuvable : ${prebuilt}`);
console.log(`  SHA-256 ${sha256(exe)}`);
// The only step that reads the key, given to the signer alone.
if (fs.existsSync(sig)) console.log(`→ signature déjà là, réutilisée (${path.basename(sig)})`);
else {
    const keyed = { ...env };
    // Kaona Video's key has a password: an empty one only when said so (TAURI_SIGNING_PRIVATE_KEY_PASSWORD="").
    const passwordSaid = env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD !== undefined || !!String(env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD_FILE || '').trim();
    updaterKeyOrExit(keyed, 'KAONA_VIDEO_UPDATE_SIGNING_KEY');
    if (!passwordSaid) fail('mot de passe de la clé absent (TAURI_SIGNING_PRIVATE_KEY_PASSWORD ou TAURI_SIGNING_PRIVATE_KEY_PASSWORD_FILE)');
    const signerEnv = { ...childEnv, TAURI_SIGNING_PRIVATE_KEY: keyed.TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: keyed.TAURI_SIGNING_PRIVATE_KEY_PASSWORD };
    const r = spawnSync(process.execPath, [path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'), ...signArgs(exe, version)], { cwd: root, env: signerEnv, stdio: ['ignore', 'ignore', 'inherit'] });
    if (r.status !== 0 || !fs.existsSync(sig)) fail('signature impossible de ' + path.basename(exe));
}

// A name without spaces, unique per version and platform.
const name = `KaonaVideo_${version}_windows-x86_64.exe`;
const signature = fs.readFileSync(sig, 'utf8').trim();
{ const p = signedVersionProblem(signature, version); if (p) fail(p); }
let notes = env.RELEASE_NOTES || '';
if (!notes) {
    try {
        notes = releaseNotes(execFileSync('git', ['log', '-12', '--format=%s', '--', '.'], { cwd: root, encoding: 'utf8', env: childEnv }).split('\n'));
    } catch {
        notes = '';
    }
}

console.log(`→ ${path.basename(exe)} (${(fs.statSync(exe).size / 1e6).toFixed(1)} Mo) → ${api}/v1/updates/video/files/${name}`);
console.log(`  nouveautés : ${notes || '(aucune)'}`);
if (args.has('--dry-run')) {
    console.log('(essai : rien n’est envoyé)');
    process.exit(0);
}
const token = tokenOrExit('video', env);

async function put(pathname, body, type) {
    const res = await fetch(target.putBase + pathname, { method: 'PUT', redirect: 'error', headers: { Authorization: `Bearer ${token}`, 'Content-Type': type }, body });
    const text = await res.text();
    if (!res.ok) fail(`${pathname} : HTTP ${res.status} ${text}`);
    return text;
}
await put(`/v1/updates/video/files/${encodeURIComponent(name)}`, fs.readFileSync(exe), 'application/octet-stream');
const platforms = { 'windows-x86_64': { file: name, signature } };
await put('/v1/updates/video/manifest', JSON.stringify({ version, notes, pub_date: new Date().toISOString(), platforms }), 'application/json');
console.log(`✓ Kaona Video ${version} publié pour windows-x86_64. Les applis installées le proposeront au prochain lancement.`);
tagRelease();
console.log(`  Une appli d’avant les mises à jour s’installe une fois à la main : ${api}/v1/updates/video/files/${name}`);

// The notes an update shows, as in Kaona Music (scripts/release-notes.mjs): the
// commits' subjects as Lucas reads them. Chores, docs, tests and merges say
// nothing to the family; « feat(x): » and the like lose their prefix.
function releaseNotes(subjects, max = 12) {
    const out = [];
    for (const raw of subjects) {
        let s = String(raw || '').trim();
        if (!s || /^(chore|docs|test|style|ci|build|merge|wip|fusion)\b/i.test(s)) continue;
        s = s.replace(/^(feat|fix|perf|refactor)(\([^)]*\))?!?:\s*/i, '').trim();
        if (!s) continue;
        s = s.charAt(0).toUpperCase() + s.slice(1);
        if (!out.includes(s)) out.push(s);
        if (out.length >= max) break;
    }
    return out.join(' ; ');
}
