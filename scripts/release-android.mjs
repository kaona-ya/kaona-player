#!/usr/bin/env node
// Builds the signed release APK of Kaona Music for Android and publishes it
// on kaona-api, which offers it to the installed apps (src-tauri/src/android.rs).
//
//   . .\scripts\android-env.ps1                 (Windows: SDK, NDK, JDK)
//   node scripts/release-android.mjs            build + publish
//   node scripts/release-android.mjs --no-build publish what is already built
//   node scripts/release-android.mjs --dry-run  build, show what would be sent
//   --arch=x86_64                                the emulator's build (default aarch64)
//   --no-smoke                                   publish without trying it in an emulator first
//
// Before sending, the APK is installed in an emulator and launched
// (check-android-release.mjs): a release that does not start is not published.
//
// Needs (environment only: a NAME_FILE variable names a file to read instead):
//   the release key   KAONA_ANDROID_KEYSTORE (the .jks file), KAONA_ANDROID_KEYSTORE_PASSWORD (or _FILE)
//                     and KAONA_ANDROID_KEY_ALIAS (read by gen/android/app/build.gradle.kts)
//   KAONA_UPDATES_TOKEN_ROOT the phones' channel (or _FILE), else the shared
//   KAONA_UPDATES_TOKEN      (or KAONA_UPDATES_TOKEN_FILE; scripts/publish-target.mjs)
//   KAONA_API (the public address of kaona-api, no default)
//   KAONA_API_ADMIN_URL or KAONA_API_ADMIN_URL_FILE (optional): the uploads by kaona-api's admin address
//     (scripts/publish-target.mjs)
//   RELEASE_NOTES (optional, else the last commit's subject)
// The version is the one of src-tauri/tauri.conf.json: bump it first. kaona-api
// keeps each platform's own version: publishing Android leaves the desktop's
// as it was.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apkUpdateProblem, localEnv } from './local-config.mjs';
import crypto from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { targetOrExit, preflight, missingTokenMessage, envValueOrExit } from './publish-target.mjs';
import { checkAndroidFfmpeg, zipEntries } from './check-android-ffmpeg.mjs';
import { checkNotices, missingInApk } from './check-notices.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));

// Where the uploads go and with which token (scripts/publish-target.mjs): the admin address when
// KAONA_API_ADMIN_URL (or KAONA_API_ADMIN_URL_FILE) says so, else the public address.
const target = targetOrExit('root', localEnv(root));
const token = target.token;
const api = target.readBase; // reads and links: the address the installed apps use
const version = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')).version;
// Phones are arm64; an older 32-bit phone would need its own APK (armv7).
const arch = ([...args].find((a) => a.startsWith('--arch=')) || '--arch=aarch64').slice('--arch='.length);
if (!['aarch64', 'armv7', 'x86_64', 'i686'].includes(arch)) { console.error('✗ architecture inconnue : ' + arch); process.exit(1); }

const fail = (msg) => { console.error('✗ ' + msg); process.exit(1); };

