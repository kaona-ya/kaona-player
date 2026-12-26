#!/usr/bin/env node
// Builds the signed, universal release APK of Kaona Video for Android: aarch64
// (phones) and armv7 (TV boxes such as the Xiaomi one, whose system is 32-bit).
// --arch=aarch64 (or a comma list) builds only those; --install then installs
// the APK on every device adb lists as connected (adb install -r).
// --publish sends it to kaona-api (/v1/updates/video, platform android-universal),
// where the app's « Rechercher une mise à jour » finds it. Needs the publication
// token (KAONA_UPDATES_TOKEN_VIDEO or KAONA_UPDATES_TOKEN_VIDEO_FILE, else the shared
// KAONA_UPDATES_TOKEN or KAONA_UPDATES_TOKEN_FILE: scripts/publish-target.mjs) and the release key
// (KAONA_ANDROID_KEYSTORE, KAONA_ANDROID_KEYSTORE_PASSWORD or its _FILE, KAONA_ANDROID_KEY_ALIAS).
//
//   . .\scripts\android-env.ps1
//   node scripts/release-android.mjs
//   node scripts/release-android.mjs --arch=aarch64 --install

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { targetOrExit, preflight, missingTokenMessage, envValueOrExit } from '../../scripts/publish-target.mjs';
import { guard, tagRelease } from './garde-publication.mjs';
import { requireServersEnv } from './servers-env.mjs';
import { checkAndroidFfmpeg } from '../../scripts/check-android-ffmpeg.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
// Where --publish sends the APK and with which token (scripts/publish-target.mjs): the admin address when
// KAONA_API_ADMIN_URL (or KAONA_API_ADMIN_URL_FILE) says so, else the public address. Asked before the build.
const target = targetOrExit('video', process.env);
if (args.has('--publish')) await preflight(target);

const archs = ([...args].find((a) => a.startsWith('--arch=')) || '--arch=aarch64,armv7')
    .slice('--arch='.length)
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean);
const fail = (msg) => {
    console.error('✗ ' + msg);
    process.exit(1);
};

