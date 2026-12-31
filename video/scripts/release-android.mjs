#!/usr/bin/env node
// Builds the universal release APK of Kaona Video for Android: aarch64 (phones) and armv7 (TV boxes such as the
// Xiaomi one, whose system is 32-bit), then, as a separate step, signs the finished file.
//
//   . .\scripts\android-env.ps1
//   node scripts/release-android.mjs            build only, from a clean and tested commit
//                                               (garde-publication.mjs): no key, no token. Prints the
//                                               unsigned APK, its SHA-256 and the command of the next step
//   node scripts/release-android.mjs --dry-run  a trial build: the folder as it is, not to be published
//   --arch=aarch64 (or a comma list)            builds only those
//   node scripts/release-android.mjs --artifact=<…-unsigned.apk>
//                                               sign that file (an APK already signed is checked and needs no key)
//   --install                                   --artifact: then install it on every device adb lists (install -r)
//   --publish                                   --artifact: then send it to kaona-api (/v1/updates/video, platform
//                                               android-universal), where « Rechercher une mise à jour » finds it
//   --publish --dry-run                         show what would be sent
//
// The build runs the code of every dependency (npm packages, Gradle plugins, build scripts), so it refuses to
// start when a release key's password is in the environment, and its children get neither the keystore nor a
// publication token. --artifact is the only step that reads the key (run it in a shell of its own): the Android
// SDK's apksigner signs (../../scripts/android-sign.mjs), and the token is read just before sending.
//
// --artifact needs the release key (KAONA_ANDROID_KEYSTORE, KAONA_ANDROID_KEYSTORE_PASSWORD or its _FILE,
// KAONA_ANDROID_KEY_ALIAS); --publish, the publication token (KAONA_UPDATES_TOKEN_VIDEO or
// KAONA_UPDATES_TOKEN_VIDEO_FILE, else the shared KAONA_UPDATES_TOKEN or KAONA_UPDATES_TOKEN_FILE:
// scripts/publish-target.mjs).
//
// Both steps need KAONA_API (the public address of kaona-api) and KAONA_UPDATE_FILES_URL (the address its answers
// give the update files): the APK accepts its updates from these two only.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { targetOrExit, preflight, tokenOrExit, signingKeyVarsIn, buildKeyMessage, withoutPublishSecrets, dropPublishSecrets, updateBases, onlineFileProblem } from '../../scripts/publish-target.mjs';
import { apkInfo, signedApk } from '../../scripts/android-sign.mjs';
import { guard, tagRelease } from './garde-publication.mjs';
import { requireServersEnv } from './servers-env.mjs';
import { checkAndroidFfmpeg, zipEntries } from '../../scripts/check-android-ffmpeg.mjs';
import { apkPrefixProblem } from '../../scripts/local-config.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const prebuilt = (process.argv.find((a) => a.startsWith('--artifact=')) || '').slice('--artifact='.length);
const dry = args.has('--dry-run');
const archs = ([...args].find((a) => a.startsWith('--arch=')) || '--arch=aarch64,armv7')
    .slice('--arch='.length)
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean);
const fail = (msg) => {
    console.error('✗ ' + msg);
    process.exit(1);
};
if (args.has('--no-build')) fail('--no-build n’existe plus : signer l’APK construit avec --artifact=<fichier>');
if (process.argv.some((x) => x === '--artifact' || x === '--artifact=')) fail('écrire --artifact=<fichier>');
if (!prebuilt) {
    const present = signingKeyVarsIn(process.env);
    if (present.length) fail(buildKeyMessage(present));
    if (args.has('--publish') || args.has('--install')) fail('--publish et --install vont avec --artifact=<fichier> : construire d’abord, sans eux');
}
// What every child gets: no key, no publication token, no admin address.
const secretEnv = { ...process.env }; // for this script alone
const childEnv = withoutPublishSecrets(process.env);
dropPublishSecrets(process.env);
// Where --publish sends the APK (scripts/publish-target.mjs): the admin address when KAONA_API_ADMIN_URL (or
// KAONA_API_ADMIN_URL_FILE) says so, else the public address. The token is read at the time of sending.
const target = targetOrExit('video', secretEnv, { withToken: false });
let bases = []; // every address the app must accept its updates from
try {
    bases = updateBases(secretEnv);
} catch (e) {
    fail(e.message);
}
// Never an APK that would refuse the files of one of them.
function checkUpdateAddresses(file) {
    const problem = apkPrefixProblem(zipEntries(fs.readFileSync(file)), bases);
    if (problem) fail(`${problem} ; rien n’est publié`);
}
const version = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')).version;
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function stopGradle() {
    const dir = path.join(root, 'src-tauri/gen/android');
    const gradlew = path.join(dir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
    if (fs.existsSync(gradlew)) {
        spawnSync(gradlew, ['--stop'], {
            cwd: dir,
            env: childEnv,
            stdio: 'ignore',
            shell: process.platform === 'win32',
            timeout: 60000,
        });
    }
}

// L'extension FFmpeg (son) de l'APK : LGPL-2.1, empreintes, notices (scripts/check-android-ffmpeg.mjs).
{
    const errors = checkAndroidFfmpeg();
    if (errors.length) fail('extension FFmpeg : ' + errors.join(' ; '));
}
if (!process.env.ANDROID_HOME || (!prebuilt && !process.env.NDK_HOME)) {
    fail("Environnement Android absent : lancer d'abord . .\\scripts\\android-env.ps1");
}

const tauriCli = [
    path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'),
    path.resolve(root, '../node_modules/@tauri-apps/cli/tauri.js'),
].find((p) => fs.existsSync(p));

// The build ends here, unsigned.
if (!prebuilt) {
    // Une publication part d'un commit propre et testé (scripts/garde-publication.mjs) ; un simple essai
    // (--dry-run) peut compiler le dossier tel qu'il est.
    if (!dry) guard({ label: 'Kaona Video Android' });
    // Les adresses du Jellyfin et du Seerr par défaut (.env.local de ce dossier, servers-env.mjs) : sans elles, rien ne part.
    requireServersEnv(root, { who: 'release-android', shell: childEnv });
    const dir = path.join(root, 'src-tauri/gen/android/app/build/outputs/apk/universal/release');
    const unsigned = path.join(dir, 'app-universal-release-unsigned.apk');
    // Ceux d'une construction précédente : ce qu'on trouve après est bien celui-ci.
    for (const old of [unsigned, path.join(dir, 'app-universal-release.apk')]) fs.rmSync(old, { force: true });
    console.log(`→ Compilation de Kaona Video Android (${archs.join(' + ')}), sans signature…`);
    const env = {
        ...childEnv,
        GRADLE_OPTS: `${childEnv.GRADLE_OPTS || ''} -Dorg.gradle.daemon=false`.trim(),
        // La passerelle vers Kaolu Player (src/app/passerelle.js) : la dernière version de l'APK Kaona Video.
        VITE_KAONA_PASSERELLE: '1',
    };
    const r = spawnSync(
        process.execPath,
        [tauriCli, 'android', 'build', '--apk', ...archs.flatMap((a) => ['--target', a])],
        { cwd: root, stdio: 'inherit', env }
    );
    stopGradle();
    if (r.status !== 0) fail('Le build Android a échoué');
    if (!fs.existsSync(unsigned)) fail(`APK non signé introuvable dans ${dir}`);
    checkUpdateAddresses(unsigned);
    const file = path.relative(root, unsigned).split(path.sep).join('/');
    console.log(`✓ Kaona Video ${version} construit pour Android, ni signé ni publié : ${file}`);
    console.log(`  SHA-256 ${sha256(fs.readFileSync(unsigned))}`);
    if (dry) console.log(`  (essai, à ne pas publier) signer et installer : node scripts/release-android.mjs --artifact="${file}" --install`);
    else console.log(`  signer et publier : node scripts/release-android.mjs --artifact="${file}" --publish`);
    process.exit(0);
}

// The finished file: the only step that reads the key, given to apksigner alone.
const given = path.resolve(prebuilt);
if (!given.endsWith('.apk')) fail(`${path.basename(given)} : attendu un fichier .apk`);
if (!fs.existsSync(given)) fail(`APK introuvable : ${prebuilt}`);
console.log(`  SHA-256 ${sha256(fs.readFileSync(given))}`);
if (args.has('--publish')) {
    checkUpdateAddresses(given);
    await preflight(target, { dry });
    const problem = await onlineFileProblem(target.readBase, 'video/android/universal', bases);
    if (problem) fail(`${problem} ; rien n’est publié`);
}
let apk = '';
let certificate = '';
try {
    ({ apk, certificate } = signedApk(given, secretEnv));
} catch (e) {
    fail(e.message);
}

if (args.has('--install')) {
    const adb = path.join(process.env.ANDROID_HOME, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
    const list = spawnSync(adb, ['devices'], { encoding: 'utf8', env: childEnv });
    const devices = (list.stdout || '')
        .split(/\r?\n/)
        .slice(1)
        .map((l) => l.trim().split(/\s+/))
        .filter(([id, state]) => id && state === 'device')
        .map(([id]) => id);
    if (!devices.length) fail('Aucun appareil Android connecté (adb devices)');
    for (const id of devices) {
        console.log(`→ Installation sur ${id}…`);
        const r = spawnSync(adb, ['-s', id, 'install', '-r', apk], { stdio: 'inherit', env: childEnv });
        if (r.status !== 0) fail(`Installation impossible sur ${id}`);
    }
    console.log('✓ Installé');
}

// Avant l'envoi : l'APK est bien Kaona Video, au bon numéro, pour les deux processeurs, signé par notre
// clé (son empreinte est retenue la première fois dans scripts/apk-signature.txt, puis comparée).
function verifyApk(file) {
    let info;
    try {
        info = apkInfo(file, process.env);
    } catch (e) {
        fail(e.message);
    }
    if (info.pkg !== 'fr.lucasmoreau.kaona.video.android') fail(`APK : paquet inattendu (${info.pkg || 'illisible'})`);
    if (info.version !== version) fail(`APK : version ${info.version}, attendue ${version}`);
    if (!info.abis.includes('armeabi-v7a')) fail('APK : pas de bibliothèque armeabi-v7a (la box ne pourrait pas l’ouvrir)');
    const known = path.join(root, 'scripts/apk-signature.txt');
    if (!fs.existsSync(known)) {
        fs.writeFileSync(known, certificate + '\n');
        console.log(`✓ Empreinte de la clé retenue : ${certificate.slice(0, 16)}… (scripts/apk-signature.txt)`);
    } else if (fs.readFileSync(known, 'utf8').trim() !== certificate) {
        fail('APK : signé par une autre clé que d’habitude (scripts/apk-signature.txt) : les appareils refuseraient la mise à jour');
    }
    console.log(`✓ APK contrôlé : ${info.pkg} ${info.version}, ${info.abis.join(' + ')}, clé connue`);
}

if (args.has('--publish')) {
    verifyApk(apk);
    const data = fs.readFileSync(apk);
    const name = `KaonaVideo_${version}_android-universal.apk`;
    const signature = 'sha256:' + sha256(data);
    const notes = process.env.RELEASE_NOTES || '';
    if (dry) {
        console.log(`(essai : ${name}, ${(data.length / 1e6).toFixed(1)} Mo, rien n’est envoyé)`);
        process.exit(0);
    }
    const token = tokenOrExit('video', secretEnv);
    const put = async (pathname, body, type) => {
        const res = await fetch(target.putBase + pathname, { method: 'PUT', redirect: 'error', headers: { Authorization: `Bearer ${token}`, 'Content-Type': type }, body });
        const text = await res.text();
        if (!res.ok) fail(`${pathname} : HTTP ${res.status} ${text}`);
    };
    console.log(`→ Publication de ${name} (${(data.length / 1e6).toFixed(1)} Mo)…`);
    await put(`/v1/updates/video/files/${encodeURIComponent(name)}`, data, 'application/octet-stream');
    await put('/v1/updates/video/manifest', JSON.stringify({ version, notes, pub_date: new Date().toISOString(), platforms: { 'android-universal': { file: name, signature } } }), 'application/json');
    console.log(`✓ Kaona Video ${version} publiée pour Android : « Rechercher une mise à jour » la proposera.`);
    tagRelease();
}