// Any Gradle daemon still running stops (its handles would hold release-all).
function stopGradle() {
    const dir = path.join(root, 'src-tauri/gen/android');
    const gradlew = path.join(dir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
    if (fs.existsSync(gradlew)) spawnSync(gradlew, ['--stop'], { cwd: dir, stdio: 'ignore', shell: process.platform === 'win32', timeout: 60000 });
}
// The FFmpeg (sound) extension in the APK: LGPL-2.1, checksums, notices (scripts/check-android-ffmpeg.mjs).
{
    const errors = checkAndroidFfmpeg();
    if (errors.length) fail('extension FFmpeg : ' + errors.join(' ; '));
}
// The notices and licence texts joined to every app (scripts/check-notices.mjs).
{
    const errors = checkNotices();
    if (errors.length) fail('notices : ' + errors.join(' ; '));
}
{
    // The release key, as build.gradle.kts reads it: without it the APK would come out unsigned.
    const store = String(process.env.KAONA_ANDROID_KEYSTORE || '').trim();
    if (!store || !fs.existsSync(store)) fail('clé de signature Android absente : poser KAONA_ANDROID_KEYSTORE (chemin du fichier .jks)');
    if (!envValueOrExit('KAONA_ANDROID_KEYSTORE_PASSWORD')) fail('mot de passe de la clé Android absent : poser KAONA_ANDROID_KEYSTORE_PASSWORD ou KAONA_ANDROID_KEYSTORE_PASSWORD_FILE');
    if (!String(process.env.KAONA_ANDROID_KEY_ALIAS || '').trim()) fail('alias de la clé Android absent : poser KAONA_ANDROID_KEY_ALIAS');
}
if (!token && !args.has('--dry-run')) fail(missingTokenMessage('root'));
await preflight(target, { dry: args.has('--dry-run') });
if (!process.env.ANDROID_HOME || !process.env.NDK_HOME) fail('environnement Android absent : lancer d\'abord scripts/android-env.ps1');

if (!args.has('--no-build')) {
    console.log(`→ build ${version} (android-${arch}), APK signé`);
    // Gradle without its daemon: a daemon left behind keeps this script's
    // output open, and release-all, which waits for it, never ends.
    const env = { ...process.env, GRADLE_OPTS: `${process.env.GRADLE_OPTS || ''} -Dorg.gradle.daemon=false`.trim() };
    const r = spawnSync(process.execPath, [path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'), 'android', 'build', '--apk', '--target', arch], { cwd: root, stdio: 'inherit', env });
    stopGradle();
    if (r.status !== 0) fail('le build a échoué');
}

const dir = path.join(root, 'src-tauri/gen/android/app/build/outputs/apk/universal/release');
const apk = path.join(dir, 'app-universal-release.apk');
if (!fs.existsSync(apk)) fail(fs.existsSync(path.join(dir, 'app-universal-release-unsigned.apk')) ? 'APK non signé : la clé n\'a pas été trouvée par Gradle' : `APK introuvable dans ${dir}`);

// Never an APK without the notices and licence texts (assets/notices/, build.gradle.kts), nor one that would look for
// its updates at another address than the one it is published on.
{
    const entries = zipEntries(fs.readFileSync(apk));
    const missing = missingInApk([...entries.keys()]);
    if (missing.length) fail(`notices absentes de l'APK, rien n'est publié : ${missing.join(', ')}`);
    const problem = apkUpdateProblem(entries, api);
    if (problem) fail(`${problem} ; rien n'est publié`);
}

// Tried first in an emulator: it must start (R8 strips what debug builds keep).
if (!args.has('--no-smoke')) {
    const { smokeTest } = await import('./check-android-release.mjs');
    console.log('→ essai de la release dans un émulateur');
    const r = await smokeTest({ apk });
    if (!r.ok) fail(`la release ne démarre pas, rien n'est publié : ${r.reason}`);
    console.log(`✓ elle démarre (${r.reason})`);
}

const data = fs.readFileSync(apk);
const name = `Kaona.Player_${version}_android-${arch}.apk`;
const signature = 'sha256:' + crypto.createHash('sha256').update(data).digest('hex');
let notes = process.env.RELEASE_NOTES || '';
if (!notes) { try { notes = execFileSync('git', ['log', '-1', '--format=%s'], { cwd: root, encoding: 'utf8' }).trim(); } catch { notes = ''; } }

console.log(`→ ${path.basename(apk)} (${(data.length / 1e6).toFixed(1)} Mo) → ${api}/v1/updates/files/${name}`);
if (args.has('--dry-run')) { console.log('(essai : rien n\'est envoyé)'); process.exit(0); }

async function put(pathname, body, type) {
    const res = await fetch(target.putBase + pathname, { method: 'PUT', redirect: 'error', headers: { Authorization: `Bearer ${token}`, 'Content-Type': type }, body });
    const text = await res.text();
    if (!res.ok) fail(`${pathname} : HTTP ${res.status} ${text}`);
    return text;
}
await put(`/v1/updates/files/${encodeURIComponent(name)}`, data, 'application/octet-stream');
const platforms = { [`android-${arch}`]: { file: name, signature } };
await put('/v1/updates/manifest', JSON.stringify({ version, notes, pub_date: new Date().toISOString(), platforms }), 'application/json');
console.log(`✓ Kaona Music ${version} publié pour android-${arch}. Les téléphones le proposeront au prochain lancement.`);
