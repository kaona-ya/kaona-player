// Contrôle de l'extension FFmpeg de Media3 des APK Android (vendor/media3-ffmpeg/, construite par
// scripts/android-ffmpeg/build.sh) :
//   - FFmpeg en LGPL-2.1 : config.h de chaque ABI sans GPL, version3 ni nonfree ;
//   - l'AAR et les config.h sont ceux que SOURCE.txt décrit (empreintes SHA-256) ;
//   - l'AAR contient libffmpegJNI.so pour chaque ABI et FfmpegAudioRenderer ;
//   - les deux projets Android s'en servent, à la même version de Media3, avec la règle R8 qui garde le
//     décodeur (chargé par réflexion), et joignent les textes de licence à l'APK ;
//   - plus aucune trace de l'ancienne bibliothèque FFmpeg sous GPL-3.0 dans le dépôt.
//
//   node scripts/check-android-ffmpeg.mjs        (appelé aussi par npm run check et les release-android)

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VENDOR = 'vendor/media3-ffmpeg';
export const ABIS = ['armeabi-v7a', 'arm64-v8a'];
export const ANDROID_PROJECTS = ['src-tauri/gen/android', 'video/src-tauri/gen/android'];
export const LICENCE_ASSET = 'assets/licenses/media3-ffmpeg';
// Les noms de l'ancienne bibliothèque, écrits en morceaux pour que ce fichier ne se trouve pas lui-même.
const FORBIDDEN = ['next' + 'lib', 'anil' + 'beesetti'];

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// Les noms d'une archive zip (AAR, JAR), et le contenu d'une entrée : lecture du répertoire central.
export function zipEntries(buf) {
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('archive zip illisible');
    const count = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    const entries = new Map();
    for (let n = 0; n < count; n++) {
        if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('répertoire zip illisible');
        const method = buf.readUInt16LE(p + 10);
        const csize = buf.readUInt32LE(p + 20);
        const nameLen = buf.readUInt16LE(p + 28);
        const extraLen = buf.readUInt16LE(p + 30);
        const commentLen = buf.readUInt16LE(p + 32);
        const local = buf.readUInt32LE(p + 42);
        const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
        entries.set(name, () => {
            const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
            const data = buf.subarray(start, start + csize);
            return method === 0 ? data : zlib.inflateRawSync(data);
        });
        p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
}

// Ce que config.h dit de la licence ; les erreurs, s'il y en a.
export function checkConfigH(text, abi = '') {
    const errors = [];
    const want = {
        CONFIG_GPL: '0',
        CONFIG_VERSION3: '0',
        CONFIG_NONFREE: '0',
    };
    for (const [k, v] of Object.entries(want)) {
        const m = text.match(new RegExp(`^#define ${k} (\\d+)$`, 'm'));
        if (!m) errors.push(`${abi} config.h : ${k} absent`);
        else if (m[1] !== v) errors.push(`${abi} config.h : ${k} vaut ${m[1]}, attendu ${v}`);
    }
    if (!/^#define FFMPEG_LICENSE "LGPL version 2\.1 or later"$/m.test(text)) errors.push(`${abi} config.h : licence autre que « LGPL version 2.1 or later »`);
    const conf = (text.match(/^#define FFMPEG_CONFIGURATION "(.*)"$/m) || [])[1];
    if (conf == null) errors.push(`${abi} config.h : FFMPEG_CONFIGURATION absent`);
    else for (const opt of ['--enable-gpl', '--enable-version3', '--enable-nonfree']) {
        if (conf.includes(opt)) errors.push(`${abi} config.h : configuré avec ${opt}`);
    }
    return errors;
}

// Les empreintes notées dans SOURCE.txt (« <sha256>  <fichier> »).
export function sourceSums(text) {
    const sums = new Map();
    for (const m of text.matchAll(/^\s*([0-9a-f]{64})\s+\*?(\S+)\s*$/gm)) sums.set(m[2], m[1]);
    return sums;
}

function trackedFiles() {
    try {
        return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 }).split('\0').filter(Boolean);
    } catch {
        return null;
    }
}

export function checkAndroidFfmpeg({ dir = root } = {}) {
    const errors = [];
    const read = (rel) => fs.readFileSync(path.join(dir, rel));
    const exists = (rel) => fs.existsSync(path.join(dir, rel));
    const vendor = (f) => `${VENDOR}/${f}`;

    if (!exists(vendor('SOURCE.txt'))) return [`${vendor('SOURCE.txt')} absent : construire l'extension (scripts/android-ffmpeg/build.sh)`];
    const source = read(vendor('SOURCE.txt')).toString('utf8');
    const media3 = (source.match(/^androidx\/media : \S+ étiquette (\S+), commit [0-9a-f]{40}/m) || [])[1];
    if (!media3) errors.push('SOURCE.txt : étiquette de Media3 absente');
    if (!/^FFmpeg : \S+ étiquette n[\d.]+, commit [0-9a-f]{40}/m.test(source)) errors.push('SOURCE.txt : commit de FFmpeg absent');
    const aarName = `media3-ffmpeg-${media3}.aar`;
    const sums = sourceSums(source);

    // Les fichiers et leurs empreintes.
    for (const f of [aarName, ...ABIS.map((a) => `config-${a}.h`), ...ABIS.map((a) => `config-${a}.mak`)]) {
        if (!exists(vendor(f))) { errors.push(`${vendor(f)} absent`); continue; }
        const want = sums.get(f);
        if (!want) errors.push(`SOURCE.txt : pas d'empreinte pour ${f}`);
        else if (sha256(read(vendor(f))) !== want) errors.push(`${vendor(f)} : empreinte différente de SOURCE.txt (binaire changé sans SOURCE.txt)`);
    }
    if (sums.size !== 1 + 2 * ABIS.length) errors.push(`SOURCE.txt : ${sums.size} empreintes, ${1 + 2 * ABIS.length} attendues`);

    // La licence de FFmpeg, ABI par ABI.
    for (const abi of ABIS) {
        if (exists(vendor(`config-${abi}.h`))) errors.push(...checkConfigH(read(vendor(`config-${abi}.h`)).toString('utf8'), abi));
        if (exists(vendor(`config-${abi}.mak`))) {
            const mak = read(vendor(`config-${abi}.mak`)).toString('utf8');
            for (const k of ['CONFIG_GPL', 'CONFIG_VERSION3', 'CONFIG_NONFREE']) {
                if (new RegExp(`^${k}=yes$`, 'm').test(mak)) errors.push(`${abi} config.mak : ${k}=yes`);
            }
        }
    }

    // Le contenu de l'AAR.
    if (exists(vendor(aarName))) {
        try {
            const aar = zipEntries(read(vendor(aarName)));
            for (const abi of ABIS) if (!aar.has(`jni/${abi}/libffmpegJNI.so`)) errors.push(`AAR : jni/${abi}/libffmpegJNI.so absent`);
            const jar = aar.get('classes.jar');
            if (!jar) errors.push('AAR : classes.jar absent');
            else if (!zipEntries(jar()).has('androidx/media3/decoder/ffmpeg/FfmpegAudioRenderer.class')) errors.push('AAR : FfmpegAudioRenderer absent');
        } catch (e) {
            errors.push(`AAR : ${e.message}`);
        }
    }

    // Les notices jointes à l'APK : la LGPL-2.1 de FFmpeg (COPYING.LGPLv2.1), SOURCE.txt et la licence de Media3.
    const assetLgpl = vendor(`${LICENCE_ASSET}/LGPL-2.1.txt`);
    if (!exists(assetLgpl)) errors.push(`${assetLgpl} absent (texte de la LGPL-2.1 joint à l'APK)`);
    else if (!/GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1/.test(read(assetLgpl).toString('utf8'))) errors.push(`${assetLgpl} : ce n'est pas la LGPL-2.1`);
    const assetSource = vendor(`${LICENCE_ASSET}/SOURCE.txt`);
    if (!exists(assetSource) || !read(assetSource).equals(read(vendor('SOURCE.txt')))) errors.push(`${assetSource} absent ou différent de ${vendor('SOURCE.txt')}`);
    const assetApache = vendor(`${LICENCE_ASSET}/Apache-2.0.txt`);
    if (!exists(assetApache) || !/Apache License\s+Version 2\.0/.test(read(assetApache).toString('utf8'))) errors.push(`${assetApache} absent (licence de Media3)`);

    // Les deux projets Android.
    for (const proj of ANDROID_PROJECTS) {
        const gradle = `${proj}/app/build.gradle.kts`;
        if (!exists(gradle)) { errors.push(`${gradle} absent`); continue; }
        const g = read(gradle).toString('utf8');
        if (!g.includes(`${VENDOR}/${aarName}`)) errors.push(`${gradle} : n'utilise pas ${VENDOR}/${aarName}`);
        if (!g.includes(`${VENDOR}/assets`)) errors.push(`${gradle} : les notices de ${VENDOR}/assets ne sont pas jointes à l'APK`);
        for (const m of g.matchAll(/"androidx\.media3:media3-[a-z-]+:([^"]+)"/g)) {
            if (media3 && m[1] !== media3) errors.push(`${gradle} : Media3 ${m[1]}, l'extension est construite pour ${media3}`);
        }
        const pro = `${proj}/app/proguard-rules.pro`;
        if (!exists(pro) || !/-keep class androidx\.media3\.decoder\.ffmpeg\.\*\* \{ \*; \}/.test(read(pro).toString('utf8'))) {
            errors.push(`${pro} : règle -keep de androidx.media3.decoder.ffmpeg absente (chargé par réflexion)`);
        }
    }

    // Plus aucune trace de l'ancienne bibliothèque.
    const files = trackedFiles();
    if (files) {
        const self = path.relative(root, fileURLToPath(import.meta.url)).split(path.sep).join('/');
        for (const f of files) {
            if (f === self || f.startsWith(`${VENDOR}/`)) continue;
            let text;
            try { text = fs.readFileSync(path.join(dir, f)); } catch { continue; }
            if (text.length > 8 << 20 || text.includes(0)) continue;
            const lower = text.toString('utf8').toLowerCase();
            for (const word of FORBIDDEN) if (lower.includes(word)) errors.push(`${f} : mentionne encore « ${word} »`);
        }
    }
    return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const errors = checkAndroidFfmpeg();
    if (errors.length) {
        for (const e of errors) console.error('✗ ' + e);
        process.exit(1);
    }
    console.log('✓ extension FFmpeg d’Android : LGPL-2.1, empreintes, AAR, deux projets, notices');
}
