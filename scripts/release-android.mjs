#!/usr/bin/env node
// Builds the release APK of Kaona Music for Android, then, as a separate step, signs the finished file and
// publishes it on kaona-api, which offers it to the installed apps (src-tauri/src/android.rs).
//
//   . .\scripts\android-env.ps1                 (Windows: SDK, NDK, JDK)
//   node scripts/release-android.mjs            build only: no key, no token. Prints the unsigned APK, its
//                                               SHA-256 and the command of the next step
//   node scripts/release-android.mjs --artifact=<…-unsigned.apk>
//                                               sign that file, try it, publish it (an APK already signed
//                                               is checked and needs no key)
//   node scripts/release-android.mjs --artifact=<file> --dry-run
//                                               sign it, try it, show what would be sent
//   --arch=x86_64                                the emulator's build (default aarch64), for both steps
//   --no-smoke                                   --artifact: without trying it in an emulator first
//
// The build runs the code of every dependency (npm packages, Gradle plugins, build scripts), so it refuses to
// start when a release key's password is in the environment, and its children get neither the keystore nor a
// publication token. --artifact is the only step that reads the key (run it in a shell of its own): the
// Android SDK's apksigner signs (scripts/android-sign.mjs), and the token is read just before sending.
//
// Before sending, the APK is installed in an emulator and launched
// (check-android-release.mjs): a release that does not start is not published.
//
// Needs (environment only: a NAME_FILE variable names a file to read instead):
//   the release key   --artifact only: KAONA_ANDROID_KEYSTORE (the .jks file), KAONA_ANDROID_KEYSTORE_PASSWORD
//                     (or _FILE) and KAONA_ANDROID_KEY_ALIAS
//   KAONA_UPDATES_TOKEN_ROOT --artifact only: the phones' channel (or _FILE), else the shared
//   KAONA_UPDATES_TOKEN      (or KAONA_UPDATES_TOKEN_FILE; scripts/publish-target.mjs)
//   KAONA_API (the public address of kaona-api, no default)
//   KAONA_UPDATE_FILES_URL (the address its answers give the update files, no default)
//   KAONA_API_ADMIN_URL or KAONA_API_ADMIN_URL_FILE (optional): the uploads by kaona-api's admin address
//     (scripts/publish-target.mjs)
//   RELEASE_NOTES (--artifact; optional, else the last commit's subject)
// The version is the one of src-tauri/tauri.conf.json: bump it first. kaona-api
// keeps each platform's own version: publishing Android leaves the desktop's
// as it was.

import fs from 'node:fs';
import path from 'node:path';
import { apkUpdateProblem, localConfigArgs, localEnv } from './local-config.mjs';
import crypto from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { targetOrExit, preflight, tokenOrExit, signingKeyVarsIn, buildKeyMessage, withoutPublishSecrets, dropPublishSecrets, updateBases, onlineFileProblem } from './publish-target.mjs';
import { apkInfo, signedApk } from './android-sign.mjs';
import { checkAndroidFfmpeg, zipEntries } from './check-android-ffmpeg.mjs';
import { checkNotices, missingInApk } from './check-notices.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));

const prebuilt = (process.argv.find((a) => a.startsWith('--artifact=')) || '').slice('--artifact='.length);
const dry = args.has('--dry-run');
const fail = (msg) => { console.error('✗ ' + msg); process.exit(1); };
if (args.has('--no-build')) fail('--no-build n’existe plus : signer et publier l’APK construit avec --artifact=<fichier>');
if (process.argv.some((x) => x === '--artifact' || x === '--artifact=')) fail('écrire --artifact=<fichier>');

const env = localEnv(root);
if (!prebuilt) {
    const present = signingKeyVarsIn(env);
    if (present.length) fail(buildKeyMessage(present));
}
// What every child gets: no key, no publication token, no admin address.
const childEnv = withoutPublishSecrets(env);
dropPublishSecrets(process.env); // `env` keeps them for this script alone
// Where the uploads go (scripts/publish-target.mjs): the admin address when KAONA_API_ADMIN_URL (or
// KAONA_API_ADMIN_URL_FILE) says so, else the public address. The token is read at the time of sending.
const target = targetOrExit('root', env, { withToken: false });
const api = target.readBase; // reads and links: the address the installed apps use
let bases = []; // every address the app must accept its updates from
try { bases = updateBases(env); } catch (e) { fail(e.message); }
const PACKAGE = 'fr.lucasmoreau.kaona.player';
const version = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')).version;
// Phones are arm64; an older 32-bit phone would need its own APK (armv7).
const ABIS = { aarch64: 'arm64-v8a', armv7: 'armeabi-v7a', x86_64: 'x86_64', i686: 'x86' };
const arch = ([...args].find((a) => a.startsWith('--arch=')) || '--arch=aarch64').slice('--arch='.length);
if (!Object.hasOwn(ABIS, arch)) fail('architecture inconnue : ' + arch);

