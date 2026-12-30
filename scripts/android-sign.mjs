// The release APK's signature, apart from its build: Gradle leaves an unsigned APK, and the Android SDK's own
// apksigner signs the finished file. Used by the --artifact step of scripts/ and video/scripts/release-android.mjs.
//
// Needs (environment only): ANDROID_HOME, JAVA_HOME (scripts/android-env.ps1), and the release key:
//   KAONA_ANDROID_KEYSTORE           the .jks file
//   KAONA_ANDROID_KEYSTORE_PASSWORD  its password (or KAONA_ANDROID_KEYSTORE_PASSWORD_FILE), also the key's own
//   KAONA_ANDROID_KEY_ALIAS          the key's alias
// apksigner reads the password on its input: it is in no argument and in no other process's environment.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { envValue, withoutPublishSecrets } from './publish-target.mjs';

const exe = (name) => (process.platform === 'win32' ? `${name}.exe` : name);
export const UNSIGNED = '-unsigned.apk';

/** The newest build-tools of the SDK, and the Java that runs apksigner. */
export function androidTools(env) {
    const dir = path.join(String(env.ANDROID_HOME || ''), 'build-tools');
    const latest = env.ANDROID_HOME && fs.existsSync(dir) ? fs.readdirSync(dir).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop() : '';
    if (!latest) throw new Error('build-tools Android introuvables (ANDROID_HOME) : lancer d’abord scripts/android-env.ps1');
    if (!env.JAVA_HOME) throw new Error('JAVA_HOME absent : lancer d’abord scripts/android-env.ps1');
    const tool = (name) => path.join(dir, latest, exe(name));
    return { aapt2: tool('aapt2'), zipalign: tool('zipalign'), apksigner: path.join(dir, latest, 'lib', 'apksigner.jar'), java: path.join(env.JAVA_HOME, 'bin', exe('java')) };
}

function call(cmd, args, env, input) {
    const r = spawnSync(cmd, args, { encoding: 'utf8', env: withoutPublishSecrets(env), input: input ?? '', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
    return { ok: r.status === 0, out: r.stdout || '', why: String(r.stderr || (r.error && r.error.message) || r.stdout || '').trim().split(/\r?\n/).slice(0, 3).join(' ') };
}

/** What an APK says it is: { pkg, version, abis }. */
export function apkInfo(file, env) {
    const r = call(androidTools(env).aapt2, ['dump', 'badging', file], env);
    if (!r.ok) throw new Error(`APK illisible (aapt2) : ${r.why}`);
    const one = (re) => (r.out.match(re) || [])[1] || '';
    return { pkg: one(/package: name='([^']+)'/), version: one(/versionName='([^']+)'/), abis: [...one(/native-code: (.*)/).matchAll(/'([^']+)'/g)].map((m) => m[1]) };
}

/** The SHA-256 of the certificate a signed APK carries; throws when its signature is absent or false. */
export function apkCertificate(file, env) {
    const t = androidTools(env);
    const r = call(t.java, ['-jar', t.apksigner, 'verify', '--print-certs', file], env);
    if (!r.ok) throw new Error(`signature de l’APK refusée (apksigner) : ${r.why}`);
    if (/certificate DN:.*CN=Android Debug/.test(r.out)) throw new Error('APK signé par une clé de débogage');
    const digest = (r.out.match(/certificate SHA-256 digest: ([0-9a-f]{64})/) || [])[1];
    if (!digest) throw new Error('signature de l’APK illisible (apksigner)');
    return digest;
}

/** The release key named by the environment: { store, password, alias }, or an error that says what is missing. */
export function releaseKey(env) {
    const store = String(env.KAONA_ANDROID_KEYSTORE || '').trim();
    if (!store || !fs.existsSync(store)) throw new Error('clé de signature Android absente : poser KAONA_ANDROID_KEYSTORE (chemin du fichier .jks)');
    const password = envValue('KAONA_ANDROID_KEYSTORE_PASSWORD', { env });
    if (!password) throw new Error('mot de passe de la clé Android absent : poser KAONA_ANDROID_KEYSTORE_PASSWORD ou KAONA_ANDROID_KEYSTORE_PASSWORD_FILE');
    const alias = String(env.KAONA_ANDROID_KEY_ALIAS || '').trim();
    if (!alias) throw new Error('alias de la clé Android absent : poser KAONA_ANDROID_KEY_ALIAS');
    return { store, password, alias };
}

/**
 * The signed APK of `file`: `…-unsigned.apk` is signed into `….apk` beside it; any other APK must already carry a
 * signature and needs no key. Returns { apk, certificate }.
 */
export function signedApk(file, env, { log = console.log } = {}) {
    if (!file.endsWith(UNSIGNED)) return { apk: file, certificate: apkCertificate(file, env) };
    const { store, password, alias } = releaseKey(env);
    const t = androidTools(env);
    // Signed after alignment: aligning a signed APK would break its signature.
    if (!call(t.zipalign, ['-c', '-P', '16', '4', file], env).ok) throw new Error(`${path.basename(file)} n’est pas aligné (zipalign)`);
    const apk = file.slice(0, -UNSIGNED.length) + '.apk';
    fs.rmSync(apk, { force: true });
    const r = call(t.java, ['-jar', t.apksigner, 'sign', '--ks', store, '--ks-key-alias', alias, '--ks-pass', 'stdin', '--v4-signing-enabled', 'false', '--out', apk, file], env, password + '\n');
    if (!r.ok || !fs.existsSync(apk)) { fs.rmSync(apk, { force: true }); throw new Error(`signature impossible de ${path.basename(file)} : ${r.why}`); }
    const certificate = apkCertificate(apk, env);
    log(`→ APK signé et vérifié : ${path.basename(apk)}, certificat ${certificate.slice(0, 16)}…`);
    return { apk, certificate };
}