function stopGradle() {
    const dir = path.join(root, 'src-tauri/gen/android');
    const gradlew = path.join(dir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
    if (fs.existsSync(gradlew)) {
        spawnSync(gradlew, ['--stop'], {
            cwd: dir,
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
{
    // The release key, as build.gradle.kts reads it: without it the APK would come out unsigned.
    const store = String(process.env.KAONA_ANDROID_KEYSTORE || '').trim();
    if (!store || !fs.existsSync(store)) fail('Clé de signature Android absente : poser KAONA_ANDROID_KEYSTORE (chemin du fichier .jks)');
    if (!envValueOrExit('KAONA_ANDROID_KEYSTORE_PASSWORD')) fail('Mot de passe de la clé Android absent : poser KAONA_ANDROID_KEYSTORE_PASSWORD ou KAONA_ANDROID_KEYSTORE_PASSWORD_FILE');
    if (!String(process.env.KAONA_ANDROID_KEY_ALIAS || '').trim()) fail('Alias de la clé Android absent : poser KAONA_ANDROID_KEY_ALIAS');
}
if (!process.env.ANDROID_HOME || !process.env.NDK_HOME) {
    fail("Environnement Android absent : lancer d'abord . .\\scripts\\android-env.ps1");
}
// Une publication part d'un commit propre et testé (scripts/garde-publication.mjs) ; un simple essai
// (sans --publish) peut compiler le dossier tel qu'il est.
if (args.has('--publish')) guard({ label: 'Kaona Video Android' });

const tauriCli = [
    path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'),
    path.resolve(root, '../node_modules/@tauri-apps/cli/tauri.js'),
].find((p) => fs.existsSync(p));

if (!args.has('--no-build')) {
    // Les adresses du Jellyfin et du Seerr par défaut (.env.local de ce dossier, servers-env.mjs) : sans elles, rien ne part.
    requireServersEnv(root, { who: 'release-android', shell: process.env });
    console.log(`→ Compilation de Kaona Video Android (${archs.join(' + ')}), APK signé…`);
    const env = {
        ...process.env,
        GRADLE_OPTS: `${process.env.GRADLE_OPTS || ''} -Dorg.gradle.daemon=false`.trim(),
        // La passerelle vers Kaona Player (src/app/passerelle.js) : la dernière version de l'APK Kaona Video.
        VITE_KAONA_PASSERELLE: '1',
    };
    const r = spawnSync(
        process.execPath,
        [tauriCli, 'android', 'build', '--apk', ...archs.flatMap((a) => ['--target', a])],
        { cwd: root, stdio: 'inherit', env }
    );
    stopGradle();
    if (r.status !== 0) fail('Le build Android a échoué');
}

const dir = path.join(root, 'src-tauri/gen/android/app/build/outputs/apk/universal/release');
const apk = path.join(dir, 'app-universal-release.apk');
if (!fs.existsSync(apk)) {
    fail(`APK introuvable dans ${dir}`);
}

const sizeMb = (fs.statSync(apk).size / 1e6).toFixed(1);
console.log(`✓ APK signé généré : ${apk} (${sizeMb} Mo)`);

if (args.has('--install')) {
    const adb = path.join(process.env.ANDROID_HOME, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
    const list = spawnSync(adb, ['devices'], { encoding: 'utf8' });
    const devices = (list.stdout || '')
        .split(/\r?\n/)
        .slice(1)
        .map((l) => l.trim().split(/\s+/))
        .filter(([id, state]) => id && state === 'device')
        .map(([id]) => id);
    if (!devices.length) fail('Aucun appareil Android connecté (adb devices)');
    for (const id of devices) {
        console.log(`→ Installation sur ${id}…`);
        const r = spawnSync(adb, ['-s', id, 'install', '-r', apk], { stdio: 'inherit' });
        if (r.status !== 0) fail(`Installation impossible sur ${id}`);
    }
    console.log('✓ Installé');
}

// Avant l'envoi : l'APK est bien Kaona Video, au bon numéro, pour les deux processeurs, signé par notre
// clé (son empreinte est retenue la première fois dans scripts/apk-signature.txt, puis comparée).
function verifyApk(file, version) {
    const tools = path.join(process.env.ANDROID_HOME, 'build-tools');
    const latest = fs.existsSync(tools) ? fs.readdirSync(tools).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop() : '';
    if (!latest) return console.warn('⚠ build-tools introuvables : contrôle de l’APK sauté');
    const bt = path.join(tools, latest);
    const win = process.platform === 'win32';
    const badging = spawnSync(path.join(bt, win ? 'aapt2.exe' : 'aapt2'), ['dump', 'badging', file], { encoding: 'utf8' }).stdout || '';
    const pkg = (badging.match(/package: name='([^']+)'/) || [])[1];
    const vname = (badging.match(/versionName='([^']+)'/) || [])[1];
    const abis = (badging.match(/native-code: (.*)/) || [])[1] || '';
    if (pkg !== 'fr.lucasmoreau.kaona.video.android') fail(`APK : paquet inattendu (${pkg || 'illisible'})`);
    if (vname !== version) fail(`APK : version ${vname}, attendue ${version}`);
    if (!abis.includes('armeabi-v7a')) fail('APK : pas de bibliothèque armeabi-v7a (la box ne pourrait pas l’ouvrir)');
    const certs = spawnSync(path.join(bt, win ? 'apksigner.bat' : 'apksigner'), ['verify', '--print-certs', file], { encoding: 'utf8', shell: win }).stdout || '';
    const digest = (certs.match(/SHA-256 digest: ([0-9a-f]{64})/) || [])[1];
    if (!digest) fail('APK : signature illisible (apksigner)');
    const known = path.join(root, 'scripts/apk-signature.txt');
    if (!fs.existsSync(known)) {
        fs.writeFileSync(known, digest + '\n');
        console.log(`✓ Empreinte de la clé retenue : ${digest.slice(0, 16)}… (scripts/apk-signature.txt)`);
    } else if (fs.readFileSync(known, 'utf8').trim() !== digest) {
        fail('APK : signé par une autre clé que d’habitude (scripts/apk-signature.txt) : les appareils refuseraient la mise à jour');
    }
    console.log(`✓ APK contrôlé : ${pkg} ${vname}, ${abis.trim()}, clé connue`);
}

if (args.has('--publish')) {
    const crypto = await import('node:crypto');
    const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
    const version = conf.version;
    const token = target.token;
    if (!token) fail(missingTokenMessage('video'));
    verifyApk(apk, version);
    const data = fs.readFileSync(apk);
    const name = `KaonaVideo_${version}_android-universal.apk`;
    const signature = 'sha256:' + crypto.createHash('sha256').update(data).digest('hex');
    const notes = process.env.RELEASE_NOTES || '';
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
