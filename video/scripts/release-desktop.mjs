#!/usr/bin/env node
// Builds Kaona Video for Windows, signs its update installer and publishes it
// on kaona-api, which serves it to the installed apps (/v1/updates/video/,
// src-tauri/src/update.rs). Taken from Kaona Music's scripts/release-desktop.mjs,
// without macOS (no Apple signature or notarization here yet).
//
//   node scripts/release-desktop.mjs             build + publish
//   node scripts/release-desktop.mjs --no-build  publish what is already built
//   node scripts/release-desktop.mjs --dry-run   build, show what would be sent
//
// Needs (environment only: a NAME_FILE variable names a file to read instead):
//   KAONA_VIDEO_UPDATE_SIGNING_KEY      Kaona Video's updater key file (or TAURI_SIGNING_PRIVATE_KEY)
//   TAURI_SIGNING_PRIVATE_KEY_PASSWORD  its password (or TAURI_SIGNING_PRIVATE_KEY_PASSWORD_FILE)
//   KAONA_UPDATES_TOKEN_VIDEO           Kaona Video's channel (or _FILE), else the shared
//   KAONA_UPDATES_TOKEN                 (or KAONA_UPDATES_TOKEN_FILE; scripts/publish-target.mjs)
//   KAONA_API (the public address of kaona-api, no default)
//   KAONA_API_ADMIN_URL or KAONA_API_ADMIN_URL_FILE (optional): the uploads by kaona-api's admin address
//     (scripts/publish-target.mjs)
//   RELEASE_NOTES (optional, else the last commits' subjects)
// None of them is printed or passed as an argument: tauri reads them from its
// environment. The version is the one of src-tauri/tauri.conf.json: bump it first.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { guard, tagRelease } from './garde-publication.mjs';
import { requireServersEnv } from './servers-env.mjs';
import { targetOrExit, preflight, updaterKeyOrExit, missingTokenMessage } from '../../scripts/publish-target.mjs';
import { signedVersionProblem } from '../../scripts/signed-version.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const fail = (msg) => {
    console.error('✗ ' + msg);
    process.exit(1);
};

if (process.platform !== 'win32' || process.arch !== 'x64') fail(`seul Windows x64 est publié pour l’instant (ici : ${process.platform}/${process.arch})`);
// Une publication part d'un commit propre et testé (scripts/garde-publication.mjs).
guard({ label: 'Kaona Video Windows' });

const env = { ...process.env };
// La passerelle vers Kaona Player (src/app/passerelle.js, main.js) : l'appli Kaona Video publiée ici
// n'est plus que sa dernière version, qui renvoie vers Kaona Player (28 nov.).
env.VITE_KAONA_PASSERELLE = '1';
// Kaona Video's key has a password: an empty one only when said so (TAURI_SIGNING_PRIVATE_KEY_PASSWORD="").
const passwordSaid = env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD !== undefined || !!String(env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD_FILE || '').trim();
updaterKeyOrExit(env, 'KAONA_VIDEO_UPDATE_SIGNING_KEY');
// The node and npm running this script, for tauri's beforeBuildCommand (npm run
// build), and rustup's cargo, which tauri builds with: found even when they are
// not on the PATH (Lucas's PC has neither).
const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
const cargoBin = path.join(env.CARGO_HOME || path.join(os.homedir(), '.cargo'), 'bin');
env[pathKey] = [path.dirname(process.execPath), ...(fs.existsSync(cargoBin) ? [cargoBin] : []), env[pathKey] || ''].join(path.delimiter);
// Where the uploads go and with which token (scripts/publish-target.mjs): the admin address when
// KAONA_API_ADMIN_URL (or KAONA_API_ADMIN_URL_FILE) says so, else the public address.
const target = targetOrExit('video', env);
const token = target.token;
const api = target.readBase; // reads and links: the address the installed apps use
const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
const version = conf.version;

if (!passwordSaid) fail('mot de passe de la clé absent (TAURI_SIGNING_PRIVATE_KEY_PASSWORD ou TAURI_SIGNING_PRIVATE_KEY_PASSWORD_FILE)');
if (!token && !args.has('--dry-run')) fail(missingTokenMessage('video'));
await preflight(target, { dry: args.has('--dry-run') });

if (!args.has('--no-build')) {
    // Les adresses du Jellyfin et du Seerr par défaut (.env.local de ce dossier, servers-env.mjs) : sans elles, rien ne part.
    requireServersEnv(root, { who: 'release-desktop', shell: env });
    console.log(`→ build ${version} (windows-x86_64), installeur de mise à jour signé`);
    // NSIS only: the updater runs it in passive mode; an .msi would only add WiX and minutes.
    const r = spawnSync(
        process.execPath,
        [path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'), 'build', '--bundles', 'nsis', '--config', path.join(root, 'src-tauri/tauri.release.conf.json'), ...(fs.existsSync(path.join(root, 'src-tauri/tauri.local.conf.json')) ? ['--config', path.join(root, 'src-tauri/tauri.local.conf.json')] : [])],
        { cwd: root, env, stdio: 'inherit' }
    );
    if (r.status !== 0) fail('le build a échoué');
}

const exe = path.join(root, 'src-tauri/target/release/bundle/nsis', `${conf.productName}_${version}_x64-setup.exe`);
const sig = exe + '.sig';
if (!fs.existsSync(exe)) fail(`installeur ${version} introuvable : ${exe}`);
if (!fs.existsSync(sig)) fail(`signature absente (${path.basename(sig)}) : le build doit passer par tauri.release.conf.json`);

// A name without spaces, unique per version and platform.
const name = `KaonaVideo_${version}_windows-x86_64.exe`;
const signature = fs.readFileSync(sig, 'utf8').trim();
{ const p = signedVersionProblem(signature, version); if (p) fail(p); }
let notes = env.RELEASE_NOTES || '';
if (!notes) {
    try {
        notes = releaseNotes(execFileSync('git', ['log', '-12', '--format=%s', '--', '.'], { cwd: root, encoding: 'utf8' }).split('\n'));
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

async function put(pathname, body, type) {
    const res = await fetch(target.putBase + pathname, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': type }, body });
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
