// libmpv is distributed with Kaona Player (Windows, macOS) and loaded at run time by mpv.rs. Only an
// LGPL build of mpv (meson -Dgpl=false) may go with an app that is not under the GPL: this module
// tells one from the other by the build options libmpv carries, and writes the licence and the
// address of the sources that must go with the library.
//
// On the Mac, libmpv comes with the libraries it loads (FFmpeg and the rest): checkMacLibraries()
// looks at each of them, and a library it cannot clear stops the setup and the release.
//
//   node video/scripts/libmpv-licence.mjs --check <folder>   the dylibs of <folder>, exit code 1 if one is not cleared
import { readFileSync, writeFileSync, copyFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const LIBMPV_LICENSE = 'libmpv-LICENSE.txt';
export const LIBMPV_SOURCE = 'libmpv-SOURCE.txt';
// The Windows build links FFmpeg statically under the LGPL v3 (zhongfly/mpv-winbuild: « statically links to
// ffmpeg under LGPLv3 », FFmpeg configured with --enable-version3). The LGPL v3 is a set of permissions
// added to the GPL v3: both texts go with the library.
export const LIBMPV_FFMPEG_LGPL3 = 'libmpv-FFmpeg-LGPL-3.0.txt';
export const LIBMPV_FFMPEG_GPL3 = 'libmpv-FFmpeg-GPL-3.0.txt';
/** Every file written next to libmpv-2.dll, in the order setup, vendoring and release check them. */
export const LIBMPV_NOTICES = [LIBMPV_LICENSE, LIBMPV_SOURCE, LIBMPV_FFMPEG_LGPL3, LIBMPV_FFMPEG_GPL3];

/** 'lgpl', 'gpl' or 'unknown', from the meson options libmpv keeps in its binary. */
export function libmpvLicenceOf(file) {
    const bytes = readFileSync(file);
    if (bytes.includes('-Dgpl=false')) return 'lgpl';
    if (bytes.includes('-Dgpl=true')) return 'gpl';
    return 'unknown';
}

/** The mpv commit in a zhongfly/mpv-winbuild asset name (…-git-afd386480c.7z), or null. */
export function mpvCommitOf(assetName) {
    const m = /-git-([0-9a-f]{7,40})\.7z$/i.exec(assetName || '');
    return m ? m[1] : null;
}

/** The three licence texts next to the library: its own (LGPL-2.1), FFmpeg's (LGPL-3.0) and the GPL-3.0 it completes. */
export function writeLibmpvLicenceTexts(libDir) {
    copyFileSync(join(here, 'licenses', 'LGPL-2.1.txt'), join(libDir, LIBMPV_LICENSE));
    copyFileSync(join(here, 'licenses', 'LGPL-3.0.txt'), join(libDir, LIBMPV_FFMPEG_LGPL3));
    copyFileSync(join(here, 'licenses', 'GPL-3.0.txt'), join(libDir, LIBMPV_FFMPEG_GPL3));
}

const FFMPEG_LINES = [
    'Elle contient FFmpeg, lié statiquement sous la GNU Lesser General Public License 3 ou ultérieure',
    `(${LIBMPV_FFMPEG_LGPL3}, qui complète la GNU General Public License 3 : ${LIBMPV_FFMPEG_GPL3}).`,
];

/**
 * A folder set up before FFmpeg's licences were added: the texts that are missing, and FFmpeg's lines in
 * libmpv-SOURCE.txt, which keeps what it says of the archive (commit, release, address). Nothing is rewritten.
 */
export function completeLibmpvNotices(libDir) {
    const missing = LIBMPV_NOTICES.filter((n) => !existsSync(join(libDir, n)));
    if (missing.includes(LIBMPV_SOURCE)) {
        writeLibmpvNotices(libDir);
        return missing;
    }
    for (const [name, text] of [[LIBMPV_LICENSE, 'LGPL-2.1.txt'], [LIBMPV_FFMPEG_LGPL3, 'LGPL-3.0.txt'], [LIBMPV_FFMPEG_GPL3, 'GPL-3.0.txt']]) {
        if (missing.includes(name)) copyFileSync(join(here, 'licenses', text), join(libDir, name));
    }
    const source = join(libDir, LIBMPV_SOURCE);
    const lines = readFileSync(source, 'utf8').split('\n');
    if (!lines.some((l) => l.includes('FFmpeg'))) {
        lines.splice(1, 0, ...FFMPEG_LINES);
        writeFileSync(source, lines.join('\n'));
        if (!missing.includes(LIBMPV_SOURCE)) missing.push(LIBMPV_SOURCE);
    }
    return missing;
}

/** Writes next to the library: the three licence texts and libmpv-SOURCE.txt. */
export function writeLibmpvNotices(libDir, { release = null, asset = null, url = null } = {}) {
    writeLibmpvLicenceTexts(libDir);
    const commit = mpvCommitOf(asset);
    const lines = [
        'libmpv-2.dll : mpv, version LGPL (-Dgpl=false), GNU Lesser General Public License 2.1 ou ultérieure.',
        ...FFMPEG_LINES,
        'Chargée par Kaona Player au lancement d’un film ; vous pouvez la remplacer par une autre libmpv-2.dll.',
        '',
        `Sources de mpv : https://github.com/mpv-player/mpv${commit ? `/commit/${commit}` : ''}`,
        'Compilation (scripts, versions de FFmpeg et des bibliothèques incluses) : https://github.com/zhongfly/mpv-winbuild',
    ];
    if (release) lines.push(`Version compilée : ${release}`);
    if (asset) lines.push(`Archive : ${asset}`);
    if (url) lines.push(`Téléchargée depuis : ${url}`);
    if (!asset) lines.push('Archive d’origine non notée : relancer « npm run setup:mpv -- --force » pour la noter.');
    writeFileSync(join(libDir, LIBMPV_SOURCE), lines.join('\n') + '\n');
}

/**
 * The Mac: the three licence texts and libmpv-SOURCE.txt next to the dylibs, so that they travel in the
 * app's Contents/Resources/lib/ (bundle.resources « lib/* »), as the Windows ones do. Returns the names written.
 */
export function writeMacLibmpvNotices(libDir) {
    writeLibmpvLicenceTexts(libDir);
    const lines = [
        'libmpv.2.dylib : mpv, version LGPL (-Dgpl=false), GNU Lesser General Public License 2.1 ou ultérieure.',
        ...FFMPEG_LINES,
        'Chargée par Kaona Player au lancement d’un film ; vous pouvez la remplacer par une autre libmpv.2.dylib.',
        '',
        'Sources de mpv : https://github.com/mpv-player/mpv',
        'Sources de FFmpeg : https://ffmpeg.org/download.html',
        'Compilation (scripts, versions de FFmpeg et des bibliothèques incluses) : https://github.com/media-kit/libmpv-darwin-build',
        'Les autres bibliothèques du dossier lib/ ont leurs textes dans licenses/ et THIRD-PARTY-NOTICES.md.',
    ];
    writeFileSync(join(libDir, LIBMPV_SOURCE), lines.join('\n') + '\n');
    return LIBMPV_NOTICES.slice();
}

// ---------------------------------------------------------------------------------------------
// The Mac: libmpv.2.dylib and the libraries copied with it.

/** Libraries that are under the GPL only (or carry a GPL part when present): never with Kaona Player. */
const GPL_ONLY = /^lib(postproc|dvdnav|dvdread|dvdcss|rubberband|cdio|cdio_cdda|cdio_paranoia|x264|x265|xvidcore|vidstab|smbclient|zvbi|davs2|avisynth|frei0r|mpeg2|a52|faad|gpl)[.-]/i;

/**
 * Libraries whose upstream licence lets them go with a program that is not under the GPL (LGPL,
 * permissive, or a choice that includes the LGPL). Names as IINA ships them (libfoo.N.dylib). A
 * library missing here is not cleared: add it only after reading its licence.
 */
const CLEARED = {
    libass: 'ISC', libfreetype: 'FTL (ou GPL-2, au choix)', libfribidi: 'LGPL-2.1+', libharfbuzz: 'MIT',
    'libharfbuzz-subset': 'MIT', libfontconfig: 'MIT', libunibreak: 'Zlib', libgraphite2: 'LGPL-2.1+ ou MPL-2.0',
    libpng16: 'libpng', libjpeg: 'IJG', libturbojpeg: 'BSD-3-Clause', libwebp: 'BSD-3-Clause',
    libwebpdemux: 'BSD-3-Clause', libwebpmux: 'BSD-3-Clause', libsharpyuv: 'BSD-3-Clause', libtiff: 'libtiff',
    libbluray: 'LGPL-2.1+', libaacs: 'LGPL-2.1+', libbdplus: 'LGPL-2.1+', libarchive: 'BSD-2-Clause',
    liblzma: '0BSD', libzstd: 'BSD-3-Clause', liblz4: 'BSD-2-Clause', libb2: 'CC0-1.0', libbz2: 'bzip2',
    libuchardet: 'MPL-1.1 ou LGPL-2.1+', libluajit: 'MIT', 'libluajit-5.1': 'MIT', liblua: 'MIT', libmujs: 'ISC',
    libplacebo: 'LGPL-2.1+', libdovi: 'MIT', libshaderc_shared: 'Apache-2.0', libvulkan: 'Apache-2.0',
    libMoltenVK: 'Apache-2.0', 'libspirv-cross-c-shared': 'Apache-2.0', liblcms2: 'MIT', libdav1d: 'BSD-2-Clause',
    libvpx: 'BSD-3-Clause', libaom: 'BSD-2-Clause', libSvtAv1Enc: 'BSD-3-Clause', librav1e: 'BSD-2-Clause',
    libopus: 'BSD-3-Clause', libvorbis: 'BSD-3-Clause', libvorbisenc: 'BSD-3-Clause', libogg: 'BSD-3-Clause',
    libtheoradec: 'BSD-3-Clause', libtheoraenc: 'BSD-3-Clause', libspeex: 'BSD-3-Clause', libmp3lame: 'LGPL-2.0+',
    libsoxr: 'LGPL-2.1+', libsnappy: 'BSD-3-Clause', libzimg: 'WTFPL', libopenjp2: 'BSD-2-Clause',
    libjxl: 'BSD-3-Clause', libjxl_cms: 'BSD-3-Clause', libjxl_threads: 'BSD-3-Clause', libhwy: 'Apache-2.0',
    libbrotlicommon: 'MIT', libbrotlidec: 'MIT', libbrotlienc: 'MIT', libssl: 'Apache-2.0', libcrypto: 'Apache-2.0',
    libsrt: 'MPL-2.0', libssh: 'LGPL-2.1', libsodium: 'ISC', libzmq: 'MPL-2.0', libxml2: 'MIT',
    'libpcre2-8': 'BSD-3-Clause', libffi: 'MIT', libintl: 'LGPL-2.1+', libiconv: 'LGPL-2.1+',
    libgnutls: 'LGPL-2.1+', libnettle: 'LGPL-3.0+ ou GPL-2.0+', libhogweed: 'LGPL-3.0+ ou GPL-2.0+',
    libgmp: 'LGPL-3.0+ ou GPL-2.0+', libtasn1: 'LGPL-2.1+', libidn2: 'LGPL-3.0+ ou GPL-2.0+',
    libunistring: 'LGPL-3.0+ ou GPL-2.0+', 'libp11-kit': 'BSD-3-Clause', librist: 'BSD-2-Clause',
    libmbedcrypto: 'Apache-2.0', libmbedtls: 'Apache-2.0', libmbedx509: 'Apache-2.0', libz: 'Zlib',
};

/** FFmpeg's libraries: their licence is in the configure line each of them keeps. */
const FFMPEG = /^lib(avcodec|avformat|avutil|avfilter|avdevice|swscale|swresample|avresample)[.-]/i;

/** The name without version nor extension: libfoo.2.dylib, libfoo.2.3.dylib → libfoo. */
const stem = (name) => name.replace(/\.dylib$/i, '').replace(/(\.\d+)+$/, '');

/**
 * What one library of the Mac bundle is, for the licence: { name, licence, ok, why }.
 * ok is true only for a library this module can clear: libmpv built with -Dgpl=false, FFmpeg configured
 * without --enable-gpl nor --enable-nonfree, or a name of CLEARED. Anything else stops a release.
 */
export function macLibraryLicence(file) {
    const name = basename(file);
    if (/^libmpv[.-]/i.test(name)) {
        const licence = libmpvLicenceOf(file);
        return { name, licence, ok: licence === 'lgpl', why: licence === 'lgpl' ? 'mpv -Dgpl=false' : licence === 'gpl' ? 'mpv compilée avec -Dgpl=true' : 'options de compilation de mpv introuvables' };
    }
    if (GPL_ONLY.test(name)) return { name, licence: 'gpl', ok: false, why: 'bibliothèque sous GPL seulement' };
    if (FFMPEG.test(name)) {
        // FFmpeg keeps its licence in each library (avcodec_license() and the others): « LGPL version 2.1 or later »,
        // « LGPL version 3 or later », « GPL version … » or « nonfree and unredistributable ». A configure line
        // alone proves nothing (another library linked in may carry its own).
        const bytes = readFileSync(file);
        const text = bytes.toString('latin1');
        if (text.includes('nonfree and unredistributable') || bytes.includes('--enable-nonfree')) return { name, licence: 'nonfree', ok: false, why: 'FFmpeg nonfree : non redistribuable' };
        const said = [...text.matchAll(/(L?)GPL version ([0-9.]+) or later/g)];
        if (said.some((m) => !m[1]) || bytes.includes('--enable-gpl')) return { name, licence: 'gpl', ok: false, why: 'FFmpeg sous GPL (--enable-gpl)' };
        if (!said.length) return { name, licence: 'unknown', ok: false, why: 'licence de FFmpeg introuvable dans la bibliothèque' };
        const v3 = said.some((m) => m[2].startsWith('3'));
        return { name, licence: v3 ? 'LGPL-3.0+' : 'LGPL-2.1+', ok: true, why: `FFmpeg « LGPL version ${v3 ? '3' : '2.1'} or later »` };
    }
    const known = CLEARED[stem(name)];
    if (known) return { name, licence: known, ok: true, why: 'licence amont connue' };
    return { name, licence: 'unknown', ok: false, why: 'bibliothèque inconnue : lire sa licence, puis l’ajouter à CLEARED (libmpv-licence.mjs)' };
}

/** Every .dylib of a folder: { ok, libraries }. No libmpv.2.dylib in it is a failure too. */
export function checkMacLibraries(dir) {
    const names = readdirSync(dir).filter((f) => f.endsWith('.dylib') && statSync(join(dir, f)).isFile()).sort();
    const libraries = names.map((f) => macLibraryLicence(join(dir, f)));
    const hasMpv = names.includes('libmpv.2.dylib');
    if (!hasMpv) libraries.unshift({ name: 'libmpv.2.dylib', licence: 'absent', ok: false, why: 'absente du dossier' });
    return { ok: hasMpv && libraries.every((l) => l.ok), libraries };
}

/** The lines to print for a check, refused libraries first. */
export function describeMacCheck({ ok, libraries }) {
    const refused = libraries.filter((l) => !l.ok);
    const lines = refused.map((l) => `  ✗ ${l.name} : ${l.licence} (${l.why})`);
    lines.push(`  ${libraries.length - refused.length} bibliothèque(s) admise(s) sur ${libraries.length}`);
    lines.unshift(ok ? 'libmpv et ses bibliothèques : distribuables avec Kaona Player' : 'libmpv et ses bibliothèques : NON distribuables avec Kaona Player');
    return lines.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const at = process.argv.indexOf('--check');
    const dir = at > 0 ? process.argv[at + 1] : null;
    if (!dir) {
        console.error('usage : node video/scripts/libmpv-licence.mjs --check <dossier des .dylib>');
        process.exit(2);
    }
    const result = checkMacLibraries(resolve(dir));
    console.log(describeMacCheck(result));
    process.exit(result.ok ? 0 : 1);
}