// Any Gradle daemon still running stops (its handles would hold release-all).
function stopGradle() {
    const dir = path.join(root, 'src-tauri/gen/android');
    const gradlew = path.join(dir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
    if (fs.existsSync(gradlew)) spawnSync(gradlew, ['--stop'], { cwd: dir, env: childEnv, stdio: 'ignore', shell: process.platform === 'win32', timeout: 60000 });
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
if (!env.ANDROID_HOME || (!prebuilt && !env.NDK_HOME)) fail('environnement Android absent : lancer d\'abord scripts/android-env.ps1');

// Never an APK without the notices and licence texts (assets/notices/, build.gradle.kts), of another version or
// processor than the one announced, nor one that would look for its updates at another address than the one it is
// published on.
function checkApk(file) {
    const entries = zipEntries(fs.readFileSync(file));
    const missing = missingInApk([...entries.keys()]);
    if (missing.length) fail(`notices absentes de l'APK, rien n'est publié : ${missing.join(', ')}`);
    const problem = apkUpdateProblem(entries, bases);
    if (problem) fail(`${problem} ; rien n'est publié`);
    let info;
    try { info = apkInfo(file, env); } catch (e) { fail(e.message); }
    if (info.pkg !== PACKAGE) fail(`APK : paquet inattendu (${info.pkg || 'illisible'})`);
    if (info.version !== version) fail(`APK : version ${info.version || 'illisible'}, attendue ${version}`);
    if (!info.abis.includes(ABIS[arch])) fail(`APK : pas de bibliothèque ${ABIS[arch]} (--arch=${arch})`);
}
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

// The build ends here, unsigned.
if (!prebuilt) {
    const dir = path.join(root, 'src-tauri/gen/android/app/build/outputs/apk/universal/release');
    const unsigned = path.join(dir, 'app-universal-release-unsigned.apk');
    // Those of an earlier build: what is found after is this one's.
    for (const old of [unsigned, path.join(dir, 'app-universal-release.apk')]) fs.rmSync(old, { force: true });
    console.log(`→ build ${version} (android-${arch}), sans signature`);
    // Gradle without its daemon: a daemon left behind keeps this script's
    // output open, and release-all, which waits for it, never ends.
    const r = spawnSync(process.execPath, [path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'), 'android', 'build', '--apk', '--target', arch, ...localConfigArgs(root, 'base')], { cwd: root, stdio: 'inherit', env: { ...childEnv, GRADLE_OPTS: `${childEnv.GRADLE_OPTS || ''} -Dorg.gradle.daemon=false`.trim() } });
    stopGradle();
    if (r.status !== 0) fail('le build a échoué');
    if (!fs.existsSync(unsigned)) fail(`APK non signé introuvable dans ${dir}`);
    checkApk(unsigned);
    const file = path.relative(root, unsigned).split(path.sep).join('/');
    console.log(`✓ Kaona Music ${version} construit pour android-${arch}, ni signé ni publié : ${file}`);
    console.log(`  SHA-256 ${sha256(fs.readFileSync(unsigned))}`);
    console.log(`  signer et publier : node scripts/release-android.mjs --artifact="${file}"${arch === 'aarch64' ? '' : ` --arch=${arch}`}`);
    process.exit(0);
}

// The finished file: the only step that reads the key, given to apksigner alone.
const given = path.resolve(prebuilt);
if (!given.endsWith('.apk')) fail(`${path.basename(given)} : attendu un fichier .apk`);
if (!fs.existsSync(given)) fail(`fichier introuvable : ${prebuilt}`);
console.log(`  SHA-256 ${sha256(fs.readFileSync(given))}`);
checkApk(given);
await preflight(target, { dry });
{
    const problem = await onlineFileProblem(api, `android/${arch}`, bases);
    if (problem) fail(`${problem} ; rien n'est publié`);
}
let apk = '';
try { ({ apk } = signedApk(given, env)); } catch (e) { fail(e.message); }
const data = fs.readFileSync(apk);

// Tried first in an emulator: it must start (R8 strips what debug builds keep).
if (!args.has('--no-smoke')) {
    const { smokeTest } = await import('./check-android-release.mjs');
    console.log('→ essai de la release dans un émulateur');
    const r = await smokeTest({ apk });
    if (!r.ok) fail(`la release ne démarre pas, rien n'est publié : ${r.reason}`);
    console.log(`✓ elle démarre (${r.reason})`);
}

const name = `Kaona.Player_${version}_android-${arch}.apk`;
const signature = 'sha256:' + sha256(data);
let notes = env.RELEASE_NOTES || '';
if (!notes) { try { notes = execFileSync('git', ['log', '-1', '--format=%s'], { cwd: root, encoding: 'utf8', env: childEnv }).trim(); } catch { notes = ''; } }

console.log(`→ ${path.basename(apk)} (${(data.length / 1e6).toFixed(1)} Mo) → ${api}/v1/updates/files/${name}`);
if (dry) { console.log('(essai : rien n\'est envoyé)'); process.exit(0); }

const token = tokenOrExit('root', env);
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
